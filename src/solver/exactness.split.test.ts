// Exactness corpus (see `testExactness.ts`): every regression case and probe
// through the page's split worker path (the main result, then the dependence
// request, both structured-cloned), compared with the recorded fixture. A
// file of its own, so the slow risky entries run in parallel with the other
// exactness files.

import { describe, it } from 'vitest';
import { compareNamed, NAMED_TIMEOUT_MS, namedInputs, readFixture, RECORD, runSplit } from './testExactness.ts';

describe.skipIf(RECORD)('exactness: regression cases and probes, split worker path', () => {
  const fixture = RECORD ? null : readFixture();
  for (const { name, input } of namedInputs()) {
    it(
      name,
      () => {
        if (fixture !== null) compareNamed(fixture, name, input, runSplit);
      },
      NAMED_TIMEOUT_MS,
    );
  }
});
