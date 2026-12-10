/**
 * The tournament page a player card was opened from, so the card can offer
 * the way back.
 *
 * A name on a tournament page is a full navigation to the graph page (see
 * `onSelectPlayer` in TournamentRoute.tsx): the two are separate mounts, and
 * the graph page is prerendered. Before this, the only way back was the
 * browser's own back button, which a phone hides as you scroll and an
 * installed Home Screen app does not have at all.
 *
 * Carried in the link as `?from=<slug>` rather than guessed from the
 * referrer, so it is there only when the reader came from a tournament, and
 * survives a reload. The slug is the address; the words on the link are the
 * page's own heading, left in `sessionStorage` by the page they came from —
 * putting "Beach Elite Itapema 2026" in the URL would make every shared card
 * link carry it.
 */

import { readStored, writeStored } from './storage';

export const FROM_PARAM = 'from';

/**
 * Lowercase words joined by single hyphens, the only shape `slugify` makes.
 *
 * Validated because the value goes straight into an `href`: anything else in
 * the query is someone's hand-edit or another site's tracking, and a link
 * built from it would be a link to nowhere. The length bound is generous —
 * the longest of the 1,708 published slugs is 48 characters, 10 December
 * 2026 — and keeps a pasted paragraph out of the address bar.
 */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX = 160;

export function parseFrom(raw: string | null): string | null {
  if (raw === null || raw.length > MAX || !SLUG.test(raw)) return null;
  return raw;
}

const session = () => window.sessionStorage;
const key = (slug: string) => `from:${slug}`;

/** Called by the tournament page as it hands a reader to the graph. */
export function rememberLabel(slug: string, label: string): void {
  writeStored(key(slug), label, session);
}

/**
 * The link's words: the tournament page's heading as that page left it, or
 * the slug read back into words when it did not — a card link shared with
 * someone else, or a browser that refuses site data.
 */
export function labelFor(slug: string): string {
  return readStored(key(slug), session) ?? fromSlug(slug);
}

/**
 * Whether following the link can be a step back through history rather than
 * a fresh load of the tournament page.
 *
 * A step back is what the reader means, and it returns them to where they
 * were on that page: a name tapped forty rows down an entry list is forty
 * rows down, not at the top of a page loaded anew. The graph page only ever
 * replaces its own history entry (App.tsx's address sync), so when the page
 * before it is the tournament — which the referrer says, and the length
 * confirms there is a page before at all — one step back lands there however
 * much the reader did on the graph meanwhile. A link opened any other way,
 * shared or typed, has no such page behind it and loads the tournament as an
 * ordinary link.
 */
export function stepsBack(href: string, referrer: string, origin: string, historyLength: number): boolean {
  if (historyLength < 2 || !referrer) return false;
  try {
    const from = new URL(referrer);
    return from.origin === origin && from.pathname === href;
  } catch {
    return false;
  }
}

/**
 * "beach-elite-itapema-2026-women" -> "Beach Elite Itapema 2026".
 *
 * The draw is dropped as the heading drops it — the tournament page names
 * the draw in a switch beside its title, not in it — along with the FIVB code
 * a colliding slug carries after it (`tournamentSlugs`). Read against every
 * published heading, all 1,708 come back with the same letters and digits;
 * what is lost is what the slug never had — accents, capitals and
 * punctuation, so "Bpt" for "BPT" and "Women S" for "Women's".
 */
export function fromSlug(slug: string): string {
  return slug
    .replace(/-(?:men|women)(?:-[a-z0-9]+)?$/, '')
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
