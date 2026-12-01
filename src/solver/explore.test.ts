import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { ctxWith, item, prismId, target } from '../rules/testUtil.ts';
import type { GameIndex } from '../data/gameData.ts';
import type { ItemState, Target } from '../rules/types.ts';
import { actionKey, buildContext, toAbstract, type AbstractActionAnalysis } from './abstract.ts';
import { planSafe } from './cost.ts';
import { ExplorationCapError, explore, explorePolicy, GraphExplorer, restrictGraph, STATES_REPORT_EVERY, type ExploredGraph } from './explore.ts';
import { CUBE_MATERIAL, FAIL, OCCULTIST_MATERIAL } from './mdp.ts';
import { CASES } from './regressionCases.ts';
import { recipe, syntheticIndex, THING } from './testData.ts';

const ALL_PRISMS = gameIndex.prisms.map((p) => p.id);

function graphOf(state: ItemState, t: Target, cap?: number): ExploredGraph {
  const actx = buildContext(ctxWith(), state, t, ALL_PRISMS);
  const start = toAbstract(actx, state);
  return explore(actx, start, cap);
}

describe('exploration', () => {
  const axe = item('Axe', ['Strength', 'Life On Hit']);
  const goal = target('Strength', 'Weapon Damage', 'Maximum Life');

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
    const state = item('Axe', ['Strength', 'Life On Hit', 'Fire Damage Multiplier', 'Life on Kill'], 'legendary');
    const actx = buildContext(ctxWith(), state, goal, ALL_PRISMS);
    const start = toAbstract(actx, state);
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
    const done = graphOf(item('Axe', ['Strength', 'Weapon Damage', 'Maximum Life']), goal);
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
        expect(a.safe).toBe(an.keptHits.length === 0);
      }),
    );
    expect(g.analyses.flat().some((an) => an.prism === aggressive)).toBe(true);
  });
});

