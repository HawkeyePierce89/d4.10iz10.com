# Diablo IV Cube planner: one simple model (keep shared affixes) and a clean interface

## Overview

The planner should work the way the owner thinks about an item: two lists. The left list is the affixes the item has now; the right list is the affixes wanted. A row whose affix is in the target is kept. No safe step may change it, in any state the route can reach, and that includes rows that become kept along the way. Every other row is expendable.

This plan makes that the solver's definition of safe:

- The ready-row notion and the clean, held and safe preference tiers are removed.
- The Greater Affix flag and manual protection are removed from the rules, the solver inputs, the planner state and the page.
- The page is rebuilt into two compact affix lists and a plan panel that leads with the verdict and the next step. Outcomes are reported with one button each. Prism counts and the unverified-rule settings move into a collapsed "Advanced" section, whose header says when a non-default value is in effect.

Decisions taken while planning:

- Expensive-route warning (answered): keep `EXPENSIVE_ROUTE_OPERATIONS = 1000`, test the warning through a solve option that lowers the threshold, and accept that it rarely fires in practice.
- Abstract model: the separate protected-row list existed only because a GA row had to be told apart from a non-GA row of the same affix. Without GA, every row becomes an affix token. A target token is kept, and any outcome that changes a kept token goes to FAIL.
- `planOrigin`: it existed only so that the confirming solve used the origin's held (ready-at-start) rows, as the README explains. Without the held set, the context depends on the origin only through its item type, so the option is removed from the solve options, the protocol, the client and the plan flow.
- Rows and target entries are only added and removed. Changing an affix in place (`setRowAffix`, `setTargetAffix`) is dropped, as the compact-row design asks.

## Context

- Files involved:
  - rules: `src/rules/types.ts`, `state.ts`, `target.ts`, `classify.ts`, `actions.ts`, `testUtil.ts` and their tests;
  - solver: `src/solver/abstract.ts`, `explore.ts`, `mdp.ts`, `cost.ts`, `risky.ts`, `steps.ts`, `solve.ts`, `follow.ts`, `types.ts`, `protocol.ts`, `client.ts`, `regressionCases.ts`, `testMdp.ts`, `fixtures/`, and the tests `regression`, `property`, `exactness`, `perf`, `follow`, `solve`, `risky`, `cost`, `winning`, `abstract`, `explore` and `client`;
  - shared test helpers: `src/test/randomItems.ts`;
  - UI: `src/ui/reducer.ts`, `session.ts`, `viewModel.ts`, `planFlow.ts`, `App.tsx`, `strings.ru.ts`, `styles.css`, `components/*` and their tests;
  - docs: `README.md`, `CLAUDE.md`.
- Related patterns:
  - the layering rule: no game names in rules or solver logic, and plain structured-clonable data across the worker;
  - UI logic lives in pure modules (`reducer`, `viewModel`, `planFlow`), and markup is smoke-tested with `react-dom/server`;
  - Russian strings live in `strings.ru.ts`;
  - `testReference.ts` stays the untouched bit-for-bit reference for the generic fixpoint and value iteration.
- Dependencies: none new.

## Development Approach

- **Testing approach**: Regular (code first, then tests). The acceptance properties (criteria 1 to 3) get dedicated seeded tests.
- Complete each task fully before moving to the next.
- `npm run typecheck` and `npm test` must pass at the end of every task. Task 1 is the one coupled model change, so it also carries the UI changes needed to compile; the interface redesign comes later.
- Results change on purpose in Task 1, so the v1 exactness comparison is retired there. The replacement fixture is recorded once, in Task 4, after every solver change.
- Never weaken exactness for speed. If a case misses its performance target, report the figure.
- **CRITICAL: every task MUST include new/updated tests**
- **CRITICAL: all tests must pass before starting next task**

## Implementation Steps

### Task 1: Rules layer and solver under the kept-row model

