/**
 * Stage 3-4: normalise VIS rows into players + weighted partnership edges, then
 * slice by country x gender.
 *
 * Pure functions over plain rows — no network, no filesystem — so the awkward
 * parts (pair canonicalisation, dedupe, slicing) are unit-testable.
 */

import type {
  AwayPartner,
  Gender,
  GraphEdge,
  GraphNode,
  MedalCounts,
  ResultEntry,
  SeasonTally,
  ClassificationTeam,
  Tier,
  TimelineFilter,
  TournamentMeta,
} from '../shared/schema.js';
import type { EntryRoute, EntryTeam, WithdrawalReason, WithdrawnTeam } from '../shared/schema.js';
import { TOUR_TIERS } from '../shared/schema.js';
import { toCentimetres, toKilograms, type VisRow } from './vis.js';
import { tierFor, levelFor, FIVB_ORGANIZER_TYPE } from './tiers.js';
import { EXCLUDED_FEDERATIONS, FEDERATION_ALIASES } from './countries.js';
import { olympicName } from './olympics.js';
import { worldChampionshipName } from './worlds.js';
import {
  federationSpans,
  resolveFederation,
  type FederationConflict,
} from './federations.js';

export interface Tournament {
  no: string;
  /**
   * FIVB's own tournament code — `WBUS2026` is the 2026 women's Busan event.
   * Gender letter, venue, season. Stable, unique and populated on every
   * tournament in the archive (checked: 1,688 of 1,688, no duplicates), which
   * makes it the only durable public identifier an outside reference can key
   * on. `no` is stable too but means nothing outside VIS.
   *
   * **Do not read the gender off it.** Two tournaments break the pattern —
   * `Rio2016M` and `Rio2016W` carry the letter at the end, and `WWRS2022` is a
   * men's event under a `W` — so the first character is right on 1,686 of the
   * 1,688 and silently wrong on the Olympics. `gender` below is the field to
   * use; quirks §23.
   */
  code: string;
  /**
   * Men's or women's draw. VIS gives it directly (`Gender`, 0 or 1) and has it
   * populated on all 9,272 tournaments it returns, including the two whose
   * code disagrees.
   */
  gender: Gender;
  /**
   * Display name as VIS gives it — "BPT Elite16 Hamburg", "Gstaad". Short
   * (median 9 characters), and the gender is not in it: FIVB numbers the men's
   * and women's draws of one event separately, so a slice only ever sees its
   * own.
   */
  name: string;
  tier: Tier;
  /**
   * What FIVB called this event's level at the time — "Grand Slam", "4-star",
   * "Elite16". Null for the tiers that have no level below themselves.
   */
  level: string | null;
  season: number;
  version: string;
  /** `YYYY-MM-DD` of the main draw's last day, or null if VIS gave none. */
  endsOn: string | null;
  /**
   * Days from 1 January of `season` to the day the event **opens**, which is
   * the first day of qualification where there is one and the first day of the
   * main draw otherwise. See `eventStart`.
   *
   * Negative when an event starts in the previous calendar year, which is why
   * this is an offset rather than a day-of-year: a December event opening a
   * southern summer season would otherwise sort *after* the following
   * January's.
   *
   * Only ever compared within one season, so the origin is arbitrary as long
   * as it is consistent — and this keeps the published number two or three
   * digits instead of five.
   */
  startOffset: number | null;
  /**
   * Where it was played, ISO-3166-1 alpha-2, straight from VIS's own
   * `CountryCode` — which is already ISO-2 and needs no lookup, unlike the
   * federation codes on a team row (`countries.ts` exists for those).
   * Populated on all 1,688 qualifying tournaments; null only where the value
   * is not a country code at all (§25).
   */
  country: string | null;
  /**
   * Days from the day the event opens to the main draw's last: 0 for a one-day
   * event, 4 for the ordinary tour week that qualifies on the Thursday, up to
   * 15 for an Olympic fortnight.
   *
   * Measured from the same day `startOffset` names, which is qualification
   * where there is one — so this grew by a day on most of the archive when
   * `eventStart` landed. It has to: the end date is read as
   * `startOffset + span`, and a span still measured from the main draw would
   * have moved every event's *last* day a day earlier.
   *
   * A span rather than a second offset, because it is one digit where an
   * offset is three, and because it is the number a reader is shown — the
   * end date is `startOffset + span` when a date is actually needed.
   *
   * **Can be negative, and is published that way.** `MOST1995` ends 29 days
   * before it starts (§25). Nothing here invents a correction for it.
   */
  span: number | null;
}

