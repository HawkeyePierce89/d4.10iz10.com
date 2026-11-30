import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { item, target } from '../rules/testUtil.ts';
import type { ItemState } from '../rules/types.ts';
import { runRequest } from '../solver/protocol.ts';
import { CASES, type RegressionCase } from '../solver/regressionCases.ts';
import { solve } from '../solver/solve.ts';
import type { SolveProgress } from '../solver/progress.ts';
import type { SolveResult } from '../solver/types.ts';
import { PlanPanel } from './components/PlanPanel.tsx';
import {
  editEvent,
  flowStatus,
  initialFlow,
  inputsKey,
  inputsOf,
  planFlowReducer,
  runningRequest,
  type FlowSolveRequest,
  type PlanFlowEvent,
  type PlanFlowState,
  type PlanInputs,
} from './planFlow.ts';
import type { PlannerState } from './reducer.ts';
import { BADGE_TEXT, STRINGS } from './strings.ru.ts';

const A = DEFAULT_ASSUMPTIONS;
const noop = (): void => {};
/** The plan panel's controls with no request running. */
const idle = { elapsedMs: 0, onCancel: noop, onRetry: noop, onRetryDependence: noop };

function plannerOf(c: { state: ItemState; target: PlannerState['target']; inventory: RegressionCase['inventory'] }): PlannerState {
  const inventory = Object.fromEntries(gameIndex.prisms.map((p) => [p.id, c.inventory[p.id] ?? null]));
  return { item: c.state, target: c.target, assumptions: { ...A }, inventory };
}

