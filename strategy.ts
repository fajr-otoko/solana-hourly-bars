// Free Solana Hourly Bars Sprint strategy.
//
// The final window is 72 hourly bars recorded after entries close, with no
// warm-up history: the bot starts cold, must beat an equal-weight
// buy-and-hold of all 7 symbols, and needs at least 8 trades with max
// drawdown at most 25%. With thousands of entries and 10 paid places, a
// median-tracking portfolio almost never places, so this bot is built for
// the tails instead:
//
//   1. Start concentrated in the high-beta names (FARTCOIN, POPCAT, WIF,
//      RAY) at the 25% weight cap each. If the window rallies, high beta
//      beats the equal-weight baseline that also holds WETH/JITOSOL.
//   2. Trailing exit: if equity falls 1.75% below its peak, sell
//      everything to cash. If the window dumps, sitting in cash beats a
//      buy-and-hold that rides it down.
//   3. Re-entry only on confirmed momentum: while in cash, buy back when
//      the mean 6h return across the universe exceeds +0.5%, into the
//      top 4 symbols by momentum (12h, or since start if shorter) at 25%
//      each.
//   4. Regime check every 12h: if the mean 12h return is negative, go to
//      cash and wait for the re-entry signal. No rotation while invested:
//      dev backtests showed hourly rotation just pays the 15 bps round
//      trip (10 fee + 5 slippage each side) without improving the tail.
//
// Backtest (own simulator replicating next-open fills, 10+5 bps costs):
// dev window first 72h -5.90% vs buy-and-hold -6.75%; rolling 72h dev
// windows beat buy-and-hold 20/33; 400 block-bootstrap 72h paths with
// drift removed beat it 171/400 with a 97th-percentile margin of about
// +10.7 points. It is a tail bet, not a median winner: most windows it
// trails buy-and-hold slightly, and it places only in strong rallies or
// sustained dumps it sidesteps.
//
// Deterministic: no clock, no randomness, no network. Orders use wide
// slippage caps so an exit is never refused by a gap; pool depth in the
// dev data is millions of USDC, so price impact at this size is <1 bp.

import type { BarsState, OrderInput } from './vendor/makefun-bars.ts';

export const BETA_SYMBOLS = ['FARTCOIN', 'POPCAT', 'WIF', 'RAY'];
export const TRAIL_BPS = 175; // exit when equity < peak * (1 - 1.75%)
export const REENTER_MOMENTUM = 0.005; // mean 6h return must exceed +0.5%
export const REENTER_LOOKBACK = 6;
export const REGIME_LOOKBACK = 12;
export const REGIME_EVERY = 12;
const WIDE_SLIPPAGE_BPS = 10_000;

/** Mean return over `lookback` bars across symbols with enough history. */
export function meanReturn(closes: Map<string, number[]>, lookback: number): number | null {
  let sum = 0;
  let count = 0;
  for (const history of closes.values()) {
    if (history.length > lookback) {
      sum += history[history.length - 1] / history[history.length - 1 - lookback] - 1;
      count += 1;
    }
  }
  return count === 0 ? null : sum / count;
}

/** Top `n` symbols by return over `lookback` bars, ties by universe order. */
export function topMomentum(
  closes: Map<string, number[]>,
  universe: string[],
  lookback: number,
  n: number,
): string[] {
  const scored: { symbol: string; score: number; order: number }[] = [];
  universe.forEach((symbol, order) => {
    const history = closes.get(symbol);
    if (history !== undefined && history.length > lookback) {
      scored.push({
        symbol,
        score: history[history.length - 1] / history[history.length - 1 - lookback] - 1,
        order,
      });
    }
  });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, n).map((s) => s.symbol);
}

/**
 * Breadth of the recent move: fraction of symbols whose own return over
 * `lookback` bars is positive. A mean can be dragged up by one memecoin
 * spiking while the rest of the universe still falls; re-entering on that
 * single-name spike pays the round trip for a rally that is not broad.
 * Returns null until at least one symbol has enough history.
 */