/** A `YYYY-MM-DD` day, or undefined when the value is missing or malformed. */
function isoDay(raw: string | undefined): string | undefined {
  const day = (raw ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
}

/**
 * The day an event **opens**: the first day of qualification where there is
 * one, and the first day of the main draw otherwise.
 *
 * This used to be `StartDateMainDraw` alone, and the reasoning written here
 * was that `StartDateQualification` "is populated on barely a third of them,
 * so using it would order some seasons by one field and some by another".
 * That measurement was taken over every row VIS returns, including thousands
 * this project filters out. **Over the tournaments actually published it is
 * 1,456 of 1,688 (86.3%)**, and the rest are mostly old events.
 *
 * What changed the trade is a reader, not the coverage: a tournament whose
 * qualification had begun was still listed under the main draw's dates, so
 * the index showed BPT Futures Corigliano Rossano as 18–20 September, and
 * said *Upcoming*, on the 17th — while it was being played. Measured over the
 * published set, 1,419 events open earlier than their main draw, 1,231 of
 * them by a day, 183 by two, and five by three or more.
 *
 * The residue is real and small: 232 events have no qualification date and
 * fall back to the main draw, so a season can mix the two fields by a day or
 * two. That only ever decides which of two partners is listed first when a
 * player had two in one season, which the old comment already accepted as
 * "uniformly approximate by a day or two" — and being a day early on the
 * *page* is not the same kind of wrong as saying an event has not started.
 *
 * **The earlier of the two, never simply qualification.** Six rows in the
 * archive record a qualification date *after* the main draw — two of them by
 * more than nine years — so taking qualification whenever it exists would
 * date those events to the wrong decade. None is currently in the published
 * set; taking the minimum means the next refresh that pulls one in cannot
 * break this.
 */
export function eventStart(
  qualification: string | undefined,
  mainDraw: string | undefined,
): string | undefined {
  const q = isoDay(qualification);
  const m = isoDay(mainDraw);
  if (!q) return m;
  if (!m) return q;
  return q < m ? q : m;
}

/**
 * `YYYY-MM-DD` -> days from 1 January of `season`.
 *
 * `StartDateMainDraw` is populated on every tournament VIS returns (checked:
 * 9,270 of 9,270), so the null path is for a malformed value rather than a
 * missing one. What is passed in, though, is `eventStart` — see there for why
 * qualification comes first when it exists.
 *
 * The two or three digits this promises depend on `season` being the year the
 * event was played. While a ranged `Season` was taken at its leading year, 18
 * offsets ran to four digits — `MSYD1991` sat 1,533 days after 1 January of
 * the 1987 it was filed under. `seasonFor` is what keeps that honest.
 */
export function startOffsetFor(raw: string | undefined, season: number): number | null {
  if (!raw) return null;
  const at = Date.parse(`${raw.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(at)) return null;
  return Math.round((at - Date.UTC(season, 0, 1)) / 86_400_000);
}

/**
 * How many days the main draw runs, end minus start.
 *
 * Both dates are populated on every one of the 1,688 (checked 2026-09-08), so
 * the null path is a malformed value rather than a missing one.
 *
 * **The result is not clamped.** One tournament in the archive ends before it
 * begins — `MOST1995`, 17 September to 19 August, so this returns -29 for it
 * (§25). That is what VIS holds and it is FIVB's to correct; a floor of 0 here
 * would bury the only evidence the row is wrong, and a consumer that renders a
 * range has to decide what to draw either way.
 */
export function spanFor(start: string | undefined, end: string | undefined): number | null {
  if (!start || !end) return null;
  const from = Date.parse(`${start.slice(0, 10)}T00:00:00Z`);
  const to = Date.parse(`${end.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.round((to - from) / 86_400_000);
}

/**
 * VIS's `CountryCode` for the venue, or null when it is not a country code.
 *
 * Populated on all 1,688 and already ISO-3166-1 alpha-2 on 1,680 of them, so
 * the flag needs no lookup table. The other eight carry the literal string
 * `01` in both `CountryCode` and `CountryName` — see §25 for which, and for
 * why they are all British.
 */
export function countryCodeFor(raw: string | undefined): string | null {
  const code = (raw ?? '').trim().toUpperCase();
  // Two letters or nothing, rather than a list of known-bad values. `01` is
  // the only junk in the archive today, and a rule written around it would let
  // the next one through silently — the same reason `blankUnknownName` tests
  // the shape of a name instead of collecting the placeholders seen so far.
  //
  // Deliberately not mapped to `GB`. All eight are British venues, so the flag
  // would be right, but the code would then be a guess about what FIVB meant
  // rather than what FIVB said — and §9 has FIVB unable to separate the UK
  // home nations at all, so a collapse to `GB` may be the very thing being
  // avoided upstream. Nothing here invents a country, for the same reason
  // nothing invents a date for `MOST1995`.
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

export interface Player {
  id: number;
  name: string;
  /** Short competition name, e.g. "Emanuel". */
  short: string;
  gender: Gender;
  /** FIVB federation code. A player's *current* federation — no history kept. */
  federation: string;
  dob: string | null;
  height: number | null;
  weight: number | null;
  /** Free-text birth place, `null` when VIS has none worth showing. */
  birthPlace: string | null;
}

/** A canonical unordered pair key: always "smaller:larger" by numeric id. */
export function pairKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export interface Partnership {
  a: number;
  b: number;
  tournaments: Set<string>;
  firstSeason: number;
  lastSeason: number;
  /**
   * Every federation code VIS stamped on this pair's team rows, by tournament.
   *
   * A set rather than a value because a pair can be entered twice for one
   * event and the duplicate rows occasionally disagree — see
   * ingest/federations.ts, which turns this into one answer per event.
   */
  fedCodes: Map<string, Set<string>>;
  /**
   * The pair's best main-draw placement, or `null` if they never reached one.
   *
   * Filled in after the aggregation loop rather than during it — see
   * `bestFinishByPair`, which reads the *deduplicated* results so this number
   * is always the minimum of what expanding the seasons below it shows.
   */
  best: number | null;
}

export interface RejectCounts {
  missingPlayer: number;
  selfPair: number;
  unknownPlayer: number;
  outOfScopeTournament: number;
  duplicateEntry: number;
  didNotPlay: number;
}

// --- Stage 1 normalisation -------------------------------------------------

/**
 * Season is usually a plain year, but the earliest World Tour records use a
 * range ("1987-91"). Take the leading year so those events are not silently
 * dropped by a `Number()` that yields NaN.
 */
export function parseSeason(raw: string | undefined): number | null {
  const match = /^\s*(\d{4})/.exec(raw ?? '');
  if (!match) return null;
  const year = Number(match[1]);
  return year >= 1985 && year <= 2100 ? year : null;
}

/**
 * The span a ranged `Season` covers, or `null` when it names a single year.
 *
 * The end is written with two digits ("1987-91", "1995-96") on every one of the
 * 70 rows that has a range, but the four-digit form is accepted too rather than
 * relying on that holding. A two-digit end takes its century from the start and
 * rolls forward if that would put it earlier, so a hypothetical "1999-00" reads
 * as 1999-2000 rather than an empty span.
 */
export function seasonRange(raw: string | undefined): { from: number; to: number } | null {
  const match = /^\s*(\d{4})\s*-\s*(\d{2}|\d{4})\s*$/.exec(raw ?? '');
  if (!match) return null;
  const from = Number(match[1]);
  const tail = match[2]!;
  let to = tail.length === 4 ? Number(tail) : Math.floor(from / 100) * 100 + Number(tail);
  if (to < from) to += 100;
  return from >= 1985 && to <= 2100 ? { from, to } : null;
}

/**
 * Which year a tournament belongs to.
 *
 * `Season` answers this on 9,200 of the 9,270 rows. On the other 70 it is a
 * *range* — "1995-96" for a season crossing new year, and "1987-91" for five
 * of them in one bucket — and taking its leading year filed the four annual Rio
 * de Janeiro events coded MRIO1988 through MRIO1991 all under 1987. 26 rows
 * were dated one to four years before they were played.
 *
 * So a range defers to `StartDateMainDraw`, which is populated on every row
 * (quirks §14) and on all 70 of these lands inside the range the season
 * declares. The bound is the point: a date outside the span is not a better
 * answer than the span, so the range start still wins there.
 *
 * A **single-year** `Season` is authoritative even when the date disagrees, and
 * that asymmetry is deliberate. A southern-hemisphere season opens in the
 * previous December, so an event dated 2019-12-05 in season 2020 is filed
 * exactly right — `startOffset` exists to carry that, and goes negative to say
 * so. Only a range has lost information; a year has not.
 */
export function seasonFor(row: VisRow): number | null {
  const declared = parseSeason(row.Season);
  if (declared === null) return null;
  const range = seasonRange(row.Season);
  if (!range) return declared;
  const played = Number((row.StartDateMainDraw ?? '').slice(0, 4));
  return played >= range.from && played <= range.to ? played : declared;
}

/**
 * Was this tournament called off?
 *
 * VIS records it in the display name rather than a status field —
 * "Hamburg (canceled)", "Mangaung(Cancelled)", "CEV Lille Masters - canceled",
 * or sometimes just "Cancelled". Spelling, spacing and punctuation all vary,
 * and Spanish-language records use "cancelado"/"cancelada", so the test is a
 * substring rather than an exact marker.
 *
 * Deliberately does *not* match "postponed". A postponed event may still be
 * played, and 7 of them are sitting in the qualifying set; dropping those
 * would be asserting they never happen. They contribute no players either way
 * — no results, no rank — so leaving them counted costs nothing and stays
 * correct if one is eventually held.
 */
export function isCancelled(row: VisRow): boolean {
  return /cancel/i.test(row.Name ?? '');
}

/**
 * The name we hold for a season of a championship, or `null` to keep FIVB's.
 *
 * Two tiers get one. Both are events whose editions are known years ahead and
 * named after their host by convention, and in both FIVB's own naming broke
 * down often enough that a reader scanning a timeline could not tell what they
 * were looking at — "Olympic Games 2012" never says London, "FIVB Beach
 * Volleyball World Championships" never says Adelaide. Every other tier keeps
 * whatever FIVB typed: there are 1,600-odd of those, they carry no fixed
 * designation, and a map of them would be a second dataset to maintain.
 */
function curatedName(tier: Tier, season: number): string | null {
  if (tier === 'olympics') return olympicName(season);
  if (tier === 'world-champs') return worldChampionshipName(season);
  return null;
}

export function normaliseTournaments(rows: VisRow[]): Map<string, Tournament> {
  const out = new Map<string, Tournament>();
  for (const row of rows) {
    // The opening day is read before the tier because the new circuit reused
    // two old `Type`s, and only the date tells the eras apart — see
    // NEW_CIRCUIT_FROM in tiers.ts.
    const opensOn = eventStart(row.StartDateQualification, row.StartDateMainDraw);
    const tier = tierFor(row.OrganizerType, row.Type, opensOn);
    if (!tier) continue;
    // A tournament that was called off is not a tournament. It never had
    // results, so `Rank` already kept its entrants out of the graph — but it
    // was still counted in `manifest.totals.tournaments`, which is the one
    // published number that claimed otherwise. 131 of them, mostly 2020.
    if (isCancelled(row)) continue;
    const season = seasonFor(row);
    if (season === null) continue;
    const no = (row.No ?? '').trim();
    if (!no) continue;
    out.set(no, {
      no,
      // Trimmed because some do carry trailing spaces ("FIVB Beach Volleyball
      // World Championships  "), and numbered rather than left blank because a
      // nameless row on the card would be indistinguishable from a bug.
      //
      // The Olympics and the World Championships get the host we hold for the
      // season instead of whatever FIVB typed, because several editions do not
      // name their host at all — 2012 is filed as "Olympic Games 2012", which
      // never says London. See `curatedName` above; an edition neither map has
      // been told about keeps FIVB's name.
      name: curatedName(tier, season) ?? ((row.Name ?? '').trim() || `Tournament ${no}`),
      code: (row.Code ?? '').trim(),
      tier,
      level: levelFor(row.Type, opensOn),
      season,
      // Same encoding as a player's: 0 men, 1 women. Anything else is
      // unreachable — every tournament VIS returns carries one of the two —
      // and defaulting to men rather than dropping the event keeps a malformed
      // row's results in the archive.
      gender: row.Gender === '1' ? 'W' : 'M',
      version: (row.Version ?? '').trim(),
      endsOn: /^\d{4}-\d{2}-\d{2}/.test(row.EndDateMainDraw ?? '')
        ? row.EndDateMainDraw!.slice(0, 10)
        : null,
      // Qualification where there is one, so an event that has started is not
      // listed under a date still to come — see `eventStart`. `span` is
      // measured from the same day, or the end date would move with it.
      startOffset: startOffsetFor(opensOn, season),
      country: countryCodeFor(row.CountryCode),
      span: spanFor(opensOn, row.EndDateMainDraw),
    });
  }
  return out;
}

/**
 * A tournament's row in the published `tournaments.json` index.
 *
 * Fields are appended rather than slotted in, so every existing index keeps
 * its meaning and each addition stays additive to a published contract. The
 * level slot, absent for the Olympics, the World Championships and the
 * age-group championships, is written as an explicit null to hold the place.
 *
 * Any row with a code runs to the full nine. `gender` is the reason: a
 * tournament's own page is addressed by a slug that includes the draw, and the
 * index flips between the men's and women's calendars. Both readers would
 * otherwise have to open a classification file per tournament to learn it, and
 * neither can read it off the code -- `WWRS2022` is a men's field under a `W`
 * (quirks §23). The shorter coded forms this used to fall back to, when country
 * and span were both null, dropped gender with them, and the tournament index
 * skips a row without a gender: the event would have vanished from the site's
 * calendar. Only a row without a code, which has no page, stays short.
 */
export function tournamentMeta(t: Tournament): TournamentMeta {
  if (t.code) {
    return [t.name, t.season, t.tier, t.startOffset, t.code, t.level, t.country, t.span, t.gender];
  }
  return t.startOffset === null ? [t.name, t.season, t.tier] : [t.name, t.season, t.tier, t.startOffset];
}

/**
 * A team row's placement, or null for a row that never played.
 *
 * `Rank` 0 or blank is VIS's "registered, never competed" — the rule that
 * separates an entry from a result (HANDOVER, "things that will bite you" #1).
 * Anything that is not a finite number is treated the same way rather than let
 * through: `Number(undefined)` is NaN, and NaN is not 0, so a row without the
 * attribute used to count as played and publish a null rank. Negative ranks
 * are real (a qualification or quota elimination) and are kept.
 */
export function rankOf(row: VisRow): number | null {
  // Number('') and Number('  ') are both 0, so blank needs no case of its own.
  const rank = Number(row.Rank ?? 0);
  return Number.isFinite(rank) && rank !== 0 ? rank : null;
}

/**
 * Tournaments that have finished and still have no result at all: every team
 * row carrying `Rank` 0 or blank, which the aggregation reads as "registered
 * but never played" (docs/fivb-data-quirks.md §3).
 *
 * That rule is right, and this is the case it cannot tell apart on its own. A
 * played event is invisible here for the days between the last match and FIVB
 * writing placements into `BeachTeam.Rank` — the match list is populated in
 * the meantime, the placement field is not. Measured across the archive it
 * resolves: of 468 finished tournaments only one was ever in this state, and
 * it had ended the previous day.
 *
 * So this is not an error and does not fail the run. It exists to be *seen*:
 * without it a real event silently contributes nothing and the first anyone
 * knows is a reader asking why a result is missing, which is exactly how it
 * came up (BPT Futures Busan, WBUS2026, 16 August 2026).
 */
export function finishedWithoutResults(
  tournaments: Map<string, Tournament>,
  teamRows: VisRow[],
  asOf: string,
): Tournament[] {
  const withAResult = new Set<string>();
  for (const row of teamRows) {
    if (rankOf(row) !== null) withAResult.add((row.NoTournament ?? '').trim());
  }
  const day = asOf.slice(0, 10);
  return [...tournaments.values()]
    .filter((t) => t.endsOn !== null && t.endsOn <= day && !withAResult.has(t.no))
    .sort((a, b) => (b.endsOn ?? '').localeCompare(a.endsOn ?? ''));
}

export type MedalCategory = 'olympics' | 'world-champs';

/**
 * Tournament number -> which medal event it is, restricted to the actual
 * senior Olympic Games (VIS Type 5) and FIVB World Championships (Type 4).
 *
 * Narrow on purpose, and it stays narrow even though the `olympics` tier is
 * now the Games alone: this reads `Type` off the raw rows rather than
 * deferring to `tierFor`, so a future addition to that tier cannot quietly
 * start minting medals. That guard already earned its keep once — the tier
 * used to include the Olympic Qualification Tournament, whose 2019 edition
 * records *two* teams at Rank 1 per draw.
 */
export function medalTournaments(rows: VisRow[]): Map<string, MedalCategory> {
  const out = new Map<string, MedalCategory>();
  for (const row of rows) {
    if (row.OrganizerType !== FIVB_ORGANIZER_TYPE) continue;
    const no = (row.No ?? '').trim();
    if (!no) continue;
    if (row.Type === '5') out.set(no, 'olympics');
    else if (row.Type === '4') out.set(no, 'world-champs');
  }
  return out;
}

const RANK_TO_MEDAL: Record<number, keyof MedalCounts> = { 1: 'gold', 2: 'silver', 3: 'bronze' };
const MEDAL_TO_RANK = { gold: 1, silver: 2, bronze: 3 } as const;

/**
 * Per-player medal counts from `Rank` at real Olympic Games / World
 * Championships matches. A handful of the earliest World Championships
 * (1997) had no bronze-medal match and awarded two bronzes — both semifinal
 * losers carry `Rank: 3`, and both are credited here.
 */
/**
 * The rows behind every published classification, in the shape the honour
 * tallies below read.
 *
 * Those tallies used to walk the raw team rows, each with its own copy of
 * the player check, and so missed everything else `aggregatePartnerships`
 * decides about a row: a pair entered twice for one event, a partner who is
 * not a published player, a rank that is not a result. A medal then counted
 * on the card that the classification it opens does not show. Measured on
 * 8 November 2026, it was one: Maria Clara Salgado's silver at Cagliari 2004,
 * won beside a record FIVB keeps as "???", which the Cagliari page leaves off
 * its podium and her card counted as a fifth tour silver.
 *
 * Fed this instead, every tally agrees with the classifications by
 * construction: one row per pair per event, the rank that event's page shows.
 */
export function classificationRows(
  classifications: ReadonlyMap<string, ReadonlyMap<string, ClassificationTeam>>,
): VisRow[] {
  const rows: VisRow[] = [];
  for (const [no, field] of classifications) {
    for (const [rank, a, b] of field.values()) {
      rows.push({ NoTournament: no, NoPlayer1: String(a), NoPlayer2: String(b), Rank: String(rank) });
    }
  }
  return rows;
}

export function aggregateMedals(
  teamRows: VisRow[],
  medals: Map<string, MedalCategory>,
): Map<number, Record<MedalCategory, MedalCounts>> {
  const out = new Map<number, Record<MedalCategory, MedalCounts>>();

  const credit = (id: number, category: MedalCategory, medal: keyof MedalCounts) => {
    let entry = out.get(id);
    if (!entry) {
      out.set(
        id,
        (entry = {
          olympics: { gold: 0, silver: 0, bronze: 0 },
          'world-champs': { gold: 0, silver: 0, bronze: 0 },
        }),
      );
    }
    entry[category][medal]++;
  };

  for (const row of teamRows) {
    const category = medals.get((row.NoTournament ?? '').trim());
    if (!category) continue;
    const medal = RANK_TO_MEDAL[Number(row.Rank)];
    if (!medal) continue;
    const a = Number(row.NoPlayer1);
    const b = Number(row.NoPlayer2);
    if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0 || a === b) continue;
    credit(a, category, medal);
    credit(b, category, medal);
  }
  return out;
}

/**
 * Per-player podium counts across the tour (`TOUR_TIERS`): 1,562 of the 1,698
 * qualifying tournaments on 15 October 2026.
 *
 * Deliberately mixes levels. A 2019 4-star, a 2015 Grand Slam and a 2024
 * Elite16 all count as one gold, and there is no honest alternative: FIVB has
 * renumbered its own hierarchy repeatedly — Open/Challenger/Satellite, then
 * 1-to-5-star, now Elite16/Challenge/Futures — and no mapping between those
 * eras survives contact with the archive. A podium is a podium.
 *
 * Read off the *tier* rather than the raw `Type`, unlike `medalTournaments`
 * above, and that difference is deliberate. There the narrow reading is a
 * guard: a tier gaining a member must not quietly start minting Olympic
 * medals. Here it is the definition — any FIVB tour stop counts, so a new
 * format joining the tour should be included automatically.
 *
 * Safe to read `Rank` 1-3 as a clean podium here: measured across every tour
 * event in the archive, not one has a duplicated podium place. The ties that
 * make `Rank` ambiguous elsewhere (docs/fivb-data-quirks.md §2 and §5) are a
 * 1997 World Championships and the Olympic qualifier, neither of which is a
 * tour event.
 */
export function aggregateTourPodiums(
  teamRows: VisRow[],
  tournaments: Map<string, Tournament>,
): Map<number, MedalCounts> {
  const out = new Map<number, MedalCounts>();

  const credit = (id: number, medal: keyof MedalCounts) => {
    let counts = out.get(id);
    if (!counts) out.set(id, (counts = { gold: 0, silver: 0, bronze: 0 }));
    counts[medal]++;
  };

  for (const row of teamRows) {
    const tournament = tournaments.get((row.NoTournament ?? '').trim());
    if (!tournament || !TOUR_TIERS.has(tournament.tier)) continue;
    const medal = RANK_TO_MEDAL[Number(row.Rank)];
    if (!medal) continue;
    const a = Number(row.NoPlayer1);
    const b = Number(row.NoPlayer2);
    if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0 || a === b) continue;
    credit(a, medal);
    credit(b, medal);
  }
  return out;
}

/**
 * Everything one partnership won *together*, kept in the three tallies the
 * player card already uses.
 *
 * The pair, not the players. Emanuel Rego's 73 tour golds are spread across
 * ten partners; this says how many of them he won beside Ricardo, and is a
 * different fact about a different subject. Two players with enormous
 * individual records can have won almost nothing as a pair.
 */
export interface PairHonours {
  /** The smaller player number, matching `pairKey`'s ordering. */
  a: number;
  b: number;
  olympics: MedalCounts;
  'world-champs': MedalCounts;
  /** World Tour and Beach Pro Tour podiums, levels mixed. */
  tour: MedalCounts;
  /**
   * The podiums the counts above are made of, one per team row, in the order
   * the rows came. Kept beside the counts rather than derived again later, so
   * the records page's list under a number is the number: both are written by
   * the one `credit` call.
   */
  podiums: PairPodium[];
}

/** One podium finish of one pair: which tournament, which place, which count it is in. */
export interface PairPodium {
  /** VIS tournament number. */
  tournament: string;
  rank: 1 | 2 | 3;
  category: 'olympics' | 'world-champs' | 'tour';
}

/**
 * Per-partnership honours, keyed by `pairKey`.
 *
 * One walk rather than three, and deliberately not built by joining the two
 * per-player aggregations above: a medal is a property of the *team row*,
 * which already names both players, so crediting the pair is the direct
 * reading. Deriving it from player tallies would have to guess which of a
 * player's medals belonged to which partner, and could not.
 *
 * Ranks are read exactly as the per-player functions read them, including the
 * 1997 World Championships pairs who share a bronze — a pair credited there is
 * credited here. The category split is kept rather than summed because
 * weighing an Olympic gold against a Futures title is a judgement the caller
 * has to make, not an arithmetic one.
 */
export function aggregatePairHonours(
  teamRows: VisRow[],
  tournaments: Map<string, Tournament>,
  medals: Map<string, MedalCategory>,
): Map<string, PairHonours> {
  const out = new Map<string, PairHonours>();

  const credit = (
    a: number,
    b: number,
    category: PairPodium['category'],
    medal: keyof MedalCounts,
    tournament: string,
  ) => {
    const key = pairKey(a, b);
    let entry = out.get(key);
    if (!entry) {
      out.set(
        key,
        (entry = {
          a: Math.min(a, b),
          b: Math.max(a, b),
          olympics: { gold: 0, silver: 0, bronze: 0 },
          'world-champs': { gold: 0, silver: 0, bronze: 0 },
          tour: { gold: 0, silver: 0, bronze: 0 },
          podiums: [],
        }),
      );
    }
    entry[category][medal]++;
    entry.podiums.push({ tournament, rank: MEDAL_TO_RANK[medal], category });
  };

  for (const row of teamRows) {
    const medal = RANK_TO_MEDAL[Number(row.Rank)];
    if (!medal) continue;

    const tournamentNo = (row.NoTournament ?? '').trim();
    const category = medals.get(tournamentNo);
    const tournament = tournaments.get(tournamentNo);
    // A medal event and a tour stop are mutually exclusive by construction —
    // `medalTournaments` takes VIS Types 4 and 5, `TOUR_TIERS` takes neither —
    // so at most one of these two branches can fire for a row.
    const slot: PairPodium['category'] | null = category
      ? category
      : tournament && TOUR_TIERS.has(tournament.tier)
        ? 'tour'
        : null;
    if (!slot) continue;

    const a = Number(row.NoPlayer1);
    const b = Number(row.NoPlayer2);
    if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0 || a === b) continue;
    credit(a, b, slot, medal, tournamentNo);
  }
  return out;
}

/**
 * The four counts a partnership can be ranked by, each plain arithmetic.
 *
 * There is no single answer to "most decorated", so the page asks four
 * questions instead of inventing a weighting. Measured over the archive's
 * women (9 December 2026), three pairs lead them between them:
 *
 *   podiums    Behar & Bede              85
 *   titles     Larissa & Juliana         45
 *   olympics   May-Treanor & Walsh        3
 *   worlds     all three of those, 4 each
 *
 * Olympic and World Championship medals are two counts, not one. They were one
 * board, adding the two, and its 4 beside Mol and Sørum read as four Olympic
 * medals when it was two of each; a sum of two different events needs the
 * breakdown beside it to mean anything, and a board has room for one number.
 *
 * Defined here rather than at each call site so the leaderboards cannot drift
 * apart — "titles" meaning rank 1 everywhere is the sort of thing that quietly
 * stops being true once two places compute it.
 */
export interface PairDecoration {
  /** Every podium finish, all three categories, any colour. */
  podiums: number;
  /** Wins only — rank 1, all three categories. */
  titles: number;
  /** Medals at the Olympic Games, any colour. */
  olympics: number;
  /** Medals at the senior World Championships, any colour. */
  worlds: number;
}

const COUNTS = ['olympics', 'world-champs', 'tour'] as const;

const medalsIn = ({ gold, silver, bronze }: MedalCounts) => gold + silver + bronze;

/**
 * A pair's podiums by tournament code, oldest first: by season, then by the
 * day the event opened, then by code so two undated events in one season keep
 * one order between runs.
 *
 * A podium whose tournament has no entry here is left out, and
 * `recordEventsAstray` then refuses the run: its list would be one short of
 * its number. None is, today — `credit` only fires for a tournament it found.
 */
export function podiumsInOrder(
  podiums: readonly PairPodium[],
  tournaments: Map<string, Tournament>,
): { code: string; rank: number; category: PairPodium['category'] }[] {
  return podiums
    .flatMap((p) => {
      const t = tournaments.get(p.tournament);
      return t ? [{ code: t.code, rank: p.rank, category: p.category, season: t.season, start: t.startOffset }] : [];
    })
    .sort(
      (x, y) =>
        x.season - y.season ||
        (x.start ?? Infinity) - (y.start ?? Infinity) ||
        x.code.localeCompare(y.code),
    )
    .map(({ code, rank, category }) => ({ code, rank, category }));
}

/** The four rankable counts for one partnership. */
export function decorationOf(honours: PairHonours): PairDecoration {
  let podiums = 0;
  let titles = 0;
  for (const category of COUNTS) {
    podiums += medalsIn(honours[category]);
    titles += honours[category].gold;
  }
  return { podiums, titles, olympics: medalsIn(honours.olympics), worlds: medalsIn(honours['world-champs']) };
}

/** What a `BeachTeam` row is on an entry list: in the field, or gone for a reason. */
export type EntryStatus = 'in' | WithdrawalReason;

/**
 * `BeachTeam.Status` -> what the row is, or null for a row that is not shown.
 *
 * VIS documents four values, as the `BeachTeamStatus` enum of its web service
 * documentation (https://www.fivb.org/VisSDK/VisWebService/BeachTeamStatus.html):
 *
 *   0  Registered: in the tournament, main draw, qualification or reserve, all
 *      of which can end up playing.
 *   1  Deleted: "the team has been deleted". Returns null, as FIVB shows these
 *      nowhere: on 7 December 2026 its Itapema 2026 men's page listed the 100
 *      rows at 0 and the 7 at 2 and 3, and none of the five at 1.
 *   2  Withdrawn.
 *   3  WithdrawnWithMedicalCert: withdrawn, with a medical certificate.
 *
 * and two it does not:
 *
 *   4  a late withdrawal. Read on 17 September 2026 off a team FIVB's page
 *      lists as "Late": their row had gone from 0 to 4 two days earlier,
 *      *after* this site had shown them entered, and this function's
 *      predecessor dropped them without a word. Across the archive Status 4
 *      holds 1,040 rows and not one carries a placement, which is what a
 *      withdrawal looks like and nothing else does.
 *   5  unread. Returns null and is counted by the caller, so the next unknown
 *      value is a line in the run log rather than a team vanishing from a page.
 *
 * 0, 2 and 3 were first read from outside, by putting FIVB's own entry list
 * for Corigliano Rossano beside what VIS returned for it (45 rows at 0 against
 * the 12 + 16 + 17 FIVB showed, three each at 2 and 3), before the enum page
 * was found; it agrees. 1 was then taken for an entry superseded by a later
 * one, which the enum corrects: the five Itapema rows at 1 have no later row.
 *
 * Measured over the archive (207,615 team rows, 7 December 2026), 0 carries
 * 138,361 placements and every other value none, except 8 rows at 5. That is
 * the check that keeps a wrong reading here from crediting a result to a team
 * that never played.
 */
const ENTRY_STATUS: Record<number, EntryStatus> = {
  0: 'in',
  2: 'withdrawn',
  3: 'medical',
  4: 'late',
};

export function entryStatus(status: number): EntryStatus | null {
  return ENTRY_STATUS[status] ?? null;
}

/**
 * FIVB's `Type` -> the entry route the page badges.
 *
 * VIS documents 0 to 10 as the `BeachTeamType` enum
 * (https://www.fivb.org/VisSDK/VisWebService/BeachTeamType.html). Four were
 * decoded against FIVB's published list for Corigliano Rossano, team by team,
 * before that page was found, and match it: 1 WildCard, 6
 * QualificationWildCard, 9 ConfederationSpot ("reserved for a team from a
 * confederation selection round") and 10 OrganizerVacancy ("its federation
 * organizes a tournament in the World Tour"). Four more carry labels of ours,
 * in the same style (see `EntryRoute`): 2 TechnicalWildCard, 3 LateEntry,
 * 5 HostTeam and 7 Confederation ("selected by the confederation").
 *
 * No badge for 0 Normal, the ordinary route; none yet for 4 Reserve or
 * 8 FederationSpot; nor for 11, which the enum does not list. Rows per
 * value over the archive (207,615, 7 December 2026): 0 201,068; 1 2,684;
 * 2 34; 3 161; 4 1,864; 5 131; 6 785; 7 56; 8 66; 9 432; 10 316; 11 18.
 */
export const ENTRY_ROUTE: Record<number, EntryRoute> = {
  1: 'WC',
  2: 'TWC',
  3: 'LE',
  5: 'HT',
  6: 'QWC',
  7: 'CP',
  9: 'CS',
  10: 'OV',
};

/**
 * A points figure VIS may leave blank, which is not the same as zero.
 *
 * Repek/Pribanic entered Corigliano with no points at all and Schmidt/Schmidt
 * with zero; "no ranking yet" and "ranked, at nothing" are different statements
 * and the page draws them differently.
 */
export function pointsOf(raw: string | undefined): number | null {
  const n = Number(raw);
  return raw === undefined || raw === '' || !Number.isFinite(n) ? null : n;
}

/** One team on an entry list, before it is serialised. */
export interface EntryRow {
  a: number;
  b: number;
  federation: string;
  entry: number | null;
  tech: number | null;
  route: EntryRoute | null;
  withdrawal: WithdrawalReason | null;
}

/**
 * Every team row that belongs on an entry list, grouped by tournament number,
 * plus a tally of the rows declined and why.
 *
 * `dropped` is keyed by the raw `Status` and is the caller's to log. It exists
 * because a value `entryStatus` did not know once took a team off a published
 * page overnight (Status 4, quirks §26), and the only reason anyone noticed
 * was an entered count moving by one. Counting what is skipped turns the next
 * unknown value into a line in the run output.
 *
 * The player guard is the one every aggregation here applies: a row with a
 * missing, zero or self-paired player is not a team and is dropped without
 * being counted as a status — it is a broken row, not an unread state.
 *
 * A row that repeats one already listed for the tournament, the same pair
 * with the same federation, points, route and state, is listed once and
 * counted in `repeats`. VIS holds such twins under consecutive record numbers:
 * Dubai 2027 had five, so both of its pages listed teams twice and said 34
 * and 22 teams had entered, where 32 and 19 had. Measured over the archive
 * (207,615 team rows, 7 December 2026): 209 extra rows on 122 tournaments.
 * Rows of the same pair that differ in any of those are both kept, as
 * `playersEnteredTwice` explains for two partners: nothing says which is real.
 * Partnerships and classifications already counted these twins once.
 */
export function aggregateEntries(teamRows: VisRow[]): {
  byTournament: Map<string, EntryRow[]>;
  dropped: Map<number, number>;
  repeats: number;
} {
  const byTournament = new Map<string, EntryRow[]>();
  const dropped = new Map<number, number>();
  const listed = new Set<string>();
  let repeats = 0;
  for (const row of teamRows) {
    const status = Number(row.Status ?? 0);
    const state = entryStatus(status);
    if (state === null) {
      dropped.set(status, (dropped.get(status) ?? 0) + 1);
      continue;
    }
    const a = Number(row.NoPlayer1);
    const b = Number(row.NoPlayer2);
    if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0 || a === b) continue;
    const no = (row.NoTournament ?? '').trim();
    const entry: EntryRow = {
      a,
      b,
      federation: (row.FederationCode ?? '').trim(),
      entry: pointsOf(row.EntryPoints),
      tech: pointsOf(row.TechnicalPoints),
      route: ENTRY_ROUTE[Number(row.Type ?? 0)] ?? null,
      withdrawal: state === 'in' ? null : state,
    };
    const key = JSON.stringify([no, Math.min(a, b), Math.max(a, b), entry.federation, entry.entry, entry.tech, entry.route, entry.withdrawal]);
    if (listed.has(key)) {
      repeats++;
      continue;
    }
    listed.add(key);
    const list = byTournament.get(no) ?? [];
    list.push(entry);
    byTournament.set(no, list);
  }
  return { byTournament, dropped, repeats };
}

