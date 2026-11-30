// The printed route as the page shows it: a `Recipe` (the solver's straight
// recipe) turned into one short line per step, with Russian connecting text
// and English game names. Pure: the list component only lays it out.
//
// A step line states the craft (operation and prism) or the Occultist, the
// affixes it acts on, and when it is done:
// - remove: the craft on the named affixes, with a fixed count when it has one;
// - change: the craft on the named affixes, repeated until a wanted one drops;
// - add: the craft, what is needed, and the repair when something else drops;
// - lock: keep the wanted affix at the Occultist;
// - enchant: enchant a row at the Occultist until a wanted affix is offered.
// Only a step that can lose a kept affix carries a risk line, with the
// affixes and the loss chance. No brackets, no nested conditions.

import type { GameIndex } from '../data/gameData.ts';
import type { Recipe, RecipeApplies, RecipeCraft, RecipeStep, RecipeStepKind, RecipeWant } from '../solver/types.ts';
import { formatChance, operationName, prismName, quoted } from './format.ts';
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
  return craft.prism === null ? `${op} ${STRINGS.list.noPrism}` : `${op} + ${prismName(index, craft.prism)}`;
}

/** The affixes a step acts on: the starting item's own by name, then a rolled leftover, then the locked row. */
export function appliesText(applies: RecipeApplies): string {
  const parts: string[] = [];
  if (applies.named.length > 0) parts.push(quoted([...new Set(applies.named)]));
  if (applies.leftover) parts.push(STRINGS.recipe.leftover);
  if (applies.locked) parts.push(STRINGS.recipe.locked);
  return parts.length > 0 ? parts.join(', ') : STRINGS.recipe.leftover;
}

/** What a step aims at: one affix, "одно из …", or "N из …". */
export function wantText(want: RecipeWant): string {
  const names = quoted([...new Set(want.affixes)]);
  if (want.affixes.length <= 1) return names;
  return want.need <= 1 ? STRINGS.recipe.anyOf(names) : STRINGS.recipe.someOf(want.need, names);
}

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

/** One step as one plain line. */
export function stepText(index: GameIndex, step: RecipeStep): string {
  switch (step.kind) {
    case 'remove': {
      const line = `${craftText(index, requireCraft(step))}: ${appliesText(step.appliesTo)}`;
      return step.count === null ? line : `${line} — ${STRINGS.recipe.times(step.count)}`;
    }
    case 'change': {
      const craft = craftText(index, requireCraft(step));
      const line = `${craft}: ${appliesText(step.appliesTo)} — ${STRINGS.recipe.untilWant(wantText(requireWant(step)))}`;
      const repair = repairText(index, step, craft);
      return repair === null ? line : `${line}; ${repair}`;
    }
    case 'add': {
      const craft = craftText(index, requireCraft(step));
      const line = `${craft}: ${STRINGS.recipe.need(wantText(requireWant(step)))}`;
      const repair = repairText(index, step, craft);
      return repair === null ? line : `${line}; ${repair}`;
    }
    case 'lock':
      return `${STRINGS.list.occultist}: ${STRINGS.recipe.lock(wantText(requireWant(step)))}`;
    case 'enchant':
      return `${STRINGS.list.occultist}: ${STRINGS.recipe.enchant(appliesText(step.appliesTo), wantText(requireWant(step)))}`;
  }
}

/** The recipe as the page prints it, with the truncation line when the cap left steps out. */
export function recipeView(index: GameIndex, recipe: Recipe): RecipeView {
  const steps = recipe.steps.map((step) => ({
    kind: step.kind,
    text: stepText(index, step),
    risk: step.risk === null ? null : STRINGS.recipe.risk(quoted([...new Set(step.risk.affixes)]), formatChance(step.risk.lossChance)),
  }));
  return { steps, truncated: recipe.omittedSteps > 0 ? STRINGS.recipe.truncated(recipe.omittedSteps) : null };
}
