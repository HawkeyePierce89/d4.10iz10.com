// Playing a printed list against the rules layer: the walk test's helper.
// The list is read through its own conditions on the concrete item, each
// action is analysed by `analyzeAction` and an outcome is drawn with a
// seeded RNG, so the walk checks the list as the player would follow it, not
// the abstract model it was compiled from. Not imported by app code.

import { analyzeAction, occultistCandidates, type Action, type Outcome, type RulesContext } from '../rules/actions.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { enchantedRow } from '../rules/state.ts';
import { isGoalMet } from '../rules/target.ts';
import type { ItemState, Target } from '../rules/types.ts';
import type { Rng } from '../test/prng.ts';
import { stateKey, toAbstract } from './abstract.ts';
import type { ExploredGraph } from './explore.ts';
import { ALL_CASES, ALL_PROBES } from './regressionCases.ts';
import { listAction } from './strategy.ts';
import { FAST_RISKY, RANDOM_SETS, randomInput, randomName } from './testExactness.ts';
import type { PolicyInput } from './testPolicy.ts';
import type { ListAction, Strategy } from './types.ts';

/** How one walk ended. */
export type WalkEnd =
  /** Every target affix is on the item. */
  | { kind: 'goal' }
  /** An outcome changed a row holding a target affix (`affix`), on list item `item`. */
  | { kind: 'lost'; item: number; affix: string }
  /** The route ends without the goal: a state from which the goal is out of reach, entered on list item `item`. */
  | { kind: 'ended'; item: number };

export interface Walk {
  end: WalkEnd;
  /** Actions taken (an Occultist enchant repeated until offered counts once). */
  steps: number;
  /** Per list item, the actions the walk took on it. */
  fired: number[];
}

/**
 * A fault the walk found: the list says nothing on a live item, names an
 * action that is not legal there, or loses something on an item it does not
 * mark risky. The test fails on it with its message.
 */
