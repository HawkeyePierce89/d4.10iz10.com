// Exactness corpus (see `testExactness.ts`): every regression case and probe
// through the page's split worker path (the main result, then the dependence
// request, both structured-cloned). A file of its own, so the slow risky
// entries run in parallel with the other exactness files. The requests
// report their progress through the worker's throttled path into a
// recording sink, so the check covers the reporting path too.
//
// Until the final recipe solver records the fixture, each entry is checked
// without one: the split path gives the same result as a direct solve
// without the dependence check, apart from the dependence fields, and never
// the no-recipe state.

import { describe, expect, it } from 'vitest';
import type { ProgressMessage } from './protocol.ts';
import { differences, NAMED_TIMEOUT_MS, namedInputs, project, RECORD, run, runSplit, type Input } from './testExactness.ts';
import type { SolveResult } from './types.ts';

/** The split path with a recording progress sink; checks what it recorded. */
function runSplitReporting(input: Input): SolveResult {
  const messages: ProgressMessage[] = [];
  const result = runSplit(input, (message) => messages.push(message));
  // Only the two requests' ids (1: solve, 2: dependence), the solve's first.
  const ids = messages.map((m) => m.id);
  expect(ids).toEqual([...ids.filter((id) => id === 1), ...ids.filter((id) => id === 2)]);
  // A solve that searched (any verdict but done or impossible) reported at least once.
  if (result.verdict !== 'done' && result.verdict !== 'impossible') expect(messages.some((m) => m.id === 1)).toBe(true);
  return result;
}

describe.skipIf(RECORD)('exactness: regression cases and probes, split worker path', () => {
  for (const { name, input } of namedInputs()) {
    it(
      name,
      () => {
        const result = runSplitReporting(input);
        expect(result.noRecipe).toBe(false);
        expect(differences(project(result, false), project(run({ ...input, checkDependence: false }), false))).toEqual([]);
      },
      NAMED_TIMEOUT_MS,
    );
  }
});
