// Build-time double-gate cross-validation, placebo controls, 7d confounder audit & 10-fold rank stability.
// Executes the exact fitHuberIRLS, fitLogisticL2, buildRow, and scoreProtocol functions from dashboard/model.js.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const M = require('../dashboard/model.js');

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0);
const sigmoid = (z: number) => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)));
const sum = <T>(a: T[], fn: (x: T, i: number) => number) => a.reduce((s, x, i) => s + fn(x, i), 0);
const quant = (s: number[], q: number) => (s.length ? s[clamp(Math.floor(q * (s.length - 1)), 0, s.length - 1)]! : 0);
const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m]! : 0.5 * (s[m - 1]! + s[m]!);
};

function makeFolds<T>(arr: T[], keyFn: (x: T) => number) {
  const f10 = arr.map((_, i) => i % 10), f5 = Array<number>(arr.length);
  arr.map((_, i) => i).sort((a, b) => keyFn(arr[a]!) - keyFn(arr[b]!)).forEach((o, pos) => { f5[o] = pos % 5; });
  return { f10, f5 };
}

function cvPair<R, S>(
  n: number,
  f10: number[],
  f5: number[],
  fitPredict: (tr: number[], te: number[], out: number[]) => R,
  scoreFn: (pr: number[]) => S,
) {
  const run = (folds: number[], K: number) => {
    const out = Array<number>(n), models: R[] = [];
    for (let f = 0; f < K; f++) {
      const tr: number[] = [], te: number[] = [];
      for (let i = 0; i < n; i++) (folds[i] === f ? te : tr).push(i);
      models.push(fitPredict(tr, te, out));
    }
    return { out, models };
  };
  const r10 = run(f10, 10), r5 = run(f5, 5);
  return { cv10: scoreFn(r10.out), cv5: scoreFn(r5.out), foldModels: r10.models };
}

function gateStatus(mode: string, v10: number, v5: number, b10: number, b5: number, eps: number): string {
  if (mode === 'AUTO') return v10 < b10 - eps && v5 < b5 - eps ? 'KEPT' : 'DROPPED';
  return mode === 'NOISE' ? (v10 < b10 && v5 < b5 ? 'LEAK' : 'REJECTED') : mode;
}

