// Abstract item states for the solver.
//
// The fixed context holds what no route changes: the item type, its rarity
// (the player's choice; no operation changes it), the target, the assumption
// settings and the available prisms. A state is the token of the enchanted
// (Occultist) row, if any, and the multiset of the other rows' tokens.
//
// A target affix keeps its own identity as a token, and a row holding it is
// kept: an outcome that changes it goes to FAIL, and an action that can
// change it is not safe. That holds for a row that becomes kept along the way
// too, since every row is a token and kept-ness is the token's. Every other
// ("junk") affix is replaced by a junk class keyed by its prism set, family
// and category, with a capacity equal to the number of class members.
// Members of a class are interchangeable for every rule (prisms, family,
// category, no duplicates and target membership), so the abstraction is exact
// for what is possible. Class weights (the members' weights scaled by the
// unused share of the class) and the Occultist cost are estimates.
//
// The action model below mirrors src/rules/actions.ts on abstract states.

import type { RecipeData } from '../data/schema.ts';
import { groupedOfferChances, occultistCandidates, recipeAccepts, type Action, type RulesContext } from '../rules/actions.ts';
import { MAX_ROWS, type ItemState, type Rarity, type Target } from '../rules/types.ts';

export interface Token {
  id: number;
  kind: 'target' | 'junk';
  /** Target affix name, or a label of the junk class. */
  label: string;
  /** Affix display names in the token, sorted. */
  members: readonly string[];
  prisms: ReadonlySet<string>;
  family: string | null;
  category: number;
  /** Number of members. */
  capacity: number;
  /** Sum of the members' weights under the `weights` assumption. */
  weight: number;
  /** A row holding this token is kept: a target affix. */
  kept: boolean;
}

export interface AbstractContext {
  rules: RulesContext;
  itemType: string;
  /** The item's rarity, fixed for the whole solve: it gates the recipes. */
  rarity: Rarity;
  target: Target;
  tokens: readonly Token[];
  /** Token id by affix display name, for every affix legal on the item type. */
  tokenOf: ReadonlyMap<string, number>;
  /** Prism ids the solve may use. */
  prisms: ReadonlySet<string>;
  /** Cube recipes whose prism is available (or that need none). */
  recipes: readonly RecipeData[];
  /** Tokens of the target affixes; -1 for an affix that is not legal. */
  goalTokens: readonly number[];
}

export interface AbstractState {
  /** Token of the enchanted row, or null when the Occultist slot is free. */
  enchanted: number | null;
  /** Tokens of the non-enchanted rows, sorted ascending. */
  live: readonly number[];
}

/** A row of an abstract state. Rows with the same token and flag are interchangeable. */
export interface RowRef {
  token: number;
  enchanted: boolean;
}

export interface AbstractRow {
  ref: RowRef;
  token: number;
  enchanted: boolean;
  /** The token is a target affix. */
  kept: boolean;
}

export type AbstractAction =
  | { kind: 'cube'; recipe: RecipeData }
  | { kind: 'occultist'; row: RowRef; into: number | 'keep' };

export interface AbstractOutcome {
  probability: number;
  /** The state after the outcome; null when a kept row changed. */
  next: AbstractState | null;
  /** Row that changed; null for Add Affix. */
  sourceRow: RowRef | null;
  /** Token that rolled; null when the row was removed. */
  token: number | null;
}

export interface AbstractRowHit {
  row: RowRef;
  chance: number;
}

export interface AbstractActionAnalysis {
  action: AbstractAction;
  outcomes: readonly AbstractOutcome[];
  /** No kept row in the source set, so no outcome changes a kept row. */
  safe: boolean;
  keptHits: readonly AbstractRowHit[];
  /** Estimated crafting operations per use (1 for a Cube craft). */
  expectedOperations: number;
  prism: string | null;
}

// --- Context ----------------------------------------------------------------

/**
 * The fixed context of a solve on an item type: it depends on the item only
 * through its type and rarity. `prisms` lists the prisms the solve may use.
 */
