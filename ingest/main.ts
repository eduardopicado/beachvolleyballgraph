/**
 * Daily ingest: FIVB VIS -> static JSON under `web/public/v1/`, committed to
 * this repo rather than published as a build artifact.
 *
 * The whole archive is reachable in three bulk list requests, so there is no
 * per-tournament fan-out, no rate-limit dance and no incremental cache to go
 * stale. A full rebuild takes about a minute and is self-healing: any bug or
 * upstream correction is washed out by the next run.
 *
 * `web/public/v1/` is deliberately tracked in git, not gitignored: it is this
 * project's only durable copy of the dataset. FIVB is a free third-party
 * service with no uptime or continuity guarantee, and the previous design —
 * regenerate from scratch every run, publish only as a 1-day CI artifact —
 * meant a FIVB outage or shutdown could take the whole site down with it, and
 * a code-only change (a CSS fix, nothing data-related) couldn't deploy without
 * a successful fetch it didn't need. Committing the data means a fresh clone
 * can build immediately, a code push doesn't require FIVB to be reachable, and
 * the commit history is an actual changelog of the archive over time. It also
 * changes the bar for what "safe to write" means here: this now runs against
 * files real history is going to remember, not a throwaway temp directory —
 * hence pretty-printing (readable diffs), sorting by id rather than a mutable
 * field (stable diffs), and `regression.ts` (refusing to commit a fetch that
 * came back broken).
 *
 * Publishing is atomic. Everything is written to a temp directory and only
 * swapped into place once every file has been generated and passed the checks
 * below, so a failed run leaves yesterday's data being served rather than a
 * half-published state.
 */

import { mkdir, rm, writeFile, rename, readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { fetchList, type VisRow } from './vis.js';
import { fetchFederations, countryName, countryIso2 } from './countries.js';
import { TIER_LABEL, INCLUDE_AGE_GROUP, unrecognisedTourRows } from './tiers.js';
import {
  aggregateMedals,
  aggregatePartnerships,
  aggregateTourPodiums,
  timelineFiltersByPlayer,
  olympicGamesByPlayer,
  awayPartnersByPlayer,
  finishedWithoutResults,
  isCancelled,
  medalTournaments,
  normalisePlayers,
  normaliseTournaments,
  tournamentMeta,
  sliceByCountryAndGender,
  aggregateEntries,
  classificationRows,
  playersEnteredTwice,
  entryOrder,
  entryTuple,
  aggregatePairHonours,
  decorationOf,
  podiumsInOrder,
} from './build.js';
import {
  buildRecords,
  DISPROVEN_HEIGHTS,
  HIGHLIGHTS,
  pickHighlights,
  recordEventsAstray,
  recordsBelowFloor,
  serializeRecords,
  type RecordPair,
  type RecordPlayer,
} from './records.js';
import { checkForRegression, type DatasetTotals } from './regression.js';
import { SERIES, seriesFor, type SeriesEdition } from './series.js';
import { tournamentSlugs } from '../shared/slug.js';
import { describeMismatches, verifyTeammates, type TeammateCheck } from './teammates.js';
import { fetchWikidataNames, newNamesFor, type WikidataNames } from './aliases.js';
import type { FederationConflict } from './federations.js';
import type {
  Manifest,
  ManifestCountry,
  Gender,
  MedalCounts,
  PlayersFile,
  GraphFile,
  ResultEntry,
  SearchEntry,
  TournamentMeta,
} from '../shared/schema.js';
import { DATA_VERSION, hasPage, phaseOf, RECORD_KEYS } from '../shared/schema.js';
import { labelAddsToName } from '../shared/label.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(HERE, '../web/public');
const OUT_DIR = path.join(PUBLIC_DIR, DATA_VERSION);
const TMP_DIR = path.join(PUBLIC_DIR, `${DATA_VERSION}.tmp`);
/** Where the previous tree is parked during the swap. See the publish step. */
const OLD_DIR = path.join(PUBLIC_DIR, `${DATA_VERSION}.old`);

/** Slices smaller than this have no graph worth drawing. */
const MIN_NODES = 2;

function log(step: string, detail: string) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${step.padEnd(12)} ${detail}`);
}

/**
 * Refuse to publish a field that came back empty on (almost) everything.
 *
 * `checkForRegression` watches the totals, which catches a fetch that lost its
 * rows. This catches the other shape: every row present and one field blank on
 * all of them. VIS returns exactly the fields a request names and says nothing
 * about one that was left out, so a field consumed here but missing from a
 * `Fields` list is silently null everywhere — no error, no empty response,
 * just a column of nulls that looks like upstream having no data.
 *
 * That is not hypothetical: `country` shipped that way and reached the
 * published tree null on all 1,688 rows, because `CountryCode` was added to
 * the code that reads it and not to the request that fetches it.
 *
 * The floor is deliberately low. This is a "did we ask for it" check, not a
 * coverage target — eight tournaments legitimately have no usable country
 * (quirks §25), and a field that is genuinely sparse upstream should not be
 * guarded here at all.
 */
export function assertPopulated<T>(field: string, rows: T[], has: (row: T) => boolean, floor = 0.5) {
  if (rows.length === 0) return;
  const populated = rows.filter(has).length;
  const share = populated / rows.length;
  if (share < floor) {
    throw new Error(
      `${field} is populated on ${populated} of ${rows.length} rows (${(share * 100).toFixed(1)}%) — ` +
        `refusing to publish. Check that the VIS request asks for the field it reads.`,
    );
  }
  log(field, `populated on ${populated} of ${rows.length}`);
}

function hasMedal(counts: MedalCounts): boolean {
  return counts.gold > 0 || counts.silver > 0 || counts.bronze > 0;
}

/**
 * A JSON object with one line per key, its value serialised compactly.
 *
 * Everything published here is pretty-printed because it is committed to git
 * and a diff is only useful at line granularity — but `JSON.stringify(x, null,
 * 2)` gives every number a line of its own, and the results files hold about
 * 128,000 three-number tuples. Whole-file, that is roughly 640,000 lines to
 * express 128,000 facts. Keying by line puts the boundary where change
 * actually happens (one player, one tournament) and leaves each value short
 * enough to read across.
 */
function jsonByKey(record: Record<string, unknown>, indent: string): string {
  const entries = Object.entries(record);
  if (entries.length === 0) return '{}';
  const lines = entries.map(([key, value]) => `${indent}  ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
  return `{\n${lines.join(',\n')}\n${indent}}`;
}

/**
 * Recover from a run that was killed mid-swap.
 *
 * The publish step parks the previous tree at `OLD_DIR` for the instant it
 * takes to rename the new one into place. A SIGKILL in that window (a
 * cancelled CI job, an OOM) leaves no `OUT_DIR` and a complete `OLD_DIR`, and
 * the process is gone before any handler can put it back — so the next run has
 * to, before its own swap reaches for `OLD_DIR` and deletes the only copy.
 */