**Files:**
- Modify: `src/rules/types.ts`, `src/rules/state.ts`, `src/rules/target.ts`, `src/rules/classify.ts`, `src/rules/actions.ts`, `src/rules/testUtil.ts`
- Modify: `src/solver/abstract.ts`, `src/solver/explore.ts`, `src/solver/mdp.ts`, `src/solver/cost.ts`, `src/solver/risky.ts`, `src/solver/steps.ts`, `src/solver/solve.ts`, `src/solver/types.ts`, `src/solver/testMdp.ts`, `src/solver/regressionCases.ts`, `src/test/randomItems.ts`
- Modify: `src/ui/reducer.ts`, `src/ui/session.ts`, `src/ui/viewModel.ts`, `src/ui/components/ItemEditor.tsx`, `src/ui/components/TargetEditor.tsx`, `src/ui/strings.ru.ts` (only what is needed to compile)
- Delete: `src/solver/fixtures/v1-exactness.json` and the v1 compare suites in `src/solver/exactness.test.ts`
- Tests: the rules tests, `abstract`, `explore`, `cost`, `winning`, `risky`, `solve`, `regression` and `property`, and the UI tests touched

- [x] Rules data shapes:
  - `Row` becomes `{ affix, enchanted }`;
  - `Target` becomes `{ affixes: readonly string[] }`, and `TargetAffix` is removed;
  - update `makeRow` and `stateKey`;
  - `testUtil` keeps only the `+ench` row suffix.
- [x] `classify.ts`: a row is kept when its affix is in the target, otherwise expendable. Remove `ProtectionReason`, `protected` and `ready`.
- [x] `target.ts`:
  - `isGoalMet` checks only that each affix is present;
  - remove the `gaMissing` reason and the manually-protected-extra logic from `checkTarget`;
  - keep the legality, row-count and family checks.
- [x] `actions.ts`:
  - `ActionAnalysis` gets `keptHits` in place of `protectedHits` and `readyHits`;
  - `safe` means no kept row can change;
  - drop GA from the comments on operation semantics;
  - keep the Occultist enchanted marker.
- [x] Abstract model (`abstract.ts`):
  - remove `protectedRows`, `protectedSlot` and `gaEntriesMet`;
  - every row is a token, and target tokens carry `kept: true`;
  - `goalTokens` is every target token;
  - any outcome that changes a kept token has `next: null` (FAIL);
  - `safe` means no kept token is in the source set (for the Occultist, the enchanted row is kept and the action is not "keep");
  - `toAbstract` fails only on another item type or an illegal affix;
  - update the state key and state code.
- [x] Explore and MDP:
  - remove `hitsReady`, `hitsHeld`, the held set and `heldFrom` from `MdpAction`, `toMdpAction` and `GraphExplorer`;
  - `strip` applies when the item has no kept row.
- [x] `cost.ts`:
  - `planSafe` and `safeAllowed` keep one winning set W over safe actions plus the strip override;
  - remove `clean` and `held` from `SafePlan`.
- [x] `risky.ts`: rank by estimated loss chance, then cost. Drop the `hitsReady` tie-break.
- [x] Update `testMdp.ts`, plus `winning.test.ts` and `cost.test.ts`:
  - replace the tier tests with tests of the single safe set and the strip override;
  - in the fixpoint comparison with `testReference.ts`, replace the removed predicates with another action filter (for example `a.safe && a.prisms === 0`);
  - `testReference.ts` itself is not edited.
- [x] Regression cases and random items:
  - remove `+ga` from `regressionCases.ts`;
  - replace `randomGuardedStart` with `randomKeptStart`: full Legendary items whose two or three rows are in the target, across all item types.
- [x] Re-derive `regression.test.ts` under the new model. State and justify each expected verdict in a comment. Expected, from a planning-time probe of the current clean tier:
  - cases 1, 2 (Adept's at hand), 2 (no Adept's) and 6: safe;
  - case 2 with another row enchanted and no Adept's: not safe;
  - case 3: impossible;
  - cases 4 and 5: risky;
  - case 7: impossible under families, and not rejected on that ground when the assumption is switched off;
  - the strip test: still safe.

  Record any deviation with its reason.
- [x] Retire the v1 exactness comparison: delete the v1 fixture and its compare suites. Keep the corpus generators and the projection code for Task 4, with `next.analysis.keptHits` in the projection.
- [x] Minimal UI compile fixes:
  - the reducer drops the `ga` and `manualProtect` flags and `toggleTargetGa`;
  - the session parses the new row and target shapes, and `SESSION_FORMAT` becomes 2;
  - the view model and the editors drop the GA, protection and readiness texts and controls;
  - remove the strings that become unused.
