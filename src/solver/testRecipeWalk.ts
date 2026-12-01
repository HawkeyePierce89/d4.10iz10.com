// Playing a printed recipe against the rules layer: the walk test's helper.
// The interpreter reads the full recipe (its steps in solver terms, as the
// search found them, with the recipe as the page prints it) at a cursor
// (step, phase) on the concrete item: it settles the steps whose stop
// condition holds, takes the step's action in that phase, carries it out on
// the concrete item through `toConcreteAction`, and moves the cursor on. The
// outcome is drawn with a seeded RNG from the rules layer's own analysis, so
// the walk checks the recipe as the player follows it, not the abstract model
// it was evaluated on. Every action is checked against the printed step: the
// craft (or the Occultist) it names for the phase, the rows it says it acts on
// (a starting affix by name, a rolled leftover, the locked row), its stop
// condition (the wanted affixes and their number), and its risk mark. Not
// imported by app code.

import { analyzeAction, type Action, type ActionAnalysis, type Outcome, type RulesContext } from '../rules/actions.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { isGoalMet } from '../rules/target.ts';
import type { ItemState, Target } from '../rules/types.ts';
import type { Rng } from '../test/prng.ts';
import { toAbstract, toConcreteAction, type AbstractState } from './abstract.ts';
import { nextPhase, RecipeAnalyses, STEP_DONE, stepActionKey, stepDone, type RecipeStepSpec } from './recipe.ts';
import { ALL_CASES, ALL_PROBES } from './regressionCases.ts';
import type { PrintedSpecs } from './solve.ts';
import { FAST_RISKY, RANDOM_SETS, randomInput, randomName, type Input } from './testExactness.ts';
import type { Recipe, RecipeCraft, RecipeStep } from './types.ts';

/**
 * A fault the walk found: the recipe says nothing on a live item, names an
 * action that is not legal there, does something its printed step does not
 * say, or loses a kept affix on a step it does not mark risky. The test fails
 * on it with its message.
 */
export class WalkFault extends Error {
  override name = 'WalkFault';
}

/** Where the recipe is: the step and its phase (0 on entering a step). */
export interface RecipeCursor {
  step: number;
  phase: number;
}

export const START_CURSOR: RecipeCursor = { step: 0, phase: 0 };

/** The full recipe to follow, and the rules it is followed under. */
export interface RecipeWalker {
  ctx: RulesContext;
  target: Target;
  printed: PrintedSpecs;
  /** The full recipe as printed (never a truncated one): one step per spec. */
  recipe: Recipe;
  an: RecipeAnalyses;
  /** The rules layer's analyses, by concrete state and action. */
  cache: Map<string, ActionAnalysis | null>;
}

export function recipeWalker(ctx: RulesContext, target: Target, printed: PrintedSpecs, recipe: Recipe): RecipeWalker {
  if (recipe.omittedSteps !== 0 || recipe.steps.length !== printed.specs.length) {
    throw new WalkFault(`the walk needs the full recipe: ${recipe.steps.length} printed steps (${recipe.omittedSteps} omitted) for ${printed.specs.length} specs`);
  }
  return { ctx, target, printed, recipe, an: new RecipeAnalyses(printed.actx), cache: new Map() };
}

function analysis(w: RecipeWalker, state: ItemState, action: Action): ActionAnalysis | null {
  const key = `${JSON.stringify(state.rows)}|${JSON.stringify(action)}`;
  let a = w.cache.get(key);
  if (a === undefined) {
    a = analyzeAction(w.ctx, state, w.target, action);
    w.cache.set(key, a);
  }
  return a;
}

function specAt(w: RecipeWalker, k: number): RecipeStepSpec {
  return w.printed.specs[k] as RecipeStepSpec;
}

function printedAt(w: RecipeWalker, k: number): RecipeStep {
  return w.recipe.steps[k] as RecipeStep;
}

