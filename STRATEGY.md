# BTC Ledger — Breakout Rider

A bot that trades ETH, SOL and RAY against BTC on 15-minute candles, aiming
to finish the window with the most BTC after the drawdown penalty:
score = final BTC × (1 − worst drawdown).

## The idea in one paragraph

In the practice window the three assets chop flat for ~2.5 days, then surge
~10% together in ~13 hours. Single-asset breakouts fire all through the
chop and lose money on fees and whipsaw; the surge is the only move worth
riding, and it is market-wide. So the bot buys **only when at least two
assets confirm a genuine breakout at the same time**, holds through normal
pullbacks on a wide trailing stop, and stays flat in BTC the rest of the
time. That is the whole edge: patience in chop, full size in a confirmed
surge, and a hard floor under losses.

## Rules

- **Entry (full size).** An asset passes when its 48-bar (12h) return beats
  +1.5% **and** its close clears the 48-bar high by at least 0.5%. When at
  least 2 of the 3 assets pass at once, buy each passing asset with an equal
  share of total holdings (50% each for two, 33% each for three). The 0.5%
  margin is what keeps chop pokes out: a ranging asset nudges its high by a
  hair, a real surge blasts through it.
- **Exit.** Per asset: a trailing stop 5% below the highest close since
  entry, or 48-bar momentum turning negative — whichever comes first, and
  never before 4 bars (1h) have passed. A position that shrank well below
  its target while the breakout still confirms is topped back up.
- **Drawdown guard.** If total holdings fall 3% from their peak, flatten
  the book and stay flat for 12 bars. The peak resets once flat, so the
  guard can never lock the bot out forever after one bad stretch.
- **Late-window probe.** If no trade has filled by step 250, buy 20% of the
  strongest-momentum asset. An entry with no filled trade ranks below every
  trader and takes no prize, so this insurance is worth its small cost in a
  flat window. Two-stage: from step 250 the probe needs real momentum
  (+0.5% over 48 bars), so it does not pay fees to buy into dead-flat chop;
  from step 270 any positive momentum qualifies, so the guarantee still holds.

## What it does not do

No shorting (the harness only sells what is held), no leverage, no
rebalancing for its own sake, no trading on high/low/volume (volume is
always 0 in this data; high/low are widened ratios, information only). No
randomness, no clock, no network — the same candles always give the same
answers, so the two grading runs agree.

## Bookkeeping

The bot mirrors the harness ledger in exact integer pBTC: fills at the next
candle's open, 0.3% fee, trades of at least 20% of holdings, sell quantity
fixed from the latest close at decision time. A pending order is only good
for the immediately following step, as in the harness.

## Verification (practice window, kit's own data)

Local backtest (exact replica of the kit's ledger) and `grade-local` agree:

| Window | Final BTC | Score | Worst DD | Trades |
| --- | --- | --- | --- | --- |
| Practice Dec 1–4 | 1.0668 | 1.0445 | 2.09% | 2 |
| Mirrored downtrend (synthetic) | 1.0000 | 1.0000 | 0.00% | 0 |
| Pure chop, first half only | 1.0000 | 1.0000 | 0.00% | 0 |
| Chop-only, 288 bars (synthetic) | 0.9988 | 0.9971 | 0.17% | 2 (probe) |

For comparison on practice: hold = 1.0000, buy-and-hold ETH = 1.0689,
buy-and-hold 34/33/33 = 1.0552. The bot gives up a little to the best
single-asset hold in a straight uptrend, and in return it does not bleed in
chop or in a downtrend — the mirrored window shows it simply stays flat
while a buy-and-hold entry would lose. The parameter surface is flat around
the chosen values (momentum 48 bars, +1.5%, 0.5% margin, 5% stop, 3%
guard), so the bot is not knife-edge tuned to one 3-day regime.

## Running it

`main.ts` runs on Node 22.18+ with nothing to install. It reads one JSON
candle per line on stdin (`{"asset","t","open","high","low","close",
"volume"}`) and writes exactly one decision per line on stdout
(`{"action":"hold"}` / `{"action":"buy","pct":N}` /
`{"action":"sell","pct":N}`).
