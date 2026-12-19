/**
 * Data access for the published `/v1/` files.
 *
 * Everything is a static JSON fetch against the same origin, so there is no
 * client, no auth and no retry policy worth speaking of — but slices are
 * memoised because switching country back and forth is the common interaction.
 */

import type {
  GraphFile,
  Manifest,
  PlayersFile,
  ResultsFile,
  SearchIndex,
  ClassificationFile,
  EntriesFile,
  TournamentsFile,
  Gender,
  SeriesFile,
  SeriesIndexFile,
  RecordsFile,
} from '../../../shared/schema';
import {
  graphPath,
  manifestPath,
  playersPath,
  resultsPath,
  searchPath,
  classificationPath,
  entriesPath,
  tournamentsPath,
  recordsPath,
  seriesIndexPath,
  seriesPath,
} from '../../../shared/schema';

/** Vite rewrites this to the deploy base ("/" or "/<repo>/"). */
const BASE = import.meta.env.BASE_URL;

const cache = new Map<string, Promise<unknown>>();

/**
 * Every file that has arrived, by URL, readable without waiting.
 *
 * A promise can only be read after the render that asked for it: a component
 * that starts with `useState(null)` and fills it from an effect draws itself
 * once empty — "Loading…", or a graph page titled "BRA men" because the
 * country names had not arrived — and once full. `main.tsx` fetches what a
 * page's first screen needs before that page first draws, and the page reads
 * it from here in its initial state, so the first frame is the finished one.
 */
const arrived = new Map<string, unknown>();

function load<T>(url: string): Promise<T> {
  let hit = cache.get(url) as Promise<T> | undefined;
  if (!hit) {
    hit = fetch(url).then(async (res) => {
      if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
      const data = (await res.json()) as T;
      arrived.set(url, data);
      return data;
    });
    // A failed fetch must not be cached, or a transient blip is permanent.
    hit.catch(() => cache.delete(url));
    cache.set(url, hit);
  }
  return hit;
}

/** What `load` would resolve to, if it already has; null otherwise. */
function peek<T>(url: string): T | null {
  return (arrived.get(url) as T | undefined) ?? null;
}

export const fetchManifest = () => load<Manifest>(manifestPath(BASE));
export const peekManifest = () => peek<Manifest>(manifestPath(BASE));

export const fetchGraph = (country: string, gender: Gender) =>
  load<GraphFile>(graphPath(BASE, country, gender));
export const peekGraph = (country: string, gender: Gender) => peek<GraphFile>(graphPath(BASE, country, gender));

export const fetchPlayers = (country: string, gender: Gender) =>
  load<PlayersFile>(playersPath(BASE, country, gender));
export const peekPlayers = (country: string, gender: Gender) => peek<PlayersFile>(playersPath(BASE, country, gender));

/**
 * The cross-country player index. Its own fetch, triggered by the first
 * interaction with the search box rather than by page load — 391 KB that most
 * visits never need.
 */
export const fetchSearchIndex = () => load<SearchIndex>(searchPath(BASE));

/**
 * One tournament's full field. A few kilobytes, fetched when a reader opens
 * that tournament and never before — see `ClassificationFile` for why it is
 * one file per event rather than a slice of a larger one.
 */
export const fetchClassification = (code: string) =>
  load<ClassificationFile>(classificationPath(BASE, code));
export const peekClassification = (code: string) => peek<ClassificationFile>(classificationPath(BASE, code));

/** Who has entered a tournament that has no result yet. */
export const fetchEntries = (code: string) => load<EntriesFile>(entriesPath(BASE, code));
export const peekEntries = (code: string) => peek<EntriesFile>(entriesPath(BASE, code));

/**
 * The tournament index on its own.
 *
 * `fetchResults` already pulls this alongside a slice's results; the
 * tournament index page needs it without any slice at all, and so does a
 * tournament page that arrived without its prerendered facts (see
 * `TournamentPageFacts`). The browser cache makes the second caller free when
 * both happen in one visit.
 */
export const fetchTournaments = () => load<TournamentsFile>(tournamentsPath(BASE));
export const peekTournaments = () => peek<TournamentsFile>(tournamentsPath(BASE));

/** The archive's extremes, for `/records/`. Nothing else fetches it. */
export const fetchRecords = () => load<RecordsFile>(recordsPath(BASE));
export const peekRecords = () => peek<RecordsFile>(recordsPath(BASE));

/** Which series each tournament belongs to. Small; most pages stop here. */
export const fetchSeriesIndex = () => load<SeriesIndexFile>(seriesIndexPath(BASE));
export const peekSeriesIndex = () => peek<SeriesIndexFile>(seriesIndexPath(BASE));

/** One series and all its editions, fetched only when a page is in one. */
export const fetchSeries = (slug: string) => load<SeriesFile>(seriesPath(BASE, slug));
export const peekSeries = (slug: string) => peek<SeriesFile>(seriesPath(BASE, slug));

/**
 * The two files behind an expanded season, fetched together because neither is
 * usable alone: the results name no tournaments, the index names no players.
 *
 * Deliberately not part of the slice load (`fetchGraph`, `fetchPlayers`): this
 * is the largest data in the published tree and most visits never open a
 * season at all.
 */
export const fetchResults = (country: string, gender: Gender) =>
  Promise.all([
    load<ResultsFile>(resultsPath(BASE, country, gender)),
    load<TournamentsFile>(tournamentsPath(BASE)),
  ]).then(([results, index]) => ({ results, tournaments: index.tournaments }));

/**
 * The tournament index with the manifest, as one load: the index page, and a
 * tournament page without its prerendered facts, can draw nothing with either
 * alone. `peek` answers only when both have arrived.
 */
export const fetchIndexAndManifest = () =>
  Promise.all([fetchTournaments(), fetchManifest()]).then(([tournaments, manifest]) => ({ tournaments, manifest }));
export const peekIndexAndManifest = () => {
  const tournaments = peekTournaments();
  const manifest = peekManifest();
  return tournaments && manifest ? { tournaments, manifest } : null;
};

/** The records with the manifest, whose country names the boards print. */
export const fetchRecordsAndManifest = () =>
  Promise.all([fetchRecords(), fetchManifest()]).then(([records, manifest]) => ({ records, manifest }));
export const peekRecordsAndManifest = () => {
  const records = peekRecords();
  const manifest = peekManifest();
  return records && manifest ? { records, manifest } : null;
};
