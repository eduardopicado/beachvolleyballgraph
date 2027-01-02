/**
 * A finished event's matches, under tabs beside its classification.
 *
 * The answer is a real one, recorded from VIS on 1 January 2027: BPT Elite16
 * Hamburg 2025, men, all 52 matches over and its six pools ranked
 * (`web/src/lib/finished.fixture.xml`). The page is found through the
 * archive's own index, so the test follows it if its address changes, and is
 * skipped if the archive no longer has it. No request leaves the machine:
 * `fixtures.ts` stubs VIS for every test, and these serve the recording over
 * that stub.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, asksStatistics, NO_STATISTICS, publishedFields, visRequest, VIS_HOST } from './fixtures.js';
import { TOURNAMENT_PREFIX } from '../shared/slug.js';
import { FIRST_MATCH_SEASON, parseLive } from '../web/src/lib/live.js';
import type { ClassificationFile } from '../shared/schema.js';
import { allAnswered } from './allAnswered.js';

const DATA = path.resolve(import.meta.dirname, '../web/public/v1');
const RECORDING = readFileSync(path.resolve(import.meta.dirname, '../web/src/lib/finished.fixture.xml'), 'utf8');

const { classifications } = publishedFields();
const hamburg = classifications.find((row) => row.code === 'MHAM2025')?.slug;
const older = classifications.find((row) => row.season < FIRST_MATCH_SEASON)?.slug;

/** The matches the page should count: every one with a team on it. */
const recorded = parseLive(RECORDING).matches.filter((m) => m.a || m.b);
const KNOCKOUT = ['R18', 'R12', 'QF', 'SF', 'F3', 'F1'];

/** Serve `body` for VIS, with no statistics besides (match-details.spec.ts has those), and count the requests. */
async function serve(page: Page, body: string) {
  const asked: string[] = [];
  await page.route(`**://${VIS_HOST}/Vis2009/**`, (route) => {
    const request = visRequest(route);
    asked.push(request);
    return route.fulfill({ status: 200, contentType: 'application/xml', body: asksStatistics(request) ? NO_STATISTICS : body });
  });
  return asked;
}

