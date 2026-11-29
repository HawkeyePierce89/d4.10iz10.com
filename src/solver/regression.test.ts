// The ticket's solver regressions 1–7, built from the project owner's real
// items. Route-wide assertions inspect `policySteps`: the step the
// recommended policy takes at every state it can reach, whatever the
// outcomes, not just the most likely path.

import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import type { OperationId } from '../data/schema.ts';
import { analyzeAction, occultistCandidates, type ActionAnalysis } from '../rules/actions.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { classifyRows } from '../rules/classify.ts';
import { item, target } from '../rules/testUtil.ts';
import type { Assumptions, ItemState, PrismInventory, Target } from '../rules/types.ts';
import { CASES, NO_PRISMS, PRISM, type RegressionCase } from './regressionCases.ts';
import { solve } from './solve.ts';
import type { RouteStep, SolveResult } from './types.ts';

const memo = new Map<string, SolveResult>();

/** Solve a case once per assumption set; dependence is checked only where a test needs it. */
function run(c: RegressionCase, overrides: Partial<Assumptions> = {}, checkDependence = false): SolveResult {
  const key = `${c.name}|${JSON.stringify(overrides)}|${checkDependence}`;
  let r = memo.get(key);
  if (r === undefined) {
    r = solve(c.state, c.target, { ...DEFAULT_ASSUMPTIONS, ...overrides }, c.inventory, { checkDependence });
    memo.set(key, r);
  }
  return r;
}

/** The rules-layer analysis of a Cube recipe on the current item. */
function analyzeRecipe(state: ItemState, t: Target, operation: OperationId, prism: string | null): ActionAnalysis {
  const recipe = gameIndex.data.recipes.find((r) => r.operation === operation && r.prism === prism);
  if (recipe === undefined) throw new Error(`no ${operation} recipe with prism ${prism}`);
  const a = analyzeAction({ index: gameIndex, assumptions: DEFAULT_ASSUMPTIONS }, state, t, { kind: 'cube', operation, recipe: recipe.id, prism });
  if (a === null) throw new Error(`${operation} with ${prism} is not legal on the item`);
  return a;
}

function cubeOf(step: RouteStep): { operation: OperationId; prism: string | null } | null {
  return step.action.kind === 'cube' ? { operation: step.action.operation, prism: step.action.prism } : null;
}

/** Every row a step can change, protected or ready. */
function hitAffixes(step: RouteStep): string[] {
  return [...step.protectedHits, ...step.readyHits].flatMap((h) => h.row.candidates);
}

describe('regression 1: magic boots, GA Movement Speed and Life Regeneration', () => {
  const c = CASES.boots;

  it('is safe and starts with Remove Affix with Protector’s', () => {
    const r = run(c);
    expect(r.verdict).toBe('safe');
    expect(r.next?.action).toMatchObject({ kind: 'cube', operation: 'removeAffix', prism: PRISM.protector });
    expect(r.next?.analysis.safe).toBe(true);
    expect(r.next?.analysis.sourceRows).toEqual([1]);
  });

  it('reports Remove Affix with Pragmatic as able to hit the GA row', () => {
    const a = analyzeRecipe(c.state, c.target, 'removeAffix', PRISM.pragmatic);
    expect(a.safe).toBe(false);
    expect(a.protectedHits.map((h) => h.row)).toEqual([0]);
    expect(c.state.rows[0]).toMatchObject({ affix: 'Movement Speed', ga: true });
  });

  it('never uses the Pragmatic prism anywhere on the route', () => {
    const r = run(c);
    expect(r.policySteps.length).toBeGreaterThan(1);
    for (const step of r.policySteps) {
      expect(cubeOf(step)?.prism ?? null).not.toBe(PRISM.pragmatic);
      expect(step.protectedHits).toEqual([]);
    }
  });
});

