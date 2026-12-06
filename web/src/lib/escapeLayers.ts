/**
 * What Escape closes: the innermost thing the reader opened, and only that.
 *
 * The graph page has five things Escape closes — the player card, and over
 * it the tournament panel, the portrait, the search list and the help tip —
 * and each used to listen for the key itself. Which one won was decided by
 * where each listener sat: the card on `window` in the bubble phase, the
 * panel and the portrait on `document` in the capture phase, the search list
 * on its input with `stopPropagation`, the help tip on `document` with
 * `stopPropagation`. It worked, and four comments recorded how it had not:
 * one Escape closing the help tip and the card together, and, for a card
 * opened from a link, taking the reader back off the page.
 *
 * Now each is a layer. Opening pushes it, closing pops it, and one listener
 * hands Escape to the top of the stack. A new overlay gets this by declaring
 * itself, not by choosing a phase.
 *
 * Focus is not handled here. Where it goes on close differs by layer, and
 * the tournament panel and the portrait each carry a documented race with
 * the card that their own effects resolve.
 */

import { useLayoutEffect, useRef } from 'react';

export interface LayerStack {
  /** Adds a layer on top; the returned function removes it, from wherever it is. */
  push(onEscape: () => void): () => void;
  /** Closes the top layer. False when there is none, and the key is not ours. */
  escape(): boolean;
  readonly size: number;
}

export function createLayerStack(): LayerStack {
  const layers: { onEscape: () => void }[] = [];
  return {
    push(onEscape) {
      const layer = { onEscape };
      layers.push(layer);
      return () => {
        const at = layers.indexOf(layer);
        if (at >= 0) layers.splice(at, 1);
      };
    },
    escape() {
      const top = layers[layers.length - 1];
      if (!top) return false;
      top.onEscape();
      return true;
    },
    get size() {
      return layers.length;
    },
  };
}

const stack = createLayerStack();

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing) return;
  // Capture phase on `window`, ahead of every other listener, and stopped
  // once a layer takes it: one press, one thing closed.
  if (stack.escape()) event.stopPropagation();
}

/**
 * Makes this component a layer while `open`: Escape calls `onEscape` when
 * nothing opened after it is still open. Layers stack in the order they
 * open, which is the order they are drawn over each other.
 */
export function useEscapeLayer(open: boolean, onEscape: () => void) {
  // The latest handler, so a new closure each render does not re-stack.
  const handler = useRef(onEscape);
  useLayoutEffect(() => {
    handler.current = onEscape;
  });

  // A layout effect, so the layer is live in the commit that draws it, before
  // the browser paints it. A passive effect runs after the paint, in one pass
  // with every other effect on the page, the graph's warm-up among them: a
  // card drawn on arrival, from a link with `?player=`, could be on screen
  // with Escape doing nothing yet. routing.spec's test of exactly that failed
  // 5 times in 30.
  useLayoutEffect(() => {
    if (!open) return;
    if (stack.size === 0) window.addEventListener('keydown', onKeyDown, true);
    const pop = stack.push(() => handler.current());
    return () => {
      pop();
      if (stack.size === 0) window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);
}
