# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/parahelox/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/parahelox/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Peer-calibrated DeFi token launch radar (`peer-hazard-v10`) for the sealed DefiLlama protocol universe (`token-radar-01`). Every valuation parameter, 2-year logit-survival launch hazard, cross-validation/walk-forward ladder, and live browser placebo refit is executed directly from the snapshot's own clean protocols, then paired with chain-aware, cent-exact pre- and post-TGE farming playbooks.

## Highlights

- **Complete 758-protocol accounting**: covers 40/40 watchlist protocols (`>= $50M` TVL) plus 138 clean early-radar protocols recording no token (`$5M–$50M`), strictly quarantined from 416 live-token protocols, 144 rule-excluded products (CEX/bridge/LST/LRT/versioned/wrapped), and 20 parent-linked (`$5.30B` TVL, `>= $50M` off-watchlist) protocols.
- **Double-gated clean-peer valuation (`V_cond`)**: Huber-robust ridge power-law regression (`ln(mcap) ~ ln(TVL_rel7d) + sector`) fitted exclusively on the 92 clean live-priced peers with CV-selected `0.5w` market-relative 7d carry (`10-CV RMSE 1.8908`, `5-CV 1.8806`, chronological expanding-window walk-forward `n=50` `RMSE 1.9350` / median error `2.62x` vs `4.51x` starter), finite-sample split-conformal bands (`P25–P75` nested OOF coverage `53.3%`, `P10–P90` `79.3%`), and same-category-first nearest live peer comps.
- **Penalized Logit Survival 2-year hazard (`H_2y`) & bootstrap stability**: standardized L2 logit survival (`tau=730d`, hierarchical maturity-weighted category EB + `ln TVL`) fitted on 422 clean protocols (`10-CV Brier 0.1827`, `AUC 0.7916`, walk-forward `AUC 0.7525`, `ECE 1.8%`, `raw 7d` excluded on reverse-causality/WF audit), producing well-calibrated launch odds across high-TVL curators while discounting legacy protocols and adding 40-draw seeded bootstrap `P10–P90` rank bands.
- **Institutional, cent-exact pre/post-TGE farm plans**: cheapest chain-tier routing, active vs passive cadence, `$5,000` default sizing at `6%` realistic median airdrop, `4.5%` T-bill hurdle offset by conservative `3.0%` category base APY on yield-bearing vaults (`1.5%` net drag vs `4.5%` on idle rails), interactive `30d–180d` hold horizon (`60d` points-season benchmark with `min(1, hold/60)` dilution), strict dual outflow gate (`7d > -5%` & `rel > -8`), `$25/h` labor hurdle (`23 Farm +EV / 85 Selective / 70 Pass`, zero bleeding `+EV` rows), explicit post-TGE claim/vest/unwind Step 5, `All chains` filtering, and pure-offline CSV/JSON export.
- **Zero-drift & zero-truncation architecture**: `main.ts` executes the exact `dashboard/model.js`, `dashboard/audit.js`, and `dashboard/farm.js` modules shipped to `/output/dashboard/`, all 6 dashboard source files fit whole inside the 65,536-byte dossier cap (`cut=false`), and the offline page verifies a live 10-point integrity gate including live browser 10-CV placebo refits and 32-bit FNV-1a board digest parity (`8685d40b`) with zero network requests.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

Open `out/dashboard/index.html` directly in any browser (zero network requests).

---

<sub>Entered on [make.fun](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