async function recoverInterruptedSwap() {
  if (existsSync(OUT_DIR) || !existsSync(OLD_DIR)) return;
  await rename(OLD_DIR, OUT_DIR);
  console.warn('  ! restored data left behind by an interrupted publish');
}

// --- the stages -------------------------------------------------------------
//
// `main()` used to be one 950-line function, which is why it was the least
// tested file in the repository: nothing in it could run without the whole of
// it, network included. Each stage below takes what the one before produced
// and returns what the next needs. Only `fetchArchive`, `formerNames` and
// `crossCheck` touch the network; everything from the aggregation to the
// written tree runs on rows alone, into any directory, so a test can build a
// tree from a handful of synthetic rows.

/** What the three VIS list requests return, normalised. */
export interface Archive {
  federations: Awaited<ReturnType<typeof fetchFederations>>;
  tournamentRows: VisRow[];
  tournaments: ReturnType<typeof normaliseTournaments>;
  players: ReturnType<typeof normalisePlayers>;
  teamRows: VisRow[];
  tierCounts: Record<string, number>;
  seasonFrom: number;
  seasonTo: number;
  sourceVersion: string;
}

/** Stages 0-3: everything fetched from VIS, checked and normalised. */
async function fetchArchive(): Promise<Archive> {
  // --- Stage 0: federations (for country display names) --------------------
  const federations = await fetchFederations();
  log('federations', `${federations.size} federations`);

  // --- Stage 1: tournaments ------------------------------------------------
  const tournamentRows = await fetchList({
    type: 'GetBeachTournamentList',
    // `Name` is fetched only to spot cancellations — VIS records those in the
    // display name rather than a status field, see isCancelled();
    // `StartDateQualification` and `StartDateMainDraw` give the day an event
    // opens, which dates it in the index and orders partners inside a season
    // on the player card's timeline — see `eventStart`, and note that
    // qualification is populated on 86% of what is published rather than on
    // everything; `EndDateMainDraw` tells finishedWithoutResults() which
    // events are over. All of them ride on a request already being made.
    //
    // `CountryCode` is the venue's country, for the flag beside a tournament.
    // It has to be asked for by name: VIS returns exactly the fields listed
    // here and says nothing about one you left out, so a field consumed
    // downstream but missing from this list is silently null on every row —
    // which is precisely what happened when `country` was first published.
    fields: [
      'No',
      'Code',
      'Name',
      'Season',
      'Gender',
      'Type',
      'OrganizerType',
      'Version',
      'StartDateQualification',
      'StartDateMainDraw',
      'EndDateMainDraw',
      'CountryCode',
    ],
    itemTag: 'BeachTournament',
  });
  const tournaments = normaliseTournaments(tournamentRows);
  if (tournaments.size === 0) throw new Error('No qualifying tournaments — refusing to publish');
  assertPopulated('country', [...tournaments.values()], (t) => t.country !== null);

  const tierCounts: Record<string, number> = {};
  let seasonFrom = Infinity;
  let seasonTo = -Infinity;
  let sourceVersion = '0';
  for (const t of tournaments.values()) {
    const label = TIER_LABEL[t.tier];
    tierCounts[label] = (tierCounts[label] ?? 0) + 1;
    seasonFrom = Math.min(seasonFrom, t.season);
    seasonTo = Math.max(seasonTo, t.season);
    if (t.version.localeCompare(sourceVersion, undefined, { numeric: true }) > 0) {
      sourceVersion = t.version;
    }
  }
  const cancelled = tournamentRows.filter(isCancelled).length;
  log('tournaments', `${tournaments.size} of ${tournamentRows.length} qualify (${seasonFrom}-${seasonTo})`);
  log('cancelled', `${cancelled} called-off events excluded (VIS marks these in the tournament name)`);

  // The allowlist drops a type it has never seen without a word, and FIVB is
  // mid-restructure — see unrecognisedTourRows. A warning rather than a
  // failure: refusing to publish would stop the daily refresh over an event
  // that may well belong outside the graph. In GitHub Actions each line also
  // becomes an annotation on the run page, where a passing run is otherwise
  // never looked at.
  const unrecognised = unrecognisedTourRows(tournamentRows.filter((r) => !isCancelled(r)));
  for (const line of unrecognised) {
    console.warn(`  ! ${line}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::warning title=FIVB tournament not admitted::${line}`);
  }
  log('types', unrecognised.length === 0 ? 'every FIVB tour event has a known type' : `${unrecognised.length} FIVB events to look at — see the warnings above`);

  // --- Stage 2: players ----------------------------------------------------
  // Unfiltered: a few thousand players who entered FIVB beach events are not
  // flagged PlaysBeach in VIS, and filtering on it silently drops their edges.
  const playerRows = await fetchList({
    type: 'GetPlayerList',
    fields: [
      'No',
      'FirstName',
      'LastName',
      'TeamName',
      'Gender',
      'FederationCode',
      'Birthdate',
      'Height',
      'Weight',
      'BirthPlace',
    ],
    itemTag: 'Player',
  });
  const players = normalisePlayers(playerRows);
  log('players', `${players.size} usable of ${playerRows.length}`);

  // --- Stage 3: team entries -> partnership edges --------------------------
  const teamRows = await fetchList({
    type: 'GetBeachTeamList',
    // `Status` is the entry state, and it has to be asked for by name like
    // everything else — VIS returns exactly the fields listed and says nothing
    // about one left out (see `assertPopulated`).
    // `Type` is the entry route and `EntryPoints`/`TechnicalPoints` the
    // figures FIVB freezes at the registration deadline -- all asked for by
    // name, VIS returning exactly the fields listed (see `assertPopulated`).
    fields: [
      'No',
      'NoTournament',
      'NoPlayer1',
      'NoPlayer2',
      'FederationCode',
      'Rank',
      'Status',
      'Type',
      'EntryPoints',
      'TechnicalPoints',
    ],
    itemTag: 'BeachTeam',
  });
  log('entries', `${teamRows.length} team entries`);

  return { federations, tournamentRows, tournaments, players, teamRows, tierCounts, seasonFrom, seasonTo, sourceVersion };
}

/** Partnerships, slices and every per-player tally the files are cut from. */
export type Aggregate = ReturnType<typeof aggregate>;

/**
 * Stage 3 onwards to stage 4: the rows turned into partnerships, honours and
 * slices. Pure apart from its log lines.
 */
