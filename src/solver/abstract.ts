// Abstract item states for the solver.
//
// The fixed context holds what no safe route changes: the item type, the
// target, the protected rows, the assumption settings and the available
// prisms. The live part of a state is the Legendary flag, where the Occultist
// slot sits (free, on a protected row or on a live row) and the multiset of
// non-protected rows, each an affix token.
//
// A target affix keeps its own identity as a token. Every other ("junk") affix
// is replaced by a junk class keyed by its prism set, family and category,
// with a capacity equal to the number of class members. Members of a class are
// interchangeable for every rule (prisms, family, category, no duplicates and
// target membership), so the abstraction is exact for what is possible. Class
// weights (the members' weights scaled by the unused share of the class) and
// the Occultist cost are estimates.
//
// The action model below mirrors src/rules/actions.ts on abstract states.

import type { RecipeData } from '../data/schema.ts';
import { groupedOfferChances, occultistCandidates, recipeAccepts, type Action, type RulesContext } from '../rules/actions.ts';
import { classifyRows } from '../rules/classify.ts';
import { MAX_ROWS, type ItemState, type Row, type Target } from '../rules/types.ts';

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
  /** A live row holding this token meets its target entry. */
  ready: boolean;
}

/** A protected row; it is never ready (classify.ts keeps the two apart). */
export interface ProtectedRow {
  /** The row as it was entered. */
  row: Row;
  token: number;
}

export interface AbstractContext {
  rules: RulesContext;
  itemType: string;
  target: Target;
  tokens: readonly Token[];
  /** Token id by affix display name, for every affix legal on the item type. */
  tokenOf: ReadonlyMap<string, number>;
  protectedRows: readonly ProtectedRow[];
  /** Prism ids the solve may use. */
  prisms: ReadonlySet<string>;
  /** Cube recipes whose prism is available (or that need none). */
  recipes: readonly RecipeData[];
  /** Tokens of the target entries that do not need a GA; -1 for an affix that is not legal. */
  goalTokens: readonly number[];
  /** Every must-be-GA target entry has a protected GA row. */
  gaEntriesMet: boolean;
}

export interface AbstractState {
  legendary: boolean;
  /** Index into `protectedRows` of the enchanted protected row, or null. */
  protectedSlot: number | null;
  /** Token of the enchanted live row, or null. */
  enchanted: number | null;
  /** Tokens of the non-enchanted live rows, sorted ascending. */
  live: readonly number[];
}

/** A row of an abstract state. Live rows with the same token and flag are interchangeable. */
export type RowRef = { kind: 'protected'; index: number } | { kind: 'live'; token: number; enchanted: boolean };

export interface AbstractRow {
  ref: RowRef;
  token: number;
  enchanted: boolean;
  protected: boolean;
  ready: boolean;
}

export type AbstractAction =
  | { kind: 'cube'; recipe: RecipeData }
  | { kind: 'occultist'; row: RowRef; into: number | 'keep' };

export interface AbstractOutcome {
  probability: number;
  /** The state after the outcome; null when a protected row changed. */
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
  /** No protected row in the source set and no protected row changed. */
  safe: boolean;
  protectedHits: readonly AbstractRowHit[];
  readyHits: readonly AbstractRowHit[];
  /** Estimated crafting operations per use (1 for a Cube craft). */
  expectedOperations: number;
  prism: string | null;
}

// --- Context ----------------------------------------------------------------

function sameRow(a: Row, b: Row): boolean {
  return a.affix === b.affix && a.ga === b.ga && a.manualProtect === b.manualProtect;
}

/**
 * The fixed context of a solve from a concrete state. Protected rows are
 * taken from the state as it is now; `prisms` lists the prisms the solve may use.
 */
