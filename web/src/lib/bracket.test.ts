import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bracketOf } from './bracket';
import { parseLive, type LiveData, type LiveMatch, type LiveTeam } from './live';

/** Itapema 2026, women, recorded from VIS on 1 January 2027: every match over. */
const ITAPEMA = parseLive(readFileSync(new URL('./bracket.fixture.xml', import.meta.url), 'utf8'));
/** BPT Elite16 Hamburg 2025, men: a round of 12 that sends two losers on. */
const HAMBURG = parseLive(readFileSync(new URL('./finished.fixture.xml', import.meta.url), 'utf8'));

const roundOf = (data: LiveData, code: string) => data.matches.filter((m) => m.round === code).map((m) => m.n);

/**
 * The knockout `codes` as it stands when drawn: nothing played, and only the
 * teams already known — the ones in their first round of it. A team that came
 * up from an earlier one is still to be decided.
 */
function unplayed(data: LiveData, codes: string[]): LiveData {
  const at = (m: LiveMatch) => codes.indexOf(m.round);
  const first = new Map<string, number>();
  for (const m of data.matches.filter((x) => at(x) >= 0)) {
    for (const t of [m.a, m.b]) {
      if (t) first.set(t.players.join('-'), Math.min(first.get(t.players.join('-')) ?? Infinity, at(m)));
    }
  }
  const known = (m: LiveMatch, t: LiveMatch['a']) => (t && first.get(t.players.join('-')) === at(m) ? t : null);
  return {
    ...data,
    matches: data.matches.map((m) => (at(m) < 0 ? m : { ...m, status: 1, sets: [], a: known(m, m.a), b: known(m, m.b) })),
  };
}

