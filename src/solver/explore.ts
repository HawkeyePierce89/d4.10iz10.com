// Forward exploration of the abstract state graph from the current state.
//
// Every legal action is expanded, safe or not, unless a filter (the prisms at
// hand, or safe actions only) drops it before its outcomes are explored. A
// `GraphExplorer` serves several filters from one start and reuses what it
// has built, so the safe fixpoint can run on a safe-only graph and the risky
// search on its extension. Outcomes that change a protected row go to FAIL.
// Goal states are absorbing and are not expanded. The number of states is
// capped; hitting the cap throws, it never drops states silently.

import {
  enumerateAbstractActions,
  isAbstractGoal,
  stateCode,
  stateCodeBits,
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

/** The actions of an expanded state, with each MDP action built once, the first time a graph keeps it. */
interface Expansion {
  analyses: readonly AbstractActionAnalysis[];
  /** Outcomes numbered by the explorer's own state ids; undefined until kept. */
  actions: (MdpAction | undefined)[];
  nothingToKeep: boolean;
}

/**
 * Incremental exploration from one start state. Each `graph(keep)` call
 * returns the part of the state graph reachable through the kept actions,
 * numbered exactly as a fresh `explore` with the same filter would number it.
 * States, their legal actions and the outcomes of every kept action are
 * built once and reused by later calls, so a graph with more actions extends
 * the smaller ones instead of starting over.
 *
 * The cap applies to every state the explorer has seen. Every such state is
 * in some graph it returned, so it throws only when one of those graphs,
 * explored alone, would also exceed the cap.
 */
export class GraphExplorer {
  readonly context: AbstractContext;
  private readonly cap: number;
  private readonly states: AbstractState[] = [];
  private readonly keys: string[] = [];
  /** State id by `stateCode`. */
  private readonly ids = new Map<number, number>();
  private readonly bits: number;
  private readonly goal: boolean[] = [];
  private readonly expansions: (Expansion | undefined)[] = [];
  /**
   * Ready live rows of the start: the target affixes the player has now. A
   * target token is one affix and an item holds no affix twice, so a live
   * row with such a token is that row for as long as no step changes it.
   */
  private readonly held: ReadonlySet<number>;

  constructor(actx: AbstractContext, start: AbstractState, cap: number = DEFAULT_STATE_CAP) {
    this.context = actx;
    this.cap = cap;
    this.bits = stateCodeBits(actx);
    this.held = new Set([...start.live, ...(start.enchanted === null ? [] : [start.enchanted])].filter((t) => actx.tokens[t]?.ready === true));
    this.intern(start);
  }

  /** Number of distinct states seen so far, over every graph. */
  get stateCount(): number {
    return this.states.length;
  }

  private intern(s: AbstractState): number {
    const code = stateCode(s, this.bits);
    const known = this.ids.get(code);
    if (known !== undefined) return known;
    if (this.states.length >= this.cap) throw new ExplorationCapError(this.cap);
    const id = this.states.length;
    this.ids.set(code, id);
    this.states.push(s);
    this.keys.push(stateKey(s));
    this.goal.push(isAbstractGoal(this.context, s));
    return id;
  }

  private expand(id: number): Expansion {
    const known = this.expansions[id];
    if (known !== undefined) return known;
    const s = this.states[id] as AbstractState;
    // An action whose every outcome changes a protected row is kept: v1 lists
    // it as a route when rounding leaves its loss sum just below 1, and the
    // risky search's tie tolerance can make it optimal where the chance of
    // success is that small, so dropping it would not be exact.
    const analyses = enumerateAbstractActions(this.context, s);
    const e: Expansion = {
      analyses,
      actions: new Array<MdpAction | undefined>(analyses.length),
      nothingToKeep: this.context.protectedRows.length === 0 && !this.hasReadyRow(s),
    };
    this.expansions[id] = e;
    return e;
  }

  private hasReadyRow(s: AbstractState): boolean {
    const { tokens } = this.context;
    if (s.enchanted !== null && tokens[s.enchanted]?.ready === true) return true;
    return s.live.some((t) => tokens[t]?.ready === true);
  }

  private action(e: Expansion, k: number): MdpAction {
    const known = e.actions[k];
    if (known !== undefined) return known;
    const a = e.analyses[k] as AbstractActionAnalysis;
    // Outcomes into the same state are summed, in the order the states first appear.
    const outcomes: { to: number; probability: number }[] = [];
    for (const o of a.outcomes) {
      const to = o.next === null ? FAIL : this.intern(o.next);
      let j = 0;
      while (j < outcomes.length && (outcomes[j] as MdpOutcome).to !== to) j++;
      const at = outcomes[j];
      if (at !== undefined) at.probability += o.probability;
      else outcomes.push({ to, probability: o.probability });
    }
    const m = toMdpAction(a, outcomes, this.held, e.nothingToKeep);
    e.actions[k] = m;
    return m;
  }

  /** The graph reachable from the start through the kept actions (every action without `keep`). */
  graph(keep?: (a: AbstractActionAnalysis) => boolean): ExploredGraph {
    // Local number by explorer id, -1 until visited; grows as states are interned.
    const local: number[] = [];
    const order: number[] = [];
    const visit = (id: number): number => {
      while (local.length <= id) local.push(-1);
      let n = local[id] as number;
      if (n < 0) {
        n = order.length;
        local[id] = n;
        order.push(id);
      }
      return n;
    };
    visit(0);
    const actions: MdpAction[][] = [];
    const analyses: AbstractActionAnalysis[][] = [];
    for (let i = 0; i < order.length; i++) {
      const id = order[i] as number;
      const stateActions: MdpAction[] = [];
      const stateAnalyses: AbstractActionAnalysis[] = [];
      if (this.goal[id] !== true) {
        const e = this.expand(id);
        e.analyses.forEach((a, k) => {
          if (keep !== undefined && !keep(a)) return;
          const m = this.action(e, k);
          stateActions.push(renumbered(m, visit));
          stateAnalyses.push(a);
        });
      }
      actions.push(stateActions);
      analyses.push(stateAnalyses);
    }
    return {
      context: this.context,
      start: 0,
      states: order.map((id) => this.states[id] as AbstractState),
      keys: order.map((id) => this.keys[id] as string),
      analyses,
      goal: order.map((id) => this.goal[id] === true),
      actions,
    };
  }
}

/**
 * The action with its outcomes renumbered; the action itself when no
 * number changes (a graph numbered like the explorer, the first one built).
 */
function renumbered(m: MdpAction, visit: (s: number) => number): MdpAction {
  let same = true;
  for (const o of m.outcomes) if (o.to !== FAIL && visit(o.to) !== o.to) same = false;
  if (same) return m;
  return { ...m, outcomes: m.outcomes.map((o) => ({ to: o.to === FAIL ? FAIL : visit(o.to), probability: o.probability })) };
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
  return new GraphExplorer(actx, start, cap).graph(keep);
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
