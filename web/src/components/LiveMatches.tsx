/**
 * The matches of a tournament being played: a "Today" tab first, then its
 * stages — qualification, pools, knockout.
 *
 * Chosen from a mockup over either half alone. A schedule answers "what is on
 * now and next" and cannot show a pool table; stages answer "who is through"
 * and spread the matches being played across eight pools. Today first,
 * because that is what a reader opening the page during the event came for.
 *
 * **Times are the reader's**, in bold, with the venue's beside them wherever
 * the two differ: "**07:00** 10:00 in Itapema". Chosen from a mockup over a
 * switch between the two, so a reader planning to watch from home and one
 * at the venue read the same line and neither has a control to find. VIS
 * gives only the venue's day and clock; its zone comes from the site's own
 * table (lib/venueTime.ts), and a venue that table cannot place keeps the
 * venue's times, as every venue did before, with the page saying whose they
 * are.
 *
 * The "Today" tab stays the venue's day of play — a session at the venue is
 * the thing being followed — and a match that falls on another day where the
 * reader is says which.
 *
 * **A finished event** shows the same matches under other rules
 * (`finished`). Its classification is the first tab and the one the page opens
 * on, so a reader who came for the placements sees what they always saw; the
 * stages follow it latest first, from the final back to the qualification.
 * Chosen from a mockup over the matches under the classification, which on a
 * phone started 2,011 px down Hamburg 2025's men's page, under 32 teams, with
 * nothing at the top saying they were there. No "Today": the event is a
 * record, not a session being followed, so its times are the venue's own.
 *
 * **A match's own figures.** Its length and the two seeds are on every card; a
 * card VIS has the players' statistics for, or FIVB's report, opens in place
 * (MatchDetails.tsx), several at a time if the reader likes.
 *
 * Matches from `useLive`. The statistics are asked for here (useMatchStats.ts):
 * nothing but these cards has a use for them.
 */

import { useMemo, useState, type ReactNode } from 'react';
import {
  byClock,
  currentDay,
  matchName,
  setsWon,
  shortNames,
  stageOf,
  stateLabel,
  stateOf,
  type LiveData,
  type LiveMatch,
  type LiveTeam,
  type PoolLine,
  type Stage,
} from '../lib/live';
import type { LiveState } from '../lib/useLive';
import { statsOf } from '../lib/matchStats';
import { useMatchStats } from '../lib/useMatchStats';
import { bracketOf } from '../lib/bracket';
import { useMediaQuery } from '../lib/useMediaQuery';
import { flagEmoji, plural } from '../lib/format';
import { offsetLabel, readerZone, toZone } from '../lib/venueTime';
import { KnockoutBracket } from './KnockoutBracket';
import { CouldNotLoad } from './CouldNotLoad';
import { MatchDetails } from './MatchDetails';
import { PairSep } from './PairSep';
import './LiveMatches.css';

interface Props {
  live: Extract<LiveState, { status: 'ready' }>;
  /** VIS's number for the tournament, to ask for its matches' statistics, or null where VIS has none. */
  statsNo: string | null;
  /** One player's name as the entry list draws it: a link to their page or to FIVB's. Null when the entry list cannot name them. */
  nameOf: (id: number, federation: string) => ReactNode | null;
  iso2Of: (federation: string) => string | null;
  /** The venue's zone and the place to name it by, or null when the site cannot place the venue. */
  venue: { zone: string; place: string } | null;
  /** The reader's zone; the browser's own unless a test fixes one. */
  reader?: string | null;
  /**
   * The entry list, drawn as the last tab. Once there are matches it is the
   * least of what the page has to show, and folded under them it closed every
   * tab; as a tab it is one choice among the rest.
   */
  entries?: ReactNode;
  /**
   * A finished event, whose classification is drawn as the first tab. Its
   * matches are all over, whatever VIS says: a match VIS never marked over is
   * shown without a state, never as live, and one with no team at all — a
   * slot of the draw nobody filled — is left out.
   */
  finished?: { classification: ReactNode };
}

type Tab = 'classification' | 'today' | Stage | 'entries';

const STAGE_LABEL: Record<Stage, string> = { qualification: 'Qualification', pools: 'Pools', knockout: 'Knockout' };

/** "Thu 10 Dec", from VIS's "2026-12-10" — a calendar day, so read in UTC. */
function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

/** The reader's own calendar day, `YYYY-MM-DD`. */
const readerDay = (now: Date) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

/**
 * Wide enough for the knockout as a bracket: an iPad mini upright is 744 px.
 * Narrower, five rounds would leave each one a phone's half-width, and the
 * list stays (components/KnockoutBracket.tsx).
 */
const WIDE = '(min-width: 720px)';

const courtLabel = (court: string | null) => (court === null ? null : court === 'CC' ? 'Centre court' : `Court ${court}`);

