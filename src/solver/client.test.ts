import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { item, target } from '../rules/testUtil.ts';
import { createSolverClient, defaultWorkerPort, formatRequestLog, type RequestLog, type WorkerPort } from './client.ts';
import { ExplorationCapError } from './explore.ts';
import { handleSolveRequest, toError, type ProgressMessage, type SolveRequest, type WorkerMessage } from './protocol.ts';
import type { SolveProgress } from './progress.ts';
import { CASES } from './regressionCases.ts';
import { checkDependence, NO_RECIPE_SHAPE, solve } from './solve.ts';
import { runSplit } from './testExactness.ts';
import type { SolveResult } from './types.ts';
import { testTimeout } from './testTimeouts.ts';

const c = CASES.axe;

/** A safe axe whose recipe changes without the families rule: its dependence check names `families`. */
const familyDependent = { state: item('Axe', ['Strength', 'Life On Hit']), target: target('Strength', 'Weapon Damage', 'Maximum Life'), inventory: {} };

/**
 * A fake worker: answers asynchronously through structured cloning, like a
 * real one. `load` fails before it loads, `crash` fails on the first request
 * after it loaded; `stray` first answers for a request id it was never
 * given. `crash()` reports a failure at any time, even after `terminate`.
 * `progress` posts the requests' progress messages, like the worker does.
 */
function fakePort(options: { fail?: 'load' | 'crash'; stray?: boolean; progress?: boolean } = {}): WorkerPort & { posted: SolveRequest[]; terminated: boolean; crash(): void } {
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
          const post = (m: WorkerMessage): void => onMessage?.(structuredClone(m));
          post(options.progress === true ? handleSolveRequest(r, {}, undefined, post) : handleSolveRequest(r));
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

/**
 * A worker driven by hand: it records what is posted, and the test sends
 * its messages (structured-cloned) and failures.
 */
function manualPort(): WorkerPort & { posted: SolveRequest[]; terminated: boolean; send(message: WorkerMessage): void; fail(error: Error): void } {
  let onMessage: ((m: WorkerMessage) => void) | null = null;
  let onError: ((e: Error) => void) | null = null;
  const port = {
    posted: [] as SolveRequest[],
    terminated: false,
    post(request: SolveRequest) {
      port.posted.push(structuredClone(request));
    },
    listen(m: (m: WorkerMessage) => void, e: (e: Error) => void) {
      onMessage = m;
      onError = e;
    },
    terminate() {
      port.terminated = true;
    },
    send(message: WorkerMessage) {
      onMessage?.(structuredClone(message));
    },
    fail(error: Error) {
      onError?.(error);
    },
  };
  return port;
}

/** A progress snapshot told apart by its state count. */
const snapshot = (states: number): SolveProgress => ({ stage: 'safeSearch', states, pass: null, chanceAtLeast: null, alternative: null });

const noDependence = { checkDependence: false };

const noop = (): void => {};

/** Lets the client post what the current task asked for (it posts after the task). */
const dispatched = (): Promise<void> => Promise.resolve();

/** A client with the request log silenced (or collected). */
function makeClient(makePort?: () => WorkerPort | null, log: (entry: RequestLog) => void = noop) {
  return createSolverClient(makePort, { log });
}

/** The main result a dependence request compares against. */
const mainOf = (r: SolveResult) => ({ verdict: r.verdict, shape: r.shape });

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

  it('gives the same verdict and list shape for a solve with the check off as with it on', async () => {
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
    const running = client.dependence(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory, { verdict: 'safe', shape: [] }, {}, controller.signal);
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
    expect(await client.dependence(k.state, k.target, DEFAULT_ASSUMPTIONS, {}, { verdict: 'safe', shape: [] }, { cap: 10 })).toEqual([
      'families',
      'chaoticDestination',
    ]);
  });
});