export class WalkFault extends Error {
  override name = 'WalkFault';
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

/**
 * The concrete action a list action names on the item, or a fault. An
 * Occultist action works on the locked row, or on the first of its row
 * choices (each a class) found on an unlocked row while the slot is free.
 * An enchant into a class is repeated until a member is offered, as the
 * solver models it, so the member taken is drawn among those the enchant can
 * offer, by weight.
 */
export function concreteAction(ctx: RulesContext, state: ItemState, action: ListAction, rng: Rng): Action {
  if (action.kind === 'cube') return { kind: 'cube', operation: action.operation, recipe: action.recipe, prism: action.prism };
  let row: number;
  if (action.row.kind === 'locked') {
    const locked = enchantedRow(state);
    if (locked === null) throw new WalkFault('an Occultist action on the locked row, with the slot free');
    row = locked;
  } else {
    if (enchantedRow(state) !== null) throw new WalkFault('an Occultist action on an unlocked row, with the slot taken');
    row = -1;
    for (const choice of action.row.choices) {
      row = state.rows.findIndex((r) => !r.enchanted && choice.includes(r.affix));
      if (row >= 0) break;
    }
    if (row < 0) throw new WalkFault(`an Occultist action on a row that is not on the item: ${JSON.stringify(action.row.choices)}`);
  }
  const current = state.rows[row] as ItemState['rows'][number];
  if (action.into === 'keep') return { kind: 'occultist', row, affix: current.affix };
  const into = new Set(action.into);
  const members = occultistCandidates(ctx, state, row).members.filter((m) => into.has(m.name));
  if (members.length === 0) throw new WalkFault(`the Occultist cannot offer any of ${action.into.join(', ')} on ${current.affix}`);
  const total = members.reduce((n, m) => n + m.weight, 0);
  let u = rng.next() * total;
  let pick = members[members.length - 1] as (typeof members)[number];
  for (const m of members) {
    u -= m.weight;
    if (u < 0) {
      pick = m;
      break;
    }
  }
  return { kind: 'occultist', row, affix: pick.name };
}

/** The first target affix whose row the outcome changes or removes (a reroll that returns the same affix changes it; a keep does not). */
function keptRowChanged(before: ItemState, action: Action, o: Outcome, target: Target): string | null {
  const wanted = new Set(target.affixes);
  const source = o.sourceRow === null ? undefined : before.rows[o.sourceRow];
  if (source !== undefined && wanted.has(source.affix)) {
    const keep = action.kind === 'occultist' && action.affix === source.affix;
    if (!keep) return source.affix;
  }
  for (const row of before.rows) if (wanted.has(row.affix) && !o.state.rows.some((r) => r.affix === row.affix)) return row.affix;
  return null;
}

export interface WalkInput {
  ctx: RulesContext;
  start: ItemState;
  target: Target;
  /** The full compiled list (never the truncated one). */
  strategy: Strategy;
  /** The route ends on this item without the goal: the risky plan's lost states. */
  ends?: (state: ItemState) => boolean;
  /** A walk longer than this is a fault: the list loops. */
  maxSteps: number;
}

/**
 * Play the list once from the start. At every live item the list must say
 * what to do, the action must be legal, and a loss may happen only on an
 * item the list marks risky, with the lost affix among its risk's affixes.
 */
export function walkStrategy(input: WalkInput, rng: Rng): Walk {
  const { ctx, target, strategy } = input;
  let state = input.start;
  let lastItem = -1;
  const fired = new Array<number>(strategy.items.length).fill(0);
  for (let steps = 0; ; steps++) {
    if (isGoalMet(state, target)) return { end: { kind: 'goal' }, steps, fired };
    if (input.ends?.(state) === true) {
      const it = strategy.items[lastItem];
      if (it?.risk == null) throw new WalkFault(`the route ends without the goal after item ${lastItem + 1}, which is not marked risky`);
      return { end: { kind: 'ended', item: lastItem }, steps, fired };
    }
    if (steps >= input.maxSteps) throw new WalkFault(`no end after ${input.maxSteps} steps`);
    const choice = listAction(strategy, state);
    if (choice === null || choice.kind !== 'do') throw new WalkFault(`the list says nothing on ${JSON.stringify(state.rows)}`);
    const action = concreteAction(ctx, state, choice.action, rng);
    const analysis = analyzeAction(ctx, state, target, action);
    if (analysis === null) throw new WalkFault(`item ${choice.item + 1} names an illegal action on ${JSON.stringify(state.rows)}: ${JSON.stringify(action)}`);
    const o = draw(analysis.outcomes, rng);
    lastItem = choice.item;
    fired[choice.item] = (fired[choice.item] as number) + 1;
    const lost = keptRowChanged(state, action, o, target);
    if (lost !== null) {
      const risk = strategy.items[choice.item]?.risk ?? null;
      if (risk === null) throw new WalkFault(`item ${choice.item + 1} lost ${lost} but is not marked risky`);
      if (!risk.affixes.includes(lost)) throw new WalkFault(`item ${choice.item + 1} lost ${lost}, which its risk mark does not name (${risk.affixes.join(', ')})`);
      return { end: { kind: 'lost', item: choice.item, affix: lost }, steps: steps + 1, fired };
    }
    state = o.state;
  }
}

/** The risky plan's lost states, read on the concrete item through its abstract state in `g`. */
export function lostOn(g: ExploredGraph, lost: readonly boolean[]): (state: ItemState) => boolean {
  const index = new Map(g.keys.map((k, i) => [k, i]));
  return (state) => {
    const s = index.get(stateKey(toAbstract(g.context, state)));
    if (s === undefined) throw new WalkFault(`the walk left the plan's graph: ${JSON.stringify(state.rows)}`);
    return lost[s] === true;
  };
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
  meanSteps: number;
  /** Per list item, the walks that took an action on it (against its printed `reachChance`). */
  reached: number[];
  /** Walks to the goal that did an item with a printed `count` another number of times, described (at most 5). */
  countFaults: string[];
}

/** Play the list `walks` times with one seeded RNG and tally the successes against the printed chance `chance`. */
export function tallyWalks(input: WalkInput, walks: number, rng: Rng, chance: number): WalkTally {
  let goals = 0;
  let steps = 0;
  const items = input.strategy.items;
  const reached = new Array<number>(items.length).fill(0);
  const countFaults: string[] = [];
  for (let i = 0; i < walks; i++) {
    const w = walkStrategy(input, rng);
    steps += w.steps;
    w.fired.forEach((f, k) => {
      if (f > 0) reached[k] = (reached[k] as number) + 1;
    });
    if (w.end.kind !== 'goal') continue;
    goals++;
    items.forEach((it, k) => {
      if (it.count !== null && w.fired[k] !== it.count && countFaults.length < 5) countFaults.push(`item ${k + 1}: printed ${it.count} times, done ${w.fired[k]} times`);
    });
  }
  return { walks, goals, frequency: goals / walks, standardError: Math.sqrt((chance * (1 - chance)) / walks), meanSteps: steps / walks, reached, countFaults };
}

/** An input of the list tests, with its assumptions spelled out. */
export interface SampleInput {
  name: string;
  input: PolicyInput & { assumptions: NonNullable<PolicyInput['assumptions']> };
}

/** The regression cases and probes. */
export function namedSample(): SampleInput[] {
  return [...ALL_CASES, ...ALL_PROBES].map((c) => ({ name: c.name, input: { state: c.state, target: c.target, inventory: c.inventory, assumptions: DEFAULT_ASSUMPTIONS } }));
}

/** Slots of each random set in the list tests' corpus sample: the first ones, as `randomInput` regenerates them. */
export const SAMPLE_SLOTS = 25;

/**
 * Seeded corpus inputs left out of the sample: general slot 5's π* is a
 * risky route over every prism, which takes the test helper about 17 s to
 * find (`strategySelect.test.ts` leaves it out too).
 */
const SLOW_SAMPLES = new Set(['general 5']);

/**
 * A seeded sample of the exactness corpus, both random sets: the first
 * `SAMPLE_SLOTS` slots of each (seed = seed base + slot), then the fast risky
 * samples (`FAST_RISKY`), so risky routes are well represented. Some inputs
 * have no route (done or impossible); the tests skip them.
 */
export function corpusSample(): SampleInput[] {
  const out: SampleInput[] = [];
  const seen = new Set<string>();
  const add = (setId: string, slot: number, seed: number): void => {
    const set = RANDOM_SETS.find((s) => s.id === setId);
    if (set === undefined) throw new Error(`no random set ${setId}`);
    const key = `${setId} ${slot} ${seed}`;
    if (SLOW_SAMPLES.has(`${setId} ${slot}`) || seen.has(key)) return;
    seen.add(key);
    const { state, target, inventory, assumptions } = randomInput(set, seed, slot);
    out.push({ name: randomName(set, slot, seed), input: { state, target, inventory, assumptions } });
  };
  for (const set of RANDOM_SETS) for (let slot = 0; slot < SAMPLE_SLOTS; slot++) add(set.id, slot, set.seedBase + slot);
  for (const [setId, slot, seed] of FAST_RISKY) add(setId, slot, seed);
  return out;
}
