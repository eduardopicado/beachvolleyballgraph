/**
 * How the graph frames itself when something other than the reader moves it.
 *
 * **A relayout with a player selected ends with that player in the middle.**

 * "Re-tangle" (and any filter change) builds a new layout and restarts the
 * simulation. The pan-to-selection effect has to wait until the new layout has
 * settled: centring on a half-run simulation puts the player where they were
 * after the warm-up ticks, not where the simulation leaves them, and claiming
 * the view that early also skips the fit the new layout gets when it stops.
 *
 * It did not wait. `settled` was reset by an effect, so the render that
 * started the new layout still read `true` from the old one, and the
 * pan-to-selection effect in that same commit took the view straight away.
 *
 * **A resize re-frames a graph nobody has moved** — and only that. The fit is
 * for the size the canvas had when the simulation stopped; narrowing the window
 * without re-fitting leaves part of the graph past the edge. But once the
 * reader has panned or zoomed, the view is theirs, and a resize that snapped it
 * back would undo what they did.
 *
 * **A player picked stays in the middle of the canvas they are shown in.**
 * Picking one in the graph opens the card beside it, which narrows the canvas
 * in the same commit. Centring them claimed the view as a reader's pan does,
 * so the resize that followed left them centred in the canvas as it had been:
 * 178 px right of the middle at a 1180 px window, measured on the live site on
 * 18 December 2026. A followed player is re-centred on a resize, and one the
 * reader has since panned away from is not (lib/camera.ts).
 */

import { test, expect, graph, manifest } from './fixtures.js';
import { sliceSlug } from '../shared/slug.js';

const COUNTRY = 'BRA';
const GENDER = 'M' as const;

// The graph lands at once instead of animating for five seconds first. All but
// the first test are about what happens once it has stopped.
test.use({ reducedMotion: 'reduce' });

test('re-tangling with a player selected centres them once the new layout settles', async ({ page }) => {
  // This one is about the animation: nothing may take the view while it runs.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const entry = manifest().countries.find((c) => c.code === COUNTRY)!;
  const node = [...graph(COUNTRY, GENDER).nodes].sort((a, b) => b.tournaments - a.tournaments)[0]!;
  await page.goto(`./${sliceSlug(entry.name, GENDER)}/?player=${node.id}`);
  await expect(page.locator('.labels .label').first()).toBeVisible({ timeout: 30_000 });

  /** How far the selected player's mark is from the middle of the canvas, in px. */
  const offCentre = async () => {
    const dot = await page.locator(`[data-node="${node.id}"] .dot`).boundingBox();
    const view = await page.locator('.graph-wrap svg').first().boundingBox();
    if (!dot || !view) return Infinity;
    return Math.hypot(
      dot.x + dot.width / 2 - (view.x + view.width / 2),
      dot.y + dot.height / 2 - (view.y + view.height / 2),
    );
  };

  // The shared link's own centring, as a baseline: the same check passes here
  // before the relayout, so a failure below is about the relayout.
  await expect.poll(offCentre, { timeout: 15_000 }).toBeLessThan(2);

  await page.getByRole('button', { name: 'Re-tangle' }).click();
  // Long enough for the restarted simulation to run out; then the player has
  // to be in the middle and stay there.
  await page.waitForTimeout(6_000);
  await expect.poll(offCentre, { timeout: 15_000 }).toBeLessThan(2);
});

test('narrowing the window re-frames a graph the reader has not moved', async ({ page }) => {
  const entry = manifest().countries.find((c) => c.code === COUNTRY)!;
  await page.goto(`./${sliceSlug(entry.name, GENDER)}/`);
  await expect(page.locator('.labels .label').first()).toBeVisible({ timeout: 30_000 });

  /** Marks whose centre lies outside the canvas, with a pixel of slack. */
  const outside = () =>
    page.evaluate(() => {
      const view = document.querySelector('.graph-wrap svg')!.getBoundingClientRect();
      return [...document.querySelectorAll('[data-node] .dot')].filter((dot) => {
        const r = dot.getBoundingClientRect();
        const x = r.x + r.width / 2;
        const y = r.y + r.height / 2;
        return x < view.left - 1 || x > view.right + 1 || y < view.top - 1 || y > view.bottom + 1;
      }).length;
    });

  expect(await outside(), 'the first fit should already hold every node').toBe(0);
  const before = page.viewportSize()!;
  await page.setViewportSize({ width: Math.round(before.width * 0.6), height: before.height });
  await expect.poll(outside, { timeout: 10_000 }).toBe(0);
});

test('narrowing the window leaves a graph the reader has panned where they put it', async ({ page }) => {
  const entry = manifest().countries.find((c) => c.code === COUNTRY)!;
  const node = [...graph(COUNTRY, GENDER).nodes].sort((a, b) => b.tournaments - a.tournaments)[0]!;
  await page.goto(`./${sliceSlug(entry.name, GENDER)}/`);
  await expect(page.locator('.labels .label').first()).toBeVisible({ timeout: 30_000 });
  await page.locator('.graph-wrap').scrollIntoViewIfNeeded();

  /** The player's mark relative to the canvas's top-left, which is what the view transform decides. */
  const placed = async () => {
    const dot = (await page.locator(`[data-node="${node.id}"] .dot`).boundingBox())!;
    const svg = (await page.locator('.graph-wrap svg').first().boundingBox())!;
    return { x: dot.x - svg.x, y: dot.y - svg.y };
  };
  const fitted = await placed();

  // A drag from a corner, which is empty canvas: the graph is fitted inside a
  // margin, so nothing is drawn there.
  const view = (await page.locator('.graph-wrap svg').first().boundingBox())!;
  await page.mouse.move(view.x + 6, view.y + 6);
  await page.mouse.down();
  await page.mouse.move(view.x + 66, view.y + 46, { steps: 5 });
  await page.mouse.up();
  // Drawn a frame after the pointer moves. Measured before that, it is the view
  // the drag started from, and the resize below is blamed for the drag.
  await expect.poll(async () => (await placed()).x - fitted.x).toBeCloseTo(60, 0);
  const panned = await placed();

  const before = page.viewportSize()!;
  await page.setViewportSize({ width: Math.round(before.width * 0.6), height: before.height });
  // Give the resize observer its turn, then the view must not have moved.
  await page.waitForTimeout(500);
  const after = await placed();
  expect(Math.abs(after.x - panned.x)).toBeLessThan(1);
  expect(Math.abs(after.y - panned.y)).toBeLessThan(1);
});

