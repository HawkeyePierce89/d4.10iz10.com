// The straight recipe: an ordered list of steps done top to bottom. Each step
// is finished before the next one starts, and the only condition a step
// carries is about its own result.
//
// A recipe runs over the abstract MDP with a cursor (state, step, phase). At
// entry, a step whose stop condition already holds does nothing, and once the
// item holds the target the recipe is over, whatever step it is in. The step
// kinds, in solver terms (tokens, recipe ids; no game names):
//
// - remove (r, T): craft the removal r while an unlocked row holds a token of T;
// - change (r, T, W, c, q?): craft the reroll r; then, while fewer than c rows
//   hold a token of W, craft q (a reroll) if given, else r again. T names the
//   unwanted tokens the change is meant for; it is a description, not a
//   condition;
// - add (r, W, c, repair): craft the addition r; while fewer than c rows hold
//   a token of W, repair: `reroll q` crafts q, `removeAndAdd q` crafts the
//   removal q once, then r again;
// - lock (L): the Occultist keeps the unlocked row that holds a token of L;
// - enchant (row, t): the Occultist enchants the row (the unlocked row with a
//   token of `row`, or the locked row) until t is offered: one abstract
//   Occultist action.
//
// The stop conditions: no unlocked row with a token of T (remove); c rows
// with a token of W (change, add); a token of L on the locked row (lock); t
// on the item (enchant).
//
// A recipe is admissible when the prescribed action is legal at every
// reachable cursor, a lock or enchant finds exactly one row to act on, every
// step ends with probability 1, and every end that is not a loss is the goal.
//
// `evaluateRecipe` builds the recipe's product chain as an MDP with one
// action per cursor and evaluates it with the policy evaluation of cost.ts.
// `propagateStep` carries an entry distribution through one step by solving
// the step's absorbing chain exactly; the search chains it step by step, and
// it agrees with the product chain.

import type { RecipeData } from '../data/schema.ts';
import type { ItemState } from '../rules/types.ts';
import {
  abstractActionByKey,
  decodeStateCode,
  isAbstractGoal,
  stateCode,
  stateCodeBits,
  toAbstract,
  type AbstractActionAnalysis,
  type AbstractContext,
  type AbstractState,
} from './abstract.ts';
import { policyOccupation, policyValuesOf, SELF_LOOP_ONLY, type PolicyCost } from './cost.ts';
import { DEFAULT_STATE_CAP, ExplorationCapError, toMdpAction } from './explore.ts';
import type { Mdp, MdpAction } from './mdp.ts';
import type { Recipe, RecipeCraft, RecipeRepair, RecipeStep, RecipeWant } from './types.ts';

// --- Recipe specs -----------------------------------------------------------

export interface RecipeRepairSpec {
  kind: 'reroll' | 'removeAndAdd';
  /** A reroll recipe (`reroll`) or a removal recipe (`removeAndAdd`). */
  recipe: string;
}

/** A recipe step in solver terms: recipe ids and token ids. */
export type RecipeStepSpec =
  | { kind: 'remove'; recipe: string; tokens: readonly number[] }
  | { kind: 'change'; recipe: string; tokens: readonly number[]; want: readonly number[]; need: number; repair: string | null }
  | { kind: 'add'; recipe: string; want: readonly number[]; need: number; repair: RecipeRepairSpec }
  | { kind: 'lock'; tokens: readonly number[] }
  | { kind: 'enchant'; row: readonly number[] | 'locked'; into: number };

/** `outsideClass`: an action the caller's class leaves out (`propagateStep`'s `admit`). */
export type RecipeRejectionKind = 'illegal' | 'ambiguous' | 'nonTerminating' | 'nonGoalEnd' | 'outsideClass';

/** Why a recipe is not admissible, and at which step (`steps.length` for an end that is not the goal). */
export interface RecipeRejection {
  kind: RecipeRejectionKind;
  step: number;
}

// --- Analyses ---------------------------------------------------------------

/**
 * The per-solve cache of abstract action analyses, keyed by state code and
 * action key, and of decoded states.
 */
export class RecipeAnalyses {
  readonly actx: AbstractContext;
  readonly bits: number;
  private readonly analyses = new Map<string, AbstractActionAnalysis | null>();
  private readonly states = new Map<number, AbstractState>();

  constructor(actx: AbstractContext) {
    this.actx = actx;
    this.bits = stateCodeBits(actx);
  }

  code(s: AbstractState): number {
    return stateCode(s, this.bits);
  }

  state(code: number): AbstractState {
    let s = this.states.get(code);
    if (s === undefined) {
      s = decodeStateCode(code, this.bits);
      this.states.set(code, s);
    }
    return s;
  }

  /** The analysis of the action with `actionKey` `key` on the state with code `code`; null when it is not legal there. */
  analysis(code: number, key: string): AbstractActionAnalysis | null {
    const k = `${code}|${key}`;
    let a = this.analyses.get(k);
    if (a === undefined) {
      a = abstractActionByKey(this.actx, this.state(code), key);
      this.analyses.set(k, a);
    }
    return a;
  }
}

// --- Step semantics ---------------------------------------------------------

/** Rows (the locked one too) holding a token of `tokens`. */
/** How many of `tokens` the state holds, the enchanted row included. */
export function countOf(s: AbstractState, tokens: readonly number[]): number {
  let n = s.enchanted !== null && tokens.includes(s.enchanted) ? 1 : 0;
  for (const t of s.live) if (tokens.includes(t)) n++;
  return n;
}

