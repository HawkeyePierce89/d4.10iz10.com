// The page's planning flow: a pure state machine over the planner's inputs,
// the result it shows, and the requests the page must run for it. React
// only executes the requests it names and feeds the answers back.
//
// - An edit shows nothing until the solve for the new inputs answers. The
//   page prints the whole route as a list, so nothing is reported or
//   followed step by step: the player edits the current item and the plan is
//   solved afresh.
// - The solve is the only request. It runs without the dependence check, and
//   the page never requests that check: it does not show which unconfirmed
//   rule a result depends on.
// - Every answer carries the ticket of the inputs it was asked for: the
//   content key of the inputs and the run (one per edit or retry). An answer
//   for another ticket is stale and ignored.
// - The running solve reports progress as events with its ticket; they are
//   kept only while it runs. Cancel stops it: a cancelled solve shows nothing
//   until a retry or an edit.

import type { SolveProgress } from '../solver/progress.ts';
import type { SolveRequestOptions } from '../solver/protocol.ts';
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

export interface PlanFlowState {
  ticket: FlowTicket;
  inputs: PlanInputs;
  /** The result on the page; null while its solve runs. */
  shown: SolveResult | null;
  /** The solve; `done` too when there is nothing to solve (no target); `cancelled` until a retry or an edit. */
  main: 'running' | 'done' | 'error' | 'cancelled';
  /** The solve's error, as the page shows it. */
  error: string | null;
  /** The solve to run for this ticket; null when there is no target and once it was cancelled. */
  solveRequest: FlowSolveRequest | null;
  /** The running solve's latest progress; null when none has arrived or nothing runs. */
  progress: SolveProgress | null;
}

export type PlanFlowEvent =
  | { type: 'edited'; inputs: PlanInputs }
  | { type: 'solved'; ticket: FlowTicket; result: SolveResult }
  | { type: 'failed'; ticket: FlowTicket; message: string }
  | { type: 'progress'; ticket: FlowTicket; progress: SolveProgress }
  | { type: 'cancel' }
  | { type: 'retry' };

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
    solveRequest: hasTarget ? { ticket, inputs: own, options } : null,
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

/**
 * The request running now: the solve, or null when none runs. The page keys
 * its elapsed timer on this object, so each new request (a retry included)
 * starts from 0.
 */
export function runningRequest(state: PlanFlowState): FlowSolveRequest | null {
  return state.main === 'running' ? state.solveRequest : null;
}

export function planFlowReducer(state: PlanFlowState, event: PlanFlowEvent): PlanFlowState {
  switch (event.type) {
    case 'edited':
      return started(state, event.inputs);
    case 'solved':
      // The flow is done with the answer: no further request is named.
      if (!sameTicket(event.ticket, state.ticket) || state.main !== 'running') return state;
      return { ...state, shown: event.result, main: 'done', progress: null };
    case 'failed':
      // Only a running solve can fail; an answer to a cancelled or finished one is stale.
      if (!sameTicket(event.ticket, state.ticket) || state.main !== 'running') return state;
      return { ...state, shown: null, main: 'error', error: event.message, progress: null };
    case 'progress':
      if (!sameTicket(event.ticket, state.ticket) || state.main !== 'running') return state;
      return { ...state, progress: event.progress };
    case 'cancel':
      if (state.main !== 'running') return state;
      return { ...state, shown: null, main: 'cancelled', solveRequest: null, progress: null };
    case 'retry':
      if (state.main !== 'cancelled') return state;
      return started(state, state.inputs);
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
      /** The solve's latest progress; null before the first report and when the flow is for other inputs. */
      progress: SolveProgress | null;
    }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; result: SolveResult };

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
  if (state.shown === null) return { kind: 'solving', progress: state.progress };
  return { kind: 'ready', result: state.shown };
}
