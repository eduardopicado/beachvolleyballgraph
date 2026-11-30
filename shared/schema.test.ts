import { describe, expect, it } from 'vitest';
import { hasPage, phaseOf, RESULT_LAG_DAYS } from './schema';

const DAY = 86_400_000;
const at = (iso: string) => new Date(iso);
// A four-day event, 10 to 13 December 2026, as the index dates it: UTC
// midnights of its first and last day.
const start = at('2026-12-10T00:00:00Z');
const end = at('2026-12-13T00:00:00Z');
const phase = (now: string | Date) => phaseOf(false, start, end, typeof now === 'string' ? at(now) : now);

describe('a tournament’s stage', () => {
  it('is upcoming until its first day', () => {
    expect(phase('2026-12-09T23:59:59Z')).toBe('upcoming');
    expect(phase('2026-12-10T00:00:00Z')).toBe('being-played');
  });

  it('is being played to the end of its last day', () => {
    expect(phase('2026-12-13T23:59:59Z')).toBe('being-played');
    expect(phase('2026-12-14T00:00:00Z')).toBe('results-due');
  });

  it('awaits its results for the lag, then has no page', () => {
    const lastDay = new Date(end.getTime() + RESULT_LAG_DAYS * DAY);
    expect(phase(lastDay)).toBe('results-due');
    expect(phase(new Date(lastDay.getTime() + 1))).toBe('gone');
  });

  it('has a result once placements are published, whatever the dates', () => {
    expect(phaseOf(true, start, end, at('2026-12-01T00:00:00Z'))).toBe('result');
    expect(phaseOf(true, start, end, at('2030-01-01T00:00:00Z'))).toBe('result');
  });

  it('needs an end date to be anything but gone, and a start to be under way', () => {
    expect(phaseOf(false, start, null, at('2026-12-11T00:00:00Z'))).toBe('gone');
    expect(phaseOf(false, null, end, at('2026-12-11T00:00:00Z'))).toBe('upcoming');
  });
});

describe('hasPage', () => {
  const t = { code: 'MGST2026', gender: 'M' as const };

  it('keeps every page the lag window always kept, and no more', () => {
    const lastDay = new Date(end.getTime() + RESULT_LAG_DAYS * DAY);
    expect(hasPage(t, false, end, lastDay)).toBe(true);
    expect(hasPage(t, false, end, new Date(lastDay.getTime() + 1))).toBe(false);
    expect(hasPage(t, true, end, new Date(lastDay.getTime() + 1))).toBe(true);
  });

  it('needs a code and a draw', () => {
    expect(hasPage({ code: null, gender: 'M' }, true, end, start)).toBe(false);
    expect(hasPage({ code: 'X', gender: null }, true, end, start)).toBe(false);
  });
});
