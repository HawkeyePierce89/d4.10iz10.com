import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import type { OperationId } from '../data/schema.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { prismId } from '../rules/testUtil.ts';
import { CASES, type RegressionCase } from '../solver/regressionCases.ts';
import { solve } from '../solver/solve.ts';
import { listAction, MAX_LIST_LINES, strategyLines, truncateStrategy } from '../solver/strategy.ts';
import type { ListAction, ListCase, ListCondition, ListItem, Strategy } from '../solver/types.ts';
import { StrategyList } from './components/StrategyList.tsx';
import { formatChance, formatEstimate, operationName, prismName, quoted } from './format.ts';
import { STRINGS } from './strings.ru.ts';
import { conditionText, namesText, strategyView } from './strategyView.ts';

const PROTECTOR = prismId("Protector's Tuning Prism");
const AGGRESSIVE = prismId('Aggressive Tuning Prism');
const GOAL = ['Movement Speed', 'Strength', 'to War Cry', 'Fury Regeneration'];

const cube = (operation: OperationId, prism: string | null): ListAction => ({ kind: 'cube', recipe: `${operation}:${prism ?? '-'}`, operation, prism });
const op = (id: OperationId): string => operationName(gameIndex, id);
const free: ListCondition = { kind: 'notFull' };
const wanted = (affixes: readonly string[], min: number): ListCondition => ({ kind: 'count', affixes, rows: 'item', min, max: null, group: 'wanted', prism: null, named: [] });

function listItem(cases: readonly ListCase[], over: Partial<ListItem> = {}): ListItem {
  const base: ListItem = { done: free, cases, appliesTo: [], shownAffixes: [], count: 1, expectedOperations: 1, reachChance: 1, risk: null, exception: cases.some((c) => c.exception), guarded: false, ...over };
  return { ...base, shownAffixes: over.shownAffixes ?? base.appliesTo };
}

function strategy(items: readonly ListItem[], over: Partial<Strategy> = {}): Strategy {
  return { goal: GOAL, items, plain: items.every((i) => !i.exception), omittedItems: 0, omittedLines: 0, omittedCases: 0, ...over };
}

const one = (c: ListCase['action'], aim: readonly string[] = [], when: ListCondition | null = null, exception = false): ListCase => ({ when, action: c, aim, exception });

