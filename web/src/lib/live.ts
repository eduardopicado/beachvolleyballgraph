/**
 * Live scores for a tournament being played, read from VIS in the browser.
 *
 * Everything else the site shows is published once a day by the ingest. An
 * event being played changes by the minute, and its page showed only who had
 * entered until FIVB wrote the placements a day or more after the final. VIS
 * answers any origin (`Access-Control-Allow-Origin: *`), so the page can ask
 * it directly, with no server of ours in between — the way other score sites
 * do. This is the one place the site talks to FIVB at read time.
 *
 * One request per refresh, batched: the rounds, every match, and the ranking
 * of each pool, in a single `<Requests>`. Pool rankings need round numbers
 * the first answer gives, so the first load is two requests and every refresh
 * after it one; the matches are drawn from the first (lib/useLive.ts). On 10
 * December 2026 the whole answer for Itapema's women's draw, 64 matches and
 * eight pools, was 28 KB.
 *
 * Parsed by pattern rather than with `DOMParser`: VIS's answers are flat
 * elements with attributes and nothing else, and a parser that runs anywhere
 * is one the unit tests can run too.
 */

export const VIS_URL = 'https://www.fivb.org/Vis2009/XmlRequest.asmx';

/**
 * The first season VIS holds a match of, for a finished event's page, which
 * asks VIS for its matches once (lib/useLive.ts). Counted on 18 December 2026
 * over the 1,616 events the archive has a classification for: none of the 337
 * before 2005 has a match in VIS, 3 of the 60 in 2005 do, and all 1,219 from
 * 2006 on. An event before this asks nothing and keeps the page it had.
 */
export const FIRST_MATCH_SEASON = 2005;

/** A round as VIS has it: "Pool A", "Round of 24", "Round 1" of qualification. */
export interface LiveRound {
  no: string;
  code: string;
  name: string;
  /** VIS's phase: 3 is qualification, 4 the main draw. */
  phase: number;
}

export interface LiveTeam {
  players: [number, number];
  federation: string;
  /** VIS's own short name, "Carol /Rebecca": the fallback for a player we cannot name. */
  visName: string;
}

export interface LiveReferee {
  /** As VIS writes it, surname first. The names apart are in no list shorter than all 16,054 referees. */
  name: string;
  federation: string;
}

export interface LiveMatch {
  /** Match number within the tournament. */
  n: number;
  /** VIS's own number for the match, which its statistics are filed under (lib/matchStats.ts). */
  no: string;
  round: string;
  /** The venue's own calendar day and clock, as VIS gives them. */
  date: string | null;
  time: string | null;
  court: string | null;
  /** Null until the team is decided — a pool's second match, a knockout round. */
  a: LiveTeam | null;
  b: LiveTeam | null;
  /** Points per set played or being played, `[a, b]`. */
  sets: [number, number][];
  /** VIS's `BeachMatchStatus`, 1 to 15; see `stateOf`. */
  status: number;
  /** Each team's seed in the draw this match is part of; null where VIS has none. */
  seeds: [number | null, number | null];
  /** How long the match took, stops included, or null where VIS does not say or cannot be right; see `minutesOf`. */
  minutes: number | null;
  referees: LiveReferee[];
  /** VIS's number for FIVB's report on the match, where it has one; see `reportUrl`. */
  report: number | null;
}

/** One team's line in a pool's ranking. */
export interface PoolLine {
  /** VIS's rank in the pool, or null before it has one (VIS writes -1). */
  rank: number | null;
  visName: string;
  won: number;
  lost: number;
}

export interface LiveData {
  rounds: LiveRound[];
  matches: LiveMatch[];
  /** Pool rankings by round number; empty until asked for. */
  pools: Record<string, PoolLine[]>;
}