- [x] Update every affected test (rules, abstract, explore, solve, risky, property, follow, reducer, session, viewModel, components) to the new shapes. Each must pass.
- [x] Run `npm run typecheck` and `npm test`. Both must pass before Task 2.

### Task 2: Remove the leftovers of the old model from results and the worker boundary

**Files:**
- Modify: `src/solver/types.ts`, `src/solver/steps.ts`, `src/solver/solve.ts`, `src/solver/follow.ts`, `src/solver/protocol.ts`, `src/solver/client.ts`, `src/ui/planFlow.ts`, `src/ui/viewModel.ts`, `src/ui/components/*` (the parts that read the removed fields)
- Tests: `src/solver/follow.test.ts`, `solve.test.ts`, `client.test.ts`, `src/ui/planFlow.test.ts`, `viewModel.test.ts`

- [x] `StepRow`:
  - drop `ga`, `protected` and `ready`, and add `kept`;
  - `RouteStep.keptHits` replaces `protectedHits` and `readyHits`;
  - `failChance` is the estimated chance of changing a kept row;
  - `RiskyRoute` doc comments say "kept row".
- [x] Remove `ReadyRowWarning`, `readyRowWarnings` (in `steps.ts` and `SolveResult`) and their UI display.
- [x] Remove `planOrigin`:
  - from `SolveOptions` and `mapIntoOrigin` (the held state is gone);
  - from the `solve` and `dependence` requests in `protocol.ts`;
  - from `client.ts` and `planFlow.ts`.

  `PlanPolicy.origin` stays: `followPlan` builds its context from it.
- [x] `followPlan` returns null only when the plan cannot be followed:
  - the verdict is not safe;
  - the item type differs;
  - there is no policy entry for the new state;
  - a needed prism is gone.

  A newly kept row never causes a fallback.
- [x] Tests:
  - replace the "confirming solve" origin tests with "a followed result equals a plain solve of the new item" over the regression walks;
  - `followPlan` stays non-null after an outcome that adds a target affix (a new kept row), and its next step's `keptHits` is empty;
  - a `planFlow` test: that outcome produces a followed result plus a background confirmation, not a full solve;
  - the protocol round trip keeps `structuredClone` intact without `planOrigin`.
- [x] Run `npm run typecheck` and `npm test`. Both must pass before Task 3.

### Task 3: Acceptance tests for the model, and the expensive-route warning

**Files:**
- Modify: `src/solver/property.test.ts`, `src/solver/regression.test.ts`, `src/solver/follow.test.ts`, `src/solver/solve.ts`, `src/solver/follow.ts`, `src/solver/solve.test.ts`
- Create: `src/solver/keptWalk.test.ts`

- [x] Criterion 1, property test over seeded random items and targets across every item type (several assumption variants):
  - for each result reported safe or safe-if-you-farm, every step in `policySteps` has empty `keptHits`;
  - an independent check walks the policy concretely with `followPlan` along seeded outcomes and runs the rules-layer analysis (`actions.ts`, not the abstract model) at every state;
  - no outcome with positive probability changes a row whose affix is in the target.
- [x] Criterion 2:
  - case 4 (pants) and case 5 (ring), both reported safe by the previous model, are now risky;
  - assert that the best route has a step whose `keptHits` names the kept row (for example Strength on the pants, or a target affix obtained earlier on the ring) with a positive estimated chance and a positive `failChance`.
- [x] Criterion 3 (`keptWalk.test.ts`):
  - seeded walks of every safe regression case and probe through `followPlan`;
  - at each state, the step's concrete analysis cannot change any row whose affix is in the target, including rows obtained mid-route;
  - assert that at least one walk does obtain a target affix mid-route, so the test is not vacuous.
- [x] Expensive-route warning:
  - add an optional threshold to `SolveOptions` and to the `followPlan` options, defaulting to `EXPENSIVE_ROUTE_OPERATIONS` (1000). The page never sets it, and it does not cross the worker;
  - rewrite the constant's doc comment: no regression input is above it now (the largest safe route in a seeded sample was about 181 operations), so the warning rarely fires in practice;
  - move the warning tests (`solve.test.ts`, `follow.test.ts` "the cost warning of a followed step") onto a safe input with a lowered threshold. They cover `cheaperWith`, the followed-step re-evaluation, and "none below the threshold".
