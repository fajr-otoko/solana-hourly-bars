// Run: node test_strategy.ts
import assert from 'node:assert';
import { HourlyBarsBot, meanReturn, topMomentum, trailTriggered } from './strategy.ts';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

check('meanReturn averages symbols with enough history', () => {
  const closes = new Map([
    ['A', [100, 110]],
    ['B', [100, 90]],
    ['C', [100]],
  ]);
  assert.ok(Math.abs((meanReturn(closes, 1) ?? 0) - 0) < 1e-12);
  assert.equal(meanReturn(closes, 5), null);
});

check('topMomentum ranks by lookback return, ties by universe order', () => {
  const closes = new Map([
    ['A', [100, 120]],
    ['B', [100, 110]],
    ['C', [100, 110]],
    ['D', [100, 90]],
  ]);
  assert.deepEqual(topMomentum(closes, ['A', 'B', 'C', 'D'], 1, 3), ['A', 'B', 'C']);
});

check('trailTriggered at 1.75% below peak', () => {
  assert.equal(trailTriggered(9826n, 10000n), false);
  assert.equal(trailTriggered(9824n, 10000n), true);
  assert.equal(trailTriggered(10000n, 10000n), false);
});

// Minimal fake BarsState for bot flow tests.
function fakeState(opts: {
  t: number;
  closes: Record<string, number>;
  equity: bigint;
  cash: bigint;
  positions?: Record<string, bigint>;
}) {
  const symbols = Object.keys(opts.closes);
  return {
    t: opts.t,
    warmingUp: false,
    equity: opts.equity,
    cash: opts.cash,
    hello: {
      symbols: symbols.map((symbol) => ({ symbol })),
      caps: { max_weight_bps: 2500 },
      fees: { min_notional_quote_units: '1000000' },
    },
    latest: new Map(
      symbols.map((symbol) => [
        symbol,
        { symbol, t: opts.t, c: String(opts.closes[symbol]) },
      ]),
    ),
    positions: new Map(
      Object.entries(opts.positions ?? {}).map(([symbol, qty]) => [symbol, { qty, cost: 0n }]),
    ),
    close(symbol: string) {
      return symbol in opts.closes ? BigInt(opts.closes[symbol]) : null;
    },
  } as never;
}

const UNIVERSE = ['FARTCOIN', 'JITOSOL', 'POPCAT', 'RAY', 'SOL', 'WETH', 'WIF'];
function closesAt(price: number, overrides: Record<string, number> = {}) {
  const out: Record<string, number> = {};
  for (const s of UNIVERSE) out[s] = overrides[s] ?? price;
  return out;
}

check('bot starts concentrated in high-beta names at 25% each', () => {
  const bot = new HourlyBarsBot();
  const orders = bot.onBatch(
    fakeState({ t: 1, closes: closesAt(100), equity: 10_000_000_000n, cash: 10_000_000_000n }),
  ) as { symbol: string; notional_quote_units: bigint }[];
  assert.deepEqual(orders.map((o) => o.symbol), ['FARTCOIN', 'POPCAT', 'WIF', 'RAY']);
  assert.ok(orders.every((o) => o.notional_quote_units === 2_500_000_000n));
});

check('bot exits to cash on trailing stop, re-enters on momentum', () => {
  const bot = new HourlyBarsBot();
  bot.onBatch(fakeState({ t: 1, closes: closesAt(100), equity: 10_000_000_000n, cash: 10_000_000_000n }));
  // Equity drops 2% below peak: sell everything held.
  const sells = bot.onBatch(
    fakeState({
      t: 2,
      closes: closesAt(98),
      equity: 9_800_000_000n,
      cash: 0n,
      positions: { FARTCOIN: 10n, POPCAT: 10n, WIF: 10n, RAY: 10n },
    }),
  ) as { side: string }[];
  assert.equal(sells.length, 4);
  assert.ok(sells.every((o) => o.side === 'sell'));
  // Flat bars while in cash: no orders until 6h momentum confirms.
  for (let t = 3; t <= 7; t += 1) {
    const orders = bot.onBatch(
      fakeState({ t, closes: closesAt(98), equity: 9_800_000_000n, cash: 9_800_000_000n }),
    );
    assert.equal(orders.length, 0);
  }
  // Strong bounce: mean 6h return > +0.5%, re-enter top 4 momentum.
  const buys = bot.onBatch(
    fakeState({
      t: 8,
      closes: closesAt(100, { FARTCOIN: 110, POPCAT: 108, WIF: 106, RAY: 104 }),
      equity: 9_800_000_000n,
      cash: 9_800_000_000n,
    }),
  ) as { side: string; symbol: string }[];
  assert.equal(buys.length, 4);
  assert.ok(buys.every((o) => o.side === 'buy'));
  assert.equal(buys[0].symbol, 'FARTCOIN');
});

console.log(`${passed} passed`);
