// Token Launch Radar (peer-hazard-v10) offline UI: live integrity gate, farm sizing, 4 tabs, detail drawer.
'use strict';

const R = window.RADAR, M = window.TokenRadarModel, A = window.TokenRadarAudit, F = window.TokenRadarFarm;
if (!R || !M || !A || !F) throw new Error('Token Radar: script missing');

const { counts: C, rows, live, val_model: vm, val_audit: va, odds_model: om, odds_audit: oa } = R;
const DEF = F.DEFAULT_PARAMS;
const SECTORS = { trading: 'Trading', credit: 'Credit', yield: 'Yield', rwa_stable: 'RWA', infra: 'Infra',
  other: 'Other' };
const VERDICTS = { farm: 'Farm +EV', selective: 'Selective', pass: 'Pass' };
const TABS = { radar: `Pre-Token (${C.board})`, live: `Live Peers (${C.live_total})`,
  excluded: `Excluded (${C.excluded_total})`, evidence: 'Model & CV Audit' };
const FILTERS = { q: '', tier: 'all', cat: 'all', chain: 'all', verdict: 'all', inflow: false, odds: false };
const S = { tab: 'radar', sort: 'rank', lane: 'all', selected: null, ...FILTERS, ...DEF };

const { log, exp, abs, max, min, round } = Math;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const fix = (v, d = 1) => v.toFixed(d);
const sgn = (v, d = 1) => (v == null ? 'n/a' : (v > 0 ? '+' : '') + fix(v, d));
const pct0 = v => `${round(v * 100)}%`;
const cents = v => `$${fix(v, 2)}`;
const sgnUsd = n => (n > 0 ? '+' : '') + usd(n);
const rng = (lo, hi) => `${usd(lo)}–${usd(hi)}`;
const ageTxt = d => (d == null ? 'legacy' : d >= 365 ? `${fix(d / 365)}y` : `${round(d)}d`);
const tone = v => (abs(v ?? 0) < 0.005 ? '' : v > 0 ? 'pos' : 'neg');
const isClean = p => p.peer_lane === 'clean peer';
const join = (xs, fn) => xs.map(fn).join('');
const tag = (t, c = '') => `<span class="tag ${c}">${esc(t)}</span>`;
const chip = (a, h, c = '') => `<button class="chip ${c}" ${a}>${h}</button>`;
const sub = h => `<small>${h}</small>`;
const card = (t, b, c = '') => `<section class="card ${c}"><h3>${t}</h3>${b}</section>`;

function usd(n) {
  if (n == null || !isFinite(n)) return 'n/a';
  const a = abs(n), p = n < 0 ? '-$' : '$';
  return a >= 1e9 ? `${p}${fix(a / 1e9, 2)}B` : a >= 1e6 ? `${p}${fix(a / 1e6)}M`
    : a >= 1e3 ? `${p}${fix(a / 1e3)}K` : `${p}${fix(a, a < 100 ? 1 : 0)}`;
}

// 2 decimals near 0 and just above -5% so #128 BEND (-4.955%) displays -4.96%, not -5.0%.
function fmtPct(v) {
  const x = v != null && abs(v) < 0.005 ? 0 : v;
  return x == null ? 'n/a' : sgn(x, (x && abs(x) < 0.1) || (x > -5 && x < -4.9) ? 2 : 1) + '%';
}

// Unified table renderer for all 7 tables; ':r' suffix right-aligns numeric columns.
function renderTable(cols, body) {
  const cell = (k, h, i) => `<${k}${cols[i].endsWith(':r') ? ' class="num"' : ''}>${h}</${k}>`;
  const hd = join(cols, (c, i) => cell('th', c.replace(':r', ''), i));
  const bd = join(body, r => `<tr>${join(r, (h, i) => cell('td', h, i))}</tr>`);
  return `<div class="table"><table><thead><tr>${hd}</tr></thead><tbody>${bd}</tbody></table></div>`;
}
const tblCard = (t, cols, body) => card(t, renderTable(cols, body));

