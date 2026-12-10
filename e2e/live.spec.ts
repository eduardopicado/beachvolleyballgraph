/**
 * Live scores on the page of an event being played.
 *
 * The answer is a real one, recorded from VIS: Itapema 2026, women, on the
 * morning of its pool day (`web/src/lib/live.fixture.xml`). It is served for
 * whichever published entry list this finds, with the clock set inside that
 * event's dates — so the page is "being played" whatever day the suite runs,
 * and its teams' names fall back to VIS's own where the entry list does not
 * know them. No request leaves the machine: `fixtures.ts` stubs VIS for every
 * test, and these serve the recording over that stub.
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, VIS_HOST } from './fixtures.js';
import { tournamentSlugs, TOURNAMENT_PREFIX } from '../shared/slug.js';
import type { Gender, TournamentsFile } from '../shared/schema.js';

const DATA = path.resolve(import.meta.dirname, '../web/public/v1');
const RECORDING = readFileSync(path.resolve(import.meta.dirname, '../web/src/lib/live.fixture.xml'), 'utf8');

/** A published entry list with a page and dates, and the day it opens. */
function subject(): { slug: string; opens: Date; ends: Date } | null {
  const dir = path.join(DATA, 'entries');
  if (!existsSync(dir)) return null;
  const all = Object.values((JSON.parse(readFileSync(path.join(DATA, 'tournaments.json'), 'utf8')) as TournamentsFile).tournaments);
  const slugs = tournamentSlugs(all, (t) => ({ name: t[0] as string, season: t[1] as number, gender: t[8] as Gender, code: t[4] as string }));
  const byCode = new Map<string, { slug: string; meta: (typeof all)[number] }>();
  for (const [t, slug] of slugs) byCode.set(t[4] as string, { slug, meta: t });
  for (const file of readdirSync(dir).sort()) {
    const hit = byCode.get(file.replace(/\.json$/, ''));
    const offset = hit?.meta[3];
    const span = hit?.meta[7];
    if (!hit || typeof offset !== 'number' || typeof span !== 'number' || span < 0) continue;
    const opens = new Date(Date.UTC(hit.meta[1] as number, 0, 1) + offset * 86_400_000);
    return { slug: hit.slug, opens, ends: new Date(opens.getTime() + span * 86_400_000) };
  }
  return null;
}

const found = subject();
const midday = (d: Date) => new Date(d.getTime() + 12 * 3_600_000);

/** Serve `body` for VIS and count the requests. */
async function serve(page: Page, body: string | (() => string)) {
  const asked: string[] = [];
  await page.route(`**://${VIS_HOST}/Vis2009/**`, (route) => {
    asked.push(decodeURIComponent(new URL(route.request().url()).searchParams.get('Request') ?? ''));
    return route.fulfill({ status: 200, contentType: 'application/xml', body: typeof body === 'string' ? body : body() });
  });
  return asked;
}

