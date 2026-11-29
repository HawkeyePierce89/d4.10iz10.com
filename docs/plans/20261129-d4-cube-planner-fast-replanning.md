# Planner speed: instant next step, deferred dependence check, faster exact solver, acceptance follow-ups

## Overview

The page throws away a solved plan after every reported outcome and runs a full solve again. That solve includes two extra solves for the dependence check, and its exploration expands every legal action. This plan:

- makes the next step appear at once after an anticipated outcome, by following the old plan's policy and confirming it with a background solve;
- runs the dependence check after the main result is shown;
- cuts the main solve's work without changing any result, proven against a fixture recorded from v1;
- explains and removes the browser slowdown, and logs solve times to the console;
- decrements prism counts on reported outcomes;
- adds an honest "not offered" outcome for Occultist steps;
- warns when a safe route is impractically expensive;
- removes the local path from the committed v1 plan and adds a check against machine-specific paths.

Scope decision from Q&A: the plan is followed instantly only for the `safe` and `safeNeedsPrisms` verdicts. A risky plan falls back to the normal solve.

## Context

- Files involved:
  - Solver: `src/solver/solve.ts`, `explore.ts`, `abstract.ts`, `winning.ts`, `cost.ts`, `risky.ts`, `steps.ts`, `types.ts`, `protocol.ts`, `client.ts`, `solve.worker.ts`, `regressionCases.ts`, `perf.test.ts`, `regression.test.ts`, `property.test.ts`
  - Rules: `src/rules/actions.ts` (Occultist outcomes), `src/rules/actions.test.ts`
  - UI: `src/ui/reducer.ts`, `viewModel.ts`, `App.tsx`, `strings.ru.ts`, `components/PlanPanel.tsx`, `components/NextAction.tsx`, `components/VerdictPanel.tsx`, `components/OutcomePicker.tsx`
  - Repo: `docs/plans/completed/20261128-d4-cube-planner-barbarian-v1.md`, `CLAUDE.md`, `README.md`, `scripts/data/fetch.test.ts` (fake home paths), `package.json`
  - New: `src/solver/follow.ts`, `src/solver/exactness.test.ts`, `src/solver/fixtures/v1-exactness.json`, `src/test/randomItems.ts`, `src/ui/planFlow.ts`, `src/ui/planFlow.test.ts`, `scripts/localPaths.ts`, `scripts/localPaths.test.ts`
- Related patterns:
  - The layering rule: rules and solver are pure TypeScript with no game names.
  - Plain, structured-clonable data crosses the worker boundary, and errors are rebuilt by `toError`.
  - UI logic lives in pure modules tested in Node; markup is smoke-tested with `react-dom/server`.
  - Seeded PRNG in `src/test/prng.ts`, shared regression cases in `regressionCases.ts`.
  - `explore(..., keep)` is the existing filter hook; `restrictGraph` reuses an explored graph for fewer prisms.
- Key facts the design rests on:
  - `planSafe` only ever uses actions with `safe === true`, so a graph explored through safe actions only gives the same safe plan as the full graph.
  - `buildContext` is deterministic in (item, target, assumptions, all prisms). A successor item maps into the old context with `toAbstract`, which returns null or throws when a protected row is gone or a new one appears.
  - The context's ready-at-start rows drive the W_held tier in `planSafe`. A plan followed from its origin and a fresh solve from the new item can therefore disagree without either being wrong (handled in Task 6).
  - `actionKey` and `stateKey` identify abstract actions and states within one context.
  - The solver models a non-keep Occultist enchant as one transition repeated until the wanted affix is offered (`expectedOperations = 1/p`). A "row enchanted with its old affix" result is not a transition it explores.
- Dependencies: none new. Runtime stays `react` and `react-dom` only.

## Development Approach

- **Testing approach**: Regular (code first, then tests), with one exception: Task 2 records the v1 reference fixture before any solver code changes.
- Complete each task fully before moving to the next.
- Every solver change in Tasks 3, 4 and 6 must keep `src/solver/exactness.test.ts` green for fresh solves. Any pruning is exact by construction or it is dropped.
- Never re-record the v1 fixture after Task 2. If the corpus has to change, record it from the v1 commit `95b18af` in a separate git worktree.
- If a performance target cannot be met exactly, stop at the best exact result and record the measured figures in the README instead of approximating.
- **CRITICAL: every task MUST include new/updated tests**
- **CRITICAL: all tests must pass before starting next task**

## Implementation Steps

### Task 1: Remove local paths and add the committed-path check

**Files:**
- Modify: `docs/plans/completed/20261128-d4-cube-planner-barbarian-v1.md`
- Modify: `CLAUDE.md`
- Modify: `scripts/data/fetch.test.ts`
- Create: `scripts/localPaths.ts`
- Create: `scripts/localPaths.test.ts`

- [x] In the v1 plan, replace the absolute scratchpad path with a neutral description: "the one-time research outputs `barb_affix_names.json` and `barb_pools.json` in a temporary scratch directory outside the repository".
- [x] In `CLAUDE.md`, replace the temporary-directory path in the "Off limits" section with "a temporary directory outside the repository".
- [x] Add `scripts/localPaths.ts` with a pure `findLocalPaths(text): string[]`. It flags machine-specific paths only:
  - a named user home: `/Users/<name>`, `/home/<name>`, `C:\Users\<name>`, `~<name>/` (a tilde followed directly by a user name), and `/root/`;
  - temp roots: `/tmp/<path>`, `/private/tmp/<path>`, `/var/folders/<path>`, `/private/var/folders/<path>`.
  - A match needs a path boundary before the root and a concrete name segment after it, so placeholders such as `<name>` in prose do not match.
  - The generic home shorthand `~/` is not machine-specific and is never flagged. The committed `~/` lines stay unchanged: README.md, CLAUDE.md, `.gitignore`, the v1 plan (the `~/.cache/d4-cube-planner/d4data` default), and the `~/` expansion in `scripts/data/fetch.ts` and `fetch.test.ts`.
  - Build the patterns so the module's own source does not match itself.
- [x] Change the fake home paths in `scripts/data/fetch.test.ts` from a one-letter user under the Linux home root to a neutral non-home root such as `/srv/u`, so no committed file needs an allowlist. The `~/d4` and `~` expansion cases stay as they are.
- [x] Add `scripts/localPaths.test.ts`:
  - unit cases for `findLocalPaths` that must match: each named-home form, `~<name>/`, each temp root;
  - unit cases that must not match: `~/.cache/d4-cube-planner/d4data`, the `configured.startsWith('~/')` line from `fetch.ts`, the `D4DATA_DIR: '~/d4'` case from `fetch.test.ts`, a bare `~`, and placeholder forms such as `/Users/<name>`;
  - a repository scan over `git ls-files -z` (binary files skipped by NUL detection) that fails and lists file:line for every hit.
