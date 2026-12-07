// Breakout Rider — a confirmed-momentum BTC ledger bot.
//
// The window this competition replays is 288 fifteen-minute candles of three
// assets quoted in BTC (ETH, SOL, RAY). In the practice window those assets
// spend ~2.5 days chopping flat and then surge ~10% together in ~13 hours.
// Single-asset breakouts fire all through the chop and lose money; the surge
// is the one move worth riding, and it is market-wide. So this bot only buys
// when at least TWO assets confirm a genuine breakout at the same time, and
// it exits on a wide trailing stop or when momentum dies. In chop it stays
// flat in BTC — except for one small late-window probe trade, because an
// entry with no filled trade takes no prize at all.
//
// All money math is exact BigInt in pBTC (10^-12 BTC), the same units the
// harness uses: value(q, p) = floor(q * p / 10^12), fee 0.3% per trade,
// every trade at least 20% of total holdings. Momentum and breakout tests
// are plain floating-point ratios of closes, as the prices themselves are
// what matters there, not sub-pBTC rounding.
//
// Deterministic: no randomness, no time, no network, no state outside this
// process. The same candles always produce the same answers.

import * as readline from "node:readline";

// ---------------------------------------------------------------------------
// Units and fees (exact integers, mirroring the harness).
// ---------------------------------------------------------------------------

const PBTC = 10n ** 12n; // pBTC per BTC; also 10^-12 units per whole asset unit.
const FEE_NUM = 9970n; // keep 99.7% after the 0.3% fee.
const FEE_DEN = 10000n;
const START_BTC = 1_000_000_000_000n; // 1 BTC in pBTC.

function value(qty: bigint, price: bigint): bigint {
  return (qty * price) / PBTC;
}

function afterFee(amount: bigint): bigint {
  return (amount * FEE_NUM) / FEE_DEN;
}

// ---------------------------------------------------------------------------
// Tuned parameters. Chosen by sweeping the practice window plus three
// synthetic stress windows (mirrored downtrend, surge-first rotation, pure
// chop) and keeping the setting that wins on practice without ever firing a
// false breakout in the stress windows. The score surface is flat around
// these values, so the bot is not knife-edge tuned to one 3-day regime.
// ---------------------------------------------------------------------------

const ASSETS = ["ETH", "SOL", "RAY"] as const;
type Asset = (typeof ASSETS)[number];

const MOM_N = 48; // 12h momentum window (48 x 15min bars).
const MOM_THR = 0.015; // 48-bar return must beat +1.5%.
const N_BREAK = 48; // breakout looks back 48 closes.
const BREAKOUT_MARGIN = 1.005; // close must clear the 48-bar high by 0.5%.
const MIN_CONFIRM = 2; // at least 2 assets must pass at once.
const STOP_PCT = 5; // trailing stop: 5% below the peak close since entry.
const DD_GUARD_PCT = 3; // equity drawdown guard: 3% from the peak.
const COOLDOWN = 12; // bars to stay flat after the guard fires (3h).
const MIN_HOLD = 4; // bars before a stop may exit a fresh position (1h).
const PROBE_STEP = 250; // if still no trade by here, buy a small probe.
const PROBE_PCT = 20; // probe size: the 20% minimum trade.
const PROBE_MOM_THR = 0.005; // early probe needs real momentum (+0.5%).
const PROBE_LATE_STEP = 270; // after here, any positive momentum qualifies.
const WARMUP = Math.max(MOM_N, N_BREAK) + 1; // closes needed before deciding.

// ---------------------------------------------------------------------------
// Bot-side ledger: mirrors the harness exactly (fills at the next candle's
// open, 0.3% fee, 20%-of-holdings minimum, sell quantity fixed from the
// latest close at decision time). A pending order is only good for the
// immediately following step — the harness drops one whose asset has no
// candle there — so an order whose step is older than that is discarded.
// ---------------------------------------------------------------------------

interface Pending {
  asset: Asset;
  side: "buy" | "sell";
  amount: bigint; // buy: pBTC to spend; sell: asset quantity to sell.
  step: number; // step the decision was made on.
}

class Ledger {
  btc = START_BTC;
  qty = new Map<Asset, bigint>(ASSETS.map((a) => [a, 0n]));
  latest = new Map<Asset, bigint>();
  pending: Pending[] = [];

  equity(): bigint {
    let e = this.btc;
    for (const a of ASSETS) {
      const q = this.qty.get(a)!;
      const p = this.latest.get(a);
      if (q > 0n && p !== undefined) e += value(q, p);
    }
    return e;
  }

  positionValue(a: Asset): bigint {
    const q = this.qty.get(a)!;
    const p = this.latest.get(a);
    return q > 0n && p !== undefined ? value(q, p) : 0n;
  }

