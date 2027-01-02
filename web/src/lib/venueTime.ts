/**
 * Match times in the reader's own time zone.
 *
 * VIS gives each match the venue's calendar day and clock and nothing that
 * reliably places them in the world. Measured over the 10,198 matches of the
 * 201 published events of 2025–2026 (10 December 2026): `LocalTimeOffset` is
 * 0 on every one, and `BeginDateTimeUtc` is filled on 2,635 — 935 of them the
 * moment a match actually started, to the second, and the rest a schedule
 * typed in on the hour that is not always the venue's. Nayarit 2026 has both
 * on matches due at 11:00: one stamped 10:00:00Z, another 17:11:19Z. So the
 * site keeps each venue's time zone itself, below, and the browser does the
 * arithmetic.
 *
 * Checked against those real start stamps wherever there are any: 41 events
 * at 22 venues, Adelaide, Montreal and Nayarit among them, and in every one
 * the first match starts within half an hour before and an hour and a half
 * after its schedule read in the zone given here. A zone an hour out would
 * fall outside that.
 *
 * **A venue the table cannot place keeps the venue's own times**, as before,
 * and the page says whose they are. A wrong conversion is worse than none:
 * a reader shown 07:00 for a 10:00 match misses it, where one shown "10:00,
 * venue time" can still do the sum.
 */

/**
 * One zone for a whole country, where the country has one — or where every
 * venue it has hosted since 2025 sits in the same one, as Brazil's coast
 * does. Covers the published archive (10 December 2026): 221 events in
 * 2025–2027 across 35 countries, and six VIS files under none — the men's
 * and women's Bridlington 2026 among them — which keep venue times.
 */
const COUNTRY_ZONE: Readonly<Record<string, string>> = {
  AE: 'Asia/Dubai',
  AT: 'Europe/Vienna',
  BE: 'Europe/Brussels',
  BG: 'Europe/Sofia',
  BI: 'Africa/Bujumbura',
  // Every venue on the Brazilian coast from Rio to João Pessoa, and
  // Brasília, keeps UTC−3; only islands and the Amazon do not.
  BR: 'America/Sao_Paulo',
  CH: 'Europe/Zurich',
  CK: 'Pacific/Rarotonga',
  CN: 'Asia/Shanghai',
  CV: 'Atlantic/Cape_Verde',
  CZ: 'Europe/Prague',
  DE: 'Europe/Berlin',
  EE: 'Europe/Tallinn',
  // The mainland's; the islands are named below.
  ES: 'Europe/Madrid',
  FR: 'Europe/Paris',
  GR: 'Europe/Athens',
  HU: 'Europe/Budapest',
  IN: 'Asia/Kolkata',
  IT: 'Europe/Rome',
  KR: 'Asia/Seoul',
  LV: 'Europe/Riga',
  NL: 'Europe/Amsterdam',
  NZ: 'Pacific/Auckland',
  PH: 'Asia/Manila',
  PL: 'Europe/Warsaw',
  QA: 'Asia/Qatar',
  RO: 'Europe/Bucharest',
  SE: 'Europe/Stockholm',
  TH: 'Asia/Bangkok',
  TR: 'Europe/Istanbul',
  ZA: 'Africa/Johannesburg',
};

/**
 * Venues in countries that span zones, by a word in the event's name.
 *
 * Checked before the country's own zone, and the only way into four
 * countries: Australia, Canada, Mexico and the United States have no entry
 * above, because a guess there is hours wrong for half their beaches — Los
 * Cabos and Cancún are two hours apart, Perth and Sydney two or three. Spain
 * and France do, and their islands are the exceptions.
 */