- [x] Run `npm test` and `npm run typecheck`; both must pass before Task 2.

### Task 2: Exactness corpus and the v1 reference fixture

**Files:**
- Modify: `src/solver/regressionCases.ts`
- Create: `src/test/randomItems.ts`
- Modify: `src/solver/property.test.ts`
- Create: `src/solver/exactness.test.ts`
- Create: `src/solver/fixtures/v1-exactness.json`

- [x] Add the acceptance probes to `regressionCases.ts` as `PROBES`:
  - ring case 5 with `NO_PRISMS`;
  - pants case 4 with `NO_PRISMS`;
  - an empty amulet with a four-affix target (four affixes legal on Amulet, picked so v1 is not impossible).
- [x] Move `randomStart` from `property.test.ts` to `src/test/randomItems.ts` (test-only) and add a random inventory: each prism is blank, zero or positive. `property.test.ts` imports it from there.
- [x] Define the corpus in `exactness.test.ts`:
  - the v1 regression cases and the probes, with the dependence check;
  - at least 200 seeded random items, targets, inventories and assumption variants across all item types, without the dependence check.
  - A random sample whose v1 solve hits the state cap is skipped at recording time and the next seed is used, so 200 real comparisons remain.
- [x] Define the recorded projection of a `SolveResult`:
  - verdict and reason kinds;
  - the next step's concrete action, `analysis.safe` and `analysis.protectedHits`;
  - `prismsToFarm` and `farmOptions`;
  - each risky route's next action and `lossChance`, in order;
  - `successChance`, `materials.operations` and `materials.prisms`;
  - `dependsOn` where it was checked.
- [x] Record mode: with `RECORD_V1_FIXTURE=1`, the test writes `src/solver/fixtures/v1-exactness.json` from the current (v1) solver. Record it now, before any solver change. Note in the file header that it holds v1 results and must not be re-recorded from a later solver.
- [x] Compare mode (default): every entry must equal the fixture. Numbers match within 1e-9 relative tolerance; everything else matches exactly.
- [x] Run `npm test`; it must pass on the unchanged solver before Task 3.
  - Done: the corpus has 200 general random samples (`randomStart`) and 100 guarded samples (`randomGuardedStart`: full Legendary items that keep two or three GA rows, so they reach the risky and farming paths). Each set covers every item type. Recording also skips a seed whose item already meets its target. Each entry stores its inputs, and compare mode checks them against the regenerated ones. The fixture was recorded from b1c04c4, whose `src/` is identical to 95b18af: 312 entries (24 risky, 11 safeNeedsPrisms, 6 general seeds skipped at the 20 000-state cap). The amulet probe's target is Critical Strike Chance, Critical Strike Damage Multiplier, Vulnerable Damage Multiplier, Cooldown Reduction. It is safe in v1 and takes about 16 s with the dependence check.

### Task 3: Explore less: safe-only graphs and graph reuse

**Files:**
- Modify: `src/solver/explore.ts`
- Modify: `src/solver/solve.ts`
- Modify: `src/solver/perf.test.ts`
- Modify: `src/solver/explore.test.ts`, `src/solver/solve.test.ts`

- [x] Add per-phase timing to `perf.test.ts`, logged only:
  - explore at hand, planSafe, explore full, farming subsets, planRisky, route values;
  - for every case and probe, with the dependence check off.

  Record the v1 baseline in the task notes.
- [x] Explore safe actions first:
  - Explore the at-hand graph through `a.safe` actions only, and run `planSafe` on it. This is exact because `planSafe` only uses safe actions.
  - Only when the verdict is not safe, explore the unsafe actions as well, for `planRisky`. Extend the safe graph instead of starting over, so states already interned are not rebuilt.
- [x] Farming:
  - Run the all-prism `planSafe` and the subset search of `smallestSets` on a safe-only full graph, through `restrictGraph`.
  - Explore the all-action full graph only for the last branch (a risky route that needs a prism).
- [x] (not applied: not exact, see the notes) Drop actions whose every outcome changes a protected row (all outcomes FAIL). Such an action is never safe and never probability-optimal at a live state, and a first action with zero success is already filtered out of the routes.
- [x] Extend the explore tests:
  - the safe-only graph gives the same `planSafe` as the full graph on the synthetic and regression graphs;
  - the extension equals a fresh full exploration.
- [x] Run `npm test` (exactness corpus included); it must pass before Task 4.
  - Done: `profileSolve` in `solve.ts` times the phases exploreAtHand, planSafe, exploreFull, farming, planRisky, routeValues and safeResult. A call counts in the outermost phase it runs in, so farming includes its subset solves. `perf.test.ts` logs the table. All graphs of a solve now come from one `GraphExplorer` (`explore.ts`). Each `graph(keep)` call returns the graph reachable through the kept actions, numbered as a fresh `explore` with that filter. States, enumerated actions and the outcomes of kept actions are built once, so the at-hand graph extends the safe-only one. The cap counts every state the explorer has seen, which is never more than the largest graph v1 explored. 826 tests pass, including all 312 exactness entries; `npm run typecheck` passes.
  - Numbering: a safe result now comes from the safe-only graph. On items where that graph is smaller than v1's at-hand graph, `policySteps` (start first, then by state number) can list the same steps in a different order: the order the safe actions find the states. The recorded projection and the routes do not depend on that order.
  - Not applied: dropping the all-FAIL actions. In v1 such a first action keeps a success chance of about 1e-16 (its loss sum rounds to 0.9999999999999999), so it passes the `successChance > 0` filter and is listed as a route. "2 rare axe, a row enchanted, no Adept's" lists two such chaotic rerolls among its six routes, and seven random entries fail the same way. The risky search's tie tolerance (`OPTIMAL = 1e-9`) would also make such an action optimal at a live state whose success chance is at most 1e-9. The actions stay in the graph. Listing near-certain-loss routes is a v1 quirk that the fixture pins.
  - v1 baseline (Node, dependence check off, in ms: exploreAtHand / planSafe / safeResult / total). Every case and probe is safe at hand, so exploreFull, farming, planRisky and routeValues are 0. The exception is "2 rare axe, a row enchanted, no Adept's" (safeNeedsPrisms, 2 ms in total).
    - 1 magic boots: 99 / 56 / 2 / 162
    - 2 rare axe (all three variants): 2 or less in total
    - 3 rare amulet and 7 two skill ranks: impossible up front, 0
    - 4 legendary pants: 211 / 176 / 3 / 390
    - 5 rare ring: 1132 / 726 / 4 / 1862
    - 6 rare boots, three unwanted affixes: 390 / 286 / 2 / 677
    - probe ring, no prisms: 908 / 5595 / 985 / 7488
    - probe pants, no prisms: 188 / 3031 / 264 / 3484
    - probe empty amulet: 3183 / 1957 / 8 / 5148
  - After this task the figures are within noise of the baseline (ring 2030, probe ring 7662, probe pants 3466, probe amulet 5318 ms in total). On these items nothing is protected, or every action is safe, so the safe-only graph is the whole at-hand graph: for example 12 148 states for the ring and 24 388 for the empty amulet. The saving applies to items with protected rows, such as a Legendary item that keeps GA rows. Task 4 should start with planSafe and safeResult on the no-prism probes, and with exploration (`enumerateAbstractActions`) on the ring and the amulet.

