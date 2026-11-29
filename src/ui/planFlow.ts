// The page's planning flow: a pure state machine over the planner's inputs,
// the result it shows, and the requests the page must run for it. React
// only executes the requests it names and feeds the answers back.
//
// - An edit shows nothing until the solve for the new inputs answers.
// - A reported outcome the old safe plan anticipated shows the followed step
//   at once (`followPlan`), marked as being confirmed, and the confirming
//   solve passes the plan's origin (`SolveOptions.planOrigin`), so it agrees
//   with the followed step. An outcome off the plan is handled like an edit.
// - The main solve runs without the dependence check; the check is its own
//   request, started once the main result is in, and until it answers the
//   page says it is checking instead of showing the dependence badge.
// - Every answer carries the ticket of the inputs it was asked for: the
//   content key of the inputs and the run (one per edit or report). An
//   answer for another ticket is stale and ignored. The run tells apart two
//   reports that leave the inputs unchanged (a "not offered" on a row that
//   already holds the Occultist slot).

import type { GameIndex } from '../data/gameData.ts';
import type { AssumptionId, ItemState } from '../rules/types.ts';
import { followPlan } from '../solver/follow.ts';
import type { DependenceMain, SolveRequestOptions } from '../solver/protocol.ts';
import { sameNextAction } from '../solver/solve.ts';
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

/** Which inputs, and which edit or report of them, an answer belongs to. */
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
  options: Pick<SolveRequestOptions, 'planOrigin'>;
}

export type ShownSource = 'solve' | 'followed';

export interface PlanFlowState {
  ticket: FlowTicket;
  inputs: PlanInputs;
  /** The result on the page, and where it came from; null while the first solve runs. */
  shown: { result: SolveResult; source: ShownSource } | null;
  /** The origin of the plan being followed; null after an edit. */
  origin: ItemState | null;
  /** The main solve; `done` too when there is nothing to solve (no target). */
  main: 'running' | 'done' | 'error';
  /** The main solve's error, as the page shows it. */
  error: string | null;
  dependence: 'pending' | 'done' | 'notNeeded';
  /** The confirming solve changed the verdict or the next step of the followed result. */
  changed: boolean;
  /** The solve to run for this ticket; null when there is no target. */
  solveRequest: FlowSolveRequest | null;
  /** The dependence check to run; null until the main result is in, and when none is needed. */
  dependenceRequest: FlowDependenceRequest | null;
}

export type PlanFlowEvent =
  | { type: 'edited'; inputs: PlanInputs }
  | { type: 'outcomeReported'; inputs: PlanInputs; followed: SolveResult | null }
  | { type: 'solved'; ticket: FlowTicket; result: SolveResult }
  | { type: 'dependenceChecked'; ticket: FlowTicket; dependsOn: readonly AssumptionId[] }
  | { type: 'failed'; ticket: FlowTicket; message: string };

function started(prev: PlanFlowState | null, inputs: PlanInputs, origin: ItemState | null, shown: PlanFlowState['shown']): PlanFlowState {
  const ticket = { key: inputsKey(inputs), run: (prev?.ticket.run ?? 0) + 1 };
  const own = inputsOf(inputs);
  const hasTarget = own.target.affixes.length > 0;
  const options: SolveRequestOptions = origin === null ? { checkDependence: false } : { checkDependence: false, planOrigin: origin };
  return {
    ticket,
    inputs: own,
    shown: hasTarget ? shown : null,
    origin,
    main: hasTarget ? 'running' : 'done',
    error: null,
    dependence: 'pending',
    changed: false,
    solveRequest: hasTarget ? { ticket, inputs: own, options } : null,
    dependenceRequest: null,
  };
}

/** The flow for the inputs the page opens with. */
export function initialFlow(inputs: PlanInputs): PlanFlowState {
  return started(null, inputs, null, null);
}

function sameTicket(a: FlowTicket, b: FlowTicket): boolean {
  return a.key === b.key && a.run === b.run;
}

/** The result differs from the other in verdict or next action. */
export function differs(a: SolveResult, b: SolveResult): boolean {
  return a.verdict !== b.verdict || !sameNextAction(a.next?.action ?? null, b.next?.action ?? null);
}

