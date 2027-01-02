import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { previousTotals, publish } from './publish.js';

let root: string;
let dir: string;
const totals = { tournaments: 100, players: 200, partnerships: 300 };
const manifest = (tree: string) => path.join(tree, 'manifest.json');
async function tree(target: string, players = totals.players) {
  await mkdir(target);
  await writeFile(manifest(target), JSON.stringify({ totals: { ...totals, players } }));
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'publish-'));
  dir = path.join(root, 'v1');
});
afterEach(async () => rm(root, { recursive: true, force: true }));

it('allows a first publish without a previous tree', async () => {
  expect(await previousTotals(dir)).toBeNull();
  await tree(dir + '.tmp');
  await publish(dir);
  expect(await previousTotals(dir)).toEqual(totals);
});

it('cleans up a stale backup and the previous tree on success', async () => {
  await tree(dir + '.old', 180);
  await tree(dir);
  await tree(dir + '.tmp', 220);
  await publish(dir);
  expect(await previousTotals(dir)).toEqual({ ...totals, players: 220 });
  await expect(readFile(manifest(dir + '.old'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('restores the old tree immediately when the staged rename fails', async () => {
  await tree(dir);
  await expect(publish(dir)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readFile(manifest(dir), 'utf8')).toEqual(JSON.stringify({ totals }));
});

it('keeps the only recovery copy when both renames fail and restores it on restart', async () => {
  await tree(dir);
  await tree(dir + '.tmp', 220);
  const move: typeof rename = async (from, to) => {
    if (to === dir) throw new Error(`Cannot move ${from}`);
    await rename(from, to);
  };
  await expect(publish(dir, move)).rejects.toMatchObject({
    message: expect.stringContaining(dir + '.old'),
    errors: [expect.any(Error), expect.any(Error)],
  });
  expect(await readFile(manifest(dir + '.old'), 'utf8')).toEqual(JSON.stringify({ totals }));
  expect(await previousTotals(dir)).toEqual(totals);
  expect(await readFile(manifest(dir), 'utf8')).toEqual(JSON.stringify({ totals }));
});

it.each([
  null,
  '{',
  '{}',
  '{"totals":{"players":1}}',
  JSON.stringify({ totals: { ...totals, players: '200' } }),
  JSON.stringify({ totals: { ...totals, players: 0 } }),
])(
  'refuses an existing tree with a missing or invalid manifest (%s)', async (contents) => {
    await tree(dir + '.old');
    await mkdir(dir);
    if (contents !== null) await writeFile(manifest(dir), contents);
    await expect(previousTotals(dir)).rejects.toThrow(manifest(dir));
    await expect(readFile(manifest(dir + '.old'), 'utf8')).resolves.toEqual(JSON.stringify({ totals }));
  },
);

it('keeps a recoverable backup if the live manifest is broken during cleanup', async () => {
  await tree(dir + '.old');
  await tree(dir + '.tmp', 220);
  await mkdir(dir);
  await writeFile(manifest(dir), '{');
  await expect(publish(dir)).rejects.toThrow(manifest(dir));
  expect(await readFile(manifest(dir + '.old'), 'utf8')).toBe(JSON.stringify({ totals }));
  expect(await readFile(manifest(dir), 'utf8')).toBe('{');
});
