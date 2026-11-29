// The performance test: the main result of every regression case and probe
// (the dependence check off), timed in Node and held to the plan's targets.
// Timings vary by machine and load, so a figure fails only when it exceeds
// its target by more than PERF_MARGIN, and each figure is the best of
// RUNS solves. Under PERF=off (set by `test:coverage`, whose v8
// instrumentation distorts timings) the figures are logged only. The
// figures are recorded in README.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { ALL_CASES, ALL_PROBES, type RegressionCase } from './regressionCases.ts';
import { profileSolve, solve, SOLVE_PHASES, type PhaseTimes } from './solve.ts';

/** Target for the main result of each regression case, in milliseconds. */
const CASE_TARGET_MS = 1_000;
/** Target for the main result of each acceptance probe, in milliseconds. */
const PROBE_TARGET_MS = 4_000;
/** A figure fails when it exceeds its target by more than this factor. */
const PERF_MARGIN = 1.5;
/** Solves per figure; the fastest counts. */
const RUNS = 3;

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const ASSERT = env.PERF !== 'off';

interface Figure {
  verdict: string;
  ms: number;
  phases: PhaseTimes;
}

function measure(c: RegressionCase): Figure {
  let best: Figure | null = null;
  for (let run = 0; run < RUNS; run++) {
    const t0 = performance.now();
    const { result, phases } = profileSolve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
    const ms = performance.now() - t0;
    if (best === null || ms < best.ms) best = { verdict: result.verdict, ms, phases };
  }
  return best as Figure;
}

describe('solve performance', () => {
  it(`meets the targets: ${CASE_TARGET_MS} ms per regression case, ${PROBE_TARGET_MS} ms per probe (dependence check off)`, () => {
    const name = 44;
    const col = 13;
    const header = ['case'.padEnd(name), 'verdict'.padEnd(16), ...SOLVE_PHASES.map((p) => p.padStart(col)), 'total'.padStart(col), 'target'.padStart(col)].join(' ');
    const rows: string[] = [];
    const over: string[] = [];
    const entries = [...ALL_CASES.map((c) => ({ c, target: CASE_TARGET_MS })), ...ALL_PROBES.map((c) => ({ c, target: PROBE_TARGET_MS }))];
    for (const { c, target } of entries) {
      const f = measure(c);
      const cells = SOLVE_PHASES.map((p) => `${f.phases[p].toFixed(0)} ms`.padStart(col));
      rows.push([c.name.padEnd(name), f.verdict.padEnd(16), ...cells, `${f.ms.toFixed(0)} ms`.padStart(col), `${target} ms`.padStart(col)].join(' '));
      if (f.ms > target * PERF_MARGIN) over.push(`${c.name}: ${f.ms.toFixed(0)} ms > ${target} ms × ${PERF_MARGIN}`);
    }
    console.log([`solve time per case, best of ${RUNS} (dependence check off${ASSERT ? '' : '; PERF=off, not asserted'}):`, header, ...rows].join('\n'));
    if (ASSERT) expect(over).toEqual([]);
  }, 600_000);
});

describe('solve time with the dependence check', () => {
  it('is logged for every regression case', () => {
    const rows: string[] = [];
    for (const c of ALL_CASES) {
      const t0 = performance.now();
      const result = solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
      const ms = performance.now() - t0;
      rows.push(`${c.name.padEnd(44)} ${result.verdict.padEnd(16)} ${ms.toFixed(0).padStart(6)} ms`);
    }
    console.log(['solve time per regression case (dependence check included):', ...rows].join('\n'));
  }, 600_000);
});
