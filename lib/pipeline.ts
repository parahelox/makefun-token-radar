// Thin serializer and gate validator for Token Launch Radar (Node 22, standard library only).
// dashboard/model.js (engine), dashboard/audit.js (CV / walk-forward / placebo / bootstrap audit) and
// dashboard/farm.js (farm economics) are the single shared source of truth: Node requires the exact files the page
// ships, so board.json, data.js and the live in-browser re-score and audit checks cannot drift.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const model = require('../dashboard/model.js');
export const audit = require('../dashboard/audit.js');
export const farm = require('../dashboard/farm.js');

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Record<string, unknown>;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('snapshot.json must be an object');
  if (typeof raw.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.as_of)) throw new Error('invalid as_of');
  if (typeof raw.floor_usd !== 'number' || !Number.isSafeInteger(raw.floor_usd) || raw.floor_usd <= 0) throw new Error('invalid floor_usd');
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) throw new Error('missing protocols or watchlist');
  return {
    as_of: raw.as_of,
    source: String(raw.source ?? ''),
    floor_usd: raw.floor_usd,
    watchlist: raw.watchlist.map(String),
    protocols: (raw.protocols as Record<string, unknown>[]).map((p) => ({
      slug: String(p.slug),
      name: String(p.name),
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: Number(p.tvl_usd),
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    })),
  };
}

type Lane = { p: SnapshotProtocol; reason: string };
type Ctx = { asOf: string; legacyAge: number };

// Pipeline-only packaging (the page reads these from data.js and never recomputes them).
// Median-TVL candidate re-aged for the 3 most common candidate categories.
function hazardAgeCurve(cands: SnapshotProtocol[], om: unknown, ctx: Ctx) {
  const counts: Record<string, number> = {};
  cands.forEach((p) => (counts[p.category || 'Other'] = (counts[p.category || 'Other'] || 0) + 1));
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1] || model.compareSlugs(a[0], b[0])).slice(0, 3);
  const tvl = model.asc(cands.map((p) => p.tvl_usd))[cands.length >> 1];
  return top.map(([category]) => ({ category, tvl_usd: tvl, points: [30, 180, 365, 730, 1460].map((age) => {
    const listed = new Date(Date.parse(ctx.asOf) - age * 864e5).toISOString().slice(0, 10);
    const h = model.launchHazard({ slug: 'probe', category, chains: [], tvl_usd: tvl, listed_at: listed }, om, ctx);
    return { age_days: age, f_now: model.round4(h.f_now), f_2y: model.round4(h.f_2y), hazard_2y: model.round4(h.hazard) };
  }) }));
}

// Highest-TVL protocols kept off the board, per lane.
function summarizeGuardedGiants(lanes: Record<string, any[]>, count = 5) {
  const top = (xs: { p: SnapshotProtocol }[]) => xs.slice()
    .sort((a, b) => b.p.tvl_usd - a.p.tvl_usd || model.compareSlugs(a.p.slug, b.p.slug))
    .slice(0, count).map(({ p }) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd }));
  const live: SnapshotProtocol[] = [...lanes.peers!, ...lanes.live_excluded_priced!, ...lanes.live_unpriced!];
  return {
    live_token: top(live.map((p) => ({ p }))),
    rule_excluded: top(lanes.rule_excluded!), parent_held: top(lanes.parent_held!),
    parent_count: lanes.parent_held!.length, parent_tvl_usd: model.sum(lanes.parent_held!, (e: Lane) => e.p.tvl_usd),
  };
}