/**
 * Players who hold more than one live entry on one tournament's list, with
 * the rows that name them.
 *
 * FIVB lists both and so does the site, because nothing says which is real.
 * Measured over the 1,614 published played events on 8 November 2026: a
 * player held live entries with two different partners 142 times, and the
 * placings went to the later registration 57 times, the earlier 39, neither
 * 23 and both 23. The 23 "both" are a data error rather than play — one
 * record, Shelda Bede, placed on two teams at 23 events (quirks §27). No rule
 * picks the right one, so none is applied; the caller logs these so a list
 * carrying one is a line in the run output rather than a surprise on a page.
 *
 * Withdrawn rows are not live entries and are not counted.
 */
export function playersEnteredTwice(rows: readonly EntryRow[]): Map<number, EntryRow[]> {
  const byPlayer = new Map<number, EntryRow[]>();
  for (const row of rows) {
    if (row.withdrawal) continue;
    for (const id of [row.a, row.b]) byPlayer.set(id, [...(byPlayer.get(id) ?? []), row]);
  }
  return new Map([...byPlayer].filter(([, list]) => list.length > 1));
}

/**
 * The order FIVB's own list has: entry points first, technical points to break
 * a tie, and the pair's own ids after that so a file does not churn between
 * two runs that hold the same list.
 *
 * A missing figure sorts below zero rather than being treated as one — a pair
 * with no points yet belongs after a pair ranked at nothing, and `pointsOf`
 * keeps the two apart for exactly this reason.
 */
