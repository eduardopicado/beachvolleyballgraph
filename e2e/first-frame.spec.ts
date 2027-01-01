/**
 * A page draws once.
 *
 * Every page here arrived in three steps. First the static copy prerender.ts
 * writes into #root for search engines; then, once the app's code was in, the
 * app's first render with none of its data — "Loading…", or on the graph an
 * empty graph titled "BRA men", the country names not having arrived; and only
 * then the page. main.tsx now fetches what a page's first screen shows while
 * that page's code loads, and draws once both are in, and theme.css hides the
 * static copy from a browser that will run the app.
 *
 * Watched from before the first byte with a MutationObserver, so a state the
 * app put in the document counts whether or not it stayed long enough to be
 * painted. On a fast machine it often did not; on a phone it lasted seconds.
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect, manifest } from './fixtures.js';
import { sliceSlug } from '../shared/slug.js';
import { DEFAULT_COUNTRY } from '../shared/site.js';
import type { SeriesIndexFile, TournamentPageFacts } from '../shared/schema.js';

const DIST = path.resolve(import.meta.dirname, '../dist');

function factsOf(slug: string): TournamentPageFacts {
  const html = readFileSync(path.join(DIST, 'tournament', slug, 'index.html'), 'utf8');
  const json = /<script type="application\/json" id="tournament-facts">([^<]*)<\/script>/.exec(html)?.[1];
  if (!json) throw new Error(`no facts on ${slug}`);
  return JSON.parse(json) as TournamentPageFacts;
}

const seriesIndex = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, '../web/public/v1/series/index.json'), 'utf8'),
) as SeriesIndexFile;

// Both shapes of tournament page, each with the other draw to switch to: the
// report that started this was Itapema 2026, women to men, before it was
// played. The played one also lists its series' other editions, a section the
// page used to fill in after the rest; no event still to come has any yet.
const slugs = readdirSync(path.join(DIST, 'tournament'));
const upcoming = slugs.find((s) => {
  const f = factsOf(s);
  return !f.played && f.counterpart !== null;
})!;
const played = slugs.find((s) => {
  const f = factsOf(s);
  return f.played && f.counterpart !== null && (seriesIndex.of[f.code]?.length ?? 0) > 0;
})!;

/** The largest women's graph outside the default country: a slice named by its path. */
const country = manifest()
  .countries.filter((c) => c.code !== DEFAULT_COUNTRY && c.genders.W)
  .sort((a, b) => b.genders.W!.nodes - a.genders.W!.nodes)[0]!;

/**
 * In every document the tab opens, before its own scripts: notes each interim
 * state put in it, and the text of the page the app first drew.
 */
function watchForInterimStates() {
  const interim: string[] = [];
  const firstDrawn: { text: string | null } = { text: null };
  Object.assign(window, { interim, firstDrawn });
  const look = (el: Element | null) => {
    if (!el) return;
    // The app's page: not its bar, nor the static copy it replaces. Its text
    // without the graph, which draws itself after the first frame and is
    // meant to: that is the animation the page settles with.
    if (firstDrawn.text === null && el.matches('#root > :not(.site-bar, .prerendered)')) {
      const page = el.cloneNode(true) as Element;
      for (const svg of page.querySelectorAll('svg')) svg.remove();
      firstDrawn.text = page.textContent;
    }
    for (const e of [el, ...el.querySelectorAll('p, h1')]) {
      const text = e.textContent?.trim() ?? '';
      if (e.localName === 'p' && text.startsWith('Loading')) interim.push(text);
      if (e.localName === 'h1' && /^[A-Z]{3} (men|women)$/.test(text)) interim.push(`<h1>${text}</h1>`);
    }
  };
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') look(r.target.parentElement);
      else for (const n of r.addedNodes) look(n instanceof Element ? n : n.parentElement);
    }
  }).observe(document, { childList: true, subtree: true, characterData: true });
}

const interimOf = (page: Page) => page.evaluate(() => (window as unknown as { interim: string[] }).interim);

/** The page's text, graph aside, as the app first drew it and as it is now. */
const drawnAndNow = (page: Page) =>
  page.evaluate(() => {
    const shown = document.querySelector('#root > :not(.site-bar, .prerendered)')?.cloneNode(true) as Element | undefined;
    for (const svg of shown?.querySelectorAll('svg') ?? []) svg.remove();
    return {
      first: (window as unknown as { firstDrawn: { text: string | null } }).firstDrawn.text,
      now: shown?.textContent ?? null,
    };
  });

