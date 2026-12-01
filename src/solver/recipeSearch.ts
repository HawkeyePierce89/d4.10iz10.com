// The exact search for the printed recipe (recipe.ts): a depth-first
// branch-and-bound over beliefs, the distributions over abstract states a
// recipe can be in when a step starts.
//
// The class searched is the recipe class narrowed to a canonical form, fixed
// by the feasibility gate (the measurements are in the plan's Notes): the full
// class did not finish on the gate cases.
// - Steps come from `candidateSteps`: per operation and prism, with the aims
//   the belief allows. A repair uses its step's own prism: a reroll repair is
//   a reroll with the step craft's prism (or none), the removal of a
//   removeAndAdd repair the removal with that prism.
// - Where the item's rarity allows a usable Remove Affix recipe, a Cube
//   reroll and the removal of a removeAndAdd repair are taken only when their
//   source rows hold at most one unwanted row (`recipeClassAdmits`): they act
//   on "the one leftover row" (the miss, for a repair), never draw among
//   several unwanted rows.
// - The order (`RecipeHistory`): remove steps come first (the opening), in
//   the data's order of the removal recipes, each at most once; an enchant
//   may come anywhere, the opening included; an add or a change ends the
//   opening. Every add, change or enchant step produces an aim (its want and
//   need; an enchant's is its target alone) no earlier step produced. A lock
//   comes directly after the add or change step whose want holds every token
//   it locks.
// - A step does something: its stop condition does not hold on every state of
//   the belief (a step that does nothing only adds a step).
//
// A recipe's figures are linear in the mass that enters it, so the best rest
// of a recipe from a belief depends only on the belief normalised to mass 1,
// the history and the steps left: the search memoises it by all three. The
// same belief reached by different step orders differs by a few ulps, so an
// entry is also reused on a near belief, but only within the margin its
// search measured (`MemoEntry`: the distance at which none of its decisions
// could turn), with the rest's figures evaluated afresh on that belief; the
// result is then the one an entry reused only on the identical belief gives
// (`nearReuse: false`, tests only), bit for bit. A step's effect on a belief is the mass-weighted sum of its effect on each
// state, computed once per (step, state) (`propagateStep` on the state alone)
// and reused by every belief that holds the state.
//
// The ranking (the plan's): a safe search (every action safe, the goal surely
// reached) ranks by the fewest expected operations, then prisms, then steps;
// a risky search by the highest success chance (within `OPTIMAL`), then the
// fewest expected operations, then steps. The remaining ties break on the
// canonical step order (`stepKey`). The caller runs the safe search where a
// safe route exists, and the risky one otherwise.
//
// The pruning uses admissible bounds from the unrestricted solver, applied at
// each belief against the best rest found there, so a memoised rest is exact:
// - safe: the operations so far plus Σ b(s)·(minimal safe operations from s);
//   a state outside the safe winning set cannot be finished safely and
//   surely, so a step that can lead to one is not a candidate;
// - risky: the chance so far plus Σ b(s)·V*(s), V* the maximal success
//   chance; and the operations so far plus the mass still out of the goal
//   (each unit of it takes at least one more operation).
// A candidate is skipped only when no value within its bounds can beat the
// best rest found at its belief. `bounds: false` (tests only) turns the
// pruning off and keeps the memo and the feasibility filters.
//
// `RECIPE_NODE_CAP` expanded beliefs is a deterministic safety net, never a
// cut: reaching it throws `RecipeSearchCapError`.

import type { RecipeData } from '../data/schema.ts';
import { recipeAccepts } from '../rules/actions.ts';
import { MAX_ROWS } from '../rules/types.ts';
import { isAbstractGoal, stateCode, type AbstractActionAnalysis, type AbstractContext, type AbstractState } from './abstract.ts';
import { lexicographicSsp, type SafePlan } from './cost.ts';
import type { ExploredGraph } from './explore.ts';
import type { ProgressReporter } from './progress.ts';
import { countOf, propagateStep, stepDone, type RecipeAnalyses, type RecipeStepSpec, type StepFlow } from './recipe.ts';
import { OPTIMAL, type RiskyPlan } from './risky.ts';

/** The most steps a printed recipe has. */
export const RECIPE_MAX_STEPS = 20;

