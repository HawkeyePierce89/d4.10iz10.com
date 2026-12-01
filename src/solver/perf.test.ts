// The performance test: the main result of every regression case and probe
// (the dependence check off), timed in Node on the page's path (reporting
// progress to a no-op sink behind the worker's throttle) and held to the
// plan's targets. The timed solve includes the recipe search (the `recipe`
// phase); the figure without it (the total less that phase: the reference
// solve) is logged too. The deferred dependence check is timed for every
// case and probe and logged only.
// Timings vary by machine and load, so a figure fails only when it exceeds
// its target by more than PERF_MARGIN, and each figure is the best of
// RUNS solves. Under PERF=off (set by `test:coverage`, whose v8
// instrumentation distorts timings) the figures are logged only. The
// figures are recorded in README.
//
// The recipe-cost rule: an entry whose reference solve meets its target must
// meet it with the recipe search too; a miss the search causes is fixed by
// optimising the search (candidate order, memo, bounds), never approximated
// and never listed as a known miss. `KNOWN_OVER_TARGET` lists only the
// entries that miss their target even without the search, with the reason;
// they are logged with the others and not asserted. Exactness is never
// traded for speed: a miss is recorded (in the plan's Notes and this list),
// not approximated away.
//
// The slowest main results are solved once more with an unthrottled
// progress sink, and the largest wall-clock gap without a report (from the
// start of the solve to its end, the `recipe` stage included) is held to
// `REPORT_GAP_TARGET_MS`, so the page never shows frozen progress for long.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { ALL_CASES, ALL_PROBES, CASES, PROBES, type RegressionCase } from './regressionCases.ts';
import { throttleSink } from './progress.ts';
import { defaultClock } from './protocol.ts';
import { checkDependence, profileSolve, SOLVE_PHASES, type PhaseTimes } from './solve.ts';
import type { SolveResult } from './types.ts';
import { testTimeout } from './testTimeouts.ts';

/** Target for the main result of each regression case, in milliseconds. */
const CASE_TARGET_MS = 1_000;
/** Target for the main result of each acceptance probe, in milliseconds. */
const PROBE_TARGET_MS = 4_000;
/** A figure fails when it exceeds its target by more than this factor. */
const PERF_MARGIN = 1.5;
/** Solves per figure; the fastest counts. */
const RUNS = 3;
/** The entries whose progress-report gaps are measured: the slowest main results. */
const GAP_ENTRIES: readonly RegressionCase[] = [CASES.ring, CASES.rareRing, PROBES.emptyAmulet];
/** Largest wall-clock gap allowed between two raw progress reports of a main result, in milliseconds. */
const REPORT_GAP_TARGET_MS = 1_000;

/**
 * Entries known to miss their target, even without the recipe search. Case
 * 5's ring, case 8's ring (the same ring problem with a fourth unwanted
 * affix) and the empty-amulet probe have no safe route, so they take the
 * risky path: the graph with every action, and the success-probability
 * iteration over it (`planRisky`), which dominates the reference solve.
 * Measured with the recipe model (Task 6 of the recipe plan, best of 3; the
 * phases explore, planSafe, planRisky, recipe): case 5 4.28 s (0.49, 0.06,
 * 2.40, 1.33), case 8 3.89 s (0.41, 0.05, 2.07, 1.35), the empty amulet
 * 7.82 s (1.19, 0.14, 5.14, 1.35). Without the recipe search they take
 * 2.95 s, 2.54 s and 6.47 s, over the limit already.
 */
const KNOWN_OVER_TARGET: Readonly<Record<string, string>> = {
  '5 rare ring': 'risky path (planRisky about 2.4 s of 3.0 s without the recipe search); the recipe search adds about 1.3 s',
  '8 rare ring, four affixes': 'risky path, like case 5 (planRisky about 2.1 s of 2.5 s without the recipe search); the recipe search adds about 1.35 s',
  'probe: empty amulet, four-affix target': 'risky path (planRisky about 5.1 s of 6.5 s without the recipe search); the recipe search adds about 1.35 s',
};

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const ASSERT = env.PERF !== 'off';

interface Figure {
  verdict: string;
  ms: number;
  phases: PhaseTimes;
}

/** Main results by case name, kept for the dependence-check timing. */
const mainResults = new Map<string, SolveResult>();

/** The best of RUNS main solves of an entry. */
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

