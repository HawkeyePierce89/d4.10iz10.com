// The printed route: a stationary policy over the abstract states, written
// as a numbered decision list (`Strategy`, types.ts).
//
// The list is read as a decision list: at any item state, do the first item
// that is not done, and within it the first case whose condition holds.
// Conditions come from a closed vocabulary the player can check on the item
// (counts of named affixes on the unlocked rows or on the item, the locked
// row, the free slot, a free row), and every affix set in them is a union of
// whole token classes, so a condition has the same value on a concrete item
// and on its abstract state.
//
// `compileStrategy` turns any stationary policy into a list that induces
// exactly that policy at every non-goal state it reaches. Each action of the
// policy belongs to a rule (its operation and prism, or the Occultist with
// what it keeps or enchants into), and a rule's item is done while the rule's
// natural condition, which comes from the operation semantics and the prism
// filters in the data, does not hold:
//
// - Remove Affix + p, Chaotic Reroll + p: an unwanted unlocked row matches p;
// - Add Affix + p: the item has a free row and misses a wanted affix of p's pool;
// - Focused Reroll + p: an unwanted unlocked row matches p, and a wanted affix
//   of p's pool is missing;
// - Occultist, keep: the slot is free and one of the rule's affixes is on an
//   unlocked row;
// - Occultist, enchant into U: U is missing, and the slot is free with one of
//   the rule's rows unlocked, or the locked row is unwanted.
//
// A rule that works on a row a prism matches can also carry its guard, from
// the same semantics: no wanted affix is on an unlocked row the prism
// matches, so the action cannot hit a kept row (the strip, say, stops once a
// wanted affix is on the item). A safe action's rule is tried guarded first.
// An Add or reroll item also carries its progress, "at least k of W" on the
// item, so successive items on one "any of" group are told apart.
//
// The states the policy reaches are walked breadth-first, outcomes by
// decreasing probability. Where the list does not say the policy's action
// yet, the compiler extends an Occultist rule's choices, appends an item,
// or inserts one before the item that answers wrongly, whichever keeps every
// state already walked right. If none does, an exception case is added: a
// conjunction of present/absent literals (the unwanted affixes a prism
// matches, single classes, the slot, the free row) that separates the state
// greedily, ending at the state's exact rows if nothing shorter separates it.
// Afterwards progress conditions that change nothing are dropped, unused
// items removed, and a repair (a reroll or removal first used after the add
// it repairs) folded into the add that follows it. The list is then checked
// once more, through the plain interpreter, at every state the policy
// reaches; a mismatch is a solver fault and throws.
//
// The per-item figures come from the policy's occupation measure, so they
// are exact for the policy: the items' operations sum to its expected
// operations and their loss chances to one minus its success chance.
//
// `selectStrategy` chooses the route to print: π*, or a candidate within the
// player's priorities that a shorter list states (see its section below).

import type { RecipeData } from '../data/schema.ts';
import { MAX_ROWS, type ItemState } from '../rules/types.ts';
import { actionKey, type AbstractContext, type AbstractState } from './abstract.ts';
import { ConvergenceError, policyOccupation, policyUse, SELF_LOOP_ONLY, type SafePlan } from './cost.ts';
import type { ExploredGraph } from './explore.ts';
import { FAIL, type MdpAction } from './mdp.ts';
import type { ProgressReporter } from './progress.ts';
import { OPTIMAL, riskyPolicyUse, type RiskyPlan } from './risky.ts';
import { policyReachable, policyReachesGoalSurely } from './winning.ts';
import type { ListAction, ListCase, ListCondition, ListGroup, ListItem, ListRisk, ListRows, Strategy } from './types.ts';

/** Most top-level items the page prints. */
export const MAX_LIST_ITEMS = 40;
/** Most printed lines: a top-level item is one line, each exception case one more. */
export const MAX_LIST_LINES = 80;

const TOLERANCE = 1e-10;
const MAX_SWEEPS = 200_000;

// --- The interpreter ----------------------------------------------------------

/** What a condition reads of an item: its rows. `ItemState` is one. */
export interface ListItemLike {
  readonly rows: readonly { readonly affix: string; readonly enchanted: boolean }[];
}

/**
 * The item a list sees on an abstract state: one row per abstract row, each
 * holding the first member of its token, the locked row first. Every affix
 * set of a condition is a union of whole tokens, so a condition has the same
 * value here as on any concrete item of the state.
 */
export function abstractItem(actx: AbstractContext, s: AbstractState): ListItemLike {
  const name = (t: number): string => actx.tokens[t]?.members[0] ?? '';
  const rows: { affix: string; enchanted: boolean }[] = [];
  if (s.enchanted !== null) rows.push({ affix: name(s.enchanted), enchanted: true });
  for (const t of s.live) rows.push({ affix: name(t), enchanted: false });
  return { rows };
}

const affixSets = new WeakMap<readonly string[], ReadonlySet<string>>();

function affixSet(affixes: readonly string[]): ReadonlySet<string> {
  let set = affixSets.get(affixes);
  if (set === undefined) {
    set = new Set(affixes);
    affixSets.set(affixes, set);
  }
  return set;
}

export function evalCondition(c: ListCondition, item: ListItemLike): boolean {
  switch (c.kind) {
    case 'count': {
      const set = affixSet(c.affixes);
      let n = 0;
      for (const r of item.rows) if ((c.rows === 'item' || !r.enchanted) && set.has(r.affix)) n++;
      return n >= c.min && (c.max === null || n <= c.max);
    }
    case 'locked': {
      const set = affixSet(c.affixes);
      return item.rows.some((r) => r.enchanted && set.has(r.affix));
    }
    case 'slotFree':
      return !item.rows.some((r) => r.enchanted);
    case 'notFull':
      return item.rows.length < MAX_ROWS;
    case 'all':
      return c.of.every((x) => evalCondition(x, item));
    case 'any':
      return c.of.some((x) => evalCondition(x, item));
    case 'not':
      return !evalCondition(c.of, item);
  }
}

/** Every affix of `goal` is on the item. */
export function isListGoal(goal: readonly string[], item: ListItemLike): boolean {
  return goal.every((a) => item.rows.some((r) => r.affix === a));
}

export type ListChoice = { kind: 'none' } | { kind: 'do'; item: number; case: number; action: ListAction };

/** What the interpreter reads of a list. */
export interface ListLike {
  goal: readonly string[];
  items: readonly { done: ListCondition; cases: readonly Pick<ListCase, 'when' | 'action'>[] }[];
}

/**
 * What the list says to do on the item: the first item that is not done,
 * and in it the first case that holds. Null at the goal; `none` when no item
 * applies (or the applying item has no case that holds).
 */
export function listAction(strategy: ListLike, item: ListItemLike): ListChoice | null {
  if (isListGoal(strategy.goal, item)) return null;
  for (let i = 0; i < strategy.items.length; i++) {
    const it = strategy.items[i] as ListLike['items'][number];
    if (evalCondition(it.done, item)) continue;
    for (let k = 0; k < it.cases.length; k++) {
      const c = it.cases[k] as Pick<ListCase, 'when' | 'action'>;
      if (c.when === null || evalCondition(c.when, item)) return { kind: 'do', item: i, case: k, action: c.action };
    }
    return { kind: 'none' };
  }
  return { kind: 'none' };
}

/**
 * The abstract action (`actionKey`) a list action names on an abstract
 * state, or null when it names none there (an Occultist row that is not on
 * the item). Whether the action is legal there is the caller's question.
 */
export function resolveAbstractAction(actx: AbstractContext, s: AbstractState, action: ListAction): string | null {
  if (action.kind === 'cube') return `c:${action.recipe}`;
  const into = action.into === 'keep' ? 'keep' : actx.tokenOf.get(action.into[0] ?? '');
  if (into === undefined) return null;
  if (action.row.kind === 'locked') return s.enchanted === null ? null : `o:e${s.enchanted}:${into}`;
  if (s.enchanted !== null) return null;
  for (const choice of action.row.choices) {
    const t = actx.tokenOf.get(choice[0] ?? '');
    if (t !== undefined && s.live.includes(t)) return `o:l${t}:${into}`;
  }
  return null;
}

// --- Size ----------------------------------------------------------------------

/** Printed lines of an item: one, plus one per exception case (the generic sub-list). */
export function itemLines(item: Pick<ListItem, 'cases'>): number {
  return 1 + item.cases.filter((c) => c.exception).length;
}

export function strategyLines(strategy: Pick<Strategy, 'items'>): number {
  return strategy.items.reduce((n, it) => n + itemLines(it), 0);
}

