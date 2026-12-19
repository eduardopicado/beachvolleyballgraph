/**
 * Serves `/records/` — the archive's extremes.
 *
 * A fourth sibling to `App`, `TournamentRoute` and `TournamentIndexRoute`,
 * mounted in `main.tsx` on the same principle: it fetches `records.json` and
 * the manifest (for country names, which a record row carries only as a
 * federation code), then `tournaments.json`, which names and addresses the
 * events behind a number. That one comes after the boards are drawn and is
 * not waited for: a reader who opens nothing never needs it.
 *
 * The draw lives in the URL for the reason the index's filter does — see
 * `recordsRoute.ts`.
 */

import { useEffect, useMemo, useState } from 'react';
import type { Gender } from '../../shared/schema';
import { GENDER_LABEL } from '../../shared/schema';
import { SITE_NAME } from '../../shared/site';
import { fetchRecordsAndManifest, fetchTournaments, peekRecordsAndManifest } from './lib/api';
import { useLoad, type Load } from './lib/load';
import { buildIndex } from './lib/tournamentIndex';
import { genderFromParams, paramsForGender, recordsPagePath } from './lib/recordsRoute';
import { Records } from './components/Records';
import { CouldNotLoad } from './components/CouldNotLoad';
import type { EventTournament } from './lib/records';

const BASE = import.meta.env.BASE_URL;

export default function RecordsRoute() {
  // Both from main.tsx when it fetched them first: the first frame is the boards.
  const load = useLoad('records', fetchRecordsAndManifest, peekRecordsAndManifest)!;
  const tournaments = useLoad('index', fetchTournaments)!;
  const [gender, setGender] = useState<Gender>(() => genderFromParams(new URLSearchParams(location.search)));

  // Through the index's own builder, so an event links to the address the
  // index and the prerenderer gave it — slugs are resolved over the whole set,
  // and a colliding pair carries FIVB's code (see `tournamentSlugs`).
  const byCode = useMemo((): Load<ReadonlyMap<string, EventTournament>> => {
    if (tournaments.status !== 'ready') return tournaments;
    if (load.status !== 'ready') return { status: 'loading' };
    const withoutField = new Set(load.data.manifest.withoutField ?? []);
    const rows = buildIndex(tournaments.data.tournaments, (code) => !withoutField.has(code));
    return { status: 'ready', data: new Map(rows.map((row) => [row.code, row])) };
  }, [tournaments, load]);

  useEffect(() => {
    const onPop = () => setGender(genderFromParams(new URLSearchParams(location.search)));
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    // The draw is in the title because it is in the URL: two tabs open on the
    // two draws should not be indistinguishable in a tab bar.
    document.title = `Records — ${GENDER_LABEL[gender]} — ${SITE_NAME}`;
  }, [gender]);

  if (load.status === 'failed') {
    return (
      <main className="records-page">
        <CouldNotLoad className="note" what="the records" onRetry={load.retry} />
      </main>
    );
  }

  if (load.status === 'loading') {
    return (
      <main className="records-page">
        <p className="note">Loading…</p>
      </main>
    );
  }

  const { records: file, manifest } = load.data;
  return (
    <Records
      file={file}
      countries={manifest.countries}
      gender={gender}
      onGender={(next) => {
        if (next === gender) return;
        const query = paramsForGender(next);
        history.pushState(null, '', `${recordsPagePath(BASE)}${query ? `?${query}` : ''}`);
        setGender(next);
      }}
      base={BASE}
      seasons={manifest.seasons}
      tournaments={byCode}
    />
  );
}
