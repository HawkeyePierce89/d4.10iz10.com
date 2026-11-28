// English display names of affixes, resolved from the game data alone (no
// hand-written name table):
//
//   affix attribute (eAttribute, nParam)
//     -> attribute record: core (`attributes.json`, eAttribute >= 0) or data
//        (`DataAttributes.gam.json`, eAttribute < 0) — name and parameter type
//     -> `AttributeDescriptions` label (case-insensitive; `Attr#Param` first)
//     -> template text, with {VALUE1} replaced by the parameter text when the
//        attribute takes a parameter
//     -> formatting and value tokens removed.
//
// Parameter text: damage types and resources go through the enum names that
// the compiled `Attr#Name` formulas in `ui.glo.json` reveal, into the
// `UIToolTips` labels Damage_<Type> / Resource_Type_<Name>. Skill ranks go
// through the power SNO in `CoreTOC_flat.json` into `Power_<name>`, or through
// GBID group 56 into `SkillTags`.

import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  arrayField,
  asRecord,
  DataFormatError,
  isRecord,
  numberField,
  parseStringList,
  readJsonFile,
  stripMarkup,
} from './json.ts';
import type { NameSource } from '../../../src/data/schema.ts';
import type { AffixAttribute } from './affixes.ts';

export type { NameSource };

/** `eParameterType` / `eAttribParamType` values the resolver understands. */
export const PARAM_TYPE = { NONE: -1, DAMAGE_TYPE: 0, POWER: 5, RESOURCE_TYPE: 7, SKILL_TAG: 32 } as const;

/** CoreTOC group of Power SNOs. */
export const POWER_SNO_GROUP = 29;
/** GBID group of skill tags. */
export const SKILL_TAG_GBID_GROUP = '56';
/** High bit that marks a data attribute in `eAttribute`. */
export const DATA_ATTRIBUTE_BIT = 0x80000000;


export interface AttributeRecord {
  name: string;
  /** Parameter type, or -1 when the attribute takes no parameter. */
  paramType: number;
}

export interface LabelEntry {
  /** The label exactly as stored. */
  label: string;
  text: string;
}

/** Labels of a string list keyed by lower-cased label. */
export type LabelIndex = ReadonlyMap<string, LabelEntry>;

export interface NameTables {
  coreAttributes: ReadonlyMap<number, AttributeRecord>;
  /** Keyed by the unsigned eAttribute value (high bit set). */
  dataAttributes: ReadonlyMap<number, AttributeRecord>;
  /** Enum value names keyed by `enumKey(paramType, value)`. */
  enumNames: ReadonlyMap<string, string>;
  attributeDescriptions: LabelIndex;
  uiToolTips: LabelIndex;
  skillTags: LabelIndex;
  /** Power SNO id -> power name (CoreTOC group 29 only). */
  powerSno: (sno: number) => string | undefined;
  /** Power name -> its `Power_<name>` string list `name` text. */
  powerName: (power: string) => string | undefined;
  /** Unsigned skill-tag GBID -> skill tag name. */
  skillTagGbid: (gbid: number) => string | undefined;
}

export class NameResolutionError extends Error {
  constructor(affixId: string, message: string) {
    super(`Affix ${affixId}: ${message}`);
    this.name = 'NameResolutionError';
  }
}

// ---------------------------------------------------------------- tables

/** Core attributes from the root `attributes.json` (name -> record). */
export function parseCoreAttributes(json: unknown): Map<number, AttributeRecord> {
  const root = asRecord(json, 'attributes.json');
  const byIndex = new Map<number, AttributeRecord>();
  for (const [name, raw] of Object.entries(root)) {
    const ctx = `attributes.json ${name}`;
    const rec = asRecord(raw, ctx);
    byIndex.set(numberField(rec, 'eAttrib', ctx), { name, paramType: numberField(rec, 'eParameterType', ctx) });
  }
  return byIndex;
}

/** Data attributes from `DataAttributes.gam.json`, keyed by unsigned eAttribute. */
export function parseDataAttributes(json: unknown): Map<number, AttributeRecord> {
  const ctx = 'DataAttributes.gam.json';
  const byKey = new Map<number, AttributeRecord>();
  arrayField(asRecord(json, ctx), 'ptData', ctx).forEach((table, t) => {
    const tctx = `${ctx} ptData[${t}]`;
    arrayField(asRecord(table, tctx), 'tEntries', tctx).forEach((raw, i) => {
      const ectx = `${tctx} tEntries[${i}]`;
      const entry = asRecord(raw, ectx);
      const name = entry['szName'];
      if (typeof name !== 'string') throw new DataFormatError(ectx, 'szName must be a string');
      const key = numberField(entry, 'nDataAttribKey', ectx);
      byKey.set((key | DATA_ATTRIBUTE_BIT) >>> 0, { name, paramType: numberField(entry, 'eAttribParamType', ectx) });
    });
  });
  return byKey;
}