describe('solve performance', () => {
  it(`meets the targets: ${CASE_TARGET_MS} ms per regression case, ${PROBE_TARGET_MS} ms per probe (dependence check off, recipe search included)`, () => {
    const name = 44;
    const col = 13;
    const header = [
      'case'.padEnd(name),
      'verdict'.padEnd(16),
      ...SOLVE_PHASES.map((p) => p.padStart(col)),
      'total'.padStart(col),
      'no recipe'.padStart(col),
      'target'.padStart(col),
    ].join(' ');
    const rows: string[] = [];
    const over: string[] = [];
    const knownOver: string[] = [];
    const notKnown: string[] = [];
    const entries = [...ALL_CASES.map((c) => ({ c, target: CASE_TARGET_MS })), ...ALL_PROBES.map((c) => ({ c, target: PROBE_TARGET_MS }))];
    // Every known miss names an entry, so the list cannot outlive its cases.
    for (const known of Object.keys(KNOWN_OVER_TARGET)) expect(entries.map((e) => e.c.name)).toContain(known);
    for (const { c, target } of entries) {
      const f = measure(c);
      // The reference solve: the same solve less its recipe search.
      const bare = { ms: f.ms - f.phases.recipe };
      const limit = target * PERF_MARGIN;
      const cells = SOLVE_PHASES.map((p) => `${f.phases[p].toFixed(0)} ms`.padStart(col));
      rows.push(
        [
          c.name.padEnd(name),
          f.verdict.padEnd(16),
          ...cells,
          `${f.ms.toFixed(0)} ms`.padStart(col),
          `${bare.ms.toFixed(0)} ms`.padStart(col),
          `${target} ms`.padStart(col),
        ].join(' '),
      );
      const known = KNOWN_OVER_TARGET[c.name];
      if (f.ms > limit) {
        const line = `${c.name}: ${f.ms.toFixed(0)} ms (${bare.ms.toFixed(0)} ms without the recipe search) > ${target} ms × ${PERF_MARGIN}`;
        // Only a miss without the recipe search may be known; one the search causes is optimised away.
        if (known === undefined || bare.ms <= limit) over.push(line);
        else knownOver.push(`${line} (known: ${known})`);
      } else if (known !== undefined) notKnown.push(`${c.name}: ${f.ms.toFixed(0)} ms, within ${target} ms × ${PERF_MARGIN}, but listed as a known miss`);
    }
    console.log(
      [
        `solve time per case, best of ${RUNS} (dependence check off; "total" with the recipe search, "no recipe" without its phase${ASSERT ? '' : '; PERF=off, not asserted'}):`,
        header,
        ...rows,
        ...knownOver,
        ...notKnown,
      ].join('\n'),
    );
    if (ASSERT) expect(over).toEqual([]);
  }, testTimeout(600_000));
});

/**
 * The largest wall-clock gap of a main result without a progress report, the
 * solve's start and end included, and the stages that reported.
 */
function largestReportGap(c: RegressionCase): { gapMs: number; reports: number; stages: Set<string> } {
  const times: number[] = [];
  const stages = new Set<string>();
  const t0 = performance.now();
  profileSolve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, {
    progress: (p) => {
      times.push(performance.now());
      stages.add(p.stage);
    },
  });
  const marks = [t0, ...times, performance.now()];
  let gapMs = 0;
  for (let i = 1; i < marks.length; i++) gapMs = Math.max(gapMs, (marks[i] as number) - (marks[i - 1] as number));
  return { gapMs, reports: times.length, stages };
}

describe('progress report gaps', () => {
  it(`stay under ${REPORT_GAP_TARGET_MS} ms on the slowest main results, the recipe stage included (unthrottled sink)`, () => {
    const rows: string[] = [];
    const over: string[] = [];
    for (const c of GAP_ENTRIES) {
      const { gapMs, reports, stages } = largestReportGap(c);
      // The recipe search reports too, so its stretch is part of the measured gaps.
      expect(stages.has('recipe'), c.name).toBe(true);
      rows.push(`${c.name.padEnd(44)} ${String(reports).padStart(6)} reports, largest gap ${gapMs.toFixed(0).padStart(5)} ms`);
      if (gapMs >= REPORT_GAP_TARGET_MS) over.push(`${c.name}: ${gapMs.toFixed(0)} ms`);
    }
    console.log([`largest gap between raw progress reports${ASSERT ? '' : ' (PERF=off, not asserted)'}:`, ...rows].join('\n'));
    if (ASSERT) expect(over).toEqual([]);
  }, testTimeout(600_000));
});

describe('time of the deferred dependence check', () => {
  it('is logged for every regression case and probe', () => {
    const rows: string[] = [];
    for (const c of [...ALL_CASES, ...ALL_PROBES]) {
      const result = mainResult(c);
      const main = { verdict: result.verdict, shape: result.shape };
      const t0 = performance.now();
      const dependsOn = checkDependence(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, main);
      const ms = performance.now() - t0;
      rows.push(`${c.name.padEnd(44)} ${result.verdict.padEnd(16)} ${ms.toFixed(0).padStart(6)} ms  depends on: ${dependsOn.join(', ') || 'nothing'}`);
    }
    console.log(['dependence check time per case and probe (the separate request the page sends after the main result):', ...rows].join('\n'));
  }, testTimeout(600_000));
});
