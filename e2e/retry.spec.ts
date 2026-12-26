/**
 * Every load that can fail offers a second try, and the second try works.
 *
 * Ten messages on the site said "Could not load …" and two of them offered a
 * way out; the rest were dead ends that only a reload could leave, and a
 * reload on a player card also closed the card. `lib/load.ts` gave every
 * failed load a retry, and `CouldNotLoad` draws it. Each test here fails a
 * file until the reader is told, lets the network recover, and expects "Try
 * again" to bring the content — the graph's own two panels are
 * slice-error.spec.ts.
 *
 * The file fails until recovered, not once: a page's first load asks twice
 * before it says anything (see slice-error.spec.ts), and a failure the page
 * rides out is not one it shows.
 */

import type { Page } from '@playwright/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect, graph, manifest, players, results, tournamentIndex } from './fixtures.js';
import { sliceSlug, tournamentSlugs, TOURNAMENT_PREFIX } from '../shared/slug.js';
import { boardsFor } from '../web/src/lib/records.js';
import type { Gender, RecordsFile, TimelineFilter, TournamentsFile } from '../shared/schema.js';

const DATA = path.resolve(import.meta.dirname, '../web/public/v1');

// The browser reports an aborted request as a console error: the failure
// each test makes on purpose, so not one the guard in fixtures.ts should see.
const ABORTED = 'console.error: Failed to load resource: net::ERR_FAILED';
const forgive = (jsErrors: string[]) => jsErrors.splice(0, jsErrors.length, ...jsErrors.filter((e) => e !== ABORTED));

/** Fail every request for `url` until the returned function is called. */
async function failUntilRecovered(page: Page, url: string) {
  let failing = true;
  await page.route(url, (route) => (failing ? route.abort() : route.continue()));
  return () => {
    failing = false;
  };
}

/** The alert says what failed; after recovery its button brings it. */
async function tryAgain(page: Page, recover: () => void, what: string) {
  const alert = page.getByRole('alert').filter({ hasText: `Could not load ${what}.` });
  await expect(alert).toBeVisible();
  recover();
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(alert).toHaveCount(0);
}

const PARIS = `./${TOURNAMENT_PREFIX}/paris-2024-men/`;

test('the tournament index', async ({ page, jsErrors }) => {
  const recover = await failUntilRecovered(page, '**/v1/tournaments.json');
  await page.goto('./tournaments/');
  await tryAgain(page, recover, 'the tournament index');
  await expect(page.locator('.tournament-index tbody a').first()).toBeVisible();
  forgive(jsErrors);
});

test('a tournament page without its prerendered facts', async ({ page, jsErrors }) => {
  // A page cached from before the facts existed, which resolves its slug from
  // the index instead.
  await page.route(`**/${TOURNAMENT_PREFIX}/paris-2024-men/`, async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace(/<script type="application\/json" id="tournament-facts">.*?<\/script>/s, '');
    await route.fulfill({ response, body: html });
  });
  const recover = await failUntilRecovered(page, '**/v1/tournaments.json');
  await page.goto(PARIS);
  await tryAgain(page, recover, 'the tournament index');
  await expect(page.locator('.tournament-page .band').first()).toBeVisible();
  forgive(jsErrors);
});

test('a played tournament’s classification', async ({ page, jsErrors }) => {
  const recover = await failUntilRecovered(page, '**/v1/classifications/*.json');
  await page.goto(PARIS);
  await tryAgain(page, recover, 'this tournament’s classification');
  await expect(page.locator('.tournament-page .band').first()).toBeVisible();
  forgive(jsErrors);
});

/** Any published entry list that has a page. */
function entryListPage(): { code: string; slug: string } | null {
  const dir = path.join(DATA, 'entries');
  if (!existsSync(dir)) return null;
  const rows = Object.values(
    (JSON.parse(readFileSync(path.join(DATA, 'tournaments.json'), 'utf8')) as TournamentsFile).tournaments,
  ).filter((row): row is NonNullable<typeof row> => row !== null);
  // Over every tournament, as the prerenderer does: a clash suffix depends on the whole set.
  const slugs = tournamentSlugs(rows, (t) => ({
    name: t[0] as string,
    season: t[1] as number,
    gender: t[8] as Gender,
    code: t[4] as string,
  }));
  const byCode = new Map([...slugs].map(([t, slug]) => [t[4] as string, slug]));
  for (const file of readdirSync(dir).sort()) {
    const code = file.replace(/\.json$/, '');
    const slug = byCode.get(code);
    if (slug) return { code, slug };
  }
  return null;
}

test('an unplayed tournament’s entry list', async ({ page, jsErrors }) => {
  const found = entryListPage();
  test.skip(!found, 'no published entry list has a page');
  const recover = await failUntilRecovered(page, `**/v1/entries/${found!.code}.json`);
  await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
  await tryAgain(page, recover, 'this tournament’s entry list');
  await expect(page.locator('.tournament-page .entries')).toBeVisible();
  forgive(jsErrors);
});

test('the records', async ({ page, jsErrors }) => {
  const recover = await failUntilRecovered(page, '**/v1/records.json');
  await page.goto('./records/');
  await tryAgain(page, recover, 'the records');
  await expect(page.locator('.records-page .board').first()).toBeVisible();
  forgive(jsErrors);
});