// Live integrity gate: re-score board, match FNV-1a digest, check steps, refit 10-CV placebos.
function verifyBoardIntegrity() {
  const { integrity: sh, watchlist_slugs: wl } = R, ctx = { asOf: R.as_of, legacyAge: om.legacy_age };
  const fresh = rows.map(r => ({ slug: r.slug, ...M.scoreProtocol(r, vm, om, va.bands, ctx) }));
  const drift = fresh.filter((s, i) => ['v_cond_usd', 'hazard_2y', 'implied_value_usd'].some(k => s[k] !== rows[i][k]));
  const implied = M.sum(fresh, s => s.implied_value_usd), digest = M.boardDigest(fresh);
  const stepsOk = rows.every(r => {
    const { steps, strings, economics: e } = F.buildFarmPlan(r, DEF);
    const tot = k => M.sum(steps, s => round(s[k] * 100));
    return strings.length === 5 && strings.every(s => s.length > 20 && s.length < 600) &&
      tot('cost_usd') === round(e.direct_cost * 100) && tot('active_min') === e.active_min * 100;
  });
  const liveVal = A.verifyLiveValuationPlacebos(live.filter(isClean), va.spec, va.rmse_10);
  const oddsPl = oa.tests.filter(t => /^Placebo/.test(t.term) && t.status === 'REJECTED').length;
  const placebos = liveVal.rejected + oddsPl, onBoard = new Set(rows.map(r => r.slug));
  const wlHit = wl.filter(s => onBoard.has(s)).length, ledger = C.board + C.live_total + C.excluded_total;
  const checks = [
    [rows.length === sh.row_count, `Rows ${rows.length}/${sh.row_count}`],
    [wlHit === wl.length, `Watchlist ${wlHit}/${wl.length}`],
    [ledger === C.total, `Ledger ${ledger}/${C.total}`],
    [!live.some(p => onBoard.has(p.slug)), 'Zero live-token bleed'],
    [!drift.length, `Re-score drift ${drift.length}`],
    [implied === sh.implied_sum_usd, `Σ implied ${usd(implied)}`],
    [digest === sh.board_digest, `FNV-1a digest ${digest}`],
    [rows.every((r, i) => !i || r.implied_value_usd <= rows[i - 1].implied_value_usd), 'Monotonic ranks'],
    [stepsOk, 'Steps cent-exact'],
    [liveVal.match && placebos === 4, `Live 10-CV ${fix(liveVal.rmse_10, 4)} · ${placebos}/4 placebos`],
  ];
  const passed = checks.filter(([ok]) => ok).length;
  return { checks, passed, ok: passed === checks.length, digest, wlHit, placebos, oddsPl, liveVal };
}
const AUDIT = verifyBoardIntegrity();

const paramsOf = () => Object.fromEntries(Object.keys(DEF).map(k => [k, S[k]]));
const scoreAll = (p = paramsOf()) => rows.map(row => ({ row, econ: F.computeFarmEconomics(row, p) }));
const hasFilters = () => Object.keys(FILTERS).some(k => S[k] !== FILTERS[k]);
const byHourly = (a, b) => b.econ.net_per_hr - a.econ.net_per_hr || M.compareSlugs(a.row.slug, b.row.slug);

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  Object.assign(S, FILTERS, { tab: 'radar', sort: 'rank', selected: h.get('p') });
  for (const k of ['tab', 'sort', 'q', 'tier', 'cat', 'chain', 'verdict']) if (h.has(k)) S[k] = h.get(k);
  S.hold_days = min(180, max(30, round((Number(h.get('hold')) || DEF.hold_days) / 15) * 15));
}

function visibleRows(items) {
  const q = S.q.trim().toLowerCase(), ok = (k, v) => S[k] === 'all' || S[k] === v;
  return items.filter(({ row: r, econ: e }) => ok('tier', r.lane) && ok('cat', r.sector) && ok('chain', e.chain) &&
    ok('verdict', e.verdict) && (!S.inflow || r.change_7d > 0) && (!S.odds || r.hazard_2y >= 0.5) &&
    (!q || `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase().includes(q)))
    .sort(S.sort === 'hourly' ? byHourly : (a, b) => a.row.rank - b.row.rank);
}

function exportRows(kind) {
  const data = visibleRows(scoreAll()).map(({ row: r, econ: e }) => ({
    rank: r.rank, slug: r.slug, implied_value_usd: r.implied_value_usd, chain: e.chain, deposit_usd: e.deposit_usd,
    hold_days: e.hold_days, net_ev: e.net_ev, net_per_hr: e.net_per_hr, verdict: e.verdict,
  }));
  const q = v => (typeof v === 'string' ? `"${v.replace(/"/g, '""').replace(/^[=+\-@]/, "'$&")}"` : v);
  const txt = kind === 'csv'
    ? [Object.keys(data[0] || {}), ...data.map(d => Object.values(d).map(q))].join('\n')
    : JSON.stringify({ as_of: R.as_of, digest: AUDIT.digest, params: paramsOf(), rows: data }, null, 2);
  Object.assign(document.createElement('a'),
    { href: URL.createObjectURL(new Blob([txt])), download: `token-radar-${R.as_of}.${kind}` }).click();
}

