# The plan as a numbered list; the corrected Legendary rule; strategies a list can state

## Overview

The page stops asking for the outcome of every operation. After a solve, it prints the whole route from the current item to the target as one numbered list, written the way a knowledgeable friend would write it. Each item gives the operation, the prism (or the Occultist), the affixes it applies to, what counts as success and what to do otherwise. Repeats are folded, "any of" is stated, and risky items are marked. Three changes make this possible:

1. **The Legendary rule.** The fourth affix no longer makes an item Legendary. Rarity is whatever the player selects. A non-Legendary item can hold four affixes and Remove Affix works on it, because every recipe follows its data quality range, applied to the selected rarity.
2. **A route a list can state.** The solver still finds the unrestricted optimum, ranked by the player's priorities: the fastest safe route; if no safe route exists, the highest chance; after that, the number of steps. It then spends the remaining freedom on simplicity. Among routes that are equally good by those priorities (a safe route may cost at most a stated margin more), it prints one that a short list of rules states. When the best route is not that simple, the list still prints it exactly, with sub-lists of conditions. Every figure on the page is computed for the printed route.
3. **The page.** The outcome buttons, the one-step card, plan following and the ranked risky alternatives are removed. Under "safe if you farm", the at-hand risky route is printed as a second list in a collapsed block (this was the answer to the question asked during planning).

## Context

- Rules: `src/rules/actions.ts` (`withRows` promotes an item to Legendary on the fourth row; `recipeAccepts`; `occultistNotOffered`), `src/rules/state.ts` (`fullButNotLegendary`), `src/rules/types.ts` (`MAX_ROWS`), `src/rules/testUtil.ts` (`item()` defaults four rows to Legendary), `src/test/randomItems.ts` (forces Legendary on four rows and on kept starts).
- Solver:
  - the state model and exploration: `src/solver/abstract.ts` (`AbstractState.legendary`, the promotion in Add Affix, the state key and code), `explore.ts` (a comment on tie-breaking), `steps.ts`;
  - solving and evaluation: `solve.ts` (`solveCore`, `riskyResult`, `rankRoutes`, `checkDependence`, `sameNextAction`), `risky.ts` (`riskyRouteValues`), `cost.ts` (`planSafe`, `policyUse`), `winning.ts` (`policyReachable`, `policyReachesGoalSurely`);
  - plan following: `follow.ts`, `testFollow.ts`;
  - result types and the worker: `types.ts`, `protocol.ts`, `client.ts`, `progress.ts`;
  - test inputs and the exactness corpus: `regressionCases.ts`, `testExactness.ts`, `fixtures/exactness.json`;
  - tests: `keptWalk.test.ts`, `follow.test.ts`, `exactness*.test.ts`, `perf.test.ts`, `regression.test.ts`, `property.test.ts`, `solve.test.ts`, `risky.test.ts`.
- UI:
  - logic: `src/ui/reducer.ts` (promotion in `withRows`, the `setRarity` guard, the `MAX_ROWS` limit in `addRow`, `reportOutcome`), `session.ts` (four-row guard, `SESSION_FORMAT`), `planFlow.ts` (followed step, confirmation, change notice, `outcomeEvent`), `viewModel.ts` (`outcomeViews`, `groupOutcomes`, `actionView`, `stepView`, `routeView`, `resultView`, `affixListsView(...).full`);
  - components: `App.tsx`, `components/PlanPanel.tsx`, `NextAction.tsx`, `RiskyRoutes.tsx`, `VerdictPanel.tsx`, `ItemEditor.tsx` (the disabled non-Legendary option on a full item, the rarity hint, the "full" hint in place of the add field);
  - text and styles: `strings.ru.ts` (`rarityHint`, `item.full`), `styles.css`, `styles.test.ts`;
  - tests: `components.test.ts`, `viewModel.test.ts`, `planFlow.test.ts`, `reducer.test.ts`, `session.test.ts`.
- Docs: `README.md`, `CLAUDE.md`.
- Patterns to follow:
  - pure UI logic in pure modules, smoke-tested with `react-dom/server` and handler tests through `hostElements` walks;
  - plain structured-clonable results across `protocol.ts`;
  - progress through `ProgressReporter` stages and passes;
  - the exactness fixture procedure in `CLAUDE.md`;
  - `KNOWN_OVER_TARGET` entries with recorded reasons.
- Dependencies: none new.

## Design

### Part 1: rarity is an input

- `ItemState.rarity` is set by the player, and no operation changes it. `withRows` and `replaceRow` keep the rarity. `checkItemState` loses `fullButNotLegendary`, so a non-Legendary item with four rows is valid.
- Rarity is fixed for a whole solve, so it moves from `AbstractState` into `AbstractContext` (`rarity`). `stateKey`, `stateCode` and `decodeStateCode` drop the Legendary bit. Recipes are gated with `recipeAccepts(recipe, actx.rarity)`. The data gives Remove Affix quality 0–4, so it stays available on any non-Legendary item and unavailable on a Legendary one. A Legendary item's legal actions are unchanged.
- The page changes as follows:
  - the reducer promotes nothing, and `setRarity` always applies;
  - the rarity select no longer disables "non-Legendary" on an item with four affixes;
  - the session loses its four-row guard, and `SESSION_FORMAT` becomes 3;
  - the rarity hint becomes one line: the player sets the rarity themselves, the Cube recipe that makes an item Legendary is not modelled, and the fourth affix does not change the rarity.
- **The limit of four affixes per item stays, whatever the rarity.** `MAX_ROWS` still caps both lists. The reducer's `addRow` / `addTargetAffix` still refuse a fifth affix. When the list is full, the "На предмете уже четыре свойства." hint (`item.full`) still replaces the add field. Only what tied a full list to Legendary goes: the promotion, the disabled option and the old hint sentence.

### Part 2: the printed route

**The list model.** It is plain data, in `src/solver/types.ts`. A `Strategy` is an ordered list of `ListItem`s, read as a decision list: at any item state, do the first item that is not done yet, and within it the first case whose condition holds. Conditions come from a closed vocabulary, built from the game data, that the player can check at a glance on the item:

- at least n of the named affixes are on unlocked rows;
- none of the named affixes is on an unlocked row;
- a named affix is locked (it is on the Occultist row);
- the Occultist slot is free;
- the item has fewer than four affixes;
- conjunctions of these.

A named set is a list of affix names. When the set is "every unwanted affix a prism matches", the condition also carries that prism, so the page can say it in a few words. No condition refers to the full set of leftover affixes, except an *exception* case (described below).

A `ListItem` holds:

- `done`: a condition;
- `cases`: each case has an optional `when` condition, an action, and `aim`, the acceptable results of a random action ("any of");
- `appliesTo`: the affixes the item acts on;
- `count`: how many times the item is done, when that number is fixed;
- `expectedOperations`: the expected operations on the item each time it is reached;
- `reachChance`;
- `risk`: either null, or the kept affixes the item can hit with the chance that the route loses a kept affix on this item (the risks of all items sum to 1 − the success chance);
- `exception`: whether the item has a case whose condition names a specific set of leftover affixes.

`Strategy` also carries `plain` (no exceptions) and the truncation counts (see Size below).

