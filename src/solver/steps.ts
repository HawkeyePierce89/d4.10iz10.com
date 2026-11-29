// Turning explored graphs and policies into what the result reports: route
// steps with the rows they can hit, ready-row warnings and material totals.

import { analyzeAction, occultistCandidates, occultistNotOffered, occultistOfferChance, type ActionAnalysis, type Outcome, type RowHit } from '../rules/actions.ts';
import { classifyRows } from '../rules/classify.ts';
import type { ItemState } from '../rules/types.ts';
import {
  abstractRows,
  concreteRowIndex,
  toConcreteAction,
  type AbstractActionAnalysis,
  type AbstractContext,
  type AbstractRowHit,
  type AbstractState,
  type RowRef,
} from './abstract.ts';
import type { ExploredGraph } from './explore.ts';
import { CUBE_MATERIAL, FAIL, OCCULTIST_MATERIAL, type Materials } from './mdp.ts';
import type { ExpectedMaterials, NextStep, ReadyRowWarning, RouteStep, StepAction, StepRow, StepRowHit } from './types.ts';
import { policyReachable } from './winning.ts';

/** Longest route expansion reported; the policy itself covers every state. */
export const MAX_ROUTE_STEPS = 16;

/** A row of an abstract state; `concrete` is the current item when the state is the start. */
export function stepRow(actx: AbstractContext, s: AbstractState, ref: RowRef, concrete: ItemState | null): StepRow {
  if (concrete !== null) return concreteStepRow(actx, concrete, concreteRowIndex(actx, concrete, ref));
  if (ref.kind === 'protected') {
    const p = actx.protectedRows[ref.index];
    const affix = p?.row.affix ?? null;
    return {
      index: null,
      affix,
      candidates: affix === null ? [] : [affix],
      ga: p?.row.ga ?? null,
      protected: true,
      ready: false,
      enchanted: s.protectedSlot === ref.index,
    };
  }
  const token = actx.tokens[ref.token];
  const known = token?.kind === 'target';
  return {
    index: null,
    affix: known ? (token?.label ?? null) : null,
    candidates: token?.members ?? [],
    // A live target row is never GA: a GA row of a target affix is protected.
    ga: known ? false : null,
    protected: false,
    ready: token?.ready ?? false,
    enchanted: ref.enchanted,
  };
}

function concreteStepRow(actx: AbstractContext, state: ItemState, index: number): StepRow {
  const row = state.rows[index];
  if (row === undefined) throw new Error(`no concrete row ${index}`);
  const c = classifyRows(state, actx.target)[index];
  return {
    index,
    affix: row.affix,
    candidates: [row.affix],
    ga: row.ga,
    protected: c?.protected ?? false,
    ready: c?.ready ?? false,
    enchanted: row.enchanted,
  };
}

function abstractHits(actx: AbstractContext, s: AbstractState, hits: readonly AbstractRowHit[]): StepRowHit[] {
  return hits.map((h) => ({ row: stepRow(actx, s, h.row, null), chance: h.chance }));
}

function concreteHits(actx: AbstractContext, state: ItemState, hits: readonly RowHit[]): StepRowHit[] {
  return hits.map((h) => ({ row: concreteStepRow(actx, state, h.row), chance: h.chance }));
}

/**
 * The concrete action and its rules-layer analysis for an abstract action at
 * the start, with the outcomes the player can report.
 *
 * A non-keep Occultist enchant is modelled as repeated until the wanted
 * affix is offered, but one enchant may not offer it. Its reportable
 * outcomes are those of one enchant: the wanted affix with the offer chance
 * `p`, and "not offered" (`offered: false`: the row keeps its affix and
 * takes the slot) with `1 − p`. An enchant into a class with several
 * members the offer can show accepts any of them: one outcome per member,
 * its weight share × the class chance `1 / expectedOperations`, and the
 * class-level expected enchants.
 */
