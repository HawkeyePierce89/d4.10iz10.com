// Item types (`json/base/meta/ItemType/<id>.itt.json`) and the rule that
// decides which item types an affix can roll on.

import path from 'node:path';
import { AFFIX_FLAGS, type RawAffix } from './affixes.ts';
import { asRecord, DataFormatError, numberArrayField, readJsonFile } from './json.ts';

export interface RawItemType {
  id: string;
  /** `arItemLabels`. */
  labels: number[];
  /** `fUsableByClass`, indexed by class. */
  usableByClass: number[];
}

export function parseItemType(id: string, json: unknown): RawItemType {
  const ctx = `ItemType ${id}`;
  const d = asRecord(json, ctx);
  return {
    id,
    labels: numberArrayField(d, 'arItemLabels', ctx),
    usableByClass: numberArrayField(d, 'fUsableByClass', ctx),
  };
}

/**
 * Whether an affix can roll on an item type. With `dwFlags` bit 0x40 the item
 * type must carry all of the affix's allowed labels; otherwise any one label
 * is enough.
 */
export function affixMatchesItemType(
  affix: Pick<RawAffix, 'dwFlags' | 'arAllowedItemLabels'>,
  itemType: Pick<RawItemType, 'labels'>,
): boolean {
  const labels = new Set(itemType.labels);
  if ((affix.dwFlags & AFFIX_FLAGS.ALL_LABELS) !== 0) {
    return affix.arAllowedItemLabels.every((l) => labels.has(l));
  }
  return affix.arAllowedItemLabels.some((l) => labels.has(l));
}

/** Ids of the given item types the affix can roll on, in the given order. */
export function itemTypesForAffix(
  affix: Pick<RawAffix, 'dwFlags' | 'arAllowedItemLabels'>,
  itemTypes: readonly RawItemType[],
): string[] {
  return itemTypes.filter((t) => affixMatchesItemType(affix, t)).map((t) => t.id);
}

export function itemTypeDir(d4dataRoot: string): string {
  return path.join(d4dataRoot, 'json', 'base', 'meta', 'ItemType');
}

/**
 * Loads the listed item types, in the listed order. Each must exist and be
 * usable by the class, so a renamed or reclassified item type fails the run.
 */
export function loadItemTypes(
  d4dataRoot: string,
  ids: readonly string[],
  classIndex: number,
): RawItemType[] {
  return ids.map((id) => {
    const file = path.join(itemTypeDir(d4dataRoot), `${id}.itt.json`);
    let json: unknown;
    try {
      json = readJsonFile(file);
    } catch (err) {
      throw new DataFormatError(`ItemType ${id}`, `missing or unreadable (${(err as Error).message})`);
    }
    const itemType = parseItemType(id, json);
    if (!itemType.usableByClass[classIndex]) {
      throw new DataFormatError(`ItemType ${id}`, `not usable by class index ${classIndex}`);
    }
    return itemType;
  });
}
