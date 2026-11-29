import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { createSolverClient, defaultWorkerPort, formatRequestLog, type RequestLog, type WorkerPort } from './client.ts';
import { ExplorationCapError } from './explore.ts';
import { handleSolveRequest, toError, type SolveRequest, type WorkerMessage } from './protocol.ts';
import { CASES } from './regressionCases.ts';
import { checkDependence, solve } from './solve.ts';
import type { SolveResult } from './types.ts';

const c = CASES.axeNoAdept;

/**
 * A fake worker: answers asynchronously through structured cloning, like a
 * real one. `load` fails before it loads, `crash` fails on the first request
 * after it loaded; `stray` first answers for a request id it was never
 * given. `crash()` reports a failure at any time, even after `terminate`.
 */
function fakePort(options: { fail?: 'load' | 'crash'; stray?: boolean } = {}): WorkerPort & { posted: SolveRequest[]; terminated: boolean; crash(): void } {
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
        const requests = batch;
        batch = [];
        if (port.terminated) return;
        if (options.fail !== undefined) {
          onError?.(new Error(options.fail === 'load' ? 'failed to load' : 'out of memory'));
          return;
        }
        for (const r of requests) {
          if (options.stray === true) onMessage?.(structuredClone(handleSolveRequest({ ...r, id: r.id + 1000, state: CASES.amulet.state, target: CASES.amulet.target, options: noDependence })));
          onMessage?.(structuredClone(handleSolveRequest(r)));
        }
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
    crash() {
      onError?.(new Error('out of memory'));
    },
  };
  return port;
}

const noDependence = { checkDependence: false };

const noop = (): void => {};

/** Lets the client post what the current task asked for (it posts after the task). */
const dispatched = (): Promise<void> => Promise.resolve();

/** A client with the request log silenced (or collected). */
function makeClient(makePort?: () => WorkerPort | null, log: (entry: RequestLog) => void = noop) {
  return createSolverClient(makePort, { log });
}

/** The main result a dependence request compares against. */
const mainOf = (r: SolveResult) => ({ verdict: r.verdict, next: r.next?.action ?? null });

