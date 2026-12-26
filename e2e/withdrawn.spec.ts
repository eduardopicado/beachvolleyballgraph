/**
 * The withdrawn block at the foot of an entry list, at phone width.
 *
 * It used to be a wrapping flex row with `margin-left: auto` on the reason,
 * which reads as a right-hand column only while every row fits on one line. On
 * a 390px screen two long names never fit beside a flag, so the row wrapped and
 * the reason was flung to the right edge of whichever line it landed on —
 * sitting under a team it did not belong to. Nothing failed; it just quietly
 * said the wrong thing about who had pulled out and why.
 *
 * These run at 390px because that is the only width where it was ever wrong.
 * The desktop layout looked correct throughout.
 */

import { test, expect, publishedFields } from './fixtures.js';
import { TOURNAMENT_PREFIX } from '../shared/slug.js';
import type { EntriesFile } from '../shared/schema.js';

/**
 * An event with withdrawals, found by scanning rather than named.
 *
 * Which tournaments have an entry list at all is a moving window — they are
 * written for events that have not been played yet — so a hard-coded code
 * turns this into a test that fails the week that event is played. Picks the
 * one with the most withdrawn teams, since that is the row most likely to
 * carry a name long enough to wrap.
 */
function subject(): { slug: string; withdrawn: EntriesFile['withdrawn'] } | null {
  let best: { slug: string; withdrawn: EntriesFile['withdrawn'] } | null = null;
  for (const { slug, entries } of publishedFields().entries) {
    const gone = entries.withdrawn ?? [];
    if (!gone.length) continue;
    if (!best || gone.length > (best.withdrawn ?? []).length) best = { slug, withdrawn: gone };
  }
  return best;
}

const found = subject();

test.describe('withdrawn teams on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test.skip(!found, 'no published entry list currently has a withdrawn team');

  test('every reason sits on its own team’s row', async ({ page }) => {
    const { slug, withdrawn } = found!;
    await page.goto(`./${TOURNAMENT_PREFIX}/${slug}/`);

    const rows = page.locator('.entries .gone tbody tr');
    await expect(rows).toHaveCount((withdrawn ?? []).length);

    // The bug in one measurement: the reason's box has to overlap, vertically,
    // the box of the names it describes. When the reason wrapped onto its own
    // line these did not intersect at all.
    const count = await rows.count();
    for (let i = 0; i < count; i++) {
      const row = rows.nth(i);
      const who = await row.locator('.who').boundingBox();
      const why = await row.locator('.why').boundingBox();
      expect(who, 'row has no team cell').not.toBeNull();
      expect(why, 'row has no reason cell').not.toBeNull();
      const overlap =
        Math.min(who!.y + who!.height, why!.y + why!.height) - Math.max(who!.y, why!.y);
      expect(overlap, `reason ${i} is on a different line from its team`).toBeGreaterThan(0);
    }
  });

  test('the page does not scroll sideways', async ({ page }) => {
    // Two of the three columns are `white-space: nowrap`, which is what keeps
    // the flag and the reason whole — and is exactly how a table starts
    // forcing the page wider than the screen. The names column is the one that
    // may wrap, and this is the assertion that says so.
    await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
    await expect(page.locator('.entries .gone').first()).toBeVisible();

    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth, 'the page overflows its own width').toBeLessThanOrEqual(clientWidth);
  });

  test('a medical withdrawal still reads as a certificate to a screen reader', async ({ page }) => {
    // The visible label is shortened to fit the narrowest column on the page;
    // the full phrase is what FIVB calls it and what this said before, so it
    // has to survive somewhere.
    const medical = (found!.withdrawn ?? []).some((t) => t[5] === 'medical');
    test.skip(!medical, 'this event has no medical withdrawal');

    await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
    const cell = page.locator('.entries .gone .why', { hasText: 'Medical' }).first();
    await expect(cell).toHaveText(/Medical certificate/);
  });

  test('a late withdrawal still reads as a withdrawal to a screen reader', async ({ page }) => {
    // "Late" on its own is a column value, not a statement. FIVB's page shows
    // exactly that word, so the visible cell matches it; the phrase is what a
    // reader hearing the table rather than seeing it needs.
    const late = (found!.withdrawn ?? []).some((t) => t[5] === 'late');
    test.skip(!late, 'this event has no late withdrawal');

    await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
    const cell = page.locator('.entries .gone .why', { hasText: 'Late' }).first();
    await expect(cell).toHaveText(/Late withdrawal/);
  });
});

test('the withdrawn block is a real table, not a list wearing one', async ({ page }) => {
  test.skip(!found, 'no published entry list currently has a withdrawn team');
  await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
  // Named rather than implied: `margin-left: auto` on a flex child is what
  // produced the bug, and a future tidy-up could reintroduce it without any
  // geometric assertion above catching it on a desktop-width run.
  await expect(page.locator('.entries table.gone')).toHaveCount(1);
  await expect(page.locator('.entries .gone caption')).toContainText('withdrawn');
});
