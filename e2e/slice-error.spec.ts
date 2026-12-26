/**
 * A country whose graph does not arrive.
 *
 * After one slice had loaded, a failed switch once left the previous slice's
 * graph, figures and table on screen, undimmed, under the new country's
 * heading, and said nothing at all. The tests after the first cover the ways
 * out, which lib/sliceLoad.ts made explicit: the panel's "Choose it again"
 * could not work (the select already held the country, so no change fired),
 * the next country loading still showed the last one's failure, and a first
 * load that failed took the filters away with it.
 */

import { test, expect, manifest } from './fixtures.js';
import { sliceSlug } from '../shared/slug.js';
import { DEFAULT_COUNTRY, DEFAULT_GENDER } from '../shared/site.js';

const DRAW = DEFAULT_GENDER === 'M' ? 'men' : 'women';
// The browser reports an aborted request as a console error: the failure
// each test makes on purpose, so not one the guard in fixtures.ts should see.
const ABORTED = 'console.error: Failed to load resource: net::ERR_FAILED';
const forgive = (jsErrors: string[]) => jsErrors.splice(0, jsErrors.length, ...jsErrors.filter((e) => e !== ABORTED));
const slices = () => {
  const m = manifest();
  const home = m.countries.find((c) => c.code === DEFAULT_COUNTRY)!;
  const [other, third] = m.countries.filter((c) => c.code !== DEFAULT_COUNTRY && c.genders[DEFAULT_GENDER]);
  return { home, other: other!, third: third! };
};
/** Fail the first request for this slice's graph, let the rest through. */
async function failOnce(page: import('@playwright/test').Page, code: string) {
  let failed = false;
  await page.route(`**/v1/graphs/${code}-${DEFAULT_GENDER}.json`, (route) => {
    if (failed) return route.continue();
    failed = true;
    return route.abort();
  });
}
/**
 * Fail every request for a file until `recover` is called. A page's first
 * load asks twice before it says anything: main.tsx fetches the page's files
 * before drawing it, and the page asks again for any that did not arrive. One
 * failed request there is a blip the page rides out (tested below), not a
 * failure it shows.
 */
async function failUntilRecovered(page: import('@playwright/test').Page, url: string) {
  let failing = true;
  await page.route(url, (route) => (failing ? route.abort() : route.continue()));
  return () => {
    failing = false;
  };
}

test('a failed switch says so, and shows nothing from the country before', async ({ page, jsErrors }) => {
  const m = manifest();
  const home = m.countries.find((c) => c.code === DEFAULT_COUNTRY)!;
  const other = m.countries.find((c) => c.code !== DEFAULT_COUNTRY && c.genders[DEFAULT_GENDER])!;
  // A network failure, not a 404: the guard in fixtures.ts rightly treats a
  // missing data file as a fault in the build.
  await page.route(`**/v1/graphs/${other.code}-${DEFAULT_GENDER}.json`, (route) => route.abort());

  await page.goto(`./${sliceSlug(home.name, DEFAULT_GENDER)}/`);
  await expect(page.locator('svg.graph')).toBeVisible();

  await page.locator('.controls select').selectOption(other.code);
  const alert = page.getByRole('alert');
  await expect(alert).toContainText(`Could not load ${other.name} ${DRAW}`);
  await expect(page.locator('svg.graph')).toHaveCount(0);
  await expect(page.locator('.table-section')).toHaveCount(0);
  // The controls stay, so the reader can choose again.
  await page.locator('.controls select').selectOption(home.code);
  await expect(page.locator('svg.graph')).toBeVisible();
  await expect(alert).toHaveCount(0);

  forgive(jsErrors);
});

test('Try again loads the country that failed', async ({ page, jsErrors }) => {
  const { home, other } = slices();
  await failOnce(page, other.code);
  await page.goto(`./${sliceSlug(home.name, DEFAULT_GENDER)}/`);
  await expect(page.locator('svg.graph')).toBeVisible();

  await page.locator('.controls select').selectOption(other.code);
  await expect(page.getByRole('alert')).toContainText(`Could not load ${other.name} ${DRAW}`);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('svg.graph')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${other.name} ${DRAW}`);
  forgive(jsErrors);
});

test('the next country loads as loading, not as the last one’s failure', async ({ page, jsErrors }) => {
  const { home, other, third } = slices();
  await page.route(`**/v1/graphs/${other.code}-${DEFAULT_GENDER}.json`, (route) => route.abort());
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route(`**/v1/graphs/${third.code}-${DEFAULT_GENDER}.json`, async (route) => {
    await gate;
    await route.continue();
  });
  await page.goto(`./${sliceSlug(home.name, DEFAULT_GENDER)}/`);
  await expect(page.locator('svg.graph')).toBeVisible();
  await page.locator('.controls select').selectOption(other.code);
  await expect(page.getByRole('alert')).toBeVisible();

  await page.locator('.controls select').selectOption(third.code);
  // Held at the network: the third country is loading for as long as this
  // test likes, and nothing has failed for it.
  await expect(page.locator('main .slice-content.is-loading')).toBeVisible();
  await expect(page.locator('main .controls select')).toBeEnabled();
  await expect(page.locator('main .is-loading .controls')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  release();
  await expect(page.locator('main .slice-content.is-loading')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${third.name} ${DRAW}`);
  forgive(jsErrors);
});

test('a first load that fails keeps the filters, and Try again recovers', async ({ page, jsErrors }) => {
  const { home } = slices();
  const recover = await failUntilRecovered(page, `**/v1/graphs/${home.code}-${DEFAULT_GENDER}.json`);
  await page.goto(`./${sliceSlug(home.name, DEFAULT_GENDER)}/`);
  await expect(page.getByRole('alert')).toContainText(`Could not load ${home.name} ${DRAW}`);
  // The reader can still go somewhere else...
  await expect(page.locator('.controls select')).toBeVisible();
  // ...or try this one again.
  recover();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('svg.graph')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  forgive(jsErrors);
});

test('a first load that fails once recovers by itself', async ({ page, jsErrors }) => {
  const { home } = slices();
  await failOnce(page, home.code);
  await page.goto(`./${sliceSlug(home.name, DEFAULT_GENDER)}/`);
  await expect(page.locator('svg.graph')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  forgive(jsErrors);
});

test('a data index that fails offers Try again', async ({ page, jsErrors }) => {
  const { home } = slices();
  const recover = await failUntilRecovered(page, '**/v1/manifest.json');
  await page.goto(`./${sliceSlug(home.name, DEFAULT_GENDER)}/`);
  await expect(page.getByRole('heading', { name: 'Data unavailable' })).toBeVisible();
  recover();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('svg.graph')).toBeVisible();
  forgive(jsErrors);
});