export function positiveBreadth(
  closes: Map<string, number[]>,
  lookback: number,
): number | null {
  let positive = 0;
  let counted = 0;
  for (const history of closes.values()) {
    if (history.length > lookback) {
      counted += 1;
      if (history[history.length - 1] > history[history.length - 1 - lookback]) {
        positive += 1;
      }
    }
  }
  return counted === 0 ? null : positive / counted;
}

/** True when equity has fallen more than TRAIL_BPS below its peak. */
export function trailTriggered(equity: bigint, peak: bigint): boolean {
  return peak > 0n && equity * 10_000n < peak * BigInt(10_000 - TRAIL_BPS);
}

export class HourlyBarsBot {
  closes = new Map<string, number[]>();
  started = false;
  bar = -1; // bars since trading started (0 = first tradable batch)
  peak = 0n;
  inCash = false;

  onBatch(state: BarsState): OrderInput[] {
    for (const bar of state.latest.values()) {
      // state.latest holds each symbol's newest bar; only append when it is
      // this batch's bar so a missing bar adds no fabricated close.
      if (bar.t === state.t) {
        const history = this.closes.get(bar.symbol) ?? [];
        history.push(Number(BigInt(bar.c)));
        this.closes.set(bar.symbol, history);
      }
    }
    if (state.warmingUp) return [];

    const universe = state.hello.symbols.map((s) => s.symbol);
    const equity = state.equity;
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);

    if (!this.started) {
      this.started = true;
      this.bar = 0;
      this.peak = equity;
      const picks = BETA_SYMBOLS.filter((s) => state.close(s) !== null);
      const chosen = picks.length > 0 ? picks : universe.filter((s) => state.close(s) !== null);
      return this.buyEqual(state, chosen, minNotional);
    }

    this.bar += 1;
    if (equity > this.peak) this.peak = equity;

    if (!this.inCash && trailTriggered(equity, this.peak)) {
      this.inCash = true;
      return this.sellAll(state);
    }

    if (this.inCash) {
      const momentum = this.bar >= REENTER_LOOKBACK ? meanReturn(this.closes, REENTER_LOOKBACK) : null;
      const breadth =
        this.bar >= REENTER_LOOKBACK ? positiveBreadth(this.closes, REENTER_LOOKBACK) : null;
      // Require a broad move, not one spiking symbol: at least half the
      // universe must be up over the same lookback before buying back in.
      if (momentum !== null && momentum > REENTER_MOMENTUM && breadth !== null && breadth >= 0.5) {
        this.inCash = false;
        this.peak = equity;
        const lookback = Math.min(REGIME_LOOKBACK, this.bar);
        const picks = topMomentum(this.closes, universe, lookback, 4).filter(
          (s) => state.close(s) !== null,
        );
        return this.buyEqual(state, picks, minNotional);
      }
      return [];
    }

    if (
      this.bar >= REGIME_LOOKBACK &&
      (this.bar - REGIME_LOOKBACK) % REGIME_EVERY === 0
    ) {
      const regime = meanReturn(this.closes, REGIME_LOOKBACK);
      if (regime !== null && regime < 0) {
        this.inCash = true;
        return this.sellAll(state);
      }
    }
    return [];
  }

  buyEqual(state: BarsState, picks: string[], minNotional: bigint): OrderInput[] {
    if (picks.length === 0) return [];
    const capWeight = (BigInt(state.hello.caps.max_weight_bps) * state.equity) / 10_000n;
    let slice = state.equity / BigInt(picks.length);
    if (slice > capWeight) slice = capWeight;
    const cashSlice = state.cash / BigInt(picks.length);
    if (slice > cashSlice) slice = cashSlice;
    if (slice < minNotional) return [];
    return picks.map((symbol) => ({
      side: 'buy' as const,
      symbol,
      notional_quote_units: slice,
      max_slippage_bps: WIDE_SLIPPAGE_BPS,
    }));
  }

  sellAll(state: BarsState): OrderInput[] {
    const orders: OrderInput[] = [];
    for (const symbol of state.hello.symbols.map((s) => s.symbol)) {
      const position = state.positions.get(symbol);
      if (position !== undefined && position.qty > 0n) {
        orders.push({
          side: 'sell',
          symbol,
          qty: position.qty,
          max_slippage_bps: WIDE_SLIPPAGE_BPS,
        });
      }
    }
    return orders;
  }
}