/** The step's stop condition: at entry, a step for which it holds does nothing. */
export function stepDone(spec: RecipeStepSpec, s: AbstractState): boolean {
  switch (spec.kind) {
    case 'remove':
      return !s.live.some((t) => spec.tokens.includes(t));
    case 'change':
    case 'add':
      return countOf(s, spec.want) >= spec.need;
    case 'lock':
      return s.enchanted !== null && spec.tokens.includes(s.enchanted);
    case 'enchant':
      return s.enchanted === spec.into || s.live.includes(spec.into);
  }
}

/** The one distinct token of `tokens` on an unlocked row, or why there is none. */
function uniqueLive(s: AbstractState, tokens: readonly number[]): number | 'illegal' | 'ambiguous' {
  let found: number | null = null;
  for (const t of s.live) {
    if (!tokens.includes(t) || t === found) continue;
    if (found !== null) return 'ambiguous';
    found = t;
  }
  return found ?? 'illegal';
}

/** The `actionKey` of the action the step prescribes in `phase` on `s`, or why it has none. */
export function stepActionKey(spec: RecipeStepSpec, phase: number, s: AbstractState): string | 'illegal' | 'ambiguous' {
  switch (spec.kind) {
    case 'remove':
      return `c:${spec.recipe}`;
    case 'change':
      return `c:${phase === 0 ? spec.recipe : (spec.repair ?? spec.recipe)}`;
    case 'add':
      return `c:${phase === 1 ? spec.repair.recipe : spec.recipe}`;
    case 'lock': {
      if (s.enchanted !== null) return 'illegal';
      const t = uniqueLive(s, spec.tokens);
      return typeof t === 'number' ? `o:l${t}:keep` : t;
    }
    case 'enchant': {
      if (spec.row === 'locked') return s.enchanted === null ? 'illegal' : `o:e${s.enchanted}:${spec.into}`;
      if (s.enchanted !== null) return 'illegal';
      const t = uniqueLive(s, spec.row);
      return typeof t === 'number' ? `o:l${t}:${spec.into}` : t;
    }
  }
}

/** The step is done (`nextPhase`). */
export const STEP_DONE = -1;
const DONE = STEP_DONE;

/** The phase after an action of `phase` led to `s` (not the goal, not a loss), or `STEP_DONE`. */
export function nextPhase(spec: RecipeStepSpec, phase: number, s: AbstractState): number {
  switch (spec.kind) {
    case 'remove':
      return stepDone(spec, s) ? DONE : 0;
    case 'change':
      if (countOf(s, spec.want) >= spec.need) return DONE;
      return spec.repair === null ? 0 : 1;
    case 'add':
      if (phase === 1 && spec.repair.kind === 'removeAndAdd') return 2;
      return countOf(s, spec.want) >= spec.need ? DONE : 1;
    case 'lock':
    case 'enchant':
      return DONE;
  }
}

/** The Cube recipe with the given id, available or not; throws for an unknown id. */
function recipeData(actx: AbstractContext, id: string): RecipeData {
  const r = actx.rules.index.data.recipes.find((x) => x.id === id);
  if (r === undefined) throw new Error(`unknown recipe ${id}`);
  return r;
}

/**
 * Throws for a malformed spec: a recipe of the wrong operation for its role,
 * or an aim, lock or enchant whose tokens are not target tokens. A spec that
 * is well formed but cannot be followed is rejected by the evaluation instead.
 */
export function checkSpec(actx: AbstractContext, spec: RecipeStepSpec): void {
  const op = (id: string, ...ops: string[]): void => {
    const r = recipeData(actx, id);
    if (!ops.includes(r.operation)) throw new Error(`recipe ${id} is a ${r.operation}, not ${ops.join(' or ')}`);
  };
  const wanted = (tokens: readonly number[]): void => {
    if (tokens.length === 0) throw new Error(`a ${spec.kind} step needs a wanted token`);
    for (const t of tokens) if (actx.tokens[t]?.kept !== true) throw new Error(`token ${t} is not a target token`);
  };
  switch (spec.kind) {
    case 'remove':
      op(spec.recipe, 'removeAffix');
      return;
    case 'change':
      op(spec.recipe, 'focusedReroll', 'chaoticReroll');
      if (spec.repair !== null) op(spec.repair, 'focusedReroll', 'chaoticReroll');
      wanted(spec.want);
      return;
    case 'add':
      op(spec.recipe, 'addAffix');
      op(spec.repair.recipe, ...(spec.repair.kind === 'reroll' ? ['focusedReroll', 'chaoticReroll'] : ['removeAffix']));
      wanted(spec.want);
      return;
    case 'lock':
      wanted(spec.tokens);
      return;
    case 'enchant':
      wanted([spec.into]);
  }
}

// --- Shared walk ------------------------------------------------------------

/** Where an outcome leads, relative to the step it happens in. */
type Next = { kind: 'goal' } | { kind: 'fail' } | { kind: 'exit'; code: number } | { kind: 'stay'; code: number; phase: number };

