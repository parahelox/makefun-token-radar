// Token Launch Radar dashboard (peer-hazard-v9): live re-score, FNV-1a digest gate, live farm economics.
// Loaded last; model.js and farm.js expose only TokenRadarModel / TokenRadarFarm.
'use strict';

const R = window.RADAR;
const M = window.TokenRadarModel;
const F = window.TokenRadarFarm;
if (!R || !M || !F) throw new Error('Token Radar: data.js, model.js or farm.js failed to load');

const { counts: C, val_model: VM, val_audit: VA, odds_model: OM, odds_audit: OA, rows } = R;
const DP = F.DEFAULT_PARAMS;
const ctx = { asOf: R.as_of, legacyAge: OM.legacy_age };
const SEC = { trading: 'Trading & Basis', credit: 'Credit & CDP', yield: 'Yield & Curators',
  rwa_stable: 'RWA & Stable', infra: 'Infra & Chains', other: 'Other DeFi' };
const VRD = { farm: 'Farm +EV', selective: 'Selective', pass: 'Pass' };
const [TEAL, NAVY] = ['#0b6b58', '#1f4b7e'];
const DEFAULTS = { q: '', lane: 'all', sector: 'all', chain: 'all', verdict: 'all', inflow: false, odds: false, sort: 'rank' };
const st = { tab: 'radar', showEv: true, selected: null, ...DEFAULTS, ...DP };
const app = document.getElementById('app');
const dlg = Object.assign(document.createElement('dialog'), { className: 'drawer' });
dlg.setAttribute('aria-labelledby', 'drawer-title');

const { log, exp, abs, max, min, round } = Math;
const f1 = v => v.toFixed(1);
const f2 = v => v.toFixed(2);
const f3 = v => v.toFixed(3);
const pct = v => `${round(v * 100)}%`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const signed = n => (n > 0 ? '+' : '') + usd(n);
const chg = (n, d = 1) => {
  if (n == null) return 'n/a';
  const v = abs(n) < 0.005 ? 0 : n;
  return `${v > 0 ? '+' : ''}${v.toFixed(v && abs(v) < 0.1 && d === 1 ? 2 : d)}%`;
};
const ageLabel = d => (d == null ? 'legacy' : d >= 365 ? `${f1(d / 365)}y` : `${round(d)}d`);
const tone = v => (v == null || abs(v) < 0.005 ? 'mut' : v > 0 ? 'pos' : 'neg');
const cat = r => r.category || 'Other';
const isWl = r => r.lane === 'watchlist';
const sumBy = (xs, k) => xs.reduce((acc, x) => acc + x[k], 0);

function usd(n, compact) {
  if (n == null || !isFinite(n)) return 'n/a';
  const a = abs(n);
  const s = n < 0 ? '-' : '';
  if (a >= 1e10 && compact) return `${s}$${round(a / 1e9)}B`;
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(compact ? 1 : 2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(compact && a >= 1e8 ? 0 : 1)}M`;
  if (a >= 1e3) return `${s}$${f1(a / 1e3)}K`;
  return `${s}$${a.toFixed(a < 100 ? 1 : 0)}`;
}

// HTML & SVG builders; extra SVG attrs come first so they win over the defaults.
const el = (t, c, body) => `<${t}${c ? ` class="${c}"` : ''}>${body}</${t}>`;
const div = (c, body) => el('div', c, body);
const span = (c, body) => el('span', c, body);
const h3 = t => el('h3', '', t);
const sub = t => el('small', 'sub', t);
const tag = (t, c) => span(`tag ${c}`, esc(t));
const td = (h, c) => el('td', c, h);
const num = (h, c = '') => td(h, `num r ${c}`);
const tr = (body, attrs = '') => `<tr${attrs}>${body}</tr>`;
const btn = (c, attrs, t) => `<button type="button" class="${c}" ${attrs}>${t}</button>`;
const heads = (csv, right) => csv.split(',').map((t, i) => el('th', right(i) ? 'r' : '', t)).join('');
const table = (head, body) => `<table class="compact"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
const kv = pairs => pairs.map(([k, v, c = '']) => div(`kv ${c}`, `<span>${k}</span><b>${esc(v)}</b>`)).join('');
const svg = (w, h, body) => `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img">${body}</svg>`;
const txt = (x, y, t, attrs = '', fs = 9) =>
  `<text x="${x}" y="${y}" font-size="${fs}"${attrs} text-anchor="middle" fill="#626e69">${esc(t)}</text>`;
const line = (x1, y1, x2, y2, stroke, attrs = '') =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}"${attrs}/>`;
const dot = (cx, cy, r, fill, op = 1) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" opacity="${op}"/>`;
const axes = (x0, x1, y0, h, label) => `<path d="M${x0} ${y0}V${h - 17}H${x1}" fill="none" stroke="#c4bdb0"/>` +
  txt(10, h / 2 - 4, label, ` transform="rotate(-90 10 ${h / 2 - 4})"`);

