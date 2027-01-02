# Beach Volleyball Partners · Visual audit and design proposal

**Keep the blue players, orange selection and warm neutrals.** Give the graph more room on phones and keep partner names readable when a player is selected. A visitor should be able to find Emanuel Rego, select him and see that he played 101 events with Ricardo Alex Costa Santos.

The screenshots and source links document the [audited build at 910cb9a](https://github.com/eduardopicado/beachvolleyballgraph/tree/910cb9a791fb4fbe7918119f80f61058a2538df0) and its committed FIVB data. The “after” views are proposals. The [recheck](#what-still-reproduces) covers selected findings on [5e6a45a](https://github.com/eduardopicado/beachvolleyballgraph/tree/5e6a45a069921fb945519e3b332b4d89faf50342). This branch changes only documentation.

[Before and after](#before-and-after) · [Graph](#graph-and-interaction) · [Color](#color-and-themes) · [Visual system](#visual-system) · [Screen review](#screen-by-screen-review) · [Implementation checklist](#implementation-order-and-acceptance-checks)

GitHub displays the comparisons below. For the interactive version, open [audit.html](audit.html) from a local checkout with its images in place. [focus.html](focus.html) also runs on its own. Both work offline.

## What still reproduces

A focused Chromium check on [5e6a45a](https://github.com/eduardopicado/beachvolleyballgraph/tree/5e6a45a069921fb945519e3b332b4d89faf50342) used the local production build with the committed archive. Start with the rows below. The later screen review describes the original snapshot unless a recheck is called out.

| Area | Recheck | Recommended action |
| --- | --- | --- |
| Phone overview | The SVG starts about 712 px down a 390 × 844 page. | Reduce the space above it. The mockup puts the graph at 389 px. |
| Player selection | Selecting Emanuel after the animation settled produced 14 intersecting pairs of label boxes at 390 px and 3 at 1440 px. | Prioritize selected and path names, then the most frequent partners. Retain every name in the list. |
| Filter help and tooltip | Filter help extended 51 px beyond a 390 px viewport and 117 px beyond a 320 px viewport. On desktop 91 of Iago’s 106 tooltip pixels were above the graph. | Try inline help on phones. Flip and clamp the graph tooltip. |
| Path text | Four endpoint elements failed contrast per theme. A temporary color override cleared those violations. | Separate the text and marker colors. Test both endpoint names and initials. |
| Saved theme | With a light system setting and a stored Dark preference, Records was dark. About and 404 were light. | Honor the same explicit choice on all three pages. Keep static content readable without JavaScript. |

**Regression checks.** With reduced motion, the first settled graph contained all 234 node centers at widths of 320, 390 and 1440 px after [layout warmup](https://github.com/eduardopicado/beachvolleyballgraph/pull/301) and [graph swap](https://github.com/eduardopicado/beachvolleyballgraph/pull/311) changes. At 390 px, all seven “Challenge” levels sampled from the 2026 tournament index fit on one line. Keep [the phone test](../../e2e/index-phone.spec.ts). Match details and bracket behavior have also changed since the captures. Reproduce those cases before making new changes.

**Reproduce the primary flow.** Build and preview using the [repository setup](../../README.md). Open Brazil men with all partnerships, wait for the layout to settle, and select Emanuel Rego. Check his most frequent partner against [the graph data](../../web/public/v1/graphs/BRA-M.json). From the card choose **Path to a player**, search for Bruno Schmidt, and check the endpoints with portraits unavailable. Repeat in both themes. Derive counts from the archive when writing tests.

## Before and after

### Phone overview

At **390 × 844**, the original filter panel takes 384 px and the graph starts 711 px down the page. Only 133 px of canvas fit on the first screen. At 390 × 664 the graph starts below the fold.

With country and draw on one row, evenly spaced thresholds and the update date below the graph, the mockup starts the graph at **389 px**. Its full 388 px height fits on the taller phone. Keep zoom and Fit all in reach, and let fields stack for long country names or larger text.

| Before · light | Proposed · light |
| --- | --- |
| [![Original phone overview in light mode](images/phone-overview-light-before.webp)](images/phone-overview-light-before.webp) | [![Proposed phone overview in light mode](images/phone-overview-light-after.webp)](images/phone-overview-light-after.webp) |

<details>
<summary>Dark mode · phone overview</summary>

| Before · dark | Proposed · dark |
| --- | --- |
| [![Original phone overview in dark mode](images/phone-overview-dark-before.webp)](images/phone-overview-dark-before.webp) | [![Proposed phone overview in dark mode](images/phone-overview-dark-after.webp)](images/phone-overview-dark-after.webp) |

</details>

### Phone with Emanuel selected

Frame the selected group, add a ring around Emanuel and label the partners that fit. Keep the full list in the card. The closer view puts distant players offscreen, so preserve manual zoom and offer Fit all.

<details>
<summary>Light mode · phone selection</summary>

| Before · light | Proposed · light |
| --- | --- |
| [![Original phone selection in light mode](images/phone-emanuel-light-before.webp)](images/phone-emanuel-light-before.webp) | [![Proposed phone selection in light mode](images/phone-emanuel-light-after.webp)](images/phone-emanuel-light-after.webp) |

</details>

<details>
<summary>Dark mode · phone selection</summary>

| Before · dark | Proposed · dark |
| --- | --- |
| [![Original phone selection in dark mode](images/phone-emanuel-dark-before.webp)](images/phone-emanuel-dark-before.webp) | [![Proposed phone selection in dark mode](images/phone-emanuel-dark-after.webp)](images/phone-emanuel-dark-after.webp) |

</details>

### Desktop overview

At **1440 × 900**, moving the counts and refresh date into the title row brings the graph from 337 px to **246 px** down the page. The proposal adds a clear active state, a legend with two line weights and a shortcut to the player table.

<details>
<summary>Light mode · desktop overview</summary>

| Before · light | Proposed · light |
| --- | --- |
| [![Original desktop overview in light mode](images/desktop-overview-light-before.webp)](images/desktop-overview-light-before.webp) | [![Proposed desktop overview in light mode](images/desktop-overview-light-after.webp)](images/desktop-overview-light-after.webp) |

</details>

<details>
<summary>Dark mode · desktop overview</summary>

| Before · dark | Proposed · dark |
| --- | --- |
| [![Original desktop overview in dark mode](images/desktop-overview-dark-before.webp)](images/desktop-overview-dark-before.webp) | [![Proposed desktop overview in dark mode](images/desktop-overview-dark-after.webp)](images/desktop-overview-dark-after.webp) |

</details>

### Desktop with Emanuel selected

Use the available width to frame the group. Align medal totals in labelled columns and let partner names sit above counts, finishes and years. This makes Ricardo’s full name visible.

<details>
<summary>Light mode · desktop selection</summary>

| Before · light | Proposed · light |
| --- | --- |
| [![Original desktop selection in light mode](images/desktop-emanuel-light-before.webp)](images/desktop-emanuel-light-before.webp) | [![Proposed desktop selection in light mode](images/desktop-emanuel-light-after.webp)](images/desktop-emanuel-light-after.webp) |

</details>

<details>
<summary>Dark mode · desktop selection</summary>

| Before · dark | Proposed · dark |
| --- | --- |
| [![Original desktop selection in dark mode](images/desktop-emanuel-dark-before.webp)](images/desktop-emanuel-dark-before.webp) | [![Proposed desktop selection in dark mode](images/desktop-emanuel-dark-after.webp)](images/desktop-emanuel-dark-after.webp) |

</details>

### Try the proposed player focus

Open [focus.html](focus.html) locally. Select a player on the graph or in the list, change the minimum shared events, then choose **Fit all**. The example shows the two most frequent partners for the selected player. The production card should keep the full list accessible.

## Graph and interaction

Circle size shows tournaments entered. Line thickness shows shared events. Keep both encodings, arrow key navigation and the sortable table.

### Earlier reduced-motion framing issue

On the audited build at 390 × 844 with reduced motion, 170 of 234 node centers on Brazil men remained outside the canvas after two seconds. Fit restored all 234. The normal animation settled with every center visible.

The original layout started at 900 × 620. It may have finished before receiving the measured size. **This did not recur on 5e6a45a.** Preserve the initial fit, the reader’s own pan and the [framing tests](../../e2e/framing.spec.ts).

[Initial size](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/PartnershipGraph.tsx#L94) · [Motion branch](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/PartnershipGraph.tsx#L292)

**Screenshots** &nbsp; [Reduced motion before Fit on the audited build](images/initial-framing.webp) · [Reduced motion after Fit on the audited build](images/after-fit.webp)

### 11 names compete for space

After selecting Emanuel Rego, the 11 foreground labels had 14 intersecting pairs of text boxes on the phone and 3 on the desktop. No label boxes intersected in either settled overview.

Selection bypasses the usual spacing checks. Reserve the selected name first, then fit path endpoints and partners by shared events. Try alternate positions, hide dim labels and recalculate after zoom. Keep all names in the list. Preserve manual framing and offer Fit all.

[Label visibility](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/PartnershipGraph.tsx#L598) · [Label placement](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/graph/layout.ts#L284)

### Two popovers lose their text

The threshold explanation ends at x = 441 on a 390 px screen and x = 437 on a 320 px screen. Focusing Iago near the top of the desktop graph placed 91 of the tooltip’s 106 px above the clip boundary.

Measure the whole popup, flip it below the dot near the top, and clamp both edges with an 8 px inset. On phones open filter help inline. Keep Escape, outside dismissal and a visible keyboard focus ring distinct from the selected player.

[Help bubble](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/Controls.css#L78) · [Graph tooltip](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/PartnershipGraph.tsx#L764)

**Screenshots** &nbsp; [Minimum events help on a phone](images/threshold-help.webp) · [Iago’s tooltip clipped at the top of the desktop graph](images/graph-tooltip.webp)

### Very small graphs and empty results

American Samoa men shows two players and one line, yet only one name appears after Fit. For an isolated pair, try one label above and one below, show “14 events together” on the connection and use a shorter canvas. In the empty Algeria 10+ view, replace the blank 320 px block and repeated zero counts with a padded message and “Show all partnerships”.

**Screenshots** &nbsp; [Two players on the American Samoa graph](images/two-players.webp) · [Algeria with a 10-event minimum](images/empty-filter.webp)

## Color and themes

Use separate colors for text and graph marks. The existing muted text on the page measures 5.20∶1 in light mode and 6.72∶1 in dark mode. White on the active blue fills measures 5.63∶1 and 4.97∶1. Keep those combinations.

| Role | Light | Dark |
| --- | --- | --- |
| Page | `#F9F9F7` | `#0D0D0D` |
| Card | `#FCFCFB` | `#1A1A19` |
| Text | `#0B0B0B` | `#FFFFFF` |
| Muted text | `#6B6964` | `#9A988F` |
| Player | `#2A78D6` | `#3987E5` |
| Selected mark | `#EB6834` | `#D95926` |
| Link | `#1A5DB4` | `#6AA7F0` |
| Active fill | `#1F66C1` | `#2A6FCA` |
| Proposed path text | `#B8441A` | `#F08A5D` |
| Proposed edge | `#87909B` | `#687481` |

### Path text contrast

The Emanuel → Alison → Bruno path uses the same orange for graph marks, small names and initials. Normal text needs **4.5∶1** for WCAG AA. Applying the existing live text shades temporarily cleared all four flagged elements in each theme in the axe-core contrast check.

| Surface | Light | Dark |
| --- | ---: | ---: |
| Current names | 3.11∶1 | 4.48∶1 |
| Proposed names | 5.27∶1 | 7.05∶1 |
| Current initials | 2.73∶1 | 3.74∶1 |
| Proposed initials | 4.63∶1 | 5.89∶1 |

Use `--selection-text` with **#B8441A** in light and **#F08A5D** in dark. Keep `--series-2` for orange marks. Pair the selected dot with a ring and name, and keep “Live” beside an active score. Add the path to [the contrast tests](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/e2e/contrast.spec.ts#L73).

**Screenshots** &nbsp; [Emanuel to Bruno in light mode](images/path-light.webp) · [Emanuel to Bruno in dark mode](images/path-dark.webp)

### Graph edges

At 55% stroke opacity, an isolated default edge composites to roughly 1.34∶1 on the light graph and 1.23∶1 on dark. The proposal tests opaque **#87909B** and **#687481** at 3.15∶1 and 3.65∶1. These are graphical contrast estimates, separate from the text test. Check the dense center for clutter before adopting them. Keep background edges subdued during selection, and leave table dividers alone.

### Theme continuity

With a light system preference, Records honored the saved Dark setting while About and 404 reverted to light and had no switch. Apply the stored setting before paint in the shared header. Fall back to the system and offer a named System / Light / Dark menu on every scripted page. Preserve no-script readability.

[Theme tokens](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/theme.css#L8) · [Stored choice](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/ThemeToggle.tsx#L10) · [Static header](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/lib/siteNav.ts#L46) · [Endpoint colors](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/PathPanel.css#L268) · [Edge styles](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/PartnershipGraph.css#L35)

## Visual system

### Type and spacing

Keep system UI, diacritics and tabular figures. Controls, stats and table headings lean on 11 px uppercase labels. On phones use sentence case at 12–13 px, rows at 14 px and editable fields at 16 px. Keep 22–24 px phone headings and 30–32 px desktop headings. Test 12 px graph labels with measured widths.

Use 4 px for label-to-value spacing, 8–12 px between related controls, 16 px phone gutters and 24 px between sections. Retain 8 px control and 10 px panel corners. Save shadows for overlays and the open inspector.

[Fields](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/Controls.css#L22) · [Stat labels](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/StatTiles.css#L24) · [Table headings](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/TableView.css#L30)

### Brand and iconography

The two-dot mark explains the graph. The court icons add sport context, with two orange players. Keep their size-specific drawings. Test one blue and one orange player on the larger court icon for a closer family resemblance, then check recognition at 16 and 32 px.

![Court favicon](../../web/public/favicon-32.png) &nbsp; <img src="../../web/public/apple-touch-icon.png" width="60" alt="Touch icon showing two players on court">

The system symbol renders as a tiny half-dot here, and the FIVB arrow looks like a missing glyph. Use consistent 18–20 px inline SVGs with rounded strokes for theme, help, close, zoom, navigation and external links. Keep accessible names, text labels and 44 px primary touch areas. Retain flags with readable country text.

[Wordmark](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/lib/siteNav.ts#L30) · [Favicon](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/public/favicon.svg)

### Controls and navigation

Keep the four visible destinations and underlined current page. Graph uses a nearly neutral raised selection, Records and Tournaments use blue in a pill, and Partners uses a tinted tab. A rectangular selection inside a rounded track also leaves mismatched corners.

Use one shared segmented control with filled blue, heavier selected text and matching inner corners. Keep chips for optional filters. Give keyboard focus a contrasting inset or offset ring that survives clipping. Label the three theme choices explicitly. Move “Re-tangle” into graph tools as “Re-run layout”, separate from “Fit all”.

[Graph switch](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/Controls.css#L125) · [Draw switch](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/Records.css#L34)

**Screenshots** &nbsp; [Graph controls on a tablet](images/tablet-graph.webp) · [Tournament filters on desktop](images/tournaments-desktop.webp) · [Records filters on desktop](images/records-desktop.webp)

## Screen-by-screen review

### Home, stats and Explore

Keep the graph above stats. At 1440 px, the Olympics and Worlds medals run across a tile while Tour podiums stack. Three of six Explore cards cut off the second partner’s name. Align Gold, Silver and Bronze in stable columns, and give each partner a line or both a short display name. Keep the full names accessible.

[Stat tiles](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/StatTiles.tsx) · [Explore cards](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/StartHere.css#L93)

**Screenshots** &nbsp; [Statistics and Explore on desktop](images/stats-desktop.webp) · [Statistics and Explore on a phone](images/stats-phone.webp)

### Search and discovery

The grouped results, initials and alias line already help identify people. A search for “ana” starts with Mateus Costa Rodrigues because “Manaus” matches. Emphasize the matching letters in the alias or name with weight and underline, keep country groups, and label global search clearly. Keep the active result visible above a phone keyboard.

[Result groups](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/Controls.tsx#L311)

**Screenshots** &nbsp; [Results for “ana”](images/player-search.webp)

### Motion and imagery

While the layout moves, the overview withholds names until the simulation settles. Show a few stable labels earlier, especially one chosen through search. Never take over a manual pan. Keep instant transitions for reduced motion and use brief fades for photos and panel changes.

Initials stay visible while a portrait loads. Preserve that space and keep enlargement exclusive to loaded photos. Check face crops, the full-size caption and the close button against both bright and dark photographs. Keep the optional tournament gallery disabled pending clearance.

[Portrait fallback](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/Avatar.tsx) · [Lightbox](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/PortraitLightbox.css) · [Optional gallery](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/TournamentPhotos.tsx)

**Screenshots** &nbsp; [Graph during layout](images/graph-motion.webp)

### Player and timeline

At 320 px the Tournaments and Partners labels touch. At 390 px Ricardo’s name truncates, and just three of Emanuel’s ten partner rows are fully visible with little sign of more. Lead with events, partners and seasons. Move biography details to a wrapping line, put podiums in a labelled grid and move dates and finishes below each name. On phones let the list grow or add “Show all 10”. Keep the initials fallback and the close control in reach.

Use the same inset for season, event and classification rows. Maintain the selected year as context while its events scroll, and restore focus and scroll position on return.

[Vitals](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/PlayerCard.css#L136) · [Partner list](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/PlayerCard.css#L280) · [Classification overlay](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/TournamentPanel.css)

**Screenshots** &nbsp; [Partner list at 390 px](images/partner-card.webp) · [Player details at 320 px](images/player-320.webp) · [2016 timeline](images/timeline.webp) · [Rio classification](images/classification.webp)

### All players

The 603 px table sits in a 348 px scroll area at 390 px. Seasons and Most frequent partner are easy to miss. Keep the sortable sticky header. Pin the name, shorten “Tournaments” to “Events”, fade the trailing edge while more columns remain, and show the same selected-player marker as the graph. Mark clickable names consistently and add a visible “View player table” shortcut beside the legend.

[Table layout](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/TableView.css) · [Keyboard behavior](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/TableView.tsx)

**Screenshots** &nbsp; [Player table on a phone](images/players-phone.webp) · [Player table on desktop](images/players-desktop.webp)

### Tournament index and entries

The original 390 px capture shows “Challenge” split across two lines. [PR #306](https://github.com/eduardopicado/beachvolleyballgraph/pull/306) fixed that. Preserve the unbroken level. The country name is hidden and its remaining flag is aria-hidden. Keep dates aligned on the left. Put the level and a short country label below a blue tournament link, with the full country available to assistive technology. Keep sortable entry headings, expanded route badges and an explicit external-link icon on offsite entrants.

[Phone columns](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/TournamentIndex.css#L265) · [Country cell](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/TournamentIndex.tsx#L258) · [Offsite entrants](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/TournamentPage.tsx#L216)

**Screenshots** &nbsp; [Tournament index on a phone on the audited build](images/tournaments-phone.webp) · [Hamburg entries](images/entries.webp)

### Results, pools and knockout

The shared-rank groups, aligned scores and bold winners work. Preserve the desktop bracket and the phone match list. Phone tabs clip part of “Qualification” with a hidden scrollbar. Reuse the bracket’s edge fade, bring the chosen tab fully into view, and add a round jump for long lists. Keep the status word beside the orange dot and include the venue time where it differs.

[Match tabs](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/LiveMatches.css#L42) · [Scroll cue](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/KnockoutBracket.css#L34)

**Screenshots** &nbsp; [Itapema bracket on desktop](images/knockout-desktop.webp) · [Itapema knockout on a phone](images/knockout-phone.webp) · [Itapema pools](images/pools.webp) · [Paris results](images/paris.webp)

### Records

The bold leader, equals sign for ties and aligned totals scan well. In “Most events as a pair” the second name often disappears. Allow two lines for pairs. At 320 px the 300 px track uses the full right gutter of its 280 px container. Use `minmax(min(100%, 300px), 1fr)`. Add category links above the 6,172 px phone page.

[Board grid](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/Records.css#L70)

**Screenshots** &nbsp; [Records at 320 px](images/records-320.webp)

### About, 404 and feedback

About calls pending bars “lighter”, but reduced opacity makes them darker on dark surfaces. Use a patterned cap and a legend labelled “No result published”. Keep the 404 recovery links and make their destinations more prominent than the totals. On a slow first visit, give the space under the header a short loading status before the four-second fallback. Keep retry beside the failed content, with less top margin on phones.

[Season bars](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/StaticPage.css#L221) · [Fallback](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/theme.css#L181) · [Retry](https://github.com/eduardopicado/beachvolleyballgraph/blob/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src/components/CouldNotLoad.css)

**Screenshots** &nbsp; [About with a dark system preference](images/about.webp) · [Missing page](images/404.webp) · [Failed graph load](images/load-error.webp)

## Implementation order and acceptance checks

Start with one change at a time. For a regression, reproduce it on the target revision and verify that the test fails before changing the code. Keep data refreshes separate. The [original source links](https://github.com/eduardopicado/beachvolleyballgraph/tree/910cb9a791fb4fbe7918119f80f61058a2538df0/web/src) below the findings point to the audited revision.

| Work | Current starting points | Related tests |
| --- | --- | --- |
| Help and graph placement | [Controls](../../web/src/components/Controls.css), [graph](../../web/src/components/PartnershipGraph.tsx), [labels](../../web/src/graph/layout.ts) | [Framing](../../e2e/framing.spec.ts), [keyboard](../../e2e/graph-keyboard.spec.ts), [pointer](../../e2e/pointer.spec.ts) |
| Path colors and shared theme | [Tokens](../../web/src/theme.css), [path](../../web/src/components/PathPanel.css), [switch](../../web/src/components/ThemeToggle.tsx), [header](../../web/src/lib/siteNav.ts), [static pages](../../ingest/prerender.ts) | [Contrast](../../e2e/contrast.spec.ts), [first frame](../../e2e/first-frame.spec.ts) |
| Phone layout and player card | [App](../../web/src/App.css), [player](../../web/src/components/PlayerCard.css), [table](../../web/src/components/TableView.css) | [Touch targets](../../e2e/tap-targets.spec.ts), [pair wrapping](../../e2e/pair-wrap.spec.ts) |

- [ ] **1. Readability** — Keep filter help and tooltips inside the screen. Apply the proposed path colors. At 320, 390 and 1440 px, test both motion settings. The initial unselected graph should keep every node center visible. Path names and initials must reach 4.5∶1 on their actual backgrounds in both themes.

- [ ] **2. Core flow** — Trial the compact controls, selection labels and shorter phone graph. Compare stronger edges with the original on dense and sparse graphs. At 390 × 664 aim for at least 240 px of canvas before scrolling. No foreground name collisions in the Emanuel example. Keep every partner reachable, preserve 44 px primary touch targets, and test long country names, keyboard navigation and 200% zoom.

- [ ] **3. Shared UI** — Unify segmented controls, theme persistence, SVG actions, medal layout and type sizes. Reuse the components across pages and prerendered copies. Choose Dark on a light system, then visit Records, About and 404 without a theme change. Repeat in reverse. Verify no clipped focus rings, colliding labels or missing icons in Chromium, Safari and Firefox.

- [ ] **4. Detail** — Improve name wrapping, table scroll cues, records shortcuts, match navigation and loading or empty states. Look up both members of a record pair, compare seasons across players, and move to the final round on a narrow phone. Test the two-player graph, an empty threshold, unavailable photos and failed data.

### Test with readers

Give people the same task in each version. Ask them to find Emanuel Rego, name his most frequent partner and report their shared event count. Then ask them to find the path to Bruno Oscar Schmidt. Record first useful tap, wrong selections and completion time. These proposals are design hypotheses until tested with readers.

## Review scope

Chromium 156 on Linux. CSS viewports of 320 × 640, 390 × 664, 390 × 844, 768 × 1024, 1366 × 657 and 1440 × 900, plus a 1280 × 840 bracket. Small screens used touch emulation. The review sampled both themes and motion settings. Measurements vary with fonts and device.

The baseline comparisons show the settled animated layout. The mockups use temporary browser styles and illustrative label positions. Focused views show the graph and inspector together after scrolling. The desktop stat tiles and some utility controls retain their current styling. The embedded images are compressed for viewing.

Measured SVG text rectangles exclude dimmed labels. Contrast spot checks used axe-core on the path, player card, tournament index, knockout and simulated live view. Match screens use repository recordings, and the load error was induced locally. External portraits were blocked, so captures show initials. Portrait lightbox styling and the disabled tournament photo feature were reviewed in source only. This is a visual review, with no physical-device or user testing and no full accessibility certification.
