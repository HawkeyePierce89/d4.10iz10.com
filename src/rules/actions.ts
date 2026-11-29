// The action model on concrete item states.
//
// Every legal Horadric Cube recipe and every Occultist enchant is enumerated
// with its exact source-row set, every possible outcome with an estimated
// probability, whether it is safe, the ready rows it can hit and the
// assumptions it relies on. Operation semantics live here; every affix,
// prism, recipe and item-type name comes from the game data.
//
// Confirmed rules applied:
// - The player never chooses a row in the Cube: the source row is random
//   among the rows the recipe accepts.
// - The enchanted (Occultist) row is skipped by every Cube operation.
// - The Occultist slot is single and permanent: once a row is enchanted, only
//   that row can be enchanted again.
// - An Occultist "keep" locks the row (it becomes the enchanted row).
// - The item becomes Legendary on its fourth affix.
// - A reroll may return the same affix.
// - An item never holds the same affix twice.
// - No operation creates a GA, and a changed GA row loses its GA. A Cube
//   reroll that hits a row changes it even when the same affix comes back
//   (its values are rolled again), so the GA is lost there too.

import type { GameIndex, PoolMember } from '../data/gameData.ts';
import type { OperationId, RecipeData } from '../data/schema.ts';
import { classifyRows, type RowClass } from './classify.ts';
import { enchantedRow } from './state.ts';
import { MAX_ROWS, type AssumptionId, type Assumptions, type ItemState, type Rarity, type Row, type Target } from './types.ts';

export interface RulesContext {
  index: GameIndex;
  assumptions: Assumptions;
}

export interface CubeAction {
  kind: 'cube';
  operation: OperationId;
  recipe: string;
  /** Prism the recipe consumes, or null. */
  prism: string | null;
}

export interface OccultistAction {
  kind: 'occultist';
  /** Row to enchant. */
  row: number;
  /** Affix the row becomes; the row's current affix means "keep". */
  affix: string;
}

export type Action = CubeAction | OccultistAction;

export interface Outcome {
  /** Estimated probability; the outcomes of an action sum to 1. */
  probability: number;
  /** Row that changed, as an index into the state before the action; null for Add Affix. */
  sourceRow: number | null;
  /** The affix that rolled; null when the row was removed. */
  affix: string | null;
  /** The item after this outcome. */
  state: ItemState;
  /**
   * False for the Occultist's "not offered" outcome: the wanted affix was not
   * among the options, the player kept the row, and the row took the slot.
   * Absent on every other outcome.
   */
  offered?: false;
}

export interface RowHit {
  row: number;
  /** Estimated chance the action changes this row. */
  chance: number;
}

export interface ActionAnalysis {
  action: Action;
  /** Rows the action can change, as indexes into the current state. */
  sourceRows: readonly number[];
  outcomes: readonly Outcome[];
  /** No protected row in the source set, and no protected row changed. */
  safe: boolean;
  protectedHits: readonly RowHit[];
  readyHits: readonly RowHit[];
  /**
   * The reported chance of changing each source row: 1/n for a Cube recipe
   * with n source rows (1 under the `worstCase` source-row assumption), 1
   * for the Occultist. The same chance the hits carry.
   */
  sourceRowChance: number;
  /** Assumptions the outcome set or its probabilities rely on. */
  assumptions: readonly AssumptionId[];
  /**
   * Estimated crafting operations the action costs: 1 for a Cube craft, the
   * expected number of enchants for the Occultist.
   */
  expectedOperations: number;
  /** Prism consumed by each operation, or null. */
  prism: string | null;
}

// --- Rarity gates -----------------------------------------------------------

/**
 * Item quality levels of each rarity class in the recipe data. Magic and Rare
 * lie between 1 and 4; Legendary is 5, the top of the regular recipes' range.
 * Remove Affix's maximum of 4 is exactly "not on a Legendary item".
 */
const RARITY_QUALITY: Record<Rarity, { min: number; max: number }> = {
  nonLegendary: { min: 1, max: 4 },
  legendary: { min: 5, max: 5 },
};

/** A recipe accepts a rarity class when its quality range covers the whole class. */
export function recipeAccepts(recipe: RecipeData, rarity: Rarity): boolean {
  const q = RARITY_QUALITY[rarity];
  return recipe.minQuality <= q.min && q.max <= recipe.maxQuality;
}

// --- Pools ------------------------------------------------------------------

export interface DrawPool {
  /** Members with the weight the `weights` assumption gives them. */
  members: readonly PoolMember[];
  total: number;
  /** The families assumption removed at least one member. */
  familyExcluded: boolean;
}

