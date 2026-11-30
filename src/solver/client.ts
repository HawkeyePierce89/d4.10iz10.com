// The async interface the page plans through. In the browser `solve` runs in
// a module Web Worker, because a large item takes seconds to plan (measured
// in perf.test.ts). Where no Worker exists (Node, tests), or when the worker
// fails to load, it runs on the calling thread behind the same interface.
//
// Two requests: `solve` gives the main result, `dependence` runs the
// dependence check against a main result the page already shows. Each can
// be cancelled with its own AbortSignal.
//
// The worker holds one request at a time; the others wait here, and a
// request is posted only after the task that made it, so one cancelled in
// that same task never reaches the worker. A loaded worker is kept warm:
// cancelling a request it has not been given leaves it alone, and only the
// request it is busy with is stopped by replacing the worker, so stale plans
// never hold up the one the page is waiting for. (A fresh worker loads its
// module and game data again and runs its first solve cold.) A worker that
// loaded and then failed (out of memory, say) rejects the request it was
// running and is replaced; only a worker that never loaded sends plans to
// the thread.
//
// While a request runs in the worker, its progress reports reach the
// `onProgress` callback given with it (kept on the page, never posted). Only
// the current worker's reports for the request it is running are passed on;
// reports for any other id (queued, unknown, settled or cancelled), or from
// a replaced worker, are dropped. On the calling thread nothing is reported.
//
// Every settled request is logged (to `console.info` by default): its kind,
// the verdict, the time the page waited and the compute time.

import type { AssumptionId, Assumptions, ItemState, PrismInventory, Target } from '../rules/types.ts';
import {
  defaultClock,
  runRequest,
  toError,
  type Clock,
  type DependenceMain,
  type RequestKind,
  type RequestValue,
  type SolveRequest,
  type SolveRequestOptions,
  type WorkerMessage,
} from './protocol.ts';
import type { ProgressSink } from './progress.ts';
import type { SolveResult, VerdictKind } from './types.ts';

/** The page's end of a worker, reduced to what the client needs. */
export interface WorkerPort {
  post(request: SolveRequest): void;
  /** Register the handlers; `onError` reports a worker that failed as a whole. */
  listen(onMessage: (message: WorkerMessage) => void, onError: (error: Error) => void): void;
  terminate(): void;
}

