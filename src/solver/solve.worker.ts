// The solver's Web Worker: a large item can take seconds to plan, so the
// page runs its solve and dependence requests here to keep the interface
// responsive. Each response carries the compute time measured here; while a
// request runs, its throttled progress reports are posted as plain
// `{ id, progress }` messages. Loaded by `client.ts` as a module worker.

import { defaultClock, handleSolveRequest, type SolveRequest, type WorkerMessage } from './protocol.ts';

interface WorkerScope {
  onmessage: ((event: MessageEvent<SolveRequest>) => void) | null;
  postMessage(message: WorkerMessage): void;
}

const scope = self as unknown as WorkerScope;
scope.onmessage = (event) => {
  scope.postMessage(handleSolveRequest(event.data, {}, defaultClock, (message) => scope.postMessage(message)));
};
// Tells the page the worker loaded, so a later failure is not taken for a load failure.
scope.postMessage({ ready: true });
