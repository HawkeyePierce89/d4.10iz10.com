// Shared helpers of the exactness corpus (`exactness.test.ts`,
// `exactness.named.test.ts`, `exactness.split.test.ts`): the corpus
// definition, the recorded projection of a result, the two solve paths, the
// fixture file and the tolerant comparison. Not imported by app code.
//
// Every later solver speed-up must leave fresh-solve results unchanged. The
// reference is `fixtures/exactness.json`, recorded once from the recording
// solver, after its last solver change, and never re-recorded from a later
// optimisation. (The v1 fixture, from commit 95b18af, was retired when the
// kept-row model changed results on purpose; the kept-row fixture, from
// commit 244c4a8, when the corrected Legendary rule did; the list model's
// fixture, recorded on top of commit 3596726, when the printed route became
// a straight recipe; the recipe model's first recording, on top of commit
// f0e5cec, when the locked-row naming fix changed the affixes four entries'
// steps name.) The recipe model's fixture (`solver: recipe`) was recorded on
// top of commit 937064f, the final recipe solver. If the corpus
// has to change, record it from the recording solver (see the fixture's
// `note`) in a separate git worktree:
//
//   RECORD_EXACTNESS_FIXTURE=1 npx vitest run src/solver/exactness.test.ts
//
// The corpus:
// - the regression cases and the acceptance probes, with the dependence
//   check, compared through both paths: `solve` with the check on
//   (`exactness.named.test.ts`), and the page's split worker path, main
//   result then dependence request (`exactness.split.test.ts`);
// - seeded random samples without the dependence check
//   (`exactness.test.ts`), in two sets that both cover every item type:
//   general random items, targets, prism inventories and assumptions
//   (`randomStart`), and full four-row items, Legendary or not, whose target
//   keeps two or three of their rows (`randomKeptStart`), which reach the
//   risky and farming paths. A seed whose solve hits the state cap, or whose
//   item already meets its target, is skipped at recording time and the next
//   seed is used, so every recorded sample is a real comparison.
//
// Each entry stores its inputs too. Compare mode regenerates every input
// from its definition (or seed) and checks it against the stored one, so a
// changed generator fails loudly instead of comparing different problems.
// The comparisons are spread over three files so the slow ones (the risky
// path with the dependence check, about three minutes for the empty-amulet
// probe through both paths) run in parallel workers.

import { expect } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import type { Assumptions, ItemState, PrismInventory, Target } from '../rules/types.ts';
import { makeRng, type Rng } from '../test/prng.ts';
import { randomAssumptions, randomInventory, randomKeptStart, randomStart, type Start } from '../test/randomItems.ts';
import { defaultClock, handleSolveRequest, type ProgressMessage } from './protocol.ts';
import { ExplorationCapError } from './explore.ts';
import { ALL_CASES, ALL_PROBES } from './regressionCases.ts';
import { needsDependenceCheck, solve } from './solve.ts';
import type { Recipe, SolveResult } from './types.ts';
import { testTimeout } from './testTimeouts.ts';

// `src` is type-checked without Node's types (it also builds for the
// browser), so the helpers reach `fs` and the environment untyped: the
// module name is a variable, which TypeScript does not resolve.
interface Fs {
  readFileSync(path: URL, encoding: 'utf8'): string;
  writeFileSync(path: URL, data: string): void;
}
const FS_MODULE = 'node:fs';
const fs = (await import(/* @vite-ignore */ FS_MODULE)) as Fs;
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

const FIXTURE_PATH = new URL('./fixtures/exactness.json', import.meta.url);
/** Record mode: `exactness.test.ts` writes the fixture and the other files compare nothing. */
export const RECORD = env.RECORD_EXACTNESS_FIXTURE === '1';
/** The solver the fixture holds; compare mode checks it. */
export const FIXTURE_SOLVER = 'recipe';
export const FIXTURE_NOTE =
  'Recipe model solver results (the printed straight recipe), recorded once by src/solver/exactness.test.ts (RECORD_EXACTNESS_FIXTURE=1) from the final recipe solver (on top of commit 937064f, the locked-row naming fix). Never re-record from a later solver; to change the corpus, record from that solver in a separate git worktree.';

/** State cap of the random solves; a solve beyond it is skipped at recording time. */
export const RANDOM_CAP = 20_000;
/** Relative tolerance on numbers. */
const TOLERANCE = 1e-9;
/** A named entry with the dependence check can take minutes (the risky path, re-solved per possibility assumption). */
export const NAMED_TIMEOUT_MS = testTimeout(600_000);
/** A random sample on the risky path takes up to about 110 s alone (general 140), longer while other files run. */
export const RANDOM_TIMEOUT_MS = testTimeout(300_000);

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface Input {
  state: ItemState;
  target: Target;
  assumptions: Assumptions;
  inventory: PrismInventory;
  checkDependence: boolean;
  /** State cap, or null for the solver's default. */
  cap: number | null;
}