function familyOf(index: GameIndex, itemType: string, affix: string): string | null {
  return index.variantFor(itemType, affix)?.family ?? null;
}

/**
 * Affixes a roll can produce: the pool of the prism (or every legal affix),
 * without the affixes on the other rows and, under the families assumption,
 * without the families on the other rows. The replaced row's own affix stays
 * in, so a reroll can return it.
 */
export function drawPool(ctx: RulesContext, state: ItemState, prism: string | null, replacedRow: number | null): DrawPool {
  const others = state.rows.filter((_, i) => i !== replacedRow);
  const taken = new Set(others.map((r) => r.affix));
  const families = new Set(others.flatMap((r) => familyOf(ctx.index, state.itemType, r.affix) ?? []));
  let familyExcluded = false;
  const members: PoolMember[] = [];
  for (const m of ctx.index.pool(state.itemType, prism)) {
    if (taken.has(m.name)) continue;
    const family = familyOf(ctx.index, state.itemType, m.name);
    if (ctx.assumptions.families && family !== null && families.has(family)) {
      familyExcluded = true;
      continue;
    }
    members.push(ctx.assumptions.weights === 'uniform' ? { ...m, weight: 1 } : m);
  }
  return { members, total: members.reduce((n, m) => n + m.weight, 0), familyExcluded };
}

function matchesPrism(index: GameIndex, itemType: string, row: Row, prism: string): boolean {
  return index.variantFor(itemType, row.affix)?.prisms.includes(prism) ?? false;
}

/** Rows a Remove Affix or reroll recipe can pick: non-enchanted rows, matching the prism when there is one. */
export function cubeSourceRows(ctx: RulesContext, state: ItemState, prism: string | null): number[] {
  return state.rows.flatMap((row, i) =>
    !row.enchanted && (prism === null || matchesPrism(ctx.index, state.itemType, row, prism)) ? [i] : [],
  );
}

// --- Occultist offer --------------------------------------------------------

/** Offer chances by offer (`k` and the groups) and then by group; cleared when it grows large. */
const offerMemo = new Map<string, Map<number, number>>();

/**
 * Chance that at least one member of group `target` is among `k` options
 * drawn by weight without replacement, where group j holds `counts[j]`
 * members of weight `weights[j]` each.
 */
export function groupedOfferChance(counts: readonly number[], weights: readonly number[], target: number, k: number): number {
  return groupedOfferChances(counts, weights, k)(target);
}

/**
 * `groupedOfferChance` for every group of one offer: the groups' signature
 * and totals are computed once, for callers that ask about several groups.
 */
export function groupedOfferChances(counts: readonly number[], weights: readonly number[], k: number): (target: number) => number {
  const totalMembers = counts.reduce((n, c) => n + c, 0);
  let byGroup: Map<number, number> | null = null;
  return (target) => {
    if ((counts[target] ?? 0) <= 0 || k <= 0) return 0;
    if (k >= totalMembers) return 1;
    if (byGroup === null) {
      const key = `${k}|${counts.map((c, j) => `${c}:${weights[j] ?? 0}`).join(',')}`;
      byGroup = offerMemo.get(key) ?? null;
      if (byGroup === null) {
        if (offerMemo.size > 20_000) offerMemo.clear();
        byGroup = new Map();
        offerMemo.set(key, byGroup);
      }
    }
    const memo = byGroup.get(target);
    if (memo !== undefined) return memo;
    const left = [...counts];
    const notDrawn = (total: number, draws: number): number => {
      if (draws === 0) return 1;
      if (total <= 0) return 0;
      let p = 0;
      for (let j = 0; j < left.length; j++) {
        const c = left[j] ?? 0;
        if (j === target || c <= 0) continue;
        const w = weights[j] ?? 0;
        left[j] = c - 1;
        p += ((c * w) / total) * notDrawn(total - w, draws - 1);
        left[j] = c;
      }
      return p;
    };
    const total = counts.reduce((n, c, j) => n + c * (weights[j] ?? 0), 0);
    const chance = 1 - notDrawn(total, k);
    byGroup.set(target, chance);
    return chance;
  };
}

/**
 * Chance that `target` is among `k` options drawn by weight without
 * replacement from `weights` (an index into the same list).
 */
export function offerChance(weights: readonly number[], target: number, k: number): number {
  return groupedOfferChance(weights.map(() => 1), weights, target, k);
}

// --- Applying changes -------------------------------------------------------

function withRows(state: ItemState, rows: Row[]): ItemState {
  return { itemType: state.itemType, rarity: rows.length >= MAX_ROWS ? 'legendary' : state.rarity, rows };
}

function replaceRow(state: ItemState, index: number, row: Row): ItemState {
  return withRows(
    state,
    state.rows.map((r, i) => (i === index ? row : r)),
  );
}