/** The printed step's stop condition on the concrete item, by the names it prints; null for a removal, whose stop the page gives by its named rows. */
function printedDone(step: RecipeStep, state: ItemState): boolean | null {
  const want = step.want;
  if (step.kind === 'remove' || want === null) return null;
  switch (step.kind) {
    case 'change':
    case 'add':
      return state.rows.filter((r) => want.affixes.includes(r.affix)).length >= want.need;
    case 'lock':
      return state.rows.some((r) => r.enchanted && want.affixes.includes(r.affix));
    case 'enchant':
      return state.rows.some((r) => r.affix === want.affixes[0]);
  }
}

/** The step's stop condition: the solver's, checked against the printed one. */
function doneAt(w: RecipeWalker, k: number, s: AbstractState, state: ItemState): boolean {
  const done = stepDone(specAt(w, k), s);
  const shown = printedDone(printedAt(w, k), state);
  if (shown !== null && shown !== done) {
    throw new WalkFault(`step ${k + 1}: the printed stop condition says ${shown ? 'done' : 'not done'}, the recipe ${done ? 'done' : 'not done'}, on ${JSON.stringify(state.rows)}`);
  }
  return done;
}

/** The craft the printed step names for the phase; null for an Occultist step. */
function printedCraft(step: RecipeStep, phase: number): RecipeCraft | null {
  switch (step.kind) {
    case 'change':
      return phase === 0 ? step.craft : (step.repair?.craft ?? step.craft);
    case 'add':
      return phase === 1 ? (step.repair?.craft ?? null) : step.craft;
    default:
      return step.craft;
  }
}

/** The action agrees with what the printed step names for the phase. */
function checkPrinted(k: number, step: RecipeStep, phase: number, action: Action, state: ItemState): void {
  const where = `step ${k + 1} (${step.kind}, phase ${phase})`;
  const craft = printedCraft(step, phase);
  if (action.kind === 'cube') {
    if (craft === null || craft.recipe !== action.recipe || craft.prism !== action.prism || craft.operation !== action.operation) {
      throw new WalkFault(`${where}: crafts ${action.recipe} with ${action.prism ?? 'no prism'}, the printed step names ${craft === null ? 'the Occultist' : `${craft.recipe} with ${craft.prism ?? 'no prism'}`}`);
    }
    return;
  }
  if (craft !== null) throw new WalkFault(`${where}: an Occultist action, the printed step names ${craft.recipe}`);
  const want = step.want?.affixes ?? [];
  const row = state.rows[action.row];
  if (step.kind === 'lock') {
    if (row === undefined || action.affix !== row.affix || !want.includes(row.affix)) throw new WalkFault(`${where}: keeps ${row?.affix ?? '?'}, the printed step locks one of ${want.join(', ')}`);
  } else if (step.kind !== 'enchant' || want.length !== 1 || action.affix !== want[0]) {
    throw new WalkFault(`${where}: enchants into ${action.affix}, the printed step into ${want.join(', ')}`);
  }
}

/** Every row the action can change is one the printed step says it acts on: a starting affix by name, a rolled leftover, the locked row. */
function checkApplies(w: RecipeWalker, k: number, state: ItemState, a: ActionAnalysis, originals: ReadonlySet<string>): void {
  const step = printedAt(w, k);
  const wanted = new Set(w.target.affixes);
  for (const o of a.outcomes) {
    if (o.probability <= 0 || o.sourceRow === null) continue;
    const row = state.rows[o.sourceRow];
    if (row === undefined) throw new WalkFault(`step ${k + 1}: an outcome on a row that is not on the item`);
    if (row.enchanted && !step.appliesTo.locked) throw new WalkFault(`step ${k + 1} acts on the locked row ${row.affix}, which the printed step does not say`);
    if (wanted.has(row.affix)) continue;
    if (originals.has(row.affix)) {
      if (!step.appliesTo.named.includes(row.affix)) throw new WalkFault(`step ${k + 1} acts on the starting affix ${row.affix}, which the printed step does not name (${step.appliesTo.named.join(', ')})`);
    } else if (!step.appliesTo.leftover) {
      throw new WalkFault(`step ${k + 1} acts on the rolled row ${row.affix}, and the printed step names no leftover`);
    }
  }
}

