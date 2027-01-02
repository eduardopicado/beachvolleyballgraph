/**
 * The knockout as a bracket, on an iPad and wider.
 *
 * The answer is a real one, recorded from VIS on 18 December 2026: Beach Elite
 * Itapema 2026, women, every match over (`web/src/lib/bracket.fixture.xml`).
 * Its own page shows it as a finished event. For the bracket while an event
 * is played, the same answer is cut back to the quarterfinals — two on court,
 * two still to start, nothing after them decided — and served to whichever
 * published entry list's page the archive has, with the clock inside that
 * event's dates, as live.spec.ts does. No request leaves the machine.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, publishedFields, VIS_HOST } from './fixtures.js';
import { TOURNAMENT_PREFIX } from '../shared/slug.js';
import { toZone, venueZone } from '../web/src/lib/venueTime.js';
import { parseLive } from '../web/src/lib/live.js';

const RECORDING = readFileSync(path.resolve(import.meta.dirname, '../web/src/lib/bracket.fixture.xml'), 'utf8');
const HAMBURG = readFileSync(path.resolve(import.meta.dirname, '../web/src/lib/finished.fixture.xml'), 'utf8');

const pageOf = (code: string) => publishedFields().classifications.find((row) => row.code === code)?.slug;

const itapema = pageOf('WITAPE26');
const hamburg = pageOf('MHAM2025');

/** A published entry list's page and the day its event opens, so the page is "being played". */
const playing = (() => {
  for (const row of publishedFields().entries) {
    if (!row.start || !row.end) continue;
    return {
      slug: row.slug,
      midday: new Date(row.start.getTime() + 12 * 3_600_000),
      zone: venueZone(row.country, row.name),
    };
  }
  return null;
})();

/**
 * The recording on the Saturday afternoon: quarterfinals 49 and 50 between
 * their first and second sets, the first as played, 51 and 52 still to start,
 * and the semifinals and both finals with no team yet.
 */
const MIDWAY = RECORDING.replace(/<BeachMatch NoInTournament="(\d+)"[^>]*?\/>/g, (whole, n: string) => {
  const no = Number(n);
  if (no === 49 || no === 50) {
    return whole.replace(/Status="\d+"/, 'Status="4"').replace(/PointsTeam([AB])Set([23])="\d*"/g, 'PointsTeam$1Set$2=""');
  }
  if (no === 51 || no === 52) return whole.replace(/Status="\d+"/, 'Status="1"').replace(/PointsTeam([AB])Set(\d)="\d*"/g, 'PointsTeam$1Set$2=""');
  if (no >= 53) {
    return whole
      .replace(/Status="\d+"/, 'Status="1"')
      .replace(/PointsTeam([AB])Set(\d)="\d*"/g, 'PointsTeam$1Set$2=""')
      .replace(/(NoPlayer[AB][12]|Team[AB]Name|Team[AB]FederationCode)="[^"]*"/g, '$1=""');
  }
  return whole;
});

/** A match not started, and with no team on `sides`. */
function unplayed(match: string, sides = '') {
  const m = match.replace(/Status="\d+"/, 'Status="1"').replace(/PointsTeam([AB])Set(\d)="\d*"/g, 'PointsTeam$1Set$2=""');
  return sides ? m.replace(new RegExp(`(NoPlayer[${sides}][12]|Team[${sides}]Name|Team[${sides}]FederationCode)="[^"]*"`, 'g'), '$1=""') : m;
}
const recordingWith = (cut: (n: number, match: string) => string) =>
  RECORDING.replace(/<BeachMatch NoInTournament="(\d+)"[^>]*?\/>/g, (whole, n: string) => cut(Number(n), whole));

/** Friday morning: the round of 24 still to start, each pool winner waiting on side A of a round-of-16 match. */
const FRIDAY = recordingWith((n, m) => (n < 33 ? m : n <= 40 ? unplayed(m) : n <= 48 ? unplayed(m, 'B') : unplayed(m, 'AB')));
/** The knockout drawn with no team in it yet, as while the pools are played. */
const DRAWN = recordingWith((n, m) => (n < 33 ? m : unplayed(m, 'AB')));

