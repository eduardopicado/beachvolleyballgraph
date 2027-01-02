# Implementation guide

What each module does, how to make a common change, and the conventions that
hold. Read [architecture.md](architecture.md) first for the shape;
[data-model.md](data-model.md) for the contract.

---

## Layout

```
shared/          imported by both halves, imports from neither
  schema.ts      THE CONTRACT
  slug.ts        URL slugs, fold.ts accent folding, site.ts site identity
ingest/          build-time: fetch, normalise, publish, prerender
web/src/         the app
  lib/           pure helpers, each with a sibling .test.ts
  components/    React components, each with a sibling .css
  graph/         force layout (no React)
e2e/             Playwright tests against the built site
.github/         CI and deploy workflows, four composite actions, Dependabot
docs/            these documents
```

## The ingest

Run with `npm run ingest`. Roughly 15 seconds end to end.

```mermaid
flowchart TD
  V["vis.ts<br/>3 bulk lists + federation list,<br/>attribute scanner"] --> N

  subgraph N["normalise — build.ts"]
    NT["normaliseTournaments()<br/>tier filter, cancellations, dates, code"]
    NP["normalisePlayers()<br/>gender, federation, height/weight units"]
  end

  N --> AG["aggregatePartnerships()<br/>entries → weighted edges<br/>+ per-player result rows"]
  AG --> SL["sliceByCountryAndGender()<br/>264 slices, per-season tallies"]
  AG --> AW["awayPartnersByPlayer()<br/>the pairs slicing drops"]
  AG --> MD["aggregateMedals()<br/>aggregateTourPodiums()"]
  AG --> RS["records.ts, series.ts<br/>extremes, recurring events"]
  WD["aliases.ts<br/>Wikidata: former names"] --> W
  SL --> W["main.ts<br/>write to v1.tmp/ → checks → atomic swap"]
  AW --> W
  MD --> W
  RS --> W
  W -.-> TM["teammates.ts<br/>300-player sample vs<br/>FIVB's teammate lists"]
```

| File | Responsibility |
|---|---|
| `vis.ts` | The only thing that talks to FIVB. POST, retry with backoff, and a hand-rolled attribute scanner instead of an XML parser. Also the unit converters — VIS stores height in ten-thousandths of a metre. |
| `tiers.ts` | What counts as "FIVB international". One allowlist table; everything excluded is listed with a reason. |
| `countries.ts` | Federation code → display name, via `Intl.DisplayNames` rather than a table that would rot. |
| `build.ts` | All the pure logic. No network, no filesystem — which is why the awkward parts are unit-testable. |
| `regression.ts` | Refuses to publish a rebuild that looks like a broken fetch. |
| `olympics.ts`, `worlds.ts` | Season → host for the two championships FIVB names inconsistently. Anything unmapped keeps FIVB's own name. |
| `federations.ts` | Which federation a partnership represented at each event, since a player's federation in VIS is today's. |
| `records.ts` | `records.json`: the archive's extremes per category and gender, and the height rows withheld until confirmed outside FIVB (`CONFIRMED_HEIGHTS`). |
| `series.ts` | Which tournaments are the same recurring event, for each tournament page's other editions. |
| `aliases.ts` | Former names from Wikidata, joined by FIVB player id, for search only. |
| `teammates.ts` | The one independent check: a 300-player sample against FIVB's own teammate lists, in three requests. A partnership we publish that FIVB does not list stops the publish. |
| `main.ts` | Orchestration and I/O: fetch, call `build.ts`, write and check the staging tree. |
| `publish.ts` | Restore interrupted swaps, read the regression baseline and publish the checked tree. |
| `photos.ts` | Build step, off unless `TOURNAMENT_PHOTOS=1`: FIVB's event photographs for the tournament pages. |
| `prerender.ts` | Post-build: a page per slice and per tournament, the tournament index, records and home (1,893 on 8 November 2026), the standalone `/about/` and `404.html`, sitemap, robots, llms.txt. |
| `announce.ts` | Run by the deploy workflow after a refresh: the tournaments it added, as a comment for the `new-tournaments` issue. |

**Publishing uses two renames.** After checking `v1.tmp/`, the ingest moves
`v1/` to `v1.old/` and then `v1.tmp/` to `v1/`. If the second rename fails it
tries to restore the previous tree. If that fails too, the error names the
backup. Keep it in place. The next run restores it before reading the previous
manifest, just as it does after an interruption between renames.

Only a missing tree with no backup starts without a regression baseline.
If an existing manifest is missing, unreadable or malformed, restore the
last known good tree from version control before retrying.

## Shared by both halves

`shared/` is the only code the ingest and the app both import, and it imports
nothing from either, so neither side can change what the other does by
touching a helper. The ESLint block for it grants no globals: a `window` or a
`process` reaching in fails the lint before it fails one of the runtimes.

