import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { ASSUMPTION_IDS, ASSUMPTIONS, DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { checkItemState } from '../rules/state.ts';
import { item, prismId, target } from '../rules/testUtil.ts';
import { isPrismAvailable, type AssumptionId, type ItemState, type PrismInventory, type Target } from '../rules/types.ts';
import { ExplorationCapError } from '../solver/explore.ts';
import type { SolveProgress } from '../solver/progress.ts';
import { RecipeSearchCapError } from '../solver/recipeSearch.ts';
import { CASES as REGRESSION } from '../solver/regressionCases.ts';
import { solve } from '../solver/solve.ts';
import { recipe, syntheticIndex, THING } from '../solver/testData.ts';
import type { CheaperPrism, SolveResult } from '../solver/types.ts';
import { App } from './App.tsx';
import { PlanPanel } from './components/PlanPanel.tsx';
import { Settings } from './components/Settings.tsx';
import { VerdictPanel } from './components/VerdictPanel.tsx';
import { initialState, makeReducer, type PlannerState } from './reducer.ts';
import { formatPercent } from './format.ts';
import { recipeView } from './recipeView.ts';
import { saveSession } from './session.ts';
import { ASSUMPTION_TEXT, BADGE_TEXT, ruPlural, STRINGS, type BadgeKind } from './strings.ru.ts';
import { serializeSession } from './session.ts';
import { MemoryStorage } from './testStorage.ts';
import {
  advancedView,
  affixListsView,
  COST_WARNING_PRISMS,
  errorMessage,
  footerView,
  formatChance,
  formatEstimate,
  materialLines,
  materialsLine,
  parseCountInput,
  prismCountsView,
  prismName,
  progressView,
  PROGRESS_DETAIL_DELAY_MS,
  reasonText,
  resultView,
  settingsView,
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
  return resultView(gameIndex, result(name));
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

  it('formats a bare percentage for the printed list', () => {
    expect(formatPercent(1 / 3)).toBe('≈ 33,3 %');
    expect(formatPercent(0.00001)).toBe('< 0,1 %');
    expect(formatPercent(0.99999)).toBe('> 99,9 %');
    expect(formatChance(0.25)).toBe(`${formatPercent(0.25)} ${EST}`);
  });

  // The printed list never says "(оценка)" (the ticket forbids it there): the
  // verdict block's estimates note covers its figures. Everything else does.
  it('carries the estimate label on every percentage string outside the printed list, and none inside it', () => {
    const outside = (v: ResultView): string[] => strings({ ...v, list: null, alternative: v.alternative === null ? null : { ...v.alternative, list: null } });
    const inside = (v: ResultView): string[] => strings([v.list, v.alternative?.list ?? null]);
    for (const name of ALL_CASES) {
      for (const s of outside(view(name)).filter((s) => s.includes('%') || s.includes('≈'))) expect(s, `${name}: ${s}`).toContain(EST);
      for (const s of inside(view(name))) expect(s, `${name}: ${s}`).not.toContain(EST);
    }
    // The checks above are not vacuous.
    // The risky verdict's chance, and each risk mark of its list with its bare percentage.
    const risks = must(view('risky').list).steps.filter((i) => i.risk !== null);
    expect(risks.length).toBeGreaterThan(0);
    for (const r of risks) expect(r.risk).toMatch(/≈ [\d,]+ %$|< 0,1 %$|> 99,9 %$/);
    expect(outside(view('risky')).filter((s) => s.includes('%')).length).toBeGreaterThanOrEqual(1);
    // A safe result's estimates are counts: the materials line and its detail.
    expect(outside(view('safe')).filter((s) => s.includes('≈')).length).toBeGreaterThan(1);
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
      expect(v.line).toEqual(verdictLine(kind as Exclude<BadgeKind, 'dependsOn'>, result(name).recipe !== null));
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
    const v = resultView(gameIndex, { ...result('family'), dependenceChecked: false }, { dependenceCancelled: true });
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
    const v = resultView(gameIndex, { ...result('family'), dependenceChecked: false });
    expect(v.dependsOnBadge).toBeNull();
    expect(v.dependsOn).toEqual([]);
    expect(v.dependenceCancelled).toBeNull();
  });
});

