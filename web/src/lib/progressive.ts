/**
 * A picture opened large: the small copy already in cache, painted at once,
 * and the large one faded over it when it lands. Either can fail on its own.
 *
 * Two viewers do this — the player's portrait and a tournament's photograph —
 * and they were written apart. The portrait held three booleans (sharp, large
 * failed, small failed): eight combinations, two of them impossible (sharp and
 * failed at once). The photograph held one, `sharp`, and had no failure at
 * all. A thumbnail that failed took the box's height with it, and the large
 * photograph, placed over that box, loaded into what was left: the 20 px a
 * broken image keeps in Chrome, measured at 1200 px wide. A large one that failed stayed
 * in the page as a broken image over the thumbnail, the caption's only
 * carrier, while the thumbnail beside it said nothing.
 *
 * Now each copy has its own states, and both viewers read one `view`.
 */

import { useCallback } from 'react';
import { useStateFor } from './useStateFor';

export interface Progressive {
  /** The small copy: in cache when the viewer opens, so shown until it fails. */
  lo: 'shown' | 'failed';
  hi: 'loading' | 'sharp' | 'failed';
}

export type ProgressiveEvent = 'lo-failed' | 'hi-loaded' | 'hi-failed';

export const OPENING: Progressive = { lo: 'shown', hi: 'loading' };

export function nextProgressive(p: Progressive, event: ProgressiveEvent): Progressive {
  switch (event) {
    case 'lo-failed':
      return p.lo === 'failed' ? p : { ...p, lo: 'failed' };
    // A load after a failure is a later attempt's, which this viewer does not make.
    case 'hi-loaded':
      return p.hi === 'loading' ? { ...p, hi: 'sharp' } : p;
    case 'hi-failed':
      return p.hi === 'loading' ? { ...p, hi: 'failed' } : p;
  }
}

/** What a viewer draws for a state. */
export interface ProgressiveView {
  /** Neither copy: the viewer's own stand-in, with the caption still naming the picture. */
  missing: boolean;
  /** Draw the small copy. */
  lo: boolean;
  /**
   * The small copy carries the description: the large one, which would have,
   * failed. Otherwise the small one is decoration under the large.
   */
  loDescribes: boolean;
  /** Draw the large copy. */
  hi: boolean;
  /** The large copy has landed: fade it in. */
  sharp: boolean;
  /**
   * The small copy failed, so the large one has no box to sit over and must
   * take the height itself.
   */
  noPlaceholder: boolean;
}

export function view(p: Progressive): ProgressiveView {
  return {
    missing: p.lo === 'failed' && p.hi === 'failed',
    lo: p.lo === 'shown',
    loDescribes: p.lo === 'shown' && p.hi === 'failed',
    hi: p.hi !== 'failed',
    sharp: p.hi === 'sharp',
    noPlaceholder: p.lo === 'failed',
  };
}

const opening = () => OPENING;

/**
 * Per picture: a viewer stepping to the next photograph starts it from
 * opening, on the first frame — see `useStateFor` for why not an effect.
 */
export function useProgressive(key: string | number): [ProgressiveView, (event: ProgressiveEvent) => void] {
  const [state, setState] = useStateFor(key, opening);
  const send = useCallback((event: ProgressiveEvent) => setState((p) => nextProgressive(p, event)), [setState]);
  return [view(state), send];
}
