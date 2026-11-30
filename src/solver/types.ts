// Public result types of the solver. Pure data: the UI reads them through
// its view model, the solver never imports anything from the UI.

import type { OperationId } from '../data/schema.ts';
import type { Action, ActionAnalysis } from '../rules/actions.ts';
import type { StateProblem } from '../rules/state.ts';
import type { ImpossibilityReason } from '../rules/target.ts';
import type { AssumptionId, ItemState } from '../rules/types.ts';

export type VerdictKind = 'done' | 'safe' | 'safeNeedsPrisms' | 'risky' | 'impossible';

/** Estimated expected material use of a route, until it ends. */
export interface ExpectedMaterials {
  /** Crafting operations: each Cube craft or Occultist enchant counts as one. */
  operations: number;
  /** Prisms of every kind together. */
  prisms: number;
  /** Cube crafts. */
  cube: number;
  /** Occultist enchants. */
  occultist: number;
  /** Prisms consumed, per prism id; prisms the route never uses are left out. */
  byPrism: Readonly<Record<string, number>>;
}

/**
 * A row as a route step sees it. For the next step every field is known;
 * for later steps a non-target row is known only up to its class.
 */
export interface StepRow {
  /** Index into the current item; known for the next step only. */
  index: number | null;
  /** The row's affix, or null when only its class is known. */
  affix: string | null;
  /** Affixes the row may hold: the affix itself when known, else every member of its class. */
  candidates: readonly string[];
  /** The row is kept: its affix is in the target, so no safe step may change it. */
  kept: boolean;
  enchanted: boolean;
}

export interface StepRowHit {
  row: StepRow;
  /** Estimated chance the step changes the row. */
  chance: number;
}

/** What an Occultist step turns its row into. */
export interface StepAffix {
  /** The affix, or null when the step aims at any member of a class. */
  affix: string | null;
  candidates: readonly string[];
}

/** A Cube step names only its recipe and prism: the player never picks a row in the Cube. */
export type StepAction =
  | { kind: 'cube'; recipe: string; operation: OperationId; prism: string | null }
  | { kind: 'occultist'; row: StepRow; into: 'keep' | StepAffix };

export interface RouteStep {
  /** The item's rows before the step; for the next step, the current item's rows in order. */
  rows: readonly StepRow[];
  action: StepAction;
  /** Kept rows the step can change; non-empty only on a risky route. */
  keptHits: readonly StepRowHit[];
  /** Estimated chance the step changes a kept row (the route fails). */
  failChance: number;
  /** Estimated chance the step leaves the item as it was, so it is repeated. */
  repeatChance: number;
  /** Estimated crafting operations per use (the expected number of enchants for the Occultist). */
  expectedOperations: number;
}

/**
 * The recommended next action on the concrete item, with every outcome the
 * rules layer enumerates. An Occultist enchant into a class of
 * interchangeable affixes takes any member the offer shows: `action` names
 * one of them, `anyOf` lists them all (two or more), and the analysis has
 * one outcome per member and the class-level expected enchants.
 */
export interface NextStep {
  action: Action;
  analysis: ActionAnalysis;
  anyOf?: readonly string[];
}

/** A prism whose entered count is below the estimated expected consumption on the recommended route. */
export interface PrismShortfall {
  prism: string;
  /** Estimated expected consumption. */
  expected: number;
  /** The count the player entered. */
  count: number;
}

/** A missing prism whose availability alone makes the safe route cheaper. */
export interface CheaperPrism {
  prism: string;
  /** Estimated expected crafting operations of the safe route with this prism. */
  operations: number;
}

/**
 * A safe route whose estimated expected crafting operations exceed
 * `EXPENSIVE_ROUTE_OPERATIONS` (solve.ts). The verdict stays safe; the
 * warning only says the route is impractically expensive.
 */
export interface CostWarning {
  /** Estimated expected crafting operations of the recommended route. */
  operations: number;
  /**
   * Prisms at zero (and not among the prisms to farm) whose availability
   * alone lowers the estimate, best first; empty when none does. Null when
   * they were not evaluated: the graph with every prism exceeds the state cap.
   */
  cheaperWith: readonly CheaperPrism[] | null;
}

