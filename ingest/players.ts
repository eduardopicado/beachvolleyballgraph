/** Normalise VIS player identities independently of event aggregation. */
import type { Gender } from '../shared/schema.js';
import { toCentimetres, toKilograms, type VisRow } from './vis.js';
import { EXCLUDED_FEDERATIONS, FEDERATION_ALIASES } from './countries.js';

export interface Player {
  id: number;
  name: string;
  /** Short competition name, e.g. "Emanuel". */
  short: string;
  gender: Gender;
  /** FIVB federation code. A player's *current* federation — no history kept. */
  federation: string;
  dob: string | null;
  height: number | null;
  weight: number | null;
  /** Free-text birth place, `null` when VIS has none worth showing. */
  birthPlace: string | null;
}

/** A token that is a shout: letters, all of them upper case. */
function isShouted(token: string): boolean {
  const letters = token.replace(/[^\p{L}]/gu, '');
  return letters.length > 0 && token === token.toUpperCase() && token !== token.toLowerCase();
}

/**
 * Tidy the presentation of a name VIS holds untidily.
 *
 * Two fixes, both cosmetic, neither changing which characters a name is made
 * of. Measured over the 12,074 players we publish: 36 names carry a double
 * space, and 64 are typed entirely in capitals.
 *
 * **Capitals only when they carry nothing.** The rule is deliberately
 * whole-name rather than per-word, because a partly-capitalised name is using
 * the capitals to *say* something: "Katharina HETZENDORFER" and "MUKUNZI Christ
 * Ornel" mark the surname that way, which is the convention across much of
 * Europe and Africa and is the only indication of name order those rows have.
 * 66 published players are in that shape, and title-casing them would delete
 * the one useful signal in the row. Where every word shouts there is no such
 * signal to lose, so those are the only ones touched.
 *
 * **No particle lowering.** "ADLA MARINA TAVARES DE PINA" becomes "Adla Marina
 * Tavares De Pina" where Portuguese would write "de Pina". That is knowingly
 * left alone: the same "DE" is correctly capitalised in Flemish ("LOTTE DE
 * CLERCQ" is De Clercq), and "LE" three rows away is a Malaysian name rather
 * than a French particle ("OOI TIAN LE"). Guessing which is which needs the
 * player's nationality *and* their culture's convention, and getting it wrong
 * lowercases somebody's surname. Title case is never wrong-looking; it is only
 * ever less right than a human would manage.
 *
 * Initialisms are left verbatim, so "A.J." does not become "A.j.".
 */
export function tidyName(value: string): string {
  const collapsed = value.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';

  const words = collapsed.split(' ');
  const shoutable = words.filter((w) => /\p{L}/u.test(w) && !w.includes('.'));
  // A name of nothing but short words could be an initialism rather than a
  // shout, so require one substantial word before deciding it is one.
  const substantial = shoutable.some((w) => w.replace(/[^\p{L}]/gu, '').length >= 4);
  if (!substantial || shoutable.length === 0 || !shoutable.every(isShouted)) return collapsed;

  return words.map((word) => (word.includes('.') ? word : titleCaseWord(word))).join(' ');
}

/**
 * One word, lower-cased with each part capitalised.
 *
 * A part starts at any letter not preceded by another letter: Hsin-Tung,
 * D'Almeida, O'Brien — and also `(Urss)` and `Aktau,Kazakhstan`, which the
 * narrower "start, hyphen or apostrophe" rule this replaces got wrong. FIVB
 * stores "Poltana (URSS)" and "AKTAU,KAZAKHSTAN" as single space-free tokens;
 * lower-casing them and then only capitalising after the three characters that
 * rule knew about published "Poltana (urss)" and "Aktau,kazakhstan", which
 * reads as a different mistake from the shouting it was fixing.
 */
function titleCaseWord(word: string): string {
  return word.toLowerCase().replace(/(?<!\p{L})\p{L}/gu, (letter) => letter.toUpperCase());
}

