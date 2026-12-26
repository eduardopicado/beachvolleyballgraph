/**
 * Post-build step: turn the single-page app into a set of real, indexable pages.
 *
 * A client-rendered SPA with everything behind `?country=BRA` gives crawlers one
 * URL and an empty `<div id="root">`. Every graph already exists as JSON at
 * build time, so instead we emit one static HTML document per country x gender
 * containing the actual player table, per-page metadata and structured data.
 *
 * React replaces the static markup on mount, so it is not a second
 * implementation to maintain — it is the same data, rendered once at build time
 * for readers who do not run JavaScript (crawlers, previews, text browsers).
 */

import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type {
  ClassificationFile,
  EntriesFile,
  Gender,
  GraphEdge,
  GraphFile,
  GraphNode,
  Manifest,
  RecordsFile,
  SeriesFile,
  SeriesIndexFile,
  TournamentMeta,
  TournamentPageFacts,
  TournamentPhotosFile,
  TournamentsFile,
} from '../shared/schema.js';
import { GENDER_LABEL, GENDERS, phaseOf, RECORD_KEYS, RECORD_LABEL, RECORD_TITLE, TOURNAMENT_FACTS_ID, type TournamentPhase } from '../shared/schema.js';
import { nameCarriesSeason, playerPath, sliceSlug, TOURNAMENT_PREFIX } from '../shared/slug.js';
import { INDEX_PREFIX } from '../web/src/lib/indexRoute.js';
import { RECORDS_PREFIX, recordsPagePath } from '../web/src/lib/recordsRoute.js';
import { siteBarHtml, type Section } from '../web/src/lib/siteNav.js';
import { boardsFor, IN_CM, rowDetail } from '../web/src/lib/records.js';
import { buildIndex, defaultSeason, drawCounterpart, type IndexRow } from '../web/src/lib/tournamentIndex.js';
import { openingSort, sortEntries } from '../web/src/lib/entrySort.js';
import {
  CONTACT_EMAIL,
  DEFAULT_COUNTRY,
  DEFAULT_GENDER,
  SITE_NAME,
  SOURCE_NAME,
  SOURCE_URL,
  sliceHead,
} from '../shared/site.js';
import { edgeWidth, radiusScale } from '../web/src/graph/layout.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DIST = path.join(ROOT, 'dist');
const DATA = path.join(ROOT, 'web/public/v1');

/** Public origin, needed for canonical URLs, Open Graph and the sitemap. */
const SITE_URL = (process.env.SITE_URL ?? 'https://example.invalid').replace(/\/+$/, '');
const BASE = process.env.BASE_PATH ?? '/';

/**
 * How many photographs `ingest/photos.ts` wrote for a tournament, or 0. Only
 * looked for with `TOURNAMENT_PHOTOS=1`: the file is never in a build without
 * it, and a page should not be told to ask for one that is not there.
 */
async function photoCount(code: string): Promise<number> {
  if (process.env.TOURNAMENT_PHOTOS !== '1') return 0;
  const file = path.join(DIST, 'v1', 'photos', `${code}.json`);
  if (!existsSync(file)) return 0;
  return (JSON.parse(await readFile(file, 'utf8')) as TournamentPhotosFile).photos.length;
}

/** Cap on players embedded in structured data; the table itself is complete. */
const JSONLD_MAX = 50;

/**
 * When each published data file last changed, read from `git log`: path under
 * the data directory to the ISO time of the newest commit that touched it.
 *
 * Why git. Every page used to give `generatedAt` as its `lastmod` and
 * `dateModified`, and the ingest runs daily, so all 1,894 sitemap entries said
 * "changed today" every day while most of them had not changed in months — a
 * signal a crawler learns to ignore. The data is committed, and the ingest
 * commits only what moved, so the commit history already records when each
 * file's content changed. The deploy checks out the full history without file
 * contents (`filter: blob:none`), which costs about 1.4 MB, and this reads it
 * in one pass. `--no-renames` keeps git from asking for the contents it did
 * not fetch.
 *
 * `log` is the output of `git log --format=%x00%ct --name-only`: a NUL and a
 * commit time, then the paths that commit touched, newest commit first, so
 * the first date seen for a path is its last change.
 */
export function parseChangeLog(log: string, prefix: string): Map<string, string> {
  const changed = new Map<string, string>();
  let at = '';
  for (const line of log.split('\n')) {
    if (line.startsWith('\0')) at = new Date(Number(line.slice(1)) * 1000).toISOString();
    else if (at && line.startsWith(prefix)) {
      const file = line.slice(prefix.length);
      if (!changed.has(file)) changed.set(file, at);
    }
  }
  return changed;
}

/**
 * When a page drawn from `files` last changed: the newest of their dates.
 *
 * A file git has no date for takes `fallback`, the run's `generatedAt`: a
 * build outside a git checkout, or a local one whose ingest wrote files not
 * yet committed, is newer than anything git knows, never older.
 */
export function lastChanged(changed: ReadonlyMap<string, string>, files: readonly string[], fallback: string): string {
  let newest = '';
  for (const file of files) {
    const at = changed.get(file) ?? fallback;
    if (at > newest) newest = at;
  }
  return newest || fallback;
}