describe('regression 2: rare two-handed axe with three GA rows, plus Strength', () => {
  it('adds Strength with Adept’s when Adept’s prisms are at hand', () => {
    const r = run(CASES.axe);
    expect(r.verdict).toBe('safe');
    expect(r.next?.action).toMatchObject({ kind: 'cube', operation: 'addAffix', prism: PRISM.adept });
    expect(r.policySteps.map(cubeOf)).toEqual([{ operation: 'addAffix', prism: PRISM.adept }]);
    expect(r.materials?.byPrism).toEqual({ [PRISM.adept]: 1 });
  });

  it('with zero Adept’s prisms, is still safe: add an affix, then reroll that new row at the Occultist until it is Strength', () => {
    const r = run(CASES.axeNoAdept);
    expect(r.verdict).toBe('safe');
    expect(r.next?.action).toMatchObject({ kind: 'cube', operation: 'addAffix' });
    const [first, ...rest] = r.policySteps;
    expect(first !== undefined && cubeOf(first)?.operation).toBe('addAffix');
    expect(first !== undefined && cubeOf(first)?.prism).not.toBe(PRISM.adept);
    expect(rest.length).toBeGreaterThan(0);
    for (const step of rest) {
      expect(step.action.kind).toBe('occultist');
      if (step.action.kind !== 'occultist') continue;
      // The new row: not protected and not yet enchanted, turned into Strength.
      expect(step.action.row.protected).toBe(false);
      expect(step.action.row.ga).not.toBe(true);
      expect(step.action.into).not.toBe('keep');
      if (step.action.into !== 'keep') expect(step.action.into.affix).toBe('Strength');
    }
  });

  for (const c of [CASES.axe, CASES.axeNoAdept]) {
    it(`never recommends a reroll or a removal (${c.name})`, () => {
      for (const step of run(c).policySteps) {
        expect(['focusedReroll', 'chaoticReroll', 'removeAffix']).not.toContain(cubeOf(step)?.operation);
        expect(step.protectedHits).toEqual([]);
      }
    });
  }

  it('reports Focused Reroll, Chaotic Reroll and Remove Affix with Aggressive as able to hit two GA rows', () => {
    const c = CASES.axe;
    for (const operation of ['focusedReroll', 'chaoticReroll', 'removeAffix'] as const) {
      const a = analyzeRecipe(c.state, c.target, operation, PRISM.aggressive);
      expect(a.safe).toBe(false);
      expect(a.protectedHits.map((h) => h.row)).toEqual([0, 2]);
      for (const h of a.protectedHits) expect(c.state.rows[h.row]?.ga).toBe(true);
    }
  });

  it('calls no route safe when another row is already enchanted and there are no Adept’s prisms', () => {
    const r = run(CASES.axeEnchantedNoAdept);
    expect(r.verdict).not.toBe('safe');
    // The site names the prism to farm rather than switching to a riskier route.
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(r.prismsToFarm).toEqual([PRISM.adept]);
    expect(r.routes.length).toBeGreaterThan(0);
    for (const route of r.routes) expect(route.lossChance).toBeGreaterThan(0);
    // With Adept's at hand the same item is safe again.
    expect(run({ ...CASES.axeEnchantedNoAdept, name: '2 enchanted, Adept’s at hand', inventory: {} }).verdict).toBe('safe');
  });
});

describe('regression 3: rare amulet with Resource Generation in the target', () => {
  it('is impossible and names Resource Generation as not legal on an amulet', () => {
    const r = run(CASES.amulet);
    expect(r.verdict).toBe('impossible');
    expect(r.reasons).toEqual([{ kind: 'notLegal', affix: 'Resource Generation', itemType: 'Amulet' }]);
    expect(r.next).toBeNull();
  });
});