/**
 * Where a player was born, when VIS holds something worth showing.
 *
 * `BirthPlace` is one free-text field with no separate city or country, filled
 * in by hand at a couple of hundred federations, and it holds four conventions
 * at once: "Curitiba, PR", "Berlin", "Juiz de Fora (BRA)",
 * "Resende-Rio de Janeiro". None of that is fixable — nothing separates a city
 * from a province, and nothing says which country a bare "Portland" is in — so
 * the value is published verbatim apart from the tidying below.
 *
 * It is far cleaner than it first looks. Measured over the 6,543 published
 * players who have one (8 Nov 2026), 16 contain a digit and **7 are unusable
 * (0.11%)**. The rest of the 16 are only suspicious rather than wrong:
 * "Paris 14e", "Praha 4", "Sèvres (92)" and "St Brieul (12)" are
 * arrondissements and department numbers, which are real answers to where
 * somebody was born. Rejecting anything containing a digit would throw all of
 * those away to catch the seven records that are actually broken, so the rules
 * are narrow and each one names its cases:
 *
 *  - a date in the birth *place* field — "21.08.77", "03/09/1988",
 *    "06-05-1991", "17/01/1992" (4 records);
 *  - a bare postcode with nothing else — "30019", "98278" (2);
 *  - an internal note that should never have left the database —
 *    "to be Merged with (#164181) as" (1).
 *
 * Capitals are normalised in both directions. 465 published birth places shout,
 * and "BUENOS AIRES" is no more correct than "MUKUNZI" was; 103 more have no
 * capital at all — "rio de janeiro", "salvador" — which is the same box filled
 * in with caps lock the other way. Otherwise mixed capitals are a choice
 * somebody made, and "St-Gallen" or "Adelaide, SA" is already right, with two
 * exceptions that are slips rather than choices: a word typed with caps lock
 * and shift together ("wEIDEN", 1 record), and a value whose first letter is
 * small ("nagano, Japan", "ciudad la Habana", 3 records).
 *
 * Stray double quotes are stripped, which is one record — `"9 de JULIO"` is a
 * real Argentine town wearing the quotes FIVB stored it with. Single quotes
 * are not: both published at an end of a value belong to the name.
 */
export function tidyBirthPlace(value: string | undefined): string | null {
  // Double quotes only. A single one at either end is part of the name in both
  // published cases: "'s Gravenhage" (The Hague) and "K. Male'" (Malé).
  const raw = (value ?? '').replace(/\s+/g, ' ').trim().replace(/^"+|"+$/g, '').trim();
  if (!raw) return null;

  // A whole date, however it is punctuated. Anchored, so "Paris 14e" and
  // "Sèvres (92)" — which merely contain digits — survive.
  if (/^\d{1,4}[./-]\d{1,2}[./-]\d{1,4}$/.test(raw)) return null;
  // Digits and separators only: a postcode, never a place name.
  if (!/\p{L}/u.test(raw)) return null;
  // An editing note aimed at whoever maintains the record, not at a reader.
  if (/\bto be merged\b|\bmerge[dr]?\s+with\b|#\d{3,}|\bduplicate\b/i.test(raw)) return null;

  // A value with no capital in it anywhere has lost its casing rather than
  // chosen it: "rio de janeiro", "buenos aires", "salvador". 103 published
  // places are like this, against 465 that shout, and both are the same
  // failure — a federation typing into a free-text box with caps lock in one
  // state or the other.
  //
  // Handled before the shout rule because the two need opposite treatment of
  // short words. Nothing here is a code: a code is upper case, and a value with
  // no capitals cannot be hiding one, so "arg" simply becomes "Arg". What the
  // length gate below protects does not exist in this direction.
  if (!/\p{Lu}/u.test(raw)) return titleCasePlace(raw) || null;

  // Capitals are normalised per *word* here, not per string as in `tidyName`.
  // A name uses partial capitals to mark the family name (§6.5) and that has to
  // survive; a place has no such convention, so "9 de JULIO" should become
  // "9 de Julio" even though "de" is already lower case.
  //
  // The length gate is what makes per-word safe: a short upper-case token in a
  // place name is a code, not a shout — the "PR" in "Curitiba, PR", the "BRA"
  // in "Juiz de Fora (BRA)", the whole of "TN", the "N2" in "Auckland N2".
  // Title-casing those would turn a province code into a word.
  const tidied = raw
    .split(' ')
    .map((word) => {
      const letters = word.replace(/[^\p{L}]/gu, '');
      const shouts = letters.length >= 4 && word === word.toUpperCase() && word !== word.toLowerCase();
      // Caps lock with the shift key held for the first letter: "wEIDEN".
      const inverted = letters.length >= 4 && /^\p{Ll}\p{Lu}+$/u.test(letters);
      return shouts || inverted ? titleCaseWord(word) : word;
    })
    .join(' ');
  // Mixed capitals are left as typed, but a place name does not begin with a
  // small letter: "nagano, Japan", "ciudad la Habana". Only a letter in the
  // first position, so the apostrophe of "'s Gravenhage" keeps its "s".
  return tidied.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase()) || null;
}

/**
 * Words that stay lower case inside a place name: "Rio de Janeiro", not "Rio De
 * Janeiro". Kept deliberately small — every entry is one that actually occurs
 * in the published data.
 */
const PLACE_PARTICLES = new Set(['de', 'del', 'di', 'da', 'do', 'la', 'le', 'el', 'y']);

