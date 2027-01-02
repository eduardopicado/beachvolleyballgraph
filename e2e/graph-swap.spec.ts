/**
 * One graph gives way to the next whole.
 *
 * Laying a graph out takes a slow phone over a second, and the page used to put
 * the new country's dots up before it had done it: piled in a corner, with the
 * page frozen. Done in the background instead, the same second was an empty
 * box. Now the old graph stays, dimmed, and the new one replaces it in a single
 * frame.
 *
 * So these look at every frame, on a processor slowed four times, and not at
 * where it ends up, which was right all along.
 */

import type { Page } from '@playwright/test';
import { test, expect, graph } from './fixtures.js';

const USA = new Set(graph('USA', 'M').nodes.map((n) => String(n.id)));
const GERMANY = new Set(graph('GER', 'M').nodes.map((n) => String(n.id)));

interface Frame {
  /** The players on screen, a few of them: enough to tell a graph by. */
  players: string[];
  /** Any of those without a place yet, which the browser draws in the corner. */
  piled: boolean;
  dimmed: boolean;
  inert: boolean;
}

/** Slow the page down and keep what the graph looks like in every frame from here on. */
async function watch(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluate(() => {
    const frames: unknown[] = [];
    Object.assign(window, { frames });
    const look = () => {
      const svg = document.querySelector<SVGElement>('.graph-wrap svg.graph');
      const nodes = svg?.querySelector('.nodes')?.children ?? [];
      const some = Array.from({ length: Math.min(9, nodes.length) }, (_, i) => nodes[Math.floor((i * nodes.length) / 9)]!);
      frames.push({
        players: getComputedStyle(svg!).visibility === 'hidden' ? [] : some.map((n) => n.getAttribute('data-node')),
        piled: some.some((n) => !n.getAttribute('transform')),
        dimmed: Boolean(document.querySelector('.graph-wrap.is-drawing, .slice-content.is-loading')),
        inert: svg!.hasAttribute('inert'),
      });
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

const frames = (page: Page) => page.evaluate(() => (window as unknown as { frames: Frame[] }).frames);
const shows = (frame: Frame, country: Set<string>) => frame.players.length > 0 && frame.players.every((id) => country.has(id));

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`a change of country never shows a graph with no places, nor none, with motion ${motion}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await page.goto('./');
    await expect(page.locator('.node').first()).toBeVisible();
    await watch(page);
    await page.locator('.controls select').first().selectOption('USA');
    await expect.poll(async () => shows((await frames(page)).at(-1)!, USA), { timeout: 20_000 }).toBe(true);

    const seen = await frames(page);
    expect(seen.filter((f) => f.players.length === 0), 'an empty box').toEqual([]);
    expect(seen.filter((f) => f.piled), 'dots with no place').toEqual([]);

    // The old graph, all of it, on its way out: dimmed, and not to be used.
    const swap = seen.findIndex((f) => shows(f, USA));
    const waiting = seen.slice(0, swap).filter((f) => f.inert);
    expect(waiting.length, 'frames painted while the new graph was laid out').toBeGreaterThan(5);
    expect(waiting.every((f) => f.dimmed)).toBe(true);
    // And the new one is neither.
    expect(seen.slice(swap).some((f) => f.inert)).toBe(false);
    await expect(page.locator('.graph-wrap')).not.toHaveClass(/is-drawing/);
    await expect(page.locator('.graph-wrap')).toHaveAttribute('aria-busy', 'false');
  });
}

test('a country passed over on the way to another is never drawn', async ({ page }) => {
  await page.goto('./');
  const country = page.locator('.controls select').first();
  const wrap = page.locator('.graph-wrap');
  // United States first, so that its data is at hand when it is wanted again.
  // Germany is the one passed over because it is the smaller: left to run on,
  // its layout would be done first, and show.
  await country.selectOption('USA');
  await expect(page.locator('.node').first()).toHaveAttribute('data-node', [...USA][0]!);
  await expect(wrap).toHaveAttribute('aria-busy', 'false');
  await watch(page);
  // Back to United States the moment Germany starts to be laid out.
  await page.evaluate(() => {
    const select = document.querySelector<HTMLSelectElement>('.controls select')!;
    const graph = document.querySelector('.graph-wrap')!;
    Object.assign(window, { started: 0 });
    const observer = new MutationObserver(() => {
      if (!graph.classList.contains('is-drawing')) return;
      observer.disconnect();
      Object.assign(window, { started: 1 });
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'USA');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    observer.observe(graph, { attributes: true });
  });
  await country.selectOption('GER');
  await expect.poll(() => page.evaluate(() => (window as unknown as { started: number }).started), { timeout: 20_000 }).toBe(1);
  await expect(country).toHaveValue('USA');
  await expect(wrap).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
  const seen = await frames(page);
  expect(seen.filter((f) => shows(f, GERMANY))).toEqual([]);
  expect(shows(seen.at(-1)!, USA)).toBe(true);
});
