/**
 * One tournament's own page, at `/tournament/gstaad-2019-women/`.
 *
 * The same final classification the player card's panel shows, given an
 * address of its own. That is the whole difference and it is the point: the
 * panel is reachable only by opening a player first, so there was no way to
 * link anyone to a tournament, and nothing for a search engine to index. A
 * reader who wants "who won Gstaad in 2019" had to know a player who was
 * there.
 *
 * **Not a dialog.** It shares `bandsOf` with the panel so the grouping cannot
 * drift, and nothing else: a page has no close button, no focus trap and no
 * card underneath to return to, and forcing one component to be both would
 * mean a prop for every one of those differences.
 *
 * **The edition list is the second half.** Below the classification, every
 * other edition of the same event with its first four placements — the
 * "results by year" a recurring tournament gets on Wikipedia. It is what turns
 * a page about one week in 2019 into a page about Gstaad.
 *
 * Both halves are lists of placements and they are deliberately not the same
 * component: this one is the field of *this* edition, in full, grouped by a
 * shared rank; that one is four rows each from fifty other editions, and every
 * row is a link somewhere else.
 */

import { useMemo, useState, type ReactNode } from 'react';
import type { ClassificationFile, EntriesFile, EntryRoute, Gender, SeriesFile, Tier } from '../../../shared/schema';
import { ENTRY_ROUTE_NAME, entryRouteTitle, fieldPlayerSlice, playerProfileUrl, readEntry, TIER_BADGE } from '../../../shared/schema';
import { bandsOf } from '../lib/classification';
import { hasEntryPoints, nextEntrySort, openingSort, sortEntries, type EntrySortKey } from '../lib/entrySort';
import { useLive } from '../lib/useLive';
import { useStateFor } from '../lib/useStateFor';
import { LiveMatches, LiveMatchesWaiting } from './LiveMatches';
import { PairSep } from './PairSep';
import { placeOf, venueZone } from '../lib/venueTime';
import { nameCarriesSeason } from '../../../shared/slug';
import {
  countryName,
  flagEmoji,
  formatDateRange,
  formatFinish,
  medalFor,
  ordinal,
  plural,
} from '../lib/format';
import './TournamentPage.css';

export interface TournamentPageData {
  name: string;
  season: number;
  tier: Tier;
  level: string | null;
  gender: Gender | null;
  /** ISO-2 of the venue's country, null when VIS has none usable (§25). */
  country: string | null;
  start: Date | null;
  end: Date | null;
}

type PlayerHref = (id: number, slice: { country: string; gender: Gender }) => string | null;

/** A player's name as a link: where it goes, and what to do on the way. */
interface PlayerLinks {
  href: PlayerHref;
  onFollow: () => void;
}

interface Props {
  tournament: TournamentPageData;
  state:
    | { status: 'loading' }
    | { status: 'ready'; data: ClassificationFile }
    | { status: 'failed' };
  /** Federation code -> ISO-2, for the flags on each team row. */
  iso2Of: (federation: string) => string | null;
  /**
   * The address of a player's card on the slice they are published under, or
   * null when that slice's country is not one the site knows.
   */
  playerHref: PlayerHref;
  /** As a reader follows one of those addresses away from this page. */
  onFollowPlayer: () => void;
  /**
   * The index, filtered to this event's own season and draw — the page this
   * one actually sits in.
   */
  indexHref: string;
  /** The same event's other draw, when it has exactly one. */
  counterpart: { gender: Gender; href: string } | null;
  /**
   * Who has entered, for an event with no result yet. Null for a played one,
   * which shows its classification instead.
   */
  entries:
    | null
    | { status: 'loading' }
    | { status: 'ready'; data: EntriesFile }
    | { status: 'failed' };
  /**
   * The series this edition belongs to, each with its own editions. Usually
   * none; two for Gstaad 2007, which was also the World Championships.
   */
  series: SeriesFile[];
  /** Where an edition of the same series lives. */
  editionHref: (slug: string) => string;
  /** This edition's own code, so it can be marked rather than linked. */
  code: string;
  /**
   * VIS's number for an event being played, whose page then shows its matches
   * live (`useLive`); null for every other page.
   */
  liveNo?: string | null;
  /**
   * VIS's number for a finished event, whose matches are asked for once and
   * drawn as tabs beside its classification; null for an event VIS holds no
   * matches of (`FIRST_MATCH_SEASON`).
   */
  finishedNo?: string | null;
  /**
   * FIVB's photographs, as a strip between the heading and the results. Only
   * ever set by a build with tournament photos switched on (see
   * `TournamentPhotos`); absent, the page is exactly what it was.
   */
  photos?: ReactNode;
}