const IPAD_SIDEWAYS = { width: 1180, height: 820 };
const IPAD_UPRIGHT = { width: 820, height: 1180 };

async function serve(page: Page, body: string) {
  await page.route(`**://${VIS_HOST}/Vis2009/**`, (route) => route.fulfill({ status: 200, contentType: 'application/xml', body }));
}

async function knockout(page: Page, slug: string) {
  await page.goto(`./${TOURNAMENT_PREFIX}/${slug}/`);
  await page.locator('.live-matches .tabs button', { hasText: 'Knockout' }).click();
}

/** Between each box and the one under it in its round. */
const gapsIn = (page: Page) =>
  page.locator('.bracket').evaluate((b) =>
    [...b.querySelectorAll('.col')].flatMap((c) => {
      const boxes = [...c.querySelectorAll(':scope .cells > .cell > .stack > .box')].map((x) => x.getBoundingClientRect());
      return boxes.slice(1).map((r, i) => r.top - boxes[i]!.bottom);
    }),
  );

/** A line's ends: `M x1 y1 H xm V y2 H x2`. */
const ends = (d: string) => {
  const [, x1, y1, , y2, x2] = d.match(/^M([\d.]+) ([\d.]+)H([\d.]+)V([\d.]+)H([\d.]+)$/)!.map(Number);
  return { x1: x1!, y1: y1!, y2: y2!, x2: x2! };
};

