import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { item, prismId, target } from '../rules/testUtil.ts';
import { ASSUMPTION_IDS, ASSUMPTIONS, DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import type { AssumptionId, Assumptions } from '../rules/types.ts';
import { ALL_CASES, ALL_PROBES, CASES as REGRESSION } from '../solver/regressionCases.ts';
import { solve } from '../solver/solve.ts';
import type { SolveProgress } from '../solver/progress.ts';
import type { SolveResult } from '../solver/types.ts';
import { App } from './App.tsx';
import { searchAffixes } from './affixOptions.ts';
import { COMBOBOX_INITIAL, type ComboboxState } from './combobox.ts';
import { AffixComboboxView, comboboxHandler, comboboxOptionId } from './components/AffixCombobox.tsx';
import { ItemBasics, ItemEditor } from './components/ItemEditor.tsx';
import { PlanPanel, type PlanPanelProps } from './components/PlanPanel.tsx';
import { Advanced } from './components/Settings.tsx';
import { TargetEditor } from './components/TargetEditor.tsx';
import { initialState, type PlannerAction, type PlannerState } from './reducer.ts';
import { saveSession } from './session.ts';
import { FORBIDDEN_IN_LIST } from './testRecipe.ts';
import { MemoryStorage } from './testStorage.ts';
import { BADGE_TEXT, RARITY_LABELS, STRINGS } from './strings.en.ts';
import { formatChance, materialsSummary, resultView, type MaterialsSummaryView } from './viewModel.ts';

const noop = (): void => {};
/** The plan panel's controls with no request running. */
const idle = { elapsedMs: 0, onCancel: noop, onRetry: noop };

/** A solver that never answers: a server render runs no effects anyway. */
const silentSolver = { solve: () => new Promise<SolveResult>(noop), dependence: () => new Promise<AssumptionId[]>(noop), dispose: noop };

/** Text of a removed control: Greater Affix, manual protection, ready rows. */
const REMOVED_CONTROLS: readonly RegExp[] = [/\bGA\b/, /Greater/, /\bgreat\b/i, /\bprotect(ion|ed)?\b/i, /manualProtect/, /\bready\b/i];

function expectNoRemovedControls(html: string): void {
  for (const pattern of REMOVED_CONTROLS) expect(html, String(pattern)).not.toMatch(pattern);
}

/**
 * Every host element (a `<button>`, a `<p>`…) a hook-free component tree
 * renders, found by calling the function components it is made of. The
 * plan's components keep no state, so their handlers can be called directly.
 */
function hostElements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((n: ReactNode) => hostElements(n));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const { type, props } = node;
  if (typeof type === 'function') return hostElements((type as (p: unknown) => ReactNode)(props));
  const children = hostElements(props.children as ReactNode);
  return typeof type === 'string' ? [node, ...children] : children;
}

/** The `<summary>` of the Advanced section in a markup. */
function advancedSummary(html: string): string {
  const match = /<details class="advanced"[^>]*>\s*<summary>([\s\S]*?)<\/summary>/.exec(html);
  if (match === null) throw new Error('no Advanced section');
  return match[1] ?? '';
}

describe('strings', () => {
  it('is English: no Cyrillic in any interface string', () => {
    const all = JSON.stringify(STRINGS, (_k, v: unknown) => (typeof v === 'function' ? String((v as (...a: unknown[]) => unknown)(1, 'x', 'y')) : v));
    expect(all).not.toMatch(/[\u0400-\u04FF]/);
  });
});