/** The at-hand risky route of a safe-if-you-farm result, printed as its own list. */
export interface RiskyAlternative {
  /** The list as the page prints it (truncated, with its omission counts). */
  strategy: Strategy;
  /** Estimated chance the route reaches the goal without changing a kept row. */
  successChance: number;
  materials: ExpectedMaterials;
}

export type SolveReason =
  | ImpossibilityReason
  | { kind: 'invalidItem'; problems: readonly StateProblem[] }
  /** No sequence of legal actions reaches the goal, even with every prism. */
  | { kind: 'unreachable' };

/**
 * The recommended safe policy as plain data, so the page can follow it after
 * an anticipated outcome without solving again (`followPlan`). The keys and
 * actions are `stateKey` and `actionKey` in the context built from `origin`.
 */
export interface PlanPolicy {
  /** The item the context was built on. */
  origin: ItemState;
  /** The prisms the policy may use: the prisms at hand plus `prismsToFarm`. */
  prisms: readonly string[];
  /** The policy's action (`actionKey`) at every non-goal state it can reach (`stateKey`). */
  entries: Readonly<Record<string, string>>;
  /**
   * Estimated expected material use of the policy from each state of
   * `entries` until the goal, from the solve's own evaluation of the policy;
   * a followed step reads its materials here instead of evaluating again.
   */
  materials: Readonly<Record<string, ExpectedMaterials>>;
}

export interface SolveResult {
  verdict: VerdictKind;
  /** The recommended next action; null for done and impossible. */
  next: NextStep | null;
  /** The recommended route along its most likely path, next step first. */
  steps: readonly RouteStep[];
  /**
   * Every step the recommended policy can take, one per state it can reach
   * whatever the outcomes, next step first. `steps` follows only the most
   * likely path; this covers every branch.
   */
  policySteps: readonly RouteStep[];
  /** The recommended policy, for following it; set for safe and safeNeedsPrisms, null otherwise. */
  policy: PlanPolicy | null;
  /** Estimated expected material use of the recommended route; null for done and impossible. */
  materials: ExpectedMaterials | null;
  /** Estimated chance the recommended route reaches the goal: 1 for a safe route. */
  successChance: number;
  /** Non-blocking: prisms whose entered count is below the route's estimated consumption. */
  prismShortfalls: readonly PrismShortfall[];
  /** Safe and safeNeedsPrisms: the route is impractically expensive; null otherwise. */
  costWarning: CostWarning | null;
  /** Missing prisms the recommended route needs (safeNeedsPrisms, or a risky route that needs a prism). */
  prismsToFarm: readonly string[];
  /** Every smallest set of missing prisms that works, the recommended one first. */
  farmOptions: readonly (readonly string[])[];
  /**
   * The printed route as a numbered list, truncated to the page's caps (its
   * omission counts say what was left out); null for done and impossible.
   * Every figure of the result describes this route.
   */
  strategy: Strategy | null;
  /**
   * The shape (`strategyShape`) of the full, untruncated list; empty without
   * a list. The dependence check compares it.
   */
  shape: readonly string[];
  /** Safe if you farm: the at-hand risky route, when one exists; null otherwise. */
  alternative: RiskyAlternative | null;
  /** Impossible: why. */
  reasons: readonly SolveReason[];
  /** Possibility assumptions whose alternative value changes the verdict or the printed list's shape. */
  dependsOn: readonly AssumptionId[];
  /**
   * The dependence check ran, or the result has no alternative to check (done,
   * or impossible for an invalid item). When false, an empty `dependsOn` says
   * nothing about independence.
   */
  dependenceChecked: boolean;
  /** The numbers (chances and expected materials) are estimates. */
  estimates: boolean;
  /** The assumptions the estimates rest on. */
  estimateAssumptions: readonly AssumptionId[];
}

// --- The printed route: a numbered list --------------------------------------

/** Which rows a count condition counts: the unlocked rows, or every row of the item (the locked one too). */
export type ListRows = 'unlocked' | 'item';

