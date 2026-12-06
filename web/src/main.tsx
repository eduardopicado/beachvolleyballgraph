import { StrictMode, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { readFacts, tournamentSlugFromPath } from './lib/tournamentRoute';
import { isIndexPath } from './lib/indexRoute';
import { isRecordsPath } from './lib/recordsRoute';
import { graphPage, indexPage, recordsPage, tournamentPage } from './lib/firstScreen';
import { prefersReducedMotion } from './lib/motion';
import type { Section } from './lib/siteNav';
import { SiteBar } from './components/SiteBar';
import { FadeIn } from './components/FadeIn';
import { polyfillCountryFlagEmojis } from 'country-flag-emoji-polyfill';
// Our own copy of the font, not the package's default jsDelivr URL: a reader
// on Windows should not have their visit announced to a third-party CDN for a
// set of flags, and the site should not stop drawing them the day that CDN
// path moves. Vite fingerprints it and serves it from /assets/.
import flagFontUrl from 'country-flag-emoji-polyfill/dist/TwemojiCountryFlags.woff2?url';
import './theme.css';
// Not used by the app: the standalone documents prerender.ts writes borrow the
// app's one stylesheet, and this is their part of it.
import './StaticPage.css';

/*
 * Flags on Windows. Every flag on the site is an emoji — regional-indicator
 * pairs from `flagEmoji` — and Windows ships no glyphs for them, so Chrome and
 * Edge there draw the two letters instead: "BR" beside Brazil, in the country
 * picker, every classification and the tournament index. Not a bug Chromium
 * intends to fix; it defers to the OS.
 *
 * This loads a 78 KB font holding nothing but flags, and only where it is
 * needed: the polyfill draws one flag to a canvas, and injects the @font-face
 * only if the browser renders colour emoji but not that flag. Everywhere else
 * — macOS, iOS, Android, Linux, Firefox on Windows — it does nothing and the
 * font is never fetched. The face is declared with a `unicode-range` covering
 * only the flag code points, so putting it first in `--font` (theme.css) takes
 * no other character away from the system font.
 *
 * Called before the first render so the flags in the first paint already use
 * it; `font-display: swap` means the letters show for the instant before the
 * font arrives rather than blank space.
 */
polyfillCountryFlagEmojis('Twemoji Country Flags', flagFontUrl);

const root = document.getElementById('root');
if (!root) throw new Error('#root missing from index.html');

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
const BASE = import.meta.env.BASE_URL;

async function page(): Promise<[ReactElement, Section]> {
  if (isIndexPath(location.pathname, BASE)) {
    const [{ default: TournamentIndexRoute }] = await Promise.all([import('./TournamentIndexRoute'), indexPage()]);
    return [<TournamentIndexRoute />, 'tournaments'];
  }
  if (isRecordsPath(location.pathname, BASE)) {
    const [{ default: RecordsRoute }] = await Promise.all([import('./RecordsRoute'), recordsPage()]);
    return [<RecordsRoute />, 'records'];
  }
  const slug = tournamentSlugFromPath(location.pathname, BASE);
  if (slug) {
    const [{ default: TournamentRoute }] = await Promise.all([
      import('./TournamentRoute'),
      tournamentPage(readFacts(slug)),
    ]);
    return [<TournamentRoute slug={slug} />, 'tournaments'];
  }
  const [{ default: App }] = await Promise.all([import('./App'), graphPage(location, BASE)]);
  return [<App />, 'graph'];
}

/*
 * Until then the page is blank below the bar. The static copy prerender.ts
 * wrote into #root is hidden from any browser that runs scripts (theme.css
 * says why and for how long), and React's first render replaces it outright,
 * so what the reader sees is the bar and then the page, faded in.
 *
 * Faded in only over that blank. Where the copy is showing after all — the
 * stylesheet's fallback has shown it because the app was slow, or the browser
 * predates the rule that hides it — the reader is already reading the page,
 * and fading it out to fade it back in would be the very flash this removes.
 *
 * Nor while the browser is still fading from the page before into this one
 * (index.html asks it to). That fade shows this page live, so a page drawn
 * during it is already fading in; a second fade would start it again from
 * nothing. On a tournament's draw switch, recorded at phone speed, it held
 * the finished page back by a further 150 ms (medians of five: 0.73 s against
 * 0.57 s).
 *
 * Asked of `document.activeViewTransition` first: Chrome sets it the moment
 * the page is revealed, and the fade's animations only appear a frame later.
 * A page drawn in between, which a busy machine allows, was faded twice; the
 * e2e suite caught one in a full run. The animations stay as the answer for
 * a browser without the property.
 */
const arriving = () =>
  document.activeViewTransition != null ||
  document
    .getAnimations()
    .some((a) => (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith('::view-transition') ?? false);

void page().then(([element, section]) => {
  const copy = root.querySelector('.prerendered');
  const fade = !prefersReducedMotion() && !(copy && getComputedStyle(copy).visibility === 'visible') && !arriving();
  createRoot(root).render(
    <StrictMode>
      <SiteBar current={section} base={BASE} />
      {fade ? <FadeIn container={root}>{element}</FadeIn> : element}
    </StrictMode>,
  );
});
