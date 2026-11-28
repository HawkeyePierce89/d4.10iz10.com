// Affix definitions (`json/base/meta/Affix/*.aff.json`) and the filter that
// keeps only the affixes that can roll on Barbarian gear.

import path from 'node:path';
import {
  arrayField,
  asRecord,
  DataFormatError,
  listDataFiles,
  numberArrayField,
  numberField,
  readJsonFile,
  refName,
  refNameList,
} from './json.ts';

/** `dwFlags` bits used by the active-affix filter and item-type matching. */
export const AFFIX_FLAGS = {
  /** Bits 0x1 and 0x2 are always set together on random-roll pool affixes. */
  RANDOM_ROLL: 0x1 | 0x2,
  /** Granted explicitly only (uniques, tempers, runewords, seasonal pools). */
  EXPLICIT_ONLY: 0x4,
  /** The item type must carry every one of the affix's allowed labels. */
  ALL_LABELS: 0x40,
  /** Legacy or disabled affix. */
  DEPRECATED: 0x80,
} as const;

/** `eAffixType` values of gear affixes. */
export const GEAR_AFFIX_TYPES: readonly number[] = [0, 2];

/** One attribute an affix grants; Task 4 resolves the display name from it. */
export interface AffixAttribute {
  eAttribute: number;
  nParam: number;
  /** `__eAttribute_name__`, the extractor's annotation, when present; used as a cross-check only. */
  name?: string;
}

/** The fields of an affix file the pipeline reads. */
export interface RawAffix {
  id: string;
  eAffixType: number;
  eMagicType: number;
  bIsTemperedAffix: boolean;
  dwFlags: number;
  fAllowedForPlayerClass: number[];
  nWeight: number;
  arAllowedItemLabels: number[];
  eCategory: number;
  /** `gbidAffixFamily` name, or null. */
  family: string | null;
  /** `arAffixSkillTags` names. */
  skillTags: string[];
  /** `arAffixTags` names. */
  affixTags: string[];
  attributes: AffixAttribute[];
}

export function parseAffix(id: string, json: unknown): RawAffix {
  const ctx = `Affix ${id}`;
  const d = asRecord(json, ctx);
  const attributes = arrayField(d, 'ptItemAffixAttributes', ctx).map((raw, i) => {
    const actx = `${ctx} ptItemAffixAttributes[${i}]`;
    const attr = asRecord(asRecord(raw, actx)['tAttribute'], `${actx}.tAttribute`);
    const parsed: AffixAttribute = {
      eAttribute: numberField(attr, 'eAttribute', `${actx}.tAttribute`),
      nParam: numberField(attr, 'nParam', `${actx}.tAttribute`),
    };
    const name = attr['__eAttribute_name__'];
    if (typeof name === 'string') parsed.name = name;
    return parsed;
  });
  return {
    id,
    eAffixType: numberField(d, 'eAffixType', ctx),
    eMagicType: numberField(d, 'eMagicType', ctx),
    bIsTemperedAffix: Boolean(d['bIsTemperedAffix']),
    dwFlags: numberField(d, 'dwFlags', ctx),
    fAllowedForPlayerClass: numberArrayField(d, 'fAllowedForPlayerClass', ctx),
    nWeight: numberField(d, 'nWeight', ctx),
    arAllowedItemLabels: numberArrayField(d, 'arAllowedItemLabels', ctx),
    eCategory: numberField(d, 'eCategory', ctx),
    family: refName(d['gbidAffixFamily'], `${ctx} gbidAffixFamily`),
    skillTags: refNameList(d, 'arAffixSkillTags', ctx),
    affixTags: refNameList(d, 'arAffixTags', ctx),
    attributes,
  };
}

/**
 * The ticket's definition of an active gear affix for one class:
 * - `eAffixType` is 0 or 2, `eMagicType` is 0, `bIsTemperedAffix` is false;
 * - `dwFlags` has bits 0x1 and 0x2 set and bits 0x4 and 0x80 clear;
 * - `fAllowedForPlayerClass[classIndex]` is truthy;
 * - `nWeight` > 0 and `arAllowedItemLabels` is non-empty.
 */
export function isActiveAffix(affix: RawAffix, classIndex: number): boolean {
  const f = affix.dwFlags;
  return (
    GEAR_AFFIX_TYPES.includes(affix.eAffixType) &&
    affix.eMagicType === 0 &&
    !affix.bIsTemperedAffix &&
    (f & AFFIX_FLAGS.RANDOM_ROLL) === AFFIX_FLAGS.RANDOM_ROLL &&
    (f & AFFIX_FLAGS.EXPLICIT_ONLY) === 0 &&
    (f & AFFIX_FLAGS.DEPRECATED) === 0 &&
    Boolean(affix.fAllowedForPlayerClass[classIndex]) &&
    affix.nWeight > 0 &&
    affix.arAllowedItemLabels.length > 0
  );
}

export function affixDir(d4dataRoot: string): string {
  return path.join(d4dataRoot, 'json', 'base', 'meta', 'Affix');
}

/** Parses every affix file and keeps the active ones for the class. */
export function loadActiveAffixes(d4dataRoot: string, classIndex: number): RawAffix[] {
  const active: RawAffix[] = [];
  for (const [id, file] of listDataFiles(affixDir(d4dataRoot), '.aff.json')) {
    let json: unknown;
    try {
      json = readJsonFile(file);
    } catch (err) {
      throw new DataFormatError(`Affix ${id}`, `unreadable JSON (${(err as Error).message})`);
    }
    const affix = parseAffix(id, json);
    if (isActiveAffix(affix, classIndex)) active.push(affix);
  }
  return active;
}
