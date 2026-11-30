// The performance test: the main result of every regression case and probe
// (the dependence check off), timed in Node on the page's path (reporting
// progress to a no-op sink behind the worker's throttle) and held to the
// plan's targets. The timed solve includes the choice of the printed route
// (`selectStrategy`, `STRATEGY_SEARCH_BUDGET` candidate evaluations). Each
// entry is also timed without that choice (a budget of 1: π* compiled only),
// and both figures are logged. The deferred dependence check is timed for
// every case and probe and logged only.
// Timings vary by machine and load, so a figure fails only when it exceeds
// its target by more than PERF_MARGIN, and each figure is the best of
// RUNS solves. Under PERF=off (set by `test:coverage`, whose v8
// instrumentation distorts timings) the figures are logged only. The
// figures are recorded in README.
//
// The selection-cost rule: an entry that meets its target without the
// selection must meet it with the selection too; if the selection pushes it
// over, `STRATEGY_SEARCH_BUDGET` is lowered by evaluation count, never the
// entry listed as a known miss. `KNOWN_OVER_TARGET` lists only the entries
// that miss their target even without the selection, with the reason; they
// are logged with the others and not asserted. Exactness is never traded for
// speed: a miss is recorded (in the plan's Notes and this list), not
// approximated away.
//
// The slowest main results are solved once more with an unthrottled
// progress sink, and the largest wall-clock gap without a report (from the
// start of the solve to its end, the `strategy` stage included) is held to
// `REPORT_GAP_TARGET_MS`, so the page never shows frozen progress for long.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { ALL_CASES, ALL_PROBES, CASES, PROBES, type RegressionCase } from './regressionCases.ts';
import { throttleSink } from './progress.ts';
import { defaultClock } from './protocol.ts';
import { checkDependence, profileSolve, SOLVE_PHASES, type PhaseTimes } from './solve.ts';
import type { SolveResult } from './types.ts';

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
 * Entries known to miss their target, even without the selection of the
 * printed route. Case 5's ring, case 8's ring (the same ring problem with a
 * fourth unwanted affix) and the empty-amulet probe have no safe route, so
 * they take the risky path: the graph with every action, and the
 * success-probability iteration over it (`planRisky`), which dominates.
 * Measured with the list model (Task 7 of the numbered-list plan, best of 3,
 * with / without the selection; `planRisky` alone): case 5 about 2.6 / 2.6 s
 * (2.1 s), case 8 about 2.8 / 2.5 s (2.0 s), the empty amulet about
 * 6.4 / 6.3 s (5.0 s). The selection adds at most about 0.3 s to any of them.
 */
const KNOWN_OVER_TARGET: Readonly<Record<string, string>> = {
  '5 rare ring': 'risky path (planRisky about 2.1 s); misses without the selection too',
  '8 rare ring, four affixes': 'risky path, like case 5 (planRisky about 2.0 s); misses without the selection too',
  'probe: empty amulet, four-affix target': 'risky path (planRisky about 5.0 s); misses without the selection too',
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

/**
 * The best of RUNS main solves of an entry. `budget` is the selection's
 * evaluation budget; undefined is the page's default, 1 compiles π* only.
 */
function measure(c: RegressionCase, budget?: number): Figure {
  let best: Figure | null = null;
  for (let run = 0; run < RUNS; run++) {
    const t0 = performance.now();
    // As in the worker: the reports go through the throttle (one sink per request).
    const progress = throttleSink(() => {}, defaultClock);
    const { result, phases } = profileSolve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, {
      progress,
      ...(budget === undefined ? {} : { strategyBudget: budget }),
    });
    const ms = performance.now() - t0;
    if (budget === undefined) mainResults.set(c.name, result);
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
  it(`meets the targets: ${CASE_TARGET_MS} ms per regression case, ${PROBE_TARGET_MS} ms per probe (dependence check off, selection included)`, () => {
    const name = 44;
    const col = 13;
    const header = [
      'case'.padEnd(name),
      'verdict'.padEnd(16),
      ...SOLVE_PHASES.map((p) => p.padStart(col)),
      'total'.padStart(col),
      'no selection'.padStart(col),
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
      const bare = measure(c, 1);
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
        const line = `${c.name}: ${f.ms.toFixed(0)} ms (${bare.ms.toFixed(0)} ms without the selection) > ${target} ms × ${PERF_MARGIN}`;
        // Only a miss without the selection may be known; one the selection causes lowers the budget instead.
        if (known === undefined || bare.ms <= limit) over.push(line);
        else knownOver.push(`${line} (known: ${known})`);
      } else if (known !== undefined) notKnown.push(`${c.name}: ${f.ms.toFixed(0)} ms, within ${target} ms × ${PERF_MARGIN}, but listed as a known miss`);
    }
    console.log(
      [
        `solve time per case, best of ${RUNS} (dependence check off; "total" with the selection at the default budget, "no selection" with a budget of 1${ASSERT ? '' : '; PERF=off, not asserted'}):`,
        header,
        ...rows,
        ...knownOver,
        ...notKnown,
      ].join('\n'),
    );
    if (ASSERT) expect(over).toEqual([]);
  }, 600_000);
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
  it(`stay under ${REPORT_GAP_TARGET_MS} ms on the slowest main results, the strategy stage included (unthrottled sink)`, () => {
    const rows: string[] = [];
    const over: string[] = [];
    for (const c of GAP_ENTRIES) {
      const { gapMs, reports, stages } = largestReportGap(c);
      // The choice of the printed route reports too, so its stretch is part of the measured gaps.
      expect(stages.has('strategy'), c.name).toBe(true);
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
      const main = { verdict: result.verdict, shape: result.shape };
      const t0 = performance.now();
      const dependsOn = checkDependence(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, main);
      const ms = performance.now() - t0;
      rows.push(`${c.name.padEnd(44)} ${result.verdict.padEnd(16)} ${ms.toFixed(0).padStart(6)} ms  depends on: ${dependsOn.join(', ') || 'nothing'}`);
    }
    console.log(['dependence check time per case and probe (the separate request the page sends after the main result):', ...rows].join('\n'));
  }, 600_000);
});