/**
 * The list's shape as plain strings, one per item: its actions (with their
 * prisms and Occultist rows), the affixes it acts on (and those the page names) and its aims. Figures
 * and conditions are left out, so two solves print the same steps exactly
 * when their shapes are equal. The dependence check compares it.
 */
export function strategyShape(strategy: Pick<Strategy, 'items'>): string[] {
  return strategy.items.map((it) =>
    JSON.stringify({
      actions: it.cases.map((c) => c.action),
      appliesTo: it.appliesTo,
      shownAffixes: it.shownAffixes,
      aims: it.cases.map((c) => c.aim),
    }),
  );
}

/** The two arrays hold the same elements in the same order. */
export function sameArray<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * The list as the page prints it: at most `MAX_LIST_ITEMS` top-level items
 * and `MAX_LIST_LINES` lines. Whole items are kept in order, cut before the
 * first item that would break either cap. The shown part always reaches the
 * item `start` (the item the list is planned from) needs, so it is right
 * there: when the items up to that one do not fit whole, each of them keeps
 * its first exception cases up to the room left (one line for each item still
 * to come), and the case `start` chooses is always among its item's. A first
 * item longer than the line cap is cut the same way when `start` needs none.
 * The dropped cases can make a shown item wrong elsewhere, which
 * `omittedCases` reports. The omission counts add what was left out to the
 * counts the list already had, so nothing is cut silently.
 */
export function truncateStrategy(strategy: Strategy, start: ListItemLike | null = null): Strategy {
  const total = strategyLines(strategy);
  const choice = start === null ? null : listAction(strategy, start);
  // The item the start needs and its case; past the item cap it cannot be shown.
  const need = choice?.kind === 'do' && choice.item < MAX_LIST_ITEMS ? choice : null;
  const target = need === null ? -1 : need.item;
  // Lines the needed item takes at least: its own, and its chosen exception case.
  const needLines = need === null ? 0 : 1 + Number((strategy.items[need.item] as ListItem).cases[need.case]?.exception === true);
  const kept: ListItem[] = [];
  let lines = 0;
  let cutCases = 0;
  strategy.items.forEach((it, i) => {
    if (kept.length < i) return;
    const n = itemLines(it);
    // The lines kept free for the items after this one up to the needed one.
    const reserve = i < target ? target - i - 1 + needLines : 0;
    if (kept.length < MAX_LIST_ITEMS && lines + n + reserve <= MAX_LIST_LINES) {
      kept.push(it);
      lines += n;
      return;
    }
    if (i > target && kept.length > 0) return;
    const cases = cutItemCases(it, MAX_LIST_LINES - lines - reserve - 1, need !== null && i === target ? need.case : -1);
    const m = itemLines({ cases });
    kept.push({ ...it, cases });
    lines += m;
    cutCases += n - m;
  });
  if (kept.length === strategy.items.length && lines === total) return strategy;
  return {
    ...strategy,
    items: kept,
    omittedItems: strategy.omittedItems + strategy.items.length - kept.length,
    omittedLines: strategy.omittedLines + total - lines,
    omittedCases: strategy.omittedCases + cutCases,
  };
}

/**
 * The cases a cut item keeps: its non-exception cases and its first
 * exception cases up to `room`, with case `chosen` (-1 for none) kept in
 * place of the last of those when it would be cut.
 */
function cutItemCases(item: ListItem, room: number, chosen: number): ListCase[] {
  const exceptions: number[] = [];
  item.cases.forEach((c, k) => {
    if (c.exception) exceptions.push(k);
  });
  const keep = new Set(exceptions.slice(0, room));
  if (chosen >= 0 && item.cases[chosen]?.exception === true && !keep.has(chosen)) {
    keep.delete(exceptions[room - 1] as number);
    keep.add(chosen);
  }
  return item.cases.filter((c, k) => !c.exception || keep.has(k));
}

// --- Compiling a policy ----------------------------------------------------------

/** An abstract state as the compiler's conditions read it. */
interface View {
  /** Rows per token on the unlocked rows. */
  unlocked: Int32Array;
  /** Token of the locked row; -1 when the slot is free. */
  enchanted: number;
  rows: number;
}

/** A condition with its plain form and its test on a view. */
interface Pred {
  plain: ListCondition;
  test: (v: View) => boolean;
}

type Rule = { kind: 'cube'; recipe: RecipeData } | { kind: 'occultist'; locked: boolean; into: number | 'keep' };

/** An action as the compiler resolves it: a rule, and the row tokens an Occultist rule on unlocked rows chooses from, in order. */
interface Act {
  rule: Rule;
  choices: readonly number[];
}

interface ExceptionCase {
  when: Pred;
  act: Act;
}

/** An item under construction. */
interface Draft {
  rule: Rule;
  choices: number[];
  /** The rule's natural condition carries its guard (`Vocabulary.natural`). */
  guarded: boolean;
  /** Done once at least `k` of `tokens` are on the item. */
  progress: { tokens: readonly number[]; k: number } | null;
  /** Conditions under which the item applies besides its rule, each with an exception case of the same condition. */
  extras: Pred[];
  /** Exception cases, before the rule's own case. */
  exceptions: ExceptionCase[];
  /** Walk index of the first state the item served. */
  firstUse: number;
  applies: Pred;
}

/** A finished item: its cases with their resolution, before the figures. */
interface Built {
  applies: Pred;
  /** A draft of the item carries its guard. */
  guarded: boolean;
  cases: { when: Pred | null; act: Act; exception: boolean }[];
}

const ALWAYS: Pred = { plain: { kind: 'all', of: [] }, test: () => true };
const NEVER: Pred = { plain: { kind: 'any', of: [] }, test: () => false };

function allOf(preds: readonly Pred[]): Pred {
  const parts = preds.filter((p) => p !== ALWAYS);
  if (parts.includes(NEVER)) return NEVER;
  if (parts.length === 0) return ALWAYS;
  if (parts.length === 1) return parts[0] as Pred;
  return { plain: { kind: 'all', of: parts.map((p) => p.plain) }, test: (v) => parts.every((p) => p.test(v)) };
}

function anyOf(preds: readonly Pred[]): Pred {
  const parts = preds.filter((p) => p !== NEVER);
  if (parts.includes(ALWAYS)) return ALWAYS;
  if (parts.length === 0) return NEVER;
  if (parts.length === 1) return parts[0] as Pred;
  return { plain: { kind: 'any', of: parts.map((p) => p.plain) }, test: (v) => parts.some((p) => p.test(v)) };
}

/** The negation of a plain condition, pushed into counts and combinators where that stays in the vocabulary. */
export function negateCondition(c: ListCondition): ListCondition {
  switch (c.kind) {
    case 'count':
      if (c.max === null && c.min >= 1) return { ...c, min: 0, max: c.min - 1 };
      if (c.min === 0 && c.max !== null) return { ...c, min: c.max + 1, max: null };
      return { kind: 'not', of: c };
    case 'all':
      return { kind: 'any', of: c.of.map(negateCondition) };
    case 'any':
      return { kind: 'all', of: c.of.map(negateCondition) };
    case 'not':
      return c.of;
    default:
      return { kind: 'not', of: c };
  }
}

function ruleKey(rule: Rule): string {
  return rule.kind === 'cube' ? `c:${rule.recipe.id}` : `o:${rule.locked ? 'e' : 'l'}:${rule.into}`;
}

/** The condition vocabulary of one context, with the starting item's names. */
class Vocabulary {
  readonly actx: AbstractContext;
  /** Target tokens, in target order. */
  readonly wanted: readonly number[];
  private readonly startNames: ReadonlyMap<number, readonly string[]>;
  /** Tokens on the starting item, in its row order. */
  private readonly startOrder: readonly number[];

  constructor(actx: AbstractContext, concreteStart: ItemState) {
    this.actx = actx;
    this.wanted = actx.goalTokens.filter((t, i) => t >= 0 && actx.goalTokens.indexOf(t) === i);
    const names = new Map<number, string[]>();
    const order: number[] = [];
    for (const row of concreteStart.rows) {
      const t = actx.tokenOf.get(row.affix);
      if (t === undefined) continue;
      let list = names.get(t);
      if (list === undefined) {
        list = [];
        names.set(t, list);
        order.push(t);
      }
      if (!list.includes(row.affix)) list.push(row.affix);
    }
    this.startNames = names;
    this.startOrder = order;
  }

