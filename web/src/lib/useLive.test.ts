// @vitest-environment jsdom
/**
 * `useLive`, rendered for real against a VIS that answers when told to, on a
 * clock that moves when told to, in a tab that is looked at when told to.
 *
 * What these count is requests: when the page asks, and when it does not.
 * The phases are `livePoll.ts` and have their own table; this is that table
 * wired to a timer, a fetch and the tab's visibility.
 */

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REFRESH_MS, useLive, type LiveState } from './useLive';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** One knockout match, `status` 15 when over: no pools, so one request per ask. */
const answer = (status: number) =>
  `<Responses><BeachRounds><BeachRound No="1" Code="F1" Name="Final" Phase="5" /></BeachRounds><BeachMatches><BeachMatch NoInTournament="1" NoRound="1" LocalDate="2026-12-12" LocalTime="10:00" Court="1" NoPlayerA1="1" NoPlayerA2="2" NoPlayerB1="3" NoPlayerB2="4" TeamAName="A" TeamBName="B" TeamAFederationCode="BRA" TeamBFederationCode="USA" Status="${status}" /></BeachMatches></Responses>`;
const OVER = answer(15);
const PLAYING = answer(5);

/** What VIS does with the next request: answer, refuse, or hold it. */
type Reply = string | 'fail' | 'hold';
let replies: Reply[] = [];
const fetchMock = vi.fn((_url: string, init?: { signal?: AbortSignal }) => {
  const reply = replies.shift() ?? 'hold';
  if (reply === 'hold')
    return new Promise<never>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
  if (reply === 'fail') return Promise.resolve({ ok: false, status: 503, text: async () => '' });
  return Promise.resolve({ ok: true, status: 200, text: async () => reply });
});

let visibility: DocumentVisibilityState = 'visible';
const look = async (state: DocumentVisibilityState) => {
  visibility = state;
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
};

let root: Root | null = null;
let seen: LiveState[] = [];
async function open(once: boolean) {
  const Probe = () => {
    seen.push(useLive('12345', once));
    return null;
  };
  root = createRoot(document.createElement('div'));
  await act(async () => root!.render(createElement(Probe)));
}
/** Moves the clock and lets whatever it set off settle. */
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const asks = () => fetchMock.mock.calls.length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  fetchMock.mockClear();
  replies = [];
  seen = [];
  visibility = 'visible';
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a finished event', () => {
  it('asks again a minute after a first ask that failed', async () => {
    // The timer said stop here (asked once already) while a tab coming back
    // said ask (nothing held): the matches came back only on a tab switch.
    replies = ['fail', OVER];
    await open(true);
    expect(asks()).toBe(1);
    expect(seen.at(-1)!.status).toBe('failed');
    await wait(REFRESH_MS);
    expect(asks()).toBe(2);
    expect(seen.at(-1)!.status).toBe('ready');
  });

  it('asks nothing more once answered, even with a match VIS never marked over', async () => {
    replies = [PLAYING];
    await open(true);
    await wait(5 * REFRESH_MS);
    expect(asks()).toBe(1);
  });
});

