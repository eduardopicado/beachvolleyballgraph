/**
 * On a phone, a pair that wraps keeps its slash beside one of its names.
 *
 * The names were buttons, and a button is one box that does not break across
 * lines. A name too long for what was left of its line took a whole line of
 * its own, and when both names of a pair did, the slash between them was left
 * on a third: "Luiz Eduardo "Duda" Lustosa Gomes", then "/", then "Mario Luiz
 * Rodrigues Schmidt Nogueira". They are inline links now (PairSep.tsx).
 *
 * The pages are scanned for, not named: the ones with the most pairs whose
 * names are both long, which is where it happened.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, publishedFields } from './fixtures.js';
import { TOURNAMENT_PREFIX } from '../shared/slug.js';

const DATA = path.resolve(import.meta.dirname, '../web/public/v1');

/** Both names at least this long: too long to share a phone's line. */
const LONG = 26;

/**
 * The page, of those under `dir`, with the most pairs of two long names.
 * `pairOf` reads a team's two player ids, which sit at different places in a
 * classification and an entry list.
 */
function longestPairs(dir: 'entries' | 'classifications', pairOf: (team: unknown[]) => [number, number]): string | null {
  let best: { slug: string; long: number } | null = null;
  for (const { code, slug } of publishedFields()[dir]) {
    const { teams, players } = JSON.parse(readFileSync(path.join(DATA, dir, `${code}.json`), 'utf8')) as {
      teams: unknown[][];
      players: Record<string, string>;
    };
    const long = teams.filter((team) =>
      pairOf(team).every((id) => (players[id] ?? '').length >= LONG),
    ).length;
    if (long > (best?.long ?? 0)) best = { slug, long };
  }
  return best?.slug ?? null;
}

/**
 * Every pair under `cells` whose slash shares no line with either name, by
 * its text. A name that wraps is one rect per line, so each line is checked.
 */
function lonelySlashes(page: Page, cells: string) {
  return page.evaluate((cells) => {
    const centre = (r: DOMRect) => (r.top + r.bottom) / 2;
    const out: string[] = [];
    let pairs = 0;
    for (const cell of document.querySelectorAll(cells)) {
      const sep = cell.querySelector('.sep');
      if (!sep) continue;
      pairs++;
      const slash = sep.getBoundingClientRect();
      const lines = [...cell.querySelectorAll('a, button:not(.route), .unlinked')].flatMap((name) => [
        ...name.getClientRects(),
      ]);
      if (!lines.some((line) => Math.abs(centre(line) - centre(slash)) < slash.height / 2)) {
        out.push((cell.textContent ?? '').trim());
      }
    }
    return { pairs, lonely: out };
  }, cells);
}

test.describe('a pair on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });

  test('in a classification, keeps its slash beside a name', async ({ page }) => {
    const slug = longestPairs('classifications', (team) => [team[1] as number, team[2] as number]);
    test.skip(!slug, 'no published classification has a pair of two long names');
    await page.goto(`./${TOURNAMENT_PREFIX}/${slug}/`);
    // Client-rendered: the prerendered page carries a summary, not the list.
    await expect(page.locator('.bands .pair .sep').first()).toBeVisible();

    const { pairs, lonely } = await lonelySlashes(page, '.bands .pair');
    expect(pairs).toBeGreaterThan(0);
    expect(lonely).toEqual([]);
  });

  test('in an entry list, keeps its slash beside a name', async ({ page }) => {
    const slug = longestPairs('entries', (team) => [team[0] as number, team[1] as number]);
    test.skip(!slug, 'no published entry list has a pair of two long names');
    await page.goto(`./${TOURNAMENT_PREFIX}/${slug}/`);
    await expect(page.locator('.entries tbody .who .sep').first()).toBeVisible();

    const { pairs, lonely } = await lonelySlashes(page, '.entries .who');
    expect(pairs).toBeGreaterThan(0);
    expect(lonely).toEqual([]);
  });
});