describe('the item shapes', () => {
  it('a removal names the operation, the prism, the affixes and the count', () => {
    const v = strategyView(gameIndex, strategy([listItem([one(cube('removeAffix', PROTECTOR))], { appliesTo: ['Maximum Life', 'Life on Kill'], count: 2, expectedOperations: 2 })]));
    const item = v.items[0];
    expect(item?.kind).toBe('removal');
    expect(item?.action).toBe(`${op('removeAffix')} + ${prismName(gameIndex, PROTECTOR)}`);
    expect(item?.affixes).toBe('«Maximum Life», «Life on Kill»');
    expect(item?.repeat).toBe(STRINGS.list.times(2));
    expect(item?.aim).toBeNull();
    expect(item?.otherwise).toBeNull();
    expect(item?.cases).toEqual([]);
    // The prism-free strip.
    const strip = strategyView(gameIndex, strategy([listItem([one(cube('removeAffix', null))], { appliesTo: ['Armor'] })])).items[0];
    expect(strip?.action).toBe(`${op('removeAffix')} ${STRINGS.list.noPrism}`);
    expect(strip?.repeat).toBeNull();
  });

  it('an add states "any of" and folds the repair that rerolls a wrong roll, with the estimated tries', () => {
    const aim = ['Strength', 'to War Cry'];
    const repair = one(cube('focusedReroll', AGGRESSIVE), aim, wanted(aim, 0));
    const add = one(cube('addAffix', AGGRESSIVE), aim);
    const v = strategyView(gameIndex, strategy([listItem([repair, add], { count: null, expectedOperations: 2.5, appliesTo: aim })]));
    const item = v.items[0];
    expect(item?.kind).toBe('add');
    expect(item?.action).toBe(`${op('addAffix')} + ${prismName(gameIndex, AGGRESSIVE)}`);
    expect(item?.aim).toBe(STRINGS.list.aimAny(quoted(aim)));
    // The aim names the affixes; the item line lists none of its own.
    expect(item?.affixes).toBeNull();
    expect(item?.otherwise).toBe(STRINGS.list.otherwise(`${op('focusedReroll')} + ${prismName(gameIndex, AGGRESSIVE)}`, true));
    expect(item?.repeat).toBe(STRINGS.list.tries(formatEstimate(2.5)));
    // The repair is folded, not a sub-list case.
    expect(item?.cases).toEqual([]);
  });

  it('a guarded removal or reroll states when it stops, and a guarded repair is not folded', () => {
    // Done once no unwanted affix is left, or once a wanted one sits on an unlocked row.
    const guard: ListCondition = { kind: 'count', affixes: ['Strength'], rows: 'unlocked', min: 1, max: null, group: 'wanted', prism: null, named: [] };
    const junk: ListCondition = { kind: 'count', affixes: ['Armor'], rows: 'unlocked', min: 0, max: 0, group: 'unwanted', prism: null, named: [] };
    const done: ListCondition = { kind: 'any', of: [junk, guard] };
    const strip = listItem([one(cube('removeAffix', null))], { appliesTo: ['Armor'], done, guarded: true });
    const [guarded, plain] = strategyView(gameIndex, strategy([strip, { ...strip, guarded: false }])).items;
    expect(guarded?.kind).toBe('removal');
    expect(guarded?.until).toBe(STRINGS.list.until(conditionText(gameIndex, done)));
    expect(guarded?.until).toContain('«Strength»');
    expect(plain?.until).toBeNull();
    // An add whose repair carries the guard prints the repair as a case with its condition.
    const aim = ['Strength', 'to War Cry'];
    const repair = one(cube('focusedReroll', AGGRESSIVE), aim, wanted(aim, 0));
    const add = one(cube('addAffix', AGGRESSIVE), aim);
    const item = strategyView(gameIndex, strategy([listItem([repair, add], { done, guarded: true })])).items[0];
    expect(item?.kind).toBe('generic');
    expect(item?.otherwise).toBeNull();
    // On the item's own line, ahead of its action, so it takes no line of its own (as the size caps count it).
    expect(item?.lead).toBe(STRINGS.list.caseLine(conditionText(gameIndex, wanted(aim, 0)), `${op('focusedReroll')} + ${prismName(gameIndex, AGGRESSIVE)}; ${STRINGS.list.aimAny(quoted(aim))}`));
    expect(item?.cases).toEqual([]);
    expect(item?.until).toBe(STRINGS.list.until(conditionText(gameIndex, done)));
    const html = renderToStaticMarkup(createElement(StrategyList, { view: strategyView(gameIndex, strategy([listItem([repair, add], { done, guarded: true })])) }));
    expect(html).toContain(`${item?.lead}; ${STRINGS.list.leadElse} <strong class="list-action">${op('addAffix')}`);
    expect(html).not.toContain('list-cases');
  });

  it('an add with exception cases does not fold its repair: the list checks the repair before them', () => {
    const aim = ['Strength', 'to War Cry'];
    const repair = one(cube('focusedReroll', AGGRESSIVE), aim, wanted(aim, 0));
    const exception = one(cube('removeAffix', PROTECTOR), [], wanted(['Strength'], 1), true);
    const add = one(cube('addAffix', AGGRESSIVE), aim);
    const v = strategyView(gameIndex, strategy([listItem([repair, exception, add], { done: wanted(aim, 1) })]));
    const item = v.items[0];
    expect(item?.kind).toBe('generic');
    expect(item?.action).toBe(`${op('addAffix')} + ${prismName(gameIndex, AGGRESSIVE)}`);
    expect(item?.otherwise).toBeNull();
    // The repair heads the item line, then the exception, then the Add: the list's order.
    expect(item?.lead).toBe(STRINGS.list.caseLine(conditionText(gameIndex, wanted(aim, 0)), `${op('focusedReroll')} + ${prismName(gameIndex, AGGRESSIVE)}; ${STRINGS.list.aimAny(quoted(aim))}`));
    expect(item?.cases.map((c) => c.exception)).toEqual([true]);
    expect(item?.cases[0]?.text).toContain(op('removeAffix'));
    expect(item?.casesNote).toBe(STRINGS.list.casesNoteAfterLead);
    const html = renderToStaticMarkup(createElement(StrategyList, { view: v }));
    expect(html).toContain(STRINGS.list.casesNoteAfterLead);
    expect(html.match(/<li class="list-case/g)).toHaveLength(1);
    // Without the exception, the repair folds into the Add.
    const folded = strategyView(gameIndex, strategy([listItem([repair, add])])).items[0];
    expect([folded?.kind, folded?.lead, folded?.casesNote]).toEqual(['add', null, STRINGS.list.casesNote]);
  });

  it('a truncated add whose exception cases were all cut still prints its repair first', () => {
    const aim = ['Strength', 'to War Cry'];
    const repair = one(cube('focusedReroll', AGGRESSIVE), aim, wanted(aim, 0));
    const exception = one(cube('removeAffix', PROTECTOR), [], wanted(['Strength'], 1), true);
    const add = one(cube('addAffix', AGGRESSIVE), aim);
    // A done first item one line short of the cap, then the add the start needs, on its repair.
    const filler = listItem([...Array.from({ length: MAX_LIST_LINES - 2 }, () => exception), one(cube('removeAffix', null))], { done: { kind: 'all', of: [] } });
    const full = strategy([filler, listItem([repair, exception, add], { done: { kind: 'any', of: [] } })]);
    const start = { rows: [] };
    const cut = truncateStrategy(full, start);
    expect(cut.items[1]?.cases).toEqual([repair, add]);
    expect(cut.items[1]?.exception).toBe(true);
    expect(cut.omittedCases).toBe(1);
    expect(listAction(cut, start)).toMatchObject({ kind: 'do', item: 1, case: 0 });
    const item = strategyView(gameIndex, cut).items[1];
    expect(item?.kind).toBe('generic');
    expect(item?.otherwise).toBeNull();
    expect(item?.lead).toBe(STRINGS.list.caseLine(conditionText(gameIndex, wanted(aim, 0)), `${op('focusedReroll')} + ${prismName(gameIndex, AGGRESSIVE)}; ${STRINGS.list.aimAny(quoted(aim))}`));
    expect(item?.cases).toEqual([]);
    expect(strategyLines(cut)).toBe(MAX_LIST_LINES);
  });

  it('a later item on the same "any of" group asks for one of the remaining ones', () => {
    const aim = ['Strength', 'to War Cry'];
    const first = listItem([one(cube('addAffix', AGGRESSIVE), aim)], { done: wanted(aim, 1) });
    const second = listItem([one(cube('addAffix', AGGRESSIVE), [...aim].reverse())], { done: wanted(aim, 2) });
    const v = strategyView(gameIndex, strategy([first, second]));
    expect(v.items.map((i) => i.aim)).toEqual([STRINGS.list.aimAny(quoted(aim)), STRINGS.list.aimRemaining(quoted([...aim].reverse()))]);
    // A single wanted affix is named, not "any of".
    const single = strategyView(gameIndex, strategy([listItem([one(cube('addAffix', AGGRESSIVE), ['Strength'])])])).items[0];
    expect(single?.aim).toBe(STRINGS.list.aimOne('«Strength»'));
  });

  it('a reroll in place repeats until the row is one of the aim', () => {
    const aim = ['Movement Speed'];
    const v = strategyView(gameIndex, strategy([listItem([one(cube('chaoticReroll', PROTECTOR), aim)], { count: null, expectedOperations: 4, reachChance: 0.5, appliesTo: ['Armor'] })]));
    const item = v.items[0];
    expect(item?.kind).toBe('reroll');
    expect(item?.action).toBe(`${op('chaoticReroll')} + ${prismName(gameIndex, PROTECTOR)}`);
    expect(item?.aim).toBe(STRINGS.list.aimOne('«Movement Speed»'));
    // Tries per reach: 4 operations over a reach of 1/2.
    expect(item?.repeat).toBe(STRINGS.list.tries(formatEstimate(8)));
    expect(item?.optional).toBe(STRINGS.list.maySkip);
  });

  it('a removal or reroll repeated without an aim states when it stops; a fixed count needs no condition', () => {
    const done: ListCondition = { kind: 'count', affixes: ['Armor'], rows: 'unlocked', min: 0, max: 0, group: 'unwanted', prism: null, named: [] };
    const reroll = listItem([one(cube('focusedReroll', PROTECTOR))], { appliesTo: ['Armor'], done, count: null, expectedOperations: 2 });
    const strip = listItem([one(cube('removeAffix', null))], { appliesTo: ['Armor'], done, count: null, expectedOperations: 2 });
    const fixed = { ...strip, count: 2 };
    const [r, s, f] = strategyView(gameIndex, strategy([reroll, strip, fixed])).items;
    expect(r?.kind).toBe('reroll');
    expect(r?.until).toBe(STRINGS.list.until(conditionText(gameIndex, done)));
    expect(s?.until).toBe(STRINGS.list.until(conditionText(gameIndex, done)));
    expect(f?.until).toBeNull();
  });

  it('names the affixes the item shows, not only those it starts with', () => {
    const v = strategyView(gameIndex, strategy([listItem([one(cube('removeAffix', null))], { appliesTo: ['Armor'], shownAffixes: ['Armor', 'Thorns'] })]));
    expect(v.items[0]?.affixes).toBe('«Armor», «Thorns»');
  });

  it('a lock keeps a row at the Occultist, and "the one you got" of a wanted group', () => {
    const keep: ListAction = { kind: 'occultist', row: { kind: 'unlocked', choices: [['Strength']] }, into: 'keep' };
    const got: ListAction = { kind: 'occultist', row: { kind: 'unlocked', choices: [['Strength'], ['to War Cry']] }, into: 'keep' };
    const v = strategyView(gameIndex, strategy([listItem([one(keep)], { count: null, expectedOperations: 0.7, reachChance: 0.7 }), listItem([one(got)])]));
    expect(v.items.map((i) => i.kind)).toEqual(['lock', 'lock']);
    expect(v.items[0]?.action).toBe(`${STRINGS.list.occultist}: ${STRINGS.list.keep(STRINGS.list.rowOf('«Strength»'))}`);
    expect(v.items[1]?.action).toBe(`${STRINGS.list.occultist}: ${STRINGS.list.keepGot('«Strength», «to War Cry»')}`);
    // The Occultist action names its row; no affix list and no tries.
    expect(v.items[0]?.affixes).toBeNull();
    expect(v.items[0]?.repeat).toBeNull();
  });

  it('an enchant repeats until a wanted affix is offered', () => {
    const into: ListAction = { kind: 'occultist', row: { kind: 'unlocked', choices: [['Armor'], ['Fire Resistance', 'Cold Resistance']] }, into: ['Strength'] };
    const locked: ListAction = { kind: 'occultist', row: { kind: 'locked' }, into: ['Dodge Chance', 'Maximum Life'] };
    const v = strategyView(gameIndex, strategy([listItem([one(into, ['Strength'])]), listItem([one(locked, ['Maximum Life'])])]));
    expect(v.items.map((i) => i.kind)).toEqual(['enchant', 'enchant']);
    expect(v.items[0]?.action).toBe(`${STRINGS.list.occultist}: ${STRINGS.list.enchant(STRINGS.list.rowOfFirst('«Armor», «Fire Resistance», «Cold Resistance»'), '«Strength»')}`);
    expect(v.items[1]?.action).toBe(`${STRINGS.list.occultist}: ${STRINGS.list.enchant(STRINGS.list.lockedRow, STRINGS.list.intoAny('«Dodge Chance», «Maximum Life»'))}`);
  });

  it('other cases form the "если …: …" sub-list, in order, exceptions marked', () => {
    const when: ListCondition = { kind: 'count', affixes: ['Life on Kill'], rows: 'unlocked', min: 1, max: null, group: 'specific', prism: null, named: ['Life on Kill'] };
    const exception = one(cube('focusedReroll', PROTECTOR), [], when, true);
    const main = one(cube('removeAffix', PROTECTOR));
    const v = strategyView(gameIndex, strategy([listItem([exception, main], { appliesTo: ['Life on Kill'] })]));
    const item = v.items[0];
    expect(item?.kind).toBe('removal');
    expect(item?.cases).toEqual([
      { text: STRINGS.list.caseLine(STRINGS.list.cond.atLeastOne(STRINGS.list.cond.unlocked, STRINGS.list.cond.affixes('«Life on Kill»')), `${op('focusedReroll')} + ${prismName(gameIndex, PROTECTOR)}`), exception: true },
    ]);
  });

  it('a generic item states when it is done', () => {
    const done: ListCondition = { kind: 'any', of: [{ kind: 'not', of: { kind: 'slotFree' } }, wanted(['Strength'], 1)] };
    const v = strategyView(gameIndex, strategy([listItem([one(cube('removeAffix', PROTECTOR), [], free), one(cube('chaoticReroll', PROTECTOR), ['Strength'])], { done })]));
    const item = v.items[0];
    expect(item?.kind).toBe('generic');
    expect(item?.until).toBe(STRINGS.list.until(`${STRINGS.list.cond.slotTaken}${STRINGS.list.cond.or}${STRINGS.list.cond.atLeastOne(STRINGS.list.cond.item, STRINGS.list.cond.affixes('«Strength»'))}`));
    // A case that is not an exception heads the item line.
    expect(item?.lead).toBe(STRINGS.list.caseLine(STRINGS.list.cond.notFull, `${op('removeAffix')} + ${prismName(gameIndex, PROTECTOR)}`));
    expect(item?.cases).toEqual([]);
  });
});

describe('conditions and names', () => {
  it('says each condition kind in words', () => {
    const t = STRINGS.list.cond;
    const unwanted: ListCondition = { kind: 'count', affixes: ['Armor', 'Thorns'], rows: 'unlocked', min: 0, max: 0, group: 'unwanted', prism: PROTECTOR, named: ['Armor'] };
    expect(conditionText(gameIndex, unwanted)).toBe(t.none(t.unlocked, t.unwantedOf(prismName(gameIndex, PROTECTOR))));
    expect(conditionText(gameIndex, { ...unwanted, prism: null })).toBe(t.none(t.unlocked, t.unwanted));
    expect(conditionText(gameIndex, wanted(['Strength', 'to War Cry'], 2))).toBe(t.atLeast(t.item, 2, t.affixes('«Strength», «to War Cry»')));
    expect(conditionText(gameIndex, { ...unwanted, group: 'specific', min: 0, max: 1 })).toBe(t.atMost(t.unlocked, 1, t.affixes('«Armor», «Thorns»')));
    expect(conditionText(gameIndex, { ...unwanted, group: 'specific', min: 1, max: 2 })).toBe(t.between(t.unlocked, 1, 2, t.affixes('«Armor», «Thorns»')));
    expect(conditionText(gameIndex, { kind: 'locked', affixes: ['Thorns', 'Armor'], named: ['Armor'] })).toBe(t.locked('«Armor», «Thorns»'));
    expect(conditionText(gameIndex, { kind: 'not', of: { kind: 'locked', affixes: ['Armor'], named: [] } })).toBe(t.notLocked('«Armor»'));
    expect(conditionText(gameIndex, { kind: 'not', of: free })).toBe(t.full);
    expect(conditionText(gameIndex, { kind: 'slotFree' })).toBe(t.slotFree);
    expect(conditionText(gameIndex, { kind: 'not', of: wanted(['Strength'], 1) })).toBe(t.not(t.atLeastOne(t.item, t.affixes('«Strength»'))));
    expect(conditionText(gameIndex, { kind: 'all', of: [free, { kind: 'any', of: [{ kind: 'slotFree' }, free] }] })).toBe(`${t.notFull}${t.and}(${t.slotFree}${t.or}${t.notFull})`);
  });

  it('shows every name, once: the player checks them all on the item', () => {
    const names = Array.from({ length: 23 }, (_, i) => `N${i}`);
    expect(namesText(names)).toBe(quoted(names));
    expect(namesText(['A', 'A'])).toBe('«A»');
    const many = { kind: 'count', rows: 'unlocked', min: 0, max: 0, affixes: names, named: [], group: 'wanted', prism: null } as const;
    const text = conditionText(gameIndex, many);
    for (const n of names) expect(text).toContain(`«${n}»`);
  });

  it('prints an empty condition as always or never, never as nothing', () => {
    const t = STRINGS.list.cond;
    expect(conditionText(gameIndex, { kind: 'all', of: [] })).toBe(t.always);
    expect(conditionText(gameIndex, { kind: 'any', of: [] })).toBe(t.never);
    expect(conditionText(gameIndex, { kind: 'not', of: { kind: 'any', of: [] } })).toBe(t.not(t.never));
  });

  it('a row of one class needs any of its names; of several classes, the first found in order', () => {
    const single: ListAction = { kind: 'occultist', row: { kind: 'unlocked', choices: [['Fire Resistance', 'Cold Resistance']] }, into: 'keep' };
    const two: ListAction = { kind: 'occultist', row: { kind: 'unlocked', choices: [['Life On Hit'], ['Cold Resistance']] }, into: 'keep' };
    const [a, b] = strategyView(gameIndex, strategy([listItem([one(single)]), listItem([one(two)])])).items;
    expect(a?.action).toBe(`${STRINGS.list.occultist}: ${STRINGS.list.keep(STRINGS.list.rowOfAny('«Fire Resistance», «Cold Resistance»'))}`);
    expect(b?.action).toBe(`${STRINGS.list.occultist}: ${STRINGS.list.keep(STRINGS.list.rowOfFirst('«Life On Hit», «Cold Resistance»'))}`);
  });
});

describe('risk marks and truncation', () => {
  it('marks only the risky items, with the kept affixes and the loss chance', () => {
    const risky = listItem([one(cube('chaoticReroll', AGGRESSIVE), ['Strength'])], { risk: { affixes: ['Movement Speed'], lossChance: 0.25 } });
    const safe = listItem([one(cube('removeAffix', PROTECTOR))]);
    const v = strategyView(gameIndex, strategy([safe, risky]));
    expect(v.items.map((i) => i.risk)).toEqual([null, STRINGS.list.risk('«Movement Speed»', formatChance(0.25))]);
    const html = renderToStaticMarkup(createElement(StrategyList, { view: v }));
    expect(html.match(/class="warning list-risk"/g)).toHaveLength(1);
    expect(html.match(/<li class="list-item/g)).toHaveLength(2);
  });

  it('says how much was left out and to re-plan, only when something was', () => {
    const items = [listItem([one(cube('removeAffix', PROTECTOR))])];
    const cut = strategyView(gameIndex, strategy(items, { omittedItems: 3, omittedLines: 17 }));
    expect(cut.truncated).toBe(STRINGS.list.truncated(3, 17));
    expect(cut.truncated).toContain('3 пункта');
    expect(cut.truncated).toContain('17 строк');
    expect(renderToStaticMarkup(createElement(StrategyList, { view: cut }))).toContain('list-truncated');
    // Items cut by the line cap: the list is right on the current item only, so re-plan after one step.
    const first = strategyView(gameIndex, strategy(items, { omittedItems: 2, omittedLines: 30, omittedCases: 21 })).truncated;
    expect(first).toBe(STRINGS.list.truncatedCases(2, 30, 21));
    expect(first).toContain('21 условие показанных пунктов');
    expect(first).toContain('один шаг');
    const whole = strategyView(gameIndex, strategy(items));
    expect(whole.truncated).toBeNull();
    expect(renderToStaticMarkup(createElement(StrategyList, { view: whole }))).not.toContain('list-truncated');
  });

  it('renders an ordered list with a nested list per item with cases', () => {
    const when: ListCondition = { kind: 'slotFree' };
    const v = strategyView(gameIndex, strategy([listItem([one(cube('focusedReroll', PROTECTOR), [], when, true), one(cube('removeAffix', PROTECTOR))])]));
    const html = renderToStaticMarkup(createElement(StrategyList, { view: v }));
    expect(html).toMatch(/^<ol class="strategy-list">/);
    expect(html).toContain('<ul class="list-cases"><li class="list-case list-case-exception">');
    expect(html).toContain(STRINGS.list.casesNote);
  });
});

describe('the regression cases', () => {
  const view = (c: RegressionCase) => {
    const r = solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false });
    if (r.strategy === null) throw new Error(`${c.name}: no list`);
    return strategyView(gameIndex, r.strategy);
  };

  it('prints as many lines as the size caps count: the item line and one per sub-list case', () => {
    for (const c of Object.values(CASES)) {
      const r = solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false });
      if (r.strategy === null) continue;
      const printed = strategyView(gameIndex, r.strategy).items.reduce((n, i) => n + 1 + i.cases.length, 0);
      expect(printed, c.name).toBe(strategyLines(r.strategy));
    }
  }, 120_000);

  it('recognises the shapes of real lists', () => {
    const boots = view(CASES.boots);
    // Item 3's repair is guarded (it stops once a wanted affix is on an unlocked row), so it is not folded and the item states when it stops.
    expect(boots.items.map((i) => i.kind)).toEqual(['removal', 'add', 'generic', 'lock']);
    expect(boots.items[0]?.affixes).toBe('«Life Regeneration»');
    expect(boots.items[2]?.otherwise).toBeNull();
    expect(boots.items[2]?.lead).toContain(op('focusedReroll'));
    expect(boots.items[2]?.cases).toEqual([]);
    expect(boots.items[2]?.until).toContain('на незакреплённых строках есть хотя бы одно из свойств «Strength», «to War Cry»');
    expect(boots.items.every((i) => i.risk === null)).toBe(true);
    const junk = view(CASES.junkBoots);
    expect(junk.items[0]?.kind).toBe('removal');
    expect(junk.items[0]?.repeat).toBe(STRINGS.list.times(3));
    // The strip is guarded: it states that it stops once a wanted affix is on an unlocked row.
    expect(junk.items[0]?.until).not.toBeNull();
    expect(junk.items[2]?.aim).toBe(STRINGS.list.aimAny('«Strength», «to War Cry»'));
    expect(junk.items[3]?.aim).toBe(STRINGS.list.aimRemaining('«Strength», «to War Cry»'));
    expect(view(CASES.axeNoAdept).items.map((i) => i.kind)).toEqual(['add', 'enchant']);
  }, 60_000);

  it('names a starting affix with its class where a roll can have replaced it, and says when an aimless reroll stops', () => {
    const pants = view(CASES.pants);
    // Item 1 rerolls the starting «Healing Received» within its class until the class is gone: a repeat can be on
    // «Barrier Generation» or «Fortify Generation», so the line names them and states the item's condition.
    expect(pants.items[0]?.kind).toBe('reroll');
    expect(pants.items[0]?.aim).toBeNull();
    expect(pants.items[0]?.affixes).toBe('«Healing Received», «Barrier Generation», «Fortify Generation»');
    expect(pants.items[0]?.until).toContain('«Barrier Generation»');
    expect(pants.items[3]?.affixes).toContain('«Healing Received», «Barrier Generation», «Fortify Generation»');
    // Removals roll nothing in: the strip names only the boots' own unwanted affixes.
    expect(view(CASES.junkBoots).items[0]?.affixes).toBe('«Armor», «Impairment Reduction», «Fire Resistance»');
  }, 60_000);
});
