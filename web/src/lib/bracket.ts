/**
 * A knockout as a bracket: which match each winner goes on to, and where each
 * match sits so the lines between them run level.
 *
 * VIS names no match's next one: nothing among a `BeachMatch`'s documented
 * fields says where its winner plays. Two things say it instead.
 *
 * **Who went on.** A finished match's winner is the one of its two teams found
 * in the next round, and the side they are found on is the side the line goes
 * into. Read from the teams, not the sets, so a walkover with no points
 * traces like any other.
 *
 * **The numbering**, for a match not yet decided, between a round and one
 * half its size or the same size: the next round's first match takes the
 * first two winners, or the first one, in the order VIS numbers them. Counted
 * on 18 December 2026 over the 630 finished events since 2005 whose knockout
 * traces as one bracket, it names the right match for 7,739 of 7,746 links;
 * the seven others are in Daegu 2018 (women) and BPT Futures Bujumbura 2026.
 * Between rounds of other sizes — two matches into eight, six into four —
 * filling the open sides in the same order is wrong for 130 of 257 links, so
 * such a link waits for its match to finish.
 *
 * Anything that is not one bracket is null, and the page keeps its list: a
 * link not yet known; a team found twice in a round, or again after missing
 * one; and a loser who plays on. The BPT Elite16's round of 12 in 2025 sent
 * two of its losers to the quarterfinals — Łosiak/Bryl lost to Mol/Sørum in
 * Hamburg's and met them again in the final — so those draws are not
 * brackets, however the matches are laid out.
 *
 * Measured on the same day over the 488 finished events from 2022 on: 458
 * draw as a bracket once finished, and 388 from the moment their knockout is
 * drawn, before a match of it is played — every one of them among the 458.
 *
 * **Sides**, for the line a team still to come is waiting on. Of the 631
 * finished events since 2015 that trace as one bracket, counted on 18 December
 * 2026: where two matches meet in the next, the first by number sent its
 * winner to side A in 2,578 of 2,579; the third-place match was the two
 * semifinals' losers in all 631, and the first semifinal's on side A in 630.
 * The one exception to both is Daegu 2018 (women). A match that is a next
 * match's only way in from its round has no such rule — its winner took side
 * B in 1,500 of 2,419 — so its side waits until the other is filled.
 */

import { stageOf, stateOf, type LiveData, type LiveMatch, type LiveRound, type LiveTeam } from './live';

export type Side = 'a' | 'b';

export interface BracketCell {
  match: LiveMatch;
  /** The first row of the bracket this match's box is centred over, and how many rows. */
  start: number;
  span: number;
  /**
   * The side of the next match this one's winner takes, when it is that
   * match's only way in from this round: the box is then set level with that
   * side, so the line runs straight. Null where two matches meet in the next
   * one, or the side is not yet known.
   */
  into: Side | null;
}

export interface BracketColumn {
  round: LiveRound;
  /** Top to bottom. */
  cells: BracketCell[];
}

export interface BracketLink {
  /** Match numbers: the winner of `from` plays in `to`. */
  from: number;
  to: number;
  /** The side of `to` they take; null where both are still open. */
  side: Side | null;
}

export interface Bracket {
  columns: BracketColumn[];
  /** Rows the tallest column needs: one per match nothing feeds. */
  rows: number;
  links: BracketLink[];
  /**
   * The third-place match, drawn under the final, and the semifinals whose
   * losers play it, side A's first; null where the final is not two matches' meeting.
   */
  bronze: { round: LiveRound; match: LiveMatch; from: [number, number] | null } | null;
}

/** VIS's "Final 3rd Place", or a bronze medal match named as such. */
const isBronze = (r: LiveRound) => r.code === 'F3' || /3rd|bronze/i.test(r.name);

const keyOf = (t: LiveTeam | null) => (t ? [...t.players].sort((x, y) => x - y).join('-') : null);

