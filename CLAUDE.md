# CLAUDE.md

A static, client-side Diablo IV Horadric Cube planner for the Barbarian (Vite, React, strict TypeScript, Vitest). See `README.md` for what it does, the confirmed rules and the assumptions.

## Commands

- `npm test`: all tests. It takes about 6 to 7 minutes, mostly the exactness suites re-solving the risky entries with the dependence check, so give it a long timeout or run it in the background; run single files with `npx vitest run <file>` while iterating.
- `npm run test:coverage`: tests with coverage; the 80% threshold applies to `src/rules`, `src/solver` and `scripts/data`. It sets `PERF=off`, so the performance test logs its figures but skips its assertions: v8 instrumentation distorts the timings.
- `npm run typecheck`: strict `tsc -b`. This is the lint step; there is no separate linter.
- `npm run build`: typecheck, `vite build`, then `scripts/check-dist.ts`: the offline check of `dist/` and the build-settings check (minified chunks, one ES2020 solver worker chunk holding the game data, no chunk with the data twice).
- `npm run check:dist`: the offline check on an existing `dist/`. Run it from the repository root.
- `npm run data:generate`: regenerates `src/data/generated/barbarian.json` from the pinned d4data commit (fetch, extract, validate, write). Rerunning it on the pinned commit must leave the committed file unchanged.

## Layering rule

- `src/rules` and `src/solver` import nothing from `src/ui` and nothing from React. They are pure TypeScript, so they can run in Node and in the solver Web Worker.
- No affix, prism, recipe or item-type name appears in rules or solver logic. Everything game-specific comes from the generated data file (through `src/data/gameData.ts`) and from the operation semantics in the rules layer. Tests may refer to affixes by display name.
- A rule the game data does not settle goes into `src/rules/assumptions.ts` as a named, switchable assumption with a default, and the UI shows it. It is never hard-coded silently.
  - To add one: add its field to `Assumptions` in `src/rules/types.ts`, define it in the `ASSUMPTIONS` registry (choices, default, `affectsPossibility`), add it to `ASSUMPTION_IDS` and give it Russian text in `ASSUMPTION_TEXT` (`strings.ru.ts`).
  - A possibility assumption must have exactly two values. `alternativeValue` returns nothing for more, so dependence checking would skip it.
- Solver inputs and `SolveResult` cross the Web Worker boundary (`src/solver/protocol.ts`), so they must stay plain, structured-clonable data. Errors cross as `{ name, message, cap }` and are rebuilt by `toError`; a new error type needs handling there.
  - This includes the plan-following data: `SolveResult.policy` (`PlanPolicy`: plan origin, prisms, state-key to action-key entries, materials) and `SolveResult.dependenceChecked`. The solve options carry no plan origin: the planning context depends on the item only through its item type, so a followed step is confirmed by a plain solve of the new item.
  - `SolveOptions.expensiveRouteOperations` (the cost-warning threshold) is for tests only; the page never sets it and it does not cross the worker.
  - `dependenceChecked: false` means `dependsOn` was not computed yet; never read an empty `dependsOn` as independence without it.
