// @vitest-environment jsdom
/**
 * `useMatchStats`, rendered for real: when it asks VIS, when it does not, and
 * what it leaves on the page when VIS does not answer.
 */

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LiveMatch } from './live';
import type { MatchStats } from './matchStats';
import { REFRESH_MS } from './useLive';
import { useMatchStats } from './useMatchStats';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const answer = (match: string) =>
  `<Responses><VolleyStatistics><VolleyStatistic NoItem="1" ItemType="30" NoMatch="${match}" SpikeTotal="9" /></VolleyStatistics></Responses>`;
let replies: (string | 'fail')[] = [];
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
  const reply = replies.shift() ?? 'fail';
  return reply === 'fail' ? { ok: false, status: 503, text: async () => '' } : { ok: true, status: 200, text: async () => reply };
});

const match = (no: string, status: number) => ({ no, status }) as LiveMatch;
const PLAYING = 5;
const FINISHED = 12;
const CLOSED = 15;

let root: Root;
let seen: MatchStats[] = [];
const show = (no: string | null, matches: LiveMatch[]) => {
  const Probe = () => {
    seen.push(useMatchStats(no, matches));
    return null;
  };
  // One component across renders, so that it is the same page with new props.
  Page.current = Probe;
  return act(async () => root.render(createElement(Page, { at: seen.length })));
};
function Page(_: { at: number }) {
  return Page.current();
}
Page.current = (): null => null;
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const asks = () => fetchMock.mock.calls.length;
const held = () => [...seen.at(-1)!.keys()];

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  replies = [];
  seen = [];
  root = createRoot(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('asks once for a finished event, by its number', async () => {
  replies = [answer('a')];
  await show('8239', [match('a', CLOSED)]);
  expect(held()).toEqual(['a']);
  await wait(10 * REFRESH_MS);
  expect(asks()).toBe(1);
  expect(String(fetchMock.mock.calls[0]![1]!.body)).toContain('8239');
});

it('asks nothing before a match is over, or for an event from before VIS had any', async () => {
  await show('8239', [match('a', PLAYING)]);
  await show(null, [match('a', CLOSED)]);
  await wait(REFRESH_MS);
  expect(asks()).toBe(0);
});

it('asks again when a match ends and when its result is confirmed, and not each minute between', async () => {
  replies = [answer('a'), answer('b'), answer('c')];
  await show('8239', [match('a', CLOSED), match('b', PLAYING)]);
  await show('8239', [match('a', CLOSED), match('b', PLAYING)]);
  expect(asks()).toBe(1);
  await show('8239', [match('a', CLOSED), match('b', FINISHED)]);
  expect(asks()).toBe(2);
  await show('8239', [match('a', CLOSED), match('b', CLOSED)]);
  expect(asks()).toBe(3);
  expect(held()).toEqual(['c']);
});

it('tries twice more after a failure, a minute apart, and then leaves it', async () => {
  replies = ['fail', 'fail', answer('a')];
  await show('8239', [match('a', CLOSED)]);
  expect(asks()).toBe(1);
  await wait(REFRESH_MS - 1);
  expect(asks()).toBe(1);
  await wait(1);
  expect(asks()).toBe(2);
  await wait(REFRESH_MS);
  expect(held()).toEqual(['a']);

  replies = ['fail', 'fail', 'fail', answer('b')];
  await show('8239', [match('a', CLOSED), match('b', CLOSED)]);
  await wait(10 * REFRESH_MS);
  expect(asks()).toBe(6);
  // What it had is still there.
  expect(held()).toEqual(['a']);
});

it('drops one event’s on going to another', async () => {
  replies = [answer('a')];
  await show('8239', [match('a', CLOSED)]);
  expect(held()).toEqual(['a']);
  await show('9583', [match('z', CLOSED)]);
  expect(held()).toEqual([]);
});