**The class of statable strategies (the plan's definition).** A statable strategy is a decision list of *rules* with no exceptions. Each rule is an action with its natural condition. The conditions come from the operation semantics and the prism filters in the data, so no game names appear in the logic:

- Remove Affix + p: an unwanted unlocked row matches p.
- Add Affix + p: the item has fewer than four affixes, and a missing wanted affix is in p's pool.
- Focused Reroll + p: an unwanted unlocked row matches p, and a missing wanted affix is in p's pool.
- Chaotic Reroll + p: an unwanted unlocked row matches p.
- Occultist, keep: lock a wanted affix of a named "any of" group while the slot is free.
- Occultist, enchant: enchant an unwanted row (named by its affixes, or the row that already holds the slot) into any of a named group of missing wanted affixes.

The page prints rules in the order of their first use. An Add rule and the reroll or removal that repairs a wrong roll fold into one item: "Add Affix + p; needed: any of W; otherwise Focused Reroll + p until it is one of them". Successive Add or lock rules on one "any of" group are told apart by "at least k of W", which the page prints as "the one you got" and "the remaining ones".

The class covers the ticket's form:

- remove by category, through a prism or the prism-free strip;
- add through a prism, then reroll or remove until a wanted affix comes up;
- lock at the Occultist;
- repeat.

It also covers the reroll-in-place forms needed where Remove Affix is unavailable (Legendary items): Focused or Chaotic Reroll + p until the row is one of W, and the Occultist enchant.

**Compiling a policy into a list (`src/solver/strategy.ts`).** `compileStrategy(graph, policy, start, concreteStart)` turns any stationary policy over the abstract states into a `Strategy`:

1. Walk the states the policy reaches in a deterministic order: breadth-first, with outcomes by decreasing probability.
2. Group the policy's actions into rules. Each item's `done` is the negation of its rule's natural condition. Fold each repair into the item it repairs.
3. Check that the list induces exactly the policy at every reachable non-goal state.
4. Where it does not, add a case whose condition separates that state greedily, using the vocabulary: a conjunction of present/absent literals over the unwanted classes, ending at the exact leftover set if nothing shorter separates it. Such a case is marked as an exception.
5. A list that still mismatches after step 4 is a solver fault, and compilation throws.

Two more rules for compiling:

- Unwanted rows on the starting item are named by the current item's actual affixes; unwanted affixes a later roll brings in are named by their class.
- The per-item figures come from the policy's occupation measure over the reachable states: expected visits, computed by forward iteration to the tolerance `cost.ts` uses. These give each item's reach chance, expected operations and loss chance. The success chance and the expected materials stay the policy's own values from `policyUse` and the risky evaluation. So every figure is exact for the printed route.

**Choosing the printed route (`selectStrategy` in `strategy.ts`).**

1. Solve the unrestricted optimum π\* as today: from `planSafe` (fewest expected operations, then prisms, with the strip rule kept) or from `planRisky` (highest chance, then operations).
2. Build candidates deterministically, within a fixed evaluation budget, `STRATEGY_SEARCH_BUDGET`. The budget counts evaluations, not wall-clock time (see below). The candidates are:
   - π\* itself;
   - *rule-order policies* π_R: at each state, π_R takes the first rule of an ordered rule list R whose natural condition holds and whose action is legal. R0 orders the rules by their first use under π\*. R1 orders them by operation (remove, add, focused, chaotic, Occultist), with prisms in π\*'s first-use order;
   - local moves on R: move a rule up or down, drop a rule, or insert an unused rule ahead of a state where π_R fails;
   - π\* with ties broken by R: at each state, among the actions within the admissible margin, take the first by R.

   Each candidate's reachable states come from `explorePolicy`. Safety and certainty come from `policyReachesGoalSurely`, the success chance from the risky policy evaluation, and the operations and prisms from `policyUse`.
3. A candidate is admissible when:
   - **for a safe verdict:** every reachable action is safe; the goal is reached surely; the candidate strips wherever π\* strips; and its expected operations are ≤ (1 + `STATABLE_COST_MARGIN`) × π\*'s;
   - **for a risky verdict:** its success chance is ≥ π\*'s minus the solver's optimality tolerance (`OPTIMAL` in `risky.ts`), and its expected operations are ≤ (1 + `STATABLE_COST_MARGIN`) × π\*'s.

   π\* is always admissible, so safety is never lost and the chance never drops.
4. Print the admissible candidate with the fewest exception cases, then the fewest items, then the fewest operations, then the fewest prisms.

The constants and the rest of the selection:

- `STATABLE_COST_MARGIN`: the plan's bound is **10 %** of the fastest safe route's expected operations, with the same bound on operations among routes of maximal chance. Task 5 measures it and the Notes record the figures. The constant changes only with a recorded reason drawn from those measurements.
- `STRATEGY_SEARCH_BUDGET` = **48 candidate evaluations** per selection: π\*, R0, R1, the tie-broken π\*, and up to 44 local moves, tried in a fixed order. One evaluation is exploring one candidate policy plus evaluating it (safety, chance, operations). The count is the only limit, so the result does not depend on machine speed. The budget may be lowered only by evaluation count, under the performance rule in Task 7. It is never replaced by a time limit.
- "Safe if you farm": the main list is the safe route with the farmed prisms. `alternative` is the at-hand risky route, selected by the risky rules above and printed as its own list. The risky verdict's ranked alternatives (`routes`, `rankRoutes`, `riskyRouteValues`) are removed.
- The dependence check compares the verdict and the printed list's shape (per item: actions, prisms, named affixes, aims), not the first step alone. `DependenceMain` becomes `{ verdict, shape }`, where `shape` is a plain string array.
- Progress: a new stage, `strategy` ("Составляю список шагов"), reports each candidate evaluation as a pass. Results are identical with and without a sink.
- Size: the page prints at most `MAX_LIST_ITEMS` = **40** top-level items and at most `MAX_LIST_LINES` = **80** printed lines in total, where a top-level item counts as one line and each sub-list case as one more. Truncation keeps whole top-level items in order, cutting before the first item that would break either cap; a single first item longer than the line cap keeps its first cases up to the cap. The result carries `omittedItems` and `omittedLines` (the top-level items and the total lines left out), so the page never truncates silently. When either count is above 0, one line says how many items and lines were left out, and tells the player to follow the printed part, then update the current item and re-plan from there. The full untruncated list stays available to the tests through `compileStrategy`, and the walk test uses it.

### Part 3: the page

- The plan panel shows the verdict line and what belongs to it (reasons, chance, farming, warnings, the dependence badge or the "checking" line), then the numbered list.
- Below the list:
  - one compact materials line (expected operations and prisms), with the per-prism detail in a collapsed block;
  - the truncation line, when anything was left out;
  - the re-plan line: "If something unexpected drops, edit the current item; the plan is recomputed."

  Under "safe if you farm", a collapsed block holds the at-hand risky list and its chance.
- The pure module `src/ui/strategyView.ts` turns a `Strategy` into item views: Russian connecting text with English game names. It recognises these shapes:
  - removal ("Remove Affix + Protector's Tuning Prism: Maximum Life, Life on Kill — 2 раза");
  - add with "any of" and repair;
  - repeat-until, with the estimated tries;
  - lock ("the one you got");
  - reroll-in-place;
  - enchant-until-offered;
  - the generic sub-list "если …: …".

  Only risky items get a risk mark: the kept affixes they can hit and the estimated loss chance on that item.
- Removed:
  - the "Что получилось?" block, `NextAction.tsx` and `RiskyRoutes.tsx`;
  - the outcome views and the `reportOutcome` action;
  - in `planFlow.ts`: the followed step, the confirmation, the change notice and `outcomeEvent`;
  - `follow.ts`, `testFollow.ts`, `follow.test.ts` and `keptWalk.test.ts`;
  - `PlanPolicy`, plus `next`, `steps`, `policySteps`, `policy` and `routes` on `SolveResult`, with `RouteStep` / `StepRow` / `NextStep` if nothing else uses them;
  - `occultistNotOffered` and `Outcome.offered`;
  - the "Сравниваю рискованные маршруты" stage, if it only served the alternatives.

## Development Approach

- **Testing approach**: regular (code first, then tests), except the list semantics (the interpreter and the equivalence check), which are written test-first.
- Complete each task fully before moving to the next.
- Results change on purpose in Task 1. Task 1 also retires the old fixture's compare suites, keeping the corpus generators and the projection code. The new fixture is recorded once in Task 7, after the last solver change.
- `src/solver/testReference.ts` is not edited; `winning.test.ts` and `cost.test.ts` keep comparing with it.
- No game names in rules or solver logic. Russian UI text lives only in `strings.ru.ts`. Colours go only through tokens. No machine-specific paths, and no scratch files left behind. Measurements are either committed tests that log their figures, or run inline and not committed.
- `npm test` takes minutes. While iterating, run single files with `npx vitest run <file>`. Run the full suite at the end of each task, in the background, with a long timeout.
- **CRITICAL: every task MUST include new/updated tests**
- **CRITICAL: all tests must pass before starting next task**

## Implementation Steps

### Task 1: Rarity is what the player selects

**Files:**
- Modify: `src/rules/actions.ts`, `src/rules/state.ts`, `src/rules/testUtil.ts`, `src/rules/actions.test.ts`, `src/rules/rules.test.ts`
- Modify: `src/solver/abstract.ts`, `src/solver/explore.ts`, `src/solver/steps.ts`, `src/solver/regressionCases.ts`, `src/test/randomItems.ts`, and the solver tests that build four-row items or depend on promotion (`abstract.test.ts`, `regression.test.ts`, `property.test.ts`, `solve.test.ts`, `risky.test.ts`, `explore.test.ts`, `keptWalk.test.ts`, `follow.test.ts`)
- Modify: `src/solver/testExactness.ts`, `src/solver/exactness.test.ts`, `src/solver/exactness.named.test.ts`, `src/solver/exactness.split.test.ts`
- Delete: `src/solver/fixtures/exactness.json`
- Modify: `src/ui/reducer.ts`, `src/ui/session.ts`, `src/ui/strings.ru.ts`, `src/ui/components/ItemEditor.tsx`, `src/ui/reducer.test.ts`, `src/ui/session.test.ts`, `src/ui/viewModel.test.ts`, `src/ui/components.test.ts`

- [x] Rules: no promotion in `withRows` / `replaceRow`. Remove `fullButNotLegendary` and its text. Update the header comments of `actions.ts`, `state.ts` and `explore.ts` (the old "removals first, while not yet Legendary" reason).
- [x] Solver state model: move rarity into `AbstractContext`. Drop the Legendary bit from `AbstractState`, `stateKey`, `stateCode` and `decodeStateCode`, and gate recipes on the context's rarity. Drop `RouteStep.legendary`.
- [x] Test inputs keep the rarity they state. `item()` defaults to non-Legendary; case 4's pants and its probe pass `'legendary'` explicitly. `randomStart` and `randomKeptStart` draw the rarity independently of the row count, so both can produce non-Legendary four-affix items.
- [x] Add the player's ring as regression case 8, "8 rare ring, four affixes": non-Legendary; Strength, Maximum Life, Life on Kill, Fire Resistance → Critical Strike Chance, Critical Strike Damage Multiplier, Vulnerable Damage Multiplier, Cooldown Reduction; every prism at hand.
- [x] Page:
  - the reducer no longer promotes;
  - `setRarity` always applies;
  - `ItemBasics` no longer disables the non-Legendary option on a full item;
  - the session drops its four-row guard, and `SESSION_FORMAT` becomes 3;
  - the new one-line rarity hint.

  Keep the four-affix limit as it is: `MAX_ROWS`, the reducer's refusal of a fifth affix in `addRow` / `addTargetAffix`, and the `item.full` hint shown instead of the add field when the list is full. Only what tied a full list to Legendary goes.
- [x] Retire the kept-row fixture: delete `fixtures/exactness.json` and its compare suites. Keep the corpus generators, `project`, `differences` and the record mode for Task 7, and keep the stored-input-definition checks where they do not need the fixture.
- [x] Tests:
  - a non-Legendary four-row item has no problem;
  - its legal actions include Remove Affix;
  - adding or removing a fourth affix keeps the rarity, in the rules, the abstract model and the reducer;
  - a Legendary item's legal actions equal the pre-change list (pinned by recipe ids);
  - a fifth affix cannot be added to the item, nor to the target, for either rarity: the reducer returns the state unchanged, and the `ItemEditor` markup shows the `item.full` hint and no add field for a four-row non-Legendary item and a four-row Legendary one;
  - the rarity select has no disabled option on a full item;
  - an old-format session is discarded;
  - the random corpus contains non-Legendary four-affix items.
- [x] Update the `regression.test.ts` expectations to the new verdicts. Record each changed verdict of the cases and probes, and its reason, in the Notes.
- [x] Run `npm run typecheck` and `npm test`; both must pass before Task 2.

### Task 2: The list model, its interpreter and the compiler from a policy

**Files:**
- Modify: `src/solver/types.ts`
- Create: `src/solver/strategy.ts`, `src/solver/strategy.test.ts`
- Modify: `src/solver/cost.ts` (the occupation measure, if it belongs with `policyUse`)

- [x] Define `Strategy` (with `omittedItems` and `omittedLines`), `ListItem`, `ListCase`, `ListCondition` and `ListAction` as plain data (Design, Part 2).
- [x] `evalCondition` on abstract and on concrete states. `listAction(strategy, state)` picks the first item that is not done, then the first case that holds. It returns null at the goal, and "no item applies" as a distinct result.
- [x] `compileStrategy(graph, policy, start, concreteStart)`:
  - deterministic traversal;
  - rule grouping and repair folding;
  - the `done` conditions, including "at least k of W" for successive any-of items;
  - naming: the current affixes for unwanted rows on the starting item, classes for later unwanted affixes;
  - the equivalence check, with greedy refinement into exception cases; it throws on a remaining mismatch.
- [x] `truncateStrategy(strategy)`, applying `MAX_LIST_ITEMS` = 40 and `MAX_LIST_LINES` = 80 (Design, Size), which sets `omittedItems` / `omittedLines`. It never cuts silently: the counts always equal what was removed.
- [x] The occupation measure of a policy over its reachable states, and from it each item's `reachChance`, `expectedOperations`, `count` and `risk`. The item risks sum to 1 − the success chance, and the item operations sum to the policy's expected operations, both within tolerance.
- [x] Tests:
  - the interpreter on hand-built items and conditions;
  - the compiler on π\* of every regression case and probe: the list induces π\* at every reachable state;
  - the figure identities above;
  - an exception case appears exactly where a hand-built policy cannot be expressed by rules;
  - determinism: the same input gives the same list;
  - the list survives `structuredClone`;
  - the caps on a deliberately large input: a hand-built policy whose compiled list has more than 80 lines, through many exception cases under few top-level items (so the line cap, not the item cap, binds). The truncated list has at most 80 lines, keeps whole leading items, and reports `omittedItems` / `omittedLines` equal to the difference from the full list. A second input exceeds 40 top-level items.
- [x] Run `npm run typecheck` and `npm test`; both must pass before Task 3.

### Task 3: Choosing a statable route within the player's priorities

**Files:**
- Modify: `src/solver/strategy.ts`, `src/solver/strategy.test.ts`
- Modify: `src/solver/explore.ts` (if `explorePolicy` needs an entry point for rule policies), `src/solver/risky.ts` (export the policy evaluation it already has)

- [x] The rule vocabulary of a context, generated from its recipes, prism filters, target groups and unwanted classes, with natural conditions and legality per abstract state.
- [x] Rule-order policies π_R, and π\* with ties broken by R. Candidate generation (R0, R1, local moves) in a fixed deterministic order, stopping after `STRATEGY_SEARCH_BUDGET` = 48 candidate evaluations. The budget is a parameter of `selectStrategy`, with that default, so that tests and Task 7 can lower it.
- [x] Admissibility for safe and risky verdicts, with `STATABLE_COST_MARGIN` = 0.10, the strip rule respected, and π\* always admissible.
- [x] `selectStrategy`: the fewest exceptions, then items, then operations, then prisms. It returns the chosen policy, its full compiled list, the truncated list, and the number of evaluations used.
- [x] Progress: the `strategy` stage, one pass per candidate evaluated. The results are identical with and without a sink.
- [x] Tests:
  - a safe π\* always yields a safe printed route;
  - a risky selection's chance equals π\*'s within tolerance;
  - a safe selection's operations are ≤ (1 + margin) × π\*'s;
  - on a small hand-built graph where π\* needs an exception and a rule-order policy within the margin does not, the rule-order policy is printed;
  - beyond the margin, π\* is printed;
  - the evaluations never exceed the budget, and with a budget of 1 the printed route is π\*;
  - the result is identical with and without a progress sink.
- [x] Run `npm run typecheck` and `npm test`; both must pass before Task 4.

### Task 4: The solver result is the printed route

**Files:**
- Modify: `src/solver/solve.ts`, `src/solver/types.ts`, `src/solver/protocol.ts`, `src/solver/client.ts`, `src/solver/progress.ts`
- Modify: `src/solver/solve.test.ts`, `src/solver/risky.test.ts`, `src/solver/regression.test.ts`, `src/solver/progress.test.ts`, `src/solver/client.test.ts`, `src/solver/solve.errors.test.ts`
- Modify: `src/ui/strings.ru.ts` (the stage text), `src/ui/viewModel.ts` (the stage label only)

- [x] `solveCore` selects the printed route for safe, safe-if-you-farm and risky results. `strategy` (truncated, with its counts), `materials`, `successChance`, `prismShortfalls` and the cost warning all describe it. Safe-if-you-farm also gets `alternative: { strategy, successChance, materials } | null` for the at-hand risky route.
- [x] Remove the risky alternatives (`routes`, `rankRoutes`, `riskyRouteValues` and the stage only they used). Keep `next`, `steps` and `policySteps`, derived from the printed route's policy, until Task 6 removes them together with the page.
- [x] Dependence check: compare the verdict and the list shape (`strategyShape`, taken from the full compiled list). `DependenceMain` becomes `{ verdict, shape }`; update the protocol and the client.
- [x] Tests:
  - `solve` returns a list for every verdict that has a route, and none for done or impossible;
  - the figures equal the printed policy's own evaluation;
  - dependence flips on a changed shape;
  - the worker round trip keeps the list and its omission counts (structured clone, split path);
  - progress reaches the `strategy` stage;
  - the cancel and error paths are unchanged.
- [x] Run `npm run typecheck` and `npm test`; both must pass before Task 5.

### Task 5: Following the list works; the bound is measured

**Files:**
- Create: `src/solver/strategyWalk.test.ts`, `src/solver/testStrategyWalk.ts`
- Create: `src/solver/strategy.bounds.test.ts`
- Modify: `src/solver/regression.test.ts`, `src/solver/strategy.ts` (the constant, if the measurement justifies a change)

- [x] `testStrategyWalk.ts` plays a list against the rules layer, not the abstract model. It always uses the full compiled list, never the truncated one:
  - from the concrete item, it reads the list's own conditions to pick the item and the case;
  - it applies the action with `analyzeAction` and draws an outcome with the seeded RNG. An Occultist enchant is repeated until the wanted affix is offered, as the solver models it;
  - it stops at the goal or at a change to a kept row.

  At every state reached, it asserts that the list says what to do, and that a loss happens only on an item marked risky.
- [x] Criterion 3: walk the player's ring, every regression case and probe that has a route, and a seeded sample of the corpus (at least 30 inputs, from both random sets). The measured success frequency must match the printed chance within 4 standard errors, and must be exactly 1 for safe routes.
- [x] Criterion 1, solver side: the player's ring's list starts by removing the four current affixes and ends at the target. Pin the sequence of (operation, prism) per item and an item count in the 10–15 range. If the solver's best route has a different size, record why in the Notes and pin what it is.
- [x] Criterion 4, over the regression cases, the probes and the seeded corpus:
  - the printed route is safe whenever π\* is safe;
  - its chance is equal within tolerance when π\* is risky;
  - the safe overhead is ≤ the margin.

  The test logs, per input, the overhead, whether the list is plain, and its total line count.
- [x] Measure with the margin at 0 %, 5 %, 10 % and 25 %: the share of plain lists, the mean and maximum item counts, the mean and maximum line counts, and the mean and maximum overhead. Record them in the Notes, and justify the final `STATABLE_COST_MARGIN` there (10 % unless the figures argue otherwise). Also record how many corpus inputs exceed the item cap or the line cap.
- [x] Run `npm run typecheck` and `npm test`; both must pass before Task 6.

### Task 6: The page prints the list; outcome reporting and plan following go

**Files:**
- Create: `src/ui/strategyView.ts`, `src/ui/strategyView.test.ts`, `src/ui/components/StrategyList.tsx`
- Modify: `src/ui/components/PlanPanel.tsx`, `src/ui/components/VerdictPanel.tsx`, `src/ui/App.tsx`, `src/ui/planFlow.ts`, `src/ui/reducer.ts`, `src/ui/viewModel.ts`, `src/ui/strings.ru.ts`, `src/ui/styles.css`, `src/ui/styles.test.ts`, `src/ui/components.test.ts`, `src/ui/viewModel.test.ts`, `src/ui/planFlow.test.ts`, `src/ui/reducer.test.ts`, `src/ui/session.test.ts`
- Delete: `src/ui/components/NextAction.tsx`, `src/ui/components/RiskyRoutes.tsx`, `src/solver/follow.ts`, `src/solver/follow.test.ts`, `src/solver/testFollow.ts`, `src/solver/keptWalk.test.ts`
- Modify: `src/solver/types.ts`, `src/solver/solve.ts`, `src/solver/steps.ts`, `src/rules/actions.ts`, `src/solver/perf.test.ts` (drop the `followPlan` measurement), and the remaining tests that read the removed fields

- [x] `strategyView.ts` turns a `Strategy` into item views. Each view states, in order, the operation, the prism or Occultist, the affixes, the success condition and what to do otherwise. It recognises these shapes:
  - removal with count;
  - add with "any of" and repair-until, with the estimated tries;
  - "the one you got" / "the remaining ones";
  - lock;
  - reroll-in-place;
  - enchant-until-offered;
  - the generic sub-list.

  Only risky items get risk marks. When `omittedItems` or `omittedLines` is above 0, the view adds the truncation line: how many items and lines were left out, and that the player should follow the printed part, then update the current item and re-plan.
- [x] `StrategyList` (hook-free; an `<ol>` with nested lists for cases) goes in `PlanPanel`, under the verdict. Add the compact materials line (per-prism detail collapsed), the truncation line when present, and the re-plan line. For safe-if-you-farm, add a collapsed block with the at-hand risky list and its chance, with its own truncation line when present. Per-outcome percentages are not shown.
- [x] Remove:
  - the outcome buttons and `ReportOutcomeAction`;
  - the `reportOutcome` reducer action;
  - in `planFlow.ts`: the followed step, the confirmation, the change notice and `outcomeEvent`;
  - the confirming progress in `PlanPanel`.

  Keep cancel, retry, dependence retry and progress.
- [x] Remove `next`, `steps`, `policySteps`, `policy`, `PlanPolicy`, `RouteStep`, `StepRow` and `NextStep` from the solver result, and `occultistNotOffered` / `Outcome.offered` from the rules, wherever nothing else uses them.
- [x] Update the exactness projection to the list shape: per item, the actions, prisms, named affixes, aims, `done` kinds, and risk marks with loss chances; then the omission counts, the verdict, reasons, chance, materials, farming, the alternative's chance and `dependsOn`.
- [x] Styles: the list wraps long names (`overflow-wrap`), so the list causes no horizontal overflow at 320 px. Colours go only through `--color-*` tokens; add any new text/background pair to `styles.test.ts`.
- [x] Tests:
  - shape recognition per kind;
  - the "any of" and "the one you got" wording;
  - the risk mark only on risky items;
  - the truncation line, with its counts and the re-plan instruction, rendered for a result with `omittedLines` > 0 and absent when both counts are 0;
  - markup of `PlanPanel` for safe, safe if you farm (collapsed alternative), risky, impossible and done;
  - no outcome buttons, and no "Что получилось" in the markup;
  - a source grep test (through `node:fs`) that `src/ui` holds no `reportOutcome`, `onOutcome`, `outcomeEvent` or "Что получилось";
  - `planFlow` without following: edit, cancel, retry and dependence;
  - the reducer without `reportOutcome`.
- [x] Run `npm run typecheck` and `npm test`; both must pass before Task 7.

### Task 7: New exactness fixture and the performance figures

**Files:**
- Modify: `src/solver/testExactness.ts` (`FIXTURE_SOLVER` `staged-list`, and `FIXTURE_NOTE` naming the recording commit), `src/solver/exactness*.test.ts`
- Create: `src/solver/fixtures/exactness.json`
- Modify: `src/solver/perf.test.ts`, `src/solver/strategy.ts` (the budget, only under the rule below)

- [x] Performance: the targets stay (1 s per case main result, 4 s per probe), and the timed solve now includes the selection. Drop the `followPlan` budget. For every regression case and probe, measure the main result twice: once with the selection (the default budget) and once without it (budget 1, π\* compiled only). Log both in the test output.
- [x] Apply the selection-cost rule:
  - an entry that meets its target without the selection must also meet it with the selection. If the selection pushes such an entry over its target × `PERF_MARGIN`, lower `STRATEGY_SEARCH_BUDGET` deterministically (by evaluation count: 48 → 32 → 24 → 16 → 8) until every such entry meets it. Never add such an entry to `KNOWN_OVER_TARGET`. After a budget change, re-run the Task 5 bound tests and record the new figures;
  - an entry that misses its target even without the selection goes in `KNOWN_OVER_TARGET`, with that reason and the measured figures, as today. No result is approximated.
- [x] Keep the progress-gap assertion (the largest raw gap < 1 s) on the slowest main results, including the `strategy` stage.
- [x] After the last solver change (including any budget change), record the fixture once with `RECORD_EXACTNESS_FIXTURE=1`: the regression cases (case 8 included) and the probes, with the dependence check, plus 200 `general` and 100 `kept` samples. The note names the commit it was recorded on top of and says never to re-record it from a later solver. Restore the compare suites, through `solve` and the split worker path.
- [x] Record in the Notes:
  - the fixture's verdict counts;
  - the final `STRATEGY_SEARCH_BUDGET`, and any lowering with the entries that forced it;
  - per entry, the timing with and without the selection;
  - every `KNOWN_OVER_TARGET` entry and its reason.
- [x] Run `npm run typecheck` and `npm test`; both must pass before Task 8.

### Task 8: Verify acceptance criteria

- [x] Criteria 1–7 are covered by the tests of Tasks 1, 5, 6 and 7. Re-run them, and check that the Notes hold the verdict changes, the bound measurements, the budget and the performance figures.
- [x] Criterion 8: the list CSS has no fixed widths, and `styles.test.ts` passes in both themes.
- [x] Run `npm run typecheck`, `npm test`, `npm run test:coverage` (the thresholds hold for `src/rules`, `src/solver` and `scripts/data`) and `npm run build` (including `check-dist`).
- [x] `grep` the repository for leftovers: the "fourth affix" promotion text, `fullButNotLegendary`, `followPlan`, `reportOutcome`, `RiskyRoutes`, `NextAction`, `policySteps`.
- [x] Criterion 11, a manual check (run as a scripted check: Playwright driving the installed Chrome against `vite preview`, not by hand) in a browser against the built page (`npm run build`, then `npx vite preview`). Record the result of each item below in the Notes:
  - [x] the player's ring of criterion 1 (the list starts and ends as Task 5 recorded, not with four removals; see the Notes), from an empty page to the printed list: the list appears without a click and starts as Task 5 recorded (Focused Reroll + Aggressive on «Strength»); its end at the target is past the truncation line, in the full list `regression.test.ts` pins;
  - [x] a Legendary item: rarity stays Legendary, no Remove Affix appears in the list, and a fifth affix cannot be added;
  - [x] a safe case (case 1's boots): a safe verdict, no risk marks, and the materials line;
  - [x] a risky case (case 4's pants): a risky verdict, risk marks only on the marked items, and the chance shown;
  - [x] 320 px in the light and the dark theme: the list does not overflow horizontally and stays readable.

### Task 9: Update documentation

- [x] README:
  - the opening paragraph: the list replaces the one-step card and the outcome clicks;
  - Confirmed rules: the corrected rarity rule, and the note that the Legendary recipe is not modelled; the four-affix limit applies to every rarity;
  - "How the route is chosen": the priorities, the statable class, the margin with its measured justification, the search budget, and exceptions;
  - "The page": the list, the folding, "any of", risk marks, materials, the re-plan line, the safe-if-you-farm block, and the item and line caps with their truncation line;
  - the progress stage list;
  - remove "How a reported outcome is handled", the prism-count decrement on reports, and the followed-step column of the performance table;
  - the new performance table, with and without the selection;
  - the exactness section: the new fixture, and the kept-row fixture retired.
- [x] `CLAUDE.md`:
  - the layering notes for `SolveResult` (the strategy with its omission counts, the alternative, `dependenceChecked`; no `policy`; the `DependenceMain` shape);
  - `planFlow` without following;
  - the exactness paragraph: the new fixture and its recording commit; the kept-row fixture retired like v1;
  - the performance targets without `followPlan`, and the selection-cost rule (lower the budget rather than add a `KNOWN_OVER_TARGET` entry);
  - the list-model invariants: the equivalence check, the exact figures, the margin and budget constants, and the caps;
  - the context depends on item type and rarity.
- [x] No machine-specific paths in the docs.

## Post-Completion

- Fill the Chrome timing table in the README if it was measured.

## Notes

To be filled in during implementation:

- Task 1: the new verdicts of the regression cases and probes, with the reason for every change.
- Task 5: the margin measurements and the justification of `STATABLE_COST_MARGIN`; the player's ring's list shape; how many corpus inputs exceed the caps.
- Task 7: the fixture's verdict counts and the recording commit; the final `STRATEGY_SEARCH_BUDGET` and any lowering; the per-entry timings with and without the selection; the misses with their reasons.
- Task 8: the result of each item of the manual browser check.

### Task 1: verdicts under the corrected Legendary rule

No verdict of a regression case or probe changed. Compared with the retired kept-row fixture (commit `244c4a8`), with the dependence check on:

| Entry | Verdict | Change |
|---|---|---|
| 1 magic boots | safe | none (8.738 operations) |
| 2 rare axe, Adept's at hand | safe | none |
| 2 rare axe, no Adept's | safe | none |
| 2 rare axe, a row enchanted, no Adept's | safe if you farm (Adept's) | none |
| 3 rare amulet | impossible | none |
| 4 legendary pants | risky | none (now Legendary explicitly; chance 0.8708, 29.49 operations) |
| 5 rare ring | risky | same chance 0.8242; expected operations 22.72 → 20.59; `dependsOn` `[families]` → `[]` |
| 6 rare boots, three unwanted affixes | safe | none |
| 7 two skill ranks | impossible | none |
| 8 rare ring, four affixes (new) | risky | chance 0.8242, 21.62 operations; first step Focused Reroll + Aggressive |
| probe: 5 rare ring, no prisms | risky | chance 0.06980 → 0.06994; operations 14.47 → 14.70 |
| probe: 4 legendary pants, no prisms | risky | none |
| probe: empty amulet | risky | same chance 0.8242; operations 25.24 → 23.11 |

The reason for every change: a ring or an amulet with four affixes stays non-Legendary, so Remove Affix stays legal after the fourth Add. The route can remove a wrong fourth roll instead of rerolling it or stripping earlier, and it gets cheaper (case 5, the empty amulet) or slightly more likely to succeed (the ring probe, whose route trades a little cost for it). Case 5 no longer depends on the families assumption: with Remove available on the full ring, switching families off no longer changes the verdict or the first step. Cases 4 and 5 keep their risky verdicts for the same reasons as before. Every target affix obtained along the way is kept, and no route finishes without a step that can hit one.

Test changes that follow from the rule:

- `solve.test.ts`, the farming test with synthetic prisms: the old item (X, J, Y+ench → X, T, Y) needed P2 and P3 only because the fourth affix made it Legendary. Now P2 alone is safe: remove J again after each wrong add until T comes up. The item is now X, J, K, Y+ench → X, T, Z, Y, where both J and K must go, so the pair and the single-prism cases test the same thing again.
- `regression.test.ts`, case 5: "removals before the fourth affix" became "also removes on a ring with four affixes".
- `progress.test.ts`: the fast risky samples were read from the retired fixture. They are now regenerated from (set, slot, seed) through `randomInput`. The list was re-chosen under the new generator: 33 risky samples whose main result took under 400 ms.
- `perf.test.ts`: case 8 is in `KNOWN_OVER_TARGET` (the risky path, like case 5) and among the progress-gap entries.
- Random corpus with rarity drawn independently of the row count (`randomStart` 30 % Legendary, `randomKeptStart` 50 %). A scan of the corpus walk found general: 131 safe, 23 safe if you farm, 23 risky, 23 impossible; kept: 51 safe, 10 safe if you farm, 15 risky, 24 impossible.

### Task 2: list model decisions

- Conditions are plain data (`ListCondition` in `types.ts`): counts of an affix set on the unlocked rows or on the item (with `min`/`max`), the locked row, the free slot, the free row, and `all`/`any`/`not`. `all` of nothing holds, `any` of nothing does not. Every affix set is a union of whole token classes, so a condition has the same value on a concrete item and on `abstractItem` of its abstract state. A count carries `group` (`unwanted` with its prism, `wanted`, or `specific`) and `named` (the starting item's own affixes in the set) for the page.
- `Strategy.goal` holds the target affixes, so `listAction` can return null at the goal without the context.
- Natural conditions follow the design, with two additions from the same operation semantics. First, a rule that works on a row a prism matches (Remove, Focused, Chaotic) may carry a guard: no wanted affix on an unlocked row the prism matches. A safe action's rule is tried guarded first. Without the guard, the strip (Remove Affix without a prism) stayed "not done" after the first wanted affix arrived, and every later state needed an exception (case 6: 28 lines → 20). Second, an Add or reroll item carries its progress, "fewer than k of W on the item", in place of "a wanted affix of W is missing". A post-pass drops progress wherever that changes nothing.
- Exceptions separate a state greedily. The literals are prism-wide unwanted presence, per-class presence, the slot and the free row. Each step excludes the most wrongly answered states and, on ties, keeps the most rightly answered ones; if nothing shorter works, the state's exact rows. The prism-wide literals and the tie-break cut π\*'s lists sharply: the ring probe went from 382 lines to 78.
- Lines: a top-level item is one line, plus one per exception case. A folded repair, or any other non-exception case, prints on the item's own line. A cut first item keeps its first exception cases up to the cap, plus its non-exception cases.
- `ListItem.expectedOperations` is the item's expected operations over the whole route, from the start (unconditional), so the items sum to the route's figure. The per-reach tries the page shows are this divided by `reachChance`. `risk.lossChance` counts outcomes to FAIL and to states where the policy ends without the goal (the risky plan's lost states).
- π\* as compiled (before Task 3's selection): every safe case is plain except case 6 (9 items, 20 lines). The risky ones carry exceptions: case 4 has 19 items and 62 lines, case 5 has 11 and 49, case 8 has 26 and 196, the ring probe 13 and 78, the empty amulet 17 and 50. The pants probe is plain, with 7 items. Compiling takes at most about 170 ms (the ring probe).

### Task 3: selection decisions

- Candidates are policies over π*'s own graph, not explored again through `explorePolicy`: that graph already holds every action the solve may take (the safe graph for a safe verdict, the graph with the prisms at hand for a risky one), so a rule-order policy is read off it directly. `explore.ts` is unchanged.
- The vocabulary per context: every recipe at hand (guarded first where the guard applies, then unguarded), the Occultist keep over the target group, and per wanted affix the Occultist enchant of an unwanted row and of the locked row. An Occultist rule's rows are π*'s first-use order, then the rest of its group. A rule whose natural condition can never hold is left out.
- "Within the admissible margin" for the tie-broken π*: the plan's allowed actions (safe: the actions of `planSafe`, so the strip rule holds; risky: the probability-optimal ones) whose one-step cost under π*'s values is within (1 + margin) of the state's value.
- A rule order "fails" at the first state of its breadth-first walk where its action is not among those admissible actions (or it has none). Insertions put an unused rule that gives an admissible action there just ahead of the rule that fired. Local moves restart from every improvement of the rule-order chain; a candidate whose policy (its actions at the states it reaches) repeats one already evaluated costs nothing.
- Admissibility (safe): every action safe, the goal certain, a strip wherever the safe plan forces one, operations at most (1 + margin) × π*'s. Risky: `riskyPolicyUse` (exported from `risky.ts`) on the plan's cost MDP; chance at least π*'s minus `OPTIMAL`, operations within the margin. Only admissible candidates are compiled. `selectStrategy` takes `margin` as an option too, for Task 5's measurements.
- Ranking ties within 1e-9 relative on operations and prisms keep the earlier candidate, so π* wins every full tie.
- First results at the default budget (time on this machine): boots 6 → 4 plain items (rule order, same 8.738 operations), case 6 17 lines with 8 exceptions → 9 lines with 1 (rule order, 15.80 operations), case 4 62 → 52 lines (π* with ties broken, chance unchanged, 31.18 operations), empty amulet 50 → 45 lines (ties), pants probe 7 → 5 items (ties). Cases 5 and 8 and the ring probe keep π*: no rule order keeps their chance. The selection took at most about 360 ms on the cases and probes (the ring probe, case 8 about 340 ms), and 3.3 s on the general corpus sample with seed 20261134 (a risky route of 359 lines), which Task 7's performance rule must account for.
- The selection tests are in `strategySelect.test.ts`, a file of their own so they run beside `strategy.test.ts`. They cover every case and probe with a route (each also with a budget of 1, and each with and without a sink), the budgets 1 to 8 on case 4, a sample of 12 + 13 seeded corpus inputs (general seed 20261134 left out: the test helper takes about 17 s to find its π*), and the synthetic case: start J1, J2, target T, recipes strip, Focused + P, Add + Q and Chaotic + Q, where π* (3.16 operations) needs an exception and a rule order (3.34, +5.7 %) does not; at margins 0 and 5 % π* is printed.


### Task 4: the solver result is the printed route

- `SolveResult` gains `strategy` (the printed list, truncated, with its omission counts), `shape` (`strategyShape` of the full list, so the page can send it with the dependence request) and `alternative` (safe if you farm: the at-hand risky route's list, chance and materials). `routes` and `RiskyRoute` are gone; the page's collapsed risky-routes block (`RiskyRoutes.tsx`, `routeView`, its strings and styles) went with them, because nothing fed it any more. `next`, `steps`, `policySteps` and `policy` now come from the printed route's policy.
- The shape of an item is its actions (with prisms and Occultist rows), `appliesTo` and aims, as JSON strings; figures and conditions are left out. The `riskyCost` stage stays (the cost search uses it), with the text "Считаю расход рискованного маршрута"; the second `riskyCost` stretch (the route values) is gone, and the `strategy` stage follows.
- A risky route that needs a missing prism: the prism sets are ranked by their π*'s own chance and operations (`plan.success`, `plan.ssp.operations`), and only the best set's route is selected.
- The cost warning carries the printed route's operations; `cheaperWith` still compares the fastest safe route with each prism against π*'s operations.
- `SolveOptions.strategyBudget` (tests only, never crosses the worker) passes the budget to `selectStrategy`; 1 prints π*. The plan-following tests (`follow.test.ts`, `planFlow.test.ts`) and the two π*-specific next-step tests (the pants with three rows kept) solve with it: π* is optimal from every state it reaches, so a followed step equals a fresh solve, while a route the selection prefers is chosen for its own start only. With the default budget that item prints one item (enchant "to Bash" straight into Resistance to All Elements, 25.56 operations against π*'s 25.41).
- The dependence check now compares the list's shape, so it flags more: with the families rule off, the list changes (an item more, or other Occultist row choices) on most cases. The main results' `dependsOn` (cases, then probes): boots `[families]`, axe with Adept's `[]`, axe without `[families]`, enchanted axe `[]`, amulet `[]`, pants `[families, chaoticDestination]`, ring `[families]`, case 6 `[families]`, case 7 `[families]`, case 8 `[families, chaoticDestination]`, the ring probe, the pants probe and the empty amulet each `[families, chaoticDestination]`.
- The printed routes of the cases and probes (main solve, time on this machine without the dependence check): boots 4 items (84 ms), axes 1–2 items, the enchanted axe 1 item with an at-hand alternative of 2 items at 0.6667, case 4 20 items and 52 lines (0.8708, 31.18 operations, 0.29 s), case 5 11 items and 49 lines (0.8242, 20.59, 3.1 s), case 6 8 items and 9 lines (15.80, 0.27 s), case 8 26 items and 196 lines, printed as 5 items and 59 lines with 21 items and 137 lines left out (0.8242, 21.62, 3.3 s), the ring probe 13 items and 78 lines (0.0699, 14.70, 2.8 s), the pants probe 5 items (0.0249, 3.77), the empty amulet 16 items and 45 lines (0.8242, 25.19, 7.1 s). The dependence check re-solves with the selection too; it took up to about 14 s more on the empty amulet. Task 7 measures and accounts for this.

### Task 5: following the list, and the bound

- The walk (`testStrategyWalk.ts`) plays the full compiled list against the rules layer: it reads the list's own conditions on the concrete item, maps the list action to a concrete one (an Occultist row is the locked row, or the first of the action's row classes on an unlocked row; an enchant into a class takes a member the enchant can offer, drawn by weight, as if repeated until offered), analyses it with `analyzeAction` and draws an outcome. It stops at the goal, at a change to a kept row, or at the risky plan's lost states (read through the abstract state, where the route ends). It faults when the list says nothing on a live item, names an illegal action, loses a kept affix on an item not marked risky or not naming that affix, or runs past a step cap.
- Criterion 3: every regression case and probe with a route (10,000 walks each) and a corpus sample (4,000 walks each) match the printed chance within 4 standard errors; the safe ones reach the goal on every walk. The sample is the first 25 slots of both random sets (seed base + slot; general slot 5 left out, its π* takes the helper about 17 s) plus the 33 fast risky samples of `progress.test.ts` (now `FAST_RISKY` in `testExactness.ts`): 70 inputs with a route, 33 of them risky. The player's ring: printed 0.8242, measured 0.8298.
- One known gap, not a fault of the list: kept slot 81 (seed 1000081), a Legendary ring under `nWeight`, prints 0.7320 but the walk measures 0.7114 over 50,000 walks (−10 SE). With weights `uniform` it prints 0.7203 and measures 0.7221 (+0.9 SE). The gap is the abstract model's documented estimate of a junk class's remaining weight (its weight scaled by the unused share), which is exact under `uniform` but not when the class's members weigh differently. The test lists it in `KNOWN_ESTIMATE_GAPS` with that reason: it checks the input strictly under `uniform`, and under its own assumptions within 4 SE plus 0.03.
- Criterion 1: the player's ring (case 8) prints π* itself, not a strip-first list of 10–15 items. The full list has 26 items and 196 lines. The page shows the first 5 items (59 lines) and says 21 items and 137 lines were left out. The first item is Focused Reroll + Aggressive on Strength, and the list ends with Add Affix + Aggressive at the target. `regression.test.ts` pins the (operation, prism) sequence of every item. Why:
  - π*'s chance is 0.8242 at 21.62 expected operations. A route that removes the four affixes first keeps that chance, but as a stationary list it costs 24.46 operations, 13.1 % more, beyond the 10 % margin.
  - Stripping is 4 operations, and building from the empty ring costs 19.46, so a strip phase followed by π* would cost 23.46 (+8.5 %). A list cannot state that route, because it is not stationary. The affix classes the strip removes come back mid-build, and there π* does something cheaper than removing them. A stationary "strip while every row is one of the start's classes" therefore pays one more operation.
  - No rule order keeps the chance. At 25 % the selection prints a tie-broken π* of 20 items and 111 lines (25.09 operations), still not strip-first.
- Criterion 4 (`strategy.bounds.test.ts`), on 81 inputs (11 cases and probes, 70 corpus, 39 risky) at every margin measured: the printed route is safe whenever π* is (every reached action safe, the goal certain, no risk marks), its chance equals π*'s within `OPTIMAL` when π* is risky, and its overhead is at most the margin. Per input at 10 %: the safe overheads are 0 to 9.6 %, the risky ones 0 to 9.8 % (kept 59). Case 4's pants are at +5.7 %, the empty amulet at +9.0 %, case 6 at +0.5 %.
- The margin, over the same 81 inputs:

  | margin | plain lists | items mean / max | lines mean / max | overhead mean / max | over the item cap | over the line cap |
  |---|---|---|---|---|---|---|
  | 0 % | 56.8 % | 5.37 / 26 | 17.27 / 274 | 0 / 0 | 0 | 4 |
  | 5 % | 60.5 % | 5.31 / 26 | 17.01 / 304 | 0.2 % / 3.8 % | 0 | 4 |
  | 10 % | 61.7 % | 5.14 / 26 | 16.58 / 275 | 0.9 % / 9.8 % | 0 | 4 |
  | 25 % | 63.0 % | 4.93 / 21 | 15.47 / 268 | 2.0 % / 20.6 % | 0 | 4 |

  `STATABLE_COST_MARGIN` stays at 10 %. It gets most of the simplification that a margin buys (plain lists 56.8 % → 61.7 %, mean items 5.37 → 5.14) for a mean overhead under 1 %. Going to 25 % adds 1.3 points of plain lists at twice the mean overhead and a worst case of +20.6 %. It also does not turn the player's ring into a short list. Line counts do not fall monotonically with the margin (the 5 % row's maximum is above the 0 % one): the search follows a different path under each margin.
- The caps over the whole exactness corpus (300 entries regenerated as the recorder does, `solve` without the dependence check, measured inline): 253 results print a list; no list exceeds 40 items, and 6 exceed 80 lines, each truncated with its counts. They are general slots 107 (160 lines), 137 (719), 140 (870, a safe route of 10 items), 165 (107), 177 (82) and 187 (103). In the test's sample, 4 lists exceed the line cap at every margin: case 8 and general slots 19, 177 and 187. The main solve of general slot 140 took about 25 s on this machine, and slot 137 about 8 s, which matters for Task 7.

### Task 6: the page prints the list

- `strategyView.ts` classifies an item by its cases that are not exceptions: an Add case with at most one Focused/Chaotic Reroll or Remove case beside it is an add with its repair folded ("если выпало другое — …, пока не выпадет одно из них"), unless the item is guarded or has exception cases (the list checks the repair before them); otherwise a single Remove case is a removal, a single reroll a reroll in place, a single Occultist keep a lock, a single Occultist enchant an enchant; anything else is generic and states its `done` condition ("пока не выполнится: …"). A case the shape does not fold and that comes before every exception (a repair not folded) heads the item line ("если …: …; иначе: …"), so it takes no line of its own, as `itemLines` counts. The exception cases go in the item's sub-list "если …: …", in list order, under a note that they are checked before the main action (after the head case, when there is one). `strategyView.test.ts` checks on every regression case that the page prints the lines `strategyLines` counts.
- "Any of" and "the remaining ones": an aim of two or more affixes reads "нужно любое из" the first time its set appears in the list and "нужно одно из оставшихся" after that. A keep whose row choices are all wanted affixes reads "сохранить то из …, что получилось".
- Repeats: a fixed `count` above 1 prints "N раз(а)"; a step without a fixed count prints its estimated operations per reach (`expectedOperations / reachChance`) when above 1, except a lock. An item some routes never reach is marked "может не понадобиться"; no per-outcome percentage is shown. An Add line lists no affixes of its own (its aim names them; `appliesTo` also holds the repair's targets). Names are capped at four, then "и ещё N".
- Number and name formatting moved to `src/ui/format.ts`, re-exported by `viewModel.ts`, so `strategyView.ts` and `viewModel.ts` do not import each other. `resultView` no longer takes the planner state: nothing it shows depends on the current item any more.
- `steps.ts` keeps only `toExpectedMaterials`. `SESSION_FORMAT` stays 3: `PlannerState` did not change (only the `reportOutcome` action went).
- The exactness projection (`project` in `testExactness.ts`) records the printed list: per item its case actions, `appliesTo`, aims, the nested kinds of `done` and the risk mark; then the omission counts, verdict, reasons, chance, materials (operations and prisms), farming, the alternative's chance and, with the check, `dependsOn`. `shape` is no longer recorded on its own: the items cover the printed part and `dependsOn` reflects the full list's shape.
- The source grep test (`components.test.ts`) walks the page sources under `src/ui` and skips test files, which name the removed words to check they are gone.

### Task 7: the fixture and the performance figures

- Timing on this machine needs the machine awake. Its power settings put it to sleep after a minute idle, which froze a plain busy loop for 27 to 44 s out of 60 s and produced stray gaps of up to 35 s inside `planRisky` and `exploreAtHand`. Under `caffeinate -dimsu` the same loop's worst gap was 50 ms. Every figure below was measured that way.
- `STRATEGY_SEARCH_BUDGET` stays **48**. No entry that meets its target without the selection misses it with the selection, so the selection-cost rule never lowered the budget, and the Task 5 bound figures stand.
- The main result of every case and probe, best of 3, the dependence check off (`perf.test.ts`; with the selection at the default budget / without it, at a budget of 1, and the `strategy` phase of the first):

  | Entry | Verdict | With selection | Without | `strategy` | Target |
  |---|---|---|---|---|---|
  | 1 magic boots | safe | 44 ms | 36 ms | 4 ms | 1 s |
  | 2 rare axe, Adept's at hand | safe | 0 ms | 0 ms | 0 ms | 1 s |
  | 2 rare axe, no Adept's | safe | 0 ms | 0 ms | 0 ms | 1 s |
  | 2 rare axe, a row enchanted, no Adept's | safe if you farm | 1 ms | 0 ms | 0 ms | 1 s |
  | 3 rare amulet | impossible | 0 ms | 0 ms | 0 ms | 1 s |
  | 4 legendary pants | risky | 268 ms | 170 ms | 138 ms | 1 s |
  | 5 rare ring | risky | 2569 ms | 2643 ms | 30 ms | 1 s (known miss) |
  | 6 rare boots, three unwanted affixes | safe | 162 ms | 156 ms | 6 ms | 1 s |
  | 7 two skill ranks | impossible | 0 ms | 0 ms | 0 ms | 1 s |
  | 8 rare ring, four affixes | risky | 2753 ms | 2525 ms | 323 ms | 1 s (known miss) |
  | probe: 5 rare ring, no prisms | risky | 2508 ms | 2345 ms | 307 ms | 4 s |
  | probe: 4 legendary pants, no prisms | risky | 69 ms | 59 ms | 18 ms | 4 s |
  | probe: empty amulet | risky | 6411 ms | 6271 ms | 195 ms | 4 s (known miss) |

  The selection costs at most about 0.3 s on any entry; the risky probability iteration (`planRisky`: 2.1 s on case 5, 2.0 s on case 8, 5.0 s on the empty amulet) is what dominates the misses.
- `KNOWN_OVER_TARGET` keeps the same three entries, each now with the reason that it misses without the selection too: case 5's ring, case 8's ring and the empty-amulet probe, all on the risky path (`planRisky`). The test now refuses a known miss whose figure without the selection is within its limit, so the list can only hold misses the selection does not cause, and it logs a listed entry that meets its target.
- The progress gaps (unthrottled sink, one solve each): case 5 142 ms (216 reports), case 8 100 ms (225), the empty amulet 266 ms (273). The test also checks that the `strategy` stage reported on each.
- The deferred dependence check, logged only: case 5 5.4 s, case 8 5.4 s, the ring probe 6.7 s, the empty amulet 12.5 s, case 4 0.4 s, case 6 0.4 s, everything else under 0.25 s.
- The fixture (`solver: staged-list`) was recorded once on top of commit `3596726`, with no solver change after it, in 153 s. It holds 313 entries:
  - the 13 cases and probes with the dependence check: 4 safe, 1 safe if you farm, 6 risky, 2 impossible;
  - 200 `general` samples: 131 safe, 23 safe if you farm, 23 risky, 23 impossible (2 seeds skipped at the state cap, 47 already done);
  - 100 `kept` samples: 51 safe, 10 safe if you farm, 15 risky, 24 impossible (none skipped).

  The compare suites are back: `exactness.test.ts` (the fixture's match with its definition, and the random samples through `solve`), `exactness.named.test.ts` (`solve` with the check) and `exactness.split.test.ts` (the split worker path, with progress).

### Task 8: acceptance

- Re-run: `npm run typecheck` clean; `npm test` 1166 tests in 43 files passed (267 s, under `caffeinate -dimsu`); `npm run test:coverage` passed, lines / branches / functions: `src/rules` 100 / 93.5 / 100, `src/solver` 98.3 / 87.6 / 96.9, `scripts/data` 96.8 / 93.4 / 95.8; `npm run build` passed, with `check-dist` ("offline-safe, 4 files, data bundled, worker minified, ES2020, one copy of the data"). The Notes of Tasks 1, 5 and 7 hold the verdict changes, the bound measurements, the budget and the performance figures.
- Criterion 8: the list rules (`.strategy-list`, `.list-*`, `.route-plan`, `.materials-line`, `.replan`) set no width and no `nowrap`, and wrap with `overflow-wrap: anywhere`; `styles.test.ts` asserts this and the contrast pairs in both themes.
- Leftovers: no `fullButNotLegendary`, `followPlan`, `RiskyRoutes`, `NextAction` or `policySteps` in the code. `reportOutcome` appears only in the tests that check it is gone (`components.test.ts`, the source grep; `reducer.test.ts`, a `@ts-expect-error`). The "fourth affix" texts left in the code all say the fourth affix keeps the rarity. `README.md` (5 hits and the old "becomes Legendary on its fourth affix" rule) and `CLAUDE.md` (2 hits) are Task 9's.
- The browser check (criterion 11) was scripted: Playwright 1.65 driving the installed Chrome against `vite preview` of the built page, each case from an empty page in a fresh profile, entered through the item-type and rarity selects and the comboboxes, nothing clicked after the last affix. No request left the page's origin. The only console error was Chrome's own `/favicon.ico` 404 (the page has no icon).
  - The player's ring (case 8): the list appeared without a click, 6.5 s after the first selection, typing included. Verdict risky, ≈ 82,4 %; the rarity stayed non-Legendary after each of the four affixes, the rarity select had no disabled option, and "На предмете уже четыре свойства." replaced the add field. The list does **not** start with four removals, and its end is not on the page. As Task 5 recorded, the ring prints π* itself: item 1 is Focused Reroll + Aggressive Tuning Prism on «Strength». The page shows 5 items, then the truncation line: «не показано 21 пункт (137 строк)», with the instruction to follow the printed part and re-plan. The last item (Add Affix + Aggressive at the target) is in the full list that `regression.test.ts` pins. The materials line reads ≈ 21,6 operations and ≈ 11,8 prisms. 2 risk marks, both on items marked risky.
  - A Legendary item (case 4's pants, Legendary selected first): the rarity stayed Legendary after each of the four affixes; no Remove Affix anywhere in the plan; both add fields were replaced by their "four affixes" hints, so a fifth affix cannot be added.
  - The safe case (case 1's boots): safe verdict, 4 items (Remove Affix + Protector's on «Life Regeneration», Add + Resourceful, Add + Adept's with "any of" and the Focused repair, the lock), no risk marks, and the materials line (≈ 8,7 operations, ≈ 8 prisms).
  - The risky case (case 4's pants): risky verdict, ≈ 87,1 % shown, 20 items, 4 of them marked risky, with 4 risk marks, none outside a risky item.
  - 320 px, light and dark: the list itself never overflowed, but the page did: 341 px wide in both themes, on all three cases. The cause was outside the list: the item-type select, as wide as its longest option, and the 40-character data commit hash in the footer. Fixed in `styles.css` (`.field` may shrink, `.field select` is capped at `max-width: 100%`, the footer wraps), with a test in `styles.test.ts`. After the fix the page is 320 px wide and no element crosses the viewport, in both themes, on all three cases. Screenshots of the plan in both themes are readable: names wrap, and the risk marks and the truncation line stand out.
  - Observed, not changed (it predates this plan): the affix combobox stays open after a pick (focus stays in the input, every remaining option listed). At 320 px the columns stack, so the open item list covers the target field below it. A tap there selects an item affix instead of focusing the target field. Escape, or a tap elsewhere, closes it first. A follow-up could close the list after a pick, or keep it from covering the next field, on narrow screens.
