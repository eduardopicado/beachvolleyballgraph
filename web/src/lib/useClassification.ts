/**
 * Lazy access to one tournament's final classification.
 *
 * Keyed by FIVB's tournament code, and null until a reader opens one — the
 * archive publishes 1,608 of these and a visit reads at most a handful.
 * `api.ts` memoises by URL, so reopening an event, or reaching the same event
 * from a second player's card, costs nothing.
 */

import { useEffect, useState } from 'react';
import type { ClassificationFile } from '../../../shared/schema';
import { fetchClassification, peekClassification } from './api';

export type ClassificationState =
  | { status: 'loading' }
  | { status: 'ready'; data: ClassificationFile }
  | { status: 'failed' };

const LOADING: ClassificationState = { status: 'loading' };

/**
 * Null for no code, as `useEntries` is: "nothing asked for" is not "on its
 * way". It used to read as loading, for good, on every entry-list page — which
 * asks for no classification — and only the page's own guards kept that from
 * drawing "Loading the classification…" under the entry list.
 */
export function useClassification(code: string | null): ClassificationState | null {
  // Held with the code it answers. Resetting to loading inside the effect is
  // not enough: the effect runs after the render that changed the code, so
  // that render, painted, would show the previous event's field under the new
  // event's name. Comparing here makes a mismatch read as loading from the
  // first render on.
  // Ready from the first render when main.tsx fetched the field already.
  const [held, setHeld] = useState<{ code: string; state: ClassificationState } | null>(() => {
    const data = code ? peekClassification(code) : null;
    return code && data ? { code, state: { status: 'ready', data } } : null;
  });

  useEffect(() => {
    if (!code) return;
    let cancelled = false;
    fetchClassification(code)
      .then((data) => !cancelled && setHeld({ code, state: { status: 'ready', data } }))
      .catch(() => !cancelled && setHeld({ code, state: { status: 'failed' } }));
    return () => {
      cancelled = true;
    };
  }, [code]);

  if (!code) return null;
  return held && held.code === code ? held.state : LOADING;
}