test.describe('a finished event’s matches', () => {
  test.skip(!hamburg, 'the archive has no classification for Hamburg 2025, men');

  test('open on the classification, with the stages after it, latest first', async ({ page }) => {
    await serve(page, RECORDING);
    await page.goto(`./${TOURNAMENT_PREFIX}/${hamburg}/`);
    const results = page.locator('.live-matches.results');
    const tabs = results.locator('.tabs button');
    await expect(tabs).toHaveText(['Final classification', 'Knockout', 'Pools', 'Qualification']);
    await expect(tabs.first()).toHaveAttribute('aria-pressed', 'true');
    // The classification as the prerenderer wrote it, now under its tab, its
    // heading left to a screen reader since the tab already names it.
    const file = JSON.parse(readFileSync(path.join(DATA, 'classifications', 'MHAM2025.json'), 'utf8')) as ClassificationFile;
    await expect(results.locator('.bands .team')).toHaveCount(file.teams.length);
    await expect(results.locator('h2', { hasText: 'Final classification' })).toHaveClass('sr-only');
    await expect(page.locator('.bands')).toHaveCount(1);
  });

  test('draw the knockout to the final, its players linked as in the classification', async ({ page }) => {
    await serve(page, RECORDING);
    await page.goto(`./${TOURNAMENT_PREFIX}/${hamburg}/`);
    const results = page.locator('.live-matches.results');
    await expect(results.locator('.bands .band').first()).toBeVisible();
    const champions = await results
      .locator('.bands .band')
      .first()
      .locator('.pair a')
      .evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    expect(champions, 'the champions are two linked players').toHaveLength(2);

    await results.locator('.tabs button', { hasText: 'Knockout' }).click();
    await expect(results.locator('.livebar')).toHaveText(`${recorded.length} matches · scores from FIVB · times in Hamburg`);
    await expect(results.locator('.slot h3')).toHaveText([
      'Round of 18',
      'Round of 12',
      'Quarterfinals',
      'Semifinals',
      'Final 3rd Place',
      'Final 1st Place',
    ]);
    await expect(results.locator('.slot .match')).toHaveCount(recorded.filter((m) => KNOCKOUT.includes(m.round)).length);
    const won = results.locator('.slot[aria-label="Final 1st Place"] .side.won .who a');
    await expect(won).toHaveCount(2);
    expect(await won.evaluateAll((as) => as.map((a) => a.getAttribute('href')).sort())).toEqual([...champions].sort());
    await expect(results.locator('.state.final').first()).toHaveText('Final');
  });

  test('draw the pools with their tables, and the qualification', async ({ page }) => {
    await serve(page, RECORDING);
    await page.goto(`./${TOURNAMENT_PREFIX}/${hamburg}/`);
    const results = page.locator('.live-matches.results');
    await results.locator('.tabs button', { hasText: 'Pools' }).click();
    await expect(results.locator('.pool table')).toHaveCount(6);
    await expect(results.locator('.pool .match')).toHaveCount(recorded.filter((m) => m.round.startsWith('P')).length);
    await results.locator('.tabs button', { hasText: 'Qualification' }).click();
    await expect(results.locator('.slot h3')).toHaveText(['Round 1']);
    await expect(results.locator('.slot .match')).toHaveCount(recorded.filter((m) => m.round === 'I').length);
  });

  for (const phone of [false, true]) {
    test.describe(phone ? 'on a phone' : 'with a keyboard', () => {
      if (phone) test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true });

      test('retry missing standings without losing matches or leaving Pools', async ({ page }) => {
        await page.clock.install();
        const answered = await allAnswered(page);
        let attempts = 0;
        let release!: () => void;
        const pending = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route(`**://${VIS_HOST}/Vis2009/**`, async (route) => {
          const request = visRequest(route);
          if (request.includes('GetBeachRoundRanking')) {
            attempts++;
            if (attempts <= 5) return route.fulfill({ status: 503, body: '' });
            await pending;
          }
          return route.fulfill({ status: 200, contentType: 'application/xml', body: RECORDING });
        });
        await page.goto(`./${TOURNAMENT_PREFIX}/${hamburg}/`);
        const results = page.locator('.live-matches.results');
        const pools = results.getByRole('button', { name: 'Pools', exact: true });
        const retry = results.getByRole('button', { name: 'Try again' });
        await pools.click();
        await expect(results.locator('.pool .match').first()).toBeVisible();
        await expect.poll(() => attempts).toBe(1);
        for (let i = 2; i <= 4; i++) {
          await expect(retry).toHaveCount(0);
          await answered();
          await page.clock.runFor(60_000);
          await expect.poll(() => attempts).toBe(i);
        }
        await expect(retry).toBeVisible();
        await expect(results.locator('.pool table')).toHaveCount(0);
        await expect(results.getByRole('alert')).toContainText('Could not load pool standings.');
        if (phone) {
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
          expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        const tryAgain = () => (phone ? retry.tap() : retry.press('Enter'));
        // A failed manual attempt must leave the control usable.
        await tryAgain();
        await expect.poll(() => attempts).toBe(5);
        await expect(retry).toBeEnabled();
        await tryAgain();
        await expect.poll(() => attempts).toBe(6);
        await expect(retry).toBeDisabled();
        await expect(results.getByRole('alert')).toContainText('Loading pool standings');
        await expect(results.locator('.pool .match').first()).toBeVisible();
        release();
        await expect(results.locator('.pool table')).toHaveCount(6);
        await expect(pools).toHaveAttribute('aria-pressed', 'true');
        await expect(retry).toHaveCount(0);
        await page.clock.runFor(2 * 60_000);
        expect(attempts).toBe(6);
      });
    });
  }

  test('show a pool FIVB will not rank as its matches, with nothing to try again', async ({ page }) => {
    // As VIS answers for every pool of seven draws, Olsztyn 2017 among them.
    const refused = RECORDING.replace(
      /<BeachRoundRanking\b[^>]*>[\s\S]*?<\/BeachRoundRanking>/g,
      '<InternalServerError>NotARankingRound</InternalServerError>',
    );
    expect(refused.match(/NotARankingRound/g), 'the recording changed shape: no rankings to refuse').toHaveLength(6);
    await page.clock.install();
    const asked = await serve(page, refused);
    await page.goto(`./${TOURNAMENT_PREFIX}/${hamburg}/`);
    const results = page.locator('.live-matches.results');
    await results.getByRole('button', { name: 'Pools', exact: true }).click();
    await expect(results.locator('.pool')).toHaveCount(6);
    await expect.poll(() => asked.length).toBe(3);
    await page.clock.runFor(5 * 60_000);
    await page.waitForTimeout(1_000);
    expect(asked).toHaveLength(3);
    await expect(results.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await expect(results.locator('.pool table')).toHaveCount(0);
    await expect(results.locator('.pool .match')).toHaveCount(recorded.filter((m) => m.round.startsWith('P')).length);
  });

  test('ask once, and never again, even for a match VIS never marked over', async ({ page }) => {
    await page.clock.install();
    // A quarterfinal left at "set 2" and an empty slot of the draw, as VIS
    // still holds for 29 finished events (lib/useLive.ts).
    const stale = RECORDING.replace(/(<BeachMatch NoInTournament="40" [^>]*?)Status="15"/, '$1Status="5"').replace(
      '</BeachMatches>',
      '<BeachMatch NoInTournament="99" NoRound="331653" LocalDate="2025-08-29" LocalTime="" Court="" NoPlayerA1="" NoPlayerA2="" NoPlayerB1="" NoPlayerB2="" TeamAName="" TeamBName="" TeamAFederationCode="" TeamBFederationCode="" Status="1"/></BeachMatches>',
    );
    expect(stale.match(/Status="5"/g), 'the recording changed shape: no quarterfinal to leave unfinished').toHaveLength(1);
    expect(stale.match(/NoInTournament="99"/g), 'the recording changed shape: nowhere to add an empty match').toHaveLength(1);
    const asked = await serve(page, stale);
    await page.goto(`./${TOURNAMENT_PREFIX}/${hamburg}/`);
    const results = page.locator('.live-matches.results');
    await results.locator('.tabs button', { hasText: 'Knockout' }).click();
    // The first answer names the pools; their rankings come in a second, and
    // the players' statistics are asked for besides.
    await expect.poll(() => asked.length).toBe(3);
    await page.clock.runFor(5 * 60_000);
    // A request the page did make would reach the route a moment after the
    // clock moves, not with it: give it that moment before counting.
    await page.waitForTimeout(1_000);
    expect(asked).toHaveLength(3);
    // Over, whatever VIS says: no live state, and no slot nobody played.
    await expect(results.locator('.match.is-live')).toHaveCount(0);
    await expect(results.locator('.state.live')).toHaveCount(0);
    await expect(results.locator('.tbd')).toHaveCount(0);
    await expect(results.locator('.slot .match')).toHaveCount(recorded.filter((m) => KNOCKOUT.includes(m.round)).length);
    await expect(results.locator('.livebar')).toHaveText(`${recorded.length} matches · scores from FIVB · times in Hamburg`);
  });

  test('ask again a minute after a first ask that fails', async ({ page }) => {
    // It used to stop there: asked once already. The matches came back only
    // if the reader switched tabs and returned (lib/livePoll.ts).
    await page.clock.install();
    const answered = await allAnswered(page);
    let failing = true;
    await page.route(`**://${VIS_HOST}/Vis2009/**`, (route) =>
      failing
        ? route.fulfill({ status: 503, body: '' })
        : route.fulfill({ status: 200, contentType: 'application/xml', body: RECORDING }),
    );
    await page.goto(`./${TOURNAMENT_PREFIX}/${hamburg}/`);
    await expect(page.locator('.bands .team').first()).toBeVisible();
    await expect(page.locator('.live-matches')).toHaveCount(0);
    await answered();
    failing = false;
    await page.clock.runFor(60_000);
    await expect(page.locator('.live-matches.results .tabs button')).toHaveText([
      'Final classification',
      'Knockout',
      'Pools',
      'Qualification',
    ]);
  });

  test('keep the page as it was when VIS has no matches', async ({ page }) => {
    // The stub's own answer: none.
    await page.goto(`./${TOURNAMENT_PREFIX}/${hamburg}/`);
    await expect(page.locator('.bands .team').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Final classification' })).toBeVisible();
    await page.waitForTimeout(1_000);
    await expect(page.locator('.live-matches')).toHaveCount(0);
  });
});

test('a finished event from before VIS holds matches asks it nothing', async ({ page }) => {
  test.skip(!older, `no classified event before ${FIRST_MATCH_SEASON}`);
  const asked = await serve(page, RECORDING);
  await page.goto(`./${TOURNAMENT_PREFIX}/${older}/`);
  await expect(page.locator('.bands .team').first()).toBeVisible();
  await page.waitForTimeout(1_000);
  expect(asked).toHaveLength(0);
  await expect(page.locator('.live-matches')).toHaveCount(0);
});