test.describe('the first frame is the page', () => {
  test.beforeEach(({ page }) => page.addInitScript(watchForInterimStates));

  const PAGES: { name: string; url: string; done: (page: Page) => Locator }[] = [
    { name: 'the home page', url: './', done: (p) => p.getByRole('heading', { level: 1, name: 'Brazil men' }) },
    {
      name: 'a country’s page',
      url: `./${sliceSlug(country.name, 'W')}/`,
      done: (p) => p.getByRole('heading', { level: 1, name: `${country.name} women` }),
    },
    { name: 'a played tournament', url: `./tournament/${played}/`, done: (p) => p.locator('.tournament-page h1') },
    { name: 'a tournament still to come', url: `./tournament/${upcoming}/`, done: (p) => p.locator('.tournament-page h1') },
    { name: 'the tournament index', url: './tournaments/', done: (p) => p.getByRole('heading', { level: 1, name: 'Tournaments' }) },
    { name: 'the records page', url: './records/', done: (p) => p.getByRole('heading', { level: 1, name: 'Records' }) },
  ];

  for (const { name, url, done } of PAGES) {
    test(`on ${name}`, async ({ page }) => {
      await page.goto(url);
      await expect(done(page)).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(await interimOf(page)).toEqual([]);
      // Nor anything that arrived after it, such as a section filling in.
      const { first, now } = await drawnAndNow(page);
      expect(now).toBeTruthy();
      expect(first).toBe(now);
    });
  }

  test('on the other draw, reached from the switch', async ({ page }) => {
    await page.goto(`./tournament/${upcoming}/`);
    await page.getByRole('group', { name: 'Draw' }).getByRole('link').click();
    await page.waitForURL(`**/tournament/${factsOf(upcoming).counterpart!.slug}/`);
    await expect(page.locator('.tournament-page h1')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await interimOf(page)).toEqual([]);
    const { first, now } = await drawnAndNow(page);
    expect(first).toBe(now);
  });
});

test.describe('the static copy', () => {
  const copy = (page: Page) => page.locator('#root > .prerendered');

  test('is hidden while the app loads, and shown after four seconds if it never draws', async ({ page, jsErrors }) => {
    await page.route('**/assets/App-*.js', (route) => route.abort());
    await page.goto('./');
    await expect(copy(page)).toBeHidden();
    const shownAt = await page.waitForFunction(
      () => {
        const el = document.querySelector('#root > .prerendered');
        return el && getComputedStyle(el).visibility === 'visible' ? performance.now() : false;
      },
      null,
      { timeout: 10_000 },
    );
    expect(await shownAt.jsonValue()).toBeGreaterThanOrEqual(4000);
    // The page code that was refused, and main.tsx failing to import it.
    jsErrors.splice(0, jsErrors.length, ...jsErrors.filter((e) => !/ERR_FAILED|dynamically imported module/.test(e)));
  });

  test.describe('for a reader without scripts', () => {
    test.use({ javaScriptEnabled: false });

    test('is the page, at once', async ({ page }) => {
      await page.goto('./');
      await expect(copy(page)).toBeVisible();
      await expect(copy(page).getByRole('heading', { level: 1 })).toBeVisible();
    });

    test('scrolls a country’s table, not the page, on a phone', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 800 });
      await page.goto(`./${sliceSlug(country.name, 'W')}/`);
      const beyond = (at: Locator) => at.evaluate((el) => el.scrollWidth - el.clientWidth);
      const box = copy(page).locator('div:has(> table)');
      expect(await beyond(box)).toBeGreaterThan(0);
      expect(await beyond(page.locator('html'))).toBe(0);
      // All of it within reach: the last column comes into view.
      await box.evaluate((el) => el.scrollTo(el.scrollWidth, 0));
      await expect(copy(page).getByRole('columnheader', { name: 'Most frequent partner' })).toBeInViewport({ ratio: 1 });
    });
  });
});

/** Before the page's scripts: notes each element main.tsx animates. */
function recordFades() {
  const faded: string[] = [];
  Object.assign(window, { faded });
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (this: Element, ...args: Parameters<Element['animate']>) {
    faded.push(this.className || this.localName);
    return animate.apply(this, args);
  };
}

const fadedOf = (page: Page) => page.evaluate(() => (window as unknown as { faded: string[] }).faded);

/** Whether the document arrived through a view transition, from the event that says so. */
function recordArrival() {
  addEventListener('pagereveal', (e) => Object.assign(window, { arrivedFading: e.viewTransition !== null }));
}

/** Read once the document has been revealed, which on a busy machine can come after its load event. */
const arrivedFading = async (page: Page) => {
  const revealed = await page.waitForFunction(
    () => {
      const w = window as unknown as { arrivedFading?: boolean };
      return 'arrivedFading' in w ? { fading: w.arrivedFading } : null;
    },
    null,
    { polling: 50 },
  );
  return ((await revealed.jsonValue()) as { fading: boolean }).fading;
};

