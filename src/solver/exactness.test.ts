// Exactness corpus: every solver speed-up must leave fresh-solve results
// unchanged. The reference is `fixtures/v1-exactness.json`, recorded once
// from the v1 solver (commit 95b18af) and never re-recorded from a later
// solver. If the corpus has to change, record it from the v1 commit in a
// separate git worktree:
//
//   RECORD_V1_FIXTURE=1 npx vitest run src/solver/exactness.test.ts
//
// The corpus:
// - the regression cases and the acceptance probes, with the dependence check;
// - seeded random samples without the dependence check, in two sets that
//   both cover every item type: general random items, targets, prism
//   inventories and assumptions (`randomStart`), and full Legendary items
//   guarding two or three GA rows (`randomGuardedStart`), which reach the
//   risky and farming paths. A seed whose v1 solve hits the state cap, or
//   whose item already meets its target, is skipped at recording time and
//   the next seed is used, so every recorded sample is a real comparison.
//
// Each entry stores its inputs too. Compare mode regenerates every input
// from its definition (or seed) and checks it against the stored one, so a
// changed generator fails loudly instead of comparing different problems.

import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import type { Assumptions, ItemState, PrismInventory, Target } from '../rules/types.ts';
import { makeRng, type Rng } from '../test/prng.ts';
import { randomAssumptions, randomGuardedStart, randomInventory, randomStart, type Start } from '../test/randomItems.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { ExplorationCapError } from './explore.ts';
import { ALL_CASES, ALL_PROBES } from './regressionCases.ts';
import { handleSolveRequest } from './protocol.ts';
import { needsDependenceCheck, solve } from './solve.ts';
import type { SolveResult } from './types.ts';

// `src` is type-checked without Node's types (it also builds for the
// browser), so the test reaches `fs` and the environment untyped: the module
// name is a variable, which TypeScript does not resolve.
interface Fs {
  readFileSync(path: URL, encoding: 'utf8'): string;
  writeFileSync(path: URL, data: string): void;
}
const FS_MODULE = 'node:fs';
const fs = (await import(/* @vite-ignore */ FS_MODULE)) as Fs;
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

const FIXTURE_PATH = new URL('./fixtures/v1-exactness.json', import.meta.url);
const RECORD = env.RECORD_V1_FIXTURE === '1';

/** State cap of the random solves; a v1 solve beyond it is skipped at recording time. */
const RANDOM_CAP = 20_000;
/** Relative tolerance on numbers. */
const TOLERANCE = 1e-9;
/** A named entry with the dependence check takes tens of seconds in v1. */
const NAMED_TIMEOUT_MS = 600_000;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

interface Input {
  state: ItemState;
  target: Target;
  assumptions: Assumptions;
  inventory: PrismInventory;
  checkDependence: boolean;
  /** State cap, or null for the solver's default. */
  cap: number | null;
}

interface RandomSet {
  id: string;
  samples: number;
  /** Seed of the first sample; skipped seeds move on to the next one. */
  seedBase: number;
  start(rng: Rng, itemType: string): Start;
  /** Chance that a prism's count is zero. */
  zeroChance: number;
}

const RANDOM_SETS: readonly RandomSet[] = [
  { id: 'general', samples: 200, seedBase: 20261129, start: randomStart, zeroChance: 1 / 3 },
  { id: 'guarded', samples: 100, seedBase: 1_000_000, start: randomGuardedStart, zeroChance: 0.6 },
];

interface Entry {
  name: string;
  /** Random set of a sample; null for a regression case or probe. */
  set: string | null;
  /** Seed of a random sample; null for a regression case or probe. */
  seed: number | null;
  input: Json;
  result: Json;
}

interface Fixture {
  note: string;
  solver: string;
  entries: Entry[];
}

/** Plain JSON; non-finite numbers become strings, so they survive the round trip. */
function toJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value, (_key, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v))) as Json;
}

