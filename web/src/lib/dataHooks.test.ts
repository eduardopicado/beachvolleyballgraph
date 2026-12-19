// @vitest-environment jsdom
/**
 * The three lazy-data hooks, rendered for real.
 *
 * Each is asked for one item, then a second. What these tests watch is every
 * render in between, not only where it settles: the bug they guard showed the
 * first item's data in the render that asked for the second, one painted
 * frame of the previous tournament's field under the new tournament's name.
 */

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./api', () => ({
  fetchClassification: vi.fn(),
  fetchEntries: vi.fn(),
  fetchResults: vi.fn(),
  peekClassification: vi.fn(),
  peekEntries: vi.fn(),
}));

import { fetchClassification, fetchEntries, fetchResults, peekClassification, peekEntries } from './api';
import { useClassification } from './useClassification';
import { useEntries } from './useEntries';
import { useResults } from './useResults';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Renders `hook(props)` and records what it returned on every render. */
function renderHook<P, R>(hook: (props: P) => R, props: NoInfer<P>) {
  const seen: { props: P; result: R }[] = [];
  const container = document.createElement('div');
  const root: Root = createRoot(container);
  const Probe = ({ p }: { p: P }) => {
    seen.push({ props: p, result: hook(p) });
    return null;
  };
  const render = (p: P) => act(() => root.render(createElement(Probe, { p })));
  return { seen, render, initial: render(props), unmount: () => act(() => root.unmount()) };
}

/** A promise that never settles: the second item is still on its way. */
const pending = () => new Promise<never>(() => {});

let cleanup: (() => Promise<void> | void) | null = null;
beforeEach(() => {
  vi.mocked(fetchClassification).mockReset();
  vi.mocked(fetchEntries).mockReset();
  vi.mocked(fetchResults).mockReset();
  // Nothing has arrived unless a test says so.
  vi.mocked(peekClassification).mockReset().mockReturnValue(null);
  vi.mocked(peekEntries).mockReset().mockReturnValue(null);
});
afterEach(async () => {
  await cleanup?.();
  cleanup = null;
});

describe('useClassification', () => {
  it('never shows one event under another event’s code', async () => {
    const first = { teams: [], players: {} } as never;
    vi.mocked(fetchClassification).mockImplementation((code) =>
      code === 'MAAA2026' ? Promise.resolve(first) : pending(),
    );
    const { seen, render, initial, unmount } = renderHook((code: string) => useClassification(code), 'MAAA2026');
    cleanup = unmount;
    await initial;
    await act(async () => {});
    expect(seen.at(-1)!.result).toEqual({ status: 'ready', data: first });

    await render('MBBB2026');
    const forSecond = seen.filter((s) => s.props === 'MBBB2026');
    expect(forSecond.length).toBeGreaterThan(0);
    for (const s of forSecond) expect(s.result).toEqual({ status: 'loading' });
  });

  it('is ready from its first render when the field has already arrived', async () => {
    // main.tsx fetches a played event's field before the page is drawn; a
    // first render of "loading" was the frame that fetch exists to remove.
    const first = { teams: [], players: {} } as never;
    vi.mocked(peekClassification).mockImplementation((code) => (code === 'MAAA2026' ? first : null));
    vi.mocked(fetchClassification).mockImplementation((code) =>
      code === 'MAAA2026' ? Promise.resolve(first) : pending(),
    );
    const { seen, render, initial, unmount } = renderHook((code: string) => useClassification(code), 'MAAA2026');
    cleanup = unmount;
    await initial;
    expect(seen[0]!.result).toEqual({ status: 'ready', data: first });

    // What arrived for one event is not taken for another.
    await render('MBBB2026');
    for (const s of seen.filter((s) => s.props === 'MBBB2026')) expect(s.result).toEqual({ status: 'loading' });
  });

  it('is null when no event is asked for, and fetches nothing', async () => {
    // An entry-list page asks for no classification; this read as loading there, for good.
    const { seen, initial, unmount } = renderHook((code: string | null) => useClassification(code), null);
    cleanup = unmount;
    await initial;
    await act(async () => {});
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) expect(s.result).toBeNull();
    expect(fetchClassification).not.toHaveBeenCalled();
  });
});

