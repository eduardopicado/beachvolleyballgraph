# Architecture

How the system is shaped, and the reasoning behind each major choice. For what
individual modules do see [implementation.md](implementation.md); for the
published data see [data-model.md](data-model.md).

Every figure in this document — counts, file sizes, bundle sizes — was measured
on 2026-09-17 and is a snapshot, not a live value. The archive is rebuilt daily,
so they drift; `web/public/v1/manifest.json` carries the current totals and
`npm run build` prints the current bundle. Re-measure before quoting one.

---

## The shape

Two programs and a contract between them.

```mermaid
flowchart LR
  subgraph upstream[" "]
    VIS[(FIVB VIS<br/>XML Web Service)]
  end

  subgraph build["Build time — Node + tsx"]
    ING[ingest/<br/>fetch, normalise, slice]
    PRE[prerender/<br/>a page per slice and per tournament, plus home]
  end

  DATA[["web/public/v1/**<br/>static JSON<br/>committed to git"]]

  subgraph runtime["Run time — browser"]
    APP[React app<br/>graph, cards, search]
  end

  VIS -->|3 bulk lists + 4 small requests| ING
  ING -->|writes| DATA
  DATA -->|reads| PRE
  DATA -->|fetch| APP
  PRE -->|hydrates into| APP
  VIS -.->|matches: an event being played, or a finished one once| APP

  style DATA fill:#e8f0fe,stroke:#4285f4
```

The contract is `web/public/v1/`. Everything upstream of it is a build-time
concern; everything downstream is a browser concern. The code they share lives
in one directory, `shared/` — the schema, the URL slugs, accent folding and the
site identity — which imports from neither side, so the two cannot drift and
neither can change what the other does. The pipeline (`ingest/main.ts` and
everything it calls) imports nothing from `web/src/`; only the prerenderer
and `ingest/announce.ts` do, because they render or link to the app's own
pages and must agree with it about which exist.

**One exception reads VIS at run time: matches, of an event being played and of one finished.**
They change by the minute and the archive by the day, and until FIVB writes
the placements a tournament's page had nothing to show but its entry list.
VIS answers any origin, so the page of an event being played — and of one
finished but not yet placed — asks it directly, one batched request a minute
while the tab is visible and a match is still to be decided (`web/src/lib/live.ts`,
`useLive.ts`; when it asks is `livePoll.ts`). While VIS is asked, the scores' heading holds their place; the
entry list becomes the last of their tabs. Nothing
it fetches is stored or published; if VIS does not answer, the page is what it
was before, the entry list. The request is posted as a form, because VIS
answers 404 to an address as long as twelve pools make it; and a pool VIS will
not rank is shown as its matches alone, and holds up nothing else. The tests never reach
VIS: `e2e/fixtures.ts` stubs it, and the live tests serve a recorded answer.

A finished event's page asks the same question until VIS answers once — a
first ask that fails is tried again a minute later. Its classification stays
what the prerenderer wrote and what the page opens on; when VIS answers with
matches, the classification becomes the first of their tabs, and the
knockout, pools and qualification follow it. Only from 2005, the first season
VIS holds a match of (`FIRST_MATCH_SEASON` in `live.ts`); an earlier page asks
nothing. Answered once rather than until every match is over, because VIS still
holds unfinished matches of 29 finished events, 26 of them from 2015 to 2017
(counted on 18 December 2026).

Each match's length, seeds and referees come with its score. What its four
players did — attacks, aces, blocks, digs, errors — is a second request
(`matchStats.ts`, `useMatchStats.ts`), sent once the matches are in and again
when one ends, so it can neither slow nor stop the scores. A match's card opens
to them where VIS has all four players'; 207 of the 1,223 events with matches
have any, none before 2017 (counted on 1 January 2027). For the others the card
has nothing to open, and the page does not say so.

Three things in those statistics are not as they look, all handled in
`matchStats.ts` and `MatchDetails.tsx`: an Olympics has its attacks counted
twice, 2,516 matches up to 2022 and 89 since have no digs kept rather than none
made, and 23 matches have only their first points. Each is left out or put
right, never shown as VIS has it.