/** The recorded projection of a solve result. */
function project(r: SolveResult, checkDependence: boolean): Json {
  return toJson({
    verdict: r.verdict,
    reasons: r.reasons.map((reason) => reason.kind),
    next: r.next === null ? null : { action: r.next.action, safe: r.next.analysis.safe, protectedHits: r.next.analysis.protectedHits },
    prismsToFarm: r.prismsToFarm,
    farmOptions: r.farmOptions,
    routes: r.routes.map((route) => ({ next: route.next.action, lossChance: route.lossChance })),
    successChance: r.successChance,
    materials: r.materials === null ? null : { operations: r.materials.operations, prisms: r.materials.prisms },
    ...(checkDependence ? { dependsOn: r.dependsOn } : {}),
  });
}

function run(input: Input): SolveResult {
  return solve(input.state, input.target, input.assumptions, input.inventory, {
    checkDependence: input.checkDependence,
    ...(input.cap === null ? {} : { cap: input.cap }),
  });
}

/**
 * The page's path: the main result without the dependence check, then the
 * check as a separate request through the worker protocol, both
 * structured-cloned as they would cross the worker boundary. `solve` with
 * the check on calls the same `checkDependence` (solve.test.ts compares the
 * two paths).
 */
function runSplit(input: Input): SolveResult {
  const base = { id: 1, state: input.state, target: input.target, assumptions: input.assumptions, inventory: input.inventory };
  const options = input.cap === null ? {} : { cap: input.cap };
  const main = structuredClone(handleSolveRequest(structuredClone({ ...base, kind: 'solve', options: { ...options, checkDependence: false } })));
  if (!main.ok || main.kind !== 'solve') throw new Error(`the solve request failed: ${JSON.stringify(main)}`);
  expect(main.result.dependenceChecked).toBe(!needsDependenceCheck(main.result));
  const request = { ...base, kind: 'dependence', options, main: { verdict: main.result.verdict, next: main.result.next?.action ?? null } } as const;
  const dependence = structuredClone(handleSolveRequest(structuredClone(request)));
  if (!dependence.ok || dependence.kind !== 'dependence') throw new Error(`the dependence request failed: ${JSON.stringify(dependence)}`);
  return { ...main.result, dependsOn: dependence.dependsOn, dependenceChecked: true };
}

function namedInputs(): { name: string; input: Input }[] {
  return [...ALL_CASES, ...ALL_PROBES].map((c) => ({
    name: c.name,
    input: { state: c.state, target: c.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: c.inventory, checkDependence: true, cap: null },
  }));
}

/** The sample of a seed; the slot fixes the item type, so every type is covered. */
function randomInput(set: RandomSet, seed: number, slot: number): Input {
  const rng = makeRng(seed);
  const types = gameIndex.itemTypes;
  const itemType = types[slot % types.length]?.id;
  if (itemType === undefined) throw new Error('no item types');
  const start = set.start(rng, itemType);
  return { ...start, assumptions: randomAssumptions(rng), inventory: randomInventory(rng, set.zeroChance), checkDependence: false, cap: RANDOM_CAP };
}

function randomName(set: RandomSet, slot: number, seed: number): string {
  return `${set.id} ${String(slot).padStart(3, '0')} (seed ${seed})`;
}

