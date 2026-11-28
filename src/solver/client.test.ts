import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { createSolverClient, defaultWorkerPort, type WorkerPort } from './client.ts';
import { ExplorationCapError } from './explore.ts';
import { handleSolveRequest, toError, type SolveRequest, type WorkerMessage } from './protocol.ts';
import { CASES } from './regressionCases.ts';
import { solve } from './solve.ts';

const c = CASES.axeNoAdept;

/**
 * A fake worker: answers asynchronously through structured cloning, like a
 * real one. `load` fails before it loads, `crash` fails on the first request
 * after it loaded; `reverse` answers the requests of a tick in reverse order.
 */
function fakePort(options: { fail?: 'load' | 'crash'; reverse?: boolean } = {}): WorkerPort & { posted: SolveRequest[]; terminated: boolean } {
  let onMessage: ((m: WorkerMessage) => void) | null = null;
  let onError: ((e: Error) => void) | null = null;
  let batch: SolveRequest[] = [];
  const port = {
    posted: [] as SolveRequest[],
    terminated: false,
    post(request: SolveRequest) {
      port.posted.push(request);
      batch.push(structuredClone(request));
      if (batch.length > 1) return;
      setTimeout(() => {
        const requests = options.reverse === true ? [...batch].reverse() : batch;
        batch = [];
        if (port.terminated) return;
        if (options.fail !== undefined) {
          onError?.(new Error(options.fail === 'load' ? 'failed to load' : 'out of memory'));
          return;
        }
        for (const r of requests) onMessage?.(structuredClone(handleSolveRequest(r)));
      }, 0);
    },
    listen(m: (m: WorkerMessage) => void, e: (e: Error) => void) {
      onMessage = m;
      onError = e;
      if (options.fail !== 'load') setTimeout(() => onMessage?.({ ready: true }), 0);
    },
    terminate() {
      port.terminated = true;
    },
  };
  return port;
}

const noDependence = { checkDependence: false };

describe('solver client', () => {
  it('gives the same result through a worker as solving directly', async () => {
    const port = fakePort();
    const client = createSolverClient(() => port);
    const viaWorker = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
    expect(viaWorker).toEqual(solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory));
    expect(port.posted).toHaveLength(1);
  });

  it('matches concurrent requests to their responses, whatever order they come back in', async () => {
    const client = createSolverClient(() => fakePort({ reverse: true }));
    const [a, b] = await Promise.all([
      client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence),
      client.solve(CASES.amulet.state, CASES.amulet.target, DEFAULT_ASSUMPTIONS, {}, noDependence),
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
    const r = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    expect(r.verdict).toBe('safe');
  });

  it('falls back to the calling thread, for every pending request, when the worker fails to load', async () => {
    const ports: ReturnType<typeof fakePort>[] = [];
    const client = createSolverClient(() => {
      const p = fakePort({ fail: 'load' });
      ports.push(p);
      return p;
    });
    const [a, b] = await Promise.all([
      client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence),
      client.solve(CASES.amulet.state, CASES.amulet.target, DEFAULT_ASSUMPTIONS, {}, noDependence),
    ]);
    expect([a.verdict, b.verdict]).toEqual(['safe', 'impossible']);
    expect(ports).toHaveLength(1);
    expect(ports[0]?.terminated).toBe(true);
    // Later plans stay on the thread.
    await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    expect(ports).toHaveLength(1);
  });

  it('rejects, instead of re-running on the thread, when a loaded worker fails, and uses a fresh worker next', async () => {
    const ports: ReturnType<typeof fakePort>[] = [];
    const client = createSolverClient(() => {
      const p = fakePort(ports.length === 0 ? { fail: 'crash' } : {});
      ports.push(p);
      return p;
    });
    const first = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    await expect(first).rejects.toThrow('out of memory');
    expect(ports[0]?.terminated).toBe(true);
    const r = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    expect(r.verdict).toBe('safe');
    expect(ports).toHaveLength(2);
  });

  it('cancels a request through its signal by replacing the busy worker, and keeps the others', async () => {
    const ports: ReturnType<typeof fakePort>[] = [];
    const client = createSolverClient(() => {
      const p = fakePort();
      ports.push(p);
      return p;
    });
    const controller = new AbortController();
    const stale = client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, noDependence, controller.signal);
    const kept = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    controller.abort();
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    expect((await kept).verdict).toBe('safe');
    expect(ports).toHaveLength(2);
    expect(ports[0]?.terminated).toBe(true);
    // The fresh worker got only the request still wanted.
    expect(ports[1]?.posted.map((r) => r.state)).toEqual([c.state]);
  });

  it('plans on the calling thread when creating the worker throws', async () => {
    let calls = 0;
    const client = createSolverClient(() => {
      calls++;
      throw new Error('SecurityError');
    });
    const r = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    expect(r.verdict).toBe('safe');
    await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    expect(calls).toBe(1);
  });

  it('moves the requests still pending to the thread when the replacement worker cannot be created', async () => {
    let calls = 0;
    const client = createSolverClient(() => {
      calls++;
      if (calls > 1) throw new Error('SecurityError');
      return fakePort();
    });
    const controller = new AbortController();
    const stale = client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, noDependence, controller.signal);
    const kept = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    expect(() => controller.abort()).not.toThrow();
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    expect((await kept).verdict).toBe('safe');
    expect(calls).toBe(2);
  });

  it('rejects a request whose signal is already aborted without posting it', async () => {
    const port = fakePort();
    const client = createSolverClient(() => port);
    const controller = new AbortController();
    controller.abort();
    await expect(client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, {}, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(port.posted).toHaveLength(0);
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
