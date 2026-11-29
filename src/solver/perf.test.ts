// Solve time of each regression case in Node, logged. The plan's bound for
// staying on the main thread was about 100 ms; the larger cases take
// seconds, so the page plans through a module Web Worker (client.ts).
// Timings vary by machine, so only a generous ceiling is asserted; the
// figures are recorded in README.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { ALL_CASES, ALL_PROBES } from './regressionCases.ts';
import { profileSolve, solve, SOLVE_PHASES } from './solve.ts';

/** Main-thread budget from the plan, in milliseconds. */
const MAIN_THREAD_BUDGET_MS = 100;
/** A hang guard, not a target. */
const CEILING_MS = 60_000;

function timed<T>(f: () => T): [T, number] {
  const t0 = performance.now();
  const value = f();
  return [value, performance.now() - t0];
}

describe('solve time', () => {
  it('is measured for every regression case', () => {
    const rows: string[] = [];
    let slowest = 0;
    for (const c of ALL_CASES) {
      const [full, ms] = timed(() => solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory));
      const [, single] = timed(() => solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false }));
      slowest = Math.max(slowest, ms);
      rows.push(`${c.name.padEnd(42)} ${full.verdict.padEnd(16)} ${ms.toFixed(0).padStart(6)} ms (single solve ${single.toFixed(0)} ms)`);
      expect(ms).toBeLessThan(CEILING_MS);
    }
    console.log(['solve time per regression case (dependence checks included):', ...rows].join('\n'));
    console.log(`slowest ${slowest.toFixed(0)} ms; main-thread budget ${MAIN_THREAD_BUDGET_MS} ms → ${slowest > MAIN_THREAD_BUDGET_MS ? 'Web Worker' : 'main thread'}`);
  }, 300_000);
});

describe('solve phases', () => {
  it('are timed for every regression case and probe, without the dependence check', () => {
    const name = 44;
    const col = 13;
    const header = ['case'.padEnd(name), 'verdict'.padEnd(16), ...SOLVE_PHASES.map((p) => p.padStart(col)), 'total'.padStart(col)].join(' ');
    const rows: string[] = [];
    for (const c of [...ALL_CASES, ...ALL_PROBES]) {
      const t0 = performance.now();
      const { result, phases } = profileSolve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
      const total = performance.now() - t0;
      const cells = SOLVE_PHASES.map((p) => `${phases[p].toFixed(0)} ms`.padStart(col));
      rows.push([c.name.padEnd(name), result.verdict.padEnd(16), ...cells, `${total.toFixed(0)} ms`.padStart(col)].join(' '));
      expect(total).toBeLessThan(CEILING_MS);
    }
    console.log(['solve phases per case (dependence check off):', header, ...rows].join('\n'));
  }, 300_000);
});
