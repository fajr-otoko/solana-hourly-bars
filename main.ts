// Entry point: speaks agent-fun/bars-replay/v1 on stdin/stdout via the
// vendored shim. Strategy lives in strategy.ts.
import { runBars } from './vendor/makefun-bars.ts';
import { HourlyBarsBot } from './strategy.ts';

const bot = new HourlyBarsBot();

await runBars({
  onBatch(state) {
    return bot.onBatch(state);
  },
});
