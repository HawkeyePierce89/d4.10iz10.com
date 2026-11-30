// Exactness corpus (see `testExactness.ts` for the corpus and the rule that
// the fixture is never re-recorded from a later optimisation): the
// comparison helper, the corpus definition and the record mode.
//
// The kept-row model's fixture was retired when the corrected Legendary rule
// (rarity is what the player selects) changed results on purpose. Until the
// list model's fixture is recorded, there is nothing to compare with; the
// compare suites come back with it.
//
// Record mode (once, from the recording solver):
//
//   RECORD_EXACTNESS_FIXTURE=1 npx vitest run src/solver/exactness.test.ts

import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { ALL_CASES, ALL_PROBES } from './regressionCases.ts';
import { ExplorationCapError } from './explore.ts';
import {
  differences,
  FIXTURE_NOTE,
  FIXTURE_SOLVER,
  namedInputs,
  project,
  RANDOM_SETS,
  randomInput,
  randomName,
  RECORD,
  run,
  runSplit,
  toJson,
  writeFixture,
  type Entry,
} from './testExactness.ts';
import type { SolveResult } from './types.ts';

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
    // The projection records the printed list, item by item, with its omission counts.
    expect(direct).toHaveProperty('strategy.items.0.actions');
    expect(direct).toHaveProperty('strategy.items.0.done');
    expect(direct).toHaveProperty('strategy.items.0.risk');
    expect(direct).toHaveProperty('strategy.omittedLines', 0);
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
        writeFixture({ note: FIXTURE_NOTE, solver: FIXTURE_SOLVER, entries });
        console.log([`recorded ${entries.length} entries; skipped`, ...skipped].join('\n'));
      },
      3_600_000,
    );
  });
}