export function aggregate(archive: Archive, generatedAt: string) {
  const { tournamentRows, tournaments, players, teamRows } = archive;

  const { partnerships, appearances, results, rejects, ownFederation, classifications } =
    aggregatePartnerships(teamRows, tournaments, players);
  log('aggregate', `${partnerships.size} partnerships across ${appearances.size} players`);
  log('rejected', JSON.stringify(rejects));
  // Every honour below is counted from these, not from `teamRows`, so a medal
  // on a card is always one the classification it opens shows. See
  // classificationRows.
  const playedRows = classificationRows(classifications);

  // Medal tournaments are picked out of the raw rows directly (Type 5 / 4),
  // not the broader `olympics`/`world-champs` tiers above — see
  // medalTournaments() for why those tiers are too wide for this.
  // Finished, and still contributing nothing — see finishedWithoutResults().
  // Split by age, because the two cases are not the same thing. A recently
  // finished event is FIVB lag and the next run picks it up; the long tail is
  // events that never produced a result at all (postponed, relocated, or
  // abandoned records kept under their original date) and never will. Only the
  // first is worth a name. Logged rather than raised either way: neither is an
  // error, and the first anyone knew of the lag was a reader asking where a
  // result went (BPT Futures Busan, 16 August 2026).
  const awaiting = finishedWithoutResults(tournaments, teamRows, generatedAt);
  // Late rather than never: the stage the index and the pages use, so the
  // log names the events that have an entry page waiting on a result.
  const recent = awaiting.filter(
    (t) => phaseOf(false, null, endsOnDate(t), new Date(generatedAt)) === 'results-due',
  );
  if (awaiting.length > 0) {
    const named = recent.map((t) => `${t.name} (${t.endsOn})`).join('; ');
    log(
      'awaiting',
      recent.length > 0
        ? `${named} — finished with no placements published yet; ${awaiting.length - recent.length} older events have never had any`
        : `no recent event is missing placements; ${awaiting.length} older events have never had any`,
    );
  }

  const medals = medalTournaments(tournamentRows);
  const medalsByPlayer = aggregateMedals(playedRows, medals);
  log('medals', `${medalsByPlayer.size} players with an Olympic or World Championships medal`);

  // Tour podiums are the other end of the same question: the Olympics and the
  // World Championships say who peaked, this says who kept turning up on
  // Sundays. Levels mixed on purpose -- see aggregateTourPodiums.
  const podiumsByPlayer = aggregateTourPodiums(playedRows, tournaments);
  // Honours are a property of the team row, so the pair's tallies come from
  // the rows directly rather than from the two players' own — see
  // aggregatePairHonours for why joining the per-player counts cannot work.
  const pairHonours = aggregatePairHonours(playedRows, tournaments, medals);
  // Which narrowings the timeline can offer each player, published so the card
  // can draw the controls before it fetches a single result — the results file
  // only loads when somebody opens a season.
  const timelineFilters = timelineFiltersByPlayer(results, tournaments);
  // Appearances, not medals — see olympicGamesByPlayer.
  const olympicGames = olympicGamesByPlayer(results, tournaments);
  log('podiums', `${podiumsByPlayer.size} players with a World Tour or Beach Pro Tour podium`);


  // --- Stage 4: slice ------------------------------------------------------
  const slices = sliceByCountryAndGender(partnerships, appearances, players, tournaments, MIN_NODES);
  log('slices', `${slices.length} country x gender slices with >=${MIN_NODES} players`);

  // Partnerships split across federations, which the slicing drops from both
  // countries. Carried on the player instead, so a career built with foreign
  // partners still shows on the card.
  /**
   * Every event where VIS gave one pair two different federations, and what
   * was chosen.
   *
   * Printed rather than swallowed because the rule that resolves them is a
   * judgement, and a wrong one puts a player in a country they never
   * represented: Taiana Lima has two 2010 rows tagged AZE that were written
   * years later, and only the season evidence keeps her Brazilian. Four events
   * reach this in the current archive; a fifth is something to look at.
   */
  const federationConflicts: FederationConflict[] = [];
  const awayPartners = awayPartnersByPlayer(
    partnerships,
    players,
    tournaments,
    ownFederation,
    federationConflicts,
  );
  if (federationConflicts.length > 0) {
    console.log(`\n  federation conflicts on team entries: ${federationConflicts.length}`);
    for (const c of federationConflicts) {
      const names = `${players.get(c.a)?.name ?? c.a} / ${players.get(c.b)?.name ?? c.b}`;
      const where = tournaments.get(c.tournament)?.name ?? `tournament ${c.tournament}`;
      console.log(`    ${c.season} ${where} — ${names} — saw ${c.saw.join(' vs ')}, chose ${c.chose} (${c.why})`);
    }
  }

  // How many players are left with nothing visible in their own slice — they
  // competed, they have partners, and every one of those partners is filed
  // under another federation. This is not a bug to fix once: a transfer
  // creates a new one silently, and the count moving week to week is the only
  // signal that it happened. Karen Noppen became one on 16 August 2026 by
  // moving BDI -> NED, losing both her partnerships in a single refresh.
  //
  // Two sets in one pass rather than a scan of every slice per player: a
  // player sits in exactly one slice and an edge only joins two of its nodes,
  // so "has an edge anywhere" is "has an edge in their own".
  const inAGraph = new Set<number>();
  const partnered = new Set<number>();
  for (const slice of slices) {
    for (const n of slice.nodes) inAGraph.add(n.id);
    for (const e of slice.edges) partnered.add(e.a).add(e.b);
  }
  const stranded = [...awayPartners.keys()].filter((id) => inAGraph.has(id) && !partnered.has(id)).length;
  log('cross-fed', `${awayPartners.size} players have a partner in another federation; ${stranded} have no partner in their own`);

  return {
    partnerships,
    appearances,
    results,
    ownFederation,
    classifications,
    medals,
    medalsByPlayer,
    podiumsByPlayer,
    pairHonours,
    timelineFilters,
    olympicGames,
    slices,
    awayPartners,
  };
}

/**
 * Former names, from Wikidata, for the search index. Its own stage because it
 * is the one network call between the aggregation and the written tree.
 */
async function formerNames(slices: Aggregate['slices']): Promise<Map<number, string[]>> {
  // Former names, so a reader who remembers "Kloth" still reaches Taryn
  // Brasher. Joined to Wikidata by FIVB player id rather than by name — see
  // aliases.ts, including why none of this is allowed anywhere near a card.
  //
  // Never fails the run. Wikimedia rate-limits by IP and a shared CI address
  // can be throttled by traffic that has nothing to do with us; refusing to
  // publish a correct dataset over a missing search alias would be the wrong
  // trade every time.
  const aka = new Map<number, string[]>();
  try {
    const wikidata = await fetchWikidataNames();
    let joined = 0;
    for (const slice of slices) {
      for (const node of slice.nodes) {
        const found: WikidataNames | undefined = wikidata.get(node.id);
        if (!found) continue;
        joined++;
        const extra = newNamesFor(
          [node.name, node.short],
          [...found.birthNames, ...found.aliases, found.label],
        );
        if (extra.length > 0) aka.set(node.id, extra);
      }
    }
    log(
      'aliases',
      `${aka.size} players gain a former name (${joined} of ${wikidata.size} Wikidata items matched a published player)`,
    );
  } catch (err) {
    console.warn(`  ! former-name lookup skipped: ${(err as Error).message}`);
  }
  return aka;
}

/**
 * Stage 5: write the whole tree into `dir`, which does not exist yet.
 *
 * No network and no refusal: what can refuse to publish runs in `verifyTree`
 * once the tree is on disk, so a test can write a tree from rows that would
 * never pass the archive-scale floors.
 */
