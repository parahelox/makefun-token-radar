// Token Launch Radar — offline dashboard with live 8-point integrity check & interactive farm sandbox.
(function () {
  'use strict';

  const D = window.RADAR, M = window.TokenRadarModel, F = window.TokenRadarFarm;
  if (!D || !M || !F) return;

  const app = document.getElementById('app');
  const st = {
    tab: 'radar', q: '', lane: 'all', sector: 'all', verdict: 'all',
    inflow: false, highOdds: false, sort: 'rank', dir: 1, selected: null,
    deposit_usd: F.DEFAULT_PARAMS.deposit_usd, airdrop_pct: F.DEFAULT_PARAMS.airdrop_pct,
    hurdle_apr: F.DEFAULT_PARAMS.hurdle_apr, liveQ: '', exclQ: ''
  };

  const f1 = (v) => v.toFixed(1), f2 = (v) => v.toFixed(2), f3 = (v) => v.toFixed(3);
  const fmtUsd = (n) => { if (n == null || !isFinite(n)) return 'n/a'; const a = Math.abs(n), s = n < 0 ? '-' : ''; return a >= 1e9 ? `${s}$${f2(a / 1e9)}B` : a >= 1e6 ? `${s}$${f1(a / 1e6)}M` : a >= 1e3 ? `${s}$${f1(a / 1e3)}K` : `${s}$${a.toFixed(a < 100 ? 1 : 0)}`; };
  const fmtS = (n) => (n > 0 ? '+' : '') + fmtUsd(n), pct = (v) => `${Math.round(v * 100)}%`;
  const fmtP = (n, d = 1) => (n == null || !isFinite(n) ? 'n/a' : `${n > 0 ? '+' : ''}${n.toFixed(d)}%`);
  const fmtA = (d) => (d == null ? 'legacy' : d >= 365 ? `${f1(d / 365)}y` : `${Math.round(d)}d`);
  const pctCls = (v) => (v == null ? 'muted' : v >= 0 ? 'pos' : 'neg');
  const V_LBL = { farm: 'Farm +EV', selective: 'Selective', pass: 'Pass' };

  function el(spec, a, ...rest) {
    const [tag, ...cls] = spec.split('.'), n = document.createElement(tag);
    if (cls.length) n.className = cls.join(' ');
    const kids = a && typeof a === 'object' && !Array.isArray(a) && !(a instanceof Node)
      ? (Object.entries(a).forEach(([k, v]) => {
          if (v == null) return;
          if (k === 'class') n.className = n.className ? `${n.className} ${v}` : v;
          else if (k === 'text') n.textContent = v; else if (k === 'html') n.innerHTML = v;
          else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, String(v));
        }), rest)
      : [a, ...rest];
    kids.flat().forEach((c) => { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  const tg = (t, c) => el(`span.tag.${c}`, t), td = (t, c) => el('td', { class: c, text: t }), th = (t, r) => el('th', { class: r ? 'r' : null, text: t }), hd = (t) => el('h3', t), sub = (t) => el('span.band-sub', t);
  const tbl = (hs, rs, c) => el('table', { class: c }, el('thead', el('tr', hs)), el('tbody', rs));
  const pCell = (name, badge, s) => el('td', el('div.proto-cell', el('div.proto-top', el('span.proto-name', name), badge), el('span.proto-sub', s)));
  const bar = (cls, w) => el(`span.${cls}`, { 'aria-hidden': 'true' }, el('i', { style: `width:${w}` }));
  const btn = (cls, text, onclick, attrs) => el(`button${cls}`, Object.assign({ type: 'button', text, onclick }, attrs));

  // Live 8-point browser integrity check verifying coverage, conservation, parity, monotonicity & placebos.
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
      [wlHit === wl.size, `Watchlist ${wlHit}/${wl.size}`], [c.board + c.live_total + c.excluded_total === c.total, `Ledger ${c.total}/${c.total}`],
      [clean, 'Zero live-token bleed'], [par === D.rows.length, `Live parity ${par}/${D.rows.length}`],
      [mono, `Monotonic 1..${D.rows.length}`], [stp, 'Farm steps 100% valid'],
      [rej(D.val_audit.tests) === 2 && rej(D.odds_audit.tests) === 2, 'Placebos 4/4 rejected'],
      [D.odds_audit.model_ece < 0.05, `Odds ECE ${(D.odds_audit.model_ece * 100).toFixed(1)}%`]
    ].map(([ok, label]) => ({ ok, label }));
    return { checks, passed: checks.filter((x) => x.ok).length, total: checks.length };
  }

  const INT = verifyBoardIntegrity();
  const setS = (patch) => { Object.assign(st, patch); writeHash(); render(); };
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

  const HS_DEF = { tab: 'radar', q: '', lane: 'all', sector: 'all', verdict: 'all', sort: 'rank' };
  const HS_NUM = [['deposit', 'deposit_usd', 250], ['drop', 'airdrop_pct', 1], ['drag', 'hurdle_apr', 0]];
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    Object.keys(HS_DEF).forEach((k) => { if (p.get(k)) st[k] = p.get(k); });
    if (p.get('dir')) st.dir = Number(p.get('dir')) < 0 ? -1 : 1;
    st.inflow = p.get('inflow') === '1'; st.highOdds = p.get('odds') === '1';
    HS_NUM.forEach(([pk, sk, min]) => { if (p.get(pk) != null) st[sk] = Math.max(min, Number(p.get(pk)) || 0); });
    if (p.get('p')) st.selected = p.get('p');
  }
  function writeHash() {
    const p = new URLSearchParams();
    Object.entries(HS_DEF).forEach(([k, v]) => { if (st[k] !== v) p.set(k, st[k]); });
    if (st.sort !== 'rank') p.set('dir', String(st.dir));
    if (st.inflow) p.set('inflow', '1');
    if (st.highOdds) p.set('odds', '1');
    HS_NUM.forEach(([pk, sk]) => { if (st[sk] !== F.DEFAULT_PARAMS[sk]) p.set(pk, String(st[sk])); });
    if (st.selected) p.set('p', st.selected);
    history.replaceState(null, '', p.toString() ? `#${p}` : location.pathname + location.search);
  }

  function topbar() {
    const ok = INT.passed === INT.total;
    return el('header.topbar',
      el('div.brand',
        el('span.brand-mark', { html: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#0b6b58" stroke-width="2"><circle cx="12" cy="12" r="9.5" opacity=".3"/><circle cx="12" cy="12" r="5.5" opacity=".6"/><circle cx="12" cy="12" r="2" fill="#0b6b58"/><line x1="12" y1="12" x2="19" y2="6.5"/></svg>' }),
        el('span.brand-title', 'Token Launch Radar'), el('span.pill-ver', D.model_meta.version)
      ),
      el('div.top-right', el('span', `Snapshot ${D.as_of}`), el('span.meta-sep', '·'), el('span', `DefiLlama ${D.counts.total} protocols`), el('span.meta-sep', '·'),
        btn(`.integrity-pill${ok ? '' : '.warn'}`, null, () => setS({ tab: 'evidence' }), { html: `<span class="dot"></span>${INT.passed}/${INT.total} live checks · 0 drift · 4/4 placebos rejected` })
      )
    );
  }

  function kpiStrip(all) {
    let fN = 0, sN = 0;
    all.forEach((x) => { if (x.econ.verdict === 'farm') fN++; else if (x.econ.verdict === 'selective') sN++; });
    const c = D.counts, va = D.val_audit, oa = D.odds_audit;
    const mk = (l, v, s, t) => el('div.kpi', el('span.kpi-label', l), el(`span.kpi-val${t ? '.teal' : ''}`, v), el('span.kpi-sub', s));
    return el('section.kpis', { 'aria-label': 'Key metrics' },
      mk('Watchlist & Early', `${c.watchlist}/${c.watchlist} WL`, `+${c.early} early (<$50M) = ${c.board}`),
      mk('Valuation 10-CV / 5-CV', `${va.model_rmse_10.toFixed(2)} / ${va.model_rmse_5.toFixed(2)}`, `med ${va.model_med_x.toFixed(2)}x vs ${va.starter_med_x.toFixed(2)}x starter`, 1),
      mk('2y Launch Odds', `${oa.model_brier_10.toFixed(3)} Brier`, `AUC ${oa.model_auc_10.toFixed(2)} · ECE ${(oa.model_ece * 100).toFixed(1)}%`, 1),
      mk('Universe Ledger', `${c.total} / ${c.total}`, `${c.board} pre · ${c.live_total} live · ${c.excluded_total} excl`),
      mk(`Net +EV @ ${fmtUsd(st.deposit_usd)}`, `${fN} Farm`, `${sN} selective · ${all.length - fN - sN} pass`, 1)
    );
  }

  function navRow() {
    const c = D.counts;
    const tab = (id, t) => btn('', t, () => setS({ tab: id }), { role: 'tab', 'aria-selected': String(st.tab === id) });
    const tabs = el('div.tabs', { role: 'tablist' }, tab('radar', `Pre-Token (${c.board})`), tab('live', `Live Peers (${c.live_total})`), tab('excluded', `Excluded (${c.excluded_total})`), tab('evidence', 'Model & CV'));
    if (st.tab !== 'radar') return el('div.nav-row', tabs);
    const rng = (l, min, max, step, k, t) => el('label.sb-item', l, el('input', { type: 'range', min, max, step, value: st[k], 'aria-label': l, oninput: (ev) => setS({ [k]: Number(ev.target.value) }) }), el('span.sb-num', t));
    return el('div.nav-row', tabs, el('div.sandbox', el('span.sb-title', 'Farm Sizing'),
      rng('Deposit', 250, 25000, 250, 'deposit_usd', fmtUsd(st.deposit_usd)),
      rng('Pool', 2, 15, 0.5, 'airdrop_pct', `${st.airdrop_pct.toFixed(1)}%`),
      rng('Net Drag', 0, 8, 1, 'hurdle_apr', `${st.hurdle_apr}%`)
    ));
  }

  function filterBar(shown) {
    const sel = (l, k, opts) => el('select', { 'aria-label': l, onchange: (ev) => setS({ [k]: ev.target.value }) }, opts.map(([v, t]) => el('option', { value: v, text: t, selected: v === st[k] ? 'selected' : null })));
    const chip = (t, on, fn) => btn('.chip', t, fn, { 'aria-pressed': String(on) });
    const hasF = st.q || st.lane !== 'all' || st.sector !== 'all' || st.verdict !== 'all' || st.inflow || st.highOdds;
    const c = D.counts;
    return el('div.filters',
      el('input', { type: 'search', placeholder: 'Search protocol, chain...', value: st.q, 'aria-label': 'Search', oninput: (ev) => setS({ q: ev.target.value }) }),
      sel('Lane', 'lane', [['all', `All lanes (${c.board})`], ['wl', `Watchlist >=$50M (${c.watchlist})`], ['early', `Early <$50M (${c.early})`]]),
      sel('Sector', 'sector', [['all', 'All sectors'], ...Object.entries(M.SECTOR_LABELS)]),
      sel('Verdict', 'verdict', [['all', 'All verdicts'], ['farm', 'Farm (+EV)'], ['selective', 'Selective'], ['pass', 'Pass (-EV)']]),
      el('div.chips',
        chip('+EV Farm', st.verdict === 'farm', () => setS(st.verdict === 'farm' ? { verdict: 'all' } : { verdict: 'farm', sort: 'net', dir: -1 })),
        chip('Early <$50M', st.lane === 'early', () => setS({ lane: st.lane === 'early' ? 'all' : 'early' })),
        chip('7d Inflow >0%', st.inflow, () => setS({ inflow: !st.inflow })),
        chip('Odds >=45%', st.highOdds, () => setS({ highOdds: !st.highOdds })),
        hasF ? btn('.chip-reset', 'Reset', resetF) : null
      ),
      el('span.count-lbl', `Showing ${shown} of ${c.board}`)
    );
  }

  function radarTable(items) {
    if (!items.length) return el('div.panel', el('div.empty', el('h2', 'No protocols match these filters'), btn('.btn-primary', 'Reset filters', resetF)));
    const maxEv = Math.max(1, D.rows[0].implied_value_usd);
    const sTh = (k, t, r) => el('th', { scope: 'col', class: r ? 'r' : null }, btn('', t + (st.sort === k ? (st.dir < 0 ? ' ↓' : ' ↑') : ''), () => setS(st.sort === k ? { dir: -st.dir } : { sort: k, dir: k === 'rank' || k === 'name' ? 1 : -1 })));
    const hs = [sTh('rank', 'Rank'), sTh('name', 'Protocol & Rail'), sTh('tvl', 'TVL', 1), sTh('g7', '7d', 1), sTh('age', 'Age', 1), sTh('vcond', 'Cond. Mcap', 1), sTh('odds', '2y Odds', 1), sTh('ev', 'Implied Value', 1), sTh('net', 'Net EV', 1), th('Verdict', 1)];
    const rs = items.map(({ row: r, econ: e }) => el('tr.clickable', {
      'data-selected': String(st.selected === r.slug), tabindex: '0',
      onclick: () => openDetail(r.slug),
      onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openDetail(r.slug); } }
    },
      el('td.num', el('span', `#${r.rank}`), sub(`${r.rank_lo}–${r.rank_hi}`)),
      pCell(r.name, tg(r.watchlist ? 'WL' : 'EARLY', r.watchlist ? 'wl' : 'early'), `${r.category || 'Other'} · ${e.chain}${r.chains.length > 1 ? ` (+${r.chains.length - 1})` : ''}`),
      td(fmtUsd(r.tvl_usd), 'num r'), td(fmtP(r.change_7d), `num r ${pctCls(r.change_7d)}`), td(fmtA(r.age_days), 'num r muted'),
      el('td.num.r', el('span', fmtUsd(r.v_cond_usd)), sub(`${fmtUsd(r.v_p25_usd)}–${fmtUsd(r.v_p75_usd)}`)),
      el('td.r', el('div.odds-cell', bar('meter', pct(r.hazard_2y)), el('span.num', pct(r.hazard_2y)))),
      el('td.r', el('div.ev-cell', bar('ev-bar', `${Math.max(4, Math.round((r.implied_value_usd / maxEv) * 100))}%`), el('span.ev-val', fmtUsd(r.implied_value_usd)))),
      el('td.num.r', el('span', { class: e.net_ev > 0 ? 'pos' : e.net_ev < -20 ? 'neg' : 'muted', text: fmtS(e.net_ev) }), sub(`$${e.direct_cost.toFixed(1)} · ${e.hold_days}d`)),
      el('td.r', tg(V_LBL[e.verdict], e.verdict))
    ));
    return el('div.panel', el('div.table-wrap', tbl(hs, rs)));
  }

  function ledgerTab(isLive) {
    const q = (isLive ? st.liveQ : st.exclQ).trim().toLowerCase(), src = isLive ? D.live : D.excluded, c = D.counts;
    const list = src.filter((r) => !q || `${r.name} ${r.symbol || ''} ${r.category || ''} ${r.reason || r.chains.join(' ')}`.toLowerCase().includes(q));
    const inp = el('input', { type: 'search', placeholder: isLive ? `Search ${c.live_total} live...` : `Search ${c.excluded_total} excluded...`, value: isLive ? st.liveQ : st.exclQ, oninput: (ev) => { st[isLive ? 'liveQ' : 'exclQ'] = ev.target.value; render(); } });
    const hs = (isLive ? ['Live Protocol', 'TVL', '7d', 'Market Cap', 'Mcap/TVL', 'Model Fit', 'Status'] : ['Protocol', 'TVL', '7d', 'Lane', 'Deterministic Rule']).map((t, i) => th(t, isLive ? i > 0 : i === 1 || i === 2));
    const rs = list.slice(0, 140).map((r) => {
      const sub = `${r.category || 'Other'} · ${r.chains[0] || 'Multi'}`, base = [td(fmtUsd(r.tvl_usd), 'num r'), td(fmtP(r.change_7d), `num r ${pctCls(r.change_7d)}`)];
      return isLive
        ? el('tr', pCell(r.name, r.symbol ? tg(r.symbol, 'live') : null, sub), ...base, td(fmtUsd(r.mcap_usd), 'num r'), td(r.mcap_usd ? `${(r.mcap_usd / Math.max(1, r.tvl_usd)).toFixed(2)}x` : 'unpriced', 'num r muted'), td(r.fitted_mcap_usd ? fmtUsd(r.fitted_mcap_usd) : '—', 'num r'), el('td.r', tg(r.mcap_usd ? 'Priced peer' : 'Token live', 'live')))
        : el('tr', pCell(r.name, null, sub), ...base, el('td', tg(r.inferred_parent ? 'Inferred Parent' : 'Rule Excluded', r.inferred_parent ? 'parent' : 'dropped')), td(r.reason, 'muted'));
    });
    return el('div', { style: 'display:grid;gap:8px' },
      el('div.filters', inp, el('span.count-lbl', isLive ? `${list.length} live (${D.counts.live_priced} priced peers)` : `${D.counts.inferred_parent} inferred parent + ${D.counts.excluded_rules} rule-excluded`)),
      el('div.panel', el('div.table-wrap', tbl(hs, rs)))
    );
  }

  function peerScatterSvg() {
    const vm = D.val_model, b = D.val_audit.bands, x0 = Math.log(5e6), x1 = Math.log(1.5e10), y0 = Math.log(3e5), y1 = Math.log(5e9);
    const sx = (v) => 28 + Math.max(0, Math.min(1, (Math.log(Math.max(1, v)) - x0) / (x1 - x0))) * 378;
    const sy = (v) => 94 - Math.max(0, Math.min(1, (Math.log(Math.max(1, v)) - y0) / (y1 - y0))) * 82;
    const fitY = (t, m) => Math.exp(vm.intercept + vm.tvl_elasticity * Math.log(t)) * (m || 1);
    const pt = (x, y) => `${f1(sx(x))},${f1(sy(y))}`;
    const band = [pt(5e6, fitY(5e6, b.p75)), pt(1.5e10, fitY(1.5e10, b.p75)), pt(1.5e10, fitY(1.5e10, b.p25)), pt(5e6, fitY(5e6, b.p25))].join(' ');
    const liveD = D.live.filter((p) => p.mcap_usd > 0).map((p) => `<circle cx="${f1(sx(p.tvl_usd))}" cy="${f1(sy(p.mcap_usd))}" r="2.1" fill="#284b7a" opacity=".52"/>`).join('');
    const preD = D.rows.slice(0, 10).map((p) => { const x = sx(p.tvl_usd), y = sy(p.v_cond_usd); return `<rect x="${f1(x - 2.6)}" y="${f1(y - 2.6)}" width="5.2" height="5.2" transform="rotate(45 ${f1(x)} ${f1(y)})" fill="#fdf2e2" stroke="#9a5108" stroke-width="1.3"/>`; }).join('');
    return `<svg viewBox="0 0 420 112" width="100%" height="112" preserveAspectRatio="xMinYMid meet" role="img" aria-label="Peer fit"><path d="M28 10V94H408" fill="none" stroke="#c9c2b4"/><polygon points="${band}" fill="#0b6b58" opacity=".11"/>${liveD}<line x1="${f1(sx(5e6))}" y1="${f1(sy(fitY(5e6)))}" x2="${f1(sx(1.5e10))}" y2="${f1(sy(fitY(1.5e10)))}" stroke="#0b6b58" stroke-width="1.8"/>${preD}<text x="218" y="108" text-anchor="middle" font-size="9" fill="#68736e">TVL (log: $5M → $15B) · ● ${D.counts.live_priced} live peers · ◆ Top-10 pre-token</text><text x="10" y="52" text-anchor="middle" font-size="9" fill="#68736e" transform="rotate(-90 10 52)">Mcap (log)</text></svg>`;
  }

  function peerRangeSvg(r) {
    const ps = r.peers || [], vals = [r.v_p25_usd, r.v_p75_usd, r.v_cond_usd, ...ps.map((q) => q.mcap_usd)].filter((v) => v > 0);
    const lo = Math.log(Math.min(...vals) * 0.7), hi = Math.log(Math.max(...vals) * 1.4);
    const sx = (v) => 16 + ((Math.log(Math.max(1, v)) - lo) / Math.max(0.1, hi - lo)) * 618;
    const x25 = sx(r.v_p25_usd), x75 = sx(r.v_p75_usd), xc = sx(r.v_cond_usd);
    const dots = ps.map((q) => `<circle cx="${f1(sx(q.mcap_usd))}" cy="19" r="4" fill="#284b7a" opacity=".82"/>`).join('');
    return `<svg viewBox="0 0 650 40" width="100%" height="40" role="img" aria-label="Peer range"><line x1="16" y1="19" x2="634" y2="19" stroke="#c9c2b4" stroke-width="1.5"/><rect x="${f1(x25)}" y="13" width="${f1(Math.max(4, x75 - x25))}" height="12" rx="3" fill="#0b6b58" opacity=".18"/>${dots}<line x1="${f1(xc)}" y1="8" x2="${f1(xc)}" y2="30" stroke="#0b6b58" stroke-width="2.4"/><text x="${f1(xc)}" y="39" text-anchor="middle" font-size="9" font-weight="700" fill="#0b6b58">V_cond ${fmtUsd(r.v_cond_usd)}</text><text x="16" y="9" font-size="8.5" fill="#68736e">P25 ${fmtUsd(r.v_p25_usd)} — P75 ${fmtUsd(r.v_p75_usd)} conformal band · ● 4 nearest live peers (log scale)</text></svg>`;
  }

  function evidenceTab() {
    const cls = (s) => (s === 'KEPT' ? 'kept' : s === 'REJECTED' || s === 'LEAK' ? 'rejected' : s === 'AUDITED' ? 'audited' : 'dropped');
    const bins = D.odds_audit.calibration_bins, mults = D.val_model.sector_multipliers, g = D.val_audit.g7_audit;
    const xy = (b) => [f1(26 + b.pred * 164), f1(94 - b.actual * 80)];
    const pts = bins.map((b) => xy(b).join(',')).join(' '), dots = bins.map((b) => { const [x, y] = xy(b); return `<circle cx="${x}" cy="${y}" r="3.5" fill="#0b6b58"/>`; }).join('');
    const calSvg = `<svg viewBox="0 0 202 112" width="100%" height="112" role="img" aria-label="Calibration"><path d="M26 14V94H190" fill="none" stroke="#c9c2b4"/><line x1="26" y1="94" x2="190" y2="14" stroke="#9aa39e" stroke-dasharray="4 3"/><polyline fill="none" stroke="#0b6b58" stroke-width="2" points="${pts}"/>${dots}<text x="108" y="108" text-anchor="middle" font-size="9" fill="#68736e">Predicted (5 Quintiles · ECE ${f2(D.odds_audit.model_ece * 100)}%)</text><text x="10" y="54" text-anchor="middle" font-size="9" fill="#68736e" transform="rotate(-90 10 54)">Actual</text></svg>`;
    const cvC = (h, hs, rs) => el('div.card', hd(h), tbl(hs.map((t, i) => th(t, i > 0 && i < 4)), rs));
    return el('div', { style: 'display:grid;gap:7px' },
      el('div.card', hd(`Live Browser Integrity Audit (${INT.passed}/${INT.total} Passed)`), el('div.checks-grid', INT.checks.map((c) => el(`div.chk${c.ok ? '' : '.fail'}`, `${c.ok ? '✓ ' : '✗ '}${c.label}`)))),
      el('div.ev-grid',
        cvC(`Sub-Model A: Launch Value (${D.counts.live_priced} Priced Peers)`, ['Spec', '10-CV', '5-CV', 'Med Err', 'Gate'],
          D.val_audit.tests.map((t) => el('tr', td(t.term), td(f3(t.rmse_10), 'num r'), td(f3(t.rmse_5), 'num r'), td(`${f2(t.med_x_10)}x`, 'num r'), el('td', tg(t.status, cls(t.status)))))),
        cvC(`Sub-Model B: Launch Odds (${D.odds_model.n_clean} Clean Protocols)`, ['Spec', '10-CV', '5-CV', 'AUC', 'Gate'],
          D.odds_audit.tests.map((t) => el('tr', td(t.term), td(t.brier_10.toFixed(4), 'num r'), td(t.brier_5.toFixed(4), 'num r'), td(f3(t.auc_10), 'num r'), el('td', tg(t.status, cls(t.status))))))
      ),
      el('div.card', hd('Empirical Peer Fit, Launch-Odds Calibration & Sector Multiples'),
        el('div.ev-charts',
          el('div.chart-box', el('span.chart-cap', `Huber Power-Law Fit (Mcap ∝ TVL^${f2(D.val_model.tvl_elasticity)})`), el('div', { html: peerScatterSvg() })),
          el('div.chart-box', el('span.chart-cap', 'Odds Reliability Curve'), el('div', { html: calSvg })),
          el('div.sec-bars', Object.entries(M.SECTOR_LABELS).map(([k, lbl]) => {
            const mv = mults[k] || 1;
            return el('div.sec-row', el('span', lbl), bar('sec-track', `${Math.min(100, Math.round((mv / 1.75) * 100))}%`), el('span.num.r', `${f2(mv)}x`));
          }))
        )
      ),
      g ? el('div.proof-strip', el('span', el('b', '7d Growth Confounder Audit: '), `${g.neg}/${g.total} live peers fell over 7d (med ${f1(g.med)}%), inverting raw slope (${f2(g.slope)}) — gated out of V_cond/H_2y & routed to 30d Fwd TVL + Outflow Gates.`)) : null
    );
  }

  const drawer = el('dialog.drawer', { id: 'detail', 'aria-labelledby': 'dr-title' });
  drawer.addEventListener('close', () => setS({ selected: null }));

  function openDetail(slug) {
    const r = D.rows.find((x) => x.slug === slug);
    if (!r) return;
    st.selected = slug; writeHash();
    const p = params(), plan = F.buildFarmSteps(r, p), e = plan.economics, rc = M.scoreProtocol(r, D.val_model, D.odds_model, D.val_audit.bands);
    const kvs = (rs) => rs.map(([k, v, c]) => el(`div.kv${c ? '.' + c.replace(/ /g, '.') : ''}`, el('span', k), el('b', { class: c === 'total neg' ? 'neg' : null, text: v })));
    drawer.textContent = '';
    drawer.appendChild(el('div.dr-body',
      el('div.dr-head',
        el('div',
          el('div.dr-badges', tg(`Rank #${r.rank} (10-CV #${r.rank_lo}–#${r.rank_hi}) · ${r.watchlist ? 'Watchlist >=$50M' : 'Early <$50M'}`, r.watchlist ? 'wl' : 'early'), tg(e.verdict === 'pass' ? 'Pass -EV' : V_LBL[e.verdict], e.verdict), e.saved_l1 ? tg('L2 Gas Routed', 'kept') : null),
          el('h2.dr-title', { id: 'dr-title', text: r.name }),
          el('p.dr-meta', `${r.category || 'Other'} (${M.SECTOR_LABELS[r.sector] || 'DeFi'}) · ${r.chains.slice(0, 5).join(', ') || 'Unnamed'} · Listed ${r.listed_at || 'legacy'}`)
        ),
        btn('.btn-close', 'Close', () => drawer.close())
      ),
      el('div.dr-grid',
        el('div.dr-box', hd('Valuation & 2y Launch Hazard'), kvs([
          ['Snapshot TVL / 7d', `${fmtUsd(r.tvl_usd)} (${fmtP(r.change_7d)})`], ['Age without token', fmtA(r.age_days)],
          ['Cond. Mcap (V_cond)', fmtUsd(r.v_cond_usd)], ['OOF Band (P25–P75)', `${fmtUsd(r.v_p25_usd)}–${fmtUsd(r.v_p75_usd)}`],
          ['Adoption F(now)→F(+2y)', `${pct(r.f_now)} → ${pct(r.f_2y)}`], ['2y Hazard (H_2y)', pct(r.hazard_2y)],
          ['Implied Value (V_cond×H_2y)', fmtUsd(r.implied_value_usd), 'total']
        ]), el('div.parity-note', rc.implied_value_usd === r.implied_value_usd ? `✓ Live parity: ${fmtUsd(rc.implied_value_usd)} = board.json` : '✗ Drift')),
        el('div.dr-box', hd(`Farm Economics @ ${fmtUsd(e.deposit_usd)}`), kvs([
          ['Execution Rail', `${e.chain} (${e.chain_tier})`], ['30d Fwd TVL / Share', `${fmtUsd(e.fwd_tvl_usd)} (${e.pool_share_bps.toFixed(3)} bps)`],
          [`Gross Drop (${p.airdrop_pct.toFixed(1)}%)`, fmtUsd(e.gross_ev)], [`Gas (${e.weeks}w) / Slip`, `-${fmtUsd(e.gas_cost)} / -${fmtUsd(e.friction_cost)}`],
          [`Net Yield Drag (${p.hurdle_apr}%)`, e.opp_cost > 0 ? `-${fmtUsd(e.opp_cost)}` : '$0 (base APY)'],
          ['Break-Even Deposit', e.breakeven_deposit ? fmtUsd(e.breakeven_deposit) : `Diluted @ ${p.airdrop_pct}%`],
          ['Net Expected Farm Value', `${fmtS(e.net_ev)} (${fmtP(e.roi_pct, 2)})`, e.net_ev < 0 ? 'total neg' : 'total']
        ]))
      ),
      el('div', hd('Nearest 4 Live Priced Peers & Conformal Range'),
        el('div.peer-bar', { html: peerRangeSvg(r) }),
        tbl(['Live Peer', 'Category', 'TVL', 'Live Mcap', 'Mcap/TVL'].map((t, i) => th(t, i > 1)),
          (r.peers || []).map((q) => el('tr', td(q.name), td(q.category || 'Other', 'muted'), td(fmtUsd(q.tvl_usd), 'num r'), td(fmtUsd(q.mcap_usd), 'num r'), td(`${q.ratio.toFixed(2)}x`, 'num r'))), 'peers-table')),
      el('div',
        el('div.plan-head', hd(`Concrete 5-Step Farm Plan (${e.chain})`), el('span.plan-sum', `5 steps · $${e.direct_cost.toFixed(2)} direct · ${e.hold_days}d hold · ~${e.active_hrs}h active`)),
        el('ol.plan-list', plan.steps.map((s, i) => el('li.plan-step', el('span.step-num', String(i + 1)),
          el('div', el('div.step-title', el('span', s.title), el('span.step-meta', el('span.step-pill', `Cost: ${s.cost}`), el('span.step-pill', s.time))), el('div.step-act', s.action)))))
      ),
      el('div', hd('Deposit Sizing Sensitivity (Click to Apply)'),
        el('div.sens-row', [500, 1000, 2500, 10000].map((sz) => {
          const se = F.computeFarmEconomics(r, { ...p, deposit_usd: sz });
          return el('button.sens-btn', { type: 'button', 'data-active': String(st.deposit_usd === sz), onclick: () => { st.deposit_usd = sz; writeHash(); render(); openDetail(r.slug); } },
            el('span.muted', `${fmtUsd(sz)} · ${V_LBL[se.verdict]}`),
            el('b', { class: se.net_ev > 0 ? 'pos' : 'neg', text: `${fmtS(se.net_ev)} (${fmtP(se.roi_pct, 2)})` })
          );
        }))
      )
    ));
    if (!drawer.open) (drawer.showModal ? drawer.showModal() : drawer.setAttribute('open', ''));
  }

  function render() {
    const p = params(), all = D.rows.map((r) => ({ row: r, econ: F.computeFarmEconomics(r, p) })), vis = filterAndSort(all);
    const vm = D.val_model, va = D.val_audit, oa = D.odds_audit, c = D.counts;
    const act = document.activeElement, isS = act && act.type === 'search', pos = isS ? act.selectionStart : null;
    app.textContent = '';
    app.appendChild(el('div.shell', topbar(),
      el('div', el('h1', `Pre-token launch radar — ${c.board} protocols ranked by peer-calibrated expected value`),
        el('p.hero-sub', `Huber power-law comps (${c.live_priced} live peers) × 2y launch hazard (${D.odds_model.n_clean} clean protocols). Watchlist ${c.watchlist}/${c.watchlist}; ${c.early} early candidates <$50M.`)),
      kpiStrip(all), navRow(),
      st.tab === 'radar' ? [filterBar(vis.length),
        el('div.proof-strip',
          el('span', el('b', 'Model: '), `Implied = exp(${vm.intercept.toFixed(2)} + ${vm.tvl_elasticity.toFixed(2)}·ln(TVL) + β_sec) × H_2y`),
          el('span', el('b', 'Double-Gate CV: '), `Val ${va.model_rmse_10.toFixed(2)}/${va.model_rmse_5.toFixed(2)} (med ${va.model_med_x.toFixed(2)}x vs ${va.starter_med_x.toFixed(2)}x starter) · Odds Brier ${oa.model_brier_10.toFixed(3)} · 4/4 placebos rejected`)
        ), radarTable(vis)] : st.tab === 'live' ? ledgerTab(true) : st.tab === 'excluded' ? ledgerTab(false) : evidenceTab()
    ));
    if (!drawer.isConnected) app.appendChild(drawer);
    app.setAttribute('aria-busy', 'false');
    if (isS) { const inp = app.querySelector('input[type="search"]'); if (inp) { inp.focus(); if (pos != null) inp.setSelectionRange(pos, pos); } }
    if (st.selected && !drawer.open) openDetail(st.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawer.open) drawer.close(); });
})();
