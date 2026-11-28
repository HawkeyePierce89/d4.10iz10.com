import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { item, target } from '../rules/testUtil.ts';
import { App } from './App.tsx';
import { AffixPicker } from './components/AffixPicker.tsx';
import { ItemEditor } from './components/ItemEditor.tsx';
import { TargetEditor } from './components/TargetEditor.tsx';
import { initialState, type PlannerState } from './reducer.ts';
import { saveSession } from './session.ts';
import { MemoryStorage } from './testStorage.ts';
import { ITEM_TYPE_LABELS, RARITY_LABELS, STRINGS } from './strings.ru.ts';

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
    const html = renderToStaticMarkup(createElement(ItemEditor, { index: gameIndex, item: item('Boots', ['Movement Speed+ga', 'Strength+ench']), dispatch: noop }));
    expect(html).toContain(STRINGS.item.heading);
    expect(html).toContain(ITEM_TYPE_LABELS.Boots);
    expect(html).toContain(RARITY_LABELS.nonLegendary);
    expect(html).toContain(STRINGS.item.ga);
    expect(html).toContain(STRINGS.item.enchanted);
    expect(html).toContain(STRINGS.item.protect);
    expect(html).toContain(STRINGS.item.addRow);
    expect(html).not.toContain('Weapon Damage');
    expect(html).not.toContain('role="alert"');
  });

  it('renders a full item without an add-row picker, and shows problems', () => {
    const full = renderToStaticMarkup(createElement(ItemEditor, { index: gameIndex, item: item('Boots', ['Movement Speed', 'Strength', 'Armor', 'Fire Resistance'], 'nonLegendary'), dispatch: noop }));
    expect(full).toContain(STRINGS.item.full);
    expect(full).toContain('role="alert"');
  });

  it('renders the target editor with must-be-GA toggles', () => {
    const html = renderToStaticMarkup(createElement(TargetEditor, { index: gameIndex, itemType: 'Boots', target: target('Movement Speed+ga', 'Strength'), dispatch: noop }));
    expect(html).toContain(STRINGS.target.heading);
    expect(html).toContain(STRINGS.target.mustBeGa);
    expect(html).toContain(STRINGS.target.addAffix);
    expect(renderToStaticMarkup(createElement(TargetEditor, { index: gameIndex, itemType: 'Boots', target: target(), dispatch: noop }))).toContain(STRINGS.target.noAffixes);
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
});