/**
 * The scores' place while VIS is asked for them: their heading and a line
 * saying so, in the page's first frame.
 *
 * Before this the page drew its entry list until VIS answered, then put the
 * matches above it and moved the list under a tab: everything under the
 * header changed at once. Recorded on an iPad switching Itapema 2026 from
 * women to men, the browser faded into the men's entry list, which held for
 * 0.6 s before the page jumped. Now the matches open under a heading that was
 * already there.
 *
 * Only the heading: no shapes standing in for matches, whose number and size
 * are unknown until VIS answers. If it fails, the page falls back to the entry
 * list, as it did before this existed.
 */
export function LiveMatchesWaiting() {
  return (
    <section className="live-matches" aria-label="Matches" aria-busy="true">
      <h2>Matches</h2>
      <p className="livebar">
        <span>Asking FIVB for the scores…</span>
      </p>
    </section>
  );
}


export function LiveMatches({ live, statsNo, nameOf, iso2Of, venue, reader = readerZone(), entries, finished }: Props) {
  const { updated, stale } = live;
  const isFinished = finished !== undefined;
  const data = useMemo(() => (isFinished ? asFinished(live.data) : live.data), [isFinished, live.data]);
  const bracket = useMemo(() => bracketOf(data), [data]);
  const wide = useMediaQuery(WIDE);
  const stats = useMatchStats(statsNo, data.matches);
  // By VIS's own number: the one within the tournament starts again for the
  // main draw, and a qualifier opened would open the match that shares its.
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (no: string) =>
    setOpen((was) => {
      const now = new Set(was);
      if (!now.delete(no)) now.add(no);
      return now;
    });
  // Both ends known, or the venue's own clock as VIS gives it.
  const zones = venue && reader ? { venue, reader } : null;

  /** A match's clock where the reader is, or null when it cannot be moved there. */
  const moved = (m: LiveMatch) => (zones && m.date && m.time ? toZone(m.date, m.time, zones.venue.zone, zones.reader) : null);

  /**
   * A match's time as the page prints it: the reader's in bold, then the
   * venue's when it reads differently, and the reader's day in front when
   * asked for or when it is not the venue's.
   */
  const clock = (m: LiveMatch, withDay: boolean): ReactNode => {
    if (!m.time) return withDay && m.date ? dayLabel(m.date) : null;
    const at = moved(m);
    if (!at) return withDay && m.date ? `${dayLabel(m.date)} · ${m.time}` : m.time;
    const otherDay = at.date !== m.date;
    return (
      <>
        {(withDay || otherDay) && `${dayLabel(at.date)} · `}
        <b className="t">{at.time}</b>
        {(otherDay || at.time !== m.time) && (
          <span className="alt">
            {m.time} in {zones!.venue.place}
          </span>
        )}
      </>
    );
  };

  const today = finished ? null : currentDay(data.matches);
  const stageByRound = new Map(data.rounds.map((r) => [r.code, stageOf(r)] as const));
  const stages = (['qualification', 'pools', 'knockout'] as const).filter((s) =>
    data.matches.some((m) => stageByRound.get(m.round) === s),
  );
  const tabs: Tab[] = finished
    ? ['classification', ...[...stages].reverse()]
    : [...(today ? (['today'] as const) : []), ...stages, ...(entries ? (['entries'] as const) : [])];
  const [tab, setTab] = useState<Tab>(tabs[0] ?? 'knockout');

  const playing = data.matches.filter((m) => stateOf(m.status).kind === 'live').length;
  const roundName = new Map(data.rounds.map((r) => [r.code, r.name] as const));

  const team = (t: LiveTeam | null) => {
    if (!t) return <span className="tbd">To be decided</span>;
    const iso = iso2Of(t.federation);
    // VIS's own short name, halved, for a player the entry list cannot name.
    const short = shortNames(t);
    const name = (i: 0 | 1) => nameOf(t.players[i], t.federation) ?? <span>{short[i]}</span>;
    return (
      <>
        {iso && (
          <span className="flag" aria-hidden="true">
            {flagEmoji(iso)}
          </span>
        )}
        {name(0)}
        <PairSep />
        {name(1)}
      </>
    );
  };

  /**
   * A match's card; `pending`, for a side with no team yet, what it waits for
   * (the bracket knows). `popped` for the bracket's: the tap that opened it was
   * for the match, so it comes with its figures and no button to open them.
   */
  const card = (m: LiveMatch, label: ReactNode, pending: Partial<Record<'a' | 'b', string>> = {}, popped = false) => {
    const state = stateOf(m.status);
    const [wonA, wonB] = setsWon(m);
    const final = state.kind === 'final';
    const status = stateLabel(state);
    const figures = final ? statsOf(m, stats) : null;
    const more = figures !== null || (final && m.a !== null && m.b !== null && m.report !== null);
    const expanded = more && (popped || open.has(m.no));
    const detailsId = `match-${m.no}-details`;
    const side = (t: LiveTeam | null, me: 0 | 1) => {
      const won = final && (me === 0 ? wonA > wonB : wonB > wonA);
      const waits = pending[me === 0 ? 'a' : 'b'];
      return (
        <div className={`side${final ? (won ? ' won' : ' lost') : ''}`}>
          <span className="who">
            {t && m.seeds[me] !== null && (
              <span className="seed" title="Seed">
                <span className="sr-only">Seed </span>
                {m.seeds[me]}
              </span>
            )}
            {!t && waits ? <span className="tbd">{waits}</span> : team(t)}
          </span>
          <span className="sets">
            {m.sets.map((s, i) => {
              const now = state.kind === 'live' && !state.between && i === m.sets.length - 1;
              const [mine, theirs] = me === 0 ? s : [s[1], s[0]];
              return (
                <span key={i} className={now ? 'now' : mine > theirs ? 'took' : undefined}>
                  {mine}
                </span>
              );
            })}
          </span>
        </div>
      );
    };
    return (
      <li key={m.n} className={`match${state.kind === 'live' ? ' is-live' : ''}${more && !popped ? ' opens' : ''}`}>
        <p className="match-head">
          <span>{label}</span>
          <span className="match-facts">
            {final && m.minutes !== null && <span className="length">{m.minutes} min</span>}
            {status && <span className={`state ${state.kind}`}>{status}</span>}
            {more && !popped && (
              <button
                type="button"
                className="more"
                aria-expanded={expanded}
                aria-controls={expanded ? detailsId : undefined}
                aria-label={`${figures ? 'Statistics' : 'Match report'}, ${matchName(m)}`}
                onClick={() => toggle(m.no)}
              >
                <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
                  <path d="M1.5 3.5 5 7l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            )}
          </span>
        </p>
        {side(m.a, 0)}
        {side(m.b, 1)}
        {expanded && m.a && m.b && (
          <MatchDetails
            match={{ ...m, a: m.a, b: m.b }}
            stats={figures}
            won={wonA > wonB ? 'a' : wonB > wonA ? 'b' : null}
            id={detailsId}
          />
        )}
      </li>
    );
  };

  const where = (m: LiveMatch) => {
    const when = clock(m, true);
    const court = courtLabel(m.court);
    return (
      <>
        {when}
        {when && court && ' · '}
        {court}
      </>
    );
  };

  let body: ReactNode;
  if (tab === 'classification') {
    body = null;
  } else if (tab === 'entries') {
    body = entries;
  } else if (tab === 'today' && today) {
    const list = data.matches.filter((m) => m.date === today).sort(byClock);
    const slots: [string, LiveMatch[]][] = [];
    for (const m of list) {
      const slot = m.time ?? 'Time to come';
      const lastSlot = slots[slots.length - 1];
      if (lastSlot && lastSlot[0] === slot) lastSlot[1].push(m);
      else slots.push([slot, [m]]);
    }
    body = slots.map(([slot, ms]) => (
      <section key={slot} className="slot" aria-label={moved(ms[0]!)?.time ?? slot}>
        <h3>{clock(ms[0]!, false) ?? slot}</h3>
        <ol>{ms.map((m) => card(m, [roundName.get(m.round), courtLabel(m.court)].filter(Boolean).join(' · ')))}</ol>
      </section>
    ));
  } else if (tab === 'pools') {
    body = data.rounds
      .filter((r) => stageOf(r) === 'pools')
      .map((r) => {
        const ms = data.matches.filter((m) => m.round === r.code).sort(byClock);
        return (
          <section key={r.code} className="pool" aria-label={r.name}>
            <h3>{r.name}</h3>
            <PoolTable lines={data.pools[r.no] ?? []} matches={ms} team={team} />
            <ol>{ms.map((m) => card(m, where(m)))}</ol>
          </section>
        );
      });
  } else if (tab === 'knockout' && bracket && wide) {
    body = (
      <KnockoutBracket
        bracket={bracket}
        iso2Of={iso2Of}
        card={(m, pending) => card(m, where(m), pending, true)}
        // The reader's clock alone: a box is 200 px wide, and the venue's
        // clock beside it pushed the court out of sight. The card has both.
        caption={(m) => {
          const when = moved(m)?.time ?? m.time;
          const court = courtLabel(m.court);
          return (
            <>
              {when && <b className="t">{when}</b>}
              {when && court && ' · '}
              {court}
            </>
          );
        }}
        dayOf={(m) => (m.date ? dayLabel(moved(m)?.date ?? m.date) : null)}
      />
    );
  } else {
    const stage: Stage = tab === 'today' ? 'knockout' : tab;
    body = data.rounds
      .filter((r) => stageOf(r) === stage)
      .map((r) => {
        const ms = data.matches.filter((m) => m.round === r.code).sort(byClock);
        if (ms.length === 0) return null;
        return (
          <section key={r.code} className="slot" aria-label={r.name}>
            <h3>{r.name}</h3>
            <ol>{ms.map((m) => card(m, where(m)))}</ol>
          </section>
        );
      });
  }

  if (tab === 'pools' && live.poolRetry) {
    body = (
      <>
        <CouldNotLoad
          className="note"
          what="pool standings"
          onRetry={live.poolRetry.retry}
          pending={live.poolRetry.pending}
        />
        {body}
      </>
    );
  }

  const time = updated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  // Whose times these are. The offset is the reader's as of the last
  // refresh, which is what their own clock shows; a match across a change of
  // clocks is still converted at its own moment.
  const whose = zones
    ? data.matches.some((m) => {
        const at = moved(m);
        return at !== null && (at.time !== m.time || at.date !== m.date);
      })
      ? `times in your zone (${offsetLabel(updated.getTime(), zones.reader)})`
      : `times in ${zones.venue.place}, the same as yours`
    : 'times the venue’s';

  const tabRow = tabs.length > 1 && (
    <div className="tabs" role="group" aria-label="Show">
      {tabs.map((t) => (
        <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>
          {t === 'classification'
            ? 'Final classification'
            : t === 'entries'
              ? 'Entry list'
              : t === 'today' && today
                ? today === readerDay(new Date())
                  ? 'Today'
                  : dayLabel(today)
                : STAGE_LABEL[t as Stage]}
        </button>
      ))}
    </div>
  );

  if (finished) {
    return (
      <section className="live-matches results" aria-label="Results">
        {tabRow}
        {tab === 'classification' ? (
          finished.classification
        ) : (
          <>
            <h2 className="sr-only">Matches</h2>
            <p className="livebar">
              <span>
                {plural(data.matches.length, 'match', 'matches')} · scores from FIVB ·{' '}
                {venue ? `times in ${venue.place}` : 'times the venue’s'}
              </span>
            </p>
            {body}
          </>
        )}
      </section>
    );
  }

  return (
    <section className="live-matches" aria-label="Matches">
      <h2>Matches</h2>
      <p className={`livebar${playing > 0 ? ' is-live' : ''}`}>
        {playing > 0 && <span className="dot" aria-hidden="true" />}
        <span>
          {playing > 0 ? (
            <>
              <b>Live</b> · {plural(playing, 'match', 'matches')} being played
            </>
          ) : data.matches.length > 0 && data.matches.every((m) => stateOf(m.status).kind === 'final') ? (
            <>Every match played; FIVB publishes the placements after the final.</>
          ) : (
            <>Being played</>
          )}{' '}
          · {stale ? `could not refresh, showing ${time}` : `updated ${time}`} · scores from FIVB, {whose}
        </span>
      </p>
      {tabRow}
      {body}
    </section>
  );
}

/**
 * A finished event's matches as its page shows them: all over. A match VIS
 * never marked over reads as not started rather than live: VIS still has
 * three matches of the 2015 men's World Championships at status 5, which the
 * page would have called "Live · set 2". One with neither team is an unfilled
 * slot of the draw, and goes.
 */
function asFinished(data: LiveData): LiveData {
  return {
    ...data,
    matches: data.matches
      .filter((m) => m.a || m.b)
      .map((m) => (stateOf(m.status).kind === 'final' ? m : { ...m, status: 1 })),
  };
}

/**
 * A pool's table: VIS's own ranking, its teams named through the pool's
 * matches, which carry player numbers where the ranking carries only a name.
 */
function PoolTable({
  lines,
  matches,
  team,
}: {
  lines: PoolLine[];
  matches: LiveMatch[];
  team: (t: LiveTeam | null) => ReactNode;
}) {
  if (lines.length === 0) return null;
  const byName = new Map<string, LiveTeam>();
  for (const m of matches) for (const t of [m.a, m.b]) if (t) byName.set(t.visName, t);
  // VIS's rank where it has given one, then by results: a pool not yet played
  // reads in VIS's own order, which is its seeding.
  const sorted = lines
    .map((l, i) => ({ ...l, i }))
    .sort((x, y) => (x.rank ?? 99) - (y.rank ?? 99) || y.won - x.won || x.lost - y.lost || x.i - y.i);
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">#</th>
          <th scope="col">Team</th>
          <th scope="col" className="num">
            W
          </th>
          <th scope="col" className="num">
            L
          </th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((l, i) => {
          const t = byName.get(l.visName);
          return (
            <tr key={l.visName}>
              <td className="num">{l.rank ?? i + 1}</td>
              <td className="who">{t ? team(t) : l.visName}</td>
              <td className="num">{l.won}</td>
              <td className="num">{l.lost}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
