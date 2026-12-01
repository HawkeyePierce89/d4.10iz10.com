// The printed route as the page shows it: a `Recipe` (the solver's straight
// recipe) turned into one short line per step, with Russian connecting text
// and English game names. Pure: the list component only lays it out.
//
// A step line states the craft (operation and prism) or the Occultist, the
// affixes it acts on, and when it is done:
// - remove: the craft on the named affixes, with its fixed count, or
//   "repeat until all of them are gone";
// - change: the craft on the named affixes, repeated until a wanted one
//   drops, or what is needed and the repair when something else drops;
// - add: the craft, what is needed, and the repair when something else drops;
// - lock: keep the wanted affix at the Occultist;
// - enchant: enchant a row at the Occultist until a wanted affix is offered.
// A step repeated a varying number of times ends with its average number of
// tries, one short number.
//
// Naming: an affix of the starting item is named; an affix a roll left is
// "выпавшее свойство"; the one unwanted row a single-row step acts on, when
// earlier rolls decide which it is, is "лишнее свойство"; the wanted affix an
// "any of" step obtained is "полученное свойство".
//
// Only a step that can lose a kept affix carries a risk line, with the
// affixes and the loss chance. No brackets, no "(оценка)", no conditions
// joined by "и" or "или", no nested lists: the verdict block says that the
// figures are estimates.

import type { GameIndex } from '../data/gameData.ts';
import type { Recipe, RecipeApplies, RecipeCraft, RecipeStep, RecipeStepKind, RecipeWant } from '../solver/types.ts';
import { formatNumber, formatPercent, operationName, prismName, quoted } from './format.ts';
import { STRINGS } from './strings.ru.ts';

export interface RecipeStepView {
  kind: RecipeStepKind;
  /** The step as one plain line. */
  text: string;
  /** Risky steps only: the kept affixes the step can change and its loss chance; null otherwise. */
  risk: string | null;
}

export interface RecipeView {
  steps: readonly RecipeStepView[];
  /** The line saying how many steps were left out, and to re-plan after the shown ones; null when none was. */
  truncated: string | null;
}

/** A craft as a phrase: "Remove Affix + Protector's Tuning Prism", or "Remove Affix без призмы". */
export function craftText(index: GameIndex, craft: RecipeCraft): string {
  const op = operationName(index, craft.operation);
  return craft.prism === null ? `${op} ${STRINGS.recipe.noPrism}` : `${op} + ${prismName(index, craft.prism)}`;
}

/** The affixes a step that can act on several rows acts on: the starting item's own by name, then a rolled leftover, then the locked row. */
export function appliesText(applies: RecipeApplies): string {
  const parts: string[] = [];
  if (applies.named.length > 0) parts.push(quoted([...new Set(applies.named)]));
  if (applies.leftover) parts.push(STRINGS.recipe.leftover);
  if (applies.locked) parts.push(STRINGS.recipe.locked);
  return parts.length > 0 ? parts.join(', ') : STRINGS.recipe.leftover;
}

/**
 * The one row a single-row step (an enchant) acts on: the starting affix or
 * the locked row when it can only be that one; otherwise the unwanted affix
 * earlier rolls left, "лишнее свойство", never a list of what it could be.
 */
export function rowText(applies: RecipeApplies): string {
  const named = [...new Set(applies.named)];
  // An enchant of the locked row that names a starting affix names what that
  // row holds: the two are one row, not two options.
  const lockedOnly = applies.locked && named.length === 0;
  const options = named.length + (applies.leftover ? 1 : 0) + (lockedOnly ? 1 : 0);
  if (options === 1 && named.length === 1) return quoted(named);
  if (options === 1 && lockedOnly) return STRINGS.recipe.locked;
  if (options === 1 && applies.leftover) return STRINGS.recipe.leftover;
  return STRINGS.recipe.extra;
}

/** What a step aims at: one affix, "одно из …", or "N из …". */
export function wantText(want: RecipeWant): string {
  const names = quoted([...new Set(want.affixes)]);
  if (want.affixes.length <= 1) return names;
  return want.need <= 1 ? STRINGS.recipe.anyOf(names) : STRINGS.recipe.someOf(want.need, names);
}

/** The aim needs several wanted affixes on the item at once. */
const holdsSeveral = (want: RecipeWant): boolean => want.need > 1 && want.affixes.length > 1;