  kept(t: number): boolean {
    return this.actx.tokens[t]?.kept === true;
  }

  members(t: number): readonly string[] {
    return this.actx.tokens[t]?.members ?? [];
  }

  /** Unwanted tokens a prism matches (every unwanted token for null). */
  junkOf(prism: string | null): number[] {
    return this.actx.tokens.filter((t) => !t.kept && (prism === null || t.prisms.has(prism))).map((t) => t.id);
  }

  /** Wanted tokens in a prism's pool (every wanted token for null). */
  wantedOf(prism: string | null): number[] {
    return this.wanted.filter((t) => prism === null || this.actx.tokens[t]?.prisms.has(prism) === true);
  }

  /**
   * Names of tokens: the starting item's own names for its tokens, members for the rest; starting tokens first.
   * A starting token in `widened` also gets the rest of its class, after the starting names: a later roll can
   * have replaced its row with another member.
   */
  names(tokens: Iterable<number>, widened: ReadonlySet<number> = new Set()): string[] {
    const set = new Set(tokens);
    const out: string[] = [];
    for (const t of this.startOrder) {
      if (!set.has(t)) continue;
      out.push(...(this.startNames.get(t) ?? []));
      if (widened.has(t)) out.push(...this.members(t));
    }
    for (const t of [...set].sort((a, b) => a - b)) if (!this.startNames.has(t)) out.push(...this.members(t));
    return [...new Set(out)];
  }

  private named(tokens: readonly number[]): string[] {
    const set = new Set(tokens);
    const out: string[] = [];
    for (const t of this.startOrder) if (set.has(t)) out.push(...(this.startNames.get(t) ?? []));
    return out;
  }

  private affixes(tokens: readonly number[]): string[] {
    return tokens.flatMap((t) => this.members(t)).sort();
  }

  count(tokens: readonly number[], rows: ListRows, min: number, max: number | null, group: ListGroup, prism: string | null = null): Pred {
    const ts = [...new Set(tokens)].sort((a, b) => a - b);
    const named = group === 'wanted' ? this.affixes(ts) : this.named(ts);
    const plain: ListCondition = { kind: 'count', affixes: this.affixes(ts), rows, min, max, group, prism, named };
    const test = (v: View): boolean => {
      let n = 0;
      for (const t of ts) {
        n += v.unlocked[t] as number;
        if (rows === 'item' && v.enchanted === t) n++;
      }
      return n >= min && (max === null || n <= max);
    };
    return { plain, test };
  }

  locked(tokens: readonly number[]): Pred {
    const ts = [...new Set(tokens)].sort((a, b) => a - b);
    const set = new Set(ts);
    return { plain: { kind: 'locked', affixes: this.affixes(ts), named: this.named(ts) }, test: (v) => set.has(v.enchanted) };
  }

  readonly slotFree: Pred = { plain: { kind: 'slotFree' }, test: (v) => v.enchanted < 0 };
  readonly notFull: Pred = { plain: { kind: 'notFull' }, test: (v) => v.rows < MAX_ROWS };

  not(p: Pred): Pred {
    if (p === ALWAYS) return NEVER;
    if (p === NEVER) return ALWAYS;
    return { plain: negateCondition(p.plain), test: (v) => !p.test(v) };
  }

  /** A wanted set is missing one of its affixes on the item; never for an empty set. */
  private missing(tokens: readonly number[], prism: string | null): Pred {
    return tokens.length === 0 ? NEVER : this.count(tokens, 'item', 0, tokens.length - 1, 'wanted', prism);
  }

  /**
   * The rule's natural condition (see the header). A rule with progress
   * reads "fewer than k of W on the item" in place of "a wanted affix of W
   * is missing", which it implies. A guarded rule that works on a row the
   * prism matches also needs no wanted affix on such a row, so it cannot
   * hit a kept row.
   */
  natural(rule: Rule, choices: readonly number[], guarded = false, progress: Draft['progress'] = null): Pred {
    if (rule.kind === 'cube') {
      const p = rule.recipe.prism;
      const junk = (): Pred => {
        const ts = this.junkOf(p);
        const present = ts.length === 0 ? NEVER : this.count(ts, 'unlocked', 1, null, 'unwanted', p);
        return guarded ? allOf([present, this.guard(p)]) : present;
      };
      const missing = (): Pred =>
        progress === null ? this.missing(this.wantedOf(p), p) : this.count(progress.tokens, 'item', 0, progress.k - 1, 'wanted', p);
      switch (rule.recipe.operation) {
        case 'removeAffix':
          return junk();
        case 'chaoticReroll':
          return progress === null ? junk() : allOf([junk(), this.count(progress.tokens, 'item', 0, progress.k - 1, 'wanted')]);
        case 'addAffix':
          return allOf([this.notFull, missing()]);
        case 'focusedReroll':
          return allOf([junk(), missing()]);
      }
    }
    if (rule.locked) {
      if (rule.into === 'keep') return NEVER;
      return allOf([this.locked(this.junkOf(null)), this.count([rule.into], 'item', 0, 0, 'wanted')]);
    }
    const row = choices.length === 0 ? NEVER : this.count(choices, 'unlocked', 1, null, choices.every((t) => this.kept(t)) ? 'wanted' : 'specific');
    if (rule.into === 'keep') return allOf([this.slotFree, row]);
    return allOf([this.slotFree, this.count([rule.into], 'item', 0, 0, 'wanted'), row]);
  }

  /** No wanted affix on an unlocked row the prism matches (every wanted affix for null); always for none. */
  guard(prism: string | null): Pred {
    const ts = this.wantedOf(prism);
    return ts.length === 0 ? ALWAYS : this.count(ts, 'unlocked', 0, 0, 'wanted', prism);
  }

  /** The rule works on a row the prism matches, and a wanted affix can be on such a row. */
  guardable(rule: Rule): boolean {
    return rule.kind === 'cube' && rule.recipe.operation !== 'addAffix' && this.wantedOf(rule.recipe.prism).length > 0;
  }

  /** The wanted tokens an Add or reroll rule aims at, for its progress; empty for the other rules. */
  progressTokens(rule: Rule): number[] {
    if (rule.kind !== 'cube') return [];
    switch (rule.recipe.operation) {
      case 'addAffix':
      case 'focusedReroll':
        return this.wantedOf(rule.recipe.prism);
      case 'chaoticReroll':
        return [...this.wanted];
      case 'removeAffix':
        return [];
    }
  }

  /**
   * Literals true on the view, for separating it: per prism (and for every
   * unwanted affix), an unwanted affix it matches present or absent on the
   * unlocked rows; per token, unwanted ones first, present or absent there;
   * then the slot; then the free row.
   */
  literals(v: View): Pred[] {
    const out: Pred[] = [];
    for (const prism of [null, ...[...this.actx.prisms].sort()]) {
      const ts = this.junkOf(prism);
      if (ts.length < 2) continue;
      let n = 0;
      for (const t of ts) n += v.unlocked[t] as number;
      out.push(n > 0 ? this.count(ts, 'unlocked', 1, null, 'unwanted', prism) : this.count(ts, 'unlocked', 0, 0, 'unwanted', prism));
    }
    const tokens = [...this.actx.tokens].sort((a, b) => Number(a.kept) - Number(b.kept) || a.id - b.id);
    for (const t of tokens) {
      const n = v.unlocked[t.id] as number;
      out.push(n > 0 ? this.count([t.id], 'unlocked', 1, null, 'specific') : this.count([t.id], 'unlocked', 0, 0, 'specific'));
    }
    out.push(v.enchanted < 0 ? this.slotFree : this.locked([v.enchanted]));
    out.push(v.rows < MAX_ROWS ? this.notFull : this.not(this.notFull));
    return out;
  }

  /** The view's exact rows: the count of every token on the unlocked rows, and the slot. */
  exact(v: View): Pred {
    const parts: Pred[] = [];
    const absent: number[] = [];
    this.actx.tokens.forEach((t) => {
      const n = v.unlocked[t.id] as number;
      if (n > 0) parts.push(this.count([t.id], 'unlocked', n, n, 'specific'));
      else absent.push(t.id);
    });
    if (absent.length > 0) parts.push(this.count(absent, 'unlocked', 0, 0, 'specific'));
    parts.push(v.enchanted < 0 ? this.slotFree : this.locked([v.enchanted]));
    return allOf(parts);
  }
}

/** The token of the row an Occultist rule takes on view `v`, from `choices` in order; -1 when it names none there. */
function actRow(locked: boolean, choices: readonly number[], v: View): number {
  if (locked) return v.enchanted;
  if (v.enchanted >= 0) return -1;
  for (const t of choices) if ((v.unlocked[t] as number) > 0) return t;
  return -1;
}

