// Node-only out-of-sample audit harness for Token Launch Radar (Node 22, standard library only).
// It runs the ablation ladders (10-fold CV, 5-fold stratified CV, expanding walk-forward), the in-fold carry grid,
// Brier / AUC / ECE, the starter benchmark and the seeded rank bootstrap. Every fit, split, conformal quantile and
// prediction it uses comes from dashboard/model.js, and it never alters a score: the page re-scores every row with
// that same file, so board.json and the browser cannot drift.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const M = require('../dashboard/model.js');

type P = Record<string, any>;
type Ctx = { asOf: string; legacyAge: number };
type Split = [number[], number[]];
type Splits = Record<string, Split[]>;

const { log, exp, abs, max, min, round, sqrt, floor } = Math;
const META = M.MODEL_META;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const sum = <T>(xs: T[], fn: (x: T, i: number) => number) => xs.reduce((acc, x, i) => acc + fn(x, i), 0);
const asc = (xs: number[]) => xs.slice().sort((a, b) => a - b);
const isLive = (p: P) => (M.hasToken(p) ? 1 : 0);

function runSplits(splits: Splits, n: number, fitPredict: (tr: number[], te: number[], out: any[]) => void,
  score: (pred: any[]) => any) {
  const out: Record<string, any> = {};
  for (const [key, pairs] of Object.entries(splits)) {
    const pred = new Array(n).fill(null);
    for (const [train, test] of pairs) fitPredict(train, test, pred);
    out[key] = score(pred);
  }
  return out;
}

// Triple gate: a candidate term is kept only if it beats the core on 10-CV, 5-CV and walk-forward.
function gateStatus(mode: string, r: any, core: any, key: string, eps: number, wfBetter: boolean) {
  const beats = r.cv10[key] < core.cv10[key] - eps && r.cv5[key] < core.cv5[key] - eps && wfBetter;
  if (mode === 'AUTO') return beats ? 'KEPT' : 'DROPPED';
  if (mode === 'NOISE') return beats ? 'LEAK' : 'REJECTED';
  return mode;
}

// The kit's starter heuristic, scored on the very same splits as the model.
const starterLogValue = (p: P, ctx: Ctx) => log(p.tvl_usd * 0.25 * (1 + clamp(p.change_7d ?? 0, -60, 120) / 200) *
  (0.6 + (0.4 * min(M.ageDays(ctx.asOf, p.listed_at) ?? 365, 1095)) / 1095));

