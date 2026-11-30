/**
 * The player search when every other country's players fail to load.
 *
 * The box searches the slice on screen at once and fetches the rest on first
 * use. That fetch's failure used to be swallowed, so the box could not tell
 * "on its way" from "gave up", and an empty result said "still loading the
 * other countries" for as long as the page stayed open. See lib/lazyLoad.ts.
 */

import { test, expect, graph } from './fixtures.js';

const ABORTED = 'console.error: Failed to load resource: net::ERR_FAILED';
// The busiest US man: in another slice than the page, so only the index finds him.
const elsewhere = [...graph('USA', 'M').nodes].sort((a, b) => b.tournaments - a.tournaments)[0]!;

test('says the other countries did not load, and retries on the next keystroke', async ({ page, jsErrors }) => {
  let block = true;
  await page.route('**/v1/search.json', (route) => (block ? route.abort() : route.continue()));
  await page.goto('/brazil-men/');
  const box = page.getByPlaceholder('Start typing a name…');
  await box.click();
  await box.fill(elsewhere.name);

  const empty = page.locator('.player-search-empty');
  await expect(empty).toContainText('did not load');
  await expect(empty).not.toContainText('still loading');

  // The network is back; the next keystroke asks again.
  block = false;
  await box.press('End');
  await box.press('Space');
  await expect(page.locator('.player-search-results .result', { hasText: elsewhere.name }).first()).toBeVisible();
  await expect(empty).toHaveCount(0);

  jsErrors.splice(0, jsErrors.length, ...jsErrors.filter((e) => e !== ABORTED));
});
