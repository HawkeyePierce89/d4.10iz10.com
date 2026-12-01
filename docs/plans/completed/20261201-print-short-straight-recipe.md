# Print a short straight recipe, not the optimal policy

## Overview

The branch `task/recipe-list` (head `637dec5`) prints the unrestricted optimal policy π\* as a decision list. On the player's ring (regression case 8) that is 5 items with 54 nested conditions and "21 items not shown". The player rejected it. This plan replaces the printed route with a **straight recipe**: an ordered list of steps done top to bottom. Each step is finished before the next one starts, and the only condition a step carries is about its own result ("если выпало другое").

The solver searches a defined class of recipes exactly. It prints the best recipe by the player's priorities. Every figure is computed for that recipe as written. The unrestricted solver stays as the reference: it decides "impossible", supplies admissible bounds for the search, and adds one line when a clearly better route exists. The decision-list model (exception cases, guarded items, sub-lists, `lead`/`until`/`casesNote`, the 10 % margin and the rule-order search) is removed.

## Context

- Solver, reused: `src/solver/abstract.ts` (`abstractActionByKey`, `abstractPool`, tokens and rows), `src/solver/cost.ts` (`planSafe`, `policyUse`, `policyOccupation`, `policyValues`), `src/solver/risky.ts` (`planRisky`, `riskyPolicyUse`, `OPTIMAL`), `src/solver/explore.ts`, `src/solver/mdp.ts`, `src/solver/steps.ts`
- Solver, changed: `src/solver/solve.ts`, `src/solver/types.ts`, `src/solver/protocol.ts`, `src/solver/client.ts`, `src/solver/progress.ts`
- Solver, removed: `src/solver/strategy.ts` (compile, select, conditions, exception cases, rule orders, margin; only what the recipe reuses survives, moved), `strategy.test.ts`, `strategySelect.test.ts`, `strategy.bounds.test.ts`, `strategyWalk.test.ts`, `testStrategyWalk.ts`, `testPolicy.ts` (where nothing else uses it)
- Solver, new: `src/solver/recipe.ts` (the recipe model, its semantics, validity and exact evaluation), `src/solver/recipeSearch.ts` (the search), `src/solver/testRecipeWalk.ts`, `src/solver/testRecipeReference.ts` (exhaustive enumerator for small inputs)
- Tests touched: `solve.test.ts`, `solve.errors.test.ts`, `regression.test.ts`, `property.test.ts`, `exactness*.test.ts`, `testExactness.ts`, `fixtures/exactness.json`, `perf.test.ts`, `progress.test.ts`, `client.test.ts`
- UI: `src/ui/strategyView.ts` is replaced by `recipeView.ts`, `components/StrategyList.tsx` by `RecipeList.tsx`; also `viewModel.ts`, `components/PlanPanel.tsx`, `components/VerdictPanel.tsx`, `strings.ru.ts`, `styles.css`, `styles.test.ts`, `components.test.ts`, `viewModel.test.ts`, `planFlow.test.ts`
- Docs: `README.md`, `CLAUDE.md`
- Unchanged: `src/rules/**` (rules, rarity fix, kept-row model), `src/solver/testReference.ts`, `PlannerState` (so no `SESSION_FORMAT` bump), `SCHEMA_VERSION`
- No new dependencies.

### The recipe class (solver terms, no game names)

A recipe is a list of steps. It is executed over the abstract MDP with a cursor `(state, step index, phase)`. At entry, a step whose stop condition already holds does nothing. The step kinds:

- **remove** `(removeRecipe r, tokens T)`: do `r` while an unlocked row holds a token of `T`. `T` is the set of unwanted tokens it names.
- **change** `(reroll recipe r, named tokens T, want W, need c, repair q?)`: do `r`. Then, while fewer than `c` tokens of `W` are on the item, do `q` (a reroll recipe) if a repair is given, otherwise `r` again.
- **add** `(addRecipe r, want W, need c, repair)`: do `r`. While fewer than `c` tokens of `W` are on the item, apply the repair. The repair is `reroll q` (repeat `q`) or `removeAndAdd q` (`q` once, then `r` again).
- **lock** `(target tokens L)`: Occultist keep on the unlocked row that holds a token of `L`.
- **enchant** `(row token or the locked row, target token t)`: Occultist enchant of that row into `t`, repeated until `t` is offered. This is the existing abstract Occultist action.

`W` is either every missing target token the action can produce at that point, or a single one of them. A recipe is **admissible** only when all of these hold:

- at every reachable cursor, the prescribed action is legal;
- a lock or enchant finds exactly one row to act on;
- every step ends with probability 1;
- every non-FAIL end state is the goal.

The search only returns admissible recipes. A step's risk is the set of kept tokens its own actions can hit at reachable cursors, and its loss chance is the FAIL mass produced inside it. Step loss chances sum to 1 − the success chance.

### Ranking

1. If some safe recipe exists (every action safe, goal surely reached), print a safe one: fewest expected operations, then fewest expected prisms, then fewest steps.
2. Otherwise: highest success chance (within `OPTIMAL`, 1e-9), then fewest expected operations, then fewest steps.

Remaining ties break on a deterministic canonical step order. There is no cost margin.

## Development Approach

- **Testing approach**: Regular (code first, then tests), with the exhaustive reference enumerator written alongside the search.
- Complete each task fully before moving to the next.
- Follow `CLAUDE.md`:
  - layering, and no game names in rules or solver logic (step kinds come from operation ids and prism filters in the data);
  - Russian UI text in `strings.ru.ts`, colours through tokens;
  - pure UI modules, markup smoke-tested with `react-dom/server`;
  - no machine-specific paths;
  - do not edit `testReference.ts`.
- Exactness first, then speed. A pruning rule or bound that can change a result is dropped, never approximated. A deterministic node cap (`RECIPE_NODE_CAP`, raising `RecipeSearchCapError`, handled like `ExplorationCapError` across the worker boundary) is only a safety net, and a test asserts that no case, probe or corpus entry reaches it.
- If a criterion cannot be met, stop and report. This applies to:
  - the class has no route where the unrestricted solver has one;
  - the ring cannot be printed in 12 steps;
  - an exact search cannot be made fast enough (the Task 2 feasibility gate).

  Never pin a bad result as expected.
- Between the solver switch (Task 3) and the recording task (Task 7), the exactness suites check only the regenerated inputs and determinism. The staged-list fixture is deleted in Task 3. The comparison returns in Task 7 against the one new recording.
- **CRITICAL: every task MUST include new/updated tests**
- **CRITICAL: all tests must pass before starting next task**

## Implementation Steps

### Task 1: Recipe model and exact evaluation