function resolveAct(act: Act, v: View): string | null {
  const { rule } = act;
  if (rule.kind === 'cube') return `c:${rule.recipe.id}`;
  const row = actRow(rule.locked, act.choices, v);
  if (row < 0) return null;
  return `o:${rule.locked ? 'e' : 'l'}${row}:${rule.into}`;
}

function plainAction(vocab: Vocabulary, act: Act): ListAction {
  const { rule } = act;
  if (rule.kind === 'cube') return { kind: 'cube', recipe: rule.recipe.id, operation: rule.recipe.operation, prism: rule.recipe.prism };
  const into = rule.into === 'keep' ? 'keep' : vocab.members(rule.into);
  if (rule.locked) return { kind: 'occultist', row: { kind: 'locked' }, into };
  return { kind: 'occultist', row: { kind: 'unlocked', choices: act.choices.map((t) => vocab.members(t)) }, into };
}

/** The policy's chosen action at a state of the graph. */
function chosen(g: ExploredGraph, policy: readonly number[], s: number): { mdp: MdpAction; key: string; rule: Rule; token: number | null } | null {
  if (g.goal[s] === true) return null;
  const k = policy[s] ?? -1;
  const a = g.analyses[s]?.[k];
  const m = g.actions[s]?.[k];
  if (a === undefined || m === undefined) return null;
  const action = a.action;
  if (action.kind === 'cube') return { mdp: m, key: actionKey(action), rule: { kind: 'cube', recipe: action.recipe }, token: null };
  return { mdp: m, key: actionKey(action), rule: { kind: 'occultist', locked: action.row.enchanted, into: action.into }, token: action.row.enchanted ? null : action.row.token };
}

function viewOf(actx: AbstractContext, s: AbstractState): View {
  const unlocked = new Int32Array(actx.tokens.length);
  for (const t of s.live) unlocked[t] = (unlocked[t] as number) + 1;
  return { unlocked, enchanted: s.enchanted ?? -1, rows: s.live.length + (s.enchanted === null ? 0 : 1) };
}

/** Tokens a rule's roll can put on the item: its pool's for an Add or a reroll, the chosen one for an enchant. */
function rollTokens(actx: AbstractContext, rule: Rule): number[] {
  if (rule.kind === 'occultist') return rule.into === 'keep' ? [] : [rule.into];
  const { operation, prism } = rule.recipe;
  if (operation === 'removeAffix') return [];
  const pool = operation === 'chaoticReroll' ? null : prism;
  return actx.tokens.filter((t) => pool === null || t.prisms.has(pool)).map((t) => t.id);
}

/**
 * Per walked state, the tokens some roll on a route from the start to it
 * can have put on the item. A row of such a token may hold another member
 * of the class than the starting item's affix.
 */
function rolledIn(g: ExploredGraph, policy: readonly number[], walk: readonly number[]): Map<number, Set<number>> {
  const sets = new Map<number, Set<number>>(walk.map((s) => [s, new Set<number>()]));
  const pending = [...walk];
  const queued = new Set(walk);
  while (pending.length > 0) {
    const s = pending.pop() as number;
    queued.delete(s);
    const c = chosen(g, policy, s);
    if (c === null) continue;
    const carry = [...(sets.get(s) as Set<number>), ...rollTokens(g.context, c.rule)];
    for (const o of c.mdp.outcomes) {
      if (o.to === FAIL || !(o.probability > 0)) continue;
      const to = sets.get(o.to);
      if (to === undefined) continue;
      const size = to.size;
      for (const t of carry) to.add(t);
      if (to.size > size && !queued.has(o.to)) {
        queued.add(o.to);
        pending.push(o.to);
      }
    }
  }
  return sets;
}

/**
 * The states a policy reaches from `start`, breadth-first, the outcomes of
 * each action by decreasing probability (ties by state index).
 */
export function policyWalk(g: ExploredGraph, policy: readonly number[], start: number): number[] {
  const order = [start];
  const seen = new Set([start]);
  for (let i = 0; i < order.length; i++) {
    const s = order[i] as number;
    const c = chosen(g, policy, s);
    if (c === null) continue;
    const outs = c.mdp.outcomes.filter((o) => o.to !== FAIL && o.probability > 0).sort((a, b) => b.probability - a.probability || a.to - b.to);
    for (const o of outs) {
      if (seen.has(o.to)) continue;
      seen.add(o.to);
      order.push(o.to);
    }
  }
  return order;
}

/**
 * The list that induces `policy` (an action index per state of `g`; -1 or
 * no action where the route ends) at every non-goal state it reaches from
 * `start`, untruncated. `concreteStart` is the item `start` stands for; its
 * affixes name the unwanted rows the item starts with.
 */