test('the events behind a record', async ({ page, jsErrors }) => {
  // The men's Olympic medals board, as records.spec.ts opens it.
  const file = JSON.parse(readFileSync(path.join(DATA, 'records.json'), 'utf8')) as RecordsFile;
  const rows = boardsFor(file, 'M').find((b) => b.key === 'pair-olympics')!.rows;
  const row = rows.find((r) => r.who.some((w) => w.name.includes('Sørum')))!;
  const recover = await failUntilRecovered(page, '**/v1/tournaments.json');
  await page.goto('./records/');
  const board = page.locator('.records-page .board', { has: page.locator('h2', { hasText: /^Most Olympic medals as a pair$/ }) });
  const li = board.locator(':scope > ol > li').nth(rows.indexOf(row));
  await li.locator('button.value').click();
  await tryAgain(page, recover, 'the events');
  await expect(li.locator('.events li')).toHaveCount(row.value);
  forgive(jsErrors);
});

const COUNTRY = 'BRA';
const GENDER = 'M' as const;
const slicePage = (code: string, gender: Gender, id: number) =>
  `./${sliceSlug(manifest().countries.find((c) => c.code === code)!.name, gender)}/?player=${id}`;

/** A Brazilian man with a coded tournament on his timeline, as classification.spec.ts finds one. */
function careerPlayer() {
  const tournaments = tournamentIndex();
  const sliceResults = results(COUNTRY, GENDER);
  const nodes = [...graph(COUNTRY, GENDER).nodes].sort((a, b) => b.tournaments - a.tournaments);
  for (const node of nodes) {
    for (const [no] of sliceResults.players[node.id] ?? []) {
      const meta = tournaments[no];
      if (meta && meta.length > 4 && meta[4]) return { node, name: meta[0] as string };
    }
  }
  throw new Error('no player in this slice has a coded tournament');
}

test('a season on the timeline', async ({ page, jsErrors }) => {
  const { node } = careerPlayer();
  const recover = await failUntilRecovered(page, `**/v1/results/${COUNTRY}-${GENDER}.json`);
  await page.goto(slicePage(COUNTRY, GENDER, node.id));
  await page.getByRole('button', { name: 'Timeline' }).click();
  await page.locator('.timeline .season').first().click();
  await tryAgain(page, recover, 'this season’s tournaments');
  await expect(page.locator('.timeline .events > li').first()).toBeVisible();
  forgive(jsErrors);
});

test('a timeline filtered by a chip', async ({ page, jsErrors }) => {
  const LABEL: Record<TimelineFilter, string> = { olympics: 'Olympics', 'world-champs': 'Worlds', 'tour-podium': 'Tour podiums' };
  const subject = players(COUNTRY, GENDER).players.find((p) => p.filters?.length);
  expect(subject, `no ${COUNTRY} ${GENDER} player has a timeline chip`).toBeTruthy();
  const recover = await failUntilRecovered(page, `**/v1/results/${COUNTRY}-${GENDER}.json`);
  await page.goto(slicePage(COUNTRY, GENDER, subject!.id));
  await page.getByRole('button', { name: 'Timeline' }).click();
  await page.locator('.tl-filters button', { hasText: LABEL[subject!.filters![0]!] }).click();
  await tryAgain(page, recover, 'the tournaments');
  await expect(page.locator('.timeline.is-filtered .events > li').first()).toBeVisible();
  forgive(jsErrors);
});

test('a tournament opened from the timeline', async ({ page, jsErrors }) => {
  const { node, name } = careerPlayer();
  const recover = await failUntilRecovered(page, '**/v1/classifications/*.json');
  await page.goto(slicePage(COUNTRY, GENDER, node.id));
  await page.getByRole('button', { name: 'Timeline' }).click();
  const trigger = page.locator('.events button.name', { hasText: name }).first();
  for (const season of await page.locator('.timeline .season').all()) {
    await season.click();
    if (await trigger.count()) break;
  }
  await trigger.click();
  await tryAgain(page, recover, 'this tournament’s classification');
  await expect(page.locator('.tournament-panel .team').first()).toBeVisible();
  forgive(jsErrors);
});

test('a stalled classification times out and Try again makes a fresh request', async ({ page }) => {
  await page.clock.install();
  let requests = 0;
  await page.route('**/v1/classifications/*.json', (route) => {
    // The first screen preload and the page's own attempt both hang.
    if (++requests > 2) return route.continue();
  });
  await page.goto(PARIS);
  await expect.poll(() => requests).toBe(1);
  await page.clock.fastForward(10_000);
  await expect.poll(() => requests).toBe(2);
  await page.clock.fastForward(10_000);
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(page.locator('.tournament-page .band').first()).toBeVisible();
  expect(requests).toBe(3);
});

test('a cached page can show its classification while the series index is stalled', async ({ page }) => {
  // Older builds have tournament facts without the editions.
  await page.route('**/tournament/paris-2024-men/', async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace(
      /(<script type="application\/json" id="tournament-facts">)([^<]+)/,
      (_, start, json) => {
        const facts = JSON.parse(json);
        delete facts.series;
        return start + JSON.stringify(facts);
      },
    );
    await route.fulfill({ response, body: html });
  });
  let asked = false;
  await page.route('**/v1/series/index.json', () => { asked = true; });
  await page.goto(PARIS);
  await expect.poll(() => asked).toBe(true);
  await expect(page.locator('.tournament-page .band').first()).toBeVisible();
});
