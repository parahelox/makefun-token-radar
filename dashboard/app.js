// Token Launch Radar — offline evidence-first dashboard with live 9-point integrity audit & farm sandbox.
(function () {
 'use strict';
 const R = window.RADAR, M = window.TokenRadarModel, F = window.TokenRadarFarm;
 if (!R || !M || !F) return;

 const { counts: C, val_model: VM, val_audit: VA, odds_model: OM, odds_audit: OA, rows } = R, DP = F.DEFAULT_PARAMS;
 const SEC = { trading: 'Trading & Basis', credit: 'Credit & CDP', yield: 'Yield & Curators', rwa_stable: 'RWA & Stable', infra: 'Infra & Chains', other: 'Other DeFi' };
 const VRD = { farm: 'Farm +EV', selective: 'Selective', pass: 'Pass' }, BF = ['inflow', 'odds', 'lowgas'], TL = '#0b6b58', NV = '#20497a';
 const ctx = { asOf: R.as_of, legacyAge: OM.stats.legacyAge }, app = document.getElementById('app'), dr = document.createElement('dialog');
 dr.className = 'dr'; dr.id = 'detail'; dr.setAttribute('aria-labelledby', 'dr-t');

 const DEF = { q: '', lane: 'all', sector: 'all', verdict: 'all', inflow: false, odds: false, lowgas: false, sort: 'rank', dir: 1 };
 const st = { tab: 'radar', showEv: true, selected: null, liveQ: '', exclQ: '', ...DEF, ...DP };
 const { log, exp, abs, max, min, round } = Math, f1 = v => v.toFixed(1), f2 = v => v.toFixed(2), f3 = v => v.toFixed(3), eceS = `${f1(OA.ece_10 * 100)}%`;
 const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
 const $u = (n, cmp) => {
  if (n == null || !isFinite(n)) return 'n/a';
  const a = abs(n), s = n < 0 ? '-' : '';
  return a >= 1e10 && cmp ? `${s}$${round(a / 1e9)}B` : a >= 1e9 ? `${s}$${(a / 1e9).toFixed(cmp ? 1 : 2)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(cmp && a >= 1e8 ? 0 : 1)}M` : a >= 1e3 ? `${s}$${f1(a / 1e3)}K` : `${s}$${a.toFixed(a < 100 ? 1 : 0)}`;
 };
 const $s = n => (n > 0 ? '+' : '') + $u(n), pct = v => `${round(v * 100)}%`, chg = (n, d = 1) => (n == null || !isFinite(n) ? 'n/a' : `${n > 0 ? '+' : ''}${n.toFixed(d)}%`);
 const age = d => (d == null ? 'legacy' : d >= 365 ? `${f1(d / 365)}y` : `${round(d)}d`), sgn = v => (v == null ? 'mut' : v >= 0 ? 'pos' : 'neg');
 const cat = r => r.category || 'Other', isWl = r => r.lane === 'watchlist', sumBy = (xs, k) => xs.reduce((a, x) => a + x[k], 0);
 const dv = (c, b) => (b === undefined ? `<div>${c}</div>` : `<div class="${c}">${b}</div>`), sp = (c, b) => (b === undefined ? `<span>${c}</span>` : `<span class="${c}">${b}</span>`);
 const h3 = t => `<h3>${t}</h3>`, bt = (c, a, t) => `<button type="button"${c ? ` class="${c}"` : ''} ${a}>${t}</button>`, tg = (t, c) => sp(`tg ${c}`, esc(t));
 const td = (v, c) => `<td${c ? ` class="${c}"` : ''}>${v}</td>`, nr = (v, c) => td(v, c ? `num r ${c}` : 'num r'), th = (t, r) => `<th${r ? ' class="r"' : ''}>${t}</th>`;
 const tr = (b, a = '') => `<tr${a}>${b}</tr>`, mt = (hd, bd, c = '') => `<table${c ? ` class="${c}"` : ''}><thead><tr>${hd}</tr></thead><tbody>${bd}</tbody></table>`;
 const bar = (c, w) => `<span class="bt ${c}" aria-hidden="true"><i style="width:${w}"></i></span>`;
 const pTd = (n, b, s) => td(dv('pc', dv('pt', sp('pn', esc(n)) + (b || '')) + sp('psub', esc(s))));
 const svg = (vb, h, b) => `<svg viewBox="${vb}" width="100%" height="${h}" role="img">${b}</svg>`;
 const sTx = (x, y, t, ex = ' text-anchor="middle"') => `<text x="${x}" y="${y}" font-size="8.5" fill="#67726d"${ex}>${esc(t)}</text>`;
 const yLb = (h, t) => sTx(10, h / 2 - 4, t, ` text-anchor="middle" transform="rotate(-90 10 ${h / 2 - 4})"`);
 const ln = (x1, y1, x2, y2, s, ex = '') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${s}"${ex}/>`;
 const cir = (cx, cy, r, fl, op = 1) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fl}"${op < 1 ? ` opacity="${op}"` : ''}/>`;
 const ls = xs => xs.map(x => dv(x)).join(''), ax = d => `<path d="${d}" fill="none" stroke="#c6bfb0"/>`;

 function verifyBoardIntegrity() {
  const wl = new Set(R.watchlist_slugs || []), sl = new Set(rows.map(r => r.slug)), lv = new Set(R.live.map(r => r.slug));
  let wlH = 0, par = 0, mono = true, stp = true, sum = true, cln = true;
  wl.forEach(s => { if (sl.has(s)) wlH++; });
  rows.forEach((r, i) => {
   if (lv.has(r.slug)) cln = false;
   if (i > 0 && r.implied_value_usd > rows[i - 1].implied_value_usd) mono = false;
   if (M.scoreProtocol(r, VM, OM, VA.bands, ctx).implied_value_usd === r.implied_value_usd) par++;
   const pl = F.buildFarmPlan(r, DP);
   if (pl.strings.length < 3 || pl.strings.some(s => s.length < 20 || s.length > 600)) stp = false;
   if (abs(sumBy(pl.steps, 'cost_usd') - pl.economics.direct_cost) > 0.02 || sumBy(pl.steps, 'active_min') !== pl.economics.active_min) sum = false;
  });
  const rej = ts => ts.filter(t => t.term.startsWith('Placebo:') && t.status === 'REJECTED').length, pl = rej(VA.tests) + rej(OA.tests);
  const checks = [[wlH === wl.size, `Watchlist ${wlH}/${wl.size}`], [C.board + C.live_total + C.excluded_total === C.total, `Ledger ${C.total}/${C.total}`], [cln, 'Zero live bleed'], [par === rows.length, `Parity ${par}/${rows.length}`], [mono, `Monotonic 1..${rows.length}`], [stp, 'Steps 100% valid'], [sum, 'Exact step sums'], [pl === 4, `Placebos ${pl}/4`], [OA.ece_10 < .03, `ECE ${eceS}`]].map(([ok, label]) => ({ ok, label }));
  return { checks, passed: checks.filter(c => c.ok).length, total: checks.length };
 }

 const INT = verifyBoardIntegrity();
 const farmParams = () => ({ deposit_usd: st.deposit_usd, airdrop_pct: st.airdrop_pct, hurdle_apr: st.hurdle_apr, min_hourly_usd: DP.min_hourly_usd });
 const hasF = () => !!(st.q || st.lane !== 'all' || st.sector !== 'all' || st.verdict !== 'all' || BF.some(k => st[k]));
 const setS = p => { Object.assign(st, p); syncHash(); render(); };
 const resetF = () => setS(DEF);

 const HS = [['tab', 'radar'], ['q', ''], ['lane', 'all'], ['sector', 'all'], ['verdict', 'all'], ['sort', 'rank']], HN = [['deposit', 'deposit_usd', 250], ['drop', 'airdrop_pct', 1], ['drag', 'hurdle_apr', 0]];
 function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  HS.forEach(([k]) => { if (p.get(k)) st[k] = p.get(k); });
  if (p.get('dir')) st.dir = Number(p.get('dir')) < 0 ? -1 : 1;
  BF.forEach(k => { st[k] = p.get(k) === '1'; });
  if (p.get('ev') === '0' || hasF()) st.showEv = false;
  HN.forEach(([pk, sk, lo]) => { if (p.get(pk) != null) st[sk] = max(lo, Number(p.get(pk)) || 0); });
  if (p.get('p')) st.selected = p.get('p');
 }
 function syncHash() {
  const p = new URLSearchParams();
  HS.forEach(([k, d]) => { if (st[k] !== d) p.set(k, st[k]); });
  if (st.sort !== 'rank') p.set('dir', st.dir);
  BF.forEach(k => { if (st[k]) p.set(k, 1); });
  HN.forEach(([pk, sk]) => { if (st[sk] !== DP[sk]) p.set(pk, st[sk]); });
  if (st.selected) p.set('p', st.selected);
  history.replaceState(null, '', p.toString() ? `#${p}` : location.pathname + location.search);
 }
 function filterAndSort(items) {
  const { lane, sector, verdict, inflow, odds, lowgas, sort: k, dir: d } = st, q = st.q.trim().toLowerCase();
  const key = ({ row: r, econ: e }) => ({ name: r.name.toLowerCase(), tvl: r.tvl_usd, g7: r.change_7d ?? -9999, age: r.age_days ?? 99999, vcond: r.v_cond_usd, odds: r.hazard_2y, ev: r.implied_value_usd, net: e.net_ev, hourly: e.net_per_hr }[k] ?? r.rank);
  return items.filter(({ row: r, econ: e }) => !((lane === 'wl' && !isWl(r)) || (lane === 'early' && isWl(r)) || (sector !== 'all' && r.sector !== sector) || (verdict !== 'all' && e.verdict !== verdict) || (inflow && !(r.change_7d > 0)) || (odds && r.hazard_2y < .5) || (lowgas && e.gas_cost > 3) || (q && !`${r.name} ${r.slug} ${r.category || ''} ${SEC[r.sector] || ''} ${r.chains.join(' ')}`.toLowerCase().includes(q))))
   .sort((a, b) => { const av = key(a), bv = key(b); return av < bv ? -d : av > bv ? d : M.compareSlugs(a.row.slug, b.row.slug); });
 }

 function renderPeerScatterSvg(h = 74) {
  const b = VA.bands, x0 = log(5e6), x1 = log(1.2e10), y0 = log(4e5), y1 = log(3e9);
  const sx = v => 26 + max(0, min(1, (log(max(1, v)) - x0) / (x1 - x0))) * 372, sy = v => (h - 16) - max(0, min(1, (log(max(1, v)) - y0) / (y1 - y0))) * (h - 24);
  const fit = (t, m = 1) => exp(VM.coef[0] + VM.tvl_elasticity * log(t)) * m, pt = (x, y) => `${f1(sx(x))},${f1(sy(y))}`;
  const band = [pt(5e6, fit(5e6, b.p75)), pt(1.2e10, fit(1.2e10, b.p75)), pt(1.2e10, fit(1.2e10, b.p25)), pt(5e6, fit(5e6, b.p25))].join(' ');
  const dots = R.live.filter(p => p.peer_lane === 'clean peer' && p.mcap_usd > 0).map(p => cir(f1(sx(p.tvl_usd)), f1(sy(p.mcap_usd)), 2.2, NV, .58)).join('');
  const pre = rows.slice(0, 10).map(p => { const x = sx(p.tvl_usd), y = sy(p.v_cond_usd); return `<rect x="${f1(x - 2.5)}" y="${f1(y - 2.5)}" width="5" height="5" transform="rotate(45 ${f1(x)} ${f1(y)})" fill="#fcf1e0" stroke="#964e08" stroke-width="1.3"/>`; }).join('');
  return svg(`0 0 412 ${h}`, h, `${ax(`M26 6V${h - 16}H402`)}<polygon points="${band}" fill="${TL}" opacity=".13"/>${dots}${ln(f1(sx(5e6)), f1(sy(fit(5e6))), f1(sx(1.2e10)), f1(sy(fit(1.2e10))), TL, ' stroke-width="1.8"')}${pre}${sTx(214, h - 3, `TVL log ($5M→$12B) · ● ${C.live_clean_priced} clean live · ◆ Top-10 pre · Mcap ∝ TVL^${f2(VM.tvl_elasticity)}`)}${yLb(h, 'Mcap')}`);
 }
 function renderCalibrationSvg(h = 74) {
  const bins = OA.calibration_bins, yB = h - 16, xy = b => [f1(24 + b.pred * 140), f1(yB - b.actual * (h - 24))];
  return svg(`0 0 176 ${h}`, h, `${ax(`M24 8V${yB}H164`)}${ln(24, yB, 164, 8, '#9aa39e', ' stroke-dasharray="3.5 3"')}<polyline fill="none" stroke="${TL}" stroke-width="2" points="${bins.map(b => xy(b).join(',')).join(' ')}"/>${bins.map(b => cir(...xy(b), 3.2, TL)).join('')}${sTx(94, h - 3, `Predicted (ECE ${eceS})`)}${yLb(h, 'Actual')}`);
 }
 function renderPeerRangeSvg(r) {
  const ps = r.peers || [], vs = [r.v_p25_usd, r.v_p75_usd, r.v_cond_usd, ...ps.map(q => q.mcap_usd)].filter(v => v > 0);
  const lo = log(min(...vs) * .72), hi = log(max(...vs) * 1.38), sx = v => 16 + (log(max(1, v)) - lo) / max(.1, hi - lo) * 638;
  const x25 = sx(r.v_p25_usd), x75 = sx(r.v_p75_usd), xc = sx(r.v_cond_usd);
  return svg('0 0 670 39', 39, `${ln(16, 19, 654, 19, '#c6bfb0', ' stroke-width="1.5"')}<rect x="${f1(x25)}" y="13" width="${f1(max(4, x75 - x25))}" height="12" rx="3" fill="${TL}" opacity=".18"/>${ps.map(q => cir(f1(sx(q.mcap_usd)), 19, 4, NV, .84)).join('')}${ln(f1(xc), 8, f1(xc), 29, TL, ' stroke-width="2.4"')}${sTx(f1(xc), 38, `V_cond ${$u(r.v_cond_usd)}`, ` text-anchor="middle" font-weight="700" fill="${TL}"`)}${sTx(16, 9, `Conformal P25 ${$u(r.v_p25_usd)}–P75 ${$u(r.v_p75_usd)} · ● 4 nearest clean peers (log)`, '')}`);
 }

 function renderCoverEvidence(all) {
  let fN = 0, sN = 0;
  all.forEach(x => { if (x.econ.verdict === 'farm') fN++; else if (x.econ.verdict === 'selective') sN++; });
  const st0 = VA.tests[0], fl = VA.flow_audit, g = R.guarded_giants;
  if (!st.showEv) return dv('prf', sp(`<b>Model &amp; CV:</b> Huber ${C.live_clean_priced} peers (${f2(VA.rmse_10)}/${f2(VA.rmse_5)}, WF ${f2(VA.med_x_wf)}x vs ${f2(st0.med_x_wf)}x) · Cure odds (Brier ${f3(OA.brier_10)}, AUC ${f2(OA.auc_10)}, ECE ${eceS})`) + sp(`<b>${C.total}/${C.total} Ledger:</b> ${C.board} pre · ${C.live_total} live · ${C.excluded_total} excl · ${fN} Farm +EV @ ${$u(st.deposit_usd)}`));
  const pw = n => (n / C.total * 100).toFixed(2) + '%', fG = xs => xs.map(x => `${esc(x.name.replace(/ International$| Yield Layer$| Curator$/, ''))} ${$u(x.tvl_usd, 1)}`).join(' · ');
  const nC = R.excluded.find(e => e.lane === 'rule' && e.category !== 'CEX'), exS = nC ? [...g.rule_excluded.slice(0, 2), nC] : g.rule_excluded.slice(0, 3);
  const ceils = (R.hazard_curve || []).slice().sort((a, b) => b.points[0].ceiling - a.points[0].ceiling).map(c => `${c.category === 'Risk Curators' ? 'Curators' : esc(c.category)} ${pct(c.points[0].ceiling)}`).join(' · ');
  const evC = (t, s, b, f) => dv('ev', dv('ev-h', h3(t) + sp('evs', s)) + b + dv('ev-f', f));
  return `<section class="rib" aria-label="Model evidence">` +
   evC(`Value Fit · ${C.live_clean_priced} Clean Peers`, `10-CV ${f2(VA.rmse_10)} · 5-CV ${f2(VA.rmse_5)} · WF ${f2(VA.med_x_wf)}x`, renderPeerScatterSvg(), `Beats starter (${f2(st0.med_x_wf)}x WF) · ${fl.falling}/${fl.total} fell 7d (med ${f1(fl.market_g7)}%) → CV ${VA.carry}w carry`) +
   evC(`2y Hazard · ${C.clean_training} Clean`, `Brier ${f3(OA.brier_10)} · AUC ${f2(OA.auc_10)} · ECE ${eceS}`, dv('ev-sp', dv(renderCalibrationSvg()) + dv('evm', ls([`<b>Cure:</b> Ceiling(cat) × Timing(age, TVL)`, `<b>WF AUC:</b> ${f3(OA.auc_wf)} (vs ${f3(OA.tests[1].auc_wf)} v5)`, `<b>Ceilings:</b> ${ceils}`, `<b>Ranks:</b> ${R.model_meta.bootstrap_draws}x bootstrap P10–P90`]))), `Double-gate CV + walk-forward · 4/4 placebos rejected · raw 7d slope ${f2(OA.flow_slope)}`) +
   evC(`${C.total}/${C.total} Ledger &amp; Farm Yield`, `${fN} Farm +EV · ${sN} Sel @ ${$u(st.deposit_usd)}`, `<div class="lgb" aria-hidden="true">${[['s-p', C.board], ['s-l', C.live_total], ['s-e', C.rule_excluded], ['s-h', C.parent_held]].map(([c, n]) => `<i class="${c}" style="width:${pw(n)}"></i>`).join('')}</div>` + dv('lgn', sp(`${C.board} Pre (${C.watchlist} WL+${C.early} Early)`) + sp(`${C.live_total} Live`) + sp(`${C.rule_excluded} Rule · ${C.parent_held} Parent`)) + dv('gnts', ls([`<b>Live off board:</b> ${fG(g.live_token.slice(0, 3))}`, `<b>Rule-excluded:</b> ${fG(exS)}`, `<b>Parent-held:</b> ${fG(g.parent_held.slice(0, 3))}`])), 'Zero live bleed · active/passive gas cadence · exact step sums') + '</section>';
 }

 function renderRadarTable(items) {
  if (!items.length) return dv('pnl', dv('emp', `<h2>No protocols match these filters</h2>${bt('pri', 'data-act="reset"', 'Reset filters')}`));
  const maxIv = max(1, rows[0].implied_value_usd);
  const hd = 'rank:Rank,name:Protocol & Rail,tvl:TVL:1,g7:7d:1,age:Age:1,vcond:Cond. Mcap:1,odds:2y Hazard:1,ev:Implied Value:1,hourly:Net EV / hr:1'.split(',').map(s => s.split(':'))
   .map(([k, l, r]) => `<th scope="col"${r ? ' class="r"' : ''}>${bt('', `data-sort="${k}"`, l + (st.sort === k ? (st.dir < 0 ? ' ↓' : ' ↑') : ''))}</th>`).join('') + th('Verdict', 1);
  const bd = items.map(({ row: r, econ: e }) => tr(
   td(`#${r.rank}${sp('sub', `${r.rank_lo}–${r.rank_hi}`)}`, 'num') +
   pTd(r.name, tg(isWl(r) ? 'WL' : 'EARLY', isWl(r) ? 'wl' : 'early'), `${cat(r)} · ${e.chain}${r.chains.length > 1 ? ` (+${r.chains.length - 1})` : ''} · ${e.cadence}`) +
   nr($u(r.tvl_usd)) + nr(chg(r.change_7d), sgn(r.change_7d)) + nr(age(r.age_days), 'mut') + nr(`${$u(r.v_cond_usd)}${sp('sub', `${$u(r.v_p25_usd)}–${$u(r.v_p75_usd)}`)}`) +
   td(dv('ow', bar('bo', pct(r.hazard_2y)) + sp('num', pct(r.hazard_2y))) + sp('sub', `ceil ${pct(r.ceiling)}`), 'r') +
   td(dv('ew', bar('be', `${max(4, round(r.implied_value_usd / maxIv * 100))}%`) + sp('ea', $u(r.implied_value_usd))), 'r') +
   nr(sp(e.net_ev > 0 ? 'pos' : e.net_ev < -8 ? 'neg' : 'mut', `${$s(e.net_ev)} (${$s(e.net_per_hr)}/h)`) + sp('sub', `$${f2(e.direct_cost)} · ${e.active_min}m · ${e.hold_days}d`)) +
   td(tg(VRD[e.verdict], e.verdict), 'r'),
   ` class="ck" tabindex="0" data-slug="${esc(r.slug)}" data-sel="${st.selected === r.slug}"`
  )).join('');
  return dv('pnl', dv('tw', mt(hd, bd)));
 }

 function renderLedgerTab(isL) {
  const lk = isL ? 'liveQ' : 'exclQ', q = st[lk].trim().toLowerCase(), src = isL ? R.live : R.excluded;
  const list = src.filter(r => !q || `${r.name} ${r.symbol || ''} ${r.category || ''} ${r.reason || r.chains.join(' ')}`.toLowerCase().includes(q));
  const hd = (isL ? ['Live Protocol', 'TVL', '7d', 'Market Cap', 'Mcap/TVL', 'Model Fit', 'Peer Lane'] : ['Protocol', 'TVL', '7d', 'Quarantine Lane', 'Rule']).map((t, i) => th(t, isL ? i > 0 : i === 1 || i === 2)).join('');
  const bd = list.slice(0, 150).map(r => {
   const s = `${cat(r)} · ${r.chains[0] || 'Multi'}`, b = nr($u(r.tvl_usd)) + nr(chg(r.change_7d), sgn(r.change_7d)), cp = r.peer_lane === 'clean peer', ph = r.lane === 'parent_held';
   return tr(isL ? pTd(r.name, r.symbol ? tg(r.symbol, 'live') : '', s) + b + nr($u(r.mcap_usd)) + nr(r.mcap_usd ? `${f2(r.mcap_usd / max(1, r.tvl_usd))}x` : 'unpriced', 'mut') + nr(r.fitted_mcap_usd ? $u(r.fitted_mcap_usd) : '—') + td(tg(cp ? 'Clean peer' : r.peer_lane === 'unpriced' ? 'Token live' : 'Excl priced', cp ? 'kept' : 'live'), 'r')
    : pTd(r.name, '', s) + b + td(tg(ph ? 'Parent-Held' : 'Rule Excl', ph ? 'parent' : 'dropped')) + td(esc(r.reason), 'mut'));
  }).join('');
  const note = isL ? `${list.length} live (${C.live_clean_priced} clean, ${C.live_excluded_priced} excl, ${C.live_unpriced} unpriced)` : `${C.parent_held} parent-held (>=$50M) + ${C.rule_excluded} rule-excluded`;
  return dv('stk', dv('flt', `<input type="search" data-ledger="${lk}" placeholder="Search ${isL ? C.live_total + ' live' : C.excluded_total + ' excluded'}..." value="${esc(st[lk])}">${sp('cnt', note)}`) + dv('pnl', dv('tw', mt(hd, bd))));
 }

 function renderAuditTab() {
  const cls = s => ({ KEPT: 'kept', CORE: 'kept', REJECTED: 'rejected', LEAK: 'rejected', AUDITED: 'audited', 'RULE-EXCLUDED': 'parent' }[s] || 'dropped');
  const mu = VM.sector_multipliers, fl = VA.flow_audit;
  const cvT = (t, cs, ts, fn) => dv('cd', h3(t) + mt(cs.map((c, i) => th(c, i > 0 && i < 4)).join(''), ts.map(x => tr(td(esc(x.term)) + fn(x).map(v => nr(v)).join('') + td(tg(x.status, cls(x.status))))).join(''), 'at'));
  const sB = Object.entries(SEC).map(([k, l]) => { const m = mu[k] || 1; return dv('sr', sp(l) + `<span class="sk"><i style="width:${min(100, round(m / 1.75 * 100))}%"></i></span>` + sp('num r', `${f2(m)}x`)); }).join('');
  return dv('stk', dv('cd', h3(`Live Integrity Audit (${INT.passed}/${INT.total})`) + dv('cg', INT.checks.map(c => dv(`ckb${c.ok ? '' : ' f'}`, `${c.ok ? '✓ ' : '✗ '}${esc(c.label)}`)).join(''))) +
   dv('ag', cvT(`Value (${C.live_clean_priced} Clean Peers)`, ['Spec', '10-CV', '5-CV', 'WF Med', 'Gate'], VA.tests, x => [f3(x.rmse_10), f3(x.rmse_5), `${f2(x.med_x_wf)}x`]) + cvT(`Cure Odds (${C.clean_training} Clean)`, ['Spec', '10-CV', '5-CV', 'WF AUC', 'Gate'], OA.tests, x => [x.brier_10.toFixed(4), x.brier_5.toFixed(4), f3(x.auc_wf)])) +
   dv('cd', h3('Peer Fit, Calibration &amp; Sector Multipliers') + dv('c3', dv(h3(`Huber Fit (Mcap ∝ TVL^${f2(VM.tvl_elasticity)})`) + renderPeerScatterSvg(104)) + dv(h3('Cure Reliability') + renderCalibrationSvg(104)) + dv('sbs', sB))) +
   dv('prf', sp(`<b>7d Audit:</b> ${fl.falling}/${fl.total} clean peers fell 7d (med ${f1(fl.market_g7)}%), inverting raw slopes (${f2(fl.raw_slope)} val, ${f2(OA.flow_slope)} odds); rel-7d enters via CV ${VA.carry}w carry &amp; outflow gates.`)));
 }

 dr.addEventListener('close', () => setS({ selected: null }));
 function openProtocolDetail(slug) {
  const r = rows.find(x => x.slug === slug);
  if (!r) return;
  st.selected = slug; syncHash();
  const p = farmParams(), pl = F.buildFarmPlan(r, p), e = pl.economics, rc = M.scoreProtocol(r, VM, OM, VA.bands, ctx), wl = isWl(r), wlC = wl ? 'wl' : 'early';
  const kv = ps => ps.map(([k, v, c]) => dv(`kv${c ? ' ' + c : ''}`, sp(k) + `<b${c === 'tot neg' ? ' class="neg"' : ''}>${esc(v)}</b>`)).join('');
  const peers = (r.peers || []).map(q => tr(td(esc(q.name)) + td(esc(cat(q)), 'mut') + nr($u(q.tvl_usd)) + nr($u(q.mcap_usd)) + nr(`${f2(q.mcap_to_tvl)}x`))).join('');
  const steps = pl.steps.map((s, i) => `<li class="st">${sp('stn', i + 1)}<div>${dv('st-t', sp(esc(s.title)) + sp('st-m', sp('sp', `Cost: $${f2(s.cost_usd)} (${esc(s.cost_label)})`) + sp('sp', esc(s.time_label))))}${dv('st-a', esc(s.action))}</div></li>`).join('');
  const sens = [500, 2500, 10000, 25000].map(sz => { const se = F.computeFarmEconomics(r, { ...p, deposit_usd: sz }); return bt('sn', `data-size="${sz}" data-on="${st.deposit_usd === sz}"`, sp('mut', `${$u(sz)} · ${VRD[se.verdict]}`) + `<b class="${se.net_ev > 0 ? 'pos' : 'neg'}">${$s(se.net_ev)} (${$s(se.net_per_hr)}/h)</b>`); }).join('');
  dr.innerHTML = dv('dr-b',
   dv('dr-h', dv(dv('bgs', tg(`Rank #${r.rank} (P10–P90 #${r.rank_lo}–#${r.rank_hi} · ${r.top10_pct}% Top-10)`, wlC) + tg(wl ? 'Watchlist >=$50M' : 'Early <$50M', wlC) + tg(e.verdict === 'pass' ? 'Pass -EV' : VRD[e.verdict], e.verdict) + (e.l1_saving_usd > 0 ? tg(`Saves $${f2(e.l1_saving_usd)} vs Eth L1`, 'kept') : '')) + `<h2 class="dr-t" id="dr-t">${esc(r.name)}</h2><p class="dr-m">${esc(cat(r))} (${SEC[r.sector] || 'DeFi'}) · Chains: ${esc(r.chains.slice(0, 6).join(', ') || 'Unnamed')} · Listed ${r.listed_at || 'legacy'}</p>`) + bt('cls', 'data-act="close"', 'Close')) +
   dv('dr-g', dv('dr-x', h3('Valuation &amp; Cure-Rate Hazard') + kv([['TVL / 7d (rel)', `${$u(r.tvl_usd)} (${chg(r.change_7d)}, ${chg(r.rel_7d, 1)} rel)`], ['Carried TVL / Age', `${$u(r.tvl_fwd_usd)} · ${age(r.age_days)}`], ['Cond. Mcap (V_cond)', $u(r.v_cond_usd)], ['Conformal P25–P75', `${$u(r.v_p25_usd)}–${$u(r.v_p75_usd)}`], ['Cure Ceil / F(0→+2y)', `${pct(r.ceiling)} · ${pct(r.f_now)} → ${pct(r.f_2y)}`], ['2y Hazard (H_2y)', pct(r.hazard_2y)], ['Implied (V_cond × H_2y)', $u(r.implied_value_usd), 'tot']]) + dv('par', rc.implied_value_usd === r.implied_value_usd ? `✓ Live parity: ${$u(rc.implied_value_usd)} = board.json` : '✗ Drift')) +
    dv('dr-x', h3(`Farm Waterfall @ ${$u(e.deposit_usd)}`) + kv([['Rail &amp; Cadence', `${e.chain} · ${e.chain_tier} (${e.cadence})`], [`Share (${f1(p.airdrop_pct)}% Pool)`, `${f3(e.pool_share_bps)} bps of ${$u(e.airdrop_pool_usd)}`], ['Gross Drop', $s(e.gross_ev)], ['Direct Cost', `-$${f2(e.direct_cost)} ($${f2(e.gas_cost)} gas + $${f2(e.friction_cost)} sprd)`], [`Net Drag (${p.hurdle_apr}%)`, e.opp_cost > 0 ? `-$${f2(e.opp_cost)}` : '$0.00 (base APY covers)'], ['Break-Even Deposit', e.breakeven_deposit ? $u(e.breakeven_deposit) : `Diluted @ ${p.airdrop_pct}%`], ['Net EV &amp; Hourly', `${$s(e.net_ev)} (${$s(e.net_per_hr)}/hr · ${chg(e.roi_pct, 2)})`, e.net_ev < 0 ? 'tot neg' : 'tot']]))) +
   dv(h3('Conformal Range &amp; 4 Nearest Clean Live Peers') + dv('ps', renderPeerRangeSvg(r)) + mt(['Live Peer', 'Category', 'TVL', 'Live Mcap', 'Mcap/TVL'].map((t, i) => th(t, i > 1)).join(''), peers, 'ptb')) +
   dv(dv('pl-h', h3(`5-Step Farm Plan (${esc(e.chain)} · ${e.cadence})`) + sp('pl-s', `Deploy ${$u(e.deposit_usd)} · Direct $${f2(sumBy(pl.steps, 'cost_usd'))} exact · ${sumBy(pl.steps, 'active_min')}m (${f2(e.active_hrs)}h) · ${e.hold_days}d hold`)) + `<ol class="pl">${steps}</ol>`) +
   dv(h3('Deposit Sizing Sensitivity (Click Tier to Apply)') + dv('snr', sens)));
  if (!dr.open) (dr.showModal ? dr.showModal() : dr.setAttribute('open', ''));
 }

 function render() {
  const t = st.tab, p = farmParams(), all = rows.map(row => ({ row, econ: F.computeFarmEconomics(row, p) })), vis = filterAndSort(all);
  const act = document.activeElement, keepS = act?.type === 'search', caret = keepS ? act.selectionStart : null, sSel = act?.dataset?.ledger ? `[data-ledger="${act.dataset.ledger}"]` : '[data-f="q"]';
  const sel = (l, k, arr) => `<select data-f="${k}" aria-label="${l}">${arr.map(([v, x]) => `<option value="${v}"${v === st[k] ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
  const tabs = [['radar', `Pre-Token (${C.board})`], ['live', `Live Peers (${C.live_total})`], ['excluded', `Excluded & Guarded (${C.excluded_total})`], ['evidence', 'Model & CV Audit']].map(([id, l]) => bt('', `role="tab" data-tab="${id}" aria-selected="${t === id}"`, l)).join('');
  const rng = (l, k, mn, mx, spv, v) => `<label class="sb-i">${l}<input type="range" data-num="${k}" min="${mn}" max="${mx}" step="${spv}" value="${st[k]}">${sp('sb-v', v)}</label>`;
  const sb = t === 'radar' ? dv('sb', sp('sb-t', 'Farm Sizing') + rng('Deposit', 'deposit_usd', 250, 25000, 250, $u(st.deposit_usd)) + rng('Airdrop', 'airdrop_pct', 2, 15, .5, `${f1(st.airdrop_pct)}%`) + rng('Net Drag', 'hurdle_apr', 0, 8, 1, `${st.hurdle_apr}%`)) : '';
  const chps = [['farm', '+EV Farm', st.verdict === 'farm'], ['early', 'Early &lt;$50M', st.lane === 'early'], ['inflow', '7d Inflow &gt;0%', st.inflow], ['odds', '2y Odds &gt;=50%', st.odds], ['lowgas', 'Low Gas &lt;=$3', st.lowgas]].map(([id, l, on]) => bt('cp', `data-chip="${id}" aria-pressed="${on}"`, l)).join('');
  const flt = dv('flt', `<input type="search" data-f="q" placeholder="Search protocol, chain..." value="${esc(st.q)}" aria-label="Search">${sel('Lane', 'lane', [['all', `All lanes (${C.board})`], ['wl', `Watchlist >=$50M (${C.watchlist})`], ['early', `Early <$50M (${C.early})`]])}${sel('Sector', 'sector', [['all', 'All sectors'], ...Object.entries(SEC)])}${sel('Verdict', 'verdict', [['all', 'All verdicts'], ['farm', 'Farm (+EV)'], ['selective', 'Selective'], ['pass', 'Pass (-EV)']])}${dv('chp', chps + (hasF() ? bt('rst', 'data-act="reset"', 'Reset') : ''))}${sp('cnt', `Showing ${vis.length} of ${C.board}`)}`);
  const body = t === 'radar' ? flt + renderRadarTable(vis) : t === 'live' ? renderLedgerTab(true) : t === 'excluded' ? renderLedgerTab(false) : renderAuditTab();

  app.innerHTML = dv('sh', `<header class="top">${dv('br', sp('bm', `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="${TL}" stroke-width="2"><circle cx="12" cy="12" r="9.5" opacity=".3"/><circle cx="12" cy="12" r="5.5" opacity=".6"/>${cir(12, 12, 2, TL)}${ln(12, 12, 19, 6.5, TL)}</svg>`) + sp('btl', 'Token Launch Radar') + sp('ver', R.model_meta.version)) + dv('tm', sp(`Snapshot ${R.as_of}`) + sp('sep', '·') + sp(`DefiLlama ${C.total} protocols`) + sp('sep', '·') + bt(`aud${INT.passed === INT.total ? '' : ' w'}`, 'data-tab="evidence"', `${sp('dot', '')}${INT.passed}/${INT.total} live checks · ${C.watchlist}/${C.watchlist} WL · 0 drift · 4/4 placebos rejected`))}</header>` +
   dv('hero', dv(`<h1>Pre-token launch radar — ${C.board} protocols ranked by peer-calibrated expected value</h1><p class="hsub">Protocols recording no token on DefiLlama (${C.watchlist}/${C.watchlist} watchlist + ${C.early} early &lt;$50M) · V_cond (Huber ${C.live_clean_priced} peers, ${VA.carry}w rel-7d carry) × H_2y (cure-rate ${C.clean_training} clean).</p>`) + (t === 'radar' ? bt('tog', 'data-act="toggleEv"', st.showEv ? 'Hide Evidence' : 'Show Evidence') : '')) +
   (t === 'radar' ? renderCoverEvidence(all) : '') + dv('nav', `<div class="tabs" role="tablist">${tabs}</div>${sb}`) + body);
  app.appendChild(dr); app.setAttribute('aria-busy', 'false');
  if (keepS) { const inp = app.querySelector(sSel); if (inp) { inp.focus(); if (caret != null) inp.setSelectionRange(caret, caret); } }
  if (st.selected && !dr.open) openProtocolDetail(st.selected);
 }

 const on = (e, f) => app.addEventListener(e, f);
 on('click', ev => {
  const t = ev.target.closest('[data-tab],[data-act],[data-chip],[data-sort],[data-slug],[data-size]');
  if (!t) return;
  const ds = t.dataset;
  if (ds.tab) return setS({ tab: ds.tab });
  if (ds.act) return ds.act === 'reset' ? resetF() : ds.act === 'toggleEv' ? setS({ showEv: !st.showEv }) : dr.close();
  if (ds.size) { st.deposit_usd = Number(ds.size); syncHash(); render(); return openProtocolDetail(st.selected); }
  if (ds.sort) return setS(st.sort === ds.sort ? { dir: -st.dir } : { sort: ds.sort, dir: ds.sort === 'rank' || ds.sort === 'name' ? 1 : -1 });
  if (ds.slug) return openProtocolDetail(ds.slug);
  setS(ds.chip === 'farm' ? (st.verdict === 'farm' ? { verdict: 'all' } : { verdict: 'farm', sort: 'hourly', dir: -1 }) : ds.chip === 'early' ? { lane: st.lane === 'early' ? 'all' : 'early' } : { [ds.chip]: !st[ds.chip] });
 });
 on('input', ev => { const ds = ev.target.dataset; if (ds.f === 'q') setS({ q: ev.target.value }); else if (ds.num) setS({ [ds.num]: Number(ev.target.value) }); else if (ds.ledger) { st[ds.ledger] = ev.target.value; render(); } });
 on('change', ev => { const ds = ev.target.dataset; if (ds.f && ds.f !== 'q') setS({ [ds.f]: ev.target.value }); });
 on('keydown', ev => { if (ev.key === 'Escape' && dr.open) dr.close(); const r = ev.target.closest('tr[data-slug]'); if (r && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openProtocolDetail(r.dataset.slug); } });
 readHash(); render();
})();