describe('solver client', () => {
  it('gives the same result through a worker as solving directly', async () => {
    const port = fakePort();
    const client = makeClient(() => port);
    const viaWorker = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
    expect(viaWorker).toEqual(solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory));
    expect(port.posted).toHaveLength(1);
  });

  it('matches concurrent requests to their responses, and ignores an answer for a request the worker does not hold', async () => {
    const client = makeClient(() => fakePort({ stray: true }));
    const [a, b] = await Promise.all([
      client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence),
      client.solve(CASES.amulet.state, CASES.amulet.target, DEFAULT_ASSUMPTIONS, {}, noDependence),
    ]);
    expect(a.verdict).toBe('safe');
    expect(b.verdict).toBe('impossible');
  });

  it('ignores a replaced worker that still fails after it was terminated', async () => {
    const ports: ReturnType<typeof fakePort>[] = [];
    const entries: RequestLog[] = [];
    const client = makeClient(() => {
      const p = fakePort();
      ports.push(p);
      return p;
    }, (e) => entries.push(e));
    await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    const controller = new AbortController();
    const stale = client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, noDependence, controller.signal);
    await dispatched();
    controller.abort();
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    const kept = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    await dispatched();
    // The terminated worker reports a crash; the fresh one must not be dropped for it.
    ports[0]?.crash();
    expect((await kept).verdict).toBe('safe');
    expect(ports).toHaveLength(2);
    expect(ports[1]?.terminated).toBe(false);
    expect(entries.map((e) => [e.outcome, e.where])).toEqual([
      ['ok', 'worker'],
      ['aborted', 'worker'],
      ['ok', 'worker'],
    ]);
  });

  it('rebuilds a state-cap error from the worker', async () => {
    const client = makeClient(() => fakePort());
    await expect(client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, { cap: 10 })).rejects.toBeInstanceOf(ExplorationCapError);
  });

  it('plans on the calling thread where no worker exists', async () => {
    expect(defaultWorkerPort()).toBeNull();
    const client = makeClient();
    const r = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    expect(r.verdict).toBe('safe');
  });

  it('falls back to the calling thread, for every pending request, when the worker fails to load', async () => {
    const ports: ReturnType<typeof fakePort>[] = [];
    const client = makeClient(() => {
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
    const client = makeClient(() => {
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
    const client = makeClient(() => {
      const p = fakePort();
      ports.push(p);
      return p;
    });
    const controller = new AbortController();
    const stale = client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, noDependence, controller.signal);
    const kept = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    await dispatched();
    // The worker holds the stale request; the kept one waits in the client.
    expect(ports[0]?.posted.map((r) => r.state)).toEqual([CASES.ring.state]);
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
    const client = makeClient(() => {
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
    const client = makeClient(() => {
      calls++;
      if (calls > 1) throw new Error('SecurityError');
      return fakePort();
    });
    const controller = new AbortController();
    const stale = client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, noDependence, controller.signal);
    const kept = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    await dispatched();
    expect(() => controller.abort()).not.toThrow();
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    expect((await kept).verdict).toBe('safe');
    expect(calls).toBe(2);
  });

  it('posts one request at a time, the next when the worker answers', async () => {
    const port = fakePort();
    const client = makeClient(() => port);
    const a = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    const b = client.solve(CASES.amulet.state, CASES.amulet.target, DEFAULT_ASSUMPTIONS, {}, noDependence);
    expect(port.posted).toHaveLength(0);
    await dispatched();
    expect(port.posted.map((r) => r.state)).toEqual([c.state]);
    expect((await a).verdict).toBe('safe');
    expect((await b).verdict).toBe('impossible');
    expect(port.posted.map((r) => r.state)).toEqual([c.state, CASES.amulet.state]);
  });

  it('keeps the loaded worker for every request when nothing is cancelled', async () => {
    let calls = 0;
    const client = makeClient(() => {
      calls++;
      return fakePort();
    });
    for (const k of [c, CASES.amulet, CASES.axe, c]) await client.solve(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory, noDependence);
    expect(calls).toBe(1);
  });

  it('keeps the worker when a request is cancelled in the task that made it, and never posts it', async () => {
    // React's StrictMode sets an effect up, cleans it up and sets it up again in one task.
    const ports: ReturnType<typeof fakePort>[] = [];
    const entries: RequestLog[] = [];
    const client = makeClient(
      () => {
        const p = fakePort();
        ports.push(p);
        return p;
      },
      (e) => entries.push(e),
    );
    const first = new AbortController();
    const dropped = client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, noDependence, first.signal);
    first.abort();
    const again = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    await expect(dropped).rejects.toMatchObject({ name: 'AbortError' });
    expect((await again).verdict).toBe('safe');
    expect(ports).toHaveLength(1);
    expect(ports[0]?.terminated).toBe(false);
    expect(ports[0]?.posted.map((r) => r.state)).toEqual([c.state]);
    expect(entries.map((e) => e.outcome)).toEqual(['aborted', 'ok']);
  });

  it('keeps the busy worker when a request still waiting for it is cancelled', async () => {
    const ports: ReturnType<typeof fakePort>[] = [];
    const client = makeClient(() => {
      const p = fakePort();
      ports.push(p);
      return p;
    });
    const running = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    const controller = new AbortController();
    const waiting = client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, noDependence, controller.signal);
    await dispatched();
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    expect((await running).verdict).toBe('safe');
    expect(ports).toHaveLength(1);
    expect(ports[0]?.terminated).toBe(false);
    expect(ports[0]?.posted.map((r) => r.state)).toEqual([c.state]);
    // A later request still goes to the same warm worker.
    await client.solve(CASES.amulet.state, CASES.amulet.target, DEFAULT_ASSUMPTIONS, {}, noDependence);
    expect(ports).toHaveLength(1);
  });

  it('after a loaded worker fails, rejects only the request it ran and sends the waiting ones to a fresh worker', async () => {
    const ports: ReturnType<typeof fakePort>[] = [];
    const client = makeClient(() => {
      const p = fakePort(ports.length === 0 ? { fail: 'crash' } : {});
      ports.push(p);
      return p;
    });
    const ran = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    const waiting = client.solve(CASES.amulet.state, CASES.amulet.target, DEFAULT_ASSUMPTIONS, {}, noDependence);
    await expect(ran).rejects.toThrow('out of memory');
    expect((await waiting).verdict).toBe('impossible');
    expect(ports).toHaveLength(2);
    expect(ports[1]?.posted.map((r) => r.state)).toEqual([CASES.amulet.state]);
  });

  it('rejects a request whose signal is already aborted without posting it', async () => {
    const port = fakePort();
    const client = makeClient(() => port);
    const controller = new AbortController();
    controller.abort();
    await expect(client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, {}, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(port.posted).toHaveLength(0);
  });

  it('never runs a request on the calling thread once it is cancelled', async () => {
    const entries: RequestLog[] = [];
    const client = makeClient(undefined, (e) => entries.push(e));
    await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    const controller = new AbortController();
    const stale = client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, noDependence, controller.signal);
    controller.abort();
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    expect(entries.map((e) => [e.where, e.outcome, e.computeMs])).toEqual([
      ['thread', 'ok', expect.any(Number)],
      ['thread', 'aborted', null],
    ]);
  });

  it('rejects pending requests on dispose', async () => {
    const port = fakePort();
    const client = makeClient(() => port);
    const pending = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
    await dispatched();
    client.dispose();
    await expect(pending).rejects.toThrow('disposed');
    expect(port.terminated).toBe(true);
  });
});

