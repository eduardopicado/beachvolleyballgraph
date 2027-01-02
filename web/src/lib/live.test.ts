import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { byClock, currentDay, liveRequest, matchName, parseLive, reportUrl, setsWon, stageOf, stateOf, unfinished, type LiveMatch } from './live';

/**
 * A real answer from VIS: Beach Elite Itapema 2026, women (tournament 9583),
 * on 10 December 2026 at 10:00 UTC, asked for exactly as `liveRequest` asks
 * with all eight pools. Qualification was over, pool play not yet begun.
 */
const FIXTURE = readFileSync(new URL('./live.fixture.xml', import.meta.url), 'utf8');
const POOLS = ['349620', '349621', '349622', '349623', '349624', '349625', '349626', '349627'];

/** What a match carries that ordering and days have no use for. */
const NOTHING_MORE: Pick<LiveMatch, 'no' | 'seeds' | 'minutes' | 'referees' | 'report'> = { no: '', seeds: [null, null], minutes: null, referees: [], report: null };

describe('liveRequest', () => {
  it('asks for the rounds, every match and each pool, in one request', () => {
    const xml = liveRequest('9583', ['349620', '349621']);
    expect(xml.match(/<Request /g)).toHaveLength(4);
    expect(xml).toContain('<Request Type="GetBeachRoundList" Fields="No Code Name Phase"><Filter NoTournament="9583"/></Request>');
    // The rankings in the order given, which is how their answers are matched back.
    expect(xml.indexOf('No="349620"')).toBeLessThan(xml.indexOf('No="349621"'));
  });

  it('asks for no ranking before it knows the pools', () => {
    expect(liveRequest('9583')).not.toContain('GetBeachRoundRanking');
  });

  it('escapes the number, which comes from a page and goes into XML', () => {
    expect(liveRequest('1"/><x')).toContain('NoTournament="1&quot;/&gt;&lt;x"');
  });
});

describe('parseLive, on what VIS answered for Itapema', () => {
  const data = parseLive(FIXTURE, POOLS);

  it('reads every round and every match', () => {
    expect(data.rounds).toHaveLength(15);
    expect(data.rounds.map((r) => r.code)).toEqual(['I', 'PA', 'PB', 'PC', 'PD', 'PE', 'PF', 'PG', 'PH', 'R24', 'R16', 'QF', 'SF', 'F3', 'F1']);
    expect(data.matches).toHaveLength(64);
  });

  it('reads a finished match: both teams by player number, three sets, its round', () => {
    // Shiba/Reika against Hegeile/Vitoria, qualification on 9 December.
    const m = data.matches.find((x) => x.round === 'I' && x.n === 1)!;
    expect(m.a).toEqual({ players: [157546, 155914], federation: 'JPN', visName: 'Shiba/Reika' });
    expect(m.b?.players).toEqual([147339, 156492]);
    expect(m.sets).toEqual([[21, 14], [18, 21], [14, 16]]);
    expect(m).toMatchObject({ date: '2026-12-09', time: '10:00', court: 'CC', status: 15 });
    expect(setsWon(m)).toEqual([1, 2]);
  });

  it('leaves a team not yet decided as nobody, and a match not yet played without sets', () => {
    const later = data.matches.filter((x) => x.round === 'F1');
    expect(later).toHaveLength(1);
    expect(later[0]!.a).toBeNull();
    expect(later[0]!.b).toBeNull();
    expect(later[0]!.sets).toEqual([]);
  });

  it('files each pool ranking under the round it was asked for', () => {
    expect(Object.keys(data.pools).sort()).toEqual(POOLS);
    const a = data.pools['349620']!;
    expect(a.map((l) => l.visName)).toContain('Carol /Rebecca');
    // VIS writes -1 for a team with no rank yet.
    expect(a.filter((l) => l.rank === null).length).toBeGreaterThan(0);
  });

  it('opens on the first day with a match still to finish', () => {
    expect(currentDay(data.matches)).toBe('2026-12-10');
    expect(unfinished(data.matches)).toBe(true);
  });
});

