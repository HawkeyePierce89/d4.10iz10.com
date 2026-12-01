import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { item, prismId, target } from '../rules/testUtil.ts';
import { CASES } from '../solver/regressionCases.ts';
import { solve } from '../solver/solve.ts';
import type { Recipe, RecipeCraft, RecipeStep } from '../solver/types.ts';
import { formatPercent } from './format.ts';
import { recipeView, rowText, stepText } from './recipeView.ts';
import { STRINGS } from './strings.en.ts';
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
    expect(text(s)).toBe("Remove Affix + Protector's Tuning Prism: “Maximum Life”, “Life on Kill” — 2 times");
    expect(text({ ...s, count: 1 })).toBe("Remove Affix + Protector's Tuning Prism: “Maximum Life”, “Life on Kill” — 1 time");
    // No prism, a rolled leftover, a count that varies: the average, one short number.
    const leftover = step({ kind: 'remove', craft: craft('removeAffix', null), appliesTo: applies(['Thorns'], true), expectedTries: 2.25 });
    expect(text(leftover)).toBe(`Remove Affix without a prism: “Thorns”, ${STRINGS.recipe.leftover} — repeat until all of them are gone, 2.3 on average`);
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
      `Chaotic Reroll + Protector's Tuning Prism: “Fire Resistance”, ${STRINGS.recipe.leftover} — repeat until one of “Armor”, “Maximum Life” appears — 3.5 on average`,
    );
    expect(text({ ...s, want: { affixes: ['Armor'], need: 1 } })).toContain('— repeat until “Armor” appears — 3.5 on average');
    // Several wanted affixes needed at once: the item must hold that many.
    expect(text({ ...s, want: { affixes: ['Armor', 'Maximum Life', 'Thorns'], need: 2 } })).toContain(
      '— repeat until the item has 2 of “Armor”, “Maximum Life”, “Thorns” — 3.5 on average',
    );
    // With a repair, the own craft is done once: the line says what is needed, then the repair.
    const repaired = { ...s, want: { affixes: ['Armor'], need: 1 }, repair: { kind: 'reroll' as const, craft: craft('focusedReroll') } };
    expect(text(repaired)).toBe(
      `Chaotic Reroll + Protector's Tuning Prism: “Fire Resistance”, ${STRINGS.recipe.leftover} — need “Armor”; if something else rolls — Focused Reroll + Protector's Tuning Prism, repeat until the right one appears — 3.5 on average`,
    );
    expect(text(repaired)).not.toContain('repeat until “Armor” appears');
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
      "Add Affix + Protector's Tuning Prism: need one of “Armor”, “Maximum Life”; if something else rolls — Focused Reroll + Protector's Tuning Prism, repeat until the right one appears — 2.6 on average",
    );
    const removeAndAdd = { ...s, want: { affixes: ['Armor'], need: 1 }, repair: { kind: 'removeAndAdd' as const, craft: craft('removeAffix') }, count: 1, expectedTries: 1 };
    expect(text(removeAndAdd)).toBe(
      "Add Affix + Protector's Tuning Prism: need “Armor”; if something else rolls — Remove Affix + Protector's Tuning Prism, then Add Affix + Protector's Tuning Prism again; repeat until the right one appears",
    );
    // A fixed count above one is said as such.
    expect(text({ ...removeAndAdd, count: 3, expectedTries: 3 })).toMatch(/ — 3 times$/);
    expect(text({ ...s, want: { affixes: ['Armor', 'Maximum Life', 'Thorns'], need: 2 } })).toContain('the item needs 2 of “Armor”, “Maximum Life”, “Thorns”;');
  });

  it('lock: keep the wanted affix, or the one an "any of" step obtained', () => {
    expect(text(step({ kind: 'lock', want: { affixes: ['Armor'], need: 1 }, count: 1 }))).toBe('Occultist: lock “Armor”');
    const any = text(step({ kind: 'lock', want: { affixes: ['Armor', 'Thorns'], need: 1 }, count: 1 }));
    expect(any).toBe(`Occultist: lock ${STRINGS.recipe.obtained}`);
    expect(any).toBe('Occultist: lock the obtained affix');
  });

  it('enchant: one row until a wanted affix is offered, with the average tries', () => {
    const s = step({ kind: 'enchant', appliesTo: applies(['Thorns']), want: { affixes: ['Armor'], need: 1 }, count: 1, expectedTries: 8.13 });
    expect(text(s)).toBe('Occultist: enchant “Thorns” until “Armor” is offered — 8.1 on average');
    expect(text({ ...s, appliesTo: applies([], false, true) })).toBe(`Occultist: enchant ${STRINGS.recipe.locked} until “Armor” is offered — 8.1 on average`);
    expect(text({ ...s, appliesTo: applies([], true) })).toBe(`Occultist: enchant ${STRINGS.recipe.leftover} until “Armor” is offered — 8.1 on average`);
    // The row earlier rolls decide: the unwanted affix left, never a list of what it could be.
    expect(text({ ...s, appliesTo: applies(['Thorns', 'Life on Kill'], true) })).toBe('Occultist: enchant the extra affix until “Armor” is offered — 8.1 on average');
    expect(text({ ...s, expectedTries: 1 })).toBe('Occultist: enchant “Thorns” until “Armor” is offered');
    expect(text({ ...s, appliesTo: applies(['Thorns'], false, true) })).toBe('Occultist: enchant “Thorns” until “Armor” is offered — 8.1 on average');
  });

  it('rowText names one row: the starting affix, the locked row, a leftover, or the extra affix', () => {
    expect(rowText(applies(['Thorns']))).toBe('“Thorns”');
    expect(rowText(applies(['Thorns', 'Thorns']))).toBe('“Thorns”');
    expect(rowText(applies([], false, true))).toBe(STRINGS.recipe.locked);
    expect(rowText(applies([], true))).toBe(STRINGS.recipe.leftover);
    // The locked row still holding its starting affix: one row, named.
    expect(rowText(applies(['Thorns'], false, true))).toBe('“Thorns”');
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
    expect(view.steps[1]?.risk).toBe('Risk: this step may change “Armor”, “Maximum Life”; chance of losing one of them on this step ≈ 12.5%');
    expect(view.steps[1]?.risk).toBe(STRINGS.recipe.risk('“Armor”, “Maximum Life”', 2, formatPercent(0.125)));
    // One kept affix: "it", as the design words it.
    expect(recipeView(gameIndex, { ...recipe, steps: [{ ...risky, risk: { affixes: ['Thorns'], lossChance: 0.185 } }] }).steps[0]?.risk).toBe(
      'Risk: this step may change “Thorns”; chance of losing it on this step ≈ 18.5%',
    );
    expect(view.steps[1]?.text).toBe(text(risky));
    expect(view.truncated).toBeNull();
  });

  it('prints the truncation line when the cap left steps out', () => {
    const s = step({ kind: 'lock', want: { affixes: ['Armor'], need: 1 } });
    const view = recipeView(gameIndex, { goal: ['Armor'], steps: [s], omittedSteps: 5 });
    expect(view.truncated).toBe(STRINGS.recipe.truncated(5));
    expect(view.truncated).toContain('5 more steps are not shown.');
    expect(STRINGS.recipe.truncated(1)).toContain('1 more step is not shown.');
    expect(STRINGS.recipe.truncated(3)).toContain('3 more steps are not shown.');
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
      'Occultist: enchant “Maximum Life” until “Critical Strike Damage Multiplier” is offered — 8.1 on average',
      "Remove Affix + Protector's Tuning Prism: “Life on Kill”, “Fire Resistance” — 2 times",
      'Focused Reroll + Aggressive Tuning Prism: “Strength”, the rolled affix — repeat until the item has 2 of “Critical Strike Chance”, “Critical Strike Damage Multiplier”, “Vulnerable Damage Multiplier” — 4.5 on average',
      'Add Affix + Aggressive Tuning Prism: the item needs 3 of “Critical Strike Chance”, “Critical Strike Damage Multiplier”, “Vulnerable Damage Multiplier”; if something else rolls — Focused Reroll + Aggressive Tuning Prism, repeat until the right one appears — 2.6 on average',
      'Add Affix + Pragmatic Tuning Prism: need “Cooldown Reduction”; if something else rolls — Focused Reroll + Pragmatic Tuning Prism, repeat until the right one appears — 3 on average',
    ]);
    // The risk mark stands on the step whose own craft can hit a kept affix.
    expect(view.steps.map((s) => s.risk !== null)).toEqual([false, false, false, true, false]);
  });
});

