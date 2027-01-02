/**
 * Which code the browser tests run, read off the site as it ships.
 *
 * Chrome counts for itself what it runs, so nothing is added to the build: the
 * files under test are byte for byte the ones that get published. What it
 * reports is positions in those minified files; `tools/coverage.ts` turns them
 * back into lines of the source.
 *
 * Only with COVERAGE=1, and only the page each test is handed. Two tests open
 * another in a context of their own, and that one is not counted.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { addRanges, ranFrom, type Ranges } from '../tools/coverageLines.js';

export const COUNTING = process.env.COVERAGE === '1';
export const BROWSER_COVERAGE = path.resolve(import.meta.dirname, '../coverage/browser');

/** Everything one worker's tests ran: script file name to the stretches of it that ran. */
export type Ran = Record<string, Ranges>;

export async function counted(page: Page, ran: Ran, use: () => Promise<void>) {
  const cdp = await page.context().newCDPSession(page);
  const take = async () => {
    const { result } = await cdp.send('Profiler.takePreciseCoverage');
    for (const script of result) {
      if (!script.url.includes('/assets/')) continue;
      const file = path.posix.basename(new URL(script.url).pathname);
      ran[file] = addRanges(ran[file] ?? [], ranFrom(script.functions));
    }
  };
  // What a page ran is gone once the next one loads, and every link here is a
  // page load. So each page stops itself on its way out, and is let go once
  // the count is written down: about 10 ms a page.
  cdp.on('Debugger.paused', () => {
    take()
      .finally(() => cdp.send('Debugger.resume'))
      .catch((error) => {
        if (!page.isClosed()) throw error;
      });
  });
  await cdp.send('Debugger.enable');
  await page.addInitScript(() => {
    addEventListener('beforeunload', () => {
      // eslint-disable-next-line no-debugger
      debugger;
    });
  });
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  await use();
  // A test may have closed its page.
  if (!page.isClosed()) await take();
}

export function save(ran: Ran, worker: number) {
  mkdirSync(BROWSER_COVERAGE, { recursive: true });
  writeFileSync(path.join(BROWSER_COVERAGE, `${worker}.json`), JSON.stringify(ran));
}
