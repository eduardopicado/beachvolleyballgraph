import { useEffect, useState } from 'react';
import { GENDERS, type Gender, type GraphFile, type Manifest, type PlayersFile } from '../../../shared/schema';
import { DEFAULT_COUNTRY, DEFAULT_GENDER } from '../../../shared/site';
import { fetchGraph, fetchManifest, fetchPlayers, peekGraph, peekManifest, peekPlayers } from './api';
import { resolveSlice, type SliceAddress } from './sliceAddress';
import { NOT_STARTED, phaseOf, settled, type SliceLoad } from './sliceLoad';

/** Own the index and slice requests. The address is fixed at mount, even
 * after the reader changes country and the page rewrites its URL. */
export function useSlice(initial: SliceAddress) {
  /*
   * Started from whatever main.tsx already fetched for this address: the
   * index, and the slice it names. With them in hand the first frame is the
   * finished page. Without them (a fetch that failed or is slow) the page
   * starts empty and fills in as before.
   */
  const [manifest, setManifest] = useState<Manifest | null>(peekManifest);
  const [first] = useState(() => {
    const m = peekManifest();
    return m ? resolveSlice(m, initial) : null;
  });
  /** Why the data index did not load; the page cannot draw anything without it. */
  const [indexError, setIndexError] = useState<string | null>(null);
  /** Bumped by the index panel's "Try again", which reruns the fetch below. */
  const [indexAttempt, setIndexAttempt] = useState(0);
  const [country, setCountry] = useState(first?.country ?? initial.country ?? DEFAULT_COUNTRY);
  const [gender, setGender] = useState<Gender>(first?.gender ?? initial.gender ?? DEFAULT_GENDER);
  const [graph, setGraph] = useState<GraphFile | null>(() => (first ? peekGraph(first.country, first.gender) : null));
  const [details, setDetails] = useState<PlayersFile | null>(() =>
    first ? peekPlayers(first.country, first.gender) : null,
  );
  /**
   * The load of the slice last asked for; see lib/sliceLoad.ts. What the page
   * shows is `phase`, worked out from it, the slice wanted now and whether a
   * graph is on screen. "Loading" is a load about some other slice as well as
   * one under way: as an effect-set flag it stayed false for the first render
   * after a change of country, which showed the old graph undimmed under the
   * new country's name.
   */
  const [load, setLoad] = useState<SliceLoad>(() =>
    first && graph && details ? settled(NOT_STARTED, `${first.country}-${first.gender}`, { ok: true }) : NOT_STARTED,
  );
  const want = `${country}-${gender}`;

  // --- manifest ------------------------------------------------------------
  useEffect(() => {
    fetchManifest()
      .then((m) => {
        setManifest(m);
        // The slice this address names; see lib/sliceAddress.ts. Already the
        // state when main.tsx fetched the index first, and then a no-op.
        const slice = resolveSlice(m, initial);
        setCountry(slice.country);
        setGender(slice.gender);
      })
      .catch((e: Error) =>
        setIndexError(
          `Could not load the data index (${e.message}).`,
        ),
      );
  }, [indexAttempt, initial]);

  // Keep gender valid for the chosen country. During render rather than in an
  // effect, which React supports for adjusting state to an input: the render
  // holding a gender the country does not have is replaced before it commits,
  // where the effect let it commit first.
  const genderEntry = manifest?.countries.find((c) => c.code === country);
  if (genderEntry && !genderEntry.genders[gender]) {
    const other = GENDERS.find((g) => genderEntry.genders[g]);
    if (other) setGender(other);
  }

  // --- slice ---------------------------------------------------------------
  useEffect(() => {
    if (!manifest) return;
    const entry = manifest.countries.find((c) => c.code === country);
    if (!entry?.genders[gender]) return;

    const key = `${country}-${gender}`;
    let cancelled = false;
    Promise.all([fetchGraph(country, gender), fetchPlayers(country, gender)])
      .then(([g, p]) => {
        if (cancelled) return;
        setGraph(g);
        setDetails(p);
        setLoad((l) => settled(l, key, { ok: true }));
      })
      .catch((e: Error) => !cancelled && setLoad((l) => settled(l, key, { ok: false, message: e.message })));
    return () => {
      cancelled = true;
    };
    // `load.attempt`: "Try again" on a failed slice reruns this for the same one.
  }, [manifest, country, gender, load.attempt]);

  return {
    manifest, indexError, country, gender, graph, details, setCountry, setGender,
    phase: phaseOf(load, want, graph !== null),
    retryIndex() {
      setIndexError(null);
      setIndexAttempt((n) => n + 1);
    },
    setLoad,
  };
}
