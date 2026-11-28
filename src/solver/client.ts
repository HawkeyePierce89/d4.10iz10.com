// The async interface the page plans through. In the browser `solve` runs in
// a module Web Worker, because a large item takes seconds to plan (measured
// in perf.test.ts). Where no Worker exists (Node, tests), or when the worker
// fails to load, it runs on the calling thread behind the same interface.
//
// A request can be cancelled with an AbortSignal. A cancelled request the
// worker is still busy with is stopped by replacing the worker, so stale
// plans never queue up behind the one the page is waiting for. A worker that
// loaded and then failed (out of memory, say) rejects what it was running and
// is replaced; only a worker that never loaded sends plans to the thread.

import type { Assumptions, ItemState, PrismInventory, Target } from '../rules/types.ts';
import { toError, type SolveRequest, type SolveRequestOptions, type WorkerMessage } from './protocol.ts';
import { solve } from './solve.ts';
import type { SolveResult } from './types.ts';

/** The page's end of a worker, reduced to what the client needs. */
export interface WorkerPort {
  post(request: SolveRequest): void;
  /** Register the handlers; `onError` reports a worker that failed as a whole. */
  listen(onMessage: (message: WorkerMessage) => void, onError: (error: Error) => void): void;
  terminate(): void;
}

export interface SolverClient {
  solve(state: ItemState, target: Target, assumptions: Assumptions, inventory: PrismInventory, options?: SolveRequestOptions, signal?: AbortSignal): Promise<SolveResult>;
  dispose(): void;
}

/** The solver worker, or null where Web Workers do not exist. */
export function defaultWorkerPort(): WorkerPort | null {
  if (typeof Worker === 'undefined') return null;
  const worker = new Worker(new URL('./solve.worker.ts', import.meta.url), { type: 'module' });
  return {
    post: (request) => worker.postMessage(request),
    listen: (onMessage, onError) => {
      worker.onmessage = (event: MessageEvent<WorkerMessage>) => onMessage(event.data);
      worker.onerror = (event) => {
        event.preventDefault();
        onError(new Error(event.message || 'the solver worker failed'));
      };
    },
    terminate: () => worker.terminate(),
  };
}

/** The rejection of a request cancelled through its AbortSignal. */
export function abortError(): Error {
  const e = new Error('the plan was cancelled');
  e.name = 'AbortError';
  return e;
}

interface Pending {
  resolve: (result: SolveResult) => void;
  reject: (error: Error) => void;
  request: SolveRequest;
}

export function createSolverClient(makePort: () => WorkerPort | null = defaultWorkerPort): SolverClient {
  let port: WorkerPort | null = null;
  /** The current worker has sent a message, so it loaded. */
  let loaded = false;
  /** No worker can be used: plan on the calling thread. */
  let onThreadOnly = false;
  let nextId = 1;
  const pending = new Map<number, Pending>();

  const onThread = (r: SolveRequest): Promise<SolveResult> =>
    Promise.resolve().then(() => solve(r.state, r.target, r.assumptions, r.inventory, r.options));

  const settle = (id: number, outcome: { result: SolveResult } | { error: Error }): void => {
    const p = pending.get(id);
    if (p === undefined) return;
    pending.delete(id);
    if ('result' in outcome) p.resolve(outcome.result);
    else p.reject(outcome.error);
  };

  /** A fresh worker; the requests still pending are posted to it again. */
  const open = (): void => {
    let current: WorkerPort | null;
    try {
      current = makePort();
    } catch {
      // The worker could not even be created (a SecurityError, say): plan on the thread.
      current = null;
    }
    port = current;
    loaded = false;
    if (current === null) {
      onThreadOnly = true;
      // Requests still waiting on a replaced worker (see cancel) move to the thread.
      const waiting = [...pending.values()];
      pending.clear();
      for (const p of waiting) onThread(p.request).then(p.resolve, p.reject);
      return;
    }
    current.listen(
      (message) => {
        if (port !== current) return;
        loaded = true;
        if ('ready' in message) return;
        if (message.ok) settle(message.id, { result: message.result });
        else settle(message.id, { error: toError(message.error) });
      },
      (error) => {
        if (port !== current) return;
        current.terminate();
        port = null;
        const waiting = [...pending.values()];
        pending.clear();
        if (!loaded) {
          // The worker never loaded: plan on the calling thread from now on.
          onThreadOnly = true;
          for (const p of waiting) onThread(p.request).then(p.resolve, p.reject);
          return;
        }
        // It loaded and then failed while planning: the plans it held fail too.
        for (const p of waiting) p.reject(error);
      },
    );
    for (const p of pending.values()) current.post(p.request);
  };

  const cancel = (id: number): void => {
    if (!pending.has(id)) return;
    settle(id, { error: abortError() });
    // The worker may be busy with it: replace the worker instead of waiting.
    port?.terminate();
    port = null;
    open();
  };

  return {
    solve(state, target, assumptions, inventory, options = {}, signal) {
      if (signal?.aborted === true) return Promise.reject(abortError());
      const request: SolveRequest = { id: nextId++, state, target, assumptions, inventory, options };
      if (onThreadOnly) return onThread(request);
      if (port === null) open();
      if (port === null) return onThread(request);
      const active = port;
      return new Promise<SolveResult>((resolve, reject) => {
        pending.set(request.id, { resolve, reject, request });
        signal?.addEventListener('abort', () => cancel(request.id), { once: true });
        active.post(request);
      });
    },
    dispose() {
      port?.terminate();
      port = null;
      onThreadOnly = true;
      for (const p of pending.values()) p.reject(new Error('the solver was disposed'));
      pending.clear();
    },
  };
}
