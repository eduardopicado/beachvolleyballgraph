/**
 * The records page, at `/records/`.
 *
 * `records.json` had been published for a while with nothing on the site
 * reading it; the start-here strip showed six of its boards and had nowhere
 * to send a reader who wanted the rest. This is the rest.
 *
 * **One draw at a time**, like the tournament index, and chosen over the two
 * draws side by side from a mockup: the same Men / Women switch the rest of
 * the site uses, and a page half the length. The boards are split by gender in
 * the file for a reason of their own — a combined board turned out all-men in
 * five of six categories — so there is no single list to show either way.
 *
 * **Every name is a link** to that player's slice with them selected, the one
 * address that opens a named person. A full navigation rather than anything
 * clever: this page mounts its own root (see main.tsx), so there is no graph
 * here to select into.
 *
 * What is and is not shown is decided in `lib/records.ts`, including the rule
 * that an unconfirmed height never appears.
 *
 * **A number that counts finishes opens to show them**, under its row and
 * inside its board — chosen from a mockup over a sheet on top of the page. The
 * four pair decorations carry their events in the file; the number becomes the
 * button, because the number is what a reader doubts ("they have 2 medals!").
 * The list costs the page its length rather than another layer to dismiss.
 */

import { useState } from 'react';
import type { Gender, ManifestCountry, RecordKey, RecordsFile } from '../../../shared/schema';
import { GENDER_LABEL, GENDERS, RECORD_LABEL, RECORD_TITLE } from '../../../shared/schema';
import { playerPath, tournamentPath } from '../../../shared/slug';
import { flagEmoji, formatFinish, medalFor } from '../lib/format';
import {
  boardsFor,
  eventSummary,
  IN_CM,
  resolveEvents,
  rowDetail,
  showsFinish,
  type EventTournament,
  type ShownRow,
} from '../lib/records';
import type { Load } from '../lib/load';
import { CouldNotLoad } from './CouldNotLoad';
import './Records.css';

interface Props {
  file: RecordsFile;
  countries: readonly ManifestCountry[];
  gender: Gender;
  onGender: (gender: Gender) => void;
  base: string;
  seasons: { from: number };
  /**
   * The tournament index, by code, for naming and linking a record's events.
   * Loaded after the boards, so a number can be opened before it arrives.
   */
  tournaments: Load<ReadonlyMap<string, EventTournament>>;
}

/** A list this long gets a second way to close it, at its foot, where the reader has scrolled to. */
const HIDE_AT_FOOT = 8;