export function planFlowReducer(state: PlanFlowState, event: PlanFlowEvent): PlanFlowState {
  switch (event.type) {
    case 'edited':
      return started(state, event.inputs, null, null);
    case 'outcomeReported': {
      const followed = event.followed;
      if (followed === null || followed.policy === null) return started(state, event.inputs, null, null);
      return started(state, event.inputs, followed.policy.origin, { result: followed, source: 'followed' });
    }
    case 'solved': {
      if (!sameTicket(event.ticket, state.ticket) || state.main !== 'running') return state;
      const { result } = event;
      const shown = state.shown;
      const changed = shown !== null && shown.source === 'followed' && differs(shown.result, result);
      const needed = !result.dependenceChecked;
      const options = state.origin === null ? {} : { planOrigin: state.origin };
      return {
        ...state,
        shown: { result, source: 'solve' },
        main: 'done',
        changed,
        dependence: needed ? 'pending' : 'notNeeded',
        dependenceRequest: needed ? { ticket: state.ticket, inputs: state.inputs, main: { verdict: result.verdict, next: result.next?.action ?? null }, options } : null,
      };
    }
    case 'dependenceChecked': {
      if (!sameTicket(event.ticket, state.ticket) || state.dependenceRequest === null || state.shown === null) return state;
      return {
        ...state,
        shown: { ...state.shown, result: { ...state.shown.result, dependsOn: event.dependsOn, dependenceChecked: true } },
        dependence: 'done',
        dependenceRequest: null,
      };
    }
    case 'failed':
      if (!sameTicket(event.ticket, state.ticket) || state.main === 'error') return state;
      return { ...state, shown: null, main: 'error', error: event.message, dependenceRequest: null };
  }
}

/**
 * The shown result followed from the inputs after a reported outcome; null
 * when the shown result does not belong to the current inputs, or when the
 * plan cannot be followed (the page then solves normally).
 */
export function followShown(state: PlanFlowState, current: PlanInputs, after: PlanInputs, index?: GameIndex): SolveResult | null {
  const shown = state.shown;
  if (shown === null || state.ticket.key !== inputsKey(current)) return null;
  const { target, assumptions } = state.inputs;
  // followPlan returns null when the plan cannot be followed; anything it
  // throws is a bug and propagates.
  return followPlan({ target, assumptions, result: shown.result }, after.item, after.inventory, index === undefined ? {} : { index });
}

/**
 * The event the page sends when its inputs change: an edit when they are not
 * the flow's inputs, null when they are. A reported outcome sends its own
 * event (`outcomeEvent`) in the same update, so the flow is already for the
 * new inputs and the report is never taken for an edit.
 */
export function editEvent(state: PlanFlowState, inputs: PlanInputs): PlanFlowEvent | null {
  return state.ticket.key === inputsKey(inputs) ? null : { type: 'edited', inputs };
}

/**
 * The event for a reported outcome: `current` are the page's inputs when it
 * is reported, `after` the planner once the outcome is applied. The shown
 * plan is followed from `after` when it can be.
 */
export function outcomeEvent(state: PlanFlowState, current: PlanInputs, after: PlanInputs, index?: GameIndex): PlanFlowEvent {
  return { type: 'outcomeReported', inputs: inputsOf(after), followed: followShown(state, current, after, index) };
}

/** Where the page's planning stands. */
export type PlanStatus =
  | { kind: 'noTarget' }
  | { kind: 'solving' }
  | { kind: 'error'; message: string }
  | {
      kind: 'ready';
      result: SolveResult;
      /** A followed step whose confirming solve is still running. */
      confirming: boolean;
      /** The confirming solve changed the followed verdict or next step. */
      changed: boolean;
      /** The dependence check has not answered yet. */
      dependencePending: boolean;
    };

/**
 * The status the page shows for the current inputs: a result only when the
 * flow is for exactly these inputs (by content), so a result for older
 * inputs is never shown.
 */
export function flowStatus(state: PlanFlowState, current: PlanInputs): PlanStatus {
  if (current.target.affixes.length === 0) return { kind: 'noTarget' };
  if (state.ticket.key !== inputsKey(current)) return { kind: 'solving' };
  if (state.main === 'error') return { kind: 'error', message: state.error ?? '' };
  if (state.shown === null) return { kind: 'solving' };
  return {
    kind: 'ready',
    result: state.shown.result,
    confirming: state.shown.source === 'followed' && state.main === 'running',
    changed: state.changed,
    dependencePending: state.dependence === 'pending',
  };
}
