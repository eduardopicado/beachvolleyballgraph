/**
 * The slot beside the graph: nothing, a player's card, or a path from them.
 *
 * Three flags used to hold it, and an empty tap cleared only one: the path
 * panel stopped being drawn but stayed set up, and came back for the next
 * player tapped — their path to the old far end instead of their card. See
 * lib/cardSlot.ts; the transitions are unit-tested there, and this is the
 * reader's view of the one that went wrong.
 */

import { test, expect, graph } from './fixtures.js';

// Three of the busiest Brazilian men: on any day's data they are in the
// graph, and at the default threshold.
const [a, b, c] = [...graph('BRA', 'M').nodes].sort((x, y) => y.tournaments - x.tournaments);

test('an empty tap closes an open path, and the next player gets their card', async ({ page }) => {
  await page.goto(`/brazil-men/?player=${a!.id}&path=${b!.id}`);
  await expect(page.locator('.path-panel')).toBeVisible();

  const canvas = (await page.locator('.graph-wrap svg').first().boundingBox())!;
  await page.mouse.click(canvas.x + 6, canvas.y + 6);
  await expect(page.locator('.path-panel')).toHaveCount(0);
  await expect(page.locator('.player-card')).toHaveCount(0);

  await page.locator(`[data-node="${c!.id}"]`).first().click({ force: true });
  await expect(page.locator('.player-card')).toBeVisible();
  await expect(page.locator('.player-card h2')).toHaveText(c!.name);
  await expect(page.locator('.path-panel')).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).searchParams.get('path')).toBeNull();
});

test('a player picked from another country closes the path', async ({ page }) => {
  // The selection keeps an open panel when it moves within the graph; moving
  // to another country is a new page, and the path, a statement about this
  // one, closes. That was an effect resetting two flags; it is now one event.
  const elsewhere = [...graph('USA', 'M').nodes].sort((x, y) => y.tournaments - x.tournaments)[0]!;
  await page.goto(`/brazil-men/?player=${a!.id}&path=${b!.id}`);
  await expect(page.locator('.path-panel')).toBeVisible();

  const box = page.getByPlaceholder('Start typing a name\u2026');
  await box.click();
  await box.fill(elsewhere.name);
  await page.locator('.player-search-results .result', { hasText: elsewhere.name }).first().click();

  await expect(page.locator('.player-card h2')).toHaveText(elsewhere.name);
  await expect(page.locator('.path-panel')).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).searchParams.get('path')).toBeNull();
});