export function bracketOf(data: LiveData): Bracket | null {
  const knockout = data.rounds.filter((r) => stageOf(r) === 'knockout');
  const matchesOf = (r: LiveRound) => data.matches.filter((m) => m.round === r.code).sort((x, y) => x.n - y.n);
  const columns = knockout
    .filter((r) => !isBronze(r))
    .map((round) => ({ round, matches: matchesOf(round) }))
    .filter((c) => c.matches.length > 0);
  if (columns.length < 2) return null;
  const thirds = knockout.filter(isBronze).flatMap((round) => matchesOf(round).map((match) => ({ round, match })));
  if (thirds.length > 1) return null;

  // Once a round, in rounds one after the other.
  const lastSeen = new Map<string, number>();
  for (const [i, c] of columns.entries()) {
    for (const m of c.matches) {
      for (const t of [m.a, m.b]) {
        const k = keyOf(t);
        if (!k) continue;
        const last = lastSeen.get(k);
        if (last !== undefined && last !== i - 1) return null;
        lastSeen.set(k, i);
      }
    }
  }

  const links = new Map<LiveMatch, { to: LiveMatch; side: Side | null }>();
  const feeders = new Map<LiveMatch, LiveMatch[]>();
  for (let i = 0; i + 1 < columns.length; i++) {
    const from = columns[i]!.matches;
    const next = columns[i + 1]!.matches;
    const numbered = from.length === next.length || from.length === 2 * next.length;
    for (const [j, m] of from.entries()) {
      const found: { to: LiveMatch; side: Side }[] = [];
      for (const k of [keyOf(m.a), keyOf(m.b)]) {
        if (!k) continue;
        for (const to of next) {
          if (keyOf(to.a) === k) found.push({ to, side: 'a' });
          if (keyOf(to.b) === k) found.push({ to, side: 'b' });
        }
      }
      let link: { to: LiveMatch; side: Side | null };
      if (found.length > 1) return null;
      if (found.length === 1) {
        if (stateOf(m.status).kind !== 'final') return null;
        link = found[0]!;
      } else if (numbered) {
        link = { to: next[from.length === next.length ? j : Math.floor(j / 2)]!, side: null };
      } else {
        return null;
      }
      links.set(m, link);
      feeders.set(link.to, [...(feeders.get(link.to) ?? []), m]);
    }

    // Each next match takes at most two, on sides not already held by a team
    // that came another way.
    const fedKeys = new Set(from.flatMap((m) => [keyOf(m.a), keyOf(m.b)]).filter((k): k is string => k !== null));
    for (const to of next) {
      const fs = feeders.get(to) ?? [];
      const free = (['a', 'b'] as const).filter((s) => {
        const k = keyOf(to[s]);
        return k === null || fedKeys.has(k);
      });
      if (fs.length > free.length) return null;
      const placed = fs.map((f) => links.get(f)!);
      const taken = new Set(placed.map((l) => l.side).filter((s): s is Side => s !== null));
      const open = free.filter((s) => !taken.has(s));
      const unsided = placed.filter((l) => l.side === null);
      // Two still to come share the two open sides in number order; one alone
      // takes the only side open, or neither while both are.
      if (unsided.length === 2) [unsided[0]!.side, unsided[1]!.side] = [open[0] ?? null, open[1] ?? null];
      else if (unsided.length === 1 && open.length === 1) unsided[0]!.side = open[0]!;
      fs.sort((x, y) => sideOrder(links.get(x)!.side) - sideOrder(links.get(y)!.side) || x.n - y.n);
    }
  }

  // Rows from the final back: a match nothing feeds takes a row of its own,
  // and every other one sits over the rows of the matches that feed it.
  const cells = new Map<LiveMatch, BracketCell>();
  let rows = 0;
  const place = (m: LiveMatch) => {
    const fs = feeders.get(m) ?? [];
    for (const f of fs) place(f);
    const link = links.get(m);
    const into = link && feeders.get(link.to)!.length === 1 ? link.side : null;
    if (fs.length === 0) {
      cells.set(m, { match: m, start: rows++, span: 1, into });
    } else {
      const first = cells.get(fs[0]!)!;
      const last = cells.get(fs[fs.length - 1]!)!;
      cells.set(m, { match: m, start: first.start, span: last.start + last.span - first.start, into });
    }
  };
  // From the last round's first match: a last round of more than one leaves
  // the others out, and the draw is not one bracket.
  place(columns[columns.length - 1]!.matches[0]!);
  if (columns.some((c) => c.matches.some((m) => !cells.has(m)))) return null;

  const semis = [...(feeders.get(columns[columns.length - 1]!.matches[0]!) ?? [])].sort((x, y) => x.n - y.n);
  const third = thirds[0];
  return {
    columns: columns.map((c) => ({ round: c.round, cells: c.matches.map((m) => cells.get(m)!).sort((x, y) => x.start - y.start) })),
    rows,
    links: [...links].map(([from, l]) => ({ from: from.n, to: l.to.n, side: l.side })),
    bronze: third ? { ...third, from: semis.length === 2 ? [semis[0]!.n, semis[1]!.n] : null } : null,
  };
}

const sideOrder = (s: Side | null) => (s === 'a' ? 0 : s === 'b' ? 1 : 2);
