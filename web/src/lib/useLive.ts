/**
 * A tournament's live scores, asked of VIS and asked again every minute.
 *
 * **Only while the page is looked at.** A hidden tab asks nothing; coming back
 * to it asks at once if the last answer is a minute old. And only while there
 * is something left to change: once every match is over, the asking stops.
 * The reader's browser is what makes these requests, so they are kept to what
 * a reader watching the page actually needs.
 *
 * **A failed refresh keeps what it had.** The scores on screen stay, marked as
 * not current, and the next minute tries again. Only a first load that fails
 * shows as failed, and the page then draws exactly what it drew before this
 * existed: the entry list.
 *
 * **Once, for a finished event.** Its page shows its matches beside the
 * classification, and they will not change, so once VIS has answered it is
 * not asked again — even where it still holds a match it never marked over.
 * 29 of the 1,222 finished events with matches in VIS have one, counted on 18
 * December 2026; waiting for those to finish would ask every minute for as
 * long as the page stayed open. A first ask that fails is tried again a minute
 * later, as a live event's is: until VIS has answered there is nothing to stop
 * on.
 *
 * When to ask is `lib/livePoll.ts`; this is the asking.
 */

import { useEffect } from 'react';
import { withDeadline } from './request';
import { useStateFor } from './useStateFor';
import { livePost, liveRequest, parseLive, stageOf, VIS_URL, type LiveData } from './live';
import { ASKING, keepAsking, nextPoll, startPoll, type Poll, type PollEvent } from './livePoll';

export type LiveState =
  | { status: 'off' }
  | { status: 'loading' }
  | { status: 'failed' }
  /** `stale` once a refresh has failed since `updated`. */
  | {
      status: 'ready';
      data: LiveData;
      updated: Date;
      stale: boolean;
      /** Offered only after automatic requests for missing standings stop. */
      poolRetry?: { retry: () => void; pending: boolean };
    };

export const REFRESH_MS = 60_000;

/**
 * What VIS answers for one pool. An `InternalServerError` here is that pool's
 * alone: `NotARankingRound`, every pool of seven draws from 2017 to 2019
 * (1,528 events asked, 1 January 2027). The rounds and matches beside it are
 * good, and refusing the whole answer over it left the scores frozen.
 */
const POOL_ANSWERS = ['BeachRoundRanking', 'InternalServerError'];

const poolsOf = (data: LiveData | null) =>
  data ? data.rounds.filter((r) => stageOf(r) === 'pools').map((r) => r.no) : [];

function ask(no: string, pools: string[], owner: AbortSignal): Promise<LiveData> {
  return withDeadline((signal) => readScores(no, pools, signal), owner);
}

async function readScores(no: string, pools: string[], signal: AbortSignal): Promise<LiveData> {
  const response = await fetch(VIS_URL, { ...livePost(liveRequest(no, pools)), signal, cache: 'no-store' });
  if (!response.ok) throw new Error(`VIS answered ${response.status}`);
  // VIS can return a fault with HTTP 200. The attribute reader in parseLive
  // also works on fragments, so validate the complete batch here first.
  const xml = await response.text();
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  const [rounds, matches, ...rankings] = root.children;
  if (
    root.tagName !== 'Responses' ||
    rounds?.tagName !== 'BeachRounds' ||
    matches?.tagName !== 'BeachMatches' ||
    rankings.length < pools.length ||
    rankings.some((block) => !POOL_ANSWERS.includes(block.tagName)) ||
    doc.querySelector('parsererror, Error, BadParameter, ParameterMissing, faultstring')
  ) {
    throw new Error('Invalid VIS score response');
  }
  const data = parseLive(xml, pools);
  if (data.matches.length !== matches.childElementCount || data.rounds.length !== rounds.childElementCount) {
    throw new Error('Incomplete VIS score response');
  }
  return data;
}

/**
 * `no` is VIS's tournament number, or null for a page that shows no live
 * scores. `once` asks for a finished event's matches and stops there.
 */
export function useLive(no: string | null, once = false): LiveState {
  // Per tournament: another page starts again from loading, never from the last one's scores.
  const [state, setState] = useStateFor<string | null, LiveState>(no, (n) => (n ? { status: 'loading' } : { status: 'off' }));

  useEffect(() => {
    if (!no) return;
    const abort = new AbortController();
    let held: LiveData | null = null;
    let extraChecks = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hidden = () => document.visibilityState === 'hidden';

    // Each phase's one side effect, on the way in: an ask, or the minute's timer.
    let poll: Poll;
    const enter = (next: Poll) => {
      poll = next;
      if (next.phase === 'asking') void load();
      if (next.phase === 'waiting') timer = setTimeout(() => send({ type: 'due', hidden: hidden() }), REFRESH_MS);
    };
    const send = (event: PollEvent) => {
      const next = nextPoll(poll, event);
      if (next !== poll) enter(next);
    };

    // Reuse the held pool numbers. Restarting the whole effect would hide
    // the matches and send another discovery request before each retry.
    const retryPools = () => {
      if (abort.signal.aborted || poll.phase !== 'done') return;
      setState((was) =>
        was.status === 'ready' ? { ...was, poolRetry: { retry: retryPools, pending: true } } : was,
      );
      enter(ASKING);
    };

    const refresh = async () => {
      const data = await ask(no, poolsOf(held), abort.signal);
      // A draw can legitimately start empty. Losing every match in an
      // already populated draw is a failed refresh, even in well-formed XML.
      if (held?.matches.length && !data.matches.length) throw new Error('VIS lost the entire draw');
      if (data.matches.length) extraChecks = 0;
      held = data;
      setState({ status: 'ready', data, updated: new Date(), stale: false });
      return data;
    };

    const load = async () => {
      let failed = false;
      try {
        const needsPools = poolsOf(held).length === 0;
        const data = await refresh();
        // The first answer names the pools; their rankings come in a second
        // request, once, and in the same one as everything else from then on.
        // The matches are drawn before it is sent rather than after it is
        // answered: until then the page shows only the entry list, and waiting
        // on both doubled that. VIS took 170 ms for each from a cloud machine
        // on 15 December 2026, Itapema's men's draw; on the iPad recorded
        // switching to that draw, the entry list held for 0.6 s. The tables
        // arrive under a tab not being looked at: the page opens on the pools
        // only when no match has a date and there is no qualification.
        if (needsPools && data.matches.length && poolsOf(data).length > 0) await refresh();
      } catch {
        if (abort.signal.aborted) return;
        failed = true;
      }
      const keep = keepAsking(held, once, failed, extraChecks);
      if (failed) {
        setState((was) => {
          if (was.status !== 'ready') return { status: 'failed' };
          const missing = poolsOf(was.data).some((no) => !was.data.pools[no]?.length);
          if (!keep && missing) return { ...was, stale: true, poolRetry: { retry: retryPools, pending: false } };
          return { ...was, stale: true };
        });
      }
      if (held && (failed || !held.matches.length)) extraChecks++;
      send({ type: 'settled', keep });
    };

    const onVisible = () => {
      if (!hidden()) send({ type: 'visible' });
    };

    enter(startPoll(hidden()));
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      abort.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [no, once, setState]);

  return state;
}
