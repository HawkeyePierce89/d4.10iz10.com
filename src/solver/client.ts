// The async interface the page plans through. In the browser `solve` runs in
// a module Web Worker, because a large item takes seconds to plan (measured
// in perf.test.ts). Where no Worker exists (Node, tests), or after the
// worker fails to load, it runs on the calling thread behind the same
// interface.

import type { Assumptions, ItemState, PrismInventory, Target } from '../rules/types.ts';
import { toError, type SolveRequest, type SolveRequestOptions, type SolveResponse } from './protocol.ts';
import { solve } from './solve.ts';
import type { SolveResult } from './types.ts';

/** The page's end of a worker, reduced to what the client needs. */
export interface WorkerPort {
  post(request: SolveRequest): void;
  /** Register the handlers; `onError` reports a worker that failed as a whole. */
  listen(onMessage: (response: SolveResponse) => void, onError: (error: Error) => void): void;
  terminate(): void;
}

export interface SolverClient {
  solve(state: ItemState, target: Target, assumptions: Assumptions, inventory: PrismInventory, options?: SolveRequestOptions): Promise<SolveResult>;
  /** Plans run in a worker (false: on the calling thread). */
  readonly inWorker: boolean;
  dispose(): void;
}

/** The solver worker, or null where Web Workers do not exist. */
export function defaultWorkerPort(): WorkerPort | null {
  if (typeof Worker === 'undefined') return null;
  const worker = new Worker(new URL('./solve.worker.ts', import.meta.url), { type: 'module' });
  return {
    post: (request) => worker.postMessage(request),
    listen: (onMessage, onError) => {
      worker.onmessage = (event: MessageEvent<SolveResponse>) => onMessage(event.data);
      worker.onerror = (event) => {
        event.preventDefault();
        onError(new Error(event.message || 'the solver worker failed'));
      };
    },
    terminate: () => worker.terminate(),
  };
}

interface Pending {
  resolve: (result: SolveResult) => void;
  reject: (error: Error) => void;
  request: SolveRequest;
}

export function createSolverClient(makePort: () => WorkerPort | null = defaultWorkerPort): SolverClient {
  let port = makePort();
  let nextId = 1;
  const pending = new Map<number, Pending>();

  const onThread = (r: SolveRequest): Promise<SolveResult> =>
    Promise.resolve().then(() => solve(r.state, r.target, r.assumptions, r.inventory, r.options));

  port?.listen(
    (response) => {
      const p = pending.get(response.id);
      if (p === undefined) return;
      pending.delete(response.id);
      if (response.ok) p.resolve(response.result);
      else p.reject(toError(response.error));
    },
    () => {
      // The worker is unusable (it failed to load, say): plan on the calling thread from now on.
      port?.terminate();
      port = null;
      const waiting = [...pending.values()];
      pending.clear();
      for (const p of waiting) onThread(p.request).then(p.resolve, p.reject);
    },
  );

  return {
    solve(state, target, assumptions, inventory, options = {}) {
      const request: SolveRequest = { id: nextId++, state, target, assumptions, inventory, options };
      if (port === null) return onThread(request);
      const active = port;
      return new Promise<SolveResult>((resolve, reject) => {
        pending.set(request.id, { resolve, reject, request });
        active.post(request);
      });
    },
    get inWorker() {
      return port !== null;
    },
    dispose() {
      port?.terminate();
      port = null;
      for (const p of pending.values()) p.reject(new Error('the solver was disposed'));
      pending.clear();
    },
  };
}