function dataChanges(): Map<string, string> {
  const prefix = `${path.relative(ROOT, DATA).split(path.sep).join('/')}/`;
  try {
    const log = execFileSync(
      'git',
      ['log', '--format=%x00%ct', '--name-only', '--no-renames', 'HEAD', '--', prefix],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    return parseChangeLog(log, prefix);
  } catch {
    console.warn('  ! no git history to date pages by; every page is dated by generatedAt');
    return new Map();
  }
}

/**
 * Escape text for HTML. Player names come from an upstream database and reach
 * both element content and quoted attribute values, so `"` must be escaped too.
 */
export const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const abs = (p: string) => `${SITE_URL}${p}`;

/** "54.2%" — one decimal, and never NaN on an empty dataset. */
const pct = (n: number, of: number) => `${of > 0 ? ((100 * n) / of).toFixed(1) : '0.0'}%`;

/**
 * The page component each prerendered page boots into — the module `main.tsx`
 * imports for that address, named as Vite's build manifest names it.
 */
type Route = 'src/App.tsx' | 'src/TournamentRoute.tsx' | 'src/TournamentIndexRoute.tsx' | 'src/RecordsRoute.tsx';

/**
 * The bar's current section for each page component — the same choice
 * main.tsx makes when it mounts one, so the bar in the static page and the
 * bar the app draws over it underline the same link.
 */
const SECTION_OF: Record<Route, Section> = {
  'src/App.tsx': 'graph',
  'src/TournamentRoute.tsx': 'tournaments',
  'src/TournamentIndexRoute.tsx': 'tournaments',
  'src/RecordsRoute.tsx': 'records',
};

interface Page {
  slug: string;
  route: Route;
  url: string;
  title: string;
  description: string;
  head: string;
  body: string;
  /** When the data the page is drawn from last changed, ISO. See `parseChangeLog`. */
  modified: string;
}

function seasonSpan(a: number, b: number) {
  return a === b ? String(a) : `${a}\u2013${b}`;
}

/** Shared <head> block: canonical, Open Graph, Twitter, robots. */
function headFor(url: string, title: string, description: string): string {
  const image = abs(`${BASE}og.png`);
  return [
    `<link rel="canonical" href="${esc(url)}"/>`,
    `<meta name="description" content="${esc(description)}"/>`,
    `<meta name="robots" content="index,follow,max-image-preview:large"/>`,
    `<meta property="og:type" content="website"/>`,
    `<meta property="og:site_name" content="${esc(SITE_NAME)}"/>`,
    `<meta property="og:title" content="${esc(title)}"/>`,
    `<meta property="og:description" content="${esc(description)}"/>`,
    `<meta property="og:url" content="${esc(url)}"/>`,
    `<meta property="og:image" content="${esc(image)}"/>`,
    `<meta name="twitter:card" content="summary_large_image"/>`,
    `<meta name="twitter:title" content="${esc(title)}"/>`,
    `<meta name="twitter:description" content="${esc(description)}"/>`,
    `<meta name="twitter:image" content="${esc(image)}"/>`,
  ].join('');
}

/**
 * The head tags every document carries, out of the built index.html: the
 * reload for a page kept from before a deploy, every `<link rel="icon">`, the
 * `apple-touch-icon`, the suggested Home Screen name, the inline opt-in to
 * fading between pages and the rules for loading a linked page early. For the
 * two documents written from templates of their own.
 */
export function sharedHeadTags(template: string): string {
  return (
    template.match(
      /<script id="stale-page">[^<]*<\/script>|<link rel="(?:icon|apple-touch-icon)"[^>]*>|<meta name="apple-mobile-web-app-title"[^>]*>|<style id="page-transitions">[^<]*<\/style>|<script type="speculationrules">[^<]*<\/script>/g,
    ) ?? []
  ).join('');
}

/**
 * A tournament page's description while it has no result: who is coming, and
 * where the event is in its life. It said "The tournament has not been played
 * yet" whatever the date, which was false through the final and for up to
 * `RESULT_LAG_DAYS` after it, while FIVB had not yet published placements.
 */
export function unplayedDescription(
  what: string,
  entered: number,
  phase: TournamentPhase,
  start: Date | null,
  end: Date | null,
): string {
  const day = (d: Date) =>
    d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const teams = entered === 1 ? '1 team' : `${entered} teams`;
  switch (phase) {
    case 'being-played':
      return `${what}: being played${end ? ` until ${day(end)}` : ''}, with ${teams} entered.`;
    case 'results-due':
      return `${what}: played${end ? `, ending ${day(end)}` : ''}, with ${teams} entered. FIVB has not published the placements yet.`;
    default:
      // Upcoming. `gone` and `result` never reach here: neither has an entry page.
      return entered
        ? `${what}: ${teams} entered.${start ? ` It starts on ${day(start)}.` : ' It has not been played yet.'}`
        : `${what}: no teams have entered so far.${start ? ` It starts on ${day(start)}.` : ''}`;
  }
}

export function jsonLd(data: unknown): string {
  // No user-controlled markup can escape: JSON.stringify plus a guard on the
  // one sequence that could close the script element early.
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

/**
 * A tournament page's facts about itself — see `TournamentPageFacts`.
 *
 * `field` is the page's classification or entry list: its teams' federations
 * get a flag, and the slices its `elsewhere` names point at get a link, so
 * those are the countries carried. Only countries the manifest publishes are
 * included, which is the same answer the page got by reading the manifest
 * itself: a federation with no published slice has no flag and no page.
 */
export function tournamentFacts(
  row: IndexRow,
  counterpart: IndexRow | null,
  field: { federations: string[]; elsewhere?: Record<string, string | null> } | null,
  countries: Manifest['countries'],
  photos = 0,
): TournamentPageFacts {
  const byCode = new Map(countries.map((c) => [c.code, c] as const));
  const codes = new Set(field?.federations ?? []);
  for (const target of Object.values(field?.elsewhere ?? {})) {
    if (target) codes.add(target.slice(0, target.lastIndexOf('-')));
  }
  const federations: TournamentPageFacts['federations'] = {};
  for (const code of [...codes].sort()) {
    const entry = byCode.get(code);
    if (entry) federations[code] = [entry.name, entry.iso2];
  }
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  return {
    slug: row.slug,
    code: row.code,
    no: row.no,
    name: row.name,
    season: row.season,
    gender: row.gender,
    tier: row.tier,
    level: row.level,
    country: row.country,
    start: day(row.start),
    end: day(row.end),
    played: row.played,
    counterpart: counterpart && { gender: counterpart.gender, slug: counterpart.slug },
    federations,
    // Left out at zero, which is every page of a build without the switch, so
    // the facts of a public build do not name photographs at all.
    ...(photos > 0 && { photos }),
  };
}

/** The facts as the element the page reads them from. Escaped like `jsonLd`. */
export function factsScript(facts: TournamentPageFacts): string {
  return `<script type="application/json" id="${TOURNAMENT_FACTS_ID}">${JSON.stringify(facts).replace(/</g, '\\u003c')}</script>`;
}

function sliceBody(graph: GraphFile, manifest: Manifest, others: { name: string; href: string }[]): string {
  const partners = new Map<number, { count: number; top: string; topT: number }>();
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  for (const e of graph.edges) {
    for (const [self, other] of [
      [e.a, e.b],
      [e.b, e.a],
    ] as const) {
      const entry = partners.get(self) ?? { count: 0, top: '', topT: 0 };
      entry.count++;
      if (e.t > entry.topT) {
        entry.topT = e.t;
        entry.top = byId.get(other)?.name ?? '';
      }
      partners.set(self, entry);
    }
  }

  // The JSON on disk is ordered by id — an immutable key, so a value change
  // week to week doesn't reorder the whole array and blow up its diff (see
  // `sliceByCountryAndGender`). The interactive app re-sorts for display
  // itself (`TableView`'s sortable columns), and this static fallback page
  // needs the same: most-active-first is the useful order for a reader who
  // has no JS and no sort control to reach for.
  const rows = [...graph.nodes]
    .sort((a, b) => b.tournaments - a.tournaments || a.name.localeCompare(b.name))
    .map((n) => {
      const p = partners.get(n.id);
      return `<tr><th scope="row">${esc(n.name)}</th><td>${n.tournaments}</td><td>${p?.count ?? 0}</td><td>${seasonSpan(n.first, n.last)}</td><td>${esc(p?.top ?? '—')}</td></tr>`;
    })
    .join('');

  const gender = GENDER_LABEL[graph.gender].toLowerCase();
  const nav = others
    .map((o) => `<li><a href="${esc(o.href)}">${esc(o.name)}</a></li>`)
    .join('');

  // Titled as the app titles it, "Brazil men": the site's name is in the bar.
  return `<main>
<h1>${esc(graph.countryName)} ${gender}</h1>
<p>${graph.nodes.length} ${gender}'s players from ${esc(graph.countryName)} have entered FIVB international beach volleyball, forming ${graph.edges.length} partnerships. The full archive covers ${manifest.totals.tournaments} VIS events since ${manifest.seasons.from}.</p>
<table>
<caption>${esc(graph.countryName)} ${esc(GENDER_LABEL[graph.gender])} — players, tournaments entered, distinct partners and seasons active</caption>
<thead><tr><th scope="col">Player</th><th scope="col">Tournaments</th><th scope="col">Partners</th><th scope="col">Seasons</th><th scope="col">Most frequent partner</th></tr></thead>
<tbody>${rows}</tbody>
</table>
<nav aria-label="Other countries"><h2>Browse other countries</h2><ul>${nav}</ul></nav>
${staticFooter()}
</main>`;
}

/** Players with at least this many tournaments count as established regulars. */
export const REGULAR_MIN_TOURNAMENTS = 10;

/**
 * Running tallies behind the "how to read the numbers" section of llms.txt.
 *
 * These used to be three numbers written into the prose by hand. They are
 * claims about the published data, stated to language models as fact, and
 * nothing tied them to the data they described — so every correction to the
 * dataset (the Type-15 reclassification, the Rank-0 exclusion) silently
 * falsified them. Accumulating them from the graphs the prerenderer is
 * already reading costs one pass and cannot drift.
 */
export interface ShapeTally {
  players: number;
  onePartner: number;
  oneTournament: number;
  regulars: number;
  regularPartnerSum: number;
}

export const emptyTally = (): ShapeTally => ({
  players: 0,
  onePartner: 0,
  oneTournament: 0,
  regulars: 0,
  regularPartnerSum: 0,
});

/** Fold one country x gender slice into the running totals. */
export function tallySlice(graph: GraphFile, into: ShapeTally): void {
  const degree = new Map<number, number>();
  for (const e of graph.edges) {
    degree.set(e.a, (degree.get(e.a) ?? 0) + 1);
    degree.set(e.b, (degree.get(e.b) ?? 0) + 1);
  }
  for (const n of graph.nodes) {
    const d = degree.get(n.id) ?? 0;
    into.players++;
    if (d === 1) into.onePartner++;
    if (n.tournaments === 1) into.oneTournament++;
    if (n.tournaments >= REGULAR_MIN_TOURNAMENTS) {
      into.regulars++;
      into.regularPartnerSum += d;
    }
  }
}

/**
 * Footer for the prerendered markup.
 *
 * React's own footer (App.tsx) replaces this the moment the app mounts, so
 * the two say the same thing on purpose. This is the copy a crawler, a link
 * preview, or a reader without JavaScript sees — which, for the two audiences
 * a contact address actually exists for (FIVB, and anyone wanting to talk
 * about the project), is the version most likely to be read.
 */
function staticFooter(): string {
  return `<footer>
<p>Source: <a href="${esc(SOURCE_URL)}">${esc(SOURCE_NAME)}</a>. Not affiliated with or endorsed by the FIVB.</p>
<p>Questions, corrections or partnership enquiries: <a href="mailto:${esc(CONTACT_EMAIL)}">${esc(CONTACT_EMAIL)}</a> · <a href="${esc(`${BASE}about/`)}">About this project</a></p>
<p>© 2026 Eduardo Picado. All rights reserved.</p>
</footer>`;
}

/**
 * The tournament index's meta description, which is the sentence a search
 * result shows under the link.
 *
 * Pulled out of `main()` to be testable, because the number in it was wrong
 * for as long as it existed. It read
 * `indexRows.length - addressable.length`, and `addressable` is an alias for
 * `indexRows` — a value minus itself. So the "awaiting results" clause never
 * rendered once, and every row was counted as played: the live page claimed
 * 1,616 played on a day when 1,610 were and six were still to be decided.
 *
 * `played` is the count that has a classification published; `awaiting` is
 * every other row the index shows, which is an event still to come, one being
 * played right now, or one whose placements FIVB has not written yet. The
 * clause is dropped when nothing is awaiting rather than reading "and 0".
 */
export function indexDescription(
  played: number,
  awaiting: number,
  seasons: { from: number },
): string {
  const n = (value: number) => value.toLocaleString('en-US');
  return (
    `Every FIVB international beach volleyball tournament by season and draw — ` +
    `${n(played)} played since ${seasons.from}` +
    `${awaiting > 0 ? `, and ${n(awaiting)} awaiting results` : ''}.`
  );
}

/**
 * `/llms.txt` — a plain-markdown briefing for language models, per llmstxt.org.
 *
 * The point is to answer the questions a model would otherwise get wrong by
 * guessing: what the numbers mean, what is deliberately excluded, and where the
 * raw JSON lives so it can be read directly instead of scraped out of HTML.
 */
export function llmsTxt(
  manifest: Manifest,
  slices: { name: string; gender: Gender; href: string }[],
  shape: ShapeTally,
): string {
  const tiers = Object.entries(manifest.tiers)
    .sort((a, b) => b[1] - a[1])
    .map(([tier, n]) => `- ${tier}: ${n.toLocaleString('en-US')} VIS events`)
    .join('\n');

  const pages = slices
    .map((s) => `- [${s.name} ${GENDER_LABEL[s.gender]}](${abs(s.href)})`)
    .join('\n');

  return `# ${SITE_NAME}

> Who has played with whom in FIVB international beach volleyball. ${manifest.totals.players.toLocaleString('en-US')} players and ${manifest.totals.partnerships.toLocaleString('en-US')} partnerships. The archive contains ${manifest.totals.tournaments.toLocaleString('en-US')} VIS events since ${manifest.seasons.from}, sliced by country and gender. Source data is the official FIVB VIS Web Service; the whole dataset is rebuilt daily.

Data as of ${manifest.generatedAt}.

## What is counted

Only FIVB-organised international competition:

${tiers}

Continental tours and championships (CEV, AVC, NORCECA, CSV, CAVB), national
tours, snow volleyball, multi-sport games and King of the Court are excluded.

## How to read the numbers

- VIS event counts include records without results, including administrative events. The partnership total includes cross-federation pairs that are absent from individual graphs.
- A partnership edge is weighted by the number of distinct tournaments a pair entered together. A pair entering both the qualification and the main draw of one event counts once.
- A player's tournament count is their own entries, not their partner count. Node size in the graph encodes this.
- A player's country is their current FIVB federation. No federation history is kept.
- Medal counts are three separate tallies and are never merged: the Olympic Games, the FIVB World Championships, and podiums across the tour (World Tour plus Beach Pro Tour, levels mixed, age-group events excluded). Both members of a winning pair each carry the medal.
- Both players must represent the same federation for a partnership to appear, so cross-national pairs (about 1% of the total) are in no country's graph.
- The dataset is dominated by one-off entrants: ${pct(shape.onePartner, shape.players)} of players have exactly one partner and ${pct(shape.oneTournament, shape.players)} entered exactly one tournament. Restricted to players with ${REGULAR_MIN_TOURNAMENTS} or more tournaments the mean is ${(shape.regularPartnerSum / Math.max(shape.regulars, 1)).toFixed(1)} partners. Use the "min. events together" filter, or the \`min\` query parameter, to exclude one-off pairings.

## Data (JSON, prefer these over scraping the pages)

- [Manifest](${abs(`${BASE}v1/manifest.json`)}): every published country, node and edge counts, tier breakdown, freshness.
- [Graph file](${abs(`${BASE}v1/graphs/BRA-M.json`)}): \`/v1/graphs/{FEDERATION}-{M|W}.json\` — \`nodes\` (id, name, short, tournaments, first, last) and \`edges\` (\`a\`, \`b\` player ids, \`t\` tournaments together, \`f\`/\`l\` first and last season, \`s\` per-season breakdown as \`[season, tournaments, days from 1 January to the pair's last event that season]\` — the last optional).
- [Player detail](${abs(`${BASE}v1/players/BRA-M.json`)}): \`/v1/players/{FEDERATION}-{M|W}.json\` — date of birth, height, weight, \`olympics\`/\`worldChamps\`/\`tour\` podium counts (gold, silver, bronze; the tour tally is the World Tour and Beach Pro Tour with levels mixed and age-group events excluded), and \`away\`: partners from another federation, which the graph excludes.
- [Search index](${abs(`${BASE}v1/search.json`)}): every published player as \`[id, name, tournaments]\`, grouped by \`FEDERATION-{M|W}\` — the quickest way to resolve a name to a player id and a country. Two optional slots follow: \`short\`, the name the graph labels them with, where typing their full name would not reach it ("Duda" for Eduarda Santos Lisboa), and an array of former names from Wikidata, searchable but never displayed. A row with the fifth slot always has the fourth.
- [Tournament index](${abs(`${BASE}v1/tournaments.json`)}): every qualifying tournament by FIVB number, as \`[name, season, tier, days from 1 January to the day the event opens, FIVB tournament code, level, country, span, gender]\`. The opening day is the first day of qualification where FIVB publishes one (86% of these rows) and the first day of the main draw otherwise. The date offset may be null and the code is FIVB's own identifier for the event (\`WBUS2026\` is the 2026 women's Busan tournament) — the stable key to join this data to another source. \`country\` is where it was played, ISO-3166-1 alpha-2, null on the eight rows whose code upstream is not a country. \`span\` runs from that opening day to the main draw's last, so the last day is the offset plus the span: 4 for the ordinary tour week that qualifies on the Thursday, 15 for an Olympic fortnight, and negative on the single row that ends before it starts. \`level\` is what FIVB called the event's rung at the time — "Grand Slam", "4-star", "Elite16" — present on the 1,562 tour events and absent on the Olympics, the World Championships and the age-group championships, which have no level below their tier. It is a label, not a rank: the hierarchy was renumbered from Open/Challenger/Satellite to 1-to-5-star to Elite16/Challenge/Futures and no mapping across those eras survives, so a 2005 Grand Slam cannot be ordered against a 2019 4-star. \`gender\` is the draw, \`M\` or \`W\`, from FIVB's own record rather than the code's first letter: \`WWRS2022\` is a men's event.
- [Results](${abs(`${BASE}v1/results/BRA-M.json`)}): \`/v1/results/{FEDERATION}-{M|W}.json\` — \`players\`, keyed by player id, each holding every tournament they entered as \`[tournament number, partner id, rank]\`, most recent first. \`names\` covers partners with no node in that slice. \`rank\` is FIVB's own placement and is shared rather than unique: eight teams finish 9th, and negative values are eliminations before the main draw (\`<= -25\` in qualification, \`-2\` on a confederation quota).
- [Classification](${abs(`${BASE}v1/classifications/MPAR2024.json`)}): \`/v1/classifications/{CODE}.json\`, one per played tournament, keyed by the FIVB code above — \`teams\` as \`[rank, player a, player b, federation]\` best placement first, with the federation the team competed under at the time rather than either player's current one, and \`players\` naming every id in the file. \`elsewhere\` lists the few players whose page is not the team's federation plus the file's \`gender\` (a transfer since, or \`null\` for no page at all).
- Entry lists: \`/v1/entries/{CODE}.json\`, one per tournament that has no result yet (the codes are the manifest's \`withoutField\` that fall inside the coming weeks) — \`teams\` as \`[a, b, federation, entry points, technical points, route?]\` in FIVB's own order (entry points, then technical to break ties, both frozen at the registration deadline), \`withdrawn\` as the same with a reason (\`withdrawn\`, \`medical\`, \`late\`) in the sixth slot, and \`players\` and \`elsewhere\` as on a classification. A tournament has a classification or an entry list, never both.
- [Series](${abs(`${BASE}v1/series/index.json`)}): \`/v1/series/index.json\` maps a tournament code to the recurring events it belongs to (the Olympic Games, the World Championships, Gstaad, the Rio de Janeiro event of 1987–98), and \`/v1/series/{slug}.json\` lists every edition of one with its first four placements as \`[rank, "A / B", federation]\`, newest first.
- [Records](${abs(`${BASE}v1/records.json`)}): the archive's extremes, ${RECORD_KEYS.length} categories (most tournaments, longest career, longest partnership, most partners, most tour titles, most Olympic Games, widest partnership span, longest reunion, the four pair decorations — podiums, titles, Olympic medals and World Championship medals together — and the tallest and shortest World Champions — heights are ranked among World Champions only), each a men's and a women's board of five \`rows\` with \`rank\`, \`value\` and \`who\` (one player, or both halves of a pair, each with id, name and federation). Equal values share a rank, so two rows can both be 1. A row that reads \`{"rank": n, "withheld": true}\` is a height not yet confirmed outside FIVB and deliberately not published; \`ties\` counts further candidates sharing the last row's value. Rows on the four pair decorations carry \`events\`, one \`[tournament code, rank]\` per finish the number counts, oldest first.

Federation codes are FIVB three-letter codes (BRA, USA, GER), not ISO country codes.

## Pages

${pages}
`;
}

/** One season's bar on `/about/`: its tournaments with a result, and without. */
export interface SeasonCount {
  season: number;
  played: number;
  without: number;
}

/**
 * VIS events per season, over every row of `tournaments.json` — so the bars
 * add up to `manifest.totals.tournaments`, the figure printed above them, and
 * split the same way the tournament index does.
 *
 * `without` is not "still to come": it is that, and also the older events
 * FIVB lists with no classification (eleven in 2013 alone). The bar draws them
 * apart rather than leaving them out, because leaving them out would make the
 * chart disagree with the total beside it.
 *
 * A season with no row at all still gets a bar, of nothing, so bar *i* is
 * always season `first + i` — the tick labels are placed on that assumption.
 */
export function seasonCounts(
  tournaments: Record<string, TournamentMeta>,
  hasField: (code: string) => boolean,
): SeasonCount[] {
  const bySeason = new Map<number, SeasonCount>();
  for (const row of Object.values(tournaments)) {
    const season = row[1];
    const entry = bySeason.get(season) ?? { season, played: 0, without: 0 };
    const code = row[4];
    if (code && hasField(code)) entry.played++;
    else entry.without++;
    bySeason.set(season, entry);
  }
  if (bySeason.size === 0) return [];
  const seasons = [...bySeason.keys()];
  const out: SeasonCount[] = [];
  for (let season = Math.min(...seasons); season <= Math.max(...seasons); season++) {
    out.push(bySeason.get(season) ?? { season, played: 0, without: 0 });
  }
  return out;
}

/** What the legend draws, beside the graph's own largest; see `aboutPage`. */
const LEGEND_TOURNAMENTS = [1, 10, 50];
const LEGEND_TOGETHER = [1, 5, 20];

/**
 * `/about/` — what the graph shows, where the data comes from, how to make
 * contact.
 *
 * Emitted as a standalone document rather than through the SPA template, and
 * that is the whole trick: every other page here is prerendered markup that
 * React *replaces* on mount. Reuse the template and the app would boot on
 * `/about/`, fail to match the path to any country slice, fall back to the
 * default country and swap this text for the Brazil graph. Shipping the same
 * stylesheet without the module script keeps the page looking like the site
 * while leaving the markup as the final word.
 *
 * Laid out figures first — the owner's pick on the mockup, over a long single
 * column and over contents in a side column: the archive's size and its shape
 * over the seasons, then the rest as cards. Every number is read from the
 * data at build time, so the page cannot drift from the site it describes.
 *
 * The legend is drawn at the graph's own scale (`radiusScale`, `edgeWidth`),
 * from the graph the site opens on, because sizes in the graph are relative to
 * its busiest player: a dot means a different count in every slice, and only
 * one slice is the one every first-time reader has just looked at.
 *
 * Two pieces of prose carry facts that are not read from the data:
 *  - The result delays are measured, not promised: the day each
 *    classification first reached the published tree, against the event's
 *    last day. Corigliano Rossano and Alanya are every event that finished
 *    inside the daily refresh's history when this was written.
 *  - The flag credit is owed because Twemoji's artwork is CC BY 4.0. The
 *    font only loads where the system draws no flags (see main.tsx), but the
 *    page cannot know which reader that is.
 */
export function aboutPage(
  manifest: Manifest,
  seasons: readonly SeasonCount[],
  legend: GraphFile,
  styleHref: string | null,
  shared = '',
): string {
  const url = abs(`${BASE}about/`);
  const title = `About — ${SITE_NAME}`;
  const description = `What ${SITE_NAME} shows, where its data comes from, how the numbers are counted, and how to get in touch.`;
  const style = styleHref ? `<link rel="stylesheet" href="${esc(styleHref)}"/>` : '';
  const n = (v: number) => v.toLocaleString('en-US');
  const and = (items: string[]) => new Intl.ListFormat('en', { type: 'conjunction' }).format(items);

  const asOf = new Date(manifest.generatedAt);
  const asOfText = asOf.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

  const figures: [string, number][] = [
    ['Players', manifest.totals.players],
    ['Partnerships', manifest.totals.partnerships],
    ['VIS events', manifest.totals.tournaments],
    ['Federations', manifest.countries.length],
    // Seasons with a result, so a season that is only a calendar so far is
    // not counted as one the archive covers.
    ['Seasons', seasons.filter((s) => s.played > 0).length],
  ];

  // --- tournaments per season ---
  const peak = Math.max(1, ...seasons.map((s) => s.played + s.without));
  const peakSeasons = seasons.filter((s) => s.played + s.without === peak).map((s) => String(s.season));
  const first = seasons[0];
  const last = seasons.at(-1);
  const height = (count: number) => `${((100 * count) / peak).toFixed(2)}%`;
  const bars = seasons
    .map((s) => {
      const label = `${s.season}: ${s.played} with a result${s.without ? `, ${s.without} without` : ''}`;
      return (
        `<span class="season" title="${label}">` +
        (s.without ? `<span class="without" style="height:${height(s.without)}"></span>` : '') +
        (s.played ? `<span class="played" style="height:${height(s.played)}"></span>` : '') +
        `</span>`
      );
    })
    .join('');
  // Under the middle of their own bar: bar i of k is centred at (i + 0.5) / k.
  const ticks = seasons
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.season % 10 === 0)
    .map(({ s, i }) => `<span style="left:${(((i + 0.5) / seasons.length) * 100).toFixed(2)}%">${s.season}</span>`)
    .join('');
  const chartLabel = first && last
    ? `VIS events per season, ${first.season} to ${last.season}: ${first.played + first.without} in ${first.season}, peaking at ${peak} in ${and(peakSeasons)}.`
    : 'VIS events per season.';

  // --- legend ---
  const names = new Map(legend.nodes.map((node) => [node.id, node.name]));
  const busiest = legend.nodes.reduce<GraphNode | undefined>((a, b) => (!a || b.tournaments > a.tournaments ? b : a), undefined);
  const longest = legend.edges.reduce<GraphEdge | undefined>((a, b) => (!a || b.t > a.t ? b : a), undefined);
  const maxTournaments = busiest?.tournaments ?? 1;
  const maxTogether = longest?.t ?? 1;
  const radius = radiusScale(maxTournaments);
  const marks = (samples: number[], max: number) => [...samples.filter((v) => v < max), max];
  const dots = marks(LEGEND_TOURNAMENTS, maxTournaments)
    .map((t) => {
      const d = (2 * radius(t)).toFixed(1);
      return `<li><span class="dot" style="width:${d}px;height:${d}px"></span>${n(t)}</li>`;
    })
    .join('');
  const lines = marks(LEGEND_TOGETHER, maxTogether)
    .map((t) => `<li><span class="line" style="height:${edgeWidth(t, maxTogether).toFixed(1)}px"></span>${n(t)}</li>`)
    .join('');
  const sliceName = `${legend.countryName}'s ${GENDER_LABEL[legend.gender].toLowerCase()}`;
  const legendNote =
    `Sizes are relative to each graph's busiest player and longest partnership.` +
    (busiest && longest
      ? ` In the graph the site opens on, ${esc(sliceName)}, the largest dot is ${esc(busiest.name)}, with ${n(busiest.tournaments)} tournaments, and the widest line is ${esc(and([names.get(longest.a) ?? '', names.get(longest.b) ?? '']))}, with ${n(longest.t)} together.`
      : '');

  const extremes = (['tournaments', 'titles'] as const)
    .map((key) => manifest.highlights?.find((h) => h.key === key))
    .filter((h) => h !== undefined)
    .map((h) => `${esc(and(h.who.map((w) => w.name)))}'s ${n(h.value)} ${RECORD_LABEL[h.key]}`);

  const tiers = Object.entries(manifest.tiers)
    .sort((a, b) => b[1] - a[1])
    .map(([tier, count]) => `<tr><td>${esc(tier)}</td><td>${n(count)}</td></tr>`)
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>${esc(title)}</title>
${style}
${shared}
${headFor(url, title, description)}
</head>
<body>
${siteBarHtml(BASE, 'about')}
<main class="static-page about">

<div class="about-top">
<header>
<h1>About</h1>
<p class="lede">Who has played with whom in FIVB international beach volleyball, since ${manifest.seasons.from}. Every dot is a player and every line a partnership, drawn from the archive FIVB itself publishes.</p>
<p class="about-asof">Data as of <time datetime="${esc(manifest.generatedAt)}">${asOfText}</time>, rebuilt from FIVB every day.</p>
</header>
<dl class="about-figures">
${figures.map(([unit, value]) => `<div><dt>${unit}</dt><dd>${n(value)}</dd></div>`).join('\n')}
</dl>
</div>

<section class="about-seasons" aria-labelledby="about-seasons">
<div class="about-seasons-head">
<h2 id="about-seasons">VIS events per season</h2>
<p>Peaking at ${peak} in ${and(peakSeasons)}. Lighter bars count records without results. FIVB’s VIS archive includes upcoming events and administrative records such as a presidency handover and a congress. Neither contributed teams or results.</p>
</div>
<div class="season-bars" role="img" aria-label="${esc(chartLabel)}">${bars}</div>
<div class="season-ticks" aria-hidden="true">${ticks}</div>
</section>

<div class="about-cards">
<section>
<h2>How to read the graph</h2>
<div class="legend">
<div><span class="legend-label">Player · tournaments</span><ul>${dots}</ul></div>
<div><span class="legend-label">Partnership · events together</span><ul>${lines}</ul></div>
</div>
<p class="legend-picked"><span class="dot picked"></span>Picked: the player whose card is open</p>
<p class="about-note">${legendNote} The archive total includes pairs from different federations. They appear on player cards and do not add a line to either federation’s graph.</p>
<ul>
<li><strong>Pick a player</strong> for their card: every partner, their medals, a season-by-season timeline, and partners from other federations.</li>
<li><strong>Ask how two players are connected</strong> for the shortest chain of partnerships between them.</li>
<li><strong><a href="${esc(`${BASE}${INDEX_PREFIX}/`)}">Every tournament</a> has a page</strong>: the final classification, or the entry list for one still to come.</li>
<li><strong><a href="${esc(recordsPagePath(BASE))}">Records</a></strong> collect the archive's extremes, for men and women${extremes.length ? `: ${extremes.join(', ')}` : ''}.</li>
</ul>
</section>

<section>
<h2>What is covered</h2>
<table class="about-tiers">
<thead><tr><th scope="col">Competition</th><th scope="col">Tournaments</th></tr></thead>
<tbody>${tiers}</tbody>
</table>
<ul>
<li>FIVB-organised international competition only. Continental and national tours, snow volleyball and multi-sport games are left out.</li>
<li>A pair entering both the qualification and the main draw of one event counts once.</li>
<li>Teams that registered but never played are not counted.</li>
<li>A player's country is their current FIVB federation; no history is kept. Both players must share a federation for a partnership to appear in a country's graph.</li>
</ul>
</section>

<section>
<h2>Where the data comes from</h2>
<p>Every figure comes from the <a href="${esc(SOURCE_URL)}">${esc(SOURCE_NAME)}</a>, and the whole archive is rebuilt from it every day. Nothing is hand-edited, so a number that looks wrong is either what VIS returns or a bug in how this site reads it.</p>
<p>A tournament's placements appear once FIVB publishes them: here, two days after the final for Corigliano Rossano in September 2026, and three to four for Alanya in October. Until then its page shows the entry list.</p>
<p>While a tournament is being played, and until its placements appear, its page also shows its matches and scores. Those are not part of the daily archive: your browser asks VIS for them directly when you open the page, and again every minute while it is open and something is still to be decided.</p>
<p>Portraits are FIVB's too, and none is stored here: your browser fetches each one from FIVB's image service as you open a player. A player without one on file shows initials.</p>
<p>Not affiliated with or endorsed by the FIVB.</p>
</section>

<section>
<h2>Credits</h2>
<dl class="about-credits">
<dt>Data</dt><dd><a href="${esc(SOURCE_URL)}">${esc(SOURCE_NAME)}</a>, read daily.</dd>
<dt>Portraits</dt><dd>FIVB's image service.</dd>
<dt>Flags</dt><dd>Where the system has none, as on Windows: <a href="https://github.com/twitter/twemoji">Twemoji</a>, © Twitter, Inc and other contributors, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.</dd>
</dl>
</section>

<section>
<h2>Contact and corrections</h2>
<p><a href="mailto:${esc(CONTACT_EMAIL)}">${esc(CONTACT_EMAIL)}</a> — corrections, questions, media and partnership enquiries. For a wrong number, a link to the page and what you expected to see is the fastest route to a fix.</p>
</section>

<section>
<h2>Code and reuse</h2>
<p>© 2026 Eduardo Picado. All rights reserved. This project's source is publicly viewable for portfolio and reference purposes; no permission is granted to copy, modify or redistribute it without prior written permission. Ask at the address above.</p>
<p class="about-note">The data behind every page is plain JSON under <a href="${esc(`${BASE}v1/manifest.json`)}">/v1/</a>, summarised for language models at <a href="${esc(`${BASE}llms.txt`)}">/llms.txt</a>.</p>
</section>
</div>

<p><a href="${esc(BASE)}">← Back to the graph</a></p>
</main>
</body>
</html>
`;
}

/**
 * `404.html` — what GitHub Pages and Cloudflare Pages both serve, with a 404,
 * for an address the site does not have.
 *
 * Standalone like `/about/`, and for the same reason: the app booted on an
 * unknown path falls back to the default country and draws the Brazil graph,
 * which on Cloudflare (where an absent 404.html means "single-page app") was
 * exactly what an unknown address showed, with a 200. Every link is absolute
 * from `BASE`, because this one document answers for every depth of path.
 *
 * Three ways back in rather than one link home: the owner chose it on the
 * mockup over a plain list and over "did you mean". No published tournament
 * address had gone away in six weeks of daily data, so a lookup would mostly
 * have caught typos.
 *
 * The one script names the missing path, as text. Without it the sentence
 * reads "this address" and nothing else changes.
 */
export function notFoundPage(manifest: Manifest, recordKinds: number, styleHref: string | null, shared = ''): string {
  const style = styleHref ? `<link rel="stylesheet" href="${esc(styleHref)}"/>` : '';
  const n = (v: number) => v.toLocaleString('en-US');
  const way = (href: string, figure: string, unit: string, name: string, what: string) =>
    `<a href="${esc(href)}"><span class="figure">${figure}</span><span class="unit">${unit}</span><span class="name">${name}</span><span class="what">${what}</span></a>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<meta name="robots" content="noindex"/>
<title>Page not found — ${esc(SITE_NAME)}</title>
${style}
${shared}
</head>
<body>
${siteBarHtml(BASE, null)}
<main class="static-page">
<header>
<h1>Nothing at this address</h1>
<p class="lede">There is no page at <span id="missing-path">this address</span>. If a link brought you here, it may have been mistyped. Three ways back in:</p>
</header>
<div class="ways-back">
${way(BASE, n(manifest.totals.players), 'players', 'The partnership graph', 'Who has played with whom, one graph per federation.')}
${way(`${BASE}tournaments/`, n(manifest.totals.tournaments), 'VIS events', 'Tournaments', `Browse seasons since ${manifest.seasons.from}, with fields and results where available.`)}
${way(recordsPagePath(BASE), n(recordKinds), 'records', 'Records', 'Most partners, longest careers, the tallest world champion, for men and women.')}
</div>
<p class="lede">Or read <a href="${esc(`${BASE}about/`)}">about this project</a>, including how to report a wrong number.</p>
</main>
<script>
(function () {
  var slot = document.getElementById('missing-path');
  if (!slot) return;
  var path = location.pathname;
  try { path = decodeURIComponent(path); } catch (e) {}
  var code = document.createElement('code');
  code.textContent = path;
  slot.replaceWith(code);
})();
</script>
</body>
</html>
`;
}

/** One entry of `dist/.vite/manifest.json`, the fields read here. */
interface ManifestChunk {
  file: string;
  imports?: string[];
  isEntry?: boolean;
}

/**
 * The chunks a page's component needs, for `<link rel="modulepreload">`.
 *
 * `main.tsx` imports each page's component only once the address has chosen
 * it, so without these the browser would learn of the chunk a round trip
 * late: entry first, then the page. Listed in the head, both download at
 * once.
 *
 * Walks `imports` because shared code is chunks of its own. Stops at the
 * entry, which the template's own script tag already loads.
 */
export function routeChunks(viteManifest: Record<string, ManifestChunk>, route: Route): string[] {
  const files = new Set<string>();
  const visit = (key: string) => {
    const chunk = viteManifest[key];
    if (!chunk) throw new Error(`Vite manifest has no entry for ${key}`);
    if (chunk.isEntry || files.has(chunk.file)) return;
    files.add(chunk.file);
    for (const dep of chunk.imports ?? []) visit(dep);
  };
  visit(route);
  return [...files];
}

async function main() {
  if (!existsSync(DIST)) throw new Error('dist/ missing — run `vite build` first');
  if (!existsSync(DATA)) throw new Error('web/public/v1 missing — run `npm run ingest` first');
  if (SITE_URL.includes('example.invalid')) {
    console.warn('  ! SITE_URL is unset; canonical URLs and the sitemap will be placeholders.');
  }

  const template = await readFile(path.join(DIST, 'index.html'), 'utf8');
  const viteManifest: Record<string, ManifestChunk> = JSON.parse(
    await readFile(path.join(DIST, '.vite', 'manifest.json'), 'utf8'),
  );
  const manifest: Manifest = JSON.parse(await readFile(path.join(DATA, 'manifest.json'), 'utf8'));
  const changes = dataChanges();
  const changedAt = (...files: string[]) => lastChanged(changes, files, manifest.generatedAt);

  // Every published slice, in a stable order.
  const slices: { code: string; name: string; gender: Gender; slug: string; href: string }[] = [];
  for (const country of manifest.countries) {
    for (const gender of GENDERS) {
      if (!country.genders[gender]) continue;
      const slug = sliceSlug(country.name, gender);
      slices.push({ code: country.code, name: country.name, gender, slug, href: `${BASE}${slug}/` });
    }
  }

  const clashes = new Map<string, number>();
  for (const s of slices) clashes.set(s.slug, (clashes.get(s.slug) ?? 0) + 1);
  const duplicated = [...clashes].filter(([, n]) => n > 1);
  if (duplicated.length) {
    throw new Error(`Slug collision would make pages unreachable: ${duplicated.map(([s]) => s).join(', ')}`);
  }

  const pages: Page[] = [];
  const shape = emptyTally();

  // --- one page per slice --------------------------------------------------
  for (const slice of slices) {
    const graph: GraphFile = JSON.parse(
      await readFile(path.join(DATA, 'graphs', `${slice.code}-${slice.gender}.json`), 'utf8'),
    );
    tallySlice(graph, shape);
    // The graph file is all this page is drawn from.
    const modified = changedAt(`graphs/${slice.code}-${slice.gender}.json`);
    const url = abs(slice.href);
    const label = GENDER_LABEL[slice.gender];
    const { title, description } = sliceHead(
      slice.name,
      slice.gender,
      { players: graph.nodes.length, partnerships: graph.edges.length },
      manifest.seasons.from,
    );

    // Sibling links: the other gender for this country, then a rotating
    // window of other countries starting just after this one.
    //
    // Taking `slices.slice(0, 24)` instead — the same alphabetical head on
    // every page — meant Algeria collected an inbound link from all 263
    // other pages while 30 slices got none at all, reachable only from the
    // home page. Rotating spreads inbound links evenly at no cost, and it is
    // what the "nearby countries" this comment always claimed actually
    // requires.
    const here = slices.indexOf(slice);
    const rotated = [...slices.slice(here + 1), ...slices.slice(0, here)];
    const others = [
      ...slices.filter((s) => s.code === slice.code && s.gender !== slice.gender),
      ...rotated.filter((s) => s.code !== slice.code).slice(0, 24),
    ].map((s) => ({ name: `${s.name} ${GENDER_LABEL[s.gender]}`, href: s.href }));

    const top = [...graph.nodes].sort((a, b) => b.tournaments - a.tournaments).slice(0, JSONLD_MAX);
    const head =
      headFor(url, title, description) +
      jsonLd({
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'WebPage',
            '@id': url,
            url,
            name: title,
            description,
            isPartOf: { '@id': abs(BASE) },
            dateModified: modified,
          },
          {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: abs(BASE) },
              { '@type': 'ListItem', position: 2, name: `${slice.name} ${label}`, item: url },
            ],
          },
          {
            '@type': 'ItemList',
            name: `${slice.name} ${label} beach volleyball players`,
            numberOfItems: graph.nodes.length,
            itemListElement: top.map((n, i) => ({
              '@type': 'ListItem',
              position: i + 1,
              item: {
                '@type': 'Person',
                name: n.name,
                nationality: slice.name,
                jobTitle: 'Beach volleyball player',
              },
            })),
          },
        ],
      });

    pages.push({
      slug: slice.slug,
      route: 'src/App.tsx',
      url: slice.href,
      title,
      description,
      head,
      body: sliceBody(graph, manifest, others),
      modified,
    });
  }

  // --- one page per tournament ---------------------------------------------
  /*
   * The header and the podium, not the whole field.
   *
   * A page carrying all 105 teams of Gstaad 2002 would be tens of kilobytes of
   * HTML repeating a classification already published as JSON, times 1,610.
   * What a search engine — and a reader arriving cold — actually wants is the
   * name, where and when it was played, and who won; the rest of the table
   * hydrates from the same file the panel uses. So the prerendered body stops
   * after the medals.
   */
  const tournamentsFile: TournamentsFile = JSON.parse(
    await readFile(path.join(DATA, 'tournaments.json'), 'utf8'),
  );
  // Built by the same function the index page uses, over the same set, which
  // is the only way the two are guaranteed to agree. `tournamentSlugs`
  // appends FIVB's code to every member of a colliding group, so a set that
  // differs by one row resolves a collision differently — and the symptom is
  // not an error but an index full of links to addresses that were never
  // written. Sharing the builder makes that impossible rather than unlikely.
  const onDisk = (code: string) => existsSync(path.join(DATA, 'classifications', `${code}.json`));

  /*
   * `withoutField` is the ingest's claim about which tournaments have a field;
   * the files on disk are the fact.
   *
   * The claim is absent on any tree published before the field existed — which
   * includes the one this very change is built against, since the code that
   * writes it is landing here and the tree is only regenerated by the daily
   * ingest. So the fact is the fallback, and the claim is preferred only for
   * being what the browser can also read: the index page has no filesystem and
   * must be given the same answer this gets for free.
   */
  const declared = manifest.withoutField;
  const withoutField = new Set(declared ?? []);
  const hasField = declared ? (code: string) => !withoutField.has(code) : onDisk;
  // One clock for the page set and for each page's stage: buildIndex decides
  // which fieldless events still have a page by it, and an entry page's
  // description says where the event is by it.
  const now = new Date();
  const indexRows = buildIndex(tournamentsFile.tournaments, hasField, now);

  // Every row the index shows gets a page, played or not: an event with no
  // result has an entry list to put on it, and a reader following a link from
  // the index to a page that does not exist is the worse failure.
  const addressable = indexRows;
  const played = addressable.filter((t) => t.played);

  // Only meaningful when there is a claim to check. The two come out of one
  // run and cannot normally disagree, so a mismatch means a partially-written
  // tree — worth stopping for, because every page built after it would be
  // built on a wrong set.
  if (declared) {
    for (const t of played) {
      if (!onDisk(t.code)) {
        throw new Error(
          `${t.code} is not in manifest.withoutField but has no classification file — the data tree is incomplete.`,
        );
      }
    }
  }

  // Only the events in a series carry its editions. Resolve the index at
  // build time so neither request can delay the field on a slow connection.
  const seriesIndex: SeriesIndexFile = JSON.parse(await readFile(path.join(DATA, 'series/index.json'), 'utf8'));
  const series = new Map<string, SeriesFile>();
  for (const slug of new Set(Object.values(seriesIndex.of).flat())) {
    series.set(slug, JSON.parse(await readFile(path.join(DATA, 'series', slug + '.json'), 'utf8')));
  }

  const seenTournamentSlugs = new Set<string>();
  for (const t of addressable) {
    const { slug } = t;
    // The slug builder appends FIVB's code to every member of a clash, so a
    // duplicate here means two tournaments share a code as well as a name,
    // season and draw — which would silently overwrite one page with the
    // other's.
    if (seenTournamentSlugs.has(slug)) {
      throw new Error(`Tournament slug collision would make a page unreachable: ${slug}`);
    }
    seenTournamentSlugs.add(slug);

    const href = `${BASE}tournament/${slug}/`;
    const url = abs(href);
    const label = GENDER_LABEL[t.gender];
    // "Beijing 2008 2008" otherwise: the Olympics carry the year in the name.
    const named = nameCarriesSeason(t.name, t.season) ? t.name : `${t.name} ${t.season}`;

    /*
     * A played event is described by who won it; one without a result is
     * described by who is coming.
     *
     * Both are prerendered from the file the page itself fetches, so the
     * static document and the hydrated one say the same thing — which for an
     * upcoming event is the only version a search engine will see until the
     * week it is played.
     */
    let title: string;
    let description: string;
    let rows: string;
    let field: Parameters<typeof tournamentFacts>[2];
    if (t.played) {
      const classification: ClassificationFile = JSON.parse(
        await readFile(path.join(DATA, 'classifications', `${t.code}.json`), 'utf8'),
      );
      title = `${named} ${label} — final classification`;
      field = { federations: classification.teams.map((team) => team[3]), elsewhere: classification.elsewhere };
      const winners = classification.teams
        .filter((team) => team[0] === 1)
        .map((team) =>
          [classification.players[team[1]], classification.players[team[2]]]
            .filter(Boolean)
            .join(' / '),
        )
        .filter(Boolean);
      description = winners.length
        ? `${named}, ${label.toLowerCase()}: won by ${winners.join(' and ')}. Full final classification of all ${classification.teams.length} teams.`
        : `${named}, ${label.toLowerCase()}: final classification of all ${classification.teams.length} teams.`;
      rows = classification.teams
        .filter((team) => team[0] >= 1 && team[0] <= 3)
        .sort((a, b) => a[0] - b[0])
        .map(
          ([rank, a, b, federation]) =>
            `<li>${rank}. ${esc(
              [classification.players[a], classification.players[b]].filter(Boolean).join(' / ') ||
                `Players ${a} and ${b}`,
            )} (${esc(federation)})</li>`,
        )
        .join('');
    } else {
      const entryPath = path.join(DATA, 'entries', `${t.code}.json`);
      const entries: EntriesFile | null = existsSync(entryPath)
        ? JSON.parse(await readFile(entryPath, 'utf8'))
        : null;
      const entered = entries?.teams.length ?? 0;
      field = entries && {
        federations: [...entries.teams, ...(entries.withdrawn ?? [])].map((team) => team[2]),
        elsewhere: entries.elsewhere,
      };
      title = `${named} ${label} — entry list`;
      description = unplayedDescription(
        `${named}, ${label.toLowerCase()}`,
        entered,
        phaseOf(false, t.start, t.end, now),
        t.start,
        t.end,
      );
      // In the order the page opens on — FIVB's once the list has points, by
      // country until then — so the static list and the hydrated one agree.
      const teams = entries?.teams ?? [];
      const nameOf = (id: number) => entries?.players[id] ?? `Player ${id}`;
      rows = sortEntries(teams, openingSort(teams), nameOf)
        .map(({ team }) => team)
        .map(
          ([a, b, federation]) =>
            `<li>${esc(
              [entries!.players[a], entries!.players[b]].filter(Boolean).join(' / ') ||
                `Players ${a} and ${b}`,
            )} (${esc(federation)})</li>`,
        )
        .join('');
    }

    const seriesSlugs = seriesIndex.of[t.code] ?? [];
    const pageTitle = `${title} — ${SITE_NAME}`;
    pages.push({
      slug: `tournament/${slug}`,
      route: 'src/TournamentRoute.tsx',
      url: href,
      title: pageTitle,
      description,
      // The tags every other page kind has had from the start, which a
      // tournament page went without: no canonical address, no description
      // for a search result, and nothing for a link preview to build a card
      // from — a Gstaad 2019 link pasted into a chat showed a bare title or
      // the URL. `description` was written all along; it reached only the
      // page body.
      head:
        headFor(url, pageTitle, description) +
        factsScript({
          ...tournamentFacts(t, drawCounterpart(addressable, t), field, manifest.countries, await photoCount(t.code)),
          series: seriesSlugs.map((slug) => series.get(slug)!),
        }) +
        jsonLd({
        '@context': 'https://schema.org',
        '@type': 'SportsEvent',
        name: named,
        sport: 'Beach volleyball',
        url,
        startDate: t.start?.toISOString().slice(0, 10),
        location: t.country ? { '@type': 'Country', identifier: t.country } : undefined,
      }),
      body: `<main>
<h1>${esc(named)}</h1>
<p>${esc(description)}</p>
${rows ? (t.played ? `<ol>${rows}</ol>` : `<ul>${rows}</ul>`) : ''}
<p><a href="${esc(
        `${BASE}${INDEX_PREFIX}/?${t.gender === 'M' ? '' : 'gender=W&'}season=${t.season}`,
      )}">${t.season} ${esc(GENDER_LABEL[t.gender])}</a></p>