// Live integrity gate: re-score every row against board.json (10 checks).
function verifyBoardIntegrity() {
  const I = R.integrity;
  const wl = R.watchlist_slugs;
  const onBoard = new Set(rows.map(r => r.slug));
  const live = new Set(R.live.map(r => r.slug));
  const fresh = rows.map(r => ({ slug: r.slug, ...M.scoreProtocol(r, VM, OM, VA.bands, ctx) }));
  const keys = ['v_cond_usd', 'hazard_2y', 'implied_value_usd'];
  const drift = fresh.filter((s, i) => keys.some(k => s[k] !== rows[i][k])).length;
  const implied = sumBy(fresh, 'implied_value_usd');
  const digest = M.boardDigest(fresh);
  const stepsOk = rows.every(r => {
    const { steps, strings, economics: e } = F.buildFarmPlan(r, DP);
    const cents = steps.reduce((acc, s) => acc + round(s.cost_usd * 100), 0);
    return strings.length === 5 && strings.every(s => s.length > 20 && s.length < 600) &&
      cents === round(e.direct_cost * 100) && sumBy(steps, 'active_min') === e.active_min;
  });
  const placebos = [...VA.tests, ...OA.tests].filter(t => /^Placebo/.test(t.term) && t.status === 'REJECTED').length;
  const wlHit = wl.filter(s => onBoard.has(s)).length;
  const checks = [
    [rows.length === I.row_count, `Rows ${rows.length}/${I.row_count}`],
    [wlHit === wl.length, `Watchlist ${wlHit}/${wl.length}`],
    [C.board + C.live_total + C.excluded_total === C.total, `Ledger ${C.total}/${C.total}`],
    [!rows.some(r => live.has(r.slug)), 'Zero live-token bleed'],
    [drift === 0, `Re-score drift ${drift}`],
    [implied === I.implied_sum_usd, `Σ implied ${usd(implied)} exact`],
    [digest === I.board_digest, `FNV-1a digest ${digest}`],
    [rows.every((r, i) => !i || r.implied_value_usd <= rows[i - 1].implied_value_usd), `Monotonic 1..${rows.length}`],
    [stepsOk, 'Steps valid · cent-exact sums'],
    [placebos === 4, `Placebos ${placebos}/4 rejected`],
  ];
  return { checks, passed: checks.filter(([ok]) => ok).length, digest, wlHit, placebos };
}
const AUDIT = verifyBoardIntegrity();
const AUDIT_OK = AUDIT.passed === AUDIT.checks.length;

// State & filtering.
const farmParams = () => Object.fromEntries(Object.keys(DP).map(k => [k, st[k]]));
const withEcon = p => rows.map(row => ({ row, econ: F.computeFarmEconomics(row, p) }));
const hasFilters = () => Object.keys(DEFAULTS).some(k => k !== 'sort' && st[k] !== DEFAULTS[k]);

// Deep links (#tab=…&lane=…&p=<slug> or ?slug=) seed the initial state.
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  for (const k of ['tab', 'q', 'lane', 'sector', 'chain', 'verdict', 'sort']) if (p.has(k)) st[k] = p.get(k);
  for (const k of ['inflow', 'odds']) st[k] = p.get(k) === '1';
  st.showEv = p.has('ev') ? p.get('ev') !== '0' : !hasFilters();
  st.selected = p.get('p') || new URLSearchParams(location.search).get('slug');
}

function setState(patch) {
  Object.assign(st, patch);
  render();
}

function filterAndSort(items) {
  const q = st.q.trim().toLowerCase();
  const key = ({ row: r, econ: e }) => (st.sort === 'hourly' ? -e.net_per_hr : r.rank);
  const keep = ({ row: r, econ: e }) => (st.lane === 'all' || (st.lane === 'wl') === isWl(r)) &&
    (st.sector === 'all' || r.sector === st.sector) && (st.chain === 'all' || e.chain === st.chain) &&
    (st.verdict === 'all' || e.verdict === st.verdict) && (!st.inflow || r.change_7d > 0) &&
    (!st.odds || r.hazard_2y >= 0.5) &&
    (!q || `${r.name} ${r.slug} ${cat(r)} ${SEC[r.sector] || ''} ${r.chains.join(' ')}`.toLowerCase().includes(q));
  return items.filter(keep).sort((a, b) => key(a) - key(b) || M.compareSlugs(a.row.slug, b.row.slug));
}

