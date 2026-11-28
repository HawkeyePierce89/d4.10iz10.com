import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { createSolverClient, defaultWorkerPort, type WorkerPort } from './client.ts';
import { ExplorationCapError } from './explore.ts';
import { handleSolveRequest, toError, type SolveRequest, type SolveResponse } from './protocol.ts';
import { CASES } from './regressionCases.ts';
import { solve } from './solve.ts';

const c = CASES.axeNoAdept;

/** A fake worker: answers asynchronously through structured cloning, like a real one. */
function fakePort(options: { fail?: boolean } = {}): WorkerPort & { posted: SolveRequest[]; terminated: boolean } {
  let onMessage: ((r: SolveResponse) => void) | null = null;
  let onError: ((e: Error) => void) | null = null;
  const port = {
    posted: [] as SolveRequest[],
    terminated: false,
    post(request: SolveRequest) {
      port.posted.push(request);
      const copy = structuredClone(request);
      setTimeout(() => {
        if (options.fail === true) onError?.(new Error('failed to load'));
        else onMessage?.(structuredClone(handleSolveRequest(copy)));
      }, 0);
    },
    listen(m: (r: SolveResponse) => void, e: (e: Error) => void) {
      onMessage = m;
      onError = e;
    },
    terminate() {
      port.terminated = true;
    },
  };
  return port;
}

describe('solver client', () => {
  it('gives the same result through a worker as solving directly', async () => {
    const port = fakePort();
    const client = createSolverClient(() => port);
    expect(client.inWorker).toBe(true);
    const viaWorker = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
    expect(viaWorker).toEqual(solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory));
    expect(port.posted).toHaveLength(1);
  });

  it('matches concurrent requests to their responses', async () => {
    const client = createSolverClient(() => fakePort());
    const [a, b] = await Promise.all([
      client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false }),
      client.solve(CASES.amulet.state, CASES.amulet.target, DEFAULT_ASSUMPTIONS, {}, { checkDependence: false }),
    ]);
    expect(a.verdict).toBe('safe');
    expect(b.verdict).toBe('impossible');
  });

  it('rebuilds a state-cap error from the worker', async () => {
    const client = createSolverClient(() => fakePort());
    await expect(client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, { cap: 10 })).rejects.toBeInstanceOf(ExplorationCapError);
  });

  it('plans on the calling thread where no worker exists', async () => {
    expect(defaultWorkerPort()).toBeNull();
    const client = createSolverClient();
    expect(client.inWorker).toBe(false);
    const r = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false });
    expect(r.verdict).toBe('safe');
  });

  it('falls back to the calling thread when the worker fails', async () => {
    const port = fakePort({ fail: true });
    const client = createSolverClient(() => port);
    const r = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false });
    expect(r.verdict).toBe('safe');
    expect(port.terminated).toBe(true);
    expect(client.inWorker).toBe(false);
  });

  it('rejects pending requests on dispose', async () => {
    const port = fakePort();
    const client = createSolverClient(() => port);
    const pending = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
    client.dispose();
    await expect(pending).rejects.toThrow('disposed');
    expect(port.terminated).toBe(true);
  });
});

describe('worker protocol', () => {
  it('turns thrown errors into error responses and back', () => {
    const request: SolveRequest = { id: 7, state: c.state, target: c.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: {}, options: {} };
    const cap = handleSolveRequest(request, () => {
      throw new ExplorationCapError(5);
    });
    expect(cap).toEqual({ id: 7, ok: false, error: { name: 'ExplorationCapError', message: expect.any(String), cap: 5 } });
    if (!cap.ok) expect(toError(cap.error)).toBeInstanceOf(ExplorationCapError);

    const plain = handleSolveRequest(request, () => {
      throw new RangeError('bad');
    });
    if (plain.ok) throw new Error('expected an error response');
    const e = toError(plain.error);
    expect([e.name, e.message]).toEqual(['RangeError', 'bad']);

    const odd = handleSolveRequest(request, () => {
      throw 'odd';
    });
    expect(odd).toEqual({ id: 7, ok: false, error: { name: 'Error', message: 'odd' } });
  });

  it('carries a result that survives structured cloning unchanged', () => {
    const r = solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
    expect(structuredClone(r)).toEqual(r);
  });
});
