/**
 * Lazy access to a slice's tournament-by-tournament results.
 *
 * Kept out of the slice load in `App` on purpose: this is the largest data the
 * site publishes, and it is only worth a request once somebody actually opens
 * a season on a player card. `api.ts` memoises the fetch, so re-expanding —
 * here, on another player, or after switching country and back — costs nothing.
 */

import type { Gender, ResultsFile, TournamentMeta } from '../../../shared/schema';
import { parseSliceKey } from '../../../shared/schema';
import { fetchResults } from './api';
import { useLoad, type Load } from './load';

export interface ResultsBundle {
  results: ResultsFile;
  tournaments: Record<string, TournamentMeta>;
}

export type ResultsState = { status: 'idle' } | Load<ResultsBundle>;

/**
 * `wanted` is the whole point: the hook does nothing until a caller says the
 * data is being looked at, then follows the slice for as long as that stays
 * true. It is never lowered again once raised — a reader who expanded one
 * season is likely to expand another, and dropping the state would trade a
 * cached instant render for a "Loading…" flash on every player they click.
 */
const IDLE: ResultsState = { status: 'idle' };

/** The slice as one key, so the load is held with the slice it answers. */
function fetchSlice(slice: string) {
  const { country, gender } = parseSliceKey(slice)!;
  return fetchResults(country, gender);
}

export function useResults(country: string, gender: Gender, wanted: boolean): ResultsState {
  // Held with the slice, for the reason `useLoad` gives: otherwise the first
  // render after a country switch reads the new player's seasons out of the
  // old slice's results.
  return useLoad(wanted ? `${country}-${gender}` : null, fetchSlice) ?? IDLE;
}