function nextOf(an: RecipeAnalyses, spec: RecipeStepSpec, phase: number, next: AbstractState | null): Next {
  if (next === null) return { kind: 'fail' };
  if (isAbstractGoal(an.actx, next)) return { kind: 'goal' };
  const code = an.code(next);
  const p = nextPhase(spec, phase, next);
  return p === DONE ? { kind: 'exit', code } : { kind: 'stay', code, phase: p };
}

/** The analysis of the action the step prescribes at a cursor, or why the recipe is not admissible there. */
function cursorAction(an: RecipeAnalyses, spec: RecipeStepSpec, code: number, phase: number): AbstractActionAnalysis | 'illegal' | 'ambiguous' {
  const key = stepActionKey(spec, phase, an.state(code));
  if (key === 'illegal' || key === 'ambiguous') return key;
  return an.analysis(code, key) ?? 'illegal';
}

/** Per node, whether it reaches an exit: `edges[i]` lists i's successors among the nodes, `exits[i]` says whether i leads out. */
function reachesExit(edges: readonly (readonly number[])[], exits: readonly boolean[]): Uint8Array {
  const n = edges.length;
  const preds: number[][] = Array.from({ length: n }, () => []);
  edges.forEach((out, i) => {
    for (const j of out) (preds[j] as number[]).push(i);
  });
  const ok = new Uint8Array(n);
  const stack: number[] = [];
  for (let i = 0; i < n; i++) {
    if (exits[i] === true) {
      ok[i] = 1;
      stack.push(i);
    }
  }
  for (let i = stack.pop(); i !== undefined; i = stack.pop()) {
    for (const p of preds[i] ?? []) {
      if (ok[p] === 1) continue;
      ok[p] = 1;
      stack.push(p);
    }
  }
  return ok;
}

function addTo(map: Map<number, number>, key: number, p: number): void {
  map.set(key, (map.get(key) ?? 0) + p);
}

function addMaterials(into: Record<string, number>, a: MdpAction, scale: number): void {
  for (const [k, v] of Object.entries(a.materials)) if (v > 0) into[k] = (into[k] ?? 0) + scale * v;
}

/** Self-loop probability at or above which an action only repeats its state. */
function onlyRepeats(selfLoop: number): boolean {
  return selfLoop >= SELF_LOOP_ONLY;
}

// --- Product chain ----------------------------------------------------------

/** A cursor action of the product chain, with its chance of ending in a loss. */
interface ChainAction extends MdpAction {
  loss: number;
}

interface Cursor {
  code: number;
  step: number;
  phase: number;
}

interface ProductChain {
  /** States: the cursors, then the goal, then the loss sink. */
  mdp: Mdp;
  start: number;
  cursors: readonly Cursor[];
  analyses: readonly AbstractActionAnalysis[];
  goal: number;
  sink: number;
}

/** Per step of an evaluated recipe, in solver terms. */
export interface StepFigures {
  /** Chance the route does the step at all. */
  reachChance: number;
  /** Expected operations spent in the step, from the start. */
  operations: number;
  prisms: number;
  /** Chance, from the start, that a kept row changes in the step. */
  lossChance: number;
  /** Kept tokens the step's own actions can hit at reachable cursors, ascending. */
  keptHits: readonly number[];
  /** Actions the step takes on every goal-reaching route that does it; null when that varies. */
  count: number | null;
  /** Expected operations in the step when it is done: `operations / reachChance`, 0 for a step never done. */
  expectedTries: number;
  /** Unwanted tokens the step's actions can act on while an unlocked row is still one of the starting item's own, ascending. */
  named: readonly number[];
  /** The step can act on the locked row while it is still the starting item's own unwanted locked row. */
  namedLocked: boolean;
  /** The step can act on an unwanted row rolled along the way (not one of the starting item's own). */
  leftover: boolean;
  /** The step acts on the locked row. */
  locked: boolean;
}

export interface RecipeEvaluation {
  successChance: number;
  operations: number;
  prisms: number;
  /** Per material key, as in `Materials`; only the materials the recipe uses. */
  materials: Record<string, number>;
  steps: readonly StepFigures[];
}

export type RecipeCheck = { admissible: true; evaluation: RecipeEvaluation } | { admissible: false; rejection: RecipeRejection };

/** The cursor the recipe is at with `s` on entering step `step`, or the goal, or the end of the recipe. */
function settle(an: RecipeAnalyses, specs: readonly RecipeStepSpec[], s: AbstractState, step: number): 'goal' | 'end' | number {
  if (isAbstractGoal(an.actx, s)) return 'goal';
  let k = step;
  while (k < specs.length && stepDone(specs[k] as RecipeStepSpec, s)) k++;
  return k === specs.length ? 'end' : k;
}