const svg = (w, h, b) => `<svg viewBox="0 0 ${w} ${h}" height="${h}">${b}</svg>`;
const svgTxt = (x, y, t, a = '') => `<text x="${x}" y="${y}"${a} text-anchor="middle">${esc(t)}</text>`;

function scatterSvg(w, h, peers, cap) {
  const norm = (v, lo, hi) => max(0, min(1, log(max(1, v) / lo) / log(hi / lo)));
  const x = v => fix(26 + norm(v, 5e6, 1.2e10) * (w - 40)), y = v => fix(h - 17 - norm(v, 4e5, 3e9) * (h - 24));
  const fit = (tvl, m = 1) => `${x(tvl)},${y(exp(vm.coef[0] + vm.coef[1] * log(tvl)) * m)}`;
  const { p25, p75 } = va.bands;
  const dots = join(peers.filter(p => p.mcap_usd > 0), p =>
    `<circle class="${isClean(p) ? 'peer' : 'other'}" cx="${x(p.tvl_usd)}" cy="${y(p.mcap_usd)}" r="2.3"/>`);
  return svg(w, h, `<path class="axis" d="M26 6V${h - 17}H${w - 10}"/>` +
    svgTxt(10, h / 2, 'Mcap', ` transform="rotate(-90 10 ${h / 2})"`) +
    `<polygon class="band" points="${fit(5e6, p75)} ${fit(1.2e10, p75)} ${fit(1.2e10, p25)} ${fit(5e6, p25)}"/>` +
    `${dots}<polyline class="fit" points="${fit(5e6)} ${fit(1.2e10)}"/>` +
    svgTxt(w / 2, h - 3, `${cap} · log TVL · Mcap ∝ TVL^${fix(vm.coef[1], 2)} · P25–P75`));
}

function rangeSvg(r) {
  const vals = [r.v_p10_usd, r.v_p90_usd, ...r.peers.map(q => q.mcap_usd)].filter(v => v > 0);
  const lo = min(...vals) * 0.8, x = v => fix(16 + (log(max(1, v) / lo) / log((max(...vals) * 1.25) / lo)) * 638);
  const bar = (a, b, h) =>
    `<rect class="band" x="${x(a)}" y="${20 - h / 2}" height="${h}" width="${fix(max(4, x(b) - x(a)))}"/>`;
  const big = r.peers.slice().sort((a, b) => b.mcap_usd - a.mcap_usd)[0];
  const dots = join(r.peers, q => `<circle class="peer" cx="${x(q.mcap_usd)}" cy="20" r="4"/>`);
  const out = big?.mcap_usd > r.v_p75_usd * 2
    ? svgTxt(654, 9, `Outlier ${big.name} ${usd(big.mcap_usd)} (Huber damped)`, ' text-anchor="end"') : '';
  return svg(670, 40, `<path class="axis" d="M16 20H654"/>${bar(r.v_p10_usd, r.v_p90_usd, 8)}` +
    `${bar(r.v_p25_usd, r.v_p75_usd, 12)}${dots}<path class="fit" d="M${x(r.v_cond_usd)} 12V29"/>` +
    svgTxt(x(r.v_cond_usd), 38, `V_cond ${usd(r.v_cond_usd)}`, ' class="vc"') +
    svgTxt(16, 9, `P10–P90 ${rng(r.v_p10_usd, r.v_p90_usd)} · ● peers (log)`, ' text-anchor="start"') + out);
}