describe('a failed load', () => {
  // Every one of these hooks is `useLoad`, so one hook stands for the three.
  it('offers a retry, which asks again and shows loading until the answer', async () => {
    const field = { teams: [], players: {} } as never;
    let second: (value: never) => void = () => {};
    vi.mocked(fetchClassification)
      .mockImplementationOnce(() => Promise.reject(new Error('503')))
      .mockImplementationOnce(() => new Promise((resolve) => (second = resolve)));
    const { seen, initial, unmount } = renderHook((code: string) => useClassification(code), 'MAAA2026');
    cleanup = unmount;
    await initial;
    await act(async () => {});
    const failed = seen.at(-1)!.result;
    expect(failed?.status).toBe('failed');
    expect(fetchClassification).toHaveBeenCalledTimes(1);

    await act(async () => (failed as { retry: () => void }).retry());
    expect(fetchClassification).toHaveBeenCalledTimes(2);
    expect(seen.at(-1)!.result).toEqual({ status: 'loading' });

    await act(async () => second(field));
    expect(seen.at(-1)!.result).toEqual({ status: 'ready', data: field });
  });
});

describe('useEntries', () => {
  it('never shows one entry list under another event’s code', async () => {
    const first = { teams: [] } as never;
    vi.mocked(fetchEntries).mockImplementation((code) =>
      code === 'MAAA2026' ? Promise.resolve(first) : pending(),
    );
    const { seen, render, initial, unmount } = renderHook((code: string | null) => useEntries(code), 'MAAA2026');
    cleanup = unmount;
    await initial;
    await act(async () => {});
    expect(seen.at(-1)!.result).toEqual({ status: 'ready', data: first });

    await render('MBBB2026');
    const forSecond = seen.filter((s) => s.props === 'MBBB2026');
    expect(forSecond.length).toBeGreaterThan(0);
    for (const s of forSecond) expect(s.result).toEqual({ status: 'loading' });

    // And null still means "not an entry-list event", not a state.
    await render(null);
    expect(seen.at(-1)!.result).toBeNull();
  });

  it('is ready from its first render when the list has already arrived', async () => {
    const first = { teams: [] } as never;
    vi.mocked(peekEntries).mockImplementation((code) => (code === 'MAAA2026' ? first : null));
    vi.mocked(fetchEntries).mockImplementation((code) => (code === 'MAAA2026' ? Promise.resolve(first) : pending()));
    const { seen, render, initial, unmount } = renderHook((code: string | null) => useEntries(code), 'MAAA2026');
    cleanup = unmount;
    await initial;
    expect(seen[0]!.result).toEqual({ status: 'ready', data: first });

    await render('MBBB2026');
    for (const s of seen.filter((s) => s.props === 'MBBB2026')) expect(s.result).toEqual({ status: 'loading' });
  });
});

describe('useResults', () => {
  it('never reads one slice’s results for another slice', async () => {
    const first = { results: { country: 'BRA' }, tournaments: {} } as never;
    vi.mocked(fetchResults).mockImplementation((country) =>
      country === 'BRA' ? Promise.resolve(first) : pending(),
    );
    const { seen, render, initial, unmount } = renderHook(
      (country: string) => useResults(country, 'W', true),
      'BRA',
    );
    cleanup = unmount;
    await initial;
    await act(async () => {});
    expect(seen.at(-1)!.result).toEqual({ status: 'ready', data: first });

    await render('USA');
    const forSecond = seen.filter((s) => s.props === 'USA');
    expect(forSecond.length).toBeGreaterThan(0);
    for (const s of forSecond) expect(s.result).toEqual({ status: 'loading' });
  });

  it('stays idle until wanted, and fetches nothing', async () => {
    const { seen, initial, unmount } = renderHook((wanted: boolean) => useResults('BRA', 'W', wanted), false);
    cleanup = unmount;
    await initial;
    expect(seen.every((s) => s.result.status === 'idle')).toBe(true);
    expect(fetchResults).not.toHaveBeenCalled();
  });
});
