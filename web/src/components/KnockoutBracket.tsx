/**
 * The knockout as a bracket, in place of its list on a screen wide enough:
 * an iPad, either way up, and wider.
 *
 * Chosen from a mockup of Itapema 2026, women, over two others. The list, one
 * card under another, put the quarterfinals being played 1,855 px below the
 * tabs, past the sixteen matches already over. A bracket fitted to the screen,
 * a line a player, left room only for sets won. This one gives each team a
 * line, under FIVB's own short name for the pair, with every set's points as
 * the list has them: a pair on one line reads as a team at a glance. Too wide
 * for an iPad upright, it scrolls sideways, opening on the round being played
 * with the one before it beside it, and once the final is over, on the final.
 *
 * A match opens to its card beside it — the list's own card, its full names
 * linking to each player — and both teams' ways through the draw light up.
 * Escape, or a tap anywhere else, closes it.
 *
 * A side with no team yet says what it waits for, where the draw says: the
 * two teams who could come, once the match they come from has both, and its
 * round's winner before that — the semifinals' losers, for the third-place
 * match. Opening the box outlines the matches they come from. Chosen from a
 * second mockup over FIVB's match numbers ("Winner 33"): the line already
 * says where a winner goes, and the names say who.
 *
 * Which match goes on to which is `bracketOf`'s (lib/bracket.ts); a knockout
 * it cannot draw keeps the list, at any width.
 */

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { Bracket, BracketCell, Side } from '../lib/bracket';
import { setsWon, stateLabel, stateOf, type LiveMatch, type LiveRound, type LiveTeam } from '../lib/live';
import { flagEmoji } from '../lib/format';
import './KnockoutBracket.css';

interface Props {
  bracket: Bracket;
  iso2Of: (federation: string) => string | null;
  /** A match's card, as the list draws it, with what each side still to come waits for. */
  card: (m: LiveMatch, pending: Partial<Record<Side, string>>) => ReactNode;
  /** The line over a match's box: its time and court, as the list prints them. */
  caption: (m: LiveMatch) => ReactNode;
  /** The day a match is played, "Sat 12 Dec", as a column's heading names it. */
  dayOf: (m: LiveMatch) => string | null;
}

/**
 * The bronze match's name in the bracket. VIS names it "Final 3rd Place" —
 * 5,164 of its 5,166 F3 rounds, either case — and drawn under the final, that
 * read as a second final. The list keeps VIS's name: the owner asked for the
 * bracket only.
 */
const BRONZE = '3rd place';
/** The least, in px, between two boxes one above the other. */
const CLEAR = 8;

const keyOf = (t: LiveTeam | null) => (t ? [...t.players].sort((x, y) => x - y).join('-') : null);
const teamText = (t: LiveTeam) => t.visName.replace(/\s*\/\s*/g, '/') || t.federation;

/** A side's team to come: a match's winner, or for the third-place match, a semifinal's loser. */
interface Wait {
  from: LiveMatch;
  round: LiveRound;
  loser: boolean;
}

/** "Quarterfinals" to "Quarterfinal winner", "Round of 24" to "Round-of-24 winner". */
const roundOne = (w: Wait) =>
  `${w.round.name.replace(/finals$/i, 'final').replace(/^Round of (\d+)$/i, 'Round-of-$1')} ${w.loser ? 'loser' : 'winner'}`;
/** The match it comes from, once both its teams are known. */
const both = (w: Wait) => (w.from.a && w.from.b ? ([w.from.a, w.from.b] as const) : null);
const waitText = (w: Wait) => {
  const pair = both(w);
  return pair ? `${teamText(pair[0])} or ${teamText(pair[1])}` : roundOne(w);
};

/** FIVB's short name for the pair, free to break after its slash. */
const pairName = (t: LiveTeam) =>
  (t.visName || t.federation)
    .split('/')
    .map((s) => s.trim())
    .map((name, i) => (
      <Fragment key={i}>
        {i > 0 && (
          <>
            /<wbr />
          </>
        )}
        {name}
      </Fragment>
    ));

