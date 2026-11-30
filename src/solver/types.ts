// Public result types of the solver. Pure data: the UI reads them through
// its view model, the solver never imports anything from the UI.

import type { OperationId } from '../data/schema.ts';
import type { StateProblem } from '../rules/state.ts';
import type { ImpossibilityReason } from '../rules/target.ts';
import type { AssumptionId } from '../rules/types.ts';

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

export interface SolveResult {
  verdict: VerdictKind;
  /** Estimated expected material use of the printed route; null for done and impossible. */
  materials: ExpectedMaterials | null;
  /** Estimated chance the printed route reaches the goal: 1 for a safe route. */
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
  /** The affixes the item acts on: the starting item's own names for its affixes, a class's members for the rest. */
  appliesTo: readonly string[];
  /**
   * The affixes the page names for the item: `appliesTo`, with the rest of
   * the class after a starting affix's own name wherever the item acts on it
   * after the start, since a later roll can have replaced that row with
   * another member of the class.
   */
  shownAffixes: readonly string[];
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
  /**
   * The item's removal or reroll also stops once a wanted affix sits on an
   * unlocked row its prism matches (the rule's guard), which its shape does
   * not say, so the page states `done`.
   */
  guarded: boolean;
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
  /**
   * Exception cases of shown items left out because the items up to the one
   * the starting item needs did not fit the line cap whole (counted in
   * `omittedLines` too). Above 0, the shown list is right on the starting
   * item only.
   */
  omittedCases: number;
}

// --- The printed route: a straight recipe -------------------------------------

/** A Cube recipe a recipe step (or its repair) crafts with. */
export interface RecipeCraft {
  recipe: string;
  operation: OperationId;
  /** The prism the recipe consumes; null for a recipe without one. */
  prism: string | null;
}

/**
 * What a step does:
 * - `remove`: remove affixes until none of the named ones is left on an unlocked row;
 * - `change`: reroll an affix until the item holds `want.need` of `want.affixes`;
 * - `add`: add an affix, then repair until the item holds `want.need` of `want.affixes`;
 * - `lock`: the Occultist keeps (locks) the affix of `want`;
 * - `enchant`: the Occultist enchants a row until one of `want` is offered, and takes it.
 */
export type RecipeStepKind = 'remove' | 'change' | 'add' | 'lock' | 'enchant';

/** The unwanted affixes a step acts on. */
export interface RecipeApplies {
  /** The starting item's own affixes the step acts on, by name, in the item's row order. */
  named: readonly string[];
  /** The step can act on an unwanted affix rolled along the way (not one of the starting item's own). */
  leftover: boolean;
  /** The step acts on the locked (Occultist) row. */
  locked: boolean;
}

/** The aim of a step: the item holds at least `need` rows with one of `affixes`. */
export interface RecipeWant {
  /** Wanted (target) affixes; "any of" them when there are several. */
  affixes: readonly string[];
  need: number;
}

/**
 * What a change or add does when its craft misses the aim: `reroll` repeats
 * the repair craft; `removeAndAdd` crafts the repair (a removal) once, then
 * the step's own craft again.
 */
export interface RecipeRepair {
  kind: 'reroll' | 'removeAndAdd';
  craft: RecipeCraft;
}

export interface RecipeRisk {
  /** Kept (wanted) affixes the step's own crafts can hit. */
  affixes: readonly string[];
  /** Estimated chance, from the start, that the route loses a kept affix in this step. */
  lossChance: number;
}

/**
 * One step of a recipe. It is finished before the next one starts; the only
 * condition it carries is about its own result.
 */
export interface RecipeStep {
  kind: RecipeStepKind;
  /** The step's Cube craft; null for an Occultist step (lock, enchant). */
  craft: RecipeCraft | null;
  appliesTo: RecipeApplies;
  /** The aim of a change or add, the affix a lock keeps, or the affix an enchant takes; null for a removal. */
  want: RecipeWant | null;
  /** The repair of an add, or of a change that does not repeat its own craft; null otherwise. */
  repair: RecipeRepair | null;
  /** How many crafts (an enchant counts once) the step takes on every route to the target that does it; null when that varies. */
  count: number | null;
  /** Estimated expected crafting operations in the step, when it is done at all. */
  expectedTries: number;
  /** Estimated expected crafting operations spent in the step, from the start (the steps' sum is the recipe's). */
  expectedOperations: number;
  /** Estimated chance the route does the step at all. */
  reachChance: number;
  /** Null for a step that cannot lose a kept affix. */
  risk: RecipeRisk | null;
}

/** The route as a straight recipe: do the steps top to bottom, until every affix of `goal` is on the item. */
export interface Recipe {
  goal: readonly string[];
  steps: readonly RecipeStep[];
  /** Steps left out at the end by the size cap. */
  omittedSteps: number;
}