describe('affix lists', () => {
  it('renders a closed combobox: the input with its aria attributes and a hidden, empty listbox', () => {
    const html = renderToStaticMarkup(createElement(AffixComboboxView, { id: 'c', label: STRINGS.item.addRow, state: COMBOBOX_INITIAL, matches: ['Armor', 'Strength'], onEvent: () => false }));
    expect(html).toContain(`<label class="visually-hidden" for="c-input">${STRINGS.item.addRow}</label>`);
    const input = /<input[^>]*>/.exec(html)?.[0] ?? '';
    expect(input).toContain('role="combobox"');
    expect(input).toContain('type="text"');
    expect(input).toContain('aria-autocomplete="list"');
    expect(input).toContain('aria-expanded="false"');
    expect(input).toContain('aria-controls="c-list"');
    expect(input).not.toContain('aria-activedescendant');
    expect(input).toContain(`placeholder="${STRINGS.combobox.placeholder}"`);
    expect(html).toMatch(/<ul id="c-list" role="listbox" aria-label="[^"]*" hidden=""><\/ul>/);
    expect(html).not.toContain('role="option"');
    expect(html).not.toContain(STRINGS.combobox.noMatches);
  });

  it('renders an open combobox with the options, the matched parts marked and the active option selected', () => {
    const state: ComboboxState = { query: 'res', open: true, active: 1 };
    const matches = searchAffixes(['Armor', 'Fire Resistance', 'Cold Resistance'], state.query);
    const html = renderToStaticMarkup(createElement(AffixComboboxView, { id: 'c', label: 'x', state, matches, onEvent: () => false }));
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain(`aria-activedescendant="${comboboxOptionId('c', 1)}"`);
    expect(html).not.toMatch(/role="listbox"[^>]*hidden/);
    expect(html.match(/role="option"/g)).toHaveLength(2);
    expect(html).toContain(`<li id="${comboboxOptionId('c', 0)}" role="option" aria-selected="false">Fire <mark>Res</mark>istance</li>`);
    expect(html).toContain(`<li id="${comboboxOptionId('c', 1)}" role="option" aria-selected="true">Cold <mark>Res</mark>istance</li>`);
    expect(html).not.toContain('Armor');
  });

  it('renders the no-matches text when nothing fits', () => {
    const html = renderToStaticMarkup(createElement(AffixComboboxView, { id: 'c', label: 'x', state: { query: 'zzz', open: true, active: -1 }, matches: [], onEvent: () => false }));
    expect(html).toContain(STRINGS.combobox.noMatches);
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="option"');
  });

  it('adds through the keys and a click, preventing the right defaults, and never on Tab', () => {
    const options = ['Armor', 'Fire Resistance', 'Cold Resistance'];
    let state: ComboboxState = COMBOBOX_INITIAL;
    const added: string[] = [];
    const elements = () => {
      const matches = searchAffixes(options, state.query);
      const onEvent = comboboxHandler(state, matches, (next) => {
        state = next;
      }, (a) => added.push(a));
      return hostElements(createElement(AffixComboboxView, { id: 'c', label: 'x', state, matches, onEvent }));
    };
    const handler = (e: ReactElement<Record<string, unknown>> | undefined, prop: string): ((arg?: unknown) => void) => {
      const h = e?.props[prop];
      if (typeof h !== 'function') throw new Error(`no ${prop}`);
      return h as (arg?: unknown) => void;
    };
    const input = () => elements().find((e) => e.type === 'input');
    const optionsShown = () => elements().filter((e) => e.props.role === 'option');
    /** Presses a key on the input; returns whether its default was prevented. */
    const press = (key: string): boolean => {
      let prevented = false;
      handler(input(), 'onKeyDown')({ key, preventDefault: () => (prevented = true) });
      return prevented;
    };

    handler(input(), 'onFocus')();
    expect(optionsShown()).toHaveLength(3);
    handler(input(), 'onChange')({ target: { value: 'resist' } });
    expect(optionsShown().map((e) => e.props.id)).toEqual([comboboxOptionId('c', 0), comboboxOptionId('c', 1)]);

    // Down then Enter adds the first match and clears the field.
    expect(press('ArrowDown')).toBe(true);
    expect(input()?.props['aria-activedescendant']).toBe(comboboxOptionId('c', 0));
    expect(press('Enter')).toBe(true);
    expect(added).toEqual(['Fire Resistance']);
    expect(state.query).toBe('');

    // Tab closes without adding and keeps its default (focus moves on).
    handler(input(), 'onChange')({ target: { value: 'cold' } });
    expect(press('ArrowDown')).toBe(true);
    expect(press('Tab')).toBe(false);
    expect(added).toEqual(['Fire Resistance']);
    expect(state.open).toBe(false);
    expect(optionsShown()).toHaveLength(0);

    // A press on an option keeps the focus on the input; the click adds it.
    handler(input(), 'onFocus')();
    const [cold] = optionsShown();
    let pressPrevented = false;
    handler(cold, 'onMouseDown')({ preventDefault: () => (pressPrevented = true) });
    expect(pressPrevented).toBe(true);
    handler(cold, 'onClick')();
    expect(added).toEqual(['Fire Resistance', 'Cold Resistance']);

    // Blur closes the list.
    handler(input(), 'onBlur')();
    expect(state.open).toBe(false);
  });

  it('renders item type and rarity on one line', () => {
    const html = renderToStaticMarkup(createElement(ItemBasics, { index: gameIndex, item: item('Boots', ['Movement Speed']), dispatch: noop }));
    expect(html).toMatch(/^<div class="item-line">/);
    // Item types by their data name, as the game shows them.
    expect(html).toContain('<option value="Boots" selected="">Boots</option>');
    expect(html).toContain(RARITY_LABELS.nonLegendary);
    expect(html.match(/<select/g)).toHaveLength(2);
    // Native selects, each with its drawn chevron beside it.
    expect(html.match(/<span class="select"><select [\s\S]*?<\/select><svg class="icon" data-icon="chevron-down"[^>]*aria-hidden="true"/g)).toHaveLength(2);
  });

  it('renders compact current rows, each with a remove button and one enchanted toggle', () => {
    const escapedTitle = STRINGS.item.enchantedTitle.replace(/'/g, '&#x27;');
    const html = renderToStaticMarkup(createElement(ItemEditor, { index: gameIndex, item: item('Boots', ['Movement Speed', 'Strength+ench']), target: target(), dispatch: noop }));
    expect(html).toContain(STRINGS.item.heading);
    expect(html.match(/class="affix-row"/g)).toHaveLength(2);
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html.match(/checked=""/g)).toHaveLength(1);
    // Native checkboxes, each with its drawn check after it.
    expect(html.match(/<span class="checkbox"><input type="checkbox"[^>]*\/><svg class="icon" data-icon="check"[^>]*aria-hidden="true"/g)).toHaveLength(2);
    expect(html).toContain(STRINGS.item.enchanted);
    // The design's label: "Enchanted by Occultist", its lead hidden on narrow screens, the explanation in the title.
    expect(html.match(new RegExp(`<label title="${escapedTitle}" class="toggle enchanted-toggle">[\\s\\S]*?<span><span class="toggle-lead">${STRINGS.item.enchantedLead} </span>${STRINGS.item.enchanted}</span></label>`, 'g'))).toHaveLength(2);
    expect(html).toContain(`aria-label="${STRINGS.item.removeRowLabel('Movement Speed')}"`);
    expect(html).toContain(STRINGS.item.addRow);
    expect(html).not.toContain('Weapon Damage');
    expect(html).not.toContain('role="alert"');
    expectNoRemovedControls(html);
  });

  it('marks an affix in both lists as kept, in both lists', () => {
    const it2 = item('Boots', ['Movement Speed', 'Armor']);
    const t = target('Movement Speed', 'Strength');
    const left = renderToStaticMarkup(createElement(ItemEditor, { index: gameIndex, item: it2, target: t, dispatch: noop }));
    const right = renderToStaticMarkup(createElement(TargetEditor, { index: gameIndex, item: it2, target: t, dispatch: noop }));
    for (const html of [left, right]) {
      expect(html.match(/class="affix-row kept"/g)).toHaveLength(1);
      expect(html.match(/class="kept-mark"/g)).toHaveLength(1);
      // The lock icon is decorative; the label is for screen readers.
      expect(html).toMatch(/<span class="kept-mark"[^>]*><svg class="icon" data-icon="lock"[^>]*aria-hidden="true"/);
      expect(html).toContain(`<span class="visually-hidden">${STRINGS.lists.kept}: </span>`);
      expect(html).toMatch(/class="affix-row kept"><span class="affix-name"><span class="kept-mark"[^>]*>.*?<\/span><\/span>Movement Speed<\/span>/);
      // No in-place affix change, and the add field is one combobox, not a select.
      expect(html).not.toContain('<select');
      expect(html.match(/role="combobox"/g)).toHaveLength(1);
    }
  });

  it('renders a full item, of either rarity, without an add picker and with no problem', () => {
    for (const rarity of ['nonLegendary', 'legendary'] as const) {
      const full = renderToStaticMarkup(createElement(ItemEditor, { index: gameIndex, item: item('Boots', ['Movement Speed', 'Strength', 'Armor', 'Fire Resistance'], rarity), target: target(), dispatch: noop }));
      expect(full).toContain(STRINGS.item.full);
      expect(full).not.toContain('role="combobox"');
      expect(full).not.toContain('role="alert"');
    }
  });

  it('shows the problems of an inconsistent item', () => {
    const html = renderToStaticMarkup(createElement(ItemEditor, { index: gameIndex, item: item('Boots', ['Movement Speed+ench', 'Strength+ench']), target: target(), dispatch: noop }));
    expect(html).toContain('role="alert"');
  });

  it('offers both rarities on a full item, with the one-line rarity hint', () => {
    for (const rarity of ['nonLegendary', 'legendary'] as const) {
      const html = renderToStaticMarkup(createElement(ItemBasics, { index: gameIndex, item: item('Boots', ['Movement Speed', 'Strength', 'Armor', 'Fire Resistance'], rarity), dispatch: noop }));
      expect(html).not.toContain('disabled');
      expect(html).toContain(RARITY_LABELS.nonLegendary);
      expect(html).toContain(RARITY_LABELS.legendary);
      expect(html).toContain(STRINGS.item.rarityHint);
    }
  });

  it('sends the selected rarity, also on a full item', () => {
    const sent: PlannerAction[] = [];
    const tree = ItemBasics({ index: gameIndex, item: item('Boots', ['Movement Speed', 'Strength', 'Armor', 'Fire Resistance'], 'legendary'), dispatch: (a) => sent.push(a) });
    const select = hostElements(tree).find((e) => e.type === 'select' && e.props.id === 'item-rarity');
    const onChange = select?.props.onChange;
    if (typeof onChange !== 'function') throw new Error('no onChange');
    (onChange as (e: { target: { value: string } }) => void)({ target: { value: 'nonLegendary' } });
    expect(sent).toEqual([{ type: 'setRarity', rarity: 'nonLegendary' }]);
  });

  it('dispatches the row of the clicked remove button and enchanted toggle, in both lists', () => {
    // Full lists render no add picker, so the tree is hook-free and its handlers can be called.
    const affixes = ['Movement Speed', 'Strength', 'Armor', 'Fire Resistance'];
    const it4 = item('Boots', affixes);
    const t4 = target(...[...affixes].reverse());
    const sent: PlannerAction[] = [];
    const dispatch = (a: PlannerAction): void => {
      sent.push(a);
    };
    const call = (e: ReactElement<Record<string, unknown>> | undefined, prop: string): void => {
      const handler = e?.props[prop];
      if (typeof handler !== 'function') throw new Error(`no ${prop}`);
      (handler as () => void)();
    };
    const removes = (node: ReactNode) => hostElements(node).filter((e) => e.type === 'button' && e.props.className === 'remove');

    const left = createElement(ItemEditor, { index: gameIndex, item: it4, target: t4, dispatch });
    const leftRemoves = removes(left);
    const toggles = hostElements(left).filter((e) => e.type === 'input' && e.props.type === 'checkbox');
    expect(leftRemoves.map((e) => e.props['aria-label'])).toEqual(affixes.map((a) => STRINGS.item.removeRowLabel(a)));
    expect(toggles).toHaveLength(affixes.length);
    call(leftRemoves[2], 'onClick');
    call(toggles[1], 'onChange');
    expect(sent).toEqual([
      { type: 'removeRow', index: 2 },
      { type: 'toggleEnchanted', index: 1 },
    ]);

    sent.length = 0;
    const rightRemoves = removes(createElement(TargetEditor, { index: gameIndex, item: it4, target: t4, dispatch }));
    expect(rightRemoves.map((e) => e.props['aria-label'])).toEqual(t4.affixes.map((a) => STRINGS.target.removeAffixLabel(a)));
    call(rightRemoves[3], 'onClick');
    expect(sent).toEqual([{ type: 'removeTargetAffix', index: 3 }]);
  });

  it('renders the wanted list with remove buttons and no toggle', () => {
    const html = renderToStaticMarkup(createElement(TargetEditor, { index: gameIndex, item: item('Boots', []), target: target('Movement Speed', 'Strength'), dispatch: noop }));
    expect(html).toContain(STRINGS.target.heading);
    expect(html).not.toContain('type="checkbox"');
    expect(html).toContain(`aria-label="${STRINGS.target.removeAffixLabel('Strength')}"`);
    expect(html).toContain(STRINGS.target.addAffix);
    expect(renderToStaticMarkup(createElement(TargetEditor, { index: gameIndex, item: item('Boots', []), target: target(), dispatch: noop }))).toContain(STRINGS.target.noAffixes);
  });
});

