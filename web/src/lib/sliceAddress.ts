/**
 * Which country and draw a graph page's address asks for.
 *
 * Two readers need the same answer: App, to pick its slice, and `main.tsx`,
 * which fetches that slice's files while App's own code is still loading, so
 * the page's first frame is the finished graph rather than an empty one. Had
 * each worked it out alone, the two could disagree and `main.tsx` would fetch
 * a slice App never draws.
 */

import type { Gender, Manifest } from '../../../shared/schema';
import { GENDERS } from '../../../shared/schema';
import { DEFAULT_COUNTRY, DEFAULT_GENDER } from '../../../shared/site';
import { sliceSlug, slugFromPath } from '../../../shared/slug';

export interface SliceAddress {
  /** The prerendered path, "brazil-men": the canonical form. */
  slug: string | null;
  /** The older `?country=&gender=` form, still honoured. */
  country: string | null;
  gender: Gender | null;
}

export function sliceAddress(where: Pick<Location, 'pathname' | 'search'>, base: string): SliceAddress {
  const params = new URLSearchParams(where.search);
  const gender = params.get('gender');
  return {
    slug: slugFromPath(where.pathname, base),
    country: params.get('country'),
    gender: gender === 'M' || gender === 'W' ? gender : null,
  };
}

/**
 * The slice the page shows for an address. A prerendered path wins over the
 * query string. A country this build does not publish falls back to the
 * default, and a draw a country does not have to the one it does.
 */
export function resolveSlice(manifest: Manifest, address: SliceAddress): { country: string; gender: Gender } {
  if (address.slug) {
    for (const c of manifest.countries) {
      for (const g of GENDERS) {
        if (c.genders[g] && sliceSlug(c.name, g) === address.slug) return { country: c.code, gender: g };
      }
    }
  }
  let country = address.country ?? DEFAULT_COUNTRY;
  if (!manifest.countries.some((c) => c.code === country)) {
    country = (manifest.countries.find((c) => c.code === DEFAULT_COUNTRY) ?? manifest.countries[0])?.code ?? country;
  }
  let gender = address.gender ?? DEFAULT_GENDER;
  const entry = manifest.countries.find((c) => c.code === country);
  if (entry && !entry.genders[gender]) gender = GENDERS.find((g) => entry.genders[g]) ?? gender;
  return { country, gender };
}
