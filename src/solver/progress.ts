// Progress reporting of a solve. The solver reports what it is doing through
// an optional sink: the stage, the distinct states examined so far, the pass
// of the running iteration and, in the main solve's at-hand risky search, a
// lower bound on the chance it will show. Reports are plain data, so they can
// cross the worker boundary. The sink only exists on the worker side; with no
// sink, every hook in the solver is a single `undefined` check.
//
// Stage ids are solver terms; the page names them.

/**
 * What the solver is doing:
 * - `safeSearch`: exploring through safe actions with the prisms at hand, and
 *   the safe plan on that graph;
 * - `allRoutes`: exploring the unsafe actions (and, for a risky route that
 *   needs a missing prism, every prism);
 * - `riskyChance`: the success-probability iteration of a risky search and
 *   its preparation;
 * - `riskyCost`: the cost search over the probability-optimal actions, and
 *   the risky routes' values;
 * - `prisms`: the safe graph with every prism, the farming sets and the
 *   cost warning's cheaper prisms.
 */
export type SolveStage = 'safeSearch' | 'allRoutes' | 'riskyChance' | 'riskyCost' | 'prisms';

export interface SolveProgress {
  stage: SolveStage;
  /** Distinct states examined so far in this solve (their legal actions enumerated); monotone within a solve. */
  states: number | null;
  /** Pass of the running iteration (a value-iteration sweep or a fixpoint round), from 1. */
  pass: number | null;
  /**
   * A lower bound on the success chance the main result will show: the
   * running value at the start state of the main solve's at-hand risky
   * search, only once it is positive. Null everywhere else.
   */
  chanceAtLeast: number | null;
  /** The alternative of a possibility assumption being re-solved by the dependence check, from 1. */
  alternative: { index: number; count: number } | null;
}

export type ProgressSink = (progress: SolveProgress) => void;

/** Milliseconds, from any origin; only differences are read. */
export type ProgressClock = () => number;

export interface ProgressReporter {
  /** Enters a stage: the pass and the chance are cleared; `states` updates the state count. */
  stage(stage: SolveStage, states?: number): void;
  /** The distinct states examined so far. */
  states(count: number): void;
  /** The pass of the running iteration, with the start state's running value where it is a lower bound to show. */
  pass(pass: number, startValue?: number): void;
  /** Starts the re-solve of alternative `index` of `count`: the stage restarts and the figures are cleared. */
  alternative(index: number, count: number): void;
}

/** Default throttle interval of the reports, in milliseconds. */
export const PROGRESS_INTERVAL_MS = 100;

/**
 * A sink that passes the first report on at once, then at most one report
 * every `intervalMs` milliseconds of `clock`; reports in between are dropped,
 * not queued. Every report is a full snapshot, so the next one passed on
 * carries every change made in between (a stage change included).
 */
export function throttleSink(sink: ProgressSink, clock: ProgressClock, intervalMs: number = PROGRESS_INTERVAL_MS): ProgressSink {
  let last: number | null = null;
  return (progress) => {
    const now = clock();
    if (last !== null && now - last < intervalMs) return;
    last = now;
    sink(progress);
  };
}

/**
 * Keeps the current snapshot and posts it to `sink` on every call, throttled
 * by `throttleSink` on `clock` (every call when `intervalMs` is 0). The clock
 * is read only on those calls.
 */
export function createProgressReporter(sink: ProgressSink, clock: ProgressClock, intervalMs: number = PROGRESS_INTERVAL_MS): ProgressReporter {
  const post = intervalMs > 0 ? throttleSink(sink, clock, intervalMs) : sink;
  const snapshot: SolveProgress = { stage: 'safeSearch', states: null, pass: null, chanceAtLeast: null, alternative: null };
  const emit = (): void => post({ ...snapshot, alternative: snapshot.alternative === null ? null : { ...snapshot.alternative } });
  return {
    stage(stage, states) {
      snapshot.stage = stage;
      snapshot.pass = null;
      snapshot.chanceAtLeast = null;
      if (states !== undefined) snapshot.states = states;
      emit();
    },
    states(count) {
      snapshot.states = count;
      emit();
    },
    pass(pass, startValue) {
      snapshot.pass = pass;
      snapshot.chanceAtLeast = startValue !== undefined && startValue > 0 ? startValue : null;
      emit();
    },
    alternative(index, count) {
      snapshot.alternative = { index, count };
      snapshot.stage = 'safeSearch';
      snapshot.states = null;
      snapshot.pass = null;
      snapshot.chanceAtLeast = null;
      emit();
    },
  };
}

/** Margin below a running value, against floating-point noise, before it is shown as a lower bound. */
export const CHANCE_FLOOR_MARGIN = 1e-6;

/** A running lower bound `value` (a probability) as the percentage the page shows: one decimal, rounded down, never above the bound. */
export function chanceFloorPercent(value: number): number {
  return Math.max(0, Math.floor((value - CHANCE_FLOOR_MARGIN) * 1000) / 10);
}