describe('action flags for the safe plan', () => {
  it('marks a step unsafe exactly when it can change a kept row, including one obtained along the way', () => {
    // Strength is kept from the start; Armor becomes kept once a step rolls it.
    const g = graphOf(item('Legs', ['Strength', 'Maximum Life', 'Life on Kill']), target('Strength', 'Armor', 'Fury Regeneration'));
    const strength = g.context.tokenOf.get('Strength');
    const armor = g.context.tokenOf.get('Armor');
    const hit = new Set<number | undefined>();
    g.analyses.forEach((list, s) =>
      list.forEach((an, i) => {
        const a = g.actions[s]?.[i];
        expect(a?.safe).toBe(an.keptHits.length === 0);
        for (const h of an.keptHits) {
          expect(g.context.tokens[h.row.token]?.kept).toBe(true);
          hit.add(h.row.token);
        }
        // A safe step never fails; a step that can change a kept row fails with its chance.
        const fail = a?.outcomes.reduce((n, o) => n + (o.to === FAIL ? o.probability : 0), 0) ?? 0;
        if (a?.safe === true) expect(fail).toBe(0);
      }),
    );
    expect(hit.has(strength)).toBe(true);
    expect(hit.has(armor)).toBe(true);
  });

  it('marks Remove Affix without a prism as a strip only where the item has nothing to keep', () => {
    const g = graphOf(item('Boots', ['Armor', 'Impairment Reduction']), target('Movement Speed', 'Strength'));
    const startStrips = (g.analyses[g.start] ?? []).filter((_, i) => g.actions[g.start]?.[i]?.strip === true);
    expect(startStrips.map((an) => (an.action.kind === 'cube' ? [an.action.recipe.operation, an.prism] : null))).toEqual([['removeAffix', null]]);
    g.analyses.forEach((list, s) =>
      list.forEach((an, i) => {
        if (g.actions[s]?.[i]?.strip !== true) return;
        expect(an.action.kind === 'cube' && an.action.recipe.operation === 'removeAffix' && an.prism === null).toBe(true);
        expect(an.keptHits).toEqual([]);
      }),
    );
    // Once a target affix is on the item, a row is kept and nothing strips.
    const withKept = graphOf(item('Boots', ['Armor', 'Movement Speed']), target('Movement Speed', 'Strength'));
    expect((withKept.actions[withKept.start] ?? []).some((a) => a.strip)).toBe(false);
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

interface GraphCase {
  name: string;
  index: GameIndex;
  state: ItemState;
  target: Target;
}

function explorerOf(c: GraphCase, cap?: number): GraphExplorer {
  const actx = buildContext({ ...ctxWith(), index: c.index }, c.state, c.target, c.index.prisms.map((p) => p.id));
  const start = toAbstract(actx, c.state);
  return new GraphExplorer(actx, start, cap);
}

const safe = (a: AbstractActionAnalysis): boolean => a.safe;
const noPrism = (a: AbstractActionAnalysis): boolean => a.prism === null;
const analysisKey = (a: AbstractActionAnalysis | undefined): string | null => (a === undefined ? null : `${actionKey(a.action)}|${a.prism}`);

const GRAPH_CASES: readonly GraphCase[] = [
  // Synthetic: a kept enchanted row, a kept row the Cube can reach, and rows only the Cube can change.
  {
    name: 'synthetic: strip or reroll J',
    index: syntheticIndex(
      ['A', 'B'],
      [{ name: 'X' }, { name: 'J', prisms: ['A', 'B'] }, { name: 'T', prisms: ['B'] }, { name: 'Z', prisms: ['A', 'B'] }, { name: 'Y', category: 1 }],
      [recipe('removeAffix', 'A'), recipe('focusedReroll', 'B'), recipe('addAffix', null)],
    ),
    state: item(THING, ['X', 'J', 'Y+ench']),
    target: target('X', 'T', 'Y'),
  },
  {
    name: 'synthetic: removals that can hit X',
    index: syntheticIndex(
      ['A', 'B', 'C'],
      [{ name: 'X', prisms: ['A', 'B'] }, { name: 'J', prisms: ['A', 'B'] }, { name: 'K', prisms: ['A'] }, { name: 'T', prisms: ['C'] }, { name: 'Y', category: 1 }],
      [recipe('removeAffix', 'A'), recipe('removeAffix', 'B'), recipe('addAffix', 'C')],
    ),
    state: item(THING, ['X', 'J', 'K', 'Y+ench']),
    target: target('X', 'T', 'Y'),
  },
  ...[CASES.boots, CASES.axe, CASES.axeEnchantedNoAdept, CASES.pants].map((c) => ({ name: c.name, index: gameIndex, state: c.state, target: c.target })),
  {
    name: 'Legendary axe with two rows to keep',
    index: gameIndex,
    state: item('Axe', ['Strength', 'Life On Hit', 'Fire Damage Multiplier', 'Life on Kill'], 'legendary'),
    target: target('Strength', 'Life On Hit', 'Weapon Damage', 'Maximum Life'),
  },
];

describe('safe-only graphs', () => {
  for (const c of GRAPH_CASES) {
    it(`give the same safe plan as the full graph (${c.name})`, () => {
      const full = explorerOf(c).graph();
      const safeOnly = explorerOf(c).graph(safe);
      expect(safeOnly.analyses.flat().every(safe)).toBe(true);
      const byKey = new Map(full.keys.map((k, s) => [k, s] as const));
      const fullPlan = planSafe(full);
      const safePlan = planSafe(safeOnly);
      expect(safePlan.win.win[safeOnly.start]).toBe(fullPlan.win.win[full.start]);
      safeOnly.keys.forEach((key, s) => {
        const f = byKey.get(key);
        if (f === undefined) throw new Error(`state ${key} of the safe-only graph is missing from the full graph`);
        expect(safePlan.win.win[s], key).toBe(fullPlan.win.win[f]);
        expect(analysisKey(safeOnly.analyses[s]?.[safePlan.ssp.policy[s] ?? -1]), key).toBe(analysisKey(full.analyses[f]?.[fullPlan.ssp.policy[f] ?? -1]));
        for (const values of ['operations', 'prisms'] as const) {
          const x = safePlan.ssp[values][s] ?? NaN;
          const y = fullPlan.ssp[values][f] ?? NaN;
          if (Number.isFinite(y)) expect(Math.abs(x - y), key).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(y)));
          else expect(x, key).toBe(y);
        }
      });
    });
  }

  it('leave out the states only unsafe actions reach', () => {
    const smaller = GRAPH_CASES.filter((c) => {
      const ex = explorerOf(c);
      return ex.graph(safe).states.length < ex.graph().states.length;
    });
    expect(smaller.length).toBeGreaterThan(0);
  });
});

describe('graph extension', () => {
  for (const c of GRAPH_CASES) {
    it(`equals a fresh exploration (${c.name})`, () => {
      const ex = explorerOf(c);
      const start = toAbstract(ex.context, c.state);
      const safeNoPrism = ex.graph((a) => safe(a) && noPrism(a));
      expect(safeNoPrism).toEqual(explore(ex.context, start, undefined, (a) => safe(a) && noPrism(a)));
      // Unsafe actions without a prism, then every prism, safe only, then everything.
      expect(ex.graph(noPrism)).toEqual(explore(ex.context, start, undefined, noPrism));
      expect(ex.graph(safe)).toEqual(explore(ex.context, start, undefined, safe));
      const full = ex.graph();
      expect(full).toEqual(explore(ex.context, start));
      expect(ex.stateCount).toBe(full.states.length);
      // Asking again builds nothing new and gives the same graph.
      expect(ex.graph(safe)).toEqual(explore(ex.context, start, undefined, safe));
      expect(ex.stateCount).toBe(full.states.length);
    });
  }

  it('applies the cap to every state seen, and only throws where a fresh exploration would', () => {
    const c = GRAPH_CASES.find((g) => g.name.startsWith('Legendary axe')) as GraphCase;
    const safeSize = explorerOf(c).graph(safe).states.length;
    const fullSize = explorerOf(c).graph().states.length;
    expect(safeSize).toBeLessThan(fullSize);
    const ex = explorerOf(c, safeSize);
    expect(ex.graph(safe).states.length).toBe(safeSize);
    expect(() => ex.graph()).toThrow(ExplorationCapError);
    expect(explorerOf(c, fullSize).graph().states.length).toBe(fullSize);
  });
});

describe('the key-aware filter and policy exploration', () => {
  /** A safe policy as a key → action key map, from the safe plan on the safe-only graph. */
  function safePolicyOf(state: ItemState, t: Target): { actx: ReturnType<typeof buildContext>; g: ExploredGraph; choose: Map<string, string> } {
    const actx = buildContext(ctxWith(), state, t, ALL_PRISMS);
    const start = toAbstract(actx, state);
    const g = new GraphExplorer(actx, start).graph((a) => a.safe);
    const plan = planSafe(g);
    const choose = new Map<string, string>();
    plan.ssp.policy.forEach((k, s) => {
      const a = g.analyses[s]?.[k];
      if (a !== undefined) choose.set(g.keys[s] as string, actionKey(a.action));
    });
    return { actx, g, choose };
  }

  it('passes each state its key', () => {
    const state = CASES.boots.state;
    const actx = buildContext(ctxWith(), state, CASES.boots.target, ALL_PRISMS);
    const start = toAbstract(actx, state);
    const seen = new Set<string>();
    const g = new GraphExplorer(actx, start).graph((a, key) => {
      seen.add(key);
      return a.safe;
    });
    expect([...seen].sort()).toEqual(g.keys.filter((_, s) => g.goal[s] !== true).sort());
    const restricted = restrictGraph(g, (_a, key) => key === g.keys[0]);
    expect(restricted.actions[0]?.length).toBe(g.actions[0]?.length);
    expect(restricted.actions.slice(1).every((a) => a.length === 0)).toBe(true);
  });

  it.each([
    ['1 magic boots', CASES.boots],
    ['4 legendary pants', CASES.pants],
    ['6 rare boots', CASES.junkBoots],
  ] as const)('explores exactly the graph the filtered explorer builds for the same policy: %s', (_name, c) => {
    const { actx, g, choose } = safePolicyOf(c.state, c.target);
    // From the start and from later states.
    for (const from of g.states.slice(0, 4)) {
      const keep = (a: AbstractActionAnalysis, key: string) => choose.get(key) === actionKey(a.action);
      const expected = new GraphExplorer(actx, from).graph(keep);
      const actual = explorePolicy(actx, from, (key) => choose.get(key));
      expect(actual).toEqual(expected);
    }
  });

  it('drops an action its keep filter refuses and caps the states', () => {
    const { actx, g, choose } = safePolicyOf(CASES.boots.state, CASES.boots.target);
    const start = g.states[0];
    if (start === undefined) throw new Error('no start');
    const none = explorePolicy(actx, start, (key) => choose.get(key), { keep: () => false });
    expect(none.states.length).toBe(1);
    expect(none.actions[0]).toEqual([]);
    expect(() => explorePolicy(actx, start, (key) => choose.get(key), { cap: 1 })).toThrow(ExplorationCapError);
    expect(explorePolicy(actx, start, () => 'c:no such recipe').actions[0]).toEqual([]);
  });
});

describe('examined-state reports', () => {
  it('reports every 1024 examined states, each examined once, without changing the graph', () => {
    const c = CASES.ring;
    const actx = buildContext(ctxWith(), c.state, c.target, ALL_PRISMS);
    const start = toAbstract(actx, c.state);
    const safe = (a: AbstractActionAnalysis) => a.safe;
    const counts: number[] = [];
    const explorer = new GraphExplorer(actx, start, undefined, (n) => counts.push(n));
    const g = explorer.graph(safe);
    // Every non-goal state of the first graph is examined, once.
    expect(explorer.examinedCount).toBe(g.goal.filter((x) => !x).length);
    expect(counts.length).toBeGreaterThan(0);
    expect(counts).toEqual(counts.map((_, i) => (i + 1) * STATES_REPORT_EVERY));
    expect(counts.length).toBe(Math.floor(explorer.examinedCount / STATES_REPORT_EVERY));
    // A second graph over the same states examines nothing again.
    explorer.graph(safe);
    expect(explorer.examinedCount).toBe(g.goal.filter((x) => !x).length);
    const plain = new GraphExplorer(actx, start).graph(safe);
    expect(g.keys).toEqual(plain.keys);
    expect(g.actions).toEqual(plain.actions);
  });
});
