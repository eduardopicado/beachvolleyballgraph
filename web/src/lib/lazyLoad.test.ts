import { describe, expect, it } from 'vitest';
import { IDLE, dataOf, finished, wanted, type Lazy } from './lazyLoad';

describe('a lazy load', () => {
  it('starts when first wanted, and only once', () => {
    const l = wanted<string>(IDLE);
    expect(l).toEqual({ status: 'loading', attempt: 1 });
    expect(wanted(l)).toBe(l);
  });

  it('arrives', () => {
    const l = finished<string>({ status: 'loading', attempt: 1 }, 1, { ok: true, data: 'x' });
    expect(l).toEqual({ status: 'ready', data: 'x' });
    expect(dataOf(l)).toBe('x');
    expect(wanted(l)).toBe(l);
  });

  it('fails as a state of its own, not as loading', () => {
    // The bug: "wanted, not here" read as loading forever.
    const l = finished<string>({ status: 'loading', attempt: 1 }, 1, { ok: false });
    expect(l).toEqual({ status: 'failed', attempt: 1 });
    expect(dataOf(l)).toBeNull();
  });

  it('starts a new attempt when wanted again after a failure', () => {
    const again = wanted<string>({ status: 'failed', attempt: 1 });
    expect(again).toEqual({ status: 'loading', attempt: 2 });
  });

  it('drops the answer to an attempt that is no longer the current one', () => {
    const current: Lazy<string> = { status: 'loading', attempt: 2 };
    expect(finished(current, 1, { ok: false })).toBe(current);
    expect(finished<string>({ status: 'idle' }, 1, { ok: true, data: 'x' })).toEqual({ status: 'idle' });
  });
});