export function KnockoutBracket({ bracket, iso2Of, card, caption, dayOf }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  const [paths, setPaths] = useState<{ d: string; from: number; to: number }[]>([]);
  const [more, setMore] = useState({ left: false, right: false });
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  // Renamed for its heading, its card's and both their labels to a screen reader.
  const bronze = bracket.bronze && { ...bracket.bronze, round: { ...bracket.bronze.round, name: BRONZE } };
  const matches = [...bracket.columns.flatMap((c) => c.cells.map((x) => x.match)), ...(bracket.bronze ? [bracket.bronze.match] : [])];
  const opened = matches.find((m) => m.n === open) ?? null;
  const lit = opened ? [keyOf(opened.a), keyOf(opened.b)] : [null, null];

  const at = new Map(bracket.columns.flatMap((c) => c.cells.map((x) => [x.match.n, { match: x.match, round: c.round }] as const)));
  const waits = new Map<string, Wait>();
  const waiting = (to: number, side: Side, from: number, loser: boolean) => {
    const f = at.get(from);
    if (f) waits.set(`${to}${side}`, { from: f.match, round: f.round, loser });
  };
  for (const l of bracket.links) if (l.side) waiting(l.to, l.side, l.from, false);
  if (bracket.bronze?.from) {
    waiting(bracket.bronze.match.n, 'a', bracket.bronze.from[0], true);
    waiting(bracket.bronze.match.n, 'b', bracket.bronze.from[1], true);
  }
  const waitOf = (m: LiveMatch, side: Side) => (m[side] ? null : (waits.get(`${m.n}${side}`) ?? null));
  const sideText = (m: LiveMatch, side: Side) => {
    const t = m[side];
    const w = waitOf(m, side);
    return t ? teamText(t) : w ? waitText(w) : 'to be decided';
  };
  // The open match's teams to come: where from, outlined, and the lines they take into it.
  const sources = opened ? (['a', 'b'] as const).flatMap((s) => waitOf(opened, s)?.from.n ?? []) : [];

  // The lines, from where the boxes landed: a row's height is the name's and
  // the font's, and a long name wraps.
  useLayoutEffect(() => {
    const g = grid.current;
    if (!g) return;
    const fed = new Map<number, number>();
    for (const l of bracket.links) fed.set(l.to, (fed.get(l.to) ?? 0) + 1);
    const next = new Map(bracket.links.map((l) => [l.from, l.to]));
    const draw = () => {
      const box = (n: number) => g.querySelector<HTMLElement>(`.box[data-n="${n}"]`);
      // A row as tall as its tallest box needs, measured: a side waiting on two
      // teams names both, on two lines. On the Friday of Itapema's round of 24
      // that made a round-of-16 box 83 px tall here, in rows of 84, and a
      // runner's fonts have made a row 4 px taller than here.
      const tallest = Math.max(
        0,
        ...bracket.columns.flatMap((c) => c.cells.filter((x) => x.span === 1).map((x) => Math.ceil(box(x.match.n)?.getBoundingClientRect().height ?? 0))),
      );
      g.style.setProperty('--tallest', `${tallest}px`);
      g.style.setProperty('--apart', '0px');
      // A box that is the only way into its next match from its round moves
      // level with the side it goes into, measured rather than worked out
      // from the rows' set heights: a runner's fonts made a row 4 px taller
      // than here, and the line bent. Last round first, so a box moved by
      // the one it feeds is where it will stay.
      for (const c of [...bracket.columns].reverse().flatMap((col) => col.cells)) {
        const self = box(c.match.n);
        const stack = self?.parentElement;
        if (!self || !stack) continue;
        stack.style.translate = '';
        const to = next.get(c.match.n);
        const row = c.into && to !== undefined ? box(to)?.querySelector(`.row[data-side="${c.into}"]`) : null;
        if (!row) continue;
        const r = row.getBoundingClientRect();
        const b = self.getBoundingClientRect();
        stack.style.translate = `0 ${r.top + r.height / 2 - (b.top + b.height / 2)}px`;
      }
      // Two boxes one above the other can move towards each other, the upper
      // to its next match's second side and the lower to the first of its own:
      // by 22 px, where 15 were between them. Every row is then as much taller
      // as the closest two need; the moves are the same in a row of any height.
      let apart = 0;
      for (const c of bracket.columns) {
        for (const [i, lower] of c.cells.entries()) {
          const upper = c.cells[i - 1];
          const [above, below] = [upper && box(upper.match.n), box(lower.match.n)];
          if (!upper || !above || !below) continue;
          const between = below.getBoundingClientRect().top - above.getBoundingClientRect().bottom;
          const rows = lower.start + lower.span / 2 - (upper.start + upper.span / 2);
          apart = Math.max(apart, (CLEAR - between) / rows);
        }
      }
      g.style.setProperty('--apart', `${Math.ceil(apart)}px`);
      const at = g.getBoundingClientRect();
      const px = (v: number) => Math.round(v) + 0.5;
      const out: { d: string; from: number; to: number }[] = [];
      for (const l of bracket.links) {
        const from = box(l.from)?.getBoundingClientRect();
        const toBox = box(l.to);
        if (!from || !toBox) continue;
        const to = toBox.getBoundingClientRect();
        // Into the side it takes when it is the only way in; between the two otherwise.
        const row = fed.get(l.to) === 1 && l.side ? toBox.querySelector(`.row[data-side="${l.side}"]`)?.getBoundingClientRect() : null;
        const target = row ?? to;
        const x1 = from.right - at.left;
        const x2 = to.left - at.left;
        out.push({
          d: `M${px(x1)} ${px(from.top + from.height / 2 - at.top)}H${px((x1 + x2) / 2)}V${px(target.top + target.height / 2 - at.top)}H${px(x2)}`,
          from: l.from,
          to: l.to,
        });
      }
      setPaths(out);
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(g);
    return () => watch.disconnect();
  }, [bracket]);

  // Where it opens: the round being played, with the one before it; the end
  // once there is nothing left to play. Once, so a refresh does not move it.
  useLayoutEffect(() => {
    const s = scroller.current;
    if (!s) return;
    const at = bracket.columns.findIndex((c) => c.cells.some((x) => stateOf(x.match.status).kind !== 'final'));
    const col = s.querySelectorAll<HTMLElement>('.col')[Math.max(0, at - 1)];
    s.scrollLeft = at < 0 ? s.scrollWidth : (col?.offsetLeft ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Which way there is more to see, for the fade at that edge.
  useEffect(() => {
    const s = scroller.current;
    if (!s) return;
    const edges = () => setMore({ left: s.scrollLeft > 2, right: s.scrollLeft + s.clientWidth < s.scrollWidth - 2 });
    edges();
    s.addEventListener('scroll', edges, { passive: true });
    const watch = new ResizeObserver(edges);
    watch.observe(s);
    return () => {
      s.removeEventListener('scroll', edges);
      watch.disconnect();
    };
  }, []);

  // The open card beside its box, on whichever side has room, inside the
  // bracket's own height, and scrolled into view. A match's figures make it
  // taller than a bracket of four quarterfinals, which then grows by the
  // difference while it is open: what sticks out of a box that scrolls
  // sideways is cut off. Placed again if the card grows, as it does when the
  // figures come after it was opened; scrolled to only once.
  useLayoutEffect(() => {
    const p = pop.current;
    const g = grid.current;
    const s = scroller.current;
    if (!p || !g || !s || open === null) return;
    const box = g.querySelector<HTMLElement>(`.box[data-n="${open}"]`);
    const home = p.offsetParent as HTMLElement | null;
    if (!box || !home) return;
    const place = () => {
      const at = g.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      const h = home.getBoundingClientRect();
      const width = p.offsetWidth;
      const right = b.right - at.left + 10;
      let x = right + width <= g.scrollWidth ? right : b.left - at.left - 10 - width;
      if (x < 0) x = Math.max(0, Math.min(b.left - at.left, g.scrollWidth - width));
      const y = Math.max(0, Math.min(b.top - at.top - 6, g.offsetHeight - p.offsetHeight));
      p.style.left = `${x - (h.left - at.left)}px`;
      p.style.top = `${y - (h.top - at.top)}px`;
      const out = y + p.offsetHeight - g.offsetHeight;
      s.style.paddingBottom = out > 0 ? `${out + 8}px` : '';
      return [x, x + width] as const;
    };
    const [left, right] = place();
    if (left < s.scrollLeft) s.scrollLeft = left - 8;
    else if (right > s.scrollLeft + s.clientWidth) s.scrollLeft = right - s.clientWidth + 8;
    const watch = new ResizeObserver(() => void place());
    watch.observe(p);
    return () => {
      watch.disconnect();
      s.style.paddingBottom = '';
    };
  }, [open]);

  // A tap anywhere but a box or the card closes it.
  useEffect(() => {
    if (open === null) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('.bracket .box, .bracket .pop')) setOpen(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || open === null) return;
    grid.current?.querySelector<HTMLElement>(`.box[data-n="${open}"]`)?.focus();
    setOpen(null);
  };

  const row = (m: LiveMatch, side: Side, won: boolean | null) => {
    const t = m[side];
    if (!t) {
      const w = waitOf(m, side);
      const pair = w && both(w);
      if (!w) {
        return (
          <span className="row tbd" data-side={side}>
            <span className="who">To be decided</span>
          </span>
        );
      }
      return (
        <span className={`row from${pair ? ' two' : ''}`} data-side={side}>
          <span className="who">
            {pair ? (
              <>
                <span className="cand">{pairName(pair[0])}</span> <span className="or">or</span> <span className="cand">{pairName(pair[1])}</span>
              </>
            ) : (
              roundOne(w)
            )}
          </span>
        </span>
      );
    }
    const state = stateOf(m.status);
    const iso = iso2Of(t.federation);
    const k = keyOf(t);
    const hl = k === lit[0] ? ' hl-a' : k === lit[1] ? ' hl-b' : '';
    return (
      <span className={`row${won === null ? '' : won ? ' won' : ' lost'}${hl}`} data-side={side}>
        <span className="flag" aria-hidden="true">
          {iso ? flagEmoji(iso) : ''}
        </span>
        <span className="who">{pairName(t)}</span>
        <span className="pts">
          {m.sets.map(([a, b], i) => {
            const [mine, theirs] = side === 'a' ? [a, b] : [b, a];
            const now = state.kind === 'live' && !state.between && i === m.sets.length - 1;
            return (
              <span key={i} className={now ? 'now' : mine > theirs ? 'took' : undefined}>
                {mine}
              </span>
            );
          })}
        </span>
      </span>
    );
  };

  const box = (m: LiveMatch, round: LiveRound) => {
    const state = stateOf(m.status);
    const [a, b] = setsWon(m);
    const final = state.kind === 'final';
    const live = state.kind === 'live' || state.kind === 'ready';
    const label = [`${round.name}: ${sideText(m, 'a')} v ${sideText(m, 'b')}`, stateLabel(state)].filter(Boolean).join(', ');
    return (
      <button
        type="button"
        className={`box${state.kind === 'live' ? ' is-live' : ''}${sources.includes(m.n) ? ' is-source' : ''}`}
        data-n={m.n}
        aria-label={label}
        aria-expanded={open === m.n}
        aria-controls={open === m.n ? `bracket-card-${m.n}` : undefined}
        onClick={() => setOpen(open === m.n ? null : m.n)}
      >
        <span className={`cap${live ? ' is-live' : ''}`}>{live ? stateLabel(state) : caption(m)}</span>
        {row(m, 'a', final ? a > b : null)}
        {row(m, 'b', final ? b > a : null)}
      </button>
    );
  };

  // In the card, a side to come waiting on two known teams names their match.
  const pending = (m: LiveMatch) => {
    const out: Partial<Record<Side, string>> = {};
    for (const side of ['a', 'b'] as const) {
      const w = waitOf(m, side);
      const pair = w && both(w);
      if (w) out[side] = pair ? `${w.loser ? 'Loser' : 'Winner'} of ${teamText(pair[0])} v ${teamText(pair[1])}` : roundOne(w);
    }
    return out;
  };

  const opens = (m: LiveMatch, round: LiveRound) =>
    open === m.n && (
      <div className="pop" ref={pop} id={`bracket-card-${m.n}`} role="dialog" aria-label={`${round.name}: ${sideText(m, 'a')} v ${sideText(m, 'b')}`}>
        <p className="pop-h">{round.name}</p>
        <ol>{card(m, pending(m))}</ol>
      </div>
    );

  const cell = (c: BracketCell, round: LiveRound, last: boolean) => (
    <li
      key={c.match.n}
      className={`cell${open === c.match.n || (last && open === bracket.bronze?.match.n) ? ' is-open' : ''}`}
      style={{ '--start': c.start, '--span': c.span } as CSSProperties}
    >
      <div className="stack">
        {box(c.match, round)}
        {opens(c.match, round)}
        {last && bronze && (
          <div className="bronze">
            <h4>{bronze.round.name}</h4>
            {box(bronze.match, bronze.round)}
            {opens(bronze.match, bronze.round)}
          </div>
        )}
      </div>
    </li>
  );

  return (
    <div
      className={`bracket${bracket.bronze ? ' has-bronze' : ''}`}
      style={{ '--cols': bracket.columns.length, '--rows': bracket.rows } as CSSProperties}
      onKeyDown={onKeyDown}
    >
      <div className={`scroll${more.left ? ' more-left' : ''}${more.right ? ' more-right' : ''}`} ref={scroller}>
        <div className="grid" ref={grid}>
          <svg className="lines" aria-hidden="true">
            {paths.map((p, i) => (
              <path key={i} d={p.d} className={p.to === open && sources.includes(p.from) ? 'lit' : undefined} />
            ))}
          </svg>
          {bracket.columns.map((c, i) => {
            const last = i === bracket.columns.length - 1;
            const days = [...new Set(c.cells.map((x) => dayOf(x.match)).filter((d): d is string => d !== null))];
            return (
              <section key={c.round.code} className={`col${last ? ' last' : ''}`} aria-label={c.round.name}>
                <h3>
                  {c.round.name}
                  {days.length > 0 && <span className="alt">{days.join(' · ')}</span>}
                </h3>
                <ol className="cells">{c.cells.map((x) => cell(x, c.round, last))}</ol>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
