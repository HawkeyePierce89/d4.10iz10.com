// Timeouts of the long solver tests. Not imported by app code.
//
// v8 coverage instrumentation (`npm run test:coverage`, which sets PERF=off
// for that reason) runs the solver about 6× slower: the exactness sample
// general 140 takes 107 s plain and 682 s under coverage. A limit sized for
// the plain run would fail there on time alone, so it is scaled.

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/** How much longer a test may run under coverage (PERF=off) than in the plain run. */
export const COVERAGE_SLOWDOWN = 8;

/** `ms` in the plain run; `ms` × `COVERAGE_SLOWDOWN` under coverage (PERF=off). */
export function testTimeout(ms: number): number {
  return env.PERF === 'off' ? ms * COVERAGE_SLOWDOWN : ms;
}
