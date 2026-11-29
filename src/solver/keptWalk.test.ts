// Acceptance criterion 3: a safe plan never changes a kept row, including a
// row that becomes kept along the way. Every regression case and probe is
// solved; each one reported safe (or safe if you farm) is walked through
// `followPlan` along seeded outcomes, and at every state the step the plan
// names is analysed with the rules layer (`analyzeAction`), not the abstract
// model: no outcome with positive probability may change a row whose affix is
// in the target. The walks must obtain a target affix mid-route at least once,
// so the "rows obtained mid-route" part is not vacuous.

import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { enumerateActions, type RulesContext } from '../rules/actions.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { makeRng } from '../test/prng.ts';
import { ALL_CASES, ALL_PROBES, CASES, type RegressionCase } from './regressionCases.ts';
import { solve } from './solve.ts';
import { changesKeptRow, walkSafePlan } from './testFollow.ts';
import type { SolveResult } from './types.ts';

const CTX: RulesContext = { index: gameIndex, assumptions: DEFAULT_ASSUMPTIONS };
const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
/** Steps per walk at most; a walk also ends at the goal. */
const MAX_STEPS = 40;
const TIMEOUT_MS = 600_000;

/** The cases and probes the kept-row model reports safe or safe if you farm (regression.test.ts justifies each). */
const EXPECTED_SAFE = [CASES.boots, CASES.axe, CASES.axeNoAdept, CASES.axeEnchantedNoAdept, CASES.junkBoots].map((c) => c.name);

describe('criterion 3: walks of every safe case and probe never change a kept row', () => {
  it(
    'holds at every state of seeded walks, rows obtained mid-route included',
    () => {
      const safe: { c: RegressionCase; result: SolveResult }[] = [];
      for (const c of [...ALL_CASES, ...ALL_PROBES]) {
        const result = solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false });
        if (result.verdict === 'safe' || result.verdict === 'safeNeedsPrisms') safe.push({ c, result });
      }
      expect(safe.map((s) => s.c.name)).toEqual(EXPECTED_SAFE);

      let obtainedKept = 0;
      for (const { c, result } of safe) {
        let done = 0;
        let steps = 0;
        for (const seed of SEEDS) {
          const walk = walkSafePlan(CTX, c.state, c.target, c.inventory, result, makeRng(seed), MAX_STEPS, `${c.name}, seed ${seed}`);
          steps += walk.steps;
          obtainedKept += walk.obtainedKept;
          if (walk.done) done++;
        }
        expect(steps, c.name).toBeGreaterThanOrEqual(SEEDS.length);
        // Most walks reach the goal within the step bound.
        expect(done, c.name).toBeGreaterThan(SEEDS.length / 2);
      }
      // Not vacuous: some walks hold a target affix the start did not have, and their later steps leave it alone.
      expect(obtainedKept).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});

describe('the concrete kept-row check', () => {
  it('flags every unsafe action on the pants, and no Occultist "keep" on a kept row', () => {
    const c = CASES.pants;
    let unsafe = 0;
    let keeps = 0;
    for (const a of enumerateActions(CTX, c.state, c.target)) {
      const flagged = a.outcomes.some((o) => o.probability > 0 && changesKeptRow(c.state, a.action, o, c.target));
      expect(flagged, JSON.stringify(a.action)).toBe(!a.safe);
      if (!a.safe) unsafe++;
      if (a.action.kind === 'occultist' && a.action.affix === c.state.rows[a.action.row]?.affix && c.target.affixes.includes(a.action.affix)) keeps++;
    }
    expect(unsafe).toBeGreaterThan(0);
    expect(keeps).toBeGreaterThan(0);
  });
});