const MATCH_FIELDS = [
  'NoInTournament',
  'NoRound',
  'LocalDate',
  'LocalTime',
  'Court',
  'NoPlayerA1',
  'NoPlayerA2',
  'NoPlayerB1',
  'NoPlayerB2',
  'TeamAName',
  'TeamBName',
  'TeamAFederationCode',
  'TeamBFederationCode',
  'PointsTeamASet1',
  'PointsTeamBSet1',
  'PointsTeamASet2',
  'PointsTeamBSet2',
  'PointsTeamASet3',
  'PointsTeamBSet3',
  'Status',
  'No',
  'DurationSet1',
  'DurationSet2',
  'DurationSet3',
  'TeamAPositionInMainDraw',
  'TeamBPositionInMainDraw',
  'TeamAPositionInQualification',
  'TeamBPositionInQualification',
  'Referee1Name',
  'Referee1FederationCode',
  'Referee2Name',
  'Referee2FederationCode',
  'NoDocumentReport',
].join(' ');

/** `value` as it goes into a request's attribute. */
export const attr = (value: string) => value.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * The request for one refresh: rounds and matches, and the ranking of each
 * pool named in `poolRounds` — VIS round numbers, from a previous answer.
 */
export function liveRequest(tournament: string, poolRounds: readonly string[] = []): string {
  const t = attr(tournament);
  return (
    '<Requests>' +
    `<Request Type="GetBeachRoundList" Fields="No Code Name Phase"><Filter NoTournament="${t}"/></Request>` +
    `<Request Type="GetBeachMatchList" Fields="${MATCH_FIELDS}"><Filter NoTournament="${t}"/></Request>` +
    poolRounds
      .map((no) => `<Request Type="GetBeachRoundRanking" No="${attr(no)}" Fields="Rank TeamName MatchesWon MatchesLost"/>`)
      .join('') +
    '</Requests>'
  );
}

/**
 * Sent as a form, not in the address. VIS answers 404 to an address past
 * about 2,048 characters, and a World Championship's twelve pools make one of
 * 2,193 to 2,231: 20 draws, 2007 to 2025, whose pool tables never loaded, and
 * whose scores would have stopped refreshing while being played. Eight pools,
 * the most of any other event, came to 1,703 (1,528 events, 1 January 2027).
 * A form is also a request the browser sends without asking VIS first.
 */
export const livePost = (request: string): RequestInit => ({
  method: 'POST',
  body: new URLSearchParams({ Request: request }),
});

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITY[name.toLowerCase()] ?? whole;
  });
}

/** Every `<Tag a="1" …/>` in `xml`, as its attributes. */
export function elements(xml: string, tag: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  for (const m of xml.matchAll(new RegExp(`<${tag}\\s([^>]*?)/?>`, 'g'))) {
    const row: Record<string, string> = {};
    for (const a of m[1]!.matchAll(/(\w+)="([^"]*)"/g)) row[a[1]!] = decode(a[2]!);
    out.push(row);
  }
  return out;
}

/** VIS's whole numbers, which it writes as nothing when it has none. */
export const int = (v: string | undefined): number | null => {
  if (v === undefined || v.trim() === '') return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
};

function team(row: Record<string, string>, side: 'A' | 'B'): LiveTeam | null {
  const p1 = int(row[`NoPlayer${side}1`]);
  const p2 = int(row[`NoPlayer${side}2`]);
  // VIS writes 0, or nothing, for a team not decided yet.
  if (!p1 || !p2) return null;
  return { players: [p1, p2], federation: row[`Team${side}FederationCode`] ?? '', visName: row[`Team${side}Name`] ?? '' };
}

/** The shortest a set can have taken, and the longest a match can, in seconds: a minute and five hours. */
const SHORTEST_SET = 60;
const LONGEST_MATCH = 5 * 3600;

/**
 * A match's length in minutes, from its sets', by VIS's clock. That clock runs
 * on while play is stopped: the third set of Cruz/Brasher v Xue/Xia at Paris
 * 2024 is 80 minutes in VIS, and 13 of play in FIVB's own report of the match.
 *
 * Null unless every set played has a length, of a minute or more, and together
 * they come to five hours or less: 74,019 of the 74,623 matches played since
 * 2005. Of the rest, 377 have a set with no length, 215 are walkovers with no
 * set, and 5 have a set of under a minute.
 *
 * The other 7 are over five hours, where the longest stop that looks real
 * makes 249 minutes (St. Petersburg 2015, a second court stopped too). Five of
 * them are a length written ten times over: 150 and 184 minutes for 21-12
 * 21-17 (Xiamen 2026), with no other court stopped that day.
 * Counted on 1 January 2027.
 */
