import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseLive } from './live';
import { errorsOf, parseStats, statsOf, statsRequest } from './matchStats';

/** Hamburg 2025, men, recorded from VIS on 1 January 2027: the statistics from the quarterfinals on. */
const XML = readFileSync(new URL('./finished.stats.fixture.xml', import.meta.url), 'utf8');
const MATCHES = parseLive(readFileSync(new URL('./finished.fixture.xml', import.meta.url), 'utf8')).matches;
const final = MATCHES.find((m) => m.round === 'F1')!;

const row = (player: number, kills: number, type = 30) =>
  `<VolleyStatistic NoItem="${player}" ItemType="${type}" NoMatch="9" PointTotal="${kills}" SpikeTotal="${2 * kills}" SpikePoint="${kills}" SpikeContinue="${kills - 1}" />`;
const answer = (...rows: string[]) => parseStats(`<Responses><VolleyStatistics>${rows.join('')}</VolleyStatistics></Responses>`);
const team = (a: number, b: number) => ({ players: [a, b] as [number, number], federation: 'BRA', visName: 'A/B' });
const match = { no: '9', a: team(1, 2), b: team(3, 4), sets: [] as [number, number][] };

describe('statsRequest', () => {
  it('asks for one event, by the filter VIS has for it', () => {
    expect(statsRequest('8239')).toContain('<Filter NoTournaments="8239"/>');
    expect(statsRequest('1"/><x')).toContain('NoTournaments="1&quot;/&gt;&lt;x"');
  });
});

describe('a match’s statistics, on what VIS answered for Hamburg', () => {
  const stats = parseStats(XML);

  it('reads each player of the final, in the order of the names on the card', () => {
    const { a, b } = statsOf(final, stats)!;
    expect(a).toEqual([
      { points: 20, kills: 12, attacks: 13, aces: 0, blocks: 8, digs: 2, attackErrors: 1, serveErrors: 1, receptionErrors: 0 },
      { points: 18, kills: 17, attacks: 32, aces: 1, blocks: 0, digs: 18, attackErrors: 3, serveErrors: 0, receptionErrors: 1 },
    ]);
    expect(b.map(errorsOf)).toEqual([6, 10]);
  });

  it('adds up: every player’s points are their kills, aces and blocks', () => {
    const players = [...stats.values()].flatMap((m) => [...m.values()]);
    expect(players).toHaveLength(32);
    for (const p of players) expect(p.kills + p.aces + p.blocks).toBe(p.points);
  });

  it('has none for a match VIS answered nothing for', () => {
    expect(statsOf(MATCHES.find((m) => m.round === 'R18')!, stats)).toBeNull();
  });
});

describe('what a card opens for', () => {
  it('all four players, with a kill by any of them', () => {
    expect(statsOf(match, answer(row(1, 0), row(2, 0), row(3, 0), row(4, 1)))).not.toBeNull();
  });

  it('not a walkover, or a match nobody kept them for: the rows are there, all zeros', () => {
    expect(statsOf(match, answer(row(1, 0), row(2, 0), row(3, 0), row(4, 0)))).toBeNull();
  });

  it('not a match missing a player, or a team', () => {
    const three = answer(row(1, 9), row(2, 9), row(3, 9));
    expect(statsOf(match, three)).toBeNull();
    expect(statsOf({ ...match, b: null }, three)).toBeNull();
  });

  it('not for a team’s row, which is filed under its own number', () => {
    expect(statsOf(match, answer(row(1, 9), row(2, 9), row(3, 9), row(4, 9, 11)))).toBeNull();
  });
});

describe('a match VIS has part of', () => {
  /** Ten kills, and each of `lost` a point given away: in attack, in serve, in reception. */
  const scored = (lost = [0, 0, 0]) =>
    answer(
      row(1, 10).replace(' />', ` SpikeFault="${lost[0]}" ServeFault="${lost[1]}" ReceptionFault="${lost[2]}" />`),
      ...[2, 3, 4].map((p) => row(p, 0)),
    );
  const of = (points: number) => ({ ...match, sets: [[points - 5, 5]] as [number, number][] });

  it('is not shown with under two thirds of its points accounted for', () => {
    expect(statsOf(of(15), scored())).not.toBeNull();
    expect(statsOf(of(16), scored())).toBeNull();
  });

  it('counts a point given away in attack or serve, and not one in reception, which is the other team’s ace', () => {
    expect(statsOf(of(18), scored([1, 1, 0]))).not.toBeNull();
    expect(statsOf(of(18), scored([1, 0, 9]))).toBeNull();
    expect(statsOf(of(18), scored([0, 1, 9]))).toBeNull();
  });

  it('is not one with every serve and no kill, as Warsaw 2021 has', () => {
    const serves = [1, 2, 3, 4].map((p) => `<VolleyStatistic NoItem="${p}" ItemType="30" NoMatch="9" PointTotal="9" ServePoint="9" SpikeTotal="1" SpikeFault="1" />`);
    expect(statsOf(of(18), answer(...serves))).toBeNull();
  });
});

describe('attacks, which VIS counts twice at an Olympics', () => {
  /** The Paris 2024 quarterfinal Cruz/Brasher v Xue/Xia, as VIS has it: a total of 42, 60, 78 and 37. */
  const PARIS = [
    [162432, 42, 14, 3, 25],
    [184611, 60, 21, 2, 37],
    [104438, 78, 26, 4, 48],
    [141784, 37, 13, 2, 22],
  ] as const;
  const attacks = (rows: readonly (readonly number[])[]) =>
    [...answer(...rows.map(([p, total, kills, errors, on]) => `<VolleyStatistic NoItem="${p}" ItemType="30" NoMatch="9" SpikeTotal="${total}" SpikePoint="${kills}" SpikeFault="${errors}" SpikeContinue="${on}" />`)).get('9')!.values()].map((p) => p.attacks);

  it('are as many as in FIVB’s own report on the match', () => {
    expect(attacks(PARIS)).toEqual([25, 37, 48, 22]);
  });

  it('are VIS’s total everywhere else', () => {
    const { a, b } = statsOf(final, parseStats(XML))!;
    expect([...a, ...b].map((p) => p.attacks)).toEqual([13, 32, 28, 27]);
  });

  it('are VIS’s total when that cannot be so for one player', () => {
    // Fourteen rallies that went on cannot hold 13 points and 2 errors.
    expect(attacks([...PARIS.slice(0, 3), [141784, 29, 13, 2, 14]])).toEqual([42, 60, 78, 29]);
  });
});

describe('an answer that is not one', () => {
  it.each([
    ['a refusal', '<Responses><InternalServerError>No</InternalServerError></Responses>'],
    ['a page', '<html></html>'],
    ['one cut short', XML.slice(0, 4000)],
  ])('throws on %s', (_, xml) => {
    expect(() => parseStats(xml)).toThrow();
  });

  it('takes an event with none as none', () => {
    expect(parseStats('<Responses><VolleyStatistics NbItems="0" /></Responses>').size).toBe(0);
  });
});