describe('progress', () => {
  it('passes the running request\'s progress reports to its callback, and gives the same result', async () => {
    const client = makeClient(() => fakePort({ progress: true }));
    const solved: SolveProgress[] = [];
    const r = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence, undefined, (p) => solved.push(p));
    expect(r).toEqual(solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence));
    // The first report is posted at once, so it names the first stage.
    expect(solved[0]?.stage).toBe('safeSearch');
    const checked: SolveProgress[] = [];
    const dependsOn = await client.dependence(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, mainOf(r), {}, undefined, (p) => checked.push(p));
    expect(dependsOn).toEqual(checkDependence(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, mainOf(r)));
    expect(checked[0]?.alternative).toMatchObject({ index: 1 });
  });

  it('drops progress for a queued, unknown or settled request', async () => {
    const port = manualPort();
    const client = makeClient(() => port);
    const seenA: SolveProgress[] = [];
    const seenB: SolveProgress[] = [];
    const a = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence, undefined, (p) => seenA.push(p));
    const b = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence, undefined, (p) => seenB.push(p));
    await dispatched();
    const [requestA] = port.posted;
    if (requestA === undefined) throw new Error('nothing posted');
    // Ids are given in order, so the queued request's id is the next one.
    const idB = requestA.id + 1;
    port.send({ id: idB, progress: snapshot(1) });
    port.send({ id: 999, progress: snapshot(2) });
    port.send({ id: requestA.id, progress: snapshot(3) });
    expect([seenA, seenB]).toEqual([[snapshot(3)], []]);
    port.send(handleSolveRequest(requestA));
    expect((await a).verdict).toBe('safe');
    // A settled: its late report is dropped; B now runs and gets its own.
    expect(port.posted.map((r) => r.id)).toEqual([requestA.id, idB]);
    port.send({ id: requestA.id, progress: snapshot(4) });
    port.send({ id: idB, progress: snapshot(5) });
    expect([seenA, seenB]).toEqual([[snapshot(3)], [snapshot(5)]]);
    const requestB = port.posted[1];
    if (requestB === undefined) throw new Error('B not posted');
    port.send(handleSolveRequest(requestB));
    await b;
    port.send({ id: idB, progress: snapshot(6) });
    expect(seenB).toEqual([snapshot(5)]);
  });

  it('drops progress from a worker replaced by a cancel, so it never reaches the next request', async () => {
    const ports: ReturnType<typeof manualPort>[] = [];
    const client = makeClient(() => {
      const p = manualPort();
      ports.push(p);
      return p;
    });
    const seenA: SolveProgress[] = [];
    const seenB: SolveProgress[] = [];
    const controller = new AbortController();
    const a = client.solve(CASES.ring.state, CASES.ring.target, DEFAULT_ASSUMPTIONS, {}, noDependence, controller.signal, (p) => seenA.push(p));
    const b = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence, undefined, (p) => seenB.push(p));
    await dispatched();
    const [old] = ports;
    const requestA = old?.posted[0];
    if (old === undefined || requestA === undefined) throw new Error('nothing posted');
    controller.abort();
    await expect(a).rejects.toMatchObject({ name: 'AbortError' });
    expect(old.terminated).toBe(true);
    const fresh = ports[1];
    const requestB = fresh?.posted[0];
    if (fresh === undefined || requestB === undefined) throw new Error('B not posted to a fresh worker');
    // The replaced worker still reports, for the cancelled request and for the next one's id.
    old.send({ id: requestA.id, progress: snapshot(1) });
    old.send({ id: requestB.id, progress: snapshot(2) });
    expect([seenA, seenB]).toEqual([[], []]);
    fresh.send({ id: requestB.id, progress: snapshot(3) });
    expect(seenB).toEqual([snapshot(3)]);
    fresh.send(handleSolveRequest(requestB));
    expect((await b).verdict).toBe('safe');
  });

  it('takes a progress message as a sign the worker loaded', async () => {
    const ports: ReturnType<typeof manualPort>[] = [];
    const client = makeClient(() => {
      const p = manualPort();
      ports.push(p);
      return p;
    });
    const a = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    await dispatched();
    const [port] = ports;
    const request = port?.posted[0];
    if (port === undefined || request === undefined) throw new Error('nothing posted');
    // No `ready` came, only progress: a later failure is a crash, not a load failure.
    port.send({ id: request.id, progress: snapshot(1) });
    port.fail(new Error('out of memory'));
    await expect(a).rejects.toThrow('out of memory');
    // The next request goes to a fresh worker, not to the thread.
    const next = client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence);
    await dispatched();
    expect(ports).toHaveLength(2);
    const nextRequest = ports[1]?.posted[0];
    if (nextRequest === undefined) throw new Error('not posted to a fresh worker');
    ports[1]?.send(handleSolveRequest(nextRequest));
    expect((await next).verdict).toBe('safe');
  });

  it('reports nothing on the calling thread', async () => {
    const client = makeClient();
    const seen: SolveProgress[] = [];
    const r = await client.solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, noDependence, undefined, (p) => seen.push(p));
    expect(r.verdict).toBe('safe');
    expect(seen).toEqual([]);
  });
});