function evidenceHtml(nFarm) {
  const raw7d = oa.tests.find(t => /raw 7d/.test(t.term)), pos = t => `<b class="pos">${t}</b>`;
  const farmTag = pos(`${nFarm} Farm +EV @ ${usd(S.deposit_usd)} · ${S.hold_days}d`);
  const strip = `<p class="audit-strip">${hasFilters() ? `${farmTag} · ` : ''}<b>Signal Audit:</b> ` +
    `Kept: ln(TVL), sector ridge, ${va.carry}w rel-7d carry, age survival, cat-EB · Dropped: raw 7d ` +
    `(WF AUC ${fix(oa.auc_wf, 3)}→${fix(raw7d.auc_wf, 3)}), chains · ${AUDIT.placebos}/4 placebos ` +
    `rejected (live 10-CV ${fix(AUDIT.liveVal.rmse_10, 4)})</p>`;
  if (hasFilters()) return `<div class="evidence">${strip}</div>`;
  const { live_token: lg, parent_held: pg, parent_tvl_usd: ptvl } = R.guarded_giants, cov = va.coverage;
  const lanes = [['pre', C.board, 'Pre-token'], ['live', C.live_total, 'Live'],
    ['rule', C.rule_excluded, 'Rule'], ['parent', C.parent_held, 'Parent-linked']];
  const vSub = `Starter WF ${fix(va.starter_med_x_wf, 2)}x · OOF cov ${pct0(cov.cov50)} P25–P75, ` +
    `${pct0(cov.cov80)} P10–P90`;
  const fSub = `${S.airdrop_pct}% drop · ${S.hurdle_apr}% T-bill − ${F.BASE_APY_PCT}% yield APY · ` +
    `$${DEF.min_hourly_usd}/h hurdle`;
  return '<div class="evidence">' +
    card(`Value Fit · ${C.live_clean_priced} Clean Peers ` +
      pos(`10-CV ${fix(va.rmse_10, 2)} · WF ${fix(va.med_x_wf, 2)}x`),
      scatterSvg(412, 74, live.filter(isClean), '● clean peer') + sub(vSub), 'teal') +
    card(`2y Hazard · ${C.clean_training} Clean ${pos(`Brier ${fix(oa.brier_10, 3)} · AUC ${fix(oa.auc_10, 2)}`)}`,
      `<ul><li><b>Logit survival</b> (τ=${om.tau}d, hierarchical category EB)</li>` +
      '<li><b>Age + TVL + sector-shrunk odds</b> (bounded H<sub>2y</sub>)</li>' +
      `<li><b>Legacy discount</b> · ${R.model_meta.bootstrap_draws}-draw bootstrap P10–P90 ranks</li></ul>` +
      sub(`WF AUC ${fix(oa.auc_wf, 3)} · ECE ${fix(oa.ece_10 * 100)}% · 10/5-CV + expanding WF`), 'navy') +
    card(`${C.total}/${C.total} Ledger ${farmTag}`,
      `<div class="lanes">${join(lanes, ([c, n]) => `<i class="${c}" style="flex:${n}"></i>`)}</div>` +
      `<div class="between">${join(lanes, ([c, n, l]) => `<span><i class="${c}"></i>${n} ${l}</span>`)}</div>` +
      `<ul><li><b>Largest live, off board:</b> ${esc(lg[0].name)} ${usd(lg[0].tvl_usd)}</li>` +
      `<li><b>Parent-linked ${usd(ptvl)}:</b> ${esc(pg[0].name)} ${usd(pg[0].tvl_usd)}</li></ul>` +
      sub(fSub), 'ink') + `${strip}</div>`;
}

const SLIDERS = [['deposit_usd', 'Deposit', 250, 25000, 250, usd],
  ['airdrop_pct', 'Airdrop', 2, 15, 0.5, v => `${fix(v)}%`],
  ['hurdle_apr', 'T-bill', 0, 8, 0.5, v => `${fix(v)}%`], ['hold_days', 'Hold', 30, 180, 15, v => `${v}d`]];
const CHAINS = Object.fromEntries(R.chain_counts.map(([c, n]) => [c, `${c} (${n})`]));
const SELECTS = [
  ['tier', `All lanes (${C.board})`, { watchlist: `Watchlist (${C.watchlist})`, early: `Early <$50M (${C.early})` }],
  ['cat', 'All sectors', SECTORS], ['chain', `All chains (${R.chain_counts.length})`, CHAINS],
  ['verdict', 'All verdicts', VERDICTS],
];
const CHIPS = [['verdict', 'farm', '+EV Farm'], ['tier', 'early', 'Early <$50M'],
  ['inflow', true, '7d Inflow'], ['odds', true, '2y Odds ≥50%']];
const sel = (k, opts) => `<select data-field="${k}" aria-label="${k}">${join(Object.entries(opts), ([v, t]) =>
  `<option value="${esc(v)}"${v === S[k] ? ' selected' : ''}>${esc(t)}</option>`)}</select>`;