/** Valuation ladder on clean live-priced peers: carry chosen on the grid, then extras and 2 placebos gated. */
export function evaluateValuation(peers: P[], exclPeers: P[], ctx: Ctx) {
  const splits: Splits = M.buildSplits(peers, (p: P) => p.mcap_usd, true);
  const score = (pred: any[]) => {
    const res = peers.map((p, i) => log(p.mcap_usd) - pred[i]).filter((_, i) => pred[i] !== null);
    return { rmse: M.round4(sqrt(sum(res, (r) => r * r) / res.length)), med_x: M.round4(exp(M.median(res.map(abs)))), res };
  };
  const run = (spec: P, extra: P[] = []) => runSplits(splits, peers.length, (train, test, out) => {
    const vm = M.fitValuation([...train.map((i) => peers[i]), ...extra], spec);
    test.forEach((i) => (out[i] = M.predictLogValue(peers[i], vm)));
  }, score);
  const starter = runSplits(splits, peers.length, (_, test, out) => {
    test.forEach((i) => (out[i] = starterLogValue(peers[i], ctx)));
  }, score);
  const base = M.VALUATION_SPEC;
  const tol = META.carry_tolerance;
  const grid = META.carry_grid.map((carry: number) => ({ carry, run: run({ ...base, carry }) }));
  const ref = grid[0].run;
  const stop = grid.findIndex(({ run: r }: any) => !(r.cv10.rmse <= ref.cv10.rmse + tol &&
    r.cv5.rmse <= ref.cv5.rmse + tol && r.wf.med_x <= ref.wf.med_x + tol));
  const chosen = grid[(stop < 0 ? grid.length : stop) - 1];
  const spec = { ...base, carry: chosen.carry };
  const extra = (name: string) => run({ ...spec, extras: [name] });
  const rows: [string, string, any][] = [
    ['Starter: 0.25 x TVL x growth x maturity', 'BENCH', starter],
    ['Intercept only', 'NULL', run({ ...base, log_tvl: false, sectors: false })],
    ['+ ln(TVL) power law', 'CORE', run({ ...base, sectors: false })],
    ['+ sector offsets (ridge)', 'CORE', ref],
    ['Same, trained with CEX/LST/bridge/versioned peers', 'RULE-EXCLUDED', run(base, exclPeers)],
    ...grid.slice(1).map(({ carry, run: r }: any): [string, string, any] => [`+ relative 7d flow carried ${carry} wk`,
      carry === chosen.carry ? 'KEPT' : carry < chosen.carry ? 'NEUTRAL' : 'TOO STRONG', r]),
    ['+ raw 7d change slope', 'AUTO', extra('raw_7d')],
    ['+ ln(1 + chains)', 'AUTO', extra('log_chains')],
    ['Placebo: slug length', 'NOISE', extra('slug_length')],
    ['Placebo: slug hash', 'NOISE', extra('slug_hash')],
  ];
  const { cv10, cv5, wf } = chosen.run;
  const q = M.conformalQuantiles(asc(cv10.res));
  return {
    spec, carry: chosen.carry, n_peers: peers.length, n_wf_test: splits.wf.length,
    tests: rows.map(([term, mode, r]) => ({
      term, status: gateStatus(mode, r, chosen.run, 'rmse', 0.005, r.wf.rmse < wf.rmse),
      rmse_10: r.cv10.rmse, rmse_5: r.cv5.rmse, rmse_wf: r.wf.rmse, med_x_wf: r.wf.med_x,
    })),
    bands: Object.fromEntries(Object.entries(q).map(([k, v]) => [k, M.round4(exp(v as number))])),
    coverage: M.conformalCoverage(peers, spec),
    rmse_10: cv10.rmse, rmse_5: cv5.rmse, rmse_wf: wf.rmse, med_x_10: cv10.med_x, med_x_wf: wf.med_x,
    starter_rmse_wf: starter.wf.rmse, starter_med_x_wf: starter.wf.med_x,
  };
}

/** Brier, rank AUC and a 5-bin reliability curve with its expected calibration error. */
function classificationScore(ys: number[], pred: any[]) {
  const idx = ys.map((_, i) => i).filter((i) => pred[i] !== null);
  const pos = idx.filter((i) => ys[i]);
  const neg = idx.filter((i) => !ys[i]);
  const wins = sum(pos, (i) => sum(neg, (j) => (pred[i] > pred[j] ? 1 : pred[i] === pred[j] ? 0.5 : 0)));
  const ranked = idx.slice().sort((a, b) => pred[a] - pred[b]);
  const bins = [0, 1, 2, 3, 4].map((b) => {
    const sl = ranked.slice(floor((b * ranked.length) / 5), floor(((b + 1) * ranked.length) / 5));
    const mean = (fn: (i: number) => number) => M.round4(sum(sl, fn) / sl.length);
    return { bin: b + 1, n: sl.length, pred: mean((i) => pred[i]), actual: mean((i) => ys[i]) };
  });
  return {
    brier: M.round4(sum(idx, (i) => (ys[i] - pred[i]) ** 2) / idx.length),
    auc: M.round4(wins / max(1, pos.length * neg.length)), reliability: bins,
    ece: M.round4(sum(bins, (b) => (b.n / idx.length) * abs(b.pred - b.actual))),
  };
}

