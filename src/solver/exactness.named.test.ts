// Exactness corpus (see `testExactness.ts`): every regression case and probe
// through `solve` with the dependence check on. A file of its own, so the
// slow risky entries run in parallel with the other exactness files.
//
// Until the final recipe solver records the fixture, each entry is checked
// without one: it never reaches the no-recipe state or the recipe search's
// cap (which throws), and a second solve without the dependence check gives
// the same result apart from the dependence fields.

import { describe, expect, it } from 'vitest';
import { differences, NAMED_TIMEOUT_MS, namedInputs, project, RECORD, run } from './testExactness.ts';

describe.skipIf(RECORD)('exactness: regression cases and probes, solve with the dependence check', () => {
  for (const { name, input } of namedInputs()) {
    it(
      name,
      () => {
        const result = run(input);
        expect(result.noRecipe).toBe(false);
        expect(result.dependenceChecked).toBe(true);
        expect(differences(project(result, false), project(run({ ...input, checkDependence: false }), false))).toEqual([]);
      },
      NAMED_TIMEOUT_MS,
    );
  }
});
