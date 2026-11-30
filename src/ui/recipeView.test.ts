import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { prismId } from '../rules/testUtil.ts';
import type { Recipe, RecipeCraft, RecipeStep } from '../solver/types.ts';
import { formatChance } from './format.ts';
import { recipeView, stepText } from './recipeView.ts';
import { STRINGS } from './strings.ru.ts';

const PROTECTOR = prismId("Protector's Tuning Prism");

const craft = (operation: RecipeCraft['operation'], prism: string | null = PROTECTOR): RecipeCraft => ({ recipe: `${operation}-recipe`, operation, prism });

function step(p: Partial<RecipeStep> & Pick<RecipeStep, 'kind'>): RecipeStep {
  return {
    craft: null,
    appliesTo: { named: [], leftover: false, locked: false },
    want: null,
    repair: null,
    count: null,
    expectedTries: 1,
    expectedOperations: 1,
    reachChance: 1,
    risk: null,
    ...p,
  };
}

const text = (s: RecipeStep): string => stepText(gameIndex, s);

describe('recipeView: one plain line per step', () => {
  it('remove: the craft on the named affixes, with a fixed count', () => {
    const s = step({ kind: 'remove', craft: craft('removeAffix'), appliesTo: { named: ['Maximum Life', 'Life on Kill'], leftover: false, locked: false }, count: 2 });
    expect(text(s)).toBe("Remove Affix + Protector's Tuning Prism: «Maximum Life», «Life on Kill» — 2 раза");
    // No prism, a rolled leftover, a count that varies.
    const leftover = step({ kind: 'remove', craft: craft('removeAffix', null), appliesTo: { named: [], leftover: true, locked: false } });
    expect(text(leftover)).toBe(`Remove Affix ${STRINGS.list.noPrism}: ${STRINGS.recipe.leftover}`);
    expect(text({ ...s, count: 1 })).toBe("Remove Affix + Protector's Tuning Prism: «Maximum Life», «Life on Kill» — 1 раз");
  });

  it('change: the craft on the named affixes until a wanted one drops', () => {
    const s = step({
      kind: 'change',
      craft: craft('chaoticReroll'),
      appliesTo: { named: ['Fire Resistance'], leftover: true, locked: false },
      want: { affixes: ['Armor', 'Maximum Life'], need: 1 },
    });
    expect(text(s)).toBe(`Chaotic Reroll + Protector's Tuning Prism: «Fire Resistance», ${STRINGS.recipe.leftover} — повторять, пока не выпадет одно из «Armor», «Maximum Life»`);
    const one = { ...s, want: { affixes: ['Armor'], need: 1 } };
    expect(text(one)).toContain('— повторять, пока не выпадет «Armor»');
    // A change with a repair of its own says what to do on a miss.
    const repaired = { ...one, repair: { kind: 'removeAndAdd' as const, craft: craft('removeAffix', null) } };
    expect(text(repaired)).toBe(
      `${text(one)}; если выпало другое — Remove Affix ${STRINGS.list.noPrism}, затем снова Chaotic Reroll + Protector's Tuning Prism`,
    );
  });

  it('add: what is needed, and the repair when something else drops', () => {
    const s = step({
      kind: 'add',
      craft: craft('addAffix'),
      want: { affixes: ['Armor', 'Maximum Life'], need: 1 },
      repair: { kind: 'reroll', craft: craft('focusedReroll') },
    });
    expect(text(s)).toBe(
      "Add Affix + Protector's Tuning Prism: нужно одно из «Armor», «Maximum Life»; если выпало другое — Focused Reroll + Protector's Tuning Prism, повторять, пока не выпадет нужное",
    );
    expect(text({ ...s, repair: null, want: { affixes: ['Armor'], need: 1 } })).toBe("Add Affix + Protector's Tuning Prism: нужно «Armor»");
    expect(text({ ...s, repair: null, want: { affixes: ['Armor', 'Maximum Life', 'Thorns'], need: 2 } })).toBe(
      "Add Affix + Protector's Tuning Prism: нужно 2 из «Armor», «Maximum Life», «Thorns»",
    );
  });

  it('lock: keep the wanted affix at the Occultist', () => {
    expect(text(step({ kind: 'lock', want: { affixes: ['Armor'], need: 1 } }))).toBe('Оккультист: закрепить «Armor»');
  });

  it('enchant: enchant a row until a wanted affix is offered', () => {
    const s = step({ kind: 'enchant', appliesTo: { named: ['Thorns'], leftover: false, locked: false }, want: { affixes: ['Armor'], need: 1 } });
    expect(text(s)).toBe('Оккультист: зачаровывать «Thorns», пока не предложат «Armor»');
    const locked = { ...s, appliesTo: { named: [], leftover: false, locked: true } };
    expect(text(locked)).toBe(`Оккультист: зачаровывать ${STRINGS.recipe.locked}, пока не предложат «Armor»`);
    const leftover = { ...s, appliesTo: { named: [], leftover: true, locked: false } };
    expect(text(leftover)).toBe(`Оккультист: зачаровывать ${STRINGS.recipe.leftover}, пока не предложат «Armor»`);
  });

  it('marks only a risky step, with its kept affixes and loss chance', () => {
    const safe = step({ kind: 'remove', craft: craft('removeAffix'), appliesTo: { named: ['Thorns'], leftover: false, locked: false }, count: 1 });
    const risky = { ...safe, risk: { affixes: ['Armor', 'Maximum Life'], lossChance: 0.125 } };
    const recipe: Recipe = { goal: ['Armor', 'Maximum Life'], steps: [safe, risky], omittedSteps: 0 };
    const view = recipeView(gameIndex, recipe);
    expect(view.steps.map((s) => s.kind)).toEqual(['remove', 'remove']);
    expect(view.steps[0]?.risk).toBeNull();
    expect(view.steps[1]?.risk).toBe(STRINGS.recipe.risk('«Armor», «Maximum Life»', formatChance(0.125)));
    expect(view.steps[1]?.risk).toContain(formatChance(0.125));
    expect(view.steps[1]?.text).toBe(text(risky));
    expect(view.truncated).toBeNull();
  });

  it('prints the truncation line when the cap left steps out', () => {
    const s = step({ kind: 'lock', want: { affixes: ['Armor'], need: 1 } });
    const view = recipeView(gameIndex, { goal: ['Armor'], steps: [s], omittedSteps: 5 });
    expect(view.truncated).toBe(STRINGS.recipe.truncated(5));
    expect(view.truncated).toContain('5 шагов');
    expect(STRINGS.recipe.truncated(1)).toContain('1 шаг.');
    expect(STRINGS.recipe.truncated(3)).toContain('3 шага.');
  });

  it('uses no brackets and no nested conditions', () => {
    const steps = [
      step({ kind: 'remove', craft: craft('removeAffix'), appliesTo: { named: ['Thorns'], leftover: true, locked: false }, count: 2 }),
      step({ kind: 'change', craft: craft('focusedReroll'), appliesTo: { named: ['Thorns'], leftover: false, locked: false }, want: { affixes: ['Armor'], need: 1 } }),
      step({ kind: 'add', craft: craft('addAffix'), want: { affixes: ['Armor', 'Thorns'], need: 1 }, repair: { kind: 'reroll', craft: craft('chaoticReroll') } }),
      step({ kind: 'lock', want: { affixes: ['Armor'], need: 1 } }),
      step({ kind: 'enchant', appliesTo: { named: ['Thorns'], leftover: false, locked: false }, want: { affixes: ['Armor'], need: 1 } }),
    ];
    for (const s of steps) {
      expect(text(s), s.kind).not.toMatch(/[()[\]]/);
      expect(text(s), s.kind).not.toContain('пока не выполнится');
    }
  });
});
