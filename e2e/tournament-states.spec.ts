/**
 * Build a tournament page in memory against the production assets. No entry
 * file, event date or player in the changing archive is required. Only this
 * tab sees the fixture, so synthetic data can never enter the deploy artifact.
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { EntriesFile, TournamentPageFacts } from '../shared/schema.js';
import { factsScript } from '../ingest/prerender.js';
import { test, expect, VIS_HOST } from './fixtures.js';

const facts: TournamentPageFacts = {
  slug: 'itapema-2026-women', code: 'WTEST26', no: '12345', name: 'Itapema',
  season: 2026, gender: 'W', tier: 'beach-pro-tour', level: 'Elite16', country: 'BR',
  start: '2026-12-09', end: '2026-12-13', played: false, counterpart: null, series: [],
  federations: { BRA: ['Brazil', 'BR'], USA: ['United States', 'US'], THA: ['Thailand', 'TH'] },
};
const longName = 'Worapeerachayakorn Kongphopsarutawadee';
const ranked: EntriesFile = {
  code: facts.code, gender: facts.gender,
  teams: [[1, 2, 'THA', 90, 35], [3, 4, 'USA', 70, 60], [5, 6, 'BRA', 60, 40]],
  players: {
    1: longName, 2: 'Mali Arun', 3: 'Sam Hart', 4: 'Jo West', 5: 'Ana Luz', 6: 'Lia Reis',
    7: 'Mia Hill', 8: 'Zoe Gray', 9: 'Rosa Silva', 10: 'Clara Santos',
  },
};

async function openField(page: Page, entries: EntriesFile, live = false) {
  const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
  const body = html.replace('</head>', () => factsScript(facts) + '</head>');
  const url = `./tournament/${facts.slug}/`;
  await page.clock.setFixedTime(new Date(live ? '2026-12-10T13:00Z' : '2026-12-01T12:00Z'));
  await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body }));
  await page.route(`**/v1/entries/${facts.code}.json`, (route) => route.fulfill({ json: entries }));
  await page.goto(url);
  await expect(page.locator('.tournament-page h1')).toContainText(facts.name);
}

test.use({ viewport: { width: 360, height: 800 }, hasTouch: true });

test('ranked teams fit on a phone and keep their rank after sorting', async ({ page }) => {
  await openField(page, ranked);
  const table = page.locator('.entries table');
  await expect(table.getByText(longName)).toBeVisible();
  await expect(table.locator('thead th')).toHaveCount(5);
  expect(await table.evaluate((el) => el.scrollWidth <= el.parentElement!.clientWidth)).toBe(true);
  await table.getByRole('button', { name: 'Tech', exact: true }).click();
  await expect(table.locator('tbody tr td:first-child')).toHaveText(['2', '3', '1']);
});

test('unranked teams open by federation without sortable points', async ({ page }) => {
  await openField(page, { ...ranked, teams: [[1, 2, 'THA'], [5, 6, 'BRA', null, null]] });
  const table = page.locator('.entries table');
  await expect(table.locator('thead th')).toHaveText([/^Team/, /^Fed\./, 'Entry', 'Tech']);
  await expect(table.getByRole('button', { name: /Entry|Tech/ })).toHaveCount(0);
  await expect(table.locator('tbody tr .fed')).toHaveText([/BRA/, /THA/]);
});

test('medical and late withdrawals keep their full reasons with the right teams', async ({ page }) => {
  await openField(page, {
    ...ranked,
    withdrawn: [[7, 8, 'USA', null, null, 'medical'], [9, 10, 'BRA', null, null, 'late']],
  });
  const rows = page.locator('table.gone tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Mia Hill' }).getByRole('cell', { name: 'Medical certificate' })).toBeVisible();
  await expect(rows.filter({ hasText: 'Rosa Silva' }).getByRole('cell', { name: 'Late withdrawal' })).toBeVisible();
});

test('live scores open on the recorded pool day with entries under their tab', async ({ page }) => {
  const recording = readFileSync(new URL('../web/src/lib/live.fixture.xml', import.meta.url), 'utf8');
  await page.route(`**://${VIS_HOST}/Vis2009/**`, (route) =>
    route.fulfill({ contentType: 'application/xml', body: recording }));
  await openField(page, ranked, true);
  const live = page.locator('.live-matches');
  await expect(live.locator('.match')).toHaveCount(24);
  await expect(live.locator('.entries')).toHaveCount(0);
  await live.getByRole('button', { name: 'Entry list' }).click();
  await expect(live.locator('.entries tbody tr')).toHaveCount(3);
});

test('an empty entry list explains why there is no table', async ({ page }) => {
  await openField(page, { ...ranked, teams: [], players: {} });
  await expect(page.locator('.entries .note')).toHaveText('No teams have entered yet.');
  await expect(page.locator('.entries table')).toHaveCount(0);
});