/** Run a solve request the way the worker does. */
function run(request: FlowSolveRequest | null): SolveResult {
  if (request === null) throw new Error('no solve request');
  const { inputs: i, options } = request;
  const value = runRequest({ id: 1, kind: 'solve', state: i.item, target: i.target, assumptions: i.assumptions, inventory: i.inventory, options });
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

describe('the plan flow', () => {
  const c = CASES.boots;
  const planner = plannerOf(c);

  it('keys inputs by content, not by object identity or key order', () => {
    const copy = structuredClone(planner);
    expect(inputsKey(copy)).toBe(inputsKey(planner));
    const reordered: PlanInputs = { inventory: planner.inventory, assumptions: planner.assumptions, target: planner.target, item: { rows: planner.item.rows, rarity: planner.item.rarity, itemType: planner.item.itemType } };
    expect(inputsKey(reordered)).toBe(inputsKey(planner));
    expect(inputsKey({ ...planner, target: target('Movement Speed') })).not.toBe(inputsKey(planner));
    // A flow for equal content shows its result for a fresh copy of the inputs.
    expect(flowStatus(firstFlow(c), copy).kind).toBe('ready');
  });

  /** Case 1 solved again under a new run of the same inputs, so case 1's first flow is stale for it. */
  function rerun(): PlanFlowState {
    return planFlowReducer(firstFlow(c), { type: 'edited', inputs: planner });
  }

  it('clears a shown result on an edit and names a new solve, showing nothing until it answers', () => {
    const flow = planFlowReducer(firstFlow(c), { type: 'dependenceChecked', ticket: firstFlow(c).ticket, dependsOn: [] });
    expect(flow.shown).not.toBeNull();
    expect(flowStatus(flow, planner).kind).toBe('ready');
    const other = { ...planner, target: target('Movement Speed', 'Armor') };
    const edited = planFlowReducer(flow, { type: 'edited', inputs: other });
    expect(edited.shown).toBeNull();
    expect(edited.main).toBe('running');
    expect(edited.dependence).toBe('pending');
    expect(edited.dependenceRequest).toBeNull();
    expect(edited.ticket).toEqual({ key: inputsKey(other), run: flow.ticket.run + 1 });
    expect(edited.solveRequest).not.toBeNull();
    expect(edited.solveRequest).not.toBe(flow.solveRequest);
    expect(edited.solveRequest?.ticket).toEqual(edited.ticket);
    expect(edited.solveRequest?.inputs).toEqual(inputsOf(other));
    expect(edited.solveRequest?.options).toEqual({ checkDependence: false });
    expect(flowStatus(edited, other)).toEqual({ kind: 'solving', progress: null });
    // An edit back to equal inputs still solves afresh, under a new run.
    const back = planFlowReducer(flow, { type: 'edited', inputs: planner });
    expect(back.shown).toBeNull();
    expect(back.ticket).toEqual({ key: flow.ticket.key, run: flow.ticket.run + 1 });
    expect(flowStatus(back, planner)).toEqual({ kind: 'solving', progress: null });
  });

  it('shows a solved result as it is, and asks for a dependence check of its verdict and shape', () => {
    const flow = initialFlow(planner);
    expect(flow.solveRequest?.inputs).toEqual(inputsOf(planner));
    expect(flow.solveRequest?.options).toEqual({ checkDependence: false });
    const result = run(flow.solveRequest);
    expect(result.dependenceChecked).toBe(false);
    const solved = planFlowReducer(flow, { type: 'solved', ticket: flow.ticket, result });
    expect(solved.shown).toEqual({ result });
    expect(solved.shown?.result).toBe(result);
    expect(solved.main).toBe('done');
    expect(solved.dependence).toBe('pending');
    expect(solved.dependenceRequest?.ticket).toEqual(flow.ticket);
    expect(solved.dependenceRequest?.inputs).toEqual(inputsOf(planner));
    expect(solved.dependenceRequest?.main).toEqual({ verdict: result.verdict, shape: result.shape });
    expect(readyOf(solved, planner).result).toBe(result);
  });

  it('ignores stale answers', () => {
    const flow = rerun();
    const stale = firstFlow(c).ticket;
    const result = firstFlow(c).shown?.result;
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

  it('names one solve and one dependence check per edit, so the page runs each once', () => {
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
    expect(requestsOf(rerun())).toEqual({ solves: 1, checks: 1 });
  });

  it('shows an error, and recovers on the next edit', () => {
    const flow = initialFlow(planner);
    const failed = planFlowReducer(flow, { type: 'failed', ticket: flow.ticket, message: 'boom' });
    expect(flowStatus(failed, planner)).toEqual({ kind: 'error', message: 'boom' });
    expect(failed.dependenceRequest).toBeNull();
    const edited = planFlowReducer(failed, { type: 'edited', inputs: planner });
    expect(flowStatus(edited, planner)).toEqual({ kind: 'solving', progress: null });
  });

  it('sends an edit only when the page’s inputs are not the flow’s', () => {
    const flow = firstFlow(c);
    expect(editEvent(flow, planner)).toBeNull();
    expect(editEvent(flow, { ...planner })).toBeNull();
    const other = { ...planner, target: target('Movement Speed') };
    expect(editEvent(flow, other)).toEqual({ type: 'edited', inputs: other });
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
      // An edit over a pending check runs the new solve, not the old check.
      const edited = planFlowReducer(pending, { type: 'edited', inputs: { ...planner, target: target('Movement Speed', 'Armor') } });
      expect(runningRequest(edited)).toBe(edited.solveRequest);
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
      expect(ready).toEqual({ kind: 'ready', result: firstFlow(c).shown?.result, dependencePending: true, dependenceCancelled: false, dependenceProgress: null });
      const dependence = readyOf(planFlowReducer(firstFlow(c), progressOf(firstFlow(c), 'dependence', dependenceProgress())), planner);
      expect(dependence.dependenceProgress).toEqual(dependenceProgress());
      const checked = planFlowReducer(firstFlow(c), { type: 'dependenceChecked', ticket: firstFlow(c).ticket, dependsOn: [] });
      expect(readyOf(checked, planner)).toMatchObject({ dependencePending: false, dependenceCancelled: false, dependenceProgress: null });
      expect(flowStatus(planFlowReducer(solving, { type: 'failed', ticket: solving.ticket, message: 'boom' }), planner)).toEqual({ kind: 'error', message: 'boom' });
      expect(flowStatus(initialFlow({ ...planner, target: target() }), { ...planner, target: target() })).toEqual({ kind: 'noTarget' });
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
    const render = (status: ReturnType<typeof readyOf>) => renderToStaticMarkup(createElement(PlanPanel, { index: gameIndex, status, ...idle }));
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
});

describe('the plan panel of a ready status', () => {
  it('prints the route as a list under its heading, with nothing to report', () => {
    const planner = plannerOf(CASES.boots);
    const status = readyOf(firstFlow(CASES.boots), planner);
    expect(status.result.strategy).not.toBeNull();
    const html = renderToStaticMarkup(createElement(PlanPanel, { index: gameIndex, status, ...idle }));
    expect(html).toContain(STRINGS.list.heading);
    expect(html).not.toContain('Что получилось');
  });
});
