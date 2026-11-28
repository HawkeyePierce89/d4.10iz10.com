# CLAUDE.md

A static, client-side Diablo IV Horadric Cube planner for the Barbarian (Vite, React, strict TypeScript, Vitest). See `README.md` for what it does, the confirmed rules and the assumptions.

## Commands

- `npm test`: all tests.
- `npm run test:coverage`: tests with coverage; the 80% threshold applies to `src/rules`, `src/solver` and `scripts/data`.
- `npm run typecheck`: strict `tsc -b`. This is the lint step; there is no separate linter.
- `npm run build`: typecheck, `vite build`, then `scripts/check-dist.ts`, the offline check of `dist/`.
- `npm run check:dist`: the offline check on an existing `dist/`. Run it from the repository root.
- `npm run data:generate`: regenerates `src/data/generated/barbarian.json` from the pinned d4data commit (fetch, extract, validate, write). Rerunning it on the pinned commit must leave the committed file unchanged.

## Layering rule

- `src/rules` and `src/solver` import nothing from `src/ui` and nothing from React. They are pure TypeScript, so they can run in Node and in the solver Web Worker.
- No affix, prism, recipe or item-type name appears in rules or solver logic. Everything game-specific comes from the generated data file (through `src/data/gameData.ts`) and from the operation semantics in the rules layer. Tests may refer to affixes by display name.
- A rule the game data does not settle goes into `src/rules/assumptions.ts` as a named, switchable assumption with a default, and the UI shows it. It is never hard-coded silently.
  - To add one: add its field to `Assumptions` in `src/rules/types.ts`, define it in the `ASSUMPTIONS` registry (choices, default, `affectsPossibility`), add it to `ASSUMPTION_IDS` and give it Russian text in `ASSUMPTION_TEXT` (`strings.ru.ts`).
  - A possibility assumption must have exactly two values. `alternativeValue` returns nothing for more, so dependence checking would skip it.
- Solver inputs and `SolveResult` cross the Web Worker boundary (`src/solver/protocol.ts`), so they must stay plain, structured-clonable data. Errors cross as `{ name, message, cap }` and are rebuilt by `toError`; a new error type needs handling there.
- Versioning: bump `SCHEMA_VERSION` (`src/data/schema.ts`) on an incompatible change to the data file's shape, and `SESSION_FORMAT` (`src/ui/session.ts`) on any change to `PlannerState`. Saved sessions are keyed by data version and checked against the envelope format, so a mismatch is discarded.
- UI logic lives in pure modules (`reducer.ts`, `viewModel.ts`). Markup is smoke-tested with `react-dom/server`; there is no DOM test environment.
- Interface text is Russian and lives in `src/ui/strings.ru.ts`. Affix, prism, recipe and operation names stay in English, exactly as the game client shows them. Item types are the one exception: they get a Russian label from `ITEM_TYPE_LABELS` (`strings.ru.ts`), keyed by the data file's item-type id, with the English name as fallback.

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
