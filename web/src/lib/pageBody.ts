/**
 * What a tournament page draws under its header: one of eight screens.
 *
 * The page used to decide this with a guard on each block — `entries &&
 * !showLive && !asking`, `!entries && state.status === 'loading'`, and so on
 * for seven blocks — over four inputs it took separately: the entry list, the
 * classification, the live scores and a `finished` flag. Those make 120
 * combinations, most of which no event can be in, and the guards drew two
 * screens at once for some of them: a played event whose live scores arrived
 * drew the live tabs and the classification under them. Nothing produced that
 * combination, but nothing ruled it out either, and every new block had to
 * repeat the guards of all the others to stay out of their way.
 *
 * Now an event is played or it is not (`Field`), each kind carries only the
 * file it has, and this picks exactly one screen. The page draws whatever it
 * is told.
 */

import type { ClassificationFile } from '../../../shared/schema';
import type { ClassificationState } from './useClassification';
import type { EntriesState } from './useEntries';
import type { LiveState } from './useLive';

/**
 * The tournament's own file. A played event has a classification and no entry
 * list; one still to be decided has the reverse — never both, never neither.
 */
export type Field = { played: false; entries: EntriesState } | { played: true; classification: ClassificationState };

type Scores = Extract<LiveState, { status: 'ready' }>;

export type Body =
  /** Not decided, and VIS has matches: the live scores, the entry list a tab beside them. */
  | { screen: 'live'; live: Scores; entries: EntriesState }
  /** Not decided, and VIS's first answer is on its way. */
  | { screen: 'asking' }
  /** Not decided, and no scores to show: the entry list, which says how its own load went. */
  | { screen: 'entries'; entries: EntriesState }
  | { screen: 'loading' }
  | { screen: 'failed'; retry: () => void }
  /**
   * Played, but FIVB lists nobody. None of the 1,616 published classifications
   * is empty today; the page has always said so for one that is.
   */
  | { screen: 'no-placements' }
  | { screen: 'classification'; data: ClassificationFile }
  /** Played, and VIS has its matches: tabs, the classification one of them. */
  | { screen: 'finished'; data: ClassificationFile; live: Scores };

export function bodyOf(field: Field, live: LiveState): Body {
  // Scores worth drawing. An answer with no matches in it is the page exactly
  // as it was before live scores existed, so it draws what that page drew.
  const scores = live.status === 'ready' && live.data.matches.length > 0 ? live : null;
  if (!field.played) {
    if (scores) return { screen: 'live', live: scores, entries: field.entries };
    if (live.status === 'loading') return { screen: 'asking' };
    return { screen: 'entries', entries: field.entries };
  }
  const { classification } = field;
  if (classification.status === 'loading') return { screen: 'loading' };
  if (classification.status === 'failed') return { screen: 'failed', retry: classification.retry };
  if (classification.data.teams.length === 0) return { screen: 'no-placements' };
  // While VIS is asked, and if it fails, the classification alone, as it
  // always was: the matches are an addition, never a wait.
  return scores
    ? { screen: 'finished', data: classification.data, live: scores }
    : { screen: 'classification', data: classification.data };
}