// CSV / JSON export of the filtered rows with live economics (Blob, no network).
function exportRows(kind) {
  const p = farmParams();
  const data = filterAndSort(withEcon(p)).map(({ row: r, econ: e }) => ({
    rank: r.rank, slug: r.slug, name: r.name, chain: e.chain,
    v_cond_usd: r.v_cond_usd, hazard_2y: r.hazard_2y, implied_value_usd: r.implied_value_usd,
    deposit_usd: e.deposit_usd, net_ev: e.net_ev, net_per_hr: e.net_per_hr, verdict: e.verdict,
  }));
  const cols = Object.keys(data[0] || { rank: 0 });
  const cell = v => {
    const s = typeof v === 'string' ? v.replace(/^[=+\-@\t\r]/, "'$&") : String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body = kind === 'json'
    ? JSON.stringify({ as_of: R.as_of, digest: AUDIT.digest, params: p, rows: data }, null, 2)
    : [cols.join(','), ...data.map(d => cols.map(c => cell(d[c])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: kind === 'json' ? 'application/json' : 'text/csv' }));
  a.download = `token-radar-${R.as_of}.${kind}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
}

// Charts: Huber peer fit, survival reliability, conformal range.
function renderPeerScatterSvg(h = 74) {
  const unit = (v, lo, hi) => max(0, min(1, log(max(1, v) / lo) / log(hi / lo)));
  const sx = v => f1(26 + unit(v, 5e6, 1.2e10) * 372);
  const sy = v => f1(h - 17 - unit(v, 4e5, 3e9) * (h - 24));
  const fit = (t, m = 1) => exp(VM.coef[0] + VM.coef[1] * log(t)) * m;
  const pt = (t, m) => `${sx(t)},${sy(fit(t, m))}`;
  const band = [pt(5e6, VA.bands.p75), pt(1.2e10, VA.bands.p75), pt(1.2e10, VA.bands.p25), pt(5e6, VA.bands.p25)];
  const peers = R.live.filter(p => p.peer_lane === 'clean peer')
    .map(p => dot(sx(p.tvl_usd), sy(p.mcap_usd), 2.3, NAVY, 0.6)).join('');
  const top10 = rows.slice(0, 10).map(r => {
    const [x, y] = [Number(sx(r.tvl_usd)), Number(sy(r.v_cond_usd))];
    return `<polygon points="${x},${y - 3.2} ${x + 3.2},${y} ${x},${y + 3.2} ${x - 3.2},${y}" fill="#964e08" opacity=".9"/>`;
  }).join('');
  const caption = `TVL ($5M→$12B) · ● ${C.live_clean_priced} live · ◆ Top-10 pre · Mcap ∝ TVL^${f2(VM.coef[1])}`;
  return svg(412, h, axes(26, 402, 6, h, 'Mcap') +
    `<polygon points="${band.join(' ')}" fill="${TEAL}" opacity=".14"/>${peers}${top10}` +
    line(sx(5e6), sy(fit(5e6)), sx(1.2e10), sy(fit(1.2e10)), TEAL, ' stroke-width="1.9"') +
    txt(214, h - 3, caption, '', 9.2));
}

function renderCalibrationSvg(h = 74) {
  const xy = b => [f1(26 + b.pred * 138), f1(h - 17 - b.actual * (h - 25))];
  const bins = OA.calibration_bins.map(xy);
  return svg(176, h, axes(26, 164, 8, h, 'Actual') + line(26, h - 17, 164, 8, '#9aa39e', ' stroke-dasharray="3.5 3"') +
    `<polyline fill="none" stroke="${TEAL}" stroke-width="2" points="${bins.map(b => b.join(',')).join(' ')}"/>` +
    bins.map(([x, y]) => dot(x, y, 3.3, TEAL)).join('') + txt(26, h - 3, '0%', ' text-anchor="start"', 8.5) +
    txt(95, h - 3, `Pred · ECE ${f1(OA.ece_10 * 100)}%`, '', 8.6) + txt(164, h - 3, '100%', ' text-anchor="end"', 8.5));
}

function renderPeerRangeSvg(r) {
  const ps = r.peers;
  const vs = [r.v_p10_usd, r.v_p90_usd, r.v_cond_usd, ...ps.map(q => q.mcap_usd)].filter(v => v > 0);
  const lo = min(...vs) * 0.8;
  const sx = v => f1(16 + (log(max(1, v) / lo) / max(0.1, log((max(...vs) * 1.25) / lo))) * 638);
  const rect = (a, b, h, y, op) => `<rect x="${sx(a)}" y="${y}" width="${f1(max(4, sx(b) - sx(a)))}" ` +
    `height="${h}" rx="3" fill="${TEAL}" opacity="${op}"/>`;
  const xc = sx(r.v_cond_usd);
  const top = ps.slice().sort((a, b) => b.mcap_usd - a.mcap_usd)[0];
  const outlier = top && top.mcap_usd > r.v_p75_usd * 2
    ? txt(654, 9, `Outlier ${top.name.split(' ')[0]} ${usd(top.mcap_usd)} (Huber damped)`, ' text-anchor="end"', 8.5)
    : '';
  return svg(670, 40, line(16, 20, 654, 20, '#c4bdb0', ' stroke-width="1.5"') +
    rect(r.v_p10_usd, r.v_p90_usd, 8, 16, 0.1) + rect(r.v_p25_usd, r.v_p75_usd, 12, 14, 0.2) +
    ps.map(q => dot(sx(q.mcap_usd), 20, 4, NAVY, 0.85)).join('') + line(xc, 12, xc, 29, TEAL, ' stroke-width="2.4"') +
    txt(xc, 38, `V_cond ${usd(r.v_cond_usd)}`, ` font-weight="700" fill="${TEAL}"`) + outlier +
    txt(16, 9, `Conformal P10 ${usd(r.v_p10_usd)} · P25–P75 ${usd(r.v_p25_usd)}–${usd(r.v_p75_usd)} · ` +
      `P90 ${usd(r.v_p90_usd)} · ● peers (log)`, ' text-anchor="start"', 8.6));
}

// Evidence deck.
function renderCoverEvidence(all) {
  const vc = { farm: 0, selective: 0, pass: 0 };
  all.forEach(x => vc[x.econ.verdict]++);
  const cov = VA.coverage;
  if (!st.showEv) {
    return div('proof between', span('', `<b>Model &amp; CV:</b> Huber ${C.live_clean_priced} peers ` +
      `(${f2(VA.rmse_10)}/${f2(VA.rmse_5)}, Exp-WF ${f2(VA.med_x_wf)}x vs ${f2(VA.starter_med_x_wf)}x · ` +
      `cov ${pct(cov.cov50)}/${pct(cov.cov80)}) · Logit Survival ${C.clean_training} ` +
      `(Brier ${f3(OA.brier_10)}, AUC ${f2(OA.auc_10)}, WF ${f3(OA.auc_wf)}, ECE ${f1(OA.ece_10 * 100)}%)`) +
      span('', `<b>${C.total}/${C.total} Ledger:</b> ${C.board} pre · ${C.live_total} live · ` +
      `${C.excluded_total} excl · ${vc.farm} Farm +EV @ ${usd(st.deposit_usd)}`));
  }
  const g = R.guarded_giants;
  const short = x => `${esc(x.name.replace(/ (International|Yield Layer|Curator|Asset Management)$/, ''))} ` +
    usd(x.tvl_usd, 1);
  const names = xs => xs.map(short).join(' · ');
  const rule = [...g.rule_excluded.slice(0, 2), g.rule_excluded.find(x => x.category !== 'CEX')].filter(Boolean);
  const lanes = [['s-pre', C.board, 'Pre'], ['s-live', C.live_total, 'Live'], ['s-rule', C.rule_excluded, 'Rule'],
    ['s-par', C.parent_held, 'Par']];
  const list = (c, xs) => div(c, xs.map(x => div('', x)).join(''));
  const card = (accent, title, stat, body, foot) => `<article class="card ${accent}">` +
    div('between', h3(title) + span('stat', stat)) + body + `<footer class="foot">${foot}</footer></article>`;
  const facts = list('facts', [
    `<b>Logit Survival</b> (τ=${OM.tau}d, hier-EB)`,
    '<b>No cure-cap inversion</b> (Curators/OCA fixed)',
    `<b>Legacy 7y discount</b> · ${R.model_meta.bootstrap_draws}x bootstrap P10–P90`,
  ]);
  const giants = list('giants', [
    `<b>Live off board:</b> ${names(g.live_token.slice(0, 3))}`,
    `<b>Rule-excluded:</b> ${names(rule)}`,
    `<b>Parent-linked ${g.parent_count} (${usd(g.parent_tvl_usd)}):</b> ${names(g.parent_held.slice(0, 2))}`,
  ]);
  const bar = '<div class="lbar" aria-hidden="true">' +
    lanes.map(([c, n]) => `<i class="${c}" style="width:${f2((n / C.total) * 100)}%"></i>`).join('') + '</div>' +
    div('lkey between', lanes.map(([c, n, l]) => span('', `<i class="ldot ${c}"></i>${n} ${l}`)).join(''));
  return '<section class="cards" aria-label="Model evidence">' +
    card('t', `Value Fit · ${C.live_clean_priced} Clean Peers`,
      `10-CV ${f2(VA.rmse_10)} · Exp-WF ${f2(VA.rmse_wf)} (${f2(VA.med_x_wf)}x)`,
      renderPeerScatterSvg(),
      `Beats starter (${f2(VA.starter_med_x_wf)}x Exp-WF) · OOF cov ${pct(cov.cov50)}/${pct(cov.cov80)} (P25/P10)`) +
    card('n', `2y Hazard · ${C.clean_training} Clean`,
      `Brier ${f3(OA.brier_10)} · AUC ${f2(OA.auc_10)} · WF ${f3(OA.auc_wf)} · ECE ${f1(OA.ece_10 * 100)}%`,
      div('split', div('', renderCalibrationSvg()) + facts),
      `Double-gate CV + Exp-WF · ${AUDIT.placebos}/4 placebos rejected · raw 7d audited (WF ↓)`) +
    card('k', `${C.total}/${C.total} Ledger &amp; Farm Yield`,
      `${vc.farm} Farm +EV · ${vc.selective} Sel @ ${usd(st.deposit_usd)}`, bar + giants,
      `${f1(st.airdrop_pct)}% drop · ${st.hurdle_apr}% T-bill (−${F.BASE_APY_PCT}% yield APY) · ` +
      `$${DP.min_hourly_usd}/h · post-TGE Step 5`) + '</section>';
}

// Ranked board.
function renderRadarTable(items) {
  if (!items.length) return div('panel empty', 'No protocols match these filters.');
  const maxIv = max(1, rows[0].implied_value_usd);
  const head = heads('Rank,Protocol & Rail,TVL,7d,Age,Cond. Mcap,2y Hazard,Implied Value,Net EV / hr,Verdict',
    i => i > 1);
  const meter = (c, w, label) => div(`meter ${c}`, `<span class="track ${c}" aria-hidden="true">` +
    `<i style="width:${w}"></i></span>${label}`);
  const body = items.map(({ row: r, econ: e }) => {
    const wl = isWl(r);
    const rail = `${cat(r)} · ${e.chain}${r.chains.length > 1 ? ` (+${r.chains.length - 1})` : ''} · ${e.cadence}`;
    const evTone = e.net_ev > 0 ? 'pos' : e.net_ev < 0 ? 'neg' : 'mut';
    return tr(td(`#${r.rank}${sub(`${r.rank_lo}–${r.rank_hi}`)}`, 'num') +
      td(div('proto', div('inline', btn('name', `data-slug="${esc(r.slug)}"`, esc(r.name)) +
        tag(wl ? 'WL' : 'EARLY', wl ? 'wl' : 'early')) + span('psub', esc(rail)))) +
      num(usd(r.tvl_usd)) + num(chg(r.change_7d), tone(r.change_7d)) + num(ageLabel(r.age_days), 'mut') +
      num(usd(r.v_cond_usd) + sub(`${usd(r.v_p25_usd)}–${usd(r.v_p75_usd)}`)) +
      td(meter('odds', pct(r.hazard_2y), span('num', pct(r.hazard_2y))) +
        sub(`now ${pct(r.f_now)}→${pct(r.f_2y)}`), 'r') +
      td(meter('ev', `${max(4, round((r.implied_value_usd / maxIv) * 100))}%`, span('amt', usd(r.implied_value_usd))),
        'r') +
      num(span(evTone, `${signed(e.net_ev)} (${signed(e.net_per_hr)}/h)`) +
        sub(`$${f2(e.direct_cost)} · ${e.active_min}m · ${e.hold_days}d`)) + td(tag(VRD[e.verdict], e.verdict), 'r'),
    ` class="row" data-slug="${esc(r.slug)}" data-selected="${st.selected === r.slug}"`);
  }).join('');
  return div('panel', div('wrap', `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`));
}

