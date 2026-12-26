/** Only this module owns the previous tree. A failed cleanup must never
 * discard the only complete copy after a failed rename or an interruption. */
import { readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { DatasetTotals } from './regression.js';

async function exists(dir: string): Promise<boolean> {
  try {
    await stat(dir);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Restore an interrupted swap before taking the regression baseline. Only
 * an absent tree is a first run. An unreadable manifest must stop the run. */
export async function previousTotals(dir: string): Promise<DatasetTotals | null> {
  const backup = dir + '.old';
  if (!(await exists(dir))) {
    if (!(await exists(backup))) return null;
    await rename(backup, dir);
    console.warn('  ! restored data left behind by an interrupted publish');
  }

  const file = path.join(dir, 'manifest.json');
  try {
    const totals = JSON.parse(await readFile(file, 'utf8'))?.totals;
    for (const key of ['tournaments', 'players', 'partnerships']) {
      if (!Number.isSafeInteger(totals?.[key]) || totals[key] <= 0) throw new Error(`Invalid total for ${key}`);
    }
    return totals;
  } catch (cause) {
    throw new Error(`Cannot establish the regression baseline from ${file}`, { cause });
  }
}

/** The two renames are individually atomic. A crash between them leaves
 * .old for the next run, just like a failed rollback below. */
export async function publish(dir: string, move = rename) {
  const backup = dir + '.old';
  const hadPrevious = await exists(dir);
  if (hadPrevious) {
    // Both trees can exist after a crash just before final cleanup. Confirm
    // the current tree has a usable baseline before retiring the older one.
    if (await exists(backup)) {
      await previousTotals(dir);
      await rm(backup, { recursive: true });
    }
    await move(dir, backup);
  }
  try {
    await move(dir + '.tmp', dir);
  } catch (error) {
    if (hadPrevious) {
      try {
        await move(backup, dir);
      } catch (restoreError) {
        throw new AggregateError(
          [error, restoreError],
          `Publish and restore failed. Previous data retained at ${backup}`,
          { cause: restoreError },
        );
      }
    }
    throw error;
  }
  if (hadPrevious) await rm(backup, { recursive: true });
}