/** Launch-odds ladder on all clean protocols, with the raw-7d reverse-causality audit and 2 placebos. */
export function evaluateLaunchOdds(clean: P[], ctx: Ctx) {
  const ys = clean.map(isLive);
  const splits: Splits = M.buildSplits(clean, (p: P) => p.tvl_usd, false);
  const run = (features: string[]) => runSplits(splits, clean.length, (train, test, out) => {
    const om = M.fitLaunchModel(train.map((i) => clean[i]), features, ctx);
    test.forEach((i) => (out[i] = M.launchProbability(clean[i], om, ctx)));
  }, (pred) => classificationScore(ys, pred));
  const core: string[] = M.LAUNCH_FEATURES;
  const rows = ([
    ['Base rate (intercept only)', 'NULL', []],
    ['Age survival: first year, maturity, undated', 'CORE', core.slice(0, 3)],
    ['+ hierarchical maturity-weighted category EB', 'CORE', core.slice(0, 4)],
    ['+ ln(TVL) launch propensity', 'CORE', core],
    ['+ raw 7d TVL change (reverse-causality audit)', 'AUDITED', [...core, 'raw_7d']],
    ['+ ln(1 + chains)', 'AUTO', [...core, 'log_chains']],
    ['Placebo: slug length', 'NOISE', [...core, 'slug_length']],
    ['Placebo: slug hash', 'NOISE', [...core, 'slug_hash']],
  ] as [string, string, string[]][]).map(([term, mode, features]) => [term, mode, run(features)] as const);
  const { cv10, cv5, wf } = rows[3]![2];
  return {
    features: core, n_clean: clean.length, n_wf_test: splits.wf[0]![1].length, calibration_bins: cv10.reliability,
    tests: rows.map(([term, mode, r]) => ({
      term, status: gateStatus(mode, r, rows[3]![2], 'brier', 0.001, r.wf.auc > wf.auc),
      brier_10: r.cv10.brier, brier_5: r.cv5.brier, auc_10: r.cv10.auc, auc_wf: r.wf.auc, ece_10: r.cv10.ece,
    })),
    brier_10: cv10.brier, brier_5: cv5.brier, auc_10: cv10.auc, auc_5: cv5.auc, auc_wf: wf.auc, ece_10: cv10.ece,
  };
}

/** Seeded 40-draw bootstrap refitting both sub-models gives each candidate's P10-P90 rank band. */
export function computeBootstrapRanks(cands: P[], peers: P[], clean: P[], valSpec: P, bands: P, ctx: Ctx) {
  let seed = META.bootstrap_seed;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const draw = (xs: P[]) => xs.map(() => xs[floor(rnd() * xs.length)]!);
  const ranks: Record<string, number[]> = Object.fromEntries(cands.map((p) => [p.slug, []]));
  for (let b = 0; b < META.bootstrap_draws; b++) {
    const vm = M.fitValuation(draw(peers), valSpec);
    const om = M.fitLaunchModel(draw(clean), M.LAUNCH_FEATURES, ctx);
    cands
      .map((p) => ({ slug: p.slug as string, v: M.scoreProtocol(p, vm, om, bands, ctx).implied_value_usd as number }))
      .sort((x, y) => y.v - x.v || M.compareSlugs(x.slug, y.slug))
      .forEach((it, i) => ranks[it.slug]!.push(i + 1));
  }
  const q = (s: number[], p: number) => s[round(p * (s.length - 1))];
  return Object.fromEntries(Object.entries(ranks).map(([slug, ls]) => [slug, {
    rank_lo: q(asc(ls), 0.1), rank_hi: q(asc(ls), 0.9),
    top10_pct: round((100 * ls.filter((r) => r <= 10).length) / ls.length),
  }]));
}

/** The 4 nearest clean live peers by log-TVL distance plus a category / sector penalty (drawer chart). */
export function nearestCleanPeers(p: P, peers: P[], count = 4) {
  const dist = (q: P) => abs(log(q.tvl_usd / p.tvl_usd)) +
    (q.category === p.category ? 0 : M.sectorOf(q.category) === M.sectorOf(p.category) ? 1.8 : 4);
  return peers
    .map((q) => ({ q, d: dist(q) }))
    .sort((a, b) => a.d - b.d || M.compareSlugs(a.q.slug, b.q.slug))
    .slice(0, count)
    .map(({ q }) => ({ slug: q.slug, name: q.name, category: q.category, tvl_usd: q.tvl_usd, mcap_usd: q.mcap_usd,
      mcap_to_tvl: M.round4(q.mcap_usd / q.tvl_usd) }));
}