export function entryOrder(x: EntryRow, y: EntryRow): number {
  return (
    (y.entry ?? -1) - (x.entry ?? -1) || (y.tech ?? -1) - (x.tech ?? -1) || x.a - y.a || x.b - y.b
  );
}

/**
 * The published tuple for one row. The sixth slot is shared: a withdrawal
 * reason if the team is out, otherwise the entry route if it had one, otherwise
 * nothing — never both, because `readEntry` on the other side tells them apart
 * by value, and a withdrawn wild card is a withdrawn team, not a badge.
 */
export function entryTuple(t: EntryRow): EntryTeam | WithdrawnTeam {
  if (t.withdrawal) return [t.a, t.b, t.federation, t.entry, t.tech, t.withdrawal];
  if (t.route) return [t.a, t.b, t.federation, t.entry, t.tech, t.route];
  return [t.a, t.b, t.federation, t.entry, t.tech];
}

/** A token that is a shout: letters, all of them upper case. */
function isShouted(token: string): boolean {
  const letters = token.replace(/[^\p{L}]/gu, '');
  return letters.length > 0 && token === token.toUpperCase() && token !== token.toLowerCase();
}

/**
 * Tidy the presentation of a name VIS holds untidily.
 *
 * Two fixes, both cosmetic, neither changing which characters a name is made
 * of. Measured over the 12,074 players we publish: 36 names carry a double
 * space, and 64 are typed entirely in capitals.
 *
 * **Capitals only when they carry nothing.** The rule is deliberately
 * whole-name rather than per-word, because a partly-capitalised name is using
 * the capitals to *say* something: "Katharina HETZENDORFER" and "MUKUNZI Christ
 * Ornel" mark the surname that way, which is the convention across much of
 * Europe and Africa and is the only indication of name order those rows have.
 * 66 published players are in that shape, and title-casing them would delete
 * the one useful signal in the row. Where every word shouts there is no such
 * signal to lose, so those are the only ones touched.
 *
 * **No particle lowering.** "ADLA MARINA TAVARES DE PINA" becomes "Adla Marina
 * Tavares De Pina" where Portuguese would write "de Pina". That is knowingly
 * left alone: the same "DE" is correctly capitalised in Flemish ("LOTTE DE
 * CLERCQ" is De Clercq), and "LE" three rows away is a Malaysian name rather
 * than a French particle ("OOI TIAN LE"). Guessing which is which needs the
 * player's nationality *and* their culture's convention, and getting it wrong
 * lowercases somebody's surname. Title case is never wrong-looking; it is only
 * ever less right than a human would manage.
 *
 * Initialisms are left verbatim, so "A.J." does not become "A.j.".
 */