test.describe('a finished knockout as a bracket', () => {
  test.skip(!itapema, 'the archive has no classification for Itapema 2026, women');

  test.describe('on an iPad on its side', () => {
    test.use({ viewport: IPAD_SIDEWAYS, hasTouch: true });

    test('draw every round, a box a match, a line from each to the next', async ({ page }) => {
      await serve(page, RECORDING);
      await knockout(page, itapema!);
      const bracket = page.locator('.bracket');
      await expect(bracket.locator('.col > h3')).toHaveText([
        'Round of 24Fri 11 Dec',
        'Round of 16Sat 12 Dec',
        'QuarterfinalsSat 12 Dec',
        'SemifinalsSun 13 Dec',
        'Final 1st PlaceSun 13 Dec',
      ]);
      // 8 + 8 + 4 + 2 + 1, and the third-place match under the final.
      await expect(bracket.locator('.box')).toHaveCount(24);
      // Not VIS's "Final 3rd Place", which under the final read as a second one.
      await expect(bracket.locator('.bronze h4')).toHaveText('3rd place');
      // A line out of every match but the two finals.
      await expect(bracket.locator('.lines path')).toHaveCount(22);
      // Every round at once on an iPad this way up, and the page no wider than the screen.
      const fit = await bracket.locator('.scroll').evaluate((s) => [s.scrollWidth, s.clientWidth]);
      expect(fit[0]).toBeLessThanOrEqual(fit[1]!);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(IPAD_SIDEWAYS.width);
      // The list's cards are not drawn as well.
      await expect(page.locator('.live-matches .slot')).toHaveCount(0);
    });

    test('run a round-of-24 winner’s line straight into the side they took', async ({ page }) => {
      await serve(page, RECORDING);
      await knockout(page, itapema!);
      const paths = page.locator('.bracket .lines path');
      await expect(paths).toHaveCount(22);
      const d = await paths.evaluateAll((ps) => ps.map((p) => p.getAttribute('d')!));
      // The first eight go from the round of 24 into the round of 16, each
      // the only way into its match from that round: level.
      for (const line of d.slice(0, 8)) expect(ends(line).y1).toBe(ends(line).y2);
      // Two quarterfinals into a semifinal meet between them.
      const [q1, q2] = d.slice(16, 18).map(ends);
      expect(q1!.y2).toBe(q2!.y2);
      expect(q1!.y1).toBeLessThan(q1!.y2);
      expect(q2!.y1).toBeGreaterThan(q2!.y2);
    });

    test('keep two boxes apart when one moves down to its next match and the one under it up', async ({ page }) => {
      // Itapema's seeds are all on side A, so its round of 24 moves as one.
      // With every other round-of-16 match turned round, they meet in pairs,
      // as the two quarterfinals of the BPT Finals in Doha did in 2023.
      const turned = recordingWith((n, m) =>
        n >= 41 && n <= 48 && n % 2 === 0
          ? m.replace(/(NoPlayer|PointsTeam|Team)([AB])(?=[A-Z0-9]\w*=)/g, (_, f: string, side: string) => f + (side === 'A' ? 'B' : 'A'))
          : m,
      );
      await serve(page, recordingWith((_, m) => m));
      await knockout(page, itapema!);
      await expect(page.locator('.bracket .lines path')).toHaveCount(22);
      const asOne = Math.min(...(await gapsIn(page)));
      expect(asOne).toBeGreaterThanOrEqual(15);
      expect(asOne).toBeLessThan(16.5);
      await serve(page, turned);
      await knockout(page, itapema!);
      await expect(page.locator('.bracket .lines path')).toHaveCount(22);
      const gaps = await gapsIn(page);
      expect(gaps.length).toBeGreaterThan(0);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(7.5);
      // No further apart than that takes: the draw above is as tall as its boxes.
      expect(Math.min(...gaps)).toBeLessThan(9.5);
      // And each still level with the side it goes into.
      const d = await page.locator('.bracket .lines path').evaluateAll((ps) => ps.slice(0, 8).map((p) => p.getAttribute('d')!));
      for (const line of d) expect(ends(line).y1).toBe(ends(line).y2);
    });

    test('name the winners, and open a match to its card, its teams lit through the draw', async ({ page }) => {
      await serve(page, RECORDING);
      await knockout(page, itapema!);
      const bracket = page.locator('.bracket');
      const final = bracket.locator('.box[data-n="56"]');
      await expect(final.locator('.row.won .who')).toHaveText('Nijeboer/Schoon');
      await expect(final.locator('.row.lost .who')).toHaveText('Thamela/Victoria');

      const qf = bracket.locator('.box[data-n="51"]');
      await qf.click();
      await expect(qf).toHaveAttribute('aria-expanded', 'true');
      const card = page.getByRole('dialog', { name: 'Quarterfinals: Kraft/Cheng v Müller/Tillmann' });
      await expect(card).toBeVisible();
      await expect(card.locator('.match .side')).toHaveCount(2);
      await expect(card.locator('.match .side.won .who')).toContainText('Müller');
      // Kraft/Cheng from the round of 16 on; Müller/Tillmann from it through the third-place match.
      await expect(bracket.locator('.row.hl-a')).toHaveCount(2);
      await expect(bracket.locator('.row.hl-b')).toHaveCount(4);

      await page.keyboard.press('Escape');
      await expect(card).toHaveCount(0);
      await expect(qf).toBeFocused();
      await expect(bracket.locator('.row.hl-a, .row.hl-b')).toHaveCount(0);

      await qf.click();
      await expect(card).toBeVisible();
      await page.locator('.tournament-page h1').click();
      await expect(card).toHaveCount(0);

      // The third-place match goes by its heading's name in its card, and to a screen reader.
      const bronze = bracket.locator('.box[data-n="55"]');
      await expect(bronze).toHaveAttribute('aria-label', /^3rd place: \S+ v \S+, /);
      await bronze.click();
      await expect(page.getByRole('dialog', { name: /^3rd place: / }).locator('.pop-h')).toHaveText('3rd place');
    });
  });

  test.describe('on an iPad upright', () => {
    test.use({ viewport: IPAD_UPRIGHT, hasTouch: true });

    test('scroll sideways, opening on the final once it is over', async ({ page }) => {
      await serve(page, RECORDING);
      await knockout(page, itapema!);
      const scroll = page.locator('.bracket .scroll');
      await expect(page.locator('.bracket .lines path')).toHaveCount(22);
      const [left, width, client] = await scroll.evaluate((s) => [s.scrollLeft, s.scrollWidth, s.clientWidth]);
      expect(width).toBeGreaterThan(client!);
      expect(left).toBe(width! - client!);
      await expect(page.locator('.bracket .box[data-n="56"]')).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(IPAD_UPRIGHT.width);
    });
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('keep the list', async ({ page }) => {
      await serve(page, RECORDING);
      await knockout(page, itapema!);
      await expect(page.locator('.live-matches .slot h3')).toHaveText([
        'Round of 24',
        'Round of 16',
        'Quarterfinals',
        'Semifinals',
        'Final 3rd Place',
        'Final 1st Place',
      ]);
      await expect(page.locator('.bracket')).toHaveCount(0);
    });
  });
});