export interface RandomSet {
  id: string;
  samples: number;
  /** Seed of the first sample; skipped seeds move on to the next one. */
  seedBase: number;
  start(rng: Rng, itemType: string): Start;
  /** Chance that a prism's count is zero. */
  zeroChance: number;
}

export const RANDOM_SETS: readonly RandomSet[] = [
  { id: 'general', samples: 200, seedBase: 20261129, start: randomStart, zeroChance: 1 / 3 },
  { id: 'kept', samples: 100, seedBase: 1_000_000, start: randomKeptStart, zeroChance: 0.6 },
];

/**
 * Risky samples of the seeded corpus, as (random set, slot, seed): the inputs
 * `randomInput` regenerates, whose main result took under 400 ms when this
 * list was chosen (under the corrected Legendary rule); the slower risky
 * samples are left out.
 */
export const FAST_RISKY: readonly (readonly [set: string, slot: number, seed: number])[] = [
  ['general', 14, 20261149],
  ['general', 71, 20261219],
  ['general', 81, 20261229],
  ['general', 83, 20261232],
  ['general', 87, 20261238],
  ['general', 105, 20261259],
  ['general', 111, 20261266],
  ['general', 149, 20261309],
  ['general', 159, 20261322],
  ['general', 160, 20261323],
  ['general', 162, 20261330],
  ['general', 171, 20261343],
  ['general', 172, 20261345],
  ['general', 173, 20261347],
  ['general', 177, 20261352],
  ['general', 187, 20261365],
  ['general', 193, 20261371],
  ['general', 194, 20261372],
  ['kept', 8, 1000008],
  ['kept', 11, 1000011],
  ['kept', 21, 1000021],
  ['kept', 22, 1000022],
  ['kept', 42, 1000042],
  ['kept', 44, 1000044],
  ['kept', 51, 1000051],
  ['kept', 52, 1000052],
  ['kept', 55, 1000055],
  ['kept', 56, 1000056],
  ['kept', 59, 1000059],
  ['kept', 62, 1000062],
  ['kept', 66, 1000066],
  ['kept', 78, 1000078],
  ['kept', 81, 1000081],
];

export interface Entry {
  name: string;
  /** Random set of a sample; null for a regression case or probe. */
  set: string | null;
  /** Seed of a random sample; null for a regression case or probe. */
  seed: number | null;
  input: Json;
  result: Json;
}

export interface Fixture {
  note: string;
  solver: string;
  entries: Entry[];
}

export function readFixture(): Fixture {
  return JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8')) as Fixture;
}

/** One entry per line: compact, and a changed entry shows as one line in a diff. */
export function writeFixture(fixture: Fixture): void {
  const head = JSON.stringify({ note: fixture.note, solver: fixture.solver }).slice(0, -1);
  fs.writeFileSync(FIXTURE_PATH, `${head},\n"entries":[\n${fixture.entries.map((e) => JSON.stringify(e)).join(',\n')}\n]}\n`);
}

/** Plain JSON; non-finite numbers become strings, so they survive the round trip. */
export function toJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value, (_key, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v))) as Json;
}

/**
 * The recorded projection of a printed recipe: per step, its kind, craft
 * (recipe, operation and prism; null for the Occultist), the affixes it
 * applies to, its want, repair and count, and its risk mark with the loss
 * chance; then the omission count. The estimates that only describe a step
 * (`expectedTries`, `expectedOperations`, `reachChance`) are left out, as are
 * warnings and per-prism use (the walk tests check each reach chance).
 */
export function projectRecipe(r: Recipe | null): Json {
  if (r === null) return null;
  return toJson({
    steps: r.steps.map((s) => ({ kind: s.kind, craft: s.craft, appliesTo: s.appliesTo, want: s.want, repair: s.repair, count: s.count, risk: s.risk })),
    omittedSteps: r.omittedSteps,
  });
}

/** The recorded projection of a solve result. */
export function project(r: SolveResult, checkDependence: boolean): Json {
  return toJson({
    recipe: projectRecipe(r.recipe),
    verdict: r.verdict,
    reasons: r.reasons.map((reason) => reason.kind),
    successChance: r.successChance,
    materials: r.materials === null ? null : { operations: r.materials.operations, prisms: r.materials.prisms },
    prismsToFarm: r.prismsToFarm,
    farmOptions: r.farmOptions,
    alternative: r.alternative === null ? null : { successChance: r.alternative.successChance },
    reference: r.reference,
    noRecipe: r.noRecipe,
    ...(checkDependence ? { dependsOn: r.dependsOn } : {}),
  });
}

/** `solve`, with the dependence check as the input says. */
export function run(input: Input): SolveResult {
  return solve(input.state, input.target, input.assumptions, input.inventory, {
    checkDependence: input.checkDependence,
    ...(input.cap === null ? {} : { cap: input.cap }),
  });
}

/**
 * The page's path: the main result without the dependence check, then the
 * check as a separate request through the worker protocol, both
 * structured-cloned as they would cross the worker boundary. The solve
 * request has id 1 and the dependence request id 2; with `onProgress`, both
 * report their progress through the worker's throttled path, and each
 * progress message reaches it structured-cloned.
 */