export async function writeTree(
  dir: string,
  archive: Archive,
  agg: Aggregate,
  aka: ReadonlyMap<number, string[]>,
  generatedAt: string,
) {
  const { tournaments, players, federations, teamRows, tierCounts, seasonFrom, seasonTo, sourceVersion } = archive;
  const {
    partnerships,
    appearances,
    results,
    classifications,
    medalsByPlayer,
    podiumsByPlayer,
    pairHonours,
    timelineFilters,
    olympicGames,
    slices,
    awayPartners,
  } = agg;

  await rm(dir, { recursive: true, force: true });
  await mkdir(path.join(dir, 'graphs'), { recursive: true });
  await mkdir(path.join(dir, 'players'), { recursive: true });
  await mkdir(path.join(dir, 'results'), { recursive: true });

  // One shared index for every qualifying tournament, named and dated, so a
  // results file can be nothing but numbers. Written whole rather than
  // restricted to tournaments somebody actually played: it is the published
  // form of the filter in tiers.ts, and an event with no entries yet is
  // exactly the thing worth being able to look up.
  const tournamentIndex: Record<string, TournamentMeta> = {};
  for (const t of [...tournaments.values()].sort((a, b) => Number(a.no) - Number(b.no))) {
    tournamentIndex[t.no] = tournamentMeta(t);
  }
  await writeFile(
    path.join(dir, 'tournaments.json'),
    `{\n  "tournaments": ${jsonByKey(tournamentIndex, '  ')}\n}`,
  );

  const byCountry = new Map<string, ManifestCountry>();
  const searchIndex: Record<string, SearchEntry[]> = {};
  let resultRows = 0;

  for (const slice of slices) {
    const iso2 = countryIso2(federations, slice.country);
    const name = countryName(federations, slice.country);
    const graph: GraphFile = {
      country: slice.country,
      countryName: name,
      gender: slice.gender,
      // No per-file `generatedAt`: nothing reads it (`manifest.generatedAt`
      // is the one freshness marker the app and prerender actually use), and
      // a value that changes on every single run regardless of whether this
      // slice's real content did would touch every slice file on every run.
      nodes: slice.nodes,
      edges: slice.edges,
    };
    // Pretty-printed, like manifest.json already was: these files are meant
    // to be committed (see the publish step below), and a diff is only
    // useful — to a human, or to git's own delta compression — at line
    // granularity. A single minified line makes any change, however small,
    // look like the entire file was rewritten.
    await writeFile(
      path.join(dir, 'graphs', `${slice.country}-${slice.gender}.json`),
      JSON.stringify(graph, null, 2),
    );

    const detail: PlayersFile = {
      country: slice.country,
      gender: slice.gender,
      players: slice.nodes.map((node) => {
        const p = players.get(node.id)!;
        const m = medalsByPlayer.get(node.id);
        const podium = podiumsByPlayer.get(node.id);
        return {
          id: node.id,
          name: p.name,
          dob: p.dob,
          // Absent when shown to be wrong — see DISPROVEN_HEIGHTS. The card
          // already draws a player with no height; it cannot tell a reader a
          // number is false.
          height: DISPROVEN_HEIGHTS.has(node.id) ? null : p.height,
          weight: p.weight,
          // Omitted rather than null for the 46% without one, like the medals
          // below: the field is absent from most players and this keeps it out
          // of their published row entirely.
          ...(p.birthPlace ? { birthPlace: p.birthPlace } : {}),
          olympics: m && hasMedal(m.olympics) ? m.olympics : undefined,
          worldChamps: m && hasMedal(m['world-champs']) ? m['world-champs'] : undefined,
          tour: podium && hasMedal(podium) ? podium : undefined,
          olympicGames: olympicGames.get(node.id),
          filters: timelineFilters.get(node.id),
          away: awayPartners.get(node.id),
        };
      }),
    };
    await writeFile(
      path.join(dir, 'players', `${slice.country}-${slice.gender}.json`),
      JSON.stringify(detail, null, 2),
    );

    // Every tournament every player in this slice entered. Its own file, and
    // its own fetch: the timeline reads fine without it, and only a reader who
    // opens a season pays for it.
    const inSlice = new Set(slice.nodes.map((n) => n.id));
    const sliceResults: Record<string, ResultEntry[]> = {};
    const partnerNames: Record<string, string> = {};
    for (const node of slice.nodes) {
      const entries = results.get(node.id);
      if (!entries?.length) continue;
      sliceResults[node.id] = entries;
      resultRows += entries.length;
      for (const [, partner] of entries) {
        // Named here only when the graph cannot name them: a partner from
        // another federation, or one of the few players FIVB files under none.
        if (inSlice.has(partner) || partnerNames[partner]) continue;
        partnerNames[partner] = players.get(partner)?.name ?? `Player ${partner}`;
      }
    }
    await writeFile(
      path.join(dir, 'results', `${slice.country}-${slice.gender}.json`),
      [
        '{',
        `  "country": ${JSON.stringify(slice.country)},`,
        `  "gender": ${JSON.stringify(slice.gender)},`,
        `  "names": ${jsonByKey(partnerNames, '  ')},`,
        `  "players": ${jsonByKey(sliceResults, '  ')}`,
        '}',
      ].join('\n'),
    );

    // Most tournaments first, so the file is already in the order the search
    // ranks by — and so an eye scanning it lands on the names it would expect.
    searchIndex[`${slice.country}-${slice.gender}`] = [...slice.nodes]
      .sort((a, b) => b.tournaments - a.tournaments || a.name.localeCompare(b.name))
      .map((n): SearchEntry => {
        const former = aka.get(n.id);
        // A former name has to occupy the fifth slot, so `short` fills the
        // fourth even where it says nothing new.
        if (former) return [n.id, n.name, n.tournaments, n.short, former];
        // Otherwise the graph's label, but only when it says something the
        // name does not. See SearchEntry: this is what makes "Duda" find
        // Eduarda Santos Lisboa, and it is skipped for the plain shortenings
        // ("Emanuel", "Capogrosso T.") that a name search already reaches.
        return labelAddsToName(n.name, n.short)
          ? [n.id, n.name, n.tournaments, n.short]
          : [n.id, n.name, n.tournaments];
      });

    let entry = byCountry.get(slice.country);
    if (!entry) {
      byCountry.set(
        slice.country,
        (entry = { code: slice.country, name, iso2, genders: {} }),
      );
    }
    entry.genders[slice.gender as Gender] = { nodes: slice.nodes.length, edges: slice.edges.length };
  }

  // Which qualifying tournaments VIS publishes no field for — see
  // `Manifest.withoutField` for what they are and why they stay in
  // tournaments.json rather than being dropped from it.
  //
  // The condition mirrors the one the classification loop below writes files
  // under, deliberately and exactly: this list is what tells the site which
  // tournaments have a page, and a list that is merely *nearly* the set of
  // files on disk is worse than none, because the disagreement shows up as a
  // slug resolved two different ways rather than as an error.
  const withoutField = [...tournaments.values()]
    .filter((t) => t.code && !classifications.has(t.no))
    .map((t) => t.code!)
    .sort();
  log('field', `${withoutField.length} of ${tournaments.size} tournaments have none`);

  const manifest: Manifest = {
    generatedAt,
    sourceVersion,
    seasons: { from: seasonFrom, to: seasonTo },
    totals: {
      tournaments: tournaments.size,
      players: appearances.size,
      partnerships: partnerships.size,
    },
    tiers: tierCounts,
    countries: [...byCountry.values()].sort((a, b) => a.name.localeCompare(b.name)),
    withoutField,
  };
  // Written near the end of the run rather than here: `highlights` is cut from
  // the record boards, which are built from the finished slices several hundred
  // lines below. Nothing between reads the file.

  // --- one file per tournament: the full field that played it ---------------
  //
  // Written outside the slice loop because a classification is not a slice's
  // to own: Paris 2024 holds teams from fourteen federations, and the panel
  // that reads this is opened from whichever card happens to be in front of
  // the reader. One file each, keyed by FIVB's own code, so opening one event
  // fetches that event and nothing else.
  await mkdir(path.join(dir, 'classifications'), { recursive: true });

  /**
   * Player id -> the page they are published on, for every player who has one.
   *
   * The same keys the search index and the graph files use, because it is the
   * same slicing: this is where a name in a classification has to send a
   * reader, and the answer has to be a page that exists.
   */
  const publishedOn = new Map<number, string>();
  for (const slice of slices) {
    for (const node of slice.nodes) publishedOn.set(node.id, `${slice.country}-${slice.gender}`);
  }

  let classificationFiles = 0;
  /**
   * Editions collected as the classifications are written, keyed by series.
   *
   * Built here rather than in a pass of its own because this loop already
   * holds every field it needs — the sorted teams and the names — and reading
   * 1,610 classification files back off disk to find four rows in each would
   * be the same work twice.
   */
  const editionsBySeries = new Map<string, SeriesEdition[]>();

  /**
   * Slug per tournament code, built over the same set the prerenderer uses so
   * an edition's link and the page it points at cannot disagree. Both sides
   * call `tournamentSlugs`, which is what makes the code suffix land on the
   * same members of a clash in both, and both decide the set with `hasPage`:
   * the same set, not merely the same function, is what makes the suffixes
   * agree.
   */
  const now = new Date(generatedAt);
  const slugInputs = [...tournaments.values()].filter((t) =>
    hasPage(t, classifications.has(t.no), endsOnDate(t), now),
  );
  const slugByTournament = tournamentSlugs(slugInputs, (t) => ({
    name: t.name,
    season: t.season,
    gender: t.gender,
    code: t.code,
  }));
  const tournamentSlugMap = new Map(
    slugInputs.map((t) => [t.code, slugByTournament.get(t)!] as const),
  );

  let classifiedTeams = 0;
  let withoutCode = 0;
  /** Field appearances, and how many of them the guess below gets right. */
  let fieldNames = 0;
  let guessed = 0;
  for (const [tournamentNo, field] of classifications) {
    const tournament = tournaments.get(tournamentNo);
    // A tournament out of scope never reached the aggregation, so this is only
    // reachable if the two ever disagree. Skipping beats writing a file whose
    // name has to come from somewhere.
    if (!tournament) continue;
    // The file is named by FIVB's code, and `normaliseTournaments` keeps a
    // blank one. Written anyway, it would be `classifications/.json`, and a
    // second such event would overwrite the first. Every other use of the code
    // here (the slugs, `withoutField`, entry lists) already skips a blank one,
    // and so does the index, so there is no page that could ask for it. None
    // in the archive today; counted and logged so the first is noticed.
    if (!tournament.code) {
      withoutCode++;
      continue;
    }
    const teams = [...field.values()].sort(
      (x, y) =>
        // Placements first and in order, then the eliminations below them, and
        // the pair's own ids as a stable tie-break so the file does not churn
        // between runs that hold the same result.
        Number(x[0] < 0) - Number(y[0] < 0) || x[0] - y[0] || x[1] - y[1] || x[2] - y[2],
    );
    const named: Record<string, string> = {};
    for (const [, a, b] of teams) {
      for (const id of [a, b]) {
        if (!named[id]) named[id] = players.get(id)?.name ?? `Player ${id}`;
      }
    }

    // Published on the file so a classification can be read on its own, and
    // taken from VIS rather than from the code's first letter, which lies on
    // two tournaments — quirks §23.
    const gender = tournament.gender;

    // Where each name sends a reader, kept as the corrections to a guess: the
    // team's own federation plus the gender above. See ClassificationFile in
    // the schema for the measurement behind publishing it this way round.
    const elsewhere: Record<string, string | null> = {};
    for (const [, a, b, federation] of teams) {
      for (const id of [a, b]) {
        const actual = publishedOn.get(id) ?? null;
        fieldNames++;
        if (actual === `${federation}-${gender}`) guessed++;
        else elsewhere[id] = actual;
      }
    }

    // The first four *placements*, which is more than four teams whenever a
    // rank is shared — and it usually is (quirks §5).
    const memberOf = seriesFor({ code: tournament.code, tier: tournament.tier });
    if (memberOf.length > 0) {
      const top: SeriesEdition['top'] = [];
      const placings = [...new Set(teams.map((t) => t[0]).filter((r) => r > 0))].sort((a, b) => a - b);
      for (const rank of placings.slice(0, 4)) {
        for (const [, a, b, federation] of teams.filter((t) => t[0] === rank)) {
          top.push([rank, `${named[a] ?? `Player ${a}`} / ${named[b] ?? `Player ${b}`}`, federation]);
        }
      }
      for (const slug of memberOf) {
        const list = editionsBySeries.get(slug) ?? [];
        list.push({
          code: tournament.code,
          season: tournament.season,
          gender,
          slug: tournamentSlugMap.get(tournament.code) ?? '',
          name: tournament.name,
          top,
        });
        editionsBySeries.set(slug, list);
      }
    }

    classifiedTeams += teams.length;
    classificationFiles++;
    // Omitted entirely on the two thirds of tournaments whose whole field is
    // published where its own flags say it is.
    const corrected = Object.keys(elsewhere).length > 0;
    await writeFile(
      path.join(dir, 'classifications', `${tournament.code}.json`),
      [
        '{',
        `  "code": ${JSON.stringify(tournament.code)},`,
        `  "gender": ${JSON.stringify(gender)},`,
        // One line per team, which is the granularity a result changes at.
        `  "teams": [\n${teams.map((t) => `    ${JSON.stringify(t)}`).join(',\n')}\n  ],`,
        `  "players": ${jsonByKey(named, '  ')}${corrected ? ',' : ''}`,
        ...(corrected ? [`  "elsewhere": ${jsonByKey(elsewhere, '  ')}`] : []),
        '}',
      ].join('\n'),
    );
  }
  log(
    'classified',
    `${classifiedTeams.toLocaleString()} teams across ${classificationFiles.toLocaleString()} tournaments`,
  );
  if (withoutCode > 0) {
    log('classified', `${withoutCode} played tournament${withoutCode === 1 ? '' : 's'} with no FIVB code, not written`);
  }

  // --- one file per tournament without a result: who has entered ------------
  /*
   * A tournament with no field still has a page, so it needs something to put
   * on it. FIVB publishes the entry list well ahead of the event -- 58 teams
   * were entered for Corigliano Rossano nine days out -- and that is the
   * genuinely useful thing to show for a week that has not happened.
   *
   * Written for every fieldless tournament the index shows, which is the same
   * window, `RESULT_LAG_DAYS`: still to come, or played so
   * recently that FIVB has not written placements yet. A cancellation from
   * 2004 gets nothing, having neither a result nor a future.
   *
   * Written even when nobody has entered. The 2027 World Championships had
   * zero entries a year out, and an empty file is what lets its page say "no
   * entries yet" instead of failing to load.
   */
  await mkdir(path.join(dir, 'entries'), { recursive: true });
  // What each `Status` and `Type` value means, and the evidence for it, lives
  // with `entryStatus` and `ENTRY_ROUTE` in build.ts. Status 1 rows -- teams
  // VIS documents as deleted -- are the ones that made one player appear in
  // three different pairs before this filter existed.
  const { byTournament: entriesByTournament, dropped, repeats } = aggregateEntries(teamRows);
  if (dropped.size > 0) {
    const detail = [...dropped]
      .sort(([a], [b]) => a - b)
      .map(([status, n]) => `status ${status} ×${n}`)
      .join(', ');
    log('entries', `not published: ${detail}`);
  }
  if (repeats > 0) log('entries', `${repeats} rows repeating one already listed, listed once`);

  let entryFiles = 0;
  let entryTeams = 0;
  const enteredTwice: string[] = [];
  for (const tournament of tournaments.values()) {
    // Every event with a page and no result: the same rule as the index.
    if (classifications.has(tournament.no) || !hasPage(tournament, false, endsOnDate(tournament), now)) continue;

    /*
     * Ordered as FIVB orders it: entry points first, technical points to break
     * a tie, and the pair's own ids after that so the file does not churn
     * between runs that hold the same list.
     *
     * By points rather than by federation, which is how it read before, so a
     * reader sees the same order FIVB's own list has -- the order that decides
     * who gets in.
     */
    const all = entriesByTournament.get(tournament.no) ?? [];
    const teams = all.filter((t) => !t.withdrawal).sort(entryOrder);
    const withdrawn = all.filter((t) => t.withdrawal).sort(entryOrder);

    const named: Record<string, string> = {};
    const elsewhere: Record<string, string | null> = {};
    for (const { a, b, federation } of [...teams, ...withdrawn]) {
      for (const id of [a, b]) {
        if (!named[id]) named[id] = players.get(id)?.name ?? `Player ${id}`;
        const actual = publishedOn.get(id) ?? null;
        if (actual !== `${federation}-${tournament.gender}`) elsewhere[id] = actual;
      }
    }

    for (const [id, rows] of playersEnteredTwice(teams)) {
      const partners = rows.map((t) => named[t.a === id ? t.b : t.a]).join(' and ');
      enteredTwice.push(`${tournament.code} ${named[id]} (${id}) with ${partners}`);
    }

    entryFiles++;
    entryTeams += teams.length;
    const corrected = Object.keys(elsewhere).length > 0;
    await writeFile(
      path.join(dir, 'entries', `${tournament.code}.json`),
      [
        '{',
        `  "code": ${JSON.stringify(tournament.code)},`,
        `  "gender": ${JSON.stringify(tournament.gender)},`,
        `  "teams": [\n${teams.map((t) => `    ${JSON.stringify(entryTuple(t))}`).join(',\n')}\n  ],`,
        ...(withdrawn.length
          ? [`  "withdrawn": [\n${withdrawn.map((t) => `    ${JSON.stringify(entryTuple(t))}`).join(',\n')}\n  ],`]
          : []),
        `  "players": ${jsonByKey(named, '  ')}${corrected ? ',' : ''}`,
        ...(corrected ? [`  "elsewhere": ${jsonByKey(elsewhere, '  ')}`] : []),
        '}',
      ].join('\n'),
    );
  }
  log('entries', `${entryTeams} teams entered across ${entryFiles} tournaments without a result`);
  // Published as FIVB lists them, both teams, because no rule tells which
  // entry is the live one (playersEnteredTwice, quirks §27). Logged so the
  // entered count on such a page is known to be one team high.
  for (const line of enteredTwice) log('entries', `entered twice, FIVB lists both: ${line}`);

  // --- series ---------------------------------------------------------------
  /*
   * One file per series, each holding every edition and its first four
   * placements, plus an index from tournament code to the series it belongs
   * to.
   *
   * Split this way because of how it is read: a tournament page knows its own
   * code and nothing else, so it fetches the small index, learns it is a
   * Gstaad, and fetches only that. The 87% of tournaments in no series at all
   * pay for the index and stop there.
   */
  await mkdir(path.join(dir, 'series'), { recursive: true });
  const seriesIndex: Record<string, string[]> = {};
  let editionCount = 0;
  for (const definition of SERIES) {
    const editions = (editionsBySeries.get(definition.slug) ?? []).sort(
      // Newest first, then the men's draw before the women's, which is the
      // order the two are named in everywhere else on the site.
      (a, b) => b.season - a.season || a.gender.localeCompare(b.gender),
    );
    if (editions.length === 0) continue;
    editionCount += editions.length;
    for (const edition of editions) {
      (seriesIndex[edition.code] ??= []).push(definition.slug);
    }
    await writeFile(
      path.join(dir, 'series', `${definition.slug}.json`),
      [
        '{',
        `  "slug": ${JSON.stringify(definition.slug)},`,
        `  "name": ${JSON.stringify(definition.name)},`,
        `  "blurb": ${JSON.stringify(definition.blurb)},`,
        `  "editions": [\n${editions.map((e) => `    ${JSON.stringify(e)}`).join(',\n')}\n  ]`,
        '}',
        '',
      ].join('\n'),
    );
  }
  await writeFile(
    path.join(dir, 'series', 'index.json'),
    `{\n  "of": ${jsonByKey(seriesIndex, '  ')}\n}`,
  );
  log(
    'series',
    `${editionCount} editions across ${Object.keys(seriesIndex).length} tournaments in ${SERIES.length} series`,
  );
  // The number the published shape rests on: if the guess ever stopped being
  // nearly always right, storing the corrections would be the wrong trade and
  // this is where that shows.
  // A tree with no classifications has no names to count, and "NaN%" would
  // read as a fault in a run that has none.
  const share = fieldNames === 0 ? '' : ` (${((100 * guessed) / fieldNames).toFixed(2)}%)`;
  log(
    'field links',
    `${guessed.toLocaleString()} of ${fieldNames.toLocaleString()} names${share} reach their page from the team's own federation; ${(fieldNames - guessed).toLocaleString()} corrected`,
  );

  await writeFile(
    path.join(dir, 'search.json'),
    `{\n  "slices": ${jsonByKey(searchIndex, '  ')}\n}`,
  );

  log('results', `${resultRows.toLocaleString()} tournament entries across ${slices.length} slices`);
  log('search', `${Object.values(searchIndex).reduce((n, s) => n + s.length, 0).toLocaleString()} players indexed for cross-country search`);

  // --- records --------------------------------------------------------------
  /*
   * The archive's extremes, per category and gender — see records.ts for the
   * rules. Built from the slices rather than from the raw aggregation so a
   * row can only name a player who has a page to link to, and after the away
   * partners so a partner count includes the pairs the slicing dropped.
   */
  const degree = new Map<number, number>();
  for (const slice of slices) {
    for (const edge of slice.edges) {
      degree.set(edge.a, (degree.get(edge.a) ?? 0) + 1);
      degree.set(edge.b, (degree.get(edge.b) ?? 0) + 1);
    }
  }
  const recordPlayers: RecordPlayer[] = [];
  for (const slice of slices) {
    for (const node of slice.nodes) {
      const p = players.get(node.id)!;
      recordPlayers.push({
        id: node.id,
        name: p.name,
        federation: slice.country,
        gender: slice.gender,
        tournaments: node.tournaments,
        first: node.first,
        last: node.last,
        partners: (degree.get(node.id) ?? 0) + (awayPartners.get(node.id)?.length ?? 0),
        tourGold: podiumsByPlayer.get(node.id)?.gold ?? 0,
        worldGold: medalsByPlayer.get(node.id)?.['world-champs'].gold ?? 0,
        olympicGames: olympicGames.get(node.id) ?? 0,
        height: p.height,
      });
    }
  }
  const recordPlayerById = new Map(recordPlayers.map((p) => [p.id, p] as const));
  const recordPairs: RecordPair[] = [];
  for (const [key, pair] of partnerships) {
    const a = recordPlayerById.get(pair.a);
    const b = recordPlayerById.get(pair.b);
    // A half with no published page has nowhere to link, and a pair split
    // across the draws belongs to neither board.
    if (!a || !b || a.gender !== b.gender) continue;
    const seasons = [
      ...new Set([...pair.tournaments].map((t) => tournaments.get(t)?.season ?? 0).filter((s) => s > 0)),
    ].sort((x, y) => x - y);
    const honours = pairHonours.get(key);
    recordPairs.push({
      a: { id: a.id, name: a.name, federation: a.federation },
      b: { id: b.id, name: b.name, federation: b.federation },
      gender: a.gender,
      tournaments: pair.tournaments.size,
      first: pair.firstSeason,
      last: pair.lastSeason,
      seasons,
      decoration: honours ? decorationOf(honours) : { podiums: 0, titles: 0, olympics: 0, worlds: 0 },
      podiums: honours ? podiumsInOrder(honours.podiums, tournaments) : [],
    });
  }
  const records = buildRecords(recordPlayers, recordPairs);
  // The same instinct as the regression check, for the one file where a wrong
  // number is the whole content: a leaderboard built from half the team rows
  // still looks like a leaderboard.
  // The floor check on these boards runs in verifyTree, with the others.
  await writeFile(path.join(dir, 'records.json'), serializeRecords(records.file));

  log(
    'records',
    `${RECORD_KEYS.length} categories x ${records.file.top} rows per gender; ${records.withheld.length} rows withheld pending confirmation`,
  );
  // The standing TODO list: every one of these is a height the archive holds
  // and the file does not, until somebody checks it against a source outside
  // FIVB and adds the id to CONFIRMED_HEIGHTS in records.ts.
  for (const w of records.withheld) {
    const names = w.who.map((h) => `${h.name} (${h.federation}, ${h.id})`).join(' & ');
    console.log(`    TODO confirm ${w.key} ${w.gender} #${w.rank}: ${names} — ${w.value}`);
  }

  // The home page's "start here" cards, cut from the boards just built and
  // carried on the manifest — see `Highlight` for why there and not in
  // records.json. This is why manifest.json is written here, hundreds of lines
  // after it was assembled: the cards do not exist until the records do.
  manifest.highlights = pickHighlights(records.file);
  log(
    'highlights',
    manifest.highlights.length === HIGHLIGHTS.length
      ? `${manifest.highlights.length} cards for the start-here strip`
      : `${manifest.highlights.length} of ${HIGHLIGHTS.length} cards — the rest were withheld, empty, shared or opened a player already on the strip`,
  );
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  return { manifest, records: records.file, classificationFiles };
}

