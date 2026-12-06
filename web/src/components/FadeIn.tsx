import { useLayoutEffect, type ReactNode } from 'react';

/**
 * Fades a page in from its first frame, for `main.tsx`. A layout effect runs
 * once React has put the page in the document and before the browser draws
 * it, so the page is never painted at full strength first.
 *
 * Every child of the container but the site bar: the static copy's bar was on
 * screen all along, in the same place and drawn the same way.
 *
 * Not `flushSync` and a loop after it, which did the same but made React run
 * every effect on the page before anything was painted, the graph's warm-up
 * included. On a first visit at phone speed the page waited for its graph,
 * and first showed at 1.76 s rather than 1.15 s (medians of three).
 */
export function FadeIn({ container, children }: { container: HTMLElement; children: ReactNode }) {
  useLayoutEffect(() => {
    for (const el of container.children) {
      if (!el.classList.contains('site-bar')) el.animate({ opacity: [0, 1] }, { duration: 250, easing: 'ease-out' });
    }
  }, [container]);
  return children;
}
