// Saving the planner session in localStorage. The key carries the data
// version, so a session saved against other game data is never read back.
// Anything unreadable (bad JSON, a wrong shape, an affix the data does not
// know) is discarded, and the page starts from a fresh state.

import type { GameIndex } from '../data/gameData.ts';
import { normalizeAssumptions } from '../rules/assumptions.ts';
import { MAX_ROWS, type ItemState, type Row, type TargetAffix } from '../rules/types.ts';
import type { InventoryInput, PlannerState } from './reducer.ts';

/** The subset of the Web Storage API the session uses. */
export interface SessionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

export const SESSION_KEY_PREFIX = 'd4-cube-planner:session:';
/** Format of the stored envelope; bumped when PlannerState changes shape. */
export const SESSION_FORMAT = 1;

export function sessionKey(index: GameIndex): string {
  return `${SESSION_KEY_PREFIX}${index.dataVersion}`;
}

interface Envelope {
  format: number;
  dataVersion: string;
  state: PlannerState;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

function parseRow(v: unknown): Row | null {
  if (!isRecord(v) || typeof v.affix !== 'string') return null;
  if (!isBool(v.ga) || !isBool(v.enchanted) || !isBool(v.manualProtect)) return null;
  return { affix: v.affix, ga: v.ga, enchanted: v.enchanted, manualProtect: v.manualProtect };
}

function parseItem(index: GameIndex, v: unknown): ItemState | null {
  if (!isRecord(v) || typeof v.itemType !== 'string' || index.itemType(v.itemType) === undefined) return null;
  if (v.rarity !== 'nonLegendary' && v.rarity !== 'legendary') return null;
  if (!Array.isArray(v.rows) || v.rows.length > MAX_ROWS) return null;
  const rows: Row[] = [];
  for (const raw of v.rows) {
    const row = parseRow(raw);
    if (row === null || index.variantFor(v.itemType, row.affix) === undefined) return null;
    if (rows.some((r) => r.affix === row.affix)) return null;
    rows.push(row);
  }
  if (rows.filter((r) => r.enchanted).length > 1) return null;
  if (rows.length >= MAX_ROWS && v.rarity !== 'legendary') return null;
  return { itemType: v.itemType, rarity: v.rarity, rows };
}

function parseTarget(index: GameIndex, itemType: string, v: unknown): TargetAffix[] | null {
  if (!isRecord(v) || !Array.isArray(v.affixes) || v.affixes.length > MAX_ROWS) return null;
  const affixes: TargetAffix[] = [];
  for (const raw of v.affixes) {
    if (!isRecord(raw) || typeof raw.affix !== 'string' || !isBool(raw.ga)) return null;
    if (index.variantFor(itemType, raw.affix) === undefined) return null;
    if (affixes.some((t) => t.affix === raw.affix)) return null;
    affixes.push({ affix: raw.affix, ga: raw.ga });
  }
  return affixes;
}

function parseInventory(index: GameIndex, v: unknown): InventoryInput | null {
  if (!isRecord(v)) return null;
  const inventory: Record<string, number | null> = {};
  for (const prism of index.prisms) {
    const count = v[prism.id];
    if (count === undefined || count === null) inventory[prism.id] = null;
    else if (typeof count === 'number' && Number.isInteger(count) && count >= 0) inventory[prism.id] = count;
    else return null;
  }
  return inventory;
}

/** The planner state in a stored string, or null when it is not a valid session for this data. */
export function parseSession(index: GameIndex, text: string): PlannerState | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.format !== SESSION_FORMAT || raw.dataVersion !== index.dataVersion || !isRecord(raw.state)) return null;
  const item = parseItem(index, raw.state.item);
  if (item === null) return null;
  const affixes = parseTarget(index, item.itemType, raw.state.target);
  if (affixes === null) return null;
  const inventory = parseInventory(index, raw.state.inventory);
  if (inventory === null) return null;
  return { item, target: { affixes }, assumptions: normalizeAssumptions(raw.state.assumptions), inventory };
}

export function serializeSession(index: GameIndex, state: PlannerState): string {
  const envelope: Envelope = { format: SESSION_FORMAT, dataVersion: index.dataVersion, state };
  return JSON.stringify(envelope);
}

/**
 * The saved session, or null. A corrupt session under the current key is
 * removed, as are sessions saved against other data versions. Storage
 * errors (disabled storage, privacy mode) count as "nothing saved".
 */
export function loadSession(storage: SessionStorage | null, index: GameIndex): PlannerState | null {
  if (storage === null) return null;
  try {
    const key = sessionKey(index);
    const stale: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k !== null && k.startsWith(SESSION_KEY_PREFIX) && k !== key) stale.push(k);
    }
    for (const k of stale) storage.removeItem(k);

    const text = storage.getItem(key);
    if (text === null) return null;
    const state = parseSession(index, text);
    if (state === null) storage.removeItem(key);
    return state;
  } catch {
    return null;
  }
}

/** Save the session; storage errors (quota, disabled storage) are ignored. */
export function saveSession(storage: SessionStorage | null, index: GameIndex, state: PlannerState): void {
  if (storage === null) return;
  try {
    storage.setItem(sessionKey(index), serializeSession(index, state));
  } catch {
    // Nothing to do: the session simply is not kept.
  }
}

/** The browser's localStorage, or null where it does not exist or is blocked. */
export function browserStorage(): SessionStorage | null {
  try {
    // Checking `window` first keeps Node (tests, server render) away from its own localStorage stub.
    return typeof window === 'undefined' || typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
