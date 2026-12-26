import { useEffect } from 'react';
import type { Gender, Manifest } from '../../../shared/schema';
import { sliceHead } from '../../../shared/site';
import { slicePath } from '../../../shared/slug';
import { parseMinTogether, MIN_TOGETHER_OPTIONS } from './params';
import { FROM_PARAM, parseFrom } from './cameFrom';
import { sliceAddress } from './sliceAddress';

/** Read/write the current slice in the URL so a view is linkable. */
export function readUrl(): {
  slug: string | null;
  country: string | null;
  gender: Gender | null;
  player: number | null;
  min: number | null;
  pathTo: number | null;
  from: string | null;
} {
  const params = new URLSearchParams(location.search);
  const player = Number(params.get('player'));
  const pathTo = Number(params.get('path'));
  return {
    // The slice the address names, read as main.tsx reads it to fetch it early.
    ...sliceAddress(location, import.meta.env.BASE_URL),
    player: Number.isFinite(player) && player > 0 ? player : null,
    min: parseMinTogether(params.get('min'), MIN_TOGETHER_OPTIONS),
    pathTo: Number.isFinite(pathTo) && pathTo > 0 ? pathTo : null,
    from: parseFrom(params.get(FROM_PARAM)),
  };
}

/** Point a <link> or <meta> tag in the document head at a new value. */
function setHeadTag(selector: string, attr: 'href' | 'content', value: string) {
  const el = document.head.querySelector(selector);
  if (el) el.setAttribute(attr, value);
}

interface GraphAddress {
  manifest: Manifest | null;
  country: string;
  gender: Gender;
  selectedId: number | null;
  minTogether: number;
  pathTo: number | null;
  pathOpen: boolean;
  cameFrom: string | null;
}

export function useGraphUrl({
  manifest, country, gender, selectedId, minTogether, pathTo, pathOpen, cameFrom,
}: GraphAddress) {
  useEffect(() => {
    if (!manifest) return;
    const entry = manifest.countries.find((c) => c.code === country);
    if (!entry) return;

    // Keep the address bar on the canonical prerendered path, so a copied link
    // matches the URL that is actually indexed.
    const path = slicePath(import.meta.env.BASE_URL, entry.name, gender);
    const params = new URLSearchParams();
    if (minTogether > 1) params.set('min', String(minTogether));
    if (selectedId) params.set('player', String(selectedId));
    // Only a finished path is worth linking to.
    if (selectedId && pathOpen && pathTo) params.set('path', String(pathTo));
    const query = params.toString();
    const url = `${path}${query ? `?${query}` : ''}`;
    // The way back stays in the address, so a reload keeps it, but not in the
    // canonical or shared URL below: where this reader came from is not part
    // of the page.
    if (selectedId && cameFrom) params.set(FROM_PARAM, cameFrom);
    const here = params.toString();
    history.replaceState(null, '', `${path}${here ? `?${here}` : ''}`);

    const counts = entry.genders[gender];
    const { title, description } = sliceHead(
      entry.name,
      gender,
      { players: counts?.nodes ?? 0, partnerships: counts?.edges ?? 0 },
      manifest.seasons.from,
    );

    document.title = title;
    setHeadTag('link[rel="canonical"]', 'href', new URL(url, location.origin).toString());
    setHeadTag('meta[name="description"]', 'content', description);
    setHeadTag('meta[property="og:title"]', 'content', title);
    setHeadTag('meta[property="og:description"]', 'content', description);
    setHeadTag('meta[property="og:url"]', 'content', new URL(url, location.origin).toString());
  }, [manifest, country, gender, selectedId, minTogether, pathTo, pathOpen, cameFrom]);
}