export function buildContext(rules: RulesContext, state: ItemState, target: Target, prisms: Iterable<string>): AbstractContext {
  const { index, assumptions } = rules;
  const itemType = state.itemType;
  const legal = index.legalAffixes(itemType);
  const targetNames = new Set(target.affixes);
  const memberWeight = (w: number): number => (assumptions.weights === 'uniform' ? 1 : w);

  const tokens: Token[] = [];
  const tokenOf = new Map<string, number>();
  for (const affix of target.affixes) {
    const a = legal.find((l) => l.name === affix);
    if (a === undefined || tokenOf.has(a.name)) continue;
    const id = tokens.length;
    tokens.push({
      id,
      kind: 'target',
      label: a.name,
      members: [a.name],
      prisms: new Set(a.variant.prisms),
      family: a.variant.family,
      category: a.variant.category,
      capacity: 1,
      weight: memberWeight(a.variant.weight),
      kept: true,
    });
    tokenOf.set(a.name, id);
  }

  const classes = new Map<string, { prisms: string[]; family: string | null; category: number; members: string[]; weight: number }>();
  for (const a of legal) {
    if (targetNames.has(a.name)) continue;
    const prismList = [...a.variant.prisms].sort();
    const key = JSON.stringify([prismList, a.variant.family, a.variant.category]);
    let c = classes.get(key);
    if (c === undefined) {
      c = { prisms: prismList, family: a.variant.family, category: a.variant.category, members: [], weight: 0 };
      classes.set(key, c);
    }
    c.members.push(a.name);
    c.weight += memberWeight(a.variant.weight);
  }
  for (const c of [...classes.values()].sort((x, y) => (x.members[0] ?? '').localeCompare(y.members[0] ?? ''))) {
    const id = tokens.length;
    const members = [...c.members].sort();
    tokens.push({
      id,
      kind: 'junk',
      label: `junk(${c.category}|${c.family ?? '-'}|${c.prisms.join('+')})`,
      members,
      prisms: new Set(c.prisms),
      family: c.family,
      category: c.category,
      capacity: members.length,
      weight: c.weight,
      kept: false,
    });
    for (const m of members) tokenOf.set(m, id);
  }

  const available = new Set(prisms);
  return {
    rules,
    itemType,
    rarity: state.rarity,
    target,
    tokens,
    tokenOf,
    prisms: available,
    recipes: index.data.recipes.filter((r) => r.prism === null || available.has(r.prism)),
    goalTokens: target.affixes.map((affix) => tokenOf.get(affix) ?? -1),
  };
}

// --- States -----------------------------------------------------------------

export function stateKey(s: AbstractState): string {
  return `${s.enchanted ?? ''}|${s.live.join('.')}`;
}

/**
 * Bits per token field of a state code: enough for every token id plus one,
 * since a field holds token + 1 and 0 marks an empty field.
 */
export function stateCodeBits(actx: AbstractContext): number {
  const bits = Math.max(1, Math.ceil(Math.log2(actx.tokens.length + 1)));
  if ((MAX_ROWS + 1) * bits > 53) throw new Error(`${actx.tokens.length} tokens do not fit a state code`);
  return bits;
}

/** 2 ** bits for every token width a state code allows. */
const RADIX: readonly number[] = Array.from({ length: 53 }, (_, b) => 2 ** b);

/**
 * The state as one safe integer, a key equal for equal states only: from the
 * top, the enchanted token + 1 and up to MAX_ROWS live tokens + 1, sorted,
 * empty fields last. `bits` comes from `stateCodeBits` of the state's
 * context.
 */
export function stateCode(s: AbstractState, bits: number): number {
  const radix = RADIX[bits] as number;
  let code = s.enchanted === null ? 0 : s.enchanted + 1;
  const live = s.live;
  for (let i = 0; i < MAX_ROWS; i++) code = code * radix + (i < live.length ? (live[i] as number) + 1 : 0);
  return code;
}

/** The state a `stateCode` stands for. */
export function decodeStateCode(code: number, bits: number): AbstractState {
  const radix = 2 ** bits;
  const fields: number[] = [];
  let rest = code;
  for (let i = 0; i < MAX_ROWS + 1; i++) {
    fields.push(rest % radix);
    rest = Math.floor(rest / radix);
  }
  fields.reverse();
  const live: number[] = [];
  for (const f of fields.slice(1)) if (f > 0) live.push(f - 1);
  const enchanted = fields[0] ?? 0;
  return { enchanted: enchanted === 0 ? null : enchanted - 1, live };
}