const GENDER_LABEL: Record<Gender, string> = { M: "Men's", W: "Women's" };

/**
 * The draw without the possessive, for the breadcrumb and the switch.
 *
 * "2008 Women's" is not a thing; "2008 Women" is the slice of the index this
 * page sits in, and it is what that page calls itself.
 */
const DRAW_LABEL: Record<Gender, string> = { M: 'Men', W: 'Women' };

/** The entry list's sortable columns, in the order the table draws them. */
const ENTRY_COLUMNS: { key: EntrySortKey; label: string; numeric: boolean }[] = [
  { key: 'team', label: 'Team', numeric: false },
  { key: 'fed', label: 'Fed.', numeric: false },
  { key: 'entry', label: 'Entry', numeric: true },
  { key: 'tech', label: 'Tech', numeric: true },
];

/**
 * Who has entered an event that has not produced a result.
 *
 * A table ordered by entry points, which is the order that decides who gets
 * in: FIVB freezes both figures at the registration deadline and admits teams
 * down the list, breaking ties on technical points. It reads as their own
 * entry list reads, and the earlier version — grouped alphabetically by
 * federation — hid the one thing the list is for.
 *
 * **Sortable, but always opened in that order.** The column headers re-sort
 * by team, country, entry or technical points, for a reader looking for
 * someone; "#" stays each team's place in FIVB's order whatever the sort, so a
 * list sorted by country still says who gets in. Chosen from a mockup over a
 * "Sort by" control above the table, and drawn as the "All players" table
 * draws its sortable headers. See `lib/entrySort.ts`.
 *
 * **The points are frozen, and the page says so.** A player's own card on this
 * site shows live points, so the same pair can show two different numbers a
 * few pixels apart; without the label that reads as a bug rather than as the
 * two different questions they answer.
 *
 * **Every name goes somewhere, and not all of them go here.** 432 of the 491
 * entrants across the published lists have a page on this site and open it;
 * the other 59 have no international result we count, and their name links out
 * to their FIVB profile instead.
 *
 * That second group is not a group of beginners, which is why they are not
 * left as plain text. Oguz Degirmenci has twenty-four team rows in VIS across
 * twenty tournaments; exactly one is in our set, and it is the event he is
 * entering. The other nineteen are fourteen Turkish National Tour meetings
 * between 2015 and 2026 plus two zonal tours — tiers excluded on purpose, so
 * the gap is a fact about this site's scope rather than about him. A plain
 * name would assert "nobody" over a ten-year career; FIVB's page is where that
 * career actually is.
 */
/**
 * An entry route's badge: the abbreviation, and its meaning on a hover or a tap.
 *
 * The owner's condition for abbreviations over words — most sites print the
 * letters and leave the reader to guess them. A `title` covers a mouse, with
 * a line on what the route means; a phone has no hover, so a tap opens the
 * badge where it is, to "CP · Confederation pick", and teaches the letters for
 * the rows below it. The name alone on a tap, by the owner's call: a sentence
 * wrapping inside a pill in a phone's team column reads badly. A screen reader
 * hears the full name either way.
 */
