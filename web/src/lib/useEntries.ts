/**
 * Fetch one tournament's entry list, for an event with no result yet.
 *
 * A sibling of `useClassification` and deliberately not a parameter on it: the
 * two are different files, different shapes and mutually exclusive — a
 * tournament has a classification or an entry list, never both — so folding
 * them into one hook would mean a discriminant on every read of the result.
 */

import type { EntriesFile } from '../../../shared/schema';
import { fetchEntries, peekEntries } from './api';
import { useLoad, type Load } from './load';

export type EntriesState = Load<EntriesFile>;

export function useEntries(code: string | null): EntriesState | null {
  // Null rather than a state, so the page can ask "is this an event with an
  // entry list at all" without also having to know it is still loading.
  // Ready from the first render when main.tsx fetched the list already.
  return useLoad(code, fetchEntries, peekEntries);
}
