import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { item, prismId, target } from '../rules/testUtil.ts';
import { ASSUMPTION_IDS, ASSUMPTIONS, DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import type { AssumptionId, Assumptions } from '../rules/types.ts';
import { CASES as REGRESSION } from '../solver/regressionCases.ts';
import { solve } from '../solver/solve.ts';
import type { SolveResult } from '../solver/types.ts';
import { App } from './App.tsx';
import { AffixPicker } from './components/AffixPicker.tsx';
import { ItemBasics, ItemEditor } from './components/ItemEditor.tsx';
import { PlanPanel } from './components/PlanPanel.tsx';
import { Advanced } from './components/Settings.tsx';
import { TargetEditor } from './components/TargetEditor.tsx';
import { initialState, type PlannerAction, type PlannerState } from './reducer.ts';
import { saveSession } from './session.ts';
import { MemoryStorage } from './testStorage.ts';
import { BADGE_TEXT, ITEM_TYPE_LABELS, RARITY_LABELS, STRINGS } from './strings.ru.ts';
import { resultView, type ReportOutcomeAction } from './viewModel.ts';

const noop = (): void => {};

/** A solver that never answers: a server render runs no effects anyway. */
const silentSolver = { solve: () => new Promise<SolveResult>(noop), dependence: () => new Promise<AssumptionId[]>(noop), dispose: noop };

/** Text of a removed control: Greater Affix, manual protection, ready rows. */
const REMOVED_CONTROLS: readonly RegExp[] = [/\bGA\b/, /Greater/, /велик/i, /защит/i, /manualProtect/, /готов(ая|ую|ые|ых)/];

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
  it('has a Russian label for every item type in the data', () => {
    for (const t of gameIndex.itemTypes) expect(ITEM_TYPE_LABELS[t.id], t.id).toMatch(/[А-Яа-яЁё]/);
  });
});

describe('affix lists', () => {
  it('renders the affix picker for adding only, with the legal options', () => {
    const html = renderToStaticMarkup(createElement(AffixPicker, { label: STRINGS.item.addRow, options: ['Armor', 'Strength'], onAdd: noop }));
    expect(html).toContain('type="search"');
    expect(html).toContain('Armor');
    expect(html).toContain(`${STRINGS.item.addRow}…`);
    expect(html.match(/selected=""/g)).toEqual(['selected=""']);
    expect(html).toContain('<option value="" selected="">');
  });

  it('renders an empty affix picker with the no-match option', () => {
    const html = renderToStaticMarkup(createElement(AffixPicker, { label: 'x', options: [], onAdd: noop }));
    expect(html).toContain(STRINGS.picker.noMatches);
  });

  it('renders item type and rarity on one line', () => {
    const html = renderToStaticMarkup(createElement(ItemBasics, { index: gameIndex, item: item('Boots', ['Movement Speed']), dispatch: noop }));
    expect(html).toMatch(/^<div class="item-line">/);
    expect(html).toContain(ITEM_TYPE_LABELS.Boots);
    expect(html).toContain(RARITY_LABELS.nonLegendary);
    expect(html.match(/<select/g)).toHaveLength(2);
  });

  it('renders compact current rows, each with a remove button and one enchanted toggle', () => {
    const html = renderToStaticMarkup(createElement(ItemEditor, { index: gameIndex, item: item('Boots', ['Movement Speed', 'Strength+ench']), target: target(), dispatch: noop }));
    expect(html).toContain(STRINGS.item.heading);
    expect(html.match(/class="affix-row"/g)).toHaveLength(2);
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).toContain(STRINGS.item.enchanted);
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
      // The lock is decorative; the label is for screen readers.
      expect(html).toContain('<span aria-hidden="true">🔒 </span>');
      expect(html).toContain(`<span class="visually-hidden">${STRINGS.lists.kept}: </span>`);
      expect(html).toMatch(/class="affix-row kept"><span class="affix-name"><span class="kept-mark"[^>]*>.*?<\/span><\/span>Movement Speed<\/span>/);
      // No in-place affix change: the add picker is the one select.
      expect(html.match(/<select/g)).toHaveLength(1);
    }
  });

  it('renders a full item without an add picker, and shows problems', () => {
    const full = renderToStaticMarkup(createElement(ItemEditor, { index: gameIndex, item: item('Boots', ['Movement Speed', 'Strength', 'Armor', 'Fire Resistance'], 'nonLegendary'), target: target(), dispatch: noop }));
    expect(full).toContain(STRINGS.item.full);
    expect(full).not.toContain('<select');
    expect(full).toContain('role="alert"');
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

  it('holds no Greater Affix or protection control', () => {
    const html = render({ ...saved, item: item('Boots', ['Movement Speed', 'Strength+ench']), target: target('Movement Speed', 'Armor') });
    expectNoRemovedControls(html);
    // The only checkboxes are the enchanted toggles, one per current row.
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
  });
});

