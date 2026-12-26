import { createElement, type ReactElement } from 'react';
import { readFacts, tournamentSlugFromPath } from './lib/tournamentRoute';
import { isIndexPath } from './lib/indexRoute';
import { isRecordsPath } from './lib/recordsRoute';
import { graphPage, indexPage, recordsPage, tournamentPage } from './lib/firstScreen';
import type { Section } from './lib/siteNav';

/*
 * Four pages, chosen once at mount. `App` is the graph and everything around
 * it; `TournamentRoute` is a single tournament; `TournamentIndexRoute` is the
 * list of all of them; `RecordsRoute` is the archive's extremes. None of them
 * shares the others' state, so branching here rather than inside `App` keeps
 * each free of the others' concerns.
 *
 * Each is its own chunk, imported only once the address has chosen it. The
 * 1,600-odd tournament pages used to download the whole graph — the force
 * layout, the table, the player card — to draw a list of teams. The entry
 * chunk keeps only what choosing needs.
 *
 * The files a page's first screen shows are fetched alongside its chunk
 * (firstScreen.ts), and the page is drawn once both are in, so that its first
 * frame is the finished page. Drawn as soon as its code arrived, every page
 * first showed a frame of "Loading…", or on the graph an empty graph titled
 * "BRA men"; then the page. Not `React.lazy` for the same reason: a Suspense
 * fallback is that frame.
 *
 * The index and the records page are tested first because their paths are a
 * prefix of nothing and cannot be mistaken for a slug, whereas leaving either
 * to fall through would have `App` treat "tournaments" or "records" as a
 * country slice and quietly draw Brazil.
 *
 * The bar across the top is drawn here, once, above whichever page it is, and
 * told which section that page belongs to. It is in the entry chunk because
 * every page has it; it is small, and the prerendered copy already in #root
 * means a page that waits for it shows the same bar meanwhile.
 */
export async function page(base: string): Promise<[ReactElement, Section]> {
  if (isIndexPath(location.pathname, base)) {
    const [{ default: TournamentIndexRoute }] = await Promise.all([import('./TournamentIndexRoute'), indexPage()]);
    return [createElement(TournamentIndexRoute), 'tournaments'];
  }
  if (isRecordsPath(location.pathname, base)) {
    const [{ default: RecordsRoute }] = await Promise.all([import('./RecordsRoute'), recordsPage()]);
    return [createElement(RecordsRoute), 'records'];
  }
  const slug = tournamentSlugFromPath(location.pathname, base);
  if (slug) {
    const [{ default: TournamentRoute }] = await Promise.all([
      import('./TournamentRoute'),
      tournamentPage(readFacts(slug)),
    ]);
    return [createElement(TournamentRoute, { slug }), 'tournaments'];
  }
  const [{ default: App }] = await Promise.all([import('./App'), graphPage(location, base)]);
  return [createElement(App), 'graph'];
}