export function compileStrategy(g: ExploredGraph, policy: readonly number[], start: number, concreteStart: ItemState): Strategy {
  const actx = g.context;
  const vocab = new Vocabulary(actx, concreteStart);
  const walk = policyWalk(g, policy, start);
  const dec = walk.filter((s) => chosen(g, policy, s) !== null);
  const views = dec.map((s) => viewOf(actx, g.states[s] as AbstractState));
  const want = dec.map((s) => (chosen(g, policy, s) as { key: string }).key);

  const drafts: Draft[] = [];
  const refresh = (d: Draft): void => {
    d.applies = anyOf([vocab.natural(d.rule, d.choices, d.guarded, d.progress), ...d.extras]);
  };
  const newDraft = (rule: Rule, token: number | null, v: View, firstUse: number, guarded: boolean): Draft => {
    const tokens = vocab.progressTokens(rule);
    let progress: Draft['progress'] = null;
    if (tokens.length > 0) {
      let have = 0;
      for (const t of tokens) have += (v.unlocked[t] as number) + (v.enchanted === t ? 1 : 0);
      progress = { tokens, k: have + 1 };
    }
    const d: Draft = { rule, choices: token === null ? [] : [token], guarded, progress, extras: [], exceptions: [], firstUse, applies: NEVER };
    refresh(d);
    return d;
  };

  /** The item and key the drafts give on a view, scanning from item `from`. */
  const pick = (v: View, from = 0): { item: number; key: string | null } => {
    for (let i = from; i < drafts.length; i++) {
      const d = drafts[i] as Draft;
      if (!d.applies.test(v)) continue;
      for (const e of d.exceptions) if (e.when.test(v)) return { item: i, key: resolveAct(e.act, v) };
      return { item: i, key: resolveAct({ rule: d.rule, choices: d.choices }, v) };
    }
    return { item: -1, key: null };
  };

  const pickItem = new Int32Array(dec.length).fill(-1);
  /**
   * Whether the drafts, changed from item `from` on, still answer every
   * walked state up to `upto` (inclusive) right; commits the new picks when
   * they do. Only states answered by item `from` or later (or by none) can
   * change, so a change meant to fix state `upto` (`fixes`) cannot when an
   * earlier item answers it.
   */
  const holds = (from: number, upto: number, fixes = true): boolean => {
    if (fixes && (pickItem[upto] as number) >= 0 && (pickItem[upto] as number) < from) return false;
    const updates: [number, number][] = [];
    for (let j = 0; j <= upto; j++) {
      const p = pickItem[j] as number;
      if (p >= 0 && p < from) continue;
      const r = pick(views[j] as View, from);
      if (r.key !== want[j]) return false;
      updates.push([j, r.item]);
    }
    for (const [j, item] of updates) pickItem[j] = item;
    return true;
  };

  /**
   * A condition true on view `v` and false on every view of `bad`: greedy
   * literals, each excluding the most bad views left and, among those, keeping
   * the most `good` views (where the case would be right), so the condition
   * covers what it can; else the exact rows.
   */
  const separate = (v: View, bad: readonly View[], good: readonly View[]): Pred => {
    const literals = vocab.literals(v);
    const chosenLits: Pred[] = [];
    let rest = bad;
    let kept = good;
    while (rest.length > 0) {
      let best = -1;
      let bestOut = 0;
      let bestKept = -1;
      literals.forEach((l, i) => {
        if (chosenLits.includes(l)) return;
        let out = 0;
        for (const b of rest) if (!l.test(b)) out++;
        if (out === 0 || out < bestOut) return;
        let keep = 0;
        for (const k of kept) if (l.test(k)) keep++;
        if (out > bestOut || keep > bestKept) {
          bestOut = out;
          bestKept = keep;
          best = i;
        }
      });
      if (best < 0) return vocab.exact(v);
      const lit = literals[best] as Pred;
      chosenLits.push(lit);
      rest = rest.filter((b) => lit.test(b));
      kept = kept.filter((k) => lit.test(k));
    }
    return allOf(chosenLits);
  };

  for (let j = 0; j < dec.length; j++) {
    const v = views[j] as View;
    const s = dec[j] as number;
    const c = chosen(g, policy, s) as NonNullable<ReturnType<typeof chosen>>;
    const cur = pick(v);
    pickItem[j] = cur.item;
    if (cur.key === want[j]) continue;
    const key = ruleKey(c.rule);

    // An Occultist rule on unlocked rows takes the row as a further choice.
    if (c.token !== null) {
      let done = false;
      for (let i = 0; i < drafts.length && !done; i++) {
        const d = drafts[i] as Draft;
        if (ruleKey(d.rule) !== key || d.choices.includes(c.token)) continue;
        d.choices.push(c.token);
        refresh(d);
        if (holds(i, j)) done = true;
        else {
          d.choices.pop();
          refresh(d);
        }
      }
      if (done) continue;
    }

    // A new item at the end, then before the item that answers wrongly; a
    // safe action's rule guarded first.
    const variants = (vocab.guardable(c.rule) && c.mdp.safe ? [true, false] : [false]).map((guarded) => newDraft(c.rule, c.token, v, j, guarded));
    let placed = false;
    for (const d of variants) {
      drafts.push(d);
      if ((placed = holds(drafts.length - 1, j))) break;
      drafts.pop();
    }
    for (const d of variants) {
      if (placed || cur.item < 0) break;
      drafts.splice(cur.item, 0, d);
      if ((placed = holds(cur.item, j))) break;
      drafts.splice(cur.item, 1);
    }
    if (placed) continue;
    const fresh = variants[variants.length - 1] as Draft;

    // An exception: on the answering item, or on a new item at the end. Its
    // condition is false on every walked state it would answer wrongly, so
    // no walked state changes but this one. A state not walked yet is kept
    // out when the item applies there at all (an over-estimate of the
    // states the case would answer, which only narrows the condition).
    const act: Act = { rule: c.rule, choices: c.token === null ? [] : [c.token] };
    const at = cur.item >= 0 ? cur.item : drafts.length;
    const bad: View[] = [];
    const good: View[] = [];
    const target = drafts[at];
    for (let t = 0; t < dec.length; t++) {
      if (t === j) continue;
      const tv = views[t] as View;
      const reached = t < j ? pickItem[t] === at : target === undefined || target.applies.test(tv);
      if (!reached) continue;
      if (resolveAct(act, tv) !== want[t]) bad.push(tv);
      else good.push(tv);
    }
    const when = separate(v, bad, good);
    if (target !== undefined) {
      target.exceptions.unshift({ when, act });
    } else {
      fresh.extras.push(when);
      fresh.exceptions.unshift({ when, act });
      refresh(fresh);
      drafts.push(fresh);
    }
    if (pick(v).key !== want[j]) throw new Error(`the list cannot state the policy at state ${g.keys[s] ?? s}`);
    pickItem[j] = at;
  }

  // Progress that changes nothing goes, then the items no state uses.
  const last = dec.length - 1;
  for (let i = 0; i < drafts.length && last >= 0; i++) {
    const d = drafts[i] as Draft;
    if (d.progress === null) continue;
    const progress = d.progress;
    d.progress = null;
    refresh(d);
    if (!holds(i, last, false)) {
      d.progress = progress;
      refresh(d);
    }
  }
  const used = new Set(pickItem);
  const kept = drafts.filter((_, i) => used.has(i));

  // A repair first used after the add that follows it folds into that add.
  const built: Built[] = [];
  for (let i = 0; i < kept.length; i++) {
    const d = kept[i] as Draft;
    const next = kept[i + 1];
    const own = { when: null, act: { rule: d.rule, choices: d.choices }, exception: false };
    const cases = [...d.exceptions.map((e) => ({ when: e.when, act: e.act, exception: true })), own];
    if (
      next !== undefined &&
      d.rule.kind === 'cube' &&
      d.rule.recipe.operation !== 'addAffix' &&
      d.exceptions.length === 0 &&
      next.rule.kind === 'cube' &&
      next.rule.recipe.operation === 'addAffix' &&
      next.rule.recipe.prism === d.rule.recipe.prism &&
      d.firstUse > next.firstUse
    ) {
      built.push({
        applies: anyOf([d.applies, next.applies]),
        guarded: d.guarded || next.guarded,
        cases: [
          { when: d.applies, act: own.act, exception: false },
          ...next.exceptions.map((e) => ({ when: e.when, act: e.act, exception: true })),
          { when: null, act: { rule: next.rule, choices: next.choices }, exception: false },
        ],
      });
      i++;
      continue;
    }
    built.push({ applies: d.applies, guarded: d.guarded, cases });
  }

  const goal = actx.goalTokens.filter((t) => t >= 0).map((t) => vocab.members(t)[0] ?? '');
  const items = built.map((b) => ({
    done: vocab.not(b.applies).plain,
    cases: b.cases.map((c) => ({ when: c.when === null ? null : c.when.plain, action: plainAction(vocab, c.act), aim: [] as string[], exception: c.exception })),
  }));

  // The check, through the plain interpreter: the list induces the policy at
  // every state it reaches.
  const firing: { item: number; case: number }[] = [];
  dec.forEach((s, j) => {
    const state = g.states[s] as AbstractState;
    const r = listAction({ goal, items }, abstractItem(actx, state));
    if (r === null || r.kind === 'none' || resolveAbstractAction(actx, state, r.action) !== want[j]) {
      throw new Error(`the compiled list does not induce the policy at state ${g.keys[s] ?? s}`);
    }
    firing.push({ item: r.item, case: r.case });
  });

  const figures = itemFigures(g, policy, start, dec, firing, items.length);

  // Aims and the affixes each item acts on, from the states it serves.
  const aims = items.map((it) => it.cases.map(() => new Set<number>()));
  // The tokens each item acts on, and those of them it acts on where a roll can have brought in another member of the class.
  const rolled = rolledIn(g, policy, walk);
  const acts = items.map(() => new Set<number>());
  const actsRolled = items.map(() => new Set<number>());
  const hits = items.map(() => new Set<number>());
  dec.forEach((s, j) => {
    const f = firing[j] as { item: number; case: number };
    const v = views[j] as View;
    const c = (built[f.item] as Built).cases[f.case] as Built['cases'][number];
    const aim = (aims[f.item] as Set<number>[])[f.case] as Set<number>;
    const may = rolled.get(s);
    const on = (t: number): void => {
      (acts[f.item] as Set<number>).add(t);
      if (may?.has(t) === true) (actsRolled[f.item] as Set<number>).add(t);
    };
    const missing = (t: number): boolean => (v.unlocked[t] as number) === 0 && v.enchanted !== t;
    const { rule } = c.act;
    if (rule.kind === 'cube') {
      const op = rule.recipe.operation;
      for (const t of vocab.progressTokens(rule)) if (missing(t)) aim.add(t);
      if (op === 'addAffix') for (const t of aim) on(t);
      else for (const t of vocab.junkOf(rule.recipe.prism)) if ((v.unlocked[t] as number) > 0) on(t);
    } else {
      if (rule.into !== 'keep') aim.add(rule.into);
      const row = actRow(rule.locked, c.act.choices, v);
      if (row >= 0) on(row);
    }
    const loss = (figures.loss[s] ?? 0) > 0;
    if (loss) for (const h of g.analyses[s]?.[policy[s] ?? -1]?.keptHits ?? []) (hits[f.item] as Set<number>).add(h.row.token);
  });

  const list: ListItem[] = items.map((it, i) => {
    const lossChance = figures.itemLoss[i] ?? 0;
    const risk: ListRisk | null = lossChance > 0 ? { affixes: vocab.names(hits[i] as Set<number>), lossChance } : null;
    const cases: ListCase[] = it.cases.map((c, k) => ({ ...c, aim: vocab.names((aims[i] as Set<number>[])[k] as Set<number>) }));
    return {
      done: it.done,
      cases,
      appliesTo: vocab.names(acts[i] as Set<number>),
      shownAffixes: vocab.names(acts[i] as Set<number>, actsRolled[i] as Set<number>),
      count: figures.count[i] ?? null,
      expectedOperations: figures.operations[i] ?? 0,
      reachChance: figures.reach[i] ?? 0,
      risk,
      exception: cases.some((c) => c.exception),
      guarded: (built[i] as Built).guarded,
    };
  });
  return { goal, items: list, plain: list.every((it) => !it.exception), omittedItems: 0, omittedLines: 0, omittedCases: 0 };
}