describe('parseLive, on what VIS writes around the values', () => {
  it('decodes entities in a name', () => {
    const xml = '<BeachMatches><BeachMatch NoInTournament="7" NoPlayerA1="1" NoPlayerA2="2" TeamAName="O&apos;Dea &amp; Fuller" Status="1"/></BeachMatches>';
    expect(parseLive(xml).matches[0]!.a!.visName).toBe("O'Dea & Fuller");
  });

  it('takes no ranking for a pool it did not ask about', () => {
    const xml = '<BeachRoundRanking><BeachRoundRankingEntry Rank="1" TeamName="X" MatchesWon="1" MatchesLost="0"/></BeachRoundRanking>';
    expect(parseLive(xml, []).pools).toEqual({});
    expect(parseLive(xml, ['5']).pools['5']).toEqual([{ rank: 1, visName: 'X', won: 1, lost: 0 }]);
  });

  it.each([
    ['refuses to rank', '<InternalServerError>NotARankingRound</InternalServerError>'],
    ['has no ranking of', '<BeachRoundRanking />'],
  ])('leaves a pool VIS %s empty, and the next one’s table its own', (_, none) => {
    const ranked = (name: string) => `<BeachRoundRanking Version="1"><BeachRoundRankingEntry Rank="1" TeamName="${name}" MatchesWon="2" MatchesLost="0"/></BeachRoundRanking>`;
    const { pools } = parseLive(ranked('X') + none + ranked('Z'), ['5', '6', '7']);
    expect(Object.entries(pools).map(([no, lines]) => [no, lines.map((l) => l.visName)])).toEqual([['5', ['X']], ['6', []], ['7', ['Z']]]);
  });
});

describe('parseLive, on a match’s own figures', () => {
  const HAMBURG = parseLive(readFileSync(new URL('./finished.fixture.xml', import.meta.url), 'utf8'));

  it('reads the final’s seeds, length and referees, and the number its statistics go by', () => {
    const final = HAMBURG.matches.find((m) => m.round === 'F1')!;
    expect(final.no).toBe('495298');
    expect(final.seeds).toEqual([1, 7]);
    expect(final.minutes).toBe(41);
    expect(final.referees).toEqual([
      { name: 'Vachutka Milan', federation: 'CZE' },
      { name: 'Markfeld Tobias', federation: 'GER' },
    ]);
  });

  it('has nothing where VIS says nothing, as in an answer without the fields', () => {
    const match = parseLive(FIXTURE).matches[0]!;
    expect([match.seeds, match.minutes, match.referees, match.report]).toEqual([[null, null], null, [], null]);
  });

  it('has FIVB’s report where VIS has a number for one, and not for none or a zero', () => {
    expect(one('NoDocumentReport="256692321"').report).toBe(256692321);
    expect(one('NoDocumentReport=""').report).toBeNull();
    expect(one('NoDocumentReport="0"').report).toBeNull();
    expect(reportUrl(256692321)).toBe('https://www.fivb.org/Vis2009/GetDocument.asmx?No=256692321');
    expect(liveRequest('7642')).toContain('NoDocumentReport');
  });

  /** One match, its round in `phase`, with `fields` besides. */
  const one = (fields: string, phase = 4) =>
    parseLive(
      `<Responses><BeachRounds><BeachRound No="1" Code="X" Name="X" Phase="${phase}" /></BeachRounds><BeachMatches><BeachMatch NoInTournament="1" NoRound="1" Status="15" ${fields} /></BeachMatches></Responses>`,
    ).matches[0]!;

  it('seeds a team by the draw the match is in: a qualifier has a place in both', () => {
    const places =
      'TeamAPositionInMainDraw="19" TeamAPositionInQualification="3" TeamBPositionInMainDraw="0" TeamBPositionInQualification="14"';
    expect(one(places, 3).seeds).toEqual([3, 14]);
    // And no seed 0, which is VIS's for a team without a place.
    expect(one(places, 4).seeds).toEqual([19, null]);
  });

  const TWO = 'PointsTeamASet1="21" PointsTeamBSet1="18" PointsTeamASet2="21" PointsTeamBSet2="15"';
  it.each([
    ['both sets', 'DurationSet1="1140" DurationSet2="1020" DurationSet3=""', 36],
    ['a set missing', 'DurationSet1="1140" DurationSet2=""', null],
    ['a set more than were played', 'DurationSet1="1140" DurationSet2="1020" DurationSet3="900"', null],
    ['none at all', '', null],
    ['play stopped for two hours', 'DurationSet1="8160" DurationSet2="1080"', 154],
    ['five hours', 'DurationSet1="9000" DurationSet2="9000"', 300],
    ['over five hours', 'DurationSet1="9000" DurationSet2="9001"', null],
    ['a set of a minute', 'DurationSet1="60" DurationSet2="1200"', 21],
    ['a set under a minute', 'DurationSet1="59" DurationSet2="1200"', null],
  ])('a match’s length, with %s', (_, lengths, minutes) => {
    expect(one(`${TWO} ${lengths}`).minutes).toBe(minutes);
  });

  it('gives a walkover no length, whatever VIS has', () => {
    expect(one('DurationSet1="0"').minutes).toBeNull();
    expect(one('').minutes).toBeNull();
  });
});