### Task 4: Cheaper interning, fixpoints and value iteration; performance targets

**Files:**
- Modify: `src/solver/abstract.ts`, `src/solver/explore.ts`, `src/solver/winning.ts`, `src/solver/cost.ts`, `src/solver/risky.ts`
- Modify: `src/solver/perf.test.ts`, `package.json`
- Modify: `src/solver/winning.test.ts`, `src/solver/abstract.test.ts`, `src/solver/cost.test.ts`

Apply these in the order the Task 3 phase timings justify, measuring after each. Keep only the changes that pay off.

- [x] Numeric state keys. Encode an `AbstractState` as one safe integer: Legendary bit, protected slot, enchanted token + 1, and up to four sorted live tokens, with bit widths taken from the context's token count. Intern through `Map<number, number>`. Keep the string `stateKey` for display and for the follow table (Task 6).
- [x] Per-state caching in `enumerateAbstractActions`. Compute `abstractRows` once per state and `abstractPool` once per (prism, replaced row), and avoid array copies and spreads in the hot paths.
- [x] Replace the outer loop of `almostSureWinning` with a worklist version that computes the same greatest fixpoint. When a state leaves W, it invalidates only its predecessors' actions. Reuse the shared predecessor lists across the three `planSafe` calls and `maxSuccessProbability`.
- [x] Value iteration:
  - precompute predecessor arrays once per compiled MDP;
  - evaluate the policy's material keys in one pass over a single compiled policy instead of one `compile` per key.

  Tolerances and tie rules stay as they are.
- [x] Turn `perf.test.ts` into the performance test, timing the main result with the dependence check off:
  - every v1 regression case ≤ 1 s;
  - the three probes ≤ 4 s;
  - it fails when a figure exceeds its target by more than 50% (`PERF_MARGIN = 1.5`).

  Skip the assertions (log only) when `PERF=off`, and set `PERF=off` in the `test:coverage` script, because v8 instrumentation distorts the timings.
- [x] Unit tests:
  - the worklist winning set equals the v1 fixpoint on the synthetic MDPs in `testMdp.ts`;
  - numeric keys are collision-free and round-trip on random states.
- [x] Run `npm test` and `npm run typecheck`; both must pass before Task 5. If a target is missed, record the exact best figures in the task notes for the README.
  - Done. Every change keeps the solver's arithmetic: a scratch snapshot of 132 solves (cases, probes and seeded random items, risky and farming paths included) stayed byte-identical to v1 after each step, and the exactness corpus passes. 837 tests pass; `npm run typecheck` passes; `npm run test:coverage` passes with `PERF=off`.
  - Why bit-identical matters: on the no-prism pants probe, v1's value iteration stops about 1.2e-7 (relative) short of the true fixpoint, so any change to the sweep schedule (SCC order, policy iteration, a tighter tolerance) would move results past the fixture's 1e-9. Value iteration therefore keeps v1's Gauss-Seidel sweeps, order and summation order exactly, and only skips work that cannot change a value.
  - Kept, in the order measured:
    - Value iteration (`cost.ts`): pre-sized compiled arrays with predecessor arrays built once per compiled MDP (they give the sweep order); one compile and one sweep loop for all the costs of a policy (`policyValuesOf`, used by `evaluatePolicy` and the risky route totals). The main gain is lazy action evaluation. Costs are never negative and the sweeps start from 0, so values only grow, and an action's last computed value is a lower bound on its value now. The previous best action is computed first. Another action is computed only while its bound is below the best value, and the whole scan is skipped while the smallest bound of the other actions is no better. On the ring probe this cuts the Q evaluations from about 19 to about 1.3 per state per sweep. Costs are checked to be non-negative.
    - Numeric state keys (`stateCode`, `decodeStateCode`, `stateCodeBits` in `abstract.ts`), interned through `Map<number, number>`; the string `stateKey` stays in `ExploredGraph.keys`.
    - Per-state caching in `enumerateAbstractActions`: rows once per state, pools once per (prism, replaced row), one Occultist offer per row (candidates, a shared `groupedOfferChances` memo signature, shared hit lists), numeric merge keys, and no spreads or splices in the outcome loops. The explorer reuses an action object when a graph's numbering matches its own (the first graph), and numbers states through an array, not a map.
    - Worklist `almostSureWinning` over shared `MdpEdges` (built once in `planSafe` for its three fixpoints, and once in `maxSuccessProbability`).
  - Tried and dropped: skipping states none of whose successors changed. Almost every state changes on every sweep in the slow cases, and marking predecessors cost more than it saved: the ring probe's planSafe went from 1.6 s without it to 3.4 s with it. Also dropped: canonical shared state objects for outcomes, which gave no gain.
  - The performance test (`perf.test.ts`) runs in its own Vitest project group after every other file (`vitest.config.ts`), because with the other workers busy its figures more than doubled. Each figure is the best of 3 solves. It also logs the solve time with the dependence check.
  - Figures (Node, dependence check off, total ms, quiet machine; v1 baseline in brackets): 1 magic boots 61-98 (162); 4 legendary pants 170-200 (390); 5 rare ring 950-1060 (1862); 6 rare boots 270-340 (677); probe ring, no prisms 3050-3380 (7488); probe pants, no prisms 1450-1870 (3484); probe empty amulet 2470-2850 (5148). The axe, amulet and skill-rank cases stay at 4 ms or less. Every probe meets its 4 s target. The ring case is on the edge of its 1 s target, between 950 and 1060 ms across runs. Its exploration (about 550-650 ms, mostly allocation and garbage collection for 12 148 states and 368 000 actions) is the remaining cost. Under heavy load from other processes on the machine (load average about 60 on 12 cores), the figures more than doubled and the test failed once. They are machine-dependent.

### Task 5: Deferred dependence check and solve timing across the worker

**Files:**
- Modify: `src/solver/solve.ts`, `src/solver/types.ts`, `src/solver/protocol.ts`, `src/solver/client.ts`, `src/solver/solve.worker.ts`
- Modify: `src/solver/client.test.ts`, `src/solver/solve.test.ts`, `src/solver/solve.errors.test.ts`

