import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { ctxWith, item, prismId, target } from '../rules/testUtil.ts';
import type { ItemState, Target } from '../rules/types.ts';
import { buildContext, toAbstract } from './abstract.ts';
import { ExplorationCapError, explore, restrictGraph, type ExploredGraph } from './explore.ts';
import { CUBE_MATERIAL, FAIL, OCCULTIST_MATERIAL } from './mdp.ts';

const ALL_PRISMS = gameIndex.prisms.map((p) => p.id);

function graphOf(state: ItemState, t: Target, cap?: number): ExploredGraph {
  const actx = buildContext(ctxWith(), state, t, ALL_PRISMS);
  const start = toAbstract(actx, state);
  if (start === null) throw new Error('no start');
  return explore(actx, start, cap);
}

describe('exploration', () => {
  const axe = item('Axe', ['Strength+ga', 'Life On Hit']);
  const goal = target('Strength+ga', 'Weapon Damage', 'Maximum Life');

  it('starts from the current state and gives each state one key', () => {
    const g = graphOf(axe, goal);
    expect(g.start).toBe(0);
    expect(new Set(g.keys).size).toBe(g.states.length);
    expect(g.goal.length).toBe(g.states.length);
    expect(g.actions.length).toBe(g.states.length);
    expect(g.analyses.map((a) => a.length)).toEqual(g.actions.map((a) => a.length));
  });

  it('reports hitting the state cap as an error', () => {
    expect(() => graphOf(axe, goal, 5)).toThrow(ExplorationCapError);
    try {
      graphOf(axe, goal, 5);
    } catch (e) {
      expect((e as ExplorationCapError).cap).toBe(5);
    }
    const full = graphOf(axe, goal);
    expect(graphOf(axe, goal, full.states.length).states.length).toBe(full.states.length);
  });

  it('expands only the kept actions, exactly as restricting the full graph', () => {
    const state = item('Axe', ['Strength+ga', 'Life On Hit', 'Fire Damage Multiplier', 'Life on Kill']);
    const actx = buildContext(ctxWith(), state, goal, ALL_PRISMS);
    const start = toAbstract(actx, state);
    if (start === null) throw new Error('no start');
    const keep = (a: { prism: string | null }): boolean => a.prism === null;
    const filtered = explore(actx, start, undefined, keep);
    const restricted = restrictGraph(explore(actx, start), keep);
    expect(filtered.keys).toEqual(restricted.keys);
    expect(filtered.goal).toEqual(restricted.goal);
    expect(filtered.actions).toEqual(restricted.actions);
    expect(filtered.analyses.flat().every(keep)).toBe(true);
  });

  it('does not expand goal states', () => {
    const g = graphOf(axe, goal);
    expect(g.goal.some((x) => x)).toBe(true);
    g.goal.forEach((isGoal, s) => {
      if (isGoal) expect(g.actions[s]).toEqual([]);
    });
    const done = graphOf(item('Axe', ['Strength+ga', 'Weapon Damage', 'Maximum Life']), goal);
    expect(done.states.length).toBe(1);
    expect(done.goal[0]).toBe(true);
  });

  it('gives each action outcomes summing to one, with failure only from unsafe actions', () => {
    const g = graphOf(axe, goal);
    let failing = 0;
    g.actions.forEach((list) => {
      for (const a of list) {
        expect(a.outcomes.reduce((n, o) => n + o.probability, 0)).toBeCloseTo(1, 9);
        const fails = a.outcomes.some((o) => o.to === FAIL);
        if (fails) failing++;
        if (a.safe) expect(fails).toBe(false);
        expect(new Set(a.outcomes.map((o) => o.to)).size).toBe(a.outcomes.length);
      }
    });
    expect(failing).toBeGreaterThan(0);
  });

  it('records the materials of each action', () => {
    const g = graphOf(axe, goal);
    const aggressive = prismId('Aggressive Tuning Prism');
    g.analyses.forEach((list, s) =>
      list.forEach((an, i) => {
        const a = g.actions[s]?.[i];
        if (a === undefined) throw new Error('missing action');
        if (an.action.kind === 'cube') {
          expect(a.materials[CUBE_MATERIAL]).toBe(1);
          expect(a.operations).toBe(1);
          expect(a.prisms).toBe(an.prism === null ? 0 : 1);
          if (an.prism !== null) expect(a.materials[an.prism]).toBe(1);
        } else {
          expect(a.materials[OCCULTIST_MATERIAL]).toBe(an.expectedOperations);
          expect(a.operations).toBeGreaterThanOrEqual(1);
          expect(a.prisms).toBe(0);
        }
        expect(a.hitsReady).toBe(an.readyHits.length > 0);
      }),
    );
    expect(g.analyses.flat().some((an) => an.prism === aggressive)).toBe(true);
  });
});