/** Expanded beliefs past which the search throws `RecipeSearchCapError`: a safety net no case reaches. */
export const RECIPE_NODE_CAP = 1_000_000;

/** The search reports a pass every this many expanded beliefs. */
export const RECIPE_REPORT_EVERY = 256;

/** Slack added to a bound that comes from an iteration (V* and the operations, both from below), so it stays admissible. */
const BOUND_MARGIN = 1e-6;

/**
 * Relative tolerance under which two expected costs count as equal, so the
 * steps and the canonical order decide: above the noise of an evaluation by
 * iteration (`evaluateRecipe`, about 1e-9 relative), far below any real
 * difference in cost.
 */
export const COST_TIE = 1e-7;

/**
 * Guard on a memo entry's margin (a Hilbert distance, see `MemoEntry`): a
 * near belief reuses the entry only when its distance plus this stays under
 * the margin. It covers the rounding of the figures the margin was measured
 * on (sums of non-negative terms, a few ulps relative; the measured noise
 * between step orders is about 1e-15), and stays far below the smallest
 * margin a tie on chance leaves (about `OPTIMAL` / 2).
 */
const MARGIN_GUARD = 1e-11;

export class RecipeSearchCapError extends Error {
  readonly cap: number;
  constructor(cap: number) {
    super(`the recipe search hit the cap of ${cap} beliefs`);
    this.name = 'RecipeSearchCapError';
    this.cap = cap;
  }
}

// --- Bounds -----------------------------------------------------------------

/**
 * Per-state bounds by state code: for a safe search, a lower bound on the
 * safe operations from the state (Infinity outside the safe winning set); for
 * a risky search, an upper bound on the success chance from it.
 */
export type RecipeBound = { kind: 'safe'; operations: (code: number) => number } | { kind: 'risky'; chance: (code: number) => number };

function codesOf(an: RecipeAnalyses, g: ExploredGraph): Map<number, number> {
  const ids = new Map<number, number>();
  g.states.forEach((s, i) => ids.set(stateCode(s, an.bits), i));
  return ids;
}

/**
 * The safe bound of a safe plan's graph (explored through the safe actions
 * the recipe may use): the minimal expected operations over every safe action
 * that keeps the item in the winning set. The plan's own values are no bound
 * where it forces a strip. A state the graph does not hold is not safely
 * reachable: Infinity.
 */
export function safeRecipeBound(an: RecipeAnalyses, g: ExploredGraph, plan: SafePlan): RecipeBound {
  const ids = codesOf(an, g);
  const { operations } = lexicographicSsp(g, plan.win.actions);
  return {
    kind: 'safe',
    operations: (code) => {
      const i = ids.get(code);
      if (i === undefined || plan.win.win[i] !== true) return Infinity;
      const v = operations[i] ?? Infinity;
      return Number.isFinite(v) ? Math.max(0, v * (1 - BOUND_MARGIN) - BOUND_MARGIN) : Infinity;
    },
  };
}

/** The risky bound of a risky plan's graph (explored through every action the recipe may use): V*, the maximal success chance; 1 for a state the graph does not hold. */
export function riskyRecipeBound(an: RecipeAnalyses, g: ExploredGraph, plan: RiskyPlan): RecipeBound {
  const ids = codesOf(an, g);
  return {
    kind: 'risky',
    chance: (code) => {
      const i = ids.get(code);
      return i === undefined ? 1 : Math.min(1, (plan.success[i] ?? 1) + BOUND_MARGIN);
    },
  };
}

// --- The class ----------------------------------------------------------------

function sortedUnique(list: Iterable<number>): number[] {
  return [...new Set(list)].sort((a, b) => a - b);
}

/** Tokens of a Cube craft's prism filter: every token without a prism. */
function matches(actx: AbstractContext, recipe: RecipeData, t: number): boolean {
  return recipe.prism === null || actx.tokens[t]?.prisms.has(recipe.prism) === true;
}

/** Target tokens a craft can roll. */
function producible(actx: AbstractContext, recipe: RecipeData): number[] {
  return sortedUnique(actx.goalTokens.filter((t) => t >= 0 && matches(actx, recipe, t)));
}

function has(s: AbstractState, t: number): boolean {
  return s.enchanted === t || s.live.includes(t);
}

interface Want {
  want: number[];
  need: number;
}