  // BTC free to spend: balance less buys still waiting to fill.
  availableBtc(): bigint {
    let waiting = 0n;
    for (const p of this.pending) if (p.side === "buy") waiting += p.amount;
    return this.btc - waiting;
  }

  // Settle this asset's pending orders at this candle's open. Returns the
  // quantity bought (0 when nothing filled).
  settle(a: Asset, open: bigint, step: number): bigint {
    let bought = 0n;
    const rest: Pending[] = [];
    for (const p of this.pending) {
      if (p.asset !== a) {
        rest.push(p);
        continue;
      }
      if (p.step + 1 !== step) continue; // harness already dropped it.
      if (p.side === "buy") {
        const q = (afterFee(p.amount) * PBTC) / open;
        if (q > 0n) {
          this.btc -= p.amount;
          this.qty.set(a, this.qty.get(a)! + q);
          bought += q;
        }
      } else {
        const gross = value(p.amount, open);
        this.btc += afterFee(gross);
        this.qty.set(a, this.qty.get(a)! - p.amount);
      }
    }
    this.pending = rest;
    return bought;
  }
}

// ---------------------------------------------------------------------------
// The strategy.
// ---------------------------------------------------------------------------

class BreakoutRider {
  private ledger = new Ledger();
  private closes = new Map<Asset, number[]>(ASSETS.map((a) => [a, []]));
  private entryStep = new Map<Asset, number>();
  private peakClose = new Map<Asset, number>();
  private peak = START_BTC; // peak total holdings, for the drawdown guard.
  private flatUntil = -1;
  private tradesMade = 0; // filled buys; the prize needs at least one.
  private step = -1; // 15-minute step index, counted by distinct close times.
  private lastT = -1;

  private momentum(a: Asset, n: number): number {
    const h = this.closes.get(a)!;
    if (h.length < n + 1) return 0;
    return h[h.length - 1] / h[h.length - 1 - n] - 1;
  }

  // Full breakout test: strong 12h momentum AND a close that clears the
  // 48-bar high by half a percent. The margin is what keeps chop pokes out:
  // a ranging asset nudges its high by a hair; a real surge blasts through.
  private passesFull(a: Asset): boolean {
    const h = this.closes.get(a)!;
    if (h.length < WARMUP) return false;
    if (this.momentum(a, MOM_N) <= MOM_THR) return false;
    let hi = 0;
    for (let i = h.length - N_BREAK - 1; i < h.length - 1; i++) {
      if (h[i] > hi) hi = h[i];
    }
    return h[h.length - 1] > hi * BREAKOUT_MARGIN;
  }

  private affordPct(equity: bigint): number {
    if (equity <= 0n) return 0;
    return Number((this.ledger.availableBtc() * 100n) / equity);
  }

  private recordBuy(a: Asset, equity: bigint, pct: number): void {
    const amount = (equity * BigInt(pct)) / 100n;
    this.ledger.pending.push({ asset: a, side: "buy", amount, step: this.step });
  }

  // Returns true when a sell order was actually recorded.
  private recordSell(a: Asset, equity: bigint, pct: number): boolean {
    const want = (equity * BigInt(pct)) / 100n;
    const latest = this.ledger.latest.get(a);
    if (latest === undefined) return false;
    const q = (want * PBTC) / latest;
    let selling = 0n;
    for (const p of this.ledger.pending) {
      if (p.side === "sell" && p.asset === a) selling += p.amount;
    }
    const left = this.ledger.qty.get(a)! - selling;
    if (left <= 0n || q <= 0n) return false;
    this.ledger.pending.push({
      asset: a,
      side: "sell",
      amount: q >= left ? left : q,
      step: this.step,
    });
    return true;
  }

