/** Stable wire formatting for the committed archive, independent of disk IO. */
import type { ClassificationTeam, EntryTeam, Gender, GraphFile, ResultsFile, SearchEntry, WithdrawnTeam } from '../shared/schema.js';
import { labelAddsToName } from '../shared/label.js';

/**
 * A JSON object with one line per key, its value serialised compactly.
 *
 * Everything published here is pretty-printed because it is committed to git
 * and a diff is only useful at line granularity — but `JSON.stringify(x, null,
 * 2)` gives every number a line of its own, and the results files hold about
 * 128,000 three-number tuples. Whole-file, that is roughly 640,000 lines to
 * express 128,000 facts. Keying by line puts the boundary where change
 * actually happens (one player, one tournament) and leaves each value short
 * enough to read across.
 */
export function jsonByKey(record: Record<string, unknown>, indent: string): string {
  const entries = Object.entries(record);
  if (entries.length === 0) return '{}';
  const lines = entries.map(([key, value]) => `${indent}  ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
  return `{\n${lines.join(',\n')}\n${indent}}`;
}

export function serializeResults({ country, gender, names, players }: ResultsFile) {
  return [
    '{',
    `  "country": ${JSON.stringify(country)},`,
    `  "gender": ${JSON.stringify(gender)},`,
    `  "names": ${jsonByKey(names, '  ')},`,
    `  "players": ${jsonByKey(players, '  ')}`,
    '}',
  ].join('\n');
}

export function searchEntries(nodes: GraphFile['nodes'], aka: ReadonlyMap<number, string[]>): SearchEntry[] {
  // Most tournaments first, so the file is already in the order the search
  // ranks by — and so an eye scanning it lands on the names it would expect.
  return [...nodes]
    .sort((a, b) => b.tournaments - a.tournaments || a.name.localeCompare(b.name))
    .map((n): SearchEntry => {
      const former = aka.get(n.id);
      // A former name has to occupy the fifth slot, so `short` fills the
      // fourth even where it says nothing new.
      if (former) return [n.id, n.name, n.tournaments, n.short, former];
      // Otherwise the graph's label, but only when it says something the
      // name does not. See SearchEntry: this is what makes "Duda" find
      // Eduarda Santos Lisboa, and it is skipped for the plain shortenings
      // ("Emanuel", "Capogrosso T.") that a name search already reaches.
      return labelAddsToName(n.name, n.short)
        ? [n.id, n.name, n.tournaments, n.short]
        : [n.id, n.name, n.tournaments];
    });
}

/** Classifications and entries share the name and link dictionaries. One
 * team per line keeps a single result or withdrawal a local diff. */
export function serializeField(
  code: string,
  gender: Gender,
  teams: readonly (ClassificationTeam | EntryTeam | WithdrawnTeam)[],
  players: Record<string, string>,
  elsewhere: Record<string, string | null>,
  withdrawn: readonly (EntryTeam | WithdrawnTeam)[] = [],
) {
  const rows = (list: typeof teams) => list.map((team) => `    ${JSON.stringify(team)}`).join(',\n');
  const corrected = Object.keys(elsewhere).length > 0;
  return [
    '{',
    `  "code": ${JSON.stringify(code)},`,
    `  "gender": ${JSON.stringify(gender)},`,
    `  "teams": [\n${rows(teams)}\n  ],`,
    ...(withdrawn.length ? [`  "withdrawn": [\n${rows(withdrawn)}\n  ],`] : []),
    `  "players": ${jsonByKey(players, '  ')}${corrected ? ',' : ''}`,
    ...(corrected ? [`  "elsewhere": ${jsonByKey(elsewhere, '  ')}`] : []),
    '}',
  ].join('\n');
}
