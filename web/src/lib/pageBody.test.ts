import { describe, expect, it } from 'vitest';
import type { ClassificationFile, EntriesFile } from '../../../shared/schema';
import { bodyOf, type Body, type Field } from './pageBody';
import type { LiveState } from './useLive';

/*
 * Every state a tournament page can be in, and the one screen each draws.
 *
 * Read across a row: the event's own file, then what VIS has said, in the
 * order of LIVE below. The table is the specification; a row changing is a
 * change to what readers see.
 */

const match = {} as never;
const data = (matches: unknown[]) => ({ matches, rounds: [] }) as never;
const LIVE: Record<string, LiveState> = {
  off: { status: 'off' },
  asking: { status: 'loading' },
  failed: { status: 'failed' },
  'no matches': { status: 'ready', data: data([]), updated: new Date(0), stale: false },
  matches: { status: 'ready', data: data([match]), updated: new Date(0), stale: false },
};

const retry = () => undefined;
const list = { teams: [] } as unknown as EntriesFile;
const UNPLAYED: Record<string, Extract<Field, { played: false }>['entries']> = {
  'list loading': { status: 'loading' },
  'list ready': { status: 'ready', data: list },
  'list failed': { status: 'failed', retry },
};
const teams = { teams: [[1, 10, 11, 'BRA']], players: {} } as unknown as ClassificationFile;
const empty = { teams: [], players: {} } as unknown as ClassificationFile;
const PLAYED: Record<string, Extract<Field, { played: true }>['classification']> = {
  'classification loading': { status: 'loading' },
  'classification failed': { status: 'failed', retry },
  'classification empty': { status: 'ready', data: empty },
  'classification ready': { status: 'ready', data: teams },
};

//                         off               asking            failed            no matches        matches
const TABLE: Record<string, Body['screen'][]> = {
  'list loading': /*    */ ['entries', /*   */ 'asking', /*    */ 'entries', /*   */ 'entries', /*   */ 'live'],
  'list ready': /*      */ ['entries', /*   */ 'asking', /*    */ 'entries', /*   */ 'entries', /*   */ 'live'],
  'list failed': /*     */ ['entries', /*   */ 'asking', /*    */ 'entries', /*   */ 'entries', /*   */ 'live'],
  'classification loading': ['loading', /*   */ 'loading', /*   */ 'loading', /*   */ 'loading', /*   */ 'loading'],
  'classification failed': ['failed', /*    */ 'failed', /*    */ 'failed', /*    */ 'failed', /*    */ 'failed'],
  'classification empty': ['no-placements', 'no-placements', 'no-placements', 'no-placements', 'no-placements'],
  'classification ready': ['classification', 'classification', 'classification', 'classification', 'finished'],
};

const fieldOf = (row: string): Field =>
  row in UNPLAYED ? { played: false, entries: UNPLAYED[row]! } : { played: true, classification: PLAYED[row]! };

const cases = Object.entries(TABLE).flatMap(([row, screens]) =>
  Object.keys(LIVE).map((live, at) => ({ row, live, screen: screens[at]! })),
);

describe('bodyOf', () => {
  it.each(cases)('$row, VIS $live: $screen', ({ row, live, screen }) => {
    expect(bodyOf(fieldOf(row), LIVE[live]!).screen).toBe(screen);
  });

  it('covers every state the page can be in, and reaches all eight screens', () => {
    expect(cases).toHaveLength(Object.keys({ ...UNPLAYED, ...PLAYED }).length * Object.keys(LIVE).length);
    expect(new Set(cases.map((c) => c.screen)).size).toBe(8);
  });

  it('hands each screen what it draws', () => {
    const entries = UNPLAYED['list ready']!;
    expect(bodyOf({ played: false, entries }, LIVE.matches!)).toEqual({ screen: 'live', live: LIVE.matches, entries });
    expect(bodyOf({ played: false, entries }, LIVE.off!)).toEqual({ screen: 'entries', entries });
    const classification = PLAYED['classification ready']!;
    expect(bodyOf({ played: true, classification }, LIVE.matches!)).toEqual({
      screen: 'finished',
      data: teams,
      live: LIVE.matches,
    });
    expect(bodyOf({ played: true, classification }, LIVE.asking!)).toEqual({ screen: 'classification', data: teams });
  });
});