export function buildRadar(snapshot: Snapshot) {
  const ctx = model.modelContext(snapshot);
  const lanes = model.classifyUniverse(snapshot);
  const valAudit = audit.evaluateValuation(lanes.peers, lanes.live_excluded_priced, ctx);
  const valModel = model.fitValuation(lanes.peers, valAudit.spec, ctx);
  const oddsAudit = audit.evaluateLaunchOdds(lanes.clean, ctx);
  const oddsModel = model.fitLaunchModel(lanes.clean, model.LAUNCH_FEATURES, ctx);

  const onWatchlist = new Set(snapshot.watchlist);
  const candidates: SnapshotProtocol[] = [...lanes.watchlist, ...lanes.early];
  const stability = audit.computeBootstrapRanks(candidates, lanes.peers, lanes.clean, valAudit.spec, valAudit.bands, ctx);
  const scored = candidates
    .map((p) => ({ p, score: model.scoreProtocol(p, valModel, oddsModel, valAudit.bands, ctx) }))
    .sort((a, b) => b.score.implied_value_usd - a.score.implied_value_usd || model.compareSlugs(a.p.slug, b.p.slug));

  const board: Record<string, unknown>[] = [];
  const rows: Record<string, unknown>[] = [];
  scored.forEach(({ p, score }, i) => {
    const row = {
      rank: i + 1, ...stability[p.slug], slug: p.slug, name: p.name, category: p.category, sector: model.sectorOf(p.category),
      chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at, age_days: model.ageDays(snapshot.as_of, p.listed_at),
      lane: onWatchlist.has(p.slug) ? 'watchlist' : 'early', token_status: 'pre-token', ...score,
    };
    const plan = farm.buildFarmPlan(row, farm.DEFAULT_PARAMS);
    const econ = plan.economics;
    board.push({
      ...row, farm_chain: econ.chain, farm_cadence: econ.cadence, farm_direct_cost_usd: econ.direct_cost, farm_active_min: econ.active_min,
      net_farm_ev_usd: econ.net_ev, farm_net_per_hr: econ.net_per_hr, farm_verdict: econ.verdict, farm_steps: plan.strings,
    });
    rows.push({ ...row, peers: audit.nearestCleanPeers(p, lanes.peers, 4), economics: econ, steps: plan.steps });
  });

  const live = [...lanes.peers, ...lanes.live_excluded_priced, ...lanes.live_unpriced].map((p: SnapshotProtocol) => ({
    slug: p.slug, name: p.name, category: p.category, sector: model.sectorOf(p.category), chains: p.chains, tvl_usd: p.tvl_usd,
    change_7d: p.change_7d, mcap_usd: p.mcap_usd, symbol: p.symbol, listed_at: p.listed_at, age_days: model.ageDays(snapshot.as_of, p.listed_at),
    peer_lane: model.exclusionReason(p) ?? (p.mcap_usd !== null && p.mcap_usd > 0 ? 'clean peer' : 'unpriced'),
    fitted_mcap_usd: p.mcap_usd !== null && p.mcap_usd > 0 ? Math.round(Math.exp(model.predictLogValue(p, valModel, ctx))) : null,
  })).sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || model.compareSlugs(a.slug, b.slug));

  const excluded = [
    ...lanes.parent_held.map((e: Lane) => ({ ...e, lane: 'parent_held' })),
    ...lanes.rule_excluded.map((e: Lane) => ({ ...e, lane: 'rule' })),
  ].map((e) => ({
    slug: e.p.slug, name: e.p.name, category: e.p.category, chains: e.p.chains, tvl_usd: e.p.tvl_usd,
    change_7d: e.p.change_7d, listed_at: e.p.listed_at, lane: e.lane, reason: e.reason,
  })).sort((a, b) => Number(b.lane === 'parent_held') - Number(a.lane === 'parent_held') || b.tvl_usd - a.tvl_usd || model.compareSlugs(a.slug, b.slug));

  const verdicts = { farm: 0, selective: 0, pass: 0 } as Record<string, number>;
  for (const r of board) verdicts[String(r.farm_verdict)] = (verdicts[String(r.farm_verdict)] ?? 0) + 1;

  const radar = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, model_meta: model.MODEL_META, farm_defaults: farm.DEFAULT_PARAMS,
    counts: {
      total: snapshot.protocols.length, board: board.length, watchlist: lanes.watchlist.length, early: lanes.early.length,
      live_total: live.length, live_clean_priced: lanes.peers.length, live_excluded_priced: lanes.live_excluded_priced.length,
      live_unpriced: lanes.live_unpriced.length, excluded_total: excluded.length, rule_excluded: lanes.rule_excluded.length,
      parent_held: lanes.parent_held.length, clean_training: lanes.clean.length, verdicts,
    },
    watchlist_slugs: snapshot.watchlist,
    chain_counts: Object.entries(board.reduce((m: Record<string, number>, r) => {
      m[String(r.farm_chain)] = (m[String(r.farm_chain)] ?? 0) + 1;
      return m;
    }, {})).sort((a, b) => b[1] - a[1] || model.compareSlugs(a[0], b[0])),
    val_model: valModel, val_audit: valAudit,
    odds_model: oddsModel, odds_audit: oddsAudit,
    hazard_curve: hazardAgeCurve(candidates, oddsModel, ctx),
    guarded_giants: summarizeGuardedGiants(lanes, 5),
    integrity: {
      row_count: board.length,
      board_digest: model.boardDigest(board),
      implied_sum_usd: board.reduce((acc, r) => acc + Number(r.implied_value_usd), 0),
    },
    rows, live, excluded,
  };
  return { board, radar };
}

export function boardIssue(board: Record<string, unknown>[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board size ${board.length} outside 100..4000`;
  const seen = new Set<string>();
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    const slug = String(r.slug);
    if (seen.has(slug)) return `duplicate slug ${slug}`;
    seen.add(slug);
    if (r.rank !== i + 1) return `bad rank at ${i}`;
    const v = Number(r.implied_value_usd);
    if (i > 0 && v > Number(board[i - 1]!.implied_value_usd)) return `unsorted implied_value at ${i}`;
    if (!Number.isSafeInteger(v) || v <= 0 || v > 1e14) return `bad implied_value on ${slug}`;
    const steps = r.farm_steps as string[];
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) return `bad farm_steps count on ${slug}`;
    for (const s of steps) {
      const len = s.trim().length;
      if (len < 20 || len > 600) return `bad step length ${len} on ${slug}`;
    }
    if (typeof r.farm_direct_cost_usd !== 'number' || typeof r.farm_active_min !== 'number') return `missing farm economics on ${slug}`;
  }
  if (board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all implied values identical';
  for (const w of snapshot.watchlist) if (!seen.has(w)) return `missing watchlist slug ${w}`;
  return null;
}
