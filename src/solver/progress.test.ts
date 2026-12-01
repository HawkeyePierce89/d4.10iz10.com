// Progress reporting: the throttled reporter, and what a solve reports through
// an unthrottled sink. Reporting never changes a result.

import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS, POSSIBILITY_ASSUMPTIONS, alternativeValue } from '../rules/assumptions.ts';
import { buildContext, toAbstract } from './abstract.ts';
import { GraphExplorer, STATES_REPORT_EVERY } from './explore.ts';
import { createProgressReporter, throttleSink, type SolveProgress, type SolveStage } from './progress.ts';
import { RecipeAnalyses } from './recipe.ts';
import { RECIPE_REPORT_EVERY, riskyRecipeBound, searchRecipe } from './recipeSearch.ts';
import { ALL_CASES, CASES, PROBES, type RegressionCase } from './regressionCases.ts';
import { planRisky } from './risky.ts';
import { checkDependence, profileSolve, solve } from './solve.ts';
import { recipe, syntheticIndex, THING } from './testData.ts';
import type { SolveResult } from './types.ts';
import { testTimeout } from './testTimeouts.ts';
import { item, target } from '../rules/testUtil.ts';

const TIMEOUT_MS = testTimeout(300_000);

function recorder(): { reports: SolveProgress[]; sink: (p: SolveProgress) => void } {
  const reports: SolveProgress[] = [];
  return { reports, sink: (p) => reports.push(p) };
}

/** The stages in the order they were entered, consecutive repeats merged. */
function stages(reports: readonly SolveProgress[]): SolveStage[] {
  const out: SolveStage[] = [];
  for (const r of reports) if (out[out.length - 1] !== r.stage) out.push(r.stage);
  return out;
}

/** The reports of each solve: the main solve's (no alternative), then each alternative's. */
function bySolve(reports: readonly SolveProgress[]): SolveProgress[][] {
  const out = new Map<number, SolveProgress[]>();
  for (const r of reports) {
    const k = r.alternative?.index ?? 0;
    const list = out.get(k) ?? [];
    list.push(r);
    out.set(k, list);
  }
  return [...out.values()];
}

function expectStatesMonotone(reports: readonly SolveProgress[]): void {
  for (const solveReports of bySolve(reports)) {
    const states = solveReports.flatMap((r) => (r.states === null ? [] : [r.states]));
    for (let i = 1; i < states.length; i++) expect(states[i]).toBeGreaterThanOrEqual(states[i - 1] as number);
  }
}

/** The possibility assumptions the dependence check re-solves under the default settings. */
const ALTERNATIVES = POSSIBILITY_ASSUMPTIONS.filter((id) => alternativeValue(id, DEFAULT_ASSUMPTIONS[id]) !== undefined).length;

describe('progress reporter', () => {
  it('behind the worker\'s throttle, posts the first report at once, then at most one per interval, with the latest snapshot', () => {
    let now = 0;
    const posts: { t: number; p: SolveProgress }[] = [];
    const r = createProgressReporter(throttleSink((p) => posts.push({ t: now, p }), () => now));
    r.stage('safeSearch', 0);
    expect(posts).toEqual([{ t: 0, p: { stage: 'safeSearch', states: 0, pass: null, alternative: null } }]);
    now = 10;
    r.states(1024);
    now = 50;
    r.stage('allRoutes', 2048);
    now = 99;
    r.stage('riskyChance');
    r.pass(1);
    expect(posts).toHaveLength(1);
    now = 100;
    r.pass(2);
    now = 150;
    r.pass(3);
    now = 199;
    r.stage('riskyCost');
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual({ t: 100, p: { stage: 'riskyChance', states: 2048, pass: 2, alternative: null } });
    // A stage change between posts goes out with the next allowed report.
    now = 200;
    r.pass(1);
    expect(posts[2]).toEqual({ t: 200, p: { stage: 'riskyCost', states: 2048, pass: 1, alternative: null } });
    now = 450;
    r.alternative(2, 2);
    expect(posts[3]).toEqual({ t: 450, p: { stage: 'safeSearch', states: null, pass: null, alternative: { index: 2, count: 2 } } });
    expect(posts).toHaveLength(4);
  });

  it('clears the pass on a stage change', () => {
    const { reports, sink } = recorder();
    const r = createProgressReporter(sink);
    r.stage('riskyChance', 5);
    r.pass(1);
    r.pass(2);
    r.stage('riskyCost');
    expect(reports.map((p) => [p.stage, p.states, p.pass])).toEqual([
      ['riskyChance', 5, null],
      ['riskyChance', 5, 1],
      ['riskyChance', 5, 2],
      ['riskyCost', 5, null],
    ]);
  });

  it('posts copies: a stored report does not change with later ones', () => {
    const { reports, sink } = recorder();
    const r = createProgressReporter(sink);
    r.alternative(1, 2);
    r.alternative(2, 2);
    expect(reports[0]?.alternative).toEqual({ index: 1, count: 2 });
  });

  it('throttles a sink of snapshots, dropping the reports in between', () => {
    let now = 1_000;
    const posted: number[] = [];
    const sink = throttleSink((p) => posted.push(p.pass ?? -1), () => now, 100);
    const at = (t: number, pass: number) => {
      now = t;
      sink({ stage: 'riskyChance', states: null, pass, alternative: null });
    };
    at(1_000, 1);
    at(1_050, 2);
    at(1_100, 3);
    at(1_150, 4);
    at(1_250, 5);
    expect(posted).toEqual([1, 3, 5]);
  });
});

