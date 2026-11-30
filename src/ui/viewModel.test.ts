import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { analyzeAction, enumerateActions, type ActionAnalysis } from '../rules/actions.ts';
import { ASSUMPTION_IDS, ASSUMPTIONS, DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { checkItemState } from '../rules/state.ts';
import { isGoalMet } from '../rules/target.ts';
import { ctxWith, item, prismId, target } from '../rules/testUtil.ts';
import { isPrismAvailable, type AssumptionId, type ItemState, type PrismInventory, type Target } from '../rules/types.ts';
import { ExplorationCapError } from '../solver/explore.ts';
import type { SolveProgress } from '../solver/progress.ts';
import { CASES as REGRESSION } from '../solver/regressionCases.ts';
import { solve } from '../solver/solve.ts';
import { recipe, syntheticIndex, THING } from '../solver/testData.ts';
import type { CheaperPrism, NextStep, SolveResult } from '../solver/types.ts';
import { App } from './App.tsx';
import { NextAction } from './components/NextAction.tsx';
import { PlanPanel } from './components/PlanPanel.tsx';
import { RiskyRoutes } from './components/RiskyRoutes.tsx';
import { Settings } from './components/Settings.tsx';
import { VerdictPanel } from './components/VerdictPanel.tsx';
import { initialState, makeReducer, type PlannerState } from './reducer.ts';
import { saveSession } from './session.ts';
import { ASSUMPTION_TEXT, BADGE_TEXT, ruPlural, STRINGS, type BadgeKind } from './strings.ru.ts';
import { serializeSession } from './session.ts';
import { MemoryStorage } from './testStorage.ts';
import {
  actionView,
  advancedView,
  affixListsView,
  COST_WARNING_PRISMS,
  errorMessage,
  footerView,
  formatChance,
  formatEstimate,
  itemRowText,
  groupOutcomes,
  outcomeViews,
  parseCountInput,
  prismCountsView,
  prismName,
  progressView,
  PROGRESS_DETAIL_DELAY_MS,
  reasonText,
  resultView,
  settingsView,
  stepRowText,
  stepView,
  verdictLine,
  type ResultView,
} from './viewModel.ts';

const PROTECTOR = prismId("Protector's Tuning Prism");
const ADEPT = prismId("Adept's Tuning Prism");
const NO_PRISMS: PrismInventory = Object.fromEntries(gameIndex.prisms.map((p) => [p.id, 0]));
const EST = STRINGS.estimate;

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('missing value');
  return value;
}
const noop = (): void => {};
/** The plan panel's controls with no request running. */
const idle = { elapsedMs: 0, onCancel: noop, onRetry: noop, onRetryDependence: noop };

/** An analysed action as the next step it would be. */
const asNext = (analysis: ActionAnalysis): NextStep => ({ action: analysis.action, analysis });

interface Case {
  item: ItemState;
  target: Target;
  inventory: PrismInventory;
}

// A Legendary Axe with the Occultist slot on a kept row: the only safe route rerolls with Protector's prisms.
const SLOT_TAKEN = item('Axe', ['Strength', 'Life On Hit+ench', 'Fire Damage Multiplier', 'Life on Kill'], 'legendary');
const SLOT_TAKEN_TARGET = target('Strength', 'Life On Hit', 'Maximum Life');
// The ticket's regression 1 boots: the safe route uses about six Adept's prisms.
const BOOTS = REGRESSION.boots;

const CASES = {
  done: { item: item('Axe', ['Strength', 'Weapon Damage']), target: target('Strength', 'Weapon Damage'), inventory: {} },
  duplicate: { item: item('Axe', ['Strength', 'Life On Hit']), target: target('Strength', 'Weapon Damage', 'Weapon Damage'), inventory: {} },
  family: { item: item('Axe', ['Strength']), target: target('Life On Hit', 'Life on Kill'), inventory: {} },
  safe: { item: item('Axe', ['Strength', 'Life On Hit']), target: target('Strength', 'Weapon Damage', 'Maximum Life'), inventory: {} },
  farm: { item: SLOT_TAKEN, target: SLOT_TAKEN_TARGET, inventory: NO_PRISMS },
  risky: {
    item: item('Axe', ['Strength', 'Life On Hit', 'Fire Damage Multiplier', 'Life on Kill'], 'legendary'),
    target: target('Strength', 'Life On Hit', 'Weapon Damage', 'Maximum Life'),
    inventory: {},
  },
  shortOne: { item: BOOTS.state, target: BOOTS.target, inventory: { [ADEPT]: 1 } },
  shortBlank: { item: BOOTS.state, target: BOOTS.target, inventory: { [ADEPT]: null } },
  shortPlenty: { item: BOOTS.state, target: BOOTS.target, inventory: { [ADEPT]: 999 } },
} satisfies Record<string, Case>;

type CaseName = keyof typeof CASES;

const results = new Map<CaseName, SolveResult>();
function result(name: CaseName): SolveResult {
  let r = results.get(name);
  if (r === undefined) {
    const c: Case = CASES[name];
    r = solve(c.item, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
    results.set(name, r);
  }
  return r;
}

function view(name: CaseName): ResultView {
  return resultView(gameIndex, CASES[name], result(name));
}

function plannerState(name: CaseName): PlannerState {
  const c: Case = CASES[name];
  const inventory = Object.fromEntries(gameIndex.prisms.map((p) => [p.id, c.inventory[p.id] ?? null]));
  return { item: c.item, target: c.target, assumptions: { ...DEFAULT_ASSUMPTIONS }, inventory };
}

/** Every string in a value, item states left out (they hold only affix names). */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else if (typeof value === 'object' && value !== null) {
    for (const [k, v] of Object.entries(value)) if (k !== 'item') strings(v, out);
  }
  return out;
}

const ALL_CASES = Object.keys(CASES) as CaseName[];

describe('number formatting', () => {
  it('labels every chance and count as an estimate', () => {
    expect(formatChance(1 / 3)).toBe(`≈ 33,3 % ${EST}`);
    expect(formatChance(1)).toBe(`≈ 100 % ${EST}`);
    expect(formatChance(0)).toBe(`≈ 0 % ${EST}`);
    expect(formatChance(0.00001)).toBe(`< 0,1 % ${EST}`);
    expect(formatChance(0.99999)).toBe(`> 99,9 % ${EST}`);
    expect(formatEstimate(3.456)).toBe(`≈ 3,5 ${EST}`);
  });

  it('carries the estimate label on every percentage string of every verdict', () => {
    for (const name of ALL_CASES) {
      const all = strings(view(name));
      for (const s of all.filter((s) => s.includes('%') || s.includes('≈'))) expect(s, `${name}: ${s}`).toContain(EST);
    }
    // The checks above are not vacuous.
    expect(strings(view('risky')).filter((s) => s.includes('%')).length).toBeGreaterThan(5);
    expect(strings(view('safe')).filter((s) => s.includes('%')).length).toBeGreaterThan(0);
  });
});