describe('request log', () => {
  it('receives one entry per settled request, with its kind, verdict and timings', async () => {
    const entries: RequestLog[] = [];
    const client = makeClient(() => fakePort(), (e) => entries.push(e));
    const f = familyDependent;
    const main = await client.solve(f.state, f.target, DEFAULT_ASSUMPTIONS, f.inventory, noDependence);
    await client.dependence(f.state, f.target, DEFAULT_ASSUMPTIONS, f.inventory, mainOf(main));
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
    // The axe's recipe changes without the families rule.
    expect(entries[1]?.dependsOn).toEqual(['families']);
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

  it('posts the progress a failing request reported before its error response, tagged with its id', () => {
    const request: SolveRequest = { id: 11, kind: 'solve', state: c.state, target: c.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: {}, options: {} };
    const reported: SolveProgress = { stage: 'allRoutes', states: 1024, pass: null, chanceAtLeast: null, alternative: null };
    const messages: ProgressMessage[] = [];
    const response = handleSolveRequest(
      request,
      {
        solve: (...args) => {
          args[4]?.progress?.(reported);
          throw new ExplorationCapError(5);
        },
      },
      () => 0,
      (m) => messages.push(m),
    );
    expect(messages).toEqual([{ id: 11, progress: reported }]);
    expect(response).toEqual({ id: 11, ok: false, error: { name: 'ExplorationCapError', message: expect.any(String), cap: 5 }, elapsedMs: 0 });
  });

  it('tags each response with its kind and the compute time', () => {
    const f = familyDependent;
    const base = { id: 3, state: f.state, target: f.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: f.inventory, options: noDependence };
    let now = 100;
    const clock = () => (now += 7);
    const solved = handleSolveRequest({ ...base, kind: 'solve' }, {}, clock);
    if (!solved.ok || solved.kind !== 'solve') throw new Error('expected a solve response');
    expect(solved.elapsedMs).toBe(7);
    const checked = handleSolveRequest({ ...base, kind: 'dependence', main: mainOf(solved.result) }, {}, clock);
    expect(checked).toEqual({ id: 3, ok: true, kind: 'dependence', dependsOn: ['families'], elapsedMs: 7 });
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

  it('round-trips both requests and their answers through structured cloning', () => {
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

  it('passes only the cap to a dependence check', () => {
    const seen: unknown[] = [];
    const base = { id: 4, state: c.state, target: c.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: c.inventory };
    handleSolveRequest({ ...base, kind: 'dependence', options: { cap: 50, checkDependence: false }, main: { verdict: 'safe', shape: [] } }, {
      checkDependence: (...args) => {
        seen.push(args[4], args[5]);
        return [];
      },
    });
    expect(seen).toEqual([{ verdict: 'safe', shape: [] }, { cap: 50 }]);
  });

  it('posts progress messages with the request id, the first at once, then at most one per 100 ms', () => {
    const request: SolveRequest = { id: 7, kind: 'solve', state: c.state, target: c.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: c.inventory, options: noDependence };
    let now = 0;
    const times = [0, 30, 99, 100, 150, 205, 205, 400];
    const messages: ProgressMessage[] = [];
    const response = handleSolveRequest(
      request,
      {
        solve: (state, target, assumptions, inventory, options) => {
          for (const [k, t] of times.entries()) {
            now = t;
            options?.progress?.(snapshot(k));
          }
          return solve(state, target, assumptions, inventory, noDependence);
        },
      },
      () => now,
      (m) => messages.push(m),
    );
    expect(response.ok).toBe(true);
    expect(messages).toEqual([
      { id: 7, progress: snapshot(0) },
      { id: 7, progress: snapshot(3) },
      { id: 7, progress: snapshot(5) },
      { id: 7, progress: snapshot(7) },
    ]);
    expect(structuredClone(messages)).toEqual(messages);
  });

  it('returns the same response with a progress sink as without, for both kinds', () => {
    const base = { id: 6, state: c.state, target: c.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: c.inventory };
    const solveRequest: SolveRequest = { ...base, kind: 'solve', options: noDependence };
    const clock = () => 0;
    const messages: ProgressMessage[] = [];
    const plain = handleSolveRequest(solveRequest, {}, clock);
    const reporting = handleSolveRequest(solveRequest, {}, clock, (m) => messages.push(m));
    expect(reporting).toEqual(plain);
    // The clock stands still, so only the first report is posted, at once.
    expect(messages).toEqual([{ id: 6, progress: expect.objectContaining({ stage: 'safeSearch' }) }]);
    if (!plain.ok || plain.kind !== 'solve') throw new Error('expected a solve response');
    const dependenceRequest: SolveRequest = { ...base, kind: 'dependence', options: {}, main: mainOf(plain.result) };
    const checked: ProgressMessage[] = [];
    expect(handleSolveRequest(dependenceRequest, {}, clock, (m) => checked.push(m))).toEqual(handleSolveRequest(dependenceRequest, {}, clock));
    expect(checked).toEqual([{ id: 6, progress: expect.objectContaining({ alternative: expect.objectContaining({ index: 1 }) }) }]);
  });

  it(
    'keeps the printed recipe, its shape and the reference through the worker round trip',
    () => {
      const k = CASES.rareRing;
      const direct = solve(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory, noDependence);
      const recipe = direct.recipe;
      if (recipe === null) throw new Error('no recipe');
      expect(recipe.steps.length).toBeGreaterThan(0);
      expect(direct.shape.length).toBe(recipe.steps.length + recipe.omittedSteps);
      expect(direct.reference).not.toBeNull();
      expect(direct.noRecipe).toBe(false);
      const request: SolveRequest = { id: 12, kind: 'solve', state: k.state, target: k.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: k.inventory, options: noDependence };
      const response = structuredClone(handleSolveRequest(structuredClone(request)));
      if (!response.ok || response.kind !== 'solve') throw new Error('expected a solve response');
      expect(response.result).toEqual(direct);
    },
    testTimeout(60_000),
  );

  it('carries a no-recipe result as plain data, not as an error', () => {
    const k = CASES.rareRing;
    const noRecipe: SolveResult = {
      ...solve(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory, noDependence),
      verdict: 'risky',
      recipe: null,
      shape: [...NO_RECIPE_SHAPE],
      materials: null,
      successChance: 0,
      prismShortfalls: [],
      reference: { verdict: 'risky', successChance: 0.8 },
      noRecipe: true,
    };
    const request: SolveRequest = { id: 13, kind: 'solve', state: k.state, target: k.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: k.inventory, options: noDependence };
    const response = structuredClone(handleSolveRequest(structuredClone(request), { solve: () => noRecipe }));
    expect(response).toMatchObject({ ok: true, kind: 'solve', result: noRecipe });
    if (!response.ok || response.kind !== 'solve') throw new Error('expected a solve response');
    expect(response.result).toEqual(noRecipe);
    // The dependence request carries the no-recipe shape as plain data too.
    const seen: unknown[] = [];
    handleSolveRequest(structuredClone({ ...request, kind: 'dependence' as const, main: { verdict: noRecipe.verdict, shape: noRecipe.shape } }), {
      checkDependence: (_s, _t, _a, _i, main) => {
        seen.push(main);
        return [];
      },
    });
    expect(seen).toEqual([{ verdict: 'risky', shape: ['noRecipe'] }]);
  });

  it(
    'gives the same list and dependence through the split path as a direct solve',
    () => {
      for (const k of [CASES.pants, CASES.axeEnchantedNoAdept, CASES.boots]) {
        const input = { state: k.state, target: k.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: k.inventory, checkDependence: true, cap: null };
        const split = runSplit(input);
        const direct = solve(k.state, k.target, DEFAULT_ASSUMPTIONS, k.inventory);
        expect(split, k.name).toEqual(direct);
        expect(split.recipe, k.name).not.toBeNull();
      }
    },
    testTimeout(60_000),
  );

  it('carries a result that survives structured cloning unchanged', () => {
    const r = solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
    expect(structuredClone(r)).toEqual(r);
  });
});
