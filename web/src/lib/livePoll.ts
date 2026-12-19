/**
 * When `useLive` asks VIS: now, in a minute, when the tab is looked at again,
 * or never again.
 *
 * The rule for "is there anything left to ask for" used to be written twice,
 * once for the minute's timer and once for a tab coming back into view, and
 * the two disagreed. For a finished event whose first ask failed, the timer
 * said stop (asked once already) and the tab said ask (nothing held yet): its
 * matches came back only if the reader happened to switch tabs and return. And
 * a tab coming back while an ask was still on its way sent a second one beside
 * it, since all it checked was the clock.
 *
 * Now the rule is `keepAsking`, said once, and where the asking is is one of
 * four phases, each with the one thing it waits for.
 */

import { unfinished, type LiveData } from './live';

/**
 * Whether there is anything left to ask VIS for, given its last answer.
 *
 * Until it has answered once, always: a failed first ask is tried again a
 * minute later, a finished event's as much as a live one's. After that, only
 * while matches are still to be played — and never for a finished event
 * (`once`), whose matches will not change even where VIS never marked one over.
 */
export function keepAsking(held: LiveData | null, once: boolean): boolean {
  return held === null || (!once && unfinished(held.matches));
}

export type Poll =
  /** A request is on its way. */
  | { phase: 'asking' }
  /** The next ask is a minute after the last answer. */
  | { phase: 'waiting' }
  /** An ask came due with nobody looking; it goes as soon as somebody is. */
  | { phase: 'paused' }
  /** Nothing left to ask for. */
  | { phase: 'done' };

export type PollEvent =
  /** The ask came back, answered or not; `keep` is `keepAsking` after it. */
  | { type: 'settled'; keep: boolean }
  /** The minute is up. */
  | { type: 'due'; hidden: boolean }
  /** The tab is looked at again. */
  | { type: 'visible' };

export const ASKING: Poll = { phase: 'asking' };
export const WAITING: Poll = { phase: 'waiting' };
export const PAUSED: Poll = { phase: 'paused' };
export const DONE: Poll = { phase: 'done' };

/** Where a page starts: asking, unless it opened in a tab nobody is looking at. */
export const startPoll = (hidden: boolean): Poll => (hidden ? PAUSED : ASKING);

/**
 * The next phase. An event a phase does not wait for leaves it as it is — the
 * same object, so a caller can tell nothing happened: above all a tab coming
 * back while an ask is on its way, or before the minute is up.
 */
export function nextPoll(poll: Poll, event: PollEvent): Poll {
  switch (event.type) {
    case 'settled':
      return poll.phase === 'asking' ? (event.keep ? WAITING : DONE) : poll;
    case 'due':
      return poll.phase === 'waiting' ? (event.hidden ? PAUSED : ASKING) : poll;
    case 'visible':
      return poll.phase === 'paused' ? ASKING : poll;
  }
}