describe('dependence requests', () => {
  it('returns what checkDependence gives for the main result, through a worker', async () => {
    const client = makeClient(() => fakePort());
    for (const k of [c, CASES.axe, CASES.amulet]) {
      const main = await client.solve(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory, noDependence);
      expect(main.dependenceChecked).toBe(main.verdict === 'done');
      const dependsOn = await client.dependence(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory, mainOf(main));
      expect(dependsOn).toEqual(checkDependence(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory, mainOf(main)));
      expect(dependsOn).toEqual(solve(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory).dependsOn);
    }
  });

  it('runs on the calling thread where no worker exists', async () => {
    const client = makeClient();
    const k = CASES.amulet;
    const main = await client.solve(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory, noDependence);
    expect(await client.dependence(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory, mainOf(main))).toEqual(
      solve(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory).dependsOn,
    );
  });

  it('gives the same verdict and next step for a solve with the check off as with it on', async () => {
    const client = makeClient(() => fakePort());
    for (const k of [c, CASES.axe, CASES.amulet, CASES.axeEnchantedNoAdept]) {
      const off = await client.solve(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory, noDependence);
      const on = await client.solve(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory);
      expect(mainOf(off)).toEqual(mainOf(on));
      expect(on.dependenceChecked).toBe(true);
      expect(off.dependsOn).toEqual([]);
    }
  });

  it('rejects a running dependence request when it is aborted, and keeps a later solve working', async () => {
    const ports: ReturnType<typeof fakePort>[] = [];
    const client = makeClient(() => {
      const p = fakePort();
      ports.push(p);
      return p;
    });
    const k = CASES.ring;
    const controller = new AbortController();
    const running = client.dependence(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory, { verdict: 'safe', next: null }, {}, controller.signal);
    await dispatched();
    expect(ports[0]?.posted.map((r) => r.kind)).toEqual(['dependence']);
    controller.abort();
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
    expect(ports[0]?.terminated).toBe(true);
    const r = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    expect(r.verdict).toBe('safe');
    expect(ports).toHaveLength(2);
    expect(ports[1]?.posted.map((p) => p.kind)).toEqual(['solve']);
  });

  it('reports a dependence, instead of failing, when an alternative hits the cap', async () => {
    const client = makeClient(() => fakePort());
    const k = CASES.ring;
    expect(await client.dependence(k.state, k.target, DEFAULT_ASSUMPTIONS, {}, { verdict: 'safe', next: null }, { cap: 10 })).toEqual([
      'families',
      'chaoticDestination',
    ]);
  });
});

