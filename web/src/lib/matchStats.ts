/**
 * What each player did in a match — attacks, aces, blocks, digs, errors — from
 * VIS, for the card of a match that is over.
 *
 * A request of its own, not part of the one that carries the scores
 * (lib/live.ts). Its answer is the larger of the two, and it changes only when
 * a match ends, so it is asked for then rather than every minute; and nothing
 * that goes wrong with it can hold up a score.
 *
 * An event has them for nearly every match or for none: 193 of the 1,223
 * events with matches in VIS for nine matches in ten or more, 14 for some, the
 * rest for none. They are the Olympics since Tokyo, the World Championships
 * since 2017, and the Pro Tour's Elite and Challenge events since 2022; no
 * Futures. Counted on 1 January 2027. For an event with none VIS still sends a
 * row for every player of every match, with a zero in every field.
 */

import { attr, elements, int, type LiveMatch } from './live';

/** The first season with a match's statistics in VIS: in the 445 events before it, every row is zeros. */
export const FIRST_STATS_SEASON = 2017;

export interface PlayerStats {
  points: number;
  kills: number;
  attacks: number;
  aces: number;
  blocks: number;
  digs: number;
  attackErrors: number;
  serveErrors: number;
  receptionErrors: number;
}

export const errorsOf = (p: PlayerStats) => p.attackErrors + p.serveErrors + p.receptionErrors;

/** By VIS's match number, then by player. */
export type MatchStats = ReadonlyMap<string, ReadonlyMap<number, PlayerStats>>;

/** A match's four players, each team in the order its names are written. */
export type TeamStats = Record<'a' | 'b', [PlayerStats, PlayerStats]>;

const FIELDS =
  'NoItem ItemType NoMatch PointTotal ServePoint ServeFault SpikeTotal SpikePoint SpikeFault SpikeContinue BlockPoint ReceptionFault DigTotal';

export const statsRequest = (tournament: string) =>
  `<Requests><Request Type="GetBeachStatisticList" Fields="${FIELDS}"><Filter NoTournaments="${attr(tournament)}"/></Request></Requests>`;

/** VIS files a row for each team too, as item type 11, with nothing in it. */
const PLAYER = '30';

/** One answer to `statsRequest`. Throws on anything else, which VIS can send as a success. */
export function parseStats(xml: string): MatchStats {
  if (!/<VolleyStatistics\b/.test(xml) || !xml.trimEnd().endsWith('</Responses>')) throw new Error('Invalid VIS statistics response');
  const out = new Map<string, Map<number, PlayerStats>>();
  // VIS adds a player's attacks up from three: a point, an error, or the rally
  // went on. At the Olympics the third is filed with every attack in it, and
  // the sum counts the first two twice: 42 for Kristen Cruz in the Paris
  // quarterfinal FIVB's own report gives 25 in. It is so for every player of
  // the four draws, Tokyo and Paris, and of no other event, where an attack is
  // about as likely to end the rally as not.
  let twice = true;
  const rallyWentOn = new Map<PlayerStats, number>();
  for (const row of elements(xml, 'VolleyStatistic')) {
    const player = int(row.NoItem);
    if (row.ItemType !== PLAYER || !row.NoMatch || !player) continue;
    const of = (field: string) => int(row[field]) ?? 0;
    const match = out.get(row.NoMatch) ?? new Map<number, PlayerStats>();
    const stats: PlayerStats = {
      points: of('PointTotal'),
      kills: of('SpikePoint'),
      attacks: of('SpikeTotal'),
      aces: of('ServePoint'),
      blocks: of('BlockPoint'),
      digs: of('DigTotal'),
      attackErrors: of('SpikeFault'),
      serveErrors: of('ServeFault'),
      receptionErrors: of('ReceptionFault'),
    };
    match.set(player, stats);
    out.set(row.NoMatch, match);
    rallyWentOn.set(stats, of('SpikeContinue'));
    twice &&= of('SpikeContinue') >= stats.kills + stats.attackErrors;
  }
  if (twice) for (const [stats, attacks] of rallyWentOn) stats.attacks = attacks;
  return out;
}

/**
 * A match's statistics, or null where there is nothing to show: all four
 * players' rows, a kill by someone, and two thirds of the points played
 * accounted for. VIS's rows of zeros are a walkover, or a match nobody kept
 * them for. For 23 matches it has the start and no more, the least of them one
 * attack of a match that went to 78 points, and for one the serves alone.
 *
 * A point played is one a player scored or one an opponent gave away, so the
 * two come to about the score, and to four fifths of it in Tokyo, where VIS
 * has no errors in attack (73% at the least).
 */
export function statsOf(match: Pick<LiveMatch, 'no' | 'a' | 'b' | 'sets'>, stats: MatchStats): TeamStats | null {
  const rows = stats.get(match.no);
  if (!rows || !match.a || !match.b) return null;
  const [a1, a2, b1, b2] = [...match.a.players, ...match.b.players].map((id) => rows.get(id));
  if (!a1 || !a2 || !b1 || !b2 || a1.kills + a2.kills + b1.kills + b2.kills === 0) return null;
  const accounted = [a1, a2, b1, b2].reduce((sum, p) => sum + p.points + p.attackErrors + p.serveErrors, 0);
  const played = match.sets.reduce((sum, [a, b]) => sum + a + b, 0);
  if (3 * accounted < 2 * played) return null;
  return { a: [a1, a2], b: [b1, b2] };
}