test.describe('a knockout that is not one bracket', () => {
  test.skip(!hamburg, 'the archive has no classification for Hamburg 2025, men');
  test.use({ viewport: IPAD_SIDEWAYS, hasTouch: true });

  test('keep the list on an iPad too', async ({ page }) => {
    // Its round of 12 sent two losers on to the quarterfinals.
    await serve(page, HAMBURG);
    await knockout(page, hamburg!);
    await expect(page.locator('.live-matches .slot h3').first()).toHaveText('Round of 18');
    await expect(page.locator('.bracket')).toHaveCount(0);
  });
});

test.describe('a knockout being played, as a bracket', () => {
  test.skip(!playing, 'no published entry list has a page with dates');
  test.use({ viewport: IPAD_UPRIGHT, hasTouch: true, timezoneId: 'UTC' });

  test('open on the round being played, with the one before it, and the rounds to come drawn empty', async ({ page }) => {
    await page.clock.install({ time: playing!.midday });
    await serve(page, MIDWAY);
    await knockout(page, playing!.slug);
    const bracket = page.locator('.bracket');
    // Two quarterfinals on court, a set played.
    await expect(bracket.locator('.box.is-live')).toHaveCount(2);
    await expect(bracket.locator('.box[data-n="49"] .cap')).toHaveText('Live · after set 1');
    await expect(bracket.locator('.box[data-n="49"] .pts span')).toHaveText(['18', '21']);
    // A match still to start, at the reader's time alone: the venue's is in its card.
    const qf = parseLive(RECORDING).matches.find((m) => m.n === 51)!;
    const at = playing!.zone ? toZone(qf.date!, qf.time!, playing!.zone, 'UTC').time : qf.time;
    await expect(bracket.locator('.box[data-n="51"] .cap')).toHaveText(`${at} · Court ${qf.court}`);
    // Semifinals, final and third place: every team still to come, by what it waits for.
    await expect(bracket.locator('.row.tbd')).toHaveCount(0);
    await expect(bracket.locator('.row.from')).toHaveCount(8);
    // Lines to the matches still to come, by their numbers.
    await expect(bracket.locator('.lines path')).toHaveCount(22);
    // Upright, the quarterfinals with the round of 16 before them.
    const [left, r16] = await page.evaluate(() => [
      document.querySelector('.bracket .scroll')!.scrollLeft,
      document.querySelectorAll<HTMLElement>('.bracket .col')[1]!.offsetLeft,
    ]);
    expect(left).toBe(r16);
    await expect(bracket.locator('.box[data-n="49"]')).toBeInViewport();
  });

  const rows = (page: Page, n: number) => page.locator(`.bracket .box[data-n="${n}"] .row`);

  test('say what a side still to come waits for: the two who could come, or the round', async ({ page }) => {
    await page.clock.install({ time: playing!.midday });
    await serve(page, MIDWAY);
    await knockout(page, playing!.slug);
    // The quarterfinals have their teams: each semifinal side names the two.
    await expect(rows(page, 53)).toHaveText(['Lazurenko/Egorova or Thamela/Victoria', 'Anouk/Zoé or Durish/Koenig']);
    await expect(rows(page, 54)).toHaveText(['Kraft/Cheng or Müller/Tillmann', 'Shaw/Donlin or Nijeboer/Schoon']);
    // The semifinals do not yet: the final waits on their winners, third place on their losers.
    await expect(rows(page, 56)).toHaveText(['Semifinal winner', 'Semifinal winner']);
    await expect(rows(page, 55)).toHaveText(['Semifinal loser', 'Semifinal loser']);
    await expect(page.locator('.bracket .box[data-n="53"]')).toHaveAttribute(
      'aria-label',
      'Semifinals: Lazurenko/Egorova or Thamela/Victoria v Anouk/Zoé or Durish/Koenig',
    );
  });

  test('open a match still to come: its card names where its teams come from, outlined in the draw', async ({ page }) => {
    await page.clock.install({ time: playing!.midday });
    await serve(page, MIDWAY);
    await knockout(page, playing!.slug);
    const bracket = page.locator('.bracket');
    const card = page.getByRole('dialog');
    await bracket.locator('.box[data-n="53"]').click();
    await expect(card.locator('.side .who')).toHaveText(['Winner of Lazurenko/Egorova v Thamela/Victoria', 'Winner of Anouk/Zoé v Durish/Koenig']);
    await expect(bracket.locator('.box.is-source')).toHaveCount(2);
    await expect(bracket.locator('.box[data-n="49"]')).toHaveClass(/is-source/);
    await expect(bracket.locator('.box[data-n="50"]')).toHaveClass(/is-source/);
    // The lines from them into it.
    await expect(bracket.locator('.lines path.lit')).toHaveCount(2);
    // Third place: the semifinals' losers, by round while the semifinals have no teams; no line comes in.
    await page.keyboard.press('Escape');
    await bracket.locator('.box[data-n="55"]').click();
    await expect(card.locator('.side .who')).toHaveText(['Semifinal loser', 'Semifinal loser']);
    await expect(bracket.locator('.box.is-source')).toHaveCount(2);
    await expect(bracket.locator('.box[data-n="53"]')).toHaveClass(/is-source/);
    await expect(bracket.locator('.lines path.lit')).toHaveCount(0);
  });

  test('leave a side to be decided while the match it waits on could take either', async ({ page }) => {
    await page.clock.install({ time: playing!.midday });
    await serve(page, DRAWN);
    await knockout(page, playing!.slug);
    // Nothing says which side of a round-of-16 match the round-of-24 winner
    // takes, until a pool winner is on the other (lib/bracket.ts).
    await expect(rows(page, 41)).toHaveText(['To be decided', 'To be decided']);
    await expect(rows(page, 33)).toHaveText(['To be decided', 'To be decided']);
    // Two matches meeting in the next take its sides in number order.
    await expect(rows(page, 49)).toHaveText(['Round-of-16 winner', 'Round-of-16 winner']);
    await expect(rows(page, 53)).toHaveText(['Quarterfinal winner', 'Quarterfinal winner']);
    await expect(page.locator('.bracket .row.tbd')).toHaveCount(32);
  });

  test('name both who could come into the round of 16, every box still clear of the next', async ({ page }) => {
    await page.clock.install({ time: playing!.midday });
    await serve(page, FRIDAY);
    await knockout(page, playing!.slug);
    await expect(page.locator('.bracket .box[data-n="41"] .row[data-side="b"]')).toHaveText('Vieira/Chamereau or Van Winden/Flint');
    // Two names to a side take two lines, a box taller than a row was: each
    // still has the 15 px under it that a row leaves.
    const gaps = await gapsIn(page);
    expect(gaps.length).toBeGreaterThan(0);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(15);
  });
});
