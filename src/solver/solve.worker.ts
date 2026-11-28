// The solver's Web Worker: a large item can take seconds to plan, so the
// page runs `solve` here to keep the interface responsive. Loaded by
// `client.ts` as a module worker.

import { handleSolveRequest, type SolveRequest, type SolveResponse } from './protocol.ts';

interface WorkerScope {
  onmessage: ((event: MessageEvent<SolveRequest>) => void) | null;
  postMessage(message: SolveResponse): void;
}

const scope = self as unknown as WorkerScope;
scope.onmessage = (event) => {
  scope.postMessage(handleSolveRequest(event.data));
};