function buildChain(an: RecipeAnalyses, specs: readonly RecipeStepSpec[], start: AbstractState, cap: number): ProductChain | RecipeRejection {
  const cursors: Cursor[] = [];
  const ids = new Map<string, number>();
  const analyses: AbstractActionAnalysis[] = [];
  const intern = (code: number, step: number, phase: number): number => {
    const key = `${code}:${step}:${phase}`;
    let id = ids.get(key);
    if (id === undefined) {
      if (cursors.length >= cap) throw new ExplorationCapError(cap);
      id = cursors.length;
      ids.set(key, id);
      cursors.push({ code, step, phase });
    }
    return id;
  };
  // Goal and sink ids are assigned once the cursors are known; until then they are marked.
  const GOAL = -2;
  const SINK = -3;
  const entry = (s: AbstractState, step: number): number | RecipeRejection => {
    const at = settle(an, specs, s, step);
    if (at === 'goal') return GOAL;
    if (at === 'end') return { kind: 'nonGoalEnd', step: specs.length };
    return intern(an.code(s), at, 0);
  };
  const first = entry(start, 0);
  if (typeof first !== 'number') return first;
  const raw: { to: number; probability: number }[][] = [];
  for (let i = 0; i < cursors.length; i++) {
    const c = cursors[i] as Cursor;
    const spec = specs[c.step] as RecipeStepSpec;
    const a = cursorAction(an, spec, c.code, c.phase);
    if (typeof a === 'string') return { kind: a, step: c.step };
    analyses.push(a);
    const outs: { to: number; probability: number }[] = [];
    for (const o of a.outcomes) {
      if (o.probability <= 0) continue;
      const n = nextOf(an, spec, c.phase, o.next);
      let to: number;
      if (n.kind === 'fail') to = SINK;
      else if (n.kind === 'goal') to = GOAL;
      else if (n.kind === 'stay') to = intern(n.code, c.step, n.phase);
      else {
        const e = entry(an.state(n.code), c.step + 1);
        if (typeof e !== 'number') return e;
        to = e;
      }
      const at = outs.find((x) => x.to === to);
      if (at !== undefined) at.probability += o.probability;
      else outs.push({ to, probability: o.probability });
    }
    raw.push(outs);
  }
  const n = cursors.length;
  const goal = n;
  const sink = n + 1;
  const renumber = (to: number): number => (to === GOAL ? goal : to === SINK ? sink : to);
  const actions: ChainAction[][] = [];
  const edges: number[][] = [];
  const exits: boolean[] = [];
  for (let i = 0; i < n; i++) {
    const outs = (raw[i] as { to: number; probability: number }[]).map((o) => ({ to: renumber(o.to), probability: o.probability }));
    const self = outs.reduce((acc, o) => acc + (o.to === i ? o.probability : 0), 0);
    if (onlyRepeats(self)) return { kind: 'nonTerminating', step: (cursors[i] as Cursor).step };
    const m = toMdpAction(analyses[i] as AbstractActionAnalysis, outs, false);
    actions.push([{ ...m, loss: outs.reduce((acc, o) => acc + (o.to === sink ? o.probability : 0), 0) }]);
    edges.push(outs.filter((o) => o.to < n).map((o) => o.to));
    exits.push(outs.some((o) => o.to >= n));
  }
  // The first cursor, in breadth-first order, that cannot end names the step.
  const stuck = reachesExit(edges, exits).indexOf(0);
  if (stuck >= 0) return { kind: 'nonTerminating', step: (cursors[stuck] as Cursor).step };
  actions.push([], []);
  const goalFlags = [...cursors.map(() => false), true, true];
  return { mdp: { goal: goalFlags, actions }, start: renumber(first), cursors, analyses, goal, sink };
}

/**
 * Per step, how many actions it takes on every goal-reaching route that does
 * it, or null when that varies or the step can repeat a cursor.
 */
function stepCounts(chain: ProductChain, stepCount: number): (number | null)[] {
  const { mdp, cursors, goal } = chain;
  const n = cursors.length;
  const succ: number[][] = [];
  const preds: number[][] = Array.from({ length: n + 2 }, () => []);
  for (let i = 0; i < n; i++) {
    const out: number[] = [];
    for (const o of mdp.actions[i]?.[0]?.outcomes ?? []) if (o.probability > 0 && !out.includes(o.to)) out.push(o.to);
    succ.push(out);
    for (const t of out) (preds[t] as number[]).push(i);
  }
  // Live: the goal, and the cursors that reach it.
  const live = new Uint8Array(n + 2);
  live[goal] = 1;
  const stack = [goal];
  for (let s = stack.pop(); s !== undefined; s = stack.pop()) {
    for (const p of preds[s] ?? []) {
      if (live[p] === 1) continue;
      live[p] = 1;
      stack.push(p);
    }
  }
  const stepOf = (i: number): number => (i < n ? (cursors[i] as Cursor).step : -1);
  const counts: (number | null)[] = [];
  for (let k = 0; k < stepCount; k++) {
    const lo = new Map<number, number>();
    const hi = new Map<number, number>();
    const onPath = new Set<number>();
    let cyclic = false;
    const visit = (s: number): void => {
      if (lo.has(s) || cyclic) return;
      if (onPath.has(s)) {
        cyclic = true;
        return;
      }
      onPath.add(s);
      let min = Infinity;
      let max = -Infinity;
      for (const t of succ[s] ?? []) {
        if (live[t] !== 1) continue;
        let tl = 0;
        let th = 0;
        if (stepOf(t) === k) {
          visit(t);
          if (cyclic) return;
          tl = lo.get(t) as number;
          th = hi.get(t) as number;
        }
        min = Math.min(min, tl);
        max = Math.max(max, th);
      }
      onPath.delete(s);
      lo.set(s, 1 + min);
      hi.set(s, 1 + max);
    };
    const entries: number[] = [];
    for (let i = 0; i < n; i++) {
      if (stepOf(i) !== k || live[i] !== 1) continue;
      if (i === chain.start || (preds[i] ?? []).some((p) => stepOf(p) !== k)) entries.push(i);
    }
    for (const e of entries) visit(e);
    let count: number | null = null;
    if (!cyclic && entries.length > 0) {
      const values = new Set(entries.flatMap((e) => [lo.get(e), hi.get(e)]));
      const [only] = [...values];
      count = values.size === 1 && only !== undefined && Number.isFinite(only) ? only : null;
    }
    counts.push(count);
  }
  return counts;
}