describe('bracketOf', () => {
  it('draws a finished single-elimination knockout from the final back', () => {
    const b = bracketOf(ITAPEMA)!;
    expect(b.columns.map((c) => c.round.name)).toEqual(['Round of 24', 'Round of 16', 'Quarterfinals', 'Semifinals', 'Final 1st Place']);
    expect(b.columns.map((c) => c.cells.length)).toEqual([8, 8, 4, 2, 1]);
    // Every round of 24 match feeds one of 16, so eight rows, one per match.
    expect(b.rows).toBe(8);
    expect(b.links).toHaveLength(8 + 8 + 4 + 2);
    expect(b.bronze?.match.n).toBe(55);
    // The final over all eight rows; each semifinal over half.
    expect(b.columns[4]!.cells[0]).toMatchObject({ start: 0, span: 8 });
    expect(b.columns[3]!.cells.map((c) => [c.start, c.span])).toEqual([
      [0, 4],
      [4, 4],
    ]);
  });

  it('traces each winner to the side they are found on', () => {
    const b = bracketOf(ITAPEMA)!;
    // Vieira/Chamereau won match 33 and are team B of 41; Lazurenko/Egorova,
    // a pool winner, came in on A.
    expect(b.links).toContainEqual({ from: 33, to: 41, side: 'b' });
    // A round-of-24 box is set level with the side it feeds; a quarterfinal,
    // where two meet, is not.
    const r24 = b.columns[0]!.cells.find((c) => c.match.n === 33)!;
    expect(r24.into).toBe('b');
    expect(b.columns[1]!.cells.every((c) => c.into === null)).toBe(true);
  });

  it('places the matches still to come by their numbers, between rounds half or the same size', () => {
    const drawn = unplayed(ITAPEMA, ['R24', 'R16', 'QF', 'SF', 'F3', 'F1']);
    const b = bracketOf(drawn)!;
    expect(b).not.toBeNull();
    expect(b.links).toContainEqual({ from: 33, to: 41, side: 'b' });
    expect(b.links).toContainEqual({ from: 41, to: 49, side: 'a' });
    expect(b.links).toContainEqual({ from: 42, to: 49, side: 'b' });
    expect(b.links).toContainEqual({ from: 53, to: 56, side: 'a' });
    // The same rows as once it is over.
    const done = bracketOf(ITAPEMA)!;
    expect(b.columns.map((c) => c.cells.map((x) => [x.match.n, x.start, x.span]))).toEqual(
      done.columns.map((c) => c.cells.map((x) => [x.match.n, x.start, x.span])),
    );
  });

  it('takes who went on over the numbering', () => {
    // Swap the numbers of the first two quarterfinals: who went on still puts
    // 41 and 42 into the match that holds their winners.
    const swapped: LiveData = {
      ...ITAPEMA,
      matches: ITAPEMA.matches.map((m) => (m.n === 49 ? { ...m, n: 50 } : m.n === 50 ? { ...m, n: 49 } : m)),
    };
    const b = bracketOf(swapped)!;
    expect(b.links).toContainEqual({ from: 41, to: 50, side: 'a' });
    expect(b.links).toContainEqual({ from: 43, to: 49, side: 'a' });
  });

  it('is null for a loser who plays on', () => {
    // Łosiak/Bryl lost match 31 and played quarterfinal 40.
    expect(roundOf(HAMBURG, 'R12')).toContain(31);
    expect(bracketOf(HAMBURG)).toBeNull();
    // Between rounds the numbering would join, too: Durish/Koenig, beaten in
    // quarterfinal 50, put into semifinal 54.
    const durish = ITAPEMA.matches.find((m) => m.n === 50)!.b;
    expect(bracketOf({ ...ITAPEMA, matches: ITAPEMA.matches.map((m) => (m.n === 54 ? { ...m, a: durish } : m)) })).toBeNull();
  });

  it('is null where the numbering sends a winner to a match already full', () => {
    // Quarterfinal 49 drawn with two teams of its own, before the round of 16
    // whose winners it should take is played.
    const drawn = unplayed(ITAPEMA, ['R24', 'R16', 'QF', 'SF', 'F3', 'F1']);
    const [own1, own2] = [team(1), team(3)];
    expect(bracketOf({ ...drawn, matches: drawn.matches.map((m) => (m.n === 49 ? { ...m, a: own1, b: own2 } : m)) })).toBeNull();
  });

  it('is null for a link that is neither known nor numbered', () => {
    // Two matches into eight: which of the eight waits for the two to finish.
    const playIn: LiveData = {
      rounds: [
        { no: '1', code: 'R18', name: 'Round of 18', phase: 4 },
        { no: '2', code: 'R16', name: 'Round of 16', phase: 4 },
        { no: '3', code: 'QF', name: 'Quarterfinals', phase: 4 },
        { no: '4', code: 'SF', name: 'Semifinals', phase: 4 },
        { no: '5', code: 'F1', name: 'Final 1st Place', phase: 4 },
      ],
      matches: [
        ...[1, 2].map((n) => match(n, 'R18')),
        ...[3, 4, 5, 6, 7, 8, 9, 10].map((n) => match(n, 'R16')),
        ...[11, 12, 13, 14].map((n) => match(n, 'QF')),
        ...[15, 16].map((n) => match(n, 'SF')),
        match(17, 'F1'),
      ],
      pools: {},
    };
    expect(bracketOf(playIn)).toBeNull();
    // Without the play-in round the rest is halves all the way.
    expect(bracketOf({ ...playIn, matches: playIn.matches.filter((m) => m.round !== 'R18') })).not.toBeNull();
  });

  it('is null for a team that comes back after missing a round', () => {
    // A ladder, each round one match, the winner meeting a team that starts
    // there: every link traces. Then the first round's loser starts the
    // third, which no link can see — only that they missed the second.
    const [x, y, d1, d2] = [team(1), team(3), team(5), team(7)];
    const ladder = (third: LiveTeam): LiveData => ({
      rounds: [
        { no: '1', code: 'R1', name: 'Round 1', phase: 4 },
        { no: '2', code: 'R2', name: 'Round 2', phase: 4 },
        { no: '3', code: 'F1', name: 'Final', phase: 4 },
      ],
      matches: [
        { ...match(1, 'R1'), a: x, b: y, sets: [[21, 10]], status: 12 },
        { ...match(2, 'R2'), a: x, b: d1, sets: [[21, 10]], status: 12 },
        { ...match(3, 'F1'), a: x, b: third },
      ],
      pools: {},
    });
    expect(bracketOf(ladder(d2))).not.toBeNull();
    expect(bracketOf(ladder(y))).toBeNull();
  });

  it('gives the third-place match the semifinals’ losers in number order, whichever side of the final their winners took', () => {
    expect(bracketOf(ITAPEMA)!.bronze!.from).toEqual([53, 54]);
    // The final's teams the other way round: 54's winner on A.
    const swapped = ITAPEMA.matches.map((m) => (m.n === 56 ? { ...m, a: m.b, b: m.a, sets: m.sets.map(([x, y]) => [y, x] as [number, number]) } : m));
    const b = bracketOf({ ...ITAPEMA, matches: swapped })!;
    expect(b.links).toContainEqual({ from: 54, to: 56, side: 'a' });
    expect(b.bronze!.from).toEqual([53, 54]);
  });

  it('is null for more than one third-place match, which has one place under the final', () => {
    const third = ITAPEMA.matches.find((m) => m.n === 55)!;
    expect(bracketOf({ ...ITAPEMA, matches: [...ITAPEMA.matches, { ...third, n: 57 }] })).toBeNull();
  });

  it('is null for a knockout that does not end in one match, or has one round', () => {
    expect(bracketOf({ ...ITAPEMA, matches: ITAPEMA.matches.filter((m) => m.round !== 'F1') })).toBeNull();
    expect(bracketOf({ ...ITAPEMA, rounds: ITAPEMA.rounds.filter((r) => r.code !== 'SF' && r.code !== 'QF' && r.code !== 'R16' && r.code !== 'R24') })).toBeNull();
  });
});

function match(n: number, round: string): LiveMatch {
  return { n, no: '', round, date: null, time: null, court: null, a: null, b: null, sets: [], status: 1, seeds: [null, null], minutes: null, referees: [], report: null };
}

function team(first: number): LiveTeam {
  return { players: [first, first + 1], federation: 'BRA', visName: `P${first}/P${first + 1}` };
}