describe('planning progress', () => {
  const snapshot = (p: Partial<SolveProgress>): SolveProgress => ({ stage: 'safeSearch', states: null, pass: null, alternative: null, ...p });
  const group = (n: number): string => new Intl.NumberFormat('ru-RU').format(n);

  it('shows only the short text, with no Cancel, for the first 300 ms', () => {
    const p = snapshot({ stage: 'riskyChance', pass: 4 });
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
    for (const stage of ['riskyChance', 'riskyCost', 'recipe'] as const) {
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

  it('names the choice of the printed route, with the candidate evaluated as its pass', () => {
    const d = must(progressView(snapshot({ stage: 'recipe', states: 900, pass: 5 }), 500, 'solve').detail);
    expect(d.stage).toBe(STRINGS.progress.stages.recipe);
    expect(d.counters).toEqual([STRINGS.progress.pass(5)]);
  });

  it('shows the pass of a running iteration and no running chance', () => {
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

  it('names the prisms to farm', () => {
    const v = view('farm');
    expect(v.farm).toEqual(["Protector's Tuning Prism"]);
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

describe('the printed list', () => {
  it('prints a list, with the materials line and the re-plan line, exactly when there is a route', () => {
    for (const name of ALL_CASES) {
      const r = result(name);
      const v = view(name);
      const routed = r.verdict !== 'done' && r.verdict !== 'impossible' && !r.noRecipe;
      expect(v.list !== null, name).toBe(routed);
      expect(v.list !== null, name).toBe(r.recipe !== null);
      expect(v.replan !== null, name).toBe(v.list !== null);
      if (v.replan !== null) expect(v.replan).toBe(STRINGS.recipe.replan);
      expect(v.materialsLine, name).toBe(r.materials === null ? null : materialsLine(r.materials));
      expect(v.materials, name).toEqual(r.materials === null ? null : materialLines(gameIndex, r.materials));
      if (v.list !== null) expect(v.list.steps.length, name).toBeGreaterThan(0);
    }
    // Every routed verdict is covered.
    expect(new Set(ALL_CASES.filter((n) => view(n).list !== null).map((n) => result(n).verdict))).toEqual(new Set(['safe', 'safeNeedsPrisms', 'risky']));
  });

  it('states the expected operations and prisms in one line, both as estimates', () => {
    const m = must(result('safe').materials);
    const line = materialsLine(m);
    expect(line).toBe(STRINGS.materials.line(formatEstimate(m.operations), formatEstimate(m.prisms)));
    expect(line.split(EST)).toHaveLength(3);
  });

  it('keeps the materials in detail: operations, crafts, enchants, prisms in total and by kind', () => {
    const v = view('safe');
    expect(v.materials?.map((m) => m.label)).toEqual([
      STRINGS.materials.operations,
      STRINGS.materials.cubeCrafts,
      STRINGS.materials.occultistEnchants,
      STRINGS.materials.prismsTotal,
      "Protector's Tuning Prism",
    ]);
    for (const m of v.materials ?? []) expect(m.value).toContain(EST);
  });

  it('adds the at-hand risky route only to a safe-if-you-farm result that has one', () => {
    for (const name of ALL_CASES) {
      const r = result(name);
      expect(view(name).alternative !== null, name).toBe(r.verdict === 'safeNeedsPrisms' && r.alternative !== null);
    }
    const r = solve(REGRESSION.axeEnchantedNoAdept.state, REGRESSION.axeEnchantedNoAdept.target, DEFAULT_ASSUMPTIONS, REGRESSION.axeEnchantedNoAdept.inventory, { checkDependence: false });
    expect(r.verdict).toBe('safeNeedsPrisms');
    const alt = must(r.alternative);
    const v = must(resultView(gameIndex, r).alternative);
    expect(v.heading).toBe(STRINGS.recipe.alternative(formatChance(alt.successChance)));
    expect(v.list.steps.length).toBeGreaterThan(0);
    expect(v.list).toEqual(recipeView(gameIndex, alt.recipe));
    expect(v.materialsLine).toBe(materialsLine(alt.materials));
    // The same alternative on another verdict is not shown.
    expect(resultView(gameIndex, { ...r, verdict: 'safe' }).alternative).toBeNull();
    expect(resultView(gameIndex, { ...r, alternative: null }).alternative).toBeNull();
  });

  it('prints no list and no re-plan line without a recipe', () => {
    const r: SolveResult = { ...result('safe'), recipe: null, shape: [], materials: null, noRecipe: true, reference: { verdict: 'safe', successChance: 1 } };
    const v = resultView(gameIndex, r);
    expect(v.list).toBeNull();
    expect(v.replan).toBeNull();
    expect(v.materialsLine).toBeNull();
    expect(renderToStaticMarkup(createElement(PlanPanel, { index: gameIndex, status: { kind: 'ready', result: r, dependencePending: false, dependenceCancelled: false, dependenceProgress: null }, elapsedMs: 0, onCancel: noop, onRetry: noop, onRetryDependence: noop }))).not.toContain('<ol');
  });

  it('names a clearly better unrestricted route in one line: safe, or risky with its chance', () => {
    const base = result('risky');
    expect(resultView(gameIndex, { ...base, reference: null }).reference).toBeNull();
    expect(resultView(gameIndex, { ...base, reference: { verdict: 'risky', successChance: 0.8 } }).reference).toBe(STRINGS.recipe.referenceRisky(formatChance(0.8)));
    expect(STRINGS.recipe.referenceRisky(formatChance(0.8))).toContain('Есть маршрут надёжнее');
    expect(STRINGS.recipe.referenceRisky(formatChance(0.8))).toContain(formatChance(0.8));
    expect(resultView(gameIndex, { ...base, reference: { verdict: 'safe', successChance: 1 } }).reference).toBe(STRINGS.recipe.referenceSafe);
    expect(STRINGS.recipe.referenceSafe).toContain('Есть маршрут надёжнее');
    // Beside a safe recipe that needs farming, π*'s safe route is not more reliable: it needs no farming.
    const farm = result('farm');
    expect(farm.verdict).toBe('safeNeedsPrisms');
    expect(resultView(gameIndex, { ...farm, reference: { verdict: 'safe', successChance: 1 } }).reference).toBe(STRINGS.recipe.referenceSafeAtHand);
    expect(STRINGS.recipe.referenceSafeAtHand).not.toContain('надёжнее');
    // The solver's own results: the line exactly when it names a reference.
    for (const name of ['safe', 'risky', 'farm', 'done'] as const) {
      const r = result(name);
      expect(view(name).reference !== null, name).toBe(r.reference !== null);
      expect(view(name).noRecipe, name).toBeNull();
    }
  });

  it('the no-recipe state: the reference verdict and chance, one plain line, no list', () => {
    const base = result('risky');
    const noRecipe: SolveResult = {
      ...base,
      verdict: 'risky',
      noRecipe: true,
      recipe: null,
      shape: ['noRecipe'],
      materials: null,
      successChance: 0,
      alternative: null,
      reference: { verdict: 'risky', successChance: 0.37 },
    };
    const v = resultView(gameIndex, noRecipe);
    expect(v.line.kind).toBe('risky');
    expect(v.successChance).toBe(`${STRINGS.verdict.successChance}: ${formatChance(0.37)}`);
    expect(v.noRecipe).toBe(STRINGS.recipe.noRecipe);
    // The reference is the verdict here, not a line beside a recipe.
    expect(v.reference).toBeNull();
    expect(v.list).toBeNull();
    expect(v.replan).toBeNull();
    expect(v.materialsLine).toBeNull();
    const safe = resultView(gameIndex, { ...noRecipe, verdict: 'safe', reference: { verdict: 'safe', successChance: 1 } });
    expect(safe.line.kind).toBe('safe');
    expect(safe.successChance).toBeNull();
    expect(safe.noRecipe).toBe(STRINGS.recipe.noRecipe);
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
    // The badge follows the dependence check alone, never the shortfall.
    expect(v.dependsOnBadge === null).toBe(r.dependsOn.length === 0);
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
    expect(view('shortBlank').list).toEqual(view('shortOne').list);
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
    return resultView(gameIndex, { ...result(name), costWarning: { operations: 2849.27, cheaperWith } });
  }

  it('states the estimate as an estimate and the best prisms to obtain, and the verdict stays safe', () => {
    const v = expensive('safe', CHEAPER);
    expect(v.verdict).toBe('safe');
    expect(v.line.kind).toBe('safe');
    // The badge follows the dependence check alone, never the cost warning.
    expect(v.dependsOnBadge === null).toBe(result('safe').dependsOn.length === 0);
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

describe('prism sets to farm', () => {
  it('lists the other working sets after the recommended one', () => {
    const index = syntheticIndex(
      ['A', 'B'],
      [{ name: 'X' }, { name: 'J', prisms: ['A', 'B'] }, { name: 'T', prisms: ['B'] }, { name: 'Z', prisms: ['A', 'B'] }, { name: 'Y', category: 1 }],
      [recipe('removeAffix', 'A'), recipe('focusedReroll', 'B'), recipe('addAffix', null)],
    );
    const state = { item: item(THING, ['X', 'J', 'Y+ench']), target: target('X', 'T', 'Y') };
    const r = solve(state.item, state.target, DEFAULT_ASSUMPTIONS, { A: 0, B: 0 }, { index, checkDependence: false });
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(resultView(index, r).farm).toEqual(['B Prism']);
    // The other working sets, in the solver's order, after the recommended one.
    const a = index.prisms.find((p) => p.name === 'A Prism')?.id ?? 'A';
    const v = resultView(index, { ...r, farmOptions: [r.prismsToFarm, [a]] });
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
  it('renders each planning status', () => {
    const render = (status: Parameters<typeof PlanPanel>[0]['status']): string => renderToStaticMarkup(createElement(PlanPanel, { index: gameIndex, status, ...idle }));
    expect(render({ kind: 'noTarget' })).toContain(STRINGS.verdict.noTarget);
    expect(render({ kind: 'solving', progress: null })).toContain(STRINGS.verdict.solving);
    expect(render({ kind: 'cancelled' })).toContain(STRINGS.verdict.cancelled);
    expect(render({ kind: 'error', message: 'boom' })).toContain('boom');
    const flags = { dependencePending: false, dependenceCancelled: false, dependenceProgress: null };
    const ready = render({ kind: 'ready', result: result('safe'), ...flags });
    expect(ready).toContain(BADGE_TEXT.safe.label);
    expect(ready).toContain(STRINGS.recipe.heading);
    expect(ready).toContain('class="recipe-list"');
    const done = render({ kind: 'ready', result: result('done'), ...flags });
    expect(done).toContain(BADGE_TEXT.done.label);
    expect(done).not.toContain('class="recipe-list"');
    expect(done).not.toContain(STRINGS.recipe.replan);
  });

  it('describes solver errors', () => {
    expect(errorMessage(new ExplorationCapError(10))).toBe(STRINGS.verdict.capError(10));
    expect(errorMessage(new RecipeSearchCapError(20))).toBe(STRINGS.verdict.recipeCapError(20));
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

describe('the verdict line', () => {
  it('gives one verdict line with glyph, label and meaning', () => {
    for (const kind of ['done', 'safe', 'safeNeedsPrisms', 'risky', 'impossible'] as const) {
      expect(verdictLine(kind)).toEqual({ kind, glyph: BADGE_TEXT[kind].glyph, label: BADGE_TEXT[kind].label, text: STRINGS.verdict[kind] });
    }
    expect(view('safe').line).toEqual(verdictLine('safe'));
    expect(view('risky').line.kind).toBe('risky');
  });

  it('speaks of the printed recipe where a verdict of the unrestricted route would contradict the reference line', () => {
    // A risky or farmed recipe can sit beside a safe route at hand that no short recipe writes.
    expect(view('risky').line).toEqual(verdictLine('risky', true));
    expect(verdictLine('risky', true).text).toBe(STRINGS.verdict.ofRecipe.risky);
    expect(view('farm').line.text).toBe(STRINGS.verdict.ofRecipe.safeNeedsPrisms);
    expect(view('safe').line.text).toBe(STRINGS.verdict.safe);
    // The no-recipe state's verdict is the unrestricted route's own.
    const noRecipe: SolveResult = { ...result('risky'), noRecipe: true, recipe: null, shape: ['noRecipe'], materials: null, reference: { verdict: 'risky', successChance: 0.4 } };
    expect(resultView(gameIndex, noRecipe).line.text).toBe(STRINGS.verdict.risky);
    expect(resultView(gameIndex, { ...noRecipe, verdict: 'safeNeedsPrisms', reference: { verdict: 'safe', successChance: 1 } }).line.text).toBe(STRINGS.verdict.safeNeedsPrisms);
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