function toolbarHtml() {
  const tabs = join(Object.entries(TABS), ([id, l]) =>
    `<button role="tab" data-tab="${id}" aria-selected="${S.tab === id}">${esc(l)}</button>`);
  const sld = join(SLIDERS, ([k, l, lo, hi, st, sh]) =>
    `<label>${l}<input type="range" data-param="${k}" min="${lo}" max="${hi}" step="${st}" value="${S[k]}">` +
    `<output>${sh(S[k])}</output></label>`);
  const bar = S.tab !== 'radar' ? '' : `<div class="bar"><b class="label">FARM SIZING</b>${sld}` +
    '<button class="reset" data-act="reset-farm">Reset</button></div>';
  return `<nav class="between"><div class="tabs" role="tablist">${tabs}</div>${bar}</nav>`;
}

function filtersHtml(shown) {
  const sels = join(SELECTS, ([k, all, opts]) => sel(k, { all, ...opts }));
  const chips = join(CHIPS, ([k, on, l], i) => chip(`data-chip="${i}" aria-pressed="${S[k] === on}"`, esc(l)));
  const rst = hasFilters() ? '<button class="reset" data-act="reset">Reset</button>' : '';
  return `<div class="bar"><input type="search" data-field="q" placeholder="Search protocol…" aria-label="Search" ` +
    `value="${esc(S.q)}">${sels}${chips}${rst}<span class="count">Showing ${shown} of ${C.board}</span></div>`;
}

function spotlightHtml(all, nFarm) {
  const pills = join(all.filter(x => x.econ.verdict === 'farm').sort(byHourly).slice(0, 3), ({ row: r, econ: e }) =>
    chip(`data-slug="${esc(r.slug)}"`, `<b>#${r.rank} ${esc(r.name)}</b> <span class="pos">${sgnUsd(e.net_per_hr)}/h` +
      `</span> · ${e.l1_saving_usd >= 10 ? `Saves ${usd(e.l1_saving_usd)} vs L1` : fmtPct(r.change_7d)}`));
  return `<div class="bar spotlight"><b class="label">TOP +EV FARMS (@ ${usd(S.deposit_usd)} · ${S.hold_days}d)</b>` +
    `${pills}${chip('data-act="farms"', `All ${nFarm} +EV →`, 'count')}</div>`;
}

function radarTable(items) {
  if (!items.length) return '<p class="audit-strip">No protocols match these filters.</p>';
  const meter = (c, v, t) => `<span class="meter"><i class="${c}" style="width:${pct0(v)}"></i></span>${t}`;
  const body = items.map(({ row: r, econ: e }) => {
    const wl = r.lane === 'watchlist', be = e.breakeven_deposit;
    const rail = `${r.category} · ${e.chain}${r.chains.length > 1 ? ` +${r.chains.length - 1}` : ''} · ${e.cadence}`;
    const note = e.verdict !== 'pass' ? '' : be === null ? `Diluted @ ${S.airdrop_pct}%`
      : be > e.deposit_usd ? `Whale BE ${usd(be)}` : '';
    return [
      `#${r.rank}${sub(`${r.rank_lo}–${r.rank_hi}`)}`,
      `<button class="name" data-slug="${esc(r.slug)}">${esc(r.name)}</button> ` +
        `${tag(wl ? 'WL' : 'Early', wl ? 'wl' : 'early')}${sub(esc(rail))}`,
      usd(r.tvl_usd),
      `<span class="${tone(r.change_7d)}">${fmtPct(r.change_7d)}</span>${sub(`rel ${sgn(r.rel_7d)}`)}`,
      ageTxt(r.age_days), usd(r.v_cond_usd) + sub(rng(r.v_p25_usd, r.v_p75_usd)),
      meter('odds', r.hazard_2y, pct0(r.hazard_2y)) + sub(`now ${pct0(r.f_now)}→${pct0(r.f_2y)}`),
      meter('ev', max(0.04, r.implied_value_usd / rows[0].implied_value_usd), usd(r.implied_value_usd)),
      `<span class="${tone(e.net_ev)}">${sgnUsd(e.net_ev)} (${sgnUsd(e.net_per_hr)}/h)</span>` +
        sub(`${cents(e.direct_cost)} · ${e.active_min}m · ${e.hold_days}d`),
      tag(VERDICTS[e.verdict], e.verdict) + (note && sub(note)),
    ];
  });
  return renderTable(['Rank', 'Protocol & Rail', 'TVL:r', '7d:r', 'Age:r', 'Cond. Mcap:r', '2y Hazard:r',
    'Implied Value:r', 'Net EV / hr:r', 'Verdict:r'], body);
}

