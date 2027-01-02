import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { warmup } from './warmup';

/**
 * A channel whose turns the test hands out. Node's own gives a port every
 * message it has in one go, unlike a browser, so it cannot show one batch from
 * the next. That other work gets in between, e2e/graph-swap.spec.ts shows.
 */
let waiting: (() => void)[] = [];
class Channel {
  port1: { onmessage: (() => void) | null; close: () => void } = { onmessage: null, close: () => undefined };
  port2 = { postMessage: () => void waiting.push(() => this.port1.onmessage?.()) };
}
const turn = () => waiting.shift()?.();

let ticks = 0;
beforeEach(() => {
  waiting = [];
  ticks = 0;
  vi.stubGlobal('MessageChannel', Channel);
  // Five milliseconds a tick.
  vi.spyOn(performance, 'now').mockImplementation(() => ticks * 5);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test.each([130, 330])('takes %i ticks a few at a time, and is ready once, at the end', (count) => {
  const ready = vi.fn();
  warmup(() => ticks++, count, ready);
  expect(ticks, 'held up what started it').toBe(0);

  const batches: number[] = [];
  while (waiting.length > 0) {
    expect(ready).not.toHaveBeenCalled();
    const before = ticks;
    turn();
    batches.push(ticks - before);
  }
  expect(ticks).toBe(count);
  expect(ready).toHaveBeenCalledTimes(1);
  // Three ticks pass the 12ms a batch has.
  expect(Math.max(...batches)).toBe(3);
});

test('stopped, it neither ticks again nor is ever ready', () => {
  const ready = vi.fn();
  const stop = warmup(() => ticks++, 130, ready);
  turn();
  stop();
  while (waiting.length > 0) turn();
  expect(ticks).toBe(3);
  expect(ready).not.toHaveBeenCalled();
});
