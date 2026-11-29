import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { item, target } from '../rules/testUtil.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { solve } from '../solver/solve.ts';
import { App } from './App.tsx';
import { AffixPicker } from './components/AffixPicker.tsx';
import { ItemEditor } from './components/ItemEditor.tsx';
import { PlanPanel } from './components/PlanPanel.tsx';
import { TargetEditor } from './components/TargetEditor.tsx';
import { initialState, type PlannerState } from './reducer.ts';
import { saveSession } from './session.ts';
import { MemoryStorage } from './testStorage.ts';
import { BADGE_TEXT, ITEM_TYPE_LABELS, RARITY_LABELS, STRINGS } from './strings.ru.ts';

const noop = (): void => {};

describe('strings', () => {
  it('has a Russian label for every item type in the data', () => {
    for (const t of gameIndex.itemTypes) expect(ITEM_TYPE_LABELS[t.id], t.id).toMatch(/[А-Яа-яЁё]/);
  });
});

describe('component smoke renders', () => {
  it('renders the affix picker with the current value and options', () => {
    const html = renderToStaticMarkup(createElement(AffixPicker, { label: 'Свойство 1', options: ['Armor', 'Strength'], value: 'Movement Speed', onChange: noop }));
    expect(html).toContain('type="search"');
    expect(html).toContain('Movement Speed');
    expect(html).toContain('Armor');
    expect(html).toContain(STRINGS.picker.choose);
  });

  it('renders an empty affix picker with the no-match option', () => {
    const html = renderToStaticMarkup(createElement(AffixPicker, { label: 'x', options: [], value: null, onChange: noop }));
    expect(html).toContain(STRINGS.picker.noMatches);
  });

  it('renders the item editor with rows, toggles and an add-row picker', () => {
    const html = renderToStaticMarkup(createElement(ItemEditor, { index: gameIndex, item: item('Boots', ['Movement Speed', 'Strength+ench']), target: target(), dispatch: noop }));
    expect(html).toContain(STRINGS.item.heading);
    expect(html).toContain(ITEM_TYPE_LABELS.Boots);
    expect(html).toContain(RARITY_LABELS.nonLegendary);
    expect(html).toContain(STRINGS.item.enchanted);
    // No Greater Affix or protection control.
    expect(html).not.toContain('GA');
    expect(html).toContain(STRINGS.item.addRow);
    expect(html).not.toContain('Weapon Damage');
    expect(html).not.toContain('role="alert"');
  });

  it('marks an affix in both lists as kept, in both editors', () => {
    const it2 = item('Boots', ['Movement Speed', 'Armor']);
    const t = target('Movement Speed', 'Strength');
    const left = renderToStaticMarkup(createElement(ItemEditor, { index: gameIndex, item: it2, target: t, dispatch: noop }));
    const right = renderToStaticMarkup(createElement(TargetEditor, { index: gameIndex, item: it2, target: t, dispatch: noop }));
    for (const html of [left, right]) {
      expect(html.match(/class="kept-mark"/g)).toHaveLength(1);
      expect(html).toContain(STRINGS.lists.kept);
    }
    // No in-place affix change: only the add picker has a select.
    expect(left.match(/<select/g)).toHaveLength(3);
    expect(right.match(/<select/g)).toHaveLength(1);
  });

  it('renders a full item without an add-row picker, and shows problems', () => {
    const full = renderToStaticMarkup(createElement(ItemEditor, { index: gameIndex, item: item('Boots', ['Movement Speed', 'Strength', 'Armor', 'Fire Resistance'], 'nonLegendary'), target: target(), dispatch: noop }));
    expect(full).toContain(STRINGS.item.full);
    expect(full).toContain('role="alert"');
  });

  it('renders the target editor without a GA toggle', () => {
    const html = renderToStaticMarkup(createElement(TargetEditor, { index: gameIndex, item: item('Boots', []), target: target('Movement Speed', 'Strength'), dispatch: noop }));
    expect(html).toContain(STRINGS.target.heading);
    expect(html).not.toContain('type="checkbox"');
    expect(html).toContain(STRINGS.target.addAffix);
    expect(renderToStaticMarkup(createElement(TargetEditor, { index: gameIndex, item: item('Boots', []), target: target(), dispatch: noop }))).toContain(STRINGS.target.noAffixes);
  });

  it('renders the app with both columns, restoring a saved session', () => {
    const storage = new MemoryStorage();
    const saved: PlannerState = { ...initialState(gameIndex), item: item('Ring', ['Critical Strike Chance']), target: target('Cooldown Reduction') };
    saveSession(storage, gameIndex, saved);
    const html = renderToStaticMarkup(createElement(App, { storage }));
    expect(html).toContain(STRINGS.item.heading);
    expect(html).toContain(STRINGS.target.heading);
    expect(html).toContain('Critical Strike Chance');
    expect(html).toContain('Cooldown Reduction');
  });

  describe('the plan panel in the planning flow', () => {
    const state: PlannerState = { ...initialState(gameIndex), item: item('Axe', ['Strength', 'Life On Hit']), target: target('Strength', 'Weapon Damage', 'Maximum Life') };
    const result = solve(state.item, state.target, DEFAULT_ASSUMPTIONS, state.inventory, { checkDependence: false });
    const render = (flags: { confirming: boolean; changed: boolean; dependencePending: boolean }) =>
      renderToStaticMarkup(createElement(PlanPanel, { index: gameIndex, state, status: { kind: 'ready', result, ...flags }, onOutcome: noop }));

    it('renders a followed step being confirmed, with the dependence check pending', () => {
      const html = render({ confirming: true, changed: false, dependencePending: true });
      expect(html).toContain(STRINGS.verdict.confirming);
      expect(html).toContain('class="plan-confirming" role="status" aria-busy="true"');
      expect(html).toContain(STRINGS.verdict.dependencePending);
      expect(html).toContain(BADGE_TEXT.safe.label);
      expect(html).toContain(STRINGS.next.heading);
      expect(html).toContain(STRINGS.outcomePicker.heading);
      expect(html).not.toContain(STRINGS.verdict.changed);
      expect(html).not.toContain('role="alert"');
    });

    it('renders the change notice as an alert once the confirmation differs', () => {
      const html = render({ confirming: false, changed: true, dependencePending: false });
      expect(html).toContain(STRINGS.verdict.changed);
      expect(html).toContain('role="alert"');
      expect(html).not.toContain(STRINGS.verdict.confirming);
      expect(html).not.toContain(STRINGS.verdict.dependencePending);
    });
  });
});