describe('the page layout', () => {
  const saved: PlannerState = { ...initialState(gameIndex), item: item('Ring', ['Critical Strike Chance']), target: target('Cooldown Reduction') };
  const render = (state: PlannerState): string => {
    const storage = new MemoryStorage();
    saveSession(storage, gameIndex, state);
    return renderToStaticMarkup(createElement(App, { storage, solver: silentSolver }));
  };

  it('puts the header, the item line, both lists, the plan and Advanced in that order', () => {
    const html = render(saved);
    const order = ['class="app-header"', STRINGS.session.reset, 'class="item-line"', 'id="item-heading"', 'id="target-heading"', STRINGS.verdict.solving, 'class="advanced"'];
    const at = order.map((s) => html.indexOf(s));
    for (const i of at) expect(i).toBeGreaterThan(-1);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).toContain('Critical Strike Chance');
    expect(html).toContain('Cooldown Reduction');
  });

  it('keeps Advanced closed, with the prisms, the rules and the data footer inside, and no notice by default', () => {
    const html = render(saved);
    expect(html).toContain('<details class="advanced">');
    expect(html).not.toMatch(/<details class="advanced"[^>]*\sopen/);
    const summary = advancedSummary(html);
    expect(summary).toContain(STRINGS.advanced.heading);
    expect(summary).not.toContain('advanced-notice');
    const inside = html.slice(html.indexOf('<details class="advanced">'));
    expect(inside).toContain(STRINGS.settings.prismsHeading);
    expect(inside).toContain(STRINGS.settings.assumptionsHeading);
    expect(inside).toContain(gameIndex.data.d4data.commit);
    expect(inside.match(/type="number"/g)).toHaveLength(gameIndex.prisms.length);
  });

  it('shows the notice in the summary when a prism count is entered', () => {
    const summary = advancedSummary(render({ ...saved, inventory: { ...saved.inventory, [prismId("Adept's Tuning Prism")]: 0 } }));
    expect(summary).toContain('advanced-notice');
    expect(summary).toContain(STRINGS.advanced.prismsSet(1));
  });

  it('shows the notice in the summary when an assumption is not at its default', () => {
    for (const id of ASSUMPTION_IDS) {
      const other = ASSUMPTIONS[id].choices.find((c) => c.value !== DEFAULT_ASSUMPTIONS[id])?.value;
      const assumptions = { ...DEFAULT_ASSUMPTIONS, [id]: other } as Assumptions;
      const html = renderToStaticMarkup(createElement(Advanced, { index: gameIndex, assumptions, inventory: initialState(gameIndex).inventory, dispatch: noop }));
      expect(advancedSummary(html), id).toContain(STRINGS.advanced.rulesChanged(1));
    }
  });

  it('adds affixes in both lists through one combobox each, with no datalist and no select', () => {
    const html = render(saved);
    expect(html).not.toContain('<datalist');
    for (const section of ['item-editor', 'target-editor']) {
      const body = new RegExp(`<section class="[^"]*\\b${section}\\b[^"]*"[\\s\\S]*?</section>`).exec(html)?.[0] ?? '';
      expect(body, section).not.toBe('');
      expect(body.match(/role="combobox"/g), section).toHaveLength(1);
      expect(body, section).not.toContain('<select');
    }
  });

  it('holds no Greater Affix or protection control', () => {
    const html = render({ ...saved, item: item('Boots', ['Movement Speed', 'Strength+ench']), target: target('Movement Speed', 'Armor') });
    expectNoRemovedControls(html);
    // The only checkboxes are the enchanted toggles, one per current row.
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
  });
});

