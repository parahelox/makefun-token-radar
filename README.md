# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/parahelox/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/parahelox/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Peer-calibrated DeFi token launch radar for the sealed DefiLlama protocol universe (`token-radar-01`). Every valuation parameter and 2-year launch hazard is fitted directly from the snapshot's own live-token peers, gated by two independent held-out cross-validations plus placebo noise controls, and paired with chain-aware, net-of-cost farming playbooks.

## Highlights

- **Complete 758-protocol accounting**: covers 40/40 watchlist protocols (`>= $50M` TVL) plus 138 clean early-radar pre-token protocols (`$5M–$50M`), strictly separated from 416 live-token protocols and 164 excluded/inferred-parent products.
- **Double-gated peer valuation (`V_cond`)**: Huber-robust power-law regression (`ln(mcap) ~ ln(TVL_rel7d) + sector`) fitted on all 128 live priced peers — using demeaned market-relative 7-day momentum (`α = 0.25`) to neutralize market-wide drawdown confounding — with out-of-fold P25–P75 conformal bands, empirical scatter fit, and nearest live peer comps.
- **Calibrated 2-year launch hazard (`H_2y`) & rank stability**: L2-regularized logistic token-adoption curve (`ln(30+age)`, legacy flag, Empirical Bayes category rate, `ln(TVL)`) converted to conditional 2-year launch odds, verified by 10-fold CV, 5-fold scale-stratified CV, 10-fold rank stability bands, ECE calibration, and rejected placebo controls.
- **Net-of-cost farm economics**: lowest-gas chain routing, 30-category playbooks, 7-day inflow/outflow risk gates, break-even deposit math, clickable 4-tier sizing sensitivity, and interactive deposit / airdrop-share / net-drag sliders.
- **Zero-drift architecture**: `main.ts` executes the exact `dashboard/model.js` and `dashboard/farm.js` modules shipped to `/output/dashboard/`, with full inline CV code and a live 8-point browser integrity check on load.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

Open `out/dashboard/index.html` directly in any browser (zero network requests).

---

<sub>Entered on [make.fun](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