/** The rows of a state: the enchanted row first, then the other rows. */
export function abstractRows(actx: AbstractContext, s: AbstractState): AbstractRow[] {
  const rows: AbstractRow[] = [];
  if (s.enchanted !== null) {
    rows.push({ ref: { token: s.enchanted, enchanted: true }, token: s.enchanted, enchanted: true, kept: tokenKept(actx, s.enchanted) });
  }
  for (const t of s.live) rows.push({ ref: { token: t, enchanted: false }, token: t, enchanted: false, kept: tokenKept(actx, t) });
  return rows;
}

function tokenKept(actx: AbstractContext, token: number): boolean {
  return actx.tokens[token]?.kept ?? false;
}

/** The state holds a kept row. */
export function hasKeptRow(actx: AbstractContext, s: AbstractState): boolean {
  if (s.enchanted !== null && tokenKept(actx, s.enchanted)) return true;
  return s.live.some((t) => tokenKept(actx, t));
}

export function isAbstractGoal(actx: AbstractContext, s: AbstractState): boolean {
  return actx.goalTokens.every((t) => t >= 0 && (s.enchanted === t || s.live.includes(t)));
}

/**
 * The abstract state of a concrete state under the context. Throws when the
 * item type or rarity differs from the context's or a row holds an affix
 * that is not legal on it.
 */
export function toAbstract(actx: AbstractContext, state: ItemState): AbstractState {
  if (state.itemType !== actx.itemType) throw new Error(`item type ${state.itemType} does not match the context (${actx.itemType})`);
  if (state.rarity !== actx.rarity) throw new Error(`rarity ${state.rarity} does not match the context (${actx.rarity})`);
  let enchanted: number | null = null;
  const live: number[] = [];
  for (const row of state.rows) {
    const token = actx.tokenOf.get(row.affix);
    if (token === undefined) throw new Error(`affix ${row.affix} is not legal on ${actx.itemType}`);
    if (row.enchanted) enchanted = token;
    else live.push(token);
  }
  live.sort((a, b) => a - b);
  return { enchanted, live };
}

// Both build packed arrays (push only), so every live list has the same
// element kind and the loops over them stay monomorphic.
function insertSorted(list: readonly number[], t: number): number[] {
  const out: number[] = [];
  let i = 0;
  for (; i < list.length && (list[i] as number) <= t; i++) out.push(list[i] as number);
  out.push(t);
  for (; i < list.length; i++) out.push(list[i] as number);
  return out;
}

function removeOne(list: readonly number[], t: number): number[] {
  const at = list.indexOf(t);
  const out: number[] = [];
  for (let i = 0; i < list.length; i++) if (i !== at) out.push(list[i] as number);
  return out;
}

/** The state with a row removed. */
function withoutRow(s: AbstractState, ref: RowRef): AbstractState {
  if (ref.enchanted) return { ...s, enchanted: null };
  return { ...s, live: removeOne(s.live, ref.token) };
}

// --- Pools ------------------------------------------------------------------

export interface AbstractPoolEntry {
  token: number;
  /** Members still available. */
  count: number;
  /** Estimated weight: the token weight scaled by the available share. */
  weight: number;
}

/**
 * Tokens a roll can produce, mirroring `drawPool`: the prism pool (or every
 * legal affix) without the members on the other rows and, under the
 * families assumption, without the families on the other rows.
 */
export function abstractPool(actx: AbstractContext, rows: readonly AbstractRow[], prism: string | null, replaced: number | null): AbstractPoolEntry[] {
  const usedCount = new Map<number, number>();
  const families = new Set<string>();
  rows.forEach((r, i) => {
    if (i === replaced) return;
    usedCount.set(r.token, (usedCount.get(r.token) ?? 0) + 1);
    const f = actx.tokens[r.token]?.family ?? null;
    if (f !== null) families.add(f);
  });
  const entries: AbstractPoolEntry[] = [];
  for (const t of actx.tokens) {
    if (prism !== null && !t.prisms.has(prism)) continue;
    const count = t.capacity - (usedCount.get(t.id) ?? 0);
    if (count <= 0) continue;
    if (actx.rules.assumptions.families && t.family !== null && families.has(t.family)) continue;
    entries.push({ token: t.id, count, weight: (t.weight * count) / t.capacity });
  }
  return entries;
}

