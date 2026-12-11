/**
 * The way back from a player card to the tournament page that opened it.
 *
 * A name on a tournament page is a full navigation to the graph page, and
 * before this the only way back was the browser's back button — hidden on a
 * phone as you scroll, and missing altogether from the site added to a Home
 * Screen. The card now carries a link to the tournament at its top
 * (lib/cameFrom.ts), and these pin down when it is there, what it says and
 * where it goes.
 */

import { readdirSync } from 'node:fs';
import path from 'node:path';
import { test, expect, graph, tournamentIndex } from './fixtures.js';
import { buildIndex } from '../web/src/lib/tournamentIndex.js';
import { fromSlug } from '../web/src/lib/cameFrom.js';
import { nameCarriesSeason, sliceSlug, TOURNAMENT_PREFIX } from '../shared/slug.js';

const DATA = path.resolve(import.meta.dirname, '../web/public/v1');
const CLASSIFIED = new Set(readdirSync(path.join(DATA, 'classifications')).map((f) => f.replace(/\.json$/, '')));
const heading = (r: { name: string; season: number }) =>
  nameCarriesSeason(r.name, r.season) ? r.name : `${r.name} ${r.season}`;
/**
 * A played event, so its page lists a classification whose names open here,
 * and one whose heading the slug cannot spell — "Rio de Janeiro" comes back
 * from its slug as "Rio De Janeiro" — so the label is seen to come from the
 * page and not from the fallback.
 */
const played = buildIndex(tournamentIndex(), (code) => CLASSIFIED.has(code)).find(
  (r) => r.played && CLASSIFIED.has(r.code) && heading(r) !== fromSlug(r.slug),
)!;
const tournamentUrl = `/${TOURNAMENT_PREFIX}/${played.slug}/`;

const busiest = () => [...graph('BRA', 'W').nodes].sort((a, b) => b.tournaments - a.tournaments)[0]!;
const cardUrl = (from: string) => `./${sliceSlug('Brazil', 'W')}/?player=${busiest().id}&from=${from}`;

test.describe('from a tournament page', () => {
  test('the card links back under the page heading, and the link is a step back', async ({ page }) => {
    await page.goto(`.${tournamentUrl}`);
    const title = (await page.locator('.tournament-page header h1').innerText()).trim();
    expect(title).toBe(heading(played));
    const name = page.locator('.tournament-page .pair button').first();
    await expect(name).toBeVisible();
    await name.click();

    const back = page.locator('.player-card .back');
    await expect(back).toHaveText(`← ${title}`);
    await expect(back).toHaveAttribute('href', tournamentUrl);
    await expect(page).toHaveURL(new RegExp(`[?&]from=${played.slug}(&|$)`));

    await back.click();
    await expect(page).toHaveURL(new RegExp(`${tournamentUrl}$`));
    await expect(page.locator('.tournament-page header h1')).toHaveText(title);

    // Back through history, not forward to a fresh copy: the card is still
    // one step ahead. A plain link would have left nothing there.
    await page.goForward();
    await expect(page.locator('.player-card .back')).toHaveText(`← ${title}`);
  });
});

test.describe('a card link from somewhere else', () => {
  test('names the tournament from its address and loads it as a link', async ({ page }) => {
    await page.goto(cardUrl(played.slug));
    const back = page.locator('.player-card .back');
    // Nothing was left by a tournament page in this tab.
    await expect(back).toHaveText(`← ${fromSlug(played.slug)}`);

    // With no tournament behind this page, a step back would leave the site;
    // the link has to load the tournament instead.
    await back.click();
    await expect(page).toHaveURL(new RegExp(`${tournamentUrl}$`));
    await expect(page.locator('.tournament-page header h1')).toBeVisible();
  });

  test('survives a reload but stays out of the canonical address', async ({ page }) => {
    await page.goto(cardUrl(played.slug));
    await expect(page.locator('.player-card .back')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]from=${played.slug}(&|$)`));
    const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    expect(canonical).toContain(`player=${busiest().id}`);
    expect(canonical).not.toContain('from=');

    await page.reload();
    await expect(page.locator('.player-card .back')).toBeVisible();
  });

  test('is not drawn from an address that is not a tournament', async ({ page }) => {
    await page.goto(cardUrl('..%2Frecords'));
    await expect(page.locator('.player-card h2')).toBeVisible();
    await expect(page.locator('.player-card .back')).toHaveCount(0);
    await expect(page).not.toHaveURL(/[?&]from=/);
  });
});

test.describe('while the card stays open', () => {
  test('follows the reader through partners, and goes with the card', async ({ page }) => {
    await page.goto(cardUrl(played.slug));
    const card = page.locator('.player-card');
    const back = card.locator('.back');
    await expect(back).toBeVisible();

    // Another player in the same card: still the tournament's reader.
    const first = await card.locator('h2').innerText();
    await card.locator('.partners > ul > li button').first().click();
    await expect(card.locator('h2')).not.toHaveText(first);
    await expect(back).toBeVisible();

    // Closed in place — the card shows someone other than the player the
    // address opened, so closing is not a step back (App.tsx closeCard).
    await page.getByRole('button', { name: 'Close profile' }).click();
    await expect(card).toHaveCount(0);
    await expect(page).not.toHaveURL(/[?&]from=/);

    // A card the reader opens afterwards is their own browsing.
    const input = page.getByRole('combobox', { name: 'Find a player' });
    await input.fill(first.split(' ')[0]!);
    await page.locator('.player-search-results .result').first().click();
    await expect(card.locator('h2')).toBeVisible();
    await expect(back).toHaveCount(0);
  });
});