- [x] Update this plan's Notes section with the confirmed list of results that differ from the previous model, with their reasons.
- [x] Run `npm test`. It must pass before Task 4.

### Task 4: Exactness fixture of the new model and performance

**Files:**
- Modify: `src/solver/exactness.test.ts`, `src/solver/perf.test.ts`
- Create: `src/solver/fixtures/exactness.json`

- [x] Rebuild the corpus definition:
  - the regression cases and probes, with the dependence check, through both paths (`solve`, and the split worker path);
  - 200 `randomStart` samples and 100 `randomKeptStart` samples without the check, skipping seeds that hit the cap or are already done.
- [x] Record mode `RECORD_EXACTNESS_FIXTURE=1` writes `fixtures/exactness.json` once, from this change's solver. The header and `note` say it holds the kept-row model's results and must not be re-recorded from a later optimisation.
- [x] Compare mode is the default, with the same projection and the same 1e-9 relative tolerance, plus the input check against the regenerated definition.
- [x] Run `perf.test.ts`:
  - each regression case's main result ≤ 1 s;
  - each probe ≤ 4 s;
  - each `followPlan` call ≤ 50 ms;
  - margin 1.5.

  Cases 4 and 5 and the probes now take the risky path. If any figure misses its target, record it in the Notes instead of weakening exactness.
- [x] Run `npm test`. It must pass before Task 5.

### Task 5: Page logic: two lists, kept marks, Advanced summary, outcome buttons

**Files:**
- Modify: `src/ui/reducer.ts`, `src/ui/viewModel.ts`, `src/ui/strings.ru.ts`, `src/ui/session.ts`
- Tests: `src/ui/reducer.test.ts`, `viewModel.test.ts`, `session.test.ts`

- [x] Reducer:
  - actions are `addRow`, `removeRow`, `toggleEnchanted` (keeps at most one enchanted row), `addTargetAffix` and `removeTargetAffix`;
  - remove `setRowAffix`, `setTargetAffix` and `RowFlag`;
  - item type, rarity, assumptions, prism counts, `reportOutcome`, `replaceItem` and `reset` are unchanged.
- [x] View model:
  - `affixListsView(state)`: current rows and target entries, each with `kept` (the affix is in both lists) and the add-picker options for legal, unused affixes;
  - `advancedView(assumptions, inventory)`: a short Russian notice, or null when every assumption is at its default and every prism count is blank (for example "изменено: 1 правило, заданы запасы 2 призм");
  - a verdict-line view;
  - outcome views grouped for buttons, each carrying its `reportOutcome` action;
  - drop the GA, protection and ready texts.
- [x] Strings: add the kept label, the enchanted-toggle label, the Advanced heading and the notice templates. Remove every GA, protection and ready string.
- [x] Session:
  - a format-1 envelope (with `ga`/`manualProtect`) is discarded and the initial state loads without error;
  - the saved state contains no `ga` or `manualProtect` key.
- [x] Tests (criteria 4 and 7):
  - an affix in both lists is `kept` in both views;
  - default settings give a null notice;
  - changing a prism count or one assumption gives a notice;
  - serialized state and view output hold no GA or protection field.
- [x] Run `npm run typecheck` and `npm test`. Both must pass before Task 6.

### Task 6: Components and styles

**Files:**
- Modify: `src/ui/App.tsx`, `src/ui/components/ItemEditor.tsx`, `TargetEditor.tsx`, `AffixPicker.tsx`, `PlanPanel.tsx`, `VerdictPanel.tsx`, `NextAction.tsx`, `RiskyRoutes.tsx`, `Settings.tsx`, `src/ui/styles.css`
- Delete: `src/ui/components/OutcomePicker.tsx` (replaced by outcome buttons in `NextAction.tsx`)
- Create: `src/ui/styles.test.ts`
- Tests: `src/ui/components.test.ts`

- [x] Layout:
  - header: title and reset;
  - one line with item type and rarity;
  - two columns: the current affixes (left) and the wanted affixes (right);
  - the plan below;
  - then one `<details>` "Advanced", closed by default. It holds the prism counts, the assumptions and the data footer, and its `<summary>` shows the notice when there is one.
