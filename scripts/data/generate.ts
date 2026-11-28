// `npm run data:generate`: fetch the pinned d4data → extract → resolve names →
// validate → write `src/data/generated/barbarian.json`. The file holds only
// what the site needs; any validation problem stops the run before writing.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SCHEMA_VERSION, type AffixEntry, type AffixVariantData, type D4DataSource, type GameData } from '../../src/data/schema.ts';
import { D4DATA_COMMIT, D4DATA_REPO_URL } from './config.ts';
import { extractAll, type AffixVariant, type ExtractOptions, type Extraction } from './extract/index.ts';
import { DataFormatError } from './extract/json.ts';
import { loadNameTables, resolveAll, type NameOutcome, type ResolvedName } from './extract/names.ts';
import { loadName, OPERATIONS, PRISM_OPTIONAL } from './extract/prisms.ts';
import { fetchPinnedD4data, PROJECT_ROOT } from './fetch.ts';
import { assertValid, type ValidationExpectations, type ValidationInput } from './validate.ts';

export const OUTPUT_FILE = path.join(PROJECT_ROOT, 'src', 'data', 'generated', 'barbarian.json');

const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Groups named variants into one entry per display name, sorted by name, variants by id. */
export function groupByDisplayName(
  variants: readonly AffixVariant[],
  names: ReadonlyMap<string, ResolvedName>,
): AffixEntry[] {
  const groups = new Map<string, AffixVariantData[]>();
  for (const v of variants) {
    const resolved = names.get(v.id);
    if (resolved === undefined) continue; // reported by the validator
    const data: AffixVariantData = {
      id: v.id,
      itemTypes: [...v.itemTypes],
      weight: v.weight,
      prisms: [...v.prisms],
      family: v.family,
      category: v.category,
      nameSource: resolved.nameSource,
    };
    groups.set(resolved.name, [...(groups.get(resolved.name) ?? []), data]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => byString(a, b))
    .map(([name, vs]) => ({ name, variants: vs.sort((a, b) => byString(a.id, b.id)) }));
}

/** Assembles the data file from an extraction and the name outcomes. */
export function assembleGameData(
  source: D4DataSource,
  x: Extraction,
  activeNames: readonly NameOutcome[],
  itemTypeName: (id: string) => string | undefined,
): GameData {
  const names = new Map<string, ResolvedName>();
  for (const o of activeNames) if (o.resolved !== null) names.set(o.id, o.resolved);
  const recipes = [...x.cube.recipes].sort((a, b) => byString(a.id, b.id));
  return {
    schemaVersion: SCHEMA_VERSION,
    d4data: { ...source },
    prisms: x.cube.prisms.map((p) => ({
      id: p.id,
      name: p.name,
      sourceRecipes: recipes.filter((r) => r.prismItem === p.id).map((r) => r.id),
    })),
    operations: OPERATIONS.map((op) => ({ id: op, name: x.cube.operationNames[op], prismOptional: PRISM_OPTIONAL[op] })),
    recipes: recipes.map((r) => ({
      id: r.id,
      operation: r.operation,
      prism: r.prismItem,
      minQuality: r.minQuality,
      maxQuality: r.maxQuality,
    })),
    itemTypes: x.itemTypes.map((t) => {
      const name = itemTypeName(t.id);
      if (name === undefined || name === '') throw new DataFormatError(`ItemType ${t.id}`, 'no English name');
      return { id: t.id, name };
    }),
    affixes: groupByDisplayName(x.variants, names),
  };
}

/** Extracts, names and assembles the data from a d4data checkout, without validating it. */
export function buildGameData(
  d4dataRoot: string,
  source: D4DataSource,
  options: ExtractOptions = {},
): ValidationInput {
  const x = extractAll(d4dataRoot, options);
  const activeNames = resolveAll(x.activeAffixes, loadNameTables(d4dataRoot));
  const data = assembleGameData(source, x, activeNames, (id) => loadName(d4dataRoot, `ItemType_${id}`));
  return { activeNames, data };
}

export function formatGameData(data: GameData): string {
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** Builds, validates and writes the data file. Returns the validated data. */
export function generate(
  d4dataRoot: string,
  source: D4DataSource,
  outFile: string,
  options: { extract?: ExtractOptions; expected?: ValidationExpectations } = {},
): GameData {
  const input = buildGameData(d4dataRoot, source, options.extract);
  assertValid(input, options.expected);
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, formatGameData(input.data));
  return input.data;
}

function main(): void {
  const root = fetchPinnedD4data();
  const build = readFileSync(path.join(root, 'buildVersion.txt'), 'utf8').trim();
  const data = generate(root, { repo: D4DATA_REPO_URL, commit: D4DATA_COMMIT, build }, OUTPUT_FILE);
  const variants = data.affixes.reduce((n, a) => n + a.variants.length, 0);
  console.log(
    `[data:generate] wrote ${path.relative(PROJECT_ROOT, OUTPUT_FILE)}: build ${build}, ` +
      `${data.affixes.length} affixes (${variants} variants), ${data.prisms.length} prisms, ${data.itemTypes.length} item types`,
  );
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) main();
