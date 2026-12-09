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
import type { Gender, Manifest, RecordsFile, TournamentsFile } from '../../shared/schema';
import { GENDER_LABEL } from '../../shared/schema';
import { SITE_NAME } from '../../shared/site';
import { fetchManifest, fetchRecords, fetchTournaments, peekManifest, peekRecords } from './lib/api';
import { buildIndex } from './lib/tournamentIndex';
import { genderFromParams, paramsForGender, recordsPagePath } from './lib/recordsRoute';
import { Records } from './components/Records';

const BASE = import.meta.env.BASE_URL;

export default function RecordsRoute() {
  // Both from main.tsx when it fetched them first: the first frame is the boards.
  const [file, setFile] = useState<RecordsFile | null>(peekRecords);
  const [manifest, setManifest] = useState<Manifest | null>(peekManifest);
  const [failed, setFailed] = useState(false);
  const [tournaments, setTournaments] = useState<TournamentsFile | 'loading' | 'failed'>('loading');
  const [gender, setGender] = useState<Gender>(() => genderFromParams(new URLSearchParams(location.search)));

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchRecords(), fetchManifest()])
      .then(([r, m]) => {
        if (cancelled) return;
        setFile(r);
        setManifest(m);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchTournaments()
      .then((t) => !cancelled && setTournaments(t))
      .catch(() => !cancelled && setTournaments('failed'));
    return () => {
      cancelled = true;
    };
  }, []);

  // Through the index's own builder, so an event links to the address the
  // index and the prerenderer gave it — slugs are resolved over the whole set,
  // and a colliding pair carries FIVB's code (see `tournamentSlugs`).
  const byCode = useMemo(() => {
    if (tournaments === 'loading' || tournaments === 'failed' || !manifest) return tournaments === 'failed' ? 'failed' : 'loading';
    const withoutField = new Set(manifest.withoutField ?? []);
    return new Map(buildIndex(tournaments.tournaments, (code) => !withoutField.has(code)).map((row) => [row.code, row]));
  }, [tournaments, manifest]);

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

  if (failed) {
    return (
      <main className="records-page">
        <p className="note">Could not load the records.</p>
      </main>
    );
  }

  if (!file || !manifest) {
    return (
      <main className="records-page">
        <p className="note">Loading…</p>
      </main>
    );
  }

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