const laneOf = p => (isClean(p) ? 'clean' : p.peer_lane === 'unpriced' ? 'unpriced' : 'excluded');

function liveTab() {
  const inLane = l => live.filter(p => l === 'all' || laneOf(p) === l), peers = inLane(S.lane);
  const lanes = { all: 'All live', clean: 'Clean peers', excluded: 'Excluded lanes', unpriced: 'Unpriced' };
  const opts = Object.fromEntries(Object.entries(lanes).map(([k, l]) => [k, `${l} (${inLane(k).length})`]));
  const body = peers.map(p => [`<b>${esc(p.name)}</b>${sub(esc(p.symbol))}`, esc(p.category),
    tag(p.peer_lane, isClean(p) ? 'kept' : ''), usd(p.tvl_usd), usd(p.mcap_usd > 0 ? p.mcap_usd : null),
    usd(p.fitted_mcap_usd), ageTxt(p.age_days)]);
  return `<div class="card">${sel('lane', opts)}${scatterSvg(1360, 150, peers,
    '● clean peer · ● other priced live token')}</div>` +
    renderTable(['Protocol', 'Category', 'Peer Lane', 'TVL:r', 'Live Mcap:r', 'Model Fit:r', 'Age:r'], body);
}

function excludedTab() {
  const body = R.excluded.map(x => [`<b>${esc(x.name)}</b>`, esc(x.category),
    x.lane === 'rule' ? tag('Rule') : tag('Parent-linked', 'early'), usd(x.tvl_usd), esc(x.reason)]);
  return `<p class="audit-strip">${C.rule_excluded} rule-excluded (CEX / bridge / LST / LRT / versioned / wrapped) + ` +
    `${C.parent_held} parent-linked (${usd(R.guarded_giants.parent_tvl_usd)} TVL, ≥$50M)</p>` +
    renderTable(['Protocol', 'Category', 'Lane', 'TVL:r', 'Exclusion Reason'], body);
}

function auditTab() {
  const { liveVal: lv } = AUDIT, curve = R.hazard_curve;
  const st = s => (/CORE|KEPT|REJECTED/.test(s) ? 'kept' : /AUDITED|NEUTRAL/.test(s) ? 'early' : '');
  const lad = (ts, cols) => ts.map(t => [esc(t.term), ...cols(t), tag(t.status, st(t.status))]);
  const pl = lv.placebos.map(p => [esc(p.name), fix(p.rmse_10, 4), `+${fix(p.rmse_10 - lv.rmse_10, 4)}`,
    tag(p.rejected ? 'REJECTED' : 'LEAK', p.rejected ? 'kept' : 'neg')]);
  const pills = join(AUDIT.checks, ([ok, l]) => tag(`${ok ? '✓' : '✗'} ${l}`, ok ? 'kept' : 'neg'));
  return card(`Live Integrity Gate (${AUDIT.passed}/${AUDIT.checks.length})`, `<div class="checks">${pills}</div>`) +
    '<div class="grid2">' +
    card(`Live 10-CV Placebo Runtime · ${lv.ms} ms in this browser`,
      `<p>Core RMSE ${fix(lv.rmse_10, 4)} vs shipped ${fix(va.rmse_10, 4)} ${lv.match ? '✓' : '✗'} · ${lv.rejected} ` +
      `val + ${AUDIT.oddsPl} odds placebos rejected · Export ${chip('data-export="csv"', 'CSV')} ` +
      `${chip('data-export="json"', 'JSON')}</p>` +
      renderTable(['Live refit', '10-CV RMSE:r', 'Δ vs core:r', 'Gate'], pl)) +
    tblCard(`Survival Age Curve @ ${usd(curve[0].tvl_usd)} TVL · H<sub>2y</sub>`,
      ['Category', ...curve[0].points.map(p => `${ageTxt(p.age_days)}:r`)],
      curve.map(c => [esc(c.category), ...c.points.map(p => pct0(p.hazard_2y))])) +
    tblCard(`Valuation Keep/Drop · ${C.live_clean_priced} clean peers · WF n=${va.n_wf_test}`,
      ['Spec', '10-CV:r', '5-CV:r', 'Exp-WF:r', 'WF Med:r', 'Gate'],
      lad(va.tests, t => [fix(t.rmse_10, 3), fix(t.rmse_5, 3), fix(t.rmse_wf, 3), `${fix(t.med_x_wf, 2)}x`])) +
    tblCard(`Launch Odds Keep/Drop · ${C.clean_training} clean`,
      ['Spec', 'Brier 10:r', 'Brier 5:r', 'AUC:r', 'WF AUC:r', 'Gate'],
      lad(oa.tests, t => [fix(t.brier_10, 4), fix(t.brier_5, 4), fix(t.auc_10, 3), fix(t.auc_wf, 3)])) + '</div>';
}