function RouteBadge({ route }: { route: EntryRoute }) {
  const [open, setOpen] = useState(false);
  const name = ENTRY_ROUTE_NAME[route];
  return (
    <button
      type="button"
      className={`route${open ? ' is-open' : ''}`}
      title={entryRouteTitle(route)}
      aria-label={name}
      aria-expanded={open}
      onClick={() => setOpen((was) => !was)}
    >
      {open ? `${route} · ${name}` : route}
    </button>
  );
}

/**
 * One entrant's name, as whichever kind of link it can be.
 *
 * A published player opens their card here; anyone else opens FIVB's page
 * for them in a new tab, marked the same way the player card marks its own
 * FIVB link. The arrow is the only thing distinguishing the two, and it is
 * doing real work: the reader is about to leave the site. Shared by the
 * entry list and the live matches above it, so a name is the same link in
 * both.
 */
function entrantName(
  file: EntriesFile,
  id: number,
  federation: string,
  links: PlayerLinks,
  label: string,
): ReactNode {
  const to = fieldPlayerSlice(file, id, federation);
  const href = to && links.href(id, to);
  if (href) {
    return (
      <a href={href} onClick={links.onFollow}>
        {label}
      </a>
    );
  }
  return (
    <a className="offsite" href={playerProfileUrl(id)} target="_blank" rel="noopener noreferrer">
      {label}
      {/* Joined to the last word, so a name that wraps never leaves its
          arrow alone on the next line. */}
      <span aria-hidden="true">{'\u00a0↗'}</span>
      {/* The arrow carries the meaning visually and nothing carries it
          otherwise, so a reader who cannot see it is told in words. */}
      <span className="sr-only"> — FIVB profile, opens in a new tab</span>
    </a>
  );
}

