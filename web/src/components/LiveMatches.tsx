/**
 * The matches of a tournament being played: a "Today" tab first, then its
 * stages — qualification, pools, knockout.
 *
 * Chosen from a mockup over either half alone. A schedule answers "what is on
 * now and next" and cannot show a pool table; stages answer "who is through"
 * and spread the matches being played across eight pools. Today first,
 * because that is what a reader opening the page during the event came for.
 *
 * **Times are the venue's.** VIS gives each match its local day and clock and
 * this site knows no venue's time zone, so the times are printed as VIS gives
 * them and the page says whose they are.
 *
 * Data from `useLive`; nothing here fetches.
 */

import { useState, type ReactNode } from 'react';
import {
  byClock,
  currentDay,
  setsWon,
  stageOf,
  stateOf,
  type LiveMatch,
  type LiveTeam,
  type PoolLine,
  type Stage,
} from '../lib/live';
import type { LiveState } from '../lib/useLive';
import { flagEmoji, plural } from '../lib/format';
import './LiveMatches.css';

interface Props {
  live: Extract<LiveState, { status: 'ready' }>;
  /** One player's name as the entry list draws it: a link to their page or to FIVB's. Null when the entry list cannot name them. */
  nameOf: (id: number, federation: string) => ReactNode | null;
  iso2Of: (federation: string) => string | null;
}

type Tab = 'today' | Stage;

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

const courtLabel = (court: string | null) => (court === null ? null : court === 'CC' ? 'Centre court' : `Court ${court}`);


export function LiveMatches({ live, nameOf, iso2Of }: Props) {
  const { data, updated, stale } = live;
  const today = currentDay(data.matches);
  const stageByRound = new Map(data.rounds.map((r) => [r.code, stageOf(r)] as const));
  const stages = (['qualification', 'pools', 'knockout'] as const).filter((s) =>
    data.matches.some((m) => stageByRound.get(m.round) === s),
  );
  const tabs: Tab[] = [...(today ? (['today'] as const) : []), ...stages];
  const [tab, setTab] = useState<Tab>(tabs[0] ?? 'knockout');

  const playing = data.matches.filter((m) => stateOf(m.status).kind === 'live').length;
  const roundName = new Map(data.rounds.map((r) => [r.code, r.name] as const));

  const team = (t: LiveTeam | null) => {
    if (!t) return <span className="tbd">To be decided</span>;
    const iso = iso2Of(t.federation);
    // VIS's own short name, halved, for a player the entry list cannot name.
    const short = t.visName.split('/');
    const name = (i: 0 | 1) => nameOf(t.players[i], t.federation) ?? <span>{short[i]?.trim() || `Player ${t.players[i]}`}</span>;
    return (
      <>
        {iso && (
          <span className="flag" aria-hidden="true">
            {flagEmoji(iso)}
          </span>
        )}
        {name(0)}
        <span className="sep"> / </span>
        {name(1)}
      </>
    );
  };

  const card = (m: LiveMatch, label: string) => {
    const state = stateOf(m.status);
    const [wonA, wonB] = setsWon(m);
    const final = state.kind === 'final';
    const status =
      state.kind === 'final'
        ? 'Final'
        : state.kind === 'live'
          ? state.between
            ? `Live · after set ${state.set}`
            : `Live · set ${state.set}`
          : state.kind === 'ready'
            ? 'About to start'
            : '';
    const side = (t: LiveTeam | null, me: 0 | 1) => {
      const won = final && (me === 0 ? wonA > wonB : wonB > wonA);
      return (
        <div className={`side${final ? (won ? ' won' : ' lost') : ''}`}>
          <span className="who">{team(t)}</span>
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
      <li key={m.n} className={`match${state.kind === 'live' ? ' is-live' : ''}`}>
        <p className="match-head">
          <span>{label}</span>
          {status && <span className={`state ${state.kind}`}>{status}</span>}
        </p>
        {side(m.a, 0)}
        {side(m.b, 1)}
      </li>
    );
  };

  const where = (m: LiveMatch, withDay: boolean) =>
    [withDay && m.date ? dayLabel(m.date) : null, m.time, courtLabel(m.court)].filter(Boolean).join(' · ');

  let body: ReactNode;
  if (tab === 'today' && today) {
    const list = data.matches.filter((m) => m.date === today).sort(byClock);
    const slots: [string, LiveMatch[]][] = [];
    for (const m of list) {
      const slot = m.time ?? 'Time to come';
      const lastSlot = slots[slots.length - 1];
      if (lastSlot && lastSlot[0] === slot) lastSlot[1].push(m);
      else slots.push([slot, [m]]);
    }
    body = slots.map(([slot, ms]) => (
      <section key={slot} className="slot" aria-label={slot}>
        <h3>{slot}</h3>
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
            <ol>{ms.map((m) => card(m, where(m, true)))}</ol>
          </section>
        );
      });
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
            <ol>{ms.map((m) => card(m, where(m, true)))}</ol>
          </section>
        );
      });
  }

  const time = updated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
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
          · {stale ? `could not refresh, showing ${time}` : `updated ${time}`} · scores from FIVB, times the venue&rsquo;s
        </span>
      </p>
      {tabs.length > 1 && (
        <div className="tabs" role="group" aria-label="Show">
          {tabs.map((t) => (
            <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>
              {t === 'today' && today ? (today === readerDay(new Date()) ? 'Today' : dayLabel(today)) : STAGE_LABEL[t as Stage]}
            </button>
          ))}
        </div>
      )}
      {body}
    </section>
  );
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