// Model & CV audit tab.
function renderAuditTab() {
  const cls = { KEPT: 'kept', CORE: 'kept', REJECTED: 'rejected', LEAK: 'rejected', AUDITED: 'audited' };
  const ladder = (title, csv, tests, cells) => div('card', h3(title) + table(heads(csv, i => i > 0 && i < 5),
    tests.map(t => tr(td(esc(t.term)) + cells(t).map(v => num(v)).join('') +
      td(tag(t.status, cls[t.status] || 'dropped')))).join('')));
  const cov = VA.coverage;
  const hc = R.hazard_curve;
  const raw = OA.tests.find(t => /raw 7d/.test(t.term));
  const curve = hc.map(c => tr(td(esc(c.category)) +
    c.points.map(p => num(pct(p.hazard_2y) + sub(`${pct(p.f_now)}→${pct(p.f_2y)}`))).join(''))).join('');
  const checks = AUDIT.checks.map(([ok, label]) => div(ok ? 'chk' : 'chk fail', `${ok ? '✓' : '✗'} ${esc(label)}`));
  return div('stack',
    div('card', h3(`Live Integrity Gate (${AUDIT.passed}/${AUDIT.checks.length})`) + div('checks', checks.join(''))) +
    div('grid2',
      ladder(`Valuation (${C.live_clean_priced} clean peers · Exp-WF n=${VA.n_wf_test})`,
        'Spec,10-CV,5-CV,Exp-WF,WF Med,Gate', VA.tests,
        t => [f3(t.rmse_10), f3(t.rmse_5), f3(t.rmse_wf), `${f2(t.med_x_wf)}x`]) +
      ladder(`Launch Odds (${C.clean_training} clean · penalized logit survival)`,
        'Spec,10-CV Brier,5-CV Brier,AUC,WF AUC,Gate', OA.tests,
        t => [t.brier_10.toFixed(4), t.brier_5.toFixed(4), f3(t.auc_10), f3(t.auc_wf)])) +
    div('card', h3(`Hazard Age Curve · median candidate ${usd(hc[0].tvl_usd)} TVL · H_2y (F now→+2y)`) +
      table(heads(`Category,${hc[0].points.map(p => ageLabel(p.age_days)).join(',')}`, i => i > 0), curve)) +
    div('proof', `<b>Split-conformal coverage:</b> nested OOF P25–P75 ${cov.hits50}/${cov.n} ` +
      `(${f1(cov.cov50 * 100)}%), P10–P90 ${cov.hits80}/${cov.n} (${f1(cov.cov80 * 100)}%) · <b>raw 7d:</b> ` +
      `WF AUC ${f3(OA.auc_wf)} → ${f3(raw.auc_wf)}, kept out`));
}

