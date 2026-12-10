// Token Launch Radar audit (peer-hazard-v10): CV/WF ladders, carry grid, Brier/AUC/ECE, bootstrap, live placebos.
(function (root) {
  'use strict';

  const M = typeof module === 'object' && module.exports ? require('./model.js') : root.TokenRadarModel;
  const { MODEL_META: META, BASE_VALUATION_SPEC, LAUNCH_FEATURES, clamp, sum, asc, round4, median, compareSlugs,
    ageDays, sectorOf, hasToken, buildSplits, fitValuation, predictLogValue, conformalQuantiles, conformalCoverage,
    fitLaunchModel, launchProbability, scoreProtocol } = M;
  const { log, exp, abs, max, min, round, sqrt, floor } = Math;
  const VAL_EPS = 0.005;
  const bySlug = ps => ps.slice().sort((a, b) => compareSlugs(a.slug, b.slug));

  function runSplits(splits, n, fitPredict, score) {
    const out = {};
    for (const [key, pairs] of Object.entries(splits)) {
      const pred = new Array(n).fill(null);
      for (const [train, test] of pairs) fitPredict(train, test, pred);
      out[key] = score(pred);
    }
    return out;
  }

  function gateStatus(mode, r, core, key, eps, wfBetter) {
    const beats = r.cv10[key] < core.cv10[key] - eps && r.cv5[key] < core.cv5[key] - eps && wfBetter;
    return mode === 'AUTO' ? (beats ? 'KEPT' : 'DROPPED') : mode === 'NOISE' ? (beats ? 'LEAK' : 'REJECTED') : mode;
  }

  function starterLogValue(p, ctx) {
    const g = 1 + clamp(p.change_7d ?? 0, -60, 120) / 200;
    const mat = 0.6 + (0.4 * min(ageDays(ctx.asOf, p.listed_at) ?? 365, 1095)) / 1095;
    return log(p.tvl_usd * 0.25 * g * mat);
  }

  const valScore = ps => pred => {
    const res = ps.map((p, i) => log(p.mcap_usd) - pred[i]).filter((_, i) => pred[i] !== null);
    return { rmse: round4(sqrt(sum(res, r => r * r) / res.length)), med_x: round4(exp(median(res.map(abs)))), res };
  };
  const valCv = (ps, splits, spec, extra = []) => runSplits(splits, ps.length, (tr, te, out) => {
    const vm = fitValuation([...tr.map(i => ps[i]), ...extra], spec);
    te.forEach(i => (out[i] = predictLogValue(ps[i], vm)));
  }, valScore(ps));
  const cv10Rmse = (ps, spec) => valCv(ps, { cv10: buildSplits(ps, p => p.mcap_usd, true).cv10 }, spec).cv10.rmse;

  // Valuation keep/drop ladder: selects carry via META.carry_grid, then gates extras and placebos.
  function evaluateValuation(peers, exclPeers, ctx) {
    const ps = bySlug(peers), splits = buildSplits(ps, p => p.mcap_usd, true);
    const run = (spec, extra) => valCv(ps, splits, spec, extra);
    const starter = runSplits(splits, ps.length,
      (_, te, out) => te.forEach(i => (out[i] = starterLogValue(ps[i], ctx))), valScore(ps));
    const base = BASE_VALUATION_SPEC, tol = META.carry_tolerance;
    const grid = META.carry_grid.map(carry => ({ carry, run: run({ ...base, carry }) }));
    const ref = grid[0].run;
    const stop = grid.findIndex(({ run: r }) => !(r.cv10.rmse <= ref.cv10.rmse + tol &&
      r.cv5.rmse <= ref.cv5.rmse + tol && r.wf.med_x <= ref.wf.med_x + tol));
    const chosen = grid[(stop < 0 ? grid.length : stop) - 1];
    const spec = { ...base, carry: chosen.carry }, extra = name => run({ ...spec, extras: [name] });
    const rows = [
      ['Starter: 0.25 x TVL x growth x maturity', 'BENCH', starter],
      ['Intercept only', 'NULL', run({ ...base, log_tvl: false, sectors: false })],
      ['+ ln(TVL) power law', 'CORE', run({ ...base, sectors: false })],
      ['+ sector offsets (ridge)', 'CORE', ref],
      ['Same, trained with CEX/LST/bridge/versioned peers', 'RULE-EXCLUDED', run(base, exclPeers)],
      ...grid.slice(1).map(({ carry, run: r }) => [`+ relative 7d flow carried ${carry} wk`,
        carry === chosen.carry ? 'KEPT' : carry < chosen.carry ? 'NEUTRAL' : 'TOO STRONG', r]),
      ['+ raw 7d change slope', 'AUTO', extra('raw_7d')],
      ['+ ln(1 + chains)', 'AUTO', extra('log_chains')],
      ['Placebo: slug length', 'NOISE', extra('slug_length')],
      ['Placebo: slug hash', 'NOISE', extra('slug_hash')],
    ];
    const { cv10, cv5, wf } = chosen.run, q = conformalQuantiles(asc(cv10.res));
    return {
      spec, carry: chosen.carry, n_peers: ps.length, n_wf_test: splits.wf.length,
      tests: rows.map(([term, mode, r]) => ({
        term, status: gateStatus(mode, r, chosen.run, 'rmse', VAL_EPS, r.wf.rmse < wf.rmse),
        rmse_10: r.cv10.rmse, rmse_5: r.cv5.rmse, rmse_wf: r.wf.rmse, med_x_wf: r.wf.med_x,
      })),
      bands: Object.fromEntries(Object.entries(q).map(([k, v]) => [k, round4(exp(v))])),
      coverage: conformalCoverage(ps, spec),
      rmse_10: cv10.rmse, rmse_5: cv5.rmse, rmse_wf: wf.rmse, med_x_10: cv10.med_x, med_x_wf: wf.med_x,
      starter_rmse_wf: starter.wf.rmse, starter_med_x_wf: starter.wf.med_x,
    };
  }

  // Live in-browser verifier: refits 10-CV for spec and both slug placebos on shipped clean peers.
  function verifyLiveValuationPlacebos(peers, spec, expectedRmse) {
    const t0 = performance.now(), ps = bySlug(peers), rmse10 = cv10Rmse(ps, spec);
    const placebos = ['slug_length', 'slug_hash'].map(name => {
      const rmse = cv10Rmse(ps, { ...spec, extras: [name] });
      return { name, rmse_10: rmse, rejected: !(rmse < rmse10 - VAL_EPS) };
    });
    return {
      rmse_10: rmse10, match: round4(abs(rmse10 - expectedRmse)) <= 1e-4, placebos,
      rejected: placebos.filter(pl => pl.rejected).length, ms: round((performance.now() - t0) * 10) / 10,
    };
  }

  function classificationScore(ys, pred) {
    const idx = ys.map((_, i) => i).filter(i => pred[i] !== null);
    const pos = idx.filter(i => ys[i]), neg = idx.filter(i => !ys[i]);
    const wins = sum(pos, i => sum(neg, j => (pred[i] > pred[j] ? 1 : pred[i] === pred[j] ? 0.5 : 0)));
    const ranked = idx.slice().sort((a, b) => pred[a] - pred[b]);
    const bins = [0, 1, 2, 3, 4].map(b => {
      const sl = ranked.slice(floor((b * ranked.length) / 5), floor(((b + 1) * ranked.length) / 5));
      const mean = fn => round4(sum(sl, fn) / sl.length);
      return { bin: b + 1, n: sl.length, pred: mean(i => pred[i]), actual: mean(i => ys[i]) };
    });
    return {
      brier: round4(sum(idx, i => (ys[i] - pred[i]) ** 2) / idx.length),
      auc: round4(wins / max(1, pos.length * neg.length)), reliability: bins,
      ece: round4(sum(bins, b => (b.n / idx.length) * abs(b.pred - b.actual))),
    };
  }

  function evaluateLaunchOdds(clean, ctx) {
    const ys = clean.map(p => (hasToken(p) ? 1 : 0)), splits = buildSplits(clean, p => p.tvl_usd, false);
    const run = feats => runSplits(splits, clean.length, (tr, te, out) => {
      const om = fitLaunchModel(tr.map(i => clean[i]), feats, ctx);
      te.forEach(i => (out[i] = launchProbability(clean[i], om, ctx)));
    }, pred => classificationScore(ys, pred));
    const core = LAUNCH_FEATURES;
    const rows = [
      ['Base rate (intercept only)', 'NULL', []],
      ['Age survival: first year, maturity, undated', 'CORE', core.slice(0, 3)],
      ['+ hierarchical maturity-weighted category EB', 'CORE', core.slice(0, 4)],
      ['+ ln(TVL) launch propensity', 'CORE', core],
      ['+ raw 7d TVL change (reverse-causality audit)', 'AUDITED', [...core, 'raw_7d']],
      ['+ ln(1 + chains)', 'AUTO', [...core, 'log_chains']],
      ['Placebo: slug length', 'NOISE', [...core, 'slug_length']],
      ['Placebo: slug hash', 'NOISE', [...core, 'slug_hash']],
    ].map(([term, mode, feats]) => [term, mode, run(feats)]);
    const ref = rows[3][2], { cv10, cv5, wf } = ref;
    return {
      features: core, n_clean: clean.length, n_wf_test: splits.wf[0][1].length, calibration_bins: cv10.reliability,
      tests: rows.map(([term, mode, r]) => ({
        term, status: gateStatus(mode, r, ref, 'brier', 0.001, r.wf.auc > wf.auc),
        brier_10: r.cv10.brier, brier_5: r.cv5.brier, auc_10: r.cv10.auc, auc_wf: r.wf.auc, ece_10: r.cv10.ece,
      })),
      brier_10: cv10.brier, brier_5: cv5.brier, auc_10: cv10.auc, auc_5: cv5.auc, auc_wf: wf.auc, ece_10: cv10.ece,
    };
  }

  function computeBootstrapRanks(cands, peers, clean, valSpec, bands, ctx) {
    let seed = META.bootstrap_seed;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const draw = xs => xs.map(() => xs[floor(rnd() * xs.length)]);
    const ranks = Object.fromEntries(cands.map(p => [p.slug, []]));
    for (let b = 0; b < META.bootstrap_draws; b++) {
      const vm = fitValuation(draw(peers), valSpec), om = fitLaunchModel(draw(clean), LAUNCH_FEATURES, ctx);
      cands.map(p => ({ slug: p.slug, v: scoreProtocol(p, vm, om, bands, ctx).implied_value_usd }))
        .sort((x, y) => y.v - x.v || compareSlugs(x.slug, y.slug))
        .forEach((it, i) => ranks[it.slug].push(i + 1));
    }
    const q = (s, p) => s[round(p * (s.length - 1))];
    return Object.fromEntries(Object.entries(ranks).map(([slug, ls]) => [slug, {
      rank_lo: q(asc(ls), 0.1), rank_hi: q(asc(ls), 0.9),
      top10_pct: round((100 * ls.filter(r => r <= 10).length) / ls.length),
    }]));
  }

  function nearestCleanPeers(p, peers, count = 4) {
    const dist = q => abs(log(q.tvl_usd / p.tvl_usd)) +
      (q.category === p.category ? 0 : sectorOf(q.category) === sectorOf(p.category) ? 1.8 : 4);
    return peers.map(q => ({ q, d: dist(q) }))
      .sort((a, b) => a.d - b.d || compareSlugs(a.q.slug, b.q.slug)).slice(0, count)
      .map(({ q }) => ({ slug: q.slug, name: q.name, category: q.category, tvl_usd: q.tvl_usd, mcap_usd: q.mcap_usd,
        mcap_to_tvl: round4(q.mcap_usd / q.tvl_usd) }));
  }

  const api = { starterLogValue, evaluateValuation, evaluateLaunchOdds, verifyLiveValuationPlacebos,
    computeBootstrapRanks, nearestCleanPeers };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TokenRadarAudit = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