export function tidyName(value: string): string {
  const collapsed = value.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';

  const words = collapsed.split(' ');
  const shoutable = words.filter((w) => /\p{L}/u.test(w) && !w.includes('.'));
  // A name of nothing but short words could be an initialism rather than a
  // shout, so require one substantial word before deciding it is one.
  const substantial = shoutable.some((w) => w.replace(/[^\p{L}]/gu, '').length >= 4);
  if (!substantial || shoutable.length === 0 || !shoutable.every(isShouted)) return collapsed;

  return words.map((word) => (word.includes('.') ? word : titleCaseWord(word))).join(' ');
}

/**
 * One word, lower-cased with each part capitalised.
 *
 * A part starts at any letter not preceded by another letter: Hsin-Tung,
 * D'Almeida, O'Brien — and also `(Urss)` and `Aktau,Kazakhstan`, which the
 * narrower "start, hyphen or apostrophe" rule this replaces got wrong. FIVB
 * stores "Poltana (URSS)" and "AKTAU,KAZAKHSTAN" as single space-free tokens;
 * lower-casing them and then only capitalising after the three characters that
 * rule knew about published "Poltana (urss)" and "Aktau,kazakhstan", which
 * reads as a different mistake from the shouting it was fixing.
 */
function titleCaseWord(word: string): string {
  return word.toLowerCase().replace(/(?<!\p{L})\p{L}/gu, (letter) => letter.toUpperCase());
}

/**
 * Where a player was born, when VIS holds something worth showing.
 *
 * `BirthPlace` is one free-text field with no separate city or country, filled
 * in by hand at a couple of hundred federations, and it holds four conventions
 * at once: "Curitiba, PR", "Berlin", "Juiz de Fora (BRA)",
 * "Resende-Rio de Janeiro". None of that is fixable — nothing separates a city
 * from a province, and nothing says which country a bare "Portland" is in — so
 * the value is published verbatim apart from the tidying below.
 *
 * It is far cleaner than it first looks. Measured over the 6,543 published
 * players who have one (8 Nov 2026), 16 contain a digit and **7 are unusable
 * (0.11%)**. The rest of the 16 are only suspicious rather than wrong:
 * "Paris 14e", "Praha 4", "Sèvres (92)" and "St Brieul (12)" are
 * arrondissements and department numbers, which are real answers to where
 * somebody was born. Rejecting anything containing a digit would throw all of
 * those away to catch the seven records that are actually broken, so the rules
 * are narrow and each one names its cases:
 *
 *  - a date in the birth *place* field — "21.08.77", "03/09/1988",
 *    "06-05-1991", "17/01/1992" (4 records);
 *  - a bare postcode with nothing else — "30019", "98278" (2);
 *  - an internal note that should never have left the database —
 *    "to be Merged with (#164181) as" (1).
 *
 * Capitals are normalised in both directions. 465 published birth places shout,
 * and "BUENOS AIRES" is no more correct than "MUKUNZI" was; 103 more have no
 * capital at all — "rio de janeiro", "salvador" — which is the same box filled
 * in with caps lock the other way. Otherwise mixed capitals are a choice
 * somebody made, and "St-Gallen" or "Adelaide, SA" is already right, with two
 * exceptions that are slips rather than choices: a word typed with caps lock
 * and shift together ("wEIDEN", 1 record), and a value whose first letter is
 * small ("nagano, Japan", "ciudad la Habana", 3 records).
 *
 * Stray double quotes are stripped, which is one record — `"9 de JULIO"` is a
 * real Argentine town wearing the quotes FIVB stored it with. Single quotes
 * are not: both published at an end of a value belong to the name.
 */
export function tidyBirthPlace(value: string | undefined): string | null {
  // Double quotes only. A single one at either end is part of the name in both
  // published cases: "'s Gravenhage" (The Hague) and "K. Male'" (Malé).
  const raw = (value ?? '').replace(/\s+/g, ' ').trim().replace(/^"+|"+$/g, '').trim();
  if (!raw) return null;

  // A whole date, however it is punctuated. Anchored, so "Paris 14e" and
  // "Sèvres (92)" — which merely contain digits — survive.
  if (/^\d{1,4}[./-]\d{1,2}[./-]\d{1,4}$/.test(raw)) return null;
  // Digits and separators only: a postcode, never a place name.
  if (!/\p{L}/u.test(raw)) return null;
  // An editing note aimed at whoever maintains the record, not at a reader.
  if (/\bto be merged\b|\bmerge[dr]?\s+with\b|#\d{3,}|\bduplicate\b/i.test(raw)) return null;

  // A value with no capital in it anywhere has lost its casing rather than
  // chosen it: "rio de janeiro", "buenos aires", "salvador". 103 published
  // places are like this, against 465 that shout, and both are the same
  // failure — a federation typing into a free-text box with caps lock in one
  // state or the other.
  //
  // Handled before the shout rule because the two need opposite treatment of
  // short words. Nothing here is a code: a code is upper case, and a value with
  // no capitals cannot be hiding one, so "arg" simply becomes "Arg". What the
  // length gate below protects does not exist in this direction.
  if (!/\p{Lu}/u.test(raw)) return titleCasePlace(raw) || null;

  // Capitals are normalised per *word* here, not per string as in `tidyName`.
  // A name uses partial capitals to mark the family name (§6.5) and that has to
  // survive; a place has no such convention, so "9 de JULIO" should become
  // "9 de Julio" even though "de" is already lower case.
  //
  // The length gate is what makes per-word safe: a short upper-case token in a
  // place name is a code, not a shout — the "PR" in "Curitiba, PR", the "BRA"
  // in "Juiz de Fora (BRA)", the whole of "TN", the "N2" in "Auckland N2".
  // Title-casing those would turn a province code into a word.
  const tidied = raw
    .split(' ')
    .map((word) => {
      const letters = word.replace(/[^\p{L}]/gu, '');
      const shouts = letters.length >= 4 && word === word.toUpperCase() && word !== word.toLowerCase();
      // Caps lock with the shift key held for the first letter: "wEIDEN".
      const inverted = letters.length >= 4 && /^\p{Ll}\p{Lu}+$/u.test(letters);
      return shouts || inverted ? titleCaseWord(word) : word;
    })
    .join(' ');
  // Mixed capitals are left as typed, but a place name does not begin with a
  // small letter: "nagano, Japan", "ciudad la Habana". Only a letter in the
  // first position, so the apostrophe of "'s Gravenhage" keeps its "s".
  return tidied.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase()) || null;
}

/**
 * Words that stay lower case inside a place name: "Rio de Janeiro", not "Rio De
 * Janeiro". Kept deliberately small — every entry is one that actually occurs
 * in the published data.
 */
const PLACE_PARTICLES = new Set(['de', 'del', 'di', 'da', 'do', 'la', 'le', 'el', 'y']);

/**
 * Title-case a place that arrived with no capitals at all.
 *
 * A particle is only left alone **between** two other words. That position test
 * is doing real work, because the same two letters are a particle in the middle
 * and something else at either end: "el" is a particle in "Yacoub el Mansour"
 * and the start of "El Jadida", and a trailing token is far more likely to be a
 * region or country than a preposition. First and last are therefore always
 * capitalised, which is also what makes this safe to run on a one-word value.
 */
function titleCasePlace(value: string): string {
  const words = value.split(' ');
  return words
    .map((word, i) => {
      const interior = i > 0 && i < words.length - 1;
      if (interior && PLACE_PARTICLES.has(word)) return word;
      return titleCaseWord(word);
    })
    .join(' ');
}

/**
 * Which timeline narrowings a player has anything for.
 *
 * Read from the deduplicated results rather than the raw rows, so it agrees
 * exactly with what expanding a season will show — a filter that offers a chip
 * and then renders an empty list is worse than no chip.
 *
 * `tour-podium` asks for ranks 1-3; the other two ask only that the player was
 * there. That asymmetry is the point: 412 of the 488 published Olympians never
 * medalled, and they are precisely the careers this control exists to make
 * legible.
 */
export function timelineFiltersByPlayer(
  results: ReadonlyMap<number, ResultEntry[]>,
  tournaments: ReadonlyMap<string, Tournament>,
): Map<number, TimelineFilter[]> {
  const out = new Map<number, TimelineFilter[]>();
  for (const [player, entries] of results) {
    let olympics = false;
    let worlds = false;
    let podium = false;
    for (const [no, , rank] of entries) {
      const tier = tournaments.get(String(no))?.tier;
      if (tier === 'olympics') olympics = true;
      else if (tier === 'world-champs') worlds = true;
      // TOUR_TIERS, not 'world-tour' alone: the tour is two tiers, and the
      // Beach Pro Tour is the whole of it from 2022 on. This has to be the same
      // set `aggregateTourPodiums` uses, or the chip and the Tour podiums tile
      // beside it would be counting different events.
      else if (tier && TOUR_TIERS.has(tier) && rank >= 1 && rank <= 3) podium = true;
    }
    const filters: TimelineFilter[] = [];
    if (olympics) filters.push('olympics');
    if (worlds) filters.push('world-champs');
    if (podium) filters.push('tour-podium');
    if (filters.length) out.set(player, filters);
  }
  return out;
}

/**
 * How many Olympic Games each player competed at.
 *
 * The card has always had an Olympics tile, but it was drawn from the medal
 * tally, so it appeared for 76 players and vanished for the other 412 — a tile
 * headed "Olympics" absent for 84.4% of the people who went to the Olympics.
 * Martin Alejo Conde has four Games and no tile at all. Being an Olympian is
 * the achievement; the medal is a separate one.
 *
 * Counted over distinct tournaments rather than result rows. A player has one
 * entry per Games in practice, but the pair is what a row records, and nothing
 * upstream guarantees a player is never entered twice — counting rows would
 * turn that into a second Games.
 *
 * Deliberately not extended to the World Championships. That reaches 1,359
 * players against 488 here, and a first-round exit twice over is not the same
 * kind of fact; the Worlds tile stays a medal tally.
 */
export function olympicGamesByPlayer(
  results: ReadonlyMap<number, ResultEntry[]>,
  tournaments: ReadonlyMap<string, Tournament>,
): Map<number, number> {
  const out = new Map<number, number>();
  for (const [player, entries] of results) {
    const games = new Set<number>();
    for (const [no] of entries) {
      if (tournaments.get(String(no))?.tier === 'olympics') games.add(no);
    }
    if (games.size > 0) out.set(player, games.size);
  }
  return out;
}

/**
 * A name field with a competition status stripped off it.
 *
 * Six VIS player records carry `SUSPENDED` inside the name itself — appended to
 * `LastName` ("Hovland  SUSPENDED"), and standing alone as the whole of
 * `TeamName` ("Suspended"). All six are American men whose careers ran through
 * the AVP-era disputes of the mid-nineties, and all six reach our graph: five
 * of them are labelled **"Suspended"** on the USA-M graph today, Tim Hovland
 * among them, because `TeamName` is where the short label comes from.
 *
 * Measured over all 131,072 VIS player records, `SUSPENDED` is the only
 * competition status written into a name. The other 19 records whose names read
 * as annotations rather than people are test and dummy accounts, and those are
 * dropped outright by `isTestAccount` rather than tidied here. That is why this
 * strips one word and not a family of them: one word is what the data has.
 */
