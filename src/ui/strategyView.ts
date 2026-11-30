// The printed route as the page shows it: a `Strategy` (the solver's
// decision list) turned into numbered item views with Russian connecting
// text and English game names. Pure: the list component only lays it out.
//
// Each item view states, in order, what to do (the operation with its prism,
// or the Occultist), the affixes it applies to, how often, what counts as
// success, and what to do otherwise. The shapes it recognises:
// - removal: Remove Affix on the named affixes, with a fixed count;
// - add: Add Affix with "any of" the aim, and the folded repair ("if
//   something else came up, Focused Reroll until it is one of them");
//   a later item on the same "any of" group asks for "one of the remaining
//   ones";
// - reroll in place: Focused or Chaotic Reroll until the row is one of the aim;
// - lock: keep a row at the Occultist ("the one you got" for a group);
// - enchant: enchant a row at the Occultist until a wanted affix is offered;
// - generic: anything else, with a "пока не выполнится" condition.
// A case the shape does not fold that comes before every exception (a guarded
// repair, or a repair beside exceptions) heads the item line ("если …: …;
// иначе: …"), so a non-exception case never takes a line of its own, as the
// size caps count it (`itemLines`). The exception cases form the item's
// sub-list "если …: …", in list order. Only an item that can lose a kept
// affix carries a risk mark, with the affixes and the loss chance. No
// per-outcome percentage is shown.

import type { GameIndex } from '../data/gameData.ts';
import type { ListAction, ListCase, ListCondition, ListItem, ListRow, Strategy } from '../solver/types.ts';
import { formatChance, formatEstimate, operationName, prismName, quoted } from './format.ts';
import { STRINGS } from './strings.ru.ts';

export type ListItemKind = 'removal' | 'add' | 'reroll' | 'lock' | 'enchant' | 'generic';

export interface ListCaseView {
  /** "если …: …", or "иначе: …" for a case without a condition. */
  text: string;
  exception: boolean;
}

export interface ListItemView {
  kind: ListItemKind;
  /** What to do: the operation and prism, or the Occultist and what to do there. */
  action: string;
  /** The affixes the item works on; null when the action or the aim already names them (the Occultist, Add Affix). */
  affixes: string | null;
  /** "2 раза", or the estimated operations of a step repeated until it works; null for a single step. */
  repeat: string | null;
  /** "может не понадобиться" when some routes never reach the item; null otherwise. */
  optional: string | null;
  /** What counts as success: "нужно любое из: …"; null when the action draws nothing wanted. */
  aim: string | null;
  /** Add only: the folded repair; null otherwise. */
  otherwise: string | null;
  /**
   * Cases checked first, printed at the head of the item line ("если …: …"),
   * the item's action following "иначе"; null when there are none. These are
   * the cases that are not exceptions and come before every exception case
   * (a repair not folded), so the item line and its exception sub-list keep
   * the list's order and its line count.
   */
  lead: string | null;
  /** Generic only: when the item is done; null otherwise. */
  until: string | null;
  /** The item's other cases, checked before its main action (after `lead`), in order. */
  cases: readonly ListCaseView[];
  /** The note above `cases`: they come first, or right after `lead`. */
  casesNote: string;
  /** Risky items only: the kept affixes the item can change and its loss chance. */
  risk: string | null;
}

export interface StrategyView {
  items: readonly ListItemView[];
  /** The line saying how much was left out, and when to re-plan (after one step when the first item was cut); null when nothing was. */
  truncated: string | null;
}

/**
 * Every name, once, in guillemets. None is hidden: the names decide a
 * condition, a row or a success, and the player checks them on the item.
 */
export function namesText(names: readonly string[]): string {
  return quoted([...new Set(names)]);
}

/** The starting item's own names first, then the other members. */
function namedFirst(named: readonly string[], affixes: readonly string[]): string[] {
  return [...named, ...affixes.filter((a) => !named.includes(a))];
}

/**
 * The row an Occultist action takes. The list takes the first of its row
 * classes found on an unlocked row, so with several classes the order is
 * printed: the first name found in the printed order is of that class.
 */
function rowText(row: ListRow): string {
  if (row.kind === 'locked') return STRINGS.list.lockedRow;
  const names = row.choices.flat();
  if (names.length === 1) return STRINGS.list.rowOf(namesText(names));
  return row.choices.length > 1 ? STRINGS.list.rowOfFirst(namesText(names)) : STRINGS.list.rowOfAny(namesText(names));
}