- [x] Affix rows:
  - one compact row per affix, with the name and a remove button;
  - kept rows get a lock mark, a distinct colour and a visually hidden "kept" label, in both lists;
  - current rows also get one small "enchanted at the Occultist" toggle;
  - adding uses `AffixPicker` (search box and list of legal affixes) for adding only.
- [x] Plan panel:
  - one verdict line;
  - the next step as the primary card: recipe, prism, the rows it can change (kept ones marked), and the outcome buttons (one `<button>` per outcome, grouped, with the estimated chance; one click reports it);
  - expected cost, the full route and risky alternatives in collapsed `<details>` or quieter text;
  - keep the dependence-pending badge, the shortfalls, the cost warning and farming;
  - every chance and count stays labelled as an estimate.
- [x] CSS:
  - custom-property spacing and type scales;
  - light and dark colour tokens (`prefers-color-scheme`);
  - `:focus-visible` outlines;
  - a two-column grid on desktop and a single column below about 640 px;
  - no network resources.
- [x] `styles.test.ts`: parse the colour tokens of both schemes from `styles.css` and assert WCAG contrast of at least 4.5:1 for text on background, kept text on the kept background, and button text.
- [x] Smoke tests (`components.test.ts`, `react-dom/server`, plus an element-tree walk to call `onClick`):
  - the kept mark appears in both lists;
  - Advanced renders without `open`, and its summary has no notice by default;
  - with a non-default prism count or assumption, the summary shows the notice;
  - the next step renders one button per outcome and no select or apply button;
  - calling one outcome button's `onClick` reports that outcome exactly once;
  - the markup contains no GA or protection control.
- [x] Run `npm run typecheck`, `npm test` and `npm run build`, including the offline `check:dist`. All must pass before Task 7.

### Task 7: Verify acceptance criteria

