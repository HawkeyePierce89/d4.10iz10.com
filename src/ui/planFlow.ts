// The page's planning flow: a pure state machine over the planner's inputs,
// the result it shows, and the requests the page must run for it. React
// only executes the requests it names and feeds the answers back.
//
// - An edit shows nothing until the solve for the new inputs answers. The
//   page prints the whole route as a list, so nothing is reported or
//   followed step by step: the player edits the current item and the plan is
//   solved afresh.
// - The main solve runs without the dependence check; the check is its own
//   request, started once the main result is in, and until it answers the
//   page says it is checking instead of showing the dependence badge.
// - Every answer carries the ticket of the inputs it was asked for: the
//   content key of the inputs and the run (one per edit, retry or retried
//   dependence check). An answer for another ticket is stale and ignored.
// - The running request reports progress as events with its ticket; they are
//   kept only while that request runs. Cancel stops the running request: a
//   cancelled main solve shows nothing until a retry or an edit; a cancelled
//   dependence check keeps the plan, marked as not checked, until a retry of
//   the check or an edit.

import type { AssumptionId } from '../rules/types.ts';
import type { SolveProgress } from '../solver/progress.ts';
import type { DependenceMain, SolveRequestOptions } from '../solver/protocol.ts';
import type { SolveResult } from '../solver/types.ts';
import type { PlannerState } from './reducer.ts';

/** What a plan is solved for. */
export type PlanInputs = Pick<PlannerState, 'item' | 'target' | 'assumptions' | 'inventory'>;

export function inputsOf(state: PlanInputs): PlanInputs {
  const { item, target, assumptions, inventory } = state;
  return { item, target, assumptions, inventory };
}

/** JSON with object keys sorted, so equal content gives equal text whatever the key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
  );
}

/** The content key of the inputs: equal for equal content, not for the same object. */
export function inputsKey(inputs: PlanInputs): string {
  return canonical(inputsOf(inputs));
}

/** Which inputs, and which run of them, an answer belongs to. */
export interface FlowTicket {
  key: string;
  run: number;
}

/** A solve the page must run. */
export interface FlowSolveRequest {
  ticket: FlowTicket;
  inputs: PlanInputs;
  options: SolveRequestOptions;
}

/** A dependence check the page must run, against the main result it shows. */
export interface FlowDependenceRequest {
  ticket: FlowTicket;
  inputs: PlanInputs;
  main: DependenceMain;
}

/** Which request of the flow a progress report belongs to. */
export type FlowRequestKind = 'solve' | 'dependence';

/** The latest progress report of the running request. */
export interface FlowProgress {
  request: FlowRequestKind;
  value: SolveProgress;
}

export interface PlanFlowState {
  ticket: FlowTicket;
  inputs: PlanInputs;
  /** The result on the page; null while its solve runs. */
  shown: { result: SolveResult } | null;
  /** The main solve; `done` too when there is nothing to solve (no target); `cancelled` until a retry or an edit. */
  main: 'running' | 'done' | 'error' | 'cancelled';
  /** The main solve's error, as the page shows it. */
  error: string | null;
  /** The dependence check; `cancelled` keeps the shown result, not checked, until a retry or an edit. */
  dependence: 'pending' | 'done' | 'notNeeded' | 'cancelled';
  /** The solve to run for this ticket; null when there is no target. */
  solveRequest: FlowSolveRequest | null;
  /** The dependence check to run; null until the main result is in, and when none is needed. */
  dependenceRequest: FlowDependenceRequest | null;
  /** The running request's latest progress; null when none has arrived or nothing runs. */
  progress: FlowProgress | null;
}

export type PlanFlowEvent =
  | { type: 'edited'; inputs: PlanInputs }
  | { type: 'solved'; ticket: FlowTicket; result: SolveResult }
  | { type: 'dependenceChecked'; ticket: FlowTicket; dependsOn: readonly AssumptionId[] }
  | { type: 'failed'; ticket: FlowTicket; message: string }
  | { type: 'progress'; ticket: FlowTicket; request: FlowRequestKind; progress: SolveProgress }
  | { type: 'cancel' }
  | { type: 'retry' }
  | { type: 'retryDependence' };

function started(prev: PlanFlowState | null, inputs: PlanInputs): PlanFlowState {
  const ticket = { key: inputsKey(inputs), run: (prev?.ticket.run ?? 0) + 1 };
  const own = inputsOf(inputs);
  const hasTarget = own.target.affixes.length > 0;
  const options: SolveRequestOptions = { checkDependence: false };
  return {
    ticket,
    inputs: own,
    shown: null,
    main: hasTarget ? 'running' : 'done',
    error: null,
    dependence: 'pending',
    solveRequest: hasTarget ? { ticket, inputs: own, options } : null,
    dependenceRequest: null,
    progress: null,
  };
}

/** The flow for the inputs the page opens with. */
export function initialFlow(inputs: PlanInputs): PlanFlowState {
  return started(null, inputs);
}

function sameTicket(a: FlowTicket, b: FlowTicket): boolean {
  return a.key === b.key && a.run === b.run;
}

