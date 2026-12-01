import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { item, target } from '../rules/testUtil.ts';
import type { ItemState } from '../rules/types.ts';
import { runRequest } from '../solver/protocol.ts';
import { CASES, type RegressionCase } from '../solver/regressionCases.ts';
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
import { STRINGS } from './strings.en.ts';

const A = DEFAULT_ASSUMPTIONS;
const noop = (): void => {};
/** The plan panel's controls with no request running. */
const idle = { elapsedMs: 0, onCancel: noop, onRetry: noop };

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
    const flow = firstFlow(c);
    expect(flow.shown).not.toBeNull();
    expect(flowStatus(flow, planner).kind).toBe('ready');
    const other = { ...planner, target: target('Movement Speed', 'Armor') };
    const edited = planFlowReducer(flow, { type: 'edited', inputs: other });
    expect(edited.shown).toBeNull();
    expect(edited.main).toBe('running');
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

  it('shows a solved result as it is and names no further request: the flow is done', () => {
    const flow = initialFlow(planner);
    expect(flow.solveRequest?.inputs).toEqual(inputsOf(planner));
    expect(flow.solveRequest?.options).toEqual({ checkDependence: false });
    const result = run(flow.solveRequest);
    expect(result.dependenceChecked).toBe(false);
    const solved = planFlowReducer(flow, { type: 'solved', ticket: flow.ticket, result });
    expect(solved.shown).toBe(result);
    expect(solved.main).toBe('done');
    expect(solved.progress).toBeNull();
    // Nothing runs and nothing new is named: the solve request is the answered
    // one (the same object, so the page does not run it again), and the state
    // holds no other request.
    expect(runningRequest(solved)).toBeNull();
    expect(solved.solveRequest).toBe(flow.solveRequest);
    expect(Object.keys(solved).sort()).toEqual(['error', 'inputs', 'main', 'progress', 'shown', 'solveRequest', 'ticket']);
    expect(flowStatus(solved, planner)).toEqual({ kind: 'ready', result });
    expect(readyOf(solved, planner).result).toBe(result);
  });

  it('is done after a result that depends on an unconfirmed rule too, with no check requested', () => {
    // Impossible on a valid item under the families rule.
    const family = plannerOf({ state: item('Axe', ['Strength']), target: target('Life On Hit', 'Life on Kill'), inventory: {} });
    const flow = initialFlow(family);
    const solved = solvedFlow(flow);
    expect(solved.shown?.verdict).toBe('impossible');
    expect(solved.shown?.dependenceChecked).toBe(false);
    expect(solved.main).toBe('done');
    expect(runningRequest(solved)).toBeNull();
    expect(solved.solveRequest).toBe(flow.solveRequest);
    expect(flowStatus(solved, family)).toEqual({ kind: 'ready', result: solved.shown });
  });

  it('ignores stale answers', () => {
    const flow = rerun();
    const stale = firstFlow(c).ticket;
    const result = firstFlow(c).shown;
    if (result === null) throw new Error('no result');
    const events: PlanFlowEvent[] = [
      { type: 'solved', ticket: stale, result },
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
    expect(planFlowReducer(solved, { type: 'failed', ticket: solved.ticket, message: 'boom' })).toBe(solved);
    const failed = planFlowReducer(initialFlow(planner), { type: 'failed', ticket: initialFlow(planner).ticket, message: 'boom' });
    expect(failed.main).toBe('error');
    expect(planFlowReducer(failed, { type: 'failed', ticket: failed.ticket, message: 'again' })).toBe(failed);
  });

  it('names one solve per edit, so the page runs it once', () => {
    // The page's effect runs a request again whenever the request object changes.
    const solvesOf = (start: PlanFlowState): number => new Set([start, solvedFlow(start)].map((f) => f.solveRequest).filter((r) => r !== null)).size;
    expect(solvesOf(initialFlow(planner))).toBe(1);
    expect(solvesOf(rerun())).toBe(1);
  });

  it('shows an error, and recovers on the next edit', () => {
    const flow = initialFlow(planner);
    const failed = planFlowReducer(flow, { type: 'failed', ticket: flow.ticket, message: 'boom' });
    expect(flowStatus(failed, planner)).toEqual({ kind: 'error', message: 'boom' });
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

  it('runs nothing without a target', () => {
    const empty = { ...planner, target: target() };
    const flow = initialFlow(empty);
    expect(flow.solveRequest).toBeNull();
    expect(flowStatus(flow, empty)).toEqual({ kind: 'noTarget' });
  });

  describe('progress, cancel and retry', () => {
    const snapshot = (pass: number | null = null): SolveProgress => ({ stage: 'safeSearch', states: 2048, pass, alternative: null });
    const progressOf = (state: PlanFlowState, p = snapshot()): PlanFlowEvent => ({ type: 'progress', ticket: state.ticket, progress: p });

    it('keeps the running solve’s progress for its ticket and shows it while solving', () => {
      const flow = initialFlow(planner);
      const p = snapshot(4);
      const reported = planFlowReducer(flow, progressOf(flow, p));
      expect(reported.progress).toEqual(p);
      expect(flowStatus(reported, planner)).toEqual({ kind: 'solving', progress: p });
      // The flow for other inputs shows no progress.
      expect(flowStatus(reported, { ...planner, target: target('Movement Speed') })).toEqual({ kind: 'solving', progress: null });
      // The answer clears it.
      expect(solvedFlow(reported).progress).toBeNull();
      expect(planFlowReducer(reported, { type: 'failed', ticket: reported.ticket, message: 'boom' }).progress).toBeNull();
    });

    it('ignores progress for a stale ticket, after the answer, and after cancel', () => {
      const flow = initialFlow(planner);
      const stale: PlanFlowEvent[] = [
        { type: 'progress', ticket: { ...flow.ticket, run: flow.ticket.run - 1 }, progress: snapshot() },
        { type: 'progress', ticket: { ...flow.ticket, key: 'other' }, progress: snapshot() },
      ];
      for (const e of stale) expect(planFlowReducer(flow, e)).toBe(flow);
      const cancelled = planFlowReducer(flow, { type: 'cancel' });
      expect(planFlowReducer(cancelled, progressOf(flow))).toBe(cancelled);
      // The solve's progress after it answered: nothing runs any more.
      const solved = firstFlow(c);
      expect(planFlowReducer(solved, progressOf(solved))).toBe(solved);
    });

    it('cancels the running solve: nothing shown, nothing to run, answers to it ignored', () => {
      const flow = planFlowReducer(initialFlow(planner), progressOf(initialFlow(planner)));
      const cancelled = planFlowReducer(flow, { type: 'cancel' });
      expect(cancelled.main).toBe('cancelled');
      expect(cancelled.shown).toBeNull();
      expect(cancelled.solveRequest).toBeNull();
      expect(cancelled.progress).toBeNull();
      expect(flowStatus(cancelled, planner)).toEqual({ kind: 'cancelled' });
      const result = firstFlow(c).shown;
      if (result === null) throw new Error('no result');
      expect(planFlowReducer(cancelled, { type: 'solved', ticket: flow.ticket, result })).toBe(cancelled);
      expect(planFlowReducer(cancelled, { type: 'failed', ticket: flow.ticket, message: 'boom' })).toBe(cancelled);
      // A second cancel is a no-op.
      expect(planFlowReducer(cancelled, { type: 'cancel' })).toBe(cancelled);
    });

    it('does nothing on cancel when nothing runs', () => {
      // A shown result has nothing running behind it: the plan stays.
      expect(planFlowReducer(firstFlow(c), { type: 'cancel' })).toBe(firstFlow(c));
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
      expect(planFlowReducer(retried, progressOf(flow))).toBe(retried);
      expect(planFlowReducer(retried, { type: 'solved', ticket: retried.ticket, result }).shown).toBe(result);
      // Retry is a no-op unless the solve was cancelled.
      expect(planFlowReducer(flow, { type: 'retry' })).toBe(flow);
      expect(planFlowReducer(firstFlow(c), { type: 'retry' })).toBe(firstFlow(c));
    });

    it('plans afresh on an edit after a cancel', () => {
      const cancelled = planFlowReducer(initialFlow(planner), { type: 'cancel' });
      const other = { ...planner, target: target('Movement Speed', 'Armor') };
      const edited = planFlowReducer(cancelled, editEvent(cancelled, other) ?? { type: 'edited', inputs: other });
      expect(edited.main).toBe('running');
      expect(edited.solveRequest?.inputs).toEqual(inputsOf(other));
      expect(flowStatus(edited, other)).toEqual({ kind: 'solving', progress: null });
    });

    it('names the running request, a new object for each request so the elapsed time restarts', () => {
      const solving = initialFlow(planner);
      expect(runningRequest(solving)).toBe(solving.solveRequest);
      // Nothing runs once solved, cancelled or failed, or without a target.
      const solved = firstFlow(c);
      expect(runningRequest(solved)).toBeNull();
      const cancelled = planFlowReducer(solving, { type: 'cancel' });
      expect(runningRequest(cancelled)).toBeNull();
      expect(runningRequest(planFlowReducer(solving, { type: 'failed', ticket: solving.ticket, message: 'boom' }))).toBeNull();
      expect(runningRequest(initialFlow({ ...planner, target: target() }))).toBeNull();
      // An edit over a shown result runs the new solve.
      const edited = planFlowReducer(solved, { type: 'edited', inputs: { ...planner, target: target('Movement Speed', 'Armor') } });
      expect(runningRequest(edited)).toBe(edited.solveRequest);
      // A retry runs a new request object.
      const retried = planFlowReducer(cancelled, { type: 'retry' });
      expect(runningRequest(retried)).toBe(retried.solveRequest);
      expect(runningRequest(retried)).not.toBe(solving.solveRequest);
    });

    it('maps every state to its status', () => {
      const solving = initialFlow(planner);
      expect(flowStatus(solving, planner)).toEqual({ kind: 'solving', progress: null });
      expect(flowStatus(planFlowReducer(solving, { type: 'cancel' }), planner)).toEqual({ kind: 'cancelled' });
      expect(readyOf(firstFlow(c), planner)).toEqual({ kind: 'ready', result: firstFlow(c).shown });
      expect(flowStatus(planFlowReducer(solving, { type: 'failed', ticket: solving.ticket, message: 'boom' }), planner)).toEqual({ kind: 'error', message: 'boom' });
      expect(flowStatus(initialFlow({ ...planner, target: target() }), { ...planner, target: target() })).toEqual({ kind: 'noTarget' });
    });
  });
});

describe('the plan panel of a ready status', () => {
  it('prints the route as a list under its heading, with nothing to report', () => {
    const planner = plannerOf(CASES.boots);
    const status = readyOf(firstFlow(CASES.boots), planner);
    expect(status.result.recipe).not.toBeNull();
    const html = renderToStaticMarkup(createElement(PlanPanel, { index: gameIndex, status, ...idle }));
    expect(html).toContain(STRINGS.recipe.heading);
    expect(html).toContain('<ol class="recipe-list">');
    expect(html).not.toMatch(/what happened|what did you get/i);
  });
});
