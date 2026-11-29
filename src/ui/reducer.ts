// Planner state: the current item, the target, the assumption settings and
// the prism inventory, with the edits the page makes to them. Pure: the
// reducer is built over a game index and imports no React.
//
// Invariants the reducer keeps:
// - every item row and target affix is legal on the item type;
// - no affix appears twice on the item, nor twice in the target;
// - at most four rows and four target affixes;
// - at most one enchanted row (the Occultist slot is single);
// - four rows make the item Legendary.

import type { GameIndex } from '../data/gameData.ts';
import { ASSUMPTIONS, DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { makeRow } from '../rules/state.ts';
import { MAX_ROWS, type AssumptionId, type Assumptions, type ItemState, type Rarity, type Row, type Target, type TargetAffix } from '../rules/types.ts';

/** Prism counts as the player entered them; null is "left blank". */
export type InventoryInput = Readonly<Record<string, number | null>>;

export interface PlannerState {
  item: ItemState;
  target: Target;
  assumptions: Assumptions;
  inventory: InventoryInput;
}

export type RowFlag = 'ga' | 'enchanted' | 'manualProtect';

export type PlannerAction =
  | { type: 'setItemType'; itemType: string }
  | { type: 'setRarity'; rarity: Rarity }
  | { type: 'addRow'; affix: string }
  | { type: 'setRowAffix'; index: number; affix: string }
  | { type: 'removeRow'; index: number }
  | { type: 'toggleRowFlag'; index: number; flag: RowFlag }
  | { type: 'addTargetAffix'; affix: string }
  | { type: 'setTargetAffix'; index: number; affix: string }
  | { type: 'removeTargetAffix'; index: number }
  | { type: 'toggleTargetGa'; index: number }
  | { type: 'setAssumption'; id: AssumptionId; value: Assumptions[AssumptionId] }
  | { type: 'setPrismCount'; prism: string; count: number | null }
  /** Replace the item outright: a restored state. */
  | { type: 'replaceItem'; item: ItemState }
  /**
   * A reported outcome: the item becomes the outcome's item, and the prism
   * the step used, when there is one, goes down by one if its count was
   * entered. A blank count stays blank.
   */
  | { type: 'reportOutcome'; item: ItemState; prism: string | null }
  | { type: 'reset' };

export function initialState(index: GameIndex): PlannerState {
  const first = index.itemTypes[0];
  if (first === undefined) throw new Error('the game data has no item types');
  return {
    item: { itemType: first.id, rarity: 'nonLegendary', rows: [] },
    target: { affixes: [] },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    inventory: Object.fromEntries(index.prisms.map((p) => [p.id, null])),
  };
}

/** Four rows make the item Legendary. */
function withRows(item: ItemState, rows: readonly Row[]): ItemState {
  return { ...item, rows, rarity: rows.length >= MAX_ROWS ? 'legendary' : item.rarity };
}

function replaceAt<T>(list: readonly T[], index: number, value: T): T[] {
  return list.map((v, i) => (i === index ? value : v));
}

function removeAt<T>(list: readonly T[], index: number): T[] {
  return list.filter((_, i) => i !== index);
}

function inRange(list: readonly unknown[], index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < list.length;
}

/** A count as the inventory stores it: a non-negative integer, or null for blank. */
export function normalizeCount(count: number | null): number | null {
  if (count === null || !Number.isFinite(count)) return null;
  return Math.max(0, Math.floor(count));
}

export function makeReducer(index: GameIndex): (state: PlannerState, action: PlannerAction) => PlannerState {
  const legal = (itemType: string, affix: string): boolean => index.variantFor(itemType, affix) !== undefined;

  /** The item filtered to what is legal on its type, with the invariants restored. */
  const sanitizeItem = (item: ItemState): ItemState => {
    const seen = new Set<string>();
    let enchantedSeen = false;
    const rows: Row[] = [];
    for (const row of item.rows) {
      if (rows.length >= MAX_ROWS || seen.has(row.affix) || !legal(item.itemType, row.affix)) continue;
      seen.add(row.affix);
      const enchanted: boolean = row.enchanted && !enchantedSeen;
      enchantedSeen ||= enchanted;
      rows.push({ ...row, enchanted });
    }
    return withRows(item, rows);
  };

  const sanitizeTarget = (itemType: string, target: Target): Target => {
    const seen = new Set<string>();
    const affixes: TargetAffix[] = [];
    for (const t of target.affixes) {
      if (affixes.length >= MAX_ROWS || seen.has(t.affix) || !legal(itemType, t.affix)) continue;
      seen.add(t.affix);
      affixes.push(t);
    }
    return { affixes };
  };

  /** The state with the item replaced and sanitised; unchanged for an unknown item type. */
  const replaceItem = (state: PlannerState, item: ItemState): PlannerState => {
    if (index.itemType(item.itemType) === undefined) return state;
    const next = sanitizeItem(item);
    return { ...state, item: next, target: sanitizeTarget(next.itemType, state.target) };
  };

  return (state, action) => {
    const { item, target } = state;
    switch (action.type) {
      case 'setItemType': {
        if (index.itemType(action.itemType) === undefined || action.itemType === item.itemType) return state;
        const next = { ...item, itemType: action.itemType };
        return { ...state, item: sanitizeItem(next), target: sanitizeTarget(action.itemType, target) };
      }
      case 'setRarity': {
        if (action.rarity === 'nonLegendary' && item.rows.length >= MAX_ROWS) return state;
        return { ...state, item: { ...item, rarity: action.rarity } };
      }
      case 'addRow': {
        if (item.rows.length >= MAX_ROWS || !legal(item.itemType, action.affix)) return state;
        if (item.rows.some((r) => r.affix === action.affix)) return state;
        return { ...state, item: withRows(item, [...item.rows, makeRow(action.affix)]) };
      }
      case 'setRowAffix': {
        const row = item.rows[action.index];
        if (row === undefined || !legal(item.itemType, action.affix)) return state;
        if (item.rows.some((r, i) => i !== action.index && r.affix === action.affix)) return state;
        return { ...state, item: withRows(item, replaceAt(item.rows, action.index, { ...row, affix: action.affix })) };
      }
      case 'removeRow': {
        if (!inRange(item.rows, action.index)) return state;
        return { ...state, item: withRows(item, removeAt(item.rows, action.index)) };
      }
      case 'toggleRowFlag': {
        const row = item.rows[action.index];
        if (row === undefined) return state;
        const on = !row[action.flag];
        let rows = replaceAt(item.rows, action.index, { ...row, [action.flag]: on });
        // The Occultist slot is single: enchanting one row clears the others.
        if (action.flag === 'enchanted' && on) rows = rows.map((r, i) => (i === action.index ? r : { ...r, enchanted: false }));
        return { ...state, item: withRows(item, rows) };
      }
      case 'addTargetAffix': {
        if (target.affixes.length >= MAX_ROWS || !legal(item.itemType, action.affix)) return state;
        if (target.affixes.some((t) => t.affix === action.affix)) return state;
        return { ...state, target: { affixes: [...target.affixes, { affix: action.affix, ga: false }] } };
      }
      case 'setTargetAffix': {
        const entry = target.affixes[action.index];
        if (entry === undefined || !legal(item.itemType, action.affix)) return state;
        if (target.affixes.some((t, i) => i !== action.index && t.affix === action.affix)) return state;
        return { ...state, target: { affixes: replaceAt(target.affixes, action.index, { ...entry, affix: action.affix }) } };
      }
      case 'removeTargetAffix': {
        if (!inRange(target.affixes, action.index)) return state;
        return { ...state, target: { affixes: removeAt(target.affixes, action.index) } };
      }
      case 'toggleTargetGa': {
        const entry = target.affixes[action.index];
        if (entry === undefined) return state;
        return { ...state, target: { affixes: replaceAt(target.affixes, action.index, { ...entry, ga: !entry.ga }) } };
      }
      case 'setAssumption': {
        const def = ASSUMPTIONS[action.id] as { choices: readonly { value: unknown }[] } | undefined;
        if (def === undefined || !def.choices.some((c) => c.value === action.value)) return state;
        return { ...state, assumptions: { ...state.assumptions, [action.id]: action.value } };
      }
      case 'setPrismCount': {
        if (index.prism(action.prism) === undefined) return state;
        return { ...state, inventory: { ...state.inventory, [action.prism]: normalizeCount(action.count) } };
      }
      case 'replaceItem':
        return replaceItem(state, action.item);
      case 'reportOutcome': {
        const replaced = replaceItem(state, action.item);
        const { prism } = action;
        if (replaced === state || prism === null || index.prism(prism) === undefined) return replaced;
        const count = state.inventory[prism];
        if (typeof count !== 'number') return replaced;
        return { ...replaced, inventory: { ...state.inventory, [prism]: Math.max(0, count - 1) } };
      }
      case 'reset':
        return initialState(index);
    }
  };
}
