import { afterEach, expect, test, vi } from 'vitest';
import { warmup } from './warmup';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test.each([130, 330])('yields during %i ticks and paints only once at the end', (count) => {
  vi.useFakeTimers();
  let ticks = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => ticks * 5);
  const ready = vi.fn();
  warmup(() => ticks++, count, ready);
  expect(ticks).toBeGreaterThan(0);
  expect(ticks).toBeLessThan(count);
  expect(ready).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(ticks).toBe(count);
  expect(ready).toHaveBeenCalledTimes(1);
});

test('replacing a layout stops old ticks and prevents a stale paint', () => {
  vi.useFakeTimers();
  let ticks = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => ticks * 20);
  const ready = vi.fn();
  const cancel = warmup(() => ticks++, 130, ready);
  cancel();
  vi.runAllTimers();
  expect(ticks).toBe(1);
  expect(ready).not.toHaveBeenCalled();
});