describe('matchName', () => {
  it('names a match by its teams, and a side nobody is on yet', () => {
    const final = parseLive(readFileSync(new URL('./finished.fixture.xml', import.meta.url), 'utf8')).matches.find((m) => m.round === 'F1')!;
    expect(matchName(final)).toBe('Mol, A./Sørum, C. v Łosiak/Bryl');
    expect(matchName({ a: null, b: final.b })).toBe('to be decided v Łosiak/Bryl');
  });
});

describe('stateOf, on every value BeachMatchStatus documents', () => {
  it('reads 1 and 2 as before the match', () => {
    expect(stateOf(1)).toEqual({ kind: 'scheduled' });
    expect(stateOf(2)).toEqual({ kind: 'ready' });
  });

  it('reads 3 to 11 as a set being played, or the pause after one', () => {
    expect(stateOf(3)).toEqual({ kind: 'live', set: 1, between: false });
    expect(stateOf(4)).toEqual({ kind: 'live', set: 1, between: true });
    expect(stateOf(5)).toEqual({ kind: 'live', set: 2, between: false });
    expect(stateOf(10)).toEqual({ kind: 'live', set: 4, between: true });
    expect(stateOf(11)).toEqual({ kind: 'live', set: 5, between: false });
  });

  it('reads 12 to 15 as over', () => {
    for (const s of [12, 13, 14, 15]) expect(stateOf(s), String(s)).toEqual({ kind: 'final' });
  });

  it('reads a value VIS does not document as nothing yet, not as a result', () => {
    expect(stateOf(0)).toEqual({ kind: 'scheduled' });
    expect(stateOf(16)).toEqual({ kind: 'scheduled' });
  });
});

describe('setsWon', () => {
  it('does not count the set being played', () => {
    expect(setsWon({ status: 7, sets: [[21, 18], [19, 21], [9, 4]] })).toEqual([1, 1]);
  });

  it('counts a set the moment it is over', () => {
    expect(setsWon({ status: 6, sets: [[21, 18], [21, 19]] })).toEqual([2, 0]);
  });
});

describe('stageOf', () => {
  it('puts qualification, pools and the knockout rounds on their own tabs', () => {
    expect(stageOf({ code: 'I', phase: 3 })).toBe('qualification');
    expect(stageOf({ code: 'PA', phase: 4 })).toBe('pools');
    expect(stageOf({ code: 'PH', phase: 4 })).toBe('pools');
    expect(stageOf({ code: 'R24', phase: 4 })).toBe('knockout');
    expect(stageOf({ code: 'F1', phase: 4 })).toBe('knockout');
  });
});

describe('currentDay', () => {
  const m = (date: string, status: number): LiveMatch => ({ n: 0, round: 'PA', date, time: null, court: null, a: null, b: null, sets: [], status, ...NOTHING_MORE });

  it('moves on once a day is over', () => {
    expect(currentDay([m('2026-12-09', 15), m('2026-12-10', 3), m('2026-12-11', 1)])).toBe('2026-12-10');
  });

  it('stays on the last day once everything is', () => {
    expect(currentDay([m('2026-12-12', 15), m('2026-12-13', 13)])).toBe('2026-12-13');
    expect(unfinished([m('2026-12-12', 15), m('2026-12-13', 13)])).toBe(false);
  });
});

describe('byClock', () => {
  const m = (n: number, time: string | null, court: string | null = '1'): LiveMatch => ({ n, round: 'PA', date: '2026-12-10', time, court, a: null, b: null, sets: [], status: 1, ...NOTHING_MORE });

  it('orders a day by its clock, and puts a match with no time yet after every one that has one', () => {
    const day = [m(1, null), m(2, '11:00'), m(3, '09:00'), m(4, null, null)].sort(byClock);
    expect(day.map((x) => x.n)).toEqual([3, 2, 1, 4]);
  });

  it('orders matches at one time by court, centre court last as VIS spells it', () => {
    expect([m(1, '10:00', 'CC'), m(2, '10:00', '3'), m(3, '10:00', '2')].sort(byClock).map((x) => x.court)).toEqual(['2', '3', 'CC']);
  });
});
