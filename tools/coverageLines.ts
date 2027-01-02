/**
 * The arithmetic of the coverage check, apart from everything that reads files
 * or runs a build. `tools/coverage.ts` does that, and says what it is all for.
 */

/** Stretches of a text, as [from, to) offsets, in order and not touching. */
export type Ranges = [from: number, to: number][];

/** One function as V8 reports it: its own stretch first, then the blocks inside it that ran a different number of times. */
export interface Counted {
  ranges: { startOffset: number; endOffset: number; count: number }[];
}

/**
 * The stretches that ran. V8 nests its ranges, a block inside a function inside
 * the script, and the innermost one around a position is the one that counts:
 * a function that ran can hold a branch that never did, and the other way about
 * a script that ran holds functions nobody called.
 */
export function ranFrom(functions: Counted[]): Ranges {
  const ranges = functions
    .flatMap((f) => f.ranges)
    .sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  const out: Ranges = [];
  const open: { end: number; ran: boolean }[] = [];
  let at = 0;
  const upTo = (to: number) => {
    if (to > at && open.at(-1)?.ran) {
      const last = out.at(-1);
      if (last?.[1] === at) last[1] = to;
      else out.push([at, to]);
    }
    at = Math.max(at, to);
  };
  const closeUntil = (position: number) => {
    while (open.length > 0 && open.at(-1)!.end <= position) {
      upTo(open.at(-1)!.end);
      open.pop();
    }
  };
  for (const r of ranges) {
    closeUntil(r.startOffset);
    upTo(r.startOffset);
    open.push({ end: r.endOffset, ran: r.count > 0 });
  }
  closeUntil(Infinity);
  return out;
}

/** What ran in either. */
export function addRanges(a: Ranges, b: Ranges): Ranges {
  const out: Ranges = [];
  for (const [from, to] of [...a, ...b].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

export function ranAt(ranges: Ranges, offset: number): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const [from, to] = ranges[mid]!;
    if (offset < from) high = mid - 1;
    else if (offset >= to) low = mid + 1;
    else return true;
  }
  return false;
}

/** A place in a source file. Lines count from 1 and columns from 0, as source maps and Vitest both have it. */
export interface Place {
  line: number;
  column: number;
}
const before = (a: Place, b: Place) => a.line - b.line || a.column - b.column;
const endOf = ({ end }: Span): Place => ({ line: end.line, column: end.column ?? Infinity });

/** One statement of a source file, and whether a unit test ran it. */
export interface Statement extends Span {
  ran: boolean;
}

/** Where one piece of a source file ended up in the bundle, and whether the browser ran it there. */
export interface Landing extends Place {
  ran: boolean;
}

/** From one place to another. A null column is the end of the line. */
export interface Span {
  start: Place;
  end: { line: number; column: number | null };
}

/**
 * The lines of a file with code on them, and those with code no test ran.
 *
 * A line is untested when any statement starting on it never ran, so
 * `if (!player) return null;` counts until something gets to the `return`.
 *
 * A statement ran in the browser if the first piece of it to survive into the
 * bundle did. One may leave nothing there: the minifier turns
 * `if (!player) return;` inside out and there is no `return` any more. Then
 * nothing can say whether it ran, and it is not counted, or it would stay
 * untested whatever anybody wrote. Unless the whole function is gone: the site
 * does not use that one, and it is for the unit tests to run.
 */
export function linesOf(
  statements: Statement[],
  functions: Span[],
  landings: Landing[],
): { lines: number[]; untested: number[] } {
  // A function inlined in several places lands once in each. Running in any of them will do.
  const sorted = [...landings].sort((a, b) => before(a, b) || Number(b.ran) - Number(a.ran));
  const firstIn = ({ start, end }: Span): Landing | undefined => {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (before(sorted[mid]!, start) < 0) low = mid + 1;
      else high = mid;
    }
    const first = sorted[low];
    return first && before(first, endOf({ start, end })) <= 0 ? first : undefined;
  };
  const isGone = (s: Statement) => {
    const around = functions.filter((f) => before(f.start, s.start) <= 0 && before(s.start, endOf(f)) < 0);
    // Functions nest, so of those around it the last to start is the innermost.
    const own = around.sort((a, b) => before(a.start, b.start)).at(-1);
    return own ? !firstIn(own) : sorted.length === 0;
  };
  const lines = new Map<number, boolean>();
  for (const s of statements) {
    const landed = firstIn(s);
    if (!s.ran && !landed && !isGone(s)) continue;
    lines.set(s.start.line, (lines.get(s.start.line) ?? true) && (s.ran || landed?.ran === true));
  }
  const all = [...lines.keys()].sort((a, b) => a - b);
  return { lines: all, untested: all.filter((line) => !lines.get(line)) };
}