const dialog = document.body.appendChild(document.createElement('dialog'));
dialog.setAttribute('aria-labelledby', 'drawer-title');

function drawerHtml(r) {
  const params = paramsOf(), { steps, economics: e } = F.buildFarmPlan(r, params);
  const wl = r.lane === 'watchlist', hold = `${e.hold_days}d`, pct1 = v => `${fix(v * 100)}%`;
  const kv = ps => join(ps, ([k, v, c = '']) => `<p class="kv ${c}"><span>${k}</span><b>${esc(v)}</b></p>`);
  const tiers = join([500, 5000, 10000, 25000], sz => {
    const t = F.computeFarmEconomics(r, { ...params, deposit_usd: sz });
    return chip(`data-size="${sz}" aria-pressed="${S.deposit_usd === sz}"`,
      `${usd(sz)} · ${VERDICTS[t.verdict]} <b>${sgnUsd(t.net_ev)} (${sgnUsd(t.net_per_hr)}/h)</b>`);
  });
  const plan = join(steps, s => `<li><b>${esc(s.title)}</b> ${tag(`${cents(s.cost_usd)} · ${s.time_label}`)} ` +
    `${esc(s.action)}</li>`);
  const peers = r.peers.map(q => [esc(q.name), esc(q.category), usd(q.tvl_usd), usd(q.mcap_usd),
    `${fix(q.mcap_to_tvl, 2)}x`]);
  const save = e.l1_saving_usd >= 10 ? ' ' + tag(`Saves ${cents(e.l1_saving_usd)} vs Eth L1`, 'kept') : '';
  const rk = `${wl ? 'WL' : 'Early'} #${r.rank} · P10–P90 #${r.rank_lo}–#${r.rank_hi} · ${r.top10_pct}% Top-10`;
  const gate = AUDIT.ok ? `✓ Live parity + digest ${AUDIT.digest} + 10-CV placebos verified` : '✗ Gate failed';
  return `<header class="between"><div>${tag(rk, wl ? 'wl' : 'early')} ${tag(VERDICTS[e.verdict], e.verdict)}` +
    `${save}<h2 id="drawer-title">${esc(r.name)}</h2>${esc(r.category)} · ${esc(r.chains.join(', '))}</div>` +
    `${chip('data-act="close"', 'Close')}</header><div class="grid2">` +
    card('Valuation & Survival Hazard', kv([
      ['V_cond on carried TVL', `${usd(r.v_cond_usd)} on ${usd(r.tvl_fwd_usd)}`],
      ['Conformal P25–P75', rng(r.v_p25_usd, r.v_p75_usd)], ['Conformal P10–P90', rng(r.v_p10_usd, r.v_p90_usd)],
      ['OOF Coverage (P25–P75 / P10–P90)', `${pct0(va.coverage.cov50)} / ${pct0(va.coverage.cov80)}`],
      ['Survival F(now → +2y)', `${pct1(r.f_now)} → ${pct1(r.f_2y)}`], ['2y Hazard H_2y', pct1(r.hazard_2y)],
      ['Implied (V_cond × H_2y)', usd(r.implied_value_usd), 'pos'],
    ]) + `<b class="pos">${gate}</b>`) +
    card(`Farm Waterfall @ ${usd(e.deposit_usd)} · ${hold}`, kv([
      [`Share (${params.airdrop_pct}% Pool · ${pct0(e.season_share)} ${hold} season)`,
        `${fix(e.pool_share_bps, 3)} bps of ${usd(e.airdrop_pool_usd)}`],
      ['Gross Drop', sgnUsd(e.gross_ev)],
      ['Direct Cost', `-${cents(e.direct_cost)} (${cents(e.gas_cost)} gas + ${cents(e.friction_cost)} spread)`],
      [`Net Carry (${e.hurdle_apr}% T-bill − ${fix(e.base_apy_pct)}% base APY)`, `-${cents(e.opp_cost)}`],
      ['Break-Even Deposit', e.breakeven_deposit ? usd(e.breakeven_deposit) : `Diluted @ ${params.airdrop_pct}%`],
      ['Net EV & Hourly',
        `${sgnUsd(e.net_ev)} (${sgnUsd(e.net_per_hr)}/h · ${sgn(e.roi_pct, 2)}% ROI)`, tone(e.net_ev)],
    ])) + '</div>' +
    card(`Conformal Range & ${r.peers.length} Nearest Clean Live Peers`,
      rangeSvg(r) + renderTable(['Live Peer', 'Category', 'TVL:r', 'Live Mcap:r', 'Mcap/TVL:r'], peers)) +
    card(`5-Step Plan · ${esc(e.chain)} (${e.chain_tier}) · ${e.cadence} · ${cents(e.direct_cost)} direct · ` +
      `${e.active_min}m active`, `<ol>${plan}</ol>`) +
    card(`Deposit Sizing @ ${hold}`, `<div class="tiers">${tiers}</div>`);
}