// Double-gated CV audit for Valuation: 10-fold CV + 5-fold valuation-stratified CV + placebo controls + 7d audit.
export function evaluateValuationCV(peers: any[], asOf: string) {
  const n = peers.length, y = peers.map((p) => Math.log(p.mcap_usd));
  const { f10, f5 } = makeFolds(peers, (p) => p.mcap_usd), lam = M.MODEL_META.val_lambda_sector;
  const score = (pr: number[]) => {
    const res = y.map((yi, i) => yi - pr[i]!), ae = res.map(Math.abs);
    const rmse = M.r4(Math.sqrt(sum(res, (r) => r * r) / n)), mae_x = M.r4(Math.exp(sum(ae, (a) => a) / n));
    ae.sort((a, b) => a - b); res.sort((a, b) => a - b);
    return { rmse, mae_x, med_x: M.r4(Math.exp(quant(ae, 0.5))), res };
  };
  const runSpec = (cols: string[], pen: number) => cvPair(n, f10, f5, (tr, te, out) => {
    const trP = tr.map((i) => peers[i]);
    const st = {
      asOf,
      medAge: median(trP.map((p) => M.ageDays(asOf, p.listed_at)).filter((a: number | null) => a !== null)) || 700,
      medG7: median(trP.map((p) => p.change_7d).filter((g: number | null) => g !== null)) || 0,
    };
    const Xtr = trP.map((p) => M.buildRow(p, cols, st));
    const pArr = Xtr[0].map((_: unknown, d: number) => (d === 0 || (d === 1 && cols[0] === 'logTvl') ? 0 : pen));
    const b = M.fitHuberIRLS(Xtr, tr.map((i) => y[i]!), pArr, M.MODEL_META.val_huber_delta, 25);
    te.forEach((i) => { out[i] = dot(M.buildRow(peers[i], cols, st), b); });
    return { intercept: b[0], tvl_elasticity: b[1] || 0, sector_offsets: b.slice(2) };
  }, score);

  const flatM = score(peers.map((p) => Math.log(Math.max(1, p.tvl_usd * 0.25))));
  const stM = score(peers.map((p) => Math.log(Math.max(1, p.tvl_usd * 0.25 * (1 + clamp(p.change_7d ?? 0, -60, 120) / 200) * (0.6 + Math.min(M.ageDays(asOf, p.listed_at) ?? 365, 1095) / 1095 * 0.4)))));
  const bs = ['logTvl', 'sectors'];
  const specs: [string, string, string[], number, string][] = [
    ['Intercept only', 'null', [], 0, 'NULL'],
    ['+ ln(TVL) power-law', 'core', ['logTvl'], 0, 'KEPT'],
    ['+ Sector multiples', 'core', bs, lam, 'KEPT'],
    ['+ 7d TVL change (clamped)', 'cand', [...bs, 'g7'], lam, 'AUTO'],
    ['+ ln(30 + age_days)', 'cand', [...bs, 'logAge'], lam, 'AUTO'],
    ['+ ln(1 + chains)', 'cand', [...bs, 'logCh'], lam, 'AUTO'],
    ['Placebo: slug length', 'noise', [...bs, 'noiseLen'], lam, 'NOISE'],
    ['Placebo: slug hash', 'noise', [...bs, 'noiseHash'], lam, 'NOISE'],
  ];
  const res = specs.map((s) => runSpec(s[2], s[3])), rSec = res[2]!, oof = rSec.cv10.res, b10 = rSec.cv10.rmse, b5 = rSec.cv5.rmse;
  const mk = (term: string, kind: string, status: string, a: ReturnType<typeof score>, b: ReturnType<typeof score>) => ({
    term, kind, status, rmse_10: a.rmse, rmse_5: b.rmse, med_x_10: a.med_x, mae_x_10: a.mae_x,
  });
  const tests = [
    mk('Starter radar-1 (0.25x TVL*g*m)', 'baseline', 'BENCH', stM, stM),
    mk('Flat 0.25x TVL', 'baseline', 'BENCH', flatM, flatM),
    ...specs.map((s, i) => mk(s[0], s[1], gateStatus(s[4], res[i]!.cv10.rmse, res[i]!.cv5.rmse, b10, b5, 0.005), res[i]!.cv10, res[i]!.cv5)),
  ];
  const bands: Record<string, number> = {};
  ([['p10', 0.1], ['p25', 0.25], ['p50', 0.5], ['p75', 0.75], ['p90', 0.9]] as const).forEach(([k, q]) => {
    bands[k] = M.r4(Math.exp(quant(oof, q)));
  });
  const g7v = peers.map((p) => p.change_7d).filter((g: number | null): g is number => g !== null);
  const g7B = M.fitHuberIRLS(peers.map((p) => M.buildRow(p, [...bs, 'g7'], { asOf, medAge: 700, medG7: 0 })), y, [0, 0, lam, lam, lam, lam, lam, lam], M.MODEL_META.val_huber_delta, 25);
  const g7_audit = { neg: g7v.filter((g) => g < 0).length, total: g7v.length, med: M.r4(median(g7v)), slope: M.r4(g7B[7]) };
  return { tests, bands, g7_audit, fold_models: rSec.foldModels, starter_rmse: stM.rmse, starter_med_x: stM.med_x, model_rmse_10: b10, model_rmse_5: b5, model_mae_x: rSec.cv10.mae_x, model_med_x: rSec.cv10.med_x };
}

