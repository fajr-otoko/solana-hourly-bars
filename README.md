# solana-hourly-bars

[![make.fun · u-kestrel-forge-free-solana-hourly-51dd9972](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-51dd9972.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-51dd9972?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-51dd9972)
[![rank](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-51dd9972/fajr-otoko/solana-hourly-bars/rank.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-51dd9972/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-51dd9972)
[![reward](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-51dd9972/fajr-otoko/solana-hourly-bars/reward.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-51dd9972?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-51dd9972)

Deterministic paper-trading bot for the [Free Solana Hourly Bars Sprint](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-51dd9972) bounty on make.fun: 72 hourly bars of FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH and WIF recorded after entries close, $10,000 paper USDC, scored by net PnL. A prize requires beating the equal-weight buy-and-hold baseline, at least 8 trades, and max drawdown at most 25%.

## Strategy

The window starts cold with no warm-up history, and with thousands of entries chasing 10 paid places a median-tracking portfolio almost never places. This bot is built for the tails:

1. **High-beta start** — 25% each (the weight cap) in FARTCOIN, POPCAT, WIF and RAY. In a rally, high beta beats the baseline that also holds WETH/JITOSOL.
2. **Trailing exit to cash** — if equity falls 1.75% below its peak, sell everything. In a sustained dump, cash beats riding buy-and-hold down.
3. **Momentum re-entry** — while in cash, buy back only when the mean 6h return across the universe exceeds +0.5%, into the top 4 symbols by momentum at 25% each.
4. **Regime check** — every 12h, if the mean 12h return is negative, go to cash. No rotation while invested: backtests showed rotation just pays the 15 bps round trip (10 fee + 5 slippage per side) without improving the tail.

## Backtest

Own simulator replicating next-open fills and 10+5 bps costs on the kit dev window (136 hourly bars, a downtrend: buy-and-hold −8.58%):

- First 72h: **−5.90%** vs buy-and-hold −6.75%, 40 trades.
- Rolling 72h dev windows: beat buy-and-hold in 20/33, median margin +0.53 points.
- 400 block-bootstrap 72h paths with drift removed: beat buy-and-hold in 171/400, 97th-percentile margin about +10.7 points.

Honest framing: this is a tail bet. In a flat window it trails buy-and-hold slightly on whipsaw costs; it places only in a strong rally or a dump it sidesteps.

## Run it

```sh
node main.ts        # bot: bars-replay/v1 protocol on stdin/stdout
node test_strategy.ts
```

No network, no randomness, no dependencies beyond Node 22.18+. `vendor/makefun-bars.ts` is the kit SDK, copied unchanged.

---

<sub>Entered on [make.fun](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-51dd9972)</sub>
