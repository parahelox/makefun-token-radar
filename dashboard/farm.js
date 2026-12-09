// Token Launch Radar farm playbooks & integer-cent net-of-cost economics (peer-hazard-v9).
(function (root) {
  'use strict';

  // $5K ticket, 6% airdrop allocation, 4.5% T-bill hurdle, $25/h labor floor, 30-day hold.
  const DP = { deposit_usd: 5000, airdrop_pct: 6, hurdle_apr: 4.5, min_hourly_usd: 25 };
  const HOLD_DAYS = 30;
  // Yield-bearing deposits keep a 3% base APY while farming, so only the T-bill excess is carry.
  const YIELD_CATS = new Set(['RWA', 'Risk Curators', 'Onchain Capital Allocator', 'Lending', 'Basis Trading',
    'CDP', 'Yield', 'Liquid Staking', 'Liquid Restaking', 'Restaking', 'Farm', 'Algo-Stables', 'Stablecoin Wrapper',
    'Staking Pool']);
  const BASE_APY_PCT = 3;
  // Gas USD per setup / touch / exit; the cheapest listed rail wins.
  const CT = {
    alt_l1: { rank: 0, label: 'Fast Alt-L1', setup: 0.2, touch: 0.08, exit: 0.15 },
    l2: { rank: 1, label: 'L2 rollup', setup: 0.6, touch: 0.25, exit: 0.45 },
    bitcoin: { rank: 2, label: 'Bitcoin L1', setup: 8.5, touch: 2.5, exit: 6 },
    ethereum: { rank: 3, label: 'Ethereum L1', setup: 12, touch: 6.5, exit: 9 },
  };
  const L2 = new Set(['Base', 'Arbitrum', 'Optimism', 'zkSync Era', 'Ink', 'Scroll', 'Linea', 'Mantle', 'Blast',
    'Unichain', 'Katana', 'Polygon', 'Corn', 'Plume Mainnet', 'Mezo', 'BSquared', 'Robinhood Chain']);
  const tierOf = c => (c === 'Ethereum' ? 'ethereum' : c === 'Bitcoin' ? 'bitcoin' : L2.has(c) ? 'l2' : 'alt_l1');

  // [category regex, cadence, spread bps, per-touch fee USD, enter, touch, exit]
  const PLAYBOOKS = [
    [/dex|liquidity manager/, 'active', 30, 0.3, 'add {D} to a stable/major pool on {N} in a +/-2% range',
      're-center the range', 'remove liquidity'],
    [/deriv|perp|option|synthet|interest rate/, 'active', 35, 0.2, 'post {D} USDC margin on {N}, hedged under 2x',
      'place 2-3 maker orders', 'close and withdraw'],
    [/predict/, 'active', 30, 0.2, 'fund {D} USDC on {N} and quote 3 liquid markets',
      'settle and re-quote', 'cancel quotes and withdraw'],
    [/^chain$/, 'active', 10, 0.1, "bridge {D} USDC to {N} and supply its largest pool",
      'make a native swap + supply', 'bridge back'],
    [/basis/, 'passive', 20, 0, "mint {D} of {N}'s basis asset and stake it",
      'restake rewards', 'unstake and redeem'],
    [/rwa/, 'passive', 20, 0, 'onboard to {N} (KYC if required) and subscribe {D}',
      'reinvest the distribution', 'redeem at the next window'],
    [/cdp|stable|reserve/, 'passive', 20, 0, "swap {D} into {N}'s stablecoin and stake it",
      'restake accrued yield', 'unstake and swap to USDC'],
    [/restak|staking|btc|collateral markets/, 'passive', 10, 0, 'stake {D} of the native asset via {N}',
      're-delegate to the top operator', 'unbond and claim'],
    [/lend|collateral/, 'passive', 5, 0, 'supply {D} USDC to {N} (any borrow < 25% LTV)',
      'roll into the top-utilization market', 'repay and withdraw'],
    [/pay|card/, 'passive', 10, 0, 'route {D} through a {N} account', 'make one payment', 'withdraw'],
    [/insur/, 'passive', 5, 0, "underwrite {D} in {N}'s cover pool", 'renew cover', 'withdraw after cooldown'],
    [/./, 'passive', 5, 0, "deposit {D} USDC into {N}'s largest vault",
      'move to the best vault at the epoch roll', 'withdraw'],
  ];

  const { max, ceil, round } = Math;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const cents = d => round(d * 100);
  const r2 = v => round(v * 100) / 100;
  const commas = s => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const usd = c => '$' + commas((c / 100).toFixed(2));
  const whole = d => '$' + commas(String(round(d)));
  const cap = t => t[0].toUpperCase() + t.slice(1);
  const playbookFor = c => PLAYBOOKS.find(([re]) => re.test((c || 'other').toLowerCase()));
  const momentumOf = g => (g == null ? 'steady' : g >= 5 ? 'inflow' : g <= -10 ? 'outflow' : 'steady');
  const hurdleOf = params => clamp(Number(params.hurdle_apr ?? DP.hurdle_apr), 0, 25);

  function chainProfile(chains) {
    const list = chains && chains.length ? chains : ['Ethereum'];
    const chain = list.reduce((best, c) => (CT[tierOf(c)].rank < CT[tierOf(best)].rank ? c : best), list[0]);
    return { chain, tier: CT[tierOf(chain)], off_ethereum: list.includes('Ethereum') && chain !== 'Ethereum' };
  }

  // Integer cents, so the step sum equals direct_cost exactly.
  function planSteps(row, params) {
    const { name, rel_7d } = row;
    const [, cadence, spreadBps, touchFee, enter, touch, exit] = playbookFor(row.category);
    const { chain, tier, off_ethereum } = chainProfile(row.chains);
    const deposit = max(50, Number(params.deposit_usd) || DP.deposit_usd);
    const hold = HOLD_DAYS;
    const active = cadence === 'active';
    const weeks = ceil(hold / 7);
    const touches = active ? weeks : ceil(hold / 30);
    const touchMin = active ? 10 : 8;
    const spread = cents((deposit * spreadBps) / 1e4);
    const inSpread = ceil(spread / 2);
    const outSpread = spread - inSpread;
    const approveGas = cents(tier.setup * 0.4);
    const [depositGas, touchGas, fee, exitGas] = [cents(tier.setup) - approveGas, cents(tier.touch), cents(touchFee),
      cents(tier.exit)];
    const fill = t => t.replace('{D}', whole(deposit)).replace('{N}', name);
    const flow = rel_7d == null ? 'no 7d data' : `${rel_7d >= 0 ? '+' : ''}${rel_7d.toFixed(1)} pts vs market`;
    const step = (title, action, gas, spr, active_min, hold_days, cost_label, time_label) => ({
      title, action, cost_usd: (gas + spr) / 100, gas, spread: spr, cost_label, active_min, hold_days, time_label,
    });
    const steps = [
      step('Fund & approve',
        `Withdraw ${whole(deposit)} USDC from an exchange to a fresh ${chain} wallet and approve ${name}`,
        approveGas, 0, 10, 0, `${usd(approveGas)} approve gas`, '10 min'),
      step('Enter', `${cap(fill(enter))} on ${chain}` +
        (momentumOf(rel_7d) === 'outflow' ? `; 7d TVL ${flow}: deposit half, add the rest once it steadies` : ''),
        depositGas, inSpread, 15, 0, `${usd(depositGas)} gas + ${usd(inSpread)} spread`, '15 min'),
      step(active ? 'Weekly touch' : 'Epoch rebalance',
        `${active ? 'Each week' : 'Every 30 days'}, ${fill(touch)} on ${name} (${tier.label})`,
        touches * touchGas, touches * fee, touches * touchMin, hold,
        fee ? `${touches} x (${usd(touchGas)} gas + ${usd(fee)} fee)` : `${touches} x ${usd(touchGas)} gas`,
        `${touches} x ${touchMin} min over ${hold} days`),
      step('Monitor off-chain',
        `Check ${name} points and 7d TVL weekly (${flow}); exit early if it trails the market by 10+ pts`,
        0, 0, weeks * 3, hold, 'no transactions', `${weeks} x 3 min, hold ${hold} days`),
      step('Exit & post-TGE claim', `${cap(exit)} on ${chain}, or post-TGE: claim the unlock only via ${name}'s ` +
        `official domain, revoke approvals, unwind if post-TGE net APY < ${hurdleOf(params)}% T-bill, and stake ` +
        'the vested tranche only if emissions beat carry',
        exitGas, outSpread, 12, 0, `${usd(exitGas)} gas + ${usd(outSpread)} spread`, `12 min on day ${hold}`),
    ];
    return { steps, deposit, hold, weeks, touches, chain, tier, off_ethereum, cadence, spreadBps };
  }

  function computeFarmEconomics(row, params = DP, plan = planSteps(row, params)) {
    const { deposit, hold, steps } = plan;
    const tot = k => steps.reduce((acc, s) => acc + s[k], 0);
    const drop = clamp(Number(params.airdrop_pct) || DP.airdrop_pct, 0.5, 25);
    const hurdle = hurdleOf(params);
    const baseApy = YIELD_CATS.has(row.category) ? BASE_APY_PCT : 0;
    const netCarry = max(0, hurdle - baseApy);
    const tvl = max(1e5, row.tvl_fwd_usd || row.tvl_usd);
    const share = deposit / (tvl + deposit);
    const pool = (row.implied_value_usd * drop) / 100;
    const gross = pool * share;
    const gas = tot('gas') / 100;
    const direct = (tot('gas') + tot('spread')) / 100;
    const opp = (((deposit * netCarry) / 100) * hold) / 365;
    const net = gross - direct - opp;
    const activeMin = tot('active_min');
    const perHr = net / (activeMin / 60);
    const momentum = momentumOf(row.rel_7d);
    const margin = pool / tvl - plan.spreadBps / 1e4 - ((netCarry / 100) * hold) / 365;
    const eth = CT.ethereum;
    const ethGas = eth.setup + plan.touches * eth.touch + eth.exit;
    return {
      deposit_usd: deposit, hold_days: hold, cadence: plan.cadence, chain: plan.chain, chain_tier: plan.tier.label,
      l1_saving_usd: plan.off_ethereum ? r2(ethGas - gas) : 0, pool_share_bps: round(share * 1e7) / 1e3,
      airdrop_pool_usd: round(pool), hurdle_apr: hurdle, base_apy_pct: baseApy, net_carry_apr: netCarry,
      gross_ev: r2(gross), gas_cost: gas, friction_cost: tot('spread') / 100, direct_cost: direct, opp_cost: r2(opp),
      net_ev: r2(net), active_min: activeMin, net_per_hr: r2(perHr), roi_pct: r2((net / deposit) * 100),
      breakeven_deposit: margin > 1e-9 ? ceil((gas + steps[2].spread / 100) / margin) : null,
      verdict: net > 0 && perHr >= (params.min_hourly_usd ?? DP.min_hourly_usd) && momentum !== 'outflow'
        ? 'farm' : net > 0 ? 'selective' : 'pass',
    };
  }

  function buildFarmPlan(row, params = DP) {
    const plan = planSteps(row, params);
    const line = s => `${s.title}: ${s.action}. Cost: ${usd(s.gas + s.spread)} (${s.cost_label}). ` +
      `Time: ${s.time_label}.`;
    return {
      economics: computeFarmEconomics(row, params, plan),
      strings: plan.steps.map(line),
      steps: plan.steps.map(({ gas, spread, ...rest }) => rest),
    };
  }

  const api = { DEFAULT_PARAMS: DP, YIELD_CATS, BASE_APY_PCT, HOLD_DAYS, computeFarmEconomics, buildFarmPlan };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TokenRadarFarm = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