export function nextStep(actx: AbstractContext, state: ItemState, a: AbstractActionAnalysis): NextStep {
  const action = toConcreteAction(actx, state, a.action);
  const analysis = analyzeAction(actx.rules, state, actx.target, action);
  if (analysis === null) throw new Error(`the recommended action is not legal on the item: ${JSON.stringify(action)}`);
  if (action.kind !== 'occultist' || a.action.kind !== 'occultist' || a.action.into === 'keep') return { action, analysis };
  const candidates = occultistCandidates(actx.rules, state, action.row);
  const members = new Set(actx.tokens[a.action.into]?.members ?? []);
  const offered = candidates.members.filter((m) => members.has(m.name));
  if (offered.length < 2) {
    const p = occultistOfferChance(actx.rules, state, action.row, action.affix, candidates);
    if (p === null) throw new Error(`the Occultist cannot offer ${action.affix} on row ${action.row}`);
    const outcomes = analysis.outcomes.map((o): Outcome => ({ ...o, probability: o.probability * p }));
    return { action, analysis: { ...analysis, outcomes: withNotOffered(state, action.row, outcomes, p) } };
  }
  const total = offered.reduce((n, m) => n + m.weight, 0);
  const pClass = 1 / a.expectedOperations;
  const outcomes = offered.map((m): Outcome => {
    const one = analyzeAction(actx.rules, state, actx.target, { ...action, affix: m.name })?.outcomes[0];
    if (one === undefined) throw new Error(`no concrete outcome for ${m.name} on row ${action.row}`);
    return { ...one, probability: (m.weight / total) * pClass };
  });
  return {
    action,
    analysis: { ...analysis, outcomes: withNotOffered(state, action.row, outcomes, pClass), expectedOperations: a.expectedOperations },
    anyOf: offered.map((m) => m.name),
  };
}

/** The offered outcomes, then "not offered" with `1 − p` when one enchant can miss. */
function withNotOffered(state: ItemState, row: number, offered: readonly Outcome[], p: number): Outcome[] {
  if (!(p < 1)) return [...offered];
  const missed = occultistNotOffered(state, row, 1 - p);
  if (missed === null) throw new Error(`the Occultist cannot enchant row ${row}`);
  return [...offered, missed];
}

/**
 * The step for action `k` of state `s`. At the start (`next` given) rows
 * and hits come from the concrete analysis, so they carry row indexes.
 */
export function routeStep(g: ExploredGraph, s: number, k: number, next: { state: ItemState; step: NextStep } | null): RouteStep {
  const actx = g.context;
  const a = g.analyses[s]?.[k];
  const m = g.actions[s]?.[k];
  const abstract = g.states[s];
  if (a === undefined || m === undefined || abstract === undefined) throw new Error(`no action ${k} on state ${s}`);
  const failChance = m.outcomes.reduce((n, o) => n + (o.to === FAIL ? o.probability : 0), 0);
  const repeatChance = m.outcomes.reduce((n, o) => n + (o.to === s ? o.probability : 0), 0);
  let action: StepAction;
  if (a.action.kind === 'cube') {
    const { recipe } = a.action;
    action = { kind: 'cube', recipe: recipe.id, operation: recipe.operation, prism: recipe.prism };
  } else {
    const row = stepRow(actx, abstract, a.action.row, next?.state ?? null);
    const into = a.action.into;
    if (into === 'keep') action = { kind: 'occultist', row, into: 'keep' };
    else {
      const token = actx.tokens[into];
      const concrete = next?.step.action;
      const anyOf = next?.step.anyOf;
      const affix =
        anyOf !== undefined ? null : concrete?.kind === 'occultist' ? concrete.affix : token?.kind === 'target' ? token.label : null;
      action = { kind: 'occultist', row, into: { affix, candidates: anyOf ?? token?.members ?? [] } };
    }
  }
  const analysis: ActionAnalysis | null = next?.step.analysis ?? null;
  const rows =
    next !== null ? next.state.rows.map((_, i) => concreteStepRow(actx, next.state, i)) : abstractRows(actx, abstract).map((r) => stepRow(actx, abstract, r.ref, null));
  return {
    legendary: next !== null ? next.state.rarity === 'legendary' : abstract.legendary,
    rows,
    action,
    protectedHits: next !== null && analysis !== null ? concreteHits(actx, next.state, analysis.protectedHits) : abstractHits(actx, abstract, a.protectedHits),
    readyHits: next !== null && analysis !== null ? concreteHits(actx, next.state, analysis.readyHits) : abstractHits(actx, abstract, a.readyHits),
    failChance,
    repeatChance,
    expectedOperations: a.expectedOperations,
  };
}