/** What is kept of a build, and what a pull request is held against. */
export interface Coverage {
  /** The commit it was measured on. */
  sha: string;
  /** Lines with code on them. */
  lines: number;
  /** Those with code no test ran, by file. */
  untested: Record<string, number[]>;
}

const countOf = (found: Record<string, number[]>) => Object.values(found).reduce((n, lines) => n + lines.length, 0);
export const untestedCount = (c: Coverage) => countOf(c.untested);
export const percent = (c: Coverage) => (c.lines === 0 ? 100 : (100 * (c.lines - untestedCount(c))) / c.lines);

/** One `@@` of a diff with no context: `oldCount` lines from `oldStart` became `newCount` lines from `newStart`. */
export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
}

/** The hunks of `git diff --unified=0 --no-renames`, by file as it is now named. */
export function hunksOf(diff: string): Record<string, Hunk[]> {
  const out: Record<string, Hunk[]> = {};
  let hunks: Hunk[] = [];
  for (const line of diff.split('\n')) {
    const file = /^\+\+\+ b\/(.+?)\t?$/.exec(line);
    if (file) hunks = out[file[1]!] = [];
    const at = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (at) hunks.push({ oldStart: +at[1]!, oldCount: +(at[2] ?? 1), newStart: +at[3]!, newCount: +(at[4] ?? 1) });
  }
  return out;
}

/** The number a line had before the change, or null if the change wrote it. */
export function oldLine(line: number, hunks: Hunk[]): number | null {
  let shift = 0;
  for (const h of hunks) {
    // With nothing on the new side, git names the line the removal follows.
    const first = h.newCount === 0 ? h.newStart + 1 : h.newStart;
    if (line < first) break;
    if (line < first + h.newCount) return null;
    shift += h.oldCount - h.newCount;
  }
  return line + shift;
}

/**
 * How many untouched lines may stop being run before it means anything.
 *
 * Timing decides a few: what the graph skips in a frame depends on when the
 * frame lands. Three counts of the same code differed by one line (2 Jan 2027).
 */
export const CHANCE = 5;

export interface Comparison {
  /** Less tested, beyond what chance explains. */
  fell: boolean;
  /** Lines the change wrote that no test runs. */
  added: Record<string, number[]>;
  /** Lines it did not touch that a test ran before and none does now. */
  lost: Record<string, number[]>;
}

/**
 * A change against the build it started from.
 *
 * It falls when the percentage drops and there are more untested lines. Not on
 * the percentage alone: deleting well-tested code lowers it, and leaves nothing
 * less tested than it was. Not on the count alone: a large, well-tested feature
 * brings a few untested lines and still leaves the whole better off.
 *
 * Lines the change wrote count from the first. Lines it never touched count
 * once there are more of them than chance (`CHANCE`) would have.
 */
export function compare(was: Coverage, is: Coverage, hunks: Record<string, Hunk[]>): Comparison {
  const added: Record<string, number[]> = {};
  const lost: Record<string, number[]> = {};
  for (const [file, lines] of Object.entries(is.untested)) {
    const known = new Set(was.untested[file]);
    for (const line of lines) {
      const old = oldLine(line, hunks[file] ?? []);
      if (old === null) (added[file] ??= []).push(line);
      else if (!known.has(old)) (lost[file] ??= []).push(line);
    }
  }
  const gone = countOf(lost);
  const untested = untestedCount(is) - (gone > CHANCE ? 0 : gone);
  const fell = untested > untestedCount(was) && untested / is.lines > untestedCount(was) / was.lines;
  return { fell, added, lost };
}

/** `12, 15-18, 40`: runs of lines as an editor would name them. */
export function runs(lines: number[]): string {
  const out: [number, number][] = [];
  for (const line of lines) {
    const last = out.at(-1);
    if (last && line === last[1] + 1) last[1] = line;
    else out.push([line, line]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
}