// The page design's example: its plan's lines are the design's own wording.
describe("the design's example (a Helm), every prism at hand", () => {
  const ITEM = item('Helm', ['Armor', 'Cooldown Reduction', 'Fortify Generation', 'Fury Regeneration']);
  const TARGET = target('Cold Resistance', 'Healing Received', 'Impairment Reduction', 'Thorns');
  const result = solve(ITEM, TARGET, DEFAULT_ASSUMPTIONS, {}, { checkDependence: false });

  it('prints the design text node by node, the risk line included', () => {
    expect(result.verdict).toBe('risky');
    const recipe = result.recipe;
    if (recipe === null) throw new Error('no recipe for the design example');
    const view = recipeView(gameIndex, recipe);
    expect(view.steps.map((s) => s.text)).toEqual([
      'Remove Affix + Resourceful Tuning Prism: “Fury Regeneration” — 1 time',
      'Remove Affix + Pragmatic Tuning Prism: “Cooldown Reduction”, “Fortify Generation” — 2 times',
      'Add Affix + Pragmatic Tuning Prism: need one of “Healing Received”, “Impairment Reduction”, “Thorns”; if something else rolls — Focused Reroll + Pragmatic Tuning Prism, repeat until the right one appears — 2.7 on average',
      'Add Affix + Aggressive Tuning Prism: need “Thorns”; if something else rolls — Focused Reroll + Aggressive Tuning Prism, repeat until the right one appears — 4 on average',
      'Add Affix + Pragmatic Tuning Prism: the item needs 2 of “Healing Received”, “Impairment Reduction”, “Thorns”; if something else rolls — Focused Reroll + Pragmatic Tuning Prism, repeat until the right one appears — 2.1 on average',
      'Add Affix + Chromatic Tuning Prism: need “Cold Resistance”; if something else rolls — Focused Reroll + Chromatic Tuning Prism, repeat until the right one appears — 6.5 on average',
      'Occultist: enchant “Armor” until “Healing Received” is offered — 8.2 on average',
      'Occultist: enchant “Armor” until “Impairment Reduction” is offered — 7.1 on average',
    ]);
    expect(view.steps.map((s) => s.risk)).toEqual([null, null, null, null, 'Risk: this step may change “Thorns”; chance of losing it on this step ≈ 18.5%', null, null, null]);
  });
});