describe('regression 4: legendary pants', () => {
  const c = CASES.pants;

  it('is safe', () => {
    expect(run(c).verdict).toBe('safe');
  });

  it('never proposes Remove Affix or Add Affix', () => {
    const r = run(c);
    for (const step of [...r.policySteps, ...r.steps]) expect(['removeAffix', 'addAffix']).not.toContain(cubeOf(step)?.operation);
  });

  it('reports Focused Reroll with Protector’s as able to hit either of the two Protector’s rows', () => {
    const a = analyzeRecipe(c.state, c.target, 'focusedReroll', PRISM.protector);
    expect(a.sourceRows).toEqual([1, 2]);
    expect(a.sourceRows.map((i) => c.state.rows[i]?.affix)).toEqual(['Maximum Life', 'Life on Kill']);
    for (const i of a.sourceRows) {
      const chance = a.outcomes.filter((o) => o.sourceRow === i).reduce((n, o) => n + o.probability, 0);
      expect(chance).toBeCloseTo(0.5, 12);
    }
  });

  it('has no recommended step that can hit the Strength row', () => {
    const r = run(c);
    expect(r.next?.analysis.sourceRows).not.toContain(0);
    expect(r.policySteps.length).toBeGreaterThan(1);
    for (const step of r.policySteps) {
      expect(hitAffixes(step)).not.toContain('Strength');
      // Strength stays on the item in every state the route can reach.
      expect(step.rows.some((row) => row.affix === 'Strength')).toBe(true);
    }
  });

  it('enchants a junk row into any member of the class the plan accepts, at the class-level cost', () => {
    const state = item('Legs', ['Strength', 'Fury Regeneration', 'Armor', 'to Bash']);
    const r = solve(state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false });
    const next = r.next;
    expect(next?.action).toMatchObject({ kind: 'occultist', row: 3 });
    expect(next?.anyOf).toEqual(['Dodge Chance', 'Maximum Life']);
    // One outcome per member, and the same expected enchants as the route step.
    const outcomes = next?.analysis.outcomes ?? [];
    const offered = outcomes.filter((o) => o.offered !== false);
    expect(offered.map((o) => o.affix).sort()).toEqual(['Dodge Chance', 'Maximum Life']);
    expect(outcomes.reduce((n, o) => n + o.probability, 0)).toBeCloseTo(1, 12);
    expect(next?.analysis.expectedOperations).toBeCloseTo(r.steps[0]?.expectedOperations ?? 0, 12);
    // One enchant offers a member with the class chance; otherwise the row keeps "to Bash" and takes the slot.
    const pClass = 1 / (next?.analysis.expectedOperations ?? NaN);
    expect(pClass).toBeGreaterThan(0);
    expect(pClass).toBeLessThan(1);
    expect(offered.reduce((n, o) => n + o.probability, 0)).toBeCloseTo(pClass, 12);
    const missed = outcomes.filter((o) => o.offered === false);
    expect(missed).toHaveLength(1);
    expect(missed[0]?.probability).toBeCloseTo(1 - pClass, 12);
    expect(missed[0]?.affix).toBe('to Bash');
    expect(missed[0]?.state.rows[3]).toEqual({ ...state.rows[3], enchanted: true });
    // The members share the class chance by weight.
    const pool = occultistCandidates({ index: gameIndex, assumptions: DEFAULT_ASSUMPTIONS }, state, 3).members.filter((m) => m.name === 'Dodge Chance' || m.name === 'Maximum Life');
    const total = pool.reduce((n, m) => n + m.weight, 0);
    for (const m of pool) expect(offered.find((o) => o.affix === m.name)?.probability).toBeCloseTo((m.weight / total) * pClass, 12);
    const step = r.steps[0]?.action;
    expect(step?.kind === 'occultist' && step.into !== 'keep' ? step.into : null).toEqual({ affix: null, candidates: ['Dodge Chance', 'Maximum Life'] });
  });
});