// Detail drawer.
function openProtocolDetail(slug) {
  const r = rows.find(x => x.slug === slug);
  if (!r) return;
  st.selected = slug;
  const p = farmParams();
  const { steps, economics: e } = F.buildFarmPlan(r, p);
  const wl = isWl(r);
  const cov = VA.coverage;
  const carry = e.base_apy_pct ? `${e.hurdle_apr}% T-bill − ${f1(e.base_apy_pct)}% base APY = ${f1(e.net_carry_apr)}%`
    : `${e.hurdle_apr}% T-bill, 0% base APY`;
  const plan = steps.map((s, i) => `<li>${span('snum', i + 1)}<div>` + div('shead between', span('', esc(s.title)) +
    span('inline', span('spil', `Cost: $${f2(s.cost_usd)} (${esc(s.cost_label)})`) + span('spil', esc(s.time_label)))) +
    div('sact', esc(s.action)) + '</div></li>').join('');
  const tiers = [500, 5000, 10000, 25000].map(size => {
    const t = F.computeFarmEconomics(r, { ...p, deposit_usd: size });
    return btn('tier', `data-size="${size}" data-active="${st.deposit_usd === size}"`,
      span('mut', `${usd(size)} · ${VRD[t.verdict]}`) +
      `<b class="${tone(t.net_ev)}">${signed(t.net_ev)} (${signed(t.net_per_hr)}/h)</b>`);
  }).join('');
  const badges = tag(`${wl ? 'WL' : 'Early'} #${r.rank} · P10–P90 #${r.rank_lo}–#${r.rank_hi} · ` +
    `${r.top10_pct}% Top-10`, wl ? 'wl' : 'early') + tag(VRD[e.verdict], e.verdict) +
    (e.l1_saving_usd > 0 ? tag(`Saves $${f2(e.l1_saving_usd)} vs Eth L1`, 'kept') : '');
  const valuation = kv([
    ['Cond. Mcap (V_cond)', `${usd(r.v_cond_usd)} on ${usd(r.tvl_fwd_usd)} carried TVL`],
    ['Conformal P25–P75', `${usd(r.v_p25_usd)}–${usd(r.v_p75_usd)}`],
    ['Conformal P10–P90', `${usd(r.v_p10_usd)}–${usd(r.v_p90_usd)}`],
    [`OOF Coverage (${pct(cov.cov50)} / ${pct(cov.cov80)})`, 'P25–P75 / P10–P90'],
    ['Survival F(now → +2y)', `${f1(r.f_now * 100)}% → ${f1(r.f_2y * 100)}%`],
    ['2y Hazard (H_2y)', `${f1(r.hazard_2y * 100)}% = Δ${f1((r.f_2y - r.f_now) * 100)} / ${f1((1 - r.f_now) * 100)}`],
    ['Implied (V_cond × H_2y)', usd(r.implied_value_usd), 'total'],
  ]);
  const waterfall = kv([
    [`Share (${f1(p.airdrop_pct)}% Pool)`, `${f3(e.pool_share_bps)} bps of ${usd(e.airdrop_pool_usd)}`],
    ['Gross Drop', signed(e.gross_ev)],
    ['Direct Cost', `-$${f2(e.direct_cost)} ($${f2(e.gas_cost)} gas + $${f2(e.friction_cost)} sprd)`],
    [`Net Carry (${carry})`, e.opp_cost > 0 ? `-$${f2(e.opp_cost)}` : '$0.00'],
    ['Break-Even Deposit', e.breakeven_deposit ? usd(e.breakeven_deposit) : `Diluted @ ${p.airdrop_pct}%`],
    ['Net EV &amp; Hourly', `${signed(e.net_ev)} (${signed(e.net_per_hr)}/hr · ${chg(e.roi_pct, 2)})`,
      e.net_ev < 0 ? 'total neg' : 'total'],
  ]);
  const stepNote = `Direct $${f2(sumBy(steps, 'cost_usd'))} exact · ${e.active_min}m`;
  const peerRows = r.peers.map(q => tr(td(esc(q.name)) + td(esc(cat(q)), 'mut') + num(usd(q.tvl_usd)) +
    num(usd(q.mcap_usd)) + num(`${f2(q.mcap_to_tvl)}x`))).join('');
  dlg.innerHTML = div('dbody', `<header class="dhead between"><div>${div('inline', badges)}` +
    `<h2 id="drawer-title">${esc(r.name)}</h2><p>${esc(cat(r))} (${SEC[r.sector] || 'DeFi'}) · ` +
    `${esc(r.chains.slice(0, 6).join(', '))} · listed ${r.listed_at || 'legacy'}</p></div>` +
    `${btn('close', 'data-act="close"', 'Close')}</header>` +
    div('grid2', div('box', h3('Valuation &amp; Logit Survival Hazard') + valuation +
      div('note', AUDIT_OK ? `✓ Live parity + digest ${AUDIT.digest} verified` : '✗ Drift detected')) +
      div('box', h3(`Farm Waterfall @ ${usd(e.deposit_usd)}`) + waterfall)) +
    div('', h3(`Conformal Range &amp; ${r.peers.length} Nearest Clean Live Peers`) +
      div('psvg', renderPeerRangeSvg(r)) +
      table(heads('Live Peer,Category,TVL,Live Mcap,Mcap/TVL', i => i > 1), peerRows)) +
    div('', div('between', h3(`5-Step Farm Plan (${esc(e.chain)} · ${e.chain_tier} · ${e.cadence})`) +
      span('note', stepNote)) +
      `<ol class="steps">${plan}</ol>`) +
    div('', h3('Deposit Sizing Sensitivity') + div('tiers', tiers)));
  if (!dlg.open) dlg.showModal();
}
dlg.addEventListener('close', () => setState({ selected: null }));