export interface SolverClient {
  /** `onProgress` receives the request's progress reports while the worker runs it. */
  solve(
    state: ItemState,
    target: Target,
    assumptions: Assumptions,
    inventory: PrismInventory,
    options?: SolveRequestOptions,
    signal?: AbortSignal,
    onProgress?: ProgressSink,
  ): Promise<SolveResult>;
  /** The possibility assumptions `main` (the main result for these inputs) depends on; `onProgress` as for `solve`. */
  dependence(
    state: ItemState,
    target: Target,
    assumptions: Assumptions,
    inventory: PrismInventory,
    main: DependenceMain,
    options?: Pick<SolveRequestOptions, 'cap'>,
    signal?: AbortSignal,
    onProgress?: ProgressSink,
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
  /** The caller's signal; a request cancelled before it runs on the thread never runs. */
  signal: AbortSignal | undefined;
  /** Receives the request's progress reports from the worker; page-side only. */
  onProgress: ProgressSink | undefined;
}

type Outcome = { value: RequestValue; computeMs: number } | { error: Error; computeMs: number | null };

/** Runs `task` after the current task's synchronous code (and its other microtasks so far). */
const later = (task: () => void): void => {
  void Promise.resolve().then(task);
};

export function createSolverClient(makePort: () => WorkerPort | null = defaultWorkerPort, clientOptions: SolverClientOptions = {}): SolverClient {
  const log = clientOptions.log ?? consoleLog;
  const clock = clientOptions.clock ?? defaultClock;
  let port: WorkerPort | null = null;
  /** The current worker has sent a message, so it loaded. */
  let loaded = false;
  /** No worker can be used: plan on the calling thread. */
  let onThreadOnly = false;
  let nextId = 1;
  /** Requests not yet posted, oldest first. */
  const queue: Pending[] = [];
  /** The one request the current worker holds. */
  let running: Pending | null = null;
  /** A dispatch is scheduled. */
  let scheduled = false;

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
    later(() => {
      if (p.signal?.aborted === true) {
        finish(p, 'thread', { error: abortError(), computeMs: null });
        return;
      }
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

  /** Every request still waiting, the running one first; the client then holds none. */
  const takeAll = (): Pending[] => {
    const all = running === null ? [...queue] : [running, ...queue];
    running = null;
    queue.length = 0;
    return all;
  };

  /** Move every waiting request to the calling thread, and plan there from now on. */
  const toThread = (): void => {
    onThreadOnly = true;
    for (const p of takeAll()) onThread(p);
  };

  /** Post the oldest queued request when the worker is free. */
  const dispatch = (): void => {
    if (onThreadOnly) {
      toThread();
      return;
    }
    if (running !== null || queue.length === 0) return;
    if (port === null) open();
    if (port === null) return;
    running = queue.shift() ?? null;
    if (running !== null) port.post(running.request);
  };

  const scheduleDispatch = (): void => {
    if (scheduled) return;
    scheduled = true;
    later(() => {
      scheduled = false;
      dispatch();
    });
  };

  /** The running request answered or failed. */
  const settleRunning = (id: number, outcome: Outcome): void => {
    const p = running;
    if (p === null || p.request.id !== id) return;
    running = null;
    finish(p, 'worker', outcome);
    dispatch();
  };

  /** A fresh worker, loading while it waits for a request. */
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
      toThread();
      return;
    }
    current.listen(
      (message) => {
        if (port !== current) return;
        loaded = true;
        if ('ready' in message) return;
        if ('progress' in message) {
          if (running?.request.id === message.id) running.onProgress?.(message.progress);
          return;
        }
        if (!message.ok) settleRunning(message.id, { error: toError(message.error), computeMs: message.elapsedMs });
        else if (message.kind === 'solve') settleRunning(message.id, { value: { kind: 'solve', result: message.result }, computeMs: message.elapsedMs });
        else settleRunning(message.id, { value: { kind: 'dependence', dependsOn: message.dependsOn }, computeMs: message.elapsedMs });
      },
      (error) => {
        if (port !== current) return;
        current.terminate();
        port = null;
        if (!loaded) {
          // The worker never loaded: plan on the calling thread from now on.
          toThread();
          return;
        }
        // It loaded and then failed while planning: the plan it held fails
        // too, and the queued ones go to a fresh worker.
        const failed = running;
        running = null;
        if (failed !== null) finish(failed, 'worker', { error, computeMs: null });
        dispatch();
      },
    );
  };

  const cancel = (p: Pending): void => {
    const at = queue.indexOf(p);
    if (at >= 0) {
      // Not posted yet: the worker never sees it and stays warm.
      queue.splice(at, 1);
      finish(p, 'worker', { error: abortError(), computeMs: null });
      return;
    }
    if (running !== p) return;
    // The worker is busy with it: replace the worker instead of waiting.
    running = null;
    finish(p, 'worker', { error: abortError(), computeMs: null });
    port?.terminate();
    port = null;
    if (!onThreadOnly) open();
    dispatch();
  };

  const submit = (request: SolveRequest, signal: AbortSignal | undefined, onProgress: ProgressSink | undefined): Promise<RequestValue> => {
    if (signal?.aborted === true) return Promise.reject(abortError());
    return new Promise<RequestValue>((resolve, reject) => {
      const p: Pending = { request, started: clock(), resolve, reject, signal, onProgress };
      if (onThreadOnly) {
        onThread(p);
        return;
      }
      queue.push(p);
      signal?.addEventListener('abort', () => cancel(p), { once: true });
      // Posted after the current task, so a request cancelled within it (a
      // React effect that is set up, cleaned up and set up again) never
      // reaches the worker.
      scheduleDispatch();
    });
  };

  return {
    async solve(state, target, assumptions, inventory, options = {}, signal, onProgress) {
      const value = await submit({ id: nextId++, kind: 'solve', state, target, assumptions, inventory, options }, signal, onProgress);
      if (value.kind !== 'solve') throw new Error('the solver answered a solve request with a dependence result');
      return value.result;
    },
    async dependence(state, target, assumptions, inventory, main, options = {}, signal, onProgress) {
      const value = await submit({ id: nextId++, kind: 'dependence', state, target, assumptions, inventory, options, main }, signal, onProgress);
      if (value.kind !== 'dependence') throw new Error('the solver answered a dependence request with a solve result');
      return value.dependsOn;
    },
    dispose() {
      port?.terminate();
      port = null;
      onThreadOnly = true;
      for (const p of takeAll()) finish(p, 'worker', { error: new Error('the solver was disposed'), computeMs: null });
    },
  };
}
