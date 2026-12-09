// Token Launch Radar engine (peer-hazard-v9): rules, Huber valuation, logit survival, splits, conformal bands,
// scoring. Node and the offline page run this one file, so board.json and the live re-score cannot drift.
(function (root) {
  'use strict';

  const META = {
    version: 'peer-hazard-v9', huber_delta: 1.345, sector_lambda: 3, odds_lambda: 2, eb_prior: 5,
    carry_grid: [0, 0.25, 0.5, 1, 2, 4], carry_tolerance: 0.005, flow_bounds: [-35, 60],
    survival_tau_days: 730, horizon_days: 730, wf_min_dated: 20, bootstrap_draws: 40, bootstrap_seed: 20261114,
  };
  // Watchlist exclusion rules from input/README.md.
  const EXCL = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
  const SECTOR_RULES = [
    ['trading', /dex|deriv|perp|option|predict|synthet|basis/], ['credit', /lend|cdp|collateral/],
    ['yield', /yield|farm|curator|allocator|liquid|restak|stak/], ['rwa_stable', /rwa|stable|pay/],
    ['infra', /bridge|chain|cross|^cex$/],
  ];
  const SECTORS = SECTOR_RULES.map(([name]) => name);
  const LAUNCH_FEATURES = ['first_year', 'maturity', 'undated', 'cat_eb', 'log_tvl'];

  const { log, exp, abs, max, min, round, sqrt, floor, ceil } = Math;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const round4 = v => round(v * 1e4) / 1e4;
  const compareSlugs = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const sigmoid = z => (z >= 0 ? 1 / (1 + exp(-z)) : exp(z) / (1 + exp(z)));
  const logit = p => log(p / (1 - p));
  const sum = (xs, fn) => xs.reduce((acc, x, i) => acc + fn(x, i), 0);
  const dot = (row, coef) => sum(row, (v, j) => v * coef[j]);
  const asc = xs => xs.slice().sort((a, b) => a - b);
  const hasToken = p => p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
  const sectorOf = c => (SECTOR_RULES.find(([, re]) => re.test((c || '').toLowerCase())) || ['other'])[0];

  function median(xs) {
    const s = asc(xs);
    const m = s.length >> 1;
    return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function ageDays(asOf, listedAt) {
    const d = listedAt ? floor((Date.parse(asOf) - Date.parse(listedAt)) / 864e5) : NaN;
    return Number.isFinite(d) ? max(0, d) : null;
  }

  function exclusionReason(p) {
    if (p.category && EXCL.has(p.category)) return 'Category: ' + p.category;
    if (/\s([Vv]\d+(\.\d+)?|\d+\.\d+)$/.test(p.name)) return 'Versioned release';
    if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'Wrapped/staked product';
    if (/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i.test(p.name)) return 'Exchange product';
    return null;
  }

  // Tokenless rule-clean protocols >= floor missing from the watchlist sit under a hidden parentProtocol.
  function classifyUniverse(snap) {
    const wl = new Set(snap.watchlist);
    const L = { watchlist: [], early: [], rule_excluded: [], parent_held: [], peers: [], live_excluded_priced: [],
      live_unpriced: [], clean: [] };
    for (const p of snap.protocols) {
      const why = exclusionReason(p);
      const live = hasToken(p);
      const parent = !live && !why && !wl.has(p.slug) && p.tvl_usd >= snap.floor_usd;
      if (live) (!(p.mcap_usd > 0) ? L.live_unpriced : why ? L.live_excluded_priced : L.peers).push(p);
      else if (wl.has(p.slug)) L.watchlist.push(p);
      else if (why) L.rule_excluded.push({ p, reason: why });
      else if (parent) L.parent_held.push({ p, reason: 'Parent-linked: no token, >= floor, off watchlist' });
      else L.early.push(p);
      if (!why && !parent) L.clean.push(p);
    }
    return L;
  }

  function modelContext(snap) {
    const ages = snap.protocols.map(p => ageDays(snap.as_of, p.listed_at)).filter(a => a !== null);
    return { asOf: snap.as_of, legacyAge: max(0, ...ages) };
  }
  const ageOf = (p, ctx) => ageDays(ctx.asOf, p.listed_at) ?? ctx.legacyAge;

  function solveLinear(A, b) {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let c = 0; c < n; c++) {
      let pv = c;
      for (let r = c + 1; r < n; r++) if (abs(M[r][c]) > abs(M[pv][c])) pv = r;
      [M[c], M[pv]] = [M[pv], M[c]];
      const lead = M[c][c];
      if (abs(lead) < 1e-12) continue;
      for (let j = c; j <= n; j++) M[c][j] /= lead;
      for (let r = 0; r < n; r++) if (r !== c && M[r][c]) for (let j = n; j >= c; j--) M[r][j] -= M[r][c] * M[c][j];
    }
    return M.map(row => row[n]);
  }

  // Solves (X'WX + diag(pen)) b = X't - shift; shared by Huber IRLS and the logit Newton step.
  function weightedSolve(X, w, t, pen, shift = []) {
    const d = pen.length;
    const up = new Float64Array(d * d);
    const rhs = pen.map((_, j) => -(shift[j] || 0));
    for (let i = 0; i < X.length; i++) {
      for (let j = 0; j < d; j++) {
        rhs[j] += X[i][j] * t[i];
        for (let k = j; k < d; k++) up[j * d + k] += w[i] * X[i][j] * X[i][k];
      }
    }
    return solveLinear(pen.map((p, j) => pen.map((_, k) => up[min(j, k) * d + max(j, k)] + (j === k ? p : 0))), rhs);
  }

  // Huber IRLS ridge: robust-sigma weights damp extreme peer Mcap/TVL outliers.
  function fitHuberRidge(X, y, pen) {
    let w = y.map(() => 1);
    let b = pen.map(() => 0);
    for (let it = 0; it < 30; it++) {
      const next = weightedSolve(X, w, y.map((v, i) => v * w[i]), pen);
      const moved = max(...next.map((v, j) => abs(v - b[j])));
      b = next;
      const res = X.map((r, i) => abs(y[i] - dot(r, b)));
      const cut = META.huber_delta * max(0.1, 1.4826 * median(res));
      w = res.map(r => (r <= cut ? 1 : cut / r));
      if (moved < 1e-6) break;
    }
    return b;
  }

  // Market-relative 7d flow neutralizes market-wide drawdowns before TVL is carried forward.
  const relativeFlow = (p, m) => clamp((p.change_7d ?? m) - m, ...META.flow_bounds);
  const forwardTvl = (p, carry, m) => max(1, p.tvl_usd * (1 + (carry * relativeFlow(p, m)) / 100));
  const marketFlow = ps => median(ps.map(p => p.change_7d).filter(g => g !== null));

  // Leave-one-out EB lift, category -> sector -> base; young categories get a stronger prior.
  function categoryLift(p, s, own) {
    const cat = p.category || 'Other';
    const [dh, dt] = own === undefined ? [0, 0] : [own, 1];
    const [sh, st] = s.sec_cnt[sectorOf(p.category)] || [0, 0];
    const [ch, ct] = s.cat_cnt[cat] || [0, 0];
    const [ageSum, ageN] = s.cat_age[cat] || [365, 1];
    const secRate = (sh - dh + s.eb_prior * s.base_rate) / (st - dt + s.eb_prior);
    const prior = s.eb_prior * max(1, 365 / max(120, ageSum / max(1, ageN)));
    return logit((ch - dh + prior * secRate) / (ct - dt + prior)) - logit(s.base_rate);
  }

  const FEATURES = {
    first_year: (p, a) => min(a, 365) / 365,
    maturity: (p, a, s) => 1 - exp(-max(0, a - 365) / s.tau),
    undated: p => (p.listed_at ? 0 : 1),
    cat_eb: (p, a, s, own) => categoryLift(p, s, own),
    log_tvl: p => log(max(1, p.tvl_usd)),
    raw_7d: p => clamp(p.change_7d ?? 0, -50, 100) / 100,
    log_chains: p => log(1 + p.chains.length),
    slug_length: p => p.slug.length / 10,
    slug_hash: p => [...p.slug].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 997, 0) / 997,
  };

  // ----- Sub-model A: conditional launch value on clean live-priced peers -----
  const VALUATION_SPEC = { log_tvl: true, sectors: true, carry: 0, extras: [] };
  const valRow = (p, spec, m) => [
    1, ...(spec.log_tvl ? [log(forwardTvl(p, spec.carry, m))] : []),
    ...(spec.sectors ? SECTORS.map(s => (sectorOf(p.category) === s ? 1 : 0)) : []),
    ...spec.extras.map(n => FEATURES[n](p)),
  ];

  function fitValuation(peers, spec) {
    const m = marketFlow(peers);
    const X = peers.map(p => valRow(p, spec, m));
    const pen = X[0].map((_, j) => (spec.sectors && j >= 2 && j < 7 ? META.sector_lambda : 0));
    const coef = fitHuberRidge(X, peers.map(p => log(p.mcap_usd)), pen);
    const off = spec.sectors ? coef.slice(2, 7) : [0, 0, 0, 0, 0];
    const mult = SECTORS.map((s, i) => [s, round4(exp(off[i]))]);
    return { spec, coef, carry: spec.carry, market_g7: round4(m), n_peers: peers.length,
      tvl_elasticity: spec.log_tvl ? coef[1] : 0, sector_multipliers: Object.fromEntries([...mult, ['other', 1]]) };
  }
  const predictLogValue = (p, vm) => dot(valRow(p, vm.spec, vm.market_g7), vm.coef);

  // [train, test] pairs: 10-fold, 5-fold stratified, walk-forward (expanding: each dated row is predicted
  // from undated + strictly earlier-listed rows; static: oldest 60% vs newest 40%).
  function buildSplits(xs, scale, expanding) {
    const idx = xs.map((_, i) => i);
    const strat = [];
    idx.slice().sort((a, b) => scale(xs[a]) - scale(xs[b]) || a - b).forEach((i, pos) => (strat[i] = pos % 5));
    const kFold = (k, fold) => Array.from({ length: k }, (_, f) => [
      idx.filter(i => fold(i) !== f), idx.filter(i => fold(i) === f)]);
    const at = i => xs[i].listed_at;
    const dated = idx.filter(at).sort((a, b) => compareSlugs(at(a), at(b)) || compareSlugs(xs[a].slug, xs[b].slug));
    const undated = idx.filter(i => !at(i));
    const k0 = META.wf_min_dated;
    const test = dated.slice(floor(dated.length * 0.6));
    const wf = expanding
      ? dated.slice(k0).map((t, k) => [[...undated, ...dated.slice(0, k0 + k).filter(i => at(i) < at(t))], [t]])
      : [[idx.filter(i => !test.includes(i)), test]];
    return { cv10: kFold(10, i => i % 10), cv5: kFold(5, i => strat[i]), wf };
  }

  // Finite-sample split-conformal quantiles of sorted log-residuals.
  function conformalQuantiles(s) {
    const n = s.length;
    const lo = q => s[max(0, floor(q * (n + 1)) - 1)];
    const hi = q => s[min(n - 1, ceil(q * (n + 1)) - 1)];
    return { p10: lo(0.1), p25: lo(0.25), p50: median(s), p75: hi(0.75), p90: hi(0.9) };
  }

  // Nested coverage: outer 10-CV folds vs quantiles of inner 5-fold OOF residuals only.
  function conformalCoverage(peers, spec) {
    const resid = (train, test, out) => {
      const vm = fitValuation(train.map(i => peers[i]), spec);
      test.forEach(i => out.push(log(peers[i].mcap_usd) - predictLogValue(peers[i], vm)));
    };
    let [hits50, hits80] = [0, 0];
    for (const [train, test] of buildSplits(peers, () => 0).cv10) {
      const [inner, outer] = [[], []];
      for (let f = 0; f < 5; f++) {
        resid(train.filter((_, k) => k % 5 !== f), train.filter((_, k) => k % 5 === f), inner);
      }
      const q = conformalQuantiles(asc(inner));
      resid(train, test, outer);
      hits50 += outer.filter(r => r >= q.p25 && r <= q.p75).length;
      hits80 += outer.filter(r => r >= q.p10 && r <= q.p90).length;
    }
    const n = peers.length;
    return { n, hits50, cov50: round4(hits50 / n), hits80, cov80: round4(hits80 / n) };
  }

  // ----- Sub-model B: penalized logit survival F(age) on clean protocols -----
  const oddsRow = (p, s, ctx, shift, own) => [1, ...s.features.map(n => FEATURES[n](p, ageOf(p, ctx) + shift, s, own))];
  const scaleRow = (row, mu, sd) => row.map((v, j) => (j ? (v - mu[j]) / sd[j] : 1));

  // Newton-IRLS, L2 lambda on standardized slopes (1e-6 on the intercept).
  function fitLaunchModel(train, features, ctx) {
    const ys = train.map(p => (hasToken(p) ? 1 : 0));
    const s = {
      features, tau: META.survival_tau_days, eb_prior: META.eb_prior, lambda: META.odds_lambda,
      legacy_age: ctx.legacyAge, base_rate: clamp(sum(ys, y => y) / train.length, 0.05, 0.95),
      sec_cnt: {}, cat_cnt: {}, cat_age: {},
    };
    const tally = (m, k, v) => {
      m[k] = m[k] || [0, 0];
      m[k][0] += v;
      m[k][1] += 1;
    };
    train.forEach((p, i) => {
      tally(s.sec_cnt, sectorOf(p.category), ys[i]);
      tally(s.cat_cnt, p.category || 'Other', ys[i]);
      tally(s.cat_age, p.category || 'Other', ageOf(p, ctx));
    });
    const raw = train.map((p, i) => oddsRow(p, s, ctx, 0, ys[i]));
    const mu = raw[0].map((_, j) => (j ? sum(raw, r => r[j]) / raw.length : 0));
    const sd = mu.map((m, j) => (j ? sqrt(sum(raw, r => (r[j] - m) ** 2) / raw.length) || 1 : 1));
    const X = raw.map(r => scaleRow(r, mu, sd));
    const pen = mu.map((_, j) => (j ? META.odds_lambda : 1e-6));
    let th = pen.map(() => 0);
    for (let it = 0; it < 25; it++) {
      const f = X.map(r => clamp(sigmoid(dot(r, th)), 1e-9, 1 - 1e-9));
      const step = weightedSolve(X, f.map(v => v * (1 - v)), ys.map((y, i) => y - f[i]), pen,
        th.map((v, j) => pen[j] * v));
      th = th.map((v, j) => v + step[j]);
      if (max(...step.map(abs)) < 1e-6) break;
    }
    return { ...s, mu, sd, weights: th, n_train: train.length };
  }
  const launchProbability = (p, om, ctx, shift = 0) =>
    sigmoid(dot(scaleRow(oddsRow(p, om, ctx, shift), om.mu, om.sd), om.weights));

  // Conditional 2-year launch hazard H_2y = (F(age + 730d) - F(age)) / (1 - F(age)).
  function launchHazard(p, om, ctx) {
    const fNow = launchProbability(p, om, ctx, 0);
    const f2y = launchProbability(p, om, ctx, META.horizon_days);
    return { f_now: fNow, f_2y: f2y, hazard: clamp((f2y - fNow) / max(0.05, 1 - fNow), 0.01, 0.95) };
  }

  // Combines both sub-models: implied_value_usd = V_cond x H_2y.
  function scoreProtocol(p, vm, om, bands, ctx) {
    const v = max(1, round(exp(predictLogValue(p, vm))));
    const h = launchHazard(p, om, ctx);
    const band = k => max(1, round(v * bands[k]));
    return {
      tvl_fwd_usd: round(forwardTvl(p, vm.carry, vm.market_g7)), rel_7d: round4(relativeFlow(p, vm.market_g7)),
      v_cond_usd: v, v_p10_usd: band('p10'), v_p25_usd: band('p25'), v_p75_usd: band('p75'), v_p90_usd: band('p90'),
      f_now: round4(h.f_now), f_2y: round4(h.f_2y), hazard_2y: round4(h.hazard),
      implied_value_usd: max(1, round(v * h.hazard)),
    };
  }

  // Median-TVL candidate re-aged for the 3 most common candidate categories.
  function hazardAgeCurve(cands, om, ctx) {
    const counts = {};
    cands.forEach(p => (counts[p.category || 'Other'] = (counts[p.category || 'Other'] || 0) + 1));
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1] || compareSlugs(a[0], b[0])).slice(0, 3);
    const tvl = asc(cands.map(p => p.tvl_usd))[cands.length >> 1];
    return top.map(([category]) => ({ category, tvl_usd: tvl, points: [30, 180, 365, 730, 1460].map(age => {
      const listed = new Date(Date.parse(ctx.asOf) - age * 864e5).toISOString().slice(0, 10);
      const h = launchHazard({ slug: 'probe', category, chains: [], tvl_usd: tvl, listed_at: listed }, om, ctx);
      return { age_days: age, f_now: round4(h.f_now), f_2y: round4(h.f_2y), hazard_2y: round4(h.hazard) };
    }) }));
  }

  // Highest-TVL protocols kept off the board, per lane.
  function summarizeGuardedGiants(lanes, count = 5) {
    const top = xs => xs.slice().sort((a, b) => b.p.tvl_usd - a.p.tvl_usd || compareSlugs(a.p.slug, b.p.slug))
      .slice(0, count).map(({ p }) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd }));
    const live = [...lanes.peers, ...lanes.live_excluded_priced, ...lanes.live_unpriced];
    return {
      live_token: top(live.map(p => ({ p }))),
      rule_excluded: top(lanes.rule_excluded), parent_held: top(lanes.parent_held),
      parent_count: lanes.parent_held.length, parent_tvl_usd: sum(lanes.parent_held, e => e.p.tvl_usd),
    };
  }

  // 32-bit FNV-1a over slug:v_cond_usd:hazard_2y:implied_value_usd of every row.
  function boardDigest(rows) {
    let h = 0x811c9dc5;
    for (const r of rows) {
      const s = `${r.slug}:${r.v_cond_usd}:${r.hazard_2y}:${r.implied_value_usd}|`;
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }

  const api = {
    MODEL_META: META, SECTORS, LAUNCH_FEATURES, VALUATION_SPEC, round4, median, compareSlugs, ageDays, sectorOf,
    hasToken, exclusionReason, classifyUniverse, modelContext, fitValuation, predictLogValue, buildSplits,
    conformalQuantiles, conformalCoverage, fitLaunchModel, launchProbability, launchHazard, scoreProtocol,
    hazardAgeCurve, summarizeGuardedGiants, boardDigest,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TokenRadarModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