// --- Analysis ---------------------------------------------------------------

interface Hits {
  protectedHits: RowHit[];
  readyHits: RowHit[];
}

function rowHits(classes: readonly RowClass[], chances: ReadonlyMap<number, number>): Hits {
  const protectedHits: RowHit[] = [];
  const readyHits: RowHit[] = [];
  for (const [row, chance] of chances) {
    const c = classes[row];
    if (c?.protected) protectedHits.push({ row, chance });
    if (c?.ready) readyHits.push({ row, chance });
  }
  return { protectedHits, readyHits };
}

function sortedAssumptions(set: Set<AssumptionId>): AssumptionId[] {
  return [...set].sort();
}

function analyzeCube(ctx: RulesContext, state: ItemState, target: Target, recipe: RecipeData): ActionAnalysis | null {
  if (!recipeAccepts(recipe, state.rarity)) return null;
  const action: CubeAction = { kind: 'cube', operation: recipe.operation, recipe: recipe.id, prism: recipe.prism };
  const used = new Set<AssumptionId>();
  const outcomes: Outcome[] = [];
  let sourceRows: number[] = [];

  const addDraw = (pool: DrawPool, scale: number, sourceRow: number | null, apply: (affix: string) => ItemState): void => {
    if (pool.members.length > 1) used.add('weights');
    if (pool.familyExcluded) used.add('families');
    for (const m of pool.members) {
      outcomes.push({ probability: (scale * m.weight) / pool.total, sourceRow, affix: m.name, state: apply(m.name) });
    }
  };

  if (recipe.operation === 'addAffix') {
    if (state.rows.length >= MAX_ROWS) return null;
    const pool = drawPool(ctx, state, recipe.prism, null);
    if (pool.members.length === 0) return null;
    addDraw(pool, 1, null, (affix) => withRows(state, [...state.rows, { affix, ga: false, enchanted: false, manualProtect: false }]));
  } else {
    sourceRows = cubeSourceRows(ctx, state, recipe.prism);
    if (sourceRows.length === 0) return null;
    if (sourceRows.length > 1) used.add('sourceRowProbability');
    const rowChance = 1 / sourceRows.length;
    for (const r of sourceRows) {
      const row = state.rows[r];
      if (row === undefined) continue;
      if (recipe.operation === 'removeAffix') {
        outcomes.push({ probability: rowChance, sourceRow: r, affix: null, state: withRows(state, state.rows.filter((_, i) => i !== r)) });
        continue;
      }
      let pool: DrawPool;
      if (recipe.operation === 'focusedReroll') {
        if (recipe.prism === null) return null;
        pool = drawPool(ctx, state, recipe.prism, r);
      } else {
        used.add('chaoticDestination');
        pool = drawPool(ctx, state, null, r);
        if (ctx.assumptions.chaoticDestination === 'differentCategory') {
          const category = ctx.index.variantFor(state.itemType, row.affix)?.category;
          const members = pool.members.filter((m) => ctx.index.variantFor(state.itemType, m.name)?.category !== category);
          pool = { ...pool, members, total: members.reduce((n, m) => n + m.weight, 0) };
        }
      }
      // A row with nothing to roll into: the game's behaviour is unknown, so the recipe is not offered.
      if (pool.members.length === 0) return null;
      addDraw(pool, rowChance, r, (affix) => replaceRow(state, r, { affix, ga: false, enchanted: false, manualProtect: false }));
    }
  }

  const hitChance = ctx.assumptions.sourceRowProbability === 'worstCase' ? 1 : 1 / Math.max(1, sourceRows.length);
  const hits = rowHits(classifyRows(state, target), new Map(sourceRows.map((r) => [r, hitChance])));
  return {
    action,
    sourceRows,
    outcomes,
    safe: hits.protectedHits.length === 0,
    ...hits,
    sourceRowChance: hitChance,
    assumptions: sortedAssumptions(used),
    expectedOperations: 1,
    prism: recipe.prism,
  };
}

/** Affixes an Occultist enchant of a row can offer, besides keeping the current one. */
export function occultistCandidates(ctx: RulesContext, state: ItemState, row: number): DrawPool {
  const current = state.rows[row]?.affix;
  const pool = drawPool(ctx, state, null, row);
  const members = pool.members.filter((m) => m.name !== current);
  return { members, total: members.reduce((n, m) => n + m.weight, 0), familyExcluded: pool.familyExcluded };
}

/** The Occultist can enchant a row when the slot is free or already on that row. */
export function occultistRowAllowed(state: ItemState, row: number): boolean {
  if (row < 0 || row >= state.rows.length) return false;
  const slot = enchantedRow(state);
  return slot === null || slot === row;
}