/** How far a player's mark is from the middle of the canvas, in px. */
const offCentreOf = (page: import('@playwright/test').Page, id: number) => async () => {
  const dot = await page.locator(`[data-node="${id}"] .dot`).boundingBox();
  const view = await page.locator('.graph-wrap svg').first().boundingBox();
  if (!dot || !view) return Infinity;
  return Math.hypot(dot.x + dot.width / 2 - (view.x + view.width / 2), dot.y + dot.height / 2 - (view.y + view.height / 2));
};

/** A player away from the middle of the fitted graph, so that centring them has to move the view. */
const offToOneSide = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const view = document.querySelector('.graph-wrap svg')!.getBoundingClientRect();
    let best: { id: number; d: number } | null = null;
    for (const g of document.querySelectorAll<SVGGElement>('[data-node]')) {
      const r = g.querySelector('.dot')!.getBoundingClientRect();
      const dx = r.x + r.width / 2 - (view.x + view.width / 2);
      const dy = r.y + r.height / 2 - (view.y + view.height / 2);
      // Well inside the canvas, so the click lands on it, and well off centre.
      if (Math.abs(dx) > view.width / 3 || Math.abs(dy) > view.height / 3) continue;
      const d = Math.hypot(dx, dy);
      if (!best || d > best.d) best = { id: Number(g.dataset.node), d };
    }
    return best!.id;
  });

test('a player picked in the graph is centred in the canvas the card leaves', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  const entry = manifest().countries.find((c) => c.code === COUNTRY)!;
  await page.goto(`./${sliceSlug(entry.name, GENDER)}/`);
  await expect(page.locator('.labels .label').first()).toBeVisible({ timeout: 30_000 });
  await page.locator('.graph-wrap').scrollIntoViewIfNeeded();
  const before = (await page.locator('.graph-wrap svg').first().boundingBox())!.width;

  const id = await offToOneSide(page);
  await page.locator(`[data-node="${id}"]`).click();
  await expect(page.locator('.player-card')).toBeVisible();
  // The card took its column, or this would not be testing anything.
  await expect.poll(async () => (await page.locator('.graph-wrap svg').first().boundingBox())!.width).toBeLessThan(before - 100);
  await expect.poll(offCentreOf(page, id), { timeout: 5_000 }).toBeLessThan(2);
});

test('a followed player is centred again when the window changes size', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  const entry = manifest().countries.find((c) => c.code === COUNTRY)!;
  const node = [...graph(COUNTRY, GENDER).nodes].sort((a, b) => b.tournaments - a.tournaments)[0]!;
  await page.goto(`./${sliceSlug(entry.name, GENDER)}/?player=${node.id}`);
  await expect(page.locator('.labels .label').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(offCentreOf(page, node.id), { timeout: 15_000 }).toBeLessThan(2);

  // An iPad turned on its side, and back.
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect.poll(offCentreOf(page, node.id), { timeout: 5_000 }).toBeLessThan(2);
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect.poll(offCentreOf(page, node.id), { timeout: 5_000 }).toBeLessThan(2);
});

test('a picked player the reader has panned away from stays where they put it on a resize', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  const entry = manifest().countries.find((c) => c.code === COUNTRY)!;
  const node = [...graph(COUNTRY, GENDER).nodes].sort((a, b) => b.tournaments - a.tournaments)[0]!;
  await page.goto(`./${sliceSlug(entry.name, GENDER)}/?player=${node.id}`);
  await expect(page.locator('.labels .label').first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(offCentreOf(page, node.id), { timeout: 15_000 }).toBeLessThan(2);
  await page.locator('.graph-wrap').scrollIntoViewIfNeeded();

  const placed = async () => {
    const dot = (await page.locator(`[data-node="${node.id}"] .dot`).boundingBox())!;
    const svg = (await page.locator('.graph-wrap svg').first().boundingBox())!;
    return { x: dot.x - svg.x, y: dot.y - svg.y };
  };
  const centred = await placed();

  // A drag from a corner, which is empty canvas.
  const view = (await page.locator('.graph-wrap svg').first().boundingBox())!;
  await page.mouse.move(view.x + 6, view.y + 6);
  await page.mouse.down();
  await page.mouse.move(view.x + 66, view.y + 46, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await placed()).x - centred.x).toBeCloseTo(60, 0);
  const panned = await placed();
  await page.setViewportSize({ width: 1000, height: 820 });
  await page.waitForTimeout(500);
  const after = await placed();
  expect(Math.abs(after.x - panned.x)).toBeLessThan(1);
  expect(Math.abs(after.y - panned.y)).toBeLessThan(1);
});
