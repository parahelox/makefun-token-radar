// Token Launch Radar — lowest-gas rail routing, 30-category farm playbooks, and net-of-cost EV.
(function (root) {
  'use strict';

  // Realistic active-farmer defaults: $2,500 size, 8% DeFi airdrop pool, 0% net yield drag (native APY offsets hurdle).
  const DEFAULT_PARAMS = { deposit_usd: 2500, airdrop_pct: 8.0, hurdle_apr: 0.0 };
  const CHAIN_TIERS = {
    alt_l1_fast: { rank: 0, label: 'Fast Alt-L1', setup: 0.20, weekly: 0.08, exit: 0.15, slip_bps: 18 },
    l2_rollup:   { rank: 1, label: 'L2 Rollup',   setup: 0.65, weekly: 0.25, exit: 0.50, slip_bps: 15 },
    bitcoin_l1:  { rank: 2, label: 'Bitcoin L1',  setup: 8.50, weekly: 2.50, exit: 6.00, slip_bps: 30 },
    ethereum_l1: { rank: 3, label: 'Ethereum L1', setup: 14.0, weekly: 4.50, exit: 9.00, slip_bps: 25 }
  };
  const L2_SET = new Set([
    'Base', 'Arbitrum', 'Optimism', 'zkSync Era', 'Ink', 'Scroll', 'Linea', 'Mantle',
    'Blast', 'Unichain', 'Katana', 'Polygon', 'Corn', 'Plume Mainnet', 'Mezo', 'BSquared', 'Robinhood Chain'
  ]);

  const PLAYBOOKS = [
    [/risk curator/, 'Deposit {D} USDC in a flagship {N} vault on {C}{X}; confirm shares.', 'Audit utilization weekly; split across two {C} markets.', 'Only ~13% of risk curators launch tokens; verify points first.'],
    [/capital allocator/, 'Deposit {D} into {N}\'s core allocator vault on {C}{X}.', 'Rotate 10% across {N} vaults weekly to span epochs.', 'Check withdrawal queue lead times on {N} before locking.'],
    [/dex|liquidity manager/, 'Seed {D} in a liquid stable/major LP pair on {N} ({C}){X}.', 'Run one $50-$100 swap weekly and re-center LP bounds.', 'Weigh swap APR vs IL; prefer correlated pairs unless boosted.'],
    [/lending|uncollateralized/, 'Supply {D} USDC/major collateral on {N} ({C}){X}; borrow 25% LTV.', 'Keep health factor >2.2; roll a small borrow slice weekly.', 'Cap LTV <35% so a 30% wick cannot trigger liquidation.'],
    [/cdp|collateral/, 'Deposit {D} collateral in a {N} vault on {C}{X}; mint <=35% LTV.', 'Check collateral ratio and stability fee weekly.', 'Verify peg depth and redemption rules on {N} first.'],
    [/deriv|perp|interest rate/, 'Deposit {D} USDC margin on {N} ({C}); open hedged/<2x position.', 'Post 2-3 maker limit orders weekly for organic OI.', 'Cap fee burn <0.35% of margin and watch funding bleed.'],
    [/basis/, 'Mint/stake {D} of {N}\'s basis-yield asset on {C}{X}.', 'Confirm positive funding spreads and log weekly points.', 'Negative funding compresses yield; exit if backing slips.'],
    [/rwa/, 'Complete eligibility checks and mint/hold {D} of {N} RWA on {C}{X}.', 'Hold the RWA token in self-custody across monthly epochs.', 'Verify jurisdiction, KYC, and redemption windows on {N}.'],
    [/stable/, 'Mint/swap {D} of {N}\'s stable asset on {C}{X} and stake in savings.', 'Confirm peg depth; run one qualifying stake update weekly.', 'Monitor collateral backing and secondary liquidity on {C}.'],
    [/restak|staking pool/, 'Delegate/stake {D} native asset via {N} on {C} and keep receipt.', 'Check validator uptime and points weekly without churn.', 'Factor 7-21d unbonding cooldowns into liquidity planning.'],
    [/btc/, 'Mint/deposit {D} BTC collateral into {N} on {C} and deploy receipt.', 'Verify BTC proof-of-reserve; touch pool every 10-14d.', 'BTC bridges add signer risk; cap size to farm budget.'],
    [/prediction/, 'Fund {D} USDC on {N} ({C}); post balanced liquidity in 3 markets.', 'Settle matured markets; place 2-3 limit orders weekly.', 'Skip wide-spread binary markets with negative-EV variance.'],
    [/chain/, 'Bridge {D} onto {N} ({C}) via canonical bridge into a core pool.', 'Run 2-3 native txs across distinct contracts weekly.', 'Keep native gas reserves on {N} to exit post-snapshot.'],
    [/payment|card/, 'Fund {D} into {N} on {C} and open a verified payment rail.', 'Route 1-2 routine transfers weekly (no circular loops).', 'Payment rails rarely drop tokens retroactively; size lightly.'],
    [/insurance/, 'Supply {D} underwriting liquidity or low-cost cover on {N} ({C}).', 'Review claim ratios and renew coverage cleanly.', 'Underwriting pools carry tail exploit risk across apps.'],
    [/governance|index|cedefi/, 'Allocate {D} into {N}\'s core pool/vault on {C}{X} and register.', 'Join weekly epoch votes, locks, or restake cycles on {N}.', 'Match lockup cliffs on {N} to your {H}-day horizon.']
  ];

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const r2 = (v) => Math.round(v * 100) / 100;
  const tierFor = (ch) => (ch === 'Ethereum' ? 'ethereum_l1' : ch === 'Bitcoin' ? 'bitcoin_l1' : L2_SET.has(ch) ? 'l2_rollup' : 'alt_l1_fast');

  function chainProfile(chains) {
    let best = (chains && chains[0]) || 'primary chain', bt = chains && chains.length ? tierFor(best) : 'alt_l1_fast';
    for (let i = 1; chains && i < chains.length; i++) {
      const t = tierFor(chains[i]);
      if (CHAIN_TIERS[t].rank < CHAIN_TIERS[bt].rank) { best = chains[i]; bt = t; }
    }
    const sec = chains && chains.length >= 3 ? chains.find((c) => c !== best && tierFor(c) !== 'ethereum_l1') || null : null;
    const t = CHAIN_TIERS[bt];
    return {
      chain: best, tier: bt, tier_label: t.label, secondary: sec, saved_l1: !!(chains && chains[0] === 'Ethereum' && best !== 'Ethereum'),
      setup_gas: t.setup, weekly_gas: t.weekly, exit_gas: t.exit, slip_bps: t.slip_bps
    };
  }

  const holdWindowDays = (age) => (age == null ? 30 : age < 180 ? 60 : age < 540 ? 45 : 30);
  const momentumFlag = (g7) => (g7 == null ? 'stable' : g7 >= 5 ? 'inflow' : g7 <= -10 ? 'outflow' : 'stable');

  function computeFarmEconomics(row, rawP) {
    const p = rawP || DEFAULT_PARAMS;
    const dep = Math.max(50, Number(p.deposit_usd) || DEFAULT_PARAMS.deposit_usd);
    const drop = clamp(Number(p.airdrop_pct) || DEFAULT_PARAMS.airdrop_pct, 0.5, 25);
    const drag = clamp(Number(p.hurdle_apr ?? DEFAULT_PARAMS.hurdle_apr), 0, 25);
    const cp = chainProfile(row.chains), hold = holdWindowDays(row.age_days), wks = Math.max(2, Math.ceil(hold / 7));
    const fwdTvl = Math.max(1e5, row.tvl_usd * (1 + (clamp(row.change_7d ?? 0, -25, 40) / 100) * 0.5));
    const share = dep / (fwdTvl + dep), pool = row.implied_value_usd * (drop / 100), gross = pool * share;
    const c = (row.category || '').toLowerCase();
    const bps = cp.slip_bps + (/perp|deriv|leverag/.test(c) ? 20 : /dex|liquidity|predict/.test(c) ? 15 : 0);
    const slip = dep * (bps / 10000), gas = cp.setup_gas + cp.weekly_gas * wks + cp.exit_gas, direct = gas + slip;
    const opp = dep * (drag / 100) * (hold / 365), total = direct + opp, net = gross - total;
    const rate = (pool / fwdTvl) - (bps / 10000) - (drag / 100) * (hold / 365);
    const mom = momentumFlag(row.change_7d);
    const verdict = net > 0 && row.hazard_2y >= 0.28 && mom !== 'outflow' ? 'farm'
      : gross > direct * 0.75 && row.hazard_2y >= 0.20 ? 'selective' : 'pass';
    return {
      deposit_usd: dep, hold_days: hold, weeks: wks, active_hrs: r2((35 + wks * 10) / 60),
      chain: cp.chain, chain_tier: cp.tier_label, saved_l1: cp.saved_l1,
      fwd_tvl_usd: Math.round(fwdTvl), pool_share_bps: r2(share * 10000),
      gross_ev: r2(gross), gas_cost: r2(gas), friction_cost: r2(slip),
      direct_cost: r2(direct), opp_cost: r2(opp), total_cost: r2(total),
      net_ev: r2(net), roi_pct: r2((net / dep) * 100), breakeven_deposit: rate > 1e-6 ? Math.ceil(gas / rate) : null, momentum: mom, verdict
    };
  }

  function categoryPlaybook(row, dep, ch, sec) {
    const c = (row.category || '').toLowerCase(), hold = holdWindowDays(row.age_days);
    const x = sec ? ` (split 20% to ${sec} for multichain history)` : '';
    const hit = PLAYBOOKS.find((pb) => pb[0].test(c)) || [null, `Deposit {D} into {N}'s core ${row.category || 'DeFi'} strategy on {C}{X} and hold receipt.`, 'Verify compounding weekly on {N} with organic spacing.', 'Audit contract permissions and avoid leverage loops in drawdowns.'];
    const sub = (s) => s.replace(/\{D\}/g, dep).replace(/\{N\}/g, row.name).replace(/\{C\}/g, ch).replace(/\{X\}/g, x).replace(/\{H\}/g, String(hold));
    return { entry: sub(hit[1]), weekly: sub(hit[2]), risk: sub(hit[3]) };
  }

  function stepToString(st) {
    const s = `${st.action} Cost: ${st.cost}. Time: ${st.time}.`;
    return s.length > 600 ? s.slice(0, 596) + '...' : s.length < 20 ? s + ' Verify on-chain.' : s;
  }

  function buildFarmSteps(row, rawP) {
    const e = computeFarmEconomics(row, rawP || DEFAULT_PARAMS), cp = chainProfile(row.chains);
    const dep = `$${Math.round(e.deposit_usd).toLocaleString('en-US')}`, pb = categoryPlaybook(row, dep, cp.chain, cp.secondary);
    const rail = cp.saved_l1 ? ' (off Eth L1)' : '', drag = rawP ? rawP.hurdle_apr : DEFAULT_PARAMS.hurdle_apr;
    const s1 = e.momentum === 'outflow'
      ? ['Outflow risk gate', `7d TVL fell ${Math.abs(row.change_7d).toFixed(1)}% on ${row.name}: probe 50% on ${cp.chain}${rail} and check peg/contract health before ${dep}.`, '$0 audit', '10m']
      : e.momentum === 'inflow'
      ? ['Momentum & dilution check', `7d TVL rose +${row.change_7d.toFixed(1)}% on ${row.name}: fund an isolated wallet on ${cp.chain}${rail} early before dilution trims your ${e.pool_share_bps.toFixed(3)} bps share.`, `$${cp.setup_gas.toFixed(2)} gas`, '8m']
      : ['Isolated wallet & gas rail', `Fund a dedicated wallet on ${cp.chain} (${cp.tier_label})${rail} with ${dep} plus $${Math.max(4, Math.ceil(e.gas_cost * 1.5))} native gas.`, `$${cp.setup_gas.toFixed(2)} gas`, '8m'];
    const steps = [
      s1,
      [`Core ${row.category || 'DeFi'} position`, pb.entry, `${dep} + ~$${cp.setup_gas.toFixed(2)} gas & $${e.friction_cost.toFixed(2)} slip`, '15m'],
      ['Recurring epoch cadence', pb.weekly, `~$${cp.weekly_gas.toFixed(2)}/wk (~$${(cp.weekly_gas * e.weeks).toFixed(2)}/${e.weeks}w)`, '10m/wk'],
      ['Multi-snapshot hold & risk', `Hold ${e.hold_days}d across snapshots. ${pb.risk}`, drag > 0 ? `$${e.opp_cost.toFixed(2)} drag @ ${drag}%` : '$0 net drag (base APY)', `${e.hold_days}d`],
      ['Claim hygiene & unwind', `Verify ${row.name} canonical docs, claim via verified URLs, revoke approvals, unwind.`, `~$${cp.exit_gas.toFixed(2)} exit (direct ~$${e.direct_cost.toFixed(2)})`, '12m']
    ].map(([title, action, cost, time]) => ({ title, action, cost, time }));
    return { economics: e, steps, strings: steps.map(stepToString) };
  }

  const api = { DEFAULT_PARAMS, CHAIN_TIERS, chainProfile, holdWindowDays, momentumFlag, computeFarmEconomics, buildFarmSteps, stepToString };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.TokenRadarFarm = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
