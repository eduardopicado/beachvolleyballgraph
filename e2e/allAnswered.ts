import { expect, type Page } from '@playwright/test';

/**
 * Waits until the page has every answer it has asked for. Call it after
 * `page.clock.install()` and before the page opens, and await what it returns
 * before moving the clock on. The page sets its next ask when an answer comes
 * in: with the clock moved while one is on its way, there is nothing yet for
 * the clock to reach, and the page asks a real minute later.
 */
export async function allAnswered(page: Page) {
  await page.addInitScript(() => {
    const count = Object.assign(window, { asked: 0, answered: 0 });
    const ask = window.fetch;
    window.fetch = (...args) => {
      count.asked++;
      const answer = ask(...args);
      // Its whole body, then a turn of the page's own, to act on it.
      void answer
        .then((response) => response.clone().arrayBuffer())
        .catch(() => undefined)
        .then(() => setTimeout(() => count.answered++));
      return answer;
    };
  });
  return () =>
    expect
      .poll(() =>
        page.evaluate(() => {
          const { asked, answered } = window as unknown as { asked: number; answered: number };
          return asked > 0 && asked === answered;
        }),
      )
      .toBe(true);
}