2,593 matches of 55 events, 2019 to 2024, also have FIVB's own report, a PDF,
in `NoDocumentReport`. The card links it; 83 of them have no statistics and
open to it alone.

On an iPad and wider, the knockout tab draws a bracket instead of the list,
live or finished. VIS says nothing of which match a winner goes on to, so
`web/src/lib/bracket.ts` reads it from who turns up in the next round, and,
for a match still to be decided, from the numbering between rounds half or
the same size; a knockout it cannot draw as one bracket keeps the list. Of
the 488 finished events from 2022, 458 draw as a bracket once over and 388
before their knockout starts. A side with no team yet says what it waits
for — the two teams who could come, or a round's winner — wherever the draw
fixes the side: two matches meeting in the next take its sides in number
order, and the third-place match takes the semifinals' losers the same way.

VIS gives match times as the venue's clock and nothing that reliably says
which zone that is, so the venue's zone comes from a table in the app
(`web/src/lib/venueTime.ts`) and the browser converts each time to the
reader's. A venue the table cannot place keeps its own times, and the page
says so.

## Why static

There is no server, no database, no API of ours. The whole dataset is 12 MB of
JSON on a CDN.

This follows from the data's shape rather than from minimalism for its own
sake. The archive moves **a little every day**, is **fully public**, and is **small
enough to ship whole**. A database would add an availability dependency, an
operational surface and a cost, in exchange for freshness the data does not
have and query flexibility the site does not need. A static tree is free to
host, has no attack surface worth the name, cannot be "down" independently of
the CDN, and — because it is committed to git — survives FIVB disappearing.

The trade accepted: no arbitrary queries, and any new view needs its shape
computed at build time. That has been the right trade five features running.

## Why the data is committed to git

`web/public/v1/` is tracked, not gitignored. This is the single most
consequential decision in the project.

The alternative — regenerate every run, publish as a CI artifact — was the
original design, and it failed on three counts:

1. **FIVB is a single point of failure.** A free third-party service with no
   uptime guarantee could take the whole site down.
2. **Code changes were coupled to data fetches.** A CSS fix could not deploy
   without a successful FIVB fetch it did not need.
3. **No history.** There was no record of what the archive looked like last
   month.

Committing it fixes all three: a fresh clone builds immediately, code pushes
skip the ingest entirely, and the commit log becomes a changelog of the archive
over time — which is how a player's federation change was caught in the act.

