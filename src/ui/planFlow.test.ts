import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { isGoalMet } from '../rules/target.ts';
import { item, target } from '../rules/testUtil.ts';
import type { ItemState } from '../rules/types.ts';
import { runRequest } from '../solver/protocol.ts';
import { CASES, type RegressionCase } from '../solver/regressionCases.ts';
import { solve } from '../solver/solve.ts';
import { drawOutcome } from '../solver/testFollow.ts';
import type { SolveProgress } from '../solver/progress.ts';
import type { SolveResult } from '../solver/types.ts';
import { makeRng } from '../test/prng.ts';
import { PlanPanel } from './components/PlanPanel.tsx';
import {
  differs,
  editEvent,
  flowStatus,
  followShown,
  initialFlow,
  inputsKey,
  inputsOf,
  outcomeEvent,
  planFlowReducer,
  runningRequest,
  type FlowSolveRequest,
  type PlanFlowEvent,
  type PlanFlowState,
  type PlanInputs,
} from './planFlow.ts';
import { makeReducer, type PlannerState } from './reducer.ts';
import { BADGE_TEXT, STRINGS } from './strings.ru.ts';
import { outcomeViews } from './viewModel.ts';

const A = DEFAULT_ASSUMPTIONS;
const reducer = makeReducer(gameIndex);
/** Case 4's pants with three target affixes already on: safe, through the Occultist. */
const PANTS_THREE_KEPT: RegressionCase = {
  name: '4 legendary pants, three rows kept',
  state: item('Legs', ['Strength', 'Fury Regeneration', 'Armor', 'to Bash'], 'legendary'),
  target: CASES.pants.target,
  inventory: {},
};
/** Safe cases with routes of several steps, Cube and Occultist. */
const WALK_CASES: readonly RegressionCase[] = [CASES.boots, CASES.axeNoAdept, PANTS_THREE_KEPT, CASES.junkBoots];
const SEEDS = [1, 2, 3, 4, 5];
const MAX_STEPS = 12;
const TIMEOUT_MS = 600_000;
const noop = (): void => {};
/** The plan panel's controls with no request running. */
const idle = { elapsedMs: 0, onCancel: noop, onRetry: noop, onRetryDependence: noop };

function plannerOf(c: { state: ItemState; target: PlannerState['target']; inventory: RegressionCase['inventory'] }): PlannerState {
  const inventory = Object.fromEntries(gameIndex.prisms.map((p) => [p.id, c.inventory[p.id] ?? null]));
  return { item: c.state, target: c.target, assumptions: { ...A }, inventory };
}

/**
 * A solve that prints π* itself (a selection budget of 1). π* is optimal
 * from every state it reaches, so a followed step and its confirming solve
 * agree. The route the selection prefers is chosen for its own start; chosen
 * again from a later item it may differ from its continuation, which the
 * confirmation reports as a change (`differs`).
 */
const solveStar: typeof solve = (state, t, assumptions, inventory, options = {}) => solve(state, t, assumptions, inventory, { ...options, strategyBudget: 1 });

/** Run a solve request the way the worker does, printing π*. */
function run(request: FlowSolveRequest | null): SolveResult {
  if (request === null) throw new Error('no solve request');
  const { inputs: i, options } = request;
  const value = runRequest({ id: 1, kind: 'solve', state: i.item, target: i.target, assumptions: i.assumptions, inventory: i.inventory, options }, { solve: solveStar });
  if (value.kind !== 'solve') throw new Error('not a solve');
  return value.result;
}

function solvedFlow(state: PlanFlowState): PlanFlowState {
  return planFlowReducer(state, { type: 'solved', ticket: state.ticket, result: run(state.solveRequest) });
}

const firstFlows = new Map<string, PlanFlowState>();
function firstFlow(c: RegressionCase): PlanFlowState {
  let f = firstFlows.get(c.name);
  if (f === undefined) {
    f = solvedFlow(initialFlow(plannerOf(c)));
    firstFlows.set(c.name, f);
  }
  return f;
}

function readyOf(flow: PlanFlowState, inputs: PlanInputs) {
  const status = flowStatus(flow, inputs);
  if (status.kind !== 'ready') throw new Error(`not ready: ${status.kind}`);
  return status;
}