/** Paths where `actual` differs from `expected`: numbers within the relative tolerance, everything else exactly. */
function differences(expected: Json, actual: Json, path = '$'): string[] {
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

describe('differences', () => {
  it('accepts numbers within the relative tolerance and nothing else', () => {
    expect(differences({ a: [1, 'x'], b: null }, { a: [1 + 1e-12, 'x'], b: null })).toEqual([]);
    expect(differences({ a: 1 }, { a: 1 + 1e-6 })).toHaveLength(1);
    expect(differences({ a: 0 }, { a: 1e-20 })).toHaveLength(1);
    expect(differences({ a: 'x' }, { a: 'y' })).toEqual(['$.a: expected "x", got "y"']);
    expect(differences([1], [1, 2])).toHaveLength(1);
    expect(differences({ a: 1 }, { b: 1 })).toEqual(['$.a: missing', '$.b: unexpected']);
    expect(differences({ a: null }, { a: 0 })).toHaveLength(1);
    expect(differences('Infinity', 'Infinity')).toEqual([]);
  });
});

if (RECORD) {
  describe('exactness fixture', () => {
    it(
      'is recorded from the current solver',
      () => {
        const entries: Entry[] = namedInputs().map(({ name, input }) => ({ name, set: null, seed: null, input: toJson(input), result: project(run(input), true) }));
        const skipped: string[] = [];
        for (const set of RANDOM_SETS) {
          let seed = set.seedBase;
          let cap = 0;
          let done = 0;
          for (let slot = 0; slot < set.samples; slot++) {
            for (; ; seed++) {
              const input = randomInput(set, seed, slot);
              let result: SolveResult;
              try {
                result = run(input);
              } catch (error) {
                if (!(error instanceof ExplorationCapError)) throw error;
                cap++;
                continue;
              }
              if (result.verdict === 'done') {
                done++;
                continue;
              }
              entries.push({ name: randomName(set, slot, seed), set: set.id, seed, input: toJson(input), result: project(result, false) });
              seed++;
              break;
            }
          }
          skipped.push(`${set.id}: ${cap} seeds at the state cap, ${done} already done`);
        }
        const fixture: Fixture = {
          note: 'v1 solver results (commit 95b18af), recorded by src/solver/exactness.test.ts. Never re-record from a later solver; to change the corpus, record from the v1 commit in a separate git worktree.',
          solver: 'v1',
          entries,
        };
        // One entry per line: compact, and a changed entry shows as one line in a diff.
        const head = JSON.stringify({ note: fixture.note, solver: fixture.solver }).slice(0, -1);
        fs.writeFileSync(FIXTURE_PATH, `${head},\n"entries":[\n${fixture.entries.map((e) => JSON.stringify(e)).join(',\n')}\n]}\n`);
        console.log([`recorded ${entries.length} entries; skipped`, ...skipped].join('\n'));
      },
      3_600_000,
    );
  });
} else {
  const fixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8')) as Fixture;
  const named = namedInputs();
  const randomEntries = fixture.entries.filter((e) => e.set !== null);

  describe('exactness corpus', () => {
    it('matches its definition', () => {
      expect(fixture.solver).toBe('v1');
      expect(fixture.entries.filter((e) => e.set === null).map((e) => e.name)).toEqual(named.map((n) => n.name));
      expect(randomEntries.map((e) => e.set)).toEqual(RANDOM_SETS.flatMap((set) => Array.from({ length: set.samples }, () => set.id)));
      for (const set of RANDOM_SETS) {
        const types = new Set<string>();
        randomEntries
          .filter((e) => e.set === set.id)
          .forEach((e, slot) => {
            const input = randomInput(set, e.seed ?? 0, slot);
            types.add(input.state.itemType);
            expect(e.name).toBe(randomName(set, slot, e.seed ?? 0));
            expect(e.input).toEqual(toJson(input));
            expect(e.result).toHaveProperty('verdict');
            expect((e.result as { verdict: string }).verdict).not.toBe('done');
          });
        expect(types.size).toBe(gameIndex.itemTypes.length);
      }
    });
  });

  // AC2: the dependence request returns the fixture's `dependsOn`.
  describe('exactness against v1: regression cases and probes, dependence check as a separate request', () => {
    for (const { name, input } of named) {
      it(
        name,
        () => {
          const entry = fixture.entries.find((e) => e.set === null && e.name === name);
          expect(entry, `no fixture entry for ${name}`).toBeDefined();
          if (entry === undefined) return;
          expect(entry.input).toEqual(toJson(input));
          expect(differences(entry.result, project(runSplit(input), true))).toEqual([]);
        },
        NAMED_TIMEOUT_MS,
      );
    }
  });

  describe('exactness against v1: random samples', () => {
    for (const entry of randomEntries) {
      it(entry.name, () => {
        const input = entry.input as unknown as Input;
        expect(differences(entry.result, project(run(input), false))).toEqual([]);
      });
    }
  });
}
