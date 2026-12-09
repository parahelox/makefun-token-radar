// Token Launch Radar farm playbooks & net-of-cost economics.
// Routes each protocol to its lowest-gas chain tier and reconciles step costs & minutes to the cent.
(function (root) {
  'use strict';

  const DP = { deposit_usd: 2500, airdrop_pct: 8, hurdle_apr: 0, min_hourly_usd: 15 };
  // Chain gas tiers for lowest-cost execution routing (zero hardcoded protocol names).
  const CT = {
    alt_l1: { rank: 0, label: 'Fast Alt-L1', setup: 0.2, touch: 0.08, exit: 0.15 },
    l2: { rank: 1, label: 'L2 rollup', setup: 0.6, touch: 0.25, exit: 0.45 },
    bitcoin: { rank: 2, label: 'Bitcoin L1', setup: 8.5, touch: 2.5, exit: 6 },
    ethereum: { rank: 3, label: 'Ethereum L1', setup: 12, touch: 6.5, exit: 9 },
  };
  const L2 = new Set('Base,Arbitrum,Optimism,zkSync Era,Ink,Scroll,Linea,Mantle,Blast,Unichain,Katana,Polygon,Corn,Plume Mainnet,Mezo,BSquared,Robinhood Chain'.split(','));
  const tierOf = c => c === 'Ethereum' ? 'ethereum' : c === 'Bitcoin' ? 'bitcoin' : L2.has(c) ? 'l2' : 'alt_l1';

  // [category regex, cadence, spread bps, per-touch fee USD, enter, touch, exit]
  const PLAYBOOKS = [
    [/dex|liquidity manager/, 'active', 30, 0.3, 'add {D} to a stable/major pool on {N} in a +/-2% range', 're-center the range and route one $100 swap', 'remove liquidity'],
    [/deriv|perp|option|synthet|interest rate/, 'active', 35, 0.2, 'post {D} USDC margin on {N}, delta-hedged under 2x', 'place 2-3 maker orders (~$1,000 notional)', 'close the hedge and withdraw'],
    [/predict/, 'active', 30, 0.2, 'fund {D} USDC on {N} and quote 3 liquid markets', 'settle resolved markets and re-quote', 'cancel quotes and withdraw'],
    [/^chain$/, 'active', 10, 0.1, "bridge {D} USDC to {N} and supply it to the chain's largest pool", 'make 2 native transactions (swap + supply)', 'bridge back'],
    [/basis/, 'passive', 20, 0, "mint {D} of {N}'s delta-neutral basis asset and stake it", 'check funding and restake rewards', 'unstake and redeem'],
    [/rwa/, 'passive', 20, 0, 'pass {N} onboarding (KYC if required) and subscribe {D} to its tokenized fund', 'reinvest the monthly distribution', 'redeem at the next window'],
    [/cdp|stable|reserve/, 'passive', 20, 0, "mint or swap {D} into {N}'s stablecoin and stake it in savings", 'restake accrued savings yield', 'unstake and swap to USDC'],
    [/restak|staking|btc|collateral markets/, 'passive', 10, 0, 'stake {D} of the native asset through {N}', 're-delegate to the top-uptime operator', 'unbond and claim'],
    [/lend|collateral/, 'passive', 5, 0, 'supply {D} USDC to {N}, any borrow under 25% LTV', 'roll supply into the highest-utilization market', 'repay and withdraw'],
    [/pay|card/, 'passive', 10, 0, 'open a {N} account and route {D} through its rail', 'make one routine payment', 'withdraw the balance'],
    [/insur/, 'passive', 5, 0, "underwrite {D} in {N}'s cover pool", 'renew or rebalance cover', 'withdraw after cooldown'],
    [/./, 'passive', 5, 0, "deposit {D} USDC into {N}'s largest vault", 'move to the best-yielding vault at the epoch roll', 'withdraw'],
  ];

  const { max, ceil, round } = Math, clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v, cents = d => round(d * 100);
  const commas = s => s.replace(/\B(?=(\d{3})+(?!\d))/g, ','), usd = c => '$' + commas((c / 100).toFixed(2)), whole = d => '$' + commas(String(round(d)));
  const cap = t => t[0].toUpperCase() + t.slice(1), playbookFor = c => PLAYBOOKS.find(([m]) => m.test((c || 'other').toLowerCase()));
  const holdWindowDays = a => a == null ? 30 : a < 180 ? 60 : a < 540 ? 45 : 30, momentumOf = g => g == null ? 'steady' : g >= 5 ? 'inflow' : g <= -10 ? 'outflow' : 'steady';

  function chainProfile(chains) {
    const list = chains && chains.length ? chains : ['Ethereum'];
    const chain = list.reduce((b, c) => CT[tierOf(c)].rank < CT[tierOf(b)].rank ? c : b, list[0]);
    return { chain, tier: CT[tierOf(chain)], off_ethereum: list.includes('Ethereum') && chain !== 'Ethereum' };
  }

  function planSteps(row, params) {
    const { name, chains, rel_7d } = row, [, cadence, spreadBps, touchFee, enter, touch, exit] = playbookFor(row.category), cp = chainProfile(chains), { chain, tier } = cp;
    const deposit = max(50, Number(params.deposit_usd) || DP.deposit_usd), hold = holdWindowDays(row.age_days), active = cadence === 'active';
    const weeks = ceil(hold / 7), touches = active ? weeks : ceil(hold / 30), tMin = active ? 10 : 8, spr = cents(deposit * spreadBps / 1e4), inS = ceil(spr / 2), outS = spr - inS;
    const appG = cents(tier.setup * 0.4), depG = cents(tier.setup) - appG, tG = cents(tier.touch), fee = cents(touchFee), exG = cents(tier.exit);
    const fill = t => t.replace('{D}', whole(deposit)).replace('{N}', name), fl = rel_7d == null ? 'no 7d data' : `${rel_7d >= 0 ? '+' : ''}${rel_7d.toFixed(1)} pts vs market`;
    const mk = (title, action, gas, spread, active_min, hold_days, cost_label, time_label) => ({ title, action, cost_usd: (gas + spread) / 100, gas, spread, cost_label, active_min, hold_days, time_label });
    const steps = [
      mk('Fund & approve', `Withdraw ${whole(deposit)} USDC from an exchange to a fresh ${chain} wallet and approve ${name}`, appG, 0, 10, 0, `${usd(appG)} approve gas`, '10 min'),
      mk('Enter', `${cap(fill(enter))} on ${chain}${momentumOf(rel_7d) === 'outflow' ? `; 7d TVL ${fl}, so deposit half and add the rest once it steadies` : ''}`, depG, inS, 15, 0, `${usd(depG)} gas + ${usd(inS)} spread`, '15 min'),
      mk(active ? 'Weekly touch' : 'Epoch rebalance', `${active ? 'Each week' : 'Every 30 days'}, ${fill(touch)} on ${name} (${tier.label})`, touches * tG, touches * fee, touches * tMin, hold, fee ? `${touches} x (${usd(tG)} gas + ${usd(fee)} fee)` : `${touches} x ${usd(tG)} gas`, `${touches} x ${tMin} min over ${hold} days`),
      mk('Monitor off-chain', `Check ${name} points and 7d TVL weekly (${fl}); exit early if it trails the market by 10+ pts`, 0, 0, weeks * 3, hold, 'no transactions', `${weeks} x 3 min, hold ${hold} days`),
      mk('Exit & clean up', `${cap(exit)} on ${chain}, revoke approvals, claim only via ${name}'s official domain`, exG, outS, 12, 0, `${usd(exG)} gas + ${usd(outS)} spread`, `12 min on day ${hold}`),
    ];
    return { steps, deposit, hold, weeks, touches, chain, tier, off_ethereum: cp.off_ethereum, cadence, spreadBps };
  }

  function computeFarmEconomics(row, params = DP, pl = planSteps(row, params)) {
    const { deposit, hold, steps } = pl, tot = k => steps.reduce((a, s) => a + s[k], 0), r2 = v => round(v * 100) / 100;
    const drop = clamp(Number(params.airdrop_pct) || DP.airdrop_pct, 0.5, 25), hurdle = clamp(Number(params.hurdle_apr ?? DP.hurdle_apr), 0, 25);
    const tvl = max(1e5, row.tvl_fwd_usd || row.tvl_usd), share = deposit / (tvl + deposit), pool = row.implied_value_usd * drop / 100;
    const gross = pool * share, gas = tot('gas') / 100, fric = tot('spread') / 100, direct = (tot('gas') + tot('spread')) / 100, opp = deposit * hurdle / 100 * hold / 365, net = gross - direct - opp;
    const aMin = tot('active_min'), perHr = net / (aMin / 60), mom = momentumOf(row.rel_7d), margin = pool / tvl - pl.spreadBps / 1e4 - hurdle / 100 * hold / 365;
    const fixed = gas + steps[2].spread / 100, ethG = CT.ethereum.setup + pl.touches * CT.ethereum.touch + CT.ethereum.exit;
    return {
      deposit_usd: deposit, hold_days: hold, weeks: pl.weeks, touches: pl.touches, cadence: pl.cadence, chain: pl.chain, chain_tier: pl.tier.label,
      l1_saving_usd: pl.off_ethereum ? r2(ethG - gas) : 0, tvl_fwd_usd: round(tvl), pool_share_bps: round(share * 1e7) / 1e3, airdrop_pool_usd: round(pool),
      gross_ev: r2(gross), gas_cost: gas, friction_cost: fric, direct_cost: direct, opp_cost: r2(opp), total_cost: r2(direct + opp), net_ev: r2(net),
      active_min: aMin, active_hrs: r2(aMin / 60), net_per_hr: r2(perHr), roi_pct: r2(net / deposit * 100), breakeven_deposit: margin > 1e-9 ? ceil(fixed / margin) : null,
      momentum: mom, verdict: net > 0 && perHr >= (params.min_hourly_usd ?? DP.min_hourly_usd) && mom !== 'outflow' ? 'farm' : net > 0 ? 'selective' : 'pass',
    };
  }

  function buildFarmPlan(row, params = DP) {
    const pl = planSteps(row, params);
    return { economics: computeFarmEconomics(row, params, pl), strings: pl.steps.map(s => `${s.title}: ${s.action}. Cost: ${usd(s.gas + s.spread)} (${s.cost_label}). Time: ${s.time_label}.`), steps: pl.steps.map(({ gas, spread, ...step }) => step) };
  }

  const api = { DEFAULT_PARAMS: DP, CHAIN_TIERS: CT, PLAYBOOKS, chainProfile, playbookFor, holdWindowDays, momentumOf, computeFarmEconomics, buildFarmPlan };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.TokenRadarFarm = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
