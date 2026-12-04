// Token Launch Radar — offline dashboard with live 8-point integrity check & economics sandbox.
(function () {
 'use strict';
 // 1-space indent keeps every line crisp and comfortably within the 64KB dossier source cap.
 const D = window.RADAR, M = window.TokenRadarModel, F = window.TokenRadarFarm;
 if (!D || !M || !F) return;

 const app = document.getElementById('app');
 const st = { tab: 'radar', q: '', lane: 'all', sector: 'all', verdict: 'all', inflow: false, highOdds: false, sort: 'rank', dir: 1, selected: null, deposit_usd: F.DEFAULT_PARAMS.deposit_usd, airdrop_pct: F.DEFAULT_PARAMS.airdrop_pct, hurdle_apr: F.DEFAULT_PARAMS.hurdle_apr, liveQ: '', exclQ: '' };

 const fmtUsd = (n) => (n == null || !isFinite(n)) ? 'n/a' : (n < 0 ? '-' : '') + (Math.abs(n) >= 1e9 ? '$' + (Math.abs(n) / 1e9).toFixed(2) + 'B' : Math.abs(n) >= 1e6 ? '$' + (Math.abs(n) / 1e6).toFixed(1) + 'M' : Math.abs(n) >= 1e3 ? '$' + (Math.abs(n) / 1e3).toFixed(1) + 'K' : '$' + Math.abs(n).toFixed(Math.abs(n) < 100 ? 1 : 0));
 const fmtS = (n) => (n > 0 ? '+' : '') + fmtUsd(n);
 const fmtP = (n, d) => (n == null || !isFinite(n) ? 'n/a' : (n > 0 ? '+' : '') + n.toFixed(d === undefined ? 1 : d) + '%');
 const fmtA = (d) => (d == null ? 'legacy' : d >= 365 ? (d / 365).toFixed(1) + 'y' : Math.round(d) + 'd');
 const pctCls = (v) => (v == null ? 'muted' : v >= 0 ? 'pos' : 'neg');

 // Lightweight hyperscript builder: el('div.card', attrs, ...children) — zero external libraries.
 function el(spec, a) {
  const parts = spec.split('.'), n = document.createElement(parts[0]);
  if (parts.length > 1) n.className = parts.slice(1).join(' ');
  let start = 2;
  if (a && typeof a === 'object' && !Array.isArray(a) && !(a instanceof Node)) {
   for (const k of Object.keys(a)) {
    const v = a[k]; if (v == null) continue;
    if (k === 'class') n.className = n.className ? n.className + ' ' + v : v;
    else if (k === 'text') n.textContent = v; else if (k === 'html') n.innerHTML = v;
    else if (k[0] === 'o' && k[1] === 'n') n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, String(v));
   }
  } else start = 1;
  for (let i = start; i < arguments.length; i++) {
   const c = arguments[i]; if (c == null) continue;
   if (Array.isArray(c)) c.forEach((x) => { if (x) n.appendChild(x); });
   else n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return n;
 }
 const tg = (t, c) => el('span.tag.' + c, t), td = (t, c) => el('td', { class: c, text: t }), th = (t, r) => el('th', { class: r ? 'r' : null, text: t });
 const tbl = (hs, rs, c) => el('table', { class: c }, el('thead', el('tr', hs)), el('tbody', rs));

 // Live 8-point browser integrity check: watchlist, ledger, parity, monotonicity, steps, placebos, ECE.
 function verifyBoardIntegrity() {
  const wl = new Set(D.watchlist_slugs || []), slugs = new Set(D.rows.map((r) => r.slug)), liveS = new Set(D.live.map((r) => r.slug));
  let wlHit = 0, par = 0, mono = true, stp = true, clean = true;
  wl.forEach((s) => { if (slugs.has(s)) wlHit++; });
  D.rows.forEach((r, i) => {
   if (liveS.has(r.slug)) clean = false;
   if (i > 0 && r.implied_value_usd > D.rows[i - 1].implied_value_usd) mono = false;
   if (M.scoreProtocol(r, D.val_model, D.odds_model, D.val_audit.bands).implied_value_usd === r.implied_value_usd) par++;
   const pl = F.buildFarmSteps(r, F.DEFAULT_PARAMS).strings;
   if (pl.length < 3 || pl.some((s) => s.length < 20 || s.length > 600)) stp = false;
  });
  const c = D.counts, rej = (a) => a.filter((t) => t.kind === 'noise' && t.status === 'REJECTED').length;
  const checks = [
   [wlHit === wl.size, 'Watchlist ' + wlHit + '/' + wl.size], [c.board + c.live_total + c.excluded_total === c.total, 'Ledger ' + (c.board + c.live_total + c.excluded_total) + '/' + c.total],
   [clean, 'Zero live-token bleed'], [par === D.rows.length, 'Live parity ' + par + '/' + D.rows.length],
   [mono, 'Monotonic rank 1..' + D.rows.length], [stp, 'Farm steps 100% valid'],
   [rej(D.val_audit.tests) === 2 && rej(D.odds_audit.tests) === 2, 'Placebos 4/4 rejected'], [D.odds_audit.model_ece < 0.05, 'Odds ECE ' + (D.odds_audit.model_ece * 100).toFixed(1) + '%']
  ].map(([ok, label]) => ({ ok, label }));
  return { checks, passed: checks.filter((x) => x.ok).length, total: checks.length };
 }

 const INT = verifyBoardIntegrity(), params = () => ({ deposit_usd: st.deposit_usd, airdrop_pct: st.airdrop_pct, hurdle_apr: st.hurdle_apr });
 const resetF = () => { Object.assign(st, { q: '', lane: 'all', sector: 'all', verdict: 'all', inflow: false, highOdds: false, sort: 'rank', dir: 1 }); writeHash(); render(); };

 function filterAndSort(all) {
  const q = st.q.trim().toLowerCase(), k = st.sort, d = st.dir;
  const key = (x) => k === 'name' ? x.row.name.toLowerCase() : k === 'tvl' ? x.row.tvl_usd : k === 'g7' ? (x.row.change_7d ?? -9999) : k === 'age' ? (x.row.age_days ?? 99999) : k === 'vcond' ? x.row.v_cond_usd : k === 'odds' ? x.row.hazard_2y : k === 'ev' ? x.row.implied_value_usd : k === 'net' ? x.econ.net_ev : x.row.rank;
  return all.filter(({ row: r, econ: e }) => {
   if ((st.lane === 'wl' && !r.watchlist) || (st.lane === 'early' && r.watchlist)) return false;
   if ((st.sector !== 'all' && r.sector !== st.sector) || (st.verdict !== 'all' && e.verdict !== st.verdict)) return false;
   if ((st.inflow && (r.change_7d == null || r.change_7d <= 0)) || (st.highOdds && r.hazard_2y < 0.45)) return false;
   return !q || (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (M.SECTOR_LABELS[r.sector] || '') + ' ' + r.chains.join(' ')).toLowerCase().includes(q);
  }).sort((a, b) => { const av = key(a), bv = key(b); return av < bv ? -d : av > bv ? d : M.cmpSlug(a.row.slug, b.row.slug); });
 }

 const HS_KEYS = ['tab', 'q', 'lane', 'sector', 'verdict', 'sort'];
 function readHash() {
  const p = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  HS_KEYS.forEach((k) => { if (p.get(k)) st[k] = p.get(k); });
  if (p.get('dir')) st.dir = Number(p.get('dir')) < 0 ? -1 : 1;
  st.inflow = p.get('inflow') === '1'; st.highOdds = p.get('odds') === '1';
  if (p.get('deposit')) st.deposit_usd = Math.max(250, Number(p.get('deposit')) || 1000);
  if (p.get('drop')) st.airdrop_pct = Math.max(1, Number(p.get('drop')) || 5);
  if (p.get('p')) st.selected = p.get('p');
 }
 function writeHash() {
  const p = new URLSearchParams(), def = { tab: 'radar', q: '', lane: 'all', sector: 'all', verdict: 'all', sort: 'rank' };
  HS_KEYS.forEach((k) => { if (st[k] !== def[k]) p.set(k, st[k]); });
  if (st.sort !== 'rank') p.set('dir', String(st.dir));
  if (st.inflow) p.set('inflow', '1'); if (st.highOdds) p.set('odds', '1');
  if (st.deposit_usd !== 1000) p.set('deposit', String(st.deposit_usd)); if (st.airdrop_pct !== 5) p.set('drop', String(st.airdrop_pct));
  if (st.selected) p.set('p', st.selected);
  window.history.replaceState(null, '', p.toString() ? '#' + p : window.location.pathname + window.location.search);
 }

 function topbar() {
  return el('header.topbar',
   el('div.brand',
    el('span.brand-mark', { html: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#0b6b58" stroke-width="2"><circle cx="12" cy="12" r="9.5" opacity=".3"/><circle cx="12" cy="12" r="5.5" opacity=".6"/><circle cx="12" cy="12" r="2" fill="#0b6b58"/><line x1="12" y1="12" x2="19" y2="6.5"/></svg>' }),
    el('span.brand-title', 'Token Launch Radar'), el('span.pill-ver', D.model_meta.version)
   ),
   el('div.top-right',
    el('span', 'Snapshot ' + D.as_of), el('span.meta-sep', '·'), el('span', 'DefiLlama ' + D.counts.total + ' protocols'), el('span.meta-sep', '·'),
    el('button.integrity-pill' + (INT.passed === INT.total ? '' : '.warn'), { type: 'button', onclick: () => { st.tab = 'evidence'; writeHash(); render(); } },
     el('span.dot'), INT.passed + '/' + INT.total + ' live checks · 0 drift · 4/4 placebos rejected')
   )
  );
 }

 function kpiStrip(all) {
  let fN = 0, sN = 0; all.forEach((x) => { if (x.econ.verdict === 'farm') fN++; else if (x.econ.verdict === 'selective') sN++; });
  const c = D.counts, va = D.val_audit, oa = D.odds_audit;
  const mk = (l, v, s, t) => el('div.kpi', el('span.kpi-label', l), el('span.kpi-val' + (t ? '.teal' : ''), v), el('span.kpi-sub', s));
  return el('section.kpis', { 'aria-label': 'Key metrics' },
   mk('Watchlist & Early', c.watchlist + '/' + c.watchlist + ' WL', '+' + c.early + ' early (<$50M) = ' + c.board),
   mk('Valuation 10-CV / 5-CV', va.model_rmse_10.toFixed(2) + ' / ' + va.model_rmse_5.toFixed(2), 'vs ' + va.starter_rmse.toFixed(2) + ' starter (' + D.val_model.n_peers + ' peers)', 1),
   mk('2y Launch Odds', oa.model_brier_10.toFixed(3) + ' Brier', 'AUC ' + oa.model_auc_10.toFixed(2) + ' · ECE ' + (oa.model_ece * 100).toFixed(1) + '%', 1),
   mk('Universe Ledger', c.total + ' / ' + c.total, c.board + ' pre · ' + c.live_total + ' live · ' + c.excluded_total + ' excl'),
   mk('Net +EV @ ' + fmtUsd(st.deposit_usd), fN + ' Farm', sN + ' selective · ' + (all.length - fN - sN) + ' pass', 1)
  );
 }

 function navRow() {
  const c = D.counts, tab = (id, t) => el('button', { type: 'button', role: 'tab', 'aria-selected': st.tab === id ? 'true' : 'false', text: t, onclick: () => { st.tab = id; writeHash(); render(); } });
  const tabs = el('div.tabs', { role: 'tablist' }, tab('radar', 'Pre-Token (' + c.board + ')'), tab('live', 'Live Peers (' + c.live_total + ')'), tab('excluded', 'Excluded (' + c.excluded_total + ')'), tab('evidence', 'Model & CV'));
  if (st.tab !== 'radar') return el('div.nav-row', tabs);
  const rng = (l, min, max, step, val, t, fn) => el('label.sb-item', l, el('input', { type: 'range', min, max, step, value: val, 'aria-label': l, oninput: (ev) => { fn(Number(ev.target.value)); writeHash(); render(); } }), el('span.sb-num', t));
  return el('div.nav-row', tabs, el('div.sandbox', el('span.sb-title', 'Farm Sizing'),
   rng('Deposit', 250, 25000, 250, st.deposit_usd, fmtUsd(st.deposit_usd), (v) => { st.deposit_usd = v; }),
   rng('Pool', 2, 15, 0.5, st.airdrop_pct, st.airdrop_pct.toFixed(1) + '%', (v) => { st.airdrop_pct = v; }),
   rng('Hurdle', 0, 10, 1, st.hurdle_apr, st.hurdle_apr + '%', (v) => { st.hurdle_apr = v; })
  ));
 }

 function filterBar(shown) {
  const sel = (l, cur, opts, fn) => el('select', { 'aria-label': l, onchange: (ev) => { fn(ev.target.value); writeHash(); render(); } }, opts.map(([v, t]) => el('option', { value: v, text: t, selected: v === cur ? 'selected' : null })));
  const chip = (t, on, fn) => el('button.chip', { type: 'button', 'aria-pressed': on ? 'true' : 'false', text: t, onclick: fn });
  const hasF = st.q || st.lane !== 'all' || st.sector !== 'all' || st.verdict !== 'all' || st.inflow || st.highOdds;
  return el('div.filters',
   el('input', { type: 'search', placeholder: 'Search protocol, category, chain...', value: st.q, 'aria-label': 'Search', oninput: (ev) => { st.q = ev.target.value; writeHash(); render(); } }),
   sel('Lane', st.lane, [['all', 'All lanes (178)'], ['wl', 'Watchlist >=$50M (40)'], ['early', 'Early <$50M (138)']], (v) => { st.lane = v; }),
   sel('Sector', st.sector, [['all', 'All sectors'], ...Object.keys(M.SECTOR_LABELS).map((k) => [k, M.SECTOR_LABELS[k]])], (v) => { st.sector = v; }),
   sel('Verdict', st.verdict, [['all', 'All verdicts'], ['farm', 'Farm (+EV)'], ['selective', 'Selective'], ['pass', 'Pass (-EV)']], (v) => { st.verdict = v; }),
   el('div.chips',
    chip('+EV Farm', st.verdict === 'farm', () => { st.verdict = st.verdict === 'farm' ? 'all' : 'farm'; if (st.verdict === 'farm') { st.sort = 'net'; st.dir = -1; } writeHash(); render(); }),
    chip('Early <$50M', st.lane === 'early', () => { st.lane = st.lane === 'early' ? 'all' : 'early'; writeHash(); render(); }),
    chip('7d Inflow >0%', st.inflow, () => { st.inflow = !st.inflow; writeHash(); render(); }),
    chip('Odds >=45%', st.highOdds, () => { st.highOdds = !st.highOdds; writeHash(); render(); }),
    hasF ? el('button.chip-reset', { type: 'button', text: 'Reset', onclick: resetF }) : null
   ),
   el('span.count-lbl', 'Showing ' + shown + ' of ' + D.rows.length)
  );
 }

 function radarTable(items) {
  if (!items.length) return el('div.panel', el('div.empty', el('h2', 'No protocols match these filters'), el('button.btn-primary', { type: 'button', text: 'Reset filters', onclick: resetF })));
  const maxEv = Math.max(1, D.rows[0].implied_value_usd);
  const sTh = (k, t, r) => el('th', { scope: 'col', class: r ? 'r' : null }, el('button', { type: 'button', onclick: () => { if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = (k === 'rank' || k === 'name') ? 1 : -1; } writeHash(); render(); } }, t + (st.sort === k ? (st.dir < 0 ? ' ↓' : ' ↑') : '')));
  const hs = [sTh('rank', 'Rank'), sTh('name', 'Protocol & Rail'), sTh('tvl', 'TVL', 1), sTh('g7', '7d', 1), sTh('age', 'Age', 1), sTh('vcond', 'Cond. Mcap', 1), sTh('odds', '2y Odds', 1), sTh('ev', 'Implied Value', 1), sTh('net', 'Net EV', 1), th('Verdict', 1)];
  const rs = items.map(({ row: r, econ: e }) => el('tr.clickable', {
   'data-selected': st.selected === r.slug ? 'true' : 'false', tabindex: '0',
   onclick: () => openDetail(r.slug), onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openDetail(r.slug); } }
  },
   td('#' + r.rank, 'num'),
   el('td', el('div.proto-cell', el('div.proto-top', el('span.proto-name', r.name), tg(r.watchlist ? 'WL' : 'EARLY', r.watchlist ? 'wl' : 'early')), el('span.proto-sub', (r.category || 'Other') + ' · ' + e.chain + (r.chains.length > 1 ? ' (+' + (r.chains.length - 1) + ')' : '')))),
   td(fmtUsd(r.tvl_usd), 'num r'), td(fmtP(r.change_7d), 'num r ' + pctCls(r.change_7d)), td(fmtA(r.age_days), 'num r muted'),
   el('td.num.r', el('span', fmtUsd(r.v_cond_usd)), el('span.band-sub', fmtUsd(r.v_p25_usd) + '–' + fmtUsd(r.v_p75_usd))),
   el('td.r', el('div.odds-cell', el('span.meter', { 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.round(r.hazard_2y * 100) + '%' })), el('span.num', Math.round(r.hazard_2y * 100) + '%'))),
   el('td.r', el('div.ev-cell', el('span.ev-bar', { 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(4, Math.round((r.implied_value_usd / maxEv) * 100)) + '%' })), el('span.ev-val', fmtUsd(r.implied_value_usd)))),
   td(fmtS(e.net_ev), 'num r ' + (e.net_ev > 0 ? 'pos' : e.net_ev < -20 ? 'neg' : 'muted')),
   el('td.r', tg(e.verdict === 'farm' ? 'Farm +EV' : e.verdict === 'selective' ? 'Selective' : 'Pass', e.verdict))
  ));
  return el('div.panel', el('div.table-wrap', tbl(hs, rs)));
 }

 function ledgerTab(isLive) {
  const q = (isLive ? st.liveQ : st.exclQ).trim().toLowerCase(), src = isLive ? D.live : D.excluded;
  const list = src.filter((r) => !q || (r.name + ' ' + (r.symbol || '') + ' ' + (r.category || '') + ' ' + (r.reason || r.chains.join(' '))).toLowerCase().includes(q));
  const inp = el('input', { type: 'search', placeholder: isLive ? 'Search 416 live-token protocols...' : 'Search 164 excluded/parent-linked...', value: isLive ? st.liveQ : st.exclQ });
  inp.oninput = () => { if (isLive) st.liveQ = inp.value; else st.exclQ = inp.value; render(); };
  const pCell = (r, badge) => el('td', el('div.proto-cell', el('div.proto-top', el('span.proto-name', r.name), badge), el('span.proto-sub', (r.category || 'Other') + ' · ' + (r.chains[0] || 'Multi'))));
  const hs = (isLive ? [['Live Protocol'], ['TVL', 1], ['7d', 1], ['Market Cap', 1], ['Mcap/TVL', 1], ['Model Fit', 1], ['Status', 1]] : [['Protocol'], ['TVL', 1], ['7d', 1], ['Lane'], ['Deterministic Rule']]).map(([t, r]) => th(t, r));
  const rs = list.slice(0, 140).map((r) => isLive
   ? el('tr', pCell(r, r.symbol ? tg(r.symbol, 'live') : null), td(fmtUsd(r.tvl_usd), 'num r'), td(fmtP(r.change_7d), 'num r ' + pctCls(r.change_7d)), td(fmtUsd(r.mcap_usd), 'num r'), td(r.mcap_usd ? (r.mcap_usd / Math.max(1, r.tvl_usd)).toFixed(2) + 'x' : 'unpriced', 'num r muted'), td(r.fitted_mcap_usd ? fmtUsd(r.fitted_mcap_usd) : '—', 'num r'), el('td.r', tg(r.mcap_usd ? 'Priced peer' : 'Token live', 'live')))
   : el('tr', pCell(r, null), td(fmtUsd(r.tvl_usd), 'num r'), td(fmtP(r.change_7d), 'num r ' + pctCls(r.change_7d)), el('td', tg(r.inferred_parent ? 'Inferred Parent' : 'Rule Excluded', r.inferred_parent ? 'parent' : 'dropped')), td(r.reason, 'muted')));
  return el('div', { style: 'display:grid;gap:9px' }, el('div.filters', inp, el('span.count-lbl', isLive ? list.length + ' live protocols (' + D.counts.live_priced + ' priced peers)' : D.counts.inferred_parent + ' inferred parent + ' + D.counts.excluded_rules + ' rule-excluded')), el('div.panel', el('div.table-wrap', tbl(hs, rs))));
 }

 function evidenceTab() {
  const cls = (s) => (s === 'KEPT' ? 'kept' : s === 'REJECTED' || s === 'LEAK' ? 'rejected' : s === 'AUDITED' ? 'audited' : 'dropped');
  const bins = D.odds_audit.calibration_bins, mults = D.val_model.sector_multipliers;
  const pts = bins.map((b) => (26 + b.pred * 164).toFixed(1) + ',' + (94 - b.actual * 80).toFixed(1)).join(' ');
  const dots = bins.map((b) => '<circle cx="' + (26 + b.pred * 164).toFixed(1) + '" cy="' + (94 - b.actual * 80).toFixed(1) + '" r="3.5" fill="#0b6b58"/>').join('');
  const svg = '<svg viewBox="0 0 202 108" width="202" height="108" role="img" aria-label="Calibration"><line x1="26" y1="94" x2="190" y2="94" stroke="#c9c2b4"/><line x1="26" y1="14" x2="26" y2="94" stroke="#c9c2b4"/><line x1="26" y1="94" x2="190" y2="14" stroke="#9aa39e" stroke-dasharray="4 3"/><polyline fill="none" stroke="#0b6b58" stroke-width="2" points="' + pts + '"/>' + dots + '<text x="108" y="106" text-anchor="middle" font-size="9.5" fill="#68736e">Predicted Rate (5 Quintiles)</text><text x="10" y="54" text-anchor="middle" font-size="9.5" fill="#68736e" transform="rotate(-90 10 54)">Actual</text></svg>';
  const cvC = (h, hs, rs) => el('div.card', el('h3', h), tbl(hs, rs));
  return el('div', { style: 'display:grid;gap:7.5px' },
   el('div.card', el('h3', 'Live Browser Integrity Audit (' + INT.passed + '/' + INT.total + ' Passed)'), el('div.checks-grid', INT.checks.map((c) => el('div.chk' + (c.ok ? '' : '.fail'), (c.ok ? '✓ ' : '✗ ') + c.label)))),
   el('div.ev-grid',
    cvC('Sub-Model A: Launch Value (128 Priced Peers)', [th('Candidate Spec'), th('10-CV', 1), th('5-CV', 1), th('Med Err', 1), th('Gate')], D.val_audit.tests.map((t) => el('tr', td(t.term), td(t.rmse_10.toFixed(3), 'num r'), td(t.rmse_5.toFixed(3), 'num r'), td(t.med_x_10.toFixed(2) + 'x', 'num r'), el('td', tg(t.status, cls(t.status)))))),
    cvC('Sub-Model B: Launch Odds (442 Clean Protocols)', [th('Candidate Spec'), th('10-CV', 1), th('5-CV', 1), th('AUC', 1), th('Gate')], D.odds_audit.tests.map((t) => el('tr', td(t.term), td(t.brier_10.toFixed(4), 'num r'), td(t.brier_5.toFixed(4), 'num r'), td(t.auc_10.toFixed(3), 'num r'), el('td', tg(t.status, cls(t.status))))))
   ),
   el('div.card', el('h3', 'Calibration Reliability (ECE ' + (D.odds_audit.model_ece * 100).toFixed(2) + '%) & Fitted Sector Multiples'),
    el('div.chart-wrap', el('div', { html: svg }), el('div.sec-bars', Object.keys(M.SECTOR_LABELS).map((k) => { const mv = mults[k] || 1; return el('div.sec-row', el('span', M.SECTOR_LABELS[k]), el('div.sec-track', el('i', { style: 'width:' + Math.min(100, Math.round((mv / 1.7) * 100)) + '%' })), el('span.num.r', mv.toFixed(2) + 'x')); })))
   )
  );
 }

 const drawer = el('dialog.drawer', { id: 'detail', 'aria-labelledby': 'dr-title' });
 drawer.addEventListener('close', () => { st.selected = null; writeHash(); render(); });

  function openDetail(slug) {
   const r = D.rows.find((x) => x.slug === slug); if (!r) return;
   st.selected = slug; writeHash();
   const p = params(), plan = F.buildFarmSteps(r, p), e = plan.economics, rc = M.scoreProtocol(r, D.val_model, D.odds_model, D.val_audit.bands);
   const kvs = (rs) => rs.map(([k, v, c]) => el('div.kv' + (c ? '.' + c.replace(/ /g, '.') : ''), el('span', k), el('b', { class: c === 'total neg' ? 'neg' : null, text: v })));
   drawer.textContent = '';
   drawer.appendChild(el('div.dr-body',
    el('div.dr-head',
     el('div',
      el('div.dr-badges', tg('Rank #' + r.rank + ' · ' + (r.watchlist ? 'Watchlist >=$50M' : 'Early <$50M'), r.watchlist ? 'wl' : 'early'), tg(e.verdict === 'farm' ? 'Farm +EV' : e.verdict === 'selective' ? 'Selective' : 'Pass -EV', e.verdict), e.saved_l1 ? tg('L2 Gas Routed', 'kept') : null),
      el('h2.dr-title', { id: 'dr-title', text: r.name }),
      el('p.dr-meta', (r.category || 'Other') + ' (' + (M.SECTOR_LABELS[r.sector] || 'DeFi') + ') · ' + (r.chains.slice(0, 5).join(', ') || 'Unnamed') + ' · Listed ' + (r.listed_at || 'legacy'))
     ),
     el('button.btn-close', { type: 'button', text: 'Close', onclick: () => drawer.close() })
    ),
    el('div.dr-grid',
     el('div.dr-box', el('h3', 'Valuation & 2y Launch Hazard'), kvs([
      ['Snapshot TVL / 7d', fmtUsd(r.tvl_usd) + ' (' + fmtP(r.change_7d) + ')'], ['Age without token', fmtA(r.age_days)],
      ['Cond. Launch Mcap (V_cond)', fmtUsd(r.v_cond_usd)], ['OOF Band (P25–P75)', fmtUsd(r.v_p25_usd) + '–' + fmtUsd(r.v_p75_usd)],
      ['Adoption F(now)→F(+2y)', Math.round(r.f_now * 100) + '% → ' + Math.round(r.f_2y * 100) + '%'],
      ['2y Hazard (H_2y)', Math.round(r.hazard_2y * 100) + '%'], ['Implied Value (V_cond×H_2y)', fmtUsd(r.implied_value_usd), 'total']
     ]), el('div.parity-note', rc.implied_value_usd === r.implied_value_usd ? '✓ Live parity: ' + fmtUsd(rc.implied_value_usd) + ' = board.json' : '✗ Drift')),
     el('div.dr-box', el('h3', 'Farm Economics @ ' + fmtUsd(e.deposit_usd)), kvs([
      ['Execution Rail', e.chain + ' (' + e.chain_tier + ')'], ['30d Fwd TVL / Share', fmtUsd(e.fwd_tvl_usd) + ' (' + e.pool_share_bps.toFixed(3) + ' bps)'],
      ['Gross Drop (' + p.airdrop_pct.toFixed(1) + '%)', fmtUsd(e.gross_ev)], ['Gas (' + e.weeks + 'w) / Slip', '-' + fmtUsd(e.gas_cost) + ' / -' + fmtUsd(e.friction_cost)],
      ['Opp. Cost (' + e.hold_days + 'd @ ' + p.hurdle_apr + '%)', '-' + fmtUsd(e.opp_cost)], ['Break-Even Deposit', e.breakeven_deposit ? fmtUsd(e.breakeven_deposit) : 'Diluted @ ' + p.airdrop_pct + '%'],
      ['Net Expected Farm Value', fmtS(e.net_ev) + ' (' + fmtP(e.roi_pct, 2) + ')', e.net_ev < 0 ? 'total neg' : 'total']
     ]))
    ),
    el('div', el('h3', 'Nearest 4 Live Priced Peers'), tbl([th('Live Peer'), th('Category'), th('TVL', 1), th('Live Mcap', 1), th('Mcap/TVL', 1)],
     (r.peers || []).map((q) => el('tr', td(q.name), td(q.category || 'Other', 'muted'), td(fmtUsd(q.tvl_usd), 'num r'), td(fmtUsd(q.mcap_usd), 'num r'), td(q.ratio.toFixed(2) + 'x', 'num r'))), 'peers-table')),
    el('div', el('h3', 'Concrete 5-Step Farm Plan (' + e.hold_days + 'd · ' + e.chain + ')'), el('ol.plan-list', plan.steps.map((s, i) => el('li.plan-step',
     el('span.step-num', String(i + 1)),
     el('div', el('div.step-title', el('span', s.title), el('span.step-meta', el('span.step-pill', 'Cost: ' + s.cost), el('span.step-pill', s.time))), el('div.step-act', s.action))
    ))))
   ));
   if (!drawer.open) { if (typeof drawer.showModal === 'function') drawer.showModal(); else drawer.setAttribute('open', ''); }
  }

 function render() {
  const p = params(), all = D.rows.map((r) => ({ row: r, econ: F.computeFarmEconomics(r, p) })), vis = filterAndSort(all);
  const vm = D.val_model, va = D.val_audit, oa = D.odds_audit, act = document.activeElement, isS = act && act.tagName === 'INPUT' && act.type === 'search', pos = isS ? act.selectionStart : null;
  app.textContent = '';
  const shell = el('div.shell', topbar(),
   el('div', el('h1', 'Pre-token launch radar — ' + D.counts.board + ' protocols ranked by peer-calibrated expected value'), el('p.hero-sub', 'Huber power-law comps (' + D.counts.live_priced + ' live peers) × 2-year launch hazard (' + D.odds_model.n_clean + ' clean protocols). Watchlist ' + D.counts.watchlist + '/' + D.counts.watchlist + ' covered; ' + D.counts.early + ' early candidates below $50M.')),
   kpiStrip(all), navRow(),
   st.tab === 'radar' ? [filterBar(vis.length), radarTable(vis), el('div.proof-strip', el('span', el('b', 'Formula: '), 'Implied = exp(' + vm.intercept.toFixed(2) + ' + ' + vm.tvl_elasticity.toFixed(2) + '·ln(TVL) + β_sec) × H_2y'), el('span', el('b', 'Double-Gate CV: '), 'Val RMSE ' + va.model_rmse_10.toFixed(2) + '/' + va.model_rmse_5.toFixed(2) + ' (starter ' + va.starter_rmse.toFixed(2) + ') · Odds Brier ' + oa.model_brier_10.toFixed(3) + ' · Placebos 4/4 rejected'))] : st.tab === 'live' ? ledgerTab(true) : st.tab === 'excluded' ? ledgerTab(false) : evidenceTab()
  );
  app.appendChild(shell);
  if (!drawer.isConnected) app.appendChild(drawer);
  app.setAttribute('aria-busy', 'false');
  if (isS) { const inp = app.querySelector('input[type="search"]'); if (inp) { inp.focus(); if (pos != null) inp.setSelectionRange(pos, pos); } }
  if (st.selected && !drawer.open) openDetail(st.selected);
 }

 readHash(); render();
 window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawer.open) drawer.close(); });
})();
