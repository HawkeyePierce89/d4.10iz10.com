// Which affixes a picker offers and how its search narrows them. Pure
// functions over the game index, so the picker stays a thin view.

import type { GameIndex } from '../data/gameData.ts';

/** A normalized text and, for each of its code units, the original code units it came from. */
interface Normalized {
  text: string;
  /** `from[i]` and `to[i]`: the range of the original text that normalized unit `i` came from. */
  from: number[];
  to: number[];
}

/**
 * Lower-case, unify apostrophe variants, collapse whitespace runs to one
 * space and trim, keeping where each normalized unit came from. Each code
 * point is lower-cased on its own, so the mapping stays exact.
 */
function normalizeMapped(text: string): Normalized {
  let out = '';
  const from: number[] = [];
  const to: number[] = [];
  let pendingSpace = -1;
  let offset = 0;
  for (const ch of text) {
    const start = offset;
    offset += ch.length;
    if (/\s/.test(ch)) {
      if (pendingSpace < 0) pendingSpace = start;
      continue;
    }
    if (pendingSpace >= 0) {
      if (out !== '') {
        out += ' ';
        from.push(pendingSpace);
        to.push(pendingSpace + 1);
      }
      pendingSpace = -1;
    }
    const lower = /[’`]/.test(ch) ? "'" : ch.toLocaleLowerCase('en');
    out += lower;
    for (let i = 0; i < lower.length; i++) {
      from.push(start);
      to.push(offset);
    }
  }
  return { text: out, from, to };
}

/** Lower-case and collapse whitespace and apostrophe variants, for matching. */
function normalize(text: string): string {
  return normalizeMapped(text).text;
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

/** A piece of an affix name; `match` marks a part the search query matched. */
export interface MatchSegment {
  text: string;
  match: boolean;
}

/**
 * Splits a name into the parts a query matched and the rest, for marking
 * the matches. Uses the same normalization as `searchAffixes`, so every
 * occurrence of every query word is marked; the segments' texts are taken
 * from the original name and join back to it. An empty query marks nothing.
 */
export function matchRanges(name: string, query: string): MatchSegment[] {
  const q = normalize(query);
  if (name === '') return [];
  const marked = new Array<boolean>(name.length).fill(false);
  if (q !== '') {
    const n = normalizeMapped(name);
    for (const word of q.split(' ')) {
      for (let at = n.text.indexOf(word); at >= 0; at = n.text.indexOf(word, at + 1)) {
        for (let i = at; i < at + word.length; i++) {
          for (let k = n.from[i]!; k < n.to[i]!; k++) marked[k] = true;
        }
      }
    }
  }
  const segments: MatchSegment[] = [];
  let start = 0;
  for (let i = 1; i <= name.length; i++) {
    if (i === name.length || marked[i] !== marked[start]) {
      segments.push({ text: name.slice(start, i), match: marked[start]! });
      start = i;
    }
  }
  return segments;
}