**Files:**
- Create: `src/solver/recipe.ts`, `src/solver/recipe.test.ts`
- Modify: `src/solver/types.ts`

- [x] Define the structured-clonable result types in `types.ts`:
  - `RecipeStep`: kind, `operation`/`recipe`/`prism` or Occultist, `appliesTo` (starting names, or a marker for a rolled leftover), `want`, `repair`, `count` (fixed count or null), `expectedTries`, `expectedOperations`, `reachChance`, `risk` (`{ affixes, lossChance }` or null);
  - `Recipe`: `goal`, `steps`, `omittedSteps`.
- [x] Implement the solver-side step semantics above on abstract states, using `abstractActionByKey` with a per-solve cache of analyses keyed by state code and action key.
- [x] Build the recipe's product chain `(state, step, phase)` as an `Mdp` with one action per state, and evaluate it with the existing policy evaluation (`riskyPolicyUse` / `policyUse` / `policyOccupation`). This gives:
  - success chance and expected materials;
  - per step: reach chance, operations, loss chance, the kept tokens hit, expected tries, and a fixed count when every path does the step the same number of times.
- [x] Implement the admissibility check: legal action at every reachable cursor, a unique row for lock/enchant, termination with probability 1, goal-or-FAIL end states. An inadmissible recipe is rejected with a reason.
- [x] Implement incremental belief propagation (entry distribution of step k → exit distribution, by solving the step's in-step absorbing chain). The search uses this; it must agree with the product-chain evaluation.
- [x] Tests:
  - hand-written recipes on the ring (remove all four, then adds with repairs and a lock) and on a Legendary case (change in place): exact figures checked against hand computation where small;
  - step risks sum to 1 − success, and step operations sum to the recipe's;
  - incremental propagation equals product-chain evaluation within 1e-9;
  - inadmissible recipes (illegal action, ambiguous lock, non-terminating loop, non-goal end) are rejected;
  - a risk appears only on steps whose own action can hit a kept row.
- [x] Run `npx vitest run src/solver/recipe.test.ts` and `npm run typecheck`, then the full suite.

### Task 2: Exact recipe search

**Files:**
- Create: `src/solver/recipeSearch.ts`, `src/solver/recipeSearch.test.ts`, `src/solver/testRecipeReference.ts`
- Modify: `src/solver/progress.ts`, `src/solver/progress.test.ts`

- [x] Generate candidate steps from a belief using only operation semantics, recipe prism filters and tokens:
  - remove: one per usable remove recipe, with `T` = the unwanted unlocked tokens it matches;
  - change: per reroll recipe, with `W` options and optional reroll repairs;
  - add: per add recipe, with `W` options and the repairs `reroll q` / `removeAndAdd q`;
  - lock: per target token present;
  - enchant: per row × missing target token.
- [x] **Feasibility gate (the first thing proven in this task, right after candidate generation; nothing else is built on the search before it passes).** Implement the search core: depth-first branch-and-bound over beliefs, with steps ≤ 20 and these pieces:
  - a memo keyed on the normalised belief;
  - for safe beliefs (every state in the safe win set), an admissible lower bound on cost: operations so far + Σ b(s)·safe-optimal operations(s) from `planSafe`;
  - for risky beliefs, an admissible upper bound on chance: Σ b(s)·V\*(s) from `planRisky`;
  - candidate ordering by bound, so a good incumbent comes early;
  - the lexicographic ranking from the Overview;
  - a deterministic tie-break;
  - `RECIPE_NODE_CAP` / `RecipeSearchCapError`.

  Run it on the player's ring (case 8), case 5, case 4 and the empty-amulet probe, and record the nodes expanded and the wall time of each in the Notes. The limit: the recipe phase takes at most 2 s on each of them on this machine, and the node cap is never reached. If the full class misses the limit, the only allowed remedy is to narrow the class by a stated canonical form, for example:
  - steps on the starting item's unwanted rows come first, in one fixed order;
  - each target affix or any-of group is produced by exactly one add or change step;
  - the lock comes directly after the step that produced its affix.

  The search stays exact over the narrowed class. Record the narrowing and what it costs on the cases (chance and operations against the full class where the full class finishes) in the Notes. Approximation, a time limit or a heuristic cut are not allowed. If the narrowed class still misses the limit, stop and report before Task 3.
- [x] Add a test-only `bounds: false` mode (memo kept, bounds off) to cross-check the pruning.
- [x] Progress: replace the `strategy` stage with a `recipe` stage. Report once per fixed number of expanded beliefs (a cheap counter, as a pass). Results must be identical with and without a sink.
- [x] Write the exhaustive enumerator in `testRecipeReference.ts` (every admissible recipe up to a small depth, in the class as finally fixed by the gate).
- [x] Tests:
  - on small synthetic inputs and small corpus items, the search equals the exhaustive enumerator: same objective, same recipe after the tie-break;
  - on the regression cases and probes, `bounds: false` gives the same objective;
  - the search is deterministic;
  - the progress stage is reported and progress tests are updated.
- [x] Run the touched test files, then the full suite.

### Task 3: Solve pipeline prints the recipe; the decision list goes

**Files:**
- Modify: `src/solver/solve.ts`, `src/solver/types.ts`, `src/solver/protocol.ts`, `src/solver/client.ts`, `src/solver/solve.test.ts`, `src/solver/solve.errors.test.ts`, `src/solver/regression.test.ts`, `src/solver/property.test.ts`, `src/solver/client.test.ts`, `src/solver/exactness*.test.ts`, `src/solver/testExactness.ts`
- Delete: `src/solver/strategy.ts` (after moving anything the recipe still needs), `src/solver/strategy.test.ts`, `src/solver/strategySelect.test.ts`, `src/solver/strategy.bounds.test.ts`, `src/solver/strategyWalk.test.ts`, `src/solver/testStrategyWalk.ts`, `src/solver/testPolicy.ts` (if unused), `src/solver/fixtures/exactness.json`

- [x] Update `SolveResult`:
  - `strategy` becomes `recipe`, truncated to `MAX_RECIPE_STEPS` = 20 with `omittedSteps`; it is `null` in the no-recipe state below;
  - `shape` becomes the recipe shape (per step: kind, recipe/Occultist, named affixes, want, repair);
  - `alternative` holds the at-hand risky recipe;
  - new `reference: { verdict: 'safe' | 'risky'; successChance: number } | null`, set when the unrestricted solver has a safe route and no safe recipe exists, or when its chance beats the recipe's by more than 0.01, and always set in the no-recipe state;
  - new `noRecipe: boolean`: the unrestricted solver has a route and the recipe class has none. This is a plain result state that crosses the worker boundary as data, never as an error.
  - `DependenceMain` compares verdict and recipe shape (the no-recipe state included). `toError` handles `RecipeSearchCapError`.
- [x] Rewrite `solveCore`:
  - "impossible" still comes from the unrestricted solver;
  - the verdict is the recipe's (safe / safe if you farm / risky);
  - the farming sets are searched with the recipe search, using the unrestricted safe win set as a cheap necessary prefilter; the recommended set is the one whose safe recipe has the fewest expected operations;
  - the cost warning's figure and its `cheaperWith` come from recipe searches;
  - when the unrestricted solver finds a route and the class has none, return the no-recipe state (`noRecipe: true`, `recipe: null`, `reference` with the unrestricted verdict and chance). It is a class defect to fix, never a verdict, and never a thrown error.
- [x] Remove `strategyBudget`, `STATABLE_COST_MARGIN`, `STRATEGY_SEARCH_BUDGET`, list conditions, exception cases and guarded items, and the code and tests that only served them.
- [x] Exactness suites: delete the staged-list fixture. Until Task 7, the suites check only that the corpus inputs regenerate from their definitions and that solves are deterministic.
- [x] Tests:
  - solve/regression/property tests assert the recipe verdicts and invariants: risks sum to 1 − chance, operations sum, every step names what it acts on, the `reference` rule;
  - no no-recipe state and no `RecipeSearchCapError` on the cases, probes or the 300-item corpus;
  - client/protocol round-trip of the new fields, including a synthetic no-recipe result.
- [x] Run the full suite and `npm run typecheck`.

### Task 4: Following the printed recipe works (walk test)

**Files:**
- Create: `src/solver/testRecipeWalk.ts`, `src/solver/recipeWalk.test.ts`

- [x] Write a concrete interpreter: given the full recipe, a cursor and a concrete `ItemState`, return the concrete action (through `toConcreteAction`) and the next cursor. Play it against the rules layer with seeded random outcomes.
- [x] On the ring, every regression case and probe, and a seeded corpus sample, assert:
  - at every reached state the recipe gives an action, or the walk is at the goal or a loss;
  - the success frequency matches the printed chance within 4 standard errors;
  - a safe recipe reaches the goal on every walk;
  - each step's printed count holds on every walk, and its reach chance matches the share of walks that reach it.
  - `property.test.ts` (criterion 1): walk every safe recipe concretely through the interpreter and assert that no outcome changes a row whose affix is in the target (Task 3 left it checking only the risk marks and the first action).
- [x] Carry the `KNOWN_ESTIMATE_GAPS` rule over unchanged: a measured abstraction cause, a strict match under `weights: uniform`, at most 4 SE + 0.03. Never add an entry to hide a recipe fault.
- [x] Run the new test, then the full suite.

### Task 5: The page prints the recipe

**Files:**
- Create: `src/ui/recipeView.ts`, `src/ui/recipeView.test.ts`, `src/ui/components/RecipeList.tsx`
- Modify: `src/ui/viewModel.ts`, `src/ui/components/PlanPanel.tsx`, `src/ui/components/VerdictPanel.tsx`, `src/ui/strings.ru.ts`, `src/ui/styles.css`, `src/ui/styles.test.ts`, `src/ui/components.test.ts`, `src/ui/viewModel.test.ts`, `src/ui/planFlow.test.ts`
- Delete: `src/ui/strategyView.ts`, `src/ui/strategyView.test.ts`, `src/ui/components/StrategyList.tsx`

- [x] Write `recipeView.ts` (pure, imports `format.ts`), one short line per step:
  - remove: "Remove Affix + Protector's Tuning Prism: Maximum Life, Life on Kill — 2 раза", or without a prism;
  - change: "Chaotic Reroll + … : Fire Resistance — повторять, пока не выпадет …";
  - add: "Add Affix + …: нужно одно из …; если выпало другое — Focused Reroll + …, повторять, пока не выпадет нужное — в среднем N";
  - lock: "Occultist: закрепить …";
  - enchant: "Occultist: зачаровывать …, пока не предложат …".
- [x] Naming rules: an affix from the starting item is named concretely; a rolled leftover is "выпавшее свойство" / "лишнее свойство"; an obtained wanted affix of an "any of" step is "полученное свойство".
- [x] Mark risk on the step itself: the kept affixes it can hit and its loss chance.
- [x] `RecipeList` is a flat, hook-free `<ol>` with no nested lists.
- [x] Add the truncation line for more than 20 steps, the materials line, the re-plan line, and the `reference` line ("есть маршрут надёжнее: …" / its chance) in the verdict block.
- [x] The no-recipe state: a `resultView` state in `viewModel.ts` that shows the reference verdict and chance, one plain line from a new string in `strings.ru.ts` (for this item no short recipe was found), and no list.
- [x] Remove the sub-list styles and strings; the colour tokens and contrast pairs stay valid.
- [x] Tests:
  - `recipeView` texts for every step kind;
  - a markup test over every regression case and probe: no nested `ol`/`ul` in the plan, and none of the forbidden wordings ("на незакреплённых строках", "(оценка)", "может не понадобиться", "пока не выполнится", brackets, and "и"/"или" joining conditions);
  - for the ring with every prism at hand: at most 12 steps, the steps pinned in order (operation, prism, affix), starting by removing or changing the four unwanted affixes and ending at the target;
  - `reference` line rendering;
  - the no-recipe state: the view model from a synthetic no-recipe result gives the reference verdict and chance and the plain line; the markup has that line and no `<ol>`;
  - the view-model, plan-flow and component tests updated.
- [x] Run the UI tests, then the full suite.

### Task 6: Measurements and performance

**Files:**
- Create: `src/solver/recipe.bounds.test.ts`
- Modify: `src/solver/perf.test.ts`, `src/solver/recipeSearch.test.ts` (if needed)

- [x] `recipe.bounds.test.ts` logs and asserts the following on the cases, probes and corpus:
  - step counts: ≤ 20 without truncation for every case and probe, ≤ 12 for the ring;
  - the distribution of the chance gap and the operations gap to the unrestricted optimum;
  - how often the `reference` line appears;
  - the optimality cross-check (`bounds: false` equal objective) on the cases, probes and a corpus sample.
- [x] Rework `perf.test.ts`:
  - time the main result, including the recipe search, with the `recipe` phase reported;
  - keep the progress-gap assertion with the `recipe` stage;
  - replace the selection-cost rule with this one: an entry whose reference solve meets its target must meet it with the recipe search, after optimisation (better candidate order, memo and bounds; never approximation);
  - list any remaining miss in `KNOWN_OVER_TARGET` with its measured phase breakdown and cause.
- [x] Record the figures, step counts, gaps and line frequency in this plan's Notes.
- [x] Run the full suite.

### Task 7: Record the exactness fixture once, from the final solver

**Files:**
- Modify: `src/solver/testExactness.ts`, `src/solver/exactness.test.ts`, `src/solver/exactness.named.test.ts`, `src/solver/exactness.split.test.ts`
- Create: `src/solver/fixtures/exactness.json`

- [x] Rewrite `project` for recipes:
  - per printed step: kind, action, prism, applies-to, want, repair, count, risk mark with loss chance;
  - then `omittedSteps`, verdict, reasons, success chance, `materials.operations` and `materials.prisms`, farming, the alternative's chance, `reference`, `noRecipe`, `dependsOn`;
  - numbers compare within 1e-9 relative; everything else compares exactly.
- [x] Commit the final solver. Record with `RECORD_EXACTNESS_FIXTURE=1`, with `solver: recipe` and a `note` that names the recording commit. Then restore the comparison through `solve` and the split worker path.
- [x] Run the full suite.

### Task 8: Verify acceptance criteria

- [x] `npm run typecheck`
- [x] `npm test` (long timeout or in the background)
- [x] `npm run test:coverage` (80 % on `src/rules`, `src/solver`, `scripts/data`)
- [x] `npm run build`
- [x] Confirm no scratch files are in the worktree, and `scripts/localPaths.test.ts` is green.
- [x] Browser check on the built page through `npm run preview` (vite preview): the ring (case 8) from an empty page to the printed list; write the step count and the first and last step into the Notes, with a screenshot-level description of the list.
- [x] Browser check: a Legendary item (case 4).
- [x] Browser check: a safe case (case 6).
- [x] Browser check: a risky case (case 5).
- [x] Browser check: at 320 px width in the light and the dark theme.
- [x] Go through the ticket's acceptance criteria 1 to 9 one by one and write the result of each (met, with the evidence: test name, figure or observation) into the Notes.

### Task 9: Update documentation

- [x] README:
  - the page and "How the route is chosen" describe the recipe class, the ranking, the `reference` line, the no-recipe state, the 20-step cap and the step wording;
  - drop the decision-list, margin and exception sections;
  - update the performance table and the exactness paragraph (the new recording commit, the retired staged-list fixture).
- [x] `CLAUDE.md`:
  - the `SolveResult` fields (`recipe`, `shape`, `alternative`, `reference`, `noRecipe`) and `DependenceMain`;
  - `recipeView.ts` / `RecipeList`;
  - the recipe invariants (admissibility, exact figures, risks summing, no nested list), the search's exactness rule, any canonical-form narrowing from the Task 2 gate, the node cap, the new perf rule, the fixture (`solver: recipe`);
  - remove the decision-list, margin and budget rules.

## Notes

To be filled during implementation:

- the feasibility gate (Task 2): nodes expanded and wall time of the recipe phase on case 8, case 5, case 4 and the empty-amulet probe; any canonical-form narrowing and its cost on the cases;
- step counts per regression case and probe;
- the ring's printed list, step by step;
- the distribution of the gap to the unrestricted optimum (chance and operations) over the cases, probes and corpus;
- how often the `reference` line appears;
- performance figures and any listed miss with its cause;
- the fixture recording commit;
- the browser check (Task 8);
- the result of each acceptance criterion (Task 8).

### Feasibility gate (Task 2)

Measured on the development machine, the recipe phase alone (`searchRecipe`, after the graphs and `planRisky`), every prism the case has at hand, step limit 20.

The full class does not finish:

- No narrowing: one step on case 8 took 3.4 s. Its rerolls and removeAndAdd repairs draw among the four unwanted rows, so one step's in-step chain from one state has 1,500 to 2,000 cursors. A step limit of 6 did not finish in 300 s.
- With only rule 1 below, on case 8:

  | Step limit | Time | Beliefs | Best |
  |---|---|---|---|
  | 5 | 0.6 s | 2,913 | 22.2 %, 17.85 operations |
  | 6 | 3.3 s | 20,946 | 22.2 %, 17.08 operations |
  | 7 | 14.3 s | 94,350 | 22.2 %, 17.08 operations |
  | 8 | 44.9 s | 312,782 | 34.3 %, 11.86 operations |

  It grows about 4× per step: there are about 61 admissible candidates per belief, and the V\* bound (82.4 %) cannot prune the chains of steps that lose nothing.
- Rules 1 and 2 without rule 3: a limit of 10 took 150 s (1.05 M beliefs).

The narrowed class (`recipeSearch.ts` header, `recipeClassAdmits`, `RecipeHistory`, `candidateSteps`):

1. Where the rarity allows a usable Remove Affix recipe, a Cube reroll and the removal of a removeAndAdd repair are taken only when their source rows hold at most one unwanted row. Elsewhere (Legendary items) every reroll is in the class.
2. Canonical order:
   - remove steps come first (the opening), in the data's order of removal recipes, each at most once;
   - an enchant may come anywhere, the opening included;
   - an add, change or lock ends the opening;
   - each aim (want, need; an enchant's is its target alone) is produced by at most one step;
   - a lock comes directly after the add or change step whose want holds every token it locks.
3. A repair uses its step's own prism: the reroll(s) with the craft's prism (or none), or the removal with it.

Variants tried:

- A removeAndAdd repair with any removal prism: the same objectives on the four gate cases, but 15 to 20× slower (18.7 to 24.5 s). Dropped.
- Letting an enchant into the opening without ending it: case 8 drops from 22.84 to 17.85 operations at the same chance and time. Kept.

The gate (limit 2 s, cap never reached; `RECIPE_NODE_CAP` = 1,000,000 beliefs):

| Entry | Recipe phase | Beliefs | Steps | Chance | Operations | V\* |
|---|---|---|---|---|---|---|
| case 8, rare ring, four affixes | 1.34 s | 28,121 | 5 | 22.2 % | 17.85 | 82.4 % |
| case 5, rare ring | 1.32 s | 27,607 | 7 | 34.3 % | 11.91 | 82.4 % |
| case 4, legendary pants | 0.22 s | 645 | 5 | 14.5 % | 12.07 | 87.1 % |
| probe: empty amulet | 1.32 s | 26,108 | 5 | 19.4 % | 13.92 | 82.4 % |

Cost of the narrowing, where the wider class finishes (case 8, rule 1 only):

- step limit 5: the same recipe value (22.2 %, 17.85 operations);
- limits 6 and 7: 17.08 operations against 17.85;
- limit 8: 34.3 % and 11.86 operations against 22.2 % and 17.85 at any limit.

So the narrowing costs case 8 at least 12 points of chance. The wider class could not be measured past 8 steps, nor on the other gate cases at their recipe lengths. The gap to V\* is large on every risky gate case.

Other entries:

- safe: boots 6 steps, 8.92 operations (π\* 8.74); junk boots 7 steps, 14.92 (π\* with its forced strip 15.73); axe 1 step;
- axe with no Adept's: π\* is safe, but the class has no safe recipe: one fixed repair cannot remove an arbitrary miss safely. The risky search finds a 1-step recipe at 66.7 % and 1.5 operations (V\* 100 %);
- probe: ring with no prisms: 6 steps, 0.93 % (V\* 6.99 %);
- probe: pants with no prisms: 5 steps, 2.49 %, equal to V\*.

`bounds: false` gives the same recipe on every regression case and probe, the slowest in about 6 s (case 5). Costs within `COST_TIE` = 1e-7 relative count as equal. That is above the about 1e-9 noise of the iterative `evaluateRecipe`, which the exhaustive reference ranks with.

### Solve pipeline (Task 3)

- `solveCore` searches recipes in this order:
  1. a safe recipe with the prisms at hand, when π\* is safe at hand;
  2. the farming sets, smallest first, each prefiltered by π\*'s safe plan with the set, then searched for a safe recipe (recommended: fewest expected operations, then prisms);
  3. the at-hand risky recipe;
  4. the risky farming sets, each prefiltered by π\* having a route with the set, ranked by the recipe's chance, then operations;
  5. otherwise the no-recipe state when π\* has a route, else impossible.
- `reference` compares with π\* over the same prisms as the printed recipe. It is `{ safe, 1 }` when π\* is safe (at hand, or with farming for a recipe that is not safe), or for a farmed safe recipe whose π\* is safe at hand. It is `{ risky, V* }` when V\* beats the recipe's chance by more than `REFERENCE_MARGIN` (0.01).
- In the no-recipe state, `verdict` is the reference's, `shape` is `NO_RECIPE_SHAPE` (`['noRecipe']`) and the figures are null or 0.
- Verdicts the class changes against π\* (the reference names π\*'s safe route in each):
  - case 2 with no Adept's: safe if you farm Adept's (π\* safe at hand);
  - the "stripping never cuts the safe route off" chest armour: safe if you farm.
- Results on the cases and probes are unchanged from the gate:
  - case 8: 5 steps, 22.2 %, reference 82.4 %;
  - case 5: 7 steps, 34.3 %;
  - case 4: 5 steps, 14.5 %, reference 87.1 %;
  - the empty amulet: 5 steps, 19.4 %;
  - the ring with no prisms: 5 steps, 0.96 %, reference 7.0 %;
  - the pants with no prisms: 2.49 %, no reference.
- No case, probe or corpus sample reaches the no-recipe state or the node cap.
- The cost warning's `cheaperWith` runs a safe recipe search per candidate prism. `safeOperationsFrom` (cost.ts) only served the old one and is removed.
- Progress: the main solve no longer reports `chanceAtLeast`. The risky search's running value bounds π\*'s chance, not the recipe's, so it is no lower bound on the shown chance. The field and its page text remain, always null; Task 5 can remove them.
- The page was switched to an interim `recipeView.ts` / `RecipeList.tsx` so it type-checks: a plain line per step and a flat `<ol>`. Task 5 still owns the final wording, the naming rules, the reference line, the no-recipe view and the clean-up of the old list strings and styles.
- Synthetic tests in `solve.test.ts` were rebuilt for the class: an add needs a repair of its own prism, so each add prism there has its own removal.

### Walk test (Task 4)

- The interpreter (`testRecipeWalk.ts`) takes the steps in solver terms from `solveWithSpecs` (solve.ts, tests only; its result equals `solve` without the dependence check). It reads the step semantics through the now-exported `stepDone`, `stepActionKey`, `nextPhase` and `STEP_DONE` of recipe.ts, and carries each action out through `toConcreteAction`. Each action is checked against the printed step:
  - the craft for the phase (the repair's in a repair phase), or the Occultist;
  - the locked or enchanted affix;
  - every row the action can change is named (a starting affix still on its own row), a leftover, or the locked row, as `appliesTo` says;
  - the stop condition read from the printed want agrees with the recipe's on entry and after each action;
  - a loss only on a step whose risk names the lost affix.
- 10,000 walks per case and probe, 4,000 per corpus input. Every case, probe and walked corpus input matches: 34 safe and 40 risky inputs, every safe one reaching the goal on every walk. Every printed count and reach chance holds. The largest chance gap is kept 051 (printed 0.1071, measured 0.1210, 2.8 SE). No `KNOWN_ESTIMATE_GAPS` entry is needed; the staged list's kept 081 entry did not carry over (printed 0.1428, measured 0.1420).
- `property.test.ts` walks every safe recipe 40 times with `safe: true`: every outcome of every action taken, drawn or not, leaves the target's rows alone, and every walk reaches the goal.
- Walk figures on the cases and probes (printed / measured chance, actions per walk):

  | Entry | Steps | Printed | Measured | Actions |
  |---|---|---|---|---|
  | case 4, legendary pants | 5 | 0.1449 | 0.1501 | 9.4 |
  | case 5, rare ring | 7 | 0.3434 | 0.3446 | 8.3 |
  | case 8, rare ring, four affixes | 5 | 0.2222 | 0.2257 | 10.7 |
  | probe: ring, no prisms | 5 | 0.0096 | 0.0091 | 14.5 |
  | probe: pants, no prisms | 5 | 0.0249 | 0.0266 | 3.3 |
  | probe: empty amulet | 5 | 0.1939 | 0.1907 | 13.8 |
  | case 1 boots, case 6 boots, case 2 axes (three) | 6, 7, 1 | 1 | 1 | 8.9, 15.0, 1.0 |

### The page (Task 5)

- Step wording (`recipeView.ts`):
  - a repeated Cube step ends with its average tries, "— в среднем N";
  - a fixed count above one is "— N раза";
  - a change with a repair states its aim once, "нужно …", then the repair: its own craft is done once, so "повторять" would be wrong there;
  - an aim of several affixes at once reads "на предмете нужно 2 из …" / "повторять, пока на предмете не будет 2 из …", since the item already holds some of them;
  - an enchant (one row) names the starting affix only when it can be no other; otherwise "лишнее свойство" (pants: earlier rolls decide which unwanted row is left);
  - a lock of an "any of" aim is "закрепить полученное свойство".
- The risk mark's chance and the list's lines carry no "(оценка)": `formatPercent` prints the bare "≈ 12,5 %", and the verdict block's estimates note covers them. Every other percentage on the page keeps the label.
- The reference line ("Есть маршрут надёжнее: …") and the no-recipe line sit in the verdict block. In the no-recipe state the chance line shows the reference's chance.
- The old decision-list strings (`STRINGS.list`: conditions, cases, guarded items) and the `.list-cases` styles are gone; the survivors moved into `STRINGS.recipe`.
- The ring (case 8), every prism at hand, as printed:
  1. Оккультист: зачаровывать «Maximum Life», пока не предложат «Critical Strike Damage Multiplier» — в среднем 8,1
  2. Remove Affix + Protector's Tuning Prism: «Life on Kill», «Fire Resistance» — 2 раза
  3. Focused Reroll + Aggressive Tuning Prism: «Strength», выпавшее свойство — повторять, пока на предмете не будет 2 из «Critical Strike Chance», «Critical Strike Damage Multiplier», «Vulnerable Damage Multiplier» — в среднем 4,5
  4. Add Affix + Aggressive Tuning Prism: на предмете нужно 3 из «Critical Strike Chance», «Critical Strike Damage Multiplier», «Vulnerable Damage Multiplier»; если выпало другое — Focused Reroll + Aggressive Tuning Prism, повторять, пока не выпадет нужное — в среднем 2,6 (risk mark: «Critical Strike Chance», «Vulnerable Damage Multiplier», ≈ 77,8 %)
  5. Add Affix + Pragmatic Tuning Prism: нужно «Cooldown Reduction»; если выпало другое — Focused Reroll + Pragmatic Tuning Prism, повторять, пока не выпадет нужное — в среднем 3
- Step counts as printed: case 1 boots 6, case 2 axes 1 (the farm results' at-hand alternative 1), case 4 pants 5, case 5 ring 7, case 6 boots 7, case 8 ring 5; probes: ring with no prisms 5, pants with no prisms 5, empty amulet 5. None is truncated.

### Measurements and performance (Task 6)

`recipe.bounds.test.ts` measures against π\* computed with the printed recipe's own prisms (at hand plus the ones to farm; `unrestrictedWith` in `testRecipeSearch.ts`). It covers the 11 cases and probes with a recipe and the 70 inputs of the walk tests' corpus sample (`corpusSample`) that have one: 81 inputs, 39 safe and 42 risky.

- Step counts:
  - cases: boots 6, the three axes 1, pants 5, case 5 ring 7, junk boots 7, case 8 ring 5;
  - probes: ring with no prisms 5, pants with no prisms 5, empty amulet 5;
  - corpus sample: min 1, median 2, p90 5, max 9.
  - Nothing is truncated. The ring (case 8) prints 5 steps against the limit of 12.
- Gap to π\*:
  - Safe recipes, operations over the cheapest safe route (the search's bound): min 0 %, median 2.3 %, p90 57.2 %, max 571 % (kept 019: 40.26 against 6.00).
  - Against π\*'s own safe plan, seven safe recipes are cheaper, because that plan forces a strip: junk boots, general 003, 006 to 009, 016. Over all safe recipes the gap is min −68.2 %, median 0 %, p90 28.7 %.
  - Risky recipes where π\* is safe with the same prisms: 2, general 010 (66.7 %) and kept 016 (16.7 %).
  - Risky recipes where π\* is risky, chance below V\*: min 0, median 21.7 points, p90 63.6 points, max 75.3 points (40 inputs). 4 are within 1 point.
  - Their operations against π\*'s are not like for like, because π\* is more likely: min −68 %, median −21 %, max +168 %.
  - The cases: pants 14.5 % against 87.1 %, case 5 34.3 % against 82.4 %, case 8 22.2 % against 82.4 %, ring with no prisms 1.0 % against 7.0 %, empty amulet 19.4 % against 82.4 %; pants with no prisms equal (2.5 %).
- The `reference` line:
  - appears on 40 of 81 inputs: 6 of 11 cases and probes, 34 of 70 corpus inputs;
  - on 2 of 39 safe recipes, both farmed safe recipes with a safe route at hand: case 2 with no Adept's and general 014;
  - on 38 of 42 risky recipes.
  - The test asserts that every input where π\* is safe against a risky recipe, or more than 1 point likelier, gets the line, and that a named route is never worse than the recipe.
- Optimality cross-check: `bounds: false` finds the same recipe on every third corpus input with a recipe (24 inputs, 35 searches). The cases and probes are checked in `recipeSearch.test.ts`. No search reaches the node cap.
- The bound holds everywhere: no recipe is likelier than V\* with its prisms, and no safe recipe is cheaper than the cheapest safe route.
- Performance (`perf.test.ts`, best of 3, alone on the development machine). The phases are explore at hand / planSafe / exploreFull / planRisky / recipe:

  | Entry | Total | Without the recipe search | Phases (ms) | Target |
  |---|---|---|---|---|
  | case 1 boots | 58 ms | 50 ms | 33 / 15 / 0 / 0 / 7 | 1 s |
  | case 2 axes (three) | ≤ 1 ms | ≤ 1 ms | | 1 s |
  | case 4 pants | 370 ms | 157 ms | 23 / 3 / 0 / 130 / 213 | 1 s |
  | case 5 ring | 4,279 ms | 2,951 ms | 492 / 57 / 0 / 2,400 / 1,329 | 1 s (known miss) |
  | case 6 junk boots | 256 ms | 223 ms | 142 / 53 / 0 / 0 / 33 | 1 s |
  | case 8 ring | 3,891 ms | 2,540 ms | 412 / 52 / 0 / 2,074 / 1,351 | 1 s (known miss) |
  | probe: ring, no prisms | 2,302 ms | 2,259 ms | 358 / 86 / 147 / 1,667 / 43 | 4 s |
  | probe: pants, no prisms | 100 ms | 52 ms | 16 / 2 / 6 / 28 / 48 | 4 s |
  | probe: empty amulet | 7,818 ms | 6,471 ms | 1,193 / 138 / 0 / 5,136 / 1,347 | 4 s (known miss) |

  - Every entry whose reference solve meets its target meets it with the recipe search too.
  - The three known misses (`KNOWN_OVER_TARGET`) miss without the search already. The cause is the risky path's `planRisky` (2.1 to 5.1 s); the recipe search adds about 1.3 s to each.
  - Largest gap between raw progress reports, with the `recipe` stage reported: case 5 151 ms, case 8 124 ms, the empty amulet 510 ms.
  - The deferred dependence check (logged only) takes 15.5 s on case 5, 15.0 s on case 8 and 20.5 s on the empty amulet. Each re-solves the risky path and the recipe search per possibility assumption.

### Memo reuse on near beliefs (review fix)

- The memo key rounds each mass to 12 significant digits, because the same belief reached by different step orders differs by a few ulps (up to about 1e-15 relative, on about 7 % of the memo hits of the slowest entries). Reusing an entry on the rounded key alone could alias distinct beliefs, so the key now only finds entries: an entry is reused on the identical belief, or on a near one only within the margin its search measured (`MemoEntry`). The margin is a Hilbert projective distance: every figure and bound is linear in the belief with non-negative coefficients, so within distance d each moves by a factor within e^±d; it is the smallest distance at which a `better` of the chosen rest against another candidate's rest, a `pruned` of a cut candidate against it, or a child's margin could turn (a step does not lengthen the distance). A reused rest's figures are evaluated afresh on the near belief, so the search gives, bit for bit, what the search reusing only identical beliefs (`nearReuse: false`, tests only) gives: `recipeSearch.test.ts` checks it on every case and probe.
- Measured (`perf.test.ts`, best of 3): the recipe phase of case 5 1,465 ms, case 8 1,458 ms, the empty amulet 1,522 ms; with reuse on identical beliefs only, 5,685, 5,228 and 6,052 ms. Largest progress gaps 405, 104 and 626 ms. The dependence check 16.3 s, 15.8 s and 22.7 s (37.0, 30.8 and 39.2 s with identical reuse only).

### Exactness fixture (Task 7)

- `project` records, per printed step: kind, craft (recipe, operation, prism; null for the Occultist), `appliesTo`, want, repair, count and the risk mark with its loss chance; then `omittedSteps`, verdict, reasons, success chance, `materials.operations` and `materials.prisms`, `prismsToFarm` and `farmOptions`, the alternative's chance, `reference`, `noRecipe` and, for the named entries, `dependsOn`.
- Recorded once with `RECORD_EXACTNESS_FIXTURE=1` on top of commit `f0e5cec` (the final recipe solver; only the exactness test helpers changed on top of it), `solver: recipe`. The recording took 370 s.
- Re-recorded after the review fix of the locked-row naming (commit `937064f`), which changed on purpose the affixes named by steps of general 066, 090, 155 and 161 (`appliesTo.named`; no figure, verdict or dependence). Recorded with `RECORD_EXACTNESS_FIXTURE=1` on top of `937064f` in a separate worktree (only the fixture note changed on top of it); the `f0e5cec` recording is retired.
- 313 entries: the 13 regression cases and probes (with the dependence check) and 300 seeded samples (200 `general`, 100 `kept`). Verdicts: 164 safe, 37 safe if you farm, 63 risky, 49 impossible. No entry is the no-recipe state; the longest recipe has 9 steps.
- Compare mode is back: `exactness.test.ts` (definition and random samples), `exactness.named.test.ts` (`solve` with the dependence check), `exactness.split.test.ts` (the split worker path with a recording progress sink). The full suite passes (43 files, 1171 tests, 453 s).

### Verification (Task 8)

- `npm run typecheck`: clean.
- `npm test`: 43 files, 1171 tests passed, 476 s, the performance test included (491 s on the re-run after the timeout change below).
- `npm run test:coverage`: 43 files, 1171 tests passed, 1,564 s. Covered layers: statements 96.9 %, branches 89.9 %, functions 97.9 %, lines 98.2 % (threshold 80 %).
  - The first coverage run failed two exactness samples on time alone: general 095 took 368 s and general 140 took 682 s against the 300 s limit. Plain, they take 59 s and 107 s, so v8 instrumentation costs about 6×.
  - Fix: `src/solver/testTimeouts.ts` (`testTimeout`) multiplies the long solver tests' limits by `COVERAGE_SLOWDOWN` (8) under PERF=off, which `test:coverage` already sets because instrumentation distorts timings. It covers the exactness, walk, bounds, progress, property, solve, search, client and perf tests. The plain run's limits are unchanged, and `npm test` was re-run on this state (43 files, 1171 tests, 491 s).
- `npm run build`: typecheck, `vite build` (main chunk 350 kB, worker chunk 81 kB), then `check-dist`: "offline-safe (4 files, data bundled, relative asset paths; worker minified, ES2020, one copy of the data)".
- Worktree: `git status --ignored` shows only the ignored build outputs (`dist/`, `coverage/`), `.ralphex/` and this run's suite log, which was deleted before the commit. No scratch file is tracked or untracked. `scripts/localPaths.test.ts` passes in the full suite. The browser-check script and screenshots lived in a temporary directory outside the repository.

Browser check: the built page through `vite preview`, driven by Playwright with the installed Chrome (headless), one fresh browser context per check, so each starts from an empty page with no saved session. Each check picks the item type and rarity, types every affix into the two comboboxes and clicks the matching option. Then it waits for the plan and for the deferred dependence check. Timings were taken while the coverage run loaded the machine, so they are only indicative.

- The ring (case 8, every prism at hand, 1280 px, light):
  - The plan appeared 3.4 s after the last edit; the dependence check finished at 16.4 s.
  - The page shows 5 steps in one flat `<ol>`, with no nested list in the plan and no truncation line.
  - The first step is "Оккультист: зачаровывать «Maximum Life», пока не предложат «Critical Strike Damage Multiplier» — в среднем 8,1". The last is "Add Affix + Pragmatic Tuning Prism: нужно «Cooldown Reduction»; если выпало другое — Focused Reroll + Pragmatic Tuning Prism, повторять, пока не выпадет нужное — в среднем 3".
  - Screenshot-level description, top to bottom:
    - The verdict block, on a grey panel: an amber "⚠ Рискованно." followed by "Безопасного маршрута нет…", the dashed "? Зависит от непроверенного правила" badge, "Шанс дойти до цели без потерь: ≈ 22,2 % (оценка)", the reference line "Есть маршрут надёжнее: шанс без потерь ≈ 82,4 % (оценка). Коротким рецептом он не записывается, поэтому здесь не показан.", the dependence line naming "Семейства свойств", and the small estimates note.
    - The "План" panel: five numbered lines, the same as in the Task 5 notes, each wrapping at most three lines at 1280 px.
    - Step 4 alone carries the risk mark: an indented pale-amber box with a dark-amber left border, "⚠ Риск: этот шаг может изменить «Critical Strike Chance», «Vulnerable Damage Multiplier»; шанс потери на этом шаге ≈ 77,8 %".
    - Under the list: "Ожидаемый расход: операций ≈ 17,9 (оценка), призм ≈ 9,7 (оценка).", the collapsed "Подробнее о расходе", and the re-plan hint.
- A Legendary item (case 4, the pants):
  - Risky, ≈ 14,5 %, with the reference line at 87,1 % and the dependence line "Chaotic Reroll: во что превращается строка".
  - 5 steps: Chaotic Reroll + Protector's (one of «Armor», «Resistance to All Elements», with a Focused Reroll + Protector's repair); Chaotic Reroll with no prism, risk-marked (≈ 85,5 %); then three Occultist enchants of "лишнее свойство". There is no Remove Affix on the Legendary item.
- A safe case (case 6, the junk boots):
  - "✔ Безопасно", with no chance line and no reference line.
  - 7 steps, no risk mark, ≈ 14,9 operations and ≈ 14 prisms. Two add steps state the removeAndAdd repair: "если выпало другое — Remove Affix + … , затем снова Add Affix + …; повторять, пока не выпадет нужное".
- A risky case (case 5, the ring):
  - Risky, ≈ 34,3 %, with the reference line at 82,4 %.
  - 7 steps, and only step 3 (Add Affix + Aggressive) carries a risk mark (≈ 65,7 %).
  - Steps 5 to 7 enchant «Fire Resistance» towards each of the three offensive targets in turn. By the recipe's semantics, a step whose aim is already on the item does nothing, so only one of them runs. The line does not say so; the walk test reads the printed stop condition the same way. This is noted here as a wording observation, not a defect of the criteria.
- 320 px (the ring), in the light and the dark theme:
  - There is no horizontal overflow (`scrollWidth − clientWidth` = 0). The list stays one flat numbered list, its lines wrap within the panel, and the risk box keeps its indent.
  - The dark theme applies (body `rgb(21, 23, 28)`): light text on dark panels, and the risk box dark amber with light text.
- On every check the page made no request outside its own origin. The only console error was one same-origin 404 on the very first page load (`/favicon.ico`, which the preview server answers with 404: the page has no favicon), logged once per browser run.

Acceptance criteria:

1. Met.
   - On the page, the ring prints 5 steps (≤ 12) in a flat list (browser check above).
   - `recipeView.test.ts` › "the player's ring (case 8), every prism at hand": "prints at most 12 steps, whole, ending at the target", "pins the steps in order: operation, prism, affixes" and "starts by removing or changing the four unwanted affixes".
   - The opening is an Occultist enchant of Maximum Life, Remove Affix of Life on Kill and Fire Resistance, then a Focused Reroll of Strength: all four unwanted affixes are dealt with before the first add.
   - `components.test.ts`: "has no nested list anywhere in the plan" and "uses none of the forbidden wordings in any printed list", over every regression case and probe.
2. Met. `recipe.bounds.test.ts` › "prints every case and probe whole, the ring in at most 12 steps". The step counts are in the Task 5 and Task 6 notes: at most 7, none truncated.
3. Met. `recipeWalk.test.ts`:
   - "following the printed recipe of every regression case and probe": 10,000 walks each;
   - "following the printed recipe on a seeded sample of the corpus": 4,000 walks per input; 74 inputs walked in all, cases and probes included (34 safe, 40 risky);
   - the walker fails any action the printed step does not name, a disagreeing stop condition, an unmarked loss, a loop and a non-goal end;
   - the measured chances are within 4 standard errors (largest 2.8 SE), and every safe recipe reaches the goal on every walk.
   - `property.test.ts` walks every safe recipe with every outcome checked. The figures are in the Task 4 notes.
4. Met, over the class as narrowed at the Task 2 gate.
   - `recipeSearch.test.ts` › "the search equals the exhaustive reference" (small inputs and 12 corpus items against `testRecipeReference.ts`).
   - "the pruning keeps the objective (bounds off agree)" on every case and probe.
   - `recipe.bounds.test.ts` › "finds the same objective with the bounds off on a corpus sample".
   - The ranking puts a safe recipe first whenever the safe search finds one (`solveCore`, Task 3 notes).
   - The gap distribution and the reference-line frequency (40 of 81 inputs) are in the Task 6 notes.
   - The narrowing's own cost against the wider class (at least 12 points on case 8) is recorded at the gate.
5. Met.
   - `recipe.test.ts`: "marks a risk only on the step whose own craft can hit a kept row".
   - `components.test.ts`: "marks risk only on steps whose own craft can hit a kept affix, with one mark per risky step" and "marks exactly the risky steps of a risky recipe".
   - `recipeView.test.ts`: "marks only a risky step…".
   - The walk test fails a loss on an unmarked step. On the page, only the step that can hit a kept affix is marked (cases 4, 5 and 8 above).
6. Met.
   - The fixture was recorded once with `RECORD_EXACTNESS_FIXTURE=1` on top of `f0e5cec`, `solver: recipe` (Task 7 notes), then re-recorded on top of `937064f` after the locked-row naming fix, and the comparison suites pass.
   - Performance: `perf.test.ts` passes. The three misses (case 5, case 8, the empty amulet) are in `KNOWN_OVER_TARGET`, with the cause measured in the Task 6 notes (`planRisky`, which misses without the recipe search already).
7. Met: typecheck, test, coverage and build above.
8. Met in Task 9: README and `CLAUDE.md` describe the recipe model (see the Task 9 notes).
9. Met: the browser check above.

### Documentation (Task 9)

- README: the intro, "Safe and risky" (the verdict is the recipe's, with the reference line), "How the route is chosen" (π\* as the reference, the recipe class and its canonical form with the narrowing's cost, the ranking and search order, the exact search, the node cap, the reference line with its frequency, the no-recipe state, the gap to π\*), "The printed recipe" (step wording, naming, risk mark, the 20-step cap, the ring's five steps), the progress stages (the `recipe` stage, no running chance), the dependence check's shape, the prism-count section, the code layout, the performance table and rules, and the exactness paragraph (`solver: recipe` on top of `937064f`, the locked-row naming fix; the first recording on top of `f0e5cec` retired; the retired `staged-list` fixture). The decision-list, margin, budget and exception sections are gone.
- The README performance table is a fresh run of `perf.test.ts` on this state (best of 3, machine kept awake): case 5 3,847 ms (2,609 without the search), case 8 3,924 ms (2,498), the empty amulet 7,651 ms (6,341); the dependence check 14.7 s, 14.6 s and 20.8 s; the largest progress gaps 105, 110 and 415 ms. The largest safe recipe in the exactness corpus is 173 operations (general 140).
- `CLAUDE.md`: the `SolveResult` fields (`recipe`, `shape`, `alternative`, `reference`, `noRecipe`) and `DependenceMain`, the test-only options, `recipeView.ts` / `RecipeList`, the recipe invariants (flat list, admissibility, exact figures, risks summing, ranking), the search's exactness rule and the canonical-form narrowing, the step caps and `RECIPE_NODE_CAP`, the reference rule, the walk test, the recipe-cost perf rule, the `recipe` progress stage and the fixture (`solver: recipe`, the retired `staged-list`). The decision-list, margin and budget rules are removed.

## Post-Completion

- Fill the Chrome timing table in README if measured.