export interface ExpandOptions {
  /** Action at the start; the policy's by default. */
  first?: number;
  /** States where a route ends without reaching the goal (lost). */
  lost?: (s: number) => boolean;
  /** The current item and the next step, for the step at the start. */
  next: { state: ItemState; step: NextStep };
}

/**
 * The route along its most likely path: at each step, the most likely
 * outcome that moves the item on and does not lose the route. It stops at
 * the goal, at a state already visited and after `MAX_ROUTE_STEPS` steps.
 */
export function expandRoute(g: ExploredGraph, policy: readonly number[], options: ExpandOptions): RouteStep[] {
  const steps: RouteStep[] = [];
  const seen = new Set<number>();
  let s = g.start;
  let k = options.first ?? policy[s] ?? -1;
  while (k >= 0 && steps.length < MAX_ROUTE_STEPS && g.goal[s] !== true && !seen.has(s)) {
    seen.add(s);
    steps.push(routeStep(g, s, k, s === g.start ? options.next : null));
    let best = -1;
    let bestP = 0;
    for (const o of g.actions[s]?.[k]?.outcomes ?? []) {
      if (o.to === FAIL || o.to === s || options.lost?.(o.to) === true) continue;
      if (o.probability > bestP) {
        best = o.to;
        bestP = o.probability;
      }
    }
    if (best < 0) break;
    s = best;
    k = policy[s] ?? -1;
  }
  return steps;
}

/** The policy's action at every non-goal state it can reach from the start; `first` overrides the action at the start. */
function policyChoices(g: ExploredGraph, policy: readonly number[], first?: number): { s: number; k: number }[] {
  const p = [...policy];
  if (first !== undefined) p[g.start] = first;
  const out: { s: number; k: number }[] = [];
  for (const s of policyReachable(g, p, g.start)) {
    const k = p[s] ?? -1;
    if (g.goal[s] !== true && k >= 0) out.push({ s, k });
  }
  // The start first, then the rest in state order.
  return out.sort((a, b) => Number(b.s === g.start) - Number(a.s === g.start) || a.s - b.s);
}

/**
 * Every step a policy can take: one per non-goal state it can reach from
 * the start, whatever the outcomes, the next step first.
 */
export function policySteps(g: ExploredGraph, policy: readonly number[], next: { state: ItemState; step: NextStep }, first?: number): RouteStep[] {
  return policyChoices(g, policy, first).map(({ s, k }) => routeStep(g, s, k, s === g.start ? next : null));
}

/** The steps of `policySteps` whose source set holds a ready row; the first policy step is the next step. */
export function readyRowWarnings(steps: readonly RouteStep[]): ReadyRowWarning[] {
  return steps.flatMap((step, i) => (step.readyHits.length > 0 ? [{ step, next: i === 0 }] : []));
}

export function toExpectedMaterials(operations: number, prisms: number, materials: Materials): ExpectedMaterials {
  const byPrism: Record<string, number> = {};
  for (const [k, v] of Object.entries(materials)) {
    if (k !== CUBE_MATERIAL && k !== OCCULTIST_MATERIAL && v > 0) byPrism[k] = v;
  }
  return { operations, prisms, cube: materials[CUBE_MATERIAL] ?? 0, occultist: materials[OCCULTIST_MATERIAL] ?? 0, byPrism };
}
