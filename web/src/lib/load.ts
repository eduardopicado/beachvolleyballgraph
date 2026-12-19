/**
 * One thing fetched for one key: loading, ready, or failed with the way out.
 *
 * Thirteen fetches on the site were written seven ways, among them a value
 * and a `failed` flag, a value or the strings 'loading' and 'failed', and a
 * value held with its key. Of the ten messages that said "Could not load",
 * two — the graph's own — offered anything but a reload, and a filtered
 * timeline whose results failed said "Loading…" for good. A failure here
 * carries `retry`, so whatever draws it can offer a second try
 * (`CouldNotLoad`), and asking again needs nothing from the caller.
 *
 * Held with the key it answers, for the reason `useClassification` first gave:
 * a value compared against the key here, rather than reset by an effect, reads
 * as loading from the first render after the key changes, where an effect left
 * one painted frame of the previous key's data under the new key's name.
 */

import { useCallback, useEffect, useState } from 'react';

export type Load<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  /** `retry` asks again; the load reads as loading until the answer comes. */
  | { status: 'failed'; retry: () => void };

const LOADING: Load<never> = { status: 'loading' };

/**
 * `key` names what is wanted, or null for nothing: the hook then fetches
 * nothing and returns null. `fetch` and `peek` must be the same functions on
 * every render, module-level ones: the fetch runs again whenever `fetch`
 * changes. `peek` answers from what has already arrived, so a page whose data
 * `main.tsx` fetched before drawing is ready on its first frame.
 */
export function useLoad<T>(
  key: string | null,
  fetch: (key: string) => Promise<T>,
  peek?: (key: string) => T | null,
): Load<T> | null {
  const [held, setHeld] = useState<{ key: string; state: Load<T> } | null>(() => {
    const data = key !== null && peek ? peek(key) : null;
    return key !== null && data !== null ? { key, state: { status: 'ready', data } } : null;
  });
  /** Bumped by `retry`, which the fetch below depends on. */
  const [attempt, setAttempt] = useState(0);

  const retry = useCallback(() => {
    setHeld(null);
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    fetch(key)
      .then((data) => !cancelled && setHeld({ key, state: { status: 'ready', data } }))
      .catch(() => !cancelled && setHeld({ key, state: { status: 'failed', retry } }));
    return () => {
      cancelled = true;
    };
  }, [key, fetch, retry, attempt]);

  if (key === null) return null;
  return held && held.key === key ? held.state : LOADING;
}