// --- What a step acts on ------------------------------------------------------

/** Which rows of a state are still the starting item's own: the live tokens (a sub-multiset of the state's, sorted) and the locked row. */
interface Origin {
  live: readonly number[];
  enchanted: boolean;
}

function withoutOne(list: readonly number[], t: number): number[] {
  const at = list.indexOf(t);
  return at < 0 ? [...list] : [...list.slice(0, at), ...list.slice(at + 1)];
}

interface Applies {
  named: Set<number>[];
  namedLocked: boolean[];
  leftover: boolean[];
  locked: boolean[];
}

/**
 * Per step, the unwanted rows its actions can act on: the unlocked rows that
 * can still be the starting item's own (`named`, by token), whether the
 * locked row can still be the starting item's own (`namedLocked`; a lock
 * only ever locks a wanted row, so that is the starting locked row), whether one can be a row
 * rolled along the way (`leftover`), and whether the locked row is one
 * (`locked`). The walk follows every reachable cursor with every origin its
 * rows can have: where an outcome changes a row whose token is on an original
 * row and on a rolled one, either can be the row it changed. Only reachability
 * matters here, not chances. The recipe must be admissible.
 */
function appliesWalk(an: RecipeAnalyses, specs: readonly RecipeStepSpec[], start: AbstractState): Applies {
  const out: Applies = {
    named: specs.map(() => new Set<number>()),
    namedLocked: specs.map(() => false),
    leftover: specs.map(() => false),
    locked: specs.map(() => false),
  };
  const kept = (t: number): boolean => an.actx.tokens[t]?.kept === true;
  const seen = new Set<string>();
  const queue: { code: number; step: number; phase: number; origin: Origin }[] = [];
  const push = (code: number, step: number, phase: number, origin: Origin): void => {
    const key = `${code}:${step}:${phase}:${origin.enchanted ? 'e' : ''}${origin.live.join('.')}`;
    if (seen.has(key)) return;
    seen.add(key);
    queue.push({ code, step, phase, origin });
  };
  const enter = (s: AbstractState, step: number, origin: Origin): void => {
    const at = settle(an, specs, s, step);
    if (typeof at === 'number') push(an.code(s), at, 0, origin);
  };
  enter(start, 0, { live: [...start.live], enchanted: start.enchanted !== null });
  for (let i = 0; i < queue.length; i++) {
    const { code, step, phase, origin } = queue[i] as (typeof queue)[number];
    const spec = specs[step] as RecipeStepSpec;
    const a = cursorAction(an, spec, code, phase);
    if (typeof a === 'string') throw new Error(`the recipe is not admissible at step ${step}`);
    const s = an.state(code);
    for (const o of a.outcomes) {
      if (o.probability <= 0) continue;
      const src = o.sourceRow;
      const origins: Origin[] = [];
      if (src === null) origins.push(origin);
      else if (src.enchanted) {
        out.locked[step] = true;
        if (!kept(src.token)) {
          if (origin.enchanted) out.namedLocked[step] = true;
          else out.leftover[step] = true;
        }
        // Keeping the locked row leaves it as it is; anything else replaces it.
        const keeps = a.action.kind === 'occultist' && a.action.into === 'keep';
        origins.push(keeps ? origin : { ...origin, enchanted: false });
      } else {
        const own = origin.live.filter((t) => t === src.token).length;
        const all = s.live.filter((t) => t === src.token).length;
        if (!kept(src.token)) {
          if (own > 0) out.named[step]?.add(src.token);
          if (all > own) out.leftover[step] = true;
        }
        // A lock moves the row into the slot; an enchant replaces it there; a Cube craft leaves the slot alone.
        const slot = (wasOwn: boolean): boolean =>
          a.action.kind === 'occultist' ? a.action.into === 'keep' && wasOwn : origin.enchanted;
        if (own > 0) origins.push({ live: withoutOne(origin.live, src.token), enchanted: slot(true) });
        if (all > own) origins.push({ live: origin.live, enchanted: slot(false) });
      }
      const n = nextOf(an, spec, phase, o.next);
      for (const next of origins) {
        if (n.kind === 'stay') push(n.code, step, n.phase, next);
        else if (n.kind === 'exit') enter(an.state(n.code), step + 1, next);
      }
    }
  }
  return out;
}

/**
 * Builds the recipe's product chain from `start` and evaluates it: the chance
 * of success, the expected materials, and per step its reach chance,
 * operations, loss chance, the kept tokens it can hit and its count. An
 * inadmissible recipe is rejected with the reason. Throws
 * `ExplorationCapError` past `cap` cursors.
 */