describe('the AC1 walk: following, then confirming, as the page runs it', () => {
  it(
    'shows the followed step at once and confirms it with no change on the safe walk cases',
    () => {
      const lines: string[] = [];
      let followedTotal = 0;
      let changedTotal = 0;
      for (const c of WALK_CASES) {
        let followed = 0;
        let changed = 0;
        let reported = 0;
        for (const seed of SEEDS) {
          const rng = makeRng(seed);
          let planner = plannerOf(c);
          let flow = firstFlow(c);
          for (let step = 0; step < MAX_STEPS; step++) {
            const shown = readyOf(flow, planner).result;
            const o = drawOutcome(shown, rng);
            if (o === null || shown.next === null) break;
            // Report it through the view, as the outcome picker does.
            const view = outcomeViews(planner.item, planner.target, shown.next).find((v) => JSON.stringify(v.item) === JSON.stringify(o.state));
            if (view === undefined) throw new Error('the drawn outcome has no view');
            const after = reducer(planner, view.action);
            const f = followShown(flow, planner, after);
            planner = after;
            flow = planFlowReducer(flow, { type: 'outcomeReported', inputs: after, followed: f });
            reported++;
            if (isGoalMet(after.item, after.target)) {
              // The goal: nothing to follow, the page solves to "done".
              expect(f).toBeNull();
              break;
            }
            const request = flow.solveRequest;
            if (f === null) {
              expect(flowStatus(flow, planner)).toEqual({ kind: 'solving', progress: null });
              expect(request?.options).toEqual({ checkDependence: false });
              flow = solvedFlow(flow);
              expect(flow.changed).toBe(false);
              continue;
            }
            // Before any answer: the followed step, being confirmed, and safe.
            followed++;
            const before = readyOf(flow, planner);
            expect(before.result).toBe(f);
            expect(before.confirming).toBe(true);
            expect(before.dependencePending).toBe(true);
            expect(f.next?.analysis.safe).toBe(true);
            // The confirming solve is a plain solve of the new item.
            expect(request?.options).toEqual({ checkDependence: false });
            expect(request?.inputs.item).toEqual(after.item);
            // The confirming solve replaces it.
            const confirm = run(request);
            flow = planFlowReducer(flow, { type: 'solved', ticket: flow.ticket, result: confirm });
            const now = readyOf(flow, planner);
            expect(now.result).toBe(confirm);
            expect(now.confirming).toBe(false);
            expect(now.changed).toBe(differs(f, confirm));
            if (now.changed) changed++;
          }
        }
        followedTotal += followed;
        changedTotal += changed;
        lines.push(`${c.name.padEnd(40)} ${String(reported).padStart(3)} reported, ${String(followed).padStart(3)} followed, ${changed} changed on confirmation`);
        expect(reported).toBeGreaterThanOrEqual(SEEDS.length);
      }
      console.log(
        [
          'plan flow walk (prism counts decrement as on the page):',
          ...lines,
          `overall: ${changedTotal} of ${followedTotal} followed steps changed on confirmation (${((100 * changedTotal) / Math.max(followedTotal, 1)).toFixed(1)}%)`,
        ].join('\n'),
      );
      expect(followedTotal).toBeGreaterThanOrEqual(SEEDS.length);
      expect(changedTotal).toBe(0);
    },
    TIMEOUT_MS,
  );
});

/** Rows of the item whose affix is in the target. */
function keptCount(state: ItemState, t: PlannerState['target']): number {
  return state.rows.filter((r) => t.affixes.includes(r.affix)).length;
}