// Live peers & excluded audit tables.
function renderLiveTable() {
  const rowsHtml = R.live.map(p => tr(td(`<b>${esc(p.name)}</b>` + (p.symbol ? ` <span class="mut">${esc(p.symbol)}</span>` : '')) +
    td(esc(cat(p)), 'mut') + td(tag(p.peer_lane, p.peer_lane === 'clean peer' ? 'kept' : 'dropped')) +
    num(usd(p.tvl_usd)) + num(usd(p.mcap_usd)) + num(usd(p.fitted_mcap_usd)) + num(ageLabel(p.age_days), 'mut'))).join('');
  return div('panel', div('wrap', `<table><thead><tr>${heads('Protocol,Category,Peer Lane,TVL,Live Mcap,Model Fit,Age',
    i => i > 2)}</tr></thead><tbody>${rowsHtml}</tbody></table>`));
}

function renderExcludedTable() {
  const rowsHtml = R.excluded.map(e => tr(td(`<b>${esc(e.name)}</b>`) + td(esc(cat(e)), 'mut') +
    td(tag(e.lane === 'parent_held' ? 'Parent-linked' : 'Rule-excluded',
      e.lane === 'parent_held' ? 'audited' : 'dropped')) +
    num(usd(e.tvl_usd)) + td(esc(e.reason), 'mut'))).join('');
  return div('panel', div('wrap', `<table><thead><tr>${heads('Protocol,Category,Lane,TVL,Exclusion Reason',
    i => i === 3)}</tr></thead><tbody>${rowsHtml}</tbody></table>`));
}