export function lookupAttribute(tables: Pick<NameTables, 'coreAttributes' | 'dataAttributes'>, eAttribute: number): AttributeRecord | undefined {
  return eAttribute < 0 ? tables.dataAttributes.get(eAttribute >>> 0) : tables.coreAttributes.get(eAttribute);
}

export function enumKey(paramType: number, value: number): string {
  return `${paramType}:${value}`;
}

/** A compiled single-attribute formula: six little-endian int32 (5, 0, attr, param, 0, 0). */
const COMPILED_ATTRIBUTE_OP = 5;
const COMPILED_ATTRIBUTE_BYTES = 24;
const FORMULA_ATTR_PARAM = /^([A-Za-z0-9_]+)#([A-Za-z0-9_]+)$/;

/** Decodes one compiled formula to (eAttribute, nParam), or null when it is not a bare attribute read. */
export function decodeAttributeFormula(compiled: string): { eAttribute: number; nParam: number } | null {
  const bytes = Buffer.from(compiled, 'base64');
  if (bytes.length !== COMPILED_ATTRIBUTE_BYTES) return null;
  const ints = [0, 1, 2, 3, 4, 5].map((i) => bytes.readInt32LE(i * 4));
  const [op, z0, eAttribute, nParam, z1, z2] = ints as [number, number, number, number, number, number];
  if (op !== COMPILED_ATTRIBUTE_OP || z0 !== 0 || z1 !== 0 || z2 !== 0) return null;
  return { eAttribute, nParam };
}

/**
 * Recovers enum value names from the `{ value: "Attr#Name", compiled }`
 * formulas anywhere in a JSON tree (in practice `ui.glo.json`): the compiled
 * form names the attribute and the numeric parameter, the source text names
 * the parameter. A formula only counts when the decoded attribute is the
 * named one and takes a parameter. Conflicting names for one value fail.
 */
export function decodeEnumNames(
  json: unknown,
  tables: Pick<NameTables, 'coreAttributes' | 'dataAttributes'>,
): Map<string, string> {
  const names = new Map<string, string>();
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!isRecord(node)) return;
    const value = node['value'];
    const compiled = node['compiled'];
    if (typeof value === 'string' && typeof compiled === 'string') {
      const m = FORMULA_ATTR_PARAM.exec(value);
      const decoded = m === null ? null : decodeAttributeFormula(compiled);
      const attr = decoded === null ? undefined : lookupAttribute(tables, decoded.eAttribute);
      if (m !== null && decoded !== null && attr !== undefined && attr.name === m[1] && attr.paramType !== PARAM_TYPE.NONE) {
        const key = enumKey(attr.paramType, decoded.nParam);
        const name = m[2] as string;
        const prev = names.get(key);
        if (prev !== undefined && prev !== name) {
          throw new DataFormatError('Enum formulas', `parameter type ${attr.paramType} value ${decoded.nParam} is both ${prev} and ${name}`);
        }
        names.set(key, name);
      }
    }
    for (const child of Object.values(node)) visit(child);
  };
  visit(json);
  return names;
}

/** A string list as a case-insensitive label index. Two labels differing only in case fail. */
export function labelIndex(json: unknown, context: string): Map<string, LabelEntry> {
  const index = new Map<string, LabelEntry>();
  for (const [label, text] of parseStringList(json, context)) {
    const key = label.toLowerCase();
    const prev = index.get(key);
    if (prev !== undefined && prev.text !== text) {
      throw new DataFormatError(context, `labels ${prev.label} and ${label} differ only in case`);
    }
    index.set(key, { label, text });
  }
  return index;
}

/** Power SNO lookup over `CoreTOC_flat.json` (`{ "<sno>": ["<name>", <group>] }`). */
export function powerSnoLookup(json: unknown): (sno: number) => string | undefined {
  const toc = asRecord(json, 'CoreTOC_flat.json');
  return (sno) => {
    const entry = toc[String(sno)];
    if (!Array.isArray(entry) || entry[1] !== POWER_SNO_GROUP || typeof entry[0] !== 'string') return undefined;
    return entry[0];
  };
}

/** Skill-tag lookup over `GBID.json` group 56 (`{ "56": { "<gbid>": ["<name>"] } }`). */
export function skillTagGbidLookup(json: unknown): (gbid: number) => string | undefined {
  const group = asRecord(json, 'GBID.json')[SKILL_TAG_GBID_GROUP];
  const entries = isRecord(group) ? group : {};
  return (gbid) => {
    const entry = entries[String(gbid >>> 0)];
    return Array.isArray(entry) && typeof entry[0] === 'string' ? entry[0] : undefined;
  };
}