export function buildContext(rules: RulesContext, state: ItemState, target: Target, prisms: Iterable<string>): AbstractContext {
  const { index, assumptions } = rules;
  const itemType = state.itemType;
  const legal = index.legalAffixes(itemType);
  const targetNames = new Set(target.affixes.map((t) => t.affix));
  const memberWeight = (w: number): number => (assumptions.weights === 'uniform' ? 1 : w);

  const tokens: Token[] = [];
  const tokenOf = new Map<string, number>();
  for (const t of target.affixes) {
    const a = legal.find((l) => l.name === t.affix);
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
      ready: !t.ga,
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
      ready: false,
    });
    for (const m of members) tokenOf.set(m, id);
  }

  const rowClasses = classifyRows(state, target);
  const protectedRows: ProtectedRow[] = [];
  state.rows.forEach((row, i) => {
    const c = rowClasses[i];
    if (c?.protected !== true) return;
    const token = tokenOf.get(row.affix);
    if (token === undefined) throw new Error(`affix ${row.affix} is not legal on ${itemType}`);
    protectedRows.push({ row, token });
  });

  const available = new Set(prisms);
  const goalTokens = target.affixes.filter((t) => !t.ga).map((t) => tokenOf.get(t.affix) ?? -1);
  const gaEntriesMet = target.affixes.filter((t) => t.ga).every((t) => protectedRows.some((p) => p.row.affix === t.affix && p.row.ga));
  return {
    rules,
    itemType,
    target,
    tokens,
    tokenOf,
    protectedRows,
    prisms: available,
    recipes: index.data.recipes.filter((r) => r.prism === null || available.has(r.prism)),
    goalTokens,
    gaEntriesMet,
  };
}

// --- States -----------------------------------------------------------------

export function stateKey(s: AbstractState): string {
  return `${s.legendary ? 'L' : 'n'}${s.protectedSlot ?? ''}|${s.enchanted ?? ''}|${s.live.join('.')}`;
}

/**
 * Bits per token field of a state code: enough for every token id plus one,
 * since a field holds token + 1 and 0 marks an empty field.
 */
export function stateCodeBits(actx: AbstractContext): number {
  const bits = Math.max(1, Math.ceil(Math.log2(actx.tokens.length + 1)));
  if (SLOT_BITS + 1 + (MAX_ROWS + 1) * bits > 53) throw new Error(`${actx.tokens.length} tokens do not fit a state code`);
  return bits;
}

/** Bits of the protected-slot field: the slot index + 1, or 0 for none. */
const SLOT_BITS = Math.ceil(Math.log2(MAX_ROWS + 1));
const SLOT_SPAN = 2 ** SLOT_BITS;
/** 2 ** bits for every token width a state code allows. */
const RADIX: readonly number[] = Array.from({ length: 53 }, (_, b) => 2 ** b);

/**
 * The state as one safe integer, a key equal for equal states only: from the
 * top, the Legendary bit, the protected slot + 1, the enchanted token + 1 and
 * up to MAX_ROWS live tokens + 1, sorted, empty fields last. `bits` comes from
 * `stateCodeBits` of the state's context.
 */
export function stateCode(s: AbstractState, bits: number): number {
  const radix = RADIX[bits] as number;
  let code = (s.legendary ? SLOT_SPAN : 0) + (s.protectedSlot === null ? 0 : s.protectedSlot + 1);
  code = code * radix + (s.enchanted === null ? 0 : s.enchanted + 1);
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
  const slot = rest % SLOT_SPAN;
  const live: number[] = [];
  for (const f of fields.slice(1)) if (f > 0) live.push(f - 1);
  const enchanted = fields[0] ?? 0;
  return {
    legendary: Math.floor(rest / SLOT_SPAN) === 1,
    protectedSlot: slot === 0 ? null : slot - 1,
    enchanted: enchanted === 0 ? null : enchanted - 1,
    live,
  };
}