  decide(asset: Asset, t: number, open: bigint, close: bigint): string {
    if (t !== this.lastT) {
      this.step += 1;
      this.lastT = t;
    }
    const step = this.step;
    const st = this.ledger;

    // 1. Settle fills for this asset at this candle's open.
    const bought = st.settle(asset, open, step);
    if (bought > 0n) {
      this.tradesMade += 1;
      this.entryStep.set(asset, step);
      this.peakClose.set(asset, Number(open));
    }

    // 2. Record the close and recompute total holdings.
    st.latest.set(asset, close);
    const closes = this.closes.get(asset)!;
    closes.push(Number(close));
    const equity = st.equity();
    if (equity > this.peak) this.peak = equity;

    // 3. Warm-up: need a full lookback before any signal means anything.
    if (closes.length < WARMUP) return hold();

    const posVal = st.positionValue(asset);
    const curPct = equity > 0n ? Number((posVal * 100n) / equity) : 0;
    const invested = equity - st.btc > 0n;
    if (posVal > 0n && Number(close) > this.peakClose.get(asset)!) {
      this.peakClose.set(asset, Number(close));
    }

    // 4. Drawdown guard: a 3% fall from the peak equity flattens the book.
    //    The peak resets once flat so the guard cannot lock the bot out
    //    forever after one bad stretch.
    if (invested && equity * 100n < this.peak * BigInt(100 - DD_GUARD_PCT)) {
      if (posVal > 0n) {
        return this.recordSell(asset, equity, 100) ? sell(100) : hold();
      }
      this.peak = equity;
      this.flatUntil = step + COOLDOWN;
      return hold();
    }

    // 5. A held position: exit on a trailing stop or dead momentum, else
    //    top it up toward the full target when it has shrunk well below it.
    if (posVal > 0n) {
      const held = step - (this.entryStep.get(asset) ?? -1e9);
      const stopHit =
        close * 100n <
        BigInt(this.peakClose.get(asset)!) * BigInt(100 - STOP_PCT);
      const momDead = this.momentum(asset, MOM_N) < 0;
      if ((stopHit || momDead) && held >= MIN_HOLD) {
        return this.recordSell(asset, equity, 100) ? sell(100) : hold();
      }
      const passing = ASSETS.filter((b) => this.passesFull(b));
      let desired = 0;
      if (passing.includes(asset) && passing.length >= MIN_CONFIRM) {
        desired = Math.max(20, Math.min(100, Math.round(100 / passing.length)));
      }
      if (desired > curPct && desired - curPct >= 20) {
        const pct = Math.min(desired - curPct, this.affordPct(equity));
        if (pct >= 20) {
          this.recordBuy(asset, equity, pct);
          return buy(pct);
        }
      }
      return hold();
    }

    // 6. Flat in this asset: enter only on a confirmed breakout.
    if (step < this.flatUntil) return hold();
    const passing = ASSETS.filter((b) => this.passesFull(b));
    if (passing.includes(asset) && passing.length >= MIN_CONFIRM) {
      const desired = Math.max(20, Math.min(100, Math.round(100 / passing.length)));
      const pct = Math.min(desired, this.affordPct(equity));
      if (pct >= 20) {
        this.recordBuy(asset, equity, pct);
        return buy(pct);
      }
    }

    // 7. Late-window probe: never finish with zero filled trades, or the
    //    entry ranks below every trader and takes no prize. A small position
    //    in the strongest asset costs little if the window stays flat. The probe
    //    is two-stage: from step 250 it needs real momentum (+0.5%), so it does
    //    not pay fees to buy into dead-flat chop; from step 270 any positive
    //    momentum qualifies, so the no-zero-trade guarantee still holds.
    if (this.tradesMade === 0 && step >= PROBE_STEP) {
      let best: Asset = ASSETS[0];
      let bestMom = -Infinity;
      for (const b of ASSETS) {
        const m = this.momentum(b, MOM_N);
        if (m > bestMom) {
          bestMom = m;
          best = b;
        }
      }
      if (asset === best && bestMom > 0 && (step >= PROBE_LATE_STEP || bestMom >= PROBE_MOM_THR)) {
        const pct = Math.min(PROBE_PCT, this.affordPct(equity));
        if (pct >= 20) {
          this.recordBuy(asset, equity, pct);
          return buy(pct);
        }
      }
    }
    return hold();
  }
}

function hold(): string {
  return '{"action":"hold"}';
}

function buy(pct: number): string {
  return `{"action":"buy","pct":${pct}}`;
}

function sell(pct: number): string {
  return `{"action":"sell","pct":${pct}}`;
}

// ---------------------------------------------------------------------------
// Line protocol: one JSON line in per candle, exactly one JSON line out.
// ---------------------------------------------------------------------------

const bot = new BreakoutRider();
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", (line: string) => {
  let answer = hold();
  try {
    const cd = JSON.parse(line) as {
      asset?: unknown;
      t?: unknown;
      open?: unknown;
      close?: unknown;
    };
    if (
      typeof cd.asset === "string" &&
      (ASSETS as readonly string[]).includes(cd.asset) &&
      typeof cd.t === "number" &&
      typeof cd.open === "string" &&
      typeof cd.close === "string"
    ) {
      answer = bot.decide(
        cd.asset as Asset,
        cd.t,
        BigInt(cd.open),
        BigInt(cd.close),
      );
    }
  } catch {
    // A line that is not JSON counts as a hold; never crash the run.
    answer = hold();
  }
  process.stdout.write(answer + "\n");
});
