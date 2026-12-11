import { afterEach, describe, expect, it, vi } from 'vitest';
import { fromSlug, labelFor, parseFrom, rememberLabel, stepsBack } from './cameFrom';

describe('parseFrom', () => {
  it('takes a slug as the slug functions make it', () => {
    expect(parseFrom('beach-elite-itapema-2026-women')).toBe('beach-elite-itapema-2026-women');
    expect(parseFrom('sofia-2021-men-mswe2021')).toBe('sofia-2021-men-mswe2021');
  });

  it('refuses anything that would not be a link to a tournament page', () => {
    expect(parseFrom(null)).toBeNull();
    expect(parseFrom('')).toBeNull();
    // Into an href: no path, no scheme, no query of its own.
    expect(parseFrom('../records')).toBeNull();
    expect(parseFrom('https://example.com')).toBeNull();
    expect(parseFrom('itapema?x=1')).toBeNull();
    // Not the shape slugify makes.
    expect(parseFrom('Itapema-2026')).toBeNull();
    expect(parseFrom('itapema--2026')).toBeNull();
    expect(parseFrom('-itapema')).toBeNull();
    expect(parseFrom('itapema-')).toBeNull();
  });

  it('holds the length at the bound and not past it', () => {
    expect(parseFrom('a'.repeat(160))).toBe('a'.repeat(160));
    expect(parseFrom('a'.repeat(161))).toBeNull();
  });
});

describe('fromSlug', () => {
  it('reads the heading back out of the slug, without the draw', () => {
    expect(fromSlug('beach-elite-itapema-2026-women')).toBe('Beach Elite Itapema 2026');
    expect(fromSlug('paris-2024-men')).toBe('Paris 2024');
  });

  it('drops the FIVB code a colliding slug carries after the draw', () => {
    expect(fromSlug('sofia-2021-men-mswe2021')).toBe('Sofia 2021');
  });

  it('leaves "men" and "women" alone when they are part of the name', () => {
    expect(fromSlug('menorca-2019-women')).toBe('Menorca 2019');
    // Published: "Seoul Women's Challenger", 2012.
    expect(fromSlug('seoul-women-s-challenger-2012-women')).toBe('Seoul Women S Challenger 2012');
    expect(fromSlug('the-hague-men-2014-men')).toBe('The Hague Men 2014');
  });
});

describe('labelFor', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubSession() {
    const map = new Map<string, string>();
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => void map.set(k, v),
        removeItem: (k: string) => void map.delete(k),
      },
    });
    return map;
  }

  it('uses the heading the tournament page left', () => {
    stubSession();
    rememberLabel('beach-elite-itapema-2026-women', 'Beach Elite Itapema 2026');
    rememberLabel('sao-paulo-2025-men', 'São Paulo 2025');
    expect(labelFor('sao-paulo-2025-men')).toBe('São Paulo 2025');
  });

  it('falls back to the slug when nothing was left', () => {
    stubSession();
    expect(labelFor('sao-paulo-2025-men')).toBe('Sao Paulo 2025');
  });

  it('falls back to the slug when the browser refuses site data', () => {
    // Merely reading the property throws in those browsers (lib/storage.ts).
    vi.stubGlobal('window', {
      get sessionStorage(): Storage {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    rememberLabel('sao-paulo-2025-men', 'São Paulo 2025');
    expect(labelFor('sao-paulo-2025-men')).toBe('Sao Paulo 2025');
  });
});

describe('stepsBack', () => {
  const origin = 'https://beach.example';
  const href = '/tournaments/beach-elite-itapema-2026-women/';

  it('steps back when the page before is that tournament', () => {
    expect(stepsBack(href, `${origin}${href}`, origin, 2)).toBe(true);
  });

  it('loads the page when nothing is behind this one', () => {
    // A tab opened on the card link: the referrer cannot say otherwise, but a
    // step back from the first entry goes nowhere.
    expect(stepsBack(href, `${origin}${href}`, origin, 1)).toBe(false);
  });

  it('loads the page when the reader came from somewhere else', () => {
    expect(stepsBack(href, '', origin, 3)).toBe(false);
    expect(stepsBack(href, `${origin}/tournaments/paris-2024-men/`, origin, 3)).toBe(false);
    expect(stepsBack(href, `${origin}/`, origin, 3)).toBe(false);
    // The same path on another site is not this page.
    expect(stepsBack(href, `https://elsewhere.example${href}`, origin, 3)).toBe(false);
    expect(stepsBack(href, 'not a url', origin, 3)).toBe(false);
  });
});
