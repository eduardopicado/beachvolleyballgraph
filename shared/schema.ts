/**
 * The published data contract (`/v1/`). Shared verbatim by the ingest pipeline
 * and the web app so the two can never drift.
 *
 * Keys on `edges` are deliberately short (`a`/`b`/`t`) — edges dominate file
 * size and terse keys are a ~30% saving for free.
 */

export const DATA_VERSION = 'v1';

export type Gender = 'M' | 'W';

/** Competition tiers we consider "FIVB international". See ingest/tiers.ts. */
export type Tier = 'olympics' | 'world-champs' | 'world-tour' | 'beach-pro-tour' | 'age-group-wch';

export interface GraphNode {
  /** FIVB player number — the stable identity across the whole dataset. */
  id: number;
  /** Display name, "First Last". */
  name: string;
  /**
   * Competition name — what the player is actually known as in the sport
   * ("Emanuel", "Alison"). Used for graph labels, where full names of the
   * "Paulo Roberto Moreira da Costa" sort would bury the graph.
   */
  short: string;
  /** Count of qualifying tournaments entered. Drives node size. */
  tournaments: number;
  /** Season of first qualifying entry. */
  first: number;
  /** Season of most recent qualifying entry. */
  last: number;
}

/**
 * One season of a partnership: `[season, tournaments together, startOffset?]`.
 *
 * A tuple rather than an object because these are the most numerous values in
 * the published data — there are more of them than there are partnerships.
 *
 * `startOffset` is days from 1 January of that season to the first event the
 * pair played in it, and exists only to order two partners *within* one year.
 * An offset rather than a calendar date so it stays two or three digits, and
 * signed so a December event opening a southern season still sorts before the
 * following January's. Absent when the tournament carried no usable date.
 */
export type SeasonTally =
  | [season: number, tournaments: number]
  | [season: number, tournaments: number, startOffset: number];

export interface GraphEdge {
  a: number;
  b: number;
  /** Number of qualifying tournaments this pair entered together. */
  t: number;
  /** First and last season the pair played together. */
  f: number;
  l: number;
  /**
   * Per-season breakdown, ascending by season. `t`, `f` and `l` are all
   * derivable from it (sum, first, last) and are kept anyway: they are what
   * the graph and the partner list read on every render, and recomputing them
   * per edge per frame to save a few bytes is the wrong trade.
   *
   * Optional because data published before this field existed does not carry
   * it — the timeline view hides itself rather than rendering empty when a
   * slice predates it.
   */
  s?: SeasonTally[];
  /**
   * The pair's best main-draw placement — 1 is a title.
   *
   * Named `r` rather than the obvious `b` because `b` is already one of the
   * two endpoints above.
   *
   * Absent, rather than zero or a sentinel, when the pair never reached a main
   * draw together: 285 of 14,041 partnerships (2.0%) played only qualification
   * rounds, and "no best finish" is a different statement from "finished last"
   * — a sentinel would sort and render as the latter. Also absent on data
   * published before the field existed, which the card treats the same way.
   *
   * Precomputed here rather than derived from `results/`, which holds the same
   * ranks: that file is an order of magnitude larger and is fetched only when
   * a reader expands a season, while this is on screen the moment a card
   * opens. One number per edge is ~47KB across all slices, or 1.0%.
   */
  r?: number;
}

