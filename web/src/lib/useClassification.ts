/**
 * Lazy access to one tournament's final classification.
 *
 * Keyed by FIVB's tournament code, and null until a reader opens one — the
 * archive publishes 1,608 of these and a visit reads at most a handful.
 * `api.ts` memoises by URL, so reopening an event, or reaching the same event
 * from a second player's card, costs nothing.
 */

import type { ClassificationFile } from '../../../shared/schema';
import { fetchClassification, peekClassification } from './api';
import { useLoad, type Load } from './load';

export type ClassificationState = Load<ClassificationFile>;

/**
 * Null for no code, as `useEntries` is: "nothing asked for" is not "on its
 * way". It used to read as loading, for good, on every entry-list page — which
 * asks for no classification — and only the page's own guards kept that from
 * drawing "Loading the classification…" under the entry list.
 */
export function useClassification(code: string | null): ClassificationState | null {
  // Ready from the first render when main.tsx fetched the field already.
  return useLoad(code, fetchClassification, peekClassification);
}