const STRING_LIST_DIR = ['json', 'enUS_Text', 'meta', 'StringList'];

/** Loads every table the resolver needs from a d4data checkout. */
export function loadNameTables(d4dataRoot: string): NameTables {
  const stlDir = path.join(d4dataRoot, ...STRING_LIST_DIR);
  const stl = (id: string): Map<string, LabelEntry> =>
    labelIndex(readJsonFile(path.join(stlDir, `${id}.stl.json`)), `StringList ${id}`);
  const coreAttributes = parseCoreAttributes(readJsonFile(path.join(d4dataRoot, 'attributes.json')));
  const dataAttributes = parseDataAttributes(
    readJsonFile(path.join(d4dataRoot, 'json', 'base', 'meta', 'GameBalance', 'DataAttributes.gam.json')),
  );
  const enumNames = decodeEnumNames(readJsonFile(path.join(d4dataRoot, 'json', 'base', 'meta', 'Global', 'ui.glo.json')), {
    coreAttributes,
    dataAttributes,
  });
  const powerNames = new Map<string, string | undefined>();
  return {
    coreAttributes,
    dataAttributes,
    enumNames,
    attributeDescriptions: stl('AttributeDescriptions'),
    uiToolTips: stl('UIToolTips'),
    skillTags: stl('SkillTags'),
    powerSno: powerSnoLookup(readJsonFile(path.join(d4dataRoot, 'json', 'CoreTOC_flat.json'))),
    powerName: (power) => {
      if (!powerNames.has(power)) {
        const file = path.join(stlDir, `Power_${power}.stl.json`);
        const entry = existsSync(file) ? labelIndex(readJsonFile(file), `StringList Power_${power}`).get('name') : undefined;
        powerNames.set(power, entry?.text);
      }
      return powerNames.get(power);
    },
    skillTagGbid: skillTagGbidLookup(readJsonFile(path.join(d4dataRoot, 'json', 'GBID.json'))),
  };
}

// ---------------------------------------------------------------- formatting

// Tooltip templates use three kinds of tokens, all visible in the
// AttributeDescriptions data: value placeholders (`{VALUE}`, `{VALUE2}`, or a
// bracketed expression `[{VALUE2}*100|1%|]`), style tags (`{c_important}`,
// `{/c}`, `{u}`, `{icon:...}`) and plural selectors (`|4Second:Seconds;`).
// A name keeps no value: a leading value (with its sign or `x`) is dropped,
// an inner one becomes "X". The cleaned name must hold no token residue.

const VALUE_TOKEN = String.raw`(?:\[[^\]]*\]|\{VALUE\d*\})`;
const STYLE_TAG = /\{(?!VALUE\d*\})[^{}]*\}/gi;
const PLURAL = /\|\d+([^:|;]*):([^;]*);/g;
const LEADING_VALUE = new RegExp(String.raw`^\s*[+x]?${VALUE_TOKEN}\s*`, 'i');
const INNER_PERCENT_VALUE = /\[[^\]]*%[^\]]*\]/g;
const INNER_VALUE = new RegExp(VALUE_TOKEN, 'gi');
const RESIDUE = /[{}[\]|]/;

