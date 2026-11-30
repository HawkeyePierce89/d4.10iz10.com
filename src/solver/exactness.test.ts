// Exactness corpus (see `testExactness.ts` for the corpus and the rule that
// the fixture is never re-recorded from a later optimisation): the
// comparison helper, the corpus definition, the record mode and the random
// samples. The regression cases and probes are checked in
// `exactness.named.test.ts` (`solve`) and `exactness.split.test.ts` (the
// split worker path).
//
// Until the final recipe solver records the fixture, the random samples are
// checked without one: every sample regenerates from its seed, no sample
// reaches the no-recipe state or the recipe search's cap (which throws), and
// every `DETERMINISM_EVERY`-th sample solves to the same projection twice.
//
// Record mode (once, from the final recipe solver):
//
//   RECORD_EXACTNESS_FIXTURE=1 npx vitest run src/solver/exactness.test.ts

import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { ALL_CASES, ALL_PROBES } from './regressionCases.ts';
import {
  differences,
  FIXTURE_NOTE,
  FIXTURE_SOLVER,
  namedInputs,
  nextSample,
  project,
  RANDOM_SETS,
  RANDOM_TIMEOUT_MS,
  randomInput,
  randomName,
  RECORD,
  run,
  runSplit,
  toJson,
  writeFixture,
  type Entry,
} from './testExactness.ts';

/** Every this many random samples, the sample is solved a second time and must project the same. */
const DETERMINISM_EVERY = 10;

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

  it('holds non-Legendary items with four affixes, and Legendary ones, in both random sets', () => {
    for (const set of RANDOM_SETS) {
      const starts = Array.from({ length: set.samples }, (_, slot) => randomInput(set, set.seedBase + slot, slot).state);
      const full = starts.filter((s) => s.rows.length === 4);
      expect(full.some((s) => s.rarity === 'nonLegendary'), set.id).toBe(true);
      expect(full.some((s) => s.rarity === 'legendary'), set.id).toBe(true);
    }
  });

  it('projects the same result through both paths', () => {
    const named = namedInputs().find((n) => n.name === ALL_CASES[0]?.name);
    if (named === undefined) throw new Error('no first regression case');
    const direct = project(run(named.input), true);
    expect(differences(direct, project(runSplit(named.input), true))).toEqual([]);
    // The projection records the printed recipe, step by step, with its omission count.
    expect(direct).toHaveProperty('recipe.steps.0.kind');
    expect(direct).toHaveProperty('recipe.steps.0.craft');
    expect(direct).toHaveProperty('recipe.steps.0.risk');
    expect(direct).toHaveProperty('recipe.omittedSteps', 0);
    expect(direct).toHaveProperty('reference');
    expect(direct).toHaveProperty('noRecipe', false);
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
          const counts = { cap: 0, done: 0 };
          for (let slot = 0; slot < set.samples; slot++) {
            const sample = nextSample(set, seed, slot, counts);
            entries.push({ name: randomName(set, slot, sample.seed), set: set.id, seed: sample.seed, input: toJson(sample.input), result: project(sample.result, false) });
            seed = sample.seed + 1;
          }
          skipped.push(`${set.id}: ${counts.cap} seeds at the state cap, ${counts.done} already done`);
        }
        writeFixture({ note: FIXTURE_NOTE, solver: FIXTURE_SOLVER, entries });
        console.log([`recorded ${entries.length} entries; skipped`, ...skipped].join('\n'));
      },
      3_600_000,
    );
  });
} else {
  describe('exactness: random samples (no fixture until the final recipe solver records it)', () => {
    for (const set of RANDOM_SETS) {
      // The tests of a file run in order, so each slot's sample starts at the seed after the previous one's.
      let seed = set.seedBase;
      for (let slot = 0; slot < set.samples; slot++) {
        it(
          `${set.id} ${String(slot).padStart(3, '0')}`,
          () => {
            const sample = nextSample(set, seed, slot);
            seed = sample.seed + 1;
            expect(toJson(randomInput(set, sample.seed, slot))).toEqual(toJson(sample.input));
            expect(sample.result.noRecipe).toBe(false);
            if (sample.result.verdict !== 'impossible') expect(sample.result.recipe).not.toBeNull();
            if (slot % DETERMINISM_EVERY === 0) expect(differences(project(sample.result, false), project(run(sample.input), false))).toEqual([]);
          },
          RANDOM_TIMEOUT_MS,
        );
      }
    }
  });
}
