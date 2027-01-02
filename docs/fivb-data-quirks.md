# FIVB VIS data quirks

Things about the upstream data that are surprising, that cost real debugging
time, or that a future change could easily get wrong again.

This is not a complaint list. VIS is a free, generous service and most of what
follows is the ordinary shape of a database that has recorded a sport since
1987 through several format changes. The point is that none of it is
documented in a way that would have saved us the discovery, so it is written
down here instead of being rediscovered.

Each entry says what the quirk is, how it showed up, and where the pipeline
deals with it. Counts are from the archive as of **2026-08-09** unless a
section says otherwise; they drift, and a section re-measured since then names
its own date. What is being asserted is the *finding* — that a field is empty
on every row, that 89% of ranks are shared — so a re-measurement is worth doing
when it might overturn one, not to keep an absolute count current.

---

## 1. `Type` 15 is National Tour, not "1-star"

**What.** VIS `BeachTournament.Type` 15 is named `NationalTour` in
[FIVB's own schema](https://www.fivb.org/VisSDK/VisWebService/BeachTournamentType.html).
The real 1-star is `Type` 42. We had 15 mapped to `world-tour`.

**How it showed up.** Australia had implausibly close to Brazil's player
count. A mate's profile showed one tournament he'd never played
internationally — it was a domestic NT event.

**The nastier half.** `OrganizerType` is *not* a reliable way to filter these
out. Plenty of confirmed domestic tour stops carry `OrganizerType` 1 (FIVB) —
Australia, Argentina, Poland, New Zealand, Cameroon, Mauritius, Egypt, Kenya,
Estonia, Guinea and more, all checked directly against VIS. Filtering on the
organizer alone leaves them in.

**Handled in.** `ingest/tiers.ts` — 15 is absent from `TIER_BY_TYPE`, with a
regression test in `tiers.test.ts` asserting it stays excluded *regardless* of
what `OrganizerType` claims.

---

## 2. Three different competitions look Olympic

`Type` 5 is the Olympic Games. `Type` 43 is the **Youth** Olympic Games and
`Type` 49 is the Olympic **Qualification** Tournament. All three carried the
`olympics` tier until it was noticed that they are not the same kind of event
at all.

They also behave differently in the data:

| Event | Team rows | With a real rank |
|---|---:|---:|
| `MYOG2014` / `WYOG2014` | 36 / 36 | **0 / 0** |
| `MYOG2026` / `WYOG2026` | 0 / 0 | 0 / 0 |
| `MOQT2019` / `WOQT2019` | 19 / 18 | 16 / 16 |

The Youth Games contribute nothing: VIS holds the 2014 entry lists with no
results attached, so §3's never-played rule drops all 72 rows, and the 2026
edition has no entries yet. The qualifier contributes normally — but its
`Rank` does not mean what `Rank` means anywhere else. **Several teams win it.**
The 2019 edition (China, September) has two teams at Rank 1 and two more at
Rank 3 in *each* draw, because the event awards Games berths rather than
crowning a champion:

```
Men    rank 1  ITA Nicolai/Lupo       rank 1  LAT Plavins/Tocs
Women  rank 1  ESP Liliana/Elsa       rank 1  LAT Graudina/Samoilova
```

**Handled in.** `ingest/tiers.ts` — the tier is the Games alone; 43 and 49 are
excluded, with a test pinning all three. Removing them cost no player and no
partnership: the 16 qualifier pairs all competed elsewhere, so only six
tournaments left the count.

Separately, `medalTournaments()` in `ingest/build.ts` reads `Type` off the raw
rows rather than deferring to `tierFor`, so a future addition to the tier
cannot quietly start minting medals. That guard mattered while the qualifier
was still in the tier, and is worth keeping now that it is not.

**The general lesson**, which §5 repeats from a different direction: a rank in
this data is not guaranteed unique within a tournament, and the reasons vary —
a missing bronze-medal match in 1997, multiple qualifiers in 2019.

---

## 3. `Rank` 0 means "registered but never played"

**What.** FIVB's field description for `BeachTeam.Rank` is literally *"team
has not played the tournament"* for 0. A blank `Rank` is the same case, and
`Number('')` is conveniently also `0`.

**Why it matters.** VIS keeps a team's registration row after it has been
superseded. A pair registers, one side pulls out before the event and
re-registers with someone else, and the original row is never deleted. Two
rows, two partners, one real appearance — inflating the departed partner's
edge and the dataset totals.

**Scale.** Excluding these dropped the published dataset by ~16% of players
and ~21% of partnerships in one go. That is not a bug in the exclusion: of
2,284 players who disappear entirely, a random sample showed *every* one had
zero rows with a real rank anywhere in their history — their whole FIVB
footprint was registrations that never became matches.

**Do not filter on `Status` instead.** It false-positives both ways.
`Status: Registered` rows still turn up with `Rank: 0`, and a genuine
in-competition retirement doesn't get marked `Withdrawn` at all if it happens
late enough to have earned a placement — a player hurt *during* a
bronze-medal match at a World Championships carries a normal `Status: 0` and a
real `Rank: 4`, because reaching that match locked the placement in. `Rank` is
what separates "never competed" from "competed and has a result".

**Negative ranks are real participation.** `<= -25` is elimination in
qualification, `-2` is elimination via a confederation/federation quota. Both
are kept.

**Handled in.** `ingest/build.ts`, the `didNotPlay` reject in
`aggregatePartnerships`.

---

## 4. Future tournaments are already in the archive, with entry lists

**What.** The tournament list includes events that have not happened. As of
2026-08-09 there are 23 qualifying tournaments whose main draw starts in the
future — 21 in season 2026, 2 in season 2027 — carrying **989 team rows**
between them. FIVB publishes entry lists ahead of the event.

**Why it is not a problem.** Every one of those 989 rows has `Rank` 0, so the
rule in §3 excludes them. Verified: zero rows from a future tournament survive
the filter, and zero season-2027 tournaments contribute a single appearance.
The rule written for withdrawn registrations turns out to cover
"hasn't been played yet" for the same underlying reason — no result, no rank.

**How safe is relying on `Rank` alone?** Safer than it first looks. The
pipeline does fetch `StartDateMainDraw`, but only to order events within a
season on the player card — nothing compares it to today, so `Rank` is still
the *only* thing separating a scheduled event from a played one. Which invites
the worry that a pre-event seeding value could leak into it. It can't: FIVB keeps seeding and
entry ordering in entirely separate fields, and
[documents `Rank` as "Rank in the tournament"](https://www.fivb.org/VisSDK/VisWebService/BeachTeam.html),
a result. The pre-event fields are:

| Field | What it holds |
|---|---|
| `MainDrawSeed1` / `MainDrawSeed2` | seed index for main-draw entry position |
| `EntryPoints1` / `EntryPoints2` | points used to decide who enters directly |
| `PositionInEntry`, `PositionInMainDraw`, `PositionInQualification`, `PositionInDispatch` | entry ordering |

None of them is `Rank`, and none is read by this pipeline. A registered team
for an unplayed event can carry a seed and entry points and still have
`Rank` 0 — which is exactly the state observed on all 989 rows above.

**Visible side effect.** `manifest.seasons.to` is computed over the qualifying
tournament set, not over tournaments that contributed data, so it reads 2027
while no 2027 match has been played. See §11.

---

## 5. A rank is not unique within a tournament

The 1997 World Championships (`MLAX1997`, `WLAX1997`) had no bronze-medal
match; both losing semi-finalists share `Rank` 3. Two teams, one rank, in both
the men's and women's events.

That is not a one-off historical oddity. The Olympic Qualification Tournament
does the same thing at the top of the table for a completely different reason
— it awards Games berths, so several teams "win" (see §2). Two independent
causes, same shape.

Any code that assumes one team per rank is wrong for both. The medal
aggregation credits both 1997 bronzes, and the test fixture in
`build.test.ts` includes them deliberately; the qualifier is kept out of the
medal set entirely.

---

## 6. A player's federation is a snapshot, with no history

`Player.FederationCode` is the player's *current* federation. There is no
record of who they represented at a given tournament — and VIS is not always
in step with reality.

**The worked example.** Chaim Schalk is a Canadian Olympian who played 55
events with Ben Saxton for Canada. VIS lists him as `USA`, and FIVB's own
public profile agrees — there is no Canadian profile for him. So on the
USA men's page his own tournament count is 115 while his partner edges sum to
48: four of his eight partners, including the biggest partnership of his
career, are tagged `CAN` and dropped by the same-federation rule.

This is accepted behaviour, not a bug to fix — but it is the reason
"tournaments" and the sum of partner entries can legitimately disagree on a
player card.

**The second worked example, which runs the other way.** Schalk shows a
partnership *dropped*. The inverse is a partnership **relabelled**: a pair who
were compatriots at the time, filed as cross-federation because one of them
moved afterwards.

Pedro Solberg and Tiago De J Santos played one event together in 2005. Both
were Brazilian then — `BeachTeam.FederationCode` says `BRA` for Tiago on every
entry from 2005 to 2010, and `BRA` for Solberg on all 24 of his, 2002 to 2026.
Tiago later moved to Qatar, and `Player.FederationCode` is a snapshot, so today
he is `QAT`. The consequence is that a Brazil–Brazil partnership is missing
from the Brazil men's graph and appears on Solberg's card under *Other
federations*, attributed to a country neither of them represented in 2005.

Note which way round the distortion goes, because the obvious guess is
backwards. A pair who **both** move stay correct: Jefferson Santos Pereira and
Tiago played nine events together in 2013–14, and `BeachTeam.FederationCode`
records `QAT` for both across exactly those seasons, so the Qatar men's graph
is right about them. What breaks is not the transfer — it is the transfer that
only **one** of them made.

There is a third thing in those same rows: Jefferson's entries run `BRA`
(2006–08), then `QAT` (2013–19), then `GER` (2018–19), while his player record
says `QAT`. The snapshot is not even reliably the *latest* federation.

**Worth knowing.** `BeachTeam` rows carry their own `FederationCode` — the
federation the pair actually represented at that tournament, which is where
every figure above came from. That field is the raw material for a proper fix,
and it fixes both directions at once: Schalk's dropped edges and Solberg's
relabelled one.

**Scale.** 157 players have at least one partner in another federation and 49
have no partner in their own, so for those 49 the *Other federations* block is
the whole career rather than a footnote — which is also why it is worth being
precise about what that heading means. It means "other federations **today**".

### 6a. Don't be fooled into thinking the team code is a snapshot too

`BeachTeam.FederationCode` agrees with player 1's *current* federation on
203,273 of 204,263 comparable rows — 99.5%. (§6a–6c count a full team dump
taken 2026-08-25, 206,325 rows, rather than the archive date at the top.)
That number reads like proof the
field is just today's value stamped backwards onto old entries, and it is not.
It is the base rate of never transferring. Of 7,138 players with five or more
rows as player 1, **58** carry more than one code at all:

| | players |
|---|---|
| one code for the whole career | 7,080 |
| clean chronological split (a transfer) | 27 |
| mixed or non-contiguous | 31 |

The 27 are unmistakable, and the seasons line up with real moves:

```
120495  BRA 2008-2014 → QAT 2016-2019      145124  BRA 2006-2008 → QAT 2013-2019
103670  FIN 2001-2017 → CYP 2021-2024      147368  RUS 2006-2013 → AZE 2014-2017
120577  UKR 2008-2013 → RUS 2018-2020
```

The 31 that don't split cleanly are mostly not transfers either. Federation
*renames* account for most of them — `GBR`↔`ENG`/`SCO`, `LIB`↔`LBN`,
`MLD`↔`MDA`, `CUR`↔`AHO` (§8 covers those) — plus `RUS`↔`ROC` for 2021, which
is historically correct rather than an error. Four are genuine round trips:
`AUS`→`DEN`→`AUS`, `AZE`→`BRA`→`AZE`, `BUL`→`NED`→`BUL`, `ESP`→`GER`→`ESP`.

**The trap.** A `BeachTeam` row also carries `Player1FederationCode` and
`Player2FederationCode`. Those *are* live joins to the player record, and they
are worth nothing as history: Tiago's 2005 entry says
`Player2FederationCode="QAT"` for a move he made in 2013. The team's own
`FederationCode` on that same row says `BRA`. Two fields on one row, one true
at the time and one true today — take the team's.

### 6b. VIS has no transfer record at all

There is no request type for one. Probed and rejected with
`BadParameter id="1002">Type`: `GetPlayerTransferList`, `GetTransferList`,
`GetBeachTransferList`, `GetPlayerHistoryList`, `GetPlayerFederationList`,
`GetPlayerNationalityList`, `GetPlayerCareerList`, `GetVolleyTransferList`,
`GetPlayerRegistrationList`, `GetLicenseList`, `GetBeachTeamPlayerList`,
`GetPlayerVersionList`. `GetFederationList`, `GetConfederationList`,
`GetBeachTeam` and `GetBeachRoundList` do exist.

The full player record (below) has no history field either — `PreviousNames`
tracks name changes, and nothing tracks federation changes. Reconstructing a
transfer from the team rows, as §6a does, is the only route there is.

**How to enumerate fields at all.** VIS silently ignores a `Fields` name it
doesn't recognise — asking for `ZzzNotAField` returns rows without it rather
than an error — so a bad field name teaches you nothing. The singular
`Get<Thing> No="…"` requests take no `Fields` and return every attribute, which
makes them the field list:

```
<Requests><Request Type="GetPlayer" No="102285"/></Requests>
<Requests><Request Type="GetBeachTeam" No="884126"/></Requests>
```

`GetPlayer` returns ~90 attributes. Beyond what the pipeline already uses:
`ConfederationCode`, `PreviousNames`, `PopularName`, `BeachYearBegin`,
`BirthPlace`, `BirthCountryCode`, `Languages`, `Sponsors`, `Handedness`,
`NoPerson`, `NoCev`. `GetBeachTeam` returns ~80, including `EarningsTeam`,
`EntryPoints`, `MainDrawSeed`, `TechnicalPoints` and the two player joins above.

### 6c. A "mixed-nationality pair" is usually a transfer we failed to detect

A team row carries one `FederationCode`. When the two players appear to belong
to different federations, the obvious reading is that FIVB filed the pair under
one of them. That reading is mostly wrong, and the number that seemed to
support it has now been measured three times, wrongly twice.

**Restrict to the events this pipeline actually publishes.** Counted over every
row VIS returns, mixed teams look common and *rising* — 1.22% overall, 2.3% by
2026. Almost all of that is `Type` 15 (National Tour, §1), which we exclude:
687 of the 700 mixed rows in 2025–26 are domestic. Over qualifying tournaments
only, mixed teams have all but disappeared:

| Seasons | Mixed share of qualifying entries |
|---|---|
| 1996–2003 | 0.67 – 1.30% |
| 2004–2015 | 0.04 – 0.52% |
| 2016–2026 | **0.00 – 0.10%** |

296 rows in the whole archive. 2016, 2018 and 2024 have **none at all**.

**What the survivors actually are.** Half the recent ones are one person:

```
2023 WBDI2023   Karen Noppen [NED] + Emmanuelie Ndayikengurukiye [BDI]
2025 WBDI2025   Karen Noppen [NED] + Gynette Kamwemwe [BDI]
2026 WBUJ2026   Karen Noppen [NED] + Gynette Kamwemwe [BDI]
```

Noppen moved BDI to NED. She was Burundian at all three events; her record says
Netherlands today. These are not mixed pairs — they are a transfer the
detection missed, wearing a mixed pair's clothes.

**Why the detection misses them, and will keep missing them.** A transfer is
inferred from a player's `FederationCode` varying across seasons on rows where
they are **player 1** — the only rows whose code is reliably theirs. But
**4,517 of 14,340 players (31.5%) never appear as player 1 at all**, so any
move they make is structurally invisible. Noppen is one of them.

**So how often does the team code follow player 1?** On qualifying events,
**207 of 296 (69.9%)**, with 89 (30.1%) following player 2. Two earlier figures
in this section were higher and both were artefacts:

- *99.6%* came from deriving each player's federation from their player-1 rows
  — a set that **contains the row being tested**, so the code vouched for
  itself and the answer was fixed in advance.
- *93.8%* fixed that but counted domestic events, where mixed entries are
  ordinary and behave differently.

A third shortcut is wrong the other way and worth naming: keeping only players
whose codes *never* vary excludes anyone who ever played a mixed pair, since
such a player picks up their partner's code. That reports mixed teams at
0.0–0.6% by construction.

**The worked example, and why it stays unresolved.** Giseli "Gisi" Gavio
Farinazzo (`102285`) is player 1 on all fifteen of her teams, every one
registered `BRA`, every partner otherwise `ITA`. So she stands alone on the
Brazil women's graph with five partners and no edges.

Her events are real: `WGST2002` Gstaad, `WKLA2003` Klagenfurt, `WBER2003`
Berlin, `WMRS1998` Marseille — `Type` 0 and 1, organiser FIVB. Not §1 domestic
events.

But we cannot say which of two things she is. Either she was Brazilian and
played the World Tour with Italians — one of roughly a dozen such entries in
2002 — or she was Italian-registered then and later became Brazilian, and every
one of her rows says `BRA` because of it. **No evidence available to us
separates the two**, because all fifteen of her rows are the rows in dispute:
there is no independent row of hers for the variation test to read. The same
blindness that hides Noppen hides Gisi, for a different reason.

**Do not report this upstream without resolving it first.** FIVB's records may
be entirely correct; the ambiguity is ours, and it comes from having no
federation history to check against (§6b).

### 6d. Rows agreeing with each other is not corroboration

§6a establishes that the team `FederationCode` is stored on the row rather than
joined live — it does not follow that the stored value is contemporaneous. Every
argument in §6a–6c leans on rows agreeing with one another, and it is worth
knowing what that agreement is made of.

`BeachTeam` will return a **`Version`** if you ask for it. It is a global
monotonic write counter, not a date: rows written in the same transaction share
a value, and a higher value means "written later than". So it cannot say *when*
a row was last touched, but it says exactly **which rows were written together**,
which turns out to be the more useful question.

Ask for it carefully. VIS **silently ignores field names it does not recognise**
and answers with the default set instead — `LastChangeDate`, `ModifiedDate` and
`Timestamp` all come back looking like successful responses containing no such
field. An unrecognised field is not an error, so a typo in a `Fields` list
degrades quietly rather than failing.

**What the counter shows.** Across 206,459 team rows there are 23,911 distinct
versions, and the large ones reach across the whole archive at once:

| version | rows | share | seasons it spans |
| --- | --- | --- | --- |
| 2362678 | 21,580 | 10.5% | 1996–2024 |
| 4293583 | 12,846 | 6.2% | 2002–2026 |
| 4190115 | 3,320 | 1.6% | 2004–2026 |
| 4248077 | 1,958 | 0.9% | 1999–2026 |

Of the 350 writes touching 100 rows or more, **303 rewrite rows a decade or
more apart in a single operation** — median span 14 seasons, longest 28. FIVB
does mass-rewrite its own past, and 4293583 sits near the top of the sequence,
so it is recent. Restricted to 1996–2005, **30.1% of rows carry a version above
the 2362678 floor**: they were written to after the bulk import that created
them.

**What this costs the arguments above.** Take the §6c worked example. All
fifteen of Gisi Gavio's rows carry version 2362678 exactly — none rewritten
since the import, which sounds reassuring until you notice that 2362678 *is*
the import. Fifteen rows saying `BRA` is not fifteen observations; it is one
write, copied fifteen times, and whatever those rows said before it is gone.
Generalised: of the 23,456 players ever listed first, **60.0% have their entire
player-1 record written in a single transaction**, and 4,740 of those have
several rows that all agree with each other.

So a rule that accepts a federation because several rows concur is, most of the
time, consulting one assertion several times. That is still worth doing — it
catches the case where the rows genuinely *disagree*, which is how the false
transfers in §6c were found — but it is a **consistency** check, not evidence
that the value is historically true. Nothing in VIS can supply the latter; only
a source outside it can.

---

## 6.5. `FirstName` and `LastName` are free text, not name parts

`Player.FirstName` and `Player.LastName` are typed by hand at 200-odd
federations over three decades, and it shows. Taking the site's 12,074
published players as the population:

| what | published | whole 130,988-row table |
|---|---:|---:|
| untrimmed whitespace | 205 | 6,500 (4.96%) |
| typed entirely in capitals | 64 | 5,737 have an ALL-CAPS `FirstName` |
| a quoted nickname inside the field | 547 | 982 |
| a double space | 36 | 476 |
| empty `FirstName` | 0 | 8 |

**The worked example.** Alexandre Ramos Samuel — "Tande" — is player `102071`:

```
FirstName = ' Ramos Alexandre "Tande"'    LastName = 'Samuel'    TeamName = 'Tande'
```

Three problems in one row. A leading space; the surname `Ramos` sitting in
front of the given name, so `FirstName + LastName` reads "Ramos Alexandre
"Tande" Samuel"; and the nickname stuffed into `FirstName` when `TeamName`
already holds it correctly.

**Capitals sometimes carry meaning.** 64 published names shout in every word,
where the capitals say nothing. But 66 others shout in *some* words —
"Katharina HETZENDORFER", "MUKUNZI Christ Ornel" — and there the capitals mark
the family name, which is the convention across much of Europe and Africa and
the only indication of name order those rows have. Normalising case per word
would delete it. `tidyName` in `ingest/build.ts` therefore tests the whole name
and only touches the ones where every word shouts.

**What can't be fixed downstream.** Name *order*. Nothing in the row says which
token is the given name, so Tande stays "Ramos Alexandre …" until FIVB fixes
the record. Reported upstream — see the bottom of this document.

**Handled in.** `ingest/build.ts`, `tidyName`, applied in `fullName` and
`shortName`. Trimming, whitespace collapsing, and case where case is noise.
Particles are deliberately *not* lowercased: the same "DE" is a Portuguese
particle in "TAVARES DE PINA" and part of a Flemish surname in "LOTTE DE
CLERCQ", and "LE" in "OOI TIAN LE" is a Malaysian name rather than a French
particle. Telling them apart needs the player's culture, not their string.

---

## 6.5a. A name field sometimes holds a competition status

Six player records carry `SUSPENDED` inside the name itself, in two fields at
once:

```
100051  FirstName='Troy "T2"'        LastName='Tanner  SUSPENDED'    TeamName='Suspended'
100131  FirstName='Tim "The Hov"'    LastName='Hovland  SUSPENDED'   TeamName='Suspended'
100368  FirstName='Christopher J.'   LastName='Young  SUSPENDED'     TeamName='Suspended'
100873  FirstName='Brent'            LastName='Frohoff  SUSPENDED'   TeamName='Frohoff'
100875  FirstName='Kevin "K-Mart"'   LastName='Martin  SUSPENDED'    TeamName='Suspended'
100881  FirstName='Matt'             LastName='Unger  SUSPENDED'     TeamName='Suspended'
```

All six are American men who competed between 1988 and 1997, and all six are
real players with real results — Hovland has six tournaments in the archive.
There is no status field here being read from; the annotation is written into
the name, and `TeamName` is *replaced* by it on five of the six.

That last part is what made this visible. `TeamName` is where the short label
comes from (§6.5), so five of the six were drawn on the USA-M graph as a node
labelled **"Suspended"** — no name at all.

**Scope, measured.** Over all 131,021 player records, `SUSPENDED` is the only
competition status written into a name. 19 further records read as annotations
rather than people — `Dummy1 Dummy1`, `Dev-Test-Firstname Dev-Test-Lastname`,
`TEST LVF TEST LVF`, spread across nine federations — and none of them reaches
the graph, so none needs stripping here.

**They do compete, though.** An earlier version of this section said they had
never been entered in a tournament. That is wrong: **10 of the 19 have team
rows**, and not stray ones. `Dummy2 Dummy2` (157369) has twelve, carrying real
placements — 5th at `NAUT1419`, 13th at `NAUT0821` — and `Dummy 4` (163708),
`Test player Test player` (161987) and `Test Firstname Test Lasname` (179099)
have their own.

What used to keep them out was the **tier filter**, not their absence. Every one
of those events is either `Type` 15, an Austrian national tour stop (§1), or a
`Type` 35 event literally named "Test NC2" — so the thing standing between the
graph and a player called `Dummy2` was a decision about *tournaments*, and
widening the admitted types would have published them.

**They are now dropped by name**, in `isTestAccount`, so the exclusion is
deliberate rather than a side effect of §1. It changed nothing published, which
is the point: the same 12,097 players and 13,966 partnerships came out of the
run that introduced it (1 September 2026) as had come out of the run before —
the archive's totals on that day; `manifest.json` has today's. 17 records are newly excluded rather than 19, because
`Test Test` (139736, SMA) and `Player Jessica Test` (179298, FIV) were already
dropped by the excluded-federation rule.

**The rule reads the name and never `TeamName`**, and that is the whole risk in
it. Erika Riedl (135343, JAM) is a real athlete whose `TeamName` is
"Riedl-Test"; a version of this that consulted that field would delete her.
Matching on the name alone drops exactly the 19 across the full 131,072-record
player list and nobody else. The word boundaries carry the rest: `Testa`,
`Teste`, `Contesta` and `Dummett` are real surnames a looser pattern takes.

**Not to be confused with** the 60 records whose name contains a bare "or".
Almost all of those are a legal name beside the diminutive it is known by —
"Randolph or Randy Stoklos", "Timothy or Tim Walmer" — which is documentation,
not a defect. A handful pair two genuinely distinct given names ("Takeshi or
Satoshi Matsumoto", "Olivier or Philippe Rossard"), and those read as FIVB
recording that it is unsure which person the record belongs to. Nothing in the
row distinguishes the two cases, so both are published verbatim.

**Handled in.** `ingest/build.ts`, `stripCompetitionStatus`, applied to
`FirstName`, `LastName` and `TeamName` inside `fullName` and `shortName`. One
word is stripped, not a family of them, because one word is what the data has.

---

## 6.6. `BirthPlace` is free text, and occasionally not a place

One field, no separate city or country, filled in by hand at a couple of
hundred federations. It reaches **6,496 of the 12,074 published players
(53.8%)** and holds at least four conventions at once:

| Player | `BirthPlace`, exactly as stored | What it is |
|---|---|---|
| Emanuel Rego | `Curitiba, PR` | city and state |
| Laura Ludwig | `Berlin` | city alone — the median shape |
| Gisi Gavio | `Juiz de Fora (BRA)` | city and country code |
| Tande | `Resende-Rio de Janeiro` | city and state, hyphenated |
| — | `TN` | a province code, not a city |

None of that is repairable: nothing separates a city from a province, and
nothing says which country a bare "Portland" is in. It is published verbatim.

**It is much cleaner than it first looks.** Only **21 of 6,496 (0.32%)** are
unusable, and most of those are merely suspicious — `Paris 14e`, `Praha 4`,
`Sèvres (92)`, `St Brieul (12)`, `Auckland N2` are arrondissements, districts
and department numbers, which are real answers. Rejecting anything containing a
digit would discard all of them to catch **seven** genuinely broken records:

```
21.08.77   03/09/1988   06-05-1991   17/01/1992     a date in the place field
30019      98278                                    a bare postcode
to be Merged with (#164181) as                      an internal editing note
```

That last one is worth reporting upstream: it is a note to whoever maintains
the record, sitting in a public field.

**Capitals are normalised per word here, not per string.** §6.5 leaves a partly
capitalised *name* alone because the capitals mark the family name; a place has
no such convention, so `9 de JULIO` should become `9 de Julio` even though "de"
is already lower case. What makes per-word safe is a length gate — a short
upper-case token in a place is a **code**: the `PR` in `Curitiba, PR`, the
`BRA` in `Juiz de Fora (BRA)`, the whole of `TN`. 444 published birth places
shout and are fixed; the codes survive.

**The same box is filled in with caps lock the other way round**, on 102
records: `rio de janeiro`, `buenos aires`, `salvador`. Those are title-cased
too, with the length gate switched off, because a value carrying no capital
cannot be hiding a code — `arg` becomes `Arg` and nothing is lost that was
there. A particle stays lower case only *between* two words, since `el` is a
preposition in `Yacoub el Mansour` and the start of the name in `El Jadida`,
and a trailing token is far likelier to be a region than a preposition.

**Only a uniformly-cased value is touched.** Mixed capitals are a choice
somebody made, and rewriting them would mean deciding that
`St-jean-sur-richelieu` is wrong while `St-Gallen` is right. 5 records are
sloppy rather than deliberate — `Arendal, norway`, `Darwin, aus` — and are left
as stored.

**Where the case rule reads a word boundary matters more than it looks.** FIVB
stores `Poltana (URSS)` and `AKTAU,KAZAKHSTAN` as single space-free tokens.
De-shouting them by lower-casing and then capitalising only after a start,
hyphen or apostrophe published `Poltana (urss)` and `Aktau,kazakhstan` — a
different mistake from the one being fixed. A part now starts at any letter not
preceded by another letter.

A four-letter acronym still loses: `LENINGRAD, USSR` publishes as
`Leningrad, Ussr`, because the length gate calls anything from four letters up
a word. Raising the gate would re-break `Juiz de Fora (BRA)`; an acronym
allowlist would be a third rule for a handful of records.

**Handled in.** `ingest/build.ts`, `tidyBirthPlace`, with the published
artifact asserted in `build.test.ts` — no empty string, no bare date, no bare
postcode, no internal note, nothing shouting, nothing entirely lower case, and
the codes still present.

The bracket rule is pinned by a unit test rather than by the published tree,
deliberately: once it is fixed, a repaired `Poltana (Urss)` and a genuinely
sloppy `Arendal, norway` are the same shape in the output, so an assertion over
the published places cannot tell them apart and would pass whatever the rule
did.
## 6.7. FIVB names the Olympics six different ways

The eight Games in the archive carry five naming conventions between them, and
two of the editions never say where they were held:

```
1996  "Atlanta"
2012  "Olympic Games 2012"                          no city anywhere
2016  "Men's Olympic Game - Rio 2016"               city, gender, and a typo
2021  "Tokyo Olympic Games - Men's Tournament"      city, gender, no year
2024  "Olympic Games Paris 2024 - Beach Volleyball"
```

**The city is in the code, not the name.** `MLON2012` says London where the
name never does. But the codes are inconsistent too — `MATL1996` and
`MLON2012` follow one shape, `Rio2016M` another — so parsing them is no more
reliable than parsing the names.

**Keyed by season instead.** There is exactly one Olympic Games per season, so
the season is a complete key, and it does not require guessing the code FIVB
will invent for an edition that has not happened. `ingest/olympics.ts` maps
season to the official designation; anything not in the map keeps FIVB's own
name, which is worse-looking but never wrong. **Los Angeles 2028 and Brisbane
2032 are already in it** — both hosts are settled, neither has a tournament in
VIS yet, and keying by season means adding them cost nothing and risked
nothing.

**Watch 2021.** The Tokyo Games were postponed a year. The archive files them
under season **2021** and they are officially **Tokyo 2020**, so the label and
the season deliberately disagree — the timeline shows the season in its gutter
and the name beside it, which is the one place a reader gets both.

`BeachNbSelOG` is not a usable count of Olympic appearances, incidentally. It
reads **0** for Pablo Herrera, who has played six Games, and 3 for Natalie
Cook, who has played five. Appearances are derived from the results instead.

## 6.8. The World Championships stopped naming their host in 2015

FIVB named the first ten editions after the host city and nothing else, then
stopped. The 32 published rows — 16 editions, a men's draw and a women's for
each — break down like this:

(**Sixteen editions, starting 1997.** Ten more men's editions were held in Rio
de Janeiro between 1987 and 1996, and they are not in this list — but that is
not a call anybody here made. **FIVB excludes them.** VIS stamps them `Type` 1,
Open, the same value as Enoshima 1989 or Sète 1990, and never `Type` 4, the
World Championship value. `tiers.ts` reads `Type`, so they publish as ordinary
World Tour Opens. The first official edition is Los Angeles 1997. See §19: that
whole era is also where the ranged `Season` values live.

Careful with the word *unofficial*. Wikipedia describes them as "not organised
by the FIVB", and this section used to repeat that. It is wrong, and FIVB says
so itself: its own history page is headed
[first FIVB-sanctioned beach volleyball event](https://www.fivb.com/first-fivb-sanctioned-beach-volleyball-event-begins-34-years-ago/)
and is about Rio 1987. VIS agrees — `OrganizerType` 1, FIVB, on **all 100 rows
played in 1987–1996** — and `tierFor` only admits a tournament *because* of
that value.

So there is no tension to resolve, and an earlier draft of this section invented
one. FIVB sanctioned these events, and FIVB classified them as Opens rather than
championships. Both statements are FIVB's, they agree with each other, and the
pipeline reproduces both. *Unofficial* here means "not FIVB's official
championship", nothing more — and it is not our judgement to make either way.)

```
1997-2013, 2017  "Los Angeles" / "Vienna"                 the host, on its own
2015             "Beach Volleyball Men WCHs"              no host anywhere
2019             "WCH Hamburg"                            prefixed
2022             "Rome World Championships"               suffixed
2023             "World Championships 2023 - Tlaxcala Mexico"
                 "World Championships 2023 - Tlaxcala, Mexico"   men vs women
2025, 2027       "FIVB Beach Volleyball World Championships"     no host anywhere
```

**Unlike the Olympics, the code does not rescue it.** `MLAX1997` carries Los
Angeles, but from 2017 every code is `MWCH####` or `WWCH####` — the shape that
finally became consistent is the one that dropped the city.

**Nor do the location fields.** Three look like they should supply the host,
measured across all 32 rows:

- **`DefaultCity`** is populated on **4** of them — 2022 and 2025 only.
- **`CountryName`** is populated on all 32, but names a country.
- The per-match **`City`** is empty for every edition through 2013, reports
  three separate towns for 2023 (Tlaxcala 56 matches, Apizaco 27, Huamantla
  25), court-suffixed strings for 2025 (`Adelaide (CC)`, `Adelaide (2)`,
  `Adelaide (3)`), and nothing at all for an edition not yet played. It also
  costs one request per tournament.

**Keyed by season, same as the Olympics.** `ingest/worlds.ts` maps season to
host; anything not in the map keeps FIVB's own name. The value is the bare host
rather than "Hamburg 2019", because that is how FIVB itself named ten of the
sixteen, and because the row already carries a "Worlds" badge with the season
in the timeline gutter beside it.

**Four editions had no single host city**, and each takes the smallest label
that contains the whole event rather than one of its towns:

```
2001  Klagenfurt / Maria Wörth / Velden                 "Klagenfurt"
2015  The Hague / Amsterdam / Apeldoorn / Rotterdam     "Netherlands"
2023  Tlaxcala / Apizaco / Huamantla                    "Tlaxcala"
2027  the 2015 four again                               "Netherlands"
```

Tlaxcala is the state the other two towns sit in as well as its own capital, so
it contains the edition; the four Dutch cities are in four provinces, so only
the country does. 2001 keeps Klagenfurt because that is what FIVB chose to call
it — deciding a multi-city edition needs a broader label is only this map's call
where FIVB left the question open.

The per-match `City` field is what established this, and it agrees with the
public record: 29 matches in The Hague against 25 each in Amsterdam, Apeldoorn
and Rotterdam for 2015, and 56 in Tlaxcala against 27 in Apizaco and 25 in
Huamantla for 2023.

---

## 7. Federation codes that aren't countries

- **`FIV`** — no discernible identity; FIVB is not a country. `BirthPlace`
  across its 169 records spans Cuba, Syria, Iraq, Afghanistan, Sudan,
  Ethiopia, Kuwait, Pakistan, Russia, Ukraine, Venezuela and Gambia —
  consistent with a placeholder for unaffiliated or neutral athletes rather
  than one place this could name. Five of the 169 are also double-registered
  under `CUB` (§20), which is a narrower, individually-checked finding and
  not a reason to resolve the other 164.
- **`SMA`** — used to be listed here as unverifiable, on a `Test`/`Test`
  entry and nothing more. Checking `BirthPlace` on the rest turns up
  overwhelmingly "Saint Martin", plus a few nearby on Sint Maarten,
  Guadeloupe or Martinique — a small federation's normal mix, not noise. It
  is Saint-Martin, ISO code `MF`, and belongs in `ORPHAN_FEDERATIONS`
  instead of here. It also carries the highest duplicate-registration rate
  found anywhere in the archive (§20) — of no consequence today, because
  none of its players has ever reached a played match.

`FIV` is dropped outright rather than guessed at: misattributing a real
person's nationality is worse than omitting them.

**Handled in.** `EXCLUDED_FEDERATIONS` (`FIV`) and `ORPHAN_FEDERATIONS`
(`SMA`) in `ingest/countries.ts`.

---

## 8. The same country under two codes

Netherlands Antilles (`AHO`) dissolved in 2010 and Curaçao's federation kept
the old code, but some player records still carry a standalone `CUR`. Without
an alias they render as two separate Curaçao entries.

**Handled in.** `FEDERATION_ALIASES` in `ingest/countries.ts`.

Related: `AHO`'s ISO code `AN` was withdrawn from ISO 3166. Building a flag
from a withdrawn code gives two boxed letters rather than one glyph, which
reads as the country appearing twice — remapped to `CW` in
`web/src/lib/format.ts`.

---

## 9. The UK home nations can't be told apart by country code

England, Scotland and Northern Ireland are separate FIVB federations that all
carry `CountryCode` `GB`; Wales carries the non-ISO value `04`. Deriving a
display name from the ISO code alone labels three different federations
"United Kingdom". Their federation *names* are organisation names
("VOLLEYBALL ENGLAND"), so neither source works alone.

Flags need Unicode tag sequences rather than regional indicators. Northern
Ireland has no equivalent — Unicode never standardised `gbnir` — so it stays
without one.

**Handled in.** `NAME_OVERRIDES` in `ingest/countries.ts`,
`SUBDIVISION_CODES` in `web/src/lib/format.ts`.

---

## 10. Units and formats that look like corruption

- **Height** is in ten-thousandths of a metre: `1930000` is 193cm.
- **Weight** is in millionths of a kilogram: `57000000` is 57kg.
- **Season** is usually a year but the earliest World Tour records use a
  range, `"1987-91"`. A plain `Number()` yields `NaN` and silently drops those
  events; the parser takes the leading year.
- **Birthdate** can be `0001-01-01` for "unknown".

**Handled in.** `toCentimetres` / `toKilograms` in `ingest/vis.ts`,
`parseSeason` and `normalisePlayers` in `ingest/build.ts`.

---

## 11. A cancelled tournament says so in its name

VIS has no status field for an event that was called off. The word goes in the
display name:

```
MHAM2017  Type=38  rows=10  played=0   Name: "Hamburg (canceled)"
MROM2017  Type=38  rows=21  played=0   Name: "Rome (canceled)"
```

Which is easy to miss, because `Name` is not a field you need for anything
else. It surfaced only by asking why just 16 of 32 World Tour 5\* events
contributed anything.

**Scale.** 131 of 1,825 qualifying tournaments are marked cancelled, and
**all 131 contribute zero appearances** — the correlation is exact, because a
cancelled event has no results and §3's rule already excluded its entrants.
2020 alone accounts for 59.

**Formatting varies enough to matter.** Real names from the archive:
`Hamburg (canceled)`, `Mangaung(Cancelled)`, `CEV Lille Masters - canceled`,
plain `Cancelled`, and Spanish-language `cancelado` / `cancelada`. A substring
test is the only thing that catches them all.

**"Postponed" is a different thing** — 7 in the qualifying set, none
contributing today, but a postponed event may still be played. Treating it as
cancelled would assert something the data does not say, and it costs nothing
left in: no results, no rank, no players.

**Handled in.** `isCancelled()` in `ingest/build.ts`, applied in
`normaliseTournaments`. `Name` is fetched purely for this.

### What is left over

Measured with both the narrowed Olympic tier (§2) and the cancellation filter
applied, 1,597 of 1,689 qualifying tournaments contribute an appearance. The
92 that do not:

| | count |
|---|---:|
| no team rows in VIS at all | 18 |
| team rows present, all `Rank` 0 | 74 |
| *(of those, events still in the future)* | *17* |

Down from 226 before either change, and the biggest single explanation —
cancellation — is now handled. What remains is genuinely miscellaneous:
events scheduled and quietly dropped without being marked, and events whose
team data never made it upstream.

So `manifest.totals.tournaments` still counts a residue of tracked-but-silent
events, and `seasons.to` runs to 2027 on the strength of two unplayed ones.
Much smaller than it was, but not zero — worth knowing before quoting the
tournament count as "tournaments in the graph".

---

## 12. Flags that don't mean what they say

- **`Player.IsActive`** is not beach-specific — it tracks overall FIVB
  registration across beach, indoor and snow — and is not reliably updated for
  retired athletes. Cross-checked: 66% of players it flags active have no
  qualifying beach tournament in the last five seasons. Deliberately not
  carried through.
- **`Player.BeachPosition`** reads as a two-value defender/blocker field and
  isn't one. Measured on the most recent Elite16 (Montreal 2026, both draws,
  112 players, checked 2026-09-07): at least seven codes appear — `0`, `1`,
  `2`, `3`, `4`, `6`, `7` — and no legend for them exists anywhere VIS
  documents. Population tracks the federation, not the player: USA is 30/30
  `0` and Canada 23/24, against Austria 0/4, Argentina 0/2 and Italy 0/2 fully
  populated. Some federations answer the question and some don't, which is not
  the same thing as the field being true. Deliberately not carried through.
- **`Player.Handedness`** is two codes, `1` and `4`, and on the same roster
  they split 96:5 with 11 blank — the right shape for a real right/left
  population, and the blanks cluster by federation the same way `BeachPosition`
  does (7 of 11 are Canadian). But shape is all there is: no individual code
  has been checked against a player whose handedness is independently known,
  so which code means which hand is unconfirmed. Not carried through until one
  is.
- **`PlaysBeach`** is unreliable in the other direction: a few thousand
  players who have entered FIVB beach events are not flagged, and filtering on
  it silently drops their edges. The player list is fetched unfiltered because
  of this.

---

## 13. Responses can be large, and the shape rewards care

The player list alone is ~130,000 rows and the raw XML runs to tens of
megabytes. Two practical consequences:

- A general-purpose XML parser builds a multi-hundred-thousand-node tree and
  trips over entity-expansion limits on a document with this many accented
  names. VIS list responses are flat, attribute-only elements, so scanning
  attributes directly is both correct and an order of magnitude cheaper.
- Always send an explicit `Fields` list. The default response returns every
  attribute and is several times larger, for a service that charges nobody.

**Handled in.** `extractRows` in `ingest/vis.ts`.

---

## 14. Only one of the tournament date fields is reliably populated

`BeachTournament` exposes several dates, and they are not equally trustworthy.
Measured across all 9,270 tournaments VIS returns (re-measured 2026-08-30; the
shape has not moved):

| Field | Populated |
|---|---:|
| `StartDateMainDraw` | 9,270 (100%) |
| `EndDateMainDraw` | 9,270 (100%) |
| `StartDateQualification` | 2,754 (30%) |
| `Dates` | 0 |

So `StartDateMainDraw` is the only start date worth ordering by. Using
`StartDateQualification` where it exists and falling back otherwise would sort
some seasons by one field and some by another — a worse error than being
uniformly a day or two late for the pairs that only played a qualification.

`Dates` exists in the schema and comes back empty on every row; asking for it
costs a field slot and returns nothing.

One trap once you do have dates: **a season does not always start in its own
calendar year.** Southern-hemisphere events can open in the previous December,
so a day-of-year would sort them *after* the following January's events. Store
an offset from 1 January of the season instead, which goes negative and orders
correctly.

**Handled in.** `startOffsetFor` in `ingest/build.ts`.

---

## 15. A rank is a bracket, not a position

§5 says a rank is not unique within a tournament. That is an understatement:
**89% of played rows share their rank with another team** (56,835 of 63,841 in
the qualifying set). It is not an anomaly, it is the format. Beach volleyball
stops distinguishing teams once they are out, so everyone knocked out in the
same round gets the same number:

| `Rank` | Rows | Means |
|---:|---:|---|
| 1, 2, 3, 4 | ~1,600 each | exactly what it says |
| 5 | 5,334 | 5th–8th |
| 9 | 8,707 | 9th–16th |
| 17 | 9,020 | 17th–32nd |
| 25, 33, 41, 57 | 7,079 / 5,520 / 6,982 / 2,621 | deeper brackets, draw-size dependent |

The small counts in between (39 rows at 6, 24 at 10, 18 at 11) are older
events that did rank every team, so the brackets are a convention rather than a
rule you can invert. There is no field saying how many teams shared a
placement; counting rows per rank per tournament is the only way to know, and
it is not worth publishing — FIVB, and every other results site, shows the bare
number.

**Negative ranks, measured.** §3 documents `<= -25` as qualification and `-2`
as a quota elimination. Across the qualifying set the actual values are `-2`
(1,182 rows), `-33` (10 rows, all 1996–97) and `-4` (8 rows, all 2015). `-4` is
documented nowhere and is too rare to infer from; it gets a neutral "did not
reach the main draw" rather than a guess.

**Two rows, one player, one tournament.** 45 player–tournament pairs in the
archive have more than one played row. In 43 of them the partner *differs* —
both entries are real, and the partner list counts the tournament on both
pairings, so collapsing them would leave a season's expanded rows short of the
tallies above them. The remaining 2 are the same pair twice, a qualification
row and a main-draw row; those collapse to the better rank.

**Handled in.** `formatFinish` in `web/src/lib/format.ts`, and the result
de-duplication in `aggregatePartnerships`.

---

## 16. Two qualifying "tournaments" are not tournaments

Tournament 18 is `FIVB Presidency Handover Ceremony` (2008) and 505 is
`Congress 2010`. Both carry `OrganizerType` 1 and a Type on the World Tour
allowlist, so both pass the filter in `tiers.ts` and are counted in
`manifest.totals.tournaments`.

Harmless in practice — neither has a single team row, so no player, edge or
result comes from them — but they are 2 of the 1,688 in the published count,
and now that `/v1/tournaments.json` publishes names they are visible. Left in
rather than name-matched away: a substring blocklist for "ceremony" and
"congress" is the kind of filter that quietly eats a real event later, and the
cost of these two is two rows in an index nobody links to.

**Handled in.** Nothing. Documented on purpose.

---

## 17. A finished tournament can have no results for days

**What.** An event ends, its matches are complete in VIS — and every one of its
`BeachTeam` rows still carries a blank `Rank`. §3 reads blank as "registered
but never played", correctly, so the whole tournament contributes nothing:
no appearances, no partnerships, no rows on any player card.

**The case that surfaced it.** BPT Futures Busan (`WBUS2026`, tournament 8954,
Korea, 14–16 August 2026). One day after it ended, all 39 team rows had a blank
`Rank`, including Jana Milutinovic / Jasmine Rayner. Meanwhile
`GetBeachMatchList` returned its 40 matches with scores and `Status: 15`
(finished).

**The placement does exist — in a different entity.** `GetBeachTeamList`, the
bulk request this pipeline is built on, is not the only source.
`GetBeachTournamentRanking` returns Busan's full final standings *right now*,
while every `BeachTeam.Rank` for the event is still blank:

```
<BeachTournamentRankingEntry NoTeam="3173540" Rank="1" TeamName="Progella/Pagara"/>
<BeachTournamentRankingEntry NoTeam="3173538" Rank="2" TeamName="Rondina/Pons"/>
<BeachTournamentRankingEntry NoTeam="3172894" Rank="3" TeamName="Milutinovic/Rayner"/>
```

**It is easy to conclude that entity is empty when it is not.** It returns a
bare `<BeachTournamentRanking />` — no error, no rows — unless an explicit
`Fields` attribute is supplied, and it takes the tournament as a `No` attribute
on the request rather than inside a `<Filter>`. Either mistake looks exactly
like "this tournament has no ranking", including for tournaments whose
standings are complete. `ingest/vis.ts` already says always send a `Fields`
list; this is what it costs to ignore that.

**Its negative ranks mean the opposite of `BeachTeam`'s.** Here a negative
marks a *shared* placement — the teams tied with the one above. A draw with
four teams on 5th returns one `5` and three `-5`. In `BeachTeam.Rank` a
negative means elimination in qualification or on quota (§3). Swapping one
source for the other without translating the sign would read every shared 5th
place as a qualification exit.

| | `BeachTeam.Rank` | `BeachTournamentRanking.Rank` |
|---|---|---|
| Busan, a day after the event | all blank | complete, 26 entries |
| Shared placements | flattened to the positive value | negative on all but the first |
| A negative means | eliminated in qualification / on quota | tied with the placement above |
| Qualification losers | present, `<= -25` | absent |
| Request shape | one bulk call for the whole archive | one call per tournament |

**How common.** Rare, and it does resolve. Of the 468 finished tournaments in
the qualifying set carrying tournament `Status` 7, Busan was the *only* one
with zero ranked rows. Every other recently finished event had placements.

| Tournament `Status` | Finished | With no ranks |
|---|---:|---:|
| 8 | 1,032 | 0 |
| 7 | 468 | 1 |
| 1 | 60 | 4 |
| 0 | 69 | 38 |
| 10 (relocated) | 8 | 8 |
| 11 (postponed) | 7 | 7 |

The long tail sits in `Status` 0, 10 and 11 — postponed, relocated and
abandoned records kept under their original dates. Those never had a result and
never will, which is why they are counted separately from recent lag rather
than reported by name.

**So the gap can be closed**, at the cost of the pipeline's "three bulk
requests, no per-tournament fan-out" property. Bounded, though: only events
that are finished and unranked need asking about, which is one or two a week.
Deriving placements from the match list — the other option considered — is not
needed and never was, because FIVB publishes them.

**Handled in.** `finishedWithoutResults` in `ingest/build.ts`, logged by
`ingest/main.ts` as the `awaiting` line. It does not fail the run — the next
one picks the placements up on its own. It exists so the gap is visible in the
run log instead of being noticed by a reader.

---

## 18. Three impossible pairs, three different upstream errors

**What.** `Player.Gender` puts a player in the men's or the women's half of the
archive, and a slice is one federation and one gender. Three published
partnerships have their two halves in the *same* federation under *opposite*
genders — which would have to be a mixed pair, and FIVB runs no mixed beach
competition.

They are not mixed pairs. All three played a men's event:

| Pair | Event | Code |
|---|---|---|
| Josue Flores Garita + Flores Garita Andres Felipe (CRC) | Halifax 2012 | `MU212012` |
| Anas Diouri + Hafid Ouchrif (MAR) | Agadir 2011 | `MAGA2011` |
| Jean C. Gaston + Marion Marquet (FRA) | Rio de Janeiro 1989 | `MRIO1989` |

The shared symptom hides three unrelated defects, and only the middle one is
the simple mislabel it looks like.

One partner in each is filed `W`. For the first two that is the whole of their
record — one men's event each — so the gender field is simply wrong: measured
across the archive, **2 of 12,073 published players contradict every event they
entered**.

**The French pair is not a gender error at all — it is the wrong person.**
Marion Marquet (101084, FRA-W) is a real woman with a real career: `WMAR2000`,
partnered with Natacha Reb, another FRA-W player. Jean C. Gaston (100156) is
genuinely a man; his other event, `MCAG1991`, is with a male partner. Neither
label is wrong. What is wrong is the row that joins them.

Her `Birthdate` is **1981-01-28**. `MRIO1989`'s main draw opened
**1989-02-18**, which makes her **eight years old** at a senior men's
international. Whoever partnered Jean C. Gaston in Rio in 1989, it was not
this athlete — a team row points at the wrong player record, and no gender
field would fix it.

**It is the partner half of the row that is wrong, not the row itself.**
Gaston's own account of his career has him at Rio in 1989, so the entry is
real and he is correctly on it. That is worth stating because it rules out the
other reading — that the whole team row was attached to the wrong tournament —
and leaves exactly one defect: the second player slot points at Marion
Marquet's record when it cannot be her. Self-reported, and not the kind of
source the rest of this document runs on, so it is corroboration for a
conclusion the birthdate already forces rather than the basis for one.

**Why *her* record, of all of them.** VIS holds five players matching
"Marquet", three of them French:

| Id | Name | Gender | Birthdate | Beach team rows |
|---:|---|---|---|---:|
| 101084 | Marion Marquet | W | 1981-01-28 | **2** |
| 105101 | Pascal Marquet | M | — | 0 |
| 111850 | Luc Marquet | M | 1970-04-15 | 0 |

Marion is the only Marquet in the archive with a beach appearance of any kind.
So the wrong link is not arbitrary: whoever attached a "Marquet" to the 1989
entry had exactly one candidate the beach archive could offer, and took it.
That is the same failure mode as the Costa Rican duplicate below — a name
resolved against too small a pool — and it is the one worth reporting, because
it recurs wherever a historical entry list is matched against a player table
built later.

**A candidate, flagged as a candidate.** Luc Marquet (111850) is French, male,
and born in 1970 — a plausible partner for a Gaston also born in 1970. The
site's author reports he was Gaston's indoor teammate in this period. VIS also
holds a second Gaston, **Jean-Christophe Gaston** (111846, M, FRA,
born 1970-05-19), whose name is what "Jean C." expands to and whose id sits
four away from Luc Marquet's.

None of that is a finding. **Both 111846 and 111850 have zero beach team rows**,
so nothing in VIS puts either man at any tournament, and no source outside VIS
names Gaston's 1989 partner at all. What can be said is narrower and still
useful upstream: the records a corrected row would most plausibly point at
already exist and are unused, and 100156 looks like a duplicate of 111846.
Confirming any of it needs FIVB's own entry list, not more inference from
this side.

**Gaston's other row is broken too, differently.** He holds exactly two team
rows in the archive, and Rio 1989 is only one of them. The other is Cap d'Agde
1991, where his partner is player 100157, `Olivier or Philippe Rossard` — a
single record standing for **two different men** (§21a). So both appearances of
one French player carry a fault on the person beside him, from two unrelated
causes. That is the clearest evidence in this document that the early
hand-entered seasons were reconciled against a player table that did not yet
hold the people they needed.

**The career shape says the same thing without the birthdate.** Worth having
separately, because it survives the reply that it is the birthdate that is
wrong. Her record is two events eleven years apart: Rio in 1989, then Marseille
in 2000 and nothing else. Rio was not an ordinary week — it is one of the ten
editions the sport treats as its unofficial World Championship (§6.8), and one
of only eleven FIVB events in the whole 1987-91 bucket. A career that opens at
the biggest tournament of its era, then resumes once, a decade later, at an
ordinary Open, is not a career. It is two records that were joined by mistake.

**`MRIO1987` can be checked against an outside source, and VIS passes.** A
contemporary newspaper results table — reproduced in FIVB's own article on the
event, supplied by the site's author — lists the complete 20-team field, and
VIS's 20 rows match it exactly, same pairs, same order.

**`MRIO1989` has no outside source at all.** VIS has 24 rows for it and nothing
independent exists to check them against. bvbinfo is not a second source: it
carries the same Gaston/Marquet row, so it corroborates a date and never a
roster (§6d).

So the 1987 check says nothing about the French row, which is in a different
event. It is worth recording only because it is the one independent check on
any early Rio ranking that exists, and it passed. The case against the row
rests on the birthdate and the career shape above, both internal to VIS.

**A warning for anyone re-checking this.** These editions are trivially easy to
mix up, and doing so manufactures a discrepancy that is not there. Nine men's
Rio events sit at consecutive tournament numbers 335-343, all coded `MRIO…`,
all named just "Rio de Janeiro", all staged in February, and every one of them
filed under a *ranged* `Season` (§19) rather than the year it was played:

```
No=335  MRIO1987  Season=1987-91  main=1987-02-17
No=337  MRIO1989  Season=1987-91  main=1989-02-18
```

Smith/Stoklos won both 1987 and 1989, so a comparison against the wrong edition
still agrees at rank 1 and then diverges from rank 2 down — which reads like a
corrupt ranking rather than the mismatched-edition error it actually is.
`StartDateMainDraw` is the field that tells them apart; `Season` cannot.

**The Costa Rican case is a duplicated athlete, not just a mislabelled one.**
Josue Flores Garita partnered "Andres" at two consecutive under-21 events, under
two different player numbers:

| Event | Partner id | Slice | `Birthdate` | Name as stored |
|---|---:|---|---|---|
| `MU212012` | 137511 | CRC-**W** | 1993-11-03 | `Flores Garita Andres Felipe` |
| `M212013` | 137596 | CRC-**M** | 1993-11-03 | `Andres Felipe Flores Garita` |

Same date of birth, same partner, consecutive years, same age group, and the
same four name-parts in two different orders. That is one person with two
records, and the second copy also picked up the wrong gender.

The two halves are **transposed**, not merely reordered: 137596 stores
`FirstName` "Andres Felipe" and `LastName` "Flores Garita", and 137511 stores
each in the other field. That is the fingerprint of a record retyped by hand
rather than copied — and it is a pattern worth searching for upstream, since a
transposed name pair sharing a `Birthdate` is mechanically detectable across
the whole player table.

Nothing forced the duplicate, either. A unique key over name and birthdate
would not have collided, because the name fields already differ; and 139047
shares a birthdate, a gender and a federation with 137596 while coexisting with
it quite happily, so no constraint of that shape is enforced.

A third CRC player, Josue himself (139047), carries **the same 1993-11-03
birthdate**. Josue and Andres may well be twins; the birthdate may equally have
been copied across records in the same sitting. Nothing in VIS distinguishes
those, so this section does not claim which.

The Moroccan case is weaker and worth stating as such. `Hafid Ouchrif` (137685,
MAR-W) and `Ouchrif Abdelhafid` (117038, MAR-M) share a surname and a plausible
name variant, but their only events are six years apart with different partners,
so "duplicate" is a guess. What is *not* a guess is the gender: 137685's single
event is a men's tournament.

**Why it shows up at all.** Slicing is by federation *and* gender, so these
pairs land in different slices and get carried on the player as `away` rows —
which is why the card's block is headed "Partners not in this graph" rather
than anything naming federations. Six of the 221 published away rows are these
three pairs, counted from both ends.

**On the site** both CRC records render as "Flores", because `short` comes from
FIVB's `TeamName` and is the same on each. The surname-first ordering above is
what VIS stores, not what a reader sees.

**Handled in.** Nothing. Two players and one old entry are not worth a rule,
and any rule that reassigned a gender from tournament codes would be guessing
about a person from a four-character string. The duplicate is a better thing to
report than to work around: deduplicating athletes on our side would mean
merging two FIVB player numbers, which is exactly the kind of judgement about a
real person this pipeline does not make.

---

## 19. `Season` is sometimes a range, not a year

**What.** `BeachTournament.Season` reads `2024` on almost every row — and
`"1987-91"`, `"1995-96"`, `"1993-94"` on **70 of the 9,270**. A cross-year
season is ordinary in a sport that runs through a southern summer; `"1987-91"`
is not a season at all, it is five of them in one bucket.

`parseSeason` keeps the leading four digits, so every row in that bucket
publishes as season **1987**, including events played in 1988, 1989, 1990 and
1991. That is a deliberate choice and its comment says so — `Number("1987-91")`
is `NaN`, which would drop the events entirely — but the cost of taking the
first year had never been measured. It is: **71 qualifying rows carry a ranged
`Season`, and 26 of them were played in a year other than the one we publish**,
off by one to four years.

The Rio de Janeiro series is the clearest case, and it is visible in the codes:

| Code | Published season | `StartDateMainDraw` |
|---|---:|---|
| `MRIO1987` | 1987 | 1987-02-17 |
| `MRIO1988` | 1987 | 1988-02-20 |
| `MRIO1989` | 1987 | 1989-02-18 |
| `MRIO1990` | 1987 | 1990-02-13 |
| `MRIO1991` | 1987 | 1991-02-12 |

Five annual editions, five correct codes, one season between them.

**The ranges are exactly the pre-1997 archive.** All 70 of them were played
between **1987 and 1996**, and no row outside that window has one. That is the
era before FIVB ran a World Championship: the ten Rio de Janeiro editions above
are the *unofficial* championships, and the first official edition is Los
Angeles 1997 (§6.8, and why `worlds.ts` starts there — including the caveat
there about who actually organised them).
A block of years rather than a season per year is what back-filled records of
somebody else's events look like — which is a reason to trust the dates over
the bucket, not merely a licence to.

**Not the same thing as a wrong code.** Of the 29 codes whose year differed from
the published season, 25 were this — the code right, the season coarse — and
they agree now. Six disagreements remain and all are explicable: `WCAR1991` was
played in August 1994 and `MCAP2023` / `WCAP2023` in November 2020, which are
genuinely mis-coded; the two Tokyo rows are named for 2020 and were played in
2021 (§6.7); and `MSAN1995` is a January 1996 event whose code names the season
it opened rather than the year it ran.

**The offset gave it away twice over.** `startOffset` is days from 1 January of
the season, and is documented as two or three digits. While the range start won,
**18 rows ran to four** — `MSYD1991` sat **1,533 days** after the 1 January of
the 1987 it was filed under. A field cannot be that far into its own season.

**Handled in.** `seasonFor` in `ingest/build.ts`. A ranged `Season` defers to
`StartDateMainDraw`, which is populated on every row (§14) and, on all 70 of
these, lands inside the range the season itself declares — so the range is the
bound, and a date outside it leaves the start in place. A **single-year**
`Season` still wins over its date, deliberately: a southern season opens in the
previous December, so an event dated 2019-12-05 in season 2020 is filed exactly
right, and `startOffset` goes negative to say so. Only a range has lost
information.

25 tournaments moved, which corrects the careers built on top of them: Paulo
Roberto "Paulão" Moreira da Costa published as 1987–2003 and is 1990–2003, his
earliest event being the Rio de Janeiro of February 1990. No four-digit offset
survives.

**The dates themselves are sound**, which is worth stating because it is what
makes deferring to them safe. Every edition in the series carries a specific
range of a plausible length, and they check out against an outside reader of the
same API: `WRIO1995` is `1995-03-02` to `1995-03-05` in VIS and 02–05 March 1995
on `fivb.12ndr.at`. Only the season was ever coarse.

```
MRIO1987  1987-02-17 → 02-22    6 days
MRIO1991  1991-02-12 → 02-23   12 days
WRIO1995  1995-03-02 → 03-05    4 days
WRIO1996  1996-02-28 → 03-03    5 days
MRIO1996  1996-01-01 → 01-02    2 days   <- the exception
```

**`MRIO1996` is the one bad date in the series, and it is confirmed wrong.**
VIS dates it `1996-01-01` to `1996-01-02`. It was played **8–11 February 1996**,
per [bvbinfo](http://bvbinfo.info/TeamPreview?TournID=624&ID1=409&ID2=597),
which lists it as the Brazil Open in Rio de Janeiro on those dates.

**How far bvbinfo counts as independent, precisely.** It is not a mirror of this
API: on this row it disagrees with VIS outright, which it could not do if it
were reading the same field. But its *rosters* match FIVB's, errors included —
it lists Jean Gaston and Marion Marquet at Rio 1989 exactly as VIS does, which
is the misattribution §18 takes apart. So it corroborates a **date** here and
cannot corroborate a **roster** anywhere. An earlier draft of this section
called it "genuinely independent evidence" without that qualification, which
claimed more than one agreeing row can support.

Everything about the VIS row already pointed that way. A **1 January** start
occurs on 2 of the 9,270 rows in the whole archive — this and `MDOH2022` — its
two-day main draw stands against 4 to 12 for every other edition, and the
women's 1996 draw sits in late February where the men's editions always sat.
The real dates are four days in February, which is exactly the shape of the
rest of the series. It is a placeholder typed in when the day was not to hand.

There is no ambiguity about which event it is: `MRIO1996` is the only men's
Brazilian tournament VIS holds for 1996 before April.

It costs us almost nothing: the season is 1996 either way, and only the event's
position within that season on a card is affected. It is on the upstream list
because it is a one-field correction somebody at FIVB could make in a minute,
and because the right value is now known.

---

## 20. The same athlete under two different player numbers

**What.** Grouping every player record by `Birthdate` and name — the letters
of `FirstName` + `LastName` alone, sorted, so word order and a swapped given
name/surname don't hide a match — deliberately without also requiring
`FederationCode` to agree, because federation code is sometimes the field
that's wrong. Two populations fall out of that.

**Same federation, same person, two ids.** 14 pairs (one is a trio, one a
quadruple) where every copy carries the same federation and reaches the
published graph as a separate node, splitting one career's partners and
tournament count between them:

| Federation | Ids | Names as stored |
|---|---|---|
| POR | 100960, 102411 | Adriana Costa |
| PUR | 101568, 113535 | Yarleen Santiago |
| CHN | 102123, 102896 | Hua Li / Li Hua |
| UKR | 116455, 119076 | Pavlo Ostapenko |
| UKR | 120480, 120481, 120482, 120492 | Pronin Mykhailo / Mykhailo Pronin |
| LAT | 120517, 124834 | Jana Jaudzema / Jaudzema Jana |
| AUS | 122190, 122191 | Casey Grice |
| VEN | 125498, 138671, 138729 | Gerardo Mendez |
| CRO | 132571, 132572 | Rosko Maja / Maja Rosko |
| SLE | 136367, 139768 | Patrick Lombi |
| CRC | 137511, 137596 | Flores Garita Andres Felipe (§18's duplicated athlete, from this angle rather than the gender one) |
| OMA | 138629, 152853 | Haitham Alshereiqi |
| MEX | 143142, 144324 | Santoyo Salazar Gloria Itzel / Gloria Itzel Santoyo Salazar |
| MAR | 167995, 167996 | Yazid Mokhantar |

The Ukrainian quadruple and the Venezuelan trio are worth pointing at
specifically: not every duplicate here is a clean pair, and a merge rule
built only for "two ids" would leave the rest half-fixed. Six of the
fourteen are the same name reordered, which is a stronger signal than the
other eight, whose two records agree on everything and offer no reason at
all beyond the coincidence to be two people — which is itself a reason to
suspect they aren't.

**Different federations, same person.** Rarer, and needs corroboration
`(Birthdate, name)` alone can't give, because the archive is 130,000-plus
players over 40 years and some same-name, same-birthdate pairs are exactly
what that population produces by chance. `BirthPlace` is what separates a
real match from a coincidence here.

Five records under `FIV` (§7's unaffiliated-athlete placeholder) match a
`CUB` record on `Birthdate` and name, and every one of the five has a Cuban
province in `BirthPlace` — Camagüey, Villa Clara, Havana, Santiago de
Cuba — which VIS had no reason to put there if the record weren't genuinely
Cuban:

| FIV id | CUB id(s) | Name | `BirthPlace` on the FIV record |
|---|---|---|---|
| 111391 | 118393 | Liana Mesa Luaces | Camagüey |
| 111413 | 111917 | Yaniel Garay Gomez | Villa Clara (Cuba) |
| 112024 | 118389 | Yaima Ortiz Charro | C. Habana |
| 112325 | 131821 | Dariel Garcia Cortina | Habana |
| 120261 | 155701, 155702, 155703 | Darienn Ferrer Delis | Santiago de Cuba |

That last row is three `CUB` ids for one `FIV` id — the same athlete
registered four times in total.

**Not every same-`(Birthdate, name)` cross-federation match is this.**
Grouping the whole archive this way, without the `BirthPlace` check, turns
up 249 groups spanning more than one federation. Most are not errors:

- **`GBR`/`ENG`/`SCO`/`WAL` pairs are FIVB's normal handling of UK dual
  representation (§9), not a duplicate-athlete bug.** Checked directly on
  one: Jake Sheaf's `118586` carries 19 team rows, every one `GBR`; his
  `124858` carries 108, a mix of `ENG` and `GBR` on the rows themselves. A
  new id for the Olympic-eligible half of a UK career, not a re-registration
  of the same thing twice.
- **`YUG`/`SCG` pairs against `SRB`** are a state dissolving mid-career
  (already in `ORPHAN_FEDERATIONS`), the same shape as any other transfer
  §6 already describes — not a data-entry duplicate.
- The rest need the same individual check the five Cuban records got before
  they can be called anything. `(Birthdate, name)` matching alone is a
  candidate list, not a finding — which is exactly why only five of the 249
  are reported above.

**An unaffiliated federation can carry the same fault with nothing at
stake.** `SMA` (§7) has 76 player records, one `Test`/`Test` aside. Of the
remaining 75, 30 fall into 13 name-and-`Birthdate` collisions the same way
as the table above — three of them tripled: Ashille Brooks, Kareem Brooks,
Julien Sponsper and Skyye Brooks each hold three ids apiece, all agreeing
on `Birthdate`. Collapsing each group to one person leaves roughly 58
distinct athletes, so **13 of 58** carry a duplicate — against **14 of the
roughly 12,080 distinct people** the same fault touches everywhere else
published, close to 200 times the rate. Worth being exact about the
consequence, though: **none of it reaches the site.** Across the whole
archive there is exactly one team row naming an `SMA`-coded player, and its
`Rank` is blank, so §3's never-played rule already drops it regardless of
how many times any one of these 75 records was entered.

**Handled in.** Nothing. Merging two FIVB player numbers is exactly the
judgement about a real person this pipeline does not make (§18 says the
same about its own duplicate), and `(Birthdate, name)` is a strong signal
for a candidate, not proof — the UK and dissolved-state cases above are
what a rule that merged on sight would get wrong. The ids in both tables are
specific enough to be a lookup rather than a search, which is what makes
this worth reporting rather than encoding.

---

## 21. A name field that holds two names and the word "or"

**What.** **50 of 131,180** player records carry an unresolved alternative
inside a name field — the data-entry equivalent of a shrug:

```
FirstName "Randolph or Randy"      LastName "Stoklos"
FirstName "Olivier or Philippe"    LastName "Rossard"
FirstName "Ilia"                   LastName "Ntimo Or Dimo"
```

**38 of the 50 are published**; §3's never-played rule drops the other 12. The
split between where the pair sits is the whole story, because the two halves
are not the same phenomenon:

| Pair sits in | Count | Published | What it means |
|---|---:|---:|---|
| `FirstName` | 41 | **38** | Overwhelmingly a given name beside the nickname the player competed under |
| `LastName` | 9 | **0** | Two transliterations of one surname — **all nine Greek** |

**The surname cases are a transliteration cluster, and none of them reach the
site.** `Ntompra or Dobra`, `Metousi or Metushi`, `Tserempei or Cerempei`,
`Gkouznta or Guzda` — Greek-alphabet names romanised two ways, with the
Greek-derived and the Albanian-derived spelling both typed into one field
rather than one being chosen. Ten of the fifty genuine records are `GRE`,
second only to `USA`'s sixteen, and nine of those ten are this.

**The published 38 are almost all nicknames — but not all, and that is what
stops a rule.** 35 read as a given name beside its short form: `Anthony or
Tony Cothron`, `Charles or Chuck Coulter`, `Emanuele or Lele Fracascia`. Three
do not:

| | Player | What the `or` is doing |
|---|---|---|
| 100157 | `Olivier or Philippe Rossard` | **Two different men under one player number** (§21a) |
| 100058 | `Takeshi or Satoshi Matsumoto` | One man. His name is **Takeshi** (§21b) |
| 100126 | `Mikiyo or Mikio Tada` | One man. His name is **Mikiyo** (§21b) |

For those three the `or` is not shorthand, and they do not even fail the same
way: one is two people wearing one record, and two are one person whose name
FIVB simply never resolved — where somebody else did. Both cases are reasons
not to write a rule. The first would delete a man; the second would be a
coin-flip on a question that has an answer.

### 21a. Rossard is not an unsettled name, it is two people

**Olivier Rossard and Philippe Rossard are two distinct French players**, which
the repository owner establishes from outside VIS — nothing in the archive says
so. That makes 100157 the exact inverse of §20: not one athlete spread across
two player numbers, but **two athletes collapsed into one**.

What VIS itself shows is consistent with it and adds the detail worth
reporting:

- **No `Olivier Rossard` and no `Philippe Rossard` record exists.** The archive
  holds eight names containing "rossard"; three are other people entirely
  (`Frossard`, `Brossard`) and the four real Rossards — Nicolas, Thibault,
  Sophie, Quentin — are all born 1990 or later. Neither man has a record of his
  own to be confused with, so a reader has no way to discover the collapse.
- **The record carries no `Birthdate`**, which is the field that would
  otherwise separate two men sharing a surname.
- **It has exactly one team row**: Cap d'Agde 1991 (`MCAG1991`), 6th, partnered
  with **Jean C. Gaston** (100156). The two ids are consecutive, so the pair was
  entered together — and only one of the two Rossards actually played it.
  Which one is a question only FIVB's entry list can answer.

**And that is Gaston's second broken partner.** He holds two rows in the whole
archive and neither names a partner correctly: this one, and `MRIO1989`, which
§18 shows crediting Marion Marquet — a woman who would have been eight years
old. One French player, two events, two different upstream faults on the person
beside him; §18 draws the conclusion.

### 21b. Matsumoto and Tada are one man each, and both names are known

The other two are the opposite case, and they are **answerable**. bvbinfo holds
a record for each, and each commits to one name where VIS offers two:

| VIS | bvbinfo | |
|---|---|---|
| 100058 `Takeshi or Satoshi Matsumoto` | [**Takeshi Matsumoto**](http://www.bvbinfo.com/player.asp?ID=788) | born 11 May 1969, Japan |
| 100126 `Mikiyo or Mikio Tada` | [**Mikiyo Tada**](http://www.bvbinfo.com/player.asp?ID=839) | Japan, no birth date either side |

**Both are the same records, beyond doubt.** Matsumoto's seven results match
ours exactly — every date, partner and placement:

| | bvbinfo | ours |
|---|---|---|
| 1987 | 2/17–22 Rio de Janeiro, Tatsukawa, 12th | `MRIO1987` 17 Feb, `... Tatsukawa`, 12 |
| 1988 | 2/20–28 Rio de Janeiro, Hiromichi Kageyama, 23rd | `MRIO1988` 20 Feb, Hiromichi Kageyama, 23 |
| 1989 | 8/4–6 Enoshima, Shunichi Kawai, 8th | `MENO1989` 4 Aug, Shunichi Kawai, 8 |
| 1991 | 2/12–23 Rio de Janeiro, Mikiyo Tada, 16th | `MRIO1991` 12 Feb, `Mikiyo or Mikio Tada`, 16 |
| 1992 | 7/28–30 Enoshima, Hiroshi Seki, 13th | `MENO1992` 28 Jul, Hiroshi Seki, 13 |
| 1993 | 7/29–8/1 Enoshima, Hiroshi Seki, 13th | `MENO1993` 29 Jul, Hiroshi Seki, 13 |
| 1994 | 8/4–7 Enoshima, Hiroshi Seki, 13th | `MENO1994` 4 Aug, Hiroshi Seki, 13 |

Tada's three match the same way, including the Rio row where the two men played
together — bvbinfo lists Matsumoto's partner as "Mikiyo Tada" and Tada's as
"Takeshi Matsumoto", resolving both records from either direction.

**And the exact roster match is why the name carries weight, not in spite of
it.** §6d sets the standard: bvbinfo's rosters match FIVB's, errors included, so
it can never corroborate a roster — but it *can* corroborate a field where it
disagrees with VIS, because agreement there cannot be an echo. The rosters here
agree completely, which fixes the identity of the two records and proves
nothing else. The **name** is the one field where the two sources part company:
where FIVB writes two names and a conjunction, bvbinfo writes one. Whatever
resolved it is not visible from here, so this is evidence and not proof — but
for Matsumoto it comes with a birthdate that agrees to the day.

So the reportable form is unusually strong: not "this record is ambiguous"
but "this record is Takeshi Matsumoto, born 11 May 1969, and here are his seven
results and an outside record agreeing on all of them."

**A naive scan for the word overcounts by ten, and the false positives are
instructive.** Searching for a standalone `or` returns 60, not 50. **Or** is an
ordinary Hebrew given name — seven `ISR` records carry it (`Or Osipov`, `Or
Covo`, `Or Podgorni`), one Canadian and one Israeli carry it as a *surname* —
and `L'Or Ngon Ntame` (CMR) and `Thongsai-or` (THA) put the letters against an
apostrophe and a hyphen. Requiring a letter on both sides of a spaced `or`
(`/\p{L}\s+or\s+\p{L}/iu`) separates the two exactly; a plain word-boundary
test does not.

**Handled in.** Nothing, and unusually this was checked rather than assumed.

*Search already reaches both halves.* Running the published index through
`searchPlayers` for all 38 players under **both** readings of their name — 76
queries, `Randolph Stoklos` and `Randy Stoklos` alike — returns the right
player as the **top hit every time, 76 of 76**. §6.5's scattered-token match is
why: it indexes every word of a name separately, so the intervening `or`
costs nothing and neither half is privileged.

*The graph label never carries the pair.* Nodes are drawn with `short`, which
is the surname — `Stoklos`, `Rossard`, `Matsumoto`. There is nothing to fix
there.

So the only thing a rule could change is the string on the card, and FIVB's own
string is the better one: for 35 records it is a name and its nickname, and for
the rest it is the archive being visibly unsure rather than quietly wrong.
Rossard is the case that settles the argument — a rule that picked a half there
would not be choosing between two spellings of a man, it would be **deleting
one of two men** (§21a), and neither half of that name is safe to publish
alone. Matsumoto and Tada settle it from the other side: their names *are*
knowable, and the answer came from outside VIS (§21b) — precisely where a rule
reading the string could never have reached.

**And the two halves do not mean the same thing from one record to the next**,
which is what makes any positional rule unsound rather than merely risky. Take
the first half and you get Takeshi and Mikiyo, both correct — and `Randolph
Stoklos`, a man who competed for a decade as Randy. Take the second and you get
Randy, correct — and Satoshi and Mikio, both wrong. The first half is the legal
name in the 35 nickname records and the correct name in these two; the second
is the competing name in the 35 and a misspelling in these two. No position
wins, because the syntax is one operator standing in for several different
uncertainties.

Better reported than rewritten, and the three cases ask FIVB for three
different things: 100157 to be **split**, because only FIVB can; 100058 and
100126 to be **resolved to the name already known**; the nine Greek surnames to
be **decided**, because FIVB holds the original spelling and we never will.

---

## 22. `...` is a placeholder for a name nobody knew

**What.** **37 of the 131,187** player records carry a `FirstName` of exactly
`"..."` — three literal full stops where a given name should be. **30 of them
publish.** Every one is a low-numbered record from the hand-entered seasons and
none carries a `Birthdate`:

```
FirstName "..."   LastName "Grimalt"        CHI    4 tournaments
FirstName "..."   LastName "Tatsukawa"      JPN    1 tournament
FirstName "..."   LastName "Grandvuillemin" FRA
FirstName "..."   LastName "Ojeda"          ARG    (two separate records)
```

It is the same era and the same shape as §18's mis-resolved entries: somebody
holding a paper entry list with a surname on it and no more, filling the field
with a mark that means *missing* rather than leaving it empty.

**It was not inert, and the sort is the worst of it.** The graph was always
right — `shortName` draws the surname, so nodes read `Grimalt` — which is
exactly why this survived: the visible half of the site looked fine.

| Where the full name is used | Before |
|---|---|
| Card heading, every search row | `... Grimalt` |
| `initials()` for the avatar | `.G` — the dot taken for a given-name initial |
| Any alphabetical ordering | `.` sorts before every letter, so **all 30 sit at the head of the archive** |

That last one is the reason to fix rather than document. The first thirty names
in an alphabetical listing of the archive — 12,096 players at the time — were
thirty records with no name.

**Handled in `blankUnknownName` (`ingest/build.ts`).** A name field that is
nothing but dots is blanked before the parts are joined, so `... Grimalt`
publishes as `Grimalt` and takes the single-name path the archive already has
for mononyms — the initials become `G`, and the sort puts him among the Gs.

**Tested on the whole field, never stripped as a substring**, which is the only
real risk here. **536 records carry a single dot inside a genuine name** —
`N. Aihara`, `Jean C. Gaston`, `Christopher St. John "Sinjin" Smith`,
`Adam "A.J." Johnson` — so a rule that deleted dots instead of testing the field
would damage 536 names to repair 37. Both directions are asserted against the
published artifact, and each fails a different test.

**Not to be confused with the other dots.** Three fields contain an ellipsis
character as *encoding damage* inside a real surname — `M…Ttus` (almost
certainly Möttus) and `B…Hme` (Böhme), plus a `TeamName` of `YU..N`. Those keep
their letters, so the whole-field test never reaches them, and they are a
different fault: a mangled character, not a missing name.

---

## 23. The gender letter in a tournament code is not always the gender

**What.** FIVB's tournament `Code` is the archive's only durable public
identifier, and it reads as gender letter, venue, season: `WBUS2026` is the
2026 women's Busan event, `MPAR2024` the men's draw in Paris. It is populated
and unique on all **1,688** qualifying tournaments.

**Two of them do not follow it**, and the two break it differently:

| Code | What it actually is |
|---|---|
| `Rio2016M` / `Rio2016W` | The 2016 Olympic tournaments, with the gender letter at the **end**. Read the first character and both are men's events. |
| `WWRS2022` | Warsaw 2022 Futures — a field of **54 men**, every one of them published in a men's slice, under a `W`. VIS's own `Gender` on that tournament is 0. There is no `MWRS2022`; the season's other Warsaw Futures is coded `MWAR2022`/`WWAR2022`. |

So the first character is right on 1,686 of 1,688 tournaments, which is exactly
the failure shape worth writing down: a rule that works on 99.88% of the
archive and is silently wrong on the Olympics.

**The data is right; only the code is wrong.** VIS returns a `Gender` field on
the tournament itself — the same 0/1 encoding a player carries — populated on
all **9,272** tournaments it holds, and it has both of these correct:
`Rio2016W` is 1, `WWRS2022` is 0. So this is a naming quirk in one field, not
a mislabelled event.

**Read from there, and published on the classification.**
`classifications/*.json` carries a `gender` taken straight from that field,
because a classification is read on its own — see `ClassificationFile` in
`shared/schema.ts` for why the file is deliberately self-contained.

Cross-checked against the archive: for all 1,608 tournaments with a published
field, VIS's gender is the same as the gender the majority of that
tournament's players are published under. The two agree everywhere, including
on §18's three mislabelled team rows, which are individual players filed under
the wrong gender rather than events.

---

## 24. A legend's number, entered twice a week for two seasons

**What.** Shelda Kelly Bruno Bede (100926, BRA-W, born 1973-01-01) is a real
Olympic silver medallist whose career is otherwise exactly what it should be —
partnered with Adriana Behar through 2006-07 and Ana Paula Connelly through
2008, finishing where that pairing finishes. Her younger sister, Shaylyn Kelly
Bruno Bede, has her own player record too: **103655**, BRA-W, born
1981-12-12, same birthplace. Nothing in the player table is merged.

The fault is in the **team-entry rows**, and it is dated, not archival —
checked live against VIS today with `GetBeachTeamList`, not just the
published tree. 27 rows across 2006-2008 name `NoPlayer1=100926` alongside
Agatha Bednarczuk (115287), a partnership that does not appear in any other
season and that the age gap alone makes implausible as Shelda's own: Agatha's
FIVB debut-era results are a 22-year-old's, not a 33-year-old Olympic
medallist stepping outside her established partnership at both ends of it in
the same weeks.

**Proof that needs no outside source.** At 23 of the 27 events, `100926`
carries *two* team rows the same week — one with her real partner finishing
where that pairing belongs, and a second with Agatha finishing nowhere close.
One player cannot enter a tournament twice under two different partners, so
whichever row is real, the other names the wrong athlete:

| Tournament | Season | Real partner | Real finish | Agatha-partnered finish |
|---|---:|---|---:|---:|
| `WSTA2006` | 2006 | Behar | 2nd | Quota |
| `WGST2006` | 2006 | Behar | 17th | 17th |
| `WRHO2006` | 2006 | Behar | 5th | Quota |
| `WSHA2006` | 2006 | Behar | 5th | Quota |
| `WMOD2006` | 2006 | Behar | 5th | Quota |
| `WFOR2007` | 2007 | Behar | 4th | 13th |
| `WKRI2007` | 2007 | Behar | 9th | Quota |
| `WKLA2007` | 2007 | Behar | 9th | Quota |
| `WBER2007` | 2007 | Behar | 9th | Quota |
| `WMTR2007` | 2007 | Behar | 3rd | 13th |
| `WSTA2007` | 2007 | Behar | 17th | Quota |
| `WPAR2007` | 2007 | Behar | Quota | Quota |
| `WWAR2007` | 2007 | Behar | 2nd | Quota |
| `WSEO2007` | 2007 | Behar | 7th | 17th |
| `WSEN2007` | 2007 | Behar | 5th | 41st |
| `WGUA2008` | 2008 | Connelly | 3rd | **2nd** |
| `WSTA2008` | 2008 | Connelly | 4th | Quota |
| `WPAR2008` | 2008 | Connelly | 9th | Quota |
| `WBER2008` | 2008 | Connelly | 5th | Quota |
| `WSTJ2008` | 2008 | Connelly | 1st | Quota |
| `WBCN2008` | 2008 | Connelly | 5th | Quota |
| `WOSK2008` | 2008 | Connelly | 5th | 13th |
| `WSEO2008` | 2008 | Connelly | 2nd | Quota |

`WGUA2008` is the sharpest single row: two Brazilian pairs on the same
podium chase, one 3rd and one 2nd, and VIS's `NoPlayer1` names Shelda for
both. `Quota` is VIS's own `Rank -2`, elimination via a confederation quota
(§3) — a real, played entry, not the stale pre-tournament registration §3
describes, which would carry `Rank 0`. Every Agatha row above has a played
result, several of them good ones, so this isn't a withdrawn partner's row
left behind; it's a second team that actually competed, credited to the
wrong athlete.

**Four more rows carry no companion entry** — `WALA2007`, `WMRS2007`,
`WESP2007`, `WSHA2007` — because Shelda simply didn't play those weeks. They
aren't provable the way the 23 above are, but they share every other
fingerprint: same wrong id, same partner, same three-season window, so
there's no reason to treat them differently.

**Wider than 2006–2008.** Measured again on 8 November 2026 over the
published events: `100926` holds two live teams with different partners at
**47** events, 2001–2008. The 25 with Agatha are the rows above; the other 22
are earlier, beside Behar the same week, with Renata Ribeiro (12, 2003–2004),
Damasio Soares (6, 2005), Ana Paula Connelly (2, 2005), Maria Clara Salgado
(1, `WFOR2001`) and Tais Jesus (1, `WVIT2002`). The fingerprint is the same —
one of each pair placed where Behar/Shelda belongs — and two are sharp: at
`WMIL2004` Behar/Shelda won and Renata/"Shelda" was 2nd, and at `WOSK2005`
Behar/Shelda were 3rd and Connelly/"Shelda" won. VIS's team names carry it as
well ("Adriana Behar/Shelda" and "Renata/Shelda" in one field). Whose
results the earlier 22 are is not provable from VIS; 103655 holds no team
rows at all.

**Why 100926 and not 103655.** The same failure mode as §18's Marion Marquet
row: whoever keyed in a "Bede" partnered with a rising Agatha Bednarczuk had
two records to choose from, one of them a household name in Brazilian beach
volleyball and one of them not, and reached for the one they recognised.

**Handled in.** Nothing. Both ids are real, distinct, and already correctly
detailed in VIS — this isn't the guesswork §20 and §18 describe, where the
right id is unknown or doesn't exist. It's still 27 specific rows on someone
else's number, and reassigning them is FIVB's correction to make, not a
judgement this pipeline should make about which of two sisters played which
match. The consequence on the site is real, though: Shelda's tournament count
and her graph edge to Agatha are inflated by these rows, and Shaylyn — who
qualifies for a published career by every rule this pipeline applies to
anyone else — doesn't appear on the site at all, because every result that
should be hers is filed under her sister's number.

---

## 25. Where and when a tournament was played, and the two rows that lie

**What.** `BeachTournament` carries `CountryCode`, `CountryName`,
`StartDateMainDraw` and `EndDateMainDraw`. Measured on the 1,688 qualifying
tournaments, 2026-09-08:

| Field | Populated | Note |
|---|---:|---|
| `CountryCode` | 1,688 (100%) | **already ISO-3166-1 alpha-2** — `AU`, `CH` |
| `CountryName` | 1,688 (100%) | the country in full |
| `StartDateMainDraw` | 1,688 (100%) | |
| `EndDateMainDraw` | 1,688 (100%) | |
| `City` | **0** | empty on every row |
| `Venue` | **0** | empty on every row |
| `DefaultCity` | 331 (19.6%) | see §6.7 |

**`CountryCode` needs no lookup, and that is worth saying out loud**, because
the other country-ish field in this archive does: a team row's
`FederationCode` is FIVB's own three-letter code and `countries.ts` exists to
map it. The tournament's is ISO-2 as it stands, so a flag is one string away.
79 distinct countries across the archive.

**Eight rows are not a country.** They carry the literal string `01` in *both*
`CountryCode` and `CountryName`:

| Code | Event |
|---|---|
| `MU212008`, `WU212008` | Brighton |
| `MU212009`, `WU212009` | Blackpool |
| `MLON2013`, `WLON2013` | London |
| `MBRI2026`, `WBRI2026` | Bridlington |

All four venues are British, which makes the intended value obvious and the
correction still not ours to make: §9 has FIVB unable to tell the UK home
nations apart by country code at all, so a collapse to `GB` may be exactly
what was being avoided. `countryCodeFor` in `ingest/build.ts` publishes null
for anything that is not two letters — the shape, not a list of known-bad
values, so the next junk value is caught rather than let through.

**One tournament ends before it begins.** `MOST1995`, Ostende:
`StartDateMainDraw` 1995-09-17, `EndDateMainDraw` 1995-08-19 — a span of
**-29 days**. One row in 1,688, and published as-is: a floor of zero here
would bury the only evidence the row is wrong, so anything drawing a date
range decides for itself what to show when the span is negative.

**Long spans are not the same kind of thing.** Thirteen events run longer than
nine days and every one is legitimate — Beijing 2008 at 15 days, London 2012
and Rio 2016 at 12, Athens 2004 at 11, Rio 1991 at 11. That is the Olympic
fortnight, not corruption, so no upper bound belongs here either. The median
across the archive is 3 days, which is the ordinary four-day tour week.

**`StartDateQualification` is the day an event really opens**, and six rows put
it after the main draw. Measured 2026-09-21 over all 9,276 tournaments VIS
returns: 2,759 carry a qualification date, and on the 1,688 this project
publishes it is 1,456 (86.3%). Qualification runs a day before the main draw
on most of them, two days on 183, and the same day on 37.

Six rows record it *after* the main draw opens:

| Row | Qualification | Main draw | Off by |
|---|---|---|---:|
| `MCC10EUE` Illichivsk 2010 | 2020-01-10 | 2010-09-05 | 3,414 days |
| `MCC10EUF` Yantarniy 2010 | 2020-01-10 | 2010-07-25 | 3,456 days |
| `NITA0120` Caorle 2020 | 2020-09-27 | 2020-08-28 | 30 days |
| `NESP01` Madison Beach Volley Tour 2021 | 2021-06-27 | 2021-05-28 | 30 days |
| `NQAT0316` Doha 2016 | 2016-02-10 | 2016-02-09 | 1 day |
| `NLTU0119` Klaipeda 2019 | 2019-08-17 | 2019-08-16 | 1 day |

**None of the six is a mis-paired draw.** Each comparison is between two
fields of one row, and the other draw of the same event is correct where it
exists — `WCC10EUE` qualifies 2010-09-04 for a 2010-09-05 main draw, against
its men's twin's 2020. The two 2010 rows carry the *identical* wrong date,
which reads as one edit rather than two typos.

**None of the six can reach the published tree either.** Both 2010 rows are
CEV events (`OrganizerType` 2) and the other four are National Tour
(`Type` 15), so `tierFor` excludes all six whatever their dates say — the last
of them under the rule that drops Type 15 even when `OrganizerType` claims
FIVB (§2). They are recorded here because the field is now read, not because
they are in anything.

**Handled in.** `countryCodeFor` and `spanFor` in `ingest/build.ts`, published
on `TournamentMeta` as `country` and `span`; `eventStart` takes the *earlier*
of the two start dates rather than trusting qualification, so a row like these
dates from its main draw if the tier allowlist ever widens to admit one.

---

## 26. `BeachTeam.Status`: four documented values, two more that occur, and the one that took a team off a page

**What.** Every team row carries a `Status`. VIS documents 0 to 3 as the
`BeachTeamStatus` enum of its web service documentation
([BeachTeamStatus.html](https://www.fivb.org/VisSDK/VisWebService/BeachTeamStatus.html));
4 and 5 occur and are not in it. Measured over the whole archive on
7 December 2026, 207,615 rows:

| `Status` | Rows | Placements | VIS's name | Shown as |
|---:|---:|---:|---|---|
| 0 | 168,716 | 138,361 | Registered | in the tournament |
| 1 | 8,559 | 0 | Deleted, "the team has been deleted" | not shown |
| 2 | 24,508 | 0 | Withdrawn | withdrawn |
| 3 | 4,060 | 0 | WithdrawnWithMedicalCert | medical certificate |
| 4 | 1,040 | 0 | *not documented* | **late withdrawal** |
| 5 | 732 | 8 | *not documented* | unread — not shown |

**How each was read.** First by putting FIVB's own entry list for one event
beside what VIS returns for it, because the enum page was not found until
7 December. Corigliano Rossano 2026 (`MCOR2026`, tournament 9149) on
10 September: 45 rows at 0 against the 12 main draw, 16 qualification and 17
reserves their page showed; three each at 2 and 3 against their three
withdrawals and three medical certificates. The enum agrees with all of that.

**What the enum corrected.** 1 had been read as an entry superseded by a
later one, since FIVB lists such rows nowhere and they never carry a
placement. "Deleted" is the documented meaning, and the difference shows on
Itapema 2026 (`MITAPE26`): five rows at 1 — Huerta/Gavira and four Chinese
pairs — with no later row for any of them. FIVB's page for that draw on
7 December listed 24 + 16 + 60 = 100 teams, the rows at 0, and 7 withdrawn,
the rows at 2 and 3, and none of the five; this site matches it. A
third-party site reading the same rows, fivb.12ndr.at, lists status-1 teams
as withdrawn. Note too that FIVB's newer page gives "Withdrawn" as the reason
for its rows at 3, where the September page said medical certificate; the
enum is why this site keeps saying so.

**The one this cost.** On 15 September the site's Corigliano list dropped
from 40 entered to 39 while its withdrawals held at 7 and 4. Nothing had
withdrawn — team 3174416, Ulisse/Spadoni, had moved from `Status` 0 to 4, a
value the ingest lumped in with 1 as "superseded, don't publish". So a pair
readers had seen entered the day before was simply gone, with no row saying
why. On the 17th their page showed the pair under withdrawals with the reason
**"Late"**. Archive-wide, 4 holds 932 rows in qualifying tournaments from
2015 to 2026 (306 of them in 2019) and not one has a placement — the shape a
withdrawal has and nothing else does.

**Handled in.** `entryStatus` in `ingest/build.ts` reads 0, 2, 3 and 4 and
returns null for everything else; the entries loop in `ingest/main.ts` counts
what it dropped and logs `entries      not published: status 1 ×N, status 5
×M`, so the next unread value shows up in a run log rather than as a team
missing from a page. Published as `WithdrawalReason` `'late'`, shown as
"Late" with "withdrawal" for screen readers.

**Still open.** What 4 and 5 mean in FIVB's own terms, since the enum stops
at 3 (5: 732 rows, 8 placed, none seen moving live); and the
`StatusDate`/`StatusText` that would give the date and FIVB's own words, which
VIS withholds, as it does `DeletedDT` — see survey §1.5 and the FIVB email,
request 5.

---

## 27. One player, two live entries, and no way to tell which is real

**What.** On the Beach Elite Itapema 2026 women's list (`WITAPE26`,
tournament 9583) Toni Rodriguez holds two entries, both `Status` 0: team
3178458 with Martinez and team 3178477 with Harward, registered minutes
apart (`Version` 4355117 and 4355125). Neither has entry or technical points.
The site published both, so the page's entered count is one team higher than
the field can be.

**Why it is not filtered.** `Status` 1 is how VIS marks a deleted team (§26),
and neither row has it. The obvious rules — keep the
later registration, or the earlier — are both wrong about as often as right.
Measured over the 1,614 published played events on 8 November 2026: a player
held live entries with two *different* partners 142 times, and the placings
went to the later registration 57 times, the earlier 39, neither 23 and both
23. A further 7 are the same pair twice, which the aggregation already folds
into one partnership.

**"Both" is a data error, not two partnerships.** A player cannot be on two
teams in one draw. All 23 are one record, Shelda Bede (100926), placed with
Adriana Behar and on a second team the same week — at Fortaleza 2007
(`WFOR2007`) 4th with Behar and 13th with Agatha. That is §24, and it is
wider than §24 first recorded; see there.

**Handled in.** `playersEnteredTwice` in `ingest/build.ts` finds them on each
upcoming list, and the entries loop in `ingest/main.ts` logs each one —
`entries      entered twice, FIVB lists both: WITAPE26 Toni Rodriguez
(187527) with …` — and publishes the list as FIVB has it. When FIVB resolves
it, one row moves to `Status` 1 or a withdrawal, and the next refresh follows.

**Still open.** Nothing for upcoming lists: a player entered twice will very
likely withdraw one, so the page does not need to say so.

---

## 28. Four results under a player number that does not exist

**What.** Four team rows name player `103902`, and VIS has no such player:
`GetPlayer` answers `NoData` for it, and the full player list (133,202 records
on 9 November 2026) does not contain it. The team's own `Name` at Cagliari 2004
reads `"???/Maria Clara"`, so whoever keyed the row did not know the name either.

| Event | Code | Partner | VIS rank | bvbinfo |
|---|---|---|---:|---|
| Catania 2002 | `WCAT2002` | Maria Clara Salgado | 3 | not on its FIVB lists |
| Fortaleza 2004 | `WFOR2004` | Tatiana Minello | 25 | Talita Antunes / Tatiana Minello, 25th |
| Cagliari 2004 | `WCAG2004` | Maria Clara Salgado | 2 | Talita Antunes / Maria Clara Salgado, 2nd |
| Rio de Janeiro 2004 | `WRIO2004` | Tais Jesus | −2 (quota) | Talita Antunes / Tais Jesus, CQ |

They are Talita Antunes's. Her record is **`103892`** — one digit from
`103902` — and holds no row at any of the four, and bvbinfo names her at three
of them beside the same partner, in the same place (tournaments 1431, 1495 and
1457 there). The owner found it from the Cagliari page, whose podium has no
second place.

**What it does here.** A row with no player record cannot be drawn: there is no
node for `103902`, so the Cagliari page lists 1st, 3rd and 4th, Talita's card is
four events short, and neither Maria Clara nor Talita shows Cagliari 2004 or
Catania 2002 on a timeline. Maria Clara's tour silver from Cagliari was still
counted until the medal tallies moved onto the classifications (#220).

**Not the only one.** Over the published events, 19 played team rows name 12
player numbers with no record (9 November 2026): `103902` ×4; `116619`,
`102987`, `118282`, `116665`, `103168` ×2; `104877`, `119807`, `103457`,
`104121`, `105035`, `103169` ×1. Only `103902` has been traced to its player.

**Handled in.** Nothing, for the reason §24 gives: the fix is four `NoPlayer1`
values pointed at a record that already exists, and that is FIVB's correction
to make. Reported in the email (`docs/fivb-email.md`).

---

## 29. Notes to the record keeper in the short-name field

**What.** `TeamName` is the short name a player competes under — "Malosa",
"R.Khani". On 23 of the 133,347 player records (12 November 2026) it holds a
note from whoever was cleaning the table instead:

| Note | Records | Federation |
|---|---|---|
| `Duplicate of …` and variants, naming the record to keep | 120009 → 153755; 132510, 134861, 159250 → 134594; 136752 → 142755; 145972 → 152745; 153541 → 153542; 159246 → 152758; 168554 → 174373; 174371 → 168562; 174378 → 168552 | IRI |
| `DUPLICATE - DO NOT USE! `, naming none | 190158 | HUN |
| `TO BE DELETED` | 188387, 188403, 188404, 188405 | ITA |
| `WRONG` | 177090, 193827, 213474 | BIZ |
| `wrong`, on a record whose name is `wrong data` | 147030 | PNG |
| `Wrong DOB` | 168510 | DOM |
| `Error - delete user` | 161817 | CAY |
| `###DO NOT USE###` | 161781 | TUV |

So the cleanup was decided and labelled, and then not carried out: every record
is still live, and the eleven `Duplicate of` notes each point at a record that
exists. Two of those pairs disagree on the birthdate they were meant to share:
120009 says 1983-07-10 and 153755 1983-07-11, and 159246 1998-05-10 and 152758
1998-05-18. The other nine agree.

**The one that reaches a page.** Saaga Malosa's only result we publish, 9th at
the Cook Islands 1-star in 2020 (`MCOK2020`) beside Ampelosa Luka, sits on
161781, the record marked `###DO NOT USE###`. The note names no record to keep,
but 190081 is the same name in the same federation (`Malosa`, born 1998-02-14
against 161781's 1997-02-14), and holds no result. Following the note would
mean deleting the record with the history on it. Until #230 the note was also
his label on the TUV men's graph, his card and his search entry. None of the
other 22 records carries a result we publish.

**Handled in.** `isEditingNote` in `ingest/build.ts` (#230) treats a
`TeamName` matching `duplicate`, `do not use`, `to be deleted`, `delete user`
or `wrong` as whole words as blank, so the label falls back to the surname.
Over the full player list it matches these 23 records and nothing else.

**Still open.** Whether 161781's row should move to 190081 before either is
removed, and which birth year is right. FIVB's to settle; reported in the email.

---

## 30. The same team entered twice, identically

**What.** On the Beach World Series Dubai 2027 lists (`MDUB2027`, tournament
9584; `WDUB2027`, 9585) five teams are held twice: two rows under consecutive
team numbers, both `Status` 0, and equal in every field an entry list reads —
federation, `Type`, and no entry or technical points on either. Men:
Boermans/de Groot (3178621, 3178622) and Luini/Immers (3178623, 3178624).
Women: Cao/Dong (3178606, 3178609), Kadeliye/Qi (3178610, 3178613) and
Michelle/Corrales (3178619, 3178620). Their `Version`s run consecutively too
(4364188 then 4364189 for Boermans/de Groot), so each looks like one
registration saved twice. The same women's list shows FIVB's usual correction
beside them: Tina/Anastasija (LAT) on 3178625 at `Status` 1 and 3178626 at 0,
one row deleted as §26 describes.

**How widespread.** Over the archive (207,615 team rows, 7 December 2026),
209 rows repeat another row of the same pair on the same tournament in every
field an entry list publishes, across 122 tournaments. A further 268 pairs hold
two rows that *differ* — entered and withdrawn, two routes, two sets of
points. Those are not this, and are left as §27 leaves a player's two entries.

**What it did.** Both Dubai pages listed the five teams twice and counted
them: "34 teams entered" where 32 had, and 22 where 19 had. Nothing else was
affected. Partnerships already fold a pair's rows on one tournament into one
(the 7 same-pair cases §27 mentions), and none of the 1,614 published
classifications lists a pair twice.

**Handled in.** `aggregateEntries` in `ingest/build.ts` (#256) lists a row that
repeats one already listed — same pair in either order, federation, points,
route and state — once, and the run log counts them: `entries  209 rows
repeating one already listed, listed once`. Rows that differ in any of those
are all kept.

**Still open.** Which row of each twin FIVB means to keep, or whether to set
one to `Status` 1 as it does elsewhere. FIVB's to settle; reported in the email.

---

## 31. A set's length is the clock's, and sometimes ten times over

**What.** `DurationSet1` to `DurationSet3` on `BeachMatch` are seconds, and run
on while play is stopped. Cruz/Brasher v Xue/Xia at Paris 2024 (439326) has
1,092, 1,144 and 4,792: 18, 19 and 80 minutes. FIVB's report of the same match
(`NoDocumentReport`) gives 19, 20 and 13 of playing time, from 22:03 to 0:05.

**How widespread.** Of the 74,623 matches played since 2005 that we publish
(1 January 2027), 57 have a set of over an hour. 39 are on a day when another
court at the same venue has one too, which is what a stop for weather looks
like. The longest of those comes to 249 minutes (St. Petersburg 2015).

**The ones that are wrong.** Six have every set long, on a day when no other
court does, and read as ordinary sets when divided by ten:

| Match | Event | Score | Minutes in VIS |
|---|---|---|---|
| 270772 | Xiamen 2019, men | 19-21 14-21 | 195, 119 |
| 378427 | Itapema 2023, women | 14-21 11-21 | 163, 150 |
| 379121 | Saquarema 2023, men | 21-17 18-21 15-12 | 216, 225, none for the third |
| 420213 | Saquarema 2024, women | 16-21 15-21 | 176, 185 |
| 524951 | Xiamen 2026, men | 21-13 21-10 | 168, 148 |
| 524778 | Xiamen 2026, women | 21-12 21-17 | 150, 184 |

On the first five VIS also holds later matches on the same court, at ordinary
lengths, scheduled before the long one could have ended. 524778 was the last on
its court, so nothing there contradicts it, but the longest of the other 47
matches that day took 62 minutes. Other sites show it as 334 minutes.

505302 (Doha, under 18, 2025) has 482, 6 and 3 minutes for 12-21 21-15 15-8,
which is some other slip. 214913 (Monaco 2017) has 15 and 300 for 21-11 21-15,
and nothing says which it is.

**Handled in.** `minutesOf` in `web/src/lib/live.ts` shows the clock's total up
to five hours and nothing past it, which leaves out these eight and no stop
that another court confirms. Reported in the email.

---

## 32. An Olympics' attacks are counted twice

**What.** `GetBeachStatisticList` gives each player's attacks as `SpikeTotal`,
the sum of `SpikePoint`, `SpikeFault` and `SpikeContinue`: a point, an error, or
the rally went on. At the Olympics the third is filed with every attack in it,
so the sum counts the first two twice. Cruz in the Paris quarterfinal 439326:

| | Points | Errors | Went on | Total |
|---|---|---|---|---|
| VIS | 14 | 3 | 25 | 42 |
| FIVB's own match report | 14 | 3 | 8 | 25 |

Left alone it turns her 56% into 33%.

**How widespread.** All 212 matches with statistics in the four draws of Tokyo
and Paris, for every player, and no other of the 213 events that have any
(1 January 2027). Against the printed reports of 34 matches, 2019 to 2024, the
corrected figures give every player's points and attacks exactly in 32, and
differ by one point for one player in the other two.

**What else is missing, and looks like a zero.**

- **Digs.** 2,516 matches up to 2022, all there are but Tokyo's, and 89 since have
  none for any player.
- **Errors.** Tokyo has none in attack; neither Olympics has any in reception.
- **Most of the match.** 23 matches account for under two thirds of the points
  played, the least of them for one attack in 78 points. A 24th, 334430 (Warsaw
  2021), has its serves and no kill.

The 23: 202767, 216933, 217366, 217370, 218345, 218393, 273540, 273588, 274523,
274533, 321368, 345197, 359370, 372361, 372372, 378498, 462394, 493520, 505394,
525683, 525684, 525725, 543651.

**Handled in.** `web/src/lib/matchStats.ts` takes the third figure as the total
where it is at least the other two together for every player of an event, and
shows nothing for a match under two thirds. `MatchDetails.tsx` leaves the digs
out where there are none and names only the errors there are. Reported in the
email.

---

## Reporting these upstream

Most of the above is ours to work around. These are the ones worth raising with
FIVB if a channel opens up (see the contact address in `shared/site.ts`):

- **§1**, National Tour events carrying `OrganizerType` 1, which looks like a
  data-entry inconsistency rather than a deliberate classification.
- **§6**, whether anything in VIS records which federation an athlete
  represented and from when.
- **§7**, the `SMA` test records sitting in production player data.
- **§18**, three defects that share one symptom. The two players whose `Gender`
  contradicts the only event they ever played. A **duplicated athlete** —
  CRC 137511 and 137596 are one person, sharing a birthdate and a partner, with
  `FirstName` and `LastName` **transposed** between the two rows; that
  transposition is the useful part, because a swapped name pair sharing a
  birthdate is mechanically detectable across the whole player table, so it
  points at the others rather than only this one. And a **team row crediting the
  wrong athlete**: `MRIO1989` names Marion Marquet (101084, born 1981-01-28),
  who would have been eight, and whose only other event is eleven years later —
  two independent reasons, so the case survives if it turns out to be the
  birthdate that is wrong. She is also the only Marquet in the archive with any
  beach appearance, which is likely why the row landed on her. Two unused
  records look like the intended targets and are worth checking against the
  original entry list: **Luc Marquet** (111850, M, FRA, 1970-04-15) for the
  partner slot, and **Jean-Christophe Gaston** (111846, M, FRA, 1970-05-19),
  which appears to be a duplicate of the 100156 record on the row.
- **§19**, the three tournament codes whose year contradicts their own dates —
  `WCAR1991` played in 1994, `MCAP2023` and `WCAP2023` in 2020 — and
  `MRIO1996`, dated 1–2 January 1996 when it was played 8–11 February 1996.
- **§6.5**, names shouting in all capitals or carrying a nickname inside the
  surname field — `Ramos Alexandre "Tande" Samuel` is one person, one field.
- **§6.5a**, the six player records whose name field carries `SUSPENDED`, five
  of which have lost their `TeamName` to it — Tim Hovland's short name in VIS
  is currently the word "Suspended". The likeliest single-field fix in this
  whole list.
- **§6.6**, `BirthPlace` values that are dates, postcodes or internal merge
  notes rather than places.
- **§6.7 and §6.8**, championship editions whose names never say where they
  were held. A request rather than a defect report: a populated `DefaultCity`
  on the Olympics and the World Championships would retire two hand-maintained
  maps here and help every other consumer of the archive.
- **§20**, the same athlete held under two player numbers — 14 same-federation
  groups agreeing on name, federation and `Birthdate`, and five `FIV`↔`CUB`
  pairs corroborated by `BirthPlace`. Listed with ids, so each is a lookup
  rather than a search.
- **§21**, the 50 records whose name field holds two names and the word `or`,
  which are two separate requests:
  - **§21a is a defect and the sharper of the two.** Player 100157,
    `Olivier or Philippe Rossard`, is **two men under one number** — the inverse
    of §20 — and its single row, Cap d'Agde 1991 (`MCAG1991`) alongside Jean C.
    Gaston, was played by only one of them. FIVB's entry list for that event
    settles it and nothing on this side can. Worth raising beside §18's
    `MRIO1989`, because that is Gaston's *other* row and its partner is wrong
    too: both appearances of one player carry a different fault on the person
    beside him.
  - **§21b is two records with the answer already attached.** 100058 is
    **Takeshi** Matsumoto, born 11 May 1969, and 100126 is **Mikiyo** Tada —
    bvbinfo holds a record for each committing to one name, and every one of
    their ten combined results matches ours to the date, partner and placement.
    These need no investigation at FIVB's end, only the correction.
  - **The nine Greek surnames are a cleanup request.** `Ntompra or Dobra` and
    its eight siblings are one romanisation decision each, and FIVB holds the
    original spelling that would settle them. Note the ten false positives — the
    Hebrew given name **Or** — before scanning for these.
- **§22**, the 37 records whose `FirstName` is `"..."`. Worked around here, but
  worth raising for two reasons: an empty field would carry the same meaning
  without leaking a placeholder into every consumer's display, and 30 of these
  men played FIVB events — the entry lists that named them presumably still
  exist. Also in that neighbourhood, three fields where a character has been
  mangled rather than left out: `M…Ttus` and `B…Hme` read as Möttus and Böhme.
- **§23**, the two tournament codes whose gender letter is wrong. `Rio2016M`
  and `Rio2016W` carry it at the end rather than the start, and `WWRS2022` is a
  field of 54 men under a `W` — on an event VIS's own `Gender` field correctly
  calls men's. So it is a rename rather than a data correction, and worth
  raising because the code is the identifier anyone outside VIS keys on.
- **§24**, 27 team-entry rows that credit Shelda Bede (100926) for tournaments
  her sister Shaylyn (103655) played, and 22 earlier same-week second teams on
  the same number (2001–2005) whose real player VIS cannot tell us. Both ids are real and already correctly
  detailed in VIS — unlike §18 and §20, nothing here needs FIVB to work out who
  a record belongs to, only to repoint `NoPlayer1` from one existing id to the
  other. 23 of the 27 are provable without any outside source: `100926` carries
  two team rows the same week, one with Shelda's real partner and one with
  Agatha Bednarczuk, and a player cannot enter a tournament twice.

- **§25**, two small corrections in the tournament record. Eight events carry
  the literal `01` where a country code belongs — `MU212008`, `WU212008`
  (Brighton), `MU212009`, `WU212009` (Blackpool), `MLON2013`, `WLON2013`
  (London) and `MBRI2026`, `WBRI2026` (Bridlington), all British venues, and
  all with `01` in `CountryName` too. And `MOST1995` (Ostende) ends 29 days
  before it starts: `StartDateMainDraw` 1995-09-17 against
  `EndDateMainDraw` 1995-08-19. Both are single-field fixes on named rows.

- **§28**, four team rows on player `103902`, a number VIS has no record of,
  that are Talita Antunes's (`103892`): Catania 2002, Fortaleza and Cagliari
  2004 (where the team is named "???/Maria Clara") and Rio de Janeiro 2004.
  bvbinfo confirms three. A repoint, as §24. And the wider list: 19 played
  rows on 12 numbers with no record, ids in the section.

- **§29**, 23 player records whose `TeamName` is a note to whoever maintains
  the table — `Duplicate of 134594`, `TO BE DELETED`, `###DO NOT USE###` — on
  records that are all still live. The sharp one is Saaga Malosa: the record
  marked `###DO NOT USE###` (161781) is the one holding his result, and the
  same-name record (190081) holds none and a birth year one later. Following
  the note as written would delete his history. Ids for all 23 in the section.

- **§30**, the same team entered twice with every field equal, under
  consecutive team numbers: five teams on the Dubai 2027 lists today (numbers
  in the section), 209 such rows on 122 tournaments across the archive. The
  fix FIVB already uses elsewhere would do it: `Status` 1 on one row of each.

- **§31**, six match lengths ten times too long, ids in the section, and one
  with sets of 482, 6 and 3 minutes. With a question: whether the clock runs on
  through a stop, and whether playing time is held anywhere.

- **§32**, every attack at the Tokyo and Paris Olympics counted twice in
  `SpikeTotal`, and 23 matches with statistics for only their first points.

Everything in this list is worked around already. Raising them is about the
archive being better for everyone reading it, not about unblocking this site.

**The draft introduction email now covers all of them.** `docs/fivb-email.md`
(task #12) carries every entry on this list in its "would a list of data issues
be useful" section, with the player and tournament numbers spelled out so each
one is a lookup rather than a search.

**If you add an entry here, add it there too.** This note used to say how many
were still missing, and that count went stale twice — it said three, then five —
because §18 and §6.5a were written on branches that merged independently and
each looked correct on its own. Naming the gap turned out to be less reliable
than closing it, so there is deliberately no number left to drift.