/**
 * Whether a player record is one of FIVB's own test or dummy accounts.
 *
 * 19 of the 131,072 records are these: "Dummy1 Dummy1", "Test player Test
 * player", "Dev-Test-Firstname Dev-Test-Lastname", "TEST LVF TEST LVF", spread
 * across twelve federations. They are not inert. **10 of the 19 carry team
 * rows**, with real placements — `Dummy2 Dummy2` (157369) has twelve of them,
 * finishing 5th at `NAUT1419` and 13th at `NAUT0821`.
 *
 * None of them has ever reached the published graph, but until this existed
 * nothing was aiming at that: every one of their events is a `Type` 15 national
 * tour stop or a `Type` 35 event named "Test NC2", so §1's tier filter was
 * keeping `Dummy2` off the site as a side effect of a decision about
 * *tournaments*. Widening the admitted types would have published them.
 *
 * **Matched on the name alone, never on `TeamName`.** That boundary is the
 * whole risk in this function, and it is not hypothetical: Erika Riedl (135343,
 * JAM) is a real athlete whose `TeamName` is "Riedl-Test". Reading that field
 * here drops her; reading only the name drops exactly the 19 and nobody else,
 * measured over the full player list.
 *
 * The word boundaries do the rest of the work. `\d*` catches the numbered
 * variants without letting the match run into a name — "Testa", "Teste",
 * "Contesta" and "Dummett" are all real surnames that a looser pattern takes.
 */
export function isTestAccount(name: string): boolean {
  return /(?<!\p{L})(dummy|test)\d*(?!\p{L})/iu.test(name);
}

function stripCompetitionStatus(value: string): string {
  return value.replace(/(?<!\p{L})SUSPENDED(?!\p{L})/giu, '');
}

/**
 * A name field that is nothing but dots says "we do not know this name". It is
 * blanked here so it is never printed as one.
 *
 * 37 of the 131,180 player records carry a `FirstName` of exactly `"..."`, and
 * **30 of them publish**: `... Guerber`, `... Grimalt`, `... Tatsukawa`. Every
 * one is a low-numbered record from the hand-entered seasons with no
 * `Birthdate` — the same era, and the same missing-person shape, as the
 * mis-resolved entries in quirks §18.
 *
 * Left in, the placeholder is not inert:
 *
 *  - it headlines the player card and every search row;
 *  - `initials()` takes the dot for a given-name initial and draws ".G" in the
 *    avatar, where a surname-only name would correctly give "G";
 *  - and `.` sorts before every letter, so all 30 sit at the very top of any
 *    alphabetical listing of the archive. The first thirty names a reader
 *    meets are thirty records with no name.
 *
 * The graph label was already right — `shortName` draws the surname — which is
 * exactly why this survived: the nodes look fine and only the card, the search
 * and the sort carry it.
 *
 * **Tested on the whole field, never stripped as a substring**, and that is the
 * entire risk in this function. 536 records carry a single dot inside a real
 * name — `N. Aihara`, `Jean C. Gaston`, `Christopher St. John "Sinjin" Smith`,
 * `Adam "A.J." Johnson` — so a rule that removed dots rather than testing the
 * field would damage 536 names to repair 37.
 *
 * The ellipsis character is admitted alongside the three-dot form for the same
 * reason the test is anchored: it costs nothing and cannot reach a real name.
 * Only `"..."` occurs in the archive today; `…` appears in two records, but as
 * encoding damage inside real surnames (`M…Ttus`, `B…Hme`), which keeps its
 * letters and so is never matched here.
 */
function blankUnknownName(value: string): string {
  return /^[.…]+$/u.test(value.trim()) ? '' : value;
}

/**
 * A `TeamName` that is a note to whoever maintains the record, blanked so it
 * is never drawn as the player's label.
 *
 * 23 of the 133,202 VIS player records (8 November 2026) use `TeamName` for
 * this: "Duplicate of 134594" (nine of them), "TO BE DELETED" (four),
 * "WRONG", "Wrong DOB", "Error - delete user", "DUPLICATE - DO NOT USE! ",
 * and "###DO NOT USE###". One reaches the published graph: Saaga Malosa
 * (161781, TUV) was labelled "###DO NOT USE###" on his node, his card and in
 * search. His twin record, 190081, says "Malosa" and has no admitted results,
 * so the note sits on the record that carries the results; blanking it gives
 * him the surname, which is what the twin says.
 *
 * `TeamName` only. Names are not read here, and the pattern is the five notes
 * the field actually holds rather than every word an editor might use, so it
 * matches exactly those 23 records and nothing else, measured over the full
 * player list. Word boundaries keep it off any real name that contains one of
 * the words.
 */
export function isEditingNote(teamName: string): boolean {
  return /(?<!\p{L})(duplicate|do not use|to be deleted|delete user|wrong)(?!\p{L})/iu.test(teamName);
}

function fullName(row: VisRow): string {
  const first = blankUnknownName(stripCompetitionStatus((row.FirstName ?? '').trim()));
  const last = blankUnknownName(stripCompetitionStatus((row.LastName ?? '').trim()));
  // Tidied as one string rather than field by field, so the shout test sees the
  // whole name: "Katharina HETZENDORFER" is a marked surname, but a LastName of
  // "HETZENDORFER" on its own looks like a name that simply shouts.
  const joined = tidyName(`${first} ${last}`);
  const team = row.TeamName ?? '';
  return joined || (isEditingNote(team) ? '' : tidyName(stripCompetitionStatus(team))) || `Player ${row.No}`;
}

/**
 * The name a player competes under. VIS `TeamName` holds it ("Emanuel"), but it
 * is not always populated — fall back to the surname, then the full name.
 */
function shortName(row: VisRow, full: string): string {
  // A `TeamName` of nothing but "Suspended" is emptied by the strip, and an
  // editing note is emptied outright, so both fall through to the surname the
  // same way an unpopulated one does.
  const raw = row.TeamName ?? '';
  const team = isEditingNote(raw) ? '' : tidyName(blankUnknownName(stripCompetitionStatus(raw)));
  if (team) return team;
  // From the raw field rather than sliced out of `full`, which is already
  // tidied and may have been title-cased as part of a longer name.
  const last = tidyName(blankUnknownName(stripCompetitionStatus(row.LastName ?? '')));
  return last || full;
}

export function normalisePlayers(rows: VisRow[]): Map<number, Player> {
  const out = new Map<number, Player>();
  for (const row of rows) {
    const id = Number(row.No);
    if (!Number.isFinite(id) || id <= 0) continue;
    // VIS encodes gender as 0 = men, 1 = women. Anything else is unusable for a
    // gendered graph, so those players are dropped at slice time.
    const gender: Gender | null = row.Gender === '0' ? 'M' : row.Gender === '1' ? 'W' : null;
    if (!gender) continue;
    const rawFederation = (row.FederationCode ?? '').trim().toUpperCase();
    if (EXCLUDED_FEDERATIONS.has(rawFederation)) continue;
    const dob = (row.Birthdate ?? '').trim();
    const name = fullName(row);
    // After `fullName`, so the check sees the same string a reader would.
    if (isTestAccount(name)) continue;
    out.set(id, {
      id,
      name,
      short: shortName(row, name),
      gender,
      federation: FEDERATION_ALIASES[rawFederation] ?? rawFederation,
      dob: /^\d{4}-\d{2}-\d{2}$/.test(dob) && !dob.startsWith('0001') ? dob : null,
      height: toCentimetres(row.Height),
      weight: toKilograms(row.Weight),
      birthPlace: tidyBirthPlace(row.BirthPlace),
      // VIS also has an `IsActive` flag, deliberately not carried through: it is
      // not beach-specific (it tracks a player's overall FIVB registration
      // across beach/indoor/snow) and is not reliably updated for retired
      // athletes. Cross-checked against this dataset: 66% of players it flags
      // active have no qualifying beach tournament in the last 5+ seasons.
    });
  }
  return out;
}

// --- Stage 3 aggregation ---------------------------------------------------

export interface AggregateResult {
  partnerships: Map<string, Partnership>;
  /** player id -> set of qualifying tournament numbers entered. */
  appearances: Map<number, Set<string>>;
  /**
   * player id -> every tournament they played, most recent first. The same
   * rows as `partnerships`, kept individually instead of summed: this is what
   * turns a season on the card from "7 with Ricardo" into the seven events.
   */
  results: Map<number, ResultEntry[]>;
  rejects: RejectCounts;
  /**
   * player id -> season -> federation code -> how many times.
   *
   * Counted only from rows where VIS listed the player first — the nearest
   * thing to a *player's* own federation a team row offers, since a mixed pair
   * carries one code and it usually follows player 1.
   *
   * "Usually" is the honest word. §6c measures it at 207 of 296 (69.9%) on
   * mixed rows, so 30.1% follow player 2 instead. It is far safer than it
   * sounds for this use: the overwhelming majority of rows are *not* mixed,
   * and on those both players share the code, so reading it as player 1's is
   * trivially right. The 69.9% bites only where a player's rows are mostly
   * mixed — Gisi being the extreme, which is why she stays unresolved.
   */
  ownFederation: Map<number, Map<number, Map<string, number>>>;
  /**
   * Tournament number -> every team that played it, keyed by pair so the
   * duplicate registrations VIS keeps collapse to one row.
   *
   * Collected here rather than derived afterwards from `results`, and that is
   * the point of it. `results` has already lost the team's own
   * `FederationCode`, and rebuilding the field from it would mean re-deciding
   * every filter this loop applies — the tournament scope, the missing and
   * unknown players, and §3's never-played rule. A classification that
   * disagreed with the timeline it opens from would be worse than none.
   */
  classifications: Map<string, Map<string, ClassificationTeam>>;
}

/**
 * Most recent first, matching the card's timeline: season, then when in the
 * season the event started, then tournament number as a stable tie-break.
 *
 * A season's undated events sort last rather than first. `startOffset` is
 * missing only on malformed dates, so this is a handful of rows, but "unknown"
 * belonging at the top of a chronological list would be the wrong default —
 * and comparing `null` explicitly avoids the NaN a stand-in infinity produces
 * when two undated events meet.
 */
export function orderResults(entries: ResultEntry[], tournaments: Map<string, Tournament>): ResultEntry[] {
  const meta = (no: number) => tournaments.get(String(no));
  return [...entries].sort((x, y) => {
    const a = meta(x[0]);
    const b = meta(y[0]);
    if ((a?.season ?? 0) !== (b?.season ?? 0)) return (b?.season ?? 0) - (a?.season ?? 0);
    const sa = a?.startOffset ?? null;
    const sb = b?.startOffset ?? null;
    if (sa !== sb) {
      if (sa === null) return 1;
      if (sb === null) return -1;
      return sb - sa;
    }
    return y[0] - x[0];
  });
}

/**
 * Collapse team entries into weighted partnership edges.
 *
 * One entry row = +1 tournament for the pair, except that a pair entering both
 * the qualification and the main draw of the same tournament produces two rows
 * and must count once — hence the tournament *set* rather than a counter.
 */