describe('action flags for the safe plan', () => {
  it('marks steps that can hit a row ready at the start as hitting a held row', () => {
    // Strength is ready at the start; Armor only becomes ready along the way.
    const g = graphOf(item('Legs', ['Strength', 'Maximum Life', 'Life on Kill']), target('Strength', 'Armor'));
    const strength = g.context.tokenOf.get('Strength');
    let held = 0;
    let readyOnly = 0;
    g.analyses.forEach((list, s) =>
      list.forEach((an, i) => {
        const a = g.actions[s]?.[i];
        const hitsStrength = an.readyHits.some((h) => h.row.kind === 'live' && h.row.token === strength);
        expect(a?.hitsHeld).toBe(hitsStrength);
        if (a?.hitsHeld === true) {
          expect(a.hitsReady).toBe(true);
          held++;
        } else if (a?.hitsReady === true) readyOnly++;
      }),
    );
    expect(held).toBeGreaterThan(0);
    expect(readyOnly).toBeGreaterThan(0);
  });

  it('marks Remove Affix without a prism as a strip only where the item has nothing to keep', () => {
    const g = graphOf(item('Boots', ['Armor', 'Impairment Reduction']), target('Movement Speed', 'Strength'));
    const startStrips = (g.analyses[g.start] ?? []).filter((_, i) => g.actions[g.start]?.[i]?.strip === true);
    expect(startStrips.map((an) => (an.action.kind === 'cube' ? [an.action.recipe.operation, an.prism] : null))).toEqual([['removeAffix', null]]);
    g.analyses.forEach((list, s) =>
      list.forEach((an, i) => {
        if (g.actions[s]?.[i]?.strip !== true) return;
        expect(an.action.kind === 'cube' && an.action.recipe.operation === 'removeAffix' && an.prism === null).toBe(true);
        expect(an.readyHits).toEqual([]);
        expect(an.protectedHits).toEqual([]);
      }),
    );
    // Once a target affix is on the item, nothing strips.
    const withReady = graphOf(item('Boots', ['Armor', 'Movement Speed']), target('Movement Speed', 'Strength'));
    expect((withReady.actions[withReady.start] ?? []).some((a) => a.strip)).toBe(false);
  });

  it('ranks removals before additions, rerolls and the Occultist', () => {
    const g = graphOf(item('Boots', ['Armor', 'Impairment Reduction']), target('Movement Speed', 'Strength'));
    const byKind = new Map<string, Set<number>>();
    (g.analyses[g.start] ?? []).forEach((an, i) => {
      const kind = an.action.kind === 'cube' ? an.action.recipe.operation : 'occultist';
      const set = byKind.get(kind) ?? new Set<number>();
      set.add(g.actions[g.start]?.[i]?.preference ?? -1);
      byKind.set(kind, set);
    });
    const rank = (k: string): number => [...(byKind.get(k) ?? [])][0] ?? -1;
    for (const set of byKind.values()) expect(set.size).toBe(1);
    expect(rank('removeAffix')).toBeLessThan(rank('addAffix'));
    expect(rank('addAffix')).toBeLessThan(rank('focusedReroll'));
    expect(rank('focusedReroll')).toBeLessThan(rank('chaoticReroll'));
    expect(rank('chaoticReroll')).toBeLessThan(rank('occultist'));
  });
});