/** A text as `renderToStaticMarkup` escapes it. */
function escaped(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}

/** The markup of a materials summary: its label, a chip per count, the estimate label. */
function summaryMarkup(s: MaterialsSummaryView): string {
  const chips = s.chips.map((c) => `<span class="chip">${escaped(c)}</span> `).join('');
  return `<p class="materials-line"><span class="materials-label">${escaped(s.label)}</span> ${chips}<span class="materials-note">${escaped(s.note)}</span></p>`;
}

/** A text as a regular expression matching it literally. */
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The markup of a collapsed block's summary: the chevron icon, then the text. */
const TOGGLE = (text: string): RegExp => new RegExp(`<summary><svg class="icon toggle-chevron" data-icon="chevron-right"[^>]*>[\\s\\S]*?</svg>${literal(escaped(text))}</summary>`);

describe('the plan panel', () => {
  const solved = (c: { state: PlannerState['item']; target: PlannerState['target']; inventory: PlannerState['inventory'] }): SolveResult =>
    solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false });
  const results = {
    // Case 1's boots: safe.
    safe: solved(REGRESSION.boots),
    // Case 2's axe with a row enchanted and no Adept's: safe if you farm, with an at-hand risky route.
    farm: solved(REGRESSION.axeEnchantedNoAdept),
    // Case 4's pants: risky.
    risky: solved(REGRESSION.pants),
    // Case 3's amulet: impossible.
    impossible: solved(REGRESSION.amulet),
    done: solved({ state: item('Boots', ['Movement Speed', 'Strength']), target: target('Movement Speed', 'Strength'), inventory: {} }),
  };
  const render = (result: SolveResult): string => renderToStaticMarkup(createElement(PlanPanel, { index: gameIndex, status: { kind: 'ready', result }, ...idle }));
  const html = Object.fromEntries(Object.entries(results).map(([k, r]) => [k, render(r)])) as Record<keyof typeof results, string>;

  it('solves each verdict the panel is shown for', () => {
    expect(Object.fromEntries(Object.entries(results).map(([k, r]) => [k, r.verdict]))).toEqual({
      safe: 'safe',
      farm: 'safeNeedsPrisms',
      risky: 'risky',
      impossible: 'impossible',
      done: 'done',
    });
  });

  it('leads with one verdict line, then the numbered recipe, the materials line and the re-plan line (safe)', () => {
    const page = html.safe;
    expect(page.match(/class="verdict-line/g)).toHaveLength(1);
    expect(page).toContain(BADGE_TEXT.safe.label);
    expect(page.match(/<ol class="recipe-list">/g)).toHaveLength(1);
    expect(page.indexOf('class="verdict-line')).toBeLessThan(page.indexOf('id="plan-heading"'));
    expect(page.indexOf('id="plan-heading"')).toBeLessThan(page.indexOf('<ol class="recipe-list">'));
    expect(page.match(/<li class="list-item/g)).toHaveLength(resultView(gameIndex, results.safe).list?.steps.length ?? -1);
    // Each step beside its decorative number badge, counted from 1.
    const badges = [...page.matchAll(/<li class="list-item[^"]*"[^>]*><div class="step-row"><span class="step-number" aria-hidden="true">(\d+)<\/span><p class="list-item-line">/g)].map((m) => Number(m[1]));
    expect(badges).toEqual(badges.map((_, i) => i + 1));
    expect(badges.length).toBe(resultView(gameIndex, results.safe).list?.steps.length ?? -1);
    // A flat recipe: no nested list inside the plan.
    const plan = page.slice(page.indexOf('<ol class="recipe-list">'), page.indexOf('</ol>') + 5);
    expect(plan.match(/<(ol|ul)\b/g)).toHaveLength(1);
    // A safe route has no risk mark.
    expect(page).not.toContain('class="warning list-risk"');
    expect(page).not.toContain('list-item-risky');
    if (results.safe.materials === null) throw new Error('no materials');
    expect(page).toContain(summaryMarkup(materialsSummary(results.safe.materials)));
    expect(page.indexOf('<ol class="recipe-list">')).toBeLessThan(page.indexOf('class="materials-line"'));
    expect(page).toContain(escaped(STRINGS.recipe.replan));
    // No alternative for a safe result, and no truncation for a short list.
    expect(page).not.toContain('class="alternative"');
    expect(page).not.toContain('list-truncated');
  });

  it('keeps the materials detail collapsed', () => {
    expect(html.safe).toMatch(new RegExp(`<details class="materials-details">${TOGGLE(STRINGS.materials.detailHeading).source}`));
    expect(html.safe).not.toMatch(/<details[^>]*\sopen/);
  });

  it('puts the at-hand risky route of a safe-if-you-farm result in a collapsed block of its own, with its chance', () => {
    const page = html.farm;
    const alt = results.farm.alternative;
    if (alt === null) throw new Error('no at-hand risky route');
    expect(page).toContain(BADGE_TEXT.safeNeedsPrisms.label);
    expect(page.match(/<details class="alternative">/g)).toHaveLength(1);
    expect(page).not.toMatch(/<details[^>]*\sopen/);
    const block = page.slice(page.indexOf('<details class="alternative">'));
    expect(block).toMatch(new RegExp(`^<details class="alternative">${TOGGLE(STRINGS.recipe.alternative(formatChance(alt.successChance))).source}<ol class="recipe-list">`));
    expect(block).toContain(formatChance(alt.successChance));
    expect(block).toContain(summaryMarkup(materialsSummary(alt.materials)));
    // The safe list before it, the at-hand list inside it.
    expect(page.match(/<ol class="recipe-list">/g)).toHaveLength(2);
    expect(page.indexOf('<ol class="recipe-list">')).toBeLessThan(page.indexOf('<details class="alternative">'));
  });

  it('marks exactly the risky steps of a risky recipe', () => {
    const page = html.risky;
    const items = resultView(gameIndex, results.risky).list?.steps ?? [];
    const risky = items.filter((i) => i.risk !== null);
    expect(risky.length).toBeGreaterThan(0);
    expect(page.match(/class="warning list-risk"/g)).toHaveLength(risky.length);
    // Item by item: the mark sits in the item whose view carries a risk.
    const segments = page.split('<li class="list-item').slice(1);
    expect(segments).toHaveLength(items.length);
    for (const [i, segment] of segments.entries()) {
      const r = items[i]?.risk ?? null;
      expect(segment.includes('class="warning list-risk"'), `item ${i + 1}`).toBe(r !== null);
      expect(segment.startsWith(' list-item-risky"'), `item ${i + 1}`).toBe(r !== null);
      if (r !== null) expect(segment).toContain(escaped(r));
    }
    expect(page).not.toContain('class="alternative"');
  });

  it('prints no list for an impossible or a reached target', () => {
    for (const kind of ['impossible', 'done'] as const) {
      const page = html[kind];
      expect(page, kind).toContain(BADGE_TEXT[kind].label);
      expect(page, kind).not.toContain('recipe-list');
      expect(page, kind).not.toContain('id="plan-heading"');
      expect(page, kind).not.toContain(escaped(STRINGS.recipe.replan));
      expect(page, kind).not.toContain('class="materials-line"');
    }
  });

  it('asks for no outcome: no buttons, no select, no "What happened"', () => {
    for (const [kind, page] of Object.entries(html)) {
      expect(page, kind).not.toContain('<button');
      expect(page, kind).not.toContain('<select');
      expect(page, kind).not.toContain('class="outcome');
      expect(page, kind).not.toMatch(/what happened|what did you get/i);
      expect(page, kind).not.toMatch(/\bApply\b/);
      expectNoRemovedControls(page);
    }
  });

  it('prints the truncation line under a cut list, and none under a whole one', () => {
    const recipe = results.safe.recipe;
    if (recipe === null) throw new Error('no recipe');
    const cut = render({ ...results.safe, recipe: { ...recipe, omittedSteps: 3 } });
    expect(cut).toMatch(new RegExp(`<p class="warning list-truncated" role="note"><svg class="icon" data-icon="triangle-alert"[^>]*aria-hidden="true"[^>]*>[\\s\\S]*?</svg><span>${literal(escaped(STRINGS.recipe.truncated(3)))}</span></p>`));
    expect(cut.indexOf('<ol class="recipe-list">')).toBeLessThan(cut.indexOf('list-truncated'));
    expect(html.safe).not.toContain('list-truncated');
  });

  it('shows no chance line, no better-route line, no unconfirmed-rule text and no estimates note', () => {
    const REMOVED: readonly string[] = ['Chance to reach the goal without loss', 'There is a more reliable route', 'unverified', 'Chances and costs are estimates'];
    const expectNone = (page: string, name: string): void => {
      for (const text of REMOVED) expect(page, `${name}: ${text}`).not.toContain(text);
      for (const cls of ['class="reference"', 'class="badge', 'class="estimates', 'dependence']) expect(page, `${name}: ${cls}`).not.toContain(cls);
    };
    // Case 4's pants: a risky recipe beside a better unrestricted route.
    const ref = results.risky.reference;
    if (ref === null) throw new Error('case 4 has no reference');
    expect(results.risky.verdict).toBe('risky');
    expectNone(html.risky, 'risky');
    // Every variant of the reference, and a checked result that depends on an unconfirmed rule.
    expectNone(render({ ...results.risky, reference: { verdict: 'risky', successChance: 0.8 } }), 'risky reference');
    expectNone(render({ ...results.risky, reference: { verdict: 'safe', successChance: 1 } }), 'safe reference');
    expectNone(render({ ...results.safe, verdict: 'safeNeedsPrisms', reference: { verdict: 'safe', successChance: 1 } }), 'safe at hand');
    expectNone(render({ ...results.risky, dependsOn: ['families'], dependenceChecked: true }), 'depends on a rule');
    for (const [kind, page] of Object.entries(html)) expectNone(page, kind);
    // What stays: the verdict line, the recipe with its risk marks and the materials line.
    expect(html.risky.match(/class="verdict-line/g)).toHaveLength(1);
    expect(html.risky).toContain(BADGE_TEXT.risky.label);
    expect(html.risky).toContain('class="warning list-risk"');
    expect(html.risky).toContain('class="materials-line"');
    expect(html.risky).toContain(escaped(STRINGS.recipe.replan));
  });

  it('shows the reference verdict and one plain line, and no list, when no short recipe exists', () => {
    const noRecipe: SolveResult = {
      ...results.risky,
      noRecipe: true,
      recipe: null,
      materials: null,
      successChance: 0,
      shape: ['noRecipe'],
      reference: { verdict: 'risky', successChance: 0.42 },
      alternative: null,
    };
    const page = render(noRecipe);
    expect(page).toContain(BADGE_TEXT.risky.label);
    expect(page).toContain(`<p class="no-recipe">${escaped(STRINGS.recipe.noRecipe)}</p>`);
    expect(page).toContain(escaped(STRINGS.verdict.risky));
    expect(page).not.toContain('Chance to reach the goal without loss');
    expect(page).not.toContain('<ol');
    expect(page).not.toContain('id="plan-heading"');
    expect(page).not.toContain('class="reference"');
    expect(page).not.toContain('class="materials-line"');
    const safe = render({ ...noRecipe, verdict: 'safe', reference: { verdict: 'safe', successChance: 1 } });
    expect(safe).toContain(BADGE_TEXT.safe.label);
    expect(safe).toContain(escaped(STRINGS.recipe.noRecipe));
    expect(safe).not.toContain('<ol');
  });
});

describe('the printed recipe of every regression case and probe', () => {
  const entries = [...ALL_CASES, ...ALL_PROBES].map((c) => {
    const result = solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false });
    const page = renderToStaticMarkup(createElement(PlanPanel, { index: gameIndex, status: { kind: 'ready', result }, ...idle }));
    return { name: c.name, result, page };
  });
  /** The text of each printed `<ol>`, tags stripped and entities decoded. */
  const listTexts = (page: string): string[] =>
    [...page.matchAll(/<ol\b[\s\S]*?<\/ol>/g)].map((m) =>
      m[0]
        .replace(/<[^>]+>/g, ' ')
        .replace(/&#x27;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&'),
    );

  it('prints every route whole, in at most 20 steps', () => {
    for (const { name, result } of entries) {
      if (result.recipe === null) continue;
      expect(result.recipe.omittedSteps, name).toBe(0);
      expect(result.recipe.steps.length, name).toBeLessThanOrEqual(20);
      expect(result.noRecipe, name).toBe(false);
    }
    expect(entries.filter((e) => e.result.recipe !== null).length).toBeGreaterThan(0);
  });

  it('has no nested list anywhere in the plan', () => {
    for (const { name, result, page } of entries) {
      const at = page.indexOf('<section class="route-plan"');
      if (result.recipe === null) {
        expect(at, name).toBe(-1);
        continue;
      }
      const plan = page.slice(at);
      expect(plan, name).not.toContain('<ul');
      // Each list closes before the next one opens.
      const tags = [...plan.matchAll(/<(\/?)(ol|ul)\b/g)].map((m) => m[1] === '/');
      expect(tags.length % 2, name).toBe(0);
      tags.forEach((closing, i) => expect(closing, `${name}: list tag ${i}`).toBe(i % 2 === 1));
      expect(listTexts(page).length, name).toBe(result.alternative === null ? 1 : 2);
    }
  });

  it('uses none of the forbidden wordings in any printed list', () => {
    for (const { name, page } of entries) {
      for (const text of listTexts(page)) {
        for (const pattern of FORBIDDEN_IN_LIST) expect(text, `${name}: ${String(pattern)}`).not.toMatch(pattern);
      }
    }
  });

  it('marks risk only on steps whose own craft can hit a kept affix, with one mark per risky step', () => {
    for (const { name, result, page } of entries) {
      const steps = result.recipe?.steps ?? [];
      const own = page.slice(0, page.indexOf('<details class="alternative">') >= 0 ? page.indexOf('<details class="alternative">') : undefined);
      expect(own.match(/class="warning list-risk"/g)?.length ?? 0, name).toBe(steps.filter((s) => s.risk !== null).length);
      if (result.verdict === 'safe') expect(steps.every((s) => s.risk === null), name).toBe(true);
    }
  });
});

describe('planning progress, Cancel and retry', () => {
  const axe = REGRESSION.axeNoAdept;
  const result = solve(axe.state, axe.target, DEFAULT_ASSUMPTIONS, axe.inventory, { checkDependence: false });
  const exploring: SolveProgress = { stage: 'allRoutes', states: 123456, pass: null, alternative: null };
  const calls: string[] = [];
  const panel = (status: PlanPanelProps['status'], elapsedMs: number) =>
    createElement(PlanPanel, {
      index: gameIndex,
      status,
      elapsedMs,
      onCancel: () => calls.push('cancel'),
      onRetry: () => calls.push('retry'),
    });
  const render = (status: PlanPanelProps['status'], elapsedMs: number): string => renderToStaticMarkup(panel(status, elapsedMs));
  /** The contents of every polite live region in a markup. */
  const liveRegions = (html: string): string[] => [...html.matchAll(/<p[^>]*role="status"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => m[1] ?? '');
  const buttons = (status: PlanPanelProps['status'], elapsedMs: number, className: string) =>
    hostElements(panel(status, elapsedMs)).filter((e) => e.type === 'button' && e.props.className === className);
  const click = (status: PlanPanelProps['status'], elapsedMs: number, className: string): string[] => {
    calls.length = 0;
    const found = buttons(status, elapsedMs, className);
    expect(found, className).toHaveLength(1);
    const onClick = found[0]?.props.onClick;
    if (typeof onClick !== 'function') throw new Error('no onClick');
    (onClick as () => void)();
    return [...calls];
  };

  it('shows only the short text while a fast solve runs, with no detail and no Cancel', () => {
    const html = render({ kind: 'solving', progress: exploring }, 250);
    expect(html).toContain(STRINGS.verdict.solving);
    expect(html).not.toContain(STRINGS.progress.stages.allRoutes);
    expect(html).not.toContain(STRINGS.progress.cancel);
    expect(html).not.toContain('progress-detail');
  });

  it('shows the stage in the live region and the counters, elapsed time and Cancel beside it', () => {
    const html = render({ kind: 'solving', progress: exploring }, 4200);
    expect(html).toContain(STRINGS.progress.stages.allRoutes);
    expect(html).toContain(STRINGS.progress.states('123,456'));
    expect(html).toContain(STRINGS.progress.elapsed(4));
    expect(html).toContain(`<button type="button" class="progress-cancel">${STRINGS.progress.cancel}</button>`);
    const live = liveRegions(html);
    expect(live).toHaveLength(1);
    expect(live[0]).toContain(STRINGS.verdict.solving);
    expect(live[0]).toContain(STRINGS.progress.stages.allRoutes);
    // The live region holds no counters: their ticking is not read out.
    for (const counter of ['States explored', 'elapsed', 'Pass', '%', STRINGS.progress.cancel]) expect(live[0], counter).not.toContain(counter);
    expect(html.indexOf('class="progress-detail"')).toBeGreaterThan(html.indexOf('class="progress-status"'));
  });

  it('cancels the running solve from its Cancel button', () => {
    expect(click({ kind: 'solving', progress: exploring }, 1000, 'progress-cancel')).toEqual(['cancel']);
    expect(buttons({ kind: 'solving', progress: exploring }, 100, 'progress-cancel')).toHaveLength(0);
  });

  it('renders the cancelled state with a run-again button', () => {
    const html = render({ kind: 'cancelled' }, 0);
    expect(html).toContain(STRINGS.verdict.cancelled);
    expect(html).toContain(STRINGS.verdict.retry);
    expect(html).not.toContain(STRINGS.progress.cancel);
    expect(click({ kind: 'cancelled' }, 0, 'plan-retry')).toEqual(['retry']);
  });

  it('shows a ready plan with no running request: no live progress, no button', () => {
    const html = render({ kind: 'ready', result }, 1500);
    expect(html).toContain(BADGE_TEXT.safe.label);
    expect(html).toContain(STRINGS.recipe.heading);
    expect(html).not.toContain('class="progress');
    expect(html).not.toContain(STRINGS.progress.cancel);
    expect(html).not.toContain('<button');
  });
});

describe('no outcome reporting left in the page sources', () => {
  // `src` is type-checked without Node's types, so `fs` is reached untyped
  // (as in `styles.test.ts`).
  interface Entry {
    name: string;
    isDirectory(): boolean;
  }
  interface Fs {
    readdirSync(path: URL, options: { withFileTypes: true }): Entry[];
    readFileSync(path: URL, encoding: 'utf8'): string;
  }
  const FS_MODULE = 'node:fs';
  const REMOVED: readonly string[] = ['reportOutcome', 'onOutcome', 'outcomeEvent', 'What did you get'];

  /**
   * Every page source under a directory, recursively: the .ts and .tsx files
   * but the tests, which name the removed words to check they are gone.
   */
  function sources(fs: Fs, dir: URL): URL[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      if (e.isDirectory()) return sources(fs, new URL(`${e.name}/`, dir));
      return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [new URL(e.name, dir)] : [];
    });
  }

  it('finds no reportOutcome, onOutcome, outcomeEvent or "What did you get" under src/ui', async () => {
    const fs = (await import(/* @vite-ignore */ FS_MODULE)) as Fs;
    const files = sources(fs, new URL('./', import.meta.url));
    // The walk reaches the components and this directory's modules.
    expect(files.some((f) => f.pathname.endsWith('/components/PlanPanel.tsx'))).toBe(true);
    expect(files.some((f) => f.pathname.endsWith('/viewModel.ts'))).toBe(true);
    expect(files.some((f) => /\.test\.tsx?$/.test(f.pathname))).toBe(false);
    const found = files.flatMap((f) => {
      const text = fs.readFileSync(f, 'utf8');
      return REMOVED.filter((word) => text.includes(word)).map((word) => `${f.pathname.slice(f.pathname.lastIndexOf('/src/ui/') + 1)}: ${word}`);
    });
    expect(found).toEqual([]);
  });
});