export function evaluateRecipe(an: RecipeAnalyses, start: AbstractState, specs: readonly RecipeStepSpec[], cap: number = DEFAULT_STATE_CAP): RecipeCheck {
  for (const spec of specs) checkSpec(an.actx, spec);
  const chain = buildChain(an, specs, start, cap);
  if (!('mdp' in chain)) return { admissible: false, rejection: chain };
  const { mdp, cursors, analyses } = chain;
  const n = cursors.length;
  const emptySteps = (): StepFigures[] =>
    specs.map(() => ({ reachChance: 0, operations: 0, prisms: 0, lossChance: 0, keptHits: [], count: null, expectedTries: 0, named: [], namedLocked: false, leftover: false, locked: false }));
  if (n === 0) {
    return { admissible: true, evaluation: { successChance: 1, operations: 0, prisms: 0, materials: {}, steps: emptySteps() } };
  }

  const policy = mdp.goal.map((g) => (g ? -1 : 0));
  const actionAt = (i: number): ChainAction => mdp.actions[i]?.[0] as ChainAction;
  const keys = new Set<string>();
  for (let i = 0; i < n; i++) for (const [k, v] of Object.entries(actionAt(i).materials)) if (v > 0) keys.add(k);
  const sorted = [...keys].sort();
  const costs: PolicyCost[] = [
    { name: 'loss', cost: (a) => (a as ChainAction).loss },
    { name: 'operations', cost: (a) => a.operations },
    { name: 'prisms', cost: (a) => a.prisms },
    ...sorted.map((k) => ({ name: k, cost: (a: MdpAction) => a.materials[k] ?? 0 })),
  ];
  const values = policyValuesOf(mdp, policy, costs);
  const at = (row: number): number => values[row]?.[chain.start] ?? Infinity;
  const materials: Record<string, number> = {};
  sorted.forEach((k, i) => {
    const v = at(i + 3);
    if (v > 0) materials[k] = v;
  });

  const x = policyOccupation(mdp, policy, chain.start);
  const steps = emptySteps();
  const hits = specs.map(() => new Set<number>());
  const reach = steps.map(() => 0);
  reach[(cursors[chain.start] as Cursor).step] = 1;
  for (let i = 0; i < n; i++) {
    const c = cursors[i] as Cursor;
    const a = actionAt(i);
    const visits = x[i] as number;
    const f = steps[c.step] as StepFigures;
    f.operations += visits * a.operations;
    f.prisms += visits * a.prisms;
    f.lossChance += visits * a.loss;
    for (const o of a.outcomes) if (o.to < n && (cursors[o.to] as Cursor).step !== c.step) reach[(cursors[o.to] as Cursor).step] = (reach[(cursors[o.to] as Cursor).step] as number) + visits * o.probability;
    const analysis = analyses[i] as AbstractActionAnalysis;
    for (const h of analysis.keptHits) hits[c.step]?.add(h.row.token);
  }
  const counts = stepCounts(chain, specs.length);
  const applies = appliesWalk(an, specs, start);
  steps.forEach((f, k) => {
    f.reachChance = reach[k] as number;
    f.keptHits = [...(hits[k] as Set<number>)].sort((p, q) => p - q);
    f.count = counts[k] ?? null;
    f.expectedTries = f.reachChance > 0 ? f.operations / f.reachChance : 0;
    f.named = [...(applies.named[k] as Set<number>)].sort((p, q) => p - q);
    f.namedLocked = applies.namedLocked[k] as boolean;
    f.leftover = applies.leftover[k] as boolean;
    f.locked = applies.locked[k] as boolean;
  });

  const loss = at(0);
  return {
    admissible: true,
    evaluation: {
      successChance: Math.min(1, Math.max(0, 1 - loss)),
      operations: at(1),
      prisms: at(2),
      materials,
      steps,
    },
  };
}

// --- Incremental propagation ------------------------------------------------

/** A distribution over abstract states, by state code. */
export type Belief = ReadonlyMap<number, number>;

/** One step carried out from an entry distribution. */
export interface StepFlow {
  /** Mass that leaves the step not at the goal, by state code: the next step's entry distribution. */
  exit: Map<number, number>;
  /** Mass that reaches the goal in the step (entry mass at the goal included). */
  goal: number;
  /** Mass lost in the step. */
  fail: number;
  /** Mass that does the step at all. */
  reach: number;
  operations: number;
  prisms: number;
  materials: Record<string, number>;
  /** Kept tokens the step's own actions can hit, ascending. */
  keptHits: readonly number[];
}

export type StepCheck = { admissible: true; flow: StepFlow } | { admissible: false; rejection: RecipeRejection };

/** Solves x = b + Pᵀx for the occupation x of a transient chain (P: in-chain transitions), by Gaussian elimination with partial pivoting. */
function solveOccupation(n: number, trans: readonly (readonly { to: number; probability: number }[])[], b: Float64Array): Float64Array {
  const a = new Float64Array(n * n);
  for (let i = 0; i < n; i++) a[i * n + i] = 1;
  trans.forEach((outs, i) => {
    for (const o of outs) a[o.to * n + i] = (a[o.to * n + i] as number) - o.probability;
  });
  const x = Float64Array.from(b);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r * n + col] as number) > Math.abs(a[pivot * n + col] as number)) pivot = r;
    if (pivot !== col) {
      for (let c = 0; c < n; c++) {
        const t = a[col * n + c] as number;
        a[col * n + c] = a[pivot * n + c] as number;
        a[pivot * n + c] = t;
      }
      const t = x[col] as number;
      x[col] = x[pivot] as number;
      x[pivot] = t;
    }
    const d = a[col * n + col] as number;
    if (d === 0) throw new Error('the step chain is singular');
    for (let r = col + 1; r < n; r++) {
      const f = (a[r * n + col] as number) / d;
      if (f === 0) continue;
      for (let c = col; c < n; c++) a[r * n + c] = (a[r * n + c] as number) - f * (a[col * n + c] as number);
      x[r] = (x[r] as number) - f * (x[col] as number);
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let v = x[r] as number;
    for (let c = r + 1; c < n; c++) v -= (a[r * n + c] as number) * (x[c] as number);
    x[r] = v / (a[r * n + r] as number);
  }
  return x;
}