describe('the plan panel', () => {
  // The ticket's regression 2 axe without Adept's: a safe route whose first step has several outcomes.
  const axe = REGRESSION.axeNoAdept;
  const state: PlannerState = { ...initialState(gameIndex), item: axe.state, target: axe.target, inventory: { ...initialState(gameIndex).inventory, ...axe.inventory } };
  const result = solve(state.item, state.target, DEFAULT_ASSUMPTIONS, state.inventory, { checkDependence: false });
  const flags = { confirming: false, changed: false, dependencePending: false, dependenceCancelled: false, dependenceProgress: null };
  const panel = (onOutcome: (action: ReportOutcomeAction) => void, f = flags) =>
    createElement(PlanPanel, { index: gameIndex, state, status: { kind: 'ready', result, ...f }, onOutcome });
  const render = (f = flags) => renderToStaticMarkup(panel(noop, f));
  const outcomes = resultView(gameIndex, state, result).next?.outcomes ?? [];

  it('leads with one verdict line, then the next step', () => {
    const html = render();
    expect(html.match(/class="verdict-line/g)).toHaveLength(1);
    expect(html).toContain(BADGE_TEXT.safe.label);
    expect(html.indexOf('class="verdict-line')).toBeLessThan(html.indexOf('id="next-heading"'));
    expect(html).toContain('class="next-action card"');
  });

  it('renders one button per outcome, grouped, with its estimated chance, and no select or apply button', () => {
    expect(outcomes.length).toBeGreaterThan(1);
    const html = render();
    expect(html.match(/<button type="button" class="outcome"/g)).toHaveLength(outcomes.length);
    for (const o of outcomes) {
      expect(o.chance).toContain(STRINGS.estimate);
      expect(html).toContain(o.chance);
    }
    expect(html).toContain('class="outcome-group"');
    expect(html).not.toContain('<select');
    expect(html).not.toMatch(/Применить/);
    expectNoRemovedControls(html);
  });

  it('reports exactly the clicked outcome, once per single click or key press', () => {
    const reported: ReportOutcomeAction[] = [];
    const buttons = hostElements(panel((a) => reported.push(a))).filter((e) => e.type === 'button' && e.props.className === 'outcome');
    expect(buttons).toHaveLength(outcomes.length);
    const pick = outcomes.length - 1;
    const onClick = buttons[pick]?.props.onClick;
    if (typeof onClick !== 'function') throw new Error('no onClick');
    // A keyboard activation has detail 0, a mouse click 1.
    (onClick as (e: { detail: number }) => void)({ detail: 0 });
    (onClick as (e: { detail: number }) => void)({ detail: 1 });
    expect(reported).toEqual([outcomes[pick]?.action, outcomes[pick]?.action]);
  });

  it('ignores the second click of a double-click, which would land on the next step', () => {
    const reported: ReportOutcomeAction[] = [];
    const buttons = hostElements(panel((a) => reported.push(a))).filter((e) => e.type === 'button' && e.props.className === 'outcome');
    const onClick = buttons[0]?.props.onClick;
    if (typeof onClick !== 'function') throw new Error('no onClick');
    (onClick as (e: { detail: number }) => void)({ detail: 2 });
    expect(reported).toEqual([]);
  });

  it('ignores the repeats of a held key, which would land on the next step', () => {
    const buttons = hostElements(panel(() => {})).filter((e) => e.type === 'button' && e.props.className === 'outcome');
    const onKeyDown = buttons[0]?.props.onKeyDown;
    if (typeof onKeyDown !== 'function') throw new Error('no onKeyDown');
    const prevented: boolean[] = [];
    for (const repeat of [false, true]) {
      let p = false;
      (onKeyDown as (e: { repeat: boolean; preventDefault: () => void }) => void)({ repeat, preventDefault: () => (p = true) });
      prevented.push(p);
    }
    expect(prevented).toEqual([false, true]);
  });

  it('keeps the route and the expected cost in collapsed details', () => {
    const html = render();
    expect(html).toMatch(/<details class="materials-details"><summary>/);
    expect(html).not.toMatch(/<details[^>]*\sopen/);
  });

  it('renders a followed step being confirmed, with the dependence check pending', () => {
    const html = render({ ...flags, confirming: true, dependencePending: true });
    expect(html).toContain(STRINGS.verdict.confirming);
    expect(html).toContain('class="plan-confirming" role="status" aria-busy="true"');
    expect(html).toContain(STRINGS.verdict.dependencePending);
    expect(html).toContain(STRINGS.next.heading);
    expect(html).toContain(STRINGS.next.outcomesHeading);
    expect(html).not.toContain(STRINGS.verdict.changed);
    expect(html).not.toContain('role="alert"');
  });

  it('renders the change notice as an alert once the confirmation differs', () => {
    const html = render({ ...flags, changed: true });
    expect(html).toContain(STRINGS.verdict.changed);
    expect(html).toContain('role="alert"');
    expect(html).not.toContain(STRINGS.verdict.confirming);
    expect(html).not.toContain(STRINGS.verdict.dependencePending);
  });

  it('marks kept rows among the rows a step can change, and collapses the risky routes', () => {
    const risky: PlannerState = {
      ...state,
      item: item('Axe', ['Strength', 'Life On Hit', 'Fire Damage Multiplier', 'Life on Kill']),
      target: target('Strength', 'Life On Hit', 'Weapon Damage', 'Maximum Life'),
    };
    const r = solve(risky.item, risky.target, DEFAULT_ASSUMPTIONS, risky.inventory, { checkDependence: false });
    expect(r.verdict).toBe('risky');
    const html = renderToStaticMarkup(createElement(PlanPanel, { index: gameIndex, state: risky, status: { kind: 'ready', result: r, ...flags }, onOutcome: noop }));
    expect(html).toMatch(/<ul class="touches"><li class="kept"><span class="kept-mark"/);
    expect(html).toContain('<details class="risky-routes"><summary>');
  });
});
