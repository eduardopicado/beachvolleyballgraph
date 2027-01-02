import { describe, expect, it } from 'vitest';
import {
  addRanges,
  CHANCE,
  compare,
  hunksOf,
  linesOf,
  oldLine,
  percent,
  ranAt,
  ranFrom,
  runs,
  type Coverage,
  type Statement,
} from './coverageLines.js';

const range = (startOffset: number, endOffset: number, count: number) => ({ startOffset, endOffset, count });

describe('ranFrom', () => {
  it('leaves out a branch that never ran inside a function that did', () => {
    expect(ranFrom([{ ranges: [range(0, 100, 1)] }, { ranges: [range(20, 60, 3), range(30, 40, 0)] }])).toEqual([
      [0, 30],
      [40, 100],
    ]);
  });

  it('leaves out a function nobody called, whatever order V8 lists them in', () => {
    expect(ranFrom([{ ranges: [range(50, 70, 0)] }, { ranges: [range(0, 100, 1)] }])).toEqual([
      [0, 50],
      [70, 100],
    ]);
  });

  it('counts a block that ran inside one that did not', () => {
    expect(ranFrom([{ ranges: [range(0, 100, 0)] }, { ranges: [range(20, 60, 1)] }])).toEqual([[20, 60]]);
  });

  it('takes the longer of two that start together as the one around the other', () => {
    expect(ranFrom([{ ranges: [range(0, 40, 0)] }, { ranges: [range(0, 100, 1)] }])).toEqual([[40, 100]]);
  });

  it('closes two blocks that end together', () => {
    expect(ranFrom([{ ranges: [range(0, 100, 1), range(50, 100, 0), range(80, 100, 1)] }])).toEqual([
      [0, 50],
      [80, 100],
    ]);
  });
});

describe('addRanges', () => {
  it('joins what overlaps or touches, and keeps the rest apart', () => {
    expect(addRanges([[0, 10], [40, 50]], [[5, 20], [20, 30]])).toEqual([[0, 30], [40, 50]]);
  });

  it('does not let a short stretch cut a long one', () => {
    expect(addRanges([[0, 100]], [[10, 20]])).toEqual([[0, 100]]);
  });
});

describe('ranAt', () => {
  it('has the first offset of a stretch in it and the last one past it', () => {
    const ranges: [number, number][] = [[10, 20], [30, 40]];
    expect([9, 10, 19, 20, 29, 30, 39, 40].map((at) => ranAt(ranges, at))).toEqual([
      false, true, true, false, false, true, true, false,
    ]);
  });
});

describe('linesOf', () => {
  const statement = (line: number, column: number, ran: boolean, endLine = line): Statement => ({
    start: { line, column },
    end: { line: endLine, column: null },
    ran,
  });

  const at = (line: number, ran: boolean, column = 0) => ({ line, column, ran });

  it('counts a line as untested while any statement on it is', () => {
    // if (!player) return null;
    expect(linesOf([statement(1, 0, true), statement(1, 13, false), statement(2, 0, true)], [], [])).toEqual({
      lines: [1, 2],
      untested: [1],
    });
  });

  it('takes the browser running a statement as well as a unit test', () => {
    const statements = [statement(1, 0, false), statement(2, 0, false)];
    expect(linesOf(statements, [], [at(1, true), at(2, false)]).untested).toEqual([2]);
  });

  it('goes by the first piece of the statement, not one inside it', () => {
    // The function was defined; its body, on the next line, never ran.
    const statements = [statement(1, 0, false, 3), statement(2, 2, false)];
    expect(linesOf(statements, [], [at(1, true, 6), at(2, false, 2)]).untested).toEqual([2]);
  });

  it('is satisfied by any of the places a function was inlined', () => {
    expect(linesOf([statement(1, 0, false)], [], [at(1, false), at(1, true)]).untested).toEqual([]);
  });

  describe('a statement the minifier left nothing of', () => {
    const outer = { start: { line: 1, column: 0 }, end: { line: 9, column: null } };
    const inner = { start: { line: 3, column: 0 }, end: { line: 6, column: null } };

    it('is not counted, the function around it having survived', () => {
      expect(linesOf([statement(4, 0, false), statement(5, 0, false)], [outer, inner], [at(5, true)])).toEqual({
        lines: [5],
        untested: [],
      });
    });

    it('is counted if its own function is gone, whatever is left around that', () => {
      expect(linesOf([statement(4, 0, false)], [outer, inner], [at(1, true), at(8, true)]).untested).toEqual([4]);
    });

    it('is counted in a file the site does not use at all', () => {
      expect(linesOf([statement(4, 0, false)], [], []).untested).toEqual([4]);
    });

    it('is counted as tested if a unit test ran it', () => {
      expect(linesOf([statement(4, 0, true)], [inner], [at(5, false)])).toEqual({ lines: [4], untested: [] });
    });
  });
});