/** The rows of a state: protected rows first, then the enchanted live row, then the other live rows. */
export function abstractRows(actx: AbstractContext, s: AbstractState): AbstractRow[] {
  const rows: AbstractRow[] = actx.protectedRows.map((p, index) => ({
    ref: { kind: 'protected', index },
    token: p.token,
    enchanted: s.protectedSlot === index,
    protected: true,
    ready: false,
  }));
  if (s.enchanted !== null) {
    rows.push({ ref: { kind: 'live', token: s.enchanted, enchanted: true }, token: s.enchanted, enchanted: true, protected: false, ready: tokenReady(actx, s.enchanted) });
  }
  for (const t of s.live) rows.push({ ref: { kind: 'live', token: t, enchanted: false }, token: t, enchanted: false, protected: false, ready: tokenReady(actx, t) });
  return rows;
}

function tokenReady(actx: AbstractContext, token: number): boolean {
  return actx.tokens[token]?.ready ?? false;
}

export function isAbstractGoal(actx: AbstractContext, s: AbstractState): boolean {
  if (!actx.gaEntriesMet) return false;
  return actx.goalTokens.every(
    (t) => t >= 0 && (s.enchanted === t || s.live.includes(t) || actx.protectedRows.some((p) => p.token === t)),
  );
}

/**
 * The abstract state of a concrete state under the context, or null when a
 * protected row of the context is no longer intact (its affix, GA or manual
 * mark changed).
 */
export function toAbstract(actx: AbstractContext, state: ItemState): AbstractState | null {
  if (state.itemType !== actx.itemType) throw new Error(`item type ${state.itemType} does not match the context (${actx.itemType})`);
  const used = new Set<number>();
  let protectedSlot: number | null = null;
  for (let i = 0; i < actx.protectedRows.length; i++) {
    const p = actx.protectedRows[i];
    const at = p === undefined ? -1 : state.rows.findIndex((r) => sameRow(r, p.row));
    if (at < 0) return null;
    used.add(at);
    if (state.rows[at]?.enchanted === true) protectedSlot = i;
  }
  let enchanted: number | null = null;
  const live: number[] = [];
  const classes = classifyRows(state, actx.target);
  state.rows.forEach((row, i) => {
    if (used.has(i)) return;
    if (classes[i]?.protected === true) throw new Error(`row ${row.affix} is protected but not in the context`);
    const token = actx.tokenOf.get(row.affix);
    if (token === undefined) throw new Error(`affix ${row.affix} is not legal on ${actx.itemType}`);
    if (row.enchanted) enchanted = token;
    else live.push(token);
  });
  live.sort((a, b) => a - b);
  return { legendary: state.rarity === 'legendary', protectedSlot, enchanted, live };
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

/** The state with a row removed; null for a protected row. */
function withoutRow(s: AbstractState, ref: RowRef): AbstractState | null {
  if (ref.kind === 'protected') return null;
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

/** Tokens an Occultist enchant of a row can offer, besides keeping the current affix. */
export function abstractOccultistCandidates(actx: AbstractContext, rows: readonly AbstractRow[], row: number): AbstractPoolEntry[] {
  return occultistCandidatesFrom(actx, rows, row, abstractPool(actx, rows, null, row));
}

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
  return ref.kind === 'protected' ? `p${ref.index}` : `${ref.enchanted ? 'e' : 'l'}${ref.token}`;
}

/** `rowRefKey` as a small integer: protected rows first, then two codes per token. */
function rowRefCode(ref: RowRef): number {
  return ref.kind === 'protected' ? ref.index : MAX_ROWS + 2 * ref.token + (ref.enchanted ? 1 : 0);
}

export function actionKey(a: AbstractAction): string {
  return a.kind === 'cube' ? `c:${a.recipe.id}` : `o:${rowRefKey(a.row)}:${a.into}`;
}

function hitList(rows: readonly AbstractRow[], chances: ReadonlyMap<number, number>, pick: (r: AbstractRow) => boolean): AbstractRowHit[] {
  const hits: AbstractRowHit[] = [];
  const codes: number[] = [];
  for (const [i, chance] of chances) {
    const r = rows[i];
    if (r === undefined || !pick(r)) continue;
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
  if (!recipeAccepts(recipe, s.legendary ? 'legendary' : 'nonLegendary')) return null;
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
    const legendary = s.legendary || n + 1 >= MAX_ROWS;
    draw(pool, 1, null, (t) => ({ legendary, protectedSlot: s.protectedSlot, enchanted: s.enchanted, live: insertSorted(s.live, t) }));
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
        outcomes.push({ probability: rowChance, sourceRow: r.ref, token: null, next: withoutRow(s, r.ref) });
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
      if (r.protected) draw(pool, rowChance, r.ref, () => null);
      else {
        const rest = removeOne(s.live, r.token);
        draw(pool, rowChance, r.ref, (t) => ({ legendary: s.legendary, protectedSlot: s.protectedSlot, enchanted: s.enchanted, live: insertSorted(rest, t) }));
      }
    }
  }

  const hitChance = actx.rules.assumptions.sourceRowProbability === 'worstCase' ? 1 : 1 / Math.max(1, sources.length);
  const chances = new Map(sources.map((i) => [i, hitChance]));
  const protectedHits = hitList(rows, chances, (r) => r.protected);
  return {
    action: { kind: 'cube', recipe },
    outcomes: mergeOutcomes(actx, outcomes),
    safe: protectedHits.length === 0,
    protectedHits,
    readyHits: hitList(rows, chances, (r) => r.ready),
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
  protectedHits: readonly AbstractRowHit[];
  readyHits: readonly AbstractRowHit[];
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
    protectedHits: hitList(sc.rows, chances, (x) => x.protected),
    readyHits: hitList(sc.rows, chances, (x) => x.ready),
  };
}