- [x] Extract the dependence loop of `solve` into an exported `checkDependence(state, target, assumptions, inventory, main: { verdict; next: Action | null }, options): AssumptionId[]`. It keeps the v1 rules: if the alternative changes the verdict or next step, or hits the cap, the result depends on it; any other error propagates. `solve(..., { checkDependence: true })` still calls it, so v1 behaviour and the fixture comparison hold.
- [x] Add `dependenceChecked: boolean` to `SolveResult`, so an empty `dependsOn` is never read as independence. It is true for `done` and `impossible` without alternatives to check, and false when the check was skipped.
- [x] Protocol: make requests tagged `{ kind: 'solve' } | { kind: 'dependence'; main }` and carry only plain data. Each response carries `elapsedMs`, the compute time measured in the worker.
- [x] Client:
  - add `client.dependence(...)` with its own AbortSignal; cancelling it while the worker is busy replaces the worker, as `solve` already does;
  - log every request to the console (`console.info`: kind, verdict, page-side duration and worker compute time) through an injectable `log` option that tests silence.
- [x] Tests:
  - the dependence request returns the fixture's `dependsOn` for every regression case and probe (AC2);
  - a solve request with the check off returns the same verdict and next step as with it on;
  - aborting a running dependence request rejects it and keeps a later solve working;
  - the log receives one line per settled request.
- [x] Run `npm test` and `npm run typecheck`; both must pass before Task 6.
  - Done. 857 tests pass (the performance test included, under a load average of about 60); `npm run typecheck` passes.
  - `dependenceChecked` is also true without the check for an impossible verdict on an invalid item: like done, it is settled before any assumption is read (`needsDependenceCheck` in `solve.ts`). An impossible verdict from the target check or `unreachable` can depend on `families`, so it is false there until the check runs.
  - A dependence request that hits the state cap does not fail: as in v1, the capped alternative counts as a dependence.
  - AC2 runs in the exactness corpus: the named entries (regression cases and probes) now go through the page's split path, a main solve with the check off and then a dependence request, both through `handleSolveRequest` and structured cloning, and are compared with the v1 fixture, `dependsOn` included. `solve.test.ts` checks that `solve` with the check on gives the same `dependsOn` as the separate check, and the same result otherwise.
  - The client logs through `log` (default `console.info` of `formatRequestLog`), one entry per settled request: kind, verdict, outcome (ok, error, aborted), page-side time, compute time (null when it never finished) and where it ran (worker or thread). On-thread requests are logged the same way.

### Task 6: Plan policy table, following an anticipated outcome, origin-consistent confirmation

**Files:**
- Modify: `src/solver/types.ts`, `src/solver/solve.ts`, `src/solver/explore.ts`, `src/solver/protocol.ts`
- Create: `src/solver/follow.ts`
- Create: `src/solver/follow.test.ts`
- Modify: `src/solver/perf.test.ts`

- [x] Add `policy: PlanPolicy | null` to `SolveResult`, set for the `safe` and `safeNeedsPrisms` verdicts and null otherwise:
  - `PlanPolicy = { origin: ItemState; prisms: readonly string[]; entries: Readonly<Record<string, string>> }`, plain data;
  - `entries` maps the `stateKey` of every state the recommended policy can reach to its `actionKey`;
  - `origin` is the item the context was built on;
  - `prisms` are the prisms the policy may use (at hand plus `prismsToFarm`).
  - Done. One addition beyond the shape above: `materials: Record<stateKey, ExpectedMaterials>`, the policy's expected use from every state of `entries`, taken from the one evaluation of the policy the solve already runs (`policyUse` in `cost.ts`; `evaluatePolicy` is now its value at the start, so fresh results are bit-identical). The ring probe without prisms has 2,651 entries.
- [x] Let `explore`'s `keep` filter also receive the state's string key.
  - Done for `GraphExplorer.graph`, `explore` and `restrictGraph` (`ActionFilter`). `GraphExplorer` also takes an optional `heldFrom` state for the held set, the start by default.
- [x] Add `followPlan(prev: { target; assumptions; result }, item, inventory, options): SolveResult | null` in `src/solver/follow.ts`. It returns null when:
  - the verdict is not `safe` or `safeNeedsPrisms`;
  - `toAbstract` fails or throws;
  - the start state has no entry;
  - the explored subgraph is not winning.

  Otherwise it:
  - rebuilds the context from `policy.origin`, target, assumptions and all prisms, and maps the new item with `toAbstract`;
  - explores from it, keeping only each state's policy action, and only when its prism is available in the new inventory or in `prismsToFarm`;
  - runs `planSafe` on the subgraph and builds the result through the existing `safeResult` path: next step, steps, policySteps, materials, ready-row warnings, prism shortfalls;
  - keeps the old `prismsToFarm` and `farmOptions`;
  - sets `routes` to empty (the alternatives arrive with confirmation), `dependsOn` to the old value and `dependenceChecked: false`;
  - copies `policy.origin` into the new result, so following can chain.
  - Done, with two exact shortcuts that the main-thread budget needed (the first version, as written above, took up to 976 ms per call on the ring probe without prisms: about 100 ms exploring, 200 ms `planSafe` and 500 to 800 ms evaluating the policy):
    - `explorePolicy` (`explore.ts`) analyses only the policy's action at each state (`abstractActionByKey` in `abstract.ts`) instead of every legal action. Tests check that it equals the filtered `GraphExplorer` graph, and that `abstractActionByKey` equals each enumerated action.
    - With one action per state from a policy that reaches the goal with certainty, the subgraph is winning exactly when every non-goal state kept its action, so that check replaces `planSafe`. The materials come from `policy.materials` instead of a new value iteration. `follow.test.ts` compares the result with the slow path (filtered explorer, `planSafe`, fresh `evaluatePolicy`) along seeded walks: next step, steps, policy steps and warnings equal, materials within 1e-9.
    - The result goes through `buildSafeResult` in `solve.ts`, shared with fresh solves. `followPlan` also returns null for an invalid item, and when the context cannot be built or the exploration hits the cap.
- [x] Measure how often following and a fresh solve disagree. In `follow.test.ts`, walk cases 1, 4, 5 and 6 (at least five seeded outcomes each). At every step, compare `followPlan` with `solve` on the new item (verdict, next action) and log the disagreement rate.
  - Done (12 steps at most per walk, seeds 1 to 5, 204 followed steps). A plain fresh solve disagrees on 6 of 204 steps (2.9%): 3 on case 4 and 3 on case 5, none on cases 1 and 6.