export interface GraphFile {
  country: string;
  countryName: string;
  gender: Gender;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface MedalCounts {
  gold: number;
  silver: number;
  bronze: number;
}

/**
 * A partner who competed for a different federation, so the partnership sits
 * outside this slice and has no edge in the graph.
 *
 * Only ~0.8% of partnerships, but they are not evenly spread: a player who
 * transferred can lose every partner at once and render as a lone dot with an
 * empty card. Carrying them on the player rather than the graph shows the
 * career without inventing a cross-country edge the slicing deliberately
 * excludes.
 */
export interface AwayPartner {
  id: number;
  name: string;
  /**
   * Federation code — the slice this partner lives in *today*, which is where
   * selecting them navigates to. Deliberately not what the card says the
   * partnership was: see `at`.
   */
  fed: string;
  gender: Gender;
  /** Tournaments together, and the first and last season of them. */
  t: number;
  f: number;
  l: number;
  /**
   * Per-season breakdown, exactly as on a graph edge — so the player card can
   * run these through the same timeline as in-slice partnerships rather than
   * stranding a transferred player's career in a flat list below it.
   *
   * Optional for the same reason `s` is terse on edges: it is absent on a
   * partnership whose tournaments all carried unusable seasons, which is rare
   * but not impossible.
   */
  s?: SeasonTally[];
  /**
   * The federation the pair actually represented, per season, oldest first —
   * `[[2005, 'BRA']]`, or several entries for a pair who kept playing through
   * a transfer.
   *
   * A player's federation is a snapshot of today, so using it to describe a
   * partnership from twenty years ago states something false: Pedro Solberg
   * and Tiago De J Santos played one event together in 2005, both Brazilian,
   * and the card attributed it to Qatar because that is where Tiago went in
   * 2013. FIVB stamps a federation on the team entry itself, which is the
   * thing that was true at the time.
   *
   * Absent when no entry carried a usable code.
   */
  at?: [season: number, fed: string][];
  /** Best main-draw placement, exactly as on a graph edge. */
  r?: number;
}

/**
 * A narrowing the timeline offers, when the player has anything to show for it.
 *
 * Deliberately not derived from the medal counts above. Those record what a
 * player *won*; these record what they *entered*, and the two come apart hard:
 * 412 of the 488 published Olympians (84.4%) never reached an Olympic podium,
 * so a control driven by medals would be missing for five Olympians in six.
 * `tour-podium` is the exception and does mean ranks 1-3, because that is the
 * question worth asking of a tour career.
 */
export type TimelineFilter = 'olympics' | 'world-champs' | 'tour-podium';

/**
 * The two tiers that together are "the tour" — the World Tour up to 2021 and
 * the Beach Pro Tour after it.
 *
 * Age-group world championships are left out: they are world-level events,
 * but not the senior tour, and a U19 title next to a Grand Slam title would
 * flatter the wrong careers. The Olympics and the World Championships are left
 * out because they are counted separately and more precisely.
 *
 * Shared rather than defined twice: the ingest decides which podiums the Tour
 * podiums tile counts, and the card decides which events the matching filter
 * shows. Two copies of this would eventually disagree, and the disagreement
 * would look like a data bug rather than a drifted constant.
 */
export const TOUR_TIERS: ReadonlySet<Tier> = new Set<Tier>(['world-tour', 'beach-pro-tour']);

/**
 * How long after an event ends its placements may still be missing.
 *
 * FIVB writes results into `BeachTeam.Rank` some hours after the last match,
 * and the ingest runs once a day, so there is always a window where a
 * tournament has been played and has no field. Set well past the observed lag
 * — the one case measured resolved in days — so a genuinely stuck event still
 * surfaces by name.
 *
 * Shared because both sides draw the same line with it. The ingest writes an
 * entry list for every fieldless event inside the window, and names the ones
 * in it as FIVB catching up rather than as events with no result; the
 * tournament index lists the fieldless events inside it, so a tournament
 * vanishes neither on the day it is played nor before its page can load. Two
 * copies had been kept equal by a comment.
 */
export const RESULT_LAG_DAYS = 30;

/**
 * Does this tournament have a page?
 *
 * Every played event with a code and a draw does. One with no result does
 * while it is still to come or within `RESULT_LAG_DAYS` of its last day, so
 * it can carry its entry list; the fieldless events older than that are
 * cancellations and postponements, and get nothing.
 *
 * One rule for every place that has to agree on it: the tournament index and
 * the prerenderer (`buildIndex`), the entry lists the ingest writes, and the
 * series editions that link to pages. The series once built its addresses
 * over every coded event instead, and `tournamentSlugs` resolves a clash by
 * suffixing every member, so an old cancellation sharing a name, season and
 * draw with a played edition gave that edition a different address from the
 * page actually written: Carolina 1994 (women) was `carolina-1994-women` on
 * its page and `carolina-1994-women-wcar1994` to the series builder.
 */
export function hasPage(
  t: { code: string | null; gender: Gender | null },
  played: boolean,
  endsOn: Date | null,
  now: Date,
): boolean {
  if (!t.code || !t.gender) return false;
  return phaseOf(played, null, endsOn, now) !== 'gone';
}

/**
 * Where a tournament is in its life, on a given day.
 *
 * A single `played` flag — "FIVB has published placements" — used to stand
 * in for all of this, with each place that needed more redoing the date
 * arithmetic: `hasPage`, the ingest's list of events late with results, and
 * the tournament page's description, which said "The tournament has not been
 * played yet" through the final and for up to `RESULT_LAG_DAYS` after it.
 *
 * - `upcoming`: before its first day.
 * - `being-played`: from its first day to the end of its last.
 * - `results-due`: finished, placements not published, within the lag.
 * - `result`: placements published. Whatever the dates say.
 * - `gone`: no placements, and the lag long past. Cancellations and
 *   postponements, which FIVB keeps under their old dates; no page.
 *
 * Dates are UTC midnights of the first and last day, as the index builds
 * them. An event in another time zone can begin or end a few hours either
 * side of that; the stage is a day's precision, which is what the daily
 * ingest has anyway. Without a start date an unplayed event that has not
 * ended counts as upcoming.
 */
export type TournamentPhase = 'upcoming' | 'being-played' | 'results-due' | 'result' | 'gone';

export function phaseOf(played: boolean, startsOn: Date | null, endsOn: Date | null, now: Date): TournamentPhase {
  if (played) return 'result';
  if (endsOn === null) return 'gone';
  const t = now.getTime();
  if (endsOn.getTime() < t - RESULT_LAG_DAYS * DAY_MS) return 'gone';
  if (endsOn.getTime() + DAY_MS <= t) return 'results-due';
  if (startsOn !== null && t >= startsOn.getTime()) return 'being-played';
  return 'upcoming';
}

const DAY_MS = 86_400_000;

/** Lazy-loaded detail for every player in one country x gender slice. */
export interface PlayerDetail {
  id: number;
  name: string;
  /** ISO date, `null` when FIVB has no date on file. */
  dob: string | null;
  /** Centimetres, `null` when unknown (~60% of the archive has no height). */
  height: number | null;
  /** Kilograms, `null` when unknown. */
  weight: number | null;
  /**
   * Where FIVB says they were born, as free text — "Curitiba, PR", "Berlin".
   * Absent for the 46% of players VIS has no usable birth place for.
   */
  birthPlace?: string;
  /**
   * Which timeline narrowings have anything to show for this player, so the
   * card can draw the controls before it has fetched a single result. The
   * results file is only loaded when somebody opens a season, and a control
   * that appeared after that click would be no control at all.
   *
   * Absent for the great majority who have none.
   */
  filters?: TimelineFilter[];
  /**
   * Present only when the player won at least one medal at a real, senior
   * Olympic Games. Omitted (not zeroed) for the vast majority of players who
   * never medalled, to keep the common case free.
   */
  olympics?: MedalCounts;
  /**
   * Olympic Games competed at, medal or not — 488 published players have one,
   * and only 76 of them medalled. Separate from `olympics` above because they
   * answer different questions and the card shows both: the medals, and the
   * Games that produced them.
   */
  olympicGames?: number;
  /** Present only when the player won at least one FIVB World Championships medal. */
  worldChamps?: MedalCounts;
  /**
   * Podium finishes across the FIVB tour — the World Tour and the Beach Pro
   * Tour, with levels mixed and age-group events left out. Separate from the
   * two above rather than folded in: those are the events that define a
   * career, and burying an Olympic gold in a total of 149 would lose it.
   */
  tour?: MedalCounts;
  /**
   * Partnerships with players from another federation, which the graph drops.
   * Omitted entirely for the ~98% of players who have none.
   */
  away?: AwayPartner[];
}

/**
 * Portrait for a player. May 404 — plenty of players have no photo on file, so
 * callers must handle failure (the UI falls back to initials).
 *
 * `width` matters: without it FIVB serves the original, which runs to 2-3MB per
 * portrait. With it, the image service returns a resized WebP of about 10KB.
 */
/**
 * One of FIVB's own event photographs, by its image number, at a given width.
 * The same host as the portraits below, and the same width parameter; `Type`
 * is ignored for these (fivb-vis-survey.md §6), so it is left off.
 */
export const tournamentPhotoUrl = (no: number, width: number) =>
  `https://sharp.fivb.com/Legacy/GetImage?No=${no}&width=${width}`;

export const playerPhotoUrl = (id: number, width = 200) =>
  `https://sharp.fivb.com/Legacy/GetImage?Type=Player&No=${id}&Style=Portrait&width=${width}`;

/** Public FIVB athlete page. */
export const playerProfileUrl = (id: number) =>
  `https://www.fivb.com/players/players-database/player/${id}`;

export interface PlayersFile {
  country: string;
  gender: Gender;
  players: PlayerDetail[];
}

/**
 * One tournament in the shared index: `[name, season, tier, startOffset?]`.
 *
 * `startOffset` is the same signed day count as `SeasonTally` carries — days
 * from 1 January of `season` to the day the event opens, which is the first
 * day of qualification where FIVB publishes one and the first day of the main
 * draw otherwise — and reconstructs the exact date, so no separate date string
 * is published. Absent, or `null` alongside a code, when the tournament
 * carried no usable date. See `eventStart` in ingest/build.ts.
 *
 * `code` is FIVB's own identifier for the event — `WBUS2026` is the 2026
 * women's Busan tournament. Published because it is the only stable, public
 * handle on a tournament: FIVB retired its per-tournament pages, the
 * replacement uses hand-curated slugs that cannot be derived, and anyone
 * cross-referencing this data with another beach volleyball source needs
 * something to join on. Nothing here renders it yet.
 */
export type TournamentMeta =
  | [name: string, season: number, tier: Tier]
  | [name: string, season: number, tier: Tier, startOffset: number]
  | [name: string, season: number, tier: Tier, startOffset: number | null, code: string]
  | [
      name: string,
      season: number,
      tier: Tier,
      startOffset: number | null,
      code: string,
      /** Null here rather than absent: the two fields below need the slot. */
      level: string | null,
      /**
       * Where it was played, ISO-3166-1 alpha-2 — VIS's `CountryCode`, which
       * is already ISO-2 and needs no lookup, unlike the federation code on a
       * team row. Null on the eight whose code is not a country at all
       * (quirks §25); draw no flag rather than guessing one.
       */
      country: string | null,
      /**
       * Days the main draw runs, last day minus first: 0 for a one-day event,
       * 3 for the ordinary tour week, 15 for an Olympic fortnight. The end
       * date is `startOffset + span`.
       *
       * **Can be negative.** `MOST1995` ends 29 days before it starts, which
       * is upstream and published as-is (quirks §25) — anything rendering a
       * range has to decide what to draw when it is.
       */
      span: number | null,
    ]
  | [
      name: string,
      season: number,
      tier: Tier,
      startOffset: number | null,
      code: string,
      level: string | null,
      country: string | null,
      span: number | null,
      /**
       * Which draw. VIS's own `Gender`, never the code's first letter —
       * `WWRS2022` is a men's field under a `W` (quirks §23).
       *
       * Published because two readers need it and neither can afford the
       * alternative: a tournament's page is addressed by a slug carrying the
       * draw, and the index flips between the men's and women's calendars.
       * Without it both would have to open a classification file per
       * tournament to find out.
       *
       * The eight-element form above is the tree as published between the
       * commit that added `country` and this one — a window in which a
       * scheduled refresh could have run.
       */
      gender: Gender,
    ]
  | [
      name: string,
      season: number,
      tier: Tier,
      startOffset: number | null,
      code: string,
      /**
       * What FIVB called this event's level at the time — "Grand Slam",
       * "4-star", "Elite16". Absent for the Olympics, the World Championships
       * and the age-group championships, which have no level below the tier.
       *
       * Era-native and unranked on purpose: the hierarchy was renumbered twice
       * and no mapping across those eras survives, so these are labels rather
       * than a scale. See `LEVEL_BY_TYPE` in ingest/tiers.ts.
       */
      level: string,
    ];

/**
 * Every qualifying tournament, keyed by FIVB tournament number.
 *
 * One shared file rather than a copy inside each slice: the names are the same
 * everywhere, and 575 slices each carrying their own subset would repeat most
 * of this file hundreds of times in a tree that is committed to git.
 */
/**
 * One edition inside a series file: `[rank, "A / B", federation]` for each of
 * the first four placements.
 *
 * Precomputed rather than derived on the page, because a Gstaad page listing
 * 51 editions would otherwise fetch 51 classification files to find four rows
 * in each.
 */
export interface SeriesEdition {
  code: string;
  season: number;
  gender: Gender;
  /** The page this edition lives on. */
  slug: string;
  /** Its own name, which changes across a long series ("BPT Elite16 Gstaad"). */
  name: string;
  top: [rank: number, pair: string, federation: string][];
}

/**
 * A recurring event and every edition of it: `/v1/series/gstaad.json`.
 *
 * Series membership is not something VIS publishes — there is no series id and
 * no parent record — so `ingest/series.ts` defines it, deriving where the data
 * supports it and enumerating where it does not. See that file for why Gstaad
 * can be matched on its code and the Rio Open cannot.
 */
export interface SeriesFile {
  slug: string;
  name: string;
  blurb: string;
  /** Newest first, men's draw before women's. */
  editions: SeriesEdition[];
}

/**
 * Which series each tournament belongs to: `/v1/series/index.json`.
 *
 * Only tournaments in a series appear. The prerenderer uses this to
 * include the relevant editions in each page's facts.
 */
export interface SeriesIndexFile {
  of: Record<string, string[]>;
}

export interface TournamentsFile {
  tournaments: Record<string, TournamentMeta>;
}

/**
 * One tournament a player entered: `[tournament number, partner id, rank]`.
 *
 * `rank` is FIVB's own placement, which is shared rather than unique — 89% of
 * played rows sit on a rank another team also holds, because beach volleyball
 * reports brackets (9th covers 9th–16th). Negative values are eliminations
 * before the main draw; see `formatFinish`.
 */
export type ResultEntry = [tournament: number, partner: number, rank: number];

/**
 * Every tournament entered by every player in one slice — the detail behind
 * the player card's timeline, loaded only when a season is expanded.
 *
 * Its own file rather than a field on `PlayersFile` because it is an order of
 * magnitude larger than everything else about a player put together, and most
 * readers never open a season at all.
 */
export interface ResultsFile {
  country: string;
  gender: Gender;
  /**
   * Display names for partners with no node in this slice's graph — the
   * cross-federation pairs of `AwayPartner`, plus the handful of players FIVB
   * files under no federation at all. In-slice partners are named by the graph.
   */
  names: Record<string, string>;
  /** Player id -> the tournaments they entered, most recent first. */
  players: Record<string, ResultEntry[]>;
}

/**
 * One team in a tournament's final classification:
 * `[rank, player A, player B, federation]`.
 *
 * **The federation is the team's, taken from its own row, and not either
 * player's.** VIS stamps one `FederationCode` per team entry, and a player's
 * record only ever holds their federation *today* (§6). A classification is a
 * historical document: reading a flag off the player record would show Taiana
 * Lima under Azerbaijan at a 2010 event she played for Brazil, and would
 * silently rewrite the flags of every athlete who has ever transferred.
 *
 * `rank` is shared, not unique — see `ResultEntry`. A tournament's teams come
 * back grouped by placement for exactly that reason.
 */
export type ClassificationTeam = [rank: number, a: number, b: number, federation: string];

/**
 * The full final classification of one tournament — every team that played it,
 * whatever federation they came from.
 *
 * One small file per tournament rather than one large file for all of them, or
 * one per season. The panel that reads this opens for a single event, so the
 * fetch should be that event and nothing else: measured over the archive, a
 * tournament averages 3.9 KB and the largest is 10.4 KB, against 146 KB for an
 * average season and 6 MB for the lot.
 *
 * Self-contained on purpose, and that is what `players` is for. The obvious
 * saving is to drop the names and look them up in `search.json`, which already
 * holds every player in the archive — but that file is 390 KB and is
 * deliberately not fetched until someone uses the search box. Depending on it
 * here would mean pulling 390 KB to read a 2 KB classification.
 *
 * Carries no name, season or date for the tournament itself: `tournaments.json`
 * has them, is already loaded by anything that can open this, and duplicating
 * them would be two places to disagree.
 */
export interface ClassificationFile {
  /** FIVB's tournament code, echoing the filename — `MPAR2024`. */
  code: string;
  /**
   * The event's gender, so a name in the field can be resolved to the page it
   * belongs to without a second file.
   *
   * Stored rather than read off the code, which *usually* starts with the
   * gender letter — `WBUS2026` — but does not always: `Rio2016M` and
   * `Rio2016W` put it at the end, and `WWRS2022` is a men's event under a `W`.
   * Taking the first character would send every reader of the 2016 Olympic
   * women's field to a men's page. Quirks §23.
   *
   * Comes from VIS's own `Gender` on the tournament, which is populated on all
   * 9,272 it holds and has both of those right.
   */
  gender: Gender;
  /** Every team that played, best placement first. */
  teams: ClassificationTeam[];
  /** Player id -> display name, for every player named in `teams`. */
  players: Record<string, string>;
  /**
   * Where a player's page is, for the few whose page is not where their team's
   * flag says it is. `null` means they have no published page at all.
   *
   * A name in the field opens that player, and the page it opens is a country
   * x gender slice — which for 99.17% of the archive's 128,118 field
   * appearances is exactly the team's own federation and the gender above, no
   * lookup required. The other 1,066 are what a guess gets wrong: mostly a
   * player who has since transferred, because a classification is historical
   * and a slice is current (§6), plus the GBR split into ENG and SCO, and the
   * five players with no published page at all.
   *
   * The exceptions rather than every player's slice, because that is what it
   * costs: 30 KB across the archive against 1.3 MB, on files whose whole point
   * is being small enough to fetch one at a time. 496 of the 1,608 tournaments
   * carry one, and the largest has eight entries.
   */
  elsewhere?: Record<string, string | null>;
}

/**
 * The published page a player in a tournament's field belongs to, or null when
 * they have none.
 *
 * The team's federation and the event's gender, unless the file says
 * otherwise. See `ClassificationFile.elsewhere` for why that is a guess with a
 * correction list rather than a slice stored against every name.
 *
 * Takes the two fields it reads rather than a `ClassificationFile`, because an
 * `EntriesFile` carries the same pair for the same reason and the two must not
 * drift: a second copy of this rule is a second place for the guess and the
 * correction to disagree.
 *
 * **Null means different things on the two files.** On a classification it is
 * a player whose slice held too few players to build one — one player in the
 * whole archive. On an entry list it is a player with no international result
 * we count *yet*, which is 59 of 491 current entrants and says nothing about
 * whether they have a career: fourteen of Oguz Degirmenci's twenty tournaments
 * are Turkish National Tour events, a tier this site excludes on purpose.
 */
export function fieldPlayerSlice(
  file: { gender: Gender; elsewhere?: Record<string, string | null> },
  id: number,
  federation: string,
): { country: string; gender: Gender } | null {
  const override = file.elsewhere?.[id];
  // `undefined` is "not an exception"; `null` is "nowhere to send them".
  const key = override === undefined ? `${federation}-${file.gender}` : override;
  return key === null ? null : parseSliceKey(key);
}

/**
 * One player in the search index: `[id, name, tournaments]`, plus the graph's
 * label for them when that label cannot be reached by typing their name.
 *
 * The fourth element exists because the graph draws `short` and the search
 * matched only `name`, so the one word a reader could see was the one word
 * that found nothing: Eduarda Santos Lisboa is labelled "Duda" on every graph
 * she appears in, and searching "Duda" returned nobody. FIVB nicknames, and
 * names taken later in a career, like Laura Longuet appearing as "Walgenwitz",
 * are what it is for.
 *
 * Omitted when the label is a plain shortening of the name, which is most
 * players: one containing the other ("Emanuel" for Emanuel Rego), or the name
 * in initials ("Capogrosso T.", "J.Q. Liu"). `labelAddsToName` in
 * `shared/label.ts` decides, the same test the player card uses. Kept for a
 * label of whole name words ("Marcio Araujo"), which search ranks on. Measured
 * 8 November 2026: 506 of 12,120 entries carry `short` alone, down from 1,339
 * while initial forms rode along with a substring test.
 */
export type SearchEntry =
  | [id: number, name: string, tournaments: number]
  | [id: number, name: string, tournaments: number, short: string]
  | [id: number, name: string, tournaments: number, short: string, alsoKnownAs: string[]];

/**
 * The fifth element: names this player has competed under that FIVB no longer
 * holds, from Wikidata (see `ingest/aliases.ts`).
 *
 * Searchable only, never displayed. VIS renames in place and keeps no history,
 * so Kristen Nuss's fourteen titles all read "Cruz" today and searching the
 * name on every broadcast through 2024 finds nobody. Wikidata joins to us by
 * FIVB player id, so these are matched by number rather than by name.
 *
 * Not shown on a card because the direction cannot be trusted: Wikidata is
 * sometimes behind FIVB and sometimes ahead of it, and nothing in the data says
 * which. Confined to search, the worst a wrong entry can do is make an extra
 * string findable — it can never put a false name in front of a reader.
 *
 * Present on 286 of 12,120 entries (8 November 2026), against 506 that carry
 * `short` alone.
 */

/**
 * Every published player, grouped by the slice they belong to.
 *
 * Exists so the search box can reach a player without knowing which country
 * they compete for — which is most of the time, since a reader usually knows
 * the name and not the federation. Grouped rather than flat because the key
 * would otherwise be repeated on all 12,000 rows.
 *
 * Loaded on the first interaction with the search box, never with the page:
 * it is the second-largest file published here, and a reader who only ever
 * clicks the graph should not pay for it.
 */
export interface SearchIndex {
  /** `"BRA-M"` -> the players in that slice, most tournaments first. */
  slices: Record<string, SearchEntry[]>;
}

/**
 * Short badge for the tiers worth calling out on a result row. The two tour
 * tiers are deliberately absent: they are the ordinary case, and a badge on
 * every row would carry no information.
 */
export const TIER_BADGE: Partial<Record<Tier, string>> = {
  olympics: 'Olympics',
  'world-champs': 'Worlds',
  'age-group-wch': 'Age-group',
};

export interface ManifestCountry {
  /** FIVB federation code, e.g. "BRA". */
  code: string;
  name: string;
  /** ISO-3166-1 alpha-2, for the flag glyph. Null when FIVB has no usable code. */
  iso2: string | null;
  genders: Partial<Record<Gender, { nodes: number; edges: number }>>;
}

export interface Manifest {
  generatedAt: string;
  /** Highest tournament `Version` seen upstream — changes when FIVB edits data. */
  sourceVersion: string;
  /**
   * Seasons covered by the qualifying tournament set — **scheduled as well as
   * played.** FIVB publishes events well ahead, so `to` is routinely next year
   * (2027, with nothing yet played in it, when this was written).
   *
   * So no reader-facing sentence prints `from–to`: "1987–2027" claims a season
   * that has not happened. The site says "since {from}" everywhere instead, and
   * `to` stays published for what it is — the newest season FIVB has put
   * anything into.
   */
  seasons: { from: number; to: number };
  totals: {
    tournaments: number;
    players: number;
    partnerships: number;
  };
  /** Qualifying tournament count per tier, so the filter is inspectable. */
  tiers: Record<string, number>;
  countries: ManifestCountry[];
  /**
   * FIVB codes of the qualifying tournaments for which VIS publishes no field
   * at all — 78 of 1,688 at the last measurement.
   *
   * These are not future events, though six of them are: they run from 1994 to
   * 2027 and are mostly cancellations (Kiev 2003 and 2006, Montreal 2004 and
   * 2008), plus two rows that are not tournaments in any sense — an "FIVB
   * Presidency Handover Ceremony" and a "Congress 2010". No date rule finds
   * them and nothing in the tuple marks them, so the set has to be published.
   *
   * They stay in `tournaments.json` rather than being dropped from it. Dropping
   * 78 of 1,688 is a 4.6% fall in the tournament count, and `regression.ts`
   * refuses a rebuild that loses more than 5% — clearing a "did the fetch
   * break" guard by 0.4 points is luck, not design, and the guard exists
   * because a silent shrinkage is exactly what a broken fetch looks like.
   *
   * Both the prerenderer and the index must skip the *same* set, not merely
   * equivalent ones: `tournamentSlugs` appends FIVB's code to every member of a
   * colliding group, so a set differing by a single row can resolve a collision
   * the other way and send one side's links to an address the other never
   * wrote. Sharing the fact is what keeps them honest.
   *
   * **Optional, and it has to be.** The published tree is regenerated by the
   * daily ingest, never by the merge that adds a field to it, so every reader
   * of this meets a tree without it at least once — including the build of the
   * change that introduced it. The prerenderer falls back to the classification
   * files, which are the fact this only summarises; the index page has no
   * filesystem to fall back to and lists what it cannot rule out, which is the
   * honest failure and lasts until the next ingest.
   */
  withoutField?: string[];
  /**
   * The home page's "start here" cards, chosen from the same boards as
   * `records.json` — see `Highlight` for why they ride here and not there.
   *
   * Optional: a tree generated before this field existed has none, and the
   * strip simply does not render. Nothing else on the page depends on it.
   */
  highlights?: Highlight[];
}

export const GENDERS: Gender[] = ['M', 'W'];

export const GENDER_LABEL: Record<Gender, string> = {
  M: "Men",
  W: "Women",
};

export const graphPath = (base: string, country: string, gender: Gender) =>
  `${base}${DATA_VERSION}/graphs/${country}-${gender}.json`;

export const playersPath = (base: string, country: string, gender: Gender) =>
  `${base}${DATA_VERSION}/players/${country}-${gender}.json`;

export const resultsPath = (base: string, country: string, gender: Gender) =>
  `${base}${DATA_VERSION}/results/${country}-${gender}.json`;

export const tournamentsPath = (base: string) => `${base}${DATA_VERSION}/tournaments.json`;

/**
 * What a tournament page needs to know about itself, written by the
 * prerenderer into the page as `<script type="application/json"
 * id="tournament-facts">`.
 *
 * Without it the page fetched `tournaments.json` (141 KB) and the manifest
 * (38 KB) to find one row and a handful of flags: every tournament, every
 * country, to read one of each. The prerenderer already holds both, so it
 * writes the part this page reads and the page skips the fetch. A page served
 * without it (the dev server, a page cached from before) still fetches the
 * two files and works as it always did.
 *
 * Not part of the `/v1/` tree: it lives in the HTML and changes with the HTML,
 * so it is free to change shape between builds.
 */
export interface TournamentPageFacts {
  /** The address the facts belong to, checked against the page's own. */
  slug: string;
  code: string;
  /**
   * VIS's number for the tournament, which a request for its live scores has
   * to name. Optional because a page prerendered before it existed has none,
   * and such a page simply shows no live scores.
   */
  no?: string;
  name: string;
  season: number;
  gender: Gender;
  tier: Tier;
  level: string | null;
  /** ISO-2 of the venue's country. */
  country: string | null;
  /** Calendar days, `YYYY-MM-DD`; null where the archive has none usable. */
  start: string | null;
  end: string | null;
  played: boolean;
  /** The same event's other draw, when it ran one. */
  counterpart: { gender: Gender; slug: string } | null;
  /**
   * Federation code -> its country's name and ISO-2, for every federation the
   * page's field names and every slice a name on it links to: the flags beside
   * the teams, and the graph page each name opens.
   */
  federations: Record<string, [name: string, iso2: string | null]>;
  /**
   * How many of FIVB's photographs `photos/{code}.json` holds. Present only on
   * a build with tournament photos switched on (`TOURNAMENT_PHOTOS`), and only
   * for a tournament that has some; absent, the page asks for no photo file.
   */
  photos?: number;
  /** Empty for events outside a series. Older pages omit this key. */
  series?: SeriesFile[];
}

/** The id of the element carrying `TournamentPageFacts`. */
export const TOURNAMENT_FACTS_ID = 'tournament-facts';

/**
 * One photograph: FIVB's image number, its caption, when it was taken
 * (`YYYY-MM-DDTHH:MM`, null where FIVB has none), and whether FIVB picked it
 * for its own slideshow.
 */
export type TournamentPhoto = [no: number, caption: string, takenAt: string | null, pick: 0 | 1];

/**
 * `/v1/photos/{CODE}.json`: FIVB's photographs of one tournament, its own
 * slideshow picks first and the rest after, each group in the order taken.
 *
 * **Built only when the site is built with `TOURNAMENT_PHOTOS=1`**, and then
 * into `dist/` alone, never into the committed tree: every photograph is
 * FIVB's copyright, and until FIVB agrees to their use a build without the
 * switch carries no file, no code and no mention of them. See
 * `ingest/photos.ts`.
 */
export interface TournamentPhotosFile {
  code: string;
  photos: TournamentPhoto[];
}

export const photosPath = (base: string, code: string) => `${base}${DATA_VERSION}/photos/${code}.json`;
export const seriesIndexPath = (base: string) => `${base}${DATA_VERSION}/series/index.json`;
export const seriesPath = (base: string, slug: string) =>
  `${base}${DATA_VERSION}/series/${slug}.json`;

export const searchPath = (base: string) => `${base}${DATA_VERSION}/search.json`;

/**
 * Keyed by FIVB's tournament code rather than its number: the code is the
 * archive's only durable public identifier (see `Tournament.code`), so
 * `/v1/classifications/MPAR2024.json` means something to anyone reading the
 * contract, where the internal number would not.
 */
/**
 * Who has entered a tournament that has no result yet.
 *
 * The same shape as a classification minus the one thing it cannot have — a
 * placement — so the page can run it through the same name-to-page resolution
 * rather than growing a second copy of that logic.
 *
 * Published for every tournament the index shows without a field: the ones
 * still to come, and the one being played this week whose placements FIVB has
 * not written yet. `teams` is empty when nobody has entered — the 2027 World
 * Championships had no entries a year out — and the file is written anyway, so
 * a reader gets "no entries yet" rather than a page that failed to load.
 */
/**
 * How a team got into the field, when it was not by ranking.
 *
 * From `BeachTeam.Type` as VIS's `BeachTeamType` enum names it. The first four
 * are FIVB's own labels, matched against its published list: 1 a wild card,
 * 6 a qualification wild card, 9 a confederation spot and 10 an organizer
 * vacancy. The last four are ours, in the same style, chosen from a mockup:
 * 2 a technical wild card, 3 a late entry, 5 the host team and 7 a team the
 * enum calls "selected by the confederation" — 20 of the 94 teams entered for
 * the 2025 World Championships, men. Type 0 is the ordinary route and carries
 * no label, which is why this is absent rather than `'MD'` on most teams.
 */
export type EntryRoute = 'WC' | 'QWC' | 'CS' | 'OV' | 'TWC' | 'LE' | 'HT' | 'CP';

/**
 * What each badge stands for, which the page shows on hover and on a tap.
 *
 * An abbreviation nobody explains is one a reader has to guess, and most
 * sites that badge entries leave it there. Also the set `readEntry` checks a
 * row's sixth slot against, so a route and its explanation cannot exist apart.
 */
export const ENTRY_ROUTE_NAME: Record<EntryRoute, string> = {
  WC: 'Wild card',
  QWC: 'Qualification wild card',
  CS: 'Confederation spot',
  OV: 'Organizer vacancy',
  TWC: 'Technical wild card',
  LE: 'Late entry',
  HT: 'Host team',
  CP: 'Confederation pick',
};

/**
 * A line on what a route means, for the badge's hover text, where there is
 * more to say than its name.
 *
 * From the `BeachTeamType` enum's own descriptions, and for `CP` from FIVB's
 * World Championship rules: in 2025 each draw took up to 20 teams through the
 * continental pathway, at most four per confederation, and Adelaide's men's
 * list carried exactly 20 at Type 7. The enum says no more about a technical
 * wild card than its name, so neither does this.
 */
export const ENTRY_ROUTE_ABOUT: Partial<Record<EntryRoute, string>> = {
  WC: 'a place given outside the entry ranking',
  QWC: 'a wild card into the qualification tournament',
  CS: 'a place reserved for a team from a confederation selection round',
  OV: 'in because its federation organizes a World Tour event',
  LE: 'entered after the deadline',
  HT: 'a team from the host country',
  CP: 'selected by its continental confederation; at the World Championships, a continental quota place',
};

/** The badge's hover text: its name, and what it means where that says more. */
export function entryRouteTitle(route: EntryRoute): string {
  const about = ENTRY_ROUTE_ABOUT[route];
  return about ? `${ENTRY_ROUTE_NAME[route]}: ${about}` : ENTRY_ROUTE_NAME[route];
}

const isEntryRoute = (value: unknown): value is EntryRoute =>
  typeof value === 'string' && Object.hasOwn(ENTRY_ROUTE_NAME, value);

/**
 * Why a team that entered will not play.
 *
 * `BeachTeam.Status` 2, 3 and 4. VIS's `BeachTeamStatus` enum documents 2 as
 * withdrawn and 3 as withdrawn with a medical certificate, which is how FIVB's
 * own entry list for Corigliano Rossano showed them on 10 September 2026. 4
 * is not in the enum: on the 17th that list showed a pair as "Late" whose row
 * had moved from 0 to 4 — after the site had listed them as entered, and two
 * days after it had silently dropped them. Status 1, which the enum documents
 * as a deleted team, is published nowhere, including by FIVB. See
 * `entryStatus` in ingest/build.ts and quirks §26.
 */
export type WithdrawalReason = 'withdrawn' | 'medical' | 'late';

/**
 * One team on an entry list.
 *
 * `entry` and `tech` are FIVB's entry and technical points, **frozen at the
 * registration deadline** rather than current: a player's own page shows live
 * points and the two differ by every result since. Null where FIVB publishes
 * none, which happens for a pair who have never scored.
 *
 * Entry points decide who gets in and technical points break their ties —
 * both confirmed against FIVB's published list, where Schinko's 788 technical
 * points beat Saucedo's 744 on an equal 464 entry points.
 *
 * The three-element form is what the tree carried before the points existed.
 */
export type EntryTeam =
  | [a: number, b: number, federation: string]
  | [a: number, b: number, federation: string, entry: number | null, tech: number | null]
  | [
      a: number,
      b: number,
      federation: string,
      entry: number | null,
      tech: number | null,
      route: EntryRoute,
    ];

/** A team that entered and will not play, with FIVB's reason. */
export type WithdrawnTeam = [
  a: number,
  b: number,
  federation: string,
  entry: number | null,
  tech: number | null,
  reason: WithdrawalReason,
];

export interface EntriesFile {
  /** FIVB's tournament code, echoing the filename. */
  code: string;
  gender: Gender;
  /** Every team entered and still in, best entry points first. */
  teams: EntryTeam[];
  /**
   * Teams that entered and withdrew. Absent when none did.
   *
   * Kept rather than dropped because an entry list a week out is read to see
   * who is coming, and "was coming, is not" is part of that answer — it is
   * why FIVB shows them too.
   */
  withdrawn?: WithdrawnTeam[];
  /** Player id -> display name, for every player named above. */
  players: Record<string, string>;
  /** Exactly as on a classification: the few whose page is elsewhere. */
  elsewhere?: Record<string, string | null>;
}

/** Read an entry row whatever arity the published tree used. */
export function readEntry(team: EntryTeam | WithdrawnTeam): {
  a: number;
  b: number;
  federation: string;
  entry: number | null;
  tech: number | null;
  route: EntryRoute | null;
} {
  // Indexing past the end of a shorter arity gives `undefined`, so `?? null`
  // is the whole arity guard — a `length` check here would read as though it
  // were doing something and would not be.
  const sixth: unknown = team[5];
  return {
    a: team[0],
    b: team[1],
    federation: team[2],
    entry: team[3] ?? null,
    tech: team[4] ?? null,
    // A withdrawal reason shares the slot and is not a route.
    route: isEntryRoute(sixth) ? sixth : null,
  };
}

export const entriesPath = (base: string, code: string) =>
  `${base}${DATA_VERSION}/entries/${code}.json`;

export const classificationPath = (base: string, code: string) =>
  `${base}${DATA_VERSION}/classifications/${code}.json`;

/** `"BRA-M"` -> `{ country: "BRA", gender: "M" }`. Federation codes can contain a dash. */
export function parseSliceKey(key: string): { country: string; gender: Gender } | null {
  const split = key.lastIndexOf('-');
  if (split <= 0) return null;
  const gender = key.slice(split + 1);
  if (gender !== 'M' && gender !== 'W') return null;
  return { country: key.slice(0, split), gender };
}

export const manifestPath = (base: string) => `${base}${DATA_VERSION}/manifest.json`;

/**
 * The categories in `/v1/records.json`, in the order a page lists them.
 *
 * Every one is a fact about the sport that the archive can prove from its own
 * rows — a career, a partnership, a Games — and none is a fact about how FIVB's
 * database happens to be shaped. That line is the whole difficulty of the
 * file: "most federations represented" would count data gaps as achievements
 * (a federation is a snapshot, not a history), so it is not here.
 *
 *  - `tournaments`, `career`, `partners`, `titles`, `games`: per player.
 *  - `partnership`, `span`, `reunion`, `pair-*`: per pair, both halves named.
 *  - `tallest-champion`, `shortest-champion`: per player, among world
 *    champions only, from a field entered by hand at a couple of hundred
 *    federations — so a row here is published only once the height has been
 *    checked against a source outside FIVB. See `RecordRow`.
 *
 *    **World champions only, and on purpose.** There used to be an overall
 *    Tallest and Shortest. The extremes of the whole archive turned out to be
 *    mostly teenagers and one-event entrants: players who only ever played an
 *    age-group championship are a tenth of everyone with a height but held
 *    half of the ten shortest places in each draw, measured at 15 or 16, and
 *    the adults among them had no height published anywhere but FIVB. Shortest
 *    never shipped a single row. A world champion is someone every reference
 *    covers, so their heights can be checked, and no junior-only player can be
 *    one — the senior World Championship is a separate tier from the age-group
 *    ones. It also asks a better question: not "who was tallest" but "how
 *    tall, or how short, have the people been who won".
 *
 * Split by gender throughout. A combined board turned out to be silently
 * all-men in five of six ranked categories, not because the women's tour is
 * thinner but because a tie always loses to the bigger of two numbers.
 */
export type RecordKey =
  | 'tournaments'
  | 'career'
  | 'partnership'
  | 'partners'
  | 'titles'
  | 'games'
  | 'span'
  | 'reunion'
  | 'tallest-champion'
  | 'shortest-champion'
  | 'pair-podiums'
  | 'pair-titles'
  | 'pair-olympics'
  | 'pair-worlds';

export const RECORD_KEYS: readonly RecordKey[] = [
  'tournaments',
  'career',
  'partnership',
  'partners',
  'titles',
  'games',
  'span',
  'reunion',
  'pair-podiums',
  'pair-titles',
  'pair-olympics',
  'pair-worlds',
  'tallest-champion',
  'shortest-champion',
];

/** One player on a record row: enough to name them and link to their page. */
export interface RecordHolder {
  id: number;
  name: string;
  /** Their current federation, which is where their page is. */
  federation: string;
}

/**
 * One row of a leaderboard.
 *
 * `who` is one player or the two halves of a pair. `first` and `last` are the
 * seasons the row spans where a span is what it measures; `gap` is the two
 * seasons either side of a reunion's idle years.
 *
 * **A withheld row is a rank with nothing on it.** It is the standing rule for
 * the height categories: a value that has not been confirmed outside FIVB does
 * not ship, not even with a caveat beside it, because a page of records is
 * exactly where a reader takes a number at face value. The rank is kept so the
 * board does not quietly promote the second-shortest to shortest; the value and
 * the name are not. `ingest/records.ts` holds the list of what has been
 * checked and logs what is waiting.
 */
export type RecordRow =
  | {
      rank: number;
      value: number;
      who: RecordHolder[];
      first?: number;
      last?: number;
      gap?: [from: number, to: number];
      /**
       * The events the number counts, on the boards whose number is a count
       * of finishes: the four pair decorations. One entry per finish, so its
       * length is `value`, oldest first.
       */
      events?: RecordEvent[];
    }
  | { rank: number; withheld: true };

/**
 * One finish behind a record: `[tournament code, rank]`.
 *
 * The code rather than VIS's number because it is the key every other public
 * file uses (`/v1/classifications/{CODE}.json`), and the page resolves it to a
 * name, a season and an address through `tournaments.json`, which it reads for
 * that anyway. The rank is FIVB's placement, 1 to 3.
 */
export type RecordEvent = [code: string, rank: number];

export interface RecordBoard {
  /**
   * The top rows, at most `RecordsFile.top` of them, in rank order.
   *
   * **Equal values share a rank**, and the next value takes the place it would
   * have had anyway: 5, 5, 4 is ranked 1, 1, 3. So `rank` is not the row's
   * index plus one, and two rows can both be 1. Within a tie the rows are
   * listed by player id, which keeps the file stable between runs and means
   * nothing about the sport.
   */
  rows: RecordRow[];
  /**
   * How many more candidates share the last row's value and were cut for
   * space rather than merit — they hold the same rank as that row. This is
   * what lets a page say "and 3 more at 4".
   */
  ties: number;
}

/**
 * `/v1/records.json`: the archive's extremes, per category and per gender.
 *
 * Its own file because every number in it is read across all 264 slices — the
 * one thing the rest of the tree is built never to do at page load. Built once
 * per ingest run, a few kilobytes, and guarded by its own sanity floors so a
 * broken fetch cannot publish an empty board as a record.
 */
export interface RecordsFile {
  /** Rows per board. */
  top: number;
  categories: Record<RecordKey, Record<Gender, RecordBoard>>;
}

export const recordsPath = (base: string) => `${base}${DATA_VERSION}/records.json`;

/**
 * What each board's number is, phrased to follow the number itself: "255
 * tournaments", "159 tournaments together", "3 Olympic medals together".
 *
 * Shared rather than written in the component, because the prerenderer writes
 * the same phrases into the home page's static HTML and the two have to agree
 * — a crawler reading "255 tournaments" and a reader seeing "255 events" on
 * the hydrated page is the sort of disagreement nobody notices and Google does.
 *
 * `pair-olympics` and `pair-worlds` count medals of any colour, not titles,
 * each at its own event. They were one board, adding the two, until its "4"
 * beside Mol and Sørum read as four Olympic medals: it was two of each, and
 * nothing on the board said so. See `PairDecoration`.
 */
export const RECORD_LABEL: Record<RecordKey, string> = {
  tournaments: 'tournaments',
  career: 'years from first to last',
  partnership: 'tournaments together',
  partners: 'different partners',
  titles: 'tour titles',
  games: 'Olympic Games',
  span: 'years as a pair',
  reunion: 'years apart, then back',
  'tallest-champion': 'centimetres',
  'shortest-champion': 'centimetres',
  'pair-podiums': 'podiums together',
  'pair-titles': 'titles together',
  'pair-olympics': 'Olympic medals together',
  'pair-worlds': 'World Championship medals together',
};

/**
 * Each board's heading on the records page, and in its prerendered HTML.
 *
 * A second set of words beside `RECORD_LABEL` rather than one derived from
 * it: that one follows a number ("159 tournaments together"), this one names
 * the record ("Most events as a pair"), and no rule turns either into the
 * other. Shared for the same reason `RECORD_LABEL` is — the static page and the
 * hydrated one must call a board the same thing.
 */
export const RECORD_TITLE: Record<RecordKey, string> = {
  tournaments: 'Most tournaments',
  career: 'Longest career',
  partnership: 'Most events as a pair',
  partners: 'Most partners',
  titles: 'Most tour titles',
  games: 'Most Olympic Games',
  span: 'Longest-running pair',
  reunion: 'Longest gap, then back together',
  'tallest-champion': 'Tallest world champion',
  'shortest-champion': 'Shortest world champion',
  'pair-podiums': 'Most podiums as a pair',
  'pair-titles': 'Most titles as a pair',
  'pair-olympics': 'Most Olympic medals as a pair',
  'pair-worlds': 'Most World Championship medals as a pair',
};

/**
 * One card of the home page's "start here" strip: a record, flattened.
 *
 * The strip exists because the site opens on Brazil men and says nothing about
 * why a reader should care — six computed names is the shortest honest answer,
 * and it gives the prerendered home page some real content, which until now
 * was a country list and a paragraph of totals.
 *
 * **It rides on the manifest rather than reading `records.json`.** The manifest
 * is fetched on every page already; records.json is 47 KB fetched for six
 * numbers. The cost is that the manifest grows by a few hundred bytes on every
 * page including the ones that never draw a strip, which is the cheaper of the
 * two.
 *
 * Optional on the manifest for the same reason `withoutField` is: the tree is
 * regenerated by the daily ingest, not by the merge that adds a field, so every
 * reader meets a manifest without it at least once.
 */
export interface Highlight {
  key: RecordKey;
  gender: Gender;
  value: number;
  /** One player, or the two halves of a pair. Never empty. */
  who: RecordHolder[];
  /** The seasons the row spans, where the row has them — pairs always do, players rarely. */
  first?: number;
  last?: number;
}