describe('verdict badges', () => {
  const kinds: BadgeKind[] = ['done', 'safe', 'safeNeedsPrisms', 'risky', 'impossible', 'dependsOn'];

  it('gives each state a glyph and a text label, all distinct', () => {
    for (const k of kinds) {
      expect(BADGE_TEXT[k].glyph.length, k).toBeGreaterThan(0);
      expect(BADGE_TEXT[k].label, k).toMatch(/[А-Яа-яЁё]/);
    }
    expect(new Set(kinds.map((k) => BADGE_TEXT[k].glyph)).size).toBe(kinds.length);
    expect(new Set(kinds.map((k) => BADGE_TEXT[k].label)).size).toBe(kinds.length);
  });

  it('shows the verdict of each solver path', () => {
    const expected: Partial<Record<CaseName, BadgeKind>> = {
      done: 'done',
      duplicate: 'impossible',
      family: 'impossible',
      safe: 'safe',
      farm: 'safeNeedsPrisms',
      risky: 'risky',
    };
    for (const [name, kind] of Object.entries(expected) as [CaseName, BadgeKind][]) {
      const v = view(name);
      expect(v.verdict).toBe(kind);
      expect(v.line).toEqual(verdictLine(kind as Exclude<BadgeKind, 'dependsOn'>));
      const html = renderToStaticMarkup(createElement(VerdictPanel, { view: v, onCancel: noop, onRetryDependence: noop }));
      expect(html).toContain(BADGE_TEXT[kind].glyph);
      expect(html).toContain(BADGE_TEXT[kind].label);
    }
  });
});

describe('dependence on an assumption', () => {
  it('adds a badge and names the rule', () => {
    const v = view('family');
    expect(result('family').dependsOn).toContain('families');
    expect(v.line.kind).toBe('impossible');
    expect(v.dependsOnBadge).toEqual({ kind: 'dependsOn', ...BADGE_TEXT.dependsOn });
    expect(v.dependsOn).toContain(ASSUMPTION_TEXT.families.label);
    const html = renderToStaticMarkup(createElement(VerdictPanel, { view: v, onCancel: noop, onRetryDependence: noop }));
    expect(html).toContain(BADGE_TEXT.dependsOn.label);
    expect(html).toContain(STRINGS.verdict.dependsHeading);
    expect(html).toContain(ASSUMPTION_TEXT.families.label);
  });

  it('shows no dependence badge when nothing depends on a rule', () => {
    const v = view('done');
    expect(v.line.kind).toBe('done');
    expect(v.dependsOnBadge).toBeNull();
    expect(v.dependsOn).toEqual([]);
  });
});

describe('a cancelled or unchecked dependence check', () => {
  it('shows the not-checked notice, with no depends list and no badge, when the check was cancelled', () => {
    const v = resultView(gameIndex, CASES.family, { ...result('family'), dependenceChecked: false }, { dependenceCancelled: true });
    expect(result('family').dependsOn.length).toBeGreaterThan(0);
    expect(v.dependenceCancelled).toBe(STRINGS.verdict.dependenceCancelled);
    expect(v.dependsOnBadge).toBeNull();
    expect(v.dependsOn).toEqual([]);
    expect(v.dependencePending).toBeNull();
    const html = renderToStaticMarkup(createElement(VerdictPanel, { view: v, onCancel: noop, onRetryDependence: noop }));
    expect(html).toContain(STRINGS.verdict.dependenceCancelled);
    expect(html).toContain(STRINGS.verdict.retryDependence);
    expect(html).not.toContain(BADGE_TEXT.dependsOn.label);
    expect(html).not.toContain(STRINGS.verdict.dependsHeading);
  });

  it('never reads the dependence list of an unchecked result', () => {
    const v = resultView(gameIndex, CASES.family, { ...result('family'), dependenceChecked: false });
    expect(v.dependsOnBadge).toBeNull();
    expect(v.dependsOn).toEqual([]);
    expect(v.dependenceCancelled).toBeNull();
  });
});

describe('planning progress', () => {
  const snapshot = (p: Partial<SolveProgress>): SolveProgress => ({ stage: 'safeSearch', states: null, pass: null, chanceAtLeast: null, alternative: null, ...p });
  const group = (n: number): string => new Intl.NumberFormat('ru-RU').format(n);

  it('shows only the short text, with no Cancel, for the first 300 ms', () => {
    const p = snapshot({ stage: 'riskyChance', pass: 4, chanceAtLeast: 0.4 });
    expect(PROGRESS_DETAIL_DELAY_MS).toBe(300);
    for (const ms of [0, 120, 299]) {
      expect(progressView(p, ms, 'solve')).toEqual({ text: STRINGS.verdict.solving, detail: null, cancel: false });
      expect(progressView(p, ms, 'dependence')).toEqual({ text: STRINGS.verdict.dependencePending, detail: null, cancel: false });
    }
  });

  it('shows the stage, the state count, the elapsed seconds and Cancel after 300 ms', () => {
    const v = progressView(snapshot({ stage: 'safeSearch', states: 12345 }), 2999, 'solve');
    expect(v.cancel).toBe(true);
    expect(v.detail).toEqual({
      stage: STRINGS.progress.stages.safeSearch,
      alternative: null,
      counters: [STRINGS.progress.states(group(12345))],
      elapsed: STRINGS.progress.elapsed(2),
    });
    // Digits grouped.
    expect(v.detail?.counters[0]).not.toContain('12345');
    expect(progressView(null, 300, 'solve')).toEqual({ text: STRINGS.verdict.solving, detail: { stage: null, alternative: null, counters: [], elapsed: STRINGS.progress.elapsed(0) }, cancel: true });
  });

  it('shows no percentage and no "N of M" for exploration', () => {
    for (const stage of ['safeSearch', 'allRoutes', 'prisms'] as const) {
      const d = must(progressView(snapshot({ stage, states: 4_000_000 }), 61_000, 'solve').detail);
      const text = [d.stage, ...d.counters, d.elapsed].join(' ');
      expect(text, stage).not.toContain('%');
      expect(text, stage).not.toContain(' из ');
      expect(d.counters, stage).toEqual([STRINGS.progress.states(group(4_000_000))]);
    }
  });

  it('shows the state count only in the exploring stages', () => {
    for (const stage of ['riskyChance', 'riskyCost'] as const) {
      expect(must(progressView(snapshot({ stage, states: 900 }), 500, 'solve').detail).counters, stage).toEqual([]);
    }
  });

  it('shows a pass whatever the stage carrying it, a fixpoint round included', () => {
    expect(must(progressView(snapshot({ stage: 'safeSearch', states: 10, pass: 3 }), 500, 'solve').detail).counters).toEqual([
      STRINGS.progress.states(group(10)),
      STRINGS.progress.pass(3),
    ]);
    expect(must(progressView(snapshot({ stage: 'riskyCost', pass: 17 }), 500, 'solve').detail).counters).toEqual([STRINGS.progress.pass(17)]);
  });

  it('shows the lower-bound chance rounded down, never above the bound', () => {
    const chance = (v: number): string | undefined => must(progressView(snapshot({ stage: 'riskyChance', pass: 2, chanceAtLeast: v }), 500, 'solve').detail).counters[1];
    expect(chance(0.25)).toBe(STRINGS.progress.chanceAtLeast('24,9'));
    expect(chance(1 / 3)).toBe(STRINGS.progress.chanceAtLeast('33,3'));
    expect(chance(0.99999999)).toBe(STRINGS.progress.chanceAtLeast('99,9'));
    expect(chance(0.0000004)).toBe(STRINGS.progress.chanceAtLeast('0'));
    expect(must(progressView(snapshot({ stage: 'riskyChance', pass: 2 }), 500, 'solve').detail).counters).toEqual([STRINGS.progress.pass(2)]);
  });

  it('names the alternative the dependence check re-solves', () => {
    const v = progressView(snapshot({ stage: 'allRoutes', states: 50, alternative: { index: 1, count: 2 } }), 1200, 'dependence');
    expect(v.text).toBe(STRINGS.verdict.dependencePending);
    expect(v.detail?.alternative).toBe('Проверяю вариант 1 из 2');
    expect(v.detail?.stage).toBe(STRINGS.progress.stages.allRoutes);
  });
});