/**
 * The aims of a step whose crafts roll `group`: each of its tokens missing on
 * some state alone (need 1), and the whole group with each need from one above
 * its smallest count on the belief to one above its largest.
 */
function wants(states: readonly AbstractState[], group: readonly number[]): Want[] {
  if (group.length === 0) return [];
  const out: Want[] = [];
  for (const t of group) if (states.some((s) => !has(s, t))) out.push({ want: [t], need: 1 });
  if (group.length >= 2) {
    const counts = states.map((s) => countOf(s, group));
    const lo = Math.min(...counts);
    const hi = Math.max(...counts);
    for (let need = lo + 1; need <= Math.min(hi + 1, group.length); need++) out.push({ want: [...group], need });
  }
  return out;
}

function compareLists(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number);
  return a.length - b.length;
}

/**
 * The candidate steps on a belief's non-goal states, from operation
 * semantics, recipe prism filters and tokens only:
 * - remove: per removal recipe, the unwanted unlocked tokens it can pick;
 * - add: per addition recipe, each aim, with a reroll repair of the same
 *   prism that can roll the aim, or a removeAndAdd repair with the removal
 *   of the same prism;
 * - change: per reroll recipe, each aim, with no repair or the other reroll
 *   of the same prism when it can roll the aim; the change names the
 *   unwanted unlocked tokens its craft can pick;
 * - lock: each target token on an unlocked row, each group of them a craft
 *   rolls together, and all of them;
 * - enchant: per unwanted unlocked token (alone, and all of them together)
 *   or the locked row, into each missing target token.
 * A recipe needs no prism or a `usable` one, and must accept the rarity.
 */
export function candidateSteps(actx: AbstractContext, states: readonly AbstractState[], usable: (prism: string) => boolean): RecipeStepSpec[] {
  const recipes = actx.recipes.filter((r) => (r.prism === null || usable(r.prism)) && recipeAccepts(r, actx.rarity));
  const kept = (t: number): boolean => actx.tokens[t]?.kept === true;
  const unwantedLive = sortedUnique(states.flatMap((s) => s.live.filter((t) => !kept(t))));
  const targetLive = sortedUnique(states.flatMap((s) => s.live.filter(kept)));
  const missing = sortedUnique(actx.goalTokens.filter((t) => t >= 0 && states.some((s) => !has(s, t))));
  const rerolls = recipes.filter((r) => r.operation === 'focusedReroll' || r.operation === 'chaoticReroll');
  const removals = recipes.filter((r) => r.operation === 'removeAffix');
  const out: RecipeStepSpec[] = [];

  for (const r of removals) {
    const tokens = unwantedLive.filter((t) => matches(actx, r, t));
    if (tokens.length > 0) out.push({ kind: 'remove', recipe: r.id, tokens });
  }
  if (states.some((s) => (s.enchanted === null ? 0 : 1) + s.live.length < MAX_ROWS)) {
    for (const r of recipes.filter((x) => x.operation === 'addAffix')) {
      for (const w of wants(states, producible(actx, r))) {
        for (const q of rerolls) {
          if (q.prism === r.prism && producible(actx, q).some((t) => w.want.includes(t))) {
            out.push({ kind: 'add', recipe: r.id, want: w.want, need: w.need, repair: { kind: 'reroll', recipe: q.id } });
          }
        }
        for (const q of removals) if (q.prism === r.prism) out.push({ kind: 'add', recipe: r.id, want: w.want, need: w.need, repair: { kind: 'removeAndAdd', recipe: q.id } });
      }
    }
  }
  for (const r of states.some((s) => s.live.length > 0) ? rerolls : []) {
    const tokens = unwantedLive.filter((t) => matches(actx, r, t));
    for (const w of wants(states, producible(actx, r))) {
      out.push({ kind: 'change', recipe: r.id, tokens, want: w.want, need: w.need, repair: null });
      for (const q of rerolls) {
        if (q.id !== r.id && q.prism === r.prism && producible(actx, q).some((t) => w.want.includes(t))) {
          out.push({ kind: 'change', recipe: r.id, tokens, want: w.want, need: w.need, repair: q.id });
        }
      }
    }
  }
  if (targetLive.length > 0) {
    const groups = new Map<string, number[]>();
    const addGroup = (g: number[]): void => {
      if (g.length > 0) groups.set(g.join('.'), g);
    };
    for (const t of targetLive) addGroup([t]);
    for (const r of recipes) addGroup(producible(actx, r).filter((t) => targetLive.includes(t)));
    addGroup(targetLive);
    for (const g of [...groups.values()].sort(compareLists)) out.push({ kind: 'lock', tokens: g });
  }
  if (missing.length > 0) {
    const rows: (number[] | 'locked')[] = unwantedLive.map((t) => [t]);
    if (unwantedLive.length >= 2) rows.push(unwantedLive);
    if (states.some((s) => s.enchanted !== null)) rows.push('locked');
    for (const row of rows) for (const into of missing) out.push({ kind: 'enchant', row, into });
  }
  return out;
}