// --- Figures ---------------------------------------------------------------------

interface Figures {
  /** Per graph state, the chance its action ends the route without the goal (FAIL, or a state with no action). */
  loss: Float64Array;
  /** Per item. */
  operations: number[];
  itemLoss: number[];
  reach: number[];
  count: (number | null)[];
}

function itemFigures(g: ExploredGraph, policy: readonly number[], start: number, dec: readonly number[], firing: readonly { item: number }[], itemCount: number): Figures {
  const n = g.goal.length;
  const actionAt = (s: number): MdpAction | undefined => (g.goal[s] === true ? undefined : g.actions[s]?.[policy[s] ?? -1]);
  const decision = new Uint8Array(n);
  for (const s of dec) decision[s] = 1;
  const x = policyOccupation(g, policy, start);
  const loss = new Float64Array(n);
  for (const s of dec) {
    let l = 0;
    for (const o of (actionAt(s) as MdpAction).outcomes) if (o.to === FAIL || (decision[o.to] !== 1 && g.goal[o.to] !== true)) l += o.probability;
    loss[s] = l;
  }
  const itemOf = new Int32Array(n).fill(-1);
  dec.forEach((s, j) => {
    itemOf[s] = (firing[j] as { item: number }).item;
  });
  const operations = new Array<number>(itemCount).fill(0);
  const itemLoss = new Array<number>(itemCount).fill(0);
  for (const s of dec) {
    const i = itemOf[s] as number;
    const visits = x[s] as number;
    operations[i] = (operations[i] as number) + visits * (actionAt(s) as MdpAction).operations;
    itemLoss[i] = (itemLoss[i] as number) + visits * (loss[s] as number);
  }
  const reach = Array.from({ length: itemCount }, (_, i) => hitChance(g, actionAt, dec, itemOf, i, start));
  const count = itemCounts(g, actionAt, dec, itemOf, itemCount, start);
  return { loss, operations, itemLoss, reach, count };
}

/** The chance the route from `start` reaches a state served by item `item`. */
function hitChance(g: ExploredGraph, actionAt: (s: number) => MdpAction | undefined, dec: readonly number[], itemOf: Int32Array, item: number, start: number): number {
  const h = new Float64Array(g.goal.length);
  const rest: number[] = [];
  for (const s of dec) {
    if (itemOf[s] === item) h[s] = 1;
    else rest.push(s);
  }
  rest.reverse();
  for (let sweep = 0; sweep < MAX_SWEEPS; sweep++) {
    let converged = true;
    for (const s of rest) {
      let self = 0;
      let v = 0;
      for (const o of (actionAt(s) as MdpAction).outcomes) {
        if (o.to === FAIL) continue;
        if (o.to === s) self += o.probability;
        else v += o.probability * (h[o.to] as number);
      }
      v = self >= SELF_LOOP_ONLY ? 0 : v / (1 - self);
      if (Math.abs(v - (h[s] as number)) > TOLERANCE * Math.max(1, v)) converged = false;
      h[s] = v;
    }
    if (converged) return h[start] as number;
  }
  throw new Error('the reach chance did not converge');
}

/**
 * Per item, how many times it is done on every route from `start` to the
 * goal, or null when that varies (or the item can repeat in a loop). Routes
 * that end without the goal are left out.
 */
function itemCounts(g: ExploredGraph, actionAt: (s: number) => MdpAction | undefined, dec: readonly number[], itemOf: Int32Array, itemCount: number, start: number): (number | null)[] {
  const n = g.goal.length;
  // Live states: the goal, and the states that reach it under the policy.
  const preds: number[][] = Array.from({ length: n }, () => []);
  const succ = new Map<number, number[]>();
  for (const s of dec) {
    const out: number[] = [];
    for (const o of (actionAt(s) as MdpAction).outcomes) if (o.to !== FAIL && o.probability > 0 && !out.includes(o.to)) out.push(o.to);
    succ.set(s, out);
    for (const t of out) (preds[t] as number[]).push(s);
  }
  const live = new Uint8Array(n);
  const stack: number[] = [];
  const visit = (s: number): void => {
    if (live[s] === 1) return;
    live[s] = 1;
    stack.push(s);
  };
  for (const s of new Set([start, ...dec, ...[...succ.values()].flat()])) if (g.goal[s] === true) visit(s);
  for (let s = stack.pop(); s !== undefined; s = stack.pop()) for (const p of preds[s] ?? []) visit(p);
  if (live[start] !== 1) return new Array<number | null>(itemCount).fill(null);
  const edges = (s: number): number[] => (succ.get(s) ?? []).filter((t) => live[t] === 1);

  // Strongly connected components of the live states (Tarjan, iterative); the
  // components come out in reverse topological order.
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const comp = new Int32Array(n).fill(-1);
  const comps: number[][] = [];
  const tstack: number[] = [];
  let counter = 0;
  const nodes = [start];
  for (const root of nodes) {
    if (index[root] !== -1) continue;
    const work: { s: number; next: number }[] = [{ s: root, next: 0 }];
    index[root] = low[root] = counter++;
    tstack.push(root);
    onStack[root] = 1;
    while (work.length > 0) {
      const top = work[work.length - 1] as { s: number; next: number };
      const out = edges(top.s);
      if (top.next < out.length) {
        const t = out[top.next++] as number;
        if (index[t] === -1) {
          index[t] = low[t] = counter++;
          tstack.push(t);
          onStack[t] = 1;
          work.push({ s: t, next: 0 });
        } else if (onStack[t] === 1) low[top.s] = Math.min(low[top.s] as number, index[t] as number);
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent !== undefined) low[parent.s] = Math.min(low[parent.s] as number, low[top.s] as number);
      if (low[top.s] === index[top.s]) {
        const members: number[] = [];
        for (;;) {
          const m = tstack.pop() as number;
          onStack[m] = 0;
          comp[m] = comps.length;
          members.push(m);
          if (m === top.s) break;
        }
        comps.push(members);
      }
    }
  }

  return Array.from({ length: itemCount }, (_, item) => {
    const lo = new Array<number>(comps.length).fill(0);
    const hi = new Array<number>(comps.length).fill(0);
    for (let c = 0; c < comps.length; c++) {
      const members = comps[c] as number[];
      let here = 0;
      for (const s of members) {
        if (itemOf[s] !== item) continue;
        if (members.length > 1 || (succ.get(s) ?? []).includes(s)) return null;
        here++;
      }
      let min = Infinity;
      let max = -Infinity;
      for (const s of members) {
        if (g.goal[s] === true) {
          min = Math.min(min, 0);
          max = Math.max(max, 0);
        }
        for (const t of edges(s)) {
          const ct = comp[t] as number;
          if (ct === c) continue;
          min = Math.min(min, lo[ct] as number);
          max = Math.max(max, hi[ct] as number);
        }
      }
      lo[c] = here + min;
      hi[c] = here + max;
    }
    const c = comp[start] as number;
    return lo[c] === hi[c] && (hi[c] as number) >= 1 ? (hi[c] as number) : null;
  });
}

// --- Choosing the printed route ----------------------------------------------------
//
// π* is the unrestricted optimum. The selection spends the freedom the
// player's priorities leave on simplicity: among the candidates that are
// admissible (as safe as π* and at most `margin` dearer in expected
// operations, or as likely to succeed and at most `margin` dearer), it prints
// the one whose list has the fewest exception cases, then the fewest items,
// operations and prisms. π* is always admissible.
//
// The candidates, in a fixed order, until the budget of evaluations is spent:
// π*; the rule-order policies of R0 (π*'s rules by first use) and R1 (the same
// rules by operation, prisms in π*'s first-use order); π* with its ties broken
// by R0; then local moves on the best rule order so far (insert an unused rule
// ahead of the first state where the order leaves the admissible actions, drop
// a rule, swap two neighbours), restarting from every improvement. A
// candidate whose policy is the same as one evaluated already costs nothing.
//
// Every candidate lives in π*'s graph: it holds every action the solve may
// take (the safe graph for a safe verdict, the graph with the prisms at hand
// for a risky one), so a policy over it needs no exploration of its own.

