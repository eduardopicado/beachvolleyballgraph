/**
 * An event's match statistics, asked of VIS once its matches are in and again
 * each time another one ends.
 *
 * Nothing on the page waits for them and nothing says so when they do not
 * come: a card without them is the card as it always was. A failed ask is
 * tried twice more, a minute apart, and then left until a match next ends.
 */

import { useEffect } from 'react';
import { livePost, stateOf, VIS_URL, type LiveMatch } from './live';
import { parseStats, statsRequest, type MatchStats } from './matchStats';
import { withDeadline } from './request';
import { REFRESH_MS } from './useLive';
import { useStateFor } from './useStateFor';

const NONE: MatchStats = new Map();
const TRIES = 3;

async function readStats(no: string, signal: AbortSignal): Promise<MatchStats> {
  const response = await fetch(VIS_URL, { ...livePost(statsRequest(no)), signal, cache: 'no-store' });
  if (!response.ok) throw new Error(`VIS answered ${response.status}`);
  return parseStats(await response.text());
}

/** `no` is VIS's tournament number, or null for an event from before there were any. */
export function useMatchStats(no: string | null, matches: readonly LiveMatch[]): MatchStats {
  const [stats, setStats] = useStateFor<string | null, MatchStats>(no, () => NONE);
  // The matches over, and how over: VIS moves one from finished to closed as
  // its result is confirmed, which is when a figure in it would be corrected.
  const over = matches
    .filter((m) => stateOf(m.status).kind === 'final')
    .map((m) => `${m.no}:${m.status}`)
    .join(' ');

  useEffect(() => {
    if (!no || !over) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (left: number) => {
      try {
        const next = await withDeadline((signal) => readStats(no, signal), abort.signal);
        if (!abort.signal.aborted) setStats(next);
      } catch {
        if (!abort.signal.aborted && left > 1) timer = setTimeout(() => void ask(left - 1), REFRESH_MS);
      }
    };
    void ask(TRIES);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [no, over, setStats]);

  return stats;
}
