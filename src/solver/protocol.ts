// The message protocol between the page and the solver Web Worker. Requests
// and responses are plain data, so they survive structured cloning.

import type { Assumptions, ItemState, PrismInventory, Target } from '../rules/types.ts';
import { ExplorationCapError } from './explore.ts';
import { solve } from './solve.ts';
import type { SolveResult } from './types.ts';

/** Options a request may carry; the game data is always the committed file. */
export interface SolveRequestOptions {
  cap?: number;
  checkDependence?: boolean;
}

export interface SolveRequest {
  id: number;
  state: ItemState;
  target: Target;
  assumptions: Assumptions;
  inventory: PrismInventory;
  options: SolveRequestOptions;
}

/** An error as it crosses the worker boundary. */
export interface SolveError {
  name: string;
  message: string;
  /** The state cap, for an `ExplorationCapError`. */
  cap?: number;
}

export type SolveResponse = { id: number; ok: true; result: SolveResult } | { id: number; ok: false; error: SolveError };

/** What the worker sends: `ready` once it has loaded, then one response per request. */
export type WorkerMessage = SolveResponse | { ready: true };

export type SolveFn = typeof solve;

/** Run one request; errors become an error response instead of escaping. */
export function handleSolveRequest(request: SolveRequest, solveFn: SolveFn = solve): SolveResponse {
  try {
    const { state, target, assumptions, inventory, options } = request;
    return { id: request.id, ok: true, result: solveFn(state, target, assumptions, inventory, options) };
  } catch (e) {
    const error: SolveError =
      e instanceof ExplorationCapError
        ? { name: e.name, message: e.message, cap: e.cap }
        : e instanceof Error
          ? { name: e.name, message: e.message }
          : { name: 'Error', message: String(e) };
    return { id: request.id, ok: false, error };
  }
}

/** The error a response describes, rebuilt on the page side. */
export function toError(error: SolveError): Error {
  if (error.name === 'ExplorationCapError' && error.cap !== undefined) return new ExplorationCapError(error.cap);
  const e = new Error(error.message);
  e.name = error.name;
  return e;
}
