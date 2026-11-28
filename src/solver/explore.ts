// Forward exploration of the abstract state graph from the current state.
//
// Every legal action is expanded, safe or not, so the same graph serves the
// safe fixpoint and the risky search. Outcomes that change a protected row
// go to FAIL. Goal states are absorbing and are not expanded. The number of
// states is capped; hitting the cap throws, it never drops states silently.

import {
  enumerateAbstractActions,
  isAbstractGoal,
  stateKey,
  type AbstractActionAnalysis,
  type AbstractContext,
  type AbstractState,
} from './abstract.ts';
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

export interface ExploreOptions {
  cap?: number;
}

function toMdpAction(a: AbstractActionAnalysis, outcomes: MdpOutcome[]): MdpAction {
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
  };
}

export function explore(actx: AbstractContext, start: AbstractState, options: ExploreOptions = {}): ExploredGraph {
  const cap = options.cap ?? DEFAULT_STATE_CAP;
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

  intern(start);
  for (let id = 0; id < states.length; id++) {
    const s = states[id];
    const stateActions: MdpAction[] = [];
    const stateAnalyses: AbstractActionAnalysis[] = [];
    if (s !== undefined && goal[id] !== true) {
      for (const a of enumerateAbstractActions(actx, s)) {
        const byTarget = new Map<number, number>();
        for (const o of a.outcomes) {
          const to = o.next === null ? FAIL : intern(o.next);
          byTarget.set(to, (byTarget.get(to) ?? 0) + o.probability);
        }
        stateActions.push(toMdpAction(a, [...byTarget].map(([to, probability]) => ({ to, probability }))));
        stateAnalyses.push(a);
      }
    }
    actions.push(stateActions);
    analyses.push(stateAnalyses);
  }

  return { context: actx, start: 0, states, keys, analyses, goal, actions };
}
