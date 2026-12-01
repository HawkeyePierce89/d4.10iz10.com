// The message protocol between the page and the solver Web Worker. Requests
// and responses are plain data, so they survive structured cloning.
//
// Two kinds of request: `solve` plans from the item (the main result), and
// `dependence` runs the dependence check against a main result the page
// already has, so the page can show that result first. Every response
// carries `elapsedMs`, the compute time measured where the request ran.
// While a request runs, the worker may also post progress messages for it:
// plain `{ id, progress }` snapshots, the first at once and then at most one
// every `PROGRESS_INTERVAL_MS`.

import type { AssumptionId, Assumptions, ItemState, PrismInventory, Target } from '../rules/types.ts';
import { ExplorationCapError } from './explore.ts';
import { RecipeSearchCapError } from './recipeSearch.ts';
import { throttleSink, type ProgressSink, type SolveProgress } from './progress.ts';
import { checkDependence, solve, type DependenceMain } from './solve.ts';
import type { SolveResult } from './types.ts';

/** Options a request may carry; the game data is always the committed file. */
export interface SolveRequestOptions {
  cap?: number;
  /** Solve requests only: run the dependence check inside the solve (default true). */
  checkDependence?: boolean;
}

interface RequestInputs {
  id: number;
  state: ItemState;
  target: Target;
  assumptions: Assumptions;
  inventory: PrismInventory;
  options: SolveRequestOptions;
}

/** The main result a dependence request compares against, as plain data. */
export type { DependenceMain };

export type SolveRequest = RequestInputs & ({ kind: 'solve' } | { kind: 'dependence'; main: DependenceMain });

export type RequestKind = SolveRequest['kind'];

/** An error as it crosses the worker boundary. */
export interface SolveError {
  name: string;
  message: string;
  /** The cap, for an `ExplorationCapError` (states) or a `RecipeSearchCapError` (beliefs). */
  cap?: number;
}

export type SolveResponse =
  | { id: number; ok: true; kind: 'solve'; result: SolveResult; elapsedMs: number }
  | { id: number; ok: true; kind: 'dependence'; dependsOn: AssumptionId[]; elapsedMs: number }
  | { id: number; ok: false; error: SolveError; elapsedMs: number };

/** A progress report of the request `id` while it runs; plain data. */
export interface ProgressMessage {
  id: number;
  progress: SolveProgress;
}

/** What the worker sends: `ready` once it has loaded, then per request its progress reports and one response. */
export type WorkerMessage = SolveResponse | ProgressMessage | { ready: true };

/** The solver functions a request runs; replaceable in tests. */
export interface SolverFns {
  solve: typeof solve;
  checkDependence: typeof checkDependence;
}

const DEFAULT_FNS: SolverFns = { solve, checkDependence };

/** Milliseconds from an arbitrary origin; `performance.now` where it exists. */
export type Clock = () => number;

export const defaultClock: Clock = () => (typeof performance === 'undefined' ? Date.now() : performance.now());

function errorOf(e: unknown): SolveError {
  if (e instanceof ExplorationCapError || e instanceof RecipeSearchCapError) return { name: e.name, message: e.message, cap: e.cap };
  if (e instanceof Error) return { name: e.name, message: e.message };
  return { name: 'Error', message: String(e) };
}

/** What a request computes. */
export type RequestValue = { kind: 'solve'; result: SolveResult } | { kind: 'dependence'; dependsOn: AssumptionId[] };

/**
 * Run one request on the calling thread; errors propagate. `progress`, when
 * given, receives the solver's progress reports as they come (unthrottled).
 */
export function runRequest(request: SolveRequest, fns: Partial<SolverFns> = {}, progress?: ProgressSink): RequestValue {
  const { solve: solveFn, checkDependence: checkFn } = { ...DEFAULT_FNS, ...fns };
  const { state, target, assumptions, inventory, options } = request;
  const sink = progress === undefined ? {} : { progress };
  if (request.kind === 'dependence') {
    const main = request.main;
    const { checkDependence: _check, ...rest } = options;
    return { kind: 'dependence', dependsOn: checkFn(state, target, assumptions, inventory, main, { ...rest, ...sink }) };
  }
  return { kind: 'solve', result: solveFn(state, target, assumptions, inventory, { ...options, ...sink }) };
}

/**
 * Run one request; errors become an error response instead of escaping.
 * With `onProgress`, the request's progress reports are passed on as
 * progress messages tagged with its id, throttled on `clock`: the first at
 * once, then at most one every `PROGRESS_INTERVAL_MS`.
 */
export function handleSolveRequest(
  request: SolveRequest,
  fns: Partial<SolverFns> = {},
  clock: Clock = defaultClock,
  onProgress?: (message: ProgressMessage) => void,
): SolveResponse {
  const started = clock();
  const progress = onProgress === undefined ? undefined : throttleSink((p) => onProgress({ id: request.id, progress: p }), clock);
  try {
    const value = runRequest(request, fns, progress);
    return { id: request.id, ok: true, ...value, elapsedMs: clock() - started };
  } catch (e) {
    return { id: request.id, ok: false, error: errorOf(e), elapsedMs: clock() - started };
  }
}

/** The error a response describes, rebuilt on the page side. */
export function toError(error: SolveError): Error {
  if (error.name === 'ExplorationCapError' && error.cap !== undefined) return new ExplorationCapError(error.cap);
  if (error.name === 'RecipeSearchCapError' && error.cap !== undefined) return new RecipeSearchCapError(error.cap);
  const e = new Error(error.message);
  e.name = error.name;
  return e;
}