/**
 * The class's rule on the actions inside a step: where the item's rarity
 * allows a usable Remove Affix recipe, a Cube reroll and the removal of a
 * removeAndAdd repair are taken only when their source rows hold at most one
 * unwanted row. Every action is in the class where no removal is possible.
 */
export function recipeClassAdmits(
  actx: AbstractContext,
  usable: (prism: string) => boolean,
): (spec: RecipeStepSpec, s: AbstractState, a: AbstractActionAnalysis) => boolean {
  const removable = actx.recipes.some((r) => r.operation === 'removeAffix' && (r.prism === null || usable(r.prism)) && recipeAccepts(r, actx.rarity));
  if (!removable) return () => true;
  return (spec, s, a) => {
    if (a.action.kind !== 'cube') return true;
    const r = a.action.recipe;
    if (r.operation === 'addAffix' || (r.operation === 'removeAffix' && spec.kind === 'remove')) return true;
    let unwanted = 0;
    for (const t of s.live) if (actx.tokens[t]?.kept !== true && matches(actx, r, t)) unwanted++;
    return unwanted <= 1;
  };
}

/** What the canonical order allows next. */
export interface RecipeHistory {
  /** Index, in the data's order of removal recipes, of the first removal the opening may still take; -1 once it is over (after an add, a change or a lock). */
  opening: number;
  /** Aims produced so far (`want` tokens and need), sorted. */
  produced: readonly string[];
  /** The want of the step just before, when it was an add or a change. */
  last: readonly number[] | null;
}

export const START_HISTORY: RecipeHistory = { opening: 0, produced: [], last: null };

function aimKey(want: readonly number[], need: number): string {
  return `${want.join('.')}x${need}`;
}

function removalIndex(actx: AbstractContext, id: string): number {
  return actx.rules.index.data.recipes.filter((r) => r.operation === 'removeAffix').findIndex((r) => r.id === id);
}

/** The canonical order allows `spec` after `h`. */
export function historyAllows(actx: AbstractContext, h: RecipeHistory, spec: RecipeStepSpec): boolean {
  switch (spec.kind) {
    case 'remove':
      return h.opening >= 0 && removalIndex(actx, spec.recipe) >= h.opening;
    case 'add':
    case 'change':
      return !h.produced.includes(aimKey(spec.want, spec.need));
    case 'enchant':
      return !h.produced.includes(aimKey([spec.into], 1));
    case 'lock':
      return h.last !== null && spec.tokens.every((t) => h.last?.includes(t) === true);
  }
}

/** The history after `spec`. */
export function historyAfter(actx: AbstractContext, h: RecipeHistory, spec: RecipeStepSpec): RecipeHistory {
  switch (spec.kind) {
    case 'remove':
      return { opening: removalIndex(actx, spec.recipe) + 1, produced: h.produced, last: null };
    case 'add':
    case 'change':
      return { opening: -1, produced: [...h.produced, aimKey(spec.want, spec.need)].sort(), last: spec.want };
    case 'enchant':
      return { opening: h.opening, produced: [...h.produced, aimKey([spec.into], 1)].sort(), last: null };
    case 'lock':
      return { opening: -1, produced: h.produced, last: null };
  }
}

function historyKey(h: RecipeHistory): string {
  return `${h.opening}|${h.produced.join(';')}|${h.last?.join('.') ?? ''}`;
}

/**
 * The steps the class allows on a belief's non-goal states after `h`: the
 * candidates the order allows that do something on some state. Whether each
 * is admissible on the belief (and inside `recipeClassAdmits`) is up to its
 * propagation.
 */