function minutesOf(row: Record<string, string>, played: number): number | null {
  const lengths = [1, 2, 3].map((i) => int(row[`DurationSet${i}`]) ?? 0).filter((s) => s > 0);
  const total = lengths.reduce((a, b) => a + b, 0);
  if (played === 0 || lengths.length !== played || Math.min(...lengths) < SHORTEST_SET || total > LONGEST_MATCH) return null;
  return Math.round(total / 60);
}

/**
 * One answer to `liveRequest`, parsed. The pool rankings come back in the
 * order they were asked for and carry no round number of their own, so
 * `poolRounds` must be the list the request was built with. A pool VIS will
 * not rank is answered in its place, with an `InternalServerError` or an empty
 * ranking, and has to be counted there or the next pool's table is filed
 * under it.
 */
export function parseLive(xml: string, poolRounds: readonly string[] = []): LiveData {
  const rounds = elements(xml, 'BeachRound').map((r) => ({
    no: r.No ?? '',
    code: r.Code ?? '',
    name: r.Name ?? r.Code ?? '',
    phase: int(r.Phase) ?? 0,
  }));
  const roundOf = new Map(rounds.map((r) => [r.no, r]));
  const matches = elements(xml, 'BeachMatch').map((m) => {
    const sets: [number, number][] = [];
    for (const i of [1, 2, 3]) {
      const a = int(m[`PointsTeamASet${i}`]) ?? 0;
      const b = int(m[`PointsTeamBSet${i}`]) ?? 0;
      if (a > 0 || b > 0) sets.push([a, b]);
    }
    const round = roundOf.get(m.NoRound ?? '');
    // A team that came through the qualification has a place in each draw.
    const draw = round?.phase === 3 ? 'Qualification' : 'MainDraw';
    const seed = (side: 'A' | 'B') => int(m[`Team${side}PositionIn${draw}`]) || null;
    return {
      n: int(m.NoInTournament) ?? 0,
      no: m.No ?? '',
      round: round?.code ?? '',
      date: m.LocalDate || null,
      time: m.LocalTime ? m.LocalTime.slice(0, 5) : null,
      court: m.Court || null,
      a: team(m, 'A'),
      b: team(m, 'B'),
      sets,
      status: int(m.Status) ?? 1,
      seeds: [seed('A'), seed('B')] as [number | null, number | null],
      minutes: minutesOf(m, sets.length),
      referees: [1, 2].flatMap((i) => {
        const name = m[`Referee${i}Name`]?.trim();
        return name ? [{ name, federation: m[`Referee${i}FederationCode`] ?? '' }] : [];
      }),
      report: int(m.NoDocumentReport) || null,
    };
  });
  const pools: Record<string, PoolLine[]> = {};
  const blocks = [...xml.matchAll(/<(BeachRoundRanking|InternalServerError)\b[^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/g)];
  blocks.forEach((block, i) => {
    const no = poolRounds[i];
    if (!no) return;
    pools[no] = elements(block[2] ?? '', 'BeachRoundRankingEntry').map((e) => {
      const rank = int(e.Rank);
      return { rank: rank !== null && rank > 0 ? rank : null, visName: e.TeamName ?? '', won: int(e.MatchesWon) ?? 0, lost: int(e.MatchesLost) ?? 0 };
    });
  });
  return { rounds, matches, pools };
}

/** VIS's short names for a pair, one a player. */
export function shortNames(t: LiveTeam): [string, string] {
  const [first, second] = t.visName.split('/').map((name) => name.trim());
  return [first || `Player ${t.players[0]}`, second || `Player ${t.players[1]}`];
}

/**
 * FIVB's own report on a match, a PDF: each set's playing time, which VIS's
 * lengths are not (`minutesOf`), and at the Olympics the weather and the
 * crowd. This address, and not the one it sends a browser on to, which is
 * signed and stops working after five minutes.
 */
export const reportUrl = (document: number) => `https://www.fivb.org/Vis2009/GetDocument.asmx?No=${document}`;

/** A match by its teams, "Thamela/Victoria v Nijeboer/Schoon", to tell one card's button from the next one's. */
export const matchName = (m: Pick<LiveMatch, 'a' | 'b'>) =>
  [m.a, m.b].map((t) => (t ? shortNames(t).join('/') : 'to be decided')).join(' v ');

/** Where a match stands, from VIS's `BeachMatchStatus` (documented 1 to 15). */
export type MatchState =
  | { kind: 'scheduled' }
  | { kind: 'ready' }
  /** `set` is the set being played, or just finished when `between`. */
  | { kind: 'live'; set: number; between: boolean }
  | { kind: 'final' };

/**
 * 1 Scheduled, 2 ReadyToStart, 3 InSet1, 4 Set1Finished … 11 InSet5, then 12
 * Finished, 13 OfficialResult, 14 Corrected, 15 Closed. An odd number from 3
 * to 11 is a set being played; an even one from 4 to 10 the pause after it.
 * Anything VIS adds outside that reads as scheduled, which shows nothing
 * rather than something wrong.
 */
export function stateOf(status: number): MatchState {
  if (status >= 12 && status <= 15) return { kind: 'final' };
  if (status >= 3 && status <= 11) return { kind: 'live', set: Math.floor((status - 1) / 2), between: status % 2 === 0 };
  if (status === 2) return { kind: 'ready' };
  return { kind: 'scheduled' };
}

/** A match's state in words, as its card prints it; nothing while it is only scheduled. */
export function stateLabel(state: MatchState): string {
  if (state.kind === 'final') return 'Final';
  if (state.kind === 'live') return state.between ? `Live · after set ${state.set}` : `Live · set ${state.set}`;
  if (state.kind === 'ready') return 'About to start';
  return '';
}

/** Sets won by each side, counting only sets that are over. */
export function setsWon(match: Pick<LiveMatch, 'sets' | 'status'>): [number, number] {
  const state = stateOf(match.status);
  const over = state.kind === 'live' && !state.between ? match.sets.slice(0, -1) : match.sets;
  let a = 0;
  let b = 0;
  for (const [x, y] of over) {
    if (x > y) a++;
    else if (y > x) b++;
  }
  return [a, b];
}

export type Stage = 'qualification' | 'pools' | 'knockout';

/** Which tab a round belongs on: VIS's phase 3 is qualification, and a pool is a main-draw round coded P and a letter. */
export function stageOf(round: Pick<LiveRound, 'code' | 'phase'>): Stage {
  if (round.phase === 3) return 'qualification';
  return /^P[A-Z]$/.test(round.code) ? 'pools' : 'knockout';
}

/**
 * The day the "Today" tab shows: the first with a match not yet over, or the
 * last day once every match is. VIS dates are the venue's, and the venue's
 * day of play stays the unit even where the page moves each match's clock to
 * the reader's (lib/venueTime.ts): the day still being played is the one a reader
 * opening the page means by today, wherever they are.
 */
export function currentDay(matches: readonly LiveMatch[]): string | null {
  const days = [...new Set(matches.map((m) => m.date).filter((d): d is string => d !== null))].sort();
  for (const day of days) {
    if (matches.some((m) => m.date === day && stateOf(m.status).kind !== 'final')) return day;
  }
  return days[days.length - 1] ?? null;
}

/** Whether anything is left to change, which is what keeps the page asking. */
export const unfinished = (matches: readonly LiveMatch[]) => matches.some((m) => stateOf(m.status).kind !== 'final');

/** Unknowns last: a match with no time yet is still to be scheduled, after every one that is. */
const lastIfNull = (x: string | null, y: string | null) =>
  x === y ? 0 : x === null ? 1 : y === null ? -1 : x < y ? -1 : 1;

/**
 * Day, then clock, then court, then match number. Compared as plain strings —
 * VIS's are fixed-width — and not with `localeCompare`, which sorts a
 * placeholder like "~" before digits and put every unscheduled match first.
 */
export const byClock = (a: LiveMatch, b: LiveMatch) =>
  lastIfNull(a.date, b.date) || lastIfNull(a.time, b.time) || lastIfNull(a.court, b.court) || a.n - b.n;
