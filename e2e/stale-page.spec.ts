/**
 * A copy of a page kept from before a deploy reloads into the current one.
 *
 * Every build names its scripts anew and the host keeps only the latest, so a
 * copy a phone kept — a tab Safari brought back the morning after a deploy —
 * asked for files that were gone: nothing ran, and the page stayed its plain
 * prerendered summary (index.html, `#stale-page`).
 *
 * The kept copy is played here by the first answer for the page, with its
 * entry script renamed to one no build has; every answer after it is the
 * page as the server has it now.
 */

import type { Page } from '@playwright/test';
import { test, expect } from './fixtures.js';

const PAGE = './tournaments/';
const GONE = '/assets/index-0ld0ld00.js';

/** The one failure these tests cause on purpose: the kept copy's script. */
const forgive = (jsErrors: string[]) =>
  jsErrors.splice(0, jsErrors.length, ...jsErrors.filter((e) => !/Failed to load resource: .* 404/.test(e)));

/** Answer the page's address with a kept copy for the first `stale` requests. */
async function keep(page: Page, stale: number) {
  let asked = 0;
  await page.route('**/tournaments/', async (route) => {
    asked++;
    const response = await route.fetch();
    let html = await response.text();
    if (asked <= stale) {
      const entry = /<script type="module"[^>]*src="([^"]+)"/.exec(html)![1]!;
      html = html.replace(entry, GONE);
    }
    await route.fulfill({ response, body: html });
  });
  return () => asked;
}

test('a page kept from before a deploy reloads into the current one', async ({ page, jsErrors }) => {
  const asked = await keep(page, 1);
  await page.goto(PAGE);
  // Drawn by the current build's scripts, which only a reload can have run.
  await expect(page.locator('.tournament-index tbody a').first()).toBeVisible();
  // The kept copy, the check that found it out of date, and the reload.
  expect(asked()).toBe(3);
  forgive(jsErrors);
});

test('a page the server still serves as it is is not reloaded', async ({ page, jsErrors }) => {
  // The same failure, but the server's own page asks for the same missing
  // file: a broken build, not an old copy. Reloading could only loop.
  const asked = await keep(page, Infinity);
  await page.goto(PAGE);
  await expect.poll(asked).toBe(2);
  await page.waitForTimeout(1500);
  expect(asked()).toBe(2);
  await expect(page.locator('.tournament-index')).toHaveCount(0);
  forgive(jsErrors);
});

test('the pages written from templates of their own carry it too', async ({ page }) => {
  for (const path of ['./about/', './404.html']) {
    await page.goto(path);
    await expect(page.locator('script#stale-page'), path).toHaveCount(1);
  }
});
