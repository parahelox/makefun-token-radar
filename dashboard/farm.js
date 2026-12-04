// Token Launch Radar — lowest-gas rail routing, 30-category farm playbooks & net-of-cost EV.
(function (root) {
  'use strict';

  const DEFAULT_PARAMS = { deposit_usd: 2500, airdrop_pct: 8.0, hurdle_apr: 0.0 };
  const CHAIN_TIERS = { alt_l1_fast: [0, 'Fast Alt-L1', 0.2, 0.08, 0.15, 18], l2_rollup: [1, 'L2 Rollup', 0.65, 0.25, 0.5, 15], bitcoin_l1: [2, 'Bitcoin L1', 8.5, 2.5, 6, 30], ethereum_l1: [3, 'Ethereum L1', 14, 4.5, 9, 25] };
  const L2_SET = new Set('Base,Arbitrum,Optimism,zkSync Era,Ink,Scroll,Linea,Mantle,Blast,Unichain,Katana,Polygon,Corn,Plume Mainnet,Mezo,BSquared,Robinhood Chain'.split(','));
  const PLAYBOOKS = [
    [/risk curator/, 'Deposit {D} USDC in a flagship {N} vault on {C}{X}; hold shares.', 'Check utilization weekly; split across 2 {C} markets.', '~13% of risk curators launch tokens; verify points first.'],
    [/capital allocator/, 'Deposit {D} in {N}\'s core vault on {C}{X}.', 'Rotate 10% across {N} vaults weekly to span epochs.', 'Check {N} withdrawal queues before locking.'],
    [/dex|liquidity manager/, 'Seed {D} in a liquid stable/major LP on {N} ({C}){X}.', 'Run one $50-$100 swap weekly; re-center LP.', 'Weigh swap APR vs IL; prefer correlated pairs.'],
    [/lending|uncollateralized/, 'Supply {D} USDC/major on {N} ({C}){X}; borrow 25% LTV.', 'Keep health factor >2.2; roll a small borrow weekly.', 'Cap LTV <35% so a 30% wick avoids liquidation.'],
    [/cdp|collateral/, 'Deposit {D} in a {N} vault on {C}{X}; mint <=35% LTV.', 'Check collateral ratio and stability fee weekly.', 'Verify peg depth and redemption rules on {N}.'],
    [/deriv|perp|interest rate/, 'Deposit {D} USDC margin on {N} ({C}); open hedged <2x.', 'Post 2-3 maker limit orders weekly for organic OI.', 'Cap fee burn <0.35% of margin; watch funding.'],
    [/basis/, 'Mint/stake {D} of {N}\'s basis-yield asset on {C}{X}.', 'Confirm positive funding; log weekly points.', 'Negative funding compresses yield; exit if backing slips.'],
    [/rwa/, 'Complete KYC and mint/hold {D} of {N} RWA on {C}{X}.', 'Hold RWA in self-custody across monthly epochs.', 'Verify jurisdiction, KYC, and redemption windows.'],
    [/stable/, 'Mint/swap {D} of {N}\'s stable on {C}{X}; stake in savings.', 'Confirm peg depth; run one stake update weekly.', 'Monitor collateral backing and liquidity on {C}.'],
    [/restak|staking pool/, 'Stake {D} native asset via {N} on {C}; keep receipt.', 'Check validator uptime and points weekly.', 'Factor 7-21d unbonding cooldowns into planning.'],
    [/btc/, 'Deposit {D} BTC collateral in {N} on {C}; deploy receipt.', 'Verify proof-of-reserve; touch pool every 10-14d.', 'BTC bridges add signer risk; cap size.'],
    [/prediction/, 'Fund {D} USDC on {N} ({C}); quote 3 balanced markets.', 'Settle matured markets; post 2-3 limits weekly.', 'Skip wide-spread binary markets with -EV variance.'],
    [/chain/, 'Bridge {D} onto {N} ({C}) via canonical bridge to core pool.', 'Run 2-3 native txs across distinct contracts weekly.', 'Keep native gas on {N} to exit post-snapshot.'],
    [/payment|card/, 'Fund {D} into {N} on {C} and open a verified payment rail.', 'Route 1-2 routine transfers weekly (no loops).', 'Payment rails rarely drop tokens; size lightly.'],
    [/insurance/, 'Supply {D} underwriting liquidity or cover on {N} ({C}).', 'Review claim ratios and renew coverage cleanly.', 'Underwriting pools carry tail exploit risk.'],
    [/governance|index|cedefi/, 'Allocate {D} into {N}\'s core vault on {C}{X}; register.', 'Join weekly epoch votes, locks, or restake cycles.', 'Match lockup cliffs on {N} to your {H}d horizon.']
  ];
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v), r2 = (v) => Math.round(v * 100) / 100, f2 = (v) => v.toFixed(2);
  const tierFor = (ch) => (ch === 'Ethereum' ? 'ethereum_l1' : ch === 'Bitcoin' ? 'bitcoin_l1' : L2_SET.has(ch) ? 'l2_rollup' : 'alt_l1_fast');
  const holdWindowDays = (age) => (age == null ? 30 : age < 180 ? 60 : age < 540 ? 45 : 30);
  const momentumFlag = (g7) => (g7 == null ? 'stable' : g7 >= 5 ? 'inflow' : g7 <= -10 ? 'outflow' : 'stable');

  function chainProfile(chains) {
    let best = chains?.[0] || 'primary chain', bt = chains?.length ? tierFor(best) : 'alt_l1_fast';
    for (let i = 1; chains && i < chains.length; i++) { const t = tierFor(chains[i]); if (CHAIN_TIERS[t][0] < CHAIN_TIERS[bt][0]) { best = chains[i]; bt = t; } }
    const secondary = chains?.length >= 3 ? chains.find((c) => c !== best && tierFor(c) !== 'ethereum_l1') || null : null;
    const [, tier_label, setup_gas, weekly_gas, exit_gas, slip_bps] = CHAIN_TIERS[bt];
    return { chain: best, tier: bt, tier_label, secondary, saved_l1: !!(chains?.[0] === 'Ethereum' && best !== 'Ethereum'), setup_gas, weekly_gas, exit_gas, slip_bps };
  }

  function computeFarmEconomics(row, p = DEFAULT_PARAMS) {
    const dep = Math.max(50, Number(p.deposit_usd) || 2500), drop = clamp(Number(p.airdrop_pct) || 8, 0.5, 25), drag = clamp(Number(p.hurdle_apr ?? 0), 0, 25);
    const cp = chainProfile(row.chains), hold = holdWindowDays(row.age_days), wks = Math.max(2, Math.ceil(hold / 7));
    const fwdTvl = Math.max(1e5, row.tvl_usd * (1 + clamp(row.change_7d ?? 0, -25, 40) / 200));
    const share = dep / (fwdTvl + dep), pool = row.implied_value_usd * drop / 100, gross = pool * share, c = (row.category || '').toLowerCase();
    const bps = cp.slip_bps + (/perp|deriv|leverag/.test(c) ? 20 : /dex|liquidity|predict/.test(c) ? 15 : 0);
    const slip = dep * bps / 1e4, gas = cp.setup_gas + cp.weekly_gas * wks + cp.exit_gas, direct = gas + slip;
    const opp = dep * drag / 100 * hold / 365, total = direct + opp, net = gross - total;
    const rate = pool / fwdTvl - bps / 1e4 - drag / 100 * hold / 365, mom = momentumFlag(row.change_7d);
    const verdict = net > 0 && row.hazard_2y >= 0.28 && mom !== 'outflow' ? 'farm' : gross > direct * 0.75 && row.hazard_2y >= 0.2 ? 'selective' : 'pass';
    return { deposit_usd: dep, hold_days: hold, weeks: wks, active_hrs: r2((35 + wks * 10) / 60), chain: cp.chain, chain_tier: cp.tier_label, saved_l1: cp.saved_l1, fwd_tvl_usd: Math.round(fwdTvl), pool_share_bps: r2(share * 1e4), gross_ev: r2(gross), gas_cost: r2(gas), friction_cost: r2(slip), direct_cost: r2(direct), opp_cost: r2(opp), total_cost: r2(total), net_ev: r2(net), roi_pct: r2(net / dep * 100), breakeven_deposit: rate > 1e-6 ? Math.ceil(gas / rate) : null, momentum: mom, verdict };
  }

  function categoryPlaybook(row, dep, ch, sec) {
    const c = (row.category || '').toLowerCase(), hold = holdWindowDays(row.age_days), x = sec ? ` (split 20% to ${sec} for multichain)` : '';
    const hit = PLAYBOOKS.find((pb) => pb[0].test(c)) || [0, `Deposit {D} into {N}'s core ${row.category || 'DeFi'} strategy on {C}{X}; hold receipt.`, 'Verify compounding weekly on {N}.', 'Audit permissions; avoid leverage loops.'];
    const sub = (s) => s.replace(/\{([DNCXH])\}/g, (_, k) => ({ D: dep, N: row.name, C: ch, X: x, H: hold }[k]));
    return { entry: sub(hit[1]), weekly: sub(hit[2]), risk: sub(hit[3]) };
  }

  const stepToString = (st) => { const s = `${st.action} Cost: ${st.cost}. Time: ${st.time}.`; return s.length > 600 ? s.slice(0, 596) + '...' : s.length < 20 ? s + ' Verify on-chain.' : s; };

  function buildFarmSteps(row, rawP = DEFAULT_PARAMS) {
    const e = computeFarmEconomics(row, rawP), cp = chainProfile(row.chains), dep = `$${Math.round(e.deposit_usd).toLocaleString('en-US')}`;
    const pb = categoryPlaybook(row, dep, cp.chain, cp.secondary), rail = cp.saved_l1 ? ' (off Eth L1)' : '', drag = rawP.hurdle_apr ?? 0;
    const s1 = e.momentum === 'outflow' ? ['Outflow risk gate', `7d TVL fell ${Math.abs(row.change_7d).toFixed(1)}% on ${row.name}: probe 50% on ${cp.chain}${rail}; check peg/contract health before ${dep}.`, '$0 audit', '10m']
      : e.momentum === 'inflow' ? ['Momentum & dilution', `7d TVL rose +${row.change_7d.toFixed(1)}% on ${row.name}: fund isolated wallet on ${cp.chain}${rail} early before dilution trims ${e.pool_share_bps.toFixed(3)} bps share.`, `$${f2(cp.setup_gas)} gas`, '8m']
      : ['Isolated wallet & rail', `Fund isolated wallet on ${cp.chain} (${cp.tier_label})${rail} with ${dep} + $${Math.max(4, Math.ceil(e.gas_cost * 1.5))} native gas.`, `$${f2(cp.setup_gas)} gas`, '8m'];
    const steps = [s1, [`Core ${row.category || 'DeFi'} position`, pb.entry, `${dep} + ~$${f2(cp.setup_gas)} gas & $${f2(e.friction_cost)} slip`, '15m'], ['Recurring cadence', pb.weekly, `~$${f2(cp.weekly_gas)}/wk (~$${f2(cp.weekly_gas * e.weeks)}/${e.weeks}w)`, '10m/wk'], ['Snapshot hold & risk', `Hold ${e.hold_days}d across snapshots. ${pb.risk}`, drag > 0 ? `$${f2(e.opp_cost)} drag @ ${drag}%` : '$0 net drag (base APY)', `${e.hold_days}d`], ['Claim hygiene & unwind', `Verify ${row.name} docs, claim via official URLs, revoke approvals, unwind.`, `~$${f2(cp.exit_gas)} exit (direct ~$${f2(e.direct_cost)})`, '12m']].map(([title, action, cost, time]) => ({ title, action, cost, time }));
    return { economics: e, steps, strings: steps.map(stepToString) };
  }

  const api = { DEFAULT_PARAMS, CHAIN_TIERS, chainProfile, holdWindowDays, momentumFlag, computeFarmEconomics, buildFarmSteps, stepToString };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.TokenRadarFarm = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
