// The performance test: the main result of every regression case and probe
// (the dependence check off), timed in Node on the page's path (reporting
// progress to a no-op sink behind the worker's throttle) and held to the
// plan's targets,
// and `followPlan`, which runs on the page's main thread, along seeded walks
// of every case and probe with a followable verdict. The deferred
// dependence check is timed for every case and probe and logged only.
// Timings vary by machine and load, so a figure fails only when it exceeds
// its target by more than PERF_MARGIN, and each figure is the best of
// RUNS solves. Under PERF=off (set by `test:coverage`, whose v8
// instrumentation distorts timings) the figures are logged only. The
// figures are recorded in README.
//
// `KNOWN_OVER_TARGET` lists the entries whose figure is known to miss its
// target, with the reason; they are logged with the others and not
// asserted. Exactness is never traded for speed: a miss is recorded (in the
// plan's Notes and this list), not approximated away.
//
// The slowest main results are solved once more with an unthrottled
// progress sink, and the largest wall-clock gap without a report (from the
// start of the solve to its end) is held to `REPORT_GAP_TARGET_MS`, so the
// page never shows frozen progress for long.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { isGoalMet } from '../rules/target.ts';
import { makeRng } from '../test/prng.ts';
import { followPlan, type FollowedPlan } from './follow.ts';
import { ALL_CASES, ALL_PROBES, CASES, PROBES, type RegressionCase } from './regressionCases.ts';
import { throttleSink } from './progress.ts';
import { defaultClock } from './protocol.ts';
import { checkDependence, profileSolve, SOLVE_PHASES, type PhaseTimes } from './solve.ts';
import { drawOutcome } from './testFollow.ts';
import type { SolveResult } from './types.ts';

/** Target for the main result of each regression case, in milliseconds. */
const CASE_TARGET_MS = 1_000;
/** Target for the main result of each acceptance probe, in milliseconds. */
const PROBE_TARGET_MS = 4_000;
/** A figure fails when it exceeds its target by more than this factor. */
const PERF_MARGIN = 1.5;
/** Solves per figure; the fastest counts. */
const RUNS = 3;
/** Target for one `followPlan` call, in milliseconds: it runs in the page's outcome handler. */
const FOLLOW_TARGET_MS = 50;
/** Seeded walks per case for the `followPlan` timing, and steps per walk at most. */
const FOLLOW_SEEDS = [1, 2, 3, 4, 5];
const FOLLOW_MAX_STEPS = 30;
/** The entries whose progress-report gaps are measured: the slowest main results. */
const GAP_ENTRIES: readonly RegressionCase[] = [CASES.ring, CASES.rareRing, PROBES.emptyAmulet];
/** Largest wall-clock gap allowed between two raw progress reports of a main result, in milliseconds. */
const REPORT_GAP_TARGET_MS = 1_000;

/**
 * Entries known to miss their target. Under the kept-row model case 5's ring
 * and the empty-amulet probe have no safe route, so they take the risky path:
 * the graph with every action, and the success-probability iteration over it
 * (`planRisky`), which dominates (measured in Task 4 of the kept-row plan: about
 * 4.9 s and 27 s in all, of which `planRisky` about 4.0 s and 21.7 s).
 * Case 8's ring, added with the corrected Legendary rule, is the same ring
 * problem with a fourth unwanted affix: no safe route either, so the same
 * risky path.
 */
const KNOWN_OVER_TARGET: Readonly<Record<string, string>> = {
  '5 rare ring': 'risky path under the kept-row model (planRisky)',
  '8 rare ring, four affixes': 'risky path, like case 5 (planRisky)',
  'probe: empty amulet, four-affix target': 'risky path under the kept-row model (planRisky)',
};

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const ASSERT = env.PERF !== 'off';

interface Figure {
  verdict: string;
  ms: number;
  phases: PhaseTimes;
}

/** Main results by case name, kept for the `followPlan` walks. */
const mainResults = new Map<string, SolveResult>();

function measure(c: RegressionCase): Figure {
  let best: Figure | null = null;
  for (let run = 0; run < RUNS; run++) {
    const t0 = performance.now();
    // As in the worker: the reports go through the throttle (one sink per request).
    const progress = throttleSink(() => {}, defaultClock);
    const { result, phases } = profileSolve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { progress });
    const ms = performance.now() - t0;
    mainResults.set(c.name, result);
    if (best === null || ms < best.ms) best = { verdict: result.verdict, ms, phases };
  }
  return best as Figure;
}

function mainResult(c: RegressionCase): SolveResult {
  const known = mainResults.get(c.name);
  if (known !== undefined) return known;
  const { result } = profileSolve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory);
  mainResults.set(c.name, result);
  return result;
}

interface FollowFigure {
  calls: number;
  maxMs: number;
}

/** Every `followPlan` call along seeded walks that chain followed results, each timed as the best of RUNS. */
function measureFollow(c: RegressionCase, result: SolveResult): FollowFigure {
  let calls = 0;
  let maxMs = 0;
  for (const seed of FOLLOW_SEEDS) {
    const rng = makeRng(seed);
    let prev: FollowedPlan = { target: c.target, assumptions: DEFAULT_ASSUMPTIONS, result };
    for (let step = 0; step < FOLLOW_MAX_STEPS; step++) {
      const o = drawOutcome(prev.result, rng);
      if (o === null || isGoalMet(o.state, c.target)) break;
      let best = Infinity;
      let next: SolveResult | null = null;
      for (let run = 0; run < RUNS; run++) {
        const t0 = performance.now();
        next = followPlan(prev, o.state, c.inventory);
        best = Math.min(best, performance.now() - t0);
      }
      calls++;
      maxMs = Math.max(maxMs, best);
      if (next === null) break;
      prev = { ...prev, result: next };
    }
  }
  return { calls, maxMs };
}