function EntryList({
  entries,
  iso2Of,
  links,
  inTab = false,
}: {
  entries: Exclude<Props['entries'], null>;
  iso2Of: (federation: string) => string | null;
  links: PlayerLinks;
  /** Under the live scores' "Entry list" tab, which names it already. */
  inTab?: boolean;
}) {
  // Per list: opening another tournament starts again in its opening order —
  // FIVB's once the list has points, by country until it does.
  const list = entries.status === 'ready' ? entries.data : null;
  const [sort, setSort] = useStateFor(list?.code ?? '', () => openingSort(list?.teams ?? []));

  if (entries.status === 'loading') return <p className="note">Loading the entry list…</p>;
  if (entries.status === 'failed')
    return <p className="note">Could not load this tournament&rsquo;s entry list.</p>;

  const { teams, withdrawn, players } = entries.data;

  const name = (id: number, federation: string) =>
    entrantName(entries.data, id, federation, links, players[id] ?? `Player ${id}`);

  const pair = (a: number, b: number, federation: string) => (
    <>
      {name(a, federation)}
      <PairSep />
      {name(b, federation)}
    </>
  );

  if (teams.length === 0 && !withdrawn?.length) {
    // The 2027 World Championships, a year out. Nothing is broken; nobody has
    // entered yet, and saying so beats an empty heading.
    return (
      <section aria-label="Entry list" className="entries">
        <h2>Entry list</h2>
        <p className="note">No teams have entered yet.</p>
      </section>
    );
  }

  // Without points there is no order that decides who gets in: no "#" to
  // show, and nothing in the two points columns to sort by.
  const ranked = hasEntryPoints(teams);

  return (
    <section aria-label="Entry list" className="entries">
      {!inTab && <h2>Entry list</h2>}
      {ranked ? (
        <p className="blurb">
          Entry points decide who gets in, and technical points break their ties: # is each
          team&rsquo;s place in that order, whichever column the list is sorted by. Both are
          FIVB&rsquo;s figures frozen at the registration deadline, so they sit behind the live
          points on a player&rsquo;s own page.
        </p>
      ) : (
        <p className="blurb">
          FIVB publishes entry and technical points at the registration deadline, and they decide
          who gets in. They are not out for this list yet, so it is shown by country.
        </p>
      )}

      {teams.length > 0 && (
        <table>
          <thead>
            <tr>
              {/* Not a sort of its own: it is FIVB's order, which is what the
                  entry column sorts by. */}
              {ranked && <th scope="col">#</th>}
              {ENTRY_COLUMNS.map((col) =>
                !ranked && col.numeric ? (
                  <th key={col.key} scope="col" className="num">
                    {col.label}
                  </th>
                ) : (
                  <th
                    key={col.key}
                    scope="col"
                    className={col.numeric ? 'num' : undefined}
                    aria-sort={sort.key === col.key ? (sort.desc ? 'descending' : 'ascending') : 'none'}
                  >
                    <button type="button" onClick={() => setSort((prev) => nextEntrySort(prev, col.key))}>
                      <span className="label">
                        {col.label}
                        <span className="arrow" aria-hidden="true">
                          {sort.key === col.key ? (sort.desc ? '▾' : '▴') : ''}
                        </span>
                      </span>
                    </button>
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {sortEntries(teams, sort, (id) => players[id] ?? `Player ${id}`).map(({ team, at }) => {
              const { a, b, federation, entry, tech, route } = readEntry(team);
              return (
                <tr key={`${a}-${b}`}>
                  {ranked && <td className="at">{at}</td>}
                  <td className="who">
                    {pair(a, b, federation)}
                    {/* Only the routes that are not "by ranking"; the
                        ordinary case is the whole rest of the table. */}
                    {route && <RouteBadge route={route} />}
                  </td>
                  <td className="fed">
                    <span aria-hidden="true">{flagEmoji(iso2Of(federation), federation)}</span>{' '}
                    {federation}
                  </td>
                  <td className="num">{entry ?? '—'}</td>
                  <td className="num">{tech ?? '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {withdrawn && withdrawn.length > 0 && (
        // A table, in the same shape as the entry list above it, rather than
        // the flex list this used to be. That list right-aligned the reason
        // with `margin-left: auto`, which reads as a column only while every
        // row fits on one line — at phone width the names wrap and the reason
        // is flung to the right edge of whichever line it landed on, orphaned
        // from the team it belongs to. Columns do what the alignment was
        // pretending to do, and they hold at any width.
        //
        // No `#` column: these teams have no position in the entry order, and
        // numbering them would invent one.
        <table className="gone">
          <caption>{plural(withdrawn.length, 'team')} withdrawn</caption>
          <thead className="sr-only">
            <tr>
              <th scope="col">Team</th>
              <th scope="col">Federation</th>
              <th scope="col">Reason</th>
            </tr>
          </thead>
          <tbody>
            {withdrawn.map((team) => {
              const { a, b, federation } = readEntry(team);
              const medical = team[5] === 'medical';
              const late = team[5] === 'late';
              return (
                <tr key={`${a}-${b}`}>
                  <td className="who">{pair(a, b, federation)}</td>
                  <td className="fed">
                    <span aria-hidden="true">{flagEmoji(iso2Of(federation), federation)}</span>{' '}
                    {federation}
                  </td>
                  <td className="why">
                    {/* "Medical certificate" is what FIVB calls it, and what
                        this said before; "Late" is what their page shows for
                        a late withdrawal. The column is the narrowest on the
                        page and the full phrases are the longest things that
                        could go in it, so the visible label is the short form
                        and the rest stays for anyone listening rather than
                        looking. */}
                    {medical ? 'Medical' : late ? 'Late' : 'Withdrawn'}
                    {medical && <span className="sr-only"> certificate</span>}
                    {late && <span className="sr-only"> withdrawal</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function TournamentPage({
  tournament,
  state,
  iso2Of,
  playerHref,
  onFollowPlayer,
  indexHref,
  counterpart,
  entries,
  series,
  editionHref,
  code,
  photos,
  liveNo = null,
  finishedNo = null,
}: Props) {
  const { name, season, tier, level, gender, country, start, end } = tournament;
  const finished = !liveNo && finishedNo !== null;
  const live = useLive(liveNo ?? finishedNo, finished);
  const venue = useMemo(() => {
    const zone = venueZone(country, name);
    return zone ? { zone, place: placeOf(name) } : null;
  }, [country, name]);
  const showLive = !finished && live.status === 'ready' && live.data.matches.length > 0;
  // A finished event's page draws its classification while VIS is asked, as
  // it always did, and puts the tabs over it once there are matches to show.
  const showFinished = finished && live.status === 'ready' && live.data.matches.length > 0;
  const asking = !finished && live.status === 'loading';
  const links: PlayerLinks = { href: playerHref, onFollow: onFollowPlayer };
  const bands = useMemo(
    () => (state.status === 'ready' ? bandsOf(state.data.teams) : []),
    [state],
  );

  /**
   * A player as the classification names them: a link to their page, or plain
   * text for one with no page — their slice held too few players to publish
   * one, and a link to an empty country helps nobody. Null for a player the
   * classification does not name, whom a match card then calls by VIS's name.
   */
  const classifiedName = (id: number, federation: string): ReactNode | null => {
    if (state.status !== 'ready') return null;
    const player = state.data.players[id];
    if (!player) return null;
    const to = fieldPlayerSlice(state.data, id, federation);
    const href = to && playerHref(id, to);
    return href ? (
      <a href={href} onClick={onFollowPlayer}>
        {player}
      </a>
    ) : (
      <span className="unlinked">{player}</span>
    );
  };

  const classification = (inTab: boolean) =>
    state.status === 'ready' && (
          <section aria-label="Final classification">
            {/* Named by the tab over it on a finished event's page; still a heading to a screen reader. */}
            <h2 className={inTab ? 'sr-only' : undefined}>Final classification</h2>
            <ol className="bands">
              {bands.map(([rank, teams]) => {
                const finish = formatFinish(rank);
                const medal = medalFor(rank);
                return (
                  <li key={rank} className={medal ? 'band podium' : 'band'}>
                    <p className="place">
                      {medal && (
                        <span className="medal" aria-hidden="true">
                          {medal}
                        </span>
                      )}
                      <span aria-hidden="true">{rank > 0 ? ordinal(rank) : finish.text}</span>
                      <span className="sr-only">{finish.label}</span>
                    </p>
                    <ul className="teams">
                      {teams.map(([, a, b, federation]) => {
                        const iso2 = iso2Of(federation);
                        return (
                          <li key={`${a}-${b}`} className="team">
                            <span className="fed">
                              <span aria-hidden="true">{flagEmoji(iso2, federation)}</span>{' '}
                              {federation}
                            </span>
                            <span className="pair">
                              {[a, b].map((id, at) => (
                                <span key={id}>
                                  {at === 1 && <PairSep />}
                                  {classifiedName(id, federation) ?? <span className="unlinked">{`Player ${id}`}</span>}
                                </span>
                              ))}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                );
              })}
            </ol>
          </section>
    );

  const badge = TIER_BADGE[tier] ?? level;
  const where = countryName(country);
  const when = formatDateRange(start, end);

  return (
    <main className="tournament-page">
      {/* The season and draw this event sits in: the one ancestor the bar
          above cannot name, since it is different on every page. The site
          itself was the first step here until the bar carried it on every
          page. */}
      <nav aria-label="Breadcrumb">
        <a href={indexHref}>
          {season} {DRAW_LABEL[gender ?? 'M']}
        </a>
      </nav>

      <header>
        {/* "Beijing 2008" is the event's whole name, so the season must not
            be printed beside it a second time. */}
        <h1>
          {name}
          {!nameCarriesSeason(name, season) && <span className="season"> {season}</span>}
        </h1>
        {counterpart && (
          /* Only when the same event ran both draws, which is 75.5% of the
             archive. The 369 single-draw events get no control rather than a
             dead half of one. */
          <div className="draws" role="group" aria-label="Draw">
            <span className="is-here" aria-current="page">
              {DRAW_LABEL[gender ?? 'M']}
            </span>
            <a href={counterpart.href}>{DRAW_LABEL[counterpart.gender]}</a>
          </div>
        )}
        <p className="facts">
          {where && (
            <span>
              <span aria-hidden="true">{flagEmoji(country)}</span> {where}
            </span>
          )}
          {when && <span>{when}</span>}
          {/* The switch above already names the draw, and more usefully. This
              stays for the 369 single-draw events, which have no switch. */}
          {gender && !counterpart && <span>{GENDER_LABEL[gender]}</span>}
          {badge && <span className="badge">{badge}</span>}
          {/* An unplayed event counts entries, not teams that played. */}
          {entries?.status === 'ready' && entries.data.teams.length > 0 && (
            <span>{plural(entries.data.teams.length, 'team')} entered</span>
          )}
          {!entries && state.status === 'ready' && (
            <span>{plural(state.data.teams.length, 'team')}</span>
          )}
        </p>
      </header>

      {photos}

      {showLive && (
        <LiveMatches
          live={live}
          iso2Of={iso2Of}
          venue={venue}
          entries={entries && <EntryList entries={entries} iso2Of={iso2Of} links={links} inTab />}
          nameOf={(id, federation) =>
            // Only a player the entry list names: the rest fall back to VIS's
            // own short name, unlinked, rather than to "Player 157546".
            entries?.status === 'ready' && entries.data.players[id]
              ? entrantName(entries.data, id, federation, links, entries.data.players[id])
              : null
          }
        />
      )}

      {asking && <LiveMatchesWaiting />}

      {entries && !showLive && !asking && <EntryList entries={entries} iso2Of={iso2Of} links={links} />}

      {!entries && state.status === 'loading' && (
        <p className="note">Loading the classification…</p>
      )}
      {!entries && state.status === 'failed' && (
        <p className="note">Could not load this tournament&rsquo;s classification.</p>
      )}
      {!entries && state.status === 'ready' && state.data.teams.length === 0 && (
        <p className="note">FIVB publishes no placements for this tournament.</p>
      )}

      {!entries &&
        state.status === 'ready' &&
        bands.length > 0 &&
        (showFinished && live.status === 'ready' ? (
          <LiveMatches
            live={live}
            iso2Of={iso2Of}
            venue={venue}
            // The venue's times: a record of when it was played, not a session to follow.
            reader={null}
            nameOf={classifiedName}
            finished={{ classification: classification(true) }}
          />
        ) : (
          classification(false)
        ))}

      {series.map((s) => (
        <section key={s.slug} className="editions" aria-label={`${s.name}: every edition`}>
          <h2>{s.name}, year by year</h2>
          <p className="blurb">{s.blurb}</p>
          <ol className="years">
            {s.editions.map((edition) => {
              // The edition being read is marked rather than linked: a link to
              // the page you are on is a dead control, and the row is what
              // gives the rest of the list its point of reference.
              const here = edition.code === code;
              return (
                <li key={edition.code} className={here ? 'edition is-here' : 'edition'}>
                  <p className="which">
                    {here ? (
                      <span className="year" aria-current="page">
                        {edition.season}
                      </span>
                    ) : (
                      <a className="year" href={editionHref(edition.slug)}>
                        {edition.season}
                      </a>
                    )}
                    <span className="draw">{GENDER_LABEL[edition.gender]}</span>
                  </p>
                  <ol className="top">
                    {edition.top.map(([rank, pair, federation], at) => (
                      <li key={`${rank}-${pair}-${at}`}>
                        <span className="rank" aria-hidden="true">
                          {medalFor(rank) ?? ordinal(rank)}
                        </span>
                        <span className="sr-only">{formatFinish(rank).label}</span>
                        <span className="who">{pair}</span>
                        <span className="fed">
                          <span aria-hidden="true">{flagEmoji(iso2Of(federation), federation)}</span>{' '}
                          {federation}
                        </span>
                      </li>
                    ))}
                    {edition.top.length === 0 && (
                      <li className="none">FIVB publishes no placements for this edition.</li>
                    )}
                  </ol>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </main>
  );
}