const app = document.getElementById('app');

function render() {
  if (!TABS[S.tab]) S.tab = 'radar';
  const all = scoreAll(), nFarm = all.filter(x => x.econ.verdict === 'farm').length;
  const caret = document.activeElement?.dataset?.field === 'q' ? document.activeElement.selectionStart : null;
  const shown = visibleRows(all), views = { live: liveTab, excluded: excludedTab, evidence: auditTab };
  const body = S.tab !== 'radar' ? toolbarHtml() + views[S.tab]()
    : evidenceHtml(nFarm) + toolbarHtml() + filtersHtml(shown.length) +
      (hasFilters() ? '' : spotlightHtml(all, nFarm)) + radarTable(shown);
  const pill = `● ${AUDIT.passed}/${AUDIT.checks.length} live checks · ${AUDIT.wlHit}/${C.watchlist} WL · ` +
    `digest ${AUDIT.digest} · live 10-CV placebos ${AUDIT.placebos}/4`;
  app.innerHTML = `<header class="between"><span><i class="logo"></i> <b>Token Launch Radar</b> ` +
    `${tag(R.model_meta.version)}</span><span>Snapshot ${R.as_of} · DefiLlama ${C.total} protocols ` +
    `${chip('data-tab="evidence"', pill, AUDIT.ok ? 'pill' : 'neg')}</span></header>` +
    `<h1>Pre-token launch radar: ${C.board} protocols with no DefiLlama token, ranked by implied value = ` +
    `V_cond (Huber peers) × H<sub>2y</sub> (logit survival)</h1>${body}`;
  app.setAttribute('aria-busy', 'false');
  const qEl = caret != null && app.querySelector('[data-field="q"]');
  if (qEl) { qEl.focus(); qEl.setSelectionRange(caret, caret); }
  const row = rows.find(r => r.slug === S.selected);
  if (row) { dialog.innerHTML = drawerHtml(row); if (!dialog.open) dialog.showModal(); }
}

const setState = patch => { Object.assign(S, patch); render(); };

document.addEventListener('click', ev => {
  const { tab, act, chip: idx, slug, size, export: kind } = ev.target.closest('button')?.dataset ?? {};
  const acts = { reset: FILTERS, 'reset-farm': DEF, farms: { verdict: 'farm', sort: 'hourly' } };
  if (kind) exportRows(kind);
  else if (act === 'close') dialog.close();
  else if (idx) {
    const [k, on] = CHIPS[idx], off = S[k] === on;
    setState({ [k]: off ? FILTERS[k] : on, ...(k === 'verdict' && { sort: off ? 'rank' : 'hourly' }) });
  } else if (tab || size || slug || acts[act]) {
    setState(tab ? { tab } : size ? { deposit_usd: Number(size) } : slug ? { selected: slug } : acts[act]);
  }
});
document.addEventListener('input', ev => {
  const { field, param } = ev.target.dataset;
  if (field === 'q') setState({ q: ev.target.value });
  if (param) ev.target.nextElementSibling.textContent = SLIDERS.find(s => s[0] === param)[5](Number(ev.target.value));
});
document.addEventListener('change', ev => {
  const { field, param } = ev.target.dataset;
  if (param) setState({ [param]: Number(ev.target.value) });
  else if (field && field !== 'q') setState({ [field]: ev.target.value });
});
dialog.addEventListener('close', () => setState({ selected: null }));
window.addEventListener('hashchange', () => { readHash(); render(); });
readHash();
render();