type Written = Awaited<ReturnType<typeof writeTree>>;

/**
 * The refusals that need the finished tree: file counts, and the archive-scale
 * floors that tell a broken fetch from a real change.
 */
async function verifyTree(dir: string, agg: Aggregate, tree: Written, previousTotals: DatasetTotals | null) {
  const { slices } = agg;
  const { classificationFiles, manifest } = tree;

  // The same instinct as the regression check, for the one file where a wrong
  // number is the whole content: a leaderboard built from half the team rows
  // still looks like a leaderboard.
  const belowFloor = [...recordsBelowFloor(tree.records), ...recordEventsAstray(tree.records)];
  if (belowFloor.length > 0) {
    throw new Error(`Refusing to publish — the records look broken, not merely changed:\n  ${belowFloor.join('\n  ')}`);
  }

  // Sanity-check the temp tree before letting it replace live data.
  const written = (await readdir(path.join(dir, 'graphs'))).length;
  if (written !== slices.length) {
    throw new Error(`Expected ${slices.length} graph files, wrote ${written} — refusing to publish`);
  }
  for (const kind of ['players', 'results']) {
    const count = (await readdir(path.join(dir, kind))).length;
    if (count !== slices.length) {
      throw new Error(`Expected ${slices.length} ${kind} files, wrote ${count} — refusing to publish`);
    }
  }

  // Classifications are counted against the tournaments that produced them
  // rather than against the slice count: there is one per event with a played
  // field, not one per slice, and the two numbers are unrelated.
  const classified = (await readdir(path.join(dir, 'classifications'))).length;
  if (classified !== classificationFiles) {
    throw new Error(
      `Expected ${classificationFiles} classification files, wrote ${classified} — refusing to publish`,
    );
  }

  // A rebuild that lost most of its data looks the same, from these numbers
  // alone, whether that's a real correction or FIVB silently handing back an
  // empty or truncated response. See regression.ts for why scale is the only
  // signal available to tell them apart.
  //
  // ALLOW_DATA_REGRESSION is the deliberate escape hatch for the one case
  // this can't tell apart from a broken fetch on its own: a real code change
  // that correctly excludes data that should never have been counted (e.g.
  // the Type-15 National Tour fix — a legitimate ~16% drop in one run). It is
  // wired to a workflow_dispatch checkbox, not a default, and this run is
  // never silent about using it: the drop is logged either way, published or
  // not, so it is visible in the run output and in the commit this produces.
  const regressions = checkForRegression(previousTotals, manifest.totals);
  if (regressions.length > 0) {
    const detail = `  ${regressions.join('\n  ')}`;
    if (process.env.ALLOW_DATA_REGRESSION === 'true') {
      console.warn(`  ! regression check bypassed (ALLOW_DATA_REGRESSION=true):\n${detail}`);
    } else {
      throw new Error(`Refusing to publish — this looks like a broken fetch, not a real change:\n${detail}`);
    }
  }
  return { graphFiles: written, classified };
}

