/**
 * Something fetched the first time it is wanted, and wanted again after a
 * failure: idle, loading, ready or failed.
 *
 * The player search's index of every other country was two flags, "wanted"
 * and the index itself, with the fetch's failure swallowed. "Wanted and not
 * here" then meant both "on its way" and "gave up", and the box said the
 * first forever: "No players on this page match … — still loading the other
 * countries." With `failed` a state of its own, the box can say what
 * happened, and wanting it again starts a new attempt.
 */

export type Lazy<T> =
  | { status: 'idle' }
  /** `attempt` changes on every retry, so an effect keyed on it refetches. */
  | { status: 'loading'; attempt: number }
  | { status: 'ready'; data: T }
  | { status: 'failed'; attempt: number };

export const IDLE: Lazy<never> = { status: 'idle' };

/** Wanted now: start, or start again after a failure. Otherwise unchanged. */
export function wanted<T>(l: Lazy<T>): Lazy<T> {
  if (l.status === 'idle') return { status: 'loading', attempt: 1 };
  if (l.status === 'failed') return { status: 'loading', attempt: l.attempt + 1 };
  return l;
}

/** The fetch for `attempt` finished. A stale attempt's answer is dropped. */
export function finished<T>(l: Lazy<T>, attempt: number, outcome: { ok: true; data: T } | { ok: false }): Lazy<T> {
  if (l.status !== 'loading' || l.attempt !== attempt) return l;
  return outcome.ok ? { status: 'ready', data: outcome.data } : { status: 'failed', attempt };
}

export const dataOf = <T>(l: Lazy<T>): T | null => (l.status === 'ready' ? l.data : null);