function requireCraft(step: RecipeStep): RecipeCraft {
  if (step.craft === null) throw new Error(`a ${step.kind} step without a craft`);
  return step.craft;
}

function requireWant(step: RecipeStep): RecipeWant {
  if (step.want === null) throw new Error(`a ${step.kind} step without an aim`);
  return step.want;
}

function repairText(index: GameIndex, step: RecipeStep, craft: string): string | null {
  if (step.repair === null) return null;
  const repair = craftText(index, step.repair.craft);
  return step.repair.kind === 'reroll' ? STRINGS.recipe.repairReroll(repair) : STRINGS.recipe.repairRemoveAndAdd(repair, craft);
}

/** "нужно …" for an aim. */
function needText(want: RecipeWant): string {
  return holdsSeveral(want) ? STRINGS.recipe.needHolds(wantText(want)) : STRINGS.recipe.need(wantText(want));
}

/** "повторять, пока не выпадет …" for an aim. */
function untilText(want: RecipeWant): string {
  return holdsSeveral(want) ? STRINGS.recipe.untilHolds(wantText(want)) : STRINGS.recipe.untilWant(wantText(want));
}

/**
 * How many crafts a Cube step takes: its fixed count when it repeats, its
 * average when that varies, nothing for a single craft.
 */
function triesSuffix(step: RecipeStep): string {
  if (step.count === null) return step.expectedTries > 1 ? ` — ${STRINGS.recipe.average(formatNumber(step.expectedTries))}` : '';
  return step.count > 1 ? ` — ${STRINGS.recipe.times(step.count)}` : '';
}

/** One step as one plain line. */
export function stepText(index: GameIndex, step: RecipeStep): string {
  switch (step.kind) {
    case 'remove': {
      const line = `${craftText(index, requireCraft(step))}: ${appliesText(step.appliesTo)}`;
      if (step.count !== null) return `${line} — ${STRINGS.recipe.times(step.count)}`;
      const average = step.expectedTries > 1 ? `, ${STRINGS.recipe.average(formatNumber(step.expectedTries))}` : '';
      return `${line} — ${STRINGS.recipe.removeAll}${average}`;
    }
    case 'change': {
      const craft = craftText(index, requireCraft(step));
      const want = requireWant(step);
      const repair = repairText(index, step, craft);
      const line = `${craft}: ${appliesText(step.appliesTo)} — ${repair === null ? untilText(want) : `${needText(want)}; ${repair}`}`;
      return `${line}${triesSuffix(step)}`;
    }
    case 'add': {
      const craft = craftText(index, requireCraft(step));
      const repair = repairText(index, step, craft);
      const line = `${craft}: ${needText(requireWant(step))}`;
      return `${repair === null ? line : `${line}; ${repair}`}${triesSuffix(step)}`;
    }
    case 'lock': {
      // A lock right after an "any of" step keeps whichever wanted affix it obtained.
      const want = requireWant(step);
      const what = want.affixes.length > 1 ? STRINGS.recipe.obtained : wantText(want);
      return `${STRINGS.recipe.occultist}: ${STRINGS.recipe.lock(what)}`;
    }
    case 'enchant': {
      const line = `${STRINGS.recipe.occultist}: ${STRINGS.recipe.enchant(rowText(step.appliesTo), wantText(requireWant(step)))}`;
      // An enchant counts once, but its expected tries count the offers it waits for.
      return step.expectedTries > 1 ? `${line} — ${STRINGS.recipe.average(formatNumber(step.expectedTries))}` : line;
    }
  }
}

/** A risky step's mark: the kept affixes it can change and its loss chance; null for a safe step. */
export function riskText(step: RecipeStep): string | null {
  if (step.risk === null) return null;
  return STRINGS.recipe.risk(quoted([...new Set(step.risk.affixes)]), formatPercent(step.risk.lossChance));
}

/** The recipe as the page prints it, with the truncation line when the cap left steps out. */
export function recipeView(index: GameIndex, recipe: Recipe): RecipeView {
  const steps = recipe.steps.map((step) => ({ kind: step.kind, text: stepText(index, step), risk: riskText(step) }));
  return { steps, truncated: recipe.omittedSteps > 0 ? STRINGS.recipe.truncated(recipe.omittedSteps) : null };
}