describe('regression 5: rare ring', () => {
  const c = CASES.ring;

  it('is safe', () => {
    expect(run(c).verdict).toBe('safe');
  });

  it('does every removal before the fourth affix', () => {
    const r = run(c);
    const removals = r.policySteps.filter((s) => cubeOf(s)?.operation === 'removeAffix');
    expect(removals.length).toBeGreaterThan(0);
    for (const step of removals) {
      expect(step.legendary).toBe(false);
      expect(step.rows.length).toBeLessThan(4);
    }
    // Along the most likely path the removals come first.
    const firstNonRemoval = r.steps.findIndex((s) => cubeOf(s)?.operation !== 'removeAffix');
    expect(r.steps.slice(firstNonRemoval).some((s) => cubeOf(s)?.operation === 'removeAffix')).toBe(false);
  });

  it('puts the ready-row warning on every step that can knock out an obtained target affix', () => {
    const r = run(c);
    const hitting = r.policySteps.filter((s) => s.readyHits.length > 0);
    expect(hitting.length).toBeGreaterThan(0);
    expect(r.readyRowWarnings.map((w) => w.step)).toEqual(hitting);
    for (const w of r.readyRowWarnings) {
      for (const h of w.step.readyHits) {
        expect(h.row.ready).toBe(true);
        expect(h.chance).toBeGreaterThan(0);
      }
    }
  });
});

describe('regression 6: rare boots with three unwanted affixes', () => {
  const c = CASES.junkBoots;

  it('strips the item with Remove Affix and no prism', () => {
    const r = run(c);
    expect(r.verdict).toBe('safe');
    expect(classifyRows(c.state, c.target).every((k) => !k.protected && !k.ready)).toBe(true);
    expect(r.next?.action).toMatchObject({ kind: 'cube', operation: 'removeAffix', prism: null });
    expect(r.steps.slice(0, 3).map(cubeOf)).toEqual([
      { operation: 'removeAffix', prism: null },
      { operation: 'removeAffix', prism: null },
      { operation: 'removeAffix', prism: null },
    ]);
    // Wherever the item has nothing to keep (the start, every partly
    // stripped item, and an item whose only added row missed), the route
    // strips without a prism.
    const strip = r.policySteps.filter((s) => s.rows.length > 0 && s.rows.every((row) => !row.protected && !row.ready));
    expect(strip.length).toBeGreaterThanOrEqual(3);
    for (const step of strip) expect(cubeOf(step)).toEqual({ operation: 'removeAffix', prism: null });
  });
});

describe('regression 7: a target with two skill-rank affixes', () => {
  const c = CASES.skillRanks;

  it('is impossible under the families assumption and names it', () => {
    const r = run(c, {}, true);
    expect(r.verdict).toBe('impossible');
    expect(r.reasons).toEqual([{ kind: 'familyConflict', affixes: ['to War Cry', 'to Kick'], family: expect.any(String), assumption: 'families' }]);
    expect(r.dependsOn).toContain('families');
  });

  it('is not rejected on that ground with the assumption switched off', () => {
    const r = run(c, { families: false });
    expect(r.reasons.some((reason) => reason.kind === 'familyConflict')).toBe(false);
    expect(r.verdict).not.toBe('impossible');
  });
});

describe('stripping never cuts the safe route off', () => {
  // Only Aggressive and Chromatic prisms at hand. On the empty item the only
  // clean step is an Aggressive add, which always misses this target; the
  // one-row item it leaves has nothing to keep. Forcing the strip there would
  // loop back to the empty item for ever.
  const inventory: PrismInventory = { ...NO_PRISMS, [PRISM.aggressive]: null, [PRISM.chromatic]: null };
  const state = item('ChestArmor', ['Physical Resistance+ga', 'Impairment Reduction+ga', 'Life on Kill']);
  const goal = target('Life Regeneration', 'Lightning Resistance', 'Armor');

  it('still finds a safe route with a finite expected cost', () => {
    const r = solve(state, goal, DEFAULT_ASSUMPTIONS, inventory, { checkDependence: true });
    expect(r.verdict).toBe('safe');
    expect(r.next).not.toBeNull();
    expect(Number.isFinite(r.materials?.operations ?? Infinity)).toBe(true);
  });
});
