import { createRequire } from 'node:module';
import { test, expect } from './fixtures.js';

const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

test('the graph heading and filters belong to the main landmark', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  await expect(page.locator('.controls select')).toBeVisible();
  await page.addScriptTag({ path: AXE });
  const violations = await page.evaluate(async () => {
    const { axe } = window as unknown as { axe: typeof import('axe-core') };
    const result = await axe.run(document, { runOnly: ['region', 'landmark-one-main'] });
    return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((n) => n.target) }));
  });
  expect(violations).toEqual([]);
  const main = page.getByRole('main');
  await expect(main).toHaveCount(1);
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(main.locator('.controls select')).toBeVisible();
  await expect(main.locator('svg.graph')).toBeVisible();
  await expect(page.getByRole('contentinfo')).toBeVisible();
});
