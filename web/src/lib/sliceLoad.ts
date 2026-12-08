/**
 * Where the graph page is in loading the country and draw it was asked for.
 *
 * This was `error`, `graph` and a `doneFor` key compared against the slice on
 * every render, and the page worked out its state from their combination:
 * `error && !graph` was one panel, `error && graph` another. Four flags, 16
 * combinations, 7 meant. The combinations that weren't meant hid three bugs:
 *
 * - The error belonged to no slice in particular, and was cleared only by a
 *   success. After United States failed, choosing Germany showed "Could not
 *   load Germany men" for as long as Germany was still loading.
 * - The panel said "Choose it again", which could not work: the select
 *   already held the country, so choosing it again fired no change. Only
 *   another country and back got out.
 * - A first load that failed returned the error alone, without the filters,
 *   so there was nothing to choose and only a reload got out.
 *
 * Here a load is about one slice, named by `key`, and is `loading`, `ready`
 * or `failed`. `phaseOf` turns it, the slice wanted and whether any graph is
 * on screen into the one thing the page should show. `retry` is the missing
 * transition: it bumps `attempt`, which the fetch effect depends on.
 */

export interface SliceLoad {
  /** `${country}-${gender}` of the last load started, or null before any. */
  key: string | null;
  status: 'loading' | 'ready' | 'failed';
  /** Bumped by `retry`, so the fetch runs again for the same slice. */
  attempt: number;
  /** Why it failed, for the panel. */
  message: string | null;
}

export const NOT_STARTED: SliceLoad = { key: null, status: 'loading', attempt: 0, message: null };

export type Phase =
  /** Nothing on screen yet, the first slice on its way. */
  | 'loading'
  /** The first slice did not arrive: the panel, with the filters above it. */
  | 'first-failed'
  | 'showing'
  /** Another slice on its way; the previous one stays on screen, dimmed. */
  | 'switching'
  /** It did not arrive; nothing of the previous slice may stay. */
  | 'switch-failed';

/** A load for `key` finished, either way. */
export function settled(load: SliceLoad, key: string, outcome: { ok: true } | { ok: false; message: string }): SliceLoad {
  // Already in: the same object, so React skips the render. The page starts
  // ready when main.tsx fetched the slice first, and the fetch effect then
  // finishes again from the cache.
  if (outcome.ok && load.key === key && load.status === 'ready') return load;
  return outcome.ok
    ? { key, status: 'ready', attempt: load.attempt, message: null }
    : { key, status: 'failed', attempt: load.attempt, message: outcome.message };
}

/** The reader asked to try the failed slice again. */
export function retry(load: SliceLoad): SliceLoad {
  return load.status === 'failed' ? { ...load, status: 'loading', attempt: load.attempt + 1, message: null } : load;
}

/**
 * What the page shows. A load that is about some other slice counts as
 * nothing yet: a failure for United States says nothing about Germany.
 */
export function phaseOf(load: SliceLoad, want: string, onScreen: boolean): Phase {
  if (load.key !== want || load.status === 'loading') return onScreen ? 'switching' : 'loading';
  if (load.status === 'failed') return onScreen ? 'switch-failed' : 'first-failed';
  return 'showing';
}