// Page.
function render() {
  const tab = ['radar', 'live', 'excluded', 'evidence'].includes(st.tab) ? st.tab : 'radar';
  const all = withEcon(farmParams());
  const vis = filterAndSort(all);
  const act = document.activeElement;
  const caret = act?.dataset?.f === 'q' ? act.selectionStart : null;
  const select = (label, k, opts) => `<select data-f="${k}" aria-label="${label}">` + opts.map(([v, t]) =>
    `<option value="${esc(v)}"${v === st[k] ? ' selected' : ''}>${esc(t)}</option>`).join('') + '</select>';
  const range = (label, k, lo, hi, step, out) => `<label>${label}<input type="range" data-num="${k}" min="${lo}" ` +
    `max="${hi}" step="${step}" value="${st[k]}"><output>${out}</output></label>`;
  const tabs = [['radar', `Pre-Token (${C.board})`], ['live', `Live Peers (${C.live_total})`],
    ['excluded', `Excluded (${C.excluded_total})`], ['evidence', 'Model &amp; CV Audit']]
    .map(([id, l]) => btn('', `role="tab" data-tab="${id}" aria-selected="${tab === id}"`, l)).join('');
  const sizing = div('sizing inline', span('slabel', 'Farm Sizing') +
    range('Deposit', 'deposit_usd', 250, 25000, 250, usd(st.deposit_usd)) +
    range('Airdrop', 'airdrop_pct', 2, 15, 0.5, `${f1(st.airdrop_pct)}%`) +
    range('T-bill', 'hurdle_apr', 0, 8, 0.5, `${f1(st.hurdle_apr)}%`));
  const chips = [['farm', '+EV Farm', st.verdict === 'farm'], ['early', 'Early &lt;$50M', st.lane === 'early'],
    ['inflow', '7d Inflow &gt;0%', st.inflow], ['odds', '2y Odds &gt;=50%', st.odds]]
    .map(([id, l, on]) => btn('chip', `data-chip="${id}" aria-pressed="${on}"`, l)).join('');
  const filters = div('filters inline', `<input type="search" data-f="q" placeholder="Search protocol..." ` +
    `value="${esc(st.q)}" aria-label="Search">` +
    select('Lane', 'lane', [['all', `All lanes (${C.board})`], ['wl', `Watchlist >=$50M (${C.watchlist})`],
      ['early', `Early <$50M (${C.early})`]]) +
    select('Sector', 'sector', [['all', 'All sectors'], ...Object.entries(SEC)]) +
    select('Chain', 'chain', [['all', `All chains (${R.chain_counts.length})`],
      ...R.chain_counts.map(([c, n]) => [c, `${c} (${n})`])]) +
    select('Verdict', 'verdict', [['all', 'All verdicts'], ...Object.entries(VRD)]) + chips +
    (hasFilters() ? btn('reset', 'data-act="reset"', 'Reset') : '') +
    span('count', `Showing ${vis.length} of ${C.board}`));
  const pill = `<i></i>${AUDIT.passed}/${AUDIT.checks.length} live checks · ${AUDIT.wlHit}/${C.watchlist} WL · ` +
    `digest ${AUDIT.digest} · ${AUDIT.placebos}/4 placebos rejected`;
  const actions = div('inline', btn('subtle', 'data-act="toggleEv"', st.showEv ? 'Hide Evidence' : 'Show Evidence') +
    btn('subtle', 'data-export="csv"', 'CSV') + btn('subtle', 'data-export="json"', 'JSON'));
  app.innerHTML = div('shell', '<header class="top between">' +
    div('inline', '<i class="logo"></i>' + span('brand', 'Token Launch Radar') + span('ver', R.model_meta.version)) +
    div('meta inline', `Snapshot ${R.as_of} · DefiLlama ${C.total} protocols · ` +
      btn(AUDIT_OK ? 'pill' : 'pill warn', 'data-tab="evidence"', pill)) + '</header>' +
    `<section class="hero between"><div><h1>Pre-token launch radar — ${C.board} protocols ranked by ` +
    `peer-calibrated expected value</h1><p>No DefiLlama token (${C.watchlist} watchlist + ${C.early} early ` +
    `&lt;$50M) · V_cond (Huber, ${VA.carry}w rel-7d carry) × H_2y (logit survival)</p></div>` +
    `${tab === 'radar' ? actions : ''}</section>` + (tab === 'radar' ? renderCoverEvidence(all) : '') +
    `<nav class="between"><div class="tabs" role="tablist">${tabs}</div>${tab === 'radar' ? sizing : ''}</nav>` +
    (tab === 'radar' ? filters + renderRadarTable(vis)
      : tab === 'live' ? renderLiveTable()
        : tab === 'excluded' ? renderExcludedTable() : renderAuditTab()));
  app.appendChild(dlg);
  app.setAttribute('aria-busy', 'false');
  const input = caret != null && app.querySelector('[data-f="q"]');
  if (input) {
    input.focus();
    input.setSelectionRange(caret, caret);
  }
  if (st.selected && !dlg.open) openProtocolDetail(st.selected);
}