/** What the recipe says on the item at a cursor. */
export type RecipeDecision =
  | { kind: 'goal' }
  /** Do `action`; `cursor` is the cursor it is taken at (the steps already done skipped). */
  | { kind: 'do'; cursor: RecipeCursor; action: Action };

/**
 * The concrete action the recipe prescribes on the item at the cursor, or the
 * goal. On entering a step (phase 0), the steps whose stop condition already
 * holds are skipped. Throws `WalkFault` where the recipe has no action: past
 * its last step, an illegal action, an ambiguous lock or enchant.
 */
export function recipeAction(w: RecipeWalker, cursor: RecipeCursor, state: ItemState): RecipeDecision {
  if (isGoalMet(state, w.target)) return { kind: 'goal' };
  const { actx } = w.printed;
  const s = toAbstract(actx, state);
  let { step } = cursor;
  if (cursor.phase === 0) while (step < w.printed.specs.length && doneAt(w, step, s, state)) step++;
  if (step >= w.printed.specs.length) throw new WalkFault(`the recipe ends without the goal on ${JSON.stringify(state.rows)}`);
  const key = stepActionKey(specAt(w, step), cursor.phase, s);
  if (key === 'illegal' || key === 'ambiguous') throw new WalkFault(`step ${step + 1}: the recipe's action is ${key} on ${JSON.stringify(state.rows)}`);
  const abstract = w.an.analysis(w.an.code(s), key);
  if (abstract === null) throw new WalkFault(`step ${step + 1}: the recipe's action ${key} is not legal on ${JSON.stringify(state.rows)}`);
  const action = toConcreteAction(actx, state, abstract.action);
  checkPrinted(step, printedAt(w, step), cursor.phase, action, state);
  return { kind: 'do', cursor: { step, phase: cursor.phase }, action };
}

/** The cursor after the action at `cursor` led to `after`, which is neither the goal nor a loss. */
export function cursorAfter(w: RecipeWalker, cursor: RecipeCursor, after: ItemState): RecipeCursor {
  const spec = specAt(w, cursor.step);
  const s = toAbstract(w.printed.actx, after);
  const phase = nextPhase(spec, cursor.phase, s);
  // An add's removeAndAdd repair moves on to the add again whatever the item holds; otherwise the step ends exactly when its stop condition holds.
  const repairs = spec.kind === 'add' && cursor.phase === 1 && spec.repair.kind === 'removeAndAdd';
  if (!repairs) {
    const shown = printedDone(printedAt(w, cursor.step), after);
    if (shown !== null && shown !== (phase === STEP_DONE)) {
      throw new WalkFault(`step ${cursor.step + 1}: the printed stop condition says ${shown ? 'done' : 'not done'} after its action, the recipe ${phase === STEP_DONE ? 'done' : 'not done'}`);
    }
  }
  return phase === STEP_DONE ? { step: cursor.step + 1, phase: 0 } : { step: cursor.step, phase };
}

/** How one walk ended. */
export type WalkEnd =
  /** Every target affix is on the item. */
  | { kind: 'goal' }
  /** An outcome changed a row holding a target affix (`affix`), on step `step`. */
  | { kind: 'lost'; step: number; affix: string };

export interface Walk {
  end: WalkEnd;
  /** Actions taken (an Occultist enchant repeated until offered counts once). */
  actions: number;
  /** Per step, the actions the walk took in it. */
  fired: number[];
}