/** Candidate evaluations one selection may spend, π* included. */
export const STRATEGY_SEARCH_BUDGET = 48;
/** How much more than π*'s expected operations a statable route may cost. */
export const STATABLE_COST_MARGIN = 0.1;

/** The plan π* comes from: the safe plan or the risky plan on the selection's graph. */
export type SelectionPlan = { kind: 'safe'; plan: SafePlan } | { kind: 'risky'; plan: RiskyPlan };

/** π* of a selection plan: an action index per state of its graph (for a risky plan, of its cost MDP); -1 where the route ends. */
export function planPolicy(plan: SelectionPlan): readonly number[] {
  return plan.kind === 'safe' ? plan.plan.ssp.policy : plan.plan.policy;
}

export interface SelectionInput {
  g: ExploredGraph;
  /** π* comes from it (`planPolicy`). */
  plan: SelectionPlan;
  /** The item `g.start` stands for. */
  concreteStart: ItemState;
}

export interface SelectionOptions {
  /** Candidate evaluations to spend, at least 1 (π*); `STRATEGY_SEARCH_BUDGET` by default. */
  budget?: number;
  /** `STATABLE_COST_MARGIN` by default. */
  margin?: number;
  reporter?: ProgressReporter;
}

/** Where the printed route comes from. */
export type CandidateOrigin = 'optimal' | 'rules' | 'ties';

export interface StrategySelection {
  origin: CandidateOrigin;
  /** The printed route's policy, over the same states as π*. */
  policy: readonly number[];
  /** Its full compiled list. */
  strategy: Strategy;
  /** The list as the page prints it (`truncateStrategy`). */
  truncated: Strategy;
  /** Candidates evaluated, π* included; never above the budget. */
  evaluations: number;
  /** The route's own figures from the start. */
  operations: number;
  prisms: number;
  successChance: number;
  materials: Record<string, number>;
}

/** A rule of the context's vocabulary: an action with its natural condition. */
interface VocabRule {
  act: Act;
  natural: Pred;
  /** Sort class of R1: removal, add, focused, chaotic, Occultist. */
  op: number;
  prism: string | null;
}

const OPERATION_ORDER = { removeAffix: 0, addAffix: 1, focusedReroll: 2, chaoticReroll: 3 } as const;
const OCCULTIST_ORDER = 4;

interface RouteFigures {
  operations: number;
  prisms: number;
  successChance: number;
  materials: Record<string, number>;
}

/** A rule order tried, with the policy it induces and the states it reaches, breadth-first. */
interface OrderTrial {
  order: number[];
  walk: number[];
  policy: number[];
  /** Null when the policy is not admissible (or repeats one evaluated before). */
  candidate: Candidate | null;
}

interface Candidate {
  origin: CandidateOrigin;
  policy: number[];
  figures: RouteFigures;
  strategy: Strategy;
  exceptions: number;
}

/**
 * The printed route of a solve (see the section's header): the admissible
 * candidate whose list is simplest, within `options.budget` evaluations.
 * Deterministic: the result depends only on the input and the budget, never
 * on time, and a progress reporter only watches.
 */