// --- Occultist offer --------------------------------------------------------

/** Tokens an Occultist enchant of a row can offer from its `pool`, besides keeping the current affix. */
function occultistCandidatesFrom(actx: AbstractContext, rows: readonly AbstractRow[], row: number, pool: readonly AbstractPoolEntry[]): AbstractPoolEntry[] {
  const current = rows[row]?.token;
  const out: AbstractPoolEntry[] = [];
  for (const e of pool) {
    if (e.token !== current) {
      out.push(e);
      continue;
    }
    const count = e.count - 1;
    if (count <= 0) continue;
    const t = actx.tokens[e.token];
    out.push({ token: e.token, count, weight: t === undefined ? 0 : (t.weight * count) / t.capacity });
  }
  return out;
}

/**
 * What the actions of one state share: its rows and the roll pools, built
 * once per (prism, replaced row). The pools are read-only.
 */
interface StateScratch {
  actx: AbstractContext;
  rows: readonly AbstractRow[];
  pools: Map<string | null, (readonly AbstractPoolEntry[] | undefined)[]>;
}

function poolOf(sc: StateScratch, prism: string | null, replaced: number | null): readonly AbstractPoolEntry[] {
  let byRow = sc.pools.get(prism);
  if (byRow === undefined) {
    byRow = [];
    sc.pools.set(prism, byRow);
  }
  const at = replaced === null ? 0 : replaced + 1;
  let pool = byRow[at];
  if (pool === undefined) {
    pool = abstractPool(sc.actx, sc.rows, prism, replaced);
    byRow[at] = pool;
  }
  return pool;
}

// --- Actions ----------------------------------------------------------------

export function rowRefKey(ref: RowRef): string {
  return `${ref.enchanted ? 'e' : 'l'}${ref.token}`;
}

/** `rowRefKey` as a small integer: two codes per token. */
function rowRefCode(ref: RowRef): number {
  return 2 * ref.token + (ref.enchanted ? 1 : 0);
}

export function actionKey(a: AbstractAction): string {
  return a.kind === 'cube' ? `c:${a.recipe.id}` : `o:${rowRefKey(a.row)}:${a.into}`;
}

/** The kept rows among `chances` (row index to chance), interchangeable rows merged. */
function keptHitList(rows: readonly AbstractRow[], chances: ReadonlyMap<number, number>): AbstractRowHit[] {
  const hits: AbstractRowHit[] = [];
  const codes: number[] = [];
  for (const [i, chance] of chances) {
    const r = rows[i];
    if (r === undefined || !r.kept) continue;
    const code = rowRefCode(r.ref);
    const at = codes.indexOf(code);
    if (at >= 0) (hits[at] as AbstractRowHit).chance += chance;
    else {
      codes.push(code);
      hits.push({ row: r.ref, chance });
    }
  }
  return hits;
}

