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
 * classification, and they will not change, so it asks once and never again —
 * even where VIS still holds a match it never marked over. 29 of the 1,222
 * finished events with matches in VIS have one, counted on 18 December 2026;
 * waiting for those to finish would ask every minute for as long as the page
 * stayed open.
 */

import { useEffect } from 'react';
import { useStateFor } from './useStateFor';
import { liveRequest, liveUrl, parseLive, stageOf, unfinished, type LiveData } from './live';

export type LiveState =
  | { status: 'off' }
  | { status: 'loading' }
  | { status: 'failed' }
  /** `stale` once a refresh has failed since `updated`. */
  | { status: 'ready'; data: LiveData; updated: Date; stale: boolean };

export const REFRESH_MS = 60_000;

const poolsOf = (data: LiveData | null) =>
  data ? data.rounds.filter((r) => stageOf(r) === 'pools').map((r) => r.no) : [];

async function ask(no: string, pools: string[], signal: AbortSignal): Promise<LiveData> {
  const response = await fetch(liveUrl(liveRequest(no, pools)), { signal, cache: 'no-store' });
  if (!response.ok) throw new Error(`VIS answered ${response.status}`);
  return parseLive(await response.text(), pools);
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
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = () => {
      clearTimeout(timer);
      if (once || (held && !unfinished(held.matches))) return;
      timer = setTimeout(() => void load(), REFRESH_MS);
    };

    const load = async () => {
      if (document.visibilityState === 'hidden') return;
      last = Date.now();
      try {
        const first = !held;
        let data = await ask(no, poolsOf(held), abort.signal);
        held = data;
        setState({ status: 'ready', data, updated: new Date(), stale: false });
        // The first answer names the pools; their rankings come in a second
        // request, once, and in the same one as everything else from then on.
        // The matches are drawn before it is sent rather than after it is
        // answered: until then the page shows only the entry list, and waiting
        // on both doubled that. VIS took 170 ms for each from a cloud machine
        // on 15 December 2026, Itapema's men's draw; on the iPad recorded
        // switching to that draw, the entry list held for 0.6 s. The tables
        // arrive under a tab not being looked at: the page opens on the pools
        // only when no match has a date and there is no qualification.
        if (first && poolsOf(data).length > 0) {
          data = await ask(no, poolsOf(data), abort.signal);
          held = data;
          setState({ status: 'ready', data, updated: new Date(), stale: false });
        }
      } catch {
        if (abort.signal.aborted) return;
        setState((was) => (was.status === 'ready' ? { ...was, stale: true } : { status: 'failed' }));
      }
      schedule();
    };

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - last >= REFRESH_MS && (!held || (!once && unfinished(held.matches)))) void load();
    };

    void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      abort.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [no, once, setState]);

  return state;
}
