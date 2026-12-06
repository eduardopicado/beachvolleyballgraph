/**
 * The files each page's first screen needs, fetched by `main.tsx` while that
 * page's code is still loading.
 *
 * A page drew itself as soon as its code arrived, before any of its data: a
 * frame of "Loading…", or a graph page titled "BRA men" over an empty graph,
 * then the finished page. Fetching here, alongside the code, and drawing only
 * once both are in, makes the first frame the finished one; each page reads
 * what arrived through the `peek` functions in api.ts.
 *
 * These never reject. A file that fails is left to the page, which asks again
 * and shows its own error with its own "Try again", as it always has.
 */

import {
  fetchClassification,
  fetchEntries,
  fetchGraph,
  fetchManifest,
  fetchPlayers,
  fetchRecords,
  fetchSeries,
  fetchSeriesIndex,
  fetchTournaments,
} from './api';
import { resolveSlice, sliceAddress } from './sliceAddress';
import type { TournamentPageFacts } from '../../../shared/schema';

const all = (...work: Promise<unknown>[]) => Promise.allSettled(work).then(() => undefined);

/** The index, then the slice the address names: the graph, the table and the figures. */
export function graphPage(where: Pick<Location, 'pathname' | 'search'>, base: string): Promise<void> {
  return all(
    fetchManifest().then((manifest) => {
      const { country, gender } = resolveSlice(manifest, sliceAddress(where, base));
      return all(fetchGraph(country, gender), fetchPlayers(country, gender));
    }),
  );
}

/**
 * A tournament page knows itself from the facts in its HTML: its field, and
 * the editions of its series. Without facts (an address the build never
 * wrote) it resolves itself from the index, which is fetched here.
 */
export function tournamentPage(facts: TournamentPageFacts | null): Promise<void> {
  if (!facts) return all(fetchTournaments(), fetchManifest());
  return all(
    facts.played ? fetchClassification(facts.code) : fetchEntries(facts.code),
    fetchSeriesIndex().then((index) => all(...(index.of[facts.code] ?? []).map(fetchSeries))),
  );
}

export const indexPage = () => all(fetchTournaments(), fetchManifest());
export const recordsPage = () => all(fetchRecords(), fetchManifest());