function analyzeCube(sc: StateScratch, s: AbstractState, recipe: RecipeData): AbstractActionAnalysis | null {
  if (!recipeAccepts(recipe, sc.actx.rarity)) return null;
  const { actx, rows } = sc;
  const outcomes: AbstractOutcome[] = [];
  const draw = (pool: readonly AbstractPoolEntry[], scale: number, sourceRow: RowRef | null, apply: (token: number) => AbstractState | null): void => {
    const total = pool.reduce((n, e) => n + e.weight, 0);
    for (const e of pool) outcomes.push({ probability: (scale * e.weight) / total, sourceRow, token: e.token, next: apply(e.token) });
  };

  let sources: number[] = [];
  if (recipe.operation === 'addAffix') {
    const n = rows.length;
    if (n >= MAX_ROWS) return null;
    const pool = poolOf(sc, recipe.prism, null);
    if (pool.length === 0) return null;
    draw(pool, 1, null, (t) => ({ enchanted: s.enchanted, live: insertSorted(s.live, t) }));
  } else {
    const prism = recipe.prism;
    sources = [];
    rows.forEach((r, i) => {
      if (!r.enchanted && (prism === null || actx.tokens[r.token]?.prisms.has(prism) === true)) sources.push(i);
    });
    if (sources.length === 0) return null;
    const rowChance = 1 / sources.length;
    for (const i of sources) {
      const r = rows[i];
      if (r === undefined) continue;
      if (recipe.operation === 'removeAffix') {
        outcomes.push({ probability: rowChance, sourceRow: r.ref, token: null, next: r.kept ? null : withoutRow(s, r.ref) });
        continue;
      }
      let pool: readonly AbstractPoolEntry[];
      if (recipe.operation === 'focusedReroll') {
        if (prism === null) return null;
        pool = poolOf(sc, prism, i);
      } else {
        pool = poolOf(sc, null, i);
        if (actx.rules.assumptions.chaoticDestination === 'differentCategory') {
          const category = actx.tokens[r.token]?.category;
          pool = pool.filter((e) => actx.tokens[e.token]?.category !== category);
        }
      }
      if (pool.length === 0) return null;
      // A reroll changes a kept row even when the same affix comes back.
      if (r.kept) draw(pool, rowChance, r.ref, () => null);
      else {
        const rest = removeOne(s.live, r.token);
        draw(pool, rowChance, r.ref, (t) => ({ enchanted: s.enchanted, live: insertSorted(rest, t) }));
      }
    }
  }

  const hitChance = actx.rules.assumptions.sourceRowProbability === 'worstCase' ? 1 : 1 / Math.max(1, sources.length);
  const chances = new Map(sources.map((i) => [i, hitChance]));
  const keptHits = keptHitList(rows, chances);
  return {
    action: { kind: 'cube', recipe },
    outcomes: mergeOutcomes(actx, outcomes),
    safe: keptHits.length === 0,
    keptHits,
    expectedOperations: 1,
    prism: recipe.prism,
  };
}

/** Outcomes with the same source row, token and next state merged into one; the outcomes are the caller's own and are updated in place. */
function mergeOutcomes(actx: AbstractContext, outcomes: readonly AbstractOutcome[]): AbstractOutcome[] {
  const span = actx.tokens.length + 1;
  const byKey = new Map<number, AbstractOutcome>();
  for (const o of outcomes) {
    const key = (o.sourceRow === null ? 0 : rowRefCode(o.sourceRow) + 1) * span + (o.token === null ? 0 : o.token + 1);
    const at = byKey.get(key);
    if (at !== undefined) at.probability += o.probability;
    else byKey.set(key, o);
  }
  return byKey.size === outcomes.length ? (outcomes as AbstractOutcome[]) : [...byKey.values()];
}

/** The Occultist offer of one row: its candidates and the chance of each being offered. */
interface Offer {
  candidates: readonly AbstractPoolEntry[];
  chance: (at: number) => number;
  /** Hits of an enchant that changes the row, shared (read-only) by every such enchant of the row. */
  keptHits: readonly AbstractRowHit[];
}

const NO_HITS: readonly AbstractRowHit[] = Object.freeze([]);

function occultistOffer(sc: StateScratch, i: number): Offer {
  const candidates = occultistCandidatesFrom(sc.actx, sc.rows, i, poolOf(sc, null, i));
  const counts = candidates.map((e) => e.count);
  const weights = candidates.map((e) => (e.count > 0 ? e.weight / e.count : 0));
  const chances = new Map([[i, 1]]);
  return {
    candidates,
    chance: groupedOfferChances(counts, weights, sc.actx.rules.assumptions.occultistOffer),
    keptHits: keptHitList(sc.rows, chances),
  };
}

function analyzeOccultist(sc: StateScratch, s: AbstractState, i: number, into: number | 'keep', offer: Offer): AbstractActionAnalysis | null {
  const { rows } = sc;
  const r = rows[i];
  if (r === undefined) return null;
  let next: AbstractState | null;
  let expectedOperations = 1;
  if (into === 'keep') {
    next = r.enchanted ? s : { ...s, enchanted: r.token, live: removeOne(s.live, r.token) };
  } else {
    const at = offer.candidates.findIndex((e) => e.token === into);
    if (at < 0) return null;
    expectedOperations = 1 / offer.chance(at);
    next = r.kept ? null : { ...withoutRow(s, r.ref), enchanted: into };
  }
  const changes = into !== 'keep';
  const keptHits = changes ? offer.keptHits : NO_HITS;
  return {
    action: { kind: 'occultist', row: r.ref, into },
    outcomes: [{ probability: 1, sourceRow: r.ref, token: into === 'keep' ? r.token : into, next }],
    safe: keptHits.length === 0,
    keptHits,
    expectedOperations,
    prism: null,
  };
}