</main>`,
      modified: changedAt(
        t.played ? `classifications/${t.code}.json` : `entries/${t.code}.json`,
        ...seriesSlugs.map((slug) => `series/${slug}.json`),
      ),
    });
  }

  // --- the tournament index ------------------------------------------------
  /*
   * The index is prerendered as one season per link rather than as its default
   * view alone.
   *
   * The page a crawler is handed here is the newest men's season; every other
   * season is behind a query parameter that only the app applies, so a static
   * render of the default view would leave 74 of the 75 season-and-draw slices
   * with nothing to index. Listing them as links is what makes the whole
   * archive reachable without JavaScript — and it is the same set of links the
   * stepper walks, so nothing is claimed here that the page cannot honour.
   */
  const indexHref = `${BASE}${INDEX_PREFIX}/`;
  const indexUrl = abs(indexHref);
  const indexTitle = `Tournaments — ${SITE_NAME}`;
  // Counted off `played`, not off `addressable`, which is `indexRows` under
  // another name — see indexDescription() for what that cost. "Awaiting
  // results" rather than "still to come": the same rows cover an event being
  // played right now and one that finished yesterday, so a claim about the
  // future is wrong for both. Matches the tag in TournamentIndex.tsx.
  const description = indexDescription(
    played.length,
    indexRows.length - played.length,
    manifest.seasons,
  );

  // Every season the index can show, upcoming ones included: 2027 exists as a
  // season the moment FIVB publishes the World Championships into it, and a
  // crawler should be able to reach that page like any other.
  const bySeason = new Map<string, { season: number; gender: Gender; count: number }>();
  for (const t of indexRows) {
    const key = `${t.season}-${t.gender}`;
    const entry = bySeason.get(key) ?? { season: t.season, gender: t.gender, count: 0 };
    entry.count++;
    bySeason.set(key, entry);
  }
  const seasonLinks = [...bySeason.values()]
    .sort((a, b) => b.season - a.season || a.gender.localeCompare(b.gender))
    .map((s) => {
      // Matches `paramsFor`: the men's draw is the default and writes nothing.
      const query = s.gender === 'M' ? `season=${s.season}` : `gender=W&season=${s.season}`;
      const label = `${s.season} ${GENDER_LABEL[s.gender]}`;
      return `<li><a href="${esc(`${indexHref}?${query}`)}">${esc(label)}</a> — ${s.count}</li>`;
    })
    .join('');

  // The same season the app opens on, so the static page and the hydrated one
  // do not disagree about which year this is. `defaultSeason` is why that is
  // this calendar year rather than the newest row: FIVB publishes tournaments
  // before they are played.
  const opensOn = defaultSeason(addressable, 'M') ?? manifest.seasons.to;
  const newestRows = addressable
    .filter((t) => t.season === opensOn && t.gender === 'M')
    .map(
      (t) =>
        `<li><a href="${esc(`${BASE}${TOURNAMENT_PREFIX}/${t.slug}/`)}">${esc(t.name)}</a>${
          t.country ? ` — ${esc(t.country)}` : ''
        }${t.level ? ` (${esc(t.level)})` : ''}</li>`,
    )
    .join('');

  // The list itself, and which of its events have a result to link to.
  const indexModified = changedAt(
    'tournaments.json',
    ...addressable.filter((r) => r.played).map((r) => `classifications/${r.code}.json`),
  );
  pages.push({
    slug: INDEX_PREFIX,
    route: 'src/TournamentIndexRoute.tsx',
    url: indexHref,
    title: indexTitle,
    description,
    head:
      headFor(indexUrl, indexTitle, description) +
      jsonLd({
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        '@id': indexUrl,
        url: indexUrl,
        name: indexTitle,
        description,
        isPartOf: { '@id': abs(BASE) },
        dateModified: indexModified,
      }),
    modified: indexModified,
    body: `<main>