- [x] If the rate is not zero, find the cause and remove it at the source instead of leaving disagreements to the change notice. The expected cause is the held set: the followed step uses the origin's ready-at-start rows for the W_held tier, while a fresh solve uses the new item's rows. Candidate fix:
  - an optional `planOrigin: ItemState` solve option (plain data, carried in the worker `solve` request);
  - with it, the confirming solve builds its context and held set from the plan origin and maps the new item with `toAbstract`, falling back to the item itself when the mapping fails;
  - it is otherwise a full fresh solve: full exploration, routes, farming, warnings;
  - its result keeps the same `policy.origin`, and its dependence check uses the same option;
  - the first solve, manual edits and the fallback solve never pass it, so the exactness corpus is untouched.

  An equivalent start-independent choice is acceptable if it keeps the exactness corpus green for fresh solves. After the fix, the walk asserts a disagreement rate of zero for cases 1, 4, 5 and 6, comparing against the confirming solve as the page will run it.
  - Done with the candidate fix: `SolveOptions.planOrigin` (also in the worker's solve and dependence requests). `solveCore` builds the context on the origin, maps the item into it and gives the explorer the origin's held set; when the mapping fails (or the context cannot be built), it solves from the item itself. The confirming solve then disagrees on 0 of 204 steps, and the walk asserts that. Its `policy.origin` stays the plan origin, and `checkDependence` passes the option through. A solve with `planOrigin` equal to the item equals a plain solve, and the exactness corpus stays green.
- [x] Main-thread budget for `followPlan`, which runs in the page's outcome handler:
  - time every `followPlan` call in `perf.test.ts` along the walks for every regression case and for each probe with a followable verdict;
  - target at most 50 ms per call; the test fails above 50 ms × `PERF_MARGIN`, with assertions skipped when `PERF=off`;
  - log the per-case maximum for the README.
  - Done (5 seeded walks per case, chaining followed results, 30 steps at most, each call the best of 3). Maximum per call, load average about 9: case 1 0.1 ms, case 4 0.6 ms, case 5 0.2 ms, case 6 0.1 ms; ring probe without prisms 35.1 ms (147 calls); pants probe without prisms 1.6 ms; empty amulet probe 0.8 ms. The axe cases reach the goal in one step, so they make no call. On its own, a ring probe call takes about 30 ms (25 ms of it exploring 2,656 states, mostly Chaotic Rerolls), with GC spikes to about 50 ms. Under a load average above 60, the maximum reached 76.5 ms, just over the 75 ms limit.
- [x] Tests:
  - for cases 1, 4, 5 and 6, every outcome of the next step is either followed or rejected; a followed next step is safe and equals the next step the old policy names for that state;
  - an outcome outside the policy returns null;
  - a prism count dropped to zero that the policy needs returns null;
  - a risky verdict returns null;
  - chained following from a followed result works;
  - the result survives `structuredClone`;
  - with `planOrigin` absent, `solve` is unchanged (exactness corpus green).
  - Done in `follow.test.ts`, plus: the policy is null for risky, impossible and done verdicts; a safe-if-you-farm plan is followed with the farmed prism at zero; the confirming solve falls back to the item when the mapping fails; the protocol carries `planOrigin` to both request kinds (`client.test.ts`).
- [x] Run `npm test` and `npm run typecheck`; both must pass before Task 7.
  - Done. 890 tests pass (performance test included), `npm run typecheck` passes.

### Task 7: Occultist "not offered" outcome and prism counts on reported outcomes

**Files:**
- Modify: `src/rules/actions.ts`, `src/rules/actions.test.ts`
- Modify: `src/solver/steps.ts`, `src/solver/follow.test.ts`, `src/solver/regression.test.ts`, `src/solver/property.test.ts`
- Modify: `src/ui/reducer.ts`, `src/ui/reducer.test.ts`, `src/ui/viewModel.ts`, `src/ui/viewModel.test.ts`, `src/ui/strings.ru.ts`, `src/ui/components/PlanPanel.tsx`

- [x] Rules: add a pure helper for the "not offered" result of a non-keep Occultist enchant. The row keeps its affix and Greater Affix flag and gets `enchanted: true`. The solver's transitions stay as they are: the enchant is still modelled as repeated until offered, with `expectedOperations = 1/p`. Exploration therefore never creates the "not offered" item, and the exactness corpus stays green. Keep is unchanged.
  - Done in `actions.ts`: `occultistKeptRow` (the item after an enchant that kept the row's affix, shared with keep), `occultistNotOffered` (the outcome, marked `offered: false` on `Outcome`) and `occultistOfferChance` (the chance of one enchant, which `analyzeOccultist` now uses for `expectedOperations = 1/p`). On a row that already holds the slot, "not offered" leaves the item unchanged.
- [x] Step outcomes (`steps.ts`): the reportable outcomes of a non-keep Occultist step are:
  - the wanted affix, with the per-enchant offer chance `p = offerChance(...)` under `occultistOffer`;
  - "not offered", with `1 − p`, marked `offered: false` on the step outcome;
  - for `anyOf`, one offered outcome per class member with its weight share × `p_class`, and one "not offered" outcome with `1 − p_class`, where `p_class = 1 / a.expectedOperations`.

  Update regression test 4 and the property walks.
  - Done in `nextStep`. "Not offered" is left out when `p` is 1. Regression test 4 checks the class chance, the weight shares and the "not offered" item. The property walk checks that every next step's outcomes sum to 1, that a non-keep enchant's offered outcomes sum to `1 / expectedOperations`, and that "not offered" is there exactly when `p < 1`. The seeded walk helper `drawOutcome` (`testFollow.ts`) draws among the offered outcomes only, by share, so the Task 6 walks are unchanged (still 204 followed steps, 0 disagreements with the confirming solve).
- [x] What happens after "not offered" is reported: the resulting item (row enchanted, old affix) is not a state of the policy, so `followPlan` returns null and the page falls back to the normal solve. That solve plans with the Occultist slot taken by that row.
  - Done; no code beyond the outcome was needed. On the walks of cases 4, 5 and 6, all 6 Occultist steps return null (case 1 has none). When the row already holds the slot, the item is unchanged and following gives the same step again; the walk test allows that case, though none occurs.
- [x] Reducer: add `reportOutcome { item; prism: string | null }`. It replaces the item like `replaceItem`. When `prism` is set and its count is a number, the count goes down by one, never below zero; a blank count stays blank. `applyOutcome(outcome, next)` sends the step's prism for Cube steps. `PlannerState` keeps its shape, so `SESSION_FORMAT` stays 1.
  - Done. `reportOutcome` shares the replacement with `replaceItem`; an unknown item type changes nothing, the count included. `PlanPanel` passes the result's next step to `applyOutcome`.
- [x] View model and strings:
  - Russian text for "the wanted affix was not offered; the row keeps its affix and is now enchanted";
  - every Occultist outcome chance is labelled as an estimate for one enchant.
  - Done: `STRINGS.outcome.notOffered` and `STRINGS.outcome.perEnchant` ("за одно зачарование", after the estimate label). A keep has one certain outcome and is not labelled per enchant.
- [x] Tests:
  - "not offered" leaves affix and GA unchanged, marks the row enchanted, and the next solve accounts for the taken slot (AC6);
  - in `follow.test.ts`, reporting "not offered" on the Occultist steps of the regression walks makes `followPlan` return null;
  - entering 2 and reporting a step that uses the prism leaves 1; at 0 the next solve treats the prism as unavailable; a blank count is untouched (AC5);
  - the session round-trip keeps the decremented count.
  - Done in `actions.test.ts`, `follow.test.ts`, `reducer.test.ts`, `viewModel.test.ts` (AC5 on regression case 4 with Protector's at 2: 1, then 0, and at 0 no step of the new plan uses it; AC6 on the junk-class pants) and `session.test.ts`.
- [x] Run `npm test` and `npm run typecheck`; both must pass before Task 8.
  - Done. 901 tests pass (performance test included), `npm run typecheck` passes.

### Task 8: Page plan flow: instant step, confirmation, deferred dependence badge

**Files:**
- Create: `src/ui/planFlow.ts`, `src/ui/planFlow.test.ts`
- Modify: `src/ui/App.tsx`, `src/ui/viewModel.ts`, `src/ui/strings.ru.ts`, `src/ui/components/PlanPanel.tsx`, `src/ui/components/VerdictPanel.tsx`, `src/ui/components/NextAction.tsx`, `src/ui/styles.css`, `src/ui/components.test.ts`
- Modify only if the Task 6 budget was exceeded: `src/solver/protocol.ts`, `src/solver/client.ts`, `src/solver/solve.worker.ts`, `src/solver/client.test.ts`

- [x] Add `planFlow.ts`, a pure state machine keyed by a content key of the inputs (not object identity).
  - State: current inputs, the shown result with its source (`solve` or `followed`), the plan origin being followed (if any), main status (`running`, `done` or `error`), dependence status (`pending`, `done` or `notNeeded`), and `changed`.
  - Events:
    - `edited(inputs)`: show nothing yet, solve; clears the followed origin;
    - `outcomeReported(inputs, followed | null)`: show the followed result as being confirmed and keep its origin, or fall back to `edited`;
    - `solved(inputs, result)`;
    - `dependenceChecked(inputs, dependsOn)`;
    - `failed(inputs, error)`.
  - Stale events (other inputs) are ignored.
  - `solved` replaces a followed result and sets `changed` when the verdict or the next step's action differs.
  - Done. `inputsKey` is canonical JSON of the inputs (keys sorted). The answers (`solved`, `dependenceChecked`, `failed`) carry a ticket, the content key plus a run number (one per edit or report), instead of the inputs: a report that leaves the inputs unchanged ("not offered" on a row that already holds the slot) still starts a new confirmation, and an answer to the earlier run is stale. The state also names the requests to run (`solveRequest`, `dependenceRequest`), so App only executes them. `followShown` follows the shown result and returns null when that result is not for the current inputs; `flowStatus` gives the page status. A failed dependence check shows the error, as a failed combined solve did before.
- [x] App wiring:
  - the outcome handler calls `followPlan` from the shown result, then dispatches `reportOutcome` and sends `outcomeReported`;
  - every other edit sends `edited`;
  - one effect per inputs key starts the main solve with the dependence check off. While a followed result is shown, it passes `planOrigin` (or the equivalent fix chosen in Task 6);
  - after `solved`, it starts the dependence request when the verdict is not `done` or `impossible`;
  - a newer input aborts both requests;
  - the player can report the next outcome while a confirmation is still running.
  - Done. The dependence request starts when the solved result has `dependenceChecked: false`, i.e. `needsDependenceCheck`: not for done, nor for impossible on an invalid item. An impossible verdict on a valid item is still checked, because it can depend on a possibility assumption (the families case in `planFlow.test.ts`). `PlanPanel` takes an `onOutcome` callback instead of `dispatch`. The old `planStatus` (object identity) is gone.
- [x] If any `followPlan` call measured in Task 6 exceeded 50 ms, move it behind the worker client instead of blocking the page:
  - add a `follow` request kind;
  - run it on a second worker instance owned by the client, so it never waits behind a running confirmation or a worker restart;
  - the outcome handler shows the followed step when the request resolves; a client test covers it.

  Otherwise `followPlan` stays a direct call.
  - Not needed: the Task 6 maximum was 35.1 ms (ring probe without prisms, best of 3), under 50 ms. `followPlan` stays a direct call. Only a run under a load average above 60 went over (76.5 ms).
- [x] Interface, Russian strings:
  - "plan is being confirmed" status while a followed step is shown;
  - a noticeable `role="alert"` notice when the fresh plan changed the step or verdict;
  - "checking dependence on unverified rules…" until the dependence check completes, then the badge and the list of rules.
  - Done: `STRINGS.verdict.confirming` (a `role="status"` line in the next step), `STRINGS.verdict.changed` (a `role="alert"` notice at the top of the plan) and `STRINGS.verdict.dependencePending` (in the verdict, in place of the badge and the list). `resultView` takes the flow flags.
- [x] Tests:
  - the AC1 walk in `planFlow.test.ts`: for cases 1, 4, 5 and 6, at least five seeded reported outcomes each. At each step:
    - the followed step is shown before any `solved` event, and it is safe on a safe route;
    - after `solved`, the fresh result (solved the way the page runs it, with `planOrigin` while following) is shown, and `changed` is set exactly when they differ;
  - the walk counts how often the confirmed result differs from the followed one (verdict or next action), logs the rate per case and overall, and asserts it is zero for these cases;
  - the dependence badge text is absent and the pending text present until `dependenceChecked`;
  - stale events are ignored;
  - a manual edit never follows and never passes `planOrigin`;
  - a smoke render of the confirming and changed states.
  - Done in `planFlow.test.ts` and `components.test.ts`. The walk reports outcomes through the outcome views and the planner reducer, so prism counts go down as on the page. Cases 1, 4, 5 and 6, seeds 1 to 5: 211 reported outcomes, 204 followed steps, 0 changed on confirmation (boots 42, pants 56, ring 51, junk boots 55 followed).
- [x] Run `npm test` and `npm run typecheck`; both must pass before Task 9.
  - Done. 914 tests pass (performance test included), `npm run typecheck` passes.

### Task 9: Expensive safe route warning

**Files:**
- Modify: `src/solver/solve.ts`, `src/solver/types.ts`, `src/solver/follow.ts`, `src/solver/solve.test.ts`
- Modify: `src/ui/viewModel.ts`, `src/ui/viewModel.test.ts`, `src/ui/strings.ru.ts`, `src/ui/components/VerdictPanel.tsx`

- [x] Add `EXPENSIVE_ROUTE_OPERATIONS` in `solve.ts`, a documented named constant.
  - Default: 1,000 estimated operations. It must lie above every v1 regression case's estimate with default inventory and below the pants probe (about 2,850).
  - Pick another value in that range only if a case requires it, and document why.
  - Done: 1,000, kept. The largest regression case estimate is case 5's ring (about 28), the other probes are about 260 (ring, no prisms) and 31 (empty amulet).
- [x] Add `costWarning: { operations: number; cheaperWith: readonly { prism: string; operations: number }[] } | null` to `SolveResult`.
  - It is set for `safe` and `safeNeedsPrisms` when `materials.operations` exceeds the threshold.
  - `cheaperWith` lists the prisms set to zero (and not in `prismsToFarm`) whose availability alone lowers the expected operations, best first.
  - It is computed on the safe-only full graph through `restrictGraph`, one `planSafe` per such prism.
  - `followPlan` carries the old `cheaperWith` with the re-evaluated operations.
  - Done (`CostWarning`, `CheaperPrism` in `types.ts`; `cheaperPrisms`, `costWarningFor` in `solve.ts`). One departure: one `planSafe` per prism took about 1.5 s each on the pants probe (about 8 s in all, over the probe target), so each prism is costed by the new `safeOperationsFrom` (`cost.ts`). It computes `planSafe`'s winning sets and allowed actions in the same way, then iterates the operations only over the states those actions can reach from the start: 186 of 2,918 states on the pants probe. The value at the start is the same up to the iteration's tolerance; a test checks this on random MDPs and on a real graph. A restriction with no action beyond the base graph is skipped, because it is the base graph. The dependence check's re-solves skip the warning. If the graph with every prism hits the state cap, the warning names no prism. On the pants probe it names Protector's (about 87 operations), Chromatic (about 260), Pragmatic (about 874), Adept's (about 2,355) and Aggressive (about 2,444). Resourceful adds no safe action there.
- [x] View model and strings: a clearly worded Russian warning with the estimate (labelled as an estimate) and the top prisms to obtain; the verdict stays "safe".
  - Done: `costWarning` in `ResultView`, a `role="status"` warning in `VerdictPanel` with the estimate labelled "(оценка)", at most `COST_WARNING_PRISMS` (3) prisms, each with its estimate, and a "no single prism helps" line when none helps. The badge stays safe.
- [x] Tests:
  - the warning appears for pants with every prism at zero and names at least one prism;
  - it is absent for every v1 regression case with default inventory (AC7);
  - the probes still meet their performance targets with the warning computed.
  - Done in `solve.test.ts` (it also checks that the best prism's estimate equals a solve with that prism at hand), `follow.test.ts`, `cost.test.ts` and `viewModel.test.ts`. Pants probe in the performance test: 2,115 ms in all, 516 ms of it for the warning (target 4,000 ms).
- [x] Run `npm test`; it must pass before Task 10.
  - Done: 925 tests pass, performance test included; `npm run typecheck` passes.

### Task 10: Explain and remove the browser slowdown

**Files:**
- Modify (depending on findings): `vite.config.ts`, `src/solver/client.ts`, `src/solver/solve.worker.ts`, `src/ui/App.tsx`, `scripts/check-dist.ts`
- Modify: `src/solver/client.test.ts`, `scripts/check-dist.test.ts`, as findings require

- [x] Check the project-side causes that can be measured without a browser:
  - whether more than one solve starts per input, using the `planFlow` and App effect tests;
  - whether the worker is recreated, and its data module re-parsed, on every cancel;
  - the size of the `SolveResult` posted back (structured clone cost);
  - whether the built worker chunk is minified, ES2020+ and holds a single copy of the game data;
  - the built worker bundle's solve time in Node with a minimal `self` shim versus the source solve, for case 5 (throwaway measurement script, not committed).
  - Findings:
    - One solve per input: the flow names one solve request and one dependence request per edit or report, and the App effects run once per request object (new test in `planFlow.test.ts`). In a production build no input starts a second solve. In `npm run dev`, React's StrictMode sets the solve effect up, cleans it up and sets it up again on the first mount. The old client had already posted the first request, so it replaced the worker and the first plan ran on a second, cold worker.
    - Worker recreation: the old client replaced the worker on every cancel of a pending request, including requests the worker had not started yet (queued behind another, or cancelled in the task that made them). A new worker evaluates its data module again, which takes 1.6 ms in Node (the data is an object literal, not `JSON.parse`), so the real cost of a new worker is its cold first solve. For case 5 on the built bundle, a fresh process takes 852–877 ms for its first solve, against a warm best of 621–643 ms: about 35% slower. A request the worker is running still needs a new worker, because a synchronous solve cannot be interrupted. That happens when an edit or a report lands while a solve or a dependence check runs.
    - Posted result size: case 5 is 95 KB of JSON (58 KB serialized) and clones in 0.26 ms in Node. The largest is the ring probe with no prisms: 4.5 MB of JSON, or 2.1 MB serialized. Of that, 2.4 MB is `policySteps`, which the page does not use, and 1.6 MB is `readyRowWarnings`, of which the page shows 11 distinct lines. Its `structuredClone` takes 10.6 ms in Node against a 3,000 ms solve. This is not a cause, so the result is left as it is. `resultView` plus the `PlanPanel` render takes at most 2.4 ms for every case and probe.
    - Build: the worker chunk is 72 KB, minified on one line, and keeps `??` and `?.` (Vite 8's default target is ES2020+). It holds one copy of the data and no React. The main chunk holds its own single copy, for `followPlan` and the fallback that plans on the page's thread.
    - Built worker versus source, case 5 in Node: the bundle takes 852–877 ms cold and 621–674 ms warm. The source solve (Vitest) takes 787–807 ms. The bundle is not slower. Nothing on the project side explains a fivefold gap. The rest must be on the browser side (an automation extension or DevTools attached, a background tab, or a dev build), which the manual Chrome measurement in Post-Completion must confirm.
- [x] Fix every cause found in the project. Examples: keep a loaded worker warm instead of terminating it when nothing is running; shrink the posted result; adjust build settings. Add a regression test for each fix: a client test for worker reuse, a `check-dist` assertion for build settings.
  - Done in `client.ts`: the worker holds one request at a time. The others wait in the client, and each is posted after the task that made it. Cancelling a request that was not posted (a StrictMode double effect, or a request queued behind another) leaves the loaded worker warm. Only cancelling the running request replaces the worker. A loaded worker that crashes rejects only the request it was running, and the waiting ones go to a fresh worker. `client.test.ts` has five new tests (one request at a time, worker reuse, a cancel in the same task, a cancel of a waiting request, a crash with requests waiting), and four tests updated for the deferred post.
  - The build settings were already right. `checkBuildSettings` in `scripts/check-dist.ts` now holds them: the worker chunk is present, every chunk is minified, the worker keeps ES2020 syntax, the worker holds the data once and no chunk holds it twice. It is tested in `check-dist.test.ts` and runs in `npm run build`.
  - Posted result size: no change (see the findings).
- [x] Record the Node-side findings and figures for the README (Task 12). The Chrome figures come from the manual measurement in Post-Completion.
  - Recorded in the findings above.
- [x] Run `npm test` and `npm run build`; both must pass before Task 11.
  - Done: 935 tests pass, performance test included; `npm run build` passes `check-dist` with the new build-settings check.

### Task 11: Verify acceptance criteria

- [x] Run `npm test`: the exactness corpus, the AC1 walk with its zero disagreement rate, the dependence check equality, the prism count, Occultist (including the "not offered" fallback), warning and local-path checks all pass.
  - 34 files, 935 tests pass, the performance test included.
- [x] Run `npm run typecheck`.
- [x] Run `npm run build`: `check-dist` passes and the built site still has no runtime network requests.
  - Worker chunk 72.04 kB, main chunk 340.10 kB (101 kB gzip). `check-dist` reports the site offline-safe with the build-settings check (worker minified, ES2020, one copy of the data).
- [x] Run `npm run test:coverage`: 80%+ on `src/rules`, `src/solver` and `scripts/data`.
  - Statements, branches, functions, lines: `scripts/data` 96.47 / 93.38 / 95.83 / 96.75; `src/rules` 98.13 / 93.88 / 100 / 100; `src/solver` 96.39 / 85.85 / 97.38 / 98.23.
- [x] Run the performance test without `PERF=off` and capture the Node figures per regression case and probe: main result, dependence check, and the maximum `followPlan` time per call.
  - `perf.test.ts` now times the deferred dependence check on its own (`checkDependence` on the main result, the request the page sends after it) for every case and probe, instead of the full solve with the check included for the cases only. It is logged only. To see the figures: `npx vitest run src/solver/perf.test.ts --silent=false --reporter=verbose`.
  - Figures (Node, load average about 33 on 12 cores; main result best of 3 with the check off; dependence check one run; `followPlan` best of 3 per call, maximum along 5 seeded walks; v1 total with the check off in brackets):

    | Case | Verdict | Main result | Dependence check | `followPlan` max (calls) |
    |---|---|---|---|---|
    | 1 magic boots | safe | 46 ms (162) | 132 ms | 0.1 ms (46) |
    | 2 rare axe, Adept's at hand | safe | 0 ms | 1 ms | 0 calls (one step) |
    | 2 rare axe, no Adept's | safe | 0 ms | 1 ms | 0 calls (one step) |
    | 2 rare axe, a row enchanted, no Adept's | safeNeedsPrisms | 1 ms | 1 ms | 0 calls (one step) |
    | 3 rare amulet | impossible | 0 ms | 0 ms | not followed |
    | 4 legendary pants | safe | 148 ms (390) | 406 ms, depends on chaoticDestination | 0.6 ms (84) |
    | 5 rare ring | safe | 808 ms (1862) | 1918 ms | 0.3 ms (77) |
    | 6 rare boots, three unwanted affixes | safe | 261 ms (677) | 618 ms | 0.1 ms (75) |
    | 7 two skill ranks | impossible | 0 ms | 544 ms, depends on families | not followed |
    | probe: 5 rare ring, no prisms | safe | 2956 ms (7488) | 6978 ms | 32.9 ms (147) |
    | probe: 4 legendary pants, no prisms | safe | 2031 ms (3484) | 4176 ms | 2.0 ms (150) |
    | probe: empty amulet, four-affix target | safe | 2320 ms (5148) | 5118 ms | 0.6 ms (60) |

  - Every target is met: cases at most 1 s, probes at most 4 s, every `followPlan` call under 50 ms. The worst one is 32.9 ms, on the ring probe with no prisms. The dependence check takes about 2 to 2.5 times the main result, because it solves once per two-valued possibility assumption. The page now runs it after the main result is shown.

### Task 12: Update documentation

- [x] README:
  - the performance section:
    - Node figures for the main result, the deferred dependence check and the followed step (maximum per call against the 50 ms budget), against the v1 figures;
    - the Chrome table, with placeholders filled in after the manual measurement;
    - the explanation of the browser slowdown;
  - how a reported outcome is handled:
    - the followed step, the confirmation, and the origin-consistent confirming solve;
    - the measured follow/confirm disagreement rate for the regression cases;
    - the change notice and the fallback cases;
    - the prism count decrement;
  - the "not offered" Occultist outcome. After it is reported, the item (row enchanted, old affix) is not a state of the followed plan, so the page falls back to the normal solve, which plans with the Occultist slot taken by that row;
  - the expensive route warning and its threshold.
- [x] CLAUDE.md:
  - the `PERF=off` coverage run, the performance margins and the 50 ms `followPlan` budget;
  - the v1 exactness fixture and the rule never to re-record it from a later solver;
  - the local-path check: machine-specific paths only, while the generic `~/` stays allowed;
  - `PlanPolicy`, `planOrigin` and `dependenceChecked` as part of the worker-boundary data.
  - Done. README: new sections "How a reported outcome is handled" (followed step, origin-consistent confirmation, 0 of 204 disagreement rate, change notice, fallback cases) and "Expensive safe routes"; the "not offered" outcome after the "any of" paragraph; the prism count decrement; the deferred dependence check; the performance section rewritten with the Task 11 Node figures against v1, the exactness fixture, the Chrome table with placeholders for the Post-Completion measurement, the browser slowdown findings and the worker behaviour. CLAUDE.md: `PERF=off` in the coverage command, a "Solver performance and exactness" section (fixture rule, targets, `PERF_MARGIN`, the 50 ms `followPlan` budget), the plan-following data under the worker boundary rule, and the local-path check under "Off limits". `npm test` (935 tests), `npm run typecheck` and `npm run build` pass.

## Post-Completion

- Measure in a normal Chrome session, with no automation extension, on `npm run build && npm run preview`, with the tab in the foreground. Take the time to the first plan and the time after a reported outcome for ring case 5, pants case 4 and the probes, read from the console log lines. Fill in the README Chrome table and confirm the explanation of the old fivefold gap.
- Manually check the page:
  - report several outcomes in a row on the ring and confirm the instant step, the confirmation status and the absence of a change notice;
  - report "not offered" on an Occultist step and watch the normal solve run;
  - watch a prism count go down.
