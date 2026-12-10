// Token Launch Radar engine (peer-hazard-v10): rules, Huber valuation, logit survival, splits, conformal bands.
(function (root) {
  'use strict';

  const META = {
    version: 'peer-hazard-v10', huber_delta: 1.345, sector_lambda: 3, odds_lambda: 2, eb_prior: 5,
    carry_grid: [0, 0.25, 0.5, 1, 2, 4], carry_tolerance: 0.005, flow_bounds: [-35, 60],
    survival_tau_days: 730, horizon_days: 730, wf_min_dated: 20, bootstrap_draws: 40, bootstrap_seed: 20261114,
  };
  const EXCL = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
  const SECTOR_RULES = [
    ['trading', /dex|deriv|perp|option|predict|synthet|basis/], ['credit', /lend|cdp|collateral/],
    ['yield', /yield|farm|curator|allocator|liquid|restak|stak/], ['rwa_stable', /rwa|stable|pay/],
    ['infra', /bridge|chain|cross|^cex$/],
  ];
  const SECTORS = SECTOR_RULES.map(([n]) => n);
  const LAUNCH_FEATURES = ['first_year', 'maturity', 'undated', 'cat_eb', 'log_tvl'];

  const { log, exp, abs, max, min, round, sqrt, floor, ceil } = Math;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const round4 = v => round(v * 1e4) / 1e4;
  const compareSlugs = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const sigmoid = z => (z >= 0 ? 1 / (1 + exp(-z)) : exp(z) / (1 + exp(z)));
  const logit = p => log(p / (1 - p));
  const sum = (xs, fn = x => x) => xs.reduce((a, x, i) => a + fn(x, i), 0);
  const dot = (r, c) => sum(r, (v, j) => v * c[j]);
  const asc = xs => xs.slice().sort((a, b) => a - b);
  const hasToken = p => p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
  const sectorOf = c => (SECTOR_RULES.find(([, re]) => re.test((c || '').toLowerCase())) || ['other'])[0];

  function median(xs) {
    const s = asc(xs), m = s.length >> 1;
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

  function classifyUniverse(snap) {
    const wl = new Set(snap.watchlist);
    const L = { watchlist: [], early: [], rule_excluded: [], parent_held: [], peers: [], live_excluded_priced: [],
      live_unpriced: [], clean: [] };
    for (const p of snap.protocols) {
      const why = exclusionReason(p), live = hasToken(p);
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
    const n = b.length, M = A.map((row, i) => [...row, b[i]]);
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

  function weightedSolve(X, w, t, pen, shift = []) {
    const d = pen.length, up = new Float64Array(d * d), rhs = pen.map((_, j) => -(shift[j] || 0));
    for (let i = 0; i < X.length; i++) {
      for (let j = 0; j < d; j++) {
        rhs[j] += X[i][j] * t[i];
        for (let k = j; k < d; k++) up[j * d + k] += w[i] * X[i][j] * X[i][k];
      }
    }
    return solveLinear(pen.map((p, j) => pen.map((_, k) => up[min(j, k) * d + max(j, k)] + (j === k ? p : 0))), rhs);
  }

  function fitHuberRidge(X, y, pen) {
    let w = y.map(() => 1), b = pen.map(() => 0);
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

  const relativeFlow = (p, m) => clamp((p.change_7d ?? m) - m, ...META.flow_bounds);
  const forwardTvl = (p, carry, m) => max(1, p.tvl_usd * (1 + (carry * relativeFlow(p, m)) / 100));
  const marketFlow = ps => median(ps.map(p => p.change_7d).filter(g => g !== null));

  function categoryLift(p, s, own) {
    const cat = p.category || 'Other', [dh, dt] = own === undefined ? [0, 0] : [own, 1];
    const [sh, st] = s.sec_cnt[sectorOf(p.category)] || [0, 0], [ch, ct] = s.cat_cnt[cat] || [0, 0];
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

  // Baseline spec: dashboard/audit.js runs META.carry_grid over BASE_VALUATION_SPEC and selects carry: 0.5w.
  const BASE_VALUATION_SPEC = { log_tvl: true, sectors: true, carry: 0, extras: [] };
  const valRow = (p, spec, m) => [
    1, ...(spec.log_tvl ? [log(forwardTvl(p, spec.carry, m))] : []),
    ...(spec.sectors ? SECTORS.map(s => (sectorOf(p.category) === s ? 1 : 0)) : []),
    ...spec.extras.map(n => FEATURES[n](p)),
  ];

  function fitValuation(peers, spec) {
    const m = marketFlow(peers), X = peers.map(p => valRow(p, spec, m));
    const pen = X[0].map((_, j) => (spec.sectors && j >= 2 && j < 7 ? META.sector_lambda : 0));
    const coef = fitHuberRidge(X, peers.map(p => log(p.mcap_usd)), pen);
    const off = spec.sectors ? coef.slice(2, 7) : [0, 0, 0, 0, 0];
    return {
      spec, coef, carry: spec.carry, market_g7: round4(m), n_peers: peers.length,
      tvl_elasticity: spec.log_tvl ? coef[1] : 0,
      sector_multipliers: Object.fromEntries([...SECTORS.map((s, i) => [s, round4(exp(off[i]))]), ['other', 1]]),
    };
  }
  const predictLogValue = (p, vm) => dot(valRow(p, vm.spec, vm.market_g7), vm.coef);

  function buildSplits(xs, scale, expanding) {
    const idx = xs.map((_, i) => i), strat = [];
    idx.slice().sort((a, b) => scale(xs[a]) - scale(xs[b]) || a - b).forEach((i, pos) => (strat[i] = pos % 5));
    const kFold = (k, fold) => Array.from({ length: k }, (_, f) => [
      idx.filter(i => fold(i) !== f), idx.filter(i => fold(i) === f)]);
    const at = i => xs[i].listed_at;
    const dated = idx.filter(at).sort((a, b) => compareSlugs(at(a), at(b)) || compareSlugs(xs[a].slug, xs[b].slug));
    const undated = idx.filter(i => !at(i)), k0 = META.wf_min_dated, test = dated.slice(floor(dated.length * 0.6));
    const wf = expanding
      ? dated.slice(k0).map((t, k) => [[...undated, ...dated.slice(0, k0 + k).filter(i => at(i) < at(t))], [t]])
      : [[idx.filter(i => !test.includes(i)), test]];
    return { cv10: kFold(10, i => i % 10), cv5: kFold(5, i => strat[i]), wf };
  }

  function conformalQuantiles(s) {
    const n = s.length, lo = q => s[max(0, floor(q * (n + 1)) - 1)], hi = q => s[min(n - 1, ceil(q * (n + 1)) - 1)];
    return { p10: lo(0.1), p25: lo(0.25), p50: median(s), p75: hi(0.75), p90: hi(0.9) };
  }

  function conformalCoverage(peers, spec) {
    const resid = (tr, te, out) => {
      const vm = fitValuation(tr.map(i => peers[i]), spec);
      te.forEach(i => out.push(log(peers[i].mcap_usd) - predictLogValue(peers[i], vm)));
    };
    let [hits50, hits80] = [0, 0];
    for (const [tr, te] of buildSplits(peers, () => 0).cv10) {
      const [inner, outer] = [[], []];
      for (let f = 0; f < 5; f++) resid(tr.filter((_, k) => k % 5 !== f), tr.filter((_, k) => k % 5 === f), inner);
      const q = conformalQuantiles(asc(inner));
      resid(tr, te, outer);
      hits50 += outer.filter(r => r >= q.p25 && r <= q.p75).length;
      hits80 += outer.filter(r => r >= q.p10 && r <= q.p90).length;
    }
    const n = peers.length;
    return { n, hits50, cov50: round4(hits50 / n), hits80, cov80: round4(hits80 / n) };
  }

  const oddsRow = (p, s, ctx, shift, own) => [1, ...s.features.map(n => FEATURES[n](p, ageOf(p, ctx) + shift, s, own))];
  const scaleRow = (row, mu, sd) => row.map((v, j) => (j ? (v - mu[j]) / sd[j] : 1));

  function fitLaunchModel(train, features, ctx) {
    const ys = train.map(p => (hasToken(p) ? 1 : 0));
    const s = {
      features, tau: META.survival_tau_days, eb_prior: META.eb_prior, lambda: META.odds_lambda,
      legacy_age: ctx.legacyAge, base_rate: clamp(sum(ys) / train.length, 0.05, 0.95),
      sec_cnt: {}, cat_cnt: {}, cat_age: {},
    };
    const tally = (m, k, v) => { const c = (m[k] = m[k] || [0, 0]); c[0] += v; c[1] += 1; };
    train.forEach((p, i) => {
      tally(s.sec_cnt, sectorOf(p.category), ys[i]);
      tally(s.cat_cnt, p.category || 'Other', ys[i]);
      tally(s.cat_age, p.category || 'Other', ageOf(p, ctx));
    });
    const raw = train.map((p, i) => oddsRow(p, s, ctx, 0, ys[i]));
    const mu = raw[0].map((_, j) => (j ? sum(raw, r => r[j]) / raw.length : 0));
    const sd = mu.map((m, j) => (j ? sqrt(sum(raw, r => (r[j] - m) ** 2) / raw.length) || 1 : 1));
    const X = raw.map(r => scaleRow(r, mu, sd)), pen = mu.map((_, j) => (j ? META.odds_lambda : 1e-6));
    let th = pen.map(() => 0);
    for (let it = 0; it < 25; it++) {
      const f = X.map(r => clamp(sigmoid(dot(r, th)), 1e-9, 1 - 1e-9));
      const step = weightedSolve(
        X, f.map(v => v * (1 - v)), ys.map((y, i) => y - f[i]), pen, th.map((v, j) => pen[j] * v));
      th = th.map((v, j) => v + step[j]);
      if (max(...step.map(abs)) < 1e-6) break;
    }
    return { ...s, mu, sd, weights: th, n_train: train.length };
  }
  const launchProbability = (p, om, ctx, shift = 0) =>
    sigmoid(dot(scaleRow(oddsRow(p, om, ctx, shift), om.mu, om.sd), om.weights));

  function launchHazard(p, om, ctx) {
    const fNow = launchProbability(p, om, ctx, 0), f2y = launchProbability(p, om, ctx, META.horizon_days);
    return { f_now: fNow, f_2y: f2y, hazard: clamp((f2y - fNow) / max(0.05, 1 - fNow), 0.01, 0.95) };
  }

  function scoreProtocol(p, vm, om, bands, ctx) {
    const v = max(1, round(exp(predictLogValue(p, vm)))), h = launchHazard(p, om, ctx);
    const band = k => max(1, round(v * bands[k]));
    return {
      tvl_fwd_usd: round(forwardTvl(p, vm.carry, vm.market_g7)), rel_7d: round4(relativeFlow(p, vm.market_g7)),
      v_cond_usd: v, v_p10_usd: band('p10'), v_p25_usd: band('p25'), v_p75_usd: band('p75'), v_p90_usd: band('p90'),
      f_now: round4(h.f_now), f_2y: round4(h.f_2y), hazard_2y: round4(h.hazard),
      implied_value_usd: max(1, round(v * h.hazard)),
    };
  }

  function boardDigest(rows) {
    let h = 0x811c9dc5;
    for (const r of rows) {
      const s = `${r.slug}:${r.v_cond_usd}:${r.hazard_2y}:${r.implied_value_usd}|`;
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }

  const api = {
    MODEL_META: META, SECTORS, LAUNCH_FEATURES, BASE_VALUATION_SPEC, clamp, sum, asc, round4, median, compareSlugs,
    ageDays, sectorOf, hasToken, exclusionReason, classifyUniverse, modelContext, fitValuation, predictLogValue,
    buildSplits, conformalQuantiles, conformalCoverage, fitLaunchModel, launchProbability, launchHazard, scoreProtocol,
    boardDigest,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TokenRadarModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
