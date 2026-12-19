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

const LOADING: ClassificationState = { status: 'loading' };

export function useClassification(code: string | null): ClassificationState {
  // Ready from the first render when main.tsx fetched the field already.
  return useLoad(code, fetchClassification, peekClassification) ?? LOADING;
}
