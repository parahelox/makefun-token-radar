# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/parahelox/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/parahelox/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Peer-calibrated DeFi token launch radar (`peer-hazard-v6`) for the sealed DefiLlama protocol universe (`token-radar-01`). Every valuation parameter and 2-year cure-rate launch hazard is fitted directly from the snapshot's own clean protocols, gated by 10-fold CV, 5-fold scale-stratified CV, chronological walk-forward validation, and 4 rejected placebo noise controls, then paired with chain-aware, cent-exact farming playbooks.

## Highlights

- **Complete 758-protocol accounting**: covers 40/40 watchlist protocols (`>= $50M` TVL) plus 138 clean early-radar protocols recording no token (`$5M–$50M`), strictly quarantined from 416 live-token protocols, 144 rule-excluded products (CEX/bridge/LST/LRT/versioned/wrapped), and 20 parent-held (`>= $50M` off-watchlist) protocols.
- **Double-gated clean-peer valuation (`V_cond`)**: Huber-robust ridge power-law regression (`ln(mcap) ~ ln(TVL_rel7d) + sector`) fitted exclusively on the 92 clean live-priced peers (excluding CEX/bridge/LST/versioned distortions), with CV-selected `0.5w` market-relative 7d carry (`10-CV RMSE 1.8908`, `5-CV 1.8806`, walk-forward median error `3.085x` vs `5.239x` starter), out-of-fold P25–P75 conformal bands, and same-category-first nearest live peer comps.
- **Cure-rate 2-year launch hazard (`H_2y`) & bootstrap stability**: penalized Fisher-scored mixture cure-rate survival model (`F(t) = ceiling(EB category, undated) × timing(first_year, maturity, ln TVL)`) fitted on 422 clean protocols (`10-CV Brier 0.1803`, `AUC 0.7970`, walk-forward `AUC 0.7395`, `ECE 1.0%`), paired with 40-draw seeded bootstrap P10–P90 rank bands and Top-10 stability probabilities.
- **Cent-exact, rail-aware farm plans**: cheapest chain-tier routing, active vs passive category cadence, strict separation of deployable capital from sunk gas/spread costs, exact step-by-step cost and minute reconciliation, break-even deposit math, `Net $/hr` verdicts, and live deposit / airdrop-share / net-drag controls.
- **Zero-drift & zero-truncation architecture**: `main.ts` executes the exact `dashboard/model.js` and `dashboard/farm.js` modules shipped to `/output/dashboard/`, all 5 dashboard source files fit whole inside the 65,536-byte dossier source cap with zero truncation, and the static offline page runs a live 9-point integrity audit on load with zero network requests.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

Open `out/dashboard/index.html` directly in any browser (zero network requests).

---

<sub>Entered on [make.fun](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