<h1>Tournaments</h1>
<p>${esc(description)}</p>
<h2>${opensOn} men</h2>
<ul>${newestRows}</ul>
<nav aria-label="Every season"><h2>Every season</h2><ul>${seasonLinks}</ul></nav>
${staticFooter()}
</main>`,
  });

  // --- records page ---------------------------------------------------------
  /*
   * Both draws in the static HTML, though the app shows one at a time: the men's
   * and women's boards are the same kind of fact and a crawler should reach
   * every name on the page, not only the default draw's. Built through
   * `boardsFor`, the same function the app renders from, so an unconfirmed
   * height is absent here for the same reason and by the same rule it is
   * absent on screen — this is the copy a search engine keeps.
   */
  const recordsFile: RecordsFile = JSON.parse(await readFile(path.join(DATA, 'records.json'), 'utf8'));
  const recordsHref = recordsPagePath(BASE);
  const recordsUrl = abs(recordsHref);
  const recordsTitle = `Records — ${SITE_NAME}`;
  const recordsDescription = `The extremes of FIVB international beach volleyball since ${manifest.seasons.from}: most tournaments, longest careers, most titles, the longest partnerships and the most decorated pairs, for men and women. Heights appear only once confirmed outside FIVB.`;
  const countryName = (code: string) => manifest.countries.find((c) => c.code === code)?.name ?? code;
  const recordSections = GENDERS.map((gender) => {
    const boards = boardsFor(recordsFile, gender)
      .map((board) => {
        const unit = IN_CM.has(board.key) ? ' cm' : '';
        const items = board.rows
          .map((row) => {
            const names = row.who
              .map((w) => `<a href="${esc(playerPath(BASE, countryName(w.federation), gender, w.id))}">${esc(w.name)}</a>`)
              .join(' &amp; ');
            const rank = row.joint ? `=${row.rank}` : String(row.rank);
            return `<li>${rank}. ${names} — ${row.value.toLocaleString('en-US')}${unit} (${esc(rowDetail(board.key, row, countryName))})</li>`;
          })
          .join('');
        const last = board.rows[board.rows.length - 1]!;
        const ties = board.ties > 0 ? `<p>and ${board.ties} more at ${last.value.toLocaleString('en-US')}${unit}</p>` : '';
        return `<section><h3>${esc(RECORD_TITLE[board.key])}</h3><p>${esc(RECORD_LABEL[board.key])}</p><ol>${items}</ol>${ties}</section>`;
      })
      .join('\n');
    return `<h2>${esc(GENDER_LABEL[gender])}</h2>\n${boards}`;
  }).join('\n');

  pages.push({
    slug: RECORDS_PREFIX,
    route: 'src/RecordsRoute.tsx',
    url: recordsHref,
    title: recordsTitle,
    description: recordsDescription,
    head:
      headFor(recordsUrl, recordsTitle, recordsDescription) +
      jsonLd({
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        '@id': recordsUrl,
        url: recordsUrl,
        name: recordsTitle,
        description: recordsDescription,
        isPartOf: { '@id': abs(BASE) },
        dateModified: changedAt('records.json'),
      }),
    modified: changedAt('records.json'),
    body: `<main>