- [x] Run `npm test`, `npm run typecheck` and `npm run build`. All must pass, and the built site must pass the offline check. (38 files, 992 tests pass in about 6 minutes; typecheck clean; `check:dist` reports dist/ offline-safe.)
- [x] Run `npm run test:coverage`: at least 80 % on `src/rules`, `src/solver` and `scripts/data`. (Statements, branches, functions, lines: `src/rules` 98.0/93.9/100/100, `src/solver` 96.4/86.5/97.1/98.2, `scripts/data` 96.5/93.4/95.8/96.8.)
- [x] `grep` that `src/` and the docs hold no `ga:`, `manualProtect`, `readyHits`, `readyRowWarnings`, `planOrigin` or `protectedHits` outside the Notes. (In `src/` only negative tests remain: `session.test.ts` checks that a format-1 envelope with `ga`/`manualProtect` is discarded and not saved again, and `components.test.ts` asserts the markup has no such control. The docs hold two: `planOrigin` in `README.md` (the confirmation paragraph) and `CLAUDE.md` (the worker-boundary notes); Task 8 rewrites both. The completed plans in `docs/plans/completed/` are history and are left as they are.)
- [x] Confirm that the Notes list every result that differs from the previous model, and every performance figure outside its target, if any. (The result differences are in the Task 3 Notes. The perf test passes with assertions on, so the only misses are the two entries of `KNOWN_OVER_TARGET`, case 5's ring and the empty-amulet probe, both in the Task 4 Notes.)

### Task 8: Update documentation

- [x] README:
  - describe the two-list model: kept, expendable, obtained becomes kept;
  - the new definition of safe and risky, and the risky ranking;
  - the page layout, the Advanced section and its notice, and the one-click outcomes;
  - the rare expensive-route warning, and the follow/confirm flow without `planOrigin`;
  - remove the GA, protection and ready-row sections and the GA confirmed rules;
  - update the performance table.
- [x] `CLAUDE.md`:
  - replace the v1 exactness fixture text with `fixtures/exactness.json` and `RECORD_EXACTNESS_FIXTURE`, recorded once from this change;
  - remove `planOrigin` from the worker-boundary notes;
  - keep the `testReference.ts` rule.

## Notes

Expected differences from the previous model, from a planning-time probe of the current solver's clean tier. Task 3 confirms or corrects them.

- Case 4, legendary pants: safe before, risky now. Strength is kept from the start. The pants are full, so every change is a reroll, and the remaining target affixes are obtained by rerolls whose source set can hold a target row obtained earlier. The old model accepted that with a ready-row warning.
- Case 5, rare ring: safe before, risky now. The old route carried ready-row warnings on steps that can knock out an obtained target affix. Those rows are now kept.
- Probes "ring, no prisms", "pants, no prisms" and "empty amulet": risky now. The empty amulet was safe in v1.
- Expensive-route warning: case 4 with no prisms (about 2,850 operations) was its only real trigger and is now risky. In a seeded sample of 400 inputs, the largest safe route was about 181 operations, so the warning rarely fires. It is tested through a lowered threshold (decision above).
- Random inputs: about 64 of 400 seeded inputs that were safe become risky.
- Cases 1 and 2: the verdicts should not change. Their GA rows were in the target and already protected, and every other wanted affix is added without touching existing rows.

Confirmed in Task 1 (regression.test.ts states and justifies each verdict):

- Every expected verdict above holds: cases 1, 2 (Adept's at hand), 2 (no Adept's) and 6 are safe; case 2 with another row enchanted and no Adept's is not safe at hand (safe if you farm Adept's, as before); case 3 is impossible; cases 4 and 5 are risky; case 7 is impossible under families and not rejected on that ground with the assumption off; the strip test is still safe.
- Probes: "ring, no prisms", "pants, no prisms" and "empty amulet" are risky.
- Test fixtures that relied on ready rows changed: the "slot taken" axe of `solve.test.ts` and `viewModel.test.ts` now wants Maximum Life (its old target needed the Occultist on the ready Life On Hit row, now kept and enchanted, so it became risky); the chaoticDestination dependence case is now a non-Legendary axe with Strength enchanted; the shortfall tests use case 1's Adept's prisms (the slot-taken route now needs exactly one Protector's).
- No real input reaches the expensive-route threshold any more (case 1's boots without prisms is safe if you farm; case 4 without prisms is risky). Task 3 added the threshold option (`expensiveRouteOperations` in `SolveOptions` and `FollowOptions`), and the cost-warning tests now run on real safe inputs with a lowered threshold: case 1's boots without Adept's (about 38 operations; Adept's brings it to about 9), case 2's axe with every prism at zero (Adept's and Aggressive each make it cheaper, best first), and case 1's boots without Protector's for the state-cap case (Protector's opens safe states the prisms at hand never reach). The synthetic game is gone from those tests.
- Task 2 removed the transitional fields: `StepRow.kept` and `RouteStep.keptHits` replace the old flags and hit lists, the ready-row warnings are gone from the result and the page, and the plan origin no longer crosses the worker. The context depends on the item only through its item type, so a followed step is confirmed by a plain solve; `follow.test.ts` checks that a followed result equals a plain solve of the new item on every followed step of the seeded walks (verdict, next step, route, policy steps as a set with the next step first, materials within 1e-9, cost warning, and the plain policy's entries agree with the plan's). `policySteps` after the next step follow the order the exploration met their states, which depends on the start, so they are compared as a set.
Confirmed in Task 3: the results that differ from the previous model, from a comparison of every input of the retired v1 corpus (commit 95b18af, results identical to the speed-up at 4a17c32) solved under the kept-row model, verdicts compared:

- Regression cases and probes: exactly five change, all from safe to risky. Case 4's pants: Strength is kept from the start, and the best route has reroll steps that can change Strength or a target affix obtained earlier, each with a positive chance and `failChance` (`regression.test.ts`, criterion 2). Case 5's ring: nothing is kept at the start, but the best route has removals and rerolls that can change a target affix obtained earlier, the rows the old route only warned about. The probes "ring, no prisms", "pants, no prisms" and "empty amulet" change for the same reasons. Every other case keeps its verdict.
- Random inputs: 50 of the 300 seeded samples change verdict, all in the general set; the 100 kept-row samples keep theirs. The planning-time estimate (64 of 400 safe inputs become risky) is replaced by these figures.
  - 28 of the 50 had no GA flag and no manual protection in the v1 input, so the change is the kept-row rule alone: 17 safe to safe if you farm (the safe route at hand changed a row that became wanted along the way; another prism avoids it) and 11 safe to risky (no safe route even with every prism).
  - 22 carried a GA flag in the target or a manually protected row, so the removed controls also play a part: 10 impossible to a feasible verdict (3 safe, 4 safe if you farm, 3 risky; the `gaMissing` rejection and the GA goal condition are gone), 2 risky to safe or safe if you farm (manual protection no longer restricts a row the target does not want), and 10 from safe or safe if you farm to a worse verdict (5 safe to safe if you farm, 4 safe to risky, 1 safe if you farm to risky; the kept-row rule as above, with the GA-protected rows now plain kept rows). These were not traced one by one; the reasons are the removed rules each input exercises.
  - No verdict moves from safe to impossible, and no sample hits the state cap. The largest safe route in this corpus is about 65 operations, far below `EXPENSIVE_ROUTE_OPERATIONS`.
- Acceptance tests added: criterion 1 in `property.test.ts` (seeded random items and targets of every item type, four assumption sets; every safe result's `policySteps` has empty `keptHits`, and seeded concrete walks with `followPlan` check every step with the rules layer's `analyzeAction`), criterion 2 in `regression.test.ts`, criterion 3 in `keptWalk.test.ts` (every safe case and probe, 20 seeded walks each; the walks hold a target affix obtained mid-route, and a negative control shows the concrete check flags every unsafe action on the pants). The concrete walk is shared in `testFollow.ts` (`walkSafePlan`, `changesKeptRow`).

- Performance, confirmed in Task 4 (`perf.test.ts` alone, best of 3, margin 1.5): two figures miss their targets, both on the risky path, where `planRisky` dominates. Case 5's ring takes about 4.9 s (target 1 s; `planRisky` about 4.0 s) and the empty-amulet probe about 27.2 s (target 4 s; `planRisky` about 21.7 s). They are listed in `KNOWN_OVER_TARGET` in `perf.test.ts`, logged and not asserted; exactness was not traded for them. Every other entry is within target: case 4 about 0.2 s, case 6 about 0.15 s, case 1 about 0.05 s, the others under 2 ms; the probes "ring, no prisms" about 2.5 s and "pants, no prisms" about 0.06 s. `followPlan` stays far below 50 ms (at most about 0.2 ms per call; only cases 1, 2 and 6 are followable now). The deferred dependence check (logged only) is slow on the risky entries: about 8.5 s for case 5, 5.6 s for the ring probe and 70 s for the empty amulet, since each possibility assumption re-solves the risky path.
- Exactness fixture, recorded in Task 4 (`fixtures/exactness.json`, solver `kept-row`, from the solver at commit 244c4a8): the 12 regression cases and probes with the dependence check, 200 `general` samples (seeds 20261129 to 20261395; 67 seeds skipped at the state cap or already done) and 100 `kept` samples (seeds 1000000 to 1000099, none skipped). Verdicts: named 4 safe, 1 safe if you farm, 5 risky, 2 impossible; general 125 safe, 26 safe if you farm, 19 risky, 30 impossible; kept 44 safe, 10 safe if you farm, 21 risky, 25 impossible. The comparison is spread over three files (`exactness.test.ts` for the definition, record mode and random samples, `exactness.named.test.ts` for `solve` with the check, `exactness.split.test.ts` for the split worker path) with shared helpers in `testExactness.ts`, so the slow risky entries run in parallel: the empty-amulet probe takes about 95 s per path with the dependence check, and the slowest random samples up to about 45 s. `npm test` takes about 6.5 minutes in all, the perf test included.
- Task 6, components: the Advanced `<details>` is the `Advanced` component in `Settings.tsx` (it holds `Settings` and the data footer); item type and rarity are `ItemBasics` in `ItemEditor.tsx`; both lists share the compact `AffixRow.tsx`. `ActionView.touches` became `{ text, kept }` so the rows a step can change carry the lock mark. `styles.test.ts` reads `styles.css` through `node:fs`, since Vitest returns an empty string for a `?raw` CSS import.

- Task 8, documentation: the README performance table was re-measured with `perf.test.ts` alone (load average about 3): case 5's ring about 4.5 s and the empty-amulet probe about 26.4 s, the two `KNOWN_OVER_TARGET` entries, and everything else within target. The plan-flow walks now cover cases 1, 2 without Adept's, 6 and case 4's pants with three wanted affixes already on: 116 reported outcomes, 102 followed steps, none changed on confirmation. The browser-figure table stays to be measured (Post-Completion).

## Post-Completion

- Open the built site in a browser, in light and dark mode, at desktop and phone widths, for a visual check of spacing, hierarchy and focus states.
