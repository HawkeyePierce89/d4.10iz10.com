// The async interface the page plans through. In the browser `solve` runs in
// a module Web Worker, because a large item takes seconds to plan (measured
// in perf.test.ts). Where no Worker exists (Node, tests), or when the worker
// fails to load, it runs on the calling thread behind the same interface.
//
// Two requests: `solve` gives the main result, `dependence` runs the
// dependence check against a main result the page already shows. Each can
// be cancelled with its own AbortSignal. A cancelled request the worker is
// still busy with is stopped by replacing the worker, so stale plans never
// queue up behind the one the page is waiting for. A worker that loaded and
// then failed (out of memory, say) rejects what it was running and is
// replaced; only a worker that never loaded sends plans to the thread.
//
// Every settled request is logged (to `console.info` by default): its kind,
// the verdict, the time the page waited and the compute time.

import type { AssumptionId, Assumptions, ItemState, PrismInventory, Target } from '../rules/types.ts';
import {
  defaultClock,
  runRequest,
  toError,
  type Clock,
  type DependenceRequestMain,
  type RequestKind,
  type RequestValue,
  type SolveRequest,
  type SolveRequestOptions,
  type WorkerMessage,
} from './protocol.ts';
import type { SolveResult, VerdictKind } from './types.ts';

/** The page's end of a worker, reduced to what the client needs. */
export interface WorkerPort {
  post(request: SolveRequest): void;
  /** Register the handlers; `onError` reports a worker that failed as a whole. */
  listen(onMessage: (message: WorkerMessage) => void, onError: (error: Error) => void): void;
  terminate(): void;
}

export interface SolverClient {
  solve(state: ItemState, target: Target, assumptions: Assumptions, inventory: PrismInventory, options?: SolveRequestOptions, signal?: AbortSignal): Promise<SolveResult>;
  /** The possibility assumptions `main` (the main result for these inputs) depends on. */
  dependence(
    state: ItemState,
    target: Target,
    assumptions: Assumptions,
    inventory: PrismInventory,
    main: DependenceRequestMain,
    options?: Pick<SolveRequestOptions, 'cap' | 'planOrigin'>,
    signal?: AbortSignal,
  ): Promise<AssumptionId[]>;
  dispose(): void;
}

/** One settled request, as logged. */
export interface RequestLog {
  kind: RequestKind;
  /** The solve's verdict (null when it failed), or the verdict a dependence request checks. */
  verdict: VerdictKind | null;
  outcome: 'ok' | 'error' | 'aborted';
  /** The result of a dependence request that succeeded. */
  dependsOn?: readonly AssumptionId[];
  /** From the request to its settling, on the page. */
  pageMs: number;
  /** Compute time where the request ran; null when it never finished there. */
  computeMs: number | null;
  where: 'worker' | 'thread';
}

export interface SolverClientOptions {
  /** Receives one entry per settled request; `console.info` of `formatRequestLog` by default. */
  log?: (entry: RequestLog) => void;
  clock?: Clock;
}

const ms = (value: number): string => `${Math.round(value)} ms`;

/** A console line for a settled request. */
export function formatRequestLog(entry: RequestLog): string {
  const verdict = entry.verdict ?? 'no verdict';
  const result =
    entry.outcome !== 'ok' ? entry.outcome : entry.dependsOn === undefined ? 'ok' : `depends on ${entry.dependsOn.length === 0 ? 'nothing' : entry.dependsOn.join(', ')}`;
  const compute = entry.computeMs === null ? `not finished in the ${entry.where}` : `${ms(entry.computeMs)} in the ${entry.where}`;
  return `solver ${entry.kind} (${verdict}): ${result}; ${ms(entry.pageMs)} on the page, ${compute}`;
}

const consoleLog = (entry: RequestLog): void => console.info(formatRequestLog(entry));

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
  request: SolveRequest;
  /** Clock reading when the page made the request. */
  started: number;
  resolve: (value: RequestValue) => void;
  reject: (error: Error) => void;
}

type Outcome = { value: RequestValue; computeMs: number } | { error: Error; computeMs: number | null };

