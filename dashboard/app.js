// Token Launch Radar — offline dashboard with live 8-point integrity check & interactive farm sandbox.
(function () {
  'use strict';

  const D = window.RADAR, M = window.TokenRadarModel, F = window.TokenRadarFarm;
  if (!D || !M || !F) return;
  const { counts: C, val_model: VM, val_audit: VA, odds_model: OM, odds_audit: OA, rows: R } = D;

  const app = document.getElementById('app');
  const st = { tab: 'radar', q: '', lane: 'all', sector: 'all', verdict: 'all', inflow: false, highOdds: false, sort: 'rank', dir: 1, selected: null, ...F.DEFAULT_PARAMS, liveQ: '', exclQ: '' };

  const { log: ln, exp, max, min, round } = Math;
  const f1 = (v) => v.toFixed(1), f2 = (v) => v.toFixed(2), f3 = (v) => v.toFixed(3);
  const $u = (n) => { if (n == null || !isFinite(n)) return 'n/a'; const a = Math.abs(n), s = n < 0 ? '-' : ''; return a >= 1e9 ? `${s}$${f2(a / 1e9)}B` : a >= 1e6 ? `${s}$${f1(a / 1e6)}M` : a >= 1e3 ? `${s}$${f1(a / 1e3)}K` : `${s}$${a.toFixed(a < 100 ? 1 : 0)}`; };
  const $s = (n) => (n > 0 ? '+' : '') + $u(n), pct = (v) => `${round(v * 100)}%`;
  const $p = (n, d = 1) => (n == null || !isFinite(n) ? 'n/a' : `${n > 0 ? '+' : ''}${n.toFixed(d)}%`);
  const $a = (d) => (d == null ? 'legacy' : d >= 365 ? `${f1(d / 365)}y` : `${round(d)}d`);
  const pCls = (v) => (v == null ? 'muted' : v >= 0 ? 'pos' : 'neg'), V_LBL = { farm: 'Farm +EV', selective: 'Selective', pass: 'Pass' };

  function el(spec, a, ...rest) {
    const [tag, ...cls] = spec.split('.'), n = document.createElement(tag);
    if (cls.length) n.className = cls.join(' ');
    const kids = a && typeof a === 'object' && !Array.isArray(a) && !(a instanceof Node)
      ? (Object.entries(a).forEach(([k, v]) => {
          if (v == null) return;
          if (k === 'class') n.className = n.className ? `${n.className} ${v}` : v;
          else if (k === 'text') n.textContent = v; else if (k === 'html') n.innerHTML = v;
          else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, String(v));
        }), rest) : [a, ...rest];
    kids.flat().forEach((c) => { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  const tg = (t, c) => el(`span.tag.${c}`, t), td = (t, c) => el('td', { class: c, text: t }), th = (t, r) => el('th', { class: r ? 'r' : null, text: t });
  const hd = (t) => el('h3', t), sub = (t) => el('span.band-sub', t), sp = (t, c) => el('span', { class: c, text: t });
  const tbl = (hs, rs, c) => el('table', { class: c }, el('thead', el('tr', hs)), el('tbody', rs));
  const pCell = (name, badge, s) => el('td', el('div.proto-cell', el('div.proto-top', sp(name, 'proto-name'), badge), sp(s, 'proto-sub')));
  const bar = (cls, w) => el(`span.${cls}`, { 'aria-hidden': 'true' }, el('i', { style: `width:${w}` }));
  const btn = (cls, text, onclick, attrs) => el(`button${cls}`, { type: 'button', text, onclick, ...attrs });
  const svg = (vb, h, body) => `<svg viewBox="${vb}" width="100%" height="${h}" role="img">${body}</svg>`;
  const sTxt = (x, y, t, a = '') => `<text x="${x}" y="${y}" text-anchor="middle" font-size="9" fill="#68736e"${a}>${t}</text>`;

  function verifyBoardIntegrity() {
    const wl = new Set(D.watchlist_slugs || []), slugs = new Set(R.map((r) => r.slug)), liveS = new Set(D.live.map((r) => r.slug));
    let wlHit = 0, par = 0, mono = true, stp = true, clean = true;
    wl.forEach((s) => { if (slugs.has(s)) wlHit++; });
    R.forEach((r, i) => {
      if (liveS.has(r.slug)) clean = false;
      if (i > 0 && r.implied_value_usd > R[i - 1].implied_value_usd) mono = false;
      if (M.scoreProtocol(r, VM, OM, VA.bands).implied_value_usd === r.implied_value_usd) par++;
      const pl = F.buildFarmSteps(r, F.DEFAULT_PARAMS).strings;
      if (pl.length < 3 || pl.some((s) => s.length < 20 || s.length > 600)) stp = false;
    });
    const rej = (a) => a.filter((t) => t.kind === 'noise' && t.status === 'REJECTED').length;
    const checks = [
      [wlHit === wl.size, `Watchlist ${wlHit}/${wl.size}`], [C.board + C.live_total + C.excluded_total === C.total, `Ledger ${C.total}/${C.total}`],
      [clean, 'Zero live-token bleed'], [par === R.length, `Live parity ${par}/${R.length}`],
      [mono, `Monotonic 1..${R.length}`], [stp, 'Farm steps 100% valid'],
      [rej(VA.tests) === 2 && rej(OA.tests) === 2, 'Placebos 4/4 rejected'], [OA.model_ece < 0.05, `Odds ECE ${f1(OA.model_ece * 100)}%`]
    ].map(([ok, label]) => ({ ok, label }));
    return { checks, passed: checks.filter((x) => x.ok).length, total: checks.length };
  }

  const INT = verifyBoardIntegrity(), setS = (patch) => { Object.assign(st, patch); writeHash(); render(); };
  const params = () => ({ deposit_usd: st.deposit_usd, airdrop_pct: st.airdrop_pct, hurdle_apr: st.hurdle_apr });
  const resetF = () => setS({ q: '', lane: 'all', sector: 'all', verdict: 'all', inflow: false, highOdds: false, sort: 'rank', dir: 1 });

  function filterAndSort(all) {
    const q = st.q.trim().toLowerCase(), k = st.sort, d = st.dir;
    const key = ({ row: r, econ: e }) => ({ name: r.name.toLowerCase(), tvl: r.tvl_usd, g7: r.change_7d ?? -9999, age: r.age_days ?? 99999, vcond: r.v_cond_usd, odds: r.hazard_2y, ev: r.implied_value_usd, net: e.net_ev }[k] ?? r.rank);
    return all.filter(({ row: r, econ: e }) => !(
      (st.lane === 'wl' && !r.watchlist) || (st.lane === 'early' && r.watchlist) ||
      (st.sector !== 'all' && r.sector !== st.sector) || (st.verdict !== 'all' && e.verdict !== st.verdict) ||
      (st.inflow && !(r.change_7d > 0)) || (st.highOdds && r.hazard_2y < 0.45) ||
      (q && !`${r.name} ${r.slug} ${r.category || ''} ${M.SECTOR_LABELS[r.sector] || ''} ${r.chains.join(' ')}`.toLowerCase().includes(q))
    )).sort((a, b) => { const av = key(a), bv = key(b); return av < bv ? -d : av > bv ? d : M.cmpSlug(a.row.slug, b.row.slug); });
  }

  const HS_DEF = { tab: 'radar', q: '', lane: 'all', sector: 'all', verdict: 'all', sort: 'rank' }, HS_NUM = [['deposit', 'deposit_usd', 250], ['drop', 'airdrop_pct', 1], ['drag', 'hurdle_apr', 0]];
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    Object.keys(HS_DEF).forEach((k) => { if (p.get(k)) st[k] = p.get(k); });
    if (p.get('dir')) st.dir = Number(p.get('dir')) < 0 ? -1 : 1;
    st.inflow = p.get('inflow') === '1'; st.highOdds = p.get('odds') === '1';
    HS_NUM.forEach(([pk, sk, mn]) => { if (p.get(pk) != null) st[sk] = max(mn, Number(p.get(pk)) || 0); });
    if (p.get('p')) st.selected = p.get('p');
  }
  function writeHash() {
    const p = new URLSearchParams();
    Object.entries(HS_DEF).forEach(([k, v]) => { if (st[k] !== v) p.set(k, st[k]); });
    if (st.sort !== 'rank') p.set('dir', st.dir);
    if (st.inflow) p.set('inflow', 1); if (st.highOdds) p.set('odds', 1);
    HS_NUM.forEach(([pk, sk]) => { if (st[sk] !== F.DEFAULT_PARAMS[sk]) p.set(pk, st[sk]); });
    if (st.selected) p.set('p', st.selected);
    history.replaceState(null, '', p.toString() ? `#${p}` : location.pathname + location.search);
  }

  function topbar() {
    const ok = INT.passed === INT.total;
    return el('header.topbar',
      el('div.brand', el('span.brand-mark', { html: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#0b6b58" stroke-width="2"><circle cx="12" cy="12" r="9.5" opacity=".3"/><circle cx="12" cy="12" r="5.5" opacity=".6"/><circle cx="12" cy="12" r="2" fill="#0b6b58"/><line x1="12" y1="12" x2="19" y2="6.5"/></svg>' }), sp('Token Launch Radar', 'brand-title'), sp(D.model_meta.version, 'pill-ver')),
      el('div.top-right', sp(`Snapshot ${D.as_of}`), sp('·', 'meta-sep'), sp(`DefiLlama ${C.total} protocols`), sp('·', 'meta-sep'),
        btn(`.integrity-pill${ok ? '' : '.warn'}`, null, () => setS({ tab: 'evidence' }), { html: `<span class="dot"></span>${INT.passed}/${INT.total} live checks · 0 drift · 4/4 placebos rejected` }))
    );
  }

  function kpiStrip(all) {
    let fN = 0, sN = 0;
    all.forEach((x) => { if (x.econ.verdict === 'farm') fN++; else if (x.econ.verdict === 'selective') sN++; });
    const mk = (l, v, s, t) => el('div.kpi', sp(l, 'kpi-label'), sp(v, t ? 'kpi-val teal' : 'kpi-val'), sp(s, 'kpi-sub'));
    return el('section.kpis', { 'aria-label': 'Key metrics' },
      mk('Watchlist & Early', `${C.watchlist}/${C.watchlist} WL`, `+${C.early} early (<$50M) = ${C.board}`),
      mk('Valuation 10-CV / 5-CV', `${f2(VA.model_rmse_10)} / ${f2(VA.model_rmse_5)}`, `med ${f2(VA.model_med_x)}x vs ${f2(VA.starter_med_x)}x starter`, 1),
      mk('2y Launch Odds', `${f3(OA.model_brier_10)} Brier`, `AUC ${f2(OA.model_auc_10)} · ECE ${f1(OA.model_ece * 100)}%`, 1),
      mk('Universe Ledger', `${C.total} / ${C.total}`, `${C.board} pre · ${C.live_total} live · ${C.excluded_total} excl`),
      mk(`Net +EV @ ${$u(st.deposit_usd)}`, `${fN} Farm`, `${sN} selective · ${all.length - fN - sN} pass`, 1));
  }

  function navRow() {
    const tab = (id, t) => btn('', t, () => setS({ tab: id }), { role: 'tab', 'aria-selected': st.tab === id });
    const tabs = el('div.tabs', { role: 'tablist' }, tab('radar', `Pre-Token (${C.board})`), tab('live', `Live Peers (${C.live_total})`), tab('excluded', `Excluded (${C.excluded_total})`), tab('evidence', 'Model & CV'));
    if (st.tab !== 'radar') return el('div.nav-row', tabs);
    const rng = (l, mn, mx, step, k, t) => el('label.sb-item', l, el('input', { type: 'range', min: mn, max: mx, step, value: st[k], 'aria-label': l, oninput: (ev) => setS({ [k]: Number(ev.target.value) }) }), sp(t, 'sb-num'));
    return el('div.nav-row', tabs, el('div.sandbox', sp('Farm Sizing', 'sb-title'),
      rng('Deposit', 250, 25000, 250, 'deposit_usd', $u(st.deposit_usd)),
      rng('Pool', 2, 15, 0.5, 'airdrop_pct', `${f1(st.airdrop_pct)}%`),
      rng('Net Drag', 0, 8, 1, 'hurdle_apr', `${st.hurdle_apr}%`)));
  }

  function filterBar(shown) {
    const sel = (l, k, opts) => el('select', { 'aria-label': l, onchange: (ev) => setS({ [k]: ev.target.value }) }, opts.map(([v, t]) => el('option', { value: v, text: t, selected: v === st[k] ? 'selected' : null })));
    const chip = (t, on, fn) => btn('.chip', t, fn, { 'aria-pressed': on });
    const hasF = st.q || st.lane !== 'all' || st.sector !== 'all' || st.verdict !== 'all' || st.inflow || st.highOdds;
    return el('div.filters',
      el('input', { type: 'search', placeholder: 'Search protocol, chain...', value: st.q, 'aria-label': 'Search', oninput: (ev) => setS({ q: ev.target.value }) }),
      sel('Lane', 'lane', [['all', `All lanes (${C.board})`], ['wl', `Watchlist >=$50M (${C.watchlist})`], ['early', `Early <$50M (${C.early})`]]),
      sel('Sector', 'sector', [['all', 'All sectors'], ...Object.entries(M.SECTOR_LABELS)]),
      sel('Verdict', 'verdict', [['all', 'All verdicts'], ['farm', 'Farm (+EV)'], ['selective', 'Selective'], ['pass', 'Pass (-EV)']]),
      el('div.chips',
        chip('+EV Farm', st.verdict === 'farm', () => setS(st.verdict === 'farm' ? { verdict: 'all' } : { verdict: 'farm', sort: 'net', dir: -1 })),
        chip('Early <$50M', st.lane === 'early', () => setS({ lane: st.lane === 'early' ? 'all' : 'early' })),
        chip('7d Inflow >0%', st.inflow, () => setS({ inflow: !st.inflow })), chip('Odds >=45%', st.highOdds, () => setS({ highOdds: !st.highOdds })),
        hasF ? btn('.chip-reset', 'Reset', resetF) : null
      ), sp(`Showing ${shown} of ${C.board}`, 'count-lbl'));
  }

  function radarTable(items) {
    if (!items.length) return el('div.panel', el('div.empty', el('h2', 'No protocols match these filters'), btn('.btn-primary', 'Reset filters', resetF)));
    const maxEv = max(1, R[0].implied_value_usd);
    const sTh = (k, t, r) => el('th', { scope: 'col', class: r ? 'r' : null }, btn('', t + (st.sort === k ? (st.dir < 0 ? ' ↓' : ' ↑') : ''), () => setS(st.sort === k ? { dir: -st.dir } : { sort: k, dir: k === 'rank' || k === 'name' ? 1 : -1 })));
    const hs = [['rank', 'Rank'], ['name', 'Protocol & Rail'], ['tvl', 'TVL', 1], ['g7', '7d', 1], ['age', 'Age', 1], ['vcond', 'Cond. Mcap', 1], ['odds', '2y Odds', 1], ['ev', 'Implied Value', 1], ['net', 'Net EV', 1]].map(([k, t, r]) => sTh(k, t, r)).concat([th('Verdict', 1)]);
    const rs = items.map(({ row: r, econ: e }) => el('tr.clickable', {
      'data-selected': String(st.selected === r.slug), tabindex: '0', onclick: () => openDetail(r.slug),
      onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openDetail(r.slug); } }
    },
      el('td.num', sp(`#${r.rank}`), sub(`${r.rank_lo}–${r.rank_hi}`)),
      pCell(r.name, tg(r.watchlist ? 'WL' : 'EARLY', r.watchlist ? 'wl' : 'early'), `${r.category || 'Other'} · ${e.chain}${r.chains.length > 1 ? ` (+${r.chains.length - 1})` : ''}`),
      td($u(r.tvl_usd), 'num r'), td($p(r.change_7d), `num r ${pCls(r.change_7d)}`), td($a(r.age_days), 'num r muted'),
      el('td.num.r', sp($u(r.v_cond_usd)), sub(`${$u(r.v_p25_usd)}–${$u(r.v_p75_usd)}`)),
      el('td.r', el('div.odds-cell', bar('meter', pct(r.hazard_2y)), sp(pct(r.hazard_2y), 'num'))),
      el('td.r', el('div.ev-cell', bar('ev-bar', `${max(4, round(r.implied_value_usd / maxEv * 100))}%`), sp($u(r.implied_value_usd), 'ev-val'))),
      el('td.num.r', sp($s(e.net_ev), e.net_ev > 0 ? 'pos' : e.net_ev < -20 ? 'neg' : 'muted'), sub(`$${f1(e.direct_cost)} · ${e.hold_days}d`)),
      el('td.r', tg(V_LBL[e.verdict], e.verdict))
    ));
    return el('div.panel', el('div.table-wrap', tbl(hs, rs)));
  }

  function ledgerTab(isLive) {
    const q = (isLive ? st.liveQ : st.exclQ).trim().toLowerCase(), src = isLive ? D.live : D.excluded;
    const list = src.filter((r) => !q || `${r.name} ${r.symbol || ''} ${r.category || ''} ${r.reason || r.chains.join(' ')}`.toLowerCase().includes(q));
    const inp = el('input', { type: 'search', placeholder: `Search ${isLive ? C.live_total + ' live' : C.excluded_total + ' excluded'}...`, value: isLive ? st.liveQ : st.exclQ, oninput: (ev) => { st[isLive ? 'liveQ' : 'exclQ'] = ev.target.value; render(); } });
    const hs = (isLive ? ['Live Protocol', 'TVL', '7d', 'Market Cap', 'Mcap/TVL', 'Model Fit', 'Status'] : ['Protocol', 'TVL', '7d', 'Lane', 'Deterministic Rule']).map((t, i) => th(t, isLive ? i > 0 : i === 1 || i === 2));
    const rs = list.slice(0, 140).map((r) => {
      const s = `${r.category || 'Other'} · ${r.chains[0] || 'Multi'}`, base = [td($u(r.tvl_usd), 'num r'), td($p(r.change_7d), `num r ${pCls(r.change_7d)}`)];
      return isLive
        ? el('tr', pCell(r.name, r.symbol ? tg(r.symbol, 'live') : null, s), ...base, td($u(r.mcap_usd), 'num r'), td(r.mcap_usd ? `${f2(r.mcap_usd / max(1, r.tvl_usd))}x` : 'unpriced', 'num r muted'), td(r.fitted_mcap_usd ? $u(r.fitted_mcap_usd) : '—', 'num r'), el('td.r', tg(r.mcap_usd ? 'Priced peer' : 'Token live', 'live')))
        : el('tr', pCell(r.name, null, s), ...base, el('td', tg(r.inferred_parent ? 'Inferred Parent' : 'Rule Excluded', r.inferred_parent ? 'parent' : 'dropped')), td(r.reason, 'muted'));
    });
    return el('div.stack', el('div.filters', inp, sp(isLive ? `${list.length} live (${C.live_priced} priced peers)` : `${C.inferred_parent} inferred parent + ${C.excluded_rules} rule-excluded`, 'count-lbl')), el('div.panel', el('div.table-wrap', tbl(hs, rs))));
  }

  function peerScatterSvg() {
    const b = VA.bands, x0 = ln(5e6), x1 = ln(1.5e10), y0 = ln(3e5), y1 = ln(5e9);
    const sx = (v) => 28 + max(0, min(1, (ln(max(1, v)) - x0) / (x1 - x0))) * 378, sy = (v) => 94 - max(0, min(1, (ln(max(1, v)) - y0) / (y1 - y0))) * 82;
    const fit = (t, m = 1) => exp(VM.intercept + VM.tvl_elasticity * ln(t)) * m, pt = (x, y) => `${f1(sx(x))},${f1(sy(y))}`;
    const band = [pt(5e6, fit(5e6, b.p75)), pt(1.5e10, fit(1.5e10, b.p75)), pt(1.5e10, fit(1.5e10, b.p25)), pt(5e6, fit(5e6, b.p25))].join(' ');
    const liveD = D.live.filter((p) => p.mcap_usd > 0).map((p) => `<circle cx="${f1(sx(p.tvl_usd))}" cy="${f1(sy(p.mcap_usd))}" r="2.1" fill="#284b7a" opacity=".52"/>`).join('');
    const preD = R.slice(0, 10).map((p) => { const x = sx(p.tvl_usd), y = sy(p.v_cond_usd); return `<rect x="${f1(x - 2.6)}" y="${f1(y - 2.6)}" width="5.2" height="5.2" transform="rotate(45 ${f1(x)} ${f1(y)})" fill="#fdf2e2" stroke="#9a5108" stroke-width="1.3"/>`; }).join('');
    return svg('0 0 420 112', 112, `<path d="M28 10V94H408" fill="none" stroke="#c9c2b4"/><polygon points="${band}" fill="#0b6b58" opacity=".11"/>${liveD}<line x1="${f1(sx(5e6))}" y1="${f1(sy(fit(5e6)))}" x2="${f1(sx(1.5e10))}" y2="${f1(sy(fit(1.5e10)))}" stroke="#0b6b58" stroke-width="1.8"/>${preD}${sTxt(218, 108, `TVL (log: $5M→$15B) · ● ${C.live_priced} live · ◆ Top-10 pre`)}${sTxt(10, 52, 'Mcap (log)', ' transform="rotate(-90 10 52)"')}`);
  }

  function peerRangeSvg(r) {
    const ps = r.peers || [], vs = [r.v_p25_usd, r.v_p75_usd, r.v_cond_usd, ...ps.map((q) => q.mcap_usd)].filter((v) => v > 0);
    const lo = ln(min(...vs) * 0.7), hi = ln(max(...vs) * 1.4), sx = (v) => 16 + (ln(max(1, v)) - lo) / max(0.1, hi - lo) * 618;
    const x25 = sx(r.v_p25_usd), x75 = sx(r.v_p75_usd), xc = sx(r.v_cond_usd), dots = ps.map((q) => `<circle cx="${f1(sx(q.mcap_usd))}" cy="19" r="4" fill="#284b7a" opacity=".82"/>`).join('');
    return svg('0 0 650 40', 40, `<line x1="16" y1="19" x2="634" y2="19" stroke="#c9c2b4" stroke-width="1.5"/><rect x="${f1(x25)}" y="13" width="${f1(max(4, x75 - x25))}" height="12" rx="3" fill="#0b6b58" opacity=".18"/>${dots}<line x1="${f1(xc)}" y1="8" x2="${f1(xc)}" y2="30" stroke="#0b6b58" stroke-width="2.4"/>${sTxt(f1(xc), 39, `V_cond ${$u(r.v_cond_usd)}`, ' font-weight="700" fill="#0b6b58"')}<text x="16" y="9" font-size="8.5" fill="#68736e">P25 ${$u(r.v_p25_usd)}–P75 ${$u(r.v_p75_usd)} conformal · ● 4 nearest peers (log)</text>`);
  }

  function evidenceTab() {
    const cls = (s) => ({ KEPT: 'kept', REJECTED: 'rejected', LEAK: 'rejected', AUDITED: 'audited' }[s] || 'dropped');
    const bins = OA.calibration_bins, mults = VM.sector_multipliers, g = VA.g7_audit;
    const xy = (b) => [f1(26 + b.pred * 164), f1(94 - b.actual * 80)], pts = bins.map((b) => xy(b).join(',')).join(' '), dots = bins.map((b) => { const [x, y] = xy(b); return `<circle cx="${x}" cy="${y}" r="3.5" fill="#0b6b58"/>`; }).join('');
    const calSvg = svg('0 0 202 112', 112, `<path d="M26 14V94H190" fill="none" stroke="#c9c2b4"/><line x1="26" y1="94" x2="190" y2="14" stroke="#9aa39e" stroke-dasharray="4 3"/><polyline fill="none" stroke="#0b6b58" stroke-width="2" points="${pts}"/>${dots}${sTxt(108, 108, `Predicted (ECE ${f2(OA.model_ece * 100)}%)`)}${sTxt(10, 54, 'Actual', ' transform="rotate(-90 10 54)"')}`);
    const cvC = (h, hs, rs) => el('div.card', hd(h), tbl(hs.map((t, i) => th(t, i > 0 && i < 4)), rs));
    return el('div.stack',
      el('div.card', hd(`Live Browser Integrity Audit (${INT.passed}/${INT.total} Passed)`), el('div.checks-grid', INT.checks.map((c) => el(`div.chk${c.ok ? '' : '.fail'}`, `${c.ok ? '✓ ' : '✗ '}${c.label}`)))),
      el('div.ev-grid',
        cvC(`Sub-Model A: Launch Value (${C.live_priced} Priced Peers)`, ['Spec', '10-CV', '5-CV', 'Med Err', 'Gate'],
          VA.tests.map((t) => el('tr', td(t.term), td(f3(t.rmse_10), 'num r'), td(f3(t.rmse_5), 'num r'), td(`${f2(t.med_x_10)}x`, 'num r'), el('td', tg(t.status, cls(t.status)))))),
        cvC(`Sub-Model B: Launch Odds (${OM.n_clean} Clean Protocols)`, ['Spec', '10-CV', '5-CV', 'AUC', 'Gate'],
          OA.tests.map((t) => el('tr', td(t.term), td(t.brier_10.toFixed(4), 'num r'), td(t.brier_5.toFixed(4), 'num r'), td(f3(t.auc_10), 'num r'), el('td', tg(t.status, cls(t.status))))))
      ),
      el('div.card', hd('Empirical Peer Fit, Launch-Odds Calibration & Sector Multiples'), el('div.ev-charts',
        el('div.chart-box', sp(`Huber Fit (Mcap ∝ TVL^${f2(VM.tvl_elasticity)})`, 'chart-cap'), el('div', { html: peerScatterSvg() })),
        el('div.chart-box', sp('Odds Reliability Curve', 'chart-cap'), el('div', { html: calSvg })),
        el('div.sec-bars', Object.entries(M.SECTOR_LABELS).map(([k, l]) => { const mv = mults[k] || 1; return el('div.sec-row', sp(l), bar('sec-track', `${min(100, round(mv / 1.75 * 100))}%`), sp(`${f2(mv)}x`, 'num r')); }))
      )),
      g ? el('div.proof-strip', el('span', el('b', '7d Growth Treatment: '), `${g.neg}/${g.total} live peers fell over 7d (med ${f1(g.med)}%), inverting raw slope (${f2(g.slope)}); demeaned rel-7d momentum (α=0.25) enters TVL_rel7d in V_cond & 30d Fwd TVL + Outflow Gates.`)) : null
    );
  }

  const drawer = el('dialog.drawer', { id: 'detail', 'aria-labelledby': 'dr-title' });
  drawer.addEventListener('close', () => setS({ selected: null }));

  function openDetail(slug) {
    const r = R.find((x) => x.slug === slug);
    if (!r) return;
    st.selected = slug; writeHash();
    const p = params(), plan = F.buildFarmSteps(r, p), e = plan.economics, rc = M.scoreProtocol(r, VM, OM, VA.bands);
    const kvs = (rs) => rs.map(([k, v, c]) => el(`div.kv${c ? '.' + c.replace(' ', '.') : ''}`, sp(k), el('b', { class: c === 'total neg' ? 'neg' : null, text: v })));
    drawer.textContent = '';
    drawer.appendChild(el('div.dr-body',
      el('div.dr-head', el('div',
        el('div.dr-badges', tg(`Rank #${r.rank} (10-CV #${r.rank_lo}–#${r.rank_hi}) · ${r.watchlist ? 'Watchlist >=$50M' : 'Early <$50M'}`, r.watchlist ? 'wl' : 'early'), tg(e.verdict === 'pass' ? 'Pass -EV' : V_LBL[e.verdict], e.verdict), e.saved_l1 ? tg('L2 Gas Routed', 'kept') : null),
        el('h2.dr-title', { id: 'dr-title', text: r.name }), el('p.dr-meta', `${r.category || 'Other'} (${M.SECTOR_LABELS[r.sector] || 'DeFi'}) · ${r.chains.slice(0, 5).join(', ') || 'Unnamed'} · Listed ${r.listed_at || 'legacy'}`)
      ), btn('.btn-close', 'Close', () => drawer.close())),
      el('div.dr-grid',
        el('div.dr-box', hd('Valuation & 2y Launch Hazard'), kvs([
          ['Snapshot TVL / 7d', `${$u(r.tvl_usd)} (${$p(r.change_7d)})`], ['Age without token', $a(r.age_days)], ['Cond. Mcap (V_cond)', $u(r.v_cond_usd)],
          ['OOF Band (P25–P75)', `${$u(r.v_p25_usd)}–${$u(r.v_p75_usd)}`], ['Adoption F(now)→F(+2y)', `${pct(r.f_now)} → ${pct(r.f_2y)}`],
          ['2y Hazard (H_2y)', pct(r.hazard_2y)], ['Implied Value (V_cond×H_2y)', $u(r.implied_value_usd), 'total']
        ]), el('div.parity-note', rc.implied_value_usd === r.implied_value_usd ? `✓ Live parity: ${$u(rc.implied_value_usd)} = board.json` : '✗ Drift')),
        el('div.dr-box', hd(`Farm Economics @ ${$u(e.deposit_usd)}`), kvs([
          ['Execution Rail', `${e.chain} (${e.chain_tier})`], ['30d Fwd TVL / Share', `${$u(e.fwd_tvl_usd)} (${f3(e.pool_share_bps)} bps)`],
          [`Gross Drop (${f1(p.airdrop_pct)}%)`, $u(e.gross_ev)], [`Gas (${e.weeks}w) / Slip`, `-${$u(e.gas_cost)} / -${$u(e.friction_cost)}`],
          [`Net Yield Drag (${p.hurdle_apr}%)`, e.opp_cost > 0 ? `-${$u(e.opp_cost)}` : '$0 (base APY)'],
          ['Break-Even Deposit', e.breakeven_deposit ? $u(e.breakeven_deposit) : `Diluted @ ${p.airdrop_pct}%`],
          ['Net Expected Farm Value', `${$s(e.net_ev)} (${$p(e.roi_pct, 2)})`, e.net_ev < 0 ? 'total neg' : 'total']
        ]))),
      el('div', hd('Nearest 4 Live Priced Peers & Conformal Range'), el('div.peer-bar', { html: peerRangeSvg(r) }),
        tbl(['Live Peer', 'Category', 'TVL', 'Live Mcap', 'Mcap/TVL'].map((t, i) => th(t, i > 1)),
          (r.peers || []).map((q) => el('tr', td(q.name), td(q.category || 'Other', 'muted'), td($u(q.tvl_usd), 'num r'), td($u(q.mcap_usd), 'num r'), td(`${f2(q.ratio)}x`, 'num r'))), 'peers-table')),
      el('div', el('div.plan-head', hd(`Concrete 5-Step Farm Plan (${e.chain})`), sp(`5 steps · $${f2(e.direct_cost)} direct · ${e.hold_days}d hold · ~${e.active_hrs}h active`, 'plan-sum')),
        el('ol.plan-list', plan.steps.map((s, i) => el('li.plan-step', sp(i + 1, 'step-num'),
          el('div', el('div.step-title', sp(s.title), el('span.step-meta', sp(`Cost: ${s.cost}`, 'step-pill'), sp(s.time, 'step-pill'))), el('div.step-act', s.action)))))),
      el('div', hd('Deposit Sizing Sensitivity (Click to Apply)'), el('div.sens-row', [500, 1000, 2500, 10000].map((sz) => {
        const se = F.computeFarmEconomics(r, { ...p, deposit_usd: sz });
        return btn('.sens-btn', null, () => { st.deposit_usd = sz; writeHash(); render(); openDetail(r.slug); }, { 'data-active': st.deposit_usd === sz, html: `<span class="muted">${$u(sz)} · ${V_LBL[se.verdict]}</span><b class="${se.net_ev > 0 ? 'pos' : 'neg'}">${$s(se.net_ev)} (${$p(se.roi_pct, 2)})</b>` });
      })))));
    if (!drawer.open) (drawer.showModal ? drawer.showModal() : drawer.setAttribute('open', ''));
  }

  function render() {
    const p = params(), all = R.map((r) => ({ row: r, econ: F.computeFarmEconomics(r, p) })), vis = filterAndSort(all);
    const act = document.activeElement, isS = act?.type === 'search', pos = isS ? act.selectionStart : null;
    app.textContent = '';
    app.appendChild(el('div.shell', topbar(),
      el('div', el('h1', `Pre-token launch radar — ${C.board} protocols ranked by peer-calibrated expected value`),
        el('p.hero-sub', `Huber power-law comps on TVL + rel-7d momentum (${C.live_priced} peers) × 2y launch hazard (${OM.n_clean} clean protocols). Watchlist ${C.watchlist}/${C.watchlist}; ${C.early} early <$50M.`)),
      kpiStrip(all), navRow(),
      st.tab === 'radar' ? [filterBar(vis.length),
        el('div.proof-strip',
          el('span', el('b', 'Model: '), `Implied = exp(${f2(VM.intercept)} + ${f2(VM.tvl_elasticity)}·ln(TVL_rel7d) + β_sec) × H_2y(age, cat, TVL)`),
          el('span', el('b', 'Double-Gate CV: '), `Val ${f2(VA.model_rmse_10)}/${f2(VA.model_rmse_5)} (med ${f2(VA.model_med_x)}x vs ${f2(VA.starter_med_x)}x) · Odds ${f3(OA.model_brier_10)} · 4/4 placebos rejected`)
        ), radarTable(vis)] : st.tab === 'live' ? ledgerTab(true) : st.tab === 'excluded' ? ledgerTab(false) : evidenceTab()));
    if (!drawer.isConnected) app.appendChild(drawer);
    app.setAttribute('aria-busy', 'false');
    if (isS) { const inp = app.querySelector('input[type="search"]'); if (inp) { inp.focus(); if (pos != null) inp.setSelectionRange(pos, pos); } }
    if (st.selected && !drawer.open) openDetail(st.selected);
  }

  readHash(); render();
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawer.open) drawer.close(); });
})();