/**
 * Ask FIVB whether it agrees with the partnerships about to be published.
 */
async function crossCheck(agg: Aggregate) {
  const { slices, awayPartners } = agg;
  // Every stage before this one is inference over team rows; this is the only
  // check that consults a second, independent answer to the same question (see
  // teammates.ts). It runs on a sample of 300 rather than every published
  // player (12,110 on 15 October 2026) because the point is to catch a
  // systemic aggregation bug, and a systemic bug shows up in 300 players as
  // readily as in all of them — at three requests of 100 instead of 122.
  //
  // Never blocks on being unable to *reach* VIS. The archive is already
  // fetched and built by now, so a network failure here would refuse to publish
  // a dataset that is fine, over a check that could not run. A disagreement is
  // a different matter and is treated as one.
  const published = new Map<number, Set<number>>();
  for (const slice of slices) {
    for (const node of slice.nodes) if (!published.has(node.id)) published.set(node.id, new Set());
    for (const edge of slice.edges) {
      published.get(edge.a)?.add(edge.b);
      published.get(edge.b)?.add(edge.a);
    }
  }
  for (const [id, list] of awayPartners) {
    if (!published.has(id)) published.set(id, new Set());
    for (const partner of list) published.get(id)!.add(partner.id);
  }

  // The try holds the network call and nothing else. It used to hold the
  // verdict too, and tell its own refusal apart from a failure to reach VIS by
  // the message starting "Refusing to publish" — so rewording the refusal
  // would have turned it into a warning and published anyway.
  let check: TeammateCheck | null = null;
  try {
    check = await verifyTeammates(published);
  } catch (err) {
    console.warn(`  ! teammate cross-check skipped: ${(err as Error).message}`);
  }
  if (check) {
    const mismatch = describeMismatches(check);
    if (mismatch === null) {
      log(
        'teammates',
        `${check.agreed}/${check.checked} sampled players match FIVB's own teammate list` +
          (check.unanswered ? `, ${check.unanswered} unanswered` : ''),
      );
    } else if (process.env.ALLOW_TEAMMATE_MISMATCH === 'true') {
      // Measured at exactly zero across every published player, so any
      // non-zero result is worth stopping for rather than logging past. The
      // escape hatch mirrors ALLOW_DATA_REGRESSION: deliberate, explicit, and
      // loud in the run output either way.
      console.warn(`  ! teammate check bypassed (ALLOW_TEAMMATE_MISMATCH=true):\n  ${mismatch}`);
    } else {
      throw new Error(`Refusing to publish — ${mismatch}`);
    }
  }
}

