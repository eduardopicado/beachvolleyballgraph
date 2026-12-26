/**
 * Yield between batches so a slow phone can process input while the forces
 * settle. No intermediate positions are painted, even with reduced motion.
 * A new filter or an unmount cancels the outstanding batch.
 */
export function warmup(tick: () => void, count: number, ready: () => void) {
  let cancelled = false;
  function batch() {
    if (cancelled) return;
    const deadline = performance.now() + 12;
    do {
      tick();
      count--;
    } while (count > 0 && performance.now() < deadline);
    if (count === 0) return ready();
    // Avoid the minimum delay imposed on nested timers where possible.
    if (typeof globalThis.scheduler?.yield === 'function') void scheduler.yield().then(batch);
    else setTimeout(batch, 0);
  }
  batch();
  return () => { cancelled = true; };
}
