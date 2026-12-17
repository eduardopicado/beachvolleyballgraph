/**
 * The slash between the two names of a pair, on a tournament page.
 *
 * Tied to the first name by a no-break space, so a long pair that has to wrap
 * ends a line on the slash — "Carolina Solberg Salgado /" over "Rebecca
 * Cavalcante Barbosa Silva" — and never starts the next one with it.
 *
 * That only holds while the names either side are inline text. They were
 * buttons, which lay out as one unbreakable box each: a name too long for
 * what was left of the line took a line of its own, and the slash between two
 * such names was left on one of its own too. At a phone's 390px, on 16
 * December 2026, that was 55 of the 6,056 pairs in the 200 classifications of
 * 2025 and 2026, and 22 of the 206 in the 14 entry lists then published. They
 * are links now (TournamentPage.css).
 */
export function PairSep() {
  return <span className="sep">{' / '}</span>;
}
