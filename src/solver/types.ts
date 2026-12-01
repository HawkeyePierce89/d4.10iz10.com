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

/** The at-hand risky recipe of a safe-if-you-farm result, printed as its own list. */
export interface RiskyAlternative {
  /** The recipe as the page prints it (truncated, with its omission count). */
  recipe: Recipe;
  /** Estimated chance the recipe reaches the goal without changing a kept row. */
  successChance: number;
  materials: ExpectedMaterials;
}

/**
 * The unrestricted best route (any decision rule, not a straight recipe),
 * named beside the printed recipe when it is clearly better: it is safe and
 * no safe recipe exists, or its chance beats the recipe's by more than
 * `REFERENCE_MARGIN` (solve.ts). In the no-recipe state it is the only route
 * the result names.
 */
export interface RouteReference {
  /** `safe`: the unrestricted solver has a safe route (with the prisms at hand, or with prisms to farm). */
  verdict: 'safe' | 'risky';
  /** Its estimated chance of success: 1 when safe. */
  successChance: number;
}

export type SolveReason =
  | ImpossibilityReason
  | { kind: 'invalidItem'; problems: readonly StateProblem[] }
  /** No sequence of legal actions reaches the goal, even with every prism. */
  | { kind: 'unreachable' };

export interface SolveResult {
  verdict: VerdictKind;
  /** Estimated expected material use of the printed recipe; null for done, impossible and the no-recipe state. */
  materials: ExpectedMaterials | null;
  /** Estimated chance the printed recipe reaches the goal: 1 for a safe one, 0 in the no-recipe state. */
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
   * The printed route as a straight recipe, truncated to `MAX_RECIPE_STEPS`
   * (its `omittedSteps` says what was left out); null for done, impossible
   * and the no-recipe state. Every figure of the result describes this recipe.
   */
  recipe: Recipe | null;
  /**
   * The shape (`recipeShape`) of the full, untruncated recipe; `NO_RECIPE_SHAPE`
   * in the no-recipe state; empty otherwise. The dependence check compares it.
   */
  shape: readonly string[];
  /** Safe if you farm: the at-hand risky recipe, when one exists; null otherwise. */
  alternative: RiskyAlternative | null;
  /** The unrestricted route, when it is clearly better than the printed recipe, and always in the no-recipe state; null otherwise. */
  reference: RouteReference | null;
  /**
   * The unrestricted solver has a route and the recipe class has none: no
   * recipe is printed (`recipe` is null, `materials` too), `reference` names
   * the unrestricted route and `verdict` is the reference's. A defect of the
   * recipe class, never a verdict of its own.
   */
  noRecipe: boolean;
  /** Impossible: why. */
  reasons: readonly SolveReason[];
  /** Possibility assumptions whose alternative value changes the verdict or the printed recipe's shape. */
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