| File | Responsibility |
|---|---|
| `shared/schema.ts` | **The contract.** Every published shape, and the helpers that read the tuples. |
| `shared/slug.ts` | `/brazil-men/` ↔ slice, and tournament paths, so a link can never point at a page the other side would not produce. |
| `shared/fold.ts` | Accent folding. The ingest builds the search index and matches aliases with it; the app searches with it. A name folded one way and looked up another finds nobody. |
| `shared/site.ts` | Site name, origin and contact address: the footer on every page and the `User-Agent` on every VIS request. |

## The app

`main.tsx` reads the address and imports one page component: `App.tsx` for the
graph, or `TournamentRoute`, `TournamentIndexRoute` or `RecordsRoute`. Each is
its own chunk. `App.tsx` owns the graph page's state — country, gender,
selection, threshold — and passes it down. There is no store and no router
library.

The prerenderer includes the tournament's own series in its page facts.
This keeps the edition list on the first frame without making interaction
wait for the series index or another file. Older pages and the dev server
load editions in the background after the field mounts.

| File | Responsibility |
|---|---|
| `lib/request.ts` | Each data or score request has ten seconds to receive headers and read the body. Timing out one attempt leaves the live poll free to retry. |
| `lib/api.ts` | Eleven fetches, one per published file kind, behind a memoising map. A failed fetch is not cached, or a blip would be permanent. |
| `lib/load.ts` | `useLoad`: one fetch for one key, as loading, ready, or failed with a `retry`. The lazy hooks below and the pages' own loads are all this. |
| `lib/search.ts` | Match and rank. Prefix-before-substring, on-screen-before-elsewhere. |
| `lib/timeline.ts` | Regroup a player's partnerships by season. |
| `lib/results.ts` | Turn published result rows into one season's events. |
| `lib/useResults.ts` | The lazy fetch behind season expansion. |
| `lib/format.ts` | Display helpers: dates, medals, ordinals, flags, finishes. |
| `lib/tournamentMeta.ts` | `readTournament`: the one reader of the `TournamentMeta` tuple's several lengths. |
| `lib/tournamentIndex.ts` | `buildIndex`: which tournaments get a page and what each is called. The prerenderer and `announce.ts` call it too, so a link and a page cannot disagree. |
| `lib/path.ts` | The shortest chain of partnerships between two players in one slice. |
| `lib/records.ts`, `lib/classification.ts` | The records boards and a tournament's field, shaped for display. |
| `lib/useClassification.ts`, `lib/useEntries.ts`, `lib/useResults.ts` | Lazy fetches, each made only once a reader opens what it loads. |
| `lib/pageBody.ts` | `bodyOf`: which one of eight screens a tournament page draws under its header, from its own file and what VIS has said. |
| `lib/livePoll.ts` | When `useLive` asks VIS: asking, waiting a minute, paused while nobody looks, or done. `keepAsking` is the one rule for whether anything is left to ask. |
| `lib/matchStats.ts`, `lib/useMatchStats.ts` | What each player did in a match, from VIS, and when it is asked for: once the matches are in, and as each one ends. `statsOf` decides whether a card opens to them. |
| `lib/progressive.ts` | A picture opened large: the small copy painted at once, the large one faded over it, either able to fail. The portrait and the photograph viewers both read it. |
| `components/CouldNotLoad.tsx` | What a failed load says, with "Try again" beside it. |
| `graph/layout.ts` | d3-force configuration. Many small components, so the centring forces stop the long tail drifting off-canvas. |
| `components/PartnershipGraph.tsx` | SVG, refs, and the tick loop. The one place that opts out of React re-rendering. |
| `components/PlayerCard.tsx` | The detail panel: vitals, partners, timeline, season expansion, foreign partners. |

## Conventions

**Comments carry the reasoning.** This codebase is heavily commented on purpose:
most non-obvious lines encode a decision with a measurement behind it. A
comment saying *what* the code does is noise; one saying *why it is not the
obvious alternative* is the point. When you change the code, change the comment
— a stale one is worse than none.

**Numbers in comments are measured**, not estimated. "89% of played rows", "156
published players have a foreign partner", "49 of them have none at home". If
you cannot measure it, say that instead.

Two kinds of number live in these docs and they age differently. One describes
**the artifact as it stands** — file sizes, row counts, how many tests there
are — and has to be true today; those are the ones that go stale on a daily
refresh, and the fix is to re-measure. The other records **what an
investigation found** — "38% of shared seasons changed order", "89% of played
rows share a rank" — and is a dated observation that stays as written, unless
re-measuring shows the finding itself no longer holds. Say which you mean when
the population is the sort that grows.