// Events.
app.addEventListener('click', ev => {
  const t = ev.target.closest('[data-tab],[data-act],[data-chip],[data-slug],[data-size],[data-export]');
  const ds = t ? t.dataset : {};
  if (ds.export) exportRows(ds.export);
  else if (ds.tab) setState({ tab: ds.tab });
  else if (ds.act === 'reset') setState(DEFAULTS);
  else if (ds.act === 'toggleEv') setState({ showEv: !st.showEv });
  else if (ds.act) dlg.close();
  else if (ds.size) {
    setState({ deposit_usd: Number(ds.size) });
    openProtocolDetail(st.selected);
  } else if (ds.slug) openProtocolDetail(ds.slug);
  else if (ds.chip === 'farm') {
    setState(st.verdict === 'farm' ? { verdict: 'all' } : { verdict: 'farm', sort: 'hourly' });
  } else if (ds.chip === 'early') setState({ lane: st.lane === 'early' ? 'all' : 'early' });
  else if (ds.chip) setState({ [ds.chip]: !st[ds.chip] });
});
app.addEventListener('input', ev => {
  const ds = ev.target.dataset;
  if (ds.f === 'q') setState({ q: ev.target.value });
  else if (ds.num) setState({ [ds.num]: Number(ev.target.value) });
});
app.addEventListener('change', ev => {
  const k = ev.target.dataset.f;
  if (k && k !== 'q') setState({ [k]: ev.target.value });
});

window.addEventListener('hashchange', () => {
  readHash();
  render();
});
readHash();
render();