test.describe('fades', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(recordFades);
    await page.addInitScript(recordArrival);
  });

  test('the page in over the blank, and not the bar', async ({ page }) => {
    await page.goto('./');
    await expect(page.getByRole('heading', { level: 1, name: 'Brazil men' })).toBeVisible();
    const faded = await fadedOf(page);
    expect(faded.length).toBeGreaterThan(0);
    expect(faded).not.toContain('site-bar');
  });

  test('not a page the reader is already reading', async ({ page }) => {
    // The page's code arrives after the stylesheet has shown the static copy.
    await page.route('**/assets/App-*.js', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      await route.continue();
    });
    await page.goto('./');
    await expect(page.locator('#root > .prerendered')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('heading', { level: 1, name: 'Brazil men' })).toBeVisible({ timeout: 10_000 });
    expect(await fadedOf(page)).toEqual([]);
  });

  test('not a page drawn while the browser is still fading into it', async ({ page }) => {
    // The browser's fade, made long enough that the page surely draws during it.
    await page.addInitScript(() =>
      addEventListener('pagereveal', () => {
        const slow = document.createElement('style');
        slow.textContent =
          '::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation-duration: 4s !important; }';
        document.head.append(slow);
      }),
    );
    await page.goto(`./tournament/${upcoming}/`);
    await expect(page.locator('.tournament-page h1')).toBeVisible();
    await page.getByRole('group', { name: 'Draw' }).getByRole('link').click();
    await page.waitForURL(`**/tournament/${factsOf(upcoming).counterpart!.slug}/`);
    expect(await arrivedFading(page)).toBe(true);
    await expect(page.locator('#root > main')).toBeAttached();
    expect(await fadedOf(page)).toEqual([]);
  });

  test('not a page drawn after the browser says it is fading in, before the fade has a frame', async ({ page }) => {
    // That window is a frame long, too short to land in on purpose, so the
    // browser is made to report a transition that has not drawn anything yet.
    await page.addInitScript(() =>
      Object.defineProperty(Document.prototype, 'activeViewTransition', { configurable: true, get: () => ({}) }),
    );
    await page.goto('./');
    await expect(page.getByRole('heading', { level: 1, name: 'Brazil men' })).toBeVisible();
    expect(await fadedOf(page)).toEqual([]);
  });

  test('into a country on a phone, whose static copy is no wider than the screen', async ({ browser, baseURL }) => {
    // Its table made the page wider than the one being left, which to a phone
    // is a window that changed size, and the browser drops the fade for that.
    const phone = await browser.newContext({ baseURL: baseURL!, viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
    const page = await phone.newPage();
    await page.addInitScript(recordArrival);
    const dropped: string[] = [];
    page.on('pageerror', (e) => dropped.push(e.message));
    await page.goto('./records/');
    await expect(page.locator('#root > main')).toBeAttached();
    await page.evaluate((href) => location.assign(href), `../${sliceSlug(country.name, 'W')}/`);
    await page.waitForURL(`**/${sliceSlug(country.name, 'W')}/`);
    expect(await arrivedFading(page)).toBe(true);
    await expect(page.locator('#root > :not(.site-bar, .prerendered)')).toBeAttached();
    expect(dropped).toEqual([]);
    await phone.close();
  });

  test('between pages, asked for inline in every document', async ({ request }) => {
    // Inline, because asked in the stylesheet the fade was dropped on about one
    // switch in nine, with an uncaught error; see index.html.
    for (const path of ['./', `./tournament/${upcoming}/`, './tournaments/', './records/', './about/', './404.html']) {
      const html = await (await request.get(path)).text();
      const head = html.slice(0, html.indexOf('</head>'));
      const asked = head.match(/<style id="page-transitions">[^<]*@view-transition\{navigation:auto\}[^<]*<\/style>/g);
      expect(asked, path).toHaveLength(1);
    }
  });

  test('one page of the site into the next', async ({ page }) => {
    await page.goto(`./tournament/${upcoming}/`);
    await page.getByRole('group', { name: 'Draw' }).getByRole('link').click();
    await page.waitForURL(`**/tournament/${factsOf(upcoming).counterpart!.slug}/`);
    expect(await arrivedFading(page)).toBe(true);
  });

  test.describe('for a reader who asked for less motion', () => {
    test.use({ reducedMotion: 'reduce' });

    test('nothing, the page or between pages', async ({ page }) => {
      await page.goto(`./tournament/${upcoming}/`);
      await expect(page.locator('.tournament-page h1')).toBeVisible();
      expect(await fadedOf(page)).toEqual([]);
      await page.getByRole('group', { name: 'Draw' }).getByRole('link').click();
      await page.waitForURL(`**/tournament/${factsOf(upcoming).counterpart!.slug}/`);
      await expect(page.locator('.tournament-page h1')).toBeVisible();
      expect(await arrivedFading(page)).toBe(false);
      expect(await fadedOf(page)).toEqual([]);
    });
  });
});
