// Forward exploration of the abstract state graph from the current state.
//
// Every legal action is expanded, safe or not, so the same graph serves the
// safe fixpoint and the risky search. An optional filter (the prisms at hand,
// say) drops actions before their outcomes are explored. Outcomes that change a protected row
// go to FAIL. Goal states are absorbing and are not expanded. The number of
// states is capped; hitting the cap throws, it never drops states silently.

import {
  abstractRows,
  enumerateAbstractActions,
  isAbstractGoal,
  stateKey,
  type AbstractActionAnalysis,
  type AbstractContext,
  type AbstractState,
} from './abstract.ts';
import type { OperationId } from '../data/schema.ts';
import { CUBE_MATERIAL, FAIL, OCCULTIST_MATERIAL, type Mdp, type MdpAction, type MdpOutcome } from './mdp.ts';

export const DEFAULT_STATE_CAP = 100_000;

export class ExplorationCapError extends Error {
  readonly cap: number;
  constructor(cap: number) {
    super(`state exploration hit the cap of ${cap} states`);
    this.name = 'ExplorationCapError';
    this.cap = cap;
  }
}

export interface ExploredGraph extends Mdp {
  context: AbstractContext;
  /** Index of the state exploration started from. */
  start: number;
  states: readonly AbstractState[];
  keys: readonly string[];
  /** Per state, the analysis behind each action, parallel to `actions`. */
  analyses: readonly (readonly AbstractActionAnalysis[])[];
}

/**
 * Tie-break among equally cheap actions: removals first, so they happen
 * while the item is not yet Legendary, then additions, which touch no
 * existing row, then rerolls, and the Occultist, whose slot is single and
 * permanent, last.
 */
const OPERATION_PREFERENCE: Readonly<Record<OperationId, number>> = {
  removeAffix: 0,
  addAffix: 1,
  focusedReroll: 2,
  chaoticReroll: 3,
};
const OCCULTIST_PREFERENCE = 4;

function toMdpAction(a: AbstractActionAnalysis, outcomes: MdpOutcome[], held: ReadonlySet<number>, nothingToKeep: boolean): MdpAction {
  const materials: Record<string, number> = {};
  if (a.action.kind === 'cube') {
    materials[CUBE_MATERIAL] = 1;
    if (a.prism !== null) materials[a.prism] = 1;
  } else {
    materials[OCCULTIST_MATERIAL] = a.expectedOperations;
  }
  return {
    outcomes,
    operations: a.expectedOperations,
    prisms: a.prism === null ? 0 : 1,
    materials,
    safe: a.safe,
    hitsReady: a.readyHits.length > 0,
    hitsHeld: a.readyHits.some((h) => h.row.kind === 'live' && held.has(h.row.token)),
    strip: nothingToKeep && a.action.kind === 'cube' && a.action.recipe.operation === 'removeAffix' && a.prism === null,
    preference: a.action.kind === 'cube' ? OPERATION_PREFERENCE[a.action.recipe.operation] : OCCULTIST_PREFERENCE,
  };
}

/**
 * Explores from `start`. With `keep`, only the kept actions are expanded: the
 * result equals `restrictGraph` of the unfiltered graph with the same filter,
 * without visiting the states only the dropped actions reach.
 */
export function explore(
  actx: AbstractContext,
  start: AbstractState,
  cap: number = DEFAULT_STATE_CAP,
  keep?: (a: AbstractActionAnalysis) => boolean,
): ExploredGraph {
  const states: AbstractState[] = [];
  const keys: string[] = [];
  const ids = new Map<string, number>();
  const goal: boolean[] = [];
  const actions: MdpAction[][] = [];
  const analyses: AbstractActionAnalysis[][] = [];

  const intern = (s: AbstractState): number => {
    const key = stateKey(s);
    const known = ids.get(key);
    if (known !== undefined) return known;
    if (states.length >= cap) throw new ExplorationCapError(cap);
    const id = states.length;
    ids.set(key, id);
    states.push(s);
    keys.push(key);
    goal.push(isAbstractGoal(actx, s));
    return id;
  };

  // Ready live rows of the start: the target affixes the player has now. A
  // target token is one affix and an item holds no affix twice, so a live
  // row with such a token is that row for as long as no step changes it.
  const held = new Set([...start.live, ...(start.enchanted === null ? [] : [start.enchanted])].filter((t) => actx.tokens[t]?.ready === true));
  intern(start);
  for (let id = 0; id < states.length; id++) {
    const s = states[id];
    const stateActions: MdpAction[] = [];
    const stateAnalyses: AbstractActionAnalysis[] = [];
    if (s !== undefined && goal[id] !== true) {
      const nothingToKeep = abstractRows(actx, s).every((r) => !r.protected && !r.ready);
      for (const a of enumerateAbstractActions(actx, s)) {
        if (keep !== undefined && !keep(a)) continue;
        const byTarget = new Map<number, number>();
        for (const o of a.outcomes) {
          const to = o.next === null ? FAIL : intern(o.next);
          byTarget.set(to, (byTarget.get(to) ?? 0) + o.probability);
        }
        stateActions.push(toMdpAction(a, [...byTarget].map(([to, probability]) => ({ to, probability })), held, nothingToKeep));
        stateAnalyses.push(a);
      }
    }
    actions.push(stateActions);
    analyses.push(stateAnalyses);
  }

  return { context: actx, start: 0, states, keys, analyses, goal, actions };
}

/**
 * The part of a graph reachable from its start through the kept actions,
 * renumbered from 0. Used to solve with fewer prisms without exploring
 * again: every state and outcome of the smaller action set is already in a
 * graph explored with more prisms.
 */
export function restrictGraph(g: ExploredGraph, keep: (a: AbstractActionAnalysis) => boolean): ExploredGraph {
  const ids = new Map<number, number>();
  const order: number[] = [];
  const visit = (s: number): number => {
    let id = ids.get(s);
    if (id === undefined) {
      id = order.length;
      ids.set(s, id);
      order.push(s);
    }
    return id;
  };
  visit(g.start);
  const actions: MdpAction[][] = [];
  const analyses: AbstractActionAnalysis[][] = [];
  for (let i = 0; i < order.length; i++) {
    const s = order[i] as number;
    const stateActions: MdpAction[] = [];
    const stateAnalyses: AbstractActionAnalysis[] = [];
    (g.analyses[s] ?? []).forEach((a, k) => {
      const m = g.actions[s]?.[k];
      if (m === undefined || !keep(a)) return;
      stateActions.push({ ...m, outcomes: m.outcomes.map((o) => ({ to: o.to === FAIL ? FAIL : visit(o.to), probability: o.probability })) });
      stateAnalyses.push(a);
    });
    actions.push(stateActions);
    analyses.push(stateAnalyses);
  }
  return {
    context: g.context,
    start: 0,
    states: order.map((s) => g.states[s] as AbstractState),
    keys: order.map((s) => g.keys[s] as string),
    analyses,
    goal: order.map((s) => g.goal[s] === true),
    actions,
  };
}