describe('verdict details', () => {
  it('gives the reasons for an impossible target', () => {
    expect(view('duplicate').reasons).toEqual([expect.stringContaining('«Weapon Damage»')]);
    expect(view('family').reasons[0]).toContain('«Life On Hit»');
  });

  it('describes every kind of reason', () => {
    const bad = item('Axe', ['Strength', 'Strength']);
    expect(reasonText(gameIndex, { kind: 'invalidItem', problems: checkItemState(gameIndex, bad) })).toEqual([expect.stringContaining('дважды')]);
    expect(reasonText(gameIndex, { kind: 'notLegal', affix: 'Armor', itemType: 'Axe' })[0]).toContain('«Топор»');
    expect(reasonText(gameIndex, { kind: 'tooManyAffixes', count: 5, max: 4 })[0]).toContain('5');
    expect(reasonText(gameIndex, { kind: 'duplicateTarget', affix: 'Armor' })[0]).toContain('«Armor»');
    expect(reasonText(gameIndex, { kind: 'unreachable' })[0]).toMatch(/[А-Яа-я]/);
  });

  it('names the prisms to farm and lists the risky alternatives separately', () => {
    const v = view('farm');
    expect(v.farm).toEqual(["Protector's Tuning Prism"]);
    expect(v.routes.length).toBeGreaterThan(0);
    expect(v.routesHeading).toBe(STRINGS.routes.alternativesHeading);
    expect(renderToStaticMarkup(createElement(VerdictPanel, { view: v, onCancel: noop, onRetryDependence: noop }))).toContain(STRINGS.verdict.farmHeading);
  });

  it('lists the assumptions the estimates rest on, only when there are numbers', () => {
    expect(view('safe').estimateAssumptions).toEqual(ASSUMPTION_IDS.filter((id) => !ASSUMPTIONS[id].affectsPossibility).map((id) => ASSUMPTION_TEXT[id].label));
    expect(view('done').estimateAssumptions).toEqual([]);
  });

  it('gives a risky verdict its chance of success', () => {
    expect(view('risky').successChance).toContain(EST);
    expect(view('safe').successChance).toBeNull();
  });
});

describe('next action', () => {
  it('names the Cube recipe and prism, the rows it can touch, outcomes, safety and materials', () => {
    const v = view('safe');
    const next = v.next;
    const op = result('safe').next?.action;
    expect(op?.kind).toBe('cube');
    expect(next?.kind).toBe('cube');
    expect(next?.detail).toBe("Protector's Tuning Prism");
    expect(op?.kind === 'cube' && next?.title.includes(gameIndex.data.operations.find((o) => o.id === op.operation)?.name ?? '?')).toBe(true);
    // Add Affix touches no existing row.
    expect(next?.touches).toEqual([]);
    expect(next?.outcomes.length).toBe(result('safe').next?.analysis.outcomes.length);
    expect(next?.outcomes.reduce((n, o) => n + o.probability, 0)).toBeCloseTo(1, 9);
    expect(next?.safe).toBe(true);
    expect(next?.safety).toEqual([STRINGS.next.safe]);
    expect(next?.expectedEnchants).toBeNull();
    expect(v.materials?.map((m) => m.label)).toEqual([
      STRINGS.next.operations,
      STRINGS.next.cubeCrafts,
      STRINGS.next.occultistEnchants,
      STRINGS.next.prismsTotal,
      "Protector's Tuning Prism",
    ]);
    for (const m of v.materials ?? []) expect(m.value).toContain(EST);

    const html = renderToStaticMarkup(createElement(NextAction, { view: v, onOutcome: noop, onCancel: noop }));
    expect(html).toContain(STRINGS.next.heading);
    expect(html).toContain(STRINGS.next.touchesNone);
    expect(html).toContain(STRINGS.next.outcomesHeading);
    expect(html).toContain(STRINGS.next.materialsHeading);
    expect(html).toContain(STRINGS.next.safe);
    expect(renderToStaticMarkup(createElement(NextAction, { view: view('done'), onOutcome: noop, onCancel: noop }))).toBe('');
  });

  it('lists the rows a Cube step can touch, each with its chance', () => {
    const r = result('risky');
    const next = view('risky').next;
    expect(next?.kind).toBe('cube');
    expect(next?.touches).toHaveLength(r.next?.analysis.sourceRows.length ?? -1);
    for (const t of next?.touches ?? []) expect(t.text).toContain(EST);
    expect(renderToStaticMarkup(createElement(NextAction, { view: view('risky'), onOutcome: noop, onCancel: noop }))).toContain(STRINGS.next.touchesHeading);
  });

  it('gives touched rows the same chance as the kept-row hits, under either source-row assumption', () => {
    const state = item('Axe', ['Strength', 'Life On Hit', 'Fire Damage Multiplier']);
    const t = target('Strength', 'Life On Hit');
    const action = { kind: 'cube' as const, operation: 'removeAffix' as const, recipe: '', prism: null };
    const removal = gameIndex.data.recipes.find((r) => r.operation === 'removeAffix' && r.prism === null);
    if (removal === undefined) throw new Error('no Remove Affix recipe without a prism');
    for (const [sourceRowProbability, chance] of [['uniform', 1 / 3], ['worstCase', 1]] as const) {
      const analysis = analyzeAction(ctxWith({ sourceRowProbability }), state, t, { ...action, recipe: removal.id });
      if (analysis === null) throw new Error('Remove Affix not legal');
      const v = actionView(gameIndex, state, t, { action: analysis.action, analysis });
      expect(v.touches.map((x) => x.text)).toEqual([0, 1, 2].map((i) => `${itemRowText(state, t, i)}: ${formatChance(chance)}`));
      expect(v.touches.map((x) => x.kept)).toEqual([true, true, false]);
      // Strength and Life On Hit are kept; both can be hit, with the chance the touches carry.
      expect(v.safety.slice(1)).toEqual([0, 1].map((i) => `${itemRowText(state, t, i)}: ${formatChance(chance)}`));
    }
  });

  it('explains why a risky next step is unsafe, with the kept rows it can hit', () => {
    const next = view('risky').next;
    expect(next?.safe).toBe(false);
    expect(next?.safety[0]).toBe(STRINGS.next.unsafe);
    expect(next?.safety.length).toBe(1 + (result('risky').next?.analysis.keptHits.length ?? 0));
    for (const line of next?.safety.slice(1) ?? []) {
      expect(line).toContain(STRINGS.row.kept);
      expect(line).toContain(EST);
    }
  });

  it('describes an Occultist enchant and a keep', () => {
    const state = item('Axe', ['Strength', 'Life On Hit']);
    const t = target('Strength', 'Weapon Damage');
    const step = (affix: string): NextStep => {
      const action = { kind: 'occultist' as const, row: 1, affix };
      const analysis = analyzeAction(ctxWith(), state, t, action);
      if (analysis === null) throw new Error('illegal');
      return { action, analysis };
    };
    const into = actionView(gameIndex, state, t, step('Weapon Damage'));
    expect(into.kind).toBe('occultist');
    expect(into.detail).toBe(STRINGS.next.occultistInto(STRINGS.row.indexed(2, 'Life On Hit'), 'Weapon Damage'));
    expect(into.expectedEnchants).toContain(EST);
    expect(into.outcomes).toHaveLength(1);
    expect(into.outcomes[0]?.text).toContain(STRINGS.row.enchanted);
    expect(into.outcomes[0]?.chance).toBe(`≈ 100 % ${EST}, ${STRINGS.outcome.perEnchant}`);

    expect(into.touchesNone).toBe(STRINGS.next.touchesNone);

    const keep = actionView(gameIndex, state, t, step('Life On Hit'));
    expect(keep.safety).toEqual([STRINGS.next.safeKeep]);
    expect(keep.expectedEnchants).toBeNull();
    expect(keep.touches).toEqual([]);
    expect(keep.touchesNone).toBe(STRINGS.next.touchesNoneKeep);

    // Keeping a kept row locks it and changes nothing: it is not listed as a row the step can change.
    const lockAction = { kind: 'occultist' as const, row: 0, affix: 'Strength' };
    const lockAnalysis = analyzeAction(ctxWith(), state, t, lockAction);
    if (lockAnalysis === null) throw new Error('illegal');
    const lock = actionView(gameIndex, state, t, { action: lockAction, analysis: lockAnalysis });
    expect(lock.safe).toBe(true);
    expect(lock.touches).toEqual([]);
    expect(lock.touchesNone).toBe(STRINGS.next.touchesNoneKeep);
  });

  it('describes rows known only up to their class', () => {
    expect(stepRowText({ index: null, affix: null, candidates: ['A', 'B', 'C', 'D'], kept: false, enchanted: false })).toBe(
      STRINGS.row.anyOf('«A», «B», «C»', 4),
    );
    expect(stepRowText({ index: null, affix: 'A', candidates: ['A'], kept: true, enchanted: true })).toBe(
      `«A» (${STRINGS.row.kept}, ${STRINGS.row.enchanted})`,
    );
  });
});

