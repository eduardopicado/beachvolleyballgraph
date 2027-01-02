/**
 * Lay a graph out in batches, with room between them for whatever else the
 * page has to do: a tap, a frame, a newer graph's data arriving. Nothing is
 * painted on the way. `ready` is called once, at the end, and not at all after
 * the function returned has been called.
 *
 * Between batches it takes its turn through a message channel, which has
 * neither fault of the other two ways. Nested timers are held 4ms apart.
 * `scheduler.yield()` goes ahead of everything but input in Chrome, so an
 * answer from the network waited for the whole layout: choose one country and
 * then another, and the first was always drawn on the way.
 */

/** How long a batch may hold the page, in milliseconds: with a frame's own work, about one frame. */
const BATCH_MS = 12;

export function warmup(tick: () => void, count: number, ready: () => void): () => void {
  const { port1, port2 } = new MessageChannel();
  const stop = () => {
    port1.onmessage = null;
    port1.close();
  };
  const batch = () => {
    const deadline = performance.now() + BATCH_MS;
    do {
      tick();
      count--;
    } while (count > 0 && performance.now() < deadline);
    if (count > 0) {
      port2.postMessage(null);
      return;
    }
    stop();
    ready();
  };
  port1.onmessage = batch;
  port2.postMessage(null);
  return stop;
}