/**
 * Chance that one enchant of a row offers `affix`, under the `occultistOffer`
 * assumption; null when the enchant cannot offer it (keeping the current
 * affix included).
 */
export function occultistOfferChance(ctx: RulesContext, state: ItemState, row: number, affix: string, candidates?: DrawPool): number | null {
  const pool = candidates ?? occultistCandidates(ctx, state, row);
  const at = pool.members.findIndex((m) => m.name === affix);
  if (at < 0) return null;
  return offerChance(pool.members.map((m) => m.weight), at, ctx.assumptions.occultistOffer);
}

/**
 * The item after an Occultist enchant of a row that kept its affix: the row
 * keeps its affix and Greater Affix flag and takes the Occultist slot. This
 * is both a "keep" and a non-keep enchant whose wanted affix was not offered.
 * Null when the Occultist cannot enchant the row.
 */
export function occultistKeptRow(state: ItemState, row: number): ItemState | null {
  const r = state.rows[row];
  if (r === undefined || !occultistRowAllowed(state, row)) return null;
  return replaceRow(state, row, { ...r, enchanted: true });
}

/**
 * The "not offered" outcome of a non-keep enchant of a row, with the given
 * probability. The solver never explores it: it models the enchant as
 * repeated until the wanted affix is offered. The outcome exists so the
 * player can report it. Null when the Occultist cannot enchant the row.
 */
export function occultistNotOffered(state: ItemState, row: number, probability: number): Outcome | null {
  const next = occultistKeptRow(state, row);
  const affix = state.rows[row]?.affix;
  if (next === null || affix === undefined) return null;
  return { probability, sourceRow: row, affix, state: next, offered: false };
}

function analyzeOccultist(ctx: RulesContext, state: ItemState, target: Target, action: OccultistAction, candidates?: DrawPool): ActionAnalysis | null {
  if (!occultistRowAllowed(state, action.row)) return null;
  const row = state.rows[action.row];
  if (row === undefined) return null;
  const keep = action.affix === row.affix;
  const used = new Set<AssumptionId>();
  let expectedOperations = 1;
  if (!keep) {
    const pool = candidates ?? occultistCandidates(ctx, state, action.row);
    const chance = occultistOfferChance(ctx, state, action.row, action.affix, pool);
    if (chance === null) return null;
    if (pool.familyExcluded) used.add('families');
    used.add('occultistOffer');
    if (pool.members.length > ctx.assumptions.occultistOffer) used.add('weights');
    expectedOperations = 1 / chance;
  }
  const next = keep ? occultistKeptRow(state, action.row) : replaceRow(state, action.row, { affix: action.affix, ga: false, enchanted: true, manualProtect: false });
  if (next === null) return null;
  const classes = classifyRows(state, target);
  const hits = keep ? { protectedHits: [], readyHits: [] } : rowHits(classes, new Map([[action.row, 1]]));
  return {
    action,
    sourceRows: [action.row],
    outcomes: [{ probability: 1, sourceRow: action.row, affix: action.affix, state: next }],
    safe: hits.protectedHits.length === 0,
    ...hits,
    sourceRowChance: 1,
    assumptions: sortedAssumptions(used),
    expectedOperations,
    prism: null,
  };
}

/** Analysis of one action, or null when it is not legal on the state. */
export function analyzeAction(ctx: RulesContext, state: ItemState, target: Target, action: Action): ActionAnalysis | null {
  if (action.kind === 'occultist') return analyzeOccultist(ctx, state, target, action);
  const recipe = ctx.index.data.recipes.find((r) => r.id === action.recipe);
  if (recipe === undefined || recipe.operation !== action.operation || recipe.prism !== action.prism) return null;
  return analyzeCube(ctx, state, target, recipe);
}

/** Every legal action on the state: each Cube recipe, then each Occultist enchant (row × affix, keep included). */
export function enumerateActions(ctx: RulesContext, state: ItemState, target: Target): ActionAnalysis[] {
  const result: ActionAnalysis[] = [];
  for (const recipe of ctx.index.data.recipes) {
    const a = analyzeCube(ctx, state, target, recipe);
    if (a !== null) result.push(a);
  }
  state.rows.forEach((row, r) => {
    if (!occultistRowAllowed(state, r)) return;
    const candidates = occultistCandidates(ctx, state, r);
    for (const affix of [row.affix, ...candidates.members.map((m) => m.name)]) {
      const a = analyzeOccultist(ctx, state, target, { kind: 'occultist', row: r, affix }, candidates);
      if (a !== null) result.push(a);
    }
  });
  return result;
}
