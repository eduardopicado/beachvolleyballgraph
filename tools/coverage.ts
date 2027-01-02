/**
 * What the unit tests and the browser tests run between them, and whether a
 * change left less of the code tested than it found.
 *
 *   npm run coverage                       count, from nothing
 *   npx tsx tools/coverage.ts              add up what the last runs left
 *   npx tsx tools/coverage.ts <main.json>  and hold it against that build
 *
 * Both suites, because either alone misleads. The unit tests hardly touch a
 * screen, so a feature made of screens would pass through a count of those
 * without moving it.
 *
 * It says a line ran, not that a test would notice it breaking. Breaking the
 * code and watching the test fail is still the proof of that (CLAUDE.md).
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { decodedMappings, TraceMap } from '@jridgewell/trace-mapping';
import {
  addRanges,
  compare,
  hunksOf,
  linesOf,
  percent,
  ranAt,
  runs,
  untestedCount,
  type Coverage,
  type Landing,
  type Ranges,
  type Span,
} from './coverageLines.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const KEPT = path.join(ROOT, 'coverage');
const COUNTED = ['shared', 'ingest', 'web/src'];

const read = <T>(...file: string[]) => JSON.parse(readFileSync(path.join(...file), 'utf8')) as T;
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

/** Everything the browser tests ran, in every worker. */
function browserRan(): Record<string, Ranges> {
  const folder = path.join(KEPT, 'browser');
  const all: Record<string, Ranges> = {};
  for (const worker of existsSync(folder) ? readdirSync(folder) : []) {
    for (const [script, ranges] of Object.entries(read<Record<string, Ranges>>(folder, worker))) {
      all[script] = addRanges(all[script] ?? [], ranges);
    }
  }
  // A suite that stopped being counted would otherwise read as a collapse in
  // the code's own testing, and send someone looking in the wrong place.
  if (Object.keys(all).length === 0) throw new Error('No browser test was counted. Were build and tests run with COVERAGE=1?');
  return all;
}

/** Where each source file's code landed in the bundle, and whether it ran there. */
function landings(): Record<string, Landing[]> {
  const ran = browserRan();
  const out: Record<string, Landing[]> = {};
  const folder = path.join(KEPT, 'maps');
  for (const name of readdirSync(folder)) {
    const script = name.replace(/\.map$/, '');
    const lineStarts = [0];
    for (const line of readFileSync(path.join(ROOT, 'dist/assets', script), 'utf8').split('\n')) {
      lineStarts.push(lineStarts.at(-1)! + line.length + 1);
    }
    const map = new TraceMap(readFileSync(path.join(folder, name), 'utf8'));
    // Paths in a map are relative to the script it was written beside.
    const files = map.sources.map((s) => path.relative(ROOT, path.resolve(ROOT, 'dist/assets', s ?? '')));
    decodedMappings(map).forEach((segments, line) => {
      for (const segment of segments) {
        if (segment.length === 1) continue;
        const [column, source, sourceLine, sourceColumn] = segment;
        (out[files[source]!] ??= []).push({
          line: sourceLine + 1,
          column: sourceColumn,
          ran: ranAt(ran[script] ?? [], lineStarts[line]! + column),
        });
      }
    });
  }
  return out;
}

function count(): Coverage {
  type Unit = Record<string, { statementMap: Record<string, Span>; s: Record<string, number>; fnMap: Record<string, { loc: Span }> }>;
  const browser = landings();
  const coverage: Coverage = { sha: git('rev-parse', 'HEAD').trim(), lines: 0, untested: {} };
  for (const [full, { statementMap, s, fnMap }] of Object.entries(read<Unit>(KEPT, 'unit/coverage-final.json'))) {
    const file = path.relative(ROOT, full);
    const { lines, untested } = linesOf(
      Object.entries(statementMap).map(([id, place]) => ({ ...place, ran: s[id]! > 0 })),
      Object.values(fnMap).map((f) => f.loc),
      browser[file] ?? [],
    );
    coverage.lines += lines.length;
    if (untested.length > 0) coverage.untested[file] = untested;
  }
  return coverage;
}

/** Every untested line there is, with its code, for reading. */
const listing = ({ untested }: Coverage) =>
  Object.entries(untested)
    .map(([file, lines]) => {
      const code = readFileSync(path.join(ROOT, file), 'utf8').split('\n');
      return [file, ...lines.map((n) => `${String(n).padStart(6)}  ${code[n - 1]}`), ''].join('\n');
    })
    .join('\n');

const total = (c: Coverage) => `**${percent(c).toFixed(2)}%** of ${c.lines} lines, ${untestedCount(c)} untested`;
const byFile = (found: Record<string, number[]>) =>
  Object.entries(found).map(([file, lines]) => `- \`${file}\` ${runs(lines)}`);

const now = count();
writeFileSync(path.join(KEPT, 'coverage.json'), JSON.stringify(now));
writeFileSync(path.join(KEPT, 'untested.txt'), listing(now));

const report = ['### Code the tests run', '', `- This change: ${total(now)}`];
const baseline = process.argv[2];
if (baseline) {
  const was = read<Coverage>(baseline);
  const diff = git('diff', '--unified=0', '--no-renames', '--no-color', was.sha, 'HEAD', '--', ...COUNTED);
  const { fell, added, lost } = compare(was, now, hunksOf(diff));
  // The daily refresh changes which events there are, and with them which code
  // the pages reach. That is nobody's missing test, and it must not stop it.
  const onlyData = git('diff', '--name-only', '--no-renames', was.sha, 'HEAD', '--', '.', ':(exclude)web/public/v1').trim() === '';
  report.push(`- main at ${was.sha.slice(0, 8)}: ${total(was)}`);
  if (Object.keys(added).length > 0) report.push('', 'New or changed lines no test runs:', '', ...byFile(added));
  if (Object.keys(lost).length > 0) report.push('', 'Unchanged lines a test ran on main and none does now:', '', ...byFile(lost));
  if (fell && onlyData) report.push('', 'Less is tested than on main, but only the data changed.');
  else if (fell) {
    report.push('', '**Less of the code is tested than on main.** Test the lines above, or enough others to make up for them.');
    console.log('::error::Less of the code is tested than on main. The run summary lists the lines.');
    process.exitCode = 1;
  }
}
console.log(report.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report.join('\n')}\n`);