/** A tournament's last day as a date, or null when VIS gave none. */
const endsOnDate = (t: { endsOn: string | null }) => (t.endsOn === null ? null : new Date(`${t.endsOn}T00:00:00Z`));

/** Swap the new tree in for the live one. */
async function publish() {
  // Swap the new tree in, then delete the old one — never the other way round.
  // `rm` the live directory first and the window between the two calls is a
  // window with no data at all: interrupt the process there (CI cancelled, disk
  // full, Ctrl-C) and what is left is not "yesterday's data", it is nothing,
  // with the freshly built replacement still sitting under a name nothing
  // serves. Renaming the old tree aside keeps a complete directory at OUT_DIR
  // at every instant except the moment of the rename itself, which is atomic
  // within a filesystem.
  await rm(OLD_DIR, { recursive: true, force: true });
  const hadPrevious = existsSync(OUT_DIR);
  if (hadPrevious) await rename(OUT_DIR, OLD_DIR);
  try {
    await rename(TMP_DIR, OUT_DIR);
  } catch (err) {
    // Put the previous data back rather than leaving the site with none.
    if (hadPrevious) await rename(OLD_DIR, OUT_DIR).catch(() => {});
    throw err;
  }
  await rm(OLD_DIR, { recursive: true, force: true });
}