// Double-gated CV audit + 5-bin calibration reliability for Token Launch Odds.
export function evaluateOddsCV(clean: any[], asOf: string) {
  const n = clean.length, y = clean.map((p) => (M.hasRecordedToken(p) ? 1 : 0));
  const { f10, f5 } = makeFolds(clean, (p) => p.tvl_usd);
  const score = (probs: number[]) => {
    let br = 0, ll = 0, wins = 0, ece = 0;
    const pos: number[] = [], neg: number[] = [], bins: { bin: number; n: number; pred: number; actual: number }[] = [];
    for (let i = 0; i < n; i++) {
      const pr = clamp(probs[i]!, 1e-6, 1 - 1e-6);
      br += (y[i]! - pr) ** 2;
      ll -= y[i]! * Math.log(pr) + (1 - y[i]!) * Math.log(1 - pr);
      (y[i] ? pos : neg).push(pr);
    }
    for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
    const pairs = probs.map((pr, i) => [pr, y[i]!] as [number, number]).sort((u, v) => u[0] - v[0]);
    for (let bi = 0; bi < 5; bi++) {
      const sl = pairs.slice(Math.floor(bi * n / 5), Math.floor((bi + 1) * n / 5));
      const mp = sum(sl, (x) => x[0]) / sl.length, my = sum(sl, (x) => x[1]) / sl.length;
      ece += (sl.length / n) * Math.abs(mp - my);
      bins.push({ bin: bi + 1, n: sl.length, pred: M.r4(mp), actual: M.r4(my) });
    }
    return { brier: M.r4(br / n), ll: M.r4(ll / n), auc: M.r4(wins / Math.max(1, pos.length * neg.length)), ece: M.r4(ece), bins };
  };
  const runSpec = (cols: string[]) => cvPair(n, f10, f5, (tr, te, out) => {
    const trP = tr.map((i) => clean[i]), st = M.buildOddsStats(trP, asOf);
    const Xr = trP.map((p) => M.buildRow(p, cols, st, true)), sc = M.stdFit(Xr);
    const b = M.fitLogisticL2(Xr.map((r: number[]) => M.stdApp(r, sc)), tr.map((i) => y[i]!), M.MODEL_META.odds_l2_lambda, 20);
    te.forEach((i) => { out[i] = sigmoid(dot(M.stdApp(M.buildRow(clean[i], cols, st, false), sc), b)); });
    return { cols, beta: b, mu: sc.mu, sd: sc.sd, stats: st };
  }, score);

  const core = ['logAge', 'noDate', 'ebCat', 'logTvl'];
  const specs: [string, string, string[], string][] = [
    ['Base rate (intercept)', 'null', [], 'NULL'],
    ['+ ln(30 + age) & legacy', 'core', ['logAge', 'noDate'], 'KEPT'],
    ['+ EB category rate', 'core', ['logAge', 'noDate', 'ebCat'], 'KEPT'],
    ['+ ln(TVL)', 'core', core, 'KEPT'],
    ['+ 7d TVL change (audited)', 'cand', [...core, 'g7'], 'AUDITED'],
    ['+ ln(1 + chains)', 'cand', [...core, 'logCh'], 'AUTO'],
    ['Placebo: slug length', 'noise', [...core, 'noiseLen'], 'NOISE'],
    ['Placebo: slug hash', 'noise', [...core, 'noiseHash'], 'NOISE'],
  ];
  const res = specs.map((s) => runSpec(s[2])), rT = res[3]!, b10 = rT.cv10.brier, b5 = rT.cv5.brier;
  const tests = specs.map((s, i) => ({
    term: s[0], kind: s[1], status: gateStatus(s[3], res[i]!.cv10.brier, res[i]!.cv5.brier, b10, b5, 0.001),
    brier_10: res[i]!.cv10.brier, brier_5: res[i]!.cv5.brier, ll_10: res[i]!.cv10.ll, auc_10: res[i]!.cv10.auc,
  }));
  return { tests, calibration_bins: rT.cv10.bins, fold_models: rT.foldModels, base_brier: res[0]!.cv10.brier, model_brier_10: b10, model_brier_5: b5, model_ll_10: rT.cv10.ll, model_auc_10: rT.cv10.auc, model_ece: rT.cv10.ece };
}

// Deterministic 10-fold CV rank stability: scores every candidate across all 10 held-out model refits.
export function computeRankStability(cands: any[], valFolds: any[], oddsFolds: any[], bands: Record<string, number>) {
  const mins: Record<string, number> = {}, maxs: Record<string, number> = {};
  cands.forEach((p) => { mins[p.slug] = Infinity; maxs[p.slug] = 0; });
  for (let f = 0; f < Math.min(valFolds.length, oddsFolds.length); f++) {
    cands.map((p) => ({ slug: p.slug, v: M.scoreProtocol(p, valFolds[f], oddsFolds[f], bands).implied_value_usd }))
      .sort((a, b) => b.v - a.v || M.cmpSlug(a.slug, b.slug))
      .forEach((it, idx) => { const rk = idx + 1; if (rk < mins[it.slug]!) mins[it.slug] = rk; if (rk > maxs[it.slug]!) maxs[it.slug] = rk; });
  }
  return { mins, maxs };
}