export function runSplit(input: Input, onProgress?: (message: ProgressMessage) => void): SolveResult {
  const base = { state: input.state, target: input.target, assumptions: input.assumptions, inventory: input.inventory };
  const options = input.cap === null ? {} : { cap: input.cap };
  const handle = (request: Parameters<typeof handleSolveRequest>[0]) =>
    structuredClone(
      onProgress === undefined
        ? handleSolveRequest(structuredClone(request))
        : handleSolveRequest(structuredClone(request), {}, defaultClock, (message) => onProgress(structuredClone(message))),
    );
  const main = handle({ ...base, id: 1, kind: 'solve', options: { ...options, checkDependence: false } });
  if (!main.ok || main.kind !== 'solve') throw new Error(`the solve request failed: ${JSON.stringify(main)}`);
  expect(main.result.dependenceChecked).toBe(!needsDependenceCheck(main.result));
  const dependence = handle({ ...base, id: 2, kind: 'dependence', options, main: { verdict: main.result.verdict, shape: main.result.shape } });
  if (!dependence.ok || dependence.kind !== 'dependence') throw new Error(`the dependence request failed: ${JSON.stringify(dependence)}`);
  return { ...main.result, dependsOn: dependence.dependsOn, dependenceChecked: true };
}

/** The regression cases and probes, with the dependence check. */
export function namedInputs(): { name: string; input: Input }[] {
  return [...ALL_CASES, ...ALL_PROBES].map((c) => ({
    name: c.name,
    input: { state: c.state, target: c.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: c.inventory, checkDependence: true, cap: null },
  }));
}

/** The sample of a seed; the slot fixes the item type, so every type is covered. */
export function randomInput(set: RandomSet, seed: number, slot: number): Input {
  const rng = makeRng(seed);
  const types = gameIndex.itemTypes;
  const itemType = types[slot % types.length]?.id;
  if (itemType === undefined) throw new Error('no item types');
  const start = set.start(rng, itemType);
  return { ...start, assumptions: randomAssumptions(rng), inventory: randomInventory(rng, set.zeroChance), checkDependence: false, cap: RANDOM_CAP };
}

export function randomName(set: RandomSet, slot: number, seed: number): string {
  return `${set.id} ${String(slot).padStart(3, '0')} (seed ${seed})`;
}

/** A random sample of the corpus and its result (without the dependence check). */
export interface Sample {
  seed: number;
  input: Input;
  result: SolveResult;
}

/**
 * The sample of `slot`, from the first seed at or after `seed` whose solve
 * neither hits the state cap nor starts done (the recording rule: such seeds
 * are skipped); `skipped` counts the seeds passed over by reason.
 */
export function nextSample(set: RandomSet, seed: number, slot: number, skipped: { cap: number; done: number } = { cap: 0, done: 0 }): Sample {
  for (; ; seed++) {
    const input = randomInput(set, seed, slot);
    let result: SolveResult;
    try {
      result = run(input);
    } catch (error) {
      if (!(error instanceof ExplorationCapError)) throw error;
      skipped.cap++;
      continue;
    }
    if (result.verdict === 'done') {
      skipped.done++;
      continue;
    }
    return { seed, input, result };
  }
}

/** Paths where `actual` differs from `expected`: numbers within the relative tolerance, everything else exactly. */
export function differences(expected: Json, actual: Json, path = '$'): string[] {
  if (typeof expected === 'number' && typeof actual === 'number') {
    const scale = Math.max(Math.abs(expected), Math.abs(actual));
    return expected === actual || Math.abs(expected - actual) <= TOLERANCE * scale ? [] : [`${path}: expected ${expected}, got ${actual}`];
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    if (expected.length !== actual.length) return [`${path}: expected ${expected.length} elements, got ${actual.length}`];
    return expected.flatMap((e, i) => differences(e, actual[i] as Json, `${path}[${i}]`));
  }
  if (expected !== null && actual !== null && typeof expected === 'object' && typeof actual === 'object' && !Array.isArray(expected) && !Array.isArray(actual)) {
    const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
    return keys.flatMap((k) => {
      if (!(k in expected)) return [`${path}.${k}: unexpected`];
      if (!(k in actual)) return [`${path}.${k}: missing`];
      return differences(expected[k] as Json, actual[k] as Json, `${path}.${k}`);
    });
  }
  return JSON.stringify(expected) === JSON.stringify(actual) ? [] : [`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`];
}

/**
 * The comparison of every regression case and probe through one path: the
 * stored input must equal the regenerated one, and the fresh projection the
 * stored one.
 */
export function compareNamed(fixture: Fixture, name: string, input: Input, path: (input: Input) => SolveResult): void {
  const entry = fixture.entries.find((e) => e.set === null && e.name === name);
  expect(entry, `no fixture entry for ${name}`).toBeDefined();
  if (entry === undefined) return;
  expect(entry.input).toEqual(toJson(input));
  expect(differences(entry.result, project(path(input), true))).toEqual([]);
}