describe('hunksOf and oldLine', () => {
  const diff = `diff --git a/web/src/a.ts b/web/src/a.ts
--- a/web/src/a.ts
+++ b/web/src/a.ts
@@ -3 +3,2 @@ function one() {
-old
+new
+newer
@@ -10,4 +10,0 @@ function two() {
-gone
@@ -20,0 +18 @@
+added
diff --git a/shared/new.ts b/shared/new.ts
--- /dev/null
+++ b/shared/new.ts
@@ -0,0 +1,5 @@
+first
`;
  const hunks = hunksOf(diff);

  it('reads the hunks of each file', () => {
    expect(Object.keys(hunks)).toEqual(['web/src/a.ts', 'shared/new.ts']);
    expect(hunks['web/src/a.ts']).toHaveLength(3);
  });

  it('gives a line the number it had, and none to a line the change wrote', () => {
    const was = (line: number) => oldLine(line, hunks['web/src/a.ts']!);
    expect([2, 3, 4, 5, 10, 11, 17, 18, 19].map(was)).toEqual([2, null, null, 4, 9, 14, 20, null, 21]);
  });

  it('calls every line of a new file new', () => {
    expect(oldLine(5, hunks['shared/new.ts']!)).toBeNull();
  });
});

describe('compare', () => {
  const build = (lines: number, untested: Record<string, number[]>): Coverage => ({ sha: '', lines, untested });
  const was = build(100, { 'a.ts': [5, 9] });

  /** The change wrote `count` lines at the end of a 100-line file. */
  const wrote = (count: number) => ({ 'a.ts': [{ oldStart: 100, oldCount: 0, newStart: 101, newCount: count }] });

  it('falls when a feature arrives with too little of it tested', () => {
    expect(compare(was, build(110, { 'a.ts': [5, 9, 101] }), wrote(10)).fell).toBe(true);
  });

  it('puts a few untouched lines that stopped being run down to chance, and no more than a few', () => {
    const lost = (count: number) => compare(was, build(100, { 'a.ts': [5, 9, ...Array(count).fill(0).map((_, i) => 20 + i)] }), {});
    expect(lost(CHANCE).fell).toBe(false);
    expect(lost(CHANCE + 1).fell).toBe(true);
    expect(lost(CHANCE).lost).toEqual({ 'a.ts': [20, 21, 22, 23, 24] });
  });

  it('does not let chance cover for a line the change wrote', () => {
    expect(compare(was, build(101, { 'a.ts': [5, 9, 20, 101] }), wrote(1)).fell).toBe(true);
  });

  it('does not fall for deleting tested code, though the percentage does', () => {
    const is = build(60, { 'a.ts': [5, 9] });
    expect(percent(is)).toBeLessThan(percent(was));
    expect(compare(was, is, {}).fell).toBe(false);
  });

  it('does not fall for a well-tested feature that leaves a few lines over', () => {
    expect(compare(was, build(200, { 'a.ts': [5, 9, 101] }), wrote(100)).fell).toBe(false);
  });

  it('tells a line the change wrote from one it stopped testing', () => {
    // Two lines written in at 3: what was line 5 is 7, and what was line 9 is 11.
    const hunks = { 'a.ts': [{ oldStart: 2, oldCount: 0, newStart: 3, newCount: 2 }] };
    expect(compare(was, build(102, { 'a.ts': [4, 7, 11, 20] }), hunks)).toMatchObject({
      added: { 'a.ts': [4] },
      lost: { 'a.ts': [20] },
    });
  });
});

describe('runs', () => {
  it('names a run of lines by its ends', () => {
    expect(runs([12, 15, 16, 17, 40])).toBe('12, 15-17, 40');
  });
});
