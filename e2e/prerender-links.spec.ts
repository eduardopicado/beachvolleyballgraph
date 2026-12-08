/**
 * Loading a linked page early, in Chrome.
 *
 * index.html carries speculation rules: when a pointer rests on a link, or a
 * finger goes down on it, Chrome loads that page in the background, so the
 * tap shows it finished. Chrome will not actually prerender while DevTools is
 * attached, and DevTools is how these tests drive it: it reports the attempt
 * as "PrerenderingDisabledByDevTools". So these check the two things that are
 * ours to get right: every document asks, and Chrome reads the rules as
 * picking the links that load pages and none of the others.
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures.js';

const DIST = path.resolve(import.meta.dirname, '../dist');
const RULES = /<script type="speculationrules">([^<]*)<\/script>/g;

const tournament = readdirSync(path.join(DIST, 'tournament')).find((slug) =>
  readFileSync(path.join(DIST, 'tournament', slug, 'index.html'), 'utf8').includes('"counterpart":{'),
)!;

/** The links Chrome says it would prerender on this page, once the app has drawn it. */
async function candidates(page: Page, url: string): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  let latest: string[] = [];
  cdp.on('Preload.preloadingAttemptSourcesUpdated', (e: { preloadingAttemptSources: { key: { action: string; url: string } }[] }) => {
    latest = e.preloadingAttemptSources
      .filter((s) => s.key.action === 'Prerender')
      .map((s) => {
        const u = new URL(s.key.url);
        return u.pathname + u.search;
      });
  });
  await cdp.send('Preload.enable');
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  // The app replaces the static copy's links with its own; wait for the list
  // to describe those.
  await expect.poll(() => latest.length).toBeGreaterThan(0);
  return latest;
}

test('every document asks, once, in its head', async ({ request }) => {
  for (const url of ['./', `./tournament/${tournament}/`, './tournaments/', './records/', './about/', './404.html']) {
    const html = await (await request.get(url)).text();
    const head = html.slice(0, html.indexOf('</head>'));
    const asked = [...head.matchAll(RULES)];
    expect(asked, url).toHaveLength(1);
    const rules = JSON.parse(asked[0]![1]!) as { prerender: { eagerness: string }[] };
    expect(rules.prerender[0]!.eagerness, url).toBe('moderate');
  }
});

test('the graph page: its sections and footer links, but not the Explore cards', async ({ page }) => {
  const urls = await candidates(page, './');
  expect(urls).toEqual(expect.arrayContaining(['/tournaments/', '/records/', '/about/']));
  // The cards are links, for a new tab and for search engines, but a plain
  // click opens the player on this page: a prerender would never be used.
  const cards = await page.locator('.start-here .cards a').evaluateAll((as) =>
    as.map((a) => {
      const u = new URL((a as HTMLAnchorElement).href);
      return u.pathname + u.search;
    }),
  );
  expect(cards.length).toBeGreaterThan(0);
  for (const card of cards) expect(urls).not.toContain(card);
});

test('a tournament page: its other draw', async ({ page }) => {
  const urls = await candidates(page, `./tournament/${tournament}/`);
  const other = await page.getByRole('group', { name: 'Draw' }).getByRole('link').evaluate((a) => new URL((a as HTMLAnchorElement).href).pathname);
  expect(urls).toContain(other);
});

test('/about/: the pages it links to, not the raw files', async ({ page }) => {
  const urls = await candidates(page, './about/');
  expect(urls).toContain('/tournaments/');
  for (const raw of await page.locator('a[href$=".json"], a[href$=".txt"]').evaluateAll((as) => as.map((a) => new URL((a as HTMLAnchorElement).href).pathname))) {
    expect(urls).not.toContain(raw);
  }
  await expect(page.locator('a[href$=".json"]')).not.toHaveCount(0);
});
