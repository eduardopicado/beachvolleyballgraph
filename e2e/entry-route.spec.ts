/**
 * An entry route's badge says what its letters stand for.
 *
 * The owner chose abbreviations on the condition that a reader can always find
 * out what one means, by hovering or by tapping. Which routes a published list
 * carries changes by the day, so the list is served with routes put on its
 * first teams: one of the four badges FIVB's own list uses, and one of the four
 * this site added.
 */

import { test, expect, publishedFields } from './fixtures.js';
import { TOURNAMENT_PREFIX } from '../shared/slug.js';

const found = publishedFields().entries.find(({ entries }) => entries.teams.length >= 3);

test.describe('an entry route badge', () => {
  test.skip(!found, 'no published entry list has three teams');

  test.beforeEach(async ({ page }) => {
    const { code, slug, entries } = found!;
    const teams = entries.teams.map((t, i) => {
      if (i > 1) return t;
      const copy = [...t] as unknown as unknown[];
      copy[3] ??= null;
      copy[4] ??= null;
      copy[5] = i === 0 ? 'CP' : 'WC';
      return copy as unknown as typeof t;
    });
    await page.route(`**/v1/entries/${code}.json`, (route) => route.fulfill({ json: { ...entries, teams } }));
    await page.goto(`./${TOURNAMENT_PREFIX}/${slug}/`);
  });

  test('names its route on a hover, and says what it means, for one this site added and one FIVB uses', async ({ page }) => {
    await expect(page.locator('.entries .route', { hasText: /^CP$/ })).toHaveAttribute(
      'title',
      'Confederation pick: selected by its continental confederation; at the World Championships, a continental quota place',
    );
    await expect(page.locator('.entries .route', { hasText: /^WC$/ })).toHaveAttribute(
      'title',
      'Wild card: a place given outside the entry ranking',
    );
  });

  test('opens to its full name on a tap, and closes on another', async ({ page }) => {
    const badge = page.locator('.entries .route').first();
    await expect(badge).toHaveText('CP');
    await expect(badge).toHaveAttribute('aria-expanded', 'false');
    await badge.click();
    await expect(badge).toHaveText('CP · Confederation pick');
    await expect(badge).toHaveAttribute('aria-expanded', 'true');
    await badge.click();
    await expect(badge).toHaveText('CP');
  });

  test('looks like a badge, not like a third name', async ({ page }) => {
    // The names beside it were buttons too, and their rule — no ground, link
    // blue — once took the badge with them. It has to keep a ground of its own.
    const badge = page.locator('.entries .route').first();
    const name = page.locator('.entries .who a').first();
    const look = (el: Element) => {
      const s = getComputedStyle(el);
      return { ground: s.backgroundColor, ink: s.color };
    };
    const [b, n] = [await badge.evaluate(look), await name.evaluate(look)];
    expect(b.ground).not.toBe('rgba(0, 0, 0, 0)');
    expect(b.ink).not.toBe(n.ink);
  });

  test('is read out by its full name', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Confederation pick' })).toBeVisible();
  });
});

test.describe('an entry route badge, on a touch screen', () => {
  test.skip(!found, 'no published entry list has three teams');
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });

  test('stays a small pill, with a thumb-sized reach around it', async ({ page }) => {
    const { code, slug, entries } = found!;
    const teams = entries.teams.map((t, i) => {
      if (i > 0) return t;
      const copy = [...t] as unknown as unknown[];
      copy[3] ??= null;
      copy[4] ??= null;
      copy[5] = 'HT';
      return copy as unknown as typeof t;
    });
    await page.route(`**/v1/entries/${code}.json`, (route) => route.fulfill({ json: { ...entries, teams } }));
    await page.goto(`./${TOURNAMENT_PREFIX}/${slug}/`);
    const badge = page.locator('.entries .route').first();
    const { height, reach } = await badge.evaluate((el) => {
      const after = getComputedStyle(el, '::after');
      const px = (v: string) => (v === 'auto' ? 0 : parseFloat(v));
      return { height: el.getBoundingClientRect().height, reach: -px(after.top) - px(after.bottom) };
    });
    // Not the 32px floor the names take, nor the 44px every button takes…
    expect(height).toBeLessThan(24);
    // …and still the list floor to a thumb.
    expect(height + reach).toBeGreaterThanOrEqual(32);
    await badge.tap();
    await expect(badge).toHaveText('HT · Host team');
  });
});
