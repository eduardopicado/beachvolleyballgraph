/** Validate the JSON readers will actually receive, before swapping trees.
 * Volume changes are reported independently of broken references. */
import { appendFile, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import {
  GENDERS, fieldPlayerSlice, type ClassificationFile, type EntriesFile, type GraphFile,
  type Manifest, type PlayersFile, type ResultsFile, type SearchIndex, type TournamentsFile,
  type SeriesFile, type SeriesIndexFile,
} from '../shared/schema.js';

async function read<T>(dir: string, file: string): Promise<T> {
  return JSON.parse(await readFile(path.join(dir, file + '.json'), 'utf8'));
}

function slices(manifest: Manifest) {
  const sizes = new Map<string, { nodes: number; edges: number }>();
  for (const country of manifest.countries) {
    for (const gender of GENDERS) {
      const size = country.genders[gender];
      if (size) sizes.set(country.code + '-' + gender, size);
    }
  }
  return sizes;
}

interface Snapshot {
  manifest: Manifest;
  tournaments: TournamentsFile['tournaments'];
}

export async function snapshot(dir: string): Promise<Snapshot> {
  const manifest = await read<Manifest>(dir, 'manifest');
  const { tournaments } = await read<TournamentsFile>(dir, 'tournaments');
  return { manifest, tournaments };
}

function seasonCounts({ tournaments }: Snapshot) {
  const counts = new Map<number, number>();
  for (const row of Object.values(tournaments)) {
    if (row) counts.set(row[1], (counts.get(row[1]) ?? 0) + 1);
  }
  return counts;
}

/** A future calendar can extend well beyond the current playing season.
 * Anchor the window to the refresh date so that it cannot hide recent losses. */
export function changes(before: Snapshot, after: Snapshot) {
  const old = slices(before.manifest);
  const next = slices(after.manifest);
  const delta = (a = 0, b = 0) => a === b ? String(b) : `${a} → ${b} (${b > a ? '+' : ''}${b - a})`;
  const rows: string[] = [];
  for (const key of [...new Set([...old.keys(), ...next.keys()])].sort()) {
    const a = old.get(key);
    const b = next.get(key);
    if (a?.nodes === b?.nodes && a?.edges === b?.edges) continue;
    rows.push(`| ${key} | ${delta(a?.nodes, b?.nodes)} | ${delta(a?.edges, b?.edges)} |`);
  }
  const previous = seasonCounts(before);
  const current = seasonCounts(after);
  const year = new Date(after.manifest.generatedAt).getUTCFullYear();
  return [
    '### Archive changes', '',
    ...(rows.length ? ['| Changed slice | Players | Edges |', '|---|---|---|', ...rows] : ['No slice counts changed.']),
    '', '| Season | VIS events |', '|---|---|',
    ...[year - 2, year - 1, year, year + 1].map((y) => `| ${y} | ${delta(previous.get(y), current.get(y))} |`),
    '',
  ].join('\n');
}

export async function reportChanges(previous: string, next: Snapshot) {
  const summary = changes(await snapshot(previous), next);
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
}

function check(ok: unknown, source: string, target: string | number) {
  if (!ok) throw new Error(`Broken staged reference in ${source}: ${target}`);
}

export async function verifyReferences(dir: string, { manifest, tournaments }: Snapshot, expectedEntries: number) {
  const index = await read<SearchIndex>(dir, 'search');
  const bySlice = new Map<string, Set<number>>();
  for (const [key, size] of slices(manifest)) {
    const graph = await read<GraphFile>(dir, 'graphs/' + key);
    const details = await read<PlayersFile>(dir, 'players/' + key);
    const results = await read<ResultsFile>(dir, 'results/' + key);
    for (const file of [graph, details, results]) check(file.country + '-' + file.gender === key, key, 'slice identity');
    const ids = new Set(graph.nodes.map((n) => n.id));
    bySlice.set(key, ids);
    check(ids.size === size.nodes && ids.size === graph.nodes.length && graph.edges.length === size.edges, key, 'graph counts');
    for (const edge of graph.edges) check(ids.has(edge.a) && ids.has(edge.b), key, `edge ${edge.a}-${edge.b}`);
    for (const list of [details.players.map((p) => p.id), Object.keys(results.players).map(Number),
      (index.slices[key] ?? []).map(([id]) => id)]) {
      check(list.length === ids.size && new Set(list).size === ids.size && list.every((id) => ids.has(id)), key, 'player ids');
    }
    for (const history of Object.values(results.players)) {
      for (const [event, partner] of history) {
        check(tournaments[event], key, `event ${event}`);
        check(ids.has(partner) || results.names[partner], key, `partner ${partner}`);
      }
    }
  }
  for (const key of Object.keys(index.slices)) check(bySlice.has(key), 'search', key);

  check(Object.keys(tournaments).length === manifest.totals.tournaments, 'manifest', 'event count');
  const events = new Map<string, string | undefined>();
  for (const row of Object.values(tournaments)) {
    if (!row?.[4]) continue;
    check(!events.has(row[4]), 'tournaments', row[4]);
    events.set(row[4], row[8]);
  }
  const missing = new Set(manifest.withoutField);
  for (const code of missing) check(events.has(code), 'withoutField', code);
  const played = new Set<string>();
  for (const folder of ['classifications', 'entries']) {
    const files = await readdir(path.join(dir, folder));
    if (folder === 'entries') check(files.length === expectedEntries, folder, 'entry file count');
    for (const file of files) {
      const source = folder + '/' + file;
      const field: ClassificationFile | EntriesFile = JSON.parse(await readFile(path.join(dir, source), 'utf8'));
      const event = events.get(field.code);
      check(file === field.code + '.json' && event && event === field.gender, source, 'event identity');
      if (folder === 'classifications') played.add(field.code);
      else check(!played.has(field.code), source, 'already classified');
      const player = (id: number, fed: string) => {
        check(field.players[id], source, `name ${id}`);
        const slice = fieldPlayerSlice(field, id, fed);
        check(slice || field.elsewhere?.[id] === null, source, `slice ${id}`);
        if (slice) check(bySlice.get(slice.country + '-' + slice.gender)?.has(id), source, `player ${id}`);
      };
      if (folder === 'classifications') {
        for (const [, a, b, fed] of (field as ClassificationFile).teams) {
          player(a, fed);
          player(b, fed);
        }
      } else {
        const entries = field as EntriesFile;
        for (const [a, b, fed] of [...entries.teams, ...(entries.withdrawn ?? [])]) {
          player(a, fed);
          player(b, fed);
        }
      }
    }
  }
  for (const code of events.keys()) check(played.has(code) !== missing.has(code), 'classifications', code);

  const series = await read<SeriesIndexFile>(dir, 'series/index');
  for (const slug of new Set(Object.values(series.of).flat())) {
    check(/^[a-z0-9-]+$/.test(slug), 'series', slug);
    const file = await read<SeriesFile>(dir, 'series/' + slug);
    const codes = new Set(file.editions.map((edition) => edition.code));
    for (const code of codes) check(events.has(code) && series.of[code]?.includes(slug), slug, code);
    for (const [code, slugs] of Object.entries(series.of)) {
      if (slugs.includes(slug)) check(codes.has(code), slug, code);
    }
  }
}