/** Every legal abstract action on the state: each usable Cube recipe, then each Occultist enchant. */
export function enumerateAbstractActions(actx: AbstractContext, s: AbstractState): AbstractActionAnalysis[] {
  const rows = abstractRows(actx, s);
  const sc: StateScratch = { actx, rows, pools: new Map() };
  const result: AbstractActionAnalysis[] = [];
  for (const recipe of actx.recipes) {
    const a = analyzeCube(sc, s, recipe);
    if (a !== null) result.push(a);
  }
  const slotFree = s.enchanted === null;
  const seen = new Set<number>();
  rows.forEach((r, i) => {
    if (!slotFree && !r.enchanted) return;
    const code = rowRefCode(r.ref);
    if (seen.has(code)) return;
    seen.add(code);
    const offer = occultistOffer(sc, i);
    const keep = analyzeOccultist(sc, s, i, 'keep', offer);
    if (keep !== null) result.push(keep);
    for (const e of offer.candidates) {
      const a = analyzeOccultist(sc, s, i, e.token, offer);
      if (a !== null) result.push(a);
    }
  });
  return result;
}

/**
 * The abstract action with the given `actionKey` on the state, analysed
 * alone: equal to the matching entry of `enumerateAbstractActions`, or null
 * when the state has no such legal action. Following a plan computes only
 * the policy's action at each state this way.
 */
export function abstractActionByKey(actx: AbstractContext, s: AbstractState, key: string): AbstractActionAnalysis | null {
  const rows = abstractRows(actx, s);
  const sc: StateScratch = { actx, rows, pools: new Map() };
  if (key.startsWith('c:')) {
    const id = key.slice(2);
    const recipe = actx.recipes.find((r) => r.id === id);
    return recipe === undefined ? null : analyzeCube(sc, s, recipe);
  }
  const [kind, ref, into] = key.split(':');
  if (kind !== 'o' || ref === undefined || into === undefined) return null;
  const i = rows.findIndex((r) => rowRefKey(r.ref) === ref);
  const r = rows[i];
  if (r === undefined) return null;
  const slotFree = s.enchanted === null;
  if (!slotFree && !r.enchanted) return null;
  const target = into === 'keep' ? 'keep' : Number(into);
  if (target !== 'keep' && !Number.isInteger(target)) return null;
  return analyzeOccultist(sc, s, i, target, occultistOffer(sc, i));
}

// --- Mapping between concrete and abstract actions --------------------------

/** Index of the concrete row an abstract row stands for; the first match for interchangeable live rows, -1 when none. */
export function concreteRowIndex(actx: AbstractContext, state: ItemState, ref: RowRef): number {
  return state.rows.findIndex((r) => r.enchanted === ref.enchanted && actx.tokenOf.get(r.affix) === ref.token);
}

/**
 * The concrete action that carries out an abstract action on a concrete
 * state whose abstract state is the one the action was enumerated on. An
 * Occultist enchant into a junk class picks the heaviest member the
 * concrete offer can show.
 */
export function toConcreteAction(actx: AbstractContext, state: ItemState, action: AbstractAction): Action {
  if (action.kind === 'cube') return { kind: 'cube', operation: action.recipe.operation, recipe: action.recipe.id, prism: action.recipe.prism };
  const row = concreteRowIndex(actx, state, action.row);
  const current = state.rows[row];
  if (current === undefined) throw new Error(`no concrete row for ${rowRefKey(action.row)}`);
  if (action.into === 'keep') return { kind: 'occultist', row, affix: current.affix };
  const members = new Set(actx.tokens[action.into]?.members ?? []);
  const pick = occultistCandidates(actx.rules, state, row)
    .members.filter((m) => members.has(m.name))
    .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name))[0];
  if (pick === undefined) throw new Error(`no concrete affix for token ${action.into} on row ${row}`);
  return { kind: 'occultist', row, affix: pick.name };
}