export function Records({ file, countries, gender, onGender, base, seasons, tournaments }: Props) {
  const nameOf = (code: string) => countries.find((c) => c.code === code)?.name ?? code;
  const boards = boardsFor(file, gender);
  // Open rows, by draw, board and pair, so switching draws does not carry a
  // row open into a board where it means someone else. 'closing' keeps a list
  // mounted while it folds away; see Records.css.
  const [shown, setShown] = useState<ReadonlyMap<string, 'open' | 'closing'>>(new Map());
  const toggle = (id: string) =>
    setShown((was) => {
      const next = new Map(was);
      if (was.get(id) === 'open') {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) next.delete(id);
        else next.set(id, 'closing');
      } else next.set(id, 'open');
      return next;
    });
  const folded = (id: string) =>
    setShown((was) => {
      if (was.get(id) !== 'closing') return was;
      const next = new Map(was);
      next.delete(id);
      return next;
    });

  return (
    <main className="records-page">
      <header>
        <h1>Records</h1>
        <p className="blurb">
          {/* No season range: the manifest's runs to the newest season FIVB has
              published anything into, which is next year's Worlds — a range
              that would claim records from a season nobody has played. */}
          The archive’s extremes across every FIVB international tournament since {seasons.from}.
          Heights appear only once they have been confirmed outside FIVB’s own database.
        </p>
      </header>

      <div className="segmented" role="group" aria-label="Draw">
        {GENDERS.map((g) => (
          <button
            key={g}
            type="button"
            className={g === gender ? 'is-selected' : ''}
            aria-pressed={g === gender}
            onClick={() => onGender(g)}
          >
            {GENDER_LABEL[g]}
          </button>
        ))}
      </div>

      <div className="boards">
        {boards.map((board) => {
          const last = board.rows[board.rows.length - 1]!;
          const unit = IN_CM.has(board.key) ? ' cm' : '';
          return (
            <section key={board.key} className="board" aria-labelledby={`board-${board.key}`}>
              <h2 id={`board-${board.key}`}>{RECORD_TITLE[board.key]}</h2>
              <p className="unit">{RECORD_LABEL[board.key]}</p>
              <ol>
                {board.rows.map((row) => {
                  const id = `${gender}-${board.key}-${row.who.map((w) => w.id).join('-')}`;
                  const state = shown.get(id);
                  const opens = (row.events?.length ?? 0) > 0;
                  return (
                  <li key={row.who.map((w) => w.id).join('-')} className={row.rank === 1 ? 'lead' : ''}>
                    {/* The rank is printed, not left to the list's own
                        counter: two rows can share one, and a hidden row
                        leaves a gap that renumbering would paper over. "=1"
                        on every row of a tie is the sporting convention. */}
                    <span className="rank" aria-label={row.joint ? `Joint rank ${row.rank}` : `Rank ${row.rank}`}>
                      {row.joint ? `=${row.rank}` : row.rank}
                    </span>
                    {/* Clipped to one line in the CSS, so the full names ride along
                        for a hover and for anyone whose pair was ellipsised. */}
                    <span className="who" title={row.who.map((w) => w.name).join(' & ')}>
                      {row.who.map((w, j) => (
                        <span key={w.id}>
                          {j > 0 && ' & '}
                          <a href={playerPath(base, nameOf(w.federation), gender, w.id)}>{w.name}</a>
                        </span>
                      ))}
                    </span>
                    {opens ? (
                      <button
                        type="button"
                        className="value"
                        id={`${id}-n`}
                        aria-expanded={state === 'open'}
                        aria-controls={`${id}-events`}
                        aria-label={`${row.value.toLocaleString()} ${RECORD_LABEL[board.key]}: ${state === 'open' ? 'hide' : 'show'} the events`}
                        onClick={() => toggle(id)}
                      >
                        {row.value.toLocaleString()}
                        <Chevron />
                      </button>
                    ) : (
                      <span className="value">
                        {row.value.toLocaleString()}
                        {unit}
                      </span>
                    )}
                    <span className="detail">{rowDetail(board.key, row, nameOf)}</span>
                    {state && (
                      <div
                        className="events"
                        id={`${id}-events`}
                        data-state={state}
                        onTransitionEnd={(e) => e.target === e.currentTarget && folded(id)}
                      >
                        <div>
                          <Events
                            boardKey={board.key}
                            row={row}
                            tournaments={tournaments}
                            base={base}
                            onHide={
                              (row.events?.length ?? 0) > HIDE_AT_FOOT
                                ? () => {
                                    toggle(id);
                                    // Back to the number the list hung from, which
                                    // forty-five lines have pushed off the top.
                                    const n = document.getElementById(`${id}-n`);
                                    n?.focus({ preventScroll: true });
                                    if (n && n.getBoundingClientRect().top < 0) n.scrollIntoView({ block: 'center' });
                                  }
                                : null
                            }
                          />
                        </div>
                      </div>
                    )}
                  </li>
                  );
                })}
              </ol>
              {board.ties > 0 && (
                <p className="ties">
                  and {board.ties} more at {last.value.toLocaleString()}
                  {unit}
                </p>
              )}
            </section>
          );
        })}
      </div>
    </main>
  );
}

function Chevron() {
  return (
    <svg className="chevron" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M1.5 3.5 5 7l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The finishes behind one number: what they add up to, then each one, oldest
 * first, with the season printed where it changes.
 */
function Events({
  boardKey,
  row,
  tournaments,
  base,
  onHide,
}: {
  boardKey: RecordKey;
  row: ShownRow;
  tournaments: Load<ReadonlyMap<string, EventTournament>>;
  base: string;
  onHide: (() => void) | null;
}) {
  if (tournaments.status === 'loading') return <p className="events-note">Loading…</p>;
  if (tournaments.status === 'failed')
    return <CouldNotLoad className="events-note" what="the events" onRetry={tournaments.retry} />;
  const events = resolveEvents(row.events ?? [], tournaments.data);
  const finish = showsFinish(boardKey);
  // Where a season starts, which is where its year is printed.
  const opensSeason = events.map(
    (e, i) => e.tournament !== null && (i === 0 || events[i - 1]!.tournament?.season !== e.tournament.season),
  );
  return (
    <>
      <p className="sum">
        {eventSummary(boardKey, events).map((part) => (
          <span key={part}>{part}</span>
        ))}
      </p>
      <ol className={finish ? '' : 'no-finish'}>
        {events.map((e, i) => {
          const t = e.tournament;
          const first = opensSeason[i]!;
          const medal = medalFor(e.rank);
          const place = formatFinish(e.rank);
          return (
            <li key={`${e.code}-${i}`} className={first && i > 0 ? 'season' : ''}>
              <span className="year">{first ? t?.season : ''}</span>
              <span className="name">
                {t?.country && (
                  <span className="flag" aria-hidden="true">
                    {flagEmoji(t.country)}
                  </span>
                )}
                {t ? <a href={tournamentPath(base, t.slug)}>{t.name}</a> : e.code}
                {/* The season is the column on the left, printed once per
                    season; a screen reader reading row by row needs it here. */}
                {t && !first && <span className="sr-only"> {t.season}</span>}
              </span>
              <span className="badge">{e.badge}</span>
              {finish && (
                <span className="finish">
                  <span className="medal" aria-hidden="true">
                    {medal}
                  </span>
                  <span aria-hidden="true">{place.text}</span>
                  <span className="sr-only">{place.label}</span>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {onHide && (
        <button type="button" className="hide" onClick={onHide}>
          Hide these {row.value}
        </button>
      )}
    </>
  );
}
