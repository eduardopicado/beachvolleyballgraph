import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseLive } from './live';
import { parseStats, statsOf, statsRequest } from './matchStats';

/** Hamburg 2025, men, recorded from VIS on 1 January 2027: the statistics from the quarterfinals on. */
const XML = readFileSync(new URL('./finished.stats.fixture.xml', import.meta.url), 'utf8');
const MATCHES = parseLive(readFileSync(new URL('./finished.fixture.xml', import.meta.url), 'utf8')).matches;
const final = MATCHES.find((m) => m.round === 'F1')!;

const row = (player: number, attacks: number, type = 30) =>
  `<VolleyStatistic NoItem="${player}" ItemType="${type}" NoMatch="9" PointTotal="1" SpikeTotal="${attacks}" SpikePoint="1" />`;
const answer = (...rows: string[]) => parseStats(`<Responses><VolleyStatistics>${rows.join('')}</VolleyStatistics></Responses>`);
const team = (a: number, b: number) => ({ players: [a, b] as [number, number], federation: 'BRA', visName: 'A/B' });
const match = { no: '9', a: team(1, 2), b: team(3, 4) };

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
      { points: 20, kills: 12, attacks: 13, aces: 0, blocks: 8, digs: 2, errors: 2 },
      { points: 18, kills: 17, attacks: 32, aces: 1, blocks: 0, digs: 18, errors: 4 },
    ]);
    expect(b.map((p) => p.errors)).toEqual([6, 10]);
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
  it('all four players, with an attack by any of them', () => {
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
