/**
 * What the records page shows, decided apart from how it is drawn.
 *
 * The one rule with consequences lives here: **an unconfirmed record is not
 * shown.** `records.json` already carries such a row as a rank with nothing on
 * it — no name, no value — so the page could draw "2. —" and stay truthful.
 * It does not, because a blank line on a page of records reads as missing data
 * or as a bug, and the owner's call was to show only what has been checked.
 *
 * What the rule deliberately does *not* do is renumber. A height board that
 * reads 1, 2, x, 2, x in the file — a confirmed player joint second with two
 * unconfirmed ones at the same height — shows 1, 2, 5. Closing the gap to
 * 1, 2, 3 would call the fifth third, which the file does not say. A missing
 * number in the ranks is honest about there being something unpublished; a
 * renumbered board would not be.
 *
 * Every row on both height boards is confirmed today — they rank world
 * champions only, whose heights every reference carries — so none of this
 * shows on the live page. It is here for the day a new champion is crowned
 * before anyone has checked them.
 */

import type { Gender, RecordEvent, RecordKey, RecordRow, RecordsFile, Tier } from '../../../shared/schema';
import { RECORD_KEYS, TIER_BADGE } from '../../../shared/schema';
import { formatMedals } from './format';

/** A row the page draws: everything a published row has, never a withheld one. */
export type ShownRow = Exclude<RecordRow, { withheld: true }>;

export interface ShownBoard {
  key: RecordKey;
  rows: (ShownRow & { joint: boolean })[];
  /**
   * The "and 3 more at 5" count, or 0 where saying it would be misleading.
   *
   * `ties` in the file counts candidates sharing the *last row's* value. When
   * that last row is withheld, the value is one the page does not show, so "and
   * 2 more at —" has no honest rendering; it is dropped with the row.
   */
  ties: number;
}

/**
 * Every board the page draws for one draw, in the file's category order.
 *
 * A board whose every row is withheld has nothing to show and is left out
 * rather than drawn empty. It comes back on its own the day one of its heights
 * is confirmed.
 */
export function boardsFor(file: RecordsFile, gender: Gender): ShownBoard[] {
  const boards: ShownBoard[] = [];
  for (const key of RECORD_KEYS) {
    const board = file.categories[key]?.[gender];
    if (!board) continue;
    const last = board.rows[board.rows.length - 1];
    const rows = board.rows
      .filter((r): r is ShownRow => !('withheld' in r))
      .map((r) => ({
        ...r,
        // Joint against the whole board, not against the rows drawn: a
        // published 198 sharing second with a hidden 198 is joint second
        // whether or not the other is on the page. And the last row is joint
        // with every candidate `ties` says was cut at its value.
        joint: board.rows.filter((o) => o.rank === r.rank).length > 1 || (r === last && board.ties > 0),
      }));
    if (rows.length === 0) continue;
    boards.push({ key, rows, ties: last && 'withheld' in last ? 0 : board.ties });
  }
  return boards;
}

/**
 * The small line under a name: where, and when where the row knows.
 *
 * A reunion names the two seasons either side of the gap rather than the
 * pair's whole span, because the gap is the record — "split after 1995, back
 * in 2008" is the fact; 1995–2008 would read as twelve years together.
 */
export function rowDetail(key: RecordKey, row: ShownRow, countryName: (code: string) => string): string {
  const where = [...new Set(row.who.map((w) => countryName(w.federation)))].join(' & ');
  if (key === 'reunion' && row.gap) return `${where} · split after ${row.gap[0]}, back in ${row.gap[1]}`;
  if (row.first !== undefined && row.last !== undefined) return `${where} · ${row.first}–${row.last}`;
  return where;
}

/** The boards measured in centimetres, whose value carries its unit inline. */
export const IN_CM: ReadonlySet<RecordKey> = new Set(['tallest-champion', 'shortest-champion']);

/** Which of the three counts a finish belongs to, by its tournament's tier. */
export type EventKind = 'Olympics' | 'Worlds' | 'Tour';

/** The facts about a tournament a finish needs to be drawn; `IndexRow` carries them. */
export interface EventTournament {
  slug: string;
  name: string;
  season: number;
  tier: Tier;
  level: string | null;
  country: string | null;
}

/** One finish under a record, resolved for drawing. */
export interface ShownEvent {
  code: string;
  rank: number;
  kind: EventKind;
  /** The tournament, or null when the index has no page for the code. */
  tournament: EventTournament | null;
  /** "Olympics", "Worlds", or the tour event's level — the player card's badge. */
  badge: string | null;
}

const kindOf = (tier: Tier | null): EventKind =>
  tier === 'olympics' ? 'Olympics' : tier === 'world-champs' ? 'Worlds' : 'Tour';

/**
 * A row's `events`, resolved against the tournament index the page loads.
 *
 * A code the index does not know stays in the list as its code, unlinked,
 * rather than dropping out: the list is how a reader checks the number above
 * it, and one short would say the number is wrong. The ingest refuses a file
 * where that could happen (`recordEventsAstray`), so this is for an index and
 * a records file published a day apart.
 */
export function resolveEvents(
  events: readonly RecordEvent[],
  byCode: ReadonlyMap<string, EventTournament>,
): ShownEvent[] {
  return events.map(([code, rank]) => {
    const tournament = byCode.get(code) ?? null;
    return {
      code,
      rank,
      kind: kindOf(tournament?.tier ?? null),
      tournament,
      badge: tournament ? (TIER_BADGE[tournament.tier] ?? tournament.level) : null,
    };
  });
}

/**
 * Whether a board's list says where each finish placed.
 *
 * Not on the titles board, where every finish is a win: a column of "1st"
 * beside forty-five events is the board's own heading said forty-five times.
 */
export const showsFinish = (key: RecordKey): boolean => key !== 'pair-titles';

/**
 * The line above a list: what the number is made of, one phrase per kind.
 *
 * A medal tally ("🥇2 🥈1") on the boards whose finishes differ, a count on
 * the titles board, where they cannot. The kind is named only when there is
 * more than one: under "Most Olympic medals as a pair", "Olympics" says
 * nothing the heading did not.
 */
export function eventSummary(key: RecordKey, events: readonly ShownEvent[]): string[] {
  const kinds = (['Olympics', 'Worlds', 'Tour'] as const)
    .map((kind) => ({ kind, of: events.filter((e) => e.kind === kind) }))
    .filter(({ of }) => of.length > 0);
  return kinds.map(({ kind, of }) => {
    const figure = showsFinish(key)
      ? formatMedals({
          gold: of.filter((e) => e.rank === 1).length,
          silver: of.filter((e) => e.rank === 2).length,
          bronze: of.filter((e) => e.rank === 3).length,
        })
      : String(of.length);
    return kinds.length > 1 ? `${kind} ${figure}` : figure;
  });
}