- Versioning: bump `SCHEMA_VERSION` (`src/data/schema.ts`) on an incompatible change to the data file's shape, and `SESSION_FORMAT` (`src/ui/session.ts`) on any change to `PlannerState`. Saved sessions are keyed by data version and checked against the envelope format, so a mismatch is discarded.
- UI logic lives in pure modules (`reducer.ts`, `viewModel.ts`, `planFlow.ts`). `planFlow.ts` is the planning state machine: it names the solve and dependence requests to run, and `App.tsx` only runs them and feeds the answers back as events (`editEvent`, `outcomeEvent` build the events it sends). Answers carry a ticket (the inputs' content key plus a run number); an answer for another ticket is ignored. Markup is smoke-tested with `react-dom/server`; there is no DOM test environment. Handlers of hook-free component trees are tested by walking the element tree (`hostElements` in `components.test.ts`) and calling a host element's handler directly.
- Page colours are `--color-*` hex tokens in `styles.css`: light in the first `:root` block, dark in the `:root` inside `@media (prefers-color-scheme: dark)`. `styles.test.ts` parses only those and asserts WCAG contrast for the pairs it lists (4.5:1 for text, 3:1 for marks), so write no colour literal outside the tokens and add a new text/background pair to its lists. It reads the CSS through `node:fs`, because Vitest returns an empty string for a `?raw` CSS import.
- Interface text is Russian and lives in `src/ui/strings.ru.ts`. Affix, prism, recipe and operation names stay in English, exactly as the game client shows them. Item types are the one exception: they get a Russian label from `ITEM_TYPE_LABELS` (`strings.ru.ts`), keyed by the data file's item-type id, with the English name as fallback.

## Solver performance and exactness

- `src/solver/fixtures/exactness.json` holds the kept-row model's results, recorded once from this model's solver after its last solver change (on top of commit `244c4a8`), for the regression cases and probes (with the dependence check) and 300 seeded random items (200 `randomStart`, 100 `randomKeptStart`). The corpus and helpers are in `src/solver/testExactness.ts`; `exactness.test.ts`, `exactness.named.test.ts` and `exactness.split.test.ts` compare the recorded projection of every fresh solve with it, through `solve` and the split worker path (verdict, reasons, next step with its `keptHits`, farming, risky routes' first steps and loss chances, success chance, `materials.operations` and `materials.prisms`, `dependsOn`; numbers within 1e-9 relative, everything else exact), and check each stored input against its regenerated definition. Later route steps, warnings and per-prism use are not in the fixture; the fixpoint and value-iteration rewrites behind them are compared bit for bit with `src/solver/testReference.ts` in `winning.test.ts` and `cost.test.ts`. A speed-up must keep it green; pruning that changes a result is dropped, not approximated.
- Never re-record the fixture from a later solver: `RECORD_EXACTNESS_FIXTURE=1` is for the recording solver only (the fixture's `note` names it). To change the corpus, record it from that solver in a separate git worktree. The v1 fixture (commit `95b18af`) was retired when the kept-row model changed results on purpose.
- `src/solver/perf.test.ts` is the performance test and runs after every other test file. Targets: each regression case's main result at most 1 s, each probe at most 4 s, each `followPlan` call at most 50 ms (it runs on the page's main thread). It fails above target × `PERF_MARGIN` (1.5). Entries known to miss their target (case 5's ring and the empty-amulet probe, both on the risky path) are listed with the reason in `KNOWN_OVER_TARGET` and logged, not asserted; add to it only with a recorded reason, never by approximating a result. Figures are machine- and load-dependent; update the README table when they change materially.
- `followPlan` must stay within its 50 ms budget. If it cannot, move it behind the worker client instead of blocking the page.
- `src/solver/testReference.ts` keeps v1's fixpoint and value iteration as the bit-for-bit reference for the faster versions in `winning.ts` and `cost.ts`. Do not edit it to match new code.
- The worker client (`src/solver/client.ts`) posts one request at a time; the others wait in the client. Cancelling a request not yet posted keeps the warm worker; only cancelling the running request replaces the worker (replacing it on every cancel was a measured slowdown).

## Game data

- The source is DiabloTools/d4data, pinned in `scripts/data/config.ts` (commit `75e619f0d90a0951945747f45feef59c076a5db0`, build `3.2.4.74043`). Change the pin only on purpose, then regenerate and review the diff of `barbarian.json`. A new pin also means updating, until validation and the tests agree:
  - `D4DATA_COMMIT` and `D4DATA_EXPECTED_BUILD` in `config.ts`;
  - `TICKET_EXPECTATIONS` in `scripts/data/validate.ts` (affix count, required names, variant counts);
  - `EXPECTED_PRISM_FILTERS` in `scripts/data/extract/prisms.ts`;
  - the data acceptance tests in `src/data/gameData.test.ts`;
  - the pin and the performance figures in `README.md`.
- The d4data checkout must stay outside this repository. It lives in `$D4DATA_DIR`, by default `~/.cache/d4-cube-planner/d4data`, and `fetch.ts` refuses any directory inside the repository or containing it. Never copy d4data files into the repository and never commit them. Only the generated `barbarian.json` is committed.
- The checkout is untrusted data: it is only parsed as JSON, never executed. Hooks, submodules and symlinks are disabled.
- The full d4data repository is about 10 GB. Keep fetches shallow, blob-filtered and sparse. Add new paths to the sparse list in `config.ts`; do not clone the whole repository.
- Pipeline scripts run under Node's native type stripping (no `tsx` or `ts-node`), so they must use erasable TypeScript syntax only: no enums, no namespaces, no parameter properties.

## Off limits

- Do not read, commit or depend on `diablo-4-chat-export/` in the main checkout. It is private material.
- Do not depend on the research scratch outputs (`barb_affix_names.json`, `barb_pools.json` in a temporary directory outside the repository). They were an optional one-time cross-check. No committed file, script or test may reference them.
- Runtime dependencies are `react` and `react-dom` only. The page makes no network requests at runtime, and `check-dist.ts` enforces this.
- No committed file may hold a machine-specific path: a named user home (`/Users/<name>`, `/home/<name>`, `C:\Users\<name>`, `~<name>/`, `/root/`) or a temp root (`/tmp/…`, `/private/tmp/…`, `/var/folders/…`). `scripts/localPaths.test.ts` checks every file from `git ls-files` with `findLocalPaths` (`scripts/localPaths.ts`). The generic `~/` shorthand is not machine-specific and stays allowed. Use a neutral root such as `/srv/u` for fake paths in tests.