/**
 * What a count condition's affix set stands for, so the page can say it in a
 * few words:
 * - `unwanted`: every unwanted affix the condition's prism matches (every
 *   unwanted affix when the prism is null);
 * - `wanted`: wanted affixes (target affixes), listed;
 * - `specific`: the listed affixes themselves (an exception's condition).
 */
export type ListGroup = 'unwanted' | 'wanted' | 'specific';

/**
 * A condition the player can check at a glance on the item. Every affix set
 * is a union of whole classes of interchangeable affixes, so a condition has
 * the same value on a concrete item and on its abstract state. `all` of
 * nothing holds, `any` of nothing does not.
 */
export type ListCondition =
  | {
      kind: 'count';
      /** Every affix the condition counts, sorted. */
      affixes: readonly string[];
      rows: ListRows;
      /** The count of rows holding one of `affixes` is at least `min`... */
      min: number;
      /** ...and at most `max` (inclusive); null for no upper bound. */
      max: number | null;
      group: ListGroup;
      /** The prism of an `unwanted` set (the affixes it matches) or of a `wanted` set (its pool); null otherwise. */
      prism: string | null;
      /** The affixes of `affixes` the starting item holds, in its row order: the names to print for them. */
      named: readonly string[];
    }
  /** The locked (Occultist) row holds one of `affixes`. */
  | { kind: 'locked'; affixes: readonly string[]; named: readonly string[] }
  /** The Occultist slot is free. */
  | { kind: 'slotFree' }
  /** The item has fewer than four affixes. */
  | { kind: 'notFull' }
  | { kind: 'all'; of: readonly ListCondition[] }
  | { kind: 'any'; of: readonly ListCondition[] }
  | { kind: 'not'; of: ListCondition };

/**
 * The row an Occultist action works on: the locked row, or the first of
 * `choices` (each a class of interchangeable affixes) found on an unlocked
 * row, which needs a free slot.
 */
export type ListRow = { kind: 'locked' } | { kind: 'unlocked'; choices: readonly (readonly string[])[] };

export type ListAction =
  | { kind: 'cube'; recipe: string; operation: OperationId; prism: string | null }
  /** Keep the row's affix (lock it), or enchant the row until one of `into` (a class) is offered and take it. */
  | { kind: 'occultist'; row: ListRow; into: 'keep' | readonly string[] };

export interface ListCase {
  /** The case applies when this holds; null: always (the item's last case). */
  when: ListCondition | null;
  action: ListAction;
  /** The acceptable results of a random action ("any of"); empty when the action draws nothing wanted. */
  aim: readonly string[];
  /** The case exists only because no rule states the route there: its condition names a specific leftover set. */
  exception: boolean;
}

export interface ListRisk {
  /** Kept affixes the item can hit. */
  affixes: readonly string[];
  /** Estimated chance, from the start, that the route loses a kept affix (or the goal) on this item. */
  lossChance: number;
}

export interface ListItem {
  /** The item is done (skipped) while this holds. */
  done: ListCondition;
  /** The first case whose condition holds is what to do. */
  cases: readonly ListCase[];
  /** The affixes the item acts on: the starting item's own names, or a class's members for affixes a later roll brings in. */
  appliesTo: readonly string[];
  /** How many times the item is done on every route to the target; null when that varies. */
  count: number | null;
  /** Estimated expected operations spent on the item over the whole route, from the start (the items' sum is the route's). */
  expectedOperations: number;
  /** Estimated chance the route reaches the item at all. */
  reachChance: number;
  /** Null for an item that cannot lose anything. */
  risk: ListRisk | null;
  /** The item has an exception case. */
  exception: boolean;
}

/**
 * The route as a decision list: at any item state, do the first item that is
 * not done, and within it the first case whose condition holds. The list is
 * finished at the goal: every affix of `goal` on the item.
 */
export interface Strategy {
  goal: readonly string[];
  items: readonly ListItem[];
  /** No item has an exception case. */
  plain: boolean;
  /** Top-level items left out by the size caps (`truncateStrategy`). */
  omittedItems: number;
  /** Printed lines left out by the size caps. */
  omittedLines: number;
}