describe('an outcome that adds a target affix (a new kept row)', () => {
  it(
    'shows a followed result at once with a background confirmation, not a full solve',
    () => {
      let checked = 0;
      for (const c of WALK_CASES) {
        for (const seed of SEEDS) {
          const rng = makeRng(seed);
          let planner = plannerOf(c);
          let flow = firstFlow(c);
          for (let step = 0; step < MAX_STEPS; step++) {
            const shown = readyOf(flow, planner).result;
            const next = shown.next;
            if (next === null) break;
            for (const view of outcomeViews(planner.item, planner.target, next)) {
              const after = reducer(planner, view.action);
              if (isGoalMet(after.item, after.target) || keptCount(after.item, after.target) <= keptCount(planner.item, planner.target)) continue;
              const event = outcomeEvent(flow, planner, after, gameIndex);
              if (event.type !== 'outcomeReported') throw new Error('not an outcome event');
              expect(event.followed).not.toBeNull();
              expect(event.followed?.next?.analysis.keptHits).toEqual([]);
              const reported = planFlowReducer(flow, event);
              const status = readyOf(reported, after);
              expect(status.result).toBe(event.followed);
              expect(status.confirming).toBe(true);
              expect(reported.shown?.source).toBe('followed');
              // The confirmation runs in the background: one plain solve without the dependence check.
              expect(reported.solveRequest?.options).toEqual({ checkDependence: false });
              const confirmed = solvedFlow(reported);
              expect(readyOf(confirmed, after).changed).toBe(false);
              checked++;
            }
            const o = drawOutcome(shown, rng);
            if (o === null) break;
            const view = outcomeViews(planner.item, planner.target, next).find((v) => JSON.stringify(v.item) === JSON.stringify(o.state));
            if (view === undefined) throw new Error('the drawn outcome has no view');
            const after = reducer(planner, view.action);
            if (isGoalMet(after.item, after.target)) break;
            flow = solvedFlow(planFlowReducer(flow, outcomeEvent(flow, planner, after, gameIndex)));
            planner = after;
          }
        }
      }
      expect(checked).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});

describe('the plan flow', () => {
  const c = CASES.boots;
  const planner = plannerOf(c);

  /** A flow showing a followed step of case 1, with the inputs after the report. */
  function followedFlow(): { flow: PlanFlowState; after: PlannerState; followed: SolveResult } {
    const flow = firstFlow(c);
    const shown = readyOf(flow, planner).result;
    const next = shown.next;
    if (next === null) throw new Error('no next step');
    for (const view of outcomeViews(planner.item, planner.target, next)) {
      const after = reducer(planner, view.action);
      const followed = followShown(flow, planner, after);
      if (followed !== null) return { flow: planFlowReducer(flow, { type: 'outcomeReported', inputs: after, followed }), after, followed };
    }
    throw new Error('no followable outcome');
  }

  it('keys inputs by content, not by object identity or key order', () => {
    const copy = structuredClone(planner);
    expect(inputsKey(copy)).toBe(inputsKey(planner));
    const reordered: PlanInputs = { inventory: planner.inventory, assumptions: planner.assumptions, target: planner.target, item: { rows: planner.item.rows, rarity: planner.item.rarity, itemType: planner.item.itemType } };
    expect(inputsKey(reordered)).toBe(inputsKey(planner));
    expect(inputsKey({ ...planner, target: target('Movement Speed') })).not.toBe(inputsKey(planner));
    // A flow for equal content shows its result for a fresh copy of the inputs.
    expect(flowStatus(firstFlow(c), copy).kind).toBe('ready');
  });

  it('shows nothing after an edit until the solve answers', () => {
    const { flow } = followedFlow();
    const edited = planFlowReducer(flow, { type: 'edited', inputs: { ...planner, target: target('Movement Speed', 'Armor') } });
    expect(edited.shown).toBeNull();
    expect(edited.solveRequest?.options).toEqual({ checkDependence: false });
    expect(flowStatus(edited, edited.inputs)).toEqual({ kind: 'solving', progress: null });
    // An outcome off the plan is handled like an edit.
    const off = planFlowReducer(flow, { type: 'outcomeReported', inputs: planner, followed: null });
    expect(off.shown).toBeNull();
    expect(off.solveRequest?.options).toEqual({ checkDependence: false });
    expect(flowStatus(off, planner)).toEqual({ kind: 'solving', progress: null });
  });

  it('follows only from a result for the current inputs', () => {
    const flow = firstFlow(c);
    const next = flow.shown?.result.next;
    if (next == null) throw new Error('no next step');
    const after = reducer(planner, outcomeViews(planner.item, planner.target, next)[0]!.action);
    expect(followShown(flow, { ...planner, target: target('Movement Speed') }, after)).toBeNull();
    expect(followShown(initialFlow(planner), planner, after)).toBeNull();
  });

  it('confirms a followed step with a plain solve of the new item, then a plain dependence check', () => {
    const { flow, after } = followedFlow();
    expect(flow.solveRequest?.options).toEqual({ checkDependence: false });
    expect(flow.solveRequest?.inputs).toEqual(inputsOf(after));
    expect(flow.dependenceRequest).toBeNull();
    const confirmed = solvedFlow(flow);
    expect(confirmed.shown?.result).toEqual(solveStar(after.item, after.target, A, after.inventory, { checkDependence: false }));
    expect(confirmed.shown?.result.policy?.origin).toEqual(after.item);
    expect(confirmed.dependenceRequest?.inputs).toEqual(inputsOf(after));
    expect(confirmed.dependenceRequest?.main).toEqual({ verdict: confirmed.shown?.result.verdict, shape: confirmed.shown?.result.shape });
  });

  it('ignores stale answers', () => {
    const { flow } = followedFlow();
    const stale = firstFlow(c).ticket;
    const result = flow.shown?.result;
    if (result === undefined) throw new Error('no result');
    const events: PlanFlowEvent[] = [
      { type: 'solved', ticket: stale, result },
      { type: 'dependenceChecked', ticket: stale, dependsOn: ['families'] },
      { type: 'failed', ticket: stale, message: 'boom' },
      { type: 'solved', ticket: { ...flow.ticket, run: flow.ticket.run - 1 }, result },
      { type: 'solved', ticket: { ...flow.ticket, key: 'other' }, result },
    ];
    for (const e of events) expect(planFlowReducer(flow, e)).toBe(flow);
    // A second answer for the same ticket is stale too.
    const solved = solvedFlow(flow);
    expect(planFlowReducer(solved, { type: 'solved', ticket: solved.ticket, result })).toBe(solved);
    // Only a running request can fail: a late rejection for the current ticket
    // never replaces a finished plan, and a second one changes nothing.
    const checked = planFlowReducer(solved, { type: 'dependenceChecked', ticket: solved.ticket, dependsOn: [] });
    expect(checked.dependence).toBe('done');
    expect(planFlowReducer(checked, { type: 'failed', ticket: checked.ticket, message: 'boom' })).toBe(checked);
    const failed = planFlowReducer(initialFlow(planner), { type: 'failed', ticket: initialFlow(planner).ticket, message: 'boom' });
    expect(failed.main).toBe('error');
    expect(planFlowReducer(failed, { type: 'failed', ticket: failed.ticket, message: 'again' })).toBe(failed);
  });

  it('names one solve and one dependence check per edit or report, so the page runs each once', () => {
    // The page's effects run a request again whenever the request object changes.
    const requestsOf = (start: PlanFlowState) => {
      const flows = [start];
      const solved = solvedFlow(start);
      flows.push(solved);
      const request = solved.dependenceRequest;
      if (request !== null) flows.push(planFlowReducer(solved, { type: 'dependenceChecked', ticket: request.ticket, dependsOn: [] }));
      return {
        solves: new Set(flows.map((f) => f.solveRequest).filter((r) => r !== null)).size,
        checks: new Set(flows.map((f) => f.dependenceRequest).filter((r) => r !== null)).size,
      };
    };
    expect(requestsOf(initialFlow(planner))).toEqual({ solves: 1, checks: 1 });
    expect(requestsOf(followedFlow().flow)).toEqual({ solves: 1, checks: 1 });
  });

  it('starts a new run when a report leaves the inputs unchanged', () => {
    const flow = firstFlow(c);
    const again = planFlowReducer(flow, { type: 'outcomeReported', inputs: planner, followed: flow.shown?.result ?? null });
    expect(again.ticket.key).toBe(flow.ticket.key);
    expect(again.ticket.run).toBe(flow.ticket.run + 1);
    expect(again.solveRequest).not.toBe(flow.solveRequest);
    expect(readyOf(again, planner).confirming).toBe(true);
  });

  it('marks a change when the confirming solve differs from the followed step', () => {
    const { flow, followed } = followedFlow();
    const other: SolveResult = { ...followed, verdict: 'risky' };
    const changed = planFlowReducer(flow, { type: 'solved', ticket: flow.ticket, result: other });
    expect(changed.changed).toBe(true);
    expect(readyOf(changed, changed.inputs).changed).toBe(true);
    // A fresh solve after an edit never marks a change.
    const edited = planFlowReducer(changed, { type: 'edited', inputs: planner });
    expect(planFlowReducer(edited, { type: 'solved', ticket: edited.ticket, result: other }).changed).toBe(false);
  });

  it('shows an error, and recovers on the next edit', () => {
    const flow = initialFlow(planner);
    const failed = planFlowReducer(flow, { type: 'failed', ticket: flow.ticket, message: 'boom' });
    expect(flowStatus(failed, planner)).toEqual({ kind: 'error', message: 'boom' });
    expect(failed.dependenceRequest).toBeNull();
    const edited = planFlowReducer(failed, { type: 'edited', inputs: planner });
    expect(flowStatus(edited, planner)).toEqual({ kind: 'solving', progress: null });
  });

  it('sends an edit only when the page’s inputs are not the flow’s, and never for a reported outcome', () => {
    const flow = firstFlow(c);
    expect(editEvent(flow, planner)).toBeNull();
    expect(editEvent(flow, { ...planner })).toBeNull();
    const other = { ...planner, target: target('Movement Speed') };
    expect(editEvent(flow, other)).toEqual({ type: 'edited', inputs: other });

    const next = readyOf(flow, planner).result.next;
    if (next === null) throw new Error('no next step');
    let followedOutcomes = 0;
    for (const view of outcomeViews(planner.item, planner.target, next)) {
      // As the page does it: the event from the planner before and after the report.
      const after = reducer(planner, view.action);
      const event = outcomeEvent(flow, planner, after, gameIndex);
      if (event.type !== 'outcomeReported') throw new Error('not an outcome event');
      expect(event.inputs).toEqual({ item: after.item, target: after.target, assumptions: after.assumptions, inventory: after.inventory });
      expect(event.followed).toEqual(followShown(flow, planner, after));
      const reported = planFlowReducer(flow, event);
      // The page's inputs are now `after`: no edit follows, so the followed step and the origin stay.
      expect(editEvent(reported, after)).toBeNull();
      if (event.followed !== null) {
        followedOutcomes++;
        expect(readyOf(reported, after).confirming).toBe(true);
        expect(reported.shown?.source).toBe('followed');
      }
    }
    expect(followedOutcomes).toBeGreaterThan(0);
  });

  it('shows the error of a failed dependence check for the shown result, and ignores a later answer to it', () => {
    const solved = solvedFlow(initialFlow(planner));
    expect(solved.dependenceRequest).not.toBeNull();
    const failed = planFlowReducer(solved, { type: 'failed', ticket: solved.ticket, message: 'boom' });
    expect(flowStatus(failed, planner)).toEqual({ kind: 'error', message: 'boom' });
    expect(failed.dependenceRequest).toBeNull();
    expect(planFlowReducer(failed, { type: 'dependenceChecked', ticket: solved.ticket, dependsOn: [] })).toBe(failed);
  });

  it('runs nothing without a target', () => {
    const empty = { ...planner, target: target() };
    const flow = initialFlow(empty);
    expect(flow.solveRequest).toBeNull();
    expect(flowStatus(flow, empty)).toEqual({ kind: 'noTarget' });
  });

  describe('progress, cancel and retry', () => {
    const snapshot = (pass: number | null = null): SolveProgress => ({ stage: 'safeSearch', states: 2048, pass, chanceAtLeast: null, alternative: null });
    const progressOf = (state: PlanFlowState, request: 'solve' | 'dependence', p = snapshot()): PlanFlowEvent => ({ type: 'progress', ticket: state.ticket, request, progress: p });
    const dependenceProgress = (): SolveProgress => ({ stage: 'riskyChance', states: null, pass: 3, chanceAtLeast: null, alternative: { index: 1, count: 2 } });

    it('keeps the running solve’s progress for its ticket and shows it while solving', () => {
      const flow = initialFlow(planner);
      const p = snapshot(4);
      const reported = planFlowReducer(flow, progressOf(flow, 'solve', p));
      expect(reported.progress).toEqual({ request: 'solve', value: p });
      expect(flowStatus(reported, planner)).toEqual({ kind: 'solving', progress: p });
      // The flow for other inputs shows no progress.
      expect(flowStatus(reported, { ...planner, target: target('Movement Speed') })).toEqual({ kind: 'solving', progress: null });
      // The answer clears it.
      expect(solvedFlow(reported).progress).toBeNull();
      expect(planFlowReducer(reported, { type: 'failed', ticket: reported.ticket, message: 'boom' }).progress).toBeNull();
    });

    it('ignores progress for a stale ticket, for a request not running, and after cancel', () => {
      const flow = initialFlow(planner);
      const stale: PlanFlowEvent[] = [
        { type: 'progress', ticket: { ...flow.ticket, run: flow.ticket.run - 1 }, request: 'solve', progress: snapshot() },
        { type: 'progress', ticket: { ...flow.ticket, key: 'other' }, request: 'solve', progress: snapshot() },
        // No dependence check runs while the main solve does.
        progressOf(flow, 'dependence'),
      ];
      for (const e of stale) expect(planFlowReducer(flow, e)).toBe(flow);
      const cancelled = planFlowReducer(flow, { type: 'cancel' });
      expect(planFlowReducer(cancelled, progressOf(flow, 'solve'))).toBe(cancelled);
      // The solve's progress after it answered, and the check's after it was cancelled.
      const solved = firstFlow(c);
      expect(planFlowReducer(solved, progressOf(solved, 'solve'))).toBe(solved);
      const depCancelled = planFlowReducer(solved, { type: 'cancel' });
      expect(planFlowReducer(depCancelled, progressOf(solved, 'dependence'))).toBe(depCancelled);
      expect(planFlowReducer(depCancelled, progressOf(depCancelled, 'dependence'))).toBe(depCancelled);
    });

    it('cancels the running main solve: nothing shown, nothing to run, answers to it ignored', () => {
      const flow = planFlowReducer(initialFlow(planner), progressOf(initialFlow(planner), 'solve'));
      const cancelled = planFlowReducer(flow, { type: 'cancel' });
      expect(cancelled.main).toBe('cancelled');
      expect(cancelled.shown).toBeNull();
      expect(cancelled.solveRequest).toBeNull();
      expect(cancelled.dependenceRequest).toBeNull();
      expect(cancelled.progress).toBeNull();
      expect(flowStatus(cancelled, planner)).toEqual({ kind: 'cancelled' });
      const result = firstFlow(c).shown?.result;
      if (result === undefined) throw new Error('no result');
      expect(planFlowReducer(cancelled, { type: 'solved', ticket: flow.ticket, result })).toBe(cancelled);
      expect(planFlowReducer(cancelled, { type: 'failed', ticket: flow.ticket, message: 'boom' })).toBe(cancelled);
      // A second cancel is a no-op.
      expect(planFlowReducer(cancelled, { type: 'cancel' })).toBe(cancelled);
    });

    it('drops a followed step whose confirming solve is cancelled', () => {
      const { flow } = followedFlow();
      expect(flow.shown?.source).toBe('followed');
      const cancelled = planFlowReducer(flow, { type: 'cancel' });
      expect(cancelled.main).toBe('cancelled');
      expect(cancelled.shown).toBeNull();
      expect(cancelled.solveRequest).toBeNull();
      expect(flowStatus(cancelled, cancelled.inputs)).toEqual({ kind: 'cancelled' });
    });

    it('cancels the running dependence check: the plan stays, not checked, and its answers are ignored', () => {
      const solved = planFlowReducer(firstFlow(c), progressOf(firstFlow(c), 'dependence', dependenceProgress()));
      expect(readyOf(solved, planner).dependenceProgress).toEqual(dependenceProgress());
      const cancelled = planFlowReducer(solved, { type: 'cancel' });
      expect(cancelled.dependence).toBe('cancelled');
      expect(cancelled.dependenceRequest).toBeNull();
      expect(cancelled.progress).toBeNull();
      expect(cancelled.shown).toBe(solved.shown);
      expect(cancelled.shown?.result.dependenceChecked).toBe(false);
      const status = readyOf(cancelled, planner);
      expect(status.dependenceCancelled).toBe(true);
      expect(status.dependencePending).toBe(false);
      expect(status.dependenceProgress).toBeNull();
      expect(planFlowReducer(cancelled, { type: 'dependenceChecked', ticket: solved.ticket, dependsOn: [] })).toBe(cancelled);
      expect(planFlowReducer(cancelled, { type: 'failed', ticket: solved.ticket, message: 'boom' })).toBe(cancelled);
      expect(planFlowReducer(cancelled, { type: 'cancel' })).toBe(cancelled);
    });

    it('does nothing on cancel when nothing runs', () => {
      const checked = planFlowReducer(firstFlow(c), { type: 'dependenceChecked', ticket: firstFlow(c).ticket, dependsOn: [] });
      expect(planFlowReducer(checked, { type: 'cancel' })).toBe(checked);
      const empty = initialFlow({ ...planner, target: target() });
      expect(planFlowReducer(empty, { type: 'cancel' })).toBe(empty);
      const failed = planFlowReducer(initialFlow(planner), { type: 'failed', ticket: initialFlow(planner).ticket, message: 'boom' });
      expect(planFlowReducer(failed, { type: 'cancel' })).toBe(failed);
    });

    it('retries a cancelled solve under a new run of the same inputs, and ignores the cancelled run’s answer', () => {
      const flow = initialFlow(planner);
      const cancelled = planFlowReducer(flow, { type: 'cancel' });
      const retried = planFlowReducer(cancelled, { type: 'retry' });
      expect(retried.main).toBe('running');
      expect(retried.ticket).toEqual({ key: flow.ticket.key, run: flow.ticket.run + 1 });
      expect(retried.solveRequest).not.toBeNull();
      expect(retried.solveRequest?.ticket).toEqual(retried.ticket);
      expect(retried.solveRequest?.inputs).toEqual(flow.solveRequest?.inputs);
      expect(retried.solveRequest?.options).toEqual(flow.solveRequest?.options);
      expect(flowStatus(retried, planner)).toEqual({ kind: 'solving', progress: null });
      const result = run(flow.solveRequest);
      expect(planFlowReducer(retried, { type: 'solved', ticket: flow.ticket, result })).toBe(retried);
      expect(planFlowReducer(retried, progressOf(flow, 'solve'))).toBe(retried);
      expect(planFlowReducer(retried, { type: 'solved', ticket: retried.ticket, result }).shown?.result).toBe(result);
      // Retry is a no-op unless the solve was cancelled.
      expect(planFlowReducer(flow, { type: 'retry' })).toBe(flow);
      expect(planFlowReducer(firstFlow(c), { type: 'retry' })).toBe(firstFlow(c));
    });

    it('retries a cancelled dependence check under a new run, for the shown result', () => {
      const solved = firstFlow(c);
      const cancelled = planFlowReducer(solved, { type: 'cancel' });
      const retried = planFlowReducer(cancelled, { type: 'retryDependence' });
      expect(retried.ticket).toEqual({ key: solved.ticket.key, run: solved.ticket.run + 1 });
      expect(retried.dependence).toBe('pending');
      expect(retried.shown).toBe(solved.shown);
      const request = retried.dependenceRequest;
      expect(request).not.toBeNull();
      expect(request).not.toBe(solved.dependenceRequest);
      expect(request?.ticket).toEqual(retried.ticket);
      expect(request?.inputs).toEqual(solved.dependenceRequest?.inputs);
      expect(request?.main).toEqual(solved.dependenceRequest?.main);
      const status = readyOf(retried, planner);
      expect(status.dependencePending).toBe(true);
      expect(status.dependenceCancelled).toBe(false);
      // The cancelled run's answer is stale; the new run's is taken.
      expect(planFlowReducer(retried, { type: 'dependenceChecked', ticket: solved.ticket, dependsOn: ['families'] })).toBe(retried);
      const checked = planFlowReducer(retried, { type: 'dependenceChecked', ticket: retried.ticket, dependsOn: ['families'] });
      expect(checked.dependence).toBe('done');
      expect(checked.shown?.result.dependsOn).toEqual(['families']);
      expect(checked.shown?.result.dependenceChecked).toBe(true);
      // Its progress is kept, under the new run.
      expect(planFlowReducer(retried, progressOf(retried, 'dependence', dependenceProgress())).progress).toEqual({ request: 'dependence', value: dependenceProgress() });
      // A no-op unless the check was cancelled.
      expect(planFlowReducer(solved, { type: 'retryDependence' })).toBe(solved);
      expect(planFlowReducer(retried, { type: 'retryDependence' })).toBe(retried);
    });

    it('plans afresh on an edit after a cancel', () => {
      const cancelled = planFlowReducer(initialFlow(planner), { type: 'cancel' });
      const other = { ...planner, target: target('Movement Speed', 'Armor') };
      const edited = planFlowReducer(cancelled, editEvent(cancelled, other) ?? { type: 'edited', inputs: other });
      expect(edited.main).toBe('running');
      expect(edited.solveRequest?.inputs).toEqual(inputsOf(other));
      expect(flowStatus(edited, other)).toEqual({ kind: 'solving', progress: null });
      // After a cancelled dependence check too: the new inputs are checked again.
      const depCancelled = planFlowReducer(firstFlow(c), { type: 'cancel' });
      const again = planFlowReducer(depCancelled, { type: 'edited', inputs: other });
      expect(again.dependence).toBe('pending');
      expect(again.main).toBe('running');
      expect(again.shown).toBeNull();
    });

    it('names the running request, a new object for each request so the elapsed time restarts', () => {
      const solving = initialFlow(planner);
      expect(runningRequest(solving)).toBe(solving.solveRequest);
      const pending = firstFlow(c);
      expect(pending.dependence).toBe('pending');
      expect(runningRequest(pending)).toBe(pending.dependenceRequest);
      // While a followed step is confirmed, the confirming solve runs, not a check.
      const { flow } = followedFlow();
      expect(runningRequest(flow)).toBe(flow.solveRequest);
      // Nothing runs once cancelled, checked or failed.
      const cancelled = planFlowReducer(solving, { type: 'cancel' });
      expect(runningRequest(cancelled)).toBeNull();
      const depCancelled = planFlowReducer(pending, { type: 'cancel' });
      expect(runningRequest(depCancelled)).toBeNull();
      expect(runningRequest(planFlowReducer(pending, { type: 'dependenceChecked', ticket: pending.ticket, dependsOn: [] }))).toBeNull();
      expect(runningRequest(planFlowReducer(solving, { type: 'failed', ticket: solving.ticket, message: 'boom' }))).toBeNull();
      // A retry runs a new request object.
      const retried = planFlowReducer(cancelled, { type: 'retry' });
      expect(runningRequest(retried)).toBe(retried.solveRequest);
      expect(runningRequest(retried)).not.toBe(solving.solveRequest);
      const recheck = planFlowReducer(depCancelled, { type: 'retryDependence' });
      expect(runningRequest(recheck)).toBe(recheck.dependenceRequest);
      expect(runningRequest(recheck)).not.toBe(pending.dependenceRequest);
    });

    it('maps every state to its status', () => {
      const solving = initialFlow(planner);
      expect(flowStatus(solving, planner)).toEqual({ kind: 'solving', progress: null });
      expect(flowStatus(planFlowReducer(solving, { type: 'cancel' }), planner)).toEqual({ kind: 'cancelled' });
      const ready = readyOf(firstFlow(c), planner);
      expect(ready).toMatchObject({ confirming: false, changed: false, dependencePending: true, dependenceCancelled: false, dependenceProgress: null });
      const dependence = readyOf(planFlowReducer(firstFlow(c), progressOf(firstFlow(c), 'dependence', dependenceProgress())), planner);
      expect(dependence.dependenceProgress).toEqual(dependenceProgress());
      // The confirming solve's progress is not the dependence check's.
      const { flow, after } = followedFlow();
      const confirming = readyOf(planFlowReducer(flow, progressOf(flow, 'solve')), after);
      expect(confirming.confirming).toBe(true);
      expect(confirming.dependenceProgress).toBeNull();
      expect(confirming.confirmingProgress).toEqual(snapshot());
      expect(ready.confirmingProgress).toBeNull();
      expect(dependence.confirmingProgress).toBeNull();
      expect(readyOf(planFlowReducer(firstFlow(c), { type: 'cancel' }), planner)).toMatchObject({ dependencePending: false, dependenceCancelled: true, dependenceProgress: null });
    });
  });
});

describe('the deferred dependence check', () => {
  // Impossible on a valid item, and it depends on the families rule.
  const family = plannerOf({ state: item('Axe', ['Strength']), target: target('Life On Hit', 'Life on Kill'), inventory: {} });

  it('shows the pending text and no badge until the check answers, then the badge and the rules', () => {
    const flow = solvedFlow(initialFlow(family));
    const request = flow.dependenceRequest;
    expect(request).not.toBeNull();
    if (request === null) return;
    const pending = readyOf(flow, family);
    expect(pending.dependencePending).toBe(true);
    const render = (status: ReturnType<typeof readyOf>) => renderToStaticMarkup(createElement(PlanPanel, { index: gameIndex, state: family, status, onOutcome: noop, ...idle }));
    const before = render(pending);
    expect(before).toContain(STRINGS.verdict.dependencePending);
    expect(before).not.toContain(BADGE_TEXT.dependsOn.label);
    expect(before).not.toContain(STRINGS.verdict.dependsHeading);

    const { inputs: i, main } = request;
    const value = runRequest({ id: 2, kind: 'dependence', state: i.item, target: i.target, assumptions: i.assumptions, inventory: i.inventory, main, options: {} });
    if (value.kind !== 'dependence') throw new Error('not a dependence answer');
    expect(value.dependsOn).toEqual(solve(family.item, family.target, A, family.inventory).dependsOn);
    const checked = planFlowReducer(flow, { type: 'dependenceChecked', ticket: flow.ticket, dependsOn: value.dependsOn });
    expect(checked.dependence).toBe('done');
    expect(checked.dependenceRequest).toBeNull();
    const done = readyOf(checked, family);
    expect(done.dependencePending).toBe(false);
    expect(done.result.dependenceChecked).toBe(true);
    const after = render(done);
    expect(after).not.toContain(STRINGS.verdict.dependencePending);
    expect(after).toContain(BADGE_TEXT.dependsOn.label);
    expect(after).toContain(STRINGS.verdict.dependsHeading);
  });

  it('is not requested for a done verdict', () => {
    const done = plannerOf({ state: item('Axe', ['Strength', 'Weapon Damage']), target: target('Strength', 'Weapon Damage'), inventory: {} });
    const flow = solvedFlow(initialFlow(done));
    expect(flow.dependence).toBe('notNeeded');
    expect(flow.dependenceRequest).toBeNull();
    expect(readyOf(flow, done).dependencePending).toBe(false);
  });

  it('keeps a followed step pending: its dependence list belongs to the old item', () => {
    const c = CASES.boots;
    const planner = plannerOf(c);
    const flow = firstFlow(c);
    const checked = planFlowReducer(flow, { type: 'dependenceChecked', ticket: flow.ticket, dependsOn: [] });
    const next = checked.shown?.result.next;
    if (next == null) throw new Error('no next step');
    for (const view of outcomeViews(planner.item, planner.target, next)) {
      const after = reducer(planner, view.action);
      const f = followShown(checked, planner, after);
      if (f === null) continue;
      const followed = planFlowReducer(checked, { type: 'outcomeReported', inputs: after, followed: f });
      expect(followed.dependence).toBe('pending');
      expect(readyOf(followed, after).dependencePending).toBe(true);
      return;
    }
    throw new Error('no followable outcome');
  });
});