/** Turns a tooltip template (parameter already substituted) into a display name. */
export function cleanTemplate(template: string): string {
  return template
    .replace(STYLE_TAG, '')
    .replace(PLURAL, '$2')
    .replace(LEADING_VALUE, '')
    .replace(INNER_PERCENT_VALUE, 'X%')
    .replace(INNER_VALUE, 'X')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------- resolution

export interface ResolvedName {
  name: string;
  nameSource: NameSource;
  /** The AttributeDescriptions label the name came from. */
  label: string;
}

/** The parameter's enum name (if any) and English text. */
function parameterText(
  affixId: string,
  attr: AttributeRecord,
  nParam: number,
  tables: NameTables,
): { enumName: string; text: string } {
  const fail = (msg: string): never => {
    throw new NameResolutionError(affixId, `${attr.name} parameter ${nParam}: ${msg}`);
  };
  switch (attr.paramType) {
    case PARAM_TYPE.DAMAGE_TYPE:
    case PARAM_TYPE.RESOURCE_TYPE: {
      const enumName = tables.enumNames.get(enumKey(attr.paramType, nParam)) ?? fail('no enum name in the compiled formulas');
      const label = (attr.paramType === PARAM_TYPE.DAMAGE_TYPE ? 'Damage_' : 'Resource_Type_') + enumName;
      const entry = tables.uiToolTips.get(label.toLowerCase()) ?? fail(`UIToolTips has no label ${label}`);
      return { enumName, text: entry.text };
    }
    case PARAM_TYPE.POWER: {
      const power = tables.powerSno(nParam) ?? fail('not a power SNO in CoreTOC');
      return { enumName: power, text: tables.powerName(power) ?? fail(`Power_${power} has no name`) };
    }
    case PARAM_TYPE.SKILL_TAG: {
      const tag = tables.skillTagGbid(nParam) ?? fail('not a skill tag GBID');
      const entry = tables.skillTags.get(`${tag}_TagName`.toLowerCase()) ?? fail(`SkillTags has no label ${tag}_TagName`);
      return { enumName: tag, text: entry.text };
    }
    default:
      return fail(`unsupported parameter type ${attr.paramType}`);
  }
}

function attributeRecord(affixId: string, a: AffixAttribute, tables: NameTables): AttributeRecord {
  const attr = lookupAttribute(tables, a.eAttribute);
  if (attr === undefined) throw new NameResolutionError(affixId, `unknown attribute ${a.eAttribute}`);
  if (a.name !== undefined && a.name !== attr.name) {
    throw new NameResolutionError(affixId, `attribute ${a.eAttribute} is ${attr.name}, but the affix names it ${a.name}`);
  }
  return attr;
}

function finish(affixId: string, template: string, label: string, nameSource: NameSource): ResolvedName {
  const name = cleanTemplate(template);
  if (name === '' || RESIDUE.test(name)) {
    throw new NameResolutionError(affixId, `template "${template}" of ${label} does not clean to a name ("${name}")`);
  }
  return { name, nameSource, label };
}

/** Longest common `_`-separated prefix of attribute names. */
export function commonPrefix(names: readonly string[]): string {
  const parts = names.map((n) => n.split('_'));
  const first = parts[0] ?? [];
  let n = 0;
  while (n < first.length && parts.every((p) => p[n] === first[n])) n++;
  return first.slice(0, n).join('_');
}

/**
 * Resolves one affix's display name. A single attribute uses its own label
 * (parameter-specific first). Several attributes have no label of their
 * own; the name is inferred from the `<common prefix>_Combined` label.
 */
export function resolveAffixName(
  affix: { id: string; attributes: readonly AffixAttribute[] },
  tables: NameTables,
): ResolvedName {
  const labels = tables.attributeDescriptions;
  const records = affix.attributes.map((a) => attributeRecord(affix.id, a, tables));
  const [single] = affix.attributes;
  if (single === undefined) throw new NameResolutionError(affix.id, 'has no attributes');

  if (affix.attributes.length > 1) {
    if (affix.attributes.some((a, i) => a.nParam !== -1 && records[i]?.paramType !== PARAM_TYPE.NONE)) {
      throw new NameResolutionError(affix.id, 'several attributes with a parameter');
    }
    const prefix = commonPrefix(records.map((r) => r.name));
    const label = `${prefix}_Combined`;
    const entry = prefix === '' ? undefined : labels.get(label.toLowerCase());
    if (entry === undefined) throw new NameResolutionError(affix.id, `several attributes and no ${label} label`);
    return finish(affix.id, entry.text, entry.label, 'inferred');
  }

  const attr = records[0] as AttributeRecord;
  if (attr.paramType === PARAM_TYPE.NONE || single.nParam === -1) {
    const entry = labels.get(attr.name.toLowerCase());
    if (entry === undefined) throw new NameResolutionError(affix.id, `AttributeDescriptions has no label ${attr.name}`);
    return finish(affix.id, entry.text, entry.label, 'label');
  }

  const param = parameterText(affix.id, attr, single.nParam, tables);
  const specific = labels.get(`${attr.name}#${param.enumName}`.toLowerCase());
  const entry = specific ?? labels.get(attr.name.toLowerCase());
  if (entry === undefined) throw new NameResolutionError(affix.id, `AttributeDescriptions has no label ${attr.name}`);
  if (specific === undefined && !/\{VALUE1\}/i.test(entry.text)) {
    throw new NameResolutionError(affix.id, `label ${entry.label} has no {VALUE1} for the parameter`);
  }
  const paramText = stripMarkup(param.text);
  return finish(affix.id, entry.text.replace(/\{VALUE1\}/gi, () => paramText), entry.label, 'label');
}

export interface NameOutcome {
  id: string;
  /** Null when the name could not be resolved; `error` then says why. */
  resolved: ResolvedName | null;
  error?: string;
}

/** Resolves every affix, collecting failures instead of stopping at the first. */
export function resolveAll(
  affixes: ReadonlyArray<{ id: string; attributes: readonly AffixAttribute[] }>,
  tables: NameTables,
): NameOutcome[] {
  return affixes.map((affix) => {
    try {
      return { id: affix.id, resolved: resolveAffixName(affix, tables) };
    } catch (err) {
      if (!(err instanceof NameResolutionError)) throw err;
      return { id: affix.id, resolved: null, error: err.message };
    }
  });
}