describe('solve performance', () => {
  it(`meets the targets: ${CASE_TARGET_MS} ms per regression case, ${PROBE_TARGET_MS} ms per probe (dependence check off)`, () => {
    const name = 44;
    const col = 13;
    const header = ['case'.padEnd(name), 'verdict'.padEnd(16), ...SOLVE_PHASES.map((p) => p.padStart(col)), 'total'.padStart(col), 'target'.padStart(col)].join(' ');
    const rows: string[] = [];
    const over: string[] = [];
    const knownOver: string[] = [];
    const entries = [...ALL_CASES.map((c) => ({ c, target: CASE_TARGET_MS })), ...ALL_PROBES.map((c) => ({ c, target: PROBE_TARGET_MS }))];
    // Every known miss names an entry, so the list cannot outlive its cases.
    for (const known of Object.keys(KNOWN_OVER_TARGET)) expect(entries.map((e) => e.c.name)).toContain(known);
    for (const { c, target } of entries) {
      const f = measure(c);
      const cells = SOLVE_PHASES.map((p) => `${f.phases[p].toFixed(0)} ms`.padStart(col));
      rows.push([c.name.padEnd(name), f.verdict.padEnd(16), ...cells, `${f.ms.toFixed(0)} ms`.padStart(col), `${target} ms`.padStart(col)].join(' '));
      if (f.ms > target * PERF_MARGIN) {
        const line = `${c.name}: ${f.ms.toFixed(0)} ms > ${target} ms × ${PERF_MARGIN}`;
        const known = KNOWN_OVER_TARGET[c.name];
        if (known === undefined) over.push(line);
        else knownOver.push(`${line} (known: ${known})`);
      }
    }
    console.log(
      [`solve time per case, best of ${RUNS} (dependence check off${ASSERT ? '' : '; PERF=off, not asserted'}):`, header, ...rows, ...knownOver].join('\n'),
    );
    if (ASSERT) expect(over).toEqual([]);
  }, 600_000);
});

/** The largest wall-clock gap of a main result without a progress report, the solve's start and end included. */
function largestReportGap(c: RegressionCase): { gapMs: number; reports: number } {
  const times: number[] = [];
  const t0 = performance.now();
  profileSolve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { progress: () => times.push(performance.now()) });
  const marks = [t0, ...times, performance.now()];
  let gapMs = 0;
  for (let i = 1; i < marks.length; i++) gapMs = Math.max(gapMs, (marks[i] as number) - (marks[i - 1] as number));
  return { gapMs, reports: times.length };
}

describe('progress report gaps', () => {
  it(`stay under ${REPORT_GAP_TARGET_MS} ms on the slowest main results (unthrottled sink)`, () => {
    const rows: string[] = [];
    const over: string[] = [];
    for (const c of GAP_ENTRIES) {
      const { gapMs, reports } = largestReportGap(c);
      rows.push(`${c.name.padEnd(44)} ${String(reports).padStart(6)} reports, largest gap ${gapMs.toFixed(0).padStart(5)} ms`);
      if (gapMs >= REPORT_GAP_TARGET_MS) over.push(`${c.name}: ${gapMs.toFixed(0)} ms`);
    }
    console.log([`largest gap between raw progress reports${ASSERT ? '' : ' (PERF=off, not asserted)'}:`, ...rows].join('\n'));
    if (ASSERT) expect(over).toEqual([]);
  }, 600_000);
});

describe('time of the deferred dependence check', () => {
  it('is logged for every regression case and probe', () => {
    const rows: string[] = [];
    for (const c of [...ALL_CASES, ...ALL_PROBES]) {
      const result = mainResult(c);
      const main = { verdict: result.verdict, next: result.next?.action ?? null };
      const t0 = performance.now();
      const dependsOn = checkDependence(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, main);
      const ms = performance.now() - t0;
      rows.push(`${c.name.padEnd(44)} ${result.verdict.padEnd(16)} ${ms.toFixed(0).padStart(6)} ms  depends on: ${dependsOn.join(', ') || 'nothing'}`);
    }
    console.log(['dependence check time per case and probe (the separate request the page sends after the main result):', ...rows].join('\n'));
  }, 600_000);
});

describe('followPlan performance', () => {
  it(`stays within ${FOLLOW_TARGET_MS} ms per call along seeded walks of every case and followable probe`, () => {
    const rows: string[] = [];
    const over: string[] = [];
    let walked = 0;
    for (const c of [...ALL_CASES, ...ALL_PROBES]) {
      const result = mainResult(c);
      if (result.verdict !== 'safe' && result.verdict !== 'safeNeedsPrisms') {
        rows.push(`${c.name.padEnd(44)} ${result.verdict.padEnd(16)} not followed`);
        continue;
      }
      const f = measureFollow(c, result);
      walked++;
      rows.push(`${c.name.padEnd(44)} ${result.verdict.padEnd(16)} ${String(f.calls).padStart(4)} calls, max ${f.maxMs.toFixed(1).padStart(6)} ms`);
      if (f.maxMs > FOLLOW_TARGET_MS * PERF_MARGIN) over.push(`${c.name}: ${f.maxMs.toFixed(1)} ms > ${FOLLOW_TARGET_MS} ms × ${PERF_MARGIN}`);
    }
    console.log([`followPlan time per call, best of ${RUNS}, maximum per case${ASSERT ? '' : ' (PERF=off, not asserted)'}:`, ...rows].join('\n'));
    expect(walked).toBeGreaterThan(0);
    if (ASSERT) expect(over).toEqual([]);
  }, 600_000);
});