export function aggregatePartnerships(
  teamRows: VisRow[],
  tournaments: Map<string, Tournament>,
  players: Map<number, Player>,
): AggregateResult {
  const partnerships = new Map<string, Partnership>();
  const appearances = new Map<number, Set<string>>();
  /**
   * Keyed by `tournament:partner` inside each player so a pair that entered
   * the qualification *and* the main draw of one event collapses to a single
   * row — the same double-registration the `tournaments` set above absorbs.
   * Two pairs in the whole archive; the main-draw placement is the result, so
   * the higher rank wins.
   *
   * Not keyed by tournament alone: 43 players have two played rows in one
   * event with *different* partners, and both are real entries the partner
   * list already counts on both pairings. Collapsing those would leave a
   * season's expanded rows short of the tallies above them.
   */
  const results = new Map<number, Map<string, ResultEntry>>();
  /**
   * Federation codes seen on a pair's team rows, keyed `pair@tournament`.
   *
   * Collected *before* the Rank filter below, which is the whole point. VIS
   * keeps superseded registrations, and when a pair is entered twice for one
   * event the surviving row is not always the one telling the truth about the
   * federation: Taiana Lima's 2010 Gstaad and Stare Jablonki entries exist
   * twice each, once BRA with a blank Rank and once AZE with a real one. The
   * blank-Rank rows are rejected as "did not play" — so before this, the only
   * federation the resolver ever saw for those events was AZE, and a Brazilian
   * legend was published as Azerbaijani with nothing to disagree with.
   */
  const fedCodesByPair = new Map<string, Set<string>>();
  /**
   * The full field of each tournament, keyed `tournament -> pair`.
   *
   * Populated after the Rank filter, unlike `fedCodesByPair` above: a team
   * that never played is not part of the classification, which is the same
   * rule the timeline and every tally on the card already follow.
   */
  const classifications = new Map<string, Map<string, ClassificationTeam>>();
  /**
   * Each player's own federation by season, counted only from rows where VIS
   * listed them first. See the capture below for why that is the only place
   * this can come from.
   */
  const ownFederation = new Map<number, Map<number, Map<string, number>>>();
  const rejects: RejectCounts = {
    missingPlayer: 0,
    selfPair: 0,
    unknownPlayer: 0,
    outOfScopeTournament: 0,
    duplicateEntry: 0,
    didNotPlay: 0,
  };

  const noteAppearance = (id: number, tournamentNo: string) => {
    let set = appearances.get(id);
    if (!set) appearances.set(id, (set = new Set()));
    set.add(tournamentNo);
  };

  /**
   * One team in one tournament's field.
   *
   * Breaks a tie between duplicate rows exactly as `noteResult` does — the
   * larger rank wins — so a team cannot appear at one placement on the card's
   * timeline and another in the classification the timeline opens. Larger
   * looks like the worse result and is the right choice: the competing values
   * are a real placement and a negative elimination code, and `9 > -25`.
   */
  const noteTeam = (
    tournamentNo: string,
    a: number,
    b: number,
    rank: number,
    federation: string,
  ) => {
    let field = classifications.get(tournamentNo);
    if (!field) classifications.set(tournamentNo, (field = new Map()));
    const key = pairKey(a, b);
    const existing = field.get(key);
    if (!existing || rank > existing[0]) {
      field.set(key, [rank, Math.min(a, b), Math.max(a, b), federation]);
    }
  };

  const noteResult = (self: number, partner: number, tournamentNo: string, rank: number) => {
    let byKey = results.get(self);
    if (!byKey) results.set(self, (byKey = new Map()));
    const key = `${tournamentNo}:${partner}`;
    const existing = byKey.get(key);
    if (!existing || rank > existing[2]) byKey.set(key, [Number(tournamentNo), partner, rank]);
  };

  for (const row of teamRows) {
    const tournamentNo = (row.NoTournament ?? '').trim();
    const tournament = tournaments.get(tournamentNo);
    if (!tournament) {
      rejects.outOfScopeTournament++;
      continue;
    }

    const a = Number(row.NoPlayer1);
    const b = Number(row.NoPlayer2);
    // Withdrawals and placeholder entries show up with one side missing or zero.
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
      rejects.missingPlayer++;
      continue;
    }
    if (a === b) {
      rejects.selfPair++;
      continue;
    }
    if (!players.has(a) || !players.has(b)) {
      rejects.unknownPlayer++;
      continue;
    }

    // VIS keeps a team's registration row even after it's superseded: a pair
    // registers, one side pulls out before the event and re-registers with a
    // different partner, and the original row is never deleted — just marked
    // Rank 0 ("has not played the tournament", per FIVB's own field
    // description). Filtering on that, not on Status, is what actually tells
    // "never competed" apart from "competed and has a real result": a team
    // that plays into the tournament and can't finish (an injury retirement,
    // even in the very last match) still keeps its bracket placement and a
    // real Rank — Status alone doesn't distinguish these, Rank does. Negative
    // Rank values (qualification/quota eliminations) are real participation
    // and are kept; `Number('')` also happens to be 0, which is exactly right
    // for a blank Rank on a row that was never played.
    // Before the Rank filter: a rejected row is still evidence about which
    // federation the entry was made under. See fedCodesByPair.
    const stamped = (row.FederationCode ?? '').trim().toUpperCase();
    if (stamped) {
      const fedKey = `${pairKey(a, b)}@${tournamentNo}`;
      let codes = fedCodesByPair.get(fedKey);
      if (!codes) fedCodesByPair.set(fedKey, (codes = new Set()));
      codes.add(stamped);

      // The same code, filed under whoever VIS listed *first* on the row.
      //
      // This is the only per-player federation signal in the data, and it
      // exists because of §6c: a team gets one code, and on a mixed pair that
      // code follows player 1 about seven times in ten (207 of 296 measured;
      // the rest follow player 2). So a row where a player is listed first says
      // something about *them*; a row where they are listed second says
      // something about their partner. `pair.a`/`pair.b` are the numeric
      // minimum and maximum and cannot answer this, which is why it is
      // captured here rather than derived later.
      const first = Number(row.NoPlayer1);
      const season = tournament.season;
      if (Number.isFinite(first) && first > 0) {
        let seasons = ownFederation.get(first);
        if (!seasons) ownFederation.set(first, (seasons = new Map()));
        let tally = seasons.get(season);
        if (!tally) seasons.set(season, (tally = new Map()));
        tally.set(stamped, (tally.get(stamped) ?? 0) + 1);
      }
    }

    const rank = rankOf(row);
    if (rank === null) {
      rejects.didNotPlay++;
      continue;
    }

    noteAppearance(a, tournamentNo);
    noteAppearance(b, tournamentNo);
    noteResult(a, b, tournamentNo, rank);
    noteResult(b, a, tournamentNo, rank);
    noteTeam(tournamentNo, a, b, rank, stamped);

    const key = pairKey(a, b);
    let pair = partnerships.get(key);
    if (!pair) {
      partnerships.set(
        key,
        (pair = {
          a: Math.min(a, b),
          b: Math.max(a, b),
          tournaments: new Set(),
          firstSeason: tournament.season,
          lastSeason: tournament.season,
          fedCodes: new Map(),
          best: null,
        }),
      );
    }
    if (pair.tournaments.has(tournamentNo)) rejects.duplicateEntry++;
    pair.tournaments.add(tournamentNo);
    pair.firstSeason = Math.min(pair.firstSeason, tournament.season);
    pair.lastSeason = Math.max(pair.lastSeason, tournament.season);
  }

  // Hand each partnership the codes gathered above, for the events it kept.
  for (const [key, pair] of partnerships) {
    for (const no of pair.tournaments) {
      const codes = fedCodesByPair.get(`${key}@${no}`);
      if (codes) pair.fedCodes.set(no, codes);
    }
  }

  const ordered = new Map(
    [...results].map(([id, byKey]) => [id, orderResults([...byKey.values()], tournaments)]),
  );
  for (const [key, best] of bestFinishByPair(ordered)) {
    const pair = partnerships.get(key);
    if (pair) pair.best = best;
  }

  return { partnerships, appearances, results: ordered, rejects, ownFederation, classifications };
}

/**
 * Each pair's best main-draw placement, keyed by `pairKey`.
 *
 * Deliberately derived from the finished result rows rather than accumulated
 * in the loop above, so that "best 5th" is provably the minimum of the rows a
 * reader sees when they expand the seasons underneath it. The loop's own
 * `noteResult` collapses a pair entered twice for one event and keeps the
 * *higher* rank — the main draw over the qualification it came through — and a
 * best-so-far tracked alongside it would have already banked the discarded
 * number. Two events in the archive are in that position.
 *
 * Only positive ranks count. Zero never arrives (§3 rejects it upstream), and
 * negatives are eliminations before the main draw rather than placements
 * within it — a pair whose every entry ended in qualification has no best
 * finish, which is a different statement from "finished last" and is published
 * as absent rather than as a number.
 *
 * `Number.isFinite` rather than the `rank > 0` that reads as sufficient: a row
 * with no `Rank` attribute at all parses to `NaN`, every comparison against it
 * is false, and `NaN <= 0` being false is enough to walk a missing rank
 * straight past a `continue` and publish it as this pair's best result. The
 * §3 filter upstream does not catch it either, because it tests `=== 0`.
 */
export function bestFinishByPair(results: Map<number, ResultEntry[]>): Map<string, number> {
  const best = new Map<string, number>();
  for (const [self, entries] of results) {
    for (const [, partner, rank] of entries) {
      if (!Number.isFinite(rank) || rank <= 0) continue;
      const key = pairKey(self, partner);
      const current = best.get(key);
      if (current === undefined || rank < current) best.set(key, rank);
    }
  }
  return best;
}

// --- Stage 4 slicing -------------------------------------------------------

