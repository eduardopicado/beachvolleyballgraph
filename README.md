# Beach Volleyball Partners

Pick a country and gender, and see every player who has competed in FIVB
international beach volleyball, linked to the partners they have played with.

Data comes from the official [FIVB VIS Web Service][vis] and is rebuilt daily.

[vis]: https://www.fivb.org/VisSDK/VisWebService/

![Brazil men's partnership graph filtered to pairs with 3+ shared tournaments, with Emanuel Rego selected: his seven partners highlighted in the graph, and a profile card showing his vitals, Olympic and World Championship medals, tour podiums and partner list](docs/screenshot.png)

---

## What counts as a tournament

Only **FIVB-organised international** competition:

| Tier | Events |
|---|---:|
| FIVB World Tour (1987–2021) | ~1,100 |
| Beach Pro Tour (2022–) | ~500 |
| Age-group World Championships | ~90 |
| World Championships | ~30 |
| Olympic Games | ~15 |

Continental tours and championships (CEV, AVC, NORCECA, CSV, CAVB), national
tours, snow volleyball, multi-sport games and King of the Court are all
excluded. So are two events that sound like they belong in that last row and
do not:

- The **Youth Olympic Games** are an age-group event. Counting them as Olympic
  would put U19 competition in the senior graph, and — because VIS does not
  tag them as an age-group championship — `INCLUDE_AGE_GROUP` could not reach
  them.
- The **Olympic Qualification Tournament** hands out Games berths rather than
  crowning a winner, so several teams "win" it: the 2019 edition records two
  teams at Rank 1 and two more at Rank 3 in each draw. That is not what `Rank`
  means anywhere else here.

**Cancelled events are excluded too.** VIS has no status field for them — the
word goes in the tournament's display name, as in "Hamburg (canceled)" — so
they used to be counted as tournaments that happened. Around 130 of them are
in the archive, roughly half from 2020.

> Every count in this README is **approximate and rounded**, and drifts as the
> archive is rebuilt each day. The exact current figures are always in
> [`/v1/manifest.json`](web/public/v1/manifest.json) — precise numbers written
> into prose here have gone stale twice already, so they are not repeated.

VIS records an `OrganizerType` and a `Type` per tournament. `OrganizerType = 1`
(FIVB) is necessary but **not** sufficient — FIVB is listed as organiser for a
number of continental championships, zonal tours, seminars and test events. So
the filter is `OrganizerType = 1` *and* an explicit allowlist of `Type` values.
Every kept tournament carries its tier through to `manifest.json`, so the filter
is auditable from the published output.

See [`ingest/tiers.ts`](ingest/tiers.ts) — the allowlist is one table, and
everything deliberately excluded is listed there with a reason.

> **Age-group world championships** (U17–U23) are included by default: they are
> FIVB world-level events. Set `INCLUDE_AGE_GROUP=false` to restrict the graph
> to the senior game.

## How a graph is built

1. **Tournaments** — one `GetBeachTournamentList` call, filtered to the tier
   allowlist and to events that were not cancelled.
2. **Players** — one `GetPlayerList` call. Deliberately *unfiltered*: several
   thousand players who entered FIVB beach events are not flagged `PlaysBeach`
   in VIS, and filtering on it silently drops their partnerships.
3. **Entries** — one `GetBeachTeamList` call returns every team entry on
   record, a little over 200,000 of them.
4. **Aggregate** — collapse entries into weighted edges keyed by a canonical
   unordered pair, `min(id):max(id)`.
5. **Slice** — group by country × gender and write one file per slice.

The entire FIVB archive is reachable in **three bulk requests** (~36 MB, about
11 seconds). There is no per-tournament fan-out, no rate-limit pacing and no
incremental cache — a full rebuild every day is cheap and self-healing.

### Counting rules

- One team entry = one tournament for that pair. A pair that appears in both
  the qualification and the main draw of the same event counts **once** (edges
  hold a set of tournament numbers, not a counter).
- Self-pairs, entries with a missing second player (withdrawals and
  placeholders) and entries referencing unknown players are dropped and counted
  in the ingest log.
- **A team that registered but never played does not count.** VIS keeps a
  registration row after it has been superseded — a pair enters, one side
  re-pairs with somebody else before the event, and the original row stays
  behind with `Rank` 0, which FIVB defines as "team has not played the
  tournament". Those rows are dropped. The same rule handles tournaments that
  have not happened yet: FIVB publishes entry lists in advance, and every one
  of those rows is `Rank` 0 too.
- A player's country is their **current** federation. No federation history is
  kept.
- **Medals and podiums are counted in three buckets, never merged.** The
  Olympic Games and the FIVB World Championships are read off the raw VIS
  `Type` (5 and 4), narrowly, so a tier gaining a member cannot start minting
  Olympic medals. Everything else on the tour — World Tour and Beach Pro Tour,
  1,562 of the 1,698 qualifying events — is one *tour podiums* tally with the
  levels mixed: FIVB has renumbered its own hierarchy from
  Open/Challenger/Satellite to 1-to-5-star to Elite16/Challenge/Futures, and no
  mapping between those eras survives the archive. Age-group world
  championships are in none of the three. Each is broken out by colour rather
  than totalled, because a total says 149 and loses that 73 of them were wins.
  A country tile halves the sum, since both members of a winning pair carry
  the medal individually.
- **Both endpoints must be in the slice.** A partnership between a Brazilian and
  an Argentine appears in neither country's graph. Measured against the live
  archive that is ~1% of all partnerships — but they are not evenly spread, so
  the player card lists them separately under *Other federations* rather than
  dropping them silently. A player who changes federation keeps their new
  country and loses every partnership made under the old one in a single
  refresh, which would otherwise render as a career that never happened.

### Why the default graph looks so sparse

Across the whole dataset the mean is barely two partners per player — but the
**median player has one partner and two tournaments**, because the archive is
dominated by one-off entrants:

| Population | Players | Mean partners | Median partners | Median tournaments |
|---|---:|---:|---:|---:|
| Everyone | ~12,100 | 2.3 | 1 | 2 |
| ≥3 tournaments | ~5,600 | 3.6 | 3 | 9 |
| ≥10 tournaments | ~2,700 | 5.0 | 5 | 25 |
| ≥50 tournaments | ~700 | 6.7 | 6 | 82 |

Roughly **half** of all players have exactly one partner (54%) and around **four
in ten** entered exactly one tournament, ever (39%). Career players behave the
way you would expect — about five partners — and the **Min. events together**
filter is the quickest way to see only them.

The medians are the stable part of that table; the counts move daily and
the means drift slowly. `llms.txt` carries the same shape figures computed at
build time, so those are exact.

## Documentation

| | |
|---|---|
| [docs/HANDOVER.md](docs/HANDOVER.md) | Start here: state of play, open work, what will bite you |
| [docs/architecture.md](docs/architecture.md) | System shape, stack, deployment, and the reasoning |
| [docs/implementation.md](docs/implementation.md) | Module guide, conventions, testing, recipes |
| [docs/data-model.md](docs/data-model.md) | The `/v1/` contract field by field |
| [docs/fivb-data-quirks.md](docs/fivb-data-quirks.md) | Upstream surprises, measured and documented |

## Published data contract

Everything under `/v1/` is static JSON:

```
/v1/manifest.json            index: countries, node counts, tiers, freshness
/v1/tournaments.json         every qualifying tournament: name, season, tier, dates, FIVB code, level, country, draw
/v1/search.json              every published player, grouped by slice, for search, with graph labels and former names
/v1/graphs/{CC}-{G}.json     nodes + edges for one country × gender
/v1/players/{CC}-{G}.json    height, weight, date of birth, medals, foreign partners
/v1/results/{CC}-{G}.json    every tournament every player in the slice entered
/v1/classifications/{CODE}.json  the full field of one played tournament, by FIVB code
/v1/entries/{CODE}.json      who has entered a tournament with no result yet, and who withdrew
/v1/series/{slug}.json       every edition of a recurring event, top four each; index.json maps codes to series
/v1/records.json             the archive's extremes: 14 categories, men and women, top five each
```

Edge keys are terse (`a`, `b`, `t`, `f`, `l`, `s`) because edges dominate file
size. `s` is the per-season breakdown — `[[2019, 7, 118], [2021, 3, 44]]`,
i.e. `[season, tournaments, days from 1 January to the pair's last event that
season]` — which the player card's timeline view groups by year and orders
within it. The third element is optional and absent when a tournament carried
no usable date; it is an offset rather than a calendar date so it stays short,
and signed because a season does not always start in its own calendar year.
It marks the pair's *last* event rather than their first because the timeline
runs newest first throughout — seasons and the partners inside them — so a
partnership is placed by when it was most recently played.

`t`, `f` and `l` are all derivable from `s` and kept anyway, since they are what
the graph reads on every render. Pretty-printed, `s` roughly doubles a slice
file; the files are served gzipped and there it costs about a kilobyte.

Player detail is a **separate file per slice**, not per player: it loads once
alongside the graph, so opening a profile costs no network request. Even the
largest country's pair of files comes to about 290 KB uncompressed.

Results are a third file, and the one thing here that is *not* loaded with the
slice. `/v1/results/` holds one row per tournament per player —
`[tournament number, partner id, rank]` — which is ~128,000 rows across the
archive, an order of magnitude more data than everything else about a player
put together. It is fetched the first time somebody expands a season on a
player card, and never otherwise. The rows carry no names: tournaments are
named once in the shared `/v1/tournaments.json`, and partners by the slice's
own graph, with only the ones from outside it (see below) named in the results
file itself. The largest results file is 84 KB uncompressed.

Each tournament also carries the **level** FIVB gave it at the time — "Grand
Slam", "4-star", "Elite16" — on the 1,562 tour events, and absent on the
Olympics, World Championships and age-group championships, which have no level
below their tier. This is what lets the player card badge a week on tour at
all: `tier` collapses thirteen distinct rungs into one `world-tour` value, so
before this a 2005 Grand Slam and a 2019 1-star read identically.

It is a label rather than a rank, and deliberately so. FIVB renumbered its own
hierarchy twice and no mapping across those eras survives, so nothing here
orders a Grand Slam against a 4-star — the names come from
[FIVB's own enum](https://www.fivb.org/VisSDK/VisWebService/BeachTournamentType.html)
rather than from tournament names, which is how `Type` 38 spent months
mislabelled "Major" when it is `WorldTour5Star`.

Each tournament also carries FIVB's own `code` — `WBUS2026` is the 2026 women's
Busan event. It is the only stable, public handle on a tournament: FIVB retired
its per-tournament pages, and the Volleyball World replacement uses
hand-curated slugs that cannot be derived from anything in the data (three of
four plausible constructions 404, for events that certainly exist). Nothing
renders it — it is published so this data can be joined to another beach
volleyball source, and so a link costs one line the day a durable target
appears.

`/v1/search.json` is the other lazy file — ~390 KB fetched on the first
interaction with the search box, never with the page. It exists so the box can
find a player without the reader knowing which country they compete for, which
is the normal case: you know the name, and for anyone who transferred the
federation you remember is no longer the right answer. Search is
accent-insensitive in both directions, so "Barbara" finds "Bárbara" and vice
versa.

`rank` is FIVB's `Rank`, and it is a *shared* placement — beach volleyball
reports brackets, so eight teams finish 9th and 89% of played rows sit on a
rank another team also holds. Negative values are eliminations before the main
draw: `<= -25` in qualification, `-2` on a confederation quota.

The schema is [`shared/schema.ts`](shared/schema.ts), shared verbatim by the
ingest pipeline and the app so the two cannot drift.

Breaking the schema means writing `/v2/` and cutting the frontend over — no
coordinated deploy.

## Reading the graph

- **Circle size** — tournaments that player entered, area-proportional. (Not
  their partner count — that is in the tooltip and the table.)
- **Line thickness** — events that pair played together.
- **Min. events together** — hides partnerships below the threshold, and the
  players left with no remaining partnership. Node size still reflects each
  player's full career, because that is a property of the player rather than of
  the edges on screen.
- **Hover or focus a player** to highlight their partners; **click** for the
  full profile, which carries their vitals, medals, partner list and a
  season-by-season timeline that expands into individual tournaments.
- Drag to pan, scroll or pinch to zoom, `+`/`−`/`Fit` to reframe.
- **Find a player** searches every country at once, so you do not need to know
  which federation they compete for.
- The **table below the graph** is the accessible twin: every value the graph
  encodes visually is sortable text there, with no pointer required.

Graph labels use the name a player actually competes under ("Emanuel",
"Alison") rather than their full legal name, and are thinned by collision so
they stay readable.

Photos come straight from FIVB's image service and simply do not exist for many
players; those fall back to an initials avatar. Always request them with a
`width` — without one FIVB serves the 2–3 MB original, with one you get a
resized WebP of about 10 KB. Photo and profile URLs are derived from the player
id in `schema.ts` rather than stored per player, which keeps the slice files
roughly 60% smaller.

## Running it

Use **Node.js 24**. A fresh clone includes the published archive.

```bash
npm ci
npm run dev        # http://localhost:5173
```

Only run `npm run ingest` when you want to refresh the archive. It contacts
external services and rewrites tracked files under `web/public/v1/`. Review
the data diff separately from code changes.

### Testing locally

```bash
npm test
npm run typecheck
npm run lint
```

Install the browser once per machine and again when Playwright changes.
On a Linux host missing system libraries, add `--with-deps`.

```bash
npx playwright install --only-shell chromium
```

Rebuild **after each source or data change** before running browser tests.
Playwright starts a preview of `dist/`. It cannot see edits made since the
last build. Use the same base path and site URL for both commands. For example,
to test a GitHub Pages deployment under the repository path, run

```bash
export BASE_PATH=/beachvolleyballgraph/
export SITE_URL=https://eduardopicado.github.io
npm run build
npm run test:e2e
```

To count the code both suites run between them, run `npm run coverage`. It
builds the site and runs everything, then writes every line no test reaches to
`coverage/untested.txt`. Pull requests are checked with the same count: see
[docs/implementation.md](docs/implementation.md#testing).

**Unit tests** cover the pure logic — tier filtering, pair aggregation and
dedupe, medal counting, country-name resolution, the VIS attribute scanner and
unit conversions, graph layout maths (fit-to-view, label collision, radius
scaling), slug round-trips and HTML escaping. Logic that starts inside a
component gets lifted into `web/src/lib/` to be tested there rather than through
the DOM: the strength threshold and the table's sort comparator were both
`useMemo` bodies first.

`npm run test:e2e` runs Playwright against the *built* site served by `vite preview`, at the same `BASE_PATH` the
deploy uses, so what it exercises is what ships — prerendered HTML and asset
URLs included. They cover rendering and the no-JavaScript path (`smoke`), five
viewport widths (`layout`), the focus contract and search combobox
(`keyboard`), the min-events threshold (`filter`), sorting (`table`), deep
links with the canonical tag (`routing`), tap targets surviving the zoom
the graph actually chooses (`pointer`), the tournament pages and index, the
records page, the About and not-found pages, and that a tournament page asks
only for the data files its event has. [docs/implementation.md](docs/implementation.md#testing)
describes the suites.

Archive tests compare the rendered page with the JSON used to build it. Any uncaught
exception or `console.error` fails the test at teardown. It runs on every pull
request and again before the deploy uploads anything.

It catches *broken*, not *wrong*: a page can render perfectly with bad numbers
in it. That failure mode is what the data invariants and `ingest/regression.ts`
are for.

Generated data under `web/public/v1/` **is committed**. It is this project's
only durable copy of the dataset — FIVB is a free third-party service with no
continuity guarantee — so a fresh clone can build without a successful fetch,
a code-only change can deploy while VIS is down, and the commit history doubles
as a changelog of the archive. See the header comment in
[`ingest/main.ts`](ingest/main.ts) for the full reasoning, and why the files are
pretty-printed and sorted by immutable keys.

## SEO

A client-rendered SPA with everything behind `?country=BRA` gives crawlers one
URL and an empty `<div id="root">`. Every graph already exists as JSON at build
time, so `npm run build` also prerenders **one real HTML page per country ×
gender** (264 today) and **one per tournament** the index lists (about 1,600),
plus the home page, the tournament index and the records page, via
`ingest/prerender.ts`:

- `/brazil-men/`, `/norway-women/`, … each a static document containing the
  complete player table, an `h1`/`h2`, and internal links to other countries.
  With JavaScript disabled you get the complete table — a couple of hundred
  player rows for Brazil — not a blank page.
- Per-page `<title>`, meta description, `rel=canonical`, Open Graph and Twitter
  cards.
- JSON-LD: `WebPage` + `BreadcrumbList` + `ItemList` of `Person` per slice, and
  `WebSite` + `Dataset` on the home page.
- `sitemap.xml` (every page, `lastmod` the day its own data last changed, from
  `git log`) and `robots.txt`.
- `/about/` and `404.html`, written as standalone documents with the site's
  stylesheet and no app script, so the app cannot boot on them and draw the
  default graph instead.
- `llms.txt` ([llmstxt.org](https://llmstxt.org/)) — a markdown briefing for
  language models: the totals, what is deliberately excluded, the counting
  rules they would otherwise guess wrong (edge weights, one-off entrants,
  same-federation slicing) and links to the raw JSON so they read that rather
  than scrape the HTML.

React replaces the static markup on mount, so this is not a second
implementation to maintain — it is the same data rendered once at build time.
The app then keeps the URL, title and canonical in sync as you navigate, and
still accepts the old `?country=&gender=` links.

**`SITE_URL` must be set at build time** — canonical tags, Open Graph URLs and
the sitemap are absolute and baked in, so a wrong value publishes wrong
canonicals:

```bash
SITE_URL=https://your-domain.example npm run build
```

## Deployment

`.github/workflows/deploy.yml` runs daily (scheduled for 09:17 UTC — late
enough that a final anywhere in the world has been played and published — and
in practice starting some hours after that, because GitHub queues scheduled
workflows rather than running them on time), on pushes to `main`, and on demand
via *Run workflow*. It lints, typechecks, unit-tests,
ingests, builds, smoke-tests the built site in a browser, and only then deploys
to GitHub Pages (or Cloudflare Pages, below). On a plain code push the ingest
job is skipped entirely, so shipping a CSS fix does not require FIVB to be
reachable.

For protected branches, [set up the GitHub App refresh workflow](docs/refresh-pr.md).
It proposes the generated JSON in a pull request, requests GitHub auto-merge
after CI, and publishes through the merged push. Direct refreshes remain the
default until you opt in.

When a refresh finds tournaments FIVB had not listed the day before, a last
job comments them, with links to their pages, on the one open issue labelled
`new-tournaments`. The first such refresh creates it and assigns the repository
owner, which is what makes GitHub notify them of every later comment.

The workflow enables Pages itself (`configure-pages` with `enablement: true`),
so there is nothing to click first. If your organisation restricts who may turn
Pages on, the API call is refused and you will need **Settings → Pages → Source
→ GitHub Actions** once, by hand.

If the ingest step fails the job stops before deploying, so the previously
published site keeps serving yesterday's data — the failure notification from
Actions is the whole monitoring story.

The ingest also refuses to publish if the data looks wrong (no qualifying
tournaments, fewer than 1,000 aggregated partnerships, or tournaments, players
or partnerships down more than 5% on what is committed — see
`ingest/regression.ts`), and writes to a temp directory that is only swapped
into place once every file exists — so a half-published state is not
reachable.

### Cloudflare Pages + a custom domain

The same workflow publishes to Cloudflare Pages instead when the repository
variable `PAGES_HOST` is `cloudflare`. Only the last job changes: the data is
still committed daily, code pushes still deploy, and the live site is still
checked after every publish.

The switch, in an order that never leaves the site down. The domain's DNS is
already on Cloudflare.

1. Create the project as a **Direct Upload** project, not a Git one (a Git
   project would build the site a second time, without the FIVB data):
   `npx wrangler pages project create beachvolleyballgraph --production-branch=main`,
   or the dashboard: **Workers & Pages → Create → Pages → Direct Upload**.
2. Create an API token with *Account → Cloudflare Pages → Edit*. Add it as the
   repository secret `CLOUDFLARE_API_TOKEN`, and the account ID as
   `CLOUDFLARE_ACCOUNT_ID`.
3. Set the repository variable `PAGES_HOST` to `cloudflare` and run the
   workflow by hand. `SITE_URL` stays the public domain. The site is published
   to the project's own address, `https://beachvolleyballgraph.pages.dev`
   unless Cloudflare had to suffix the name, and checked there; the public
   domain is still GitHub Pages, so that check ends in a warning, not a failure.
4. Look at the `pages.dev` address. When it is right, **Pages → the project →
   Custom domains → add** `beachvolleyball.com.br`. Cloudflare rewrites the DNS
   record from GitHub Pages to the project itself.
5. Run the workflow again: the public domain is now checked too.
6. GitHub → **Settings → Pages**: remove the custom domain, then unpublish.

**Going back** is the same in reverse: delete `PAGES_HOST`, attach the domain
in GitHub Pages again, remove it from the Cloudflare project, and run the
workflow.

`PAGES_HOST` without `SITE_URL` fails the build on purpose: Cloudflare serves
from a domain root, and an unset `SITE_URL` builds for GitHub's `/<repo>/`
path. If the project name is not `beachvolleyballgraph`, set it in the
`CLOUDFLARE_PROJECT` variable.

### Being a good citizen of the API

- **Scheduled refresh.** Ingest fetches tournaments, players, teams and
  federations from VIS. It checks a sample against FIVB’s teammate lists
  and queries Wikidata for former names. Retries can increase request counts.
- **Build.** A normal build reads committed JSON locally. The optional photo
  build (`TOURNAMENT_PHOTOS=1`) can fetch photo metadata from VIS. Leave it
  disabled pending permission to publish those images.
- **Visitors.** Tournament pages can request live rounds, matches and pool
  standings directly from VIS. Player portraits also load from FIVB. These
  requests depend on what visitors open and are additional to refresh traffic.

If you fork it, set a real contact address in `VIS_USER_AGENT` and request an
application identifier from `vis.sdk@fivb.org`.

## Upstream data quirks

The FIVB archive has a number of surprises that cost real debugging time —
`Type` 15 being National Tour rather than "1-star", `Rank` 0 meaning
"registered but never played", future tournaments arriving with full entry
lists, test records in production player data. They are catalogued, with the
evidence and where each is handled, in
[`docs/fivb-data-quirks.md`](docs/fivb-data-quirks.md).

Read it before changing anything in `ingest/tiers.ts` or the filters in
`ingest/build.ts` — most of those rules look arbitrary until you know what
they are defending against.

## Layout

```
shared/     imported by both: the schema, URL slugs, accent folding, site identity
ingest/     the daily pipeline (VIS client, tier allowlist, aggregation) and the prerenderer
web/src/    the app (force layout, components, pure helpers in lib/)
e2e/        browser smoke tests, run against the built site
tools/      the coverage check
docs/       notes worth keeping (see the data quirks catalogue above)
```
