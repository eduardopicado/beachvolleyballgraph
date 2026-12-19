import { describe, expect, it } from 'vitest';
import { nextProgressive, OPENING, view, type Progressive, type ProgressiveEvent } from './progressive';

/* Every state the two copies can be in: six, where three booleans made eight. */
const STATES: Record<string, Progressive> = {
  opening: OPENING,
  sharp: { lo: 'shown', hi: 'sharp' },
  'hi failed': { lo: 'shown', hi: 'failed' },
  'lo failed': { lo: 'failed', hi: 'loading' },
  'lo failed, sharp': { lo: 'failed', hi: 'sharp' },
  'both failed': { lo: 'failed', hi: 'failed' },
};
const name = (p: Progressive) => Object.entries(STATES).find(([, s]) => s.lo === p.lo && s.hi === p.hi)![0];

describe('nextProgressive', () => {
  const EVENTS: ProgressiveEvent[] = ['lo-failed', 'hi-loaded', 'hi-failed'];
  //                                lo-failed            hi-loaded            hi-failed
  const TABLE: Record<string, string[]> = {
    opening: /*           */ ['lo failed', /*      */ 'sharp', /*           */ 'hi failed'],
    sharp: /*             */ ['lo failed, sharp', /**/ 'sharp', /*           */ 'sharp'],
    'hi failed': /*       */ ['both failed', /*    */ 'hi failed', /*       */ 'hi failed'],
    'lo failed': /*       */ ['lo failed', /*      */ 'lo failed, sharp', /**/ 'both failed'],
    'lo failed, sharp': /**/ ['lo failed, sharp', /**/ 'lo failed, sharp', /**/ 'lo failed, sharp'],
    'both failed': /*     */ ['both failed', /*    */ 'both failed', /*     */ 'both failed'],
  };
  const cases = Object.entries(TABLE).flatMap(([from, row]) => EVENTS.map((event, at) => ({ from, event, to: row[at]! })));

  it.each(cases)('$from, $event: $to', ({ from, event, to }) => {
    expect(name(nextProgressive(STATES[from]!, event))).toBe(to);
  });

  it('leaves a state as the same object when nothing changes', () => {
    for (const { from, event, to } of cases) if (from === to) expect(nextProgressive(STATES[from]!, event)).toBe(STATES[from]);
  });
});

describe('view', () => {
  //                      missing lo     describes hi     sharp  noPlaceholder
  const TABLE: Record<string, boolean[]> = {
    opening: /*           */ [false, true, false, true, false, false],
    sharp: /*             */ [false, true, false, true, true, false],
    'hi failed': /*       */ [false, true, true, false, false, false],
    'lo failed': /*       */ [false, false, false, true, false, true],
    'lo failed, sharp': /**/ [false, false, false, true, true, true],
    'both failed': /*     */ [true, false, false, false, false, true],
  };
  it.each(Object.entries(TABLE))('%s', (state, row) => {
    const v = view(STATES[state]!);
    expect([v.missing, v.lo, v.loDescribes, v.hi, v.sharp, v.noPlaceholder]).toEqual(row);
  });
});
