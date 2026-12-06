import { describe, expect, it } from 'vitest';
import type { Manifest } from '../../../shared/schema';
import { resolveSlice, sliceAddress } from './sliceAddress';

// Iceland has a women's draw and no men's, as in the archive.
const manifest = {
  countries: [
    { code: 'BRA', name: 'Brazil', iso2: 'BR', genders: { M: { nodes: 1, edges: 1 }, W: { nodes: 1, edges: 1 } } },
    { code: 'ISL', name: 'Iceland', iso2: 'IS', genders: { W: { nodes: 1, edges: 1 } } },
  ],
} as Manifest;

const at = (href: string, base = '/') => {
  const url = new URL(href, 'https://example.org');
  return resolveSlice(manifest, sliceAddress(url, base));
};

describe('the slice an address names', () => {
  it('is the default with nothing in the address', () => {
    expect(at('/')).toEqual({ country: 'BRA', gender: 'M' });
  });

  it('reads the prerendered path, under any base', () => {
    expect(at('/iceland-women/')).toEqual({ country: 'ISL', gender: 'W' });
    expect(at('/repo/iceland-women/', '/repo/')).toEqual({ country: 'ISL', gender: 'W' });
  });

  it('prefers the path to the older query form', () => {
    expect(at('/iceland-women/?country=BRA&gender=M')).toEqual({ country: 'ISL', gender: 'W' });
  });

  it('still honours the query form', () => {
    expect(at('/?country=ISL&gender=W')).toEqual({ country: 'ISL', gender: 'W' });
    expect(at('/?country=BRA&gender=W')).toEqual({ country: 'BRA', gender: 'W' });
  });

  it('falls back to the default for a country the build does not publish', () => {
    expect(at('/?country=ZZZ&gender=W')).toEqual({ country: 'BRA', gender: 'W' });
  });

  it('takes the draw a country has when asked for one it lacks', () => {
    expect(at('/?country=ISL&gender=M')).toEqual({ country: 'ISL', gender: 'W' });
    expect(at('/?country=ISL')).toEqual({ country: 'ISL', gender: 'W' });
  });

  it('reads a path that names no slice as no path', () => {
    expect(at('/iceland-men/')).toEqual({ country: 'BRA', gender: 'M' });
    expect(at('/nowhere-women/?country=ISL')).toEqual({ country: 'ISL', gender: 'W' });
  });

  it('ignores a gender it does not know', () => {
    expect(sliceAddress(new URL('https://example.org/?gender=X'), '/').gender).toBeNull();
  });

  it('falls back to the first country when the default is not published', () => {
    const without = { countries: manifest.countries.filter((c) => c.code !== 'BRA') } as Manifest;
    expect(resolveSlice(without, sliceAddress(new URL('https://example.org/'), '/'))).toEqual({
      country: 'ISL',
      gender: 'W',
    });
  });
});
