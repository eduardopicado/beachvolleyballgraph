import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AwayPartner, Gender, GraphFile, Manifest, MedalCounts, PlayerDetail, PlayersFile } from '../../shared/schema';
import { GENDERS } from '../../shared/schema';
import { fetchGraph, fetchManifest, fetchPlayers, peekGraph, peekManifest, peekPlayers } from './lib/api';
import { flagEmoji, formatMedals, plural } from './lib/format';
import { CONTACT_EMAIL, DEFAULT_COUNTRY, DEFAULT_GENDER, SOURCE_NAME, SOURCE_URL, sliceHead } from '../../shared/site';
import { resolveSlice, sliceAddress } from './lib/sliceAddress';
import { Controls, MIN_TOGETHER_OPTIONS } from './components/Controls';
import { filterByStrength } from './lib/filter';
import { parseMinTogether } from './lib/params';
import { indexPath } from './lib/indexRoute';
import { FROM_PARAM, labelFor, parseFrom } from './lib/cameFrom';
import { recordsPagePath } from './lib/recordsRoute';
import type { SearchablePlayer } from './lib/search';
import { sliceSlug, tournamentPath } from '../../shared/slug';
import { PartnershipGraph } from './components/PartnershipGraph';
import { PathPanel } from './components/PathPanel';
import { indexPartnerships, pathEdgeKeys, pathNodeIds, findPath } from './lib/path';
import { PlayerCard, type AwayRow, type PartnerRow } from './components/PlayerCard';
import { StartHere } from './components/StartHere';
import { StatTiles, type Stat } from './components/StatTiles';
import { TableView, type TableRow } from './components/TableView';
import { NOT_STARTED, phaseOf, retry, settled, type SliceLoad } from './lib/sliceLoad';
import { nextSlot, selectedOf, slotFrom, type Slot, type SlotEvent } from './lib/cardSlot';
import './App.css';

/** Read/write the current slice in the URL so a view is linkable. */
function readUrl(): {
  slug: string | null;
  country: string | null;
  gender: Gender | null;
  player: number | null;
  min: number | null;
  pathTo: number | null;
  from: string | null;
} {
  const params = new URLSearchParams(location.search);
  const player = Number(params.get('player'));
  const pathTo = Number(params.get('path'));
  return {
    // The slice the address names, read as main.tsx reads it to fetch it early.
    ...sliceAddress(location, import.meta.env.BASE_URL),
    player: Number.isFinite(player) && player > 0 ? player : null,
    min: parseMinTogether(params.get('min'), MIN_TOGETHER_OPTIONS),
    pathTo: Number.isFinite(pathTo) && pathTo > 0 ? pathTo : null,
    from: parseFrom(params.get(FROM_PARAM)),
  };
}

/** Point a <link> or <meta> tag in the document head at a new value. */
function setHeadTag(selector: string, attr: 'href' | 'content', value: string) {
  const el = document.head.querySelector(selector);
  if (el) el.setAttribute(attr, value);
}

