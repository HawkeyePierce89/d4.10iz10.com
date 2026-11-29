// Exactness corpus: the definition of the solver results a later speed-up
// must leave unchanged.
//
// The v1 fixture (`fixtures/v1-exactness.json`, from commit 95b18af) was
// retired when the kept-row model changed results on purpose. The corpus
// definition and the projection stay here; the kept-row model's own fixture
// is recorded once, after every solver change of that model, and compared
// from then on.
//
// The corpus:
// - the regression cases and the acceptance probes, with the dependence check;
// - seeded random samples without the dependence check, in two sets that
//   both cover every item type: general random items, targets, prism
//   inventories and assumptions (`randomStart`), and full Legendary items
//   whose target keeps two or three of their rows (`randomKeptStart`), which
//   reach the risky and farming paths. A seed whose solve hits the state cap,
//   or whose item already meets its target, is skipped at recording time and
//   the next seed is used, so every recorded sample is a real comparison.

import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import type { Assumptions, ItemState, PrismInventory, Target } from '../rules/types.ts';
import { makeRng, type Rng } from '../test/prng.ts';
import { randomAssumptions, randomInventory, randomKeptStart, randomStart, type Start } from '../test/randomItems.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { ALL_CASES, ALL_PROBES } from './regressionCases.ts';
import { handleSolveRequest } from './protocol.ts';
import { needsDependenceCheck, solve } from './solve.ts';
import type { SolveResult } from './types.ts';

/** State cap of the random solves; a solve beyond it is skipped at recording time. */
const RANDOM_CAP = 20_000;
/** Relative tolerance on numbers. */
const TOLERANCE = 1e-9;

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
  { id: 'kept', samples: 100, seedBase: 1_000_000, start: randomKeptStart, zeroChance: 0.6 },
];

/** Plain JSON; non-finite numbers become strings, so they survive the round trip. */
function toJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value, (_key, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v))) as Json;
}

/** The recorded projection of a solve result. */
function project(r: SolveResult, checkDependence: boolean): Json {
  return toJson({
    verdict: r.verdict,
    reasons: r.reasons.map((reason) => reason.kind),
    next: r.next === null ? null : { action: r.next.action, safe: r.next.analysis.safe, keptHits: r.next.analysis.keptHits },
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

describe('exactness corpus definition', () => {
  it('covers every item type in each random set, with inputs a seed reproduces', () => {
    for (const set of RANDOM_SETS) {
      const types = new Set<string>();
      for (let slot = 0; slot < gameIndex.itemTypes.length; slot++) {
        const seed = set.seedBase + slot;
        const input = randomInput(set, seed, slot);
        types.add(input.state.itemType);
        expect(toJson(randomInput(set, seed, slot))).toEqual(toJson(input));
        expect(randomName(set, slot, seed)).toContain(set.id);
      }
      expect(types.size).toBe(gameIndex.itemTypes.length);
    }
    expect(namedInputs().map((n) => n.name)).toEqual([...ALL_CASES, ...ALL_PROBES].map((c) => c.name));
  });

  it('projects the same result through both paths', () => {
    const named = namedInputs().find((n) => n.name === ALL_CASES[0]?.name);
    if (named === undefined) throw new Error('no first regression case');
    const direct = project(run(named.input), true);
    expect(differences(direct, project(runSplit(named.input), true))).toEqual([]);
    expect(direct).toHaveProperty('next.keptHits');
  });
});
