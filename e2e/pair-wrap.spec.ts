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

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures.js';
import { tournamentSlugs, TOURNAMENT_PREFIX } from '../shared/slug.js';
import type { Gender, TournamentsFile } from '../shared/schema.js';

const DATA = path.resolve(import.meta.dirname, '../web/public/v1');

/** Both names at least this long: too long to share a phone's line. */
const LONG = 26;

/**
 * The page, of those under `dir`, with the most pairs of two long names.
 * `pairOf` reads a team's two player ids, which sit at different places in a
 * classification and an entry list.
 */
function longestPairs(dir: string, pairOf: (team: unknown[]) => [number, number]): string | null {
  if (!existsSync(path.join(DATA, dir))) return null;
  const tournaments = Object.values(
    (JSON.parse(readFileSync(path.join(DATA, 'tournaments.json'), 'utf8')) as TournamentsFile).tournaments,
  ).filter((row): row is NonNullable<typeof row> => row !== null);
  // Over every tournament, as the prerenderer does: a slug computed over a
  // subset can name an address that was never written.
  const slugs = tournamentSlugs(tournaments, (t) => ({
    name: t[0] as string,
    season: t[1] as number,
    gender: t[8] as Gender,
    code: t[4] as string,
  }));
  const byCode = new Map<string, string>();
  for (const [t, slug] of slugs) byCode.set(t[4] as string, slug);

  let best: { slug: string; long: number } | null = null;
  for (const file of readdirSync(path.join(DATA, dir)).sort()) {
    const slug = byCode.get(file.replace(/\.json$/, ''));
    if (!slug) continue;
    const { teams, players } = JSON.parse(readFileSync(path.join(DATA, dir, file), 'utf8')) as {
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

/** A wrapped link's bounding box includes empty space beside short lines.
 * Check the two facing fragments where one player gives way to the next. */
async function checkPlayerTargets(page: Page, cells: string) {
  const { checked, misses } = await page.locator(cells).evaluateAll((pairs) => {
    const misses: string[] = [];
    let checked = 0;
    for (const pair of pairs) {
      const [first, second] = pair.querySelectorAll('a');
      if (!first || !second) continue;
      pair.scrollIntoView({ block: 'center', behavior: 'instant' });
      const upper = [...first.getClientRects()].at(-1);
      const lower = second.getClientRects()[0];
      if (!upper || !lower) continue;
      const left = Math.max(upper.left, lower.left);
      const right = Math.min(upper.right, lower.right);
      if (right <= left) continue; // side by side
      checked++;
      const hit = (y: number) => document.elementFromPoint((left + right) / 2, y)?.closest('a');
      if (upper.bottom > lower.top || hit(upper.bottom - 1) !== first || hit(lower.top + 1) !== second) {
        misses.push(pair.textContent ?? '');
      }
    }
    return { checked, misses };
  });
  expect(checked, 'at least one pair has stacked links').toBeGreaterThan(0);
  expect(misses, 'each player owns the edge of their touch target').toEqual([]);
}

test.describe('a pair on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });

  test('in a classification, keeps the slash beside a name and tap targets separate', async ({ page }) => {
    const slug = longestPairs('classifications', (team) => [team[1] as number, team[2] as number]);
    test.skip(!slug, 'no published classification has a pair of two long names');
    await page.goto(`./${TOURNAMENT_PREFIX}/${slug}/`);
    // Client-rendered: the prerendered page carries a summary, not the list.
    await expect(page.locator('.bands .pair .sep').first()).toBeVisible();

    await checkPlayerTargets(page, '.bands .pair');
    const { pairs, lonely } = await lonelySlashes(page, '.bands .pair');
    expect(pairs).toBeGreaterThan(0);
    expect(lonely).toEqual([]);
  });

  test('in an entry list, keeps the slash beside a name and tap targets separate', async ({ page }) => {
    const slug = longestPairs('entries', (team) => [team[0] as number, team[1] as number]);
    test.skip(!slug, 'no published entry list has a pair of two long names');
    await page.goto(`./${TOURNAMENT_PREFIX}/${slug}/`);
    await expect(page.locator('.entries tbody .who .sep').first()).toBeVisible();

    await checkPlayerTargets(page, '.entries .who');
    const { pairs, lonely } = await lonelySlashes(page, '.entries .who');
    expect(pairs).toBeGreaterThan(0);
    expect(lonely).toEqual([]);
  });
});