/** Solves with and without a sink, the dependence check on and off; results must be identical. */
interface Solved {
  off: SolveResult;
  offReports: SolveProgress[];
  on: SolveResult;
  onReports: SolveProgress[];
}

function solveBoth(c: RegressionCase): Solved {
  const off = recorder();
  const on = recorder();
  const withOff = solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false, progress: off.sink });
  const withOn = solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { progress: on.sink });
  expect(withOff).toEqual(solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false }));
  expect(withOn).toEqual(solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory));
  return { off: withOff, offReports: off.reports, on: withOn, onReports: on.reports };
}

describe('progress of a solve', () => {
  for (const c of [...ALL_CASES, PROBES.pantsNoPrisms]) {
    it(
      `${c.name}: same result with a sink; monotone states; alternatives 1 to n`,
      () => {
        const { off, offReports, onReports } = solveBoth(c);
        expect(offReports.every((r) => r.alternative === null)).toBe(true);
        expectStatesMonotone(offReports);
        expectStatesMonotone(onReports);
        if (off.verdict === 'safe') expect(stages(offReports)).toEqual(['safeSearch', 'recipe']);
        if (off.verdict === 'safeNeedsPrisms') expect(stages(offReports)).toEqual(expect.arrayContaining(['safeSearch', 'prisms', 'recipe']));
        // Every result with a recipe ends by searching for it.
        if (off.recipe !== null) expect(offReports[offReports.length - 1]?.stage).toBe('recipe');
        // The check's re-solves: every alternative in turn, after the main solve's reports.
        const alt = onReports.filter((r) => r.alternative !== null);
        expect(onReports.slice(0, onReports.length - alt.length).every((r) => r.alternative === null)).toBe(true);
        expect(alt.every((r) => r.alternative?.count === ALTERNATIVES)).toBe(true);
        expect([...new Set(alt.map((r) => r.alternative?.index))]).toEqual(Array.from({ length: ALTERNATIVES }, (_, i) => i + 1));
      },
      TIMEOUT_MS,
    );
  }

  it(
    'case 4 goes through the risky stages, with no running chance',
    () => {
      const c = CASES.pants;
      const { reports, sink } = recorder();
      const { result } = profileSolve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { progress: sink });
      expect(result.verdict).toBe('risky');
      expect(stages(reports)).toEqual(['safeSearch', 'allRoutes', 'riskyChance', 'riskyCost', 'recipe']);
    },
    TIMEOUT_MS,
  );

  it(
    'case 5 ring: every instrumented stretch reports in its loop, and no report skips a sweep or 1024 states',
    () => {
      const c = CASES.ring;
      const { reports, sink } = recorder();
      const { result } = profileSolve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { progress: sink });
      expect(result.verdict).toBe('risky');
      expect(stages(reports)).toEqual(['safeSearch', 'allRoutes', 'riskyChance', 'riskyCost', 'recipe']);
      // The stretches, split at every stage entry (a report with no pass and a changed stage, or a re-entry).
      const stretches: SolveProgress[][] = [];
      reports.forEach((r, i) => {
        const prev = reports[i - 1];
        const entry = prev === undefined || prev.stage !== r.stage || (r.pass === null && prev.pass !== null);
        if (entry) stretches.push([r]);
        else stretches[stretches.length - 1]?.push(r);
      });
      // safeSearch (explorer), riskyChance (success sweeps), riskyCost (cost sweeps), recipe (expanded beliefs).
      const names = stretches.map((s) => s[0]?.stage);
      expect(names).toEqual(['safeSearch', 'allRoutes', 'riskyChance', 'riskyCost', 'recipe']);
      const [safeSearch, , riskyChance, riskyCost, recipe] = stretches as [SolveProgress[], SolveProgress[], SolveProgress[], SolveProgress[], SolveProgress[]];
      // In-loop reports beyond the stage entry: one per 1024 examined states, one per sweep.
      expect(safeSearch.length - 1).toBeGreaterThanOrEqual(Math.floor((safeSearch[safeSearch.length - 1]?.states ?? 0) / STATES_REPORT_EVERY));
      expect(safeSearch.length).toBeGreaterThan(1);
      for (const s of [riskyChance, riskyCost, recipe]) {
        expect(s.length).toBeGreaterThan(1);
        expect(s.slice(1).map((r) => r.pass)).toEqual(s.slice(1).map((_, i) => i + 1));
      }
      // Between two stage changes, no report skips more than 1024 states or one sweep.
      for (const s of stretches) {
        for (let i = 1; i < s.length; i++) {
          const a = s[i - 1] as SolveProgress;
          const b = s[i] as SolveProgress;
          if (a.states !== null && b.states !== null) expect(b.states - a.states).toBeLessThanOrEqual(STATES_REPORT_EVERY);
          if (b.pass !== null) expect(b.pass).toBe((a.pass ?? 0) + 1);
        }
      }
    },
    TIMEOUT_MS,
  );

  it(
    'the dependence check alone reports each alternative in turn',
    () => {
      const c = CASES.pants;
      const main = solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false });
      const { reports, sink } = recorder();
      const withSink = checkDependence(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { verdict: main.verdict, shape: main.shape }, { progress: sink });
      expect(withSink).toEqual(checkDependence(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { verdict: main.verdict, shape: main.shape }));
      expect(reports[0]).toEqual({ stage: 'safeSearch', states: null, pass: null, alternative: { index: 1, count: ALTERNATIVES } });
      expect(reports.every((r) => r.alternative !== null)).toBe(true);
      const indexes = reports.map((r) => r.alternative?.index ?? 0);
      for (let i = 1; i < indexes.length; i++) expect(indexes[i]).toBeGreaterThanOrEqual(indexes[i - 1] as number);
      expect([...new Set(indexes)]).toEqual(Array.from({ length: ALTERNATIVES }, (_, i) => i + 1));
      expectStatesMonotone(reports);
    },
    TIMEOUT_MS,
  );

  it('the dependence check reports every alternative, in order, when an alternative hits the cap', () => {
    const k = CASES.ring;
    const main = { verdict: 'safe' as const, shape: [] };
    const { reports, sink } = recorder();
    const withSink = checkDependence(k.state, k.target, DEFAULT_ASSUMPTIONS, {}, main, { cap: 10, progress: sink });
    expect(withSink).toEqual(checkDependence(k.state, k.target, DEFAULT_ASSUMPTIONS, {}, main, { cap: 10 }));
    expect(withSink).toEqual(['families', 'chaoticDestination']);
    const indexes = reports.map((r) => r.alternative?.index ?? 0);
    for (let i = 1; i < indexes.length; i++) expect(indexes[i]).toBeGreaterThanOrEqual(indexes[i - 1] as number);
    expect([...new Set(indexes)]).toEqual(Array.from({ length: ALTERNATIVES }, (_, i) => i + 1));
  });
});