export function classSteps(actx: AbstractContext, states: readonly AbstractState[], h: RecipeHistory, usable: (prism: string) => boolean): RecipeStepSpec[] {
  return candidateSteps(actx, states, usable).filter((spec) => historyAllows(actx, h, spec) && states.some((s) => !stepDone(spec, s)));
}

// --- Canonical order of steps ---------------------------------------------------

const KIND_ORDER: Readonly<Record<RecipeStepSpec['kind'], number>> = { remove: 0, add: 1, change: 2, lock: 3, enchant: 4 };

function pad(n: number): string {
  return String(n).padStart(3, '0');
}

function tokensKey(tokens: readonly number[]): string {
  return tokens.map(pad).join('.');
}

/**
 * The step's place in the canonical step order, as a string: its kind
 * (removals, additions, changes, locks, enchants), then its recipes and
 * tokens. Equal keys are equal steps.
 */
export function stepKey(spec: RecipeStepSpec): string {
  const k = KIND_ORDER[spec.kind];
  switch (spec.kind) {
    case 'remove':
      return `${k}|${spec.recipe}|${tokensKey(spec.tokens)}`;
    case 'add':
      return `${k}|${spec.recipe}|${tokensKey(spec.want)}|${spec.need}|${spec.repair.kind}|${spec.repair.recipe}`;
    case 'change':
      return `${k}|${spec.recipe}|${tokensKey(spec.want)}|${spec.need}|${spec.repair ?? ''}|${tokensKey(spec.tokens)}`;
    case 'lock':
      return `${k}|${tokensKey(spec.tokens)}`;
    case 'enchant':
      return `${k}|${spec.row === 'locked' ? 'locked' : tokensKey(spec.row)}|${pad(spec.into)}`;
  }
}

/** The step's key without what does not change its effect (a change's named tokens). */
function effectKey(spec: RecipeStepSpec): string {
  return spec.kind === 'change' ? `${KIND_ORDER.change}|${spec.recipe}|${tokensKey(spec.want)}|${spec.need}|${spec.repair ?? ''}` : stepKey(spec);
}

/** Compares step-key lists in the canonical order: element by element, a shorter list first on a common prefix. */
export function compareStepKeys(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i] as string;
    const y = b[i] as string;
    if (x !== y) return x < y ? -1 : 1;
  }
  return a.length - b.length;
}

export function costEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= COST_TIE * Math.max(1, Math.abs(a), Math.abs(b));
}

// --- The search ---------------------------------------------------------------

/** A step from one state with mass 1; null when it is not admissible there or leaves the class. */
type UnitFlow = StepFlow | null;

/** The rest of a recipe from a belief of mass 1. */
interface Rest {
  chance: number;
  operations: number;
  prisms: number;
  steps: readonly RecipeStepSpec[];
  keys: readonly string[];
}

/** `a` ranks above `b`. */
function better(safe: boolean, a: Rest, b: Rest): boolean {
  if (!safe && Math.abs(a.chance - b.chance) > OPTIMAL) return a.chance > b.chance;
  if (!costEqual(a.operations, b.operations)) return a.operations < b.operations;
  if (safe && !costEqual(a.prisms, b.prisms)) return a.prisms < b.prisms;
  if (a.steps.length !== b.steps.length) return a.steps.length < b.steps.length;
  return compareStepKeys(a.keys, b.keys) < 0;
}

export interface RecipeSearchOptions {
  /** Whether a prism may be used; every prism by default. */
  usable?: (prism: string) => boolean;
  /** The most steps; `RECIPE_MAX_STEPS` by default. */
  maxSteps?: number;
  /** `RECIPE_NODE_CAP` by default. */
  nodeCap?: number;
  /** Prune by the bounds (default true); false is for tests, which cross-check the pruning. */
  bounds?: boolean;
  /**
   * Reuse a memo entry on a near belief within its margin (default true);
   * false (tests only) reuses an entry only on the identical belief: the
   * search the margin stands in for.
   */
  nearReuse?: boolean;
  /** Receives the `recipe` stage, then a pass every `RECIPE_REPORT_EVERY` expanded beliefs. */
  reporter?: ProgressReporter;
}

export interface RecipeSearchResult {
  specs: RecipeStepSpec[];
  /** The ranking's figures of the recipe from the start, as the search combined them. */
  successChance: number;
  operations: number;
  prisms: number;
  /** Beliefs expanded. */
  nodes: number;
}