const VENUE_ZONE: readonly (readonly [country: string, place: RegExp, zone: string])[] = [
  ['AU', /\bAdelaide\b/, 'Australia/Adelaide'],
  ['AU', /\b(Coolangatta|Gold Coast|Brisbane)\b/, 'Australia/Brisbane'],
  ['AU', /\b(Sydney|Manly|Bondi|Melbourne|Torquay)\b/, 'Australia/Sydney'],
  ['CA', /\b(Montr[eé]al|Toronto|Qu[eé]bec)\b/, 'America/Toronto'],
  ['ES', /\b(Tenerife|Gran Canaria|Lanzarote|Fuerteventura|Canarias|Las Palmas)\b/, 'Atlantic/Canary'],
  ['FR', /\b(Tahiti|Papeete)\b/, 'Pacific/Tahiti'],
  ['MX', /\b(Quintana Roo|Canc[uú]n|Playa del Carmen)\b/, 'America/Cancun'],
  ['MX', /\b(Yucat[aá]n|M[eé]rida)\b/, 'America/Merida'],
  // Nayarit straddles two zones; its event was on Central time, by VIS's own
  // stamps — scheduled 11:00, started 17:11Z.
  ['MX', /\b(Nayarit|Tlaxcala|Veracruz|Puebla|Acapulco)\b/, 'America/Mexico_City'],
  ['US', /\b(Newport Beach|Manhattan Beach|Hermosa Beach|Huntington Beach|Long Beach|Los Angeles)\b/, 'America/Los_Angeles'],
  ['US', /\b(Pompano Beach|Fort Lauderdale|Miami|New York)\b/, 'America/New_York'],
];


/** The venue's IANA zone, or null when the site cannot place it. */
export function venueZone(country: string | null, name: string): string | null {
  if (!country) return null;
  for (const [c, place, zone] of VENUE_ZONE) if (c === country && place.test(name)) return zone;
  return COUNTRY_ZONE[country] ?? null;
}

/** What FIVB puts in front of a place, in each way it has written it: "Elite16" and "Elite 16", "WCHs" and "WCHS". */
const SERIES =
  /^(BPT (Challenge|Elite ?16|Elite|Futures|(The )?Finals)|Beach Elite|Beach World Series|FIVB BVB U\d+ WCHs|\d{4} WUC Beach Volleyball)(\s+|$)(-\s*)?/i;

/** And after it, taken off in this order: "Xiamen Open / Men" is two of them. */
const AFTER = [
  /\s*\(.*\)\s*$/,
  /,.*$/,
  / [/-] (Men|Women)$/,
  / (19|20)\d\d$/,
  /( -)? \d(st|nd|rd|th)( event)?$/,
  /( Women's)? Challenger$/,
  / (Beach Pro Tour Finals|Open|Cup)$/i,
];

/**
 * The place an event is named after, for "10:00 in Itapema": the name without
 * the series in front of it, and without the country, draw, year or round
 * after it. "BPT Finals Doha 2023" -> "Doha", "FIVB BVB U21 WCHs - Puebla,
 * Mexico" -> "Puebla". Null where that leaves nothing, as it does of
 * "FIVB BVB U21 WCHS", all FIVB called the one of 2023 in Thailand.
 */
export function placeOf(name: string): string | null {
  return AFTER.reduce((place, end) => place.replace(end, ''), name.trim().replace(SERIES, '')).trim() || null;
}

/** Wall-clock parts of an instant in a zone. */
function wall(ms: number, zone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

const asUtc = (date: string, time: string) => Date.parse(`${date}T${time}:00Z`);

/**
 * The instant a venue's day and clock name, in that venue's zone.
 *
 * Without a library: read the clock as if it were UTC, see what that
 * instant reads as in the zone, and correct by the difference — twice, so a
 * match the night a venue's clocks change lands on the right side of it.
 */
export function instant(date: string, time: string, zone: string): number {
  const guess = asUtc(date, time);
  let at = guess;
  for (let i = 0; i < 2; i++) {
    const seen = wall(at, zone);
    at -= asUtc(seen.date, seen.time) - guess;
  }
  return at;
}

/**
 * A venue's day and clock as they read in another zone: `YYYY-MM-DD`,
 * `HH:MM`. Itapema's 10:00 on 10 December is 13:00 in London and 00:00 on
 * the 11th in Sydney.
 */
export function toZone(date: string, time: string, from: string, to: string): { date: string; time: string } {
  return wall(instant(date, time, from), to);
}

/** "UTC−3", "UTC+10:30", "UTC" — the zone's offset at that instant, as the reader's clock would print it. */
export function offsetLabel(ms: number, zone: string): string {
  const name =
    new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'shortOffset' })
      .formatToParts(new Date(ms))
      .find((p) => p.type === 'timeZoneName')?.value ?? '';
  // ICU prints no offset as "GMT" in some versions and "GMT+0" in others.
  return name.replace(/^GMT/, 'UTC').replace(/^UTC\+0$/, 'UTC').replace('-', '−') || 'UTC';
}

/** The reader's zone as the browser reports it, or null when it will not say. */
export function readerZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}
