// Checks the generated data before it is written. Any problem fails the run;
// nothing is patched up or skipped.

import type { GameData } from '../../src/data/schema.ts';
import type { NameOutcome } from './extract/names.ts';

export interface ValidationExpectations {
  /** Exact number of active affixes before item-type matching. */
  activeAffixCount: number;
  /** Display names that must appear exactly as written. */
  requiredNames: readonly string[];
  /** Exact number of active variants per display name, before item-type matching. */
  variantCounts: Readonly<Record<string, number>>;
}

/** The ticket's checks at the pinned build. */
export const TICKET_EXPECTATIONS: ValidationExpectations = {
  activeAffixCount: 108,
  requiredNames: [
    'Strength',
    'Maximum Life',
    'Life on Kill',
    'Life On Hit',
    'Life Regeneration',
    'Fire Resistance',
    'Cold Resistance',
    'Resistance to All Elements',
    'Attack Speed',
    'Barrier Generation',
    'Movement Speed',
    'Maximum Resource',
    'Resource Generation',
    'Fury Regeneration',
    'All Damage Multiplier',
    'Weapon Damage',
    'Critical Strike Damage Multiplier',
    'Critical Strike Chance',
    'Vulnerable Damage Multiplier',
    'Physical Damage Multiplier',
    'Cooldown Reduction',
    'Healing Received',
    'Armor',
    'to War Cry',
  ],
  variantCounts: { 'Life On Hit': 3, 'Weapon Damage': 19 },
};

export interface ValidationInput {
  /** Name resolution of every active affix, before item-type matching. */
  activeNames: readonly NameOutcome[];
  data: GameData;
}

/** Every problem found, as readable lines; empty when the data is valid. */
export function validateGameData(input: ValidationInput, expected: ValidationExpectations = TICKET_EXPECTATIONS): string[] {
  const problems: string[] = [];
  const { activeNames, data } = input;

  // Active affixes, before item-type matching.
  if (activeNames.length !== expected.activeAffixCount) {
    problems.push(`${activeNames.length} active affixes, expected ${expected.activeAffixCount}`);
  }
  for (const outcome of activeNames) {
    if (outcome.resolved === null) problems.push(`affix ${outcome.id} has no display name (${outcome.error ?? 'unresolved'})`);
  }
  for (const [name, count] of Object.entries(expected.variantCounts)) {
    const actual = activeNames.filter((o) => o.resolved?.name === name).length;
    if (actual !== count) problems.push(`${name} has ${actual} variants before item-type matching, expected ${count}`);
  }

  // The data file.
  const prismIds = new Set(data.prisms.map((p) => p.id));
  const itemTypeIds = new Set(data.itemTypes.map((t) => t.id));
  const entryNames = new Set<string>();
  const variantIds = new Set<string>();
  for (const entry of data.affixes) {
    if (entry.name.trim() === '') problems.push(`an affix entry has no display name (${entry.variants.map((v) => v.id).join(', ')})`);
    if (entryNames.has(entry.name)) problems.push(`duplicate affix entry ${entry.name}`);
    entryNames.add(entry.name);
    if (entry.variants.length === 0) problems.push(`affix ${entry.name} has no variants`);
    for (const v of entry.variants) {
      if (variantIds.has(v.id)) problems.push(`variant ${v.id} appears twice`);
      variantIds.add(v.id);
      if (v.prisms.length === 0) problems.push(`affix ${v.id} (${entry.name}) has no prism`);
      if (v.itemTypes.length === 0) problems.push(`affix ${v.id} (${entry.name}) has no item type`);
      for (const p of v.prisms) if (!prismIds.has(p)) problems.push(`affix ${v.id} names unknown prism ${p}`);
      for (const t of v.itemTypes) if (!itemTypeIds.has(t)) problems.push(`affix ${v.id} names unknown item type ${t}`);
    }
  }
  for (const t of data.itemTypes) if (t.name.trim() === '') problems.push(`item type ${t.id} has no name`);
  for (const p of data.prisms) if (p.name.trim() === '') problems.push(`prism ${p.id} has no name`);
  // JSON writes Infinity as null, and a null bound silently disables the recipe at runtime.
  for (const r of data.recipes) {
    if (!Number.isFinite(r.minQuality) || !Number.isFinite(r.maxQuality)) {
      problems.push(`recipe ${r.id} has a non-finite quality bound (${r.minQuality}..${r.maxQuality})`);
    }
  }

  // Regression names: present, and exactly as written.
  for (const name of expected.requiredNames) {
    if (entryNames.has(name)) continue;
    const near = [...entryNames].find((n) => n.toLowerCase() === name.toLowerCase());
    problems.push(near === undefined ? `required name "${name}" is missing` : `required name "${name}" is not exact: "${near}"`);
  }
  return problems;
}

export class ValidationError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`game data failed validation:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ValidationError';
    this.problems = problems;
  }
}

export function assertValid(input: ValidationInput, expected: ValidationExpectations = TICKET_EXPECTATIONS): void {
  const problems = validateGameData(input, expected);
  if (problems.length > 0) throw new ValidationError(problems);
}