export function selectStrategy(input: SelectionInput, options: SelectionOptions = {}): StrategySelection {
  const { g, plan, concreteStart } = input;
  const budget = Math.max(1, Math.floor(options.budget ?? STRATEGY_SEARCH_BUDGET));
  const margin = options.margin ?? STATABLE_COST_MARGIN;
  const reporter = options.reporter;
  const actx = g.context;
  const vocab = new Vocabulary(actx, concreteStart);
  const start = g.start;
  const n = g.goal.length;
  const length = plan.kind === 'risky' ? plan.plan.costMdp.goal.length : n;
  const star = planPolicy(plan);
  const optimal = Array.from({ length }, (_, s) => star[s] ?? -1);
  reporter?.stage('strategy');

  // --- Per-state helpers, built lazily.
  const viewCache = new Map<number, View>();
  const view = (s: number): View => {
    let v = viewCache.get(s);
    if (v === undefined) {
      v = viewOf(actx, g.states[s] as AbstractState);
      viewCache.set(s, v);
    }
    return v;
  };
  const keyCache = new Map<number, Map<string, number>>();
  const keyIndex = (s: number): Map<string, number> => {
    let m = keyCache.get(s);
    if (m === undefined) {
      m = new Map();
      (g.analyses[s] ?? []).forEach((a, k) => (m as Map<string, number>).set(actionKey(a.action), k));
      keyCache.set(s, m);
    }
    return m;
  };
  const ends = (s: number): boolean => g.goal[s] === true || (plan.kind === 'risky' && plan.plan.lost[s] === true);
  /** The actions a candidate should take at a state: the safe plan's allowed ones, or the probability-optimal ones. */
  const admissibleActs = (s: number): readonly number[] => (plan.kind === 'safe' ? plan.plan.allowed[s] : plan.plan.optimal[s]) ?? [];

  // --- The vocabulary, ordered by π*'s first use.
  const walk = policyWalk(g, optimal, start).filter((s) => !ends(s) && (optimal[s] ?? -1) >= 0);
  const used = new Map<string, number[]>();
  for (const s of walk) {
    const c = chosen(g, optimal, s);
    if (c === null || c.token === null) continue;
    const key = ruleKey(c.rule);
    const list = used.get(key) ?? [];
    if (!list.includes(c.token)) list.push(c.token);
    used.set(key, list);
  }
  const ordered = (rule: Rule, group: readonly number[]): number[] => {
    const first = used.get(ruleKey(rule)) ?? [];
    return [...first, ...group.filter((t) => !first.includes(t))];
  };
  const rules: VocabRule[] = [];
  const addRule = (rule: Rule, choices: readonly number[], guarded: boolean): void => {
    const natural = vocab.natural(rule, choices, guarded);
    if (natural === NEVER) return;
    const op = rule.kind === 'cube' ? OPERATION_ORDER[rule.recipe.operation] : OCCULTIST_ORDER;
    rules.push({ act: { rule, choices }, natural, op, prism: rule.kind === 'cube' ? rule.recipe.prism : null });
  };
  for (const recipe of actx.recipes) {
    const rule: Rule = { kind: 'cube', recipe };
    if (vocab.guardable(rule)) addRule(rule, [], true);
    addRule(rule, [], false);
  }
  const keep: Rule = { kind: 'occultist', locked: false, into: 'keep' };
  addRule(keep, ordered(keep, vocab.wanted), false);
  for (const u of vocab.wanted) {
    const unlocked: Rule = { kind: 'occultist', locked: false, into: u };
    addRule(unlocked, ordered(unlocked, vocab.junkOf(null)), false);
    addRule({ kind: 'occultist', locked: true, into: u }, [], false);
  }

  /** The vocabulary rule an action of π* at a state belongs to: a cube rule guarded where its guarded condition holds. */
  const ruleOf = (s: number): number => {
    const c = chosen(g, optimal, s);
    if (c === null) return -1;
    const key = ruleKey(c.rule);
    const v = view(s);
    let fallback = -1;
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i] as VocabRule;
      if (ruleKey(r.act.rule) !== key || resolveAct(r.act, v) !== c.key) continue;
      if (r.natural.test(v)) return i;
      if (fallback < 0) fallback = i;
    }
    return fallback;
  };
  const r0: number[] = [];
  for (const s of walk) {
    const i = ruleOf(s);
    if (i >= 0 && !r0.includes(i)) r0.push(i);
  }
  const prismOrder: (string | null)[] = [];
  for (const i of r0) {
    const p = (rules[i] as VocabRule).prism;
    if ((rules[i] as VocabRule).op !== OCCULTIST_ORDER && !prismOrder.includes(p)) prismOrder.push(p);
  }
  const r1 = [...r0].sort((a, b) => {
    const x = rules[a] as VocabRule;
    const y = rules[b] as VocabRule;
    return x.op - y.op || prismOrder.indexOf(x.prism) - prismOrder.indexOf(y.prism) || r0.indexOf(a) - r0.indexOf(b);
  });

  // --- Candidate policies.
  /** The policy that takes, at each state it reaches, the first rule of `order` that holds and is legal (or, with `among`, among those actions). */
  const orderPolicy = (order: readonly number[], among?: (s: number) => readonly number[] | null): { policy: number[]; walk: number[] } => {
    const policy = new Array<number>(length).fill(-1);
    const seen = new Uint8Array(n);
    const states = [start];
    seen[start] = 1;
    for (let i = 0; i < states.length; i++) {
      const s = states[i] as number;
      if (ends(s)) continue;
      const v = view(s);
      const keys = keyIndex(s);
      const pool = among?.(s) ?? null;
      let k = -1;
      for (const ri of order) {
        const r = rules[ri] as VocabRule;
        if (!r.natural.test(v)) continue;
        const key = resolveAct(r.act, v);
        const at = key === null ? undefined : keys.get(key);
        if (at === undefined || (pool !== null && !pool.includes(at))) continue;
        k = at;
        break;
      }
      if (k < 0 && pool !== null) k = pool.includes(optimal[s] ?? -1) ? (optimal[s] as number) : (pool[0] ?? -1);
      policy[s] = k;
      if (k < 0) continue;
      for (const o of g.actions[s]?.[k]?.outcomes ?? []) {
        if (o.to === FAIL || o.probability <= 0 || seen[o.to] === 1) continue;
        seen[o.to] = 1;
        states.push(o.to);
      }
    }
    return { policy, walk: states };
  };

  /** π*'s values, for the ties: expected operations per state under the plan. */
  const values = plan.plan.ssp.operations;
  const costActions = (s: number): readonly MdpAction[] => (plan.kind === 'safe' ? g.actions[s] : plan.plan.costMdp.actions[s]) ?? [];
  /** The admissible actions within the margin of the state's optimal value. */
  const ties = (s: number): readonly number[] => {
    const best = values[s] ?? Infinity;
    const limit = (1 + margin) * best * (1 + RELATIVE_TIE) + RELATIVE_TIE;
    return admissibleActs(s).filter((k) => {
      const a = costActions(s)[k];
      if (a === undefined) return false;
      let q = a.operations;
      for (const o of a.outcomes) if (o.to !== FAIL && o.probability > 0) q += o.probability * (values[o.to] ?? Infinity);
      return q <= limit;
    });
  };

  // --- Evaluation.
  const forcedStrip = (s: number): boolean => {
    if (plan.kind !== 'safe') return false;
    const allowed = plan.plan.allowed[s] ?? [];
    return allowed.length > 0 && allowed.every((k) => g.actions[s]?.[k]?.strip === true);
  };
  const figuresOf = (policy: readonly number[]): RouteFigures | null => {
    try {
      if (plan.kind === 'risky') {
        const r = riskyPolicyUse(plan.plan, policy, start);
        return Number.isFinite(r.operations) ? r : null;
      }
      for (const s of policyReachable(g, policy, start)) {
        if (g.goal[s] === true) continue;
        const a = g.actions[s]?.[policy[s] ?? -1];
        if (a === undefined || !a.safe || (forcedStrip(s) && !a.strip)) return null;
      }
      if (!policyReachesGoalSurely(g, policy, start)) return null;
      const use = policyUse(g, policy, start).at(start);
      return Number.isFinite(use.operations) ? { ...use, successChance: 1, materials: { ...use.materials } } : null;
    } catch (error) {
      if (error instanceof ConvergenceError) return null;
      throw error;
    }
  };

  let evaluations = 0;
  const signatures = new Set<string>();
  const signature = (policy: readonly number[]): string =>
    policyReachable(g, policy, start)
      .map((s) => `${s}:${policy[s] ?? -1}`)
      .join(',');
  const compiled = (origin: CandidateOrigin, policy: number[], figures: RouteFigures): Candidate => {
    const strategy = compileStrategy(g, policy, start, concreteStart);
    const exceptions = strategy.items.reduce((m, it) => m + it.cases.filter((c) => c.exception).length, 0);
    return { origin, policy, figures, strategy, exceptions };
  };

  const optimalFigures = figuresOf(optimal);
  if (optimalFigures === null) throw new Error('the optimal policy is not a route');
  evaluations++;
  signatures.add(signature(optimal));
  reporter?.pass(evaluations);
  let best = compiled('optimal', optimal, optimalFigures);

  const limit = (1 + margin) * optimalFigures.operations * (1 + RELATIVE_TIE);
  const floor = optimalFigures.successChance - OPTIMAL * Math.max(1, optimalFigures.successChance);
  const admissible = (f: RouteFigures): boolean => f.operations <= limit && (plan.kind === 'safe' || f.successChance >= floor);
  const close = (x: number, y: number): boolean => Math.abs(x - y) <= RELATIVE_TIE * Math.max(1, Math.abs(x), Math.abs(y));
  /** Negative when `a` is printed before `b`. */
  const compare = (a: Candidate, b: Candidate): number =>
    a.exceptions - b.exceptions ||
    a.strategy.items.length - b.strategy.items.length ||
    (close(a.figures.operations, b.figures.operations) ? 0 : a.figures.operations - b.figures.operations) ||
    (close(a.figures.prisms, b.figures.prisms) ? 0 : a.figures.prisms - b.figures.prisms);

  /** Evaluates a candidate: null when the budget is spent; else the compiled candidate, or 'no' when it repeats a policy evaluated before or is not admissible. */
  const evaluate = (origin: CandidateOrigin, policy: number[]): Candidate | 'no' | null => {
    if (evaluations >= budget) return null;
    const sig = signature(policy);
    if (signatures.has(sig)) return 'no';
    signatures.add(sig);
    evaluations++;
    const figures = figuresOf(policy);
    reporter?.pass(evaluations);
    if (figures === null || !admissible(figures)) return 'no';
    const c = compiled(origin, policy, figures);
    if (compare(c, best) < 0) best = c;
    return c;
  };

  // R0, R1, then π* with its ties broken by R0.
  /** Evaluates a rule order: null when the budget is spent. */
  const tryOrder = (order: number[]): OrderTrial | null => {
    if (evaluations >= budget) return null;
    const p = orderPolicy(order);
    const r = evaluate('rules', p.policy);
    if (r === null) return null;
    return { order, walk: p.walk, policy: p.policy, candidate: r === 'no' ? null : r };
  };
  const better = (t: OrderTrial, than: OrderTrial): boolean => t.candidate !== null && (than.candidate === null || compare(t.candidate, than.candidate) < 0);
  let current = tryOrder(r0);
  let open = current !== null;
  if (current !== null && !sameArray(r0, r1)) {
    const t = tryOrder(r1);
    if (t === null) open = false;
    else if (better(t, current)) current = t;
  }
  if (open) open = evaluate('ties', orderPolicy(r0, (s) => ties(s)).policy) !== null;

  // Local moves on the best rule order, restarting from every improvement.
  while (open && current !== null) {
    let next: OrderTrial | null = null;
    for (const order of moves(current, rules.length)) {
      const t = tryOrder(order);
      if (t === null) {
        open = false;
        break;
      }
      if (better(t, current)) {
        next = t;
        break;
      }
    }
    if (next === null) break;
    current = next;
  }

  /** Orders one move away from `cur`: insertions ahead of its first failing state, drops, swaps of neighbours. */
  function moves(cur: OrderTrial, ruleCount: number): number[][] {
    const out: number[][] = [];
    const order = cur.order;
    const failing = cur.walk.find((s) => !ends(s) && !admissibleActs(s).includes(cur.policy[s] ?? -1));
    if (failing !== undefined) {
      const v = view(failing);
      const keys = keyIndex(failing);
      const acts = admissibleActs(failing);
      const fired = order.findIndex((ri) => {
        const r = rules[ri] as VocabRule;
        const key = r.natural.test(v) ? resolveAct(r.act, v) : null;
        return key !== null && keys.get(key) === cur.policy[failing];
      });
      const at = fired < 0 ? order.length : fired;
      for (let ri = 0; ri < ruleCount; ri++) {
        if (order.includes(ri)) continue;
        const r = rules[ri] as VocabRule;
        if (!r.natural.test(v)) continue;
        const key = resolveAct(r.act, v);
        const k = key === null ? undefined : keys.get(key);
        if (k === undefined || !acts.includes(k)) continue;
        out.push([...order.slice(0, at), ri, ...order.slice(at)]);
      }
    }
    for (let i = 0; i < order.length; i++) out.push(order.filter((_, j) => j !== i));
    for (let i = 0; i + 1 < order.length; i++) {
      const o = [...order];
      [o[i], o[i + 1]] = [o[i + 1] as number, o[i] as number];
      out.push(o);
    }
    return out;
  }

  return {
    origin: best.origin,
    policy: best.policy,
    strategy: best.strategy,
    truncated: truncateStrategy(best.strategy, concreteStart),
    evaluations,
    operations: best.figures.operations,
    prisms: best.figures.prisms,
    successChance: best.figures.successChance,
    materials: best.figures.materials,
  };
}

const RELATIVE_TIE = 1e-9;