/**
 * Title-case a place that arrived with no capitals at all.
 *
 * A particle is only left alone **between** two other words. That position test
 * is doing real work, because the same two letters are a particle in the middle
 * and something else at either end: "el" is a particle in "Yacoub el Mansour"
 * and the start of "El Jadida", and a trailing token is far more likely to be a
 * region or country than a preposition. First and last are therefore always
 * capitalised, which is also what makes this safe to run on a one-word value.
 */
function titleCasePlace(value: string): string {
  const words = value.split(' ');
  return words
    .map((word, i) => {
      const interior = i > 0 && i < words.length - 1;
      if (interior && PLACE_PARTICLES.has(word)) return word;
      return titleCaseWord(word);
    })
    .join(' ');
}

/**
 * A name field with a competition status stripped off it.
 *
 * Six VIS player records carry `SUSPENDED` inside the name itself — appended to
 * `LastName` ("Hovland  SUSPENDED"), and standing alone as the whole of
 * `TeamName` ("Suspended"). All six are American men whose careers ran through
 * the AVP-era disputes of the mid-nineties, and all six reach our graph: five
 * of them are labelled **"Suspended"** on the USA-M graph today, Tim Hovland
 * among them, because `TeamName` is where the short label comes from.
 *
 * Measured over all 131,072 VIS player records, `SUSPENDED` is the only
 * competition status written into a name. The other 19 records whose names read
 * as annotations rather than people are test and dummy accounts, and those are
 * dropped outright by `isTestAccount` rather than tidied here. That is why this
 * strips one word and not a family of them: one word is what the data has.
 */
/**
 * Whether a player record is one of FIVB's own test or dummy accounts.
 *
 * 19 of the 131,072 records are these: "Dummy1 Dummy1", "Test player Test
 * player", "Dev-Test-Firstname Dev-Test-Lastname", "TEST LVF TEST LVF", spread
 * across twelve federations. They are not inert. **10 of the 19 carry team
 * rows**, with real placements — `Dummy2 Dummy2` (157369) has twelve of them,
 * finishing 5th at `NAUT1419` and 13th at `NAUT0821`.
 *
 * None of them has ever reached the published graph, but until this existed
 * nothing was aiming at that: every one of their events is a `Type` 15 national
 * tour stop or a `Type` 35 event named "Test NC2", so §1's tier filter was
 * keeping `Dummy2` off the site as a side effect of a decision about
 * *tournaments*. Widening the admitted types would have published them.
 *
 * **Matched on the name alone, never on `TeamName`.** That boundary is the
 * whole risk in this function, and it is not hypothetical: Erika Riedl (135343,
 * JAM) is a real athlete whose `TeamName` is "Riedl-Test". Reading that field
 * here drops her; reading only the name drops exactly the 19 and nobody else,
 * measured over the full player list.
 *
 * The word boundaries do the rest of the work. `\d*` catches the numbered
 * variants without letting the match run into a name — "Testa", "Teste",
 * "Contesta" and "Dummett" are all real surnames that a looser pattern takes.
 */
export function isTestAccount(name: string): boolean {
  return /(?<!\p{L})(dummy|test)\d*(?!\p{L})/iu.test(name);
}

function stripCompetitionStatus(value: string): string {
  return value.replace(/(?<!\p{L})SUSPENDED(?!\p{L})/giu, '');
}

/**
 * A name field that is nothing but dots says "we do not know this name". It is
 * blanked here so it is never printed as one.
 *
 * 37 of the 131,180 player records carry a `FirstName` of exactly `"..."`, and
 * **30 of them publish**: `... Guerber`, `... Grimalt`, `... Tatsukawa`. Every
 * one is a low-numbered record from the hand-entered seasons with no
 * `Birthdate` — the same era, and the same missing-person shape, as the
 * mis-resolved entries in quirks §18.
 *
 * Left in, the placeholder is not inert:
 *
 *  - it headlines the player card and every search row;
 *  - `initials()` takes the dot for a given-name initial and draws ".G" in the
 *    avatar, where a surname-only name would correctly give "G";
 *  - and `.` sorts before every letter, so all 30 sit at the very top of any
 *    alphabetical listing of the archive. The first thirty names a reader
 *    meets are thirty records with no name.
 *
 * The graph label was already right — `shortName` draws the surname — which is
 * exactly why this survived: the nodes look fine and only the card, the search
 * and the sort carry it.
 *
 * **Tested on the whole field, never stripped as a substring**, and that is the
 * entire risk in this function. 536 records carry a single dot inside a real
 * name — `N. Aihara`, `Jean C. Gaston`, `Christopher St. John "Sinjin" Smith`,
 * `Adam "A.J." Johnson` — so a rule that removed dots rather than testing the
 * field would damage 536 names to repair 37.
 *
 * The ellipsis character is admitted alongside the three-dot form for the same
 * reason the test is anchored: it costs nothing and cannot reach a real name.
 * Only `"..."` occurs in the archive today; `…` appears in two records, but as
 * encoding damage inside real surnames (`M…Ttus`, `B…Hme`), which keeps its
 * letters and so is never matched here.
 */