/**
 * A searched belief. `margin` is how far, in Hilbert projective distance
 * (the log of the largest over the smallest ratio of the masses), a belief
 * with the same support, history and steps left may be from `belief` and
 * still get `rest` from the search. Every figure of a rest, and every bound,
 * is linear in the belief with non-negative coefficients, so within distance
 * d each changes by a factor within e^±d. The margin is the smallest
 * distance at which a decision taken there could turn: `better` of the rest
 * against each other candidate's rest, `pruned` of each pruned candidate
 * against the rest, and each child's own margin (a step maps beliefs by a
 * non-negative linear map, which does not lengthen the distance, Birkhoff's
 * contraction, so a child's margin holds for the parent's distance). Given
 * those, the search on the near belief selects the same rest whatever order
 * it meets the candidates in.
 */
interface MemoEntry {
  /** Steps left when the entry was searched. */
  depth: number;
  belief: Belief;
  rest: Rest | null;
  margin: number;
}

/** A belief: non-goal states by code with their mass, codes ascending. */
type Belief = readonly (readonly [number, number])[];

/** The Hilbert projective distance between two beliefs of the same support; 0 only for the identical belief. */
function beliefDistance(a: Belief, b: Belief): number {
  let lo = Infinity;
  let hi = -Infinity;
  let same = true;
  for (let i = 0; i < a.length; i++) {
    const p = (a[i] as readonly [number, number])[1];
    const q = (b[i] as readonly [number, number])[1];
    if (p !== q) same = false;
    const r = Math.log(q / p);
    if (r < lo) lo = r;
    if (r > hi) hi = r;
  }
  return same ? 0 : Math.max(hi - lo, Number.MIN_VALUE);
}

/**
 * The largest distance d at which two figures a, b ≥ 0, each changed by a
 * factor within e^±d, keep |a − b| on the same side of a tolerance `tol`
 * that itself moves by at most `slope`·(e^d − 1): |a − b| moves by at most
 * (a + b)·(e^d − 1).
 */
function sideMargin(a: number, b: number, tol: number, slope: number): number {
  const room = Math.abs(Math.abs(a - b) - tol);
  const speed = a + b + slope;
  return speed > 0 ? Math.log1p(room / speed) : Infinity;
}

/** `sideMargin` of `costEqual`, whose tolerance scales with the larger cost. */
function costMargin(a: number, b: number): number {
  return sideMargin(a, b, COST_TIE * Math.max(1, a, b), COST_TIE * Math.max(a, b));
}

/** The distance within which `better(safe, w, v)`, true on the belief, stays true. */
function betterMargin(safe: boolean, w: Rest, v: Rest): number {
  let m = Infinity;
  if (!safe) {
    m = sideMargin(w.chance, v.chance, OPTIMAL, 0);
    if (Math.abs(w.chance - v.chance) > OPTIMAL) return m;
  }
  m = Math.min(m, costMargin(w.operations, v.operations));
  if (!costEqual(w.operations, v.operations)) return m;
  if (safe) {
    m = Math.min(m, costMargin(w.prisms, v.prisms));
    if (!costEqual(w.prisms, v.prisms)) return m;
  }
  // The steps and the keys do not depend on the belief.
  return m;
}

/**
 * The belief normalised to mass 1 and its memo key; null for no mass. The key
 * holds the support exactly (the state codes) and each mass to 12
 * significant digits, so the same belief reached by different step orders
 * (a few ulps apart) lands in the same bucket. The key only finds entries:
 * an entry is reused on the identical belief, or on a near one within its
 * margin (`MemoEntry`), never on the key alone.
 */
function normalise(exit: ReadonlyMap<number, number>): { belief: Belief; key: string; mass: number } | null {
  let mass = 0;
  for (const p of exit.values()) mass += p;
  if (!(mass > 0)) return null;
  const belief = [...exit.entries()]
    .filter(([, p]) => p > 0)
    .sort((a, b) => a[0] - b[0])
    .map(([code, p]) => [code, p / mass] as const);
  return { belief, key: belief.map(([code, p]) => `${code}:${p.toPrecision(12)}`).join(','), mass };
}