/** One action as a phrase: "Remove Affix + Protector's Tuning Prism", or what to do at the Occultist. */
export function actionText(index: GameIndex, action: ListAction, goal: readonly string[]): string {
  if (action.kind === 'cube') {
    const op = operationName(index, action.operation);
    return action.prism === null ? `${op} ${STRINGS.list.noPrism}` : `${op} + ${prismName(index, action.prism)}`;
  }
  const into = action.into;
  if (into === 'keep') {
    const names = action.row.kind === 'unlocked' ? action.row.choices.flat() : [];
    const got = names.length > 1 && names.every((n) => goal.includes(n));
    return `${STRINGS.list.occultist}: ${got ? STRINGS.list.keepGot(namesText(names)) : STRINGS.list.keep(rowText(action.row))}`;
  }
  const target = into.length === 1 ? namesText(into) : STRINGS.list.intoAny(namesText(into));
  return `${STRINGS.list.occultist}: ${STRINGS.list.enchant(rowText(action.row), target)}`;
}

function countSet(c: Extract<ListCondition, { kind: 'count' }>, index: GameIndex): string {
  if (c.group === 'unwanted') return c.prism === null ? STRINGS.list.cond.unwanted : STRINGS.list.cond.unwantedOf(prismName(index, c.prism));
  return STRINGS.list.cond.affixes(namesText(namedFirst(c.named, c.affixes)));
}

function grouped(c: ListCondition, index: GameIndex): string {
  const text = conditionText(index, c);
  return (c.kind === 'all' || c.kind === 'any') && c.of.length > 0 ? `(${text})` : text;
}

/** A condition as the player checks it on the item. */
export function conditionText(index: GameIndex, c: ListCondition): string {
  const t = STRINGS.list.cond;
  switch (c.kind) {
    case 'count': {
      const rows = c.rows === 'unlocked' ? t.unlocked : t.item;
      const set = countSet(c, index);
      if (c.max === 0) return t.none(rows, set);
      if (c.max === null) return c.min <= 1 ? t.atLeastOne(rows, set) : t.atLeast(rows, c.min, set);
      if (c.min === 0) return t.atMost(rows, c.max, set);
      return t.between(rows, c.min, c.max, set);
    }
    case 'locked':
      return t.locked(namesText(namedFirst(c.named, c.affixes)));
    case 'slotFree':
      return t.slotFree;
    case 'notFull':
      return t.notFull;
    case 'all':
      return c.of.length === 0 ? t.always : c.of.map((x) => grouped(x, index)).join(t.and);
    case 'any':
      return c.of.length === 0 ? t.never : c.of.map((x) => grouped(x, index)).join(t.or);
    case 'not': {
      const inner = c.of;
      if (inner.kind === 'notFull') return t.full;
      if (inner.kind === 'slotFree') return t.slotTaken;
      if (inner.kind === 'locked') return t.notLocked(namesText(namedFirst(inner.named, inner.affixes)));
      return t.not(grouped(inner, index));
    }
  }
}

function isCube(c: ListCase, ...ops: string[]): boolean {
  return c.action.kind === 'cube' && ops.includes(c.action.operation);
}

/** The item's shape, and its main case (the action the item line states), from the cases that are not exceptions. */
function shapeOf(item: ListItem): { kind: ListItemKind; main: ListCase; repair: ListCase | null } {
  const cases = item.cases;
  const base = cases.filter((c) => !c.exception);
  const last = base[base.length - 1] ?? cases[cases.length - 1];
  if (last === undefined) throw new Error('a list item without cases');
  const all = (test: (c: ListCase) => boolean): boolean => base.length > 0 && base.every(test);
  const add = base.find((c) => isCube(c, 'addAffix'));
  // A guarded repair stops where its shape does not say (a wanted affix on a row it can hit), and a repair beside
  // exception cases comes before them in the list, while a folded one reads as after them: either is printed
  // with its condition at the head of the item line instead. The item's `exception` mark decides, not the cases
  // it still holds: truncation can cut every exception case and keep the mark, and the item must read as before.
  if (add !== undefined && !item.guarded) {
    const others = base.filter((c) => c !== add);
    const repair = others.length === 1 && others[0] !== undefined && isCube(others[0], 'focusedReroll', 'chaoticReroll', 'removeAffix') ? others[0] : null;
    if (others.length === 0 || (repair !== null && !item.exception)) return { kind: 'add', main: add, repair };
  }
  if (base.length === 1) {
    if (all((c) => isCube(c, 'removeAffix'))) return { kind: 'removal', main: last, repair: null };
    if (all((c) => isCube(c, 'focusedReroll', 'chaoticReroll'))) return { kind: 'reroll', main: last, repair: null };
    if (all((c) => c.action.kind === 'occultist' && c.action.into === 'keep')) return { kind: 'lock', main: last, repair: null };
    if (all((c) => c.action.kind === 'occultist' && c.action.into !== 'keep')) return { kind: 'enchant', main: last, repair: null };
  }
  return { kind: 'generic', main: last, repair: null };
}