function blankUnknownName(value: string): string {
  return /^[.…]+$/u.test(value.trim()) ? '' : value;
}

/**
 * A `TeamName` that is a note to whoever maintains the record, blanked so it
 * is never drawn as the player's label.
 *
 * 23 of the 133,202 VIS player records (8 November 2026) use `TeamName` for
 * this: "Duplicate of 134594" (nine of them), "TO BE DELETED" (four),
 * "WRONG", "Wrong DOB", "Error - delete user", "DUPLICATE - DO NOT USE! ",
 * and "###DO NOT USE###". One reaches the published graph: Saaga Malosa
 * (161781, TUV) was labelled "###DO NOT USE###" on his node, his card and in
 * search. His twin record, 190081, says "Malosa" and has no admitted results,
 * so the note sits on the record that carries the results; blanking it gives
 * him the surname, which is what the twin says.
 *
 * `TeamName` only. Names are not read here, and the pattern is the five notes
 * the field actually holds rather than every word an editor might use, so it
 * matches exactly those 23 records and nothing else, measured over the full
 * player list. Word boundaries keep it off any real name that contains one of
 * the words.
 */
export function isEditingNote(teamName: string): boolean {
  return /(?<!\p{L})(duplicate|do not use|to be deleted|delete user|wrong)(?!\p{L})/iu.test(teamName);
}

function fullName(row: VisRow): string {
  const first = blankUnknownName(stripCompetitionStatus((row.FirstName ?? '').trim()));
  const last = blankUnknownName(stripCompetitionStatus((row.LastName ?? '').trim()));
  // Tidied as one string rather than field by field, so the shout test sees the
  // whole name: "Katharina HETZENDORFER" is a marked surname, but a LastName of
  // "HETZENDORFER" on its own looks like a name that simply shouts.
  const joined = tidyName(`${first} ${last}`);
  const team = row.TeamName ?? '';
  return joined || (isEditingNote(team) ? '' : tidyName(stripCompetitionStatus(team))) || `Player ${row.No}`;
}

/**
 * The name a player competes under. VIS `TeamName` holds it ("Emanuel"), but it
 * is not always populated — fall back to the surname, then the full name.
 */
function shortName(row: VisRow, full: string): string {
  // A `TeamName` of nothing but "Suspended" is emptied by the strip, and an
  // editing note is emptied outright, so both fall through to the surname the
  // same way an unpopulated one does.
  const raw = row.TeamName ?? '';
  const team = isEditingNote(raw) ? '' : tidyName(blankUnknownName(stripCompetitionStatus(raw)));
  if (team) return team;
  // From the raw field rather than sliced out of `full`, which is already
  // tidied and may have been title-cased as part of a longer name.
  const last = tidyName(blankUnknownName(stripCompetitionStatus(row.LastName ?? '')));
  return last || full;
}

export function normalisePlayers(rows: VisRow[]): Map<number, Player> {
  const out = new Map<number, Player>();
  for (const row of rows) {
    const id = Number(row.No);
    if (!Number.isFinite(id) || id <= 0) continue;
    // VIS encodes gender as 0 = men, 1 = women. Anything else is unusable for a
    // gendered graph, so those players are dropped at slice time.
    const gender: Gender | null = row.Gender === '0' ? 'M' : row.Gender === '1' ? 'W' : null;
    if (!gender) continue;
    const rawFederation = (row.FederationCode ?? '').trim().toUpperCase();
    if (EXCLUDED_FEDERATIONS.has(rawFederation)) continue;
    const dob = (row.Birthdate ?? '').trim();
    const name = fullName(row);
    // After `fullName`, so the check sees the same string a reader would.
    if (isTestAccount(name)) continue;
    out.set(id, {
      id,
      name,
      short: shortName(row, name),
      gender,
      federation: FEDERATION_ALIASES[rawFederation] ?? rawFederation,
      dob: /^\d{4}-\d{2}-\d{2}$/.test(dob) && !dob.startsWith('0001') ? dob : null,
      height: toCentimetres(row.Height),
      weight: toKilograms(row.Weight),
      birthPlace: tidyBirthPlace(row.BirthPlace),
      // VIS also has an `IsActive` flag, deliberately not carried through: it is
      // not beach-specific (it tracks a player's overall FIVB registration
      // across beach/indoor/snow) and is not reliably updated for retired
      // athletes. Cross-checked against this dataset: 66% of players it flags
      // active have no qualifying beach tournament in the last 5+ seasons.
    });
  }
  return out;
}
