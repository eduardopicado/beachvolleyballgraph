/**
 * A match's own figures: its length and seeds on every card, and a card that
 * opens to the players' statistics where VIS has them.
 *
 * Two real answers, recorded from VIS on 1 January 2027: Hamburg 2025, men, in
 * the list on a phone, and Itapema 2026, women, in the bracket on an iPad. The
 * statistics are of the matches from the quarterfinals on, so each recording
 * has cards that open and cards that do not. No request leaves the machine.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, asksStatistics, publishedFields, visRequest, VIS_HOST } from './fixtures.js';
import { TOURNAMENT_PREFIX } from '../shared/slug.js';

const recorded = (name: string) => readFileSync(path.resolve(import.meta.dirname, `../web/src/lib/${name}.fixture.xml`), 'utf8');
const pageOf = (code: string) => publishedFields().classifications.find((row) => row.code === code)?.slug;
const hamburg = pageOf('MHAM2025');
const itapema = pageOf('WITAPE26');

/** Serve the scores, and the statistics or a refusal of them. */
async function open(page: Page, slug: string, scores: string, stats: string | null, tab = 'Knockout') {
  await page.route(`**://${VIS_HOST}/Vis2009/**`, (route) => {
    const body = asksStatistics(visRequest(route)) ? stats : scores;
    return route.fulfill(body === null ? { status: 503, body: '' } : { status: 200, contentType: 'application/xml', body });
  });
  await page.goto(`./${TOURNAMENT_PREFIX}/${slug}/`);
  await page.locator('.live-matches .tabs button', { hasText: tab }).click();
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('a match’s figures in the list', () => {
  test.skip(!hamburg, 'the archive has no classification for Hamburg 2025, men');
  test.use({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true });

  const card = (page: Page, round: string) => page.locator(`.slot[aria-label="${round}"] .match`).first();

  test('a length and two seeds on the card, and the rest a tap anywhere on it away', async ({ page }) => {
    await open(page, hamburg!, recorded('finished'), recorded('finished.stats'));
    const final = card(page, 'Final 1st Place');
    await expect(final.locator('.match-facts')).toHaveText('41 minFinal');
    await expect(final.locator('.seed')).toHaveText(['Seed 1', 'Seed 7']);
    await expect(page.locator('.match-details')).toHaveCount(0);

    const more = final.getByRole('button', { name: 'Statistics, Mol, A./Sørum, C. v Łosiak/Bryl' });
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    // The corner furthest from the arrow.
    await final.scrollIntoViewIfNeeded();
    const box = (await final.boundingBox())!;
    await page.touchscreen.tap(box.x + 6, box.y + box.height - 5);
    await expect(more).toHaveAttribute('aria-expanded', 'true');

    const details = final.locator('.match-details');
    await expect(details.locator('.pairs span')).toHaveText(['Mol, A./Sørum, C.', 'Łosiak/Bryl']);
    // 29 of 45 attacks against 31 of 55; fewer errors is the better.
    await expect(details.locator('.versus li')).toHaveText([
      '29Kills31',
      '64Attack %56',
      '1Aces1',
      '8Blocks1',
      '20Digs21',
      '6Errors16',
    ]);
    await expect(details.locator('.better')).toHaveText(['31', '64', '8', '21', '6']);
    await expect(details.locator('tbody tr')).toHaveText([
      'Mol, A.2012/130822',
      'Sørum, C.1817/3210184',
      'Łosiak1716/2810186',
      'Bryl1615/2701310',
    ]);
    await expect(details.locator('.referees')).toHaveText('Referees Vachutka Milan (CZE), Markfeld Tobias (GER)');
    expect(await sideways(page), 'the page scrolls sideways').toBe(0);

    // A tap among the figures is not one on the card.
    await details.locator('.legend').tap();
    await expect(details).toBeVisible();
    // Another card opens beside it, and this one closes alone.
    await card(page, 'Final 3rd Place').locator('.more').tap();
    await expect(page.locator('.match-details')).toHaveCount(2);
    await more.tap();
    await expect(details).toHaveCount(0);
    await expect(page.locator('.match-details')).toHaveCount(1);
  });

  test('no arrow on a match VIS has no statistics for, and nothing for a tap to open', async ({ page }) => {
    await open(page, hamburg!, recorded('finished'), recorded('finished.stats'));
    await expect(card(page, 'Final 1st Place').locator('.more')).toBeVisible();
    const early = card(page, 'Round of 18');
    await expect(early.locator('.length')).toHaveText(/^\d+ min$/);
    await expect(early.locator('.more')).toHaveCount(0);
    // Clicked, not tapped: a tap snaps to what is tappable near it, here a player's name.
    await early.locator('.match-head').click();
    await expect(page.locator('.match-details')).toHaveCount(0);
  });

  /** Hamburg's scores, with FIVB's report on the one match. VIS has none for an event this late. */
  const reported = (no: string) => {
    const scores = recorded('finished');
    const row = scores.match(new RegExp(`<BeachMatch [^>]* No="${no}"[^>]*>`))![0];
    return scores.replace(row, row.replace('NoDocumentReport=""', 'NoDocumentReport="256692321"'));
  };
  const REPORT = 'https://www.fivb.org/Vis2009/GetDocument.asmx?No=256692321';

  test('FIVB’s report on a match, under its figures, and under no other’s', async ({ page }) => {
    await open(page, hamburg!, reported('495298'), recorded('finished.stats'));
    const final = card(page, 'Final 1st Place');
    await final.locator('.more').tap();
    const report = final.getByRole('link', { name: 'Match report (PDF) — FIVB’s, opens in a new tab' });
    await expect(report).toHaveAttribute('href', REPORT);
    await expect(report).toHaveAttribute('target', '_blank');
    await expect(final.locator('.match-details > :last-child')).toHaveClass('report');

    const bronze = card(page, 'Final 3rd Place');
    await bronze.locator('.more').tap();
    await expect(bronze.locator('.referees')).toBeVisible();
    await expect(bronze.locator('.report')).toHaveCount(0);
  });

  test('a match with FIVB’s report and no statistics opens to the report', async ({ page }) => {
    const no = recorded('finished').match(/<BeachMatch NoInTournament="1" [^>]* No="(\d+)"/)![1]!;
    await open(page, hamburg!, reported(no), recorded('finished.stats'), 'Pools');
    const more = page.locator('.match .more');
    await expect(more).toHaveCount(1);
    await expect(more).toHaveAccessibleName('Match report, Mol, A./Sørum, C. v Horst/Pristauz');
    await more.tap();
    const details = page.locator('.match-details');
    await expect(details.locator('.referees')).toBeVisible();
    await expect(details.locator('.report')).toHaveAttribute('href', REPORT);
    await expect(details.locator('table, .versus, .legend')).toHaveCount(0);
  });

  test('no digs where VIS has none, rather than nought for every player', async ({ page }) => {
    await open(page, hamburg!, recorded('finished'), recorded('finished.stats').replace(/DigTotal="\d+"/g, 'DigTotal="0"'));
    const final = card(page, 'Final 1st Place');
    await final.locator('.more').tap();
    await expect(final.locator('.versus .k')).toHaveText(['Kills', 'Attack %', 'Aces', 'Blocks', 'Errors']);
    await expect(final.locator('thead th')).toHaveText(['Player', 'Pts', 'Kills', 'Aces', 'Blk', 'Err']);
    await expect(final.locator('tbody tr').first()).toHaveText('Mol, A.2012/13082');
  });

  test('the legend names the errors there are, and attacks for what they are without theirs', async ({ page }) => {
    // As VIS has the Olympics in Tokyo: no error in attack, nor in reception.
    const tokyo = recorded('finished.stats').replace(/(SpikeFault|ReceptionFault)="\d+"/g, '$1="0"');
    await open(page, hamburg!, recorded('finished'), tokyo);
    await card(page, 'Final 1st Place').locator('.more').tap();
    await expect(page.locator('.legend')).toHaveText('Kills of attacks in play · Err: serve errors');

    await open(page, hamburg!, recorded('finished'), recorded('finished.stats'));
    await card(page, 'Final 1st Place').locator('.more').tap();
    await expect(page.locator('.legend')).toHaveText('Kills of attacks · Err: attack, serve and reception errors');
  });

  test('a match opened opens no other with its number: the main draw starts again at 1', async ({ page }) => {
    // The third-place match, moved to the qualification under the final's number.
    const scores = recorded('finished');
    const row = (round: string) => scores.match(new RegExp(`<BeachMatch [^>]*NoRound="${scores.match(new RegExp(`<BeachRound No="(\\d+)" Code="${round}"`))![1]}"[^>]*>`))![0];
    const field = (of: string, name: string) => of.match(new RegExp(` ${name}="\\d+"`))![0];
    const [bronze, final, qualifier] = [row('F3'), row('F1'), row('I')];
    const moved = ['NoInTournament', 'NoRound'].reduce((r, f) => r.replace(field(r, f), field(f === 'NoRound' ? qualifier : final, f)), bronze);
    await open(page, hamburg!, scores.replace(bronze, moved), recorded('finished.stats'));
    await card(page, 'Final 1st Place').locator('.more').tap();
    await expect(page.locator('.match-details')).toHaveCount(1);
    await page.locator('.live-matches .tabs button', { hasText: 'Qualification' }).tap();
    await expect(page.locator('.match .more')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.match-details')).toHaveCount(0);
  });

  test('every score as before when VIS refuses the statistics', async ({ page }) => {
    await open(page, hamburg!, recorded('finished'), null);
    const final = card(page, 'Final 1st Place');
    await expect(final.locator('.match-facts')).toHaveText('41 minFinal');
    await expect(final.locator('.side.won .sets')).toHaveText('2521');
    await expect(page.locator('.live-matches .more')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  });

  test('a pool keeps its own table beside an opened match’s', async ({ page }) => {
    // The statistics of a quarterfinal, filed under the first pool's first match.
    const scores = recorded('finished');
    const numbers = (round: string) => {
      const no = scores.match(new RegExp(`<BeachRound No="(\\d+)" Code="${round}"`))![1];
      const row = scores.match(new RegExp(`<BeachMatch [^>]*NoRound="${no}"[^>]*>`))![0];
      return ['No', 'NoPlayerA1', 'NoPlayerA2', 'NoPlayerB1', 'NoPlayerB2'].map((f) => row.match(new RegExp(` ${f}="(\\d+)"`))![1]!);
    };
    const [from, to] = [numbers('QF'), numbers('PA')];
    const rows = recorded('finished.stats').match(/<VolleyStatistic [^>]*>/g)!.filter((r) => r.includes(`NoMatch="${from[0]}"`));
    const moved = rows.map((r) => r.replace(/NoItem="(\d+)"/, (whole, n: string) => (from.indexOf(n, 1) > 0 ? `NoItem="${to[from.indexOf(n, 1)]}"` : whole)).replace(/NoMatch="\d+"/, `NoMatch="${to[0]}"`));
    await open(page, hamburg!, scores, `<Responses><VolleyStatistics>${moved.join('')}</VolleyStatistics></Responses>`, 'Pools');
    const standings = page.locator('.pool').first().locator(':scope > table');
    const before = await standings.boundingBox();
    await page.locator('.pool').first().locator('.more').first().tap();
    await expect(page.locator('.pool .match-details tbody tr')).toHaveCount(4);
    expect((await standings.boundingBox())!.height).toBe(before!.height);
    // Nor is the match's laid out as standings are, whose first column is a place and not a name.
    const cut = await page.locator('.pool .match-details :is(th, td)').evaluateAll((cells) => cells.filter((c) => c.scrollWidth > c.clientWidth).length);
    expect(cut, 'cells too narrow for what is in them').toBe(0);
    expect(await sideways(page), 'the page scrolls sideways').toBe(0);
  });
});

test.describe('with a mouse and a keyboard', () => {
  test.skip(!hamburg, 'the archive has no classification for Hamburg 2025, men');

  test('a name on a card that opens still goes to the player', async ({ page }) => {
    await open(page, hamburg!, recorded('finished'), recorded('finished.stats'));
    const final = page.locator('.slot[aria-label="Final 1st Place"] .match');
    await expect(final.locator('.more')).toBeVisible();
    const name = final.locator('.who a').first();
    const player = new URL((await name.getAttribute('href'))!, page.url()).searchParams.get('player');
    expect(player, 'the name is a link to a player').toBeTruthy();
    await name.click();
    await expect(page).toHaveURL(new RegExp(`[?&]player=${player}\\b`));
  });

  test('a card opens and closes, its figures next to be read', async ({ page }) => {
    await open(page, hamburg!, recorded('finished'), recorded('finished.stats'));
    const final = page.locator('.slot[aria-label="Final 1st Place"] .match');
    const more = final.locator('.more');
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await expect(final.locator(`#${await more.getAttribute('aria-controls')}`)).toBeVisible();
    await expect(more).toBeFocused();
    await page.keyboard.press('Space');
    await expect(final.locator('.match-details')).toHaveCount(0);
  });
});

test.describe('a match’s figures in the bracket', () => {
  test.skip(!itapema, 'the archive has no classification for Itapema 2026, women');
  test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true });

  /** From the quarterfinals on: a bracket of four lines, as the Tour Finals have. */
  const short = () => {
    const scores = recorded('bracket');
    const gone = [...scores.matchAll(/<BeachRound No="(\d+)" Code="R\d+"[^>]*>/g)];
    return gone.reduce((xml, [row, no]) => xml.replace(row, '').replace(new RegExp(`<BeachMatch [^>]*NoRound="${no}"[^>]*>`, 'g'), ''), scores);
  };

  /** How much of the open card is below the bracket's edge, where what scrolls sideways is cut off. */
  const cutOff = (page: Page) =>
    page.evaluate(() => {
      const bottom = (q: string) => document.querySelector(q)!.getBoundingClientRect().bottom;
      return Math.max(0, Math.round(bottom('.bracket .pop') - bottom('.bracket .scroll')));
    });

  for (const [name, scores] of [
    ['a full draw', recorded('bracket')],
    ['a draw of four quarterfinals', short()],
  ] as const) {
    test(`come with the card a box opens, whole, in ${name}`, async ({ page }) => {
      await open(page, itapema!, scores, recorded('bracket.stats'));
      const scroll = page.locator('.bracket .scroll');
      const height = () => scroll.evaluate((s) => s.getBoundingClientRect().height);
      const closed = await height();
      for (const n of [49, 52, 55, 56]) {
        const box = page.locator(`.bracket .box[data-n="${n}"]`);
        await box.click();
        const pop = page.locator('.bracket .pop');
        await expect(pop.locator('.match-details tbody tr')).toHaveCount(4);
        // Open already: there is no second thing to tap.
        await expect(pop.locator('.more')).toHaveCount(0);
        await expect.poll(() => cutOff(page)).toBe(0);
        await page.keyboard.press('Escape');
        await expect(pop).toHaveCount(0);
        expect(await height(), 'the bracket is back to its own height').toBe(closed);
      }
    });
  }

  test('join a card opened before VIS answered with them, and it is whole then too', async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`**://${VIS_HOST}/Vis2009/**`, async (route) => {
      const stats = asksStatistics(visRequest(route));
      if (stats) await held;
      return route.fulfill({ status: 200, contentType: 'application/xml', body: stats ? recorded('bracket.stats') : short() });
    });
    await page.goto(`./${TOURNAMENT_PREFIX}/${itapema}/`);
    await page.locator('.live-matches .tabs button', { hasText: 'Knockout' }).click();
    await page.locator('.bracket .box[data-n="56"]').click();
    const pop = page.locator('.bracket .pop');
    await expect(pop.locator('.match')).toBeVisible();
    await expect(pop.locator('.match-details')).toHaveCount(0);
    release();
    await expect(pop.locator('.match-details')).toBeVisible();
    await expect.poll(() => cutOff(page)).toBe(0);
  });

  test('the players’ columns under their headings, in the box’s card as in the list', async ({ page }) => {
    await open(page, itapema!, recorded('bracket'), recorded('bracket.stats'));
    await page.locator('.bracket .box[data-n="56"]').click();
    const table = page.locator('.bracket .pop .match-details table');
    await expect(table).toBeVisible();
    const rights = await table.evaluate((t) =>
      [...t.querySelectorAll('tr')].map((tr) =>
        [...tr.children].slice(1).map((c) => {
          const range = document.createRange();
          range.selectNodeContents(c);
          return Math.round(range.getBoundingClientRect().right);
        }),
      ),
    );
    for (const row of rights.slice(1)) for (const [i, x] of row.entries()) expect(Math.abs(x - rights[0]![i]!)).toBeLessThanOrEqual(1);
  });
});