export interface Slice {
  country: string;
  gender: Gender;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/**
 * Group players into country x gender slices and keep only edges whose *both*
 * endpoints fall inside the slice.
 *
 * Strict slicing drops cross-national partnerships entirely. Measured against
 * the live FIVB archive that is ~1% of all partnerships, which is why it is a
 * reasonable simplification rather than a silent hole.
 */
/**
 * Partnerships the slicing throws away, indexed by each player in them.
 *
 * `sliceByCountryAndGender` keeps an edge only when both endpoints land in the
 * same country x gender bucket, so a pair split across federations vanishes
 * from the graph entirely — from *both* countries, since neither slice
 * contains both players. That is right for the graph and wrong for the player:
 * a career built with foreign partners reads on the card as no career at all.
 *
 * Around 0.8% of partnerships, but concentrated. A player who changes
 * federation keeps their new country and loses every partnership they made
 * under the old one, all in a single refresh — Karen Noppen moved
 * BDI to NED on 16 August 2026 and went from two partners to none.
 *
 * Returned per player rather than per pair because that is how the card reads
 * it, and sorted the same way the in-slice partner list is: most tournaments
 * together first, then name.
 */
/**
 * A partnership's tournaments, grouped into per-season tallies.
 *
 * Shared by the graph's edges and by the away partners below, which is the
 * point: the player card renders both through the same timeline, so a season
 * tally computed two ways would be two ways for them to disagree.
 *
 * The offset marks the pair's *last* event that season rather than their first,
 * because the card lists seasons newest first and the rows inside one have to
 * run the same way or the reading order jumps at every season boundary.
 */
export function seasonTallies(
  tournamentNumbers: Iterable<string>,
  tournaments: Map<string, Tournament>,
): SeasonTally[] {
  const perSeason = new Map<number, { n: number; latest: number | null }>();
  for (const t of tournamentNumbers) {
    const tournament = tournaments.get(t);
    const season = tournament?.season ?? 0;
    if (season <= 0) continue;
    const row = perSeason.get(season);
    const start = tournament?.startOffset ?? null;
    if (!row) {
      perSeason.set(season, { n: 1, latest: start });
    } else {
      row.n++;
      if (start !== null && (row.latest === null || start > row.latest)) row.latest = start;
    }
  }
  return [...perSeason]
    .sort((x, y) => x[0] - y[0])
    .map(([season, { n, latest }]): SeasonTally => (latest === null ? [season, n] : [season, n, latest]));
}

export function awayPartnersByPlayer(
  partnerships: Map<string, Partnership>,
  players: Map<number, Player>,
  tournaments: Map<string, Tournament>,
  ownFederation: Map<number, Map<number, Map<string, number>>>,
  conflicts: FederationConflict[] = [],
): Map<number, AwayPartner[]> {
  const out = new Map<number, AwayPartner[]>();
  const sliceKey = (p: Player) => `${p.federation}-${p.gender}`;

  /**
   * How often each code appears across a pair's *unambiguous* entries in one
   * season — the evidence that settles a disagreeing duplicate. Built from
   * every partnership, not just the away ones, so a pair's own record can vouch
   * for them even when the conflicting event is their only cross-federation
   * one.
   */
  const seasonEvidence = new Map<string, Map<string, number>>();
  for (const pair of partnerships.values()) {
    for (const [no, codes] of pair.fedCodes) {
      if (codes.size !== 1) continue;
      const season = tournaments.get(no)?.season;
      if (!season) continue;
      for (const id of [pair.a, pair.b]) {
        const key = `${id}:${season}`;
        let tally = seasonEvidence.get(key);
        if (!tally) seasonEvidence.set(key, (tally = new Map()));
        const code = [...codes][0]!;
        tally.set(code, (tally.get(code) ?? 0) + 1);
      }
    }
  }

  /**
   * A player's own federation in a season, from the rows where VIS listed them
   * first — the closest a team row comes to naming that player's own
   * federation (§6c, and see `ownFederation` for how close that is).
   *
   * Falls back to the nearest season they have a record for, because a player
   * does not change federation for one event and back: a partnership in 2003
   * is corroborated by that player being Italian in 2002 and 2004. Returns
   * null when they were never listed first at all, which is 31.5% of players —
   * and null means "cannot corroborate", never "disagrees".
   */
  const ownFedAt = (id: number, season: number): string | null => {
    const seasons = ownFederation.get(id);
    if (!seasons) return null;
    let best: string | null = null;
    let bestDistance = Infinity;
    let bestCount = 0;
    for (const [year, tally] of seasons) {
      const distance = Math.abs(year - season);
      if (distance > bestDistance) continue;
      for (const [code, count] of tally) {
        if (distance < bestDistance || count > bestCount) {
          best = code;
          bestDistance = distance;
          bestCount = count;
        }
      }
    }
    return best;
  };

  /** The federation a pair represented, season by season. */
  const spansFor = (pair: Partnership): [number, string][] => {
    const bySeason = new Map<number, string>();
    for (const [no, codes] of pair.fedCodes) {
      const season = tournaments.get(no)?.season;
      if (!season) continue;
      const evidence = new Map<string, number>();
      for (const id of [pair.a, pair.b]) {
        for (const [code, n] of seasonEvidence.get(`${id}:${season}`) ?? []) {
          evidence.set(code, (evidence.get(code) ?? 0) + n);
        }
      }
      const resolved = resolveFederation([...codes], evidence);
      if (!resolved) continue;
      if (resolved.why !== 'only') {
        conflicts.push({
          tournament: no,
          a: pair.a,
          b: pair.b,
          season,
          saw: [...codes].sort(),
          chose: resolved.code,
          why: resolved.why,
        });
      }
      // Seasons hold one code: a pair does not change federation mid-season
      // in this data, and where two events in one season disagree the later
      // read wins, which is the same order the spans are read in.
      bySeason.set(season, resolved.code);
    }
    return federationSpans(bySeason);
  };

  for (const pair of partnerships.values()) {
    const a = players.get(pair.a);
    const b = players.get(pair.b);
    if (!a || !b || !a.federation || !b.federation) continue;
    if (sliceKey(a) === sliceKey(b)) continue; // in-slice: the graph has it

    const spans = spansFor(pair);

    for (const [self, other] of [
      [a, b],
      [b, a],
    ] as const) {
      // Only claim a federation for the partnership where *both* players'
      // own records agree with it.
      //
      // `spansFor` returns the code stamped on the team row, and on a mixed
      // pair that code describes one player rather than the pair (§6c) — so on
      // Gisi Gavio's card it said her Italian partners represented Brazil, and
      // the flag pair rendered from it read as a transfer none of them made.
      //
      // Measured on the published rows, the filter drops 154 spans: 100 where a
      // player's own record names a *different* federation, so the claim was
      // simply wrong, and 54 where nobody disagrees and one side merely has no
      // record. Away rows carrying a federation go 221 -> 111, and rows drawing
      // a transfer arrow 116 -> 58.
      //
      // Symmetric on purpose, and an asymmetric version of this was wrong.
      // Checking only the partner looks like it gives a pleasingly different
      // answer per direction — nothing about Cicola on Gisi's card, but Gisi
      // still Brazilian on Cicola's. That second half is the code vouching for
      // itself: Gisi is listed first on all fifteen of her rows, is never
      // listed second, and never once partnered a Brazilian, so every row
      // saying BRA is a row whose BRA came from her being player 1 on it.
      // There is no independent evidence of her federation in this data at
      // all, and a rule that produces one is measuring its own input.
      //
      // Requiring both sides also makes the field mean what it says. "The
      // federation the pair represented" is only true of a pair who were both
      // in it; where they were not, there is no such federation to name.
      //
      // What this is *not* is proof the surviving codes are historically true.
      // Both sides of the test read the same field, written by the same people,
      // and §6d measures how little independence there is between two rows: the
      // biggest single write covers 21,580 rows spanning 1996 to 2024, 303 bulk
      // writes rewrite rows a decade or more apart in one operation, and 60.0%
      // of players have their whole player-1 record written in one transaction
      // — Gisi's fifteen rows among them. Rows concurring is usually one
      // assertion consulted repeatedly. So this catches rows that *disagree*,
      // which is the case that produced the 31 false transfers, and it cannot
      // catch a code that was wrong, or retroactively made wrong, everywhere at
      // once. Only a source outside VIS could.
      //
      // Silence is the fallback, not a guess. A row with no span shows the
      // partner's current federation and nothing about the past, which is
      // exactly what we know.
      const corroborated = spans.filter(
        ([season, code]) => ownFedAt(self.id, season) === code && ownFedAt(other.id, season) === code,
      );
      const list = out.get(self.id) ?? [];
      list.push({
        id: other.id,
        name: other.name,
        fed: other.federation,
        gender: other.gender,
        t: pair.tournaments.size,
        f: pair.firstSeason,
        l: pair.lastSeason,
        s: seasonTallies(pair.tournaments, tournaments),
        at: corroborated.length > 0 ? corroborated : undefined,
        ...(pair.best === null ? {} : { r: pair.best }),
      });
      out.set(self.id, list);
    }
  }

  for (const list of out.values()) {
    list.sort((x, y) => y.t - x.t || x.name.localeCompare(y.name));
  }
  return out;
}

export function sliceByCountryAndGender(
  partnerships: Map<string, Partnership>,
  appearances: Map<number, Set<string>>,
  players: Map<number, Player>,
  tournaments: Map<string, Tournament>,
  minNodes = 2,
): Slice[] {
  const seasonOf = (t: string) => tournaments.get(t)?.season ?? 0;

  // Bucket every player that actually entered a qualifying tournament.
  const buckets = new Map<string, GraphNode[]>();
  const bucketOf = new Map<number, string>();

  for (const [id, entered] of appearances) {
    const player = players.get(id);
    if (!player || !player.federation) continue;
    const key = `${player.federation}-${player.gender}`;
    const seasons = [...entered].map(seasonOf).filter((s) => s > 0);
    if (seasons.length === 0) continue;

    let list = buckets.get(key);
    if (!list) buckets.set(key, (list = []));
    list.push({
      id,
      name: player.name,
      short: player.short,
      tournaments: entered.size,
      first: Math.min(...seasons),
      last: Math.max(...seasons),
    });
    bucketOf.set(id, key);
  }

  const edgesByBucket = new Map<string, GraphEdge[]>();
  for (const pair of partnerships.values()) {
    const ka = bucketOf.get(pair.a);
    const kb = bucketOf.get(pair.b);
    if (!ka || ka !== kb) continue; // cross-country or cross-gender: dropped
    let list = edgesByBucket.get(ka);
    if (!list) edgesByBucket.set(ka, (list = []));

    // Per-season breakdown, derived here rather than tracked through
    // aggregation: the pair's tournament numbers are already in hand and the
    // tournament lookup is already needed for the nodes above, so this costs
    // one pass over a set that has a median size of 1.
    //
    // Each season carries a count *and* when in that season the pair last
    // played. The count alone cannot order two partners within one year, and
    // ordering by volume put the wrong name first in 38% of the archive's
    // 5,891 shared seasons — a one-off fill-in ranked above the partner
    // somebody actually switched to.
    //
    // The *last* event rather than the first, because the card lists seasons
    // newest first and the rows inside one have to run the same way or the
    // reading order jumps at every season boundary. In a newest-first list a
    // partnership belongs where it was most recently played, which is also
    // what puts a partner carried into the following season directly beneath
    // their row in it.
    list.push({
      a: pair.a,
      b: pair.b,
      t: pair.tournaments.size,
      f: pair.firstSeason,
      l: pair.lastSeason,
      s: seasonTallies(pair.tournaments, tournaments),
      ...(pair.best === null ? {} : { r: pair.best }),
    });
  }

  const slices: Slice[] = [];
  for (const [key, nodes] of buckets) {
    if (nodes.length < minNodes) continue;
    const split = key.lastIndexOf('-');
    const country = key.slice(0, split);
    const gender = key.slice(split + 1) as Gender;
    // Sorted by id — an immutable key — rather than tournament count: this is
    // the order written to disk, and every consumer (the app's table, the
    // graph's label picker, the prerendered page) already re-sorts by
    // whatever it actually needs. Sorting by a mutable field here instead
    // would mean a single player entering one more tournament reorders the
    // whole array, turning a one-line data change into a full-file diff.
    nodes.sort((x, y) => x.id - y.id);
    const edges = (edgesByBucket.get(key) ?? []).sort((x, y) => x.a - y.a || x.b - y.b);
    slices.push({ country, gender, nodes, edges });
  }
  slices.sort((x, y) => x.country.localeCompare(y.country) || x.gender.localeCompare(y.gender));
  return slices;
}