export function createSolverClient(makePort: () => WorkerPort | null = defaultWorkerPort, clientOptions: SolverClientOptions = {}): SolverClient {
  const log = clientOptions.log ?? consoleLog;
  const clock = clientOptions.clock ?? defaultClock;
  let port: WorkerPort | null = null;
  /** The current worker has sent a message, so it loaded. */
  let loaded = false;
  /** No worker can be used: plan on the calling thread. */
  let onThreadOnly = false;
  let nextId = 1;
  const pending = new Map<number, Pending>();

  const finish = (p: Pending, where: RequestLog['where'], outcome: Outcome): void => {
    const { request } = p;
    const entry: RequestLog = {
      kind: request.kind,
      verdict: request.kind === 'dependence' ? request.main.verdict : 'value' in outcome && outcome.value.kind === 'solve' ? outcome.value.result.verdict : null,
      outcome: 'value' in outcome ? 'ok' : outcome.error.name === 'AbortError' ? 'aborted' : 'error',
      pageMs: clock() - p.started,
      computeMs: outcome.computeMs,
      where,
    };
    if ('value' in outcome && outcome.value.kind === 'dependence') entry.dependsOn = outcome.value.dependsOn;
    log(entry);
    if ('value' in outcome) p.resolve(outcome.value);
    else p.reject(outcome.error);
  };

  const onThread = (p: Pending): void => {
    void Promise.resolve().then(() => {
      const started = clock();
      let value: RequestValue;
      try {
        value = runRequest(p.request);
      } catch (e) {
        finish(p, 'thread', { error: e instanceof Error ? e : new Error(String(e)), computeMs: clock() - started });
        return;
      }
      finish(p, 'thread', { value, computeMs: clock() - started });
    });
  };

  const settle = (id: number, outcome: Outcome): void => {
    const p = pending.get(id);
    if (p === undefined) return;
    pending.delete(id);
    finish(p, 'worker', outcome);
  };

  /** Move every pending request to the calling thread. */
  const pendingToThread = (): void => {
    const waiting = [...pending.values()];
    pending.clear();
    for (const p of waiting) onThread(p);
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
      pendingToThread();
      return;
    }
    current.listen(
      (message) => {
        if (port !== current) return;
        loaded = true;
        if ('ready' in message) return;
        if (!message.ok) settle(message.id, { error: toError(message.error), computeMs: message.elapsedMs });
        else if (message.kind === 'solve') settle(message.id, { value: { kind: 'solve', result: message.result }, computeMs: message.elapsedMs });
        else settle(message.id, { value: { kind: 'dependence', dependsOn: message.dependsOn }, computeMs: message.elapsedMs });
      },
      (error) => {
        if (port !== current) return;
        current.terminate();
        port = null;
        if (!loaded) {
          // The worker never loaded: plan on the calling thread from now on.
          onThreadOnly = true;
          pendingToThread();
          return;
        }
        // It loaded and then failed while planning: the plans it held fail too.
        const waiting = [...pending.values()];
        pending.clear();
        for (const p of waiting) finish(p, 'worker', { error, computeMs: null });
      },
    );
    for (const p of pending.values()) current.post(p.request);
  };

  const cancel = (id: number): void => {
    if (!pending.has(id)) return;
    settle(id, { error: abortError(), computeMs: null });
    // The worker may be busy with it: replace the worker instead of waiting.
    port?.terminate();
    port = null;
    open();
  };

  const submit = (request: SolveRequest, signal: AbortSignal | undefined): Promise<RequestValue> => {
    if (signal?.aborted === true) return Promise.reject(abortError());
    return new Promise<RequestValue>((resolve, reject) => {
      const p: Pending = { request, started: clock(), resolve, reject };
      if (!onThreadOnly && port === null) open();
      if (onThreadOnly || port === null) {
        onThread(p);
        return;
      }
      pending.set(request.id, p);
      signal?.addEventListener('abort', () => cancel(request.id), { once: true });
      port.post(request);
    });
  };

  return {
    async solve(state, target, assumptions, inventory, options = {}, signal) {
      const value = await submit({ id: nextId++, kind: 'solve', state, target, assumptions, inventory, options }, signal);
      if (value.kind !== 'solve') throw new Error('the solver answered a solve request with a dependence result');
      return value.result;
    },
    async dependence(state, target, assumptions, inventory, main, options = {}, signal) {
      const value = await submit({ id: nextId++, kind: 'dependence', state, target, assumptions, inventory, options, main }, signal);
      if (value.kind !== 'dependence') throw new Error('the solver answered a dependence request with a solve result');
      return value.dependsOn;
    },
    dispose() {
      port?.terminate();
      port = null;
      onThreadOnly = true;
      const waiting = [...pending.values()];
      pending.clear();
      for (const p of waiting) finish(p, 'worker', { error: new Error('the solver was disposed'), computeMs: null });
    },
  };
}