/**
 * Carries the entry distribution of step `step` through it: the mass whose
 * stop condition holds passes straight to the exit, the rest runs the step's
 * absorbing chain, solved exactly. Rejects an inadmissible step, and, with
 * `admit`, a step that takes an action `admit` refuses at a reachable cursor
 * (`outsideClass`); the walk stops at the first such cursor.
 */
export function propagateStep(
  an: RecipeAnalyses,
  spec: RecipeStepSpec,
  step: number,
  entry: Belief,
  admit?: (spec: RecipeStepSpec, s: AbstractState, a: AbstractActionAnalysis) => boolean,
): StepCheck {
  const exit = new Map<number, number>();
  let goal = 0;
  let reach = 0;
  const codes: number[] = [];
  const phases: number[] = [];
  const ids = new Map<string, number>();
  const startMass: number[] = [];
  const intern = (code: number, phase: number): number => {
    const key = `${code}:${phase}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = codes.length;
      ids.set(key, id);
      codes.push(code);
      phases.push(phase);
      startMass.push(0);
    }
    return id;
  };
  for (const [code, p] of entry) {
    const s = an.state(code);
    if (isAbstractGoal(an.actx, s)) goal += p;
    else if (stepDone(spec, s)) addTo(exit, code, p);
    else {
      const id = intern(code, 0);
      startMass[id] = (startMass[id] as number) + p;
      reach += p;
    }
  }

  const trans: { to: number; probability: number }[][] = [];
  const outsOf: { exit: Map<number, number>; goal: number; fail: number }[] = [];
  const actions: MdpAction[] = [];
  const hits = new Set<number>();
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i] as number;
    const phase = phases[i] as number;
    const a = cursorAction(an, spec, code, phase);
    if (typeof a === 'string') return { admissible: false, rejection: { kind: a, step } };
    if (admit !== undefined && !admit(spec, an.state(code), a)) return { admissible: false, rejection: { kind: 'outsideClass', step } };
    for (const h of a.keptHits) hits.add(h.row.token);
    const inner: { to: number; probability: number }[] = [];
    const out = { exit: new Map<number, number>(), goal: 0, fail: 0 };
    let self = 0;
    for (const o of a.outcomes) {
      if (o.probability <= 0) continue;
      const n = nextOf(an, spec, phase, o.next);
      if (n.kind === 'fail') out.fail += o.probability;
      else if (n.kind === 'goal') out.goal += o.probability;
      else if (n.kind === 'exit') addTo(out.exit, n.code, o.probability);
      else {
        const to = intern(n.code, n.phase);
        if (to === i) self += o.probability;
        const at = inner.find((x) => x.to === to);
        if (at !== undefined) at.probability += o.probability;
        else inner.push({ to, probability: o.probability });
      }
    }
    if (onlyRepeats(self)) return { admissible: false, rejection: { kind: 'nonTerminating', step } };
    trans.push(inner);
    outsOf.push(out);
    actions.push(toMdpAction(a, [], false));
  }
  const n = codes.length;
  const edges = trans.map((outs) => outs.map((o) => o.to));
  const exits = outsOf.map((o) => o.exit.size > 0 || o.goal > 0 || o.fail > 0);
  if (reachesExit(edges, exits).includes(0)) return { admissible: false, rejection: { kind: 'nonTerminating', step } };

  const x = solveOccupation(n, trans, Float64Array.from(startMass));
  let fail = 0;
  let operations = 0;
  let prisms = 0;
  const materials: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const visits = x[i] as number;
    const out = outsOf[i] as { exit: Map<number, number>; goal: number; fail: number };
    const a = actions[i] as MdpAction;
    fail += visits * out.fail;
    goal += visits * out.goal;
    for (const [code, p] of out.exit) addTo(exit, code, visits * p);
    operations += visits * a.operations;
    prisms += visits * a.prisms;
    addMaterials(materials, a, visits);
  }
  return {
    admissible: true,
    flow: { exit, goal, fail, reach, operations, prisms, materials, keptHits: [...hits].sort((p, q) => p - q) },
  };
}

export interface PropagatedRecipe {
  successChance: number;
  operations: number;
  prisms: number;
  materials: Record<string, number>;
  steps: readonly StepFlow[];
}

export type PropagationCheck = { admissible: true; recipe: PropagatedRecipe } | { admissible: false; rejection: RecipeRejection };

/** The recipe from `start`, step by step through `propagateStep`. */
export function propagateRecipe(an: RecipeAnalyses, start: AbstractState, specs: readonly RecipeStepSpec[]): PropagationCheck {
  for (const spec of specs) checkSpec(an.actx, spec);
  let belief: Belief = new Map([[an.code(start), 1]]);
  let success = 0;
  let operations = 0;
  let prisms = 0;
  const materials: Record<string, number> = {};
  const steps: StepFlow[] = [];
  for (let k = 0; k < specs.length; k++) {
    const r = propagateStep(an, specs[k] as RecipeStepSpec, k, belief);
    if (!r.admissible) return r;
    const f = r.flow;
    success += f.goal;
    operations += f.operations;
    prisms += f.prisms;
    for (const [key, v] of Object.entries(f.materials)) materials[key] = (materials[key] ?? 0) + v;
    steps.push(f);
    belief = f.exit;
  }
  for (const code of belief.keys()) {
    if (isAbstractGoal(an.actx, an.state(code))) success += belief.get(code) ?? 0;
    else return { admissible: false, rejection: { kind: 'nonGoalEnd', step: specs.length } };
  }
  return { admissible: true, recipe: { successChance: success, operations, prisms, materials, steps } };
}

// --- The printed recipe -------------------------------------------------------

function craftOf(actx: AbstractContext, id: string): RecipeCraft {
  const r = recipeData(actx, id);
  return { recipe: r.id, operation: r.operation, prism: r.prism };
}

/** The target affixes of `tokens`, in the target's order. */
function targetNames(actx: AbstractContext, tokens: Iterable<number>): string[] {
  const set = new Set(tokens);
  return actx.target.affixes.filter((affix) => {
    const t = actx.tokenOf.get(affix);
    return t !== undefined && set.has(t);
  });
}

/**
 * The recipe as the page prints it, from its specs and its evaluation from
 * the concrete starting item (whose abstract state the evaluation started
 * from). A starting affix the step acts on is named by its own name.
 */
export function toRecipe(actx: AbstractContext, startItem: ItemState, specs: readonly RecipeStepSpec[], evaluation: RecipeEvaluation): Recipe {
  toAbstract(actx, startItem); // throws for an item of another context
  const steps: RecipeStep[] = specs.map((spec, k) => {
    const f = evaluation.steps[k] as StepFigures;
    const tokens = new Set(f.named);
    // An unlocked row's token never names the locked row, nor the other way round.
    const named = startItem.rows.filter((r) => (r.enchanted ? f.namedLocked : tokens.has(actx.tokenOf.get(r.affix) ?? -1))).map((r) => r.affix);
    let want: RecipeWant | null = null;
    let repair: RecipeRepair | null = null;
    let craft: RecipeCraft | null = null;
    switch (spec.kind) {
      case 'remove':
        craft = craftOf(actx, spec.recipe);
        break;
      case 'change':
        craft = craftOf(actx, spec.recipe);
        want = { affixes: targetNames(actx, spec.want), need: spec.need };
        if (spec.repair !== null) repair = { kind: 'reroll', craft: craftOf(actx, spec.repair) };
        break;
      case 'add':
        craft = craftOf(actx, spec.recipe);
        want = { affixes: targetNames(actx, spec.want), need: spec.need };
        repair = { kind: spec.repair.kind, craft: craftOf(actx, spec.repair.recipe) };
        break;
      case 'lock':
        want = { affixes: targetNames(actx, spec.tokens), need: 1 };
        break;
      case 'enchant':
        want = { affixes: targetNames(actx, [spec.into]), need: 1 };
        break;
    }
    return {
      kind: spec.kind,
      craft,
      appliesTo: { named, leftover: f.leftover, locked: f.locked },
      want,
      repair,
      count: f.count,
      expectedTries: f.expectedTries,
      expectedOperations: f.operations,
      reachChance: f.reachChance,
      risk: f.keptHits.length === 0 ? null : { affixes: targetNames(actx, f.keptHits), lossChance: f.lossChance },
    };
  });
  return { goal: [...actx.target.affixes], steps, omittedSteps: 0 };
}

/** The most steps the page prints; the search never finds a longer recipe (`RECIPE_MAX_STEPS`), so the cap is a safety net. */
export const MAX_RECIPE_STEPS = 20;

/** The recipe cut to its first `max` steps, `omittedSteps` counting the rest. */
export function truncateRecipe(recipe: Recipe, max: number = MAX_RECIPE_STEPS): Recipe {
  if (recipe.steps.length <= max) return recipe;
  return { ...recipe, steps: recipe.steps.slice(0, max), omittedSteps: recipe.omittedSteps + recipe.steps.length - max };
}

function craftShape(craft: RecipeCraft | null): string {
  return craft === null ? 'occultist' : `${craft.recipe}+${craft.prism ?? '-'}`;
}

/**
 * The shape of a recipe, one string per step: its kind, craft (recipe and
 * prism, or the Occultist), the affixes it names, its want and its repair.
 * Two recipes with the same shape print the same list apart from the figures;
 * the dependence check compares shapes.
 */
export function recipeShape(recipe: Recipe): string[] {
  return recipe.steps.map((s) => {
    const applies = `${s.appliesTo.named.join(',')}${s.appliesTo.leftover ? '+leftover' : ''}${s.appliesTo.locked ? '+locked' : ''}`;
    const want = s.want === null ? '-' : `${s.want.need}of${s.want.affixes.join(',')}`;
    const repair = s.repair === null ? '-' : `${s.repair.kind}:${craftShape(s.repair.craft)}`;
    return [s.kind, craftShape(s.craft), applies, want, repair].join('|');
  });
}