describe('prism over-consumption warning', () => {
  it('shows both numbers when the entered count is below the expected consumption, and the verdict stays safe', () => {
    const r = result('shortOne');
    const expected = r.materials?.byPrism[ADEPT] ?? 0;
    expect(expected).toBeGreaterThan(1);
    const v = view('shortOne');
    expect(v.verdict).toBe('safe');
    expect(v.line.kind).toBe('safe');
    expect(v.dependsOnBadge).toBeNull();
    expect(v.shortfalls).toHaveLength(1);
    const s = v.shortfalls[0];
    expect(s?.prism).toBe("Adept's Tuning Prism");
    expect(s?.count).toBe(1);
    expect(s?.expected).toBe(formatEstimate(expected));
    expect(s?.text).toContain(formatEstimate(expected));
    expect(s?.text).toContain('у вас 1');
    const html = renderToStaticMarkup(createElement(VerdictPanel, { view: v, onCancel: noop, onRetryDependence: noop }));
    expect(html).toContain(STRINGS.verdict.shortfallHeading);
    expect(html).toContain(BADGE_TEXT.safe.label);
  });

  it('is absent when the count is blank or sufficient, and the verdict stays safe', () => {
    for (const name of ['shortBlank', 'shortPlenty'] as const) {
      const v = view(name);
      expect(v.verdict, name).toBe('safe');
      expect(v.shortfalls, name).toEqual([]);
      expect(renderToStaticMarkup(createElement(VerdictPanel, { view: v, onCancel: noop, onRetryDependence: noop }))).not.toContain(STRINGS.verdict.shortfallHeading);
    }
    expect(view('shortBlank').next).toEqual(view('shortOne').next);
  });
});

describe('cost warning', () => {
  const CHEAPER = [
    { prism: prismId("Protector's Tuning Prism"), operations: 87.04 },
    { prism: prismId('Aggressive Tuning Prism'), operations: 259.6 },
    { prism: prismId('Resourceful Tuning Prism'), operations: 873.5 },
    { prism: prismId('Pragmatic Tuning Prism'), operations: 2354.8 },
  ];
  function expensive(name: CaseName, cheaperWith: readonly CheaperPrism[] | null): ResultView {
    return resultView(gameIndex, CASES[name], { ...result(name), costWarning: { operations: 2849.27, cheaperWith } });
  }

  it('states the estimate as an estimate and the best prisms to obtain, and the verdict stays safe', () => {
    const v = expensive('safe', CHEAPER);
    expect(v.verdict).toBe('safe');
    expect(v.line.kind).toBe('safe');
    expect(v.dependsOnBadge).toBeNull();
    expect(v.costWarning?.text).toBe(STRINGS.verdict.costWarning(formatEstimate(2849.27)));
    expect(v.costWarning?.text).toContain(STRINGS.estimate);
    expect(v.costWarning?.cheaperHeading).toBe(STRINGS.verdict.costWarningCheaper);
    expect(v.costWarning?.cheaper).toEqual(
      CHEAPER.slice(0, COST_WARNING_PRISMS).map((c) => STRINGS.verdict.costWarningCheaperLine(prismName(gameIndex, c.prism), formatEstimate(c.operations))),
    );
    expect(v.costWarning?.cheaper[0]).toContain("Protector's Tuning Prism");
    const html = renderToStaticMarkup(createElement(VerdictPanel, { view: v, onCancel: noop, onRetryDependence: noop }));
    expect(html).toContain('cost-warning');
    expect(html).toContain('≈ 2');
    expect(html).toContain("Protector&#x27;s Tuning Prism");
    expect(html).not.toContain('Pragmatic Tuning Prism');
    expect(html).toContain(BADGE_TEXT.safe.label);
  });

  it('says so when no single prism makes the route cheaper', () => {
    const v = expensive('farm', []);
    expect(v.verdict).toBe('safeNeedsPrisms');
    expect(v.costWarning?.cheaper).toEqual([]);
    expect(v.costWarning?.cheaperHeading).toBe(STRINGS.verdict.costWarningNoCheaper);
    expect(renderToStaticMarkup(createElement(VerdictPanel, { view: v, onCancel: noop, onRetryDependence: noop }))).toContain(STRINGS.verdict.costWarningNoCheaper);
  });

  it('does not claim that no prism helps when the prisms were not evaluated (state cap)', () => {
    const v = expensive('safe', null);
    expect(v.costWarning?.cheaper).toEqual([]);
    expect(v.costWarning?.cheaperHeading).toBe(STRINGS.verdict.costWarningCheaperUnknown);
    const html = renderToStaticMarkup(createElement(VerdictPanel, { view: v, onCancel: noop, onRetryDependence: noop }));
    expect(html).toContain(STRINGS.verdict.costWarningCheaperUnknown);
    expect(html).not.toContain(STRINGS.verdict.costWarningNoCheaper);
  });

  it('is absent when the solver sets none, and for any verdict that is not safe', () => {
    for (const name of ['safe', 'farm', 'risky', 'done'] as const) {
      const v = view(name);
      expect(v.costWarning, name).toBeNull();
      expect(renderToStaticMarkup(createElement(VerdictPanel, { view: v, onCancel: noop, onRetryDependence: noop })), name).not.toContain('cost-warning');
    }
    expect(expensive('risky', CHEAPER).costWarning).toBeNull();
  });
});