test.describe('live scores', () => {
  test.skip(!found, 'no published entry list has a page with dates');

  test('open on the day being played, with the entry list folded under them', async ({ page }) => {
    await page.clock.install({ time: midday(found!.opens) });
    await serve(page, RECORDING);
    await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
    const live = page.locator('.live-matches');
    await expect(live.getByRole('heading', { name: 'Matches' })).toBeVisible();
    // The first tab is the day still being played: 10 December in the recording.
    const first = live.locator('.tabs button').first();
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await expect(first).toHaveText(/^(Today|Thu 10 Dec)$/);
    await expect(live.locator('.tabs button')).toHaveText([/^(Today|Thu 10 Dec)$/, 'Qualification', 'Pools', 'Knockout']);
    // That day's 24 pool matches, in time order, none of them begun.
    await expect(live.locator('.match')).toHaveCount(24);
    await expect(live.locator('.slot h3').first()).toHaveText('10:00');
    await expect(page.locator('details.entries-fold')).not.toHaveAttribute('open', '');
  });

  test('show a finished match with its sets, and the winner first in weight', async ({ page }) => {
    await page.clock.install({ time: midday(found!.opens) });
    await serve(page, RECORDING);
    await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
    await page.locator('.live-matches .tabs button', { hasText: 'Qualification' }).click();
    const matches = page.locator('.live-matches .match');
    await expect(matches).toHaveCount(8);
    // Shiba/Reika lost to Hegeile/Vitoria 21–14, 18–21, 14–16.
    const m = matches.filter({ hasText: 'Shiba' });
    await expect(m.locator('.state')).toHaveText('Final');
    await expect(m.locator('.side').first().locator('.sets span')).toHaveText(['21', '18', '14']);
    await expect(m.locator('.side').nth(1)).toHaveClass(/won/);
  });

  test('draw each pool as a table of its four teams, with its matches', async ({ page }) => {
    await page.clock.install({ time: midday(found!.opens) });
    await serve(page, RECORDING);
    await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
    await page.locator('.live-matches .tabs button', { hasText: 'Pools' }).click();
    await expect(page.locator('.live-matches .pool')).toHaveCount(8);
    const a = page.locator('.live-matches .pool').first();
    await expect(a.locator('h3')).toHaveText('Pool A');
    await expect(a.locator('tbody tr')).toHaveCount(4);
    await expect(a.locator('.match')).toHaveCount(4);
  });

  test('mark a match being played, and say how many are', async ({ page }) => {
    await page.clock.install({ time: midday(found!.opens) });
    // The recording with pool A's first match in its second set, 21–19 and 12–14.
    const playing = RECORDING.replace(
      /(<BeachMatch NoInTournament="1" NoRound="349620"[^>]*?)PointsTeamASet1="[^"]*" PointsTeamBSet1="[^"]*" PointsTeamASet2="[^"]*" PointsTeamBSet2="[^"]*"([^>]*?)Status="1"/,
      '$1PointsTeamASet1="21" PointsTeamBSet1="19" PointsTeamASet2="12" PointsTeamBSet2="14"$2Status="5"',
    );
    expect(playing, 'the recording changed shape; this edit no longer applies').not.toBe(RECORDING);
    await serve(page, playing);
    await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
    const m = page.locator('.live-matches .match.is-live');
    await expect(m).toHaveCount(1);
    await expect(m.locator('.state')).toHaveText('Live · set 2');
    await expect(m.locator('.sets .now')).toHaveText(['12', '14']);
    await expect(page.locator('.live-matches .livebar')).toContainText('1 match being played');
  });

  test('ask again every minute, and add the pool rankings from the second answer on', async ({ page }) => {
    await page.clock.install({ time: midday(found!.opens) });
    const asked = await serve(page, RECORDING);
    await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
    await expect(page.locator('.live-matches .match').first()).toBeVisible();
    // The first answer names the pools; their rankings are asked for at once.
    expect(asked).toHaveLength(2);
    expect(asked[0]).not.toContain('GetBeachRoundRanking');
    expect(asked[1]!.match(/GetBeachRoundRanking/g)).toHaveLength(8);
    await page.clock.runFor(60_000);
    await expect.poll(() => asked.length).toBe(3);
    expect(asked[2]).toContain('GetBeachRoundRanking');
  });

  test('stop asking once every match is over', async ({ page }) => {
    await page.clock.install({ time: midday(found!.opens) });
    const over = RECORDING.replace(/Status="\d+"/g, 'Status="15"');
    const asked = await serve(page, over);
    await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
    await expect(page.locator('.live-matches .match').first()).toBeVisible();
    const before = asked.length;
    await page.clock.runFor(5 * 60_000);
    // A request the page did make would reach the route a moment after the
    // clock moves, not with it: give it that moment before counting.
    await page.waitForTimeout(1_000);
    expect(asked.length).toBe(before);
  });

  test('leave the page as it was when VIS fails', async ({ page }) => {
    await page.clock.install({ time: midday(found!.opens) });
    await page.route(`**://${VIS_HOST}/Vis2009/**`, (route) => route.fulfill({ status: 503, body: '' }));
    await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
    await expect(page.locator('.entries table').first()).toBeVisible();
    await expect(page.locator('.live-matches')).toHaveCount(0);
    await expect(page.locator('details.entries-fold')).toHaveCount(0);
  });

  test('ask nothing before the event begins', async ({ page }) => {
    await page.clock.install({ time: new Date(found!.opens.getTime() - 3 * 86_400_000) });
    const asked = await serve(page, RECORDING);
    await page.goto(`./${TOURNAMENT_PREFIX}/${found!.slug}/`);
    await expect(page.locator('.entries table, .entries .note').first()).toBeVisible();
    expect(asked).toHaveLength(0);
    await expect(page.locator('.live-matches')).toHaveCount(0);
  });
});