Let the test runners report suite sizes. The useful information here is which
behaviour a suite exercises and how to run it.

**Tuples where volume justifies them.** `SeasonTally`, `ResultEntry`,
`TournamentMeta` and `SearchEntry` are positional arrays, with named tuple
labels so TypeScript still documents them. Everything else is an object.

**Terse keys only on edges**, where they buy ~30%.

**Omit rather than zero.** `olympics`, `tour`, `away` are absent for players
who have none, which is most of them.

## Testing

For [local setup and browser installation](../README.md#running-it), use
Node.js 24 and `npm ci`. Run `npm run build` again after changing code or data
before starting `npm run test:e2e`. Both commands need the same `BASE_PATH`
and `SITE_URL`. The browser suite exercises the last build on disk.

**Unit tests (`npm test`).** Vitest, sibling `.test.ts` files. Everything
in `build.ts` and `web/src/lib/` is pure, so this is where the logic lives.
Fixtures include real, awkward rows: the 1997 World Championships with two
bronzes, the Olympic qualifier with two winners.

Logic that starts life inside a component gets **lifted into `lib/` to be
tested**, not tested through the DOM: `filter.ts` (the strength threshold) and
`table.ts` (the sort comparator) were both `useMemo` bodies first. The
component keeps the state and the markup; the rule it applies becomes a pure
function with a name.

**Browser tests (`npm run test:e2e`).** Build first with `npm run build`.
Playwright runs against `vite preview` of the real `dist/`. Archive tests
use `publishedFields()` in `e2e/fixtures.ts` to find tournament pages and
print the reasons for conditional skips in CI. The fixed tournament cases
supply their own page facts, clock, entry lists and recorded VIS response in
the browser. They still exercise the production JS and CSS even in a season
with no current entry lists. No sample pages are written to the site.

| | |
|---|---|
| `smoke.spec.ts` | does the page render, and does it agree with its data |
| `routing.spec.ts` | deep links, the address bar, the canonical tag |
| `layout.spec.ts` | five viewports; no overflow, no collapsed list |
| `keyboard.spec.ts` | focus contract and the search combobox |
| `graph-keyboard.spec.ts` | the graph as one tab stop, arrow keys between players, the skip link |
| `table.spec.ts` | sorting: order, `aria-sort`, and the arrow agreeing |
| `filter.spec.ts` | the min-events threshold, across every panel it changes |
| `pointer.spec.ts` | a tap near a node opens it, at the zoom a real slice picks |
| `classification.spec.ts` | a tournament's field agrees with the timeline that opened it |
| `entry-links.spec.ts` | each entrant links where the entries file says, here or to FIVB |
| `tournament-states.spec.ts` | fixed ranked, unranked, withdrawn, live and empty entry states |
| `withdrawn.spec.ts` | the withdrawn block at phone width: each reason on its own team's row |
| `portrait.spec.ts` | the card's portrait in its three states: shown, missing, not yet loaded |
| `prefetch.spec.ts` | hover warms the portrait the card then asks for, once per player |
| `framing.spec.ts` | after a relayout, the graph ends centred on the selected player |
| `away-threshold.spec.ts` | following a partner into another country lands on their card, whatever the filter |
| `seasons.spec.ts` | no page claims a season nobody has played |
| `flags.spec.ts` | flags on Windows, where the system draws two letters instead |
| `start-here.spec.ts` | the home page's "start here" strip against the manifest |
| `index-badge.spec.ts` | what the tournament index says about an event with no result yet |
| `tournament-facts.spec.ts` | a tournament page reads its facts from its own HTML, and falls back to fetching |
| `tournament-photos.spec.ts` | photographs absent from a build without the switch, working in one with it |
| `records.spec.ts` | the records page against `records.json` |
| `route-split.spec.ts` | each page type downloads its own code, preloaded before the entry asks |
| `about.spec.ts`, `not-found.spec.ts` | the standalone pages: their figures, chart, legend and ways back |
| `no-missing-files.spec.ts` | a tournament page asks only for the data files its event has |

The rule that makes these worth having: **every assertion is cross-checked
against the JSON the page was built from**, never against a number typed into
the test. They stay true as the daily refresh changes the data, and fail
exactly when the page and its data disagree.

Habits worth copying:

- **Find the subject by scanning, not by name.** `strandedPlayer()`,
  `accentedPlayerElsewhere()` and `singleGenderCountry()` search the published
  files for a player or country matching the *shape* the feature is about.
  Hard-coding a name turns a regression test into a test that fails the week
  FIVB updates a federation.
- **Guard the guard.** Assert the fixture is non-trivial before asserting on it
  — otherwise a test passes vacuously when the data it needs disappears.
- **Don't compute the expectation with the code under test.** `table.spec.ts`
  writes its own comparator rather than importing `sortRows`. Sharing it would
  make the test agree with any comparator, including a broken one — verified by
  breaking the real one and watching the test still pass.
- **Verify a regression test by breaking the code.** Every test here was run
  against a deliberately mutated build first — the orphan-drop removed from
  `filterByStrength`, the sort direction inverted, `og:url` left unset, the
  gender fallback deleted — and kept only if it failed. A test that has never
  failed is a test that has never been checked.

**A JS-error guard is automatic.** Any uncaught exception or `console.error`
fails the test at teardown. Most ways a page can break show up as a thrown
error long before a missing element anyone thought to assert on.

*Deliberately not covered:* wheel and pinch gestures. Verifiable by hand but
measurably flaky under CDP — a check that blocks deploys and cries wolf is
worse than no check.

**Coverage (`npm run coverage`).** Both suites count the lines they run, and
`tools/coverage.ts` adds the two together. Each alone misleads: the unit tests
hardly touch a screen, and the browser never runs the ingest. The browser tests
are counted by Chrome itself, so they still run the files that ship.

A pull request is held against `main`. It fails when **the percentage drops and
there are more untested lines**, both at once. Deleting well-tested code lowers
the percentage and leaves nothing worse off, and a large tested feature can
bring a few untested lines and still raise it. A change to the data alone never
fails, and nor do five untouched lines or fewer that stopped being run: timing
decides a few in the graph's drawing loop. The run's summary page names the lines to look at: new ones no test
runs, and old ones a test used to run.

`main`'s count is a file called `coverage-main`, attached to every build that
publishes and kept for 90 days. It is not in the repository, where every pull
request would change it and conflict with the next. Each run on a pull request
also leaves `untested.txt`, every line no test reaches, for a week.

A covered line is one that ran. Whether a test would notice it breaking is a
different question, and breaking it is still how to find out.

## Recipes

### Add a field to the published data

1. `shared/schema.ts` — add it, **appending** if it is a tuple.
2. `ingest/build.ts` — compute it in a pure function.
3. `ingest/main.ts` — write it.
4. The reader in `web/src/`.
5. `README.md`'s contract section and the `llms.txt` block in `prerender.ts`.
6. A test that reads it back from the published file.
7. `npm run ingest` and commit the regenerated tree in its **own commit**, so
   the data churn is reviewable apart from the logic.

### Add a view to the player card

The card is already dense and height-constrained. Before adding, read the
`.partners` and `.partners ul` comments in `PlayerCard.css` — the card is
capped at the graph's height, and the flex minimums there are load-bearing.
Two bugs have come from getting them wrong: a list rendering as literally
nothing at 1280×720, and rows painting straight through the profile link.

If the view needs data not already loaded, follow the `useResults` pattern:
fetch on first interaction (`useLoad`), render fine without it, and on failure
draw `CouldNotLoad` with the load's `retry` rather than a sentence that ends
there.

### Change what counts as a tournament

`ingest/tiers.ts`, one table. Add a test pinning the new behaviour, then run the
ingest and expect the regression check to stop you — a deliberate exclusion
change *should* trip it. Re-run with `ALLOW_DATA_REGRESSION` and note the drop
in the commit message.

### Debug a missing player or result

In order:

1. Is the tournament in the qualifying set? (`tiers.ts` — check `Type` and
   `OrganizerType`.)
2. Does the team row have a real `Rank`? Blank or `0` means "never played" and
   is excluded by design. If the event just finished, this is quirks §17 and
   resolves itself — the ingest's `awaiting` line names it.
3. Are both players in the same slice? If not the edge is dropped by design and
   the pair should appear under *Other federations*.
4. Is the player's federation what you expect? It is a *current* snapshot.

## Gotchas

- **Always pass `Fields` to VIS.** Some requests return a silently empty element
  without it — which reads exactly like "no data" and has already produced one
  wrong conclusion.
- **`Number('')` is `0`**, which is why a blank `Rank` correctly falls into the
  never-played branch. Convenient, and worth knowing before you "fix" it.
- **Negative ranks mean different things in different entities.** In
  `BeachTeam.Rank` a negative is a qualification or quota exit. In
  `BeachTournamentRanking` it marks a *shared* placement. Swapping sources
  without translating would read every shared 5th place as an elimination.
- **`web/public/v1/` is generated.** Never hand-edit. If a run touches only
  `manifest.json`'s timestamp, revert it — code-only PRs should not carry data
  churn.
- **A rebase that resolves `manifest.json` by hand leaves the tree
  inconsistent** — half from one fetch, half from another. Re-run the ingest
  after, so the manifest's freshness marker matches the slices it describes.