export default function App() {
  // State, not a memo: React may drop a memoised value and recompute it, and this
  // must be read once, at mount — see `startedAtRoot` below.
  const [initial] = useState(readUrl);

  /**
   * Did this load arrive at the bare site root?
   *
   * The "start here" strip renders here and nowhere else, and "here" is a fact
   * about the mount, not about the current state: the effect below rewrites `/`
   * to `/brazil-men/` on the first render, so by the time anything asks, the
   * address bar no longer says root. Reading `initial` — captured once, at
   * mount — is what makes the answer stable for the life of the page, and it is
   * also what keeps the strip put when the reader changes country: they came in
   * the front door and the door does not move behind them.
   *
   * A legacy deep link (`/?country=USA&gender=W`) is not the front door even
   * though its path is `/`. It is a page about something, the same as a slice
   * URL, so it gets the same treatment.
   */
  const atRoot = initial.slug === null && initial.country === null && initial.player === null;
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
  /**
   * What the slot beside the graph holds — nothing, a player's card, or the
   * path from that player — as one value, changed only through `send`. See
   * lib/cardSlot.ts for the bug three separate flags allowed.
   */
  const [slot, setSlot] = useState<Slot>(() => slotFrom(initial.player, initial.pathTo));
  const send = useCallback((event: SlotEvent) => setSlot((s) => nextSlot(s, event)), []);
  const selectedId = selectedOf(slot);
  const pathOpen = slot.kind === 'path';
  const pathTo = slot.kind === 'path' ? slot.to : null;
  /**
   * The player this page loaded already showing, so closing their card can
   * hand the reader back to wherever sent them here.
   *
   * `initial.player` came from the URL at mount, not from a click inside the
   * graph — the tournament page's entry list does a full navigation to
   * `<slice>/?player=<id>` (`TournamentRoute`'s `onSelectPlayer`), because the
   * graph and the tournament page are separate mounts. That means the
   * browser's own history already has the referring page one entry back;
   * closing the card with a plain deselect never used it, so a
   * reader arriving from a tournament page closed the profile and found
   * themselves stranded in the graph instead of back where they came from.
   *
   * One-shot rather than a standing comparison against `selectedId`: consumed
   * the first time the card is closed, whatever the outcome, so a reader who
   * closes, searches for the same player again and closes a second time gets
   * the ordinary in-place close — that second visit is their own browsing,
   * not a continuation of the link that brought them here.
   */
  const arrivedOnPlayer = useRef(initial.player);
  /**
   * The tournament page that opened this card, for the link back to it at the
   * top of the card (lib/cameFrom.ts).
   *
   * Kept while a card stays open, whoever it shows: a reader who follows a
   * partner or two from the card has not left the tournament they came from,
   * and that is exactly when the browser's own back button stops being a
   * single press. Dropped the moment no card is open, however it closed — the
   * way back belongs to the card, and a card opened later from the graph or
   * search is the reader's own browsing, not the tournament's.
   */
  const [cameFrom, setCameFrom] = useState(initial.player ? initial.from : null);
  // During render rather than in an effect, so no frame ever shows a card
  // opened from the graph still carrying the tournament's link. React's own
  // pattern for state that follows other state; it settles in one pass.
  if (cameFrom !== null && selectedId === null) setCameFrom(null);
  const back = useMemo(() => {
    if (!cameFrom) return null;
    const href = tournamentPath(import.meta.env.BASE_URL, cameFrom);
    return { href, label: labelFor(cameFrom) };
  }, [cameFrom]);
  const [layoutKey, setLayoutKey] = useState(0);
  /** Hide partnerships below this many shared tournaments. 1 = show all. */
  const [minTogether, setMinTogether] = useState(initial.min ?? 1);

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
          `Could not load the data index (${e.message}). If you are running locally, generate it first with \`npm run ingest\`.`,
        ),
      );
    // The address is read once, at mount. A retry reads it again, which is
    // still right: nothing can change the slice before the index has loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indexAttempt]);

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

  // A path is a statement about one slice, so changing country or gender ends
  // it rather than leaving a far end pointing at somebody who is no longer here.
  //
  // Compares against the slice it last ran for rather than just depending on
  // the two values, because an effect also fires on mount — which cleared the
  // path a shared link had just opened, before anything was rendered.
  const pathSlice = useRef(`${country}-${gender}`);
  useEffect(() => {
    const key = `${country}-${gender}`;
    if (pathSlice.current === key) return;
    pathSlice.current = key;
    send({ type: 'closePath' });
  }, [country, gender, send]);

  // --- URL and document head sync -----------------------------------------
  useEffect(() => {
    if (!manifest) return;
    const entry = manifest.countries.find((c) => c.code === country);
    if (!entry) return;

    // Keep the address bar on the canonical prerendered path, so a copied link
    // matches the URL that is actually indexed.
    const base = import.meta.env.BASE_URL;
    const params = new URLSearchParams();
    if (minTogether > 1) params.set('min', String(minTogether));
    if (selectedId) params.set('player', String(selectedId));
    // Only a finished path is worth linking to.
    if (selectedId && pathOpen && pathTo) params.set('path', String(pathTo));
    const query = params.toString();
    const url = `${base}${sliceSlug(entry.name, gender)}/${query ? `?${query}` : ''}`;
    // The way back stays in the address, so a reload keeps it, but not in the
    // canonical or shared URL below: where this reader came from is not part
    // of the page.
    if (selectedId && cameFrom) params.set(FROM_PARAM, cameFrom);
    const here = params.toString();
    history.replaceState(null, '', `${base}${sliceSlug(entry.name, gender)}/${here ? `?${here}` : ''}`);

    const counts = entry.genders[gender];
    const { title, description } = sliceHead(
      entry.name,
      gender,
      { players: counts?.nodes ?? 0, partnerships: counts?.edges ?? 0 },
      manifest.seasons.from,
    );

    document.title = title;
    setHeadTag('link[rel="canonical"]', 'href', new URL(url, location.origin).toString());
    setHeadTag('meta[name="description"]', 'content', description);
    setHeadTag('meta[property="og:title"]', 'content', title);
    setHeadTag('meta[property="og:description"]', 'content', description);
    setHeadTag('meta[property="og:url"]', 'content', new URL(url, location.origin).toString());
  }, [manifest, country, gender, selectedId, minTogether, pathTo, pathOpen, cameFrom]);

  // --- derived -------------------------------------------------------------
  /** See lib/filter.ts for why an orphaned player leaves with their edges. */
  const { nodes: visibleNodes, edges: visibleEdges } = useMemo(
    () => filterByStrength(graph?.nodes ?? [], graph?.edges ?? [], minTogether),
    [graph, minTogether],
  );

  const nodesById = useMemo(
    () => new Map(visibleNodes.map((n) => [n.id, n])),
    [visibleNodes],
  );

  /**
   * Adjacency for the partnership path, built from the *filtered* slice.
   *
   * A route through a partnership the reader has hidden with "min. events
   * together" is a route they cannot see on the graph, which reads as a bug
   * rather than as an answer — so the walk and the picture share one source.
   */
  const partnerships = useMemo(
    () => indexPartnerships(visibleNodes, visibleEdges),
    [visibleNodes, visibleEdges],
  );

  const pathResult = useMemo(
    () =>
      selectedId !== null && pathOpen && pathTo !== null
        ? findPath(partnerships, selectedId, pathTo)
        : null,
    [partnerships, selectedId, pathTo, pathOpen],
  );
  const litNodes = useMemo(() => pathNodeIds(pathResult), [pathResult]);
  const litEdges = useMemo(() => pathEdgeKeys(pathResult), [pathResult]);

  const partnersByPlayer = useMemo(() => {
    const map = new Map<number, PartnerRow[]>();
    for (const edge of visibleEdges) {
      const a = nodesById.get(edge.a);
      const b = nodesById.get(edge.b);
      if (!a || !b) continue;
      if (!map.has(edge.a)) map.set(edge.a, []);
      if (!map.has(edge.b)) map.set(edge.b, []);
      map.get(edge.a)!.push({ node: b, t: edge.t, f: edge.f, l: edge.l, s: edge.s, r: edge.r });
      map.get(edge.b)!.push({ node: a, t: edge.t, f: edge.f, l: edge.l, s: edge.s, r: edge.r });
    }
    for (const list of map.values()) list.sort((x, y) => y.t - x.t || x.node.name.localeCompare(y.node.name));
    return map;
  }, [visibleEdges, nodesById]);

  const detailsById = useMemo(
    () => new Map((details?.players ?? []).map((p) => [p.id, p])),
    [details],
  );

  /**
   * Names for the whole slice, before the strength filter thins it. The player
   * card's expanded seasons list every tournament a player entered, including
   * ones played with a partner whose edge the filter is currently hiding —
   * `nodesById` above cannot name those.
   */
  const namesById = useMemo(
    () => new Map((graph?.nodes ?? []).map((n) => [n.id, n.name])),
    [graph],
  );

  /**
   * Federation code -> ISO-2, for flags on federations that are not the slice's
   * own. The manifest is the only place that mapping exists on the client, and
   * a tournament's classification is full of them: Paris 2024 alone draws teams
   * from fourteen federations.
   */
  const iso2Of = useCallback(
    (code: string) => manifest?.countries.find((c) => c.code === code)?.iso2 ?? null,
    [manifest],
  );

  /**
   * The selected player's partners from other federations, resolved against
   * the manifest so each one can carry its own flag and country name.
   *
   * `linkable` is false when that country x gender slice was too small to
   * publish (fewer than two players): the partner is real and still worth
   * naming, but there is no page to send anyone to.
   */
  const awayRows: AwayRow[] = useMemo(() => {
    const list = selectedId ? (detailsById.get(selectedId)?.away ?? []) : [];
    const named = (code: string) => {
      const entry = manifest?.countries.find((c) => c.code === code);
      return { countryName: entry?.name ?? code, flag: flagEmoji(entry?.iso2, code), entry };
    };
    return list.map((partner) => {
      const now = named(partner.fed);
      // What the pair actually represented, oldest first — one entry for
      // almost all of them, more for a pair who kept playing through a
      // transfer.
      const then = (partner.at ?? []).map(([season, code]) => ({
        season,
        fed: code,
        ...named(code),
      }));
      return {
        partner,
        countryName: now.countryName,
        flag: now.flag,
        then,
        linkable: Boolean(now.entry?.genders[partner.gender]),
      };
    });
  }, [selectedId, detailsById, manifest]);

  /**
   * Follow an away partner into the slice they actually live in.
   *
   * The threshold goes back to "All" for the reason `selectFieldPlayer` and
   * `jumpToPlayer` give: it described the graph the reader was reading, and
   * carried into another country it can hide the partner they just clicked —
   * at which point the effect that drops a selection the visible graph lacks
   * closed the card and left a bare country page.
   */
  const selectAwayPartner = useCallback((partner: AwayPartner) => {
    setCountry(partner.fed);
    setGender(partner.gender);
    setMinTogether(1);
    send({ type: 'select', player: partner.id });
  }, [send]);

  /**
   * Open a player from a tournament's field, on the page they belong to.
   *
   * A classification is not a slice, and that is the whole reason this exists:
   * Paris 2024 alone holds teams from fourteen federations, so most names in a
   * field are not on the page the reader is looking at. Setting the id alone —
   * which is what this used to do, sharing the graph's plain selection — left
   * `selectedId` pointing at somebody the current slice has never heard of, and
   * the card simply vanished. From the reader's side: click a name in a
   * tournament, lose the card and land back on a bare country page.
   *
   * So it does what following an away partner does, and what the search box
   * does for a match from elsewhere: the slice and the selection move together.
   * `setMinTogether(1)` for the same reason `jumpToPlayer` does it — the
   * threshold is a statement about the graph the reader was reading, and
   * carrying it into a new country can hide the player they just asked for.
   */
  const selectFieldPlayer = useCallback(
    (id: number, slice: { country: string; gender: Gender }) => {
      if (slice.country !== country || slice.gender !== gender) {
        setCountry(slice.country);
        setGender(slice.gender);
        setMinTogether(1);
        send({ type: 'select', player: id });
        return;
      }
      // Already here, and possibly hidden by the threshold rather than absent.
      if (!nodesById.has(id)) setMinTogether(1);
      send({ type: 'select', player: id });
    },
    [country, gender, nodesById, send],
  );

  const countryEntry = manifest?.countries.find((c) => c.code === country);
  const sliceName = countryEntry?.name ?? country;
  const sliceCounts = countryEntry?.genders[gender];
  const flag = flagEmoji(countryEntry?.iso2, countryEntry?.code);

  const tableRows: TableRow[] = useMemo(
    () =>
      visibleNodes.map((n) => {
        const partners = partnersByPlayer.get(n.id) ?? [];
        return { ...n, partners: partners.length, topPartner: partners[0]?.node.name ?? null };
      }),
    [visibleNodes, partnersByPlayer],
  );

  const stats: Stat[] = useMemo(() => {
    const nodes = visibleNodes;
    const edges = visibleEdges;
    if (nodes.length === 0) return [];

    const result: Stat[] = [];

    // A country-wide bonus fact, not about any specific pairing: every
    // player's medals summed for the whole slice, deliberately unfiltered by
    // the "min events together" slider above -- a medal already won
    // shouldn't disappear because that slider hid a player's current edges.
    // Kept right after the player count (rather than at the end, with the
    // partnership stats) since it describes the country, not the graph.
    // Olympic and World Championships tallies are kept separate, same as on
    // the player card: they are not the same prestige, and merging them
    // would hide which is which.
    //
    // Each row here is a *player's own* medal count (correctly 1 each for
    // both members of a winning pair -- that is how many medals they
    // personally own). Summing that across the whole country counts every
    // team medal twice, once per teammate, so the country total needs
    // dividing by 2 to land back on medals-per-event -- the convention
    // official country medal tables use for team sports (one medal per
    // event, not one per athlete). Safe to assume exactly 2 credits per
    // event here: FIVB pairs are always same-federation, so both teammates
    // fall in this same country x gender slice.
    //
    // Rounded rather than divided outright: a teammate whose federation tag
    // has since drifted from their partner's (see the Schalk/Saxton case) can
    // leave a medal credited on just one side of this slice, which would
    // otherwise show as a stray ".5".
    const perEvent = (pick: (p: PlayerDetail) => MedalCounts | undefined): MedalCounts => {
      const total = { gold: 0, silver: 0, bronze: 0 };
      for (const p of details?.players ?? []) {
        const counts = pick(p);
        if (!counts) continue;
        total.gold += counts.gold;
        total.silver += counts.silver;
        total.bronze += counts.bronze;
      }
      return {
        gold: Math.round(total.gold / 2),
        silver: Math.round(total.silver / 2),
        bronze: Math.round(total.bronze / 2),
      };
    };

    // Three tiles at most, in ascending order of how many countries have one.
    // The tour tally is the same three colours rather than a total: a total
    // says 149 and loses that 73 of them were wins.
    const tiles: [label: string, counts: MedalCounts][] = [
      ['Olympics', perEvent((p) => p.olympics)],
      ['Worlds', perEvent((p) => p.worldChamps)],
      ['Tour podiums', perEvent((p) => p.tour)],
    ];
    for (const [label, counts] of tiles) {
      if (counts.gold + counts.silver + counts.bronze > 0) {
        result.push({ label, value: formatMedals(counts) });
      }
    }

    const degrees = nodes.map((n) => (partnersByPlayer.get(n.id)?.length ?? 0));
    const avg = degrees.reduce((a, b) => a + b, 0) / nodes.length;
    const longest = [...edges].sort((a, b) => b.t - a.t)[0];
    // Competition names, not legal ones — the same `short` the graph labels
    // use. A tile is not the place for 'Christopher St. John "Sinjin" Smith &
    // Carl John Henkel'; "Sinjin Smith & Henkel" is what anyone following the
    // sport would call them, and it fits.
    const longestNames = longest
      ? `${nodesById.get(longest.a)?.short ?? '?'} & ${nodesById.get(longest.b)?.short ?? '?'}`
      : '—';
    result.push(
      { label: 'Partnerships', value: edges.length.toLocaleString() },
      { label: 'Avg. partners', value: avg.toFixed(1), detail: 'per player' },
      {
        label: 'Longest pairing',
        value: longest ? `${longest.t}` : '—',
        detail: longest ? `${longestNames} · ${longest.f}–${longest.l}` : undefined,
      },
    );

    return result;
  }, [visibleNodes, visibleEdges, partnersByPlayer, nodesById, details]);

  const totalNodes = graph?.nodes.length ?? 0;
  const hidden = totalNodes - visibleNodes.length;
  const hero: Stat | undefined = graph
    ? {
        label: 'Players',
        value: visibleNodes.length.toLocaleString(),
        detail: hidden > 0 ? `of ${totalNodes.toLocaleString()} · ${graph.countryName}` : graph.countryName,
      }
    : undefined;

  const selectedNode = selectedId === null ? null : (nodesById.get(selectedId) ?? null);

  const selectPlayer = useCallback((id: number | null) => send({ type: 'select', player: id }), [send]);

  /**
   * The card's own close button and Escape key, as opposed to tapping empty
   * canvas or picking someone else — both of which are the reader choosing
   * where to look next, not "I am done here". See `arrivedOnPlayer`.
   */
  const closeCard = useCallback(() => {
    const arrivedOn = arrivedOnPlayer.current;
    arrivedOnPlayer.current = null;
    if (arrivedOn !== null && selectedId === arrivedOn && history.length > 1) {
      // `history.length > 1` rather than trying to inspect the referrer: a
      // graph page opened as the very first thing in a tab (typed, bookmarked)
      // has nothing to go back to, and `history.back()` there would be a
      // close button that silently does nothing — worse than not trying.
      history.back();
      return;
    }
    send({ type: 'select', player: null });
  }, [selectedId, send]);

  /**
   * Selection from the search box, which unlike the graph, the table and the
   * partner list can reach a player the strength filter is currently hiding.
   *
   * Searching the visible set only would answer "no players match" for someone
   * who is in this country's data and merely filtered out — indistinguishable
   * from a typo, and unfixable without first guessing that the threshold is to
   * blame. So the search covers the whole slice and picking a hidden player
   * drops the threshold back to "All" to reveal them. The segmented control
   * moves with it, so the change is visible rather than silent.
   */
  const jumpToPlayer = useCallback(
    (player: SearchablePlayer) => {
      // A match from another slice: switch with the selection, the same move an
      // away partner makes. The graph, the table and the stats all follow the
      // new country, so this is a page change with a player already picked
      // rather than a selection that happens to be somewhere else.
      //
      // The test is whether the slice *differs*, not whether it is set. Every
      // search row carries one now — that changed when every row started naming
      // a country — and a presence check had quietly become "always true",
      // which reset the threshold on every pick, including a player standing
      // right there in the graph at the threshold the reader chose.
      if (player.slice.country !== country || player.slice.gender !== gender) {
        setCountry(player.slice.country);
        setGender(player.slice.gender);
        setMinTogether(1);
        send({ type: 'select', player: player.id });
        return;
      }
      if (!nodesById.has(player.id)) setMinTogether(1);
      send({ type: 'select', player: player.id });
    },
    [nodesById, country, gender, send],
  );

  // Matches the player card's height to the graph's actual rendered height
  // (see PartnershipGraph's onSize doc comment for why this can't be plain
  // CSS grid stretch).
  const [graphHeight, setGraphHeight] = useState<number | null>(null);
  const onGraphSize = useCallback((size: { height: number }) => setGraphHeight(size.height), []);

  // Clear a selection that does not exist in the newly loaded slice — but only
  // once the loaded slice is the one being asked for. Following an away
  // partner sets the country, the gender and the selection together, and for
  // the moment before the new graph arrives the old one is still in state;
  // judging the selection against it would throw away a player who is about to
  // be perfectly valid.
  //
  // During render, like the gender above, so no committed render — and no URL
  // written from one — names a player the loaded graph does not have.
  if (
    selectedId !== null &&
    graph &&
    graph.country === country &&
    graph.gender === gender &&
    !nodesById.has(selectedId)
  ) {
    send({ type: 'select', player: null });
  }

  // Without the data index there is no country to choose, so this panel is
  // the whole page. A slice that fails is shown below the filters instead.
  if (indexError) {
    return (
      <main className="app">
        <div className="error-panel" role="alert">
          <h1>Data unavailable</h1>
          <p>{indexError}</p>
          <button
            type="button"
            className="retry"
            onClick={() => {
              setIndexError(null);
              setIndexAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        </div>
      </main>
    );
  }

  const phase = phaseOf(load, want, graph !== null);
  const loading = phase === 'loading' || phase === 'switching';

  return (
    <div className="app">
      <main>
        {/* The page is titled with what it shows. The site's name is in the bar
            above, and printing it again here put it on screen twice; the
            heading that used to sit over the graph ("Brazil · Men") said what
            this one now says, so it went. The figures are the whole slice's,
            not the slider's, so the title holds still while the reader filters. */}
        <div className="masthead">
          <h1>
            {sliceName} {gender === 'M' ? 'men' : 'women'}
          </h1>
          {sliceCounts && manifest && (
            <p>
              Who has played with whom in FIVB international beach volleyball since{' '}
              {manifest.seasons.from}: {sliceCounts.nodes.toLocaleString('en-US')}{' '}
              {sliceCounts.nodes === 1 ? 'player' : 'players'} and{' '}
              {sliceCounts.edges.toLocaleString('en-US')}{' '}
              {sliceCounts.edges === 1 ? 'partnership' : 'partnerships'}.
            </p>
          )}
        </div>

        {manifest && (
          <Controls
            manifest={manifest}
            country={country}
            gender={gender}
            onCountry={(code) => {
              setCountry(code);
              send({ type: 'select', player: null });
            }}
            onGender={(g) => {
              setGender(g);
              send({ type: 'select', player: null });
            }}
            minTogether={minTogether}
            onMinTogether={setMinTogether}
            players={graph?.nodes ?? []}
            onSelectPlayer={jumpToPlayer}
          />
        )}

        {/* Refetch keeps the frame: the previous render stays, dimmed. */}
        <div className={loading ? 'slice-content is-loading' : 'slice-content'}>
          {/*
            A slice that did not arrive, first or after another. The masthead and
            filters stay so the reader can choose something else, but nothing
            below them may: after a switch the graph, figures and table would
            still hold the previous slice, under the new country's name. "Try
            again" because choosing the same country again cannot work — the
            select already holds it and fires no change.
          */}
          {phase === 'first-failed' || phase === 'switch-failed' ? (
            <div className="error-panel" role="alert">
              <h2>
                Could not load {countryEntry?.name ?? country} {gender === 'M' ? 'men' : 'women'}
              </h2>
              <p>The data for this graph did not arrive.</p>
              <button type="button" className="retry" onClick={() => setLoad(retry)}>
                Try again
              </button>
            </div>
          ) : (
            <>
              {/* The graph comes first, straight under the filters that shape it;
                  the figures and the "Start here" strip follow it. In the old
                  order the graph began 1,602px down a phone's page, two and a
                  half screens, and on a 1366x657 laptop not one pixel of it was
                  on the first screen. */}
              <section className="graph-section">
                <div className="section-head">
                  <div>
                    <p className="legend">
                      <span className="key">
                        <svg width="30" height="12" aria-hidden="true">
                          <circle cx="6" cy="6" r="3" className="key-dot" />
                          <circle cx="21" cy="6" r="6" className="key-dot" />
                        </svg>
                        Circle size = tournaments entered
                      </span>
                      <span className="key">
                        <svg width="22" height="12" aria-hidden="true">
                          <line x1="2" y1="6" x2="20" y2="6" className="key-line" strokeWidth="1.5" />
                        </svg>
                        Line thickness = events played together
                      </span>
                      {hidden > 0 && (
                        <span className="key filtered">
                          Showing pairs with {minTogether}+ events together · {hidden.toLocaleString()}{' '}
                          {hidden === 1 ? 'player' : 'players'} hidden
                        </span>
                      )}
                    </p>
                  </div>
                  <button type="button" className="relayout" onClick={() => setLayoutKey((k) => k + 1)}>
                    Re-tangle
                  </button>
                </div>

                {/* Shown only while it has focus. The graph is a single tab stop,
                    but it is still a large thing to be dropped into, and the
                    table says the same in a form a keyboard reads straight down. */}
                <a className="skip" href="#all-players">
                  Skip to the player table
                </a>

                {visibleNodes.length > 0 ? (
                  <PartnershipGraph
                    nodes={visibleNodes}
                    edges={visibleEdges}
                    selectedId={selectedId}
                    onSelect={selectPlayer}
                    layoutKey={layoutKey}
                    onSize={onGraphSize}
                    pathIds={litNodes}
                    pathEdges={litEdges}
                  />
                ) : (
                  <div className="graph-empty">
                    {totalNodes > 0
                      ? `No partnership here reaches ${minTogether} shared tournaments.`
                      : 'No players for this selection.'}
                  </div>
                )}

                {selectedNode && pathOpen && (
                  <div className="card-slot" style={graphHeight ? { height: graphHeight } : undefined}>
                    <PathPanel
                      index={partnerships}
                      nodes={visibleNodes}
                      from={selectedNode}
                      toId={pathTo}
                      onPick={(to) => send({ type: 'pick', to })}
                      onSelectPlayer={(id) => send({ type: 'openCard', player: id })}
                      onClose={() => send({ type: 'closePath' })}
                      country={graph?.country ?? country}
                      gender={graph?.gender ?? gender}
                    />
                  </div>
                )}

                {selectedNode && !pathOpen && (
                  <div className="card-slot" style={graphHeight ? { height: graphHeight } : undefined}>
                    <PlayerCard
                      node={selectedNode}
                      detail={detailsById.get(selectedNode.id)}
                      partners={partnersByPlayer.get(selectedNode.id) ?? []}
                      away={awayRows}
                      iso2Of={iso2Of}
                      // From the graph, not the selection: the two differ for a
                      // render while an away partner's slice loads.
                      country={graph?.country ?? country}
                      gender={graph?.gender ?? gender}
                      countryName={countryEntry?.name ?? country}
                      flag={flag}
                      names={namesById}
                      onSelectPartner={selectPlayer}
                      onSelectAway={selectAwayPartner}
                      onSelectFieldPlayer={selectFieldPlayer}
                      onFindPath={() => send({ type: 'findPath' })}
                      onClose={closeCard}
                      back={back}
                    />
                  </div>
                )}
              </section>

              <StatTiles stats={stats} hero={hero} />

              {atRoot && manifest?.highlights && manifest.highlights.length > 0 && (
                <StartHere
                  highlights={manifest.highlights}
                  countries={manifest.countries}
                  base={import.meta.env.BASE_URL}
                  // The same move a name in a tournament field makes: the slice and the
                  // selection travel together, because a card can name somebody from
                  // any of the 264 pages and almost never names one from this one.
                  onOpen={selectFieldPlayer}
                />
              )}

              <section className="table-section" id="all-players" tabIndex={-1}>
                <div className="section-head">
                  <h2>All players</h2>
                  <p className="muted">{plural(tableRows.length, 'player')}</p>
                </div>
                <TableView rows={tableRows} selectedId={selectedId} onSelect={selectPlayer} />
              </section>
            </>
          )}
        </div>
      </main>

      <footer>
        <p>
          Source: <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">{SOURCE_NAME}</a>.
          {manifest && ` Rebuilt daily · ${manifest.totals.partnerships.toLocaleString()} partnerships across ${manifest.totals.players.toLocaleString()} players.`}
          {' '}Not affiliated with the FIVB.
        </p>
        <p className="caveat">
          Partnerships are counted per tournament entry. Only pairs where both players represent the
          same federation appear in a country’s graph.
        </p>
        <p className="caveat">
          Corrections, questions or partnership enquiries:{' '}
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          {' · '}
          {/* A full page load, deliberately: /about/ is a standalone document
              that never boots the app (see aboutPage in ingest/prerender.ts). */}
          <a href={indexPath(import.meta.env.BASE_URL)}>All tournaments</a>
          {' · '}
          <a href={recordsPagePath(import.meta.env.BASE_URL)}>Records</a>
          {' · '}
          <a href={`${import.meta.env.BASE_URL}about/`}>About this project</a>
        </p>
        <p className="caveat">© 2026 Eduardo Picado. All rights reserved.</p>
      </footer>
    </div>
  );
}