function dependenceRequestOf(ticket: FlowTicket, inputs: PlanInputs, result: SolveResult): FlowDependenceRequest {
  return { ticket, inputs, main: { verdict: result.verdict, shape: result.shape } };
}

/** The request reporting progress is the one running for the flow's ticket. */
function isRunning(state: PlanFlowState, request: FlowRequestKind): boolean {
  return request === 'solve' ? state.main === 'running' : state.dependence === 'pending' && state.dependenceRequest !== null;
}

/**
 * The request running now: the main solve, else the
 * dependence check; null when none runs. The page keys its elapsed timer on
 * this object, so each new request (a retry included) starts from 0.
 */
export function runningRequest(state: PlanFlowState): FlowSolveRequest | FlowDependenceRequest | null {
  if (isRunning(state, 'solve')) return state.solveRequest;
  if (isRunning(state, 'dependence')) return state.dependenceRequest;
  return null;
}

export function planFlowReducer(state: PlanFlowState, event: PlanFlowEvent): PlanFlowState {
  switch (event.type) {
    case 'edited':
      return started(state, event.inputs);
    case 'solved': {
      if (!sameTicket(event.ticket, state.ticket) || state.main !== 'running') return state;
      const { result } = event;
      const needed = !result.dependenceChecked;
      return {
        ...state,
        shown: { result },
        main: 'done',
        dependence: needed ? 'pending' : 'notNeeded',
        dependenceRequest: needed ? dependenceRequestOf(state.ticket, state.inputs, result) : null,
        progress: null,
      };
    }
    case 'dependenceChecked': {
      if (!sameTicket(event.ticket, state.ticket) || state.dependenceRequest === null || state.shown === null) return state;
      return {
        ...state,
        shown: { ...state.shown, result: { ...state.shown.result, dependsOn: event.dependsOn, dependenceChecked: true } },
        dependence: 'done',
        dependenceRequest: null,
        progress: null,
      };
    }
    case 'failed':
      // Only a running request can fail; an answer to a cancelled or finished one is stale.
      if (!sameTicket(event.ticket, state.ticket) || !(isRunning(state, 'solve') || isRunning(state, 'dependence'))) return state;
      return { ...state, shown: null, main: 'error', error: event.message, dependenceRequest: null, progress: null };
    case 'progress':
      if (!sameTicket(event.ticket, state.ticket) || !isRunning(state, event.request)) return state;
      return { ...state, progress: { request: event.request, value: event.progress } };
    case 'cancel':
      if (state.main === 'running') return { ...state, shown: null, main: 'cancelled', solveRequest: null, progress: null };
      if (isRunning(state, 'dependence')) return { ...state, dependence: 'cancelled', dependenceRequest: null, progress: null };
      return state;
    case 'retry':
      if (state.main !== 'cancelled') return state;
      return started(state, state.inputs);
    case 'retryDependence': {
      if (state.dependence !== 'cancelled' || state.shown === null) return state;
      // A new run of the same inputs, so an answer to the cancelled check is stale.
      const ticket = { key: state.ticket.key, run: state.ticket.run + 1 };
      return { ...state, ticket, dependence: 'pending', dependenceRequest: dependenceRequestOf(ticket, state.inputs, state.shown.result), progress: null };
    }
  }
}

/** The event the page sends when its inputs change: an edit when they are not the flow's inputs, null when they are. */
export function editEvent(state: PlanFlowState, inputs: PlanInputs): PlanFlowEvent | null {
  return state.ticket.key === inputsKey(inputs) ? null : { type: 'edited', inputs };
}

/** Where the page's planning stands. */
export type PlanStatus =
  | { kind: 'noTarget' }
  | {
      kind: 'solving';
      /** The main solve's latest progress; null before the first report and when the flow is for other inputs. */
      progress: SolveProgress | null;
    }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string }
  | {
      kind: 'ready';
      result: SolveResult;
      /** The dependence check has not answered yet. */
      dependencePending: boolean;
      /** The dependence check was cancelled: the result is not checked against the unconfirmed rules. */
      dependenceCancelled: boolean;
      /** The running dependence check's latest progress; null when none runs or none has arrived. */
      dependenceProgress: SolveProgress | null;
    };

/**
 * The status the page shows for the current inputs: a result only when the
 * flow is for exactly these inputs (by content), so a result for older
 * inputs is never shown.
 */
export function flowStatus(state: PlanFlowState, current: PlanInputs): PlanStatus {
  if (current.target.affixes.length === 0) return { kind: 'noTarget' };
  if (state.ticket.key !== inputsKey(current)) return { kind: 'solving', progress: null };
  if (state.main === 'error') return { kind: 'error', message: state.error ?? '' };
  if (state.main === 'cancelled') return { kind: 'cancelled' };
  const progress = state.progress;
  const solveProgress = progress?.request === 'solve' ? progress.value : null;
  if (state.shown === null) return { kind: 'solving', progress: solveProgress };
  return {
    kind: 'ready',
    result: state.shown.result,
    dependencePending: state.dependence === 'pending',
    dependenceCancelled: state.dependence === 'cancelled',
    dependenceProgress: progress?.request === 'dependence' ? progress.value : null,
  };
}