interface Candidate {
  spec: RecipeStepSpec;
  key: string;
  history: RecipeHistory;
  goal: number;
  operations: number;
  prisms: number;
  exit: Map<number, number>;
  /**
   * Upper bound on the chance (1 when safe) and lower bound on the operations
   * of any recipe that starts with the step; `prisms` is its own lower bound.
   */
  chanceBound: number;
  operationsBound: number;
}

/**
 * The best recipe from `start` in the class, by the ranking of `bound`'s
 * kind; null when the class has no admissible recipe (no safe one, for a safe
 * bound) within the step limit. Throws `RecipeSearchCapError` past the node
 * cap.
 */
export function searchRecipe(an: RecipeAnalyses, start: AbstractState, bound: RecipeBound, options: RecipeSearchOptions = {}): RecipeSearchResult | null {
  const { actx } = an;
  const usable = options.usable ?? (() => true);
  const maxSteps = options.maxSteps ?? RECIPE_MAX_STEPS;
  const cap = options.nodeCap ?? RECIPE_NODE_CAP;
  const pruning = options.bounds ?? true;
  const nearReuse = options.nearReuse ?? true;
  const reporter = options.reporter;
  const safe = bound.kind === 'safe';
  const admit = recipeClassAdmits(actx, usable);
  const effects = new Map<string, UnitFlow>();
  const memo = new Map<string, MemoEntry[]>();
  let nodes = 0;
  reporter?.stage('recipe');
  if (isAbstractGoal(actx, start)) return { specs: [], successChance: 1, operations: 0, prisms: 0, nodes };

  const effect = (spec: RecipeStepSpec, key: string, code: number): UnitFlow => {
    const k = `${key}#${code}`;
    let f = effects.get(k);
    if (f === undefined) {
      const r = propagateStep(an, spec, 0, new Map([[code, 1]]), admit);
      f = r.admissible ? r.flow : null;
      effects.set(k, f);
    }
    return f;
  };

  /** The step on the belief, its effects summed over the states; null when it is not a candidate there. */
  const combine = (spec: RecipeStepSpec, belief: Belief, h: RecipeHistory): Candidate | null => {
    const ek = effectKey(spec);
    let goal = 0;
    let operations = 0;
    let prisms = 0;
    const exit = new Map<number, number>();
    for (const [code, p] of belief) {
      const f = effect(spec, ek, code);
      if (f === null) return null;
      if (safe && (f.fail > 0 || f.keptHits.length > 0)) return null;
      goal += p * f.goal;
      operations += p * f.operations;
      prisms += p * f.prisms;
      for (const [c, q] of f.exit) exit.set(c, (exit.get(c) ?? 0) + p * q);
    }
    let chanceBound = goal;
    let operationsBound = operations;
    for (const [c, q] of exit) {
      if (bound.kind === 'safe') {
        const v = bound.operations(c);
        if (!Number.isFinite(v)) return null;
        operationsBound += q * v;
      } else {
        chanceBound += q * bound.chance(c);
        operationsBound += q;
      }
    }
    if (safe) chanceBound = 1;
    return { spec, key: stepKey(spec), history: historyAfter(actx, h, spec), goal, operations, prisms, exit, chanceBound, operationsBound };
  };

  /** No recipe that starts with `c` can rank above `best`. Ties on chance and operations are never pruned: steps and keys decide them. */
  const pruned = (c: Candidate, best: Rest): boolean => {
    if (!safe) {
      if (c.chanceBound < best.chance - OPTIMAL) return true;
      if (c.chanceBound > best.chance + OPTIMAL) return false;
    }
    if (!costEqual(c.operationsBound, best.operations)) return c.operationsBound > best.operations;
    return safe && !costEqual(c.prisms, best.prisms) && c.prisms > best.prisms;
  };

  /** The distance within which `pruned(c, best)` stays true; 0 when it is false. */
  const prunedMargin = (c: Candidate, best: Rest): number => {
    if (!pruned(c, best)) return 0;
    let m = Infinity;
    if (!safe) {
      m = sideMargin(c.chanceBound, best.chance, OPTIMAL, 0);
      if (c.chanceBound < best.chance - OPTIMAL) return m;
    }
    m = Math.min(m, costMargin(c.operationsBound, best.operations));
    if (!costEqual(c.operationsBound, best.operations)) return m;
    return Math.min(m, costMargin(c.prisms, best.prisms));
  };

  const leaf = (c: Candidate): Rest => ({ chance: c.goal, operations: c.operations, prisms: c.prisms, steps: [c.spec], keys: [c.key] });

  const compose = (c: Candidate, mass: number, sub: Rest): Rest => ({
    chance: c.goal + mass * sub.chance,
    operations: c.operations + mass * sub.operations,
    prisms: c.prisms + mass * sub.prisms,
    steps: [c.spec, ...sub.steps],
    keys: [c.key, ...sub.keys],
  });

  /**
   * The rest's steps from `i` on a belief, their figures combined exactly as
   * the search combines them (so bit for bit what the search finds for the
   * same steps there); null when they do not fit it.
   */
  const evaluate = (steps: readonly RecipeStepSpec[], i: number, belief: Belief, h: RecipeHistory): Rest | null => {
    const c = combine(steps[i] as RecipeStepSpec, belief, h);
    if (c === null) return null;
    const next = normalise(c.exit);
    const last = i === steps.length - 1;
    if (next === null) return last ? leaf(c) : null;
    if (last) return null;
    const sub = evaluate(steps, i + 1, next.belief, c.history);
    return sub === null ? null : compose(c, next.mass, sub);
  };

  const order = (a: Candidate, b: Candidate): number =>
    b.chanceBound - a.chanceBound || a.operationsBound - b.operationsBound || a.prisms - b.prisms || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

  /** The best rest from a belief and the margin it holds within (`MemoEntry`). */
  const rest = (belief: Belief, beliefKey: string, depth: number, h: RecipeHistory): { rest: Rest | null; margin: number } => {
    const key = `${beliefKey}#${historyKey(h)}`;
    const known = memo.get(key);
    // An entry searched with more steps left holds for fewer, while its rest fits in them.
    for (const e of known ?? []) {
      if (depth > e.depth || (e.rest !== null && e.rest.steps.length > depth)) continue;
      const d = beliefDistance(e.belief, belief);
      if (d === 0) return { rest: e.rest, margin: e.margin };
      if (!nearReuse || !(d + MARGIN_GUARD < e.margin)) continue;
      // A near belief: the same rest, its figures on this belief.
      const r = e.rest === null ? null : evaluate(e.rest.steps, 0, belief, h);
      if (e.rest === null || r !== null) return { rest: r, margin: e.margin - d };
    }
    nodes++;
    if (nodes > cap) throw new RecipeSearchCapError(cap);
    if (reporter !== undefined && nodes % RECIPE_REPORT_EVERY === 0) reporter.pass(nodes / RECIPE_REPORT_EVERY);

    const states = belief.map(([code]) => an.state(code));
    const candidates: Candidate[] = [];
    for (const spec of classSteps(actx, states, h, usable)) {
      const c = combine(spec, belief, h);
      if (c !== null) candidates.push(c);
    }
    candidates.sort(order);

    let best: Rest | null = null;
    let margin = Infinity;
    const explored: Rest[] = [];
    const cut: Candidate[] = [];
    for (const c of candidates) {
      if (pruning && best !== null && pruned(c, best)) {
        cut.push(c);
        continue;
      }
      const next = normalise(c.exit);
      let value: Rest;
      if (next === null) value = leaf(c);
      else {
        if (depth <= 1) continue;
        const sub = rest(next.belief, next.key, depth - 1, c.history);
        margin = Math.min(margin, sub.margin);
        if (sub.rest === null) continue;
        value = compose(c, next.mass, sub.rest);
      }
      explored.push(value);
      if (best === null || better(safe, value, best)) best = value;
    }
    if (best !== null) {
      for (const v of explored) if (v !== best) margin = Math.min(margin, better(safe, best, v) ? betterMargin(safe, best, v) : 0);
      for (const c of cut) margin = Math.min(margin, prunedMargin(c, best));
    }
    const entry: MemoEntry = { depth, belief, rest: best, margin };
    if (known === undefined) memo.set(key, [entry]);
    else known.push(entry);
    return { rest: best, margin };
  };

  const first = normalise(new Map([[an.code(start), 1]])) as { belief: Belief; key: string };
  const found = maxSteps <= 0 ? null : rest(first.belief, first.key, maxSteps, START_HISTORY).rest;
  if (found === null) return null;
  return { specs: [...found.steps], successChance: found.chance, operations: found.operations, prisms: found.prisms, nodes };
}
