/**
 * What a match's card opens to: the two teams side by side, then each player,
 * then the referees.
 *
 * Chosen from a mockup of four. A sheet over the list hid the other matches
 * and was a second way of opening one beside the bracket's; the players behind
 * a switch of their own took two taps; and with the match's length and the
 * seeds in here they took one, for two numbers worth a glance without any. So
 * those two are on every card and the rest opens under it, all at once.
 *
 * Only for a match VIS has every player's figures for (lib/matchStats.ts). The
 * referees are in VIS for nearly every match, and are not worth a tap alone.
 */

import { shortNames, type LiveMatch, type LiveTeam } from '../lib/live';
import type { PlayerStats, TeamStats } from '../lib/matchStats';
import './MatchDetails.css';

const percent = (kills: number, attacks: number) => (attacks ? Math.round((100 * kills) / attacks) : 0);

/** What the teams are compared on, and whether fewer is better. */
const MEASURES: { name: string; of: (pair: [PlayerStats, PlayerStats]) => number; fewer?: true }[] = [
  { name: 'Kills', of: ([p, q]) => p.kills + q.kills },
  { name: 'Attack %', of: ([p, q]) => percent(p.kills + q.kills, p.attacks + q.attacks) },
  { name: 'Aces', of: ([p, q]) => p.aces + q.aces },
  { name: 'Blocks', of: ([p, q]) => p.blocks + q.blocks },
  { name: 'Digs', of: ([p, q]) => p.digs + q.digs },
  { name: 'Errors', of: ([p, q]) => p.errors + q.errors, fewer: true },
];

interface Props {
  match: LiveMatch & { a: LiveTeam; b: LiveTeam };
  stats: TeamStats;
  /** The side that won, whose players are in bold as its names are on the card. */
  won: 'a' | 'b' | null;
  id: string;
}

export function MatchDetails({ match, stats, won, id }: Props) {
  const names = { a: shortNames(match.a), b: shortNames(match.b) };
  return (
    <div className="match-details" id={id}>
      <div className="versus">
        <p className="pairs">
          <span className="a">{names.a.join('/')}</span>
          <span className="b">{names.b.join('/')}</span>
        </p>
        <ul>
          {MEASURES.map(({ name, of, fewer }) => {
            const a = of(stats.a);
            const b = of(stats.b);
            const top = Math.max(a, b) || 1;
            const better = a === b ? null : a > b !== Boolean(fewer) ? 'a' : 'b';
            const value = (side: 'a' | 'b', n: number) => <span className={better === side ? 'v better' : 'v'}>{n}</span>;
            const bar = (side: 'a' | 'b', n: number) => (
              <span className={`bar ${side}`} aria-hidden="true">
                <i style={{ width: `${(100 * n) / top}%` }} />
              </span>
            );
            return (
              <li key={name}>
                {value('a', a)}
                {bar('a', a)}
                <span className="k">{name}</span>
                {bar('b', b)}
                {value('b', b)}
              </li>
            );
          })}
        </ul>
      </div>

      <table>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Player</span>
            </th>
            <th scope="col">
              <abbr title="Points">Pts</abbr>
            </th>
            <th scope="col">Kills</th>
            <th scope="col">Aces</th>
            <th scope="col">
              <abbr title="Blocks">Blk</abbr>
            </th>
            <th scope="col">Digs</th>
            <th scope="col">
              <abbr title="Errors">Err</abbr>
            </th>
          </tr>
        </thead>
        {(['a', 'b'] as const).map((side) => (
          <tbody key={side} className={won === side ? 'won' : undefined}>
            {stats[side].map((p, i) => (
              <tr key={match[side].players[i]}>
                <th scope="row">{names[side][i]}</th>
                <td className="total">{p.points}</td>
                <td>
                  {p.kills}
                  <span className="of">/{p.attacks}</span>
                </td>
                <td>{p.aces}</td>
                <td>{p.blocks}</td>
                <td>{p.digs}</td>
                <td>{p.errors}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className="legend">Kills of attacks · Err: attack, serve and reception errors</p>

      {match.referees.length > 0 && (
        <p className="referees">
          <b>{match.referees.length > 1 ? 'Referees' : 'Referee'}</b>{' '}
          {/* Codes and not flags: the page knows the flags of the countries
              with a team in the draw, and a referee's is often another. */}
          {match.referees.map((r) => (r.federation ? `${r.name} (${r.federation})` : r.name)).join(', ')}
        </p>
      )}
    </div>
  );
}