function analyzeOccultist(sc: StateScratch, s: AbstractState, i: number, into: number | 'keep', offer: Offer): AbstractActionAnalysis | null {
  const { rows } = sc;
  const r = rows[i];
  if (r === undefined) return null;
  let next: AbstractState | null;
  let expectedOperations = 1;
  if (into === 'keep') {
    if (r.ref.kind === 'protected') next = { ...s, protectedSlot: r.ref.index };
    else next = r.enchanted ? s : { ...s, enchanted: r.token, live: removeOne(s.live, r.token) };
  } else {
    const at = offer.candidates.findIndex((e) => e.token === into);
    if (at < 0) return null;
    expectedOperations = 1 / offer.chance(at);
    if (r.protected) next = null;
    else {
      const rest = withoutRow(s, r.ref);
      next = rest === null ? null : { ...rest, enchanted: into };
    }
  }
  const changes = into !== 'keep';
  const protectedHits = changes ? offer.protectedHits : NO_HITS;
  return {
    action: { kind: 'occultist', row: r.ref, into },
    outcomes: [{ probability: 1, sourceRow: r.ref, token: into === 'keep' ? r.token : into, next }],
    safe: protectedHits.length === 0,
    protectedHits,
    readyHits: changes ? offer.readyHits : NO_HITS,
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
  const slotFree = s.protectedSlot === null && s.enchanted === null;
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
  const slotFree = s.protectedSlot === null && s.enchanted === null;
  if (!slotFree && !r.enchanted) return null;
  const target = into === 'keep' ? 'keep' : Number(into);
  if (target !== 'keep' && !Number.isInteger(target)) return null;
  return analyzeOccultist(sc, s, i, target, occultistOffer(sc, i));
}

// --- Mapping between concrete and abstract actions --------------------------

/** Index of the concrete row an abstract row stands for; the first match for interchangeable live rows, -1 when none. */
export function concreteRowIndex(actx: AbstractContext, state: ItemState, ref: RowRef): number {
  const classes = classifyRows(state, actx.target);
  if (ref.kind === 'protected') {
    const p = actx.protectedRows[ref.index];
    return p === undefined ? -1 : state.rows.findIndex((r) => sameRow(r, p.row));
  }
  return state.rows.findIndex(
    (r, i) => classes[i]?.protected !== true && r.enchanted === ref.enchanted && actx.tokenOf.get(r.affix) === ref.token,
  );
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