describe('progress of the recipe search', () => {
  it('reports the recipe stage, then one pass per RECIPE_REPORT_EVERY expanded beliefs, and finds the same recipe without a sink', () => {
    const c = CASES.pants;
    const all = gameIndex.prisms.map((p) => p.id);
    const actx = buildContext({ index: gameIndex, assumptions: DEFAULT_ASSUMPTIONS }, c.state, c.target, all);
    const start = toAbstract(actx, c.state);
    const g = new GraphExplorer(actx, start).graph();
    const bound = riskyRecipeBound(new RecipeAnalyses(actx), g, planRisky(g));
    const plain = searchRecipe(new RecipeAnalyses(actx), start, bound);
    const { reports, sink } = recorder();
    const watched = searchRecipe(new RecipeAnalyses(actx), start, bound, { reporter: createProgressReporter(sink) });
    expect(watched).toEqual(plain);
    if (plain === null) throw new Error('no recipe');
    expect(stages(reports)).toEqual(['recipe']);
    expect(reports[0]?.pass).toBeNull();
    const passes = Math.floor(plain.nodes / RECIPE_REPORT_EVERY);
    expect(passes).toBeGreaterThan(0);
    expect(reports.slice(1).map((r) => r.pass)).toEqual(Array.from({ length: passes }, (_, i) => i + 1));
  });
});

describe('progress of the farming analysis', () => {
  it('re-enters the prisms stage for each set after the previous set’s recipe search', () => {
    // J goes safely with P2 or with P3 (neither matches X or K), and T needs
    // the room: both missing singletons have a safe recipe, so each is searched.
    const index = syntheticIndex(
      ['P1', 'P2', 'P3', 'P4'],
      [{ name: 'X', prisms: ['P1'] }, { name: 'J', prisms: ['P2', 'P3'] }, { name: 'K', prisms: ['P1'] }, { name: 'T', prisms: ['P4'] }, { name: 'Y', category: 1 }],
      [recipe('removeAffix', 'P2', 4), recipe('removeAffix', 'P3', 4), recipe('removeAffix', 'P4'), recipe('addAffix', 'P4')],
    );
    const state = item(THING, ['X', 'J', 'K', 'Y+ench']);
    const goal = target('X', 'K', 'T', 'Y');
    const inventory = { P2: 0, P3: 0 };
    const { reports, sink } = recorder();
    const r = solve(state, goal, DEFAULT_ASSUMPTIONS, inventory, { index, checkDependence: false, progress: sink });
    expect(r).toEqual(solve(state, goal, DEFAULT_ASSUMPTIONS, inventory, { index, checkDependence: false }));
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(r.farmOptions).toHaveLength(2);
    expect(stages(reports).slice(-4)).toEqual(['prisms', 'recipe', 'prisms', 'recipe']);
  });
});