describe('request log', () => {
  it('receives one entry per settled request, with its kind, verdict and timings', async () => {
    const entries: RequestLog[] = [];
    const client = makeClient(() => fakePort(), (e) => entries.push(e));
    const main = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    await client.dependence(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, mainOf(main));
    await expect(client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, { cap: 10 })).rejects.toThrow();
    const controller = new AbortController();
    const aborted = client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, noDependence, controller.signal);
    controller.abort();
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });

    expect(entries.map((e) => [e.kind, e.verdict, e.outcome, e.where])).toEqual([
      ['solve', 'safe', 'ok', 'worker'],
      ['dependence', 'safe', 'ok', 'worker'],
      ['solve', null, 'error', 'worker'],
      ['solve', null, 'aborted', 'worker'],
    ]);
    expect(entries[1]?.dependsOn).toEqual([]);
    for (const e of entries.slice(0, 3)) {
      expect(e.pageMs).toBeGreaterThanOrEqual(0);
      expect(e.computeMs).toBeGreaterThanOrEqual(0);
    }
    expect(entries[3]?.computeMs).toBeNull();
  });

  it('logs requests planned on the calling thread too, timed by the given clock', async () => {
    const entries: RequestLog[] = [];
    let now = 0;
    const client = createSolverClient(() => null, { log: (e) => entries.push(e), clock: () => (now += 5) });
    await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    expect(entries).toEqual([{ kind: 'solve', verdict: 'safe', outcome: 'ok', pageMs: 15, computeMs: 5, where: 'thread' }]);
  });

  it('logs to the console by default', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(noop);
    try {
      const client = createSolverClient(() => null);
      await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
      expect(info).toHaveBeenCalledTimes(1);
      expect(info.mock.calls[0]?.[0]).toMatch(/^solver solve \(safe\): ok; \d+ ms on the page, \d+ ms in the thread$/);
    } finally {
      info.mockRestore();
    }
  });

  it('formats an entry as one console line', () => {
    const base = { verdict: 'safe', pageMs: 812.4, where: 'worker' } as const;
    expect(formatRequestLog({ ...base, kind: 'solve', outcome: 'ok', computeMs: 790.6 })).toBe('solver solve (safe): ok; 812 ms on the page, 791 ms in the worker');
    expect(formatRequestLog({ ...base, kind: 'dependence', outcome: 'ok', computeMs: 10, dependsOn: ['families', 'chaoticDestination'] })).toBe(
      'solver dependence (safe): depends on families, chaoticDestination; 812 ms on the page, 10 ms in the worker',
    );
    expect(formatRequestLog({ ...base, kind: 'dependence', outcome: 'ok', computeMs: 10, dependsOn: [] })).toContain('depends on nothing');
    expect(formatRequestLog({ ...base, verdict: null, kind: 'solve', outcome: 'aborted', computeMs: null })).toBe(
      'solver solve (no verdict): aborted; 812 ms on the page, not finished in the worker',
    );
  });
});

