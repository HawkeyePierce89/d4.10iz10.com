import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// Layers held to the 80% coverage bar: the rules layer, the solver and the
// data pipeline. UI code is covered by reducer/view-model tests but is not
// part of the threshold.
const COVERED_LAYERS = ['src/rules/**/*.ts', 'src/solver/**/*.ts', 'scripts/data/**/*.ts'];
const PERF_TEST = 'src/solver/perf.test.ts';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'node',
      // Several solver regression tests re-solve under assumption dependence
      // and take seconds, more so under v8 coverage; the 5 s default is too
      // tight for them.
      testTimeout: 30_000,
      // The performance test (perf.test.ts) times solves, so it runs in a
      // group of its own after every other test file has finished: with the
      // other files' workers busy, its figures more than double.
      projects: [
        {
          extends: true,
          test: {
            name: 'unit',
            include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
            exclude: [PERF_TEST],
            sequence: { groupOrder: 0 },
          },
        },
        {
          extends: true,
          test: { name: 'perf', include: [PERF_TEST], sequence: { groupOrder: 1 } },
        },
      ],
      coverage: {
        provider: 'v8',
        include: COVERED_LAYERS,
        exclude: ['**/*.test.ts', '**/fixtures/**'],
        reporter: ['text', 'html'],
        thresholds: {
          lines: 80,
          functions: 80,
          branches: 80,
          statements: 80,
        },
      },
    },
  }),
);
