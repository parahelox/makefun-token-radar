// Token Launch Radar — Huber peer valuation, L2 logistic 2y launch hazard, and double-gate CV.
(function (root) {
 'use strict';

 const DAY_MS = 86400000, SECTORS = ['trading', 'credit', 'yield_stake', 'rwa_stable', 'infra_cex'];
 const SECTOR_LABELS = { trading: 'Trading & Basis', credit: 'Credit & CDP', yield_stake: 'Yield & Curators', rwa_stable: 'RWA & Stable', infra_cex: 'Infra & Chains', other: 'Other DeFi' };
 const EXCL_CATS = new Set(['Bridge','Canonical Bridge','Liquid Staking','Liquid Restaking','Restaked BTC','CEX']);
 const VER_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/, WRAP_RE = /\b(wrapped|staked|staking)\b/i, EXCH_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
 const MODEL_META = { version: 'peer-hazard-v1', val_lambda_sector: 8, val_huber_delta: 1.345, odds_eb_prior: 5, odds_l2_lambda: 2, hazard_horizon_days: 730, legacy_age_days: 1460 };
 const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v), r4 = (v) => Math.round(v * 1e4) / 1e4, cmpSlug = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
 const sigmoid = (z) => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z))), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
 const quant = (s, q) => (s.length ? s[clamp(Math.floor(q * (s.length - 1)), 0, s.length - 1)] : 0);
 const median = (a) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); };
 const slugHash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 997; return h / 997; };
 const hasRecordedToken = (p) => !(p.mcap_usd === null && p.gecko_id === null && p.symbol === null);

 function ageDays(asOf, listedAt) {
  if (!listedAt) return null;
  const a = Date.parse(asOf + 'T00:00:00Z'), b = Date.parse(listedAt + 'T00:00:00Z');
  return isFinite(a) && isFinite(b) ? Math.max(0, Math.floor((a - b) / DAY_MS)) : null;
 }

 function exclusionReason(p) {
  if (p.category && EXCL_CATS.has(p.category)) return 'Category: ' + p.category;
  if (VER_RE.test(p.name)) return 'Versioned release';
  if (WRAP_RE.test(p.name)) return 'Wrapped/staked asset';
  return EXCH_RE.test(p.name) ? 'Exchange product' : null;
 }

 function sectorOf(cat) {
  const c = (cat || '').toLowerCase();
  if (/dex|deriv|perp|option|predict|synthet|basis/.test(c)) return 'trading';
  if (/lend|cdp|collateral/.test(c)) return 'credit';
  if (/yield|farm|curator|allocator|liquid|restak|stak/.test(c)) return 'yield_stake';
  if (/rwa|stable|pay/.test(c)) return 'rwa_stable';
  return /bridge|chain|cross|^cex$/.test(c) ? 'infra_cex' : 'other';
 }

 // Run K-fold out-of-sample CV with strictly in-fold fitting (zero leakage).
 function runFolds(n, folds, K, fitPredict) {
  const out = Array(n); let last = null;
  for (let f = 0; f < K; f++) {
   const tr = [], te = []; for (let i = 0; i < n; i++) (folds[i] === f ? te : tr).push(i);
   last = fitPredict(tr, te, out);
  }
  return { out, last };
 }

 function makeFolds(arr, keyFn) {
  const n = arr.length, f10 = arr.map((_, i) => i % 10), f5 = Array(n);
  arr.map((_, i) => i).sort((a, b) => keyFn(arr[a]) - keyFn(arr[b])).forEach((o, k) => { f5[o] = k % 5; });
  return { f10, f5 };
 }

 function solveLinear(A, b) {
  const n = A.length, M = A.map((r, i) => r.concat([b[i]]));
  for (let c = 0; c < n; c++) {
   let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
   [M[c], M[p]] = [M[p], M[c]];
   const piv = M[c][c]; if (Math.abs(piv) < 1e-12) continue;
   for (let j = c; j <= n; j++) M[c][j] /= piv;
   for (let k = 0; k < n; k++) if (k !== c) { const f = M[k][c]; for (let j = c; j <= n; j++) M[k][j] -= f * M[c][j]; }
  }
  return M.map((r) => r[n]);
 }

 function fitHuberIRLS(X, y, pen, delta, iters) {
  const n = X.length, d = X[0].length; let w = Array(n).fill(1), beta = Array(d).fill(0);
  for (let it = 0; it < (iters || 25); it++) {
   const A = Array.from({ length: d }, () => Array(d).fill(0)), rhs = Array(d).fill(0);
   for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) { rhs[j] += w[i] * X[i][j] * y[i]; for (let k = 0; k < d; k++) A[j][k] += w[i] * X[i][j] * X[i][k]; }
   for (let j = 0; j < d; j++) A[j][j] += pen[j] || 0;
   beta = solveLinear(A, rhs);
   const absR = y.map((yi, i) => Math.abs(yi - dot(X[i], beta))), th = (delta || 1.345) * Math.max(0.1, median(absR) * 1.4826);
   w = absR.map((r) => (r <= th ? 1 : th / r));
  }
  return beta;
 }

 function fitLogisticL2(X, y, lam, iters) {
  const n = X.length, d = X[0].length, beta = Array(d).fill(0);
  const p0 = clamp(y.reduce((a, b) => a + b, 0) / Math.max(1, n), 1e-4, 1 - 1e-4);
  beta[0] = Math.log(p0 / (1 - p0));
  for (let it = 0; it < (iters || 20); it++) {
   const H = Array.from({ length: d }, () => Array(d).fill(0)), g = Array(d).fill(0);
   for (let i = 0; i < n; i++) {
    const pr = sigmoid(dot(X[i], beta)), wi = Math.max(1e-6, pr * (1 - pr)), e = y[i] - pr;
    for (let j = 0; j < d; j++) { g[j] += X[i][j] * e; for (let k = 0; k < d; k++) H[j][k] += wi * X[i][j] * X[i][k]; }
   }
   for (let j = 1; j < d; j++) { H[j][j] += lam; g[j] -= lam * beta[j]; }
   const st = solveLinear(H, g); let ms = 0;
   for (let j = 0; j < d; j++) { beta[j] += st[j]; ms = Math.max(ms, Math.abs(st[j])); }
   if (ms < 1e-6) break;
  }
  return beta;
 }

 function classifyUniverse(snap) {
  const wl = new Set(snap.watchlist), L = { watchlist: [], early: [], inferred_parent: [], excluded: [], live_priced: [], live_unpriced: [], clean_all: [] };
  for (const p of snap.protocols) {
   const ex = exclusionReason(p); if (!ex) L.clean_all.push(p);
   if (hasRecordedToken(p)) (p.mcap_usd !== null && p.mcap_usd > 0 ? L.live_priced : L.live_unpriced).push(p);
   else if (wl.has(p.slug)) L.watchlist.push(p);
   else if (ex) L.excluded.push({ p, reason: ex });
   else if (p.tvl_usd >= snap.floor_usd) L.inferred_parent.push({ p, reason: 'Inferred parentProtocol (>= $50M, off watchlist)' });
   else L.early.push(p);
  }
  return L;
 }

 function valFeatures(p, cols, st) {
  const r = [1];
  for (const c of cols) {
   if (c === 'logTvl') r.push(Math.log(Math.max(1, p.tvl_usd)));
   else if (c === 'sectors') { const s = sectorOf(p.category); SECTORS.forEach((k) => r.push(s === k ? 1 : 0)); }
   else if (c === 'g7') r.push(clamp(p.change_7d ?? st.medG7, -50, 100) / 100);
   else if (c === 'logAge') r.push(Math.log(30 + (ageDays(st.asOf, p.listed_at) ?? st.medAge)));
   else if (c === 'logCh') r.push(Math.log(1 + (p.chains ? p.chains.length : 0)));
   else if (c === 'noiseLen') r.push(p.slug.length / 10);
   else if (c === 'noiseHash') r.push(slugHash(p.slug));
  }
  return r;
 }

 function fitHuberValuation(peers, asOf) {
  const st = { asOf, medAge: 700, medG7: 0 }, lam = MODEL_META.val_lambda_sector;
  const beta = fitHuberIRLS(peers.map((p) => valFeatures(p, ['logTvl', 'sectors'], st)), peers.map((p) => Math.log(p.mcap_usd)), [0, 0, lam, lam, lam, lam, lam], MODEL_META.val_huber_delta, 25);
  const mult = { other: 1 }; SECTORS.forEach((s, i) => { mult[s] = r4(Math.exp(beta[2 + i])); });
  return { beta, intercept: beta[0], tvl_elasticity: beta[1], sector_offsets: beta.slice(2), sector_multipliers: mult, n_peers: peers.length };
 }

 function predictValLog(p, vm) {
  const i = SECTORS.indexOf(sectorOf(p.category));
  return vm.intercept + vm.tvl_elasticity * Math.log(Math.max(1, p.tvl_usd)) + (i >= 0 ? vm.sector_offsets[i] : 0);
 }

 function evaluateValuationCV(peers, asOf) {
  const n = peers.length, y = peers.map((p) => Math.log(p.mcap_usd)), { f10, f5 } = makeFolds(peers, (p) => p.mcap_usd), lam = MODEL_META.val_lambda_sector;
  const score = (pr) => {
   const res = y.map((yi, i) => yi - pr[i]), ae = res.map(Math.abs);
   const rmse = r4(Math.sqrt(res.reduce((s, r) => s + r * r, 0) / n)), mae_x = r4(Math.exp(ae.reduce((s, a) => s + a, 0) / n));
   ae.sort((a, b) => a - b); res.sort((a, b) => a - b);
   return { rmse, mae_x, med_x: r4(Math.exp(quant(ae, 0.5))), res };
  };
  const runSpec = (cols, pen) => {
   const fp = (tr, te, out) => {
    const trP = tr.map((i) => peers[i]);
    const st = { asOf, medAge: median(trP.map((p) => ageDays(asOf, p.listed_at)).filter((a) => a !== null)) || 700, medG7: median(trP.map((p) => p.change_7d).filter((g) => g !== null)) || 0 };
    const Xtr = trP.map((p) => valFeatures(p, cols, st));
    const b = fitHuberIRLS(Xtr, tr.map((i) => y[i]), Xtr[0].map((_, d) => (d === 0 || (d === 1 && cols[0] === 'logTvl') ? 0 : pen)), MODEL_META.val_huber_delta, 25);
    te.forEach((i) => { out[i] = dot(valFeatures(peers[i], cols, st), b); });
   };
   return { cv10: score(runFolds(n, f10, 10, fp).out), cv5: score(runFolds(n, f5, 5, fp).out) };
  };
  const flatM = score(peers.map((p) => Math.log(Math.max(1, p.tvl_usd * 0.25))));
  const stM = score(peers.map((p) => Math.log(Math.max(1, p.tvl_usd * 0.25 * (1 + clamp(p.change_7d ?? 0, -60, 120) / 200) * (0.6 + Math.min(ageDays(asOf, p.listed_at) ?? 365, 1095) / 1095 * 0.4)))));
  const specs = [
   ['Intercept only (mean log mcap)', 'null', [], 0, 'NULL'], ['+ ln(TVL) power-law', 'core', ['logTvl'], 0, 'KEPT'],
   ['+ Economic sector multiples', 'core', ['logTvl', 'sectors'], lam, 'KEPT'], ['+ 7d TVL change (clamped)', 'cand', ['logTvl', 'sectors', 'g7'], lam, 'AUTO'],
   ['+ ln(30 + age_days)', 'cand', ['logTvl', 'sectors', 'logAge'], lam, 'AUTO'], ['+ ln(1 + chains)', 'cand', ['logTvl', 'sectors', 'logCh'], lam, 'AUTO'],
   ['Placebo: slug length', 'noise', ['logTvl', 'sectors', 'noiseLen'], lam, 'NOISE'], ['Placebo: slug hash', 'noise', ['logTvl', 'sectors', 'noiseHash'], lam, 'NOISE']
  ];
  const res = specs.map((s) => runSpec(s[2], s[3])), rSec = res[2], oof = rSec.cv10.res, b10 = rSec.cv10.rmse, b5 = rSec.cv5.rmse;
  const tests = [
   { term: 'Starter radar-1 (0.25x TVL*g*m)', kind: 'baseline', status: 'BENCH', rmse_10: stM.rmse, rmse_5: stM.rmse, med_x_10: stM.med_x, mae_x_10: stM.mae_x },
   { term: 'Flat 0.25x TVL', kind: 'baseline', status: 'BENCH', rmse_10: flatM.rmse, rmse_5: flatM.rmse, med_x_10: flatM.med_x, mae_x_10: flatM.mae_x },
   ...specs.map((s, i) => { const r = res[i], ok = r.cv10.rmse < b10 && r.cv5.rmse < b5; return { term: s[0], kind: s[1], status: s[4] === 'AUTO' ? (ok ? 'KEPT' : 'DROPPED') : s[4] === 'NOISE' ? (ok ? 'LEAK' : 'REJECTED') : s[4], rmse_10: r.cv10.rmse, rmse_5: r.cv5.rmse, med_x_10: r.cv10.med_x, mae_x_10: r.cv10.mae_x }; })
  ];
  const bands = { p10: r4(Math.exp(quant(oof, 0.1))), p25: r4(Math.exp(quant(oof, 0.25))), p50: r4(Math.exp(quant(oof, 0.5))), p75: r4(Math.exp(quant(oof, 0.75))), p90: r4(Math.exp(quant(oof, 0.9))) };
  return { tests, bands, starter_rmse: stM.rmse, starter_med_x: stM.med_x, model_rmse_10: b10, model_rmse_5: b5, model_mae_x: rSec.cv10.mae_x, model_med_x: rSec.cv10.med_x };
 }

 function buildOddsStats(tr, asOf) {
  const ages = [], catMap = {}; let tok = 0;
  for (const p of tr) { const a = ageDays(asOf, p.listed_at), y = hasRecordedToken(p) ? 1 : 0, c = p.category || 'Other'; if (a !== null) ages.push(a); tok += y; if (!catMap[c]) catMap[c] = [0, 0]; catMap[c][0] += y; catMap[c][1] += 1; }
  const gR = clamp(tok / Math.max(1, tr.length), 0.05, 0.95);
  return { asOf, medAge: median(ages) || 500, globalRate: gR, globalLogit: Math.log(gR / (1 - gR)), catMap };
 }

 function oddsRawRow(p, cols, st, isTr, aOv, ndOv) {
  const r = [1], y = hasRecordedToken(p) ? 1 : 0;
  for (const c of cols) {
   if (c === 'logAge') r.push(Math.log(30 + ((aOv !== undefined ? aOv : ageDays(st.asOf, p.listed_at)) ?? st.medAge)));
   else if (c === 'noDate') r.push(ndOv !== undefined ? ndOv : (p.listed_at === null ? 1 : 0));
   else if (c === 'ebCat') { const pr = st.catMap[p.category || 'Other'] || [0, 0]; const rt = (pr[0] - (isTr ? y : 0) + MODEL_META.odds_eb_prior * st.globalRate) / (pr[1] - (isTr ? 1 : 0) + MODEL_META.odds_eb_prior); r.push(Math.log(rt / (1 - rt)) - st.globalLogit); }
   else if (c === 'logTvl') r.push(Math.log(Math.max(1, p.tvl_usd)));
   else if (c === 'g7') r.push(clamp(p.change_7d ?? 0, -50, 100) / 100);
   else if (c === 'logCh') r.push(Math.log(1 + (p.chains ? p.chains.length : 0)));
   else if (c === 'noiseLen') r.push(p.slug.length / 10);
   else if (c === 'noiseHash') r.push(slugHash(p.slug));
  }
  return r;
 }

 function stdFit(rows) {
  const n = rows.length, d = rows[0].length, mu = Array(d).fill(0), sd = Array(d).fill(1);
  for (let j = 1; j < d; j++) { mu[j] = rows.reduce((s, r) => s + r[j], 0) / n; sd[j] = Math.sqrt(rows.reduce((s, r) => s + (r[j] - mu[j]) ** 2, 0) / n) || 1; }
  return { mu, sd };
 }
 const stdApp = (r, sc) => r.map((v, j) => (j === 0 ? 1 : (v - sc.mu[j]) / sc.sd[j]));

 function fitTokenOdds(clean, asOf) {
  const cols = ['logAge', 'noDate', 'ebCat', 'logTvl'], st = buildOddsStats(clean, asOf), Xr = clean.map((p) => oddsRawRow(p, cols, st, true)), sc = stdFit(Xr);
  const beta = fitLogisticL2(Xr.map((r) => stdApp(r, sc)), clean.map((p) => (hasRecordedToken(p) ? 1 : 0)), MODEL_META.odds_l2_lambda, 20);
  return { cols, beta, mu: sc.mu, sd: sc.sd, stats: st, n_clean: clean.length };
 }

 const predictOddsProb = (p, om, aOv, ndOv) => sigmoid(dot(stdApp(oddsRawRow(p, om.cols, om.stats, false, aOv, ndOv), om), om.beta));

 function launchHazard2y(p, om) {
  const a0 = ageDays(om.stats.asOf, p.listed_at), bA = a0 === null ? MODEL_META.legacy_age_days : a0, nd = a0 === null ? 1 : 0;
  const f0 = predictOddsProb(p, om, bA, nd), f1 = predictOddsProb(p, om, bA + MODEL_META.hazard_horizon_days, nd);
  return { f_now: f0, f_2y: f1, hazard_2y: clamp((f1 - f0) / Math.max(0.05, 1 - f0), 0.03, 0.92) };
 }

 function evaluateOddsCV(clean, asOf) {
  const n = clean.length, y = clean.map((p) => (hasRecordedToken(p) ? 1 : 0)), { f10, f5 } = makeFolds(clean, (p) => p.tvl_usd);
  const score = (probs) => {
   let br = 0, ll = 0; const pos = [], neg = [];
   for (let i = 0; i < n; i++) { const pr = clamp(probs[i], 1e-6, 1 - 1e-6); br += (y[i] - pr) ** 2; ll -= y[i] * Math.log(pr) + (1 - y[i]) * Math.log(1 - pr); (y[i] ? pos : neg).push(pr); }
   let w = 0; for (const a of pos) for (const b of neg) w += a > b ? 1 : a === b ? 0.5 : 0;
   const pairs = probs.map((pr, i) => [pr, y[i]]).sort((u, v) => u[0] - v[0]), bins = []; let ece = 0;
   for (let bi = 0; bi < 5; bi++) {
    const sl = pairs.slice(Math.floor(bi * n / 5), Math.floor((bi + 1) * n / 5)), mp = sl.reduce((s, x) => s + x[0], 0) / sl.length, my = sl.reduce((s, x) => s + x[1], 0) / sl.length;
    ece += (sl.length / n) * Math.abs(mp - my); bins.push({ bin: bi + 1, n: sl.length, pred: r4(mp), actual: r4(my) });
   }
   return { brier: r4(br / n), ll: r4(ll / n), auc: r4(w / Math.max(1, pos.length * neg.length)), ece: r4(ece), bins };
  };
  const runSpec = (cols) => {
   const fp = (tr, te, out) => {
    const trP = tr.map((i) => clean[i]), st = buildOddsStats(trP, asOf), Xr = trP.map((p) => oddsRawRow(p, cols, st, true)), sc = stdFit(Xr);
    const b = fitLogisticL2(Xr.map((r) => stdApp(r, sc)), tr.map((i) => y[i]), MODEL_META.odds_l2_lambda, 20);
    te.forEach((i) => { out[i] = sigmoid(dot(stdApp(oddsRawRow(clean[i], cols, st, false), sc), b)); });
   };
   return { cv10: score(runFolds(n, f10, 10, fp).out), cv5: score(runFolds(n, f5, 5, fp).out) };
  };
  const core = ['logAge', 'noDate', 'ebCat', 'logTvl'];
  const specs = [
   ['Base rate (intercept only)', 'null', [], 'NULL'], ['+ ln(30 + age) & legacy flag', 'core', ['logAge', 'noDate'], 'KEPT'],
   ['+ Empirical Bayes category rate', 'core', ['logAge', 'noDate', 'ebCat'], 'KEPT'], ['+ ln(TVL)', 'core', core, 'KEPT'],
   ['+ 7d TVL change (audited)', 'cand', core.concat(['g7']), 'AUDITED'], ['+ ln(1 + chains)', 'cand', core.concat(['logCh']), 'AUTO'],
   ['Placebo: slug length', 'noise', core.concat(['noiseLen']), 'NOISE'], ['Placebo: slug hash', 'noise', core.concat(['noiseHash']), 'NOISE']
  ];
  const res = specs.map((s) => runSpec(s[2])), rT = res[3], b10 = rT.cv10.brier, b5 = rT.cv5.brier;
  const tests = specs.map((s, i) => { const r = res[i], ok = r.cv10.brier < b10 && r.cv5.brier < b5; return { term: s[0], kind: s[1], status: s[3] === 'AUTO' ? (ok ? 'KEPT' : 'DROPPED') : s[3] === 'NOISE' ? (ok ? 'LEAK' : 'REJECTED') : s[3], brier_10: r.cv10.brier, brier_5: r.cv5.brier, ll_10: r.cv10.ll, auc_10: r.cv10.auc }; });
  return { tests, calibration_bins: rT.cv10.bins, base_brier: res[0].cv10.brier, model_brier_10: b10, model_brier_5: b5, model_ll_10: rT.cv10.ll, model_auc_10: rT.cv10.auc, model_ece: rT.cv10.ece };
 }

 function nearestPricedPeers(p, priced, count) {
  const sec = sectorOf(p.category), logT = Math.log(Math.max(1, p.tvl_usd));
  return priced.map((q) => ({ q, dist: Math.abs(Math.log(Math.max(1, q.tvl_usd)) - logT) + (q.category === p.category ? 0 : sectorOf(q.category) === sec ? 0.45 : 2.6) + (exclusionReason(q) ? 0.8 : 0) }))
   .sort((a, b) => a.dist - b.dist || cmpSlug(a.q.slug, b.q.slug)).slice(0, count || 4)
   .map((s) => ({ slug: s.q.slug, name: s.q.name, category: s.q.category, tvl_usd: s.q.tvl_usd, mcap_usd: s.q.mcap_usd, ratio: r4(s.q.mcap_usd / Math.max(1, s.q.tvl_usd)) }));
 }

 function scoreProtocol(p, vm, om, bands) {
  const vCond = Math.max(1, Math.round(Math.exp(predictValLog(p, vm)))), haz = launchHazard2y(p, om);
  return { v_cond_usd: vCond, v_p25_usd: Math.max(1, Math.round(vCond * bands.p25)), v_p75_usd: Math.max(1, Math.round(vCond * bands.p75)), f_now: r4(haz.f_now), f_2y: r4(haz.f_2y), hazard_2y: r4(haz.hazard_2y), implied_value_usd: Math.max(1, Math.round(vCond * haz.hazard_2y)) };
 }

 const api = { SECTORS, SECTOR_LABELS, MODEL_META, r4, cmpSlug, ageDays, sectorOf, hasRecordedToken, exclusionReason, classifyUniverse, fitHuberIRLS, fitHuberValuation, predictValLog, evaluateValuationCV, fitLogisticL2, fitTokenOdds, predictOddsProb, launchHazard2y, evaluateOddsCV, nearestPricedPeers, scoreProtocol };
 if (typeof module === 'object' && module && module.exports) module.exports = api;
 else root.TokenRadarModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
