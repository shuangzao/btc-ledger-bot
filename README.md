# BTC Ledger — Breakout Rider

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/shuangzao/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/shuangzao/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Entry for the make.fun bounty "BTC Ledger: Trade 3 Assets, Keep the Most
BTC" (`u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`).

A bot that trades ETH, SOL and RAY against BTC on 15-minute candles. It
buys only on a **confirmed multi-asset breakout** (at least 2 of 3 assets
with 12h momentum above +1.5% and a close clearing the 48-bar high by
0.5%), rides the move on a 5% trailing stop, and stays flat in BTC the rest
of the time under a 3% drawdown guard. See `STRATEGY.md` for the full
rules and verification numbers.

## Files

- `main.ts` — the entrypoint. Node 22.18+, no dependencies. Reads JSON
  candles on stdin, writes one decision per line on stdout.
- `STRATEGY.md` — how the bot decides, and the verified results.
- `LICENSE` — MIT.

## Local grade

From the unpacked kit directory:

```
node cli/makefun.mjs grade-local --kit . --bot <path-to-this-repo> --driver process
```

Practice window (Dec 1–4, 2026): final **1.0668 BTC**, score **1.0445**,
worst drawdown 2.09%, 2 filled trades.
