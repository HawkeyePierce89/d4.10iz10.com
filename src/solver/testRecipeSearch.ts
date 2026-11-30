// The recipe search's inputs as the solver builds them, and the unrestricted
// optimum π* to measure a recipe against: helpers of the search and bounds
// tests. Not imported by app code.

import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { isPrismAvailable, type Assumptions, type ItemState, type PrismInventory, type Target } from '../rules/types.ts';
import { buildContext, toAbstract, type AbstractState } from './abstract.ts';
import { lexicographicSsp, planSafe } from './cost.ts';
import { GraphExplorer } from './explore.ts';
import { RecipeAnalyses } from './recipe.ts';
import { riskyRecipeBound, safeRecipeBound, type RecipeBound } from './recipeSearch.ts';
import { planRisky } from './risky.ts';

export interface SearchInput {
  state: ItemState;
  target: Target;
  inventory: PrismInventory;
  assumptions?: Assumptions;
  /** State cap of the exploration; the solver's default when absent or null. */
  cap?: number | null;
}

export interface Setup {
  an: RecipeAnalyses;
  start: AbstractState;
  usable: (prism: string) => boolean;
  /** Null when no safe route exists with the usable prisms. */
  safe: RecipeBound | null;
  risky: () => RecipeBound;
}

function explorerOf(input: SearchInput): { explorer: GraphExplorer; start: AbstractState; an: RecipeAnalyses } {
  const all = gameIndex.prisms.map((p) => p.id);
  const actx = buildContext({ index: gameIndex, assumptions: input.assumptions ?? DEFAULT_ASSUMPTIONS }, input.state, input.target, all);
  const start = toAbstract(actx, input.state);
  return { explorer: new GraphExplorer(actx, start, input.cap ?? undefined), start, an: new RecipeAnalyses(actx) };
}

/** The search's inputs as the solver builds them: the graphs explored with the prisms at hand, the safe and risky bounds on them. */
export function setup(input: SearchInput): Setup {
  const available = new Set(gameIndex.prisms.map((p) => p.id).filter((p) => isPrismAvailable(input.inventory, p)));
  const usable = (p: string): boolean => available.has(p);
  const { explorer, start, an } = explorerOf(input);
  const inHand = (a: { prism: string | null }): boolean => a.prism === null || available.has(a.prism);
  const safeGraph = explorer.graph((a) => a.safe && inHand(a));
  const safePlan = planSafe(safeGraph);
  let risky: RecipeBound | null = null;
  return {
    an,
    start,
    usable,
    safe: safePlan.win.win[safeGraph.start] === true ? safeRecipeBound(an, safeGraph, safePlan) : null,
    risky: () => {
      if (risky === null) {
        const g = explorer.graph(inHand);
        risky = riskyRecipeBound(an, g, planRisky(g));
      }
      return risky;
    },
  };
}

/** The unrestricted optimum π* with a set of prisms: safe when a safe route exists, else the most likely route. */
export interface Unrestricted {
  verdict: 'safe' | 'risky';
  successChance: number;
  /** π*'s expected operations: the safe plan's (a forced strip included), or the cheapest among the most likely. */
  operations: number;
  /**
   * The fewest expected operations of any safe route, without the safe plan's
   * forced strip (the safe recipe search's bound, `safeRecipeBound`); null
   * when π* is risky.
   */
  minimalSafeOperations: number | null;
}

/** π* of `input` with exactly the prisms in `prisms` (the printed recipe's: those at hand and the ones to farm). */
export function unrestrictedWith(input: SearchInput, prisms: readonly string[]): Unrestricted {
  const set = new Set(prisms);
  const keep = (a: { prism: string | null }): boolean => a.prism === null || set.has(a.prism);
  const { explorer } = explorerOf(input);
  const safeGraph = explorer.graph((a) => a.safe && keep(a));
  const safePlan = planSafe(safeGraph);
  if (safePlan.win.win[safeGraph.start] === true) {
    const minimal = lexicographicSsp(safeGraph, safePlan.win.actions).operations[safeGraph.start] ?? Infinity;
    return { verdict: 'safe', successChance: 1, operations: safePlan.ssp.operations[safeGraph.start] ?? Infinity, minimalSafeOperations: minimal };
  }
  const g = explorer.graph(keep);
  const plan = planRisky(g);
  return { verdict: 'risky', successChance: plan.success[g.start] ?? 0, operations: plan.ssp.operations[g.start] ?? Infinity, minimalSafeOperations: null };
}
