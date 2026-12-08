import { describe, expect, it } from 'vitest';
import { NOT_STARTED, phaseOf, retry, settled } from './sliceLoad';

const usaFailed = settled(NOT_STARTED, 'USA-M', { ok: false, message: 'offline' });
const braReady = settled(NOT_STARTED, 'BRA-M', { ok: true });

describe('loading a slice', () => {
  it('starts with nothing, loading', () => {
    expect(phaseOf(NOT_STARTED, 'BRA-M', false)).toBe('loading');
  });

  it('shows the slice it was asked for once it is in', () => {
    expect(phaseOf(braReady, 'BRA-M', true)).toBe('showing');
  });

  it('keeps the previous slice on screen while another loads', () => {
    expect(phaseOf(braReady, 'USA-M', true)).toBe('switching');
  });

  it('tells a failed first load from a failed switch', () => {
    expect(phaseOf(usaFailed, 'USA-M', false)).toBe('first-failed');
    expect(phaseOf(usaFailed, 'USA-M', true)).toBe('switch-failed');
  });

  it('does not carry one slice’s failure to the next one asked for', () => {
    // The bug: after United States failed, Germany loading read as failed.
    expect(phaseOf(usaFailed, 'GER-M', true)).toBe('switching');
    expect(phaseOf(usaFailed, 'GER-M', false)).toBe('loading');
  });

  it('tries a failed slice again, as a new attempt', () => {
    const again = retry(usaFailed);
    expect(again).toEqual({ key: 'USA-M', status: 'loading', attempt: 1, message: null });
    expect(phaseOf(again, 'USA-M', true)).toBe('switching');
    // The attempt survives the outcome, so settling does not refetch.
    expect(settled(again, 'USA-M', { ok: true }).attempt).toBe(1);
  });

  it('settles a slice that is already in as no change at all', () => {
    expect(settled(braReady, 'BRA-M', { ok: true })).toBe(braReady);
    expect(settled(braReady, 'USA-M', { ok: true })).not.toBe(braReady);
  });

  it('has nothing to retry unless something failed', () => {
    expect(retry(braReady)).toBe(braReady);
    expect(retry(NOT_STARTED)).toBe(NOT_STARTED);
  });
});