/** Draw an outcome by its probability. */
function draw(outcomes: readonly Outcome[], rng: Rng): Outcome {
  const live = outcomes.filter((o) => o.probability > 0);
  const total = live.reduce((n, o) => n + o.probability, 0);
  let u = rng.next() * total;
  for (const o of live) {
    u -= o.probability;
    if (u < 0) return o;
  }
  const last = live[live.length - 1];
  if (last === undefined) throw new WalkFault('an action with no outcome');
  return last;
}

/** The first target affix whose row the outcome changes or removes (a reroll that returns the same affix changes it; a keep does not). */
export function keptRowChanged(before: ItemState, action: Action, o: Outcome, target: Target): string | null {
  const wanted = new Set(target.affixes);
  const source = o.sourceRow === null ? undefined : before.rows[o.sourceRow];
  if (source !== undefined && wanted.has(source.affix)) {
    const keep = action.kind === 'occultist' && action.affix === source.affix;
    if (!keep) return source.affix;
  }
  for (const row of before.rows) if (wanted.has(row.affix) && !o.state.rows.some((r) => r.affix === row.affix)) return row.affix;
  return null;
}

/** The starting affixes still on their own rows after the outcome: a row the outcome changes or removes is no longer the starting one. */
function originalsAfter(originals: ReadonlySet<string>, before: ItemState, action: Action, o: Outcome): Set<string> {
  const out = new Set(originals);
  const source = o.sourceRow === null ? undefined : before.rows[o.sourceRow];
  const keep = action.kind === 'occultist' && action.affix === source?.affix;
  if (source !== undefined && !keep) out.delete(source.affix);
  for (const a of out) if (!o.state.rows.some((r) => r.affix === a)) out.delete(a);
  return out;
}

export interface WalkOptions {
  /** A walk longer than this many actions is a fault: the recipe loops. */
  maxActions: number;
  /** Fail any action with an outcome that changes a row whose affix is in the target, drawn or not (a safe recipe). */
  safe?: boolean;
}

/**
 * Play the recipe once from the start. At every live item the recipe must
 * say what to do, the action must be legal and agree with its printed step,
 * and a loss may happen only on a step the recipe marks risky, with the lost
 * affix among its risk's affixes.
 */
export function walkRecipe(w: RecipeWalker, start: ItemState, rng: Rng, options: WalkOptions): Walk {
  let state = start;
  let cursor = START_CURSOR;
  let originals = new Set(start.rows.map((r) => r.affix));
  const fired = new Array<number>(w.recipe.steps.length).fill(0);
  for (let actions = 0; ; actions++) {
    const decision = recipeAction(w, cursor, state);
    if (decision.kind === 'goal') return { end: { kind: 'goal' }, actions, fired };
    if (actions >= options.maxActions) throw new WalkFault(`no end after ${options.maxActions} actions`);
    const k = decision.cursor.step;
    const a = analysis(w, state, decision.action);
    if (a === null) throw new WalkFault(`step ${k + 1} names an illegal action on ${JSON.stringify(state.rows)}: ${JSON.stringify(decision.action)}`);
    checkApplies(w, k, state, a, originals);
    if (options.safe === true) {
      for (const o of a.outcomes) {
        const hit = o.probability > 0 ? keptRowChanged(state, decision.action, o, w.target) : null;
        if (hit !== null) throw new WalkFault(`step ${k + 1} of a safe recipe can change ${hit}: ${JSON.stringify(decision.action)} on ${JSON.stringify(state.rows)}`);
      }
    }
    const o = draw(a.outcomes, rng);
    fired[k] = (fired[k] as number) + 1;
    const lost = keptRowChanged(state, decision.action, o, w.target);
    if (lost !== null) {
      const risk = printedAt(w, k).risk;
      if (risk === null) throw new WalkFault(`step ${k + 1} lost ${lost} but is not marked risky`);
      if (!risk.affixes.includes(lost)) throw new WalkFault(`step ${k + 1} lost ${lost}, which its risk mark does not name (${risk.affixes.join(', ')})`);
      return { end: { kind: 'lost', step: k, affix: lost }, actions: actions + 1, fired };
    }
    originals = originalsAfter(originals, state, decision.action, o);
    state = o.state;
    if (!isGoalMet(state, w.target)) cursor = cursorAfter(w, decision.cursor, state);
  }
}

