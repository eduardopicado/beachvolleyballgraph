/**
 * A load that failed, said once, with the way out beside it.
 *
 * Eight of the site's ten "Could not load …" messages ended there: the
 * reader's only way to a second try was reloading the page, which on a player
 * card also closed the card and lost the season they had opened. `api.ts`
 * already forgets a failed fetch, so asking again asks the network; the
 * button is all that was missing. The other two, the graph's, keep their own
 * panel (App.tsx).
 *
 * Takes the paragraph's class from the caller, because each page already
 * styles its own notes and this has to sit among them.
 */

import './CouldNotLoad.css';

interface Props {
  what: string;
  onRetry: () => void;
  className: string;
  pending?: boolean;
}

export function CouldNotLoad({ what, onRetry, className, pending }: Props) {
  return (
    <p className={`${className} could-not-load`} role="alert">
      <span>{pending ? `Loading ${what}…` : `Could not load ${what}.`}</span>
      <button type="button" className="retry" aria-disabled={pending} onClick={pending ? undefined : onRetry}>
        Try again
      </button>
    </p>
  );
}
