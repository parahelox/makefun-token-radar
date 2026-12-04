// Build pipeline and gate validator for Token Launch Radar (Node 22, standard library only).
// Runs the exact dashboard/model.js and dashboard/farm.js modules so board.json and browser UI never drift.

import { createRequire } from 'node:module';
import { computeRankStability, evaluateOddsCV, evaluateValuationCV } from './cv.ts';

const require = createRequire(import.meta.url);
export const model = require('../dashboard/model.js');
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

export function buildRadar(snapshot: Snapshot) {
  const lanes = model.classifyUniverse(snapshot);
  const valModel = model.fitHuberValuation(lanes.live_priced, snapshot.as_of);
  const valAudit = evaluateValuationCV(lanes.live_priced, snapshot.as_of);
  const oddsModel = model.fitTokenOdds(lanes.clean_all, snapshot.as_of);
  const oddsAudit = evaluateOddsCV(lanes.clean_all, snapshot.as_of);

  const wlSet = new Set(snapshot.watchlist);
  const candidates: SnapshotProtocol[] = [...lanes.watchlist, ...lanes.early];
  const stab = computeRankStability(candidates, valAudit.fold_models, oddsAudit.fold_models, valAudit.bands);
  const scored = candidates.map((p) => ({
    p,
    age: model.ageDays(snapshot.as_of, p.listed_at),
    wl: wlSet.has(p.slug),
    sector: model.sectorOf(p.category),
    sc: model.scoreProtocol(p, valModel, oddsModel, valAudit.bands),
    rank_lo: stab.mins[p.slug],
    rank_hi: stab.maxs[p.slug],
    peers: model.nearestPricedPeers(p, lanes.live_priced, 4),
  }));

  scored.sort((a, b) => b.sc.implied_value_usd - a.sc.implied_value_usd || model.cmpSlug(a.p.slug, b.p.slug));

  const board: Record<string, unknown>[] = [];
  const radarRows: Record<string, unknown>[] = [];
  for (let i = 0; i < scored.length; i++) {
    const it = scored[i]!, p = it.p, sc = it.sc;
    const rowBase = {
      rank: i + 1, rank_lo: it.rank_lo, rank_hi: it.rank_hi,
      slug: p.slug, name: p.name, category: p.category, sector: it.sector,
      chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at,
      age_days: it.age, watchlist: it.wl,
      v_cond_usd: sc.v_cond_usd, v_p25_usd: sc.v_p25_usd, v_p75_usd: sc.v_p75_usd,
      f_now: sc.f_now, f_2y: sc.f_2y, hazard_2y: sc.hazard_2y, implied_value_usd: sc.implied_value_usd,
      peers: it.peers,
    };
    const plan = farm.buildFarmSteps(rowBase, farm.DEFAULT_PARAMS);
    const econ = plan.economics;
    board.push({
      rank: rowBase.rank, rank_lo: it.rank_lo, rank_hi: it.rank_hi, slug: p.slug, name: p.name, category: p.category, sector: it.sector,
      chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
      listed_at: p.listed_at, gecko_id: p.gecko_id, symbol: p.symbol,
      token_status: 'pre-token', lane: it.wl ? 'watchlist' : 'early', age_days: it.age,
      v_cond_usd: sc.v_cond_usd, v_p25_usd: sc.v_p25_usd, v_p75_usd: sc.v_p75_usd,
      hazard_2y: sc.hazard_2y, implied_value_usd: sc.implied_value_usd,
      net_farm_ev_usd: econ.net_ev, farm_verdict: econ.verdict, farm_steps: plan.strings,
    });
    radarRows.push(rowBase);
  }

  const liveAll = [...lanes.live_priced, ...lanes.live_unpriced].map((p: SnapshotProtocol) => ({
    slug: p.slug, name: p.name, category: p.category, sector: model.sectorOf(p.category),
    chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
    symbol: p.symbol, listed_at: p.listed_at, age_days: model.ageDays(snapshot.as_of, p.listed_at),
    fitted_mcap_usd: p.mcap_usd !== null && p.mcap_usd > 0 ? Math.round(Math.exp(model.predictValLog(p, valModel))) : null,
  })).sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || model.cmpSlug(a.slug, b.slug));

  const excludedAll = [...lanes.inferred_parent, ...lanes.excluded].map((e: { p: SnapshotProtocol; reason: string }) => ({
    slug: e.p.slug, name: e.p.name, category: e.p.category, chains: e.p.chains,
    tvl_usd: e.p.tvl_usd, change_7d: e.p.change_7d, listed_at: e.p.listed_at,
    reason: e.reason, inferred_parent: e.p.tvl_usd >= snapshot.floor_usd && !model.exclusionReason(e.p),
  })).sort((a, b) => Number(b.inferred_parent) - Number(a.inferred_parent) || b.tvl_usd - a.tvl_usd || model.cmpSlug(a.slug, b.slug));

  const oddsCompact = {
    cols: oddsModel.cols,
    beta: oddsModel.beta,
    mu: oddsModel.mu,
    sd: oddsModel.sd,
    stats: {
      asOf: oddsModel.stats.asOf, medAge: oddsModel.stats.medAge,
      globalRate: oddsModel.stats.globalRate, globalLogit: oddsModel.stats.globalLogit,
      catMap: oddsModel.stats.catMap,
    },
    n_clean: oddsModel.n_clean,
  };

  const radar = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
    model_meta: model.MODEL_META,
    counts: {
      total: snapshot.protocols.length, watchlist: lanes.watchlist.length, early: lanes.early.length,
      board: board.length, live_priced: lanes.live_priced.length, live_unpriced: lanes.live_unpriced.length,
      live_total: liveAll.length, inferred_parent: lanes.inferred_parent.length,
      excluded_rules: lanes.excluded.length, excluded_total: excludedAll.length,
    },
    watchlist_slugs: snapshot.watchlist,
    val_model: valModel,
    val_audit: { ...valAudit, fold_models: undefined },
    odds_model: oddsCompact,
    odds_audit: { ...oddsAudit, fold_models: undefined },
    rows: radarRows, live: liveAll, excluded: excludedAll,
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
  }
  if (board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all implied values identical';
  for (const w of snapshot.watchlist) if (!seen.has(w)) return `missing watchlist slug ${w}`;
  return null;
}