<h1>Records</h1>
<p>${esc(recordsDescription)}</p>
${recordSections}
${staticFooter()}
</main>`,
  });

  // --- home page -----------------------------------------------------------
  const homeUrl = abs(BASE);
  const homeTitle = `${SITE_NAME} — who has played with whom on the FIVB tour`;
  const homeDescription = `Explore ${manifest.totals.players.toLocaleString('en-US')} beach volleyball players and ${manifest.totals.partnerships.toLocaleString('en-US')} partnerships. The archive covers ${manifest.totals.tournaments.toLocaleString('en-US')} FIVB VIS events since ${manifest.seasons.from}. Pick a country and gender to see the partnership graph.`;
  /**
   * The "start here" strip, in static HTML.
   *
   * Half the point of the strip: until now the home page's crawlable body was a
   * paragraph of totals and 264 country links, which says what the site holds
   * and names nobody in it. These six are the archive's own extremes, each
   * linking to the page it lives on with the player already selected — the same
   * six cards the app draws once it hydrates, in the same order, with the same
   * figures, because both read `manifest.highlights` and `RECORD_LABEL`.
   *
   * Absent from a manifest generated before the field existed, in which case
   * this is empty and the page is what it was.
   */
  const strip = (manifest.highlights ?? []).flatMap((h) => {
    const lead = h.who[0];
    if (!lead) return [];
    const slice = slices.find((s) => s.code === lead.federation && s.gender === h.gender);
    if (!slice) return [];
    const who = h.who.map((w) => w.name).join(' & ');
    const where = [...new Set(h.who.map((w) => w.federation))]
      .map((code) => manifest.countries.find((c) => c.code === code)?.name ?? code)
      .join(' & ');
    const when = h.first !== undefined && h.last !== undefined ? ` (${h.first}–${h.last})` : '';
    return [
      `<li><a href="${esc(playerPath(BASE, slice.name, h.gender, lead.id))}">${esc(who)}</a> — ${h.value.toLocaleString('en-US')} ${esc(RECORD_LABEL[h.key])}, ${esc(where)}${when}</li>`,
    ];
  });

  const homeBody = `<main>