describe('an event being played', () => {
  it('asks every minute while a match is unfinished, and stops when all are over', async () => {
    replies = [PLAYING, PLAYING, OVER];
    await open(false);
    expect(asks()).toBe(1);
    await wait(REFRESH_MS);
    expect(asks()).toBe(2);
    await wait(REFRESH_MS);
    expect(asks()).toBe(3);
    await wait(5 * REFRESH_MS);
    expect(asks()).toBe(3);
  });

  it('keeps asking after failures, keeping what it had', async () => {
    replies = [PLAYING, 'fail', PLAYING];
    await open(false);
    await wait(REFRESH_MS);
    expect(asks()).toBe(2);
    expect(seen.at(-1)).toMatchObject({ status: 'ready', stale: true });
    await wait(REFRESH_MS);
    expect(asks()).toBe(3);
    expect(seen.at(-1)).toMatchObject({ status: 'ready', stale: false });
  });

  it('sends no second ask beside one still on its way when the tab is looked at again', async () => {
    replies = [PLAYING, 'hold'];
    await open(false);
    await wait(REFRESH_MS);
    expect(asks()).toBe(2);
    // Return before the request deadline, while the second ask is still in flight.
    await look('hidden');
    await wait(5_000);
    await look('visible');
    await wait(0);
    expect(asks()).toBe(2);
  });

  it('times out a held refresh, keeps the last scores and asks with a fresh signal', async () => {
    replies = [PLAYING, 'hold', OVER];
    await open(false);
    const first = seen.at(-1);
    await wait(REFRESH_MS + 10_000);
    expect(fetchMock.mock.calls[1]![1]?.signal?.aborted).toBe(true);
    expect(seen.at(-1)).toEqual({ ...first, stale: true });
    await wait(REFRESH_MS);
    expect(asks()).toBe(3);
    expect(seen.at(-1)).toMatchObject({ stale: false, data: { matches: [{ status: 15 }] } });
  });

  it('cancels a held request on unmount without scheduling another', async () => {
    replies = ['hold'];
    await open(false);
    await act(async () => root!.unmount());
    root = null;
    expect(fetchMock.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    await wait(2 * REFRESH_MS);
    expect(asks()).toBe(1);
  });

  it('asks nothing while nobody is looking, and at once when somebody is', async () => {
    replies = [PLAYING, PLAYING];
    await open(false);
    await look('hidden');
    await wait(3 * REFRESH_MS);
    expect(asks()).toBe(1);
    await look('visible');
    expect(asks()).toBe(2);
  });

  it('waits out the minute when the tab is looked at again before it is up', async () => {
    replies = [PLAYING, PLAYING];
    await open(false);
    await look('hidden');
    await wait(REFRESH_MS / 2);
    await look('visible');
    expect(asks()).toBe(1);
    await wait(REFRESH_MS / 2);
    expect(asks()).toBe(2);
  });

  it('opened in a tab nobody is looking at, asks when somebody does', async () => {
    visibility = 'hidden';
    replies = [PLAYING];
    await open(false);
    await wait(2 * REFRESH_MS);
    expect(asks()).toBe(0);
    expect(seen.at(-1)!.status).toBe('loading');
    await look('visible');
    expect(asks()).toBe(1);
  });
});

/**
 * VIS as it answers a draw of `pools` pools being played: one more point each
 * time it is asked, 404 to an address past 2,048 characters, and for each pool
 * asked about, `ranking`.
 */
function visWith(pools: number, ranking: string) {
  const rounds = Array.from({ length: pools }, (_, i) => `<BeachRound No="${330_001 + i}" Code="P${String.fromCharCode(65 + i)}" Name="Pool" Phase="4" />`).join('');
  let point = 0;
  return async (url: string, init?: RequestInit) => {
    if (url.length > 2048) return { ok: false, status: 404, text: async () => '' };
    const asked = new URLSearchParams(init?.body as URLSearchParams).get('Request')!.match(/GetBeachRoundRanking/g)?.length ?? 0;
    const match = `<BeachMatch NoInTournament="1" NoRound="330001" PointsTeamASet1="${++point}" PointsTeamBSet1="0" Status="3" />`;
    const text = `<Responses><BeachRounds>${rounds}</BeachRounds><BeachMatches>${match}</BeachMatches>${ranking.repeat(asked)}</Responses>`;
    return { ok: true, status: 200, text: async () => text };
  };
}

describe('a draw with pools being played', () => {
  const RANKED = '<BeachRoundRanking><BeachRoundRankingEntry Rank="1" TeamName="A"/></BeachRoundRanking>';

  it.each([
    ['twelve pools, a World Championship', 12, RANKED, 1],
    ['pools VIS will not rank', 8, '<InternalServerError>NotARankingRound</InternalServerError>', 0],
  ])('keeps its scores moving with %s', async (_, count, ranking, lines) => {
    vi.stubGlobal('fetch', vi.fn(visWith(count, ranking)));
    await open(false);
    await wait(REFRESH_MS);
    await wait(REFRESH_MS);
    // Two asks to open, for the pools' numbers and then their rankings, and
    // one a minute: the point of the fourth.
    const last = seen.at(-1)!;
    expect(last).toMatchObject({ status: 'ready', stale: false, data: { matches: [{ sets: [[4, 0]] }] } });
    const pools = last.status === 'ready' ? Object.values(last.data.pools) : [];
    expect(pools.map((p) => p.length)).toEqual(Array(count).fill(lines));
  });
});

const EMPTY = '<Responses><BeachRounds/><BeachMatches NbItems="0"/></Responses>';

describe('VIS responses over HTTP 200', () => {
  it.each([
    ['a VIS error', '<Responses><Error>Service unavailable</Error></Responses>'],
    ['a partial batch', PLAYING.replace('</Responses>', '<BadParameter>round</BadParameter></Responses>')],
    ['a truncated document', PLAYING.slice(0, -12)],
    ['an unrelated page', '<html><body>Unavailable</body></html>'],
    ['a missing list', '<Responses><BeachRounds/></Responses>'],
    ['a disappearing draw', EMPTY],
  ])('keeps scores through %s and recovers on the next refresh', async (_, body) => {
    replies = [PLAYING, body, OVER];
    await open(false);
    const first = seen.at(-1);
    await wait(REFRESH_MS);
    expect(seen.at(-1)).toEqual({ ...first, stale: true });
    await wait(REFRESH_MS);
    expect(asks()).toBe(3);
    expect(seen.at(-1)).toMatchObject({ status: 'ready', stale: false, data: { matches: [{ status: 15 }] } });
  });

  it.each([
    ['a VIS fault', '<Responses><Error>Unavailable</Error></Responses>'],
    // Only a pool may be refused: this one is the match list.
    ['its matches refused', '<Responses><BeachRounds/><InternalServerError>Timeout</InternalServerError></Responses>'],
  ])('retries a first answer with %s, even on a finished event', async (_, body) => {
    replies = [body, OVER];
    await open(true);
    expect(seen.at(-1)?.status).toBe('failed');
    await wait(REFRESH_MS);
    expect(seen.at(-1)?.status).toBe('ready');
  });

  it('shows an empty active draw until the first matches arrive', async () => {
    replies = [EMPTY, PLAYING, OVER];
    await open(false);
    expect(seen.at(-1)).toMatchObject({ status: 'ready', data: { matches: [] } });
    await wait(REFRESH_MS);
    expect(seen.at(-1)).toMatchObject({ data: { matches: [{ status: 5 }] } });
    await wait(5 * REFRESH_MS);
    expect(asks()).toBe(3);
  });

  it('checks an empty active draw three more times at most', async () => {
    replies = Array(6).fill(EMPTY);
    await open(false);
    await wait(6 * REFRESH_MS);
    expect(asks()).toBe(4);
  });

  it('accepts an empty finished draw without polling', async () => {
    replies = [EMPTY];
    await open(true);
    await wait(5 * REFRESH_MS);
    expect(asks()).toBe(1);
    expect(seen.at(-1)).toMatchObject({ status: 'ready', stale: false });
  });

  it.each(['fail', '<Responses><Error>Unavailable</Error></Responses>', OVER])(
    'keeps finished matches and retries a failed or incomplete rankings batch (%#)', async (fault) => {
      const pools = OVER.replace('Code="F1"', 'Code="PA"').replace('Phase="5"', 'Phase="4"');
      const ranked = pools.replace(
        '</Responses>',
        '<BeachRoundRanking><BeachRoundRankingEntry Rank="1" TeamName="A"/></BeachRoundRanking></Responses>',
      );
      replies = [pools, fault, ranked];
      await open(true);
      expect(asks()).toBe(2);
      expect(seen.at(-1)).toMatchObject({ status: 'ready', stale: true, data: { matches: [{ status: 15 }] } });
      await wait(5 * REFRESH_MS);
      expect(asks()).toBe(3);
      expect(seen.at(-1)).toMatchObject({ stale: false, data: { pools: { 1: [{ rank: 1 }] } } });
    },
  );

  it('starts the empty-draw retry window after the first valid response', async () => {
    replies = ['fail', 'fail', 'fail', EMPTY, OVER];
    await open(false);
    await wait(5 * REFRESH_MS);
    expect(asks()).toBe(5);
    expect(seen.at(-1)).toMatchObject({ data: { matches: [{ status: 15 }] } });
  });
});