describe('worker protocol', () => {
  it('turns thrown errors into error responses and back', () => {
    const request: SolveRequest = { id: 7, kind: 'solve', state: c.state, target: c.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: {}, options: {} };
    const cap = handleSolveRequest(request, {
      solve: () => {
        throw new ExplorationCapError(5);
      },
    });
    expect(cap).toEqual({ id: 7, ok: false, error: { name: 'ExplorationCapError', message: expect.any(String), cap: 5 }, elapsedMs: expect.any(Number) });
    if (!cap.ok) expect(toError(cap.error)).toBeInstanceOf(ExplorationCapError);

    const plain = handleSolveRequest(request, {
      solve: () => {
        throw new RangeError('bad');
      },
    });
    if (plain.ok) throw new Error('expected an error response');
    const e = toError(plain.error);
    expect([e.name, e.message]).toEqual(['RangeError', 'bad']);

    const odd = handleSolveRequest(request, {
      solve: () => {
        throw 'odd';
      },
    });
    expect(odd).toEqual({ id: 7, ok: false, error: { name: 'Error', message: 'odd' }, elapsedMs: expect.any(Number) });
  });

  it('tags each response with its kind and the compute time', () => {
    const base = { id: 3, state: c.state, target: c.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: c.inventory, options: noDependence };
    let now = 100;
    const clock = () => (now += 7);
    const solved = handleSolveRequest({ ...base, kind: 'solve' }, {}, clock);
    if (!solved.ok || solved.kind !== 'solve') throw new Error('expected a solve response');
    expect(solved.elapsedMs).toBe(7);
    const checked = handleSolveRequest({ ...base, kind: 'dependence', main: mainOf(solved.result) }, {}, clock);
    expect(checked).toEqual({ id: 3, ok: true, kind: 'dependence', dependsOn: [], elapsedMs: 7 });
    expect(structuredClone(checked)).toEqual(checked);
  });

  it('passes the solve options to a solve unchanged', () => {
    const seen: unknown[] = [];
    const base = { id: 5, state: c.state, target: c.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: c.inventory };
    const options = { cap: 50, checkDependence: false };
    handleSolveRequest({ ...base, kind: 'solve', options }, {
      solve: (...args) => {
        seen.push(args[4]);
        return solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
      },
    });
    expect(seen).toEqual([options]);
  });

  it('round-trips both requests and their answers through structured cloning, with no plan origin', () => {
    const base = { state: c.state, target: c.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: c.inventory };
    const solveRequest: SolveRequest = { ...base, id: 8, kind: 'solve', options: noDependence };
    const solved = handleSolveRequest(structuredClone(solveRequest));
    if (!solved.ok || solved.kind !== 'solve') throw new Error('expected a solve response');
    const dependenceRequest: SolveRequest = { ...base, id: 9, kind: 'dependence', options: {}, main: mainOf(solved.result) };
    for (const request of [solveRequest, dependenceRequest]) expect(structuredClone(request)).toEqual(request);
    expect([solveRequest.options, dependenceRequest.options]).toEqual([{ checkDependence: false }, {}]);
    const checked = handleSolveRequest(structuredClone(dependenceRequest));
    expect(structuredClone(solved)).toEqual(solved);
    expect(structuredClone(checked)).toEqual(checked);
  });

  it('confirms a followed step through a worker with a plain solve of the new item', async () => {
    const boots = CASES.boots;
    const first = solve(boots.state, boots.target, DEFAULT_ASSUMPTIONS, boots.inventory, noDependence);
    const o = first.next?.analysis.outcomes[0];
    if (o === undefined) throw new Error('no outcome');
    const client = makeClient(() => fakePort());
    const confirmed = await client.solve(o.state, boots.target, DEFAULT_ASSUMPTIONS, boots.inventory, noDependence);
    expect(confirmed.policy?.origin).toEqual(o.state);
    expect(confirmed).toEqual(solve(o.state, boots.target, DEFAULT_ASSUMPTIONS, boots.inventory, noDependence));
    client.dispose();
  });

  it('passes only the cap to a dependence check', () => {
    const seen: unknown[] = [];
    const base = { id: 4, state: c.state, target: c.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: c.inventory };
    handleSolveRequest({ ...base, kind: 'dependence', options: { cap: 50, checkDependence: false }, main: { verdict: 'safe', next: null } }, {
      checkDependence: (...args) => {
        seen.push(args[4], args[5]);
        return [];
      },
    });
    expect(seen).toEqual([{ verdict: 'safe', next: null }, { cap: 50 }]);
  });

  it('carries a result that survives structured cloning unchanged', () => {
    const r = solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
    expect(structuredClone(r)).toEqual(r);
  });
});