It also raises the bar for what the ingest may write. Output is pretty-printed
(readable diffs), sorted by immutable keys (stable diffs — sorting by a mutable
field would make one player's extra tournament reorder a whole file), and
guarded by `regression.ts`, which refuses to commit a rebuild that looks like a
broken fetch rather than a real change.

## Why three bulk requests and no fan-out

The entire FIVB archive is reachable in three list calls — tournaments,
players, team entries — totalling ~36 MB and about 15 seconds.

```mermaid
sequenceDiagram
  participant I as ingest
  participant V as VIS
  I->>V: GetBeachTournamentList (Fields=...)
  V-->>I: 9,276 tournaments
  I->>V: GetPlayerList (Fields=...)
  V-->>I: 131,657 players
  I->>V: GetBeachTeamList (Fields=...)
  V-->>I: 206,934 team entries
  Note over I: normalise → aggregate → slice → write
```

No per-tournament fan-out means no rate-limit pacing, no incremental cache to
go stale, and a rebuild that is **self-healing**: any ingest bug or upstream
correction is washed out by the next run, because nothing is carried forward.

This property has been defended twice under pressure — once when a
just-finished tournament's placements were missing and a per-tournament ranking
call would have filled the gap. The gap closed on its own within a day; the
architecture stayed intact. That call is revisitable (quirks §17 records
exactly how), but it should be made deliberately.

**Always send a `Fields` list.** Default VIS responses return every attribute
and are several times larger — and, as quirks §17 records the hard way, some
requests return a silently empty element without one.

## Why country × gender slices

The graph is sliced into 264 files rather than served whole.

A single global graph would be 12,097 nodes — unreadable as a visualisation and
a large download to answer a question that is almost always about one country.
Slicing gives each page a payload proportional to what it shows.

The cost is real and is the project's most-discussed trade-off: **an edge
requires both endpoints in the same slice**, so a cross-federation partnership
appears in neither country's graph. That is ~1% of partnerships, but
concentrated — a player who transfers loses their whole history at once. The
resolution was not to change the slicing but to carry those partnerships on the
*player* instead, as the card's *Other federations* section.

## Load strategy

Not all of the 12 MB is equal. Files are tiered by how likely a visit is to
need them.

```mermaid
flowchart TD
  A["Page load"] --> B["manifest.json — 36 KB<br/>countries, counts, freshness"]
  B --> C["graphs/{CC}-{G}.json<br/>nodes + edges"]
  B --> D["players/{CC}-{G}.json<br/>vitals, medals, foreign partners"]
  C --> E{"Reader acts"}
  D --> E
  E -->|"types in search"| F["search.json — 392 KB<br/>all 12,098 players"]
  E -->|"opens a season"| G["results/{CC}-{G}.json<br/>+ tournaments.json — 140 KB"]

  style F stroke-dasharray: 4 4
  style G stroke-dasharray: 4 4
```

Solid edges load with the page; dashed ones are fetched on first interaction
and never otherwise. The two lazy tiers exist because they are the two largest
things published and most visits need neither: `results/` is 2.9 MB across all
slices (128,217 rows), `search.json` is 392 KB.

`api.ts` memoises every fetch by URL, so switching country and back, or opening
a second season, costs nothing.

## Rendering: React owns structure, the simulation owns position

The graph is SVG, not canvas. React renders one `<line>` per partnership and
one `<g>` per player, then **never re-renders during simulation** — the
d3-force tick writes `x`/`y` straight to the DOM through refs.

Re-rendering ~1,500 elements at 60fps through React drops frames on the larger
countries. Selection and hover only toggle CSS classes, which is cheap enough
to go through React normally.

SVG over canvas because the nodes need to be real, hit-testable, focusable
elements for keyboard and screen-reader users — and because the accessible
twin (the table below the graph) shares the same data rather than being a
second implementation.

## Prerendering

`ingest/prerender.ts` writes one static HTML document per slice and per tournament, plus the
tournament index, the records page and the home page — 1,893 pages on 8 November 2026 —
each containing the actual player table or field, per-page metadata and JSON-LD. React
replaces the markup on mount.

This is not a second implementation to maintain: it is the same committed JSON,
rendered once at build time, for readers who do not run JavaScript (crawlers,
link previews, text browsers). It also produces `sitemap.xml`, `robots.txt` and
`llms.txt`.

Each page's `lastmod` in the sitemap, and its `dateModified` in structured
data, is when the files it is drawn from last changed: the newest commit
touching them, read in one `git log` pass. A slice page is dated by its graph
file, a tournament by its classification or entry list, the index by
`tournaments.json` and the classifications it links, records by
`records.json`, and home by the newest change anywhere but `manifest.json`,
whose `generatedAt` moves on every run. The build checks out the full history
without file contents (`fetch-depth: 0`, `filter: blob:none`, about 1.4 MB)
for this. Outside git, every page falls back to `generatedAt`.

`/about/` is the exception — a standalone document that deliberately ships
*without* the module script, because booting the app on a path matching no
slice would fall back to the default country and replace the page. Its figures,
its tournaments-per-season chart and its legend are all drawn from the data at
build time; the legend uses the graph's own scale (`radiusScale`, `edgeWidth`)
over the graph `/` opens on, which is why `DEFAULT_COUNTRY` lives in
`shared/site.ts` rather than in `App.tsx`.

## Deployment

The diagram shows the default direct push. In [protected main mode](refresh-pr.md),
ingest pushes a new data branch and a separate job opens its PR using a GitHub
App. That run stops there. The merge triggers the normal push path. The build
job computes the announcement from the previous tournament list in either mode.

```mermaid
flowchart TD
  CRON["Daily cron, 09:17 UTC<br/>(GitHub starts it hours later)"] --> ING
  PUSH["push to main"] -.->|"ingest skipped"| BUILD

  subgraph gha["GitHub Actions — deploy.yml"]
    ING["ingest job<br/>fetch FIVB, commit data"]
    BUILD["build job<br/>lint, typecheck, unit tests,<br/>build and browser tests"]
    DEP["deploy job<br/>PAGES_HOST unset"]
    DEPCF["deploy-cloudflare job<br/>PAGES_HOST = cloudflare"]
    ANN["announce job<br/>only when FIVB added events"]
    ING -->|data_sha| BUILD
    BUILD --> DEP
    BUILD -.-> DEPCF
    BUILD -.->|announcement| ANN
    DEP -.-> ANN
    DEPCF -.-> ANN
  end

  ANN -.-> ISSUE["Comment on the<br/>new-tournaments issue"]

  DEP --> PAGES["GitHub Pages"]
  DEPCF -.-> CFP["Cloudflare Pages"]
  PAGES --> CF["Cloudflare DNS<br/>beachvolleyball.com.br"]
  CFP -.-> CF
```

Three jobs in a strict pipeline, the last one chosen by host, and an announcement after them when there is one. Two details matter:

- **`build` validates the revision it publishes.** A refresh selects the
  commit produced by `ingest`. A code push skips ingest and selects the branch
  tip at checkout so it picks up any intervening refresh. Both paths run unit
  tests and typecheck as part of the build job. A refresh reuses the ingest
  lint result only when Git can verify that nothing outside the generated
  JSON changed since the revision that passed lint. Code pushes always lint.
- **`ingest` is a separate job** so that a failure downstream can be retried
  with "re-run failed jobs" without re-fetching from FIVB — GitHub preserves a
  successful job's outputs across a partial re-run.

If a concurrent push wins the race, the refresh can replay its data commit
over unrelated changes. A change to ingest code, the shared schema, build
inputs, the refresh workflow or the previous archive stops the push, even
when Git could merge the files cleanly. Start a new workflow run on the
latest branch tip so the generator and its regression baseline agree.

Failure semantics: if the ingest fails — including refusing to publish a
suspicious rebuild — nothing downstream runs and the site keeps serving the previous
day's data. Degraded to *slightly stale*, never to *down*.

**New tournaments are announced on an issue.** After committing, `build` diffs
the `tournaments.json` it replaced against the one it built, keyed by FIVB's
tournament number (`ingest/announce.ts`). When FIVB has added events, the
`announce` job comments the list, with links to their pages, on the one open
issue labelled `new-tournaments` — creating it, assigned to the repository
owner, the first time. Being assigned is what makes GitHub notify the owner of
every later comment. It runs after the publish jobs so the links resolve, and
whatever they did, since the events are in the committed data either way.
Most refreshes add nothing and the job is skipped.

**Origin coupling.** Canonical URLs are built as `SITE_URL + BASE_PATH + page`,
so the two must describe the same place. A project Pages site lives at
`owner.github.io/repo/`; a custom domain moves it to the root. Setting one
without the other publishes hundreds of canonical tags pointing at a path that
exists nowhere. `.github/actions/site-origin` derives both from a single
`SITE_URL` variable, so **the broken combination is not expressible**. CI uses
the same action, so a pull request builds at the same base as the deploy.

**The host is one repository variable, `PAGES_HOST`.** Unset is GitHub Pages;
`cloudflare` is Cloudflare Pages. Everything up to and including the browser
suite is the same either way, and exactly one publish job runs, so the two
hosts cannot both publish. Both end with the same check
(`.github/actions/verify-live`): the address that was published serves this
build's release marker, home page, data manifest, entry script and stylesheet.
The marker fingerprints the paths and contents of the site, including deep
prerenders. Its own digest travels separately as a build output. The verifier
checks the marker first, then checks the bytes and MIME types of the four
files to catch partial propagation. It samples the CDN at the published URL.
It does not fetch every tournament page.

**A deploy deletes the previous build's scripts.** Each build names its files
anew and the host keeps only the latest, so a copy of a page kept from before
— a tab Safari brings back, a cache — asks for files that are gone and stays
its plain prerendered summary. The first script in every page's head
(`#stale-page` in `web/index.html`) catches the failed load, asks for the page
again, and reloads if the current page loads a different entry script.

This used to be a second workflow, `deploy-cloudflare.yml`, with no gate
against `deploy.yml` and a pipeline of its own that had drifted. It never
committed the refreshed data — so with it live, the data in git would have
frozen, and the regression guard with it — never deployed a code push, and
never looked at the live site. The switch to Cloudflare, step by step, is in
the README, "Cloudflare Pages + a custom domain".

One difference between the hosts survives, on purpose: **caching.** Cloudflare
revalidates every file on every visit unless told otherwise, so the Cloudflare
job writes a `_headers` file caching the hashed bundle for a year. GitHub Pages
caches everything for 10 minutes and has no such file.

**Unknown addresses** get `404.html`, on both hosts and with a 404 status:
"Nothing at this address", the path that was asked for, and three ways back in
(the graph, the tournaments, the records) with their figures from the data.
Written by the prerenderer as a standalone document like `/about/`, with the
app's stylesheet and none of its script, because the app booted on an unknown
path draws the default country's graph. Before it existed, Cloudflare Pages,
finding no 404 page, treated the site as a single-page app and did exactly
that, with a 200.

## Tournament photographs

FIVB's own photographs of 726 tournaments (fivb-vis-survey.md §6) are ready to
show as a strip under a tournament page's heading, with a viewer that opens on
a click. **They are switched off**, because every one is FIVB's copyright and
the request to show them is still with FIVB.

**One switch, `TOURNAMENT_PHOTOS=1`, at build time.** Without it:

- `ingest/photos.ts` returns at once: no request to VIS, no file written.
- `__TOURNAMENT_PHOTOS__` (`vite.config.ts`) is `false`, so the dynamic import
  of the strip in `TournamentRoute.tsx` is dead code and the bundler drops it — the
  component, its stylesheet, the photo file's address. Nothing is shipped and
  hidden; it is not shipped.
- The prerenderer writes no `photos` count into any page's facts.

`e2e/tournament-photos.spec.ts` checks all three on every CI run, by grepping
the built assets and every page's facts.

With it, the build runs `ingest/photos.ts` between `vite build` and the
prerenderer: it asks VIS for each played tournament's photo list, keeps them
in `ingest/.cache/photos.json` (git-ignored, refreshed after 90 days), and
writes `dist/v1/photos/{CODE}.json` — into the build output, never into the
committed `web/public/v1/`, so the lists stay out of git history. The images
themselves are never copied: thumbnails and the large view are served by
FIVB's image service, as player portraits are.

A VIS outage costs photographs, not the build. The step stops at the first
batch VIS will not answer, keeps the cached copy of every list it could not
refresh, writes no file for a list it never had (the strip leaves itself out
without one), and says so in a workflow warning. The next build asks again.

### Seeing it before it is public

**On your own machine.** Nothing leaves it:

```sh
TOURNAMENT_PHOTOS=1 npm run build && npm run preview
```

The first build asks VIS for all 1,614 lists (8 Nov 2026), 25 to a request with a pause
between; later builds read the cache.

**Shared with someone, still private.** Build as above and upload `dist/` as
a Cloudflare Pages preview deployment:

```sh
npx wrangler pages deploy dist --project-name=beachvolleyballgraph --branch=photos-preview
```

Before that, turn on an Access policy for preview deployments (the Pages
project's Settings, "Enable access policy") and limit it to the addresses you
choose. Without that policy a preview URL is public to anyone who has it.
Never deploy a flagged build to the production branch or to GitHub Pages: both
serve the world.

### Going live

Only once FIVB has said yes. Add a repository variable `TOURNAMENT_PHOTOS` with
the value `1` (Settings, Secrets and variables, Actions, Variables) and run the
deploy workflow. `deploy.yml` passes it to the build and caches the photo
lists between runs, whichever host publishes.

Pass it to the build in `ci.yml` too, with the same cache step. Otherwise `main`
counts the photo strip's code as tested, no pull request can, and the coverage
check fails every one of them.

**Turning it off** is deleting the variable and deploying again: the next build
has no strip and no photo files. What a crawler or a reader's browser fetched
in between is out of reach, which is why the switch waits for permission rather
than being tried and withdrawn.

## Stack

| | | Why this |
|---|---|---|
| **TypeScript** 6 | everything | One `schema.ts` shared by ingest and app is what stops the contract drifting. Strict mode. |
| **React** 18 | app | Component model for the card/controls/table; the graph opts out of it where it costs frames. |
| **Vite** 8 | build, dev | Fast dev server, and `BASE_URL` handling that makes the base-path switch a config change. |
| **d3-force** 3 | layout only | Just the simulation — not `d3-selection`, not `d3-scale`. Rendering stays ours. |
| **tsx** | ingest runner | Runs the TypeScript ingest directly; no separate build step for build-time code. |
| **Vitest** 5 | unit tests | Around 850 tests. Same transform pipeline as Vite, no second config to keep in step. |
| **Playwright** 1.64 | browser tests | Around 200 tests against `vite preview` of the real `dist/`, cross-checked against the published JSON. |
| **ESLint** 10 | lint | Flat config, with the React Hooks rules, including the compiler-based ones (state set in effects, refs read in render). |
| **stylelint** 17 | CSS lint | The errors-only preset. The one check that reads CSS at all — see the note under "No CSS framework". |

**Runtime dependencies are four packages**: `react`, `react-dom`, `d3-force`,
and `country-flag-emoji-polyfill`, which loads a flags-only font on browsers
that draw two letters instead of a flag (see `main.tsx`).

**Each page type is its own chunk.** `main.tsx` reads the address and imports
only that page's component, so a tournament page loads 166 KB of JavaScript
(55 KB gzipped) and the graph page 231 KB (77 KB) — measured 15 October 2026,
against 248 KB (80 KB) for every page before the split. The 153 KB entry is
mostly React. The prerenderer reads Vite's build manifest and preloads each
page's chunks from its head, so the split costs no round trip. The
stylesheet is deliberately *not* split: one 56 KB file (9 KB gzipped, 9 November 2026) for
every page, because pages lean on rules from other components' CSS — the
index and the records page draw their draw switch with `.segmented` from
`Controls.css` — and splitting it broke the tournament page.

One file for every page means a rule written for one component reaches every
element, on every page, that shares its class. So each component's sheet
starts every selector at that component's root class (`.player-card
.timeline .season`, not `.timeline .season`), and
`web/src/stylesheetScope.test.ts` fails on any that does not. `theme.css` is
the one global sheet: tokens, element defaults, the focus ring, `.sr-only`.
The rule came in after the About page's `.season` turned every year on every
player-card timeline into a solid blue block (#232); scoping the other
sheets moved no pixel in 62 screenshots (21 states; desktop and phone, light
and dark).

Deliberately not used:

- **No router.** Slices are real prerendered paths; the app reads
  `location.pathname` and writes with `history.replaceState`. A router would add
  a dependency to reimplement what the static files already provide.
- **No state manager.** The state is a country, a gender, a selection and a
  threshold. `useState` in `App.tsx` is enough, and prop-drilling keeps the
  data flow legible.
- **No CSS framework.** Plain CSS with custom properties for theming; each
  component has a sibling stylesheet. The whole site is 56 KB of CSS, linted by
  `stylelint` — `tsc` and `vite build` both parse a stylesheet with a dropped
  closing brace without complaint, so nothing else would catch one.
- **No data-fetching library.** Eleven `fetch` calls, one per published file
  kind, behind a memoising map.
- **No charting library.** The graph is bespoke SVG; a general library would be
  larger than the whole app.
- **No XML parser dependency.** VIS responses are flat, attribute-only elements; a general
  parser builds a multi-hundred-thousand-node tree for a 25 MB response and
  trips entity-expansion limits on a document this full of accented names.
  `vis.ts` scans attributes directly — correct for this shape and an order of
  magnitude cheaper. For the much smaller live scores batch, the browser's
  built-in DOMParser checks the envelope and list structure before accepting
  an update. A fault can arrive with HTTP 200. The page keeps its last good
  scores and marks them stale until a valid refresh. An active draw that is
  legitimately empty gets three more checks a minute apart, as does a failed
  rankings request after the last match. A finished empty draw stops immediately.