async function main() {
  const startedAt = Date.now();
  const generatedAt = new Date().toISOString();

  await recoverInterruptedSwap();

  // Read before anything below touches OUT_DIR, so this is genuinely the
  // previous run's data — not a `null` because we deleted it ourselves in the
  // meantime. Missing or unreadable (the very first run, or a corrupt file)
  // both mean "nothing to compare against"; the absolute floor check further
  // down is what protects that cold-start case instead.
  let previousTotals: DatasetTotals | null = null;
  try {
    const previous = JSON.parse(await readFile(path.join(OUT_DIR, 'manifest.json'), 'utf8'));
    previousTotals = previous.totals;
  } catch {
    /* no previous manifest to compare against */
  }

  const archive = await fetchArchive();
  const agg = aggregate(archive, generatedAt);
  // A collapse in matched entries means the upstream shape changed. Better to
  // fail loudly than to publish a graph that quietly lost most of its edges.
  if (agg.partnerships.size < 1000) {
    throw new Error(`Only ${agg.partnerships.size} partnerships aggregated — refusing to publish`);
  }
  const aka = await formerNames(agg.slices);
  const written = await writeTree(TMP_DIR, archive, agg, aka, generatedAt);
  const { graphFiles, classified } = await verifyTree(TMP_DIR, agg, written, previousTotals);
  await crossCheck(agg);
  await publish();

  // graphs + players + results, one classification per tournament with a
  // played field, plus the manifest, the tournament index, the search index
  // and the records. Entry lists and series are not counted here.
  log(
    'published',
    `${OUT_DIR} (${graphFiles * 3 + classified + 4} files) in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
  );
  log('config', `age-group world championships ${INCLUDE_AGE_GROUP ? 'included' : 'excluded'}`);
}

// Only when run as a script (`npm run ingest`), never on import. A test that
// imports `assertPopulated` used to start the whole ingest as a side effect:
// a live request to VIS on every `npm test`, and in principle a rebuild and
// swap of the published tree. The same guard prerender.ts has always had.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(async (err) => {
    // Leave whatever is already published untouched. If the failure landed
    // mid-swap, the previous tree is parked at OLD_DIR — put it back rather
    // than discarding it, so a failed run still leaves the site with data to
    // serve.
    await rm(TMP_DIR, { recursive: true, force: true }).catch(() => {});
    await recoverInterruptedSwap().catch(() => {});
    await rm(OLD_DIR, { recursive: true, force: true }).catch(() => {});
    console.error('\nIngest failed — existing data left in place.');
    console.error(err);
    process.exit(1);
  });
}
