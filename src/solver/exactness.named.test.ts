// Exactness corpus (see `testExactness.ts`): every regression case and probe
// through `solve` with the dependence check on, compared with the recorded
// fixture. A file of its own, so the slow risky entries run in parallel with
// the other exactness files.

import { describe, it } from 'vitest';
import { compareNamed, NAMED_TIMEOUT_MS, namedInputs, readFixture, RECORD, run } from './testExactness.ts';

describe.skipIf(RECORD)('exactness: regression cases and probes, solve with the dependence check', () => {
  const fixture = RECORD ? null : readFixture();
  for (const { name, input } of namedInputs()) {
    it(
      name,
      () => {
        if (fixture !== null) compareNamed(fixture, name, input, run);
      },
      NAMED_TIMEOUT_MS,
    );
  }
});