describe('risky routes', () => {
  it('lists the routes best first with chances of loss and the rows each step can hit', () => {
    const v = view('risky');
    expect(v.routes.length).toBe(result('risky').routes.length);
    expect(v.routes.map((r) => r.rank)).toEqual(v.routes.map((_, i) => i + 1));
    for (const r of v.routes) {
      expect(r.loss).toContain(EST);
      expect(r.steps.length).toBeGreaterThan(0);
    }
    expect(v.routes.some((r) => r.steps.some((s) => s.keptHits.length > 0))).toBe(true);
    const html = renderToStaticMarkup(createElement(RiskyRoutes, { view: v }));
    expect(html).toContain(STRINGS.routes.heading);
    expect(html).toContain(STRINGS.routes.loss);
    expect(renderToStaticMarkup(createElement(RiskyRoutes, { view: view('safe') }))).toBe('');
  });
});

describe('outcome reporting', () => {
  it('applies a reported outcome to the item, and the solver plans from the new item', () => {
    const reducer = makeReducer(gameIndex);
    const state = plannerState('safe');
    const r = result('safe');
    const outcomes = view('safe').next?.outcomes ?? [];
    expect(outcomes.length).toBeGreaterThan(0);
    const states = new Set(r.next?.analysis.outcomes.map((o) => JSON.stringify(o.state)));
    for (const o of outcomes) expect(states.has(JSON.stringify(o.item))).toBe(true);

    const picked = outcomes[0];
    if (picked === undefined) throw new Error('no outcome');
    const after = reducer(state, picked.action);
    expect(after.item).toEqual(picked.item);
    expect(after.item).not.toEqual(state.item);
    expect(after.target).toEqual(state.target);
    const again = solve(after.item, after.target, after.assumptions, after.inventory);
    expect(['done', 'safe']).toContain(again.verdict);
  });

  it('uses one of a Cube step’s prism per reported outcome, down to an unavailable prism (AC5)', () => {
    const reducer = makeReducer(gameIndex);
    // Case 1's boots on the way: the route adds with Adept's prisms, more than once.
    const c = { state: item('Boots', ['Movement Speed', 'Fury Regeneration']), target: REGRESSION.boots.target };
    const base = initialState(gameIndex);
    const two: PlannerState = { item: c.state, target: c.target, assumptions: { ...DEFAULT_ASSUMPTIONS }, inventory: { ...base.inventory, [ADEPT]: 2 } };
    const r = solve(two.item, two.target, two.assumptions, two.inventory, { checkDependence: false });
    const next = must(r.next);
    expect(next.action).toMatchObject({ kind: 'cube', prism: ADEPT });
    const usesAdept = (x: SolveResult): boolean => x.policySteps.some((step) => step.action.kind === 'cube' && step.action.prism === ADEPT);
    // An outcome after which the plan would use Adept's prisms again if they were at hand.
    const picked = must(
      actionView(gameIndex, two.item, two.target, next).outcomes.find(
        (o) => !isGoalMet(o.item, two.target) && usesAdept(solve(o.item, two.target, DEFAULT_ASSUMPTIONS, base.inventory, { checkDependence: false })),
      ),
    );
    const one = reducer(two, picked.action);
    expect(one.item).toEqual(picked.item);
    expect(one.inventory[ADEPT]).toBe(1);
    // Other counts are untouched.
    expect({ ...one.inventory, [ADEPT]: 2 }).toEqual(two.inventory);
    const zero = reducer(one, picked.action);
    expect(zero.inventory[ADEPT]).toBe(0);
    expect(reducer(zero, picked.action).inventory[ADEPT]).toBe(0);
    // At zero the next solve treats the prism as unavailable: no step of its plan uses it.
    expect(isPrismAvailable(zero.inventory, ADEPT)).toBe(false);
    const atZero = solve(zero.item, zero.target, zero.assumptions, zero.inventory, { checkDependence: false });
    expect(atZero.verdict).toBe('safe');
    expect(usesAdept(atZero)).toBe(false);
    // A blank count stays blank.
    const blank = reducer({ ...two, inventory: base.inventory }, picked.action);
    expect(blank.inventory[ADEPT]).toBeNull();
  });

  it('leaves the prism counts alone for an Occultist step', () => {
    const reducer = makeReducer(gameIndex);
    const state = { ...plannerState('safe'), inventory: Object.fromEntries(gameIndex.prisms.map((p) => [p.id, 3])) };
    const action = { kind: 'occultist' as const, row: 1, affix: 'Weapon Damage' };
    const analysis = must(analyzeAction(ctxWith(), state.item, state.target, action));
    const o = must(outcomeViews(state.item, state.target, { action, analysis })[0]);
    expect(o.action.prism).toBeNull();
    expect(reducer(state, o.action).inventory).toEqual(state.inventory);
  });

  it('offers "not offered" on a non-keep Occultist step, with chances for one enchant (AC6)', () => {
    const state = item('Legs', ['Strength', 'Fury Regeneration', 'Armor', 'to Bash'], 'legendary');
    const t = target('Strength', 'Fury Regeneration', 'Armor', 'Resistance to All Elements');
    const r = solve(state, t, DEFAULT_ASSUMPTIONS, {}, { checkDependence: false });
    const next = must(r.next);
    const v = actionView(gameIndex, state, t, next);
    const row = itemRowText(state, t, 3);
    expect(v.outcomes).toHaveLength(3);
    for (const o of v.outcomes) {
      expect(o.chance).toContain(EST);
      expect(o.chance).toContain(STRINGS.outcome.perEnchant);
    }
    const missed = must(v.outcomes.find((o) => o.text === STRINGS.outcome.notOffered(row)));
    expect(missed.probability).toBeCloseTo(1 - 1 / next.analysis.expectedOperations, 12);
    expect(missed.item.rows).toEqual(state.rows.map((x, i) => (i === 3 ? { ...x, enchanted: true } : x)));
    // Reported, it keeps the affix, marks the row enchanted, and the next solve plans with the slot taken.
    const reducer = makeReducer(gameIndex);
    const before: PlannerState = { item: state, target: t, assumptions: { ...DEFAULT_ASSUMPTIONS }, inventory: initialState(gameIndex).inventory };
    const after = reducer(before, missed.action);
    expect(after.item.rows[3]).toEqual({ ...state.rows[3], enchanted: true });
    expect(after.inventory).toEqual(before.inventory);
    const again = solve(after.item, after.target, after.assumptions, after.inventory, { checkDependence: false });
    expect(again.verdict).toBe('safe');
    // Only the enchanted row can take the Occultist again.
    const enchantRows = enumerateActions(ctxWith(), after.item, t).flatMap((a) => (a.action.kind === 'occultist' ? [a.action.row] : []));
    expect(new Set(enchantRows)).toEqual(new Set([3]));
    expect(again.next?.action).toMatchObject({ kind: 'occultist', row: 3 });
    // A keep is certain: its chance is not labelled per enchant.
    const keep = { kind: 'occultist' as const, row: 0, affix: 'Strength' };
    const kept = outcomeViews(state, t, asNext(must(analyzeAction(ctxWith(), state, t, keep))));
    expect(kept.map((o) => o.chance)).toEqual([formatChance(1)]);
  });

  it('orders outcomes by row, most likely first, and names removals, rerolls and same-affix rerolls', () => {
    // Focused Reroll with P on two rows: each row rerolls into X (weight 3), Y or Z (weight 1 each).
    const index = syntheticIndex(
      ['P'],
      [{ name: 'X', prisms: ['P'], weight: 3 }, { name: 'Y', prisms: ['P'] }, { name: 'Z', prisms: ['P'] }],
      [recipe('focusedReroll', 'P'), recipe('removeAffix', null)],
    );
    const ctx = { index, assumptions: DEFAULT_ASSUMPTIONS };
    const state = item(THING, ['Y', 'X']);
    const t = target('Z');
    const reroll = analyzeAction(ctx, state, t, { kind: 'cube', operation: 'focusedReroll', recipe: 'focusedReroll_P', prism: 'P' });
    if (reroll === null) throw new Error('reroll not legal');
    const views = outcomeViews(state, t, asNext(reroll));
    expect(views).toHaveLength(reroll.outcomes.length);
    const rowOf = new Map(reroll.outcomes.map((o, i) => [String(i), o.sourceRow ?? -1]));
    const rows = views.map((v) => rowOf.get(v.key) ?? -2);
    expect(rows).toEqual([...rows].sort((a, b) => a - b));
    for (let i = 1; i < views.length; i++) {
      if (rows[i] === rows[i - 1]) expect(views[i - 1]?.probability).toBeGreaterThanOrEqual(views[i]?.probability ?? 1);
    }
    const sameOnRow1 = reroll.outcomes.findIndex((o) => o.sourceRow === 1 && o.affix === 'X');
    expect(sameOnRow1).toBeGreaterThanOrEqual(0);
    expect(views.find((v) => v.key === String(sameOnRow1))?.text).toBe(STRINGS.outcome.rerolledSame(itemRowText(state, t, 1)));
    const toZ = reroll.outcomes.findIndex((o) => o.sourceRow === 0 && o.affix === 'Z');
    expect(views.find((v) => v.key === String(toZ))?.text).toBe(STRINGS.outcome.rerolled(itemRowText(state, t, 0), 'Z'));

    const remove = analyzeAction(ctx, state, t, { kind: 'cube', operation: 'removeAffix', recipe: 'removeAffix_none', prism: null });
    if (remove === null) throw new Error('remove not legal');
    expect(outcomeViews(state, t, asNext(remove)).map((v) => v.text)).toEqual([0, 1].map((i) => STRINGS.outcome.removed(itemRowText(state, t, i))));
  });

  it('offers every member of a junk class as an Occultist outcome', () => {
    const state = item('Legs', ['Strength', 'Fury Regeneration', 'Armor', 'to Bash'], 'legendary');
    const t = target('Strength', 'Fury Regeneration', 'Armor', 'Resistance to All Elements');
    const r = solve(state, t, DEFAULT_ASSUMPTIONS, {}, { checkDependence: false });
    const next = r.next;
    if (next === null) throw new Error('no next step');
    expect(next.anyOf).toEqual(['Dodge Chance', 'Maximum Life']);
    const v = actionView(gameIndex, state, t, next);
    expect(v.detail).toBe(STRINGS.next.occultistIntoAny(itemRowText(state, t, 3), '«Dodge Chance», «Maximum Life»'));
    expect(v.outcomes.map((o) => o.text).sort()).toEqual(
      [...['Dodge Chance', 'Maximum Life'].map((a) => STRINGS.outcome.enchanted(itemRowText(state, t, 3), a)), STRINGS.outcome.notOffered(itemRowText(state, t, 3))].sort(),
    );
    expect(v.expectedEnchants).toBe(formatEstimate(r.steps[0]?.expectedOperations ?? 0));
  });

  it('renders the outcomes as buttons grouped by row, with chances', () => {
    const v = view('farm');
    const outcomes = v.next?.outcomes ?? [];
    const html = renderToStaticMarkup(createElement(NextAction, { view: v, onOutcome: noop, onCancel: noop }));
    expect(html).toContain(STRINGS.next.outcomesHeading);
    expect(html.match(/class="outcome"/g)).toHaveLength(outcomes.length);
    expect(html.match(/class="outcome-group"/g)).toHaveLength(v.next?.outcomeGroups.length ?? -1);
    expect(html).toContain(outcomes[0]?.text.replace(/'/g, '&#x27;') ?? '?');
    expect(html).toContain(outcomes[0]?.chance ?? '?');
  });
});

describe('route and kept-row hits', () => {
  // The ticket's regression 5 ring: a risky route of several steps.
  const ring = {
    item: item('Ring', ['Strength', 'Attack Speed', 'Fire Resistance']),
    target: target('Critical Strike Chance', 'Vulnerable Damage Multiplier', 'Critical Strike Damage Multiplier', 'Cooldown Reduction'),
  };
  const r = solve(ring.item, ring.target, DEFAULT_ASSUMPTIONS, {}, { checkDependence: false });
  const v = resultView(gameIndex, ring, r);

  it('lists the route after the next step', () => {
    expect(r.steps.length).toBeGreaterThan(1);
    expect(v.route).toEqual(r.steps.slice(1).map((s) => stepView(gameIndex, s)));
  });

  it('lists, for every step of a risky policy, the kept rows it can change', () => {
    expect(r.verdict).toBe('risky');
    const steps = [...r.policySteps, ...r.routes.flatMap((route) => route.steps)];
    expect(steps.some((s) => s.keptHits.length > 0)).toBe(true);
    for (const s of steps) {
      const view = stepView(gameIndex, s);
      expect(view.keptHits).toHaveLength(s.keptHits.length);
      for (const [i, h] of s.keptHits.entries()) {
        expect(h.row.kept).toBe(true);
        expect(view.keptHits[i]).toContain(STRINGS.row.kept);
      }
    }
  });
});

describe('prism sets to farm', () => {
  it('lists the other working sets after the recommended one', () => {
    const index = syntheticIndex(
      ['A', 'B'],
      [{ name: 'X' }, { name: 'J', prisms: ['A', 'B'] }, { name: 'T', prisms: ['B'] }, { name: 'Z', prisms: ['A', 'B'] }, { name: 'Y', category: 1 }],
      [recipe('removeAffix', 'A'), recipe('focusedReroll', 'B'), recipe('addAffix', null)],
    );
    const state = { item: item(THING, ['X', 'J', 'Y+ench']), target: target('X', 'T', 'Y') };
    const r = solve(state.item, state.target, DEFAULT_ASSUMPTIONS, { A: 0, B: 0 }, { index, checkDependence: false });
    const v = resultView(index, state, r);
    expect(v.farm).toEqual(['B Prism']);
    expect(v.farmAlternatives).toEqual(['A Prism']);
  });
});

describe('settings', () => {
  it('lists every assumption with a Russian description, its default and one selected choice', () => {
    const views = settingsView(DEFAULT_ASSUMPTIONS);
    expect(views.map((v) => v.id)).toEqual(ASSUMPTION_IDS);
    for (const v of views) {
      expect(v.label).toMatch(/[А-Яа-я]/);
      expect(v.description).toMatch(/[А-Яа-я]/);
      expect(v.choices.filter((c) => c.isDefault)).toHaveLength(1);
      expect(v.choices.filter((c) => c.selected)).toHaveLength(1);
      expect(v.choices.find((c) => c.selected)?.isDefault).toBe(true);
      for (const c of v.choices) expect(c.label, `${v.id}=${c.key}`).toBe(ASSUMPTION_TEXT[v.id].choices[c.key]);
      expect(v.defaultLabel).toContain(STRINGS.settings.default);
    }
    const changed = settingsView({ ...DEFAULT_ASSUMPTIONS, occultistOffer: 3 }).find((v) => v.id === 'occultistOffer');
    expect(changed?.choices.find((c) => c.selected)?.value).toBe(3);
  });

  it('shows prism counts as entered and parses the inputs', () => {
    const inventory = { ...initialState(gameIndex).inventory, [PROTECTOR]: 2 };
    const counts = prismCountsView(gameIndex, inventory);
    expect(counts).toHaveLength(gameIndex.prisms.length);
    expect(counts.find((c) => c.id === PROTECTOR)?.value).toBe('2');
    expect(counts.filter((c) => c.value === '')).toHaveLength(gameIndex.prisms.length - 1);
    expect(parseCountInput('')).toBeNull();
    expect(parseCountInput('  ')).toBeNull();
    // Only blank leaves the prism available; anything else entered is a count.
    expect(parseCountInput('-1')).toBe(0);
    expect(parseCountInput('2.5')).toBe(2);
    expect(parseCountInput('1e2')).toBe(100);
    expect(parseCountInput('abc')).toBe(0);
    expect(parseCountInput(' 7 ')).toBe(7);
    expect(parseCountInput('0')).toBe(0);
    const reducer = makeReducer(gameIndex);
    const typed = reducer(initialState(gameIndex), { type: 'setPrismCount', prism: PROTECTOR, count: parseCountInput('-1') });
    expect(isPrismAvailable(typed.inventory, PROTECTOR)).toBe(false);
  });

  it('renders the toggles and the prism counts', () => {
    const html = renderToStaticMarkup(
      createElement(Settings, { index: gameIndex, assumptions: DEFAULT_ASSUMPTIONS, inventory: initialState(gameIndex).inventory, dispatch: noop }),
    );
    expect(html).toContain(STRINGS.settings.prismsHeading);
    for (const id of ASSUMPTION_IDS) expect(html).toContain(ASSUMPTION_TEXT[id].label);
    expect((html.match(/type="radio"/g) ?? []).length).toBe(ASSUMPTION_IDS.reduce((n, id) => n + ASSUMPTIONS[id].choices.length, 0));
    expect((html.match(/type="number"/g) ?? []).length).toBe(gameIndex.prisms.length);
  });
});

describe('plan panel, errors and footer', () => {
  const state = plannerState('safe');

  it('renders each planning status', () => {
    const render = (status: Parameters<typeof PlanPanel>[0]['status']): string =>
      renderToStaticMarkup(createElement(PlanPanel, { index: gameIndex, state, status, onOutcome: noop, ...idle }));
    expect(render({ kind: 'noTarget' })).toContain(STRINGS.verdict.noTarget);
    expect(render({ kind: 'solving', progress: null })).toContain(STRINGS.verdict.solving);
    expect(render({ kind: 'cancelled' })).toContain(STRINGS.verdict.cancelled);
    expect(render({ kind: 'error', message: 'boom' })).toContain('boom');
    const flags = { confirming: false, changed: false, dependencePending: false, dependenceCancelled: false, dependenceProgress: null, confirmingProgress: null };
    const ready = render({ kind: 'ready', result: result('safe'), ...flags });
    expect(ready).toContain(BADGE_TEXT.safe.label);
    expect(ready).toContain(STRINGS.next.heading);
    expect(ready).toContain(STRINGS.next.outcomesHeading);
    const done = renderToStaticMarkup(createElement(PlanPanel, { index: gameIndex, state: plannerState('done'), status: { kind: 'ready', result: result('done'), ...flags }, onOutcome: noop, ...idle }));
    expect(done).toContain(BADGE_TEXT.done.label);
    expect(done).not.toContain(STRINGS.next.outcomesHeading);
  });

  it('describes solver errors', () => {
    expect(errorMessage(new ExplorationCapError(10))).toBe(STRINGS.verdict.capError(10));
    expect(errorMessage(new Error('x'))).toBe(`${STRINGS.verdict.error} x`);
    expect(errorMessage('y')).toBe(`${STRINGS.verdict.error} y`);
  });

  it('shows the game build and the d4data commit in the footer', () => {
    const f = footerView(gameIndex);
    expect(f.build).toBe(gameIndex.data.d4data.build);
    expect(f.commit).toBe(gameIndex.data.d4data.commit);
    const html = renderToStaticMarkup(createElement(App, { storage: new MemoryStorage() }));
    expect(html).toContain(f.build);
    expect(html).toContain(f.commit);
    expect(html).toContain(STRINGS.verdict.noTarget);
    expect(html).toContain(STRINGS.advanced.heading);
  });

  it('shows the planning status for a saved session with a target', () => {
    const storage = new MemoryStorage();
    saveSession(storage, gameIndex, plannerState('safe'));
    // Effects do not run in a server render, so the first plan is still pending.
    const html = renderToStaticMarkup(createElement(App, { storage, solver: { solve: () => new Promise<SolveResult>(noop), dependence: () => new Promise<AssumptionId[]>(noop), dispose: noop } }));
    expect(html).toContain(STRINGS.verdict.solving);
    expect(html).not.toContain(STRINGS.verdict.noTarget);
  });
});

describe('affix lists (criterion 4)', () => {
  const state = { item: item('Axe', ['Strength', 'Life On Hit+ench', 'Fire Damage Multiplier']), target: target('Weapon Damage', 'Strength', 'Life On Hit') };

  it('marks an affix in both lists as kept, in both lists', () => {
    const { current, wanted } = affixListsView(gameIndex, state);
    expect(current.rows.map((r) => [r.affix, r.kept, r.enchanted])).toEqual([
      ['Strength', true, false],
      ['Life On Hit', true, true],
      ['Fire Damage Multiplier', false, false],
    ]);
    expect(wanted.rows.map((r) => [r.affix, r.kept])).toEqual([
      ['Weapon Damage', false],
      ['Strength', true],
      ['Life On Hit', true],
    ]);
    expect(wanted.rows.every((r) => !r.enchanted)).toBe(true);
    expect(current.rows.map((r) => r.index)).toEqual([0, 1, 2]);
    expect(wanted.rows.map((r) => r.index)).toEqual([0, 1, 2]);
    expect(new Set([...current.rows, ...wanted.rows].map((r) => r.key)).size).toBe(6);
  });

  it('offers the legal affixes not in the list yet, and none in a full list', () => {
    const { current, wanted } = affixListsView(gameIndex, state);
    const legal = gameIndex.legalAffixes('Axe').map((a) => a.name);
    expect(current.addOptions).toEqual(legal.filter((a) => !['Strength', 'Life On Hit', 'Fire Damage Multiplier'].includes(a)));
    expect(wanted.addOptions).toEqual(legal.filter((a) => !['Weapon Damage', 'Strength', 'Life On Hit'].includes(a)));
    // An affix on the item can still be wanted, and the other way round.
    expect(wanted.addOptions).toContain('Fire Damage Multiplier');
    expect(current.addOptions).toContain('Weapon Damage');
    expect(current.addOptions).not.toContain('Movement Speed');
    expect(current.full || wanted.full).toBe(false);

    const full = affixListsView(gameIndex, { item: item('Axe', ['Strength', 'Life On Hit', 'Fire Damage Multiplier', 'Life on Kill']), target: target() });
    expect(full.current.full).toBe(true);
    expect(full.current.addOptions).toEqual([]);
    expect(full.current.rows.every((r) => !r.kept)).toBe(true);
    expect(full.wanted.addOptions).toEqual(legal);
  });
});

describe('the Advanced notice (criterion 7)', () => {
  const blank = initialState(gameIndex).inventory;
  const [first, second] = ASSUMPTION_IDS;
  if (first === undefined || second === undefined) throw new Error('fewer than two assumptions');
  const changed = (id: AssumptionId) => {
    const other = (ASSUMPTIONS[id].choices as readonly { value: unknown }[]).find((c) => c.value !== DEFAULT_ASSUMPTIONS[id]);
    return { ...DEFAULT_ASSUMPTIONS, [id]: must(other).value };
  };

  it('has no notice at the default settings and blank prism counts', () => {
    expect(advancedView(DEFAULT_ASSUMPTIONS, blank)).toEqual({ heading: STRINGS.advanced.heading, notice: null });
  });

  it('notes a non-default assumption', () => {
    for (const id of ASSUMPTION_IDS) expect(advancedView(changed(id), blank).notice).toBe('изменено: 1 правило');
    const two = { ...changed(first), [second]: changed(second)[second] };
    expect(advancedView(two, blank).notice).toBe('изменено: 2 правила');
  });

  it('notes an entered prism count, zero included', () => {
    expect(advancedView(DEFAULT_ASSUMPTIONS, { ...blank, [ADEPT]: 0 }).notice).toBe('заданы запасы 1 призмы');
    expect(advancedView(DEFAULT_ASSUMPTIONS, { ...blank, [ADEPT]: 3, [PROTECTOR]: 1 }).notice).toBe('заданы запасы 2 призм');
    expect(advancedView(changed(first), { ...blank, [ADEPT]: 3, [PROTECTOR]: 1 }).notice).toBe('изменено: 1 правило, заданы запасы 2 призм');
  });

  it('agrees with the planner state the reducer keeps', () => {
    const reducer = makeReducer(gameIndex);
    let s = initialState(gameIndex);
    s = reducer(s, { type: 'setPrismCount', prism: ADEPT, count: 2 });
    expect(advancedView(s.assumptions, s.inventory).notice).not.toBeNull();
    s = reducer(s, { type: 'setPrismCount', prism: ADEPT, count: null });
    expect(advancedView(s.assumptions, s.inventory).notice).toBeNull();
  });

  it('picks the Russian plural form', () => {
    const forms = [1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 111].map((n) => ruPlural(n, 'one', 'few', 'many'));
    expect(forms).toEqual(['one', 'few', 'few', 'many', 'many', 'many', 'many', 'one', 'few', 'many', 'many']);
  });
});

describe('the verdict line and the outcome buttons', () => {
  it('gives one verdict line with glyph, label and meaning', () => {
    for (const kind of ['done', 'safe', 'safeNeedsPrisms', 'risky', 'impossible'] as const) {
      expect(verdictLine(kind)).toEqual({ kind, glyph: BADGE_TEXT[kind].glyph, label: BADGE_TEXT[kind].label, text: STRINGS.verdict[kind] });
    }
    expect(view('safe').line).toEqual(verdictLine('safe'));
    expect(view('risky').line.kind).toBe('risky');
  });

  it('groups the outcomes by the row they change, each carrying the action that reports it', () => {
    const c = plannerState('risky');
    const next = must(result('risky').next);
    const flat = outcomeViews(c.item, c.target, next);
    const groups = groupOutcomes(flat);
    expect(groups.flatMap((g) => g.outcomes)).toEqual(flat);
    expect(new Set(groups.map((g) => g.key)).size).toBe(groups.length);
    for (const g of groups) {
      expect(g.label).toBe(g.key === '' ? STRINGS.next.outcomesAdded : g.key);
      for (const o of g.outcomes) expect(o.group).toBe(g.key);
    }
    const prism = next.action.kind === 'cube' ? next.action.prism : null;
    for (const o of flat) expect(o.action).toEqual({ type: 'reportOutcome', item: o.item, prism });
    expect(actionView(gameIndex, c.item, c.target, next).outcomeGroups).toEqual(groups);
    // A kept row the step can change is marked in its group label.
    expect(groups.some((g) => g.label.includes(STRINGS.row.kept))).toBe(true);
  });

  it('puts the outcomes that add a row in their own group', () => {
    const c = plannerState('safe');
    const next = must(result('safe').next);
    expect(next.action).toMatchObject({ kind: 'cube', operation: 'addAffix' });
    const groups = groupOutcomes(outcomeViews(c.item, c.target, next));
    expect(groups.map((g) => g.label)).toEqual([STRINGS.next.outcomesAdded]);
    expect(must(groups[0]).outcomes.every((o) => o.action.type === 'reportOutcome')).toBe(true);
  });
});

describe('no Greater Affix or protection field (criterion 4)', () => {
  /** Every key of every object in a parsed JSON value. */
  function keys(value: unknown, out: string[] = []): string[] {
    if (Array.isArray(value)) for (const v of value) keys(v, out);
    else if (typeof value === 'object' && value !== null) {
      for (const [k, v] of Object.entries(value)) {
        out.push(k);
        keys(v, out);
      }
    }
    return out;
  }

  it('holds none in the serialized state nor in the views', () => {
    const state = plannerState('risky');
    const outputs = [
      serializeSession(gameIndex, state),
      JSON.stringify(affixListsView(gameIndex, state)),
      JSON.stringify(advancedView(state.assumptions, state.inventory)),
      ...(['safe', 'farm', 'risky', 'done', 'family'] as const).map((n) => JSON.stringify(view(n))),
    ];
    for (const text of outputs) {
      for (const k of keys(JSON.parse(text))) expect(k).not.toMatch(/^ga$|protect|ready|greater/i);
      // Nor any text about them: no Greater Affix, no protected rows.
      expect(text).not.toMatch(/Greater Affix|\bGA\b|защищ/i);
    }
  });
});