/** What many walks measured. */
export interface WalkTally {
  walks: number;
  goals: number;
  /** Successes over walks. */
  frequency: number;
  /** Standard error of the frequency at the printed chance `p`: sqrt(p(1 − p)/walks). */
  standardError: number;
  /** Mean actions per walk. */
  meanActions: number;
  /** Per step, the walks that took an action in it (against its printed `reachChance`). */
  reached: number[];
  /** Walks to the goal that did a step with a printed `count` another number of times, described (at most 5). */
  countFaults: string[];
}

/** Play the recipe `walks` times with one seeded RNG and tally the successes against the printed chance `chance`. */
export function tallyWalks(w: RecipeWalker, start: ItemState, walks: number, rng: Rng, chance: number, options: WalkOptions): WalkTally {
  let goals = 0;
  let actions = 0;
  const steps = w.recipe.steps;
  const reached = new Array<number>(steps.length).fill(0);
  const countFaults: string[] = [];
  for (let i = 0; i < walks; i++) {
    const walk = walkRecipe(w, start, rng, options);
    actions += walk.actions;
    walk.fired.forEach((f, k) => {
      if (f > 0) reached[k] = (reached[k] as number) + 1;
    });
    if (walk.end.kind !== 'goal') continue;
    goals++;
    steps.forEach((s, k) => {
      const f = walk.fired[k] as number;
      if (s.count !== null && f > 0 && f !== s.count && countFaults.length < 5) countFaults.push(`step ${k + 1}: printed ${s.count} times, done ${f} times`);
    });
  }
  return { walks, goals, frequency: goals / walks, standardError: Math.sqrt((chance * (1 - chance)) / walks), meanActions: actions / walks, reached, countFaults };
}

/** An input of the walk tests. */
export interface SampleInput {
  name: string;
  input: Pick<Input, 'state' | 'target' | 'inventory' | 'assumptions'> & { cap: number | null };
}

/** The regression cases and probes. */
export function namedSample(): SampleInput[] {
  return [...ALL_CASES, ...ALL_PROBES].map((c) => ({ name: c.name, input: { state: c.state, target: c.target, inventory: c.inventory, assumptions: DEFAULT_ASSUMPTIONS, cap: null } }));
}

/** Slots of each random set in the walk tests' corpus sample: the first ones, as `randomInput` regenerates them. */
export const SAMPLE_SLOTS = 25;

/**
 * A seeded sample of the exactness corpus, both random sets: the first
 * `SAMPLE_SLOTS` slots of each (seed = seed base + slot), then the fast risky
 * samples (`FAST_RISKY`), so risky recipes are well represented. Some inputs
 * have no recipe (done or impossible) or pass the state cap; the tests skip
 * them.
 */
export function corpusSample(): SampleInput[] {
  const out: SampleInput[] = [];
  const seen = new Set<string>();
  const add = (setId: string, slot: number, seed: number): void => {
    const set = RANDOM_SETS.find((s) => s.id === setId);
    if (set === undefined) throw new Error(`no random set ${setId}`);
    const key = `${setId} ${slot} ${seed}`;
    if (seen.has(key)) return;
    seen.add(key);
    const { state, target, inventory, assumptions, cap } = randomInput(set, seed, slot);
    out.push({ name: randomName(set, slot, seed), input: { state, target, inventory, assumptions, cap } });
  };
  for (const set of RANDOM_SETS) for (let slot = 0; slot < SAMPLE_SLOTS; slot++) add(set.id, slot, set.seedBase + slot);
  for (const [setId, slot, seed] of FAST_RISKY) add(setId, slot, seed);
  return out;
}
