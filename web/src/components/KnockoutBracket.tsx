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
  /** A match's card, as the list draws it. */
  card: (m: LiveMatch) => ReactNode;
  /** The line over a match's box: its time and court, as the list prints them. */
  caption: (m: LiveMatch) => ReactNode;
  /** The day a match is played, "Sat 12 Dec", as a column's heading names it. */
  dayOf: (m: LiveMatch) => string | null;
}

const keyOf = (t: LiveTeam | null) => (t ? [...t.players].sort((x, y) => x - y).join('-') : null);
const teamText = (t: LiveTeam | null) => (t ? t.visName.replace(/\s*\/\s*/g, '/') || t.federation : 'to be decided');

export function KnockoutBracket({ bracket, iso2Of, card, caption, dayOf }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  const [paths, setPaths] = useState<string[]>([]);
  const [more, setMore] = useState({ left: false, right: false });
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  const matches = [...bracket.columns.flatMap((c) => c.cells.map((x) => x.match)), ...(bracket.bronze ? [bracket.bronze.match] : [])];
  const opened = matches.find((m) => m.n === open) ?? null;
  const lit = opened ? [keyOf(opened.a), keyOf(opened.b)] : [null, null];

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
      const at = g.getBoundingClientRect();
      const px = (v: number) => Math.round(v) + 0.5;
      const out: string[] = [];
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
        out.push(
          `M${px(x1)} ${px(from.top + from.height / 2 - at.top)}H${px((x1 + x2) / 2)}V${px(target.top + target.height / 2 - at.top)}H${px(x2)}`,
        );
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
  // bracket's own height, and scrolled into view.
  useLayoutEffect(() => {
    const p = pop.current;
    const g = grid.current;
    const s = scroller.current;
    if (!p || !g || !s || open === null) return;
    const box = g.querySelector<HTMLElement>(`.box[data-n="${open}"]`);
    const home = p.offsetParent as HTMLElement | null;
    if (!box || !home) return;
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
    if (x < s.scrollLeft) s.scrollLeft = x - 8;
    else if (x + width > s.scrollLeft + s.clientWidth) s.scrollLeft = x + width - s.clientWidth + 8;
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
      return (
        <span className="row tbd" data-side={side}>
          <span className="who">To be decided</span>
        </span>
      );
    }
    const state = stateOf(m.status);
    const iso = iso2Of(t.federation);
    const names = (t.visName || t.federation).split('/').map((s) => s.trim());
    const k = keyOf(t);
    const hl = k === lit[0] ? ' hl-a' : k === lit[1] ? ' hl-b' : '';
    return (
      <span className={`row${won === null ? '' : won ? ' won' : ' lost'}${hl}`} data-side={side}>
        <span className="flag" aria-hidden="true">
          {iso ? flagEmoji(iso) : ''}
        </span>
        <span className="who">
          {names.map((name, i) => (
            <Fragment key={i}>
              {i > 0 && (
                <>
                  /<wbr />
                </>
              )}
              {name}
            </Fragment>
          ))}
        </span>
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
    const label = [`${round.name}: ${teamText(m.a)} v ${teamText(m.b)}`, stateLabel(state)].filter(Boolean).join(', ');
    return (
      <button
        type="button"
        className={`box${state.kind === 'live' ? ' is-live' : ''}`}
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

  const opens = (m: LiveMatch, round: LiveRound) =>
    open === m.n && (
      <div className="pop" ref={pop} id={`bracket-card-${m.n}`} role="dialog" aria-label={`${round.name}: ${teamText(m.a)} v ${teamText(m.b)}`}>
        <p className="pop-h">{round.name}</p>
        <ol>{card(m)}</ol>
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
        {last && bracket.bronze && (
          <div className="bronze">
            <h4>{bracket.bronze.round.name}</h4>
            {box(bracket.bronze.match, bracket.bronze.round)}
            {opens(bracket.bronze.match, bracket.bronze.round)}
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
            {paths.map((d, i) => (
              <path key={i} d={d} />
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
