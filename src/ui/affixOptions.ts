// Which affixes a picker offers and how its search narrows them. Pure
// functions over the game index, so the picker stays a thin view.

import type { GameIndex } from '../data/gameData.ts';

/** Lower-case and collapse whitespace and apostrophe variants, for matching. */
function normalize(text: string): string {
  return text.toLocaleLowerCase('en').replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();
}

/**
 * Affix names legal on the item type, sorted by name, minus the excluded
 * ones (affixes already used elsewhere on the item or in the target).
 */
export function legalAffixNames(index: GameIndex, itemType: string, exclude: Iterable<string> = []): string[] {
  const excluded = new Set(exclude);
  return index
    .legalAffixes(itemType)
    .map((a) => a.name)
    .filter((name) => !excluded.has(name));
}

/**
 * Names matching a search query. Every word of the query must occur in the
 * name, in any order, ignoring case. An empty query matches everything.
 * Names that start with the query come first; the order is otherwise kept.
 */
export function searchAffixes(names: readonly string[], query: string): string[] {
  const q = normalize(query);
  if (q === '') return [...names];
  const words = q.split(' ');
  const matches = names.filter((name) => {
    const n = normalize(name);
    return words.every((w) => n.includes(w));
  });
  const starts = matches.filter((name) => normalize(name).startsWith(q));
  const rest = matches.filter((name) => !normalize(name).startsWith(q));
  return [...starts, ...rest];
}
