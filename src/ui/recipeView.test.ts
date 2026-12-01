import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { prismId } from '../rules/testUtil.ts';
import { CASES } from '../solver/regressionCases.ts';
import { solve } from '../solver/solve.ts';
import type { Recipe, RecipeCraft, RecipeStep } from '../solver/types.ts';
import { formatPercent } from './format.ts';
import { recipeView, rowText, stepText } from './recipeView.ts';
import { STRINGS } from './strings.ru.ts';
import { FORBIDDEN_IN_LIST } from './testRecipe.ts';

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
const applies = (named: string[], leftover = false, locked = false): RecipeStep['appliesTo'] => ({ named, leftover, locked });


describe('recipeView: one plain line per step', () => {
  it('remove: the craft on the named affixes, with a fixed count, or until all of them are gone', () => {
    const s = step({ kind: 'remove', craft: craft('removeAffix'), appliesTo: applies(['Maximum Life', 'Life on Kill']), count: 2, expectedTries: 2 });
    expect(text(s)).toBe("Remove Affix + Protector's Tuning Prism: «Maximum Life», «Life on Kill» — 2 раза");
    expect(text({ ...s, count: 1 })).toBe("Remove Affix + Protector's Tuning Prism: «Maximum Life», «Life on Kill» — 1 раз");
    // No prism, a rolled leftover, a count that varies: the average, one short number.
    const leftover = step({ kind: 'remove', craft: craft('removeAffix', null), appliesTo: applies(['Thorns'], true), expectedTries: 2.25 });
    expect(text(leftover)).toBe(`Remove Affix без призмы: «Thorns», ${STRINGS.recipe.leftover} — повторять, пока все они не уйдут, в среднем 2,3`);
  });

  it('change: repeated until a wanted affix drops, or what is needed and the repair', () => {
    const s = step({
      kind: 'change',
      craft: craft('chaoticReroll'),
      appliesTo: applies(['Fire Resistance'], true),
      want: { affixes: ['Armor', 'Maximum Life'], need: 1 },
      expectedTries: 3.5,
    });
    expect(text(s)).toBe(
      `Chaotic Reroll + Protector's Tuning Prism: «Fire Resistance», ${STRINGS.recipe.leftover} — повторять, пока не выпадет одно из «Armor», «Maximum Life» — в среднем 3,5`,
    );
    expect(text({ ...s, want: { affixes: ['Armor'], need: 1 } })).toContain('— повторять, пока не выпадет «Armor» — в среднем 3,5');
    // Several wanted affixes needed at once: the item must hold that many.
    expect(text({ ...s, want: { affixes: ['Armor', 'Maximum Life', 'Thorns'], need: 2 } })).toContain(
      '— повторять, пока на предмете не будет 2 из «Armor», «Maximum Life», «Thorns» — в среднем 3,5',
    );
    // With a repair, the own craft is done once: the line says what is needed, then the repair.
    const repaired = { ...s, want: { affixes: ['Armor'], need: 1 }, repair: { kind: 'reroll' as const, craft: craft('focusedReroll') } };
    expect(text(repaired)).toBe(
      `Chaotic Reroll + Protector's Tuning Prism: «Fire Resistance», ${STRINGS.recipe.leftover} — нужно «Armor»; если выпало другое — Focused Reroll + Protector's Tuning Prism, повторять, пока не выпадет нужное — в среднем 3,5`,
    );
    expect(text(repaired)).not.toContain('повторять, пока не выпадет «Armor»');
  });

  it('add: what is needed, and the repair when something else drops', () => {
    const s = step({
      kind: 'add',
      craft: craft('addAffix'),
      want: { affixes: ['Armor', 'Maximum Life'], need: 1 },
      repair: { kind: 'reroll', craft: craft('focusedReroll') },
      expectedTries: 2.6,
    });
    expect(text(s)).toBe(
      "Add Affix + Protector's Tuning Prism: нужно одно из «Armor», «Maximum Life»; если выпало другое — Focused Reroll + Protector's Tuning Prism, повторять, пока не выпадет нужное — в среднем 2,6",
    );
    const removeAndAdd = { ...s, want: { affixes: ['Armor'], need: 1 }, repair: { kind: 'removeAndAdd' as const, craft: craft('removeAffix') }, count: 1, expectedTries: 1 };
    expect(text(removeAndAdd)).toBe(
      "Add Affix + Protector's Tuning Prism: нужно «Armor»; если выпало другое — Remove Affix + Protector's Tuning Prism, затем снова Add Affix + Protector's Tuning Prism; повторять, пока не выпадет нужное",
    );
    // A fixed count above one is said as such.
    expect(text({ ...removeAndAdd, count: 3, expectedTries: 3 })).toMatch(/ — 3 раза$/);
    expect(text({ ...s, want: { affixes: ['Armor', 'Maximum Life', 'Thorns'], need: 2 } })).toContain('на предмете нужно 2 из «Armor», «Maximum Life», «Thorns»;');
  });

  it('lock: keep the wanted affix, or the one an "any of" step obtained', () => {
    expect(text(step({ kind: 'lock', want: { affixes: ['Armor'], need: 1 }, count: 1 }))).toBe('Оккультист: закрепить «Armor»');
    const any = text(step({ kind: 'lock', want: { affixes: ['Armor', 'Thorns'], need: 1 }, count: 1 }));
    expect(any).toBe(`Оккультист: закрепить ${STRINGS.recipe.obtained}`);
    expect(any).toBe('Оккультист: закрепить полученное свойство');
  });

  it('enchant: one row until a wanted affix is offered, with the average tries', () => {
    const s = step({ kind: 'enchant', appliesTo: applies(['Thorns']), want: { affixes: ['Armor'], need: 1 }, count: 1, expectedTries: 8.13 });
    expect(text(s)).toBe('Оккультист: зачаровывать «Thorns», пока не предложат «Armor» — в среднем 8,1');
    expect(text({ ...s, appliesTo: applies([], false, true) })).toBe(`Оккультист: зачаровывать ${STRINGS.recipe.locked}, пока не предложат «Armor» — в среднем 8,1`);
    expect(text({ ...s, appliesTo: applies([], true) })).toBe(`Оккультист: зачаровывать ${STRINGS.recipe.leftover}, пока не предложат «Armor» — в среднем 8,1`);
    // The row earlier rolls decide: the unwanted affix left, never a list of what it could be.
    expect(text({ ...s, appliesTo: applies(['Thorns', 'Life on Kill'], true) })).toBe('Оккультист: зачаровывать лишнее свойство, пока не предложат «Armor» — в среднем 8,1');
    expect(text({ ...s, expectedTries: 1 })).toBe('Оккультист: зачаровывать «Thorns», пока не предложат «Armor»');
    expect(text({ ...s, appliesTo: applies(['Thorns'], false, true) })).toBe('Оккультист: зачаровывать «Thorns», пока не предложат «Armor» — в среднем 8,1');
  });

  it('rowText names one row: the starting affix, the locked row, a leftover, or the extra affix', () => {
    expect(rowText(applies(['Thorns']))).toBe('«Thorns»');
    expect(rowText(applies(['Thorns', 'Thorns']))).toBe('«Thorns»');
    expect(rowText(applies([], false, true))).toBe(STRINGS.recipe.locked);
    expect(rowText(applies([], true))).toBe(STRINGS.recipe.leftover);
    // The locked row still holding its starting affix: one row, named.
    expect(rowText(applies(['Thorns'], false, true))).toBe('«Thorns»');
    // The locked row holding its starting affix or one rolled along the way.
    expect(rowText(applies(['Thorns'], true, true))).toBe(STRINGS.recipe.extra);
    expect(rowText(applies([]))).toBe(STRINGS.recipe.extra);
  });

  it('marks only a risky step, with its kept affixes and loss chance, without the estimate label', () => {
    const safe = step({ kind: 'remove', craft: craft('removeAffix'), appliesTo: applies(['Thorns']), count: 1 });
    const risky = { ...safe, risk: { affixes: ['Armor', 'Maximum Life'], lossChance: 0.125 } };
    const recipe: Recipe = { goal: ['Armor', 'Maximum Life'], steps: [safe, risky], omittedSteps: 0 };
    const view = recipeView(gameIndex, recipe);
    expect(view.steps.map((s) => s.kind)).toEqual(['remove', 'remove']);
    expect(view.steps[0]?.risk).toBeNull();
    expect(view.steps[1]?.risk).toBe('Риск: этот шаг может изменить «Armor», «Maximum Life»; шанс потери на этом шаге ≈ 12,5 %');
    expect(view.steps[1]?.risk).toBe(STRINGS.recipe.risk('«Armor», «Maximum Life»', formatPercent(0.125)));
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

  it('uses none of the forbidden wordings for any step kind', () => {
    const steps = [
      step({ kind: 'remove', craft: craft('removeAffix'), appliesTo: applies(['Thorns'], true), count: 2 }),
      step({ kind: 'remove', craft: craft('removeAffix', null), appliesTo: applies(['Thorns'], true, true), expectedTries: 3 }),
      step({ kind: 'change', craft: craft('focusedReroll'), appliesTo: applies(['Thorns']), want: { affixes: ['Armor'], need: 1 }, expectedTries: 2 }),
      step({ kind: 'change', craft: craft('chaoticReroll'), appliesTo: applies(['Thorns'], true), want: { affixes: ['Armor', 'Thorns'], need: 2 }, repair: { kind: 'removeAndAdd', craft: craft('removeAffix') } }),
      step({ kind: 'add', craft: craft('addAffix'), want: { affixes: ['Armor', 'Thorns'], need: 1 }, repair: { kind: 'reroll', craft: craft('chaoticReroll') } }),
      step({ kind: 'lock', want: { affixes: ['Armor', 'Thorns'], need: 1 } }),
      step({ kind: 'enchant', appliesTo: applies(['Thorns', 'Life on Kill'], true), want: { affixes: ['Armor'], need: 1 }, expectedTries: 9 }),
    ];
    const view = recipeView(gameIndex, { goal: ['Armor', 'Thorns'], steps: steps.map((s) => ({ ...s, risk: { affixes: ['Armor'], lossChance: 0.3 } })), omittedSteps: 0 });
    for (const s of view.steps) {
      for (const pattern of FORBIDDEN_IN_LIST) {
        expect(s.text, `${s.kind}: ${String(pattern)}`).not.toMatch(pattern);
        expect(s.risk ?? '', `${s.kind} risk: ${String(pattern)}`).not.toMatch(pattern);
      }
    }
  });
});

describe("the player's ring (case 8), every prism at hand", () => {
  const ring = CASES.rareRing;
  const result = solve(ring.state, ring.target, DEFAULT_ASSUMPTIONS, ring.inventory, { checkDependence: false });
  const recipe = result.recipe;
  if (recipe === null) throw new Error('no recipe for the ring');
  const prism = (name: string): string => prismId(name);

  it('prints at most 12 steps, whole, ending at the target', () => {
    expect(result.verdict).toBe('risky');
    expect(recipe.steps.length).toBeLessThanOrEqual(12);
    expect(recipe.omittedSteps).toBe(0);
    expect([...recipe.goal].sort()).toEqual([...ring.target.affixes].sort());
    // The last step produces the last missing target affix.
    const last = recipe.steps[recipe.steps.length - 1];
    expect(last?.want?.affixes.every((a) => recipe.goal.includes(a))).toBe(true);
  });

  it('pins the steps in order: operation, prism, affixes', () => {
    const pinned = recipe.steps.map((s) => ({
      kind: s.kind,
      operation: s.craft?.operation ?? 'occultist',
      prism: s.craft?.prism ?? null,
      applies: s.appliesTo.named,
      want: s.want?.affixes ?? [],
      repair: s.repair === null ? null : `${s.repair.kind}:${s.repair.craft.operation}:${s.repair.craft.prism ?? ''}`,
    }));
    const AIM = ['Critical Strike Chance', 'Critical Strike Damage Multiplier', 'Vulnerable Damage Multiplier'];
    expect(pinned).toEqual([
      { kind: 'enchant', operation: 'occultist', prism: null, applies: ['Maximum Life'], want: ['Critical Strike Damage Multiplier'], repair: null },
      { kind: 'remove', operation: 'removeAffix', prism: prism("Protector's Tuning Prism"), applies: ['Life on Kill', 'Fire Resistance'], want: [], repair: null },
      { kind: 'change', operation: 'focusedReroll', prism: prism('Aggressive Tuning Prism'), applies: ['Strength'], want: AIM, repair: null },
      { kind: 'add', operation: 'addAffix', prism: prism('Aggressive Tuning Prism'), applies: [], want: AIM, repair: `reroll:focusedReroll:${prism('Aggressive Tuning Prism')}` },
      { kind: 'add', operation: 'addAffix', prism: prism('Pragmatic Tuning Prism'), applies: [], want: ['Cooldown Reduction'], repair: `reroll:focusedReroll:${prism('Pragmatic Tuning Prism')}` },
    ]);
  });

  it('starts by removing or changing the four unwanted affixes', () => {
    const firstAdd = recipe.steps.findIndex((s) => s.kind === 'add' || s.kind === 'lock');
    const opening = recipe.steps.slice(0, firstAdd);
    expect(opening.every((s) => s.kind === 'remove' || s.kind === 'change' || s.kind === 'enchant')).toBe(true);
    expect(opening.flatMap((s) => s.appliesTo.named).sort()).toEqual(['Fire Resistance', 'Life on Kill', 'Maximum Life', 'Strength']);
  });

  it('reads as the player wants it: one short line per step', () => {
    const view = recipeView(gameIndex, recipe);
    expect(view.steps.map((s) => s.text)).toEqual([
      'Оккультист: зачаровывать «Maximum Life», пока не предложат «Critical Strike Damage Multiplier» — в среднем 8,1',
      "Remove Affix + Protector's Tuning Prism: «Life on Kill», «Fire Resistance» — 2 раза",
      'Focused Reroll + Aggressive Tuning Prism: «Strength», выпавшее свойство — повторять, пока на предмете не будет 2 из «Critical Strike Chance», «Critical Strike Damage Multiplier», «Vulnerable Damage Multiplier» — в среднем 4,5',
      'Add Affix + Aggressive Tuning Prism: на предмете нужно 3 из «Critical Strike Chance», «Critical Strike Damage Multiplier», «Vulnerable Damage Multiplier»; если выпало другое — Focused Reroll + Aggressive Tuning Prism, повторять, пока не выпадет нужное — в среднем 2,6',
      'Add Affix + Pragmatic Tuning Prism: нужно «Cooldown Reduction»; если выпало другое — Focused Reroll + Pragmatic Tuning Prism, повторять, пока не выпадет нужное — в среднем 3',
    ]);
    // The risk mark stands on the step whose own craft can hit a kept affix.
    expect(view.steps.map((s) => s.risk !== null)).toEqual([false, false, false, true, false]);
  });
});