function aimKey(aim: readonly string[]): string {
  return JSON.stringify([...aim].sort());
}

function aimText(aim: readonly string[], seen: ReadonlySet<string>): string | null {
  if (aim.length === 0) return null;
  if (aim.length === 1) return STRINGS.list.aimOne(namesText(aim));
  return seen.has(aimKey(aim)) ? STRINGS.list.aimRemaining(namesText(aim)) : STRINGS.list.aimAny(namesText(aim));
}

function caseText(index: GameIndex, c: ListCase, goal: readonly string[]): string {
  const aim = c.aim.length === 0 ? '' : `; ${aimText(c.aim, new Set())}`;
  const action = `${actionText(index, c.action, goal)}${aim}`;
  return c.when === null ? STRINGS.list.caseOtherwise(action) : STRINGS.list.caseLine(conditionText(index, c.when), action);
}

function repeatText(item: ListItem, kind: ListItemKind): string | null {
  if (item.count !== null) return item.count > 1 ? STRINGS.list.times(item.count) : null;
  if (kind === 'lock' || !(item.reachChance > 0)) return null;
  const tries = item.expectedOperations / item.reachChance;
  return tries > 1 + 1e-9 ? STRINGS.list.tries(formatEstimate(tries)) : null;
}

/**
 * The item line states the item's `done` where nothing else on it says when to stop: a generic or guarded item, and
 * a removal or reroll repeated a varying number of times without an aim ("until it works" alone names no result).
 */
function statesDone(item: ListItem, kind: ListItemKind, main: ListCase): boolean {
  if (kind === 'generic' || item.guarded) return true;
  return (kind === 'removal' || kind === 'reroll') && main.aim.length === 0 && item.count === null;
}

function itemView(index: GameIndex, item: ListItem, goal: readonly string[], seen: ReadonlySet<string>): ListItemView {
  const { kind, main, repair } = shapeOf(item);
  const occultist = main.action.kind === 'occultist';
  const rest = item.cases.filter((c) => c !== main && c !== repair);
  const firstException = rest.findIndex((c) => c.exception);
  const lead = rest.slice(0, firstException < 0 ? rest.length : firstException);
  const cases = rest.slice(lead.length);
  return {
    kind,
    action: actionText(index, main.action, goal),
    affixes: occultist || kind === 'add' || item.shownAffixes.length === 0 ? null : namesText(item.shownAffixes),
    repeat: repeatText(item, kind),
    optional: item.reachChance < 1 - 1e-9 ? STRINGS.list.maySkip : null,
    aim: aimText(main.aim, seen),
    otherwise: repair === null ? null : STRINGS.list.otherwise(actionText(index, repair.action, goal), main.aim.length > 1),
    until: statesDone(item, kind, main) ? STRINGS.list.until(conditionText(index, item.done)) : null,
    lead: lead.length === 0 ? null : lead.map((c) => caseText(index, c, goal)).join('; '),
    cases: cases.map((c) => ({ text: caseText(index, c, goal), exception: c.exception })),
    casesNote: lead.length === 0 ? STRINGS.list.casesNote : STRINGS.list.casesNoteAfterLead,
    risk: item.risk === null ? null : STRINGS.list.risk(namesText(item.risk.affixes), formatChance(item.risk.lossChance)),
  };
}

/** The list as the page prints it, with the truncation line when the caps left anything out. */
export function strategyView(index: GameIndex, strategy: Strategy): StrategyView {
  const seen = new Set<string>();
  const items = strategy.items.map((item) => {
    const view = itemView(index, item, strategy.goal, seen);
    for (const c of item.cases) if (c.aim.length > 1) seen.add(aimKey(c.aim));
    return view;
  });
  const { omittedItems, omittedLines, omittedCases } = strategy;
  const truncated =
    omittedCases > 0
      ? STRINGS.list.truncatedCases(omittedItems, omittedLines, omittedCases)
      : omittedItems > 0 || omittedLines > 0
        ? STRINGS.list.truncated(omittedItems, omittedLines)
        : null;
  return { items, truncated };
}
