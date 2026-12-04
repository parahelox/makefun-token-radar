// Token Launch Radar — Huber peer valuation, L2 logistic 2-year launch hazard, and double-gate CV.
// Single source of truth executed by main.ts (via lib/pipeline.ts) and verified live in the browser.
(function (root) {
  'use strict';

  const DAY_MS = 86400000, SECTORS = ['trading', 'credit', 'yield_stake', 'rwa_stable', 'infra_cex'];
  const SECTOR_LABELS = { trading: 'Trading & Basis', credit: 'Credit & CDP', yield_stake: 'Yield & Curators', rwa_stable: 'RWA & Stable', infra_cex: 'Infra & Chains', other: 'Other DeFi' };
  const EXCL_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
  const VERSION_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/, WRAPPED_RE = /\b(wrapped|staked|staking)\b/i;
  const EXCHANGE_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
  const MODEL_META = { version: 'peer-hazard-v4', val_lambda_sector: 3, val_huber_delta: 1.345, odds_eb_prior: 5, odds_l2_lambda: 2, hazard_horizon_days: 730, legacy_age_days: 1460 };
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v), r4 = (v) => Math.round(v * 1e4) / 1e4;
  const cmpSlug = (a, b) => (a < b ? -1 : a > b ? 1 : 0), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const sigmoid = (z) => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)));
  const quant = (s, q) => (s.length ? s[clamp(Math.floor(q * (s.length - 1)), 0, s.length - 1)] : 0);
  const median = (a) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
  const slugHash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 997; return h / 997; };
  const hasRecordedToken = (p) => !(p.mcap_usd === null && p.gecko_id === null && p.symbol === null);
  const ageDays = (asOf, dt) => { if (!dt) return null; const a = Date.parse(asOf + 'T00:00:00Z'), b = Date.parse(dt + 'T00:00:00Z'); return isFinite(a) && isFinite(b) ? Math.max(0, Math.floor((a - b) / DAY_MS)) : null; };
  const exclusionReason = (p) => p.category && EXCL_CATS.has(p.category) ? 'Category: ' + p.category
    : VERSION_RE.test(p.name) ? 'Versioned release' : WRAPPED_RE.test(p.name) ? 'Wrapped/staked asset'
    : EXCHANGE_RE.test(p.name) ? 'Exchange product' : null;
  const sectorOf = (cat) => {
    const c = (cat || '').toLowerCase();
    return /dex|deriv|perp|option|predict|synthet|basis/.test(c) ? 'trading'
      : /lend|cdp|collateral/.test(c) ? 'credit' : /yield|farm|curator|allocator|liquid|restak|stak/.test(c) ? 'yield_stake'
      : /rwa|stable|pay/.test(c) ? 'rwa_stable' : /bridge|chain|cross|^cex$/.test(c) ? 'infra_cex' : 'other';
  };
  const mat = (d) => Array.from({ length: d }, () => Array(d).fill(0));

  function solveLinear(A, b) {
    const n = A.length, M = A.map((r, i) => r.concat([b[i]]));
    for (let c = 0; c < n; c++) {
      let pv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[pv][c])) pv = r;
      [M[c], M[pv]] = [M[pv], M[c]];
      const d = M[c][c];
      if (Math.abs(d) < 1e-12) continue;
      for (let j = c; j <= n; j++) M[c][j] /= d;
      for (let k = 0; k < n; k++) if (k !== c) { const f = M[k][c]; for (let j = c; j <= n; j++) M[k][j] -= f * M[c][j]; }
    }
    return M.map((r) => r[n]);
  }

  // Huber IRLS: unpenalized intercept & log-TVL, L2-shrunk sector offsets.
  function fitHuberIRLS(X, y, pen, delta, iters) {
    const n = X.length, d = X[0].length;
    let w = Array(n).fill(1), b = Array(d).fill(0);
    for (let it = 0; it < (iters || 25); it++) {
      const A = mat(d), rhs = Array(d).fill(0);
      for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) {
        rhs[j] += w[i] * X[i][j] * y[i];
        for (let k = 0; k < d; k++) A[j][k] += w[i] * X[i][j] * X[i][k];
      }
      for (let j = 0; j < d; j++) A[j][j] += pen[j] || 0;
      b = solveLinear(A, rhs);
      const aR = y.map((yi, i) => Math.abs(yi - dot(X[i], b))), th = (delta || 1.345) * Math.max(0.1, median(aR) * 1.4826);
      w = aR.map((r) => (r <= th ? 1 : th / r));
    }
    return b;
  }

  // L2 Newton-IRLS logistic regression (intercept unpenalized).
  function fitLogisticL2(X, y, lam, iters) {
    const n = X.length, d = X[0].length, b = Array(d).fill(0);
    const p0 = clamp(y.reduce((a, c) => a + c, 0) / Math.max(1, n), 1e-4, 1 - 1e-4);
    b[0] = Math.log(p0 / (1 - p0));
    for (let it = 0; it < (iters || 20); it++) {
      const H = mat(d), g = Array(d).fill(0);
      for (let i = 0; i < n; i++) {
        const pr = sigmoid(dot(X[i], b)), wi = Math.max(1e-6, pr * (1 - pr)), err = y[i] - pr;
        for (let j = 0; j < d; j++) { g[j] += X[i][j] * err; for (let k = 0; k < d; k++) H[j][k] += wi * X[i][j] * X[i][k]; }
      }
      for (let j = 1; j < d; j++) { H[j][j] += lam; g[j] -= lam * b[j]; }
      const st = solveLinear(H, g);
      let mx = 0;
      for (let j = 0; j < d; j++) { b[j] += st[j]; mx = Math.max(mx, Math.abs(st[j])); }
      if (mx < 1e-6) break;
    }
    return b;
  }

  // Partition all protocols into 6 mutually exclusive lanes (zero overlap, 100% conserved).
  function classifyUniverse(snap) {
    const wl = new Set(snap.watchlist);
    const lanes = { watchlist: [], early: [], inferred_parent: [], excluded: [], live_priced: [], live_unpriced: [], clean_all: [] };
    for (const p of snap.protocols) {
      const excl = exclusionReason(p);
      if (!excl) lanes.clean_all.push(p);
      if (hasRecordedToken(p)) (p.mcap_usd !== null && p.mcap_usd > 0 ? lanes.live_priced : lanes.live_unpriced).push(p);
      else if (wl.has(p.slug)) lanes.watchlist.push(p);
      else if (excl) lanes.excluded.push({ p, reason: excl });
      else if (p.tvl_usd >= snap.floor_usd) lanes.inferred_parent.push({ p, reason: 'Inferred parentProtocol (>= $50M, off watchlist)' });
      else lanes.early.push(p);
    }
    return lanes;
  }

  function buildRow(p, cols, st, isTr, aOv, ndOv) {
    const r = [1], y = hasRecordedToken(p) ? 1 : 0;
    for (const c of cols) {
      if (c === 'logTvl') r.push(Math.log(Math.max(1, p.tvl_usd)));
      else if (c === 'sectors') { const s = sectorOf(p.category); SECTORS.forEach((k) => r.push(s === k ? 1 : 0)); }
      else if (c === 'logAge') r.push(Math.log(30 + ((aOv !== undefined ? aOv : ageDays(st.asOf, p.listed_at)) ?? st.medAge)));
      else if (c === 'noDate') r.push(ndOv !== undefined ? ndOv : (p.listed_at === null ? 1 : 0));
      else if (c === 'ebCat') {
        const pair = st.catMap[p.category || 'Other'] || [0, 0];
        const rt = (pair[0] - (isTr ? y : 0) + MODEL_META.odds_eb_prior * st.globalRate) / (pair[1] - (isTr ? 1 : 0) + MODEL_META.odds_eb_prior);
        r.push(Math.log(rt / (1 - rt)) - st.globalLogit);
      } else if (c === 'g7') r.push(clamp(p.change_7d ?? (st.medG7 || 0), -50, 100) / 100);
      else if (c === 'logCh') r.push(Math.log(1 + (p.chains ? p.chains.length : 0)));
      else r.push(c === 'noiseLen' ? p.slug.length / 10 : slugHash(p.slug));
    }
    return r;
  }

  function fitHuberValuation(peers, asOf) {
    const lam = MODEL_META.val_lambda_sector;
    const X = peers.map((p) => buildRow(p, ['logTvl', 'sectors'], { asOf, medAge: 700, medG7: 0 }));
    const beta = fitHuberIRLS(X, peers.map((p) => Math.log(p.mcap_usd)), [0, 0, lam, lam, lam, lam, lam], MODEL_META.val_huber_delta, 25);
    const mult = { other: 1 };
    SECTORS.forEach((s, i) => { mult[s] = r4(Math.exp(beta[2 + i])); });
    return { beta, intercept: beta[0], tvl_elasticity: beta[1], sector_offsets: beta.slice(2), sector_multipliers: mult, n_peers: peers.length };
  }

  const predictValLog = (p, vm) => {
    const idx = SECTORS.indexOf(sectorOf(p.category));
    return vm.intercept + vm.tvl_elasticity * Math.log(Math.max(1, p.tvl_usd)) + (idx >= 0 ? vm.sector_offsets[idx] : 0);
  };

  // Build-time double-gate 10-CV / 5-CV, placebo controls, 7d confounder audit & rank stability run in lib/cv.ts
  // calling the exact fitHuberIRLS, fitLogisticL2, buildRow, and scoreProtocol estimators defined here.

  function buildOddsStats(tr, asOf) {
    const ages = [], catMap = {};
    let tok = 0;
    for (const p of tr) {
      const a = ageDays(asOf, p.listed_at), y = hasRecordedToken(p) ? 1 : 0, c = p.category || 'Other';
      if (a !== null) ages.push(a);
      tok += y;
      const e = catMap[c] || (catMap[c] = [0, 0]);
      e[0] += y; e[1] += 1;
    }
    const gR = clamp(tok / Math.max(1, tr.length), 0.05, 0.95);
    return { asOf, medAge: median(ages) || 500, globalRate: gR, globalLogit: Math.log(gR / (1 - gR)), catMap };
  }

  function stdFit(rows) {
    const n = rows.length, d = rows[0].length, mu = Array(d).fill(0), sd = Array(d).fill(1);
    for (let j = 1; j < d; j++) {
      mu[j] = rows.reduce((s, r) => s + r[j], 0) / n;
      sd[j] = Math.sqrt(rows.reduce((s, r) => s + (r[j] - mu[j]) ** 2, 0) / n) || 1;
    }
    return { mu, sd };
  }
  const stdApp = (r, sc) => r.map((v, j) => (j === 0 ? 1 : (v - sc.mu[j]) / sc.sd[j]));

  function fitTokenOdds(clean, asOf) {
    const cols = ['logAge', 'noDate', 'ebCat', 'logTvl'], st = buildOddsStats(clean, asOf);
    const Xr = clean.map((p) => buildRow(p, cols, st, true)), sc = stdFit(Xr);
    const beta = fitLogisticL2(Xr.map((r) => stdApp(r, sc)), clean.map((p) => (hasRecordedToken(p) ? 1 : 0)), MODEL_META.odds_l2_lambda, 20);
    return { cols, beta, mu: sc.mu, sd: sc.sd, stats: st, n_clean: clean.length };
  }

  const predictOddsProb = (p, om, aOv, ndOv) => sigmoid(dot(stdApp(buildRow(p, om.cols, om.stats, false, aOv, ndOv), om), om.beta));

  // Conditional 2-year launch hazard: H_2y(a) = (F(a + 730) - F(a)) / (1 - F(a)).
  function launchHazard2y(p, om) {
    const a0 = ageDays(om.stats.asOf, p.listed_at), baseA = a0 === null ? MODEL_META.legacy_age_days : a0, nd = a0 === null ? 1 : 0;
    const f0 = predictOddsProb(p, om, baseA, nd), f1 = predictOddsProb(p, om, baseA + MODEL_META.hazard_horizon_days, nd);
    return { f_now: f0, f_2y: f1, hazard_2y: clamp((f1 - f0) / Math.max(0.05, 1 - f0), 0.03, 0.92) };
  }

  function nearestPricedPeers(p, priced, count) {
    const sec = sectorOf(p.category), logT = Math.log(Math.max(1, p.tvl_usd));
    return priced.map((q) => ({ q, d: Math.abs(Math.log(Math.max(1, q.tvl_usd)) - logT) + (q.category === p.category ? 0 : sectorOf(q.category) === sec ? 0.45 : 2.6) + (exclusionReason(q) ? 0.8 : 0) }))
      .sort((a, b) => a.d - b.d || cmpSlug(a.q.slug, b.q.slug)).slice(0, count || 4)
      .map(({ q }) => ({ slug: q.slug, name: q.name, category: q.category, tvl_usd: q.tvl_usd, mcap_usd: q.mcap_usd, ratio: r4(q.mcap_usd / Math.max(1, q.tvl_usd)) }));
  }

  function scoreProtocol(p, vm, om, bands) {
    const v = Math.max(1, Math.round(Math.exp(predictValLog(p, vm)))), h = launchHazard2y(p, om);
    return { v_cond_usd: v, v_p25_usd: Math.max(1, Math.round(v * bands.p25)), v_p75_usd: Math.max(1, Math.round(v * bands.p75)), f_now: r4(h.f_now), f_2y: r4(h.f_2y), hazard_2y: r4(h.hazard_2y), implied_value_usd: Math.max(1, Math.round(v * h.hazard_2y)) };
  }

  const api = { SECTORS, SECTOR_LABELS, MODEL_META, r4, cmpSlug, ageDays, sectorOf, hasRecordedToken, exclusionReason, classifyUniverse, buildRow, fitHuberIRLS, fitHuberValuation, predictValLog, buildOddsStats, stdFit, stdApp, fitLogisticL2, fitTokenOdds, predictOddsProb, launchHazard2y, nearestPricedPeers, scoreProtocol };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TokenRadarModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