<h1>Who has played with whom in FIVB beach volleyball</h1>
<p>${esc(homeDescription)}</p>
${strip.length > 0 ? `<h2>Explore</h2>\n<ul>${strip.join('')}</ul>\n<p><a href="${esc(recordsHref)}">All records</a></p>` : ''}
<p><a href="${esc(indexHref)}">Browse every tournament by season</a></p>
<h2>Countries</h2>
<ul>${slices.map((s) => `<li><a href="${esc(s.href)}">${esc(s.name)} ${esc(GENDER_LABEL[s.gender])}</a></li>`).join('')}</ul>
</main>`;

  // The totals, the highlights and the country list are drawn from the whole
  // archive, so home changed when anything in it did — anything but the
  // manifest's own `generatedAt`, which moves on every run.
  const datasetModified = changedAt(...[...changes.keys()].filter((file) => file !== 'manifest.json'));
  pages.push({
    slug: '',
    route: 'src/App.tsx',
    url: BASE,
    title: homeTitle,
    description: homeDescription,
    head:
      headFor(homeUrl, homeTitle, homeDescription) +
      jsonLd({
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'WebSite',
            '@id': homeUrl,
            url: homeUrl,
            name: SITE_NAME,
            description: homeDescription,
          },
          {
            '@type': 'Dataset',
            name: 'FIVB international beach volleyball partnerships',
            description: homeDescription,
            url: homeUrl,
            dateModified: datasetModified,
            license: 'https://www.fivb.org/VisSDK/VisWebService/',
            creator: { '@type': 'Organization', name: 'FIVB', url: 'https://www.fivb.com/' },
            // Open-ended (ISO 8601 `start/..`), for the same reason every
            // sentence on the site says "since": see `Manifest.seasons`.
            temporalCoverage: `${manifest.seasons.from}/..`,
            keywords: ['beach volleyball', 'FIVB', 'Beach Pro Tour', 'partnerships', 'network graph'],
          },
        ],
      }),
    body: homeBody,
    modified: datasetModified,
  });

  // --- write ---------------------------------------------------------------
  for (const page of pages) {
    // Function replacements, not string ones. A string replacement expands
    // `$&`, `$\``, `$'` and `$1` inside the *replacement*, and the text being
    // spliced in here is built from upstream player and country names —
    // `esc()` handles the HTML metacharacters but has no reason to touch `$`.
    // A name containing "$`" would splice in the entire preceding document
    // instead of itself. No name in the current archive has one, so this is
    // hardening rather than a live fix, but the failure mode is silent
    // corruption of a published page and the guard costs nothing.
    const preload = routeChunks(viteManifest, page.route)
      .map((file) => `<link rel="modulepreload" crossorigin href="${BASE}${file}">`)
      .join('');
    let html = template;
    html = html.replace('</head>', () => `${preload}${page.head}</head>`);
    // The bar first, as the app will draw it: it is the page's way to the
    // other sections before the script runs, and the only one without it.
    // Then the page, in the wrapper theme.css hides from a browser that will
    // run the app, which draws a page of its own over it.
    html = html.replace(
      '<div id="root"></div>',
      () =>
        `<div id="root">${siteBarHtml(BASE, SECTION_OF[page.route])}<div class="prerendered">${page.body}</div></div>`,
    );
    // The static <title> in index.html is generic; each page overrides it.
    html = html.replace(/<title>.*?<\/title>/, () => `<title>${esc(page.title)}</title>`);

    const dir = page.slug ? path.join(DIST, page.slug) : DIST;
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'index.html'), html);
  }

  // --- about ---------------------------------------------------------------
  // Borrow the hashed stylesheet Vite emitted for the app, so the page picks
  // up the same theme without a second CSS pipeline. Missing is survivable —
  // the page is plain semantic HTML and stays readable unstyled — so this
  // degrades rather than failing the build.
  const styleHref = /<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/.exec(template)?.[1] ?? null;
  if (!styleHref) console.warn('  ! no stylesheet found in index.html; /about/ will be unstyled');
  // The icons too, as Vite wrote them, base path included: index.html is the
  // one place they are listed, and without them these two pages had none at
  // all — not even the tab's — and a browser asked for a /favicon.ico that
  // does not exist. And the fade between pages, which both ends must ask for.
  const shared = sharedHeadTags(template);
  if (!shared.includes('rel="icon"')) console.warn('  ! no icon tags found in index.html; /about/ and 404.html will have no icon');
  if (!shared.includes('page-transitions')) console.warn('  ! no page-transitions style in index.html; /about/ and 404.html will not fade');
  if (!shared.includes('speculationrules')) console.warn('  ! no speculation rules in index.html; /about/ and 404.html will not load links early');
  if (!shared.includes('stale-page')) console.warn('  ! no stale-page script in index.html; /about/ and 404.html will not reload after a deploy');
  // The legend's graph is the one `/` opens on, falling back as App.tsx does
  // when that country is not published.
  const opening = manifest.countries.find((c) => c.code === DEFAULT_COUNTRY) ?? manifest.countries[0];
  if (!opening) throw new Error('The manifest publishes no country to draw the About legend from.');
  const openingGender = opening.genders[DEFAULT_GENDER] ? DEFAULT_GENDER : GENDERS.find((g) => opening.genders[g])!;
  const legendGraph: GraphFile = JSON.parse(
    await readFile(path.join(DATA, 'graphs', `${opening.code}-${openingGender}.json`), 'utf8'),
  );
  await mkdir(path.join(DIST, 'about'), { recursive: true });
  await writeFile(
    path.join(DIST, 'about', 'index.html'),
    aboutPage(manifest, seasonCounts(tournamentsFile.tournaments, hasField), legendGraph, styleHref, shared),
  );

  // --- not found -------------------------------------------------------------
  // At the root, where both hosts look for it. Not in the sitemap: it is not a
  // page anyone should land on from a search.
  await writeFile(
    path.join(DIST, '404.html'),
    notFoundPage(manifest, Object.keys(recordsFile.categories).length, styleHref, shared),
  );

  // --- sitemap & robots ----------------------------------------------------
  // Home is 1.0, country pages 0.8, About 0.3 — a real page worth indexing,
  // but not something to rank ahead of the data it explains.
  //
  // `lastmod` is the day the page's own data last changed (see
  // `parseChangeLog`). No `changefreq`: it said "daily" for every page, which
  // was the same claim `lastmod` used to make and just as untrue of most.
  const sitemapEntries: { url: string; priority: string; modified: string }[] = [
    ...pages.map((p) => ({
      url: p.url,
      // Home 1.0, a country slice 0.8, a tournament 0.6: a real page worth
      // indexing, but the graph is what this site is for.
      priority: !p.slug ? '1.0' : p.slug.startsWith(`${TOURNAMENT_PREFIX}/`) ? '0.6' : '0.8',
      modified: p.modified,
    })),
    // The season counts and the legend's graph.
    {
      url: `${BASE}about/`,
      priority: '0.3',
      modified: changedAt('tournaments.json', `graphs/${opening.code}-${openingGender}.json`),
    },
  ];
  const urls = sitemapEntries
    .map(
      ({ url, priority, modified }) =>
        `  <url><loc>${esc(abs(url))}</loc><lastmod>${modified.slice(0, 10)}</lastmod>` +
        `<priority>${priority}</priority></url>`,
    )
    .join('\n');
  await writeFile(
    path.join(DIST, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
  );

  await writeFile(
    path.join(DIST, 'robots.txt'),
    `User-agent: *\nAllow: /\n\nSitemap: ${abs(`${BASE}sitemap.xml`)}\n`,
  );

  await writeFile(path.join(DIST, 'llms.txt'), llmsTxt(manifest, slices, shape));

  // Social preview image.
  const screenshot = path.join(ROOT, 'docs/screenshot.png');
  if (existsSync(screenshot)) await copyFile(screenshot, path.join(DIST, 'og.png'));

  console.log(
    `prerendered ${pages.length} pages (${slices.length} slices, ${addressable.length} tournaments, the index, records and home), /about/, 404.html, sitemap.xml, robots.txt and llms.txt`,
  );
}

// Only run when invoked as a script, so tests can import the helpers above.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('Prerender failed:', err);
    process.exit(1);
  });
}
