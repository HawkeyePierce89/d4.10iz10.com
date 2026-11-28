# Diablo IV Cube Planner (Barbarian v1): Safest Route From the Current Item to the Target Item

## Overview

This builds a fully static, client-side TypeScript site (Vite, React, strict TypeScript, Vitest). The player describes their current Barbarian item and the item they want. The site recommends the safest next Horadric Cube or Occultist action, the player reports what happened in game, and the site plans again.

The work has three layers, each tested on its own:

1. **Data pipeline.** A one-command script extracts the needed game data from `DiabloTools/d4data` at a pinned commit. It writes a committed, versioned JSON file and validates it.
2. **Rules and solver.** Pure TypeScript with no UI dependency. It models every legal action with its exact source rows and possible outcomes. It decides safety from what is possible rather than from probabilities, ranks routes lexicographically, and returns one of these verdicts:
   - Safe
   - Safe if the player farms a prism
   - Risky
   - Impossible
   - Done
3. **React UI.** Russian interface text, with English game names kept exactly as the client shows them. The session is saved in localStorage, and there are no runtime network requests.

The pinned data commit is `75e619f0d90a0951945747f45feef59c076a5db0`, titled "Rebuilt JSON 3.2.4.74043" and dated 2026-10-29. It was resolved through the GitHub API.

## Context

- **Repository state:** the repository holds only `README.md`, `LICENSE` (MIT) and a standard Node `.gitignore`. There is no existing code or set of conventions to follow.
- **Files that will be created:**
  - `package.json`, `tsconfig*.json`, `vite.config.ts`, `index.html`
  - `scripts/data/*`
  - `src/data/*`, `src/rules/*`, `src/solver/*`, `src/ui/*`
  - `README.md`, `CLAUDE.md`
- **Runtime dependencies:** `react` and `react-dom` only.
- **Development dependencies:**
  - `vite`, `@vitejs/plugin-react`, `typescript`
  - `vitest`, `@vitest/coverage-v8`
  - `@types/react`, `@types/react-dom`
- **Tools deliberately left out:**
  - No property-testing library: a seeded PRNG generator is written in the tests.
  - No DOM test environment: UI logic lives in pure view-model and reducer modules, and markup is smoke-tested with `react-dom/server`.
  - No `tsx` or `ts-node`: Node 26 runs the `.ts` pipeline scripts directly through native type stripping, so the scripts use erasable syntax only.
- **Data source:** the d4data repository, about 10 GB.
- It is fetched with a shallow, blob-filtered, sparse fetch of the pinned SHA.
- It goes into a cache directory outside the repo: `$D4DATA_DIR`, defaulting to `~/.cache/d4-cube-planner/d4data`.
- It is treated as untrusted data: it is only parsed as JSON, never executed, with no submodules and no hooks.
- **Private material:** `diablo-4-chat-export/` in the main checkout is never read, committed or depended on.
- **Optional research reference outputs** (Task 4 cross-check only, never committed or depended on): `/private/tmp/claude-501/-Users-antonkarmanov-git-d4-10iz10-com/fdafec7c-bd7c-43c4-be1f-1f3636109817/scratchpad/out/barb_affix_names.json` and `barb_pools.json` in the same directory. They may no longer exist.

## Development Approach

- **Testing approach:** regular (code first, then tests). The ticket's acceptance criteria are encoded literally as tests: the data checks, solver regressions 1–7 and the property test.
- Complete each task fully before moving to the next.
- **Layering rule:**
  - `src/rules` and `src/solver` import nothing from `src/ui` or React.
  - No affix, prism, recipe or item-type name appears in rules or solver logic. Everything game-specific comes from the generated data file and the rules layer's operation semantics.
  - Tests may refer to affixes by display name.
- **New assumptions (flagged):** where the ticket is silent, the rule is modelled as a named, switchable assumption and shown in the UI. The plan adds these to the ticket's four:
  - `occultistOffer`: how many random options one Occultist enchant shows. Default: 2 options drawn by weight from the legal affixes, plus the option to keep the current affix.
  - Magic and Rare are treated as one "non-Legendary" class, because no operation behaves differently between them.
  - The target is met once every target affix is present, with GA where required. Any rows left over when the target has fewer than four affixes are "don't care".
- **CRITICAL: every task MUST include new/updated tests**
- **CRITICAL: all tests must pass before starting next task**

## Solver design (reference for tasks 6–8)

### Abstract state

- **Fixed context:**
  - item type
  - target (affix set and GA requirements)
  - protected rows: GA rows whose affix is in the target, plus rows the player marks manually
  - assumption settings
  - available prisms
- **Live part:**
  - Legendary flag
  - which row holds the Occultist slot: none, a given protected row, or a live row
  - the multiset of non-protected rows, each with an affix token and an enchanted flag
- **Affix tokens:**
  - A target affix keeps its own identity.
  - Every non-target ("junk") affix is replaced by a junk class keyed by its prism set, family and `eCategory`, with a capacity equal to the number of class members.
- **Accuracy of the abstraction:**
  - It is exact for possibility. Members of a class are interchangeable for every rule: prisms, family, category, the no-duplicates rule and target membership.
  - Class weights (members' weights scaled by the unused share of the class) are estimates.
- **Exploration:** states are explored forward from the current state only.

### Action model

The concrete version lives in `src/rules`; the solver mirrors it on abstract states. Pools exclude affixes already on the item, and exclude family conflicts when the families assumption is on.

- **Add Affix (no prism or a prism):**
  - Needs a free row; touches no existing row.
  - The new affix comes from the matching pool.
  - The item becomes Legendary at four rows.
- **Remove Affix:**
  - Not allowed on Legendary items.
  - Source rows are the non-enchanted rows matching the prism, or any non-enchanted row when there is no prism.
  - The source row is picked uniformly, as stated by the `sourceRowProbability` assumption.
- **Focused Reroll:**
  - Prism required.
  - The source row is chosen as for Remove Affix.
  - The new affix comes from the same prism's pool; returning the current affix is allowed.
- **Chaotic Reroll:**
  - Prism optional; it selects the source row.
  - Under the default `chaoticDestination` setting, the new affix can come from every legal affix. The alternative setting allows only a different `eCategory`.
- **Occultist:**
  - Allowed only when the slot is free or already on that row.
  - Modelled as a macro action, "enchant row r into affix X, or keep it".
  - The outcome is deterministic. Its cost is the estimated expected number of enchants under `occultistOffer`.
  - Keeping the affix locks the row, and a GA is kept.
  - Replacing a GA row drops the GA.
- **Safety of an action:** an action is safe when no protected row is in its source set and it does not change a protected row. An Occultist "keep" on a protected row counts as safe.

### Safe verdict

1. **Almost-sure reachability.** Start with W = all explored states. Repeat until stable:
   - Restrict each state to its safe actions whose every successor is in W.
   - Set W to the states that can reach the goal through those actions.
   The route is safe if and only if the current state is in W. Weights play no part in this.
2. **Avoid steps that can hit a ready row.** Compute W_clean the same way, using only actions whose source set holds no ready row. States in W_clean use clean actions; the others use all safe actions in W. Such a step carries a ready-row warning with its estimated chance.
   - Added in Task 8 (regression 4): between W_clean and W sits W_held. It is computed the same way with only actions whose source set holds no row that was ready at the start. States outside W_clean but inside W_held use those actions.
   - Added in Task 8 (regression 6): an item with nothing to keep (no protected and no ready row) is stripped with Remove Affix without a prism, as long as the goal stays certain. This takes precedence over cost.
3. **Expected material use.** Within that action set, run a stochastic shortest path search by value iteration:
   - Minimise the expected number of crafting operations (each Cube craft or Occultist enchant counts as one).
   - Break ties by expected prisms consumed. The second stage runs only over actions that are optimal for the first.
   - Remaining ties go to removals first, then additions, rerolls and the Occultist.
   - Per-material expected counts (each prism kind, Cube crafts, Occultist enchants) are computed by evaluating the chosen policy.

### Risky verdict

- Use all legal actions. Changing a protected row leads to an absorbing failure state.
- Maximise the probability of reaching the goal without failure, then minimise cost.
- Routes are the legal first actions at the current state, each followed by the optimal policy after it. They are sorted by estimated chance of loss, then by cost.

### Prism inventory

- Counts are used by the solver only as available or not: a prism counts as available when its count is greater than zero or left blank.
- Solve with the available prisms first.
- If that is not safe but a solve with all prisms is safe, the verdict is "safe if you farm". It names the smallest set of missing prisms (singles first, then pairs) and lists the risky alternatives separately.
- **Over-consumption warning (non-blocking):** when the player has entered a count for a prism and the estimated expected consumption of that prism on the recommended route exceeds that count, the verdict carries a warning showing both numbers (expected consumption, labelled as an estimate, and the entered count). The verdict itself stays safe and the route does not change.

### Dependence on assumptions

- For the assumptions that change what is possible (`families`, `chaoticDestination`), re-solve with the alternative value.
- If the verdict or the recommended first step changes, the result is marked "depends on <assumption>".
- Probability-only assumptions (`sourceRowProbability`, `weights`, `occultistOffer`) always mark the numbers as estimates.

## Implementation Steps

### Task 1: Project scaffold

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.node.json`, `vite.config.ts`, `vitest.config.ts`, `index.html`, `src/main.tsx`, `src/ui/App.tsx`, `src/smoke.test.ts`
- Modify: `.gitignore`
- [x] Initialise `package.json` with `"type": "module"`, `"private": true` and the scripts `dev`, `build` (`tsc -b && vite build`), `preview`, `test` (`vitest run`), `test:coverage`, `typecheck` and `data:generate`.
- [x] Install the dependencies listed in Context, locally only.
- [x] Configure strict TypeScript: `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, and `erasableSyntaxOnly` for scripts.
- [x] Set Vite `base: './'` so the bundle works from any static host or sub-path.
- [x] Configure Vitest with the node environment, plus a coverage config that applies an 80% threshold to `src/rules`, `src/solver` and `scripts/data`.
- [x] Make sure `.gitignore` covers `dist/`, `coverage/` and any local cache directory.
- [x] Write a smoke test that renders `App` with `react-dom/server`.
- [x] Run `npm test`, `npm run typecheck` and `npm run build`; all must pass before task 2.

### Task 2: Pinned d4data fetch

**Files:**
- Create: `scripts/data/config.ts`, `scripts/data/fetch.ts`, `scripts/data/fetch.test.ts`
- [x] In `config.ts`, record:
  - the repo URL and the pinned SHA `75e619f0d90a0951945747f45feef59c076a5db0`
  - the expected build `3.2.4.74043`
  - the sparse path list:
    - `json/base/meta/Affix/*.aff.json`, `json/base/meta/ItemType/*.itt.json` and `json/base/meta/Recipe/*HoradricCube*`
    - from `json/enUS_Text/meta/StringList/`: `AttributeDescriptions.stl.json`, `UIToolTips.stl.json` (damage-type and resource parameter text), the `Power_*` and `SkillTags` string lists, and any other string lists that name recipes or prisms
    - `CoreTOC_flat.json`, `GBID.json`, `DataAttributes.gam.json`, `ui.glo.json` and the root `attributes.json`
  - the 15 Barbarian item-type ids
- [x] Implement `fetch.ts`:
  - Steps: `git init` → `remote add` → `fetch --depth 1 --filter=blob:none <sha>` → `sparse-checkout set --no-cone <paths>` → `checkout FETCH_HEAD`, inside `$D4DATA_DIR`. Re-runs are idempotent.
  - Verify that `rev-parse HEAD` equals the pinned SHA.
  - Refuse any target directory inside the repo.
  - Disable submodules and hooks.
- [x] Add a pure helper that builds the git argument list and checks paths. Test that it never targets the repo, always pins the SHA, always passes the blob filter and includes the UIToolTips string list among the sparse paths.
- [x] Run the project test suite; it must pass before task 3.

### Task 3: Extraction of affixes, item types and prisms

**Files:**
- Create: `scripts/data/extract/affixes.ts`, `scripts/data/extract/itemTypes.ts`, `scripts/data/extract/prisms.ts`, `scripts/data/extract/*.test.ts`, `scripts/data/fixtures/*` (small hand-made JSON fixtures)
- [x] Write the active-affix filter, implementing exactly the ticket's conditions on these fields:
  - `eAffixType`, `eMagicType`, `bIsTemperedAffix`
  - the `dwFlags` bit masks
  - `fAllowedForPlayerClass[2]`
  - `nWeight`, `arAllowedItemLabels`
- [x] Implement item-type matching. When flag 0x40 is set, the item type must carry all of the affix's labels; otherwise any one label is enough.
- [x] Parse the HoradricCube recipe files:
  - Classify each recipe as Add Affix, Remove Affix, Focused Reroll or Chaotic Reroll.
  - Derive each prism's affix filter from the recipe data.
  - Assert that the result equals the ticket's table: `eCategory` 0, 1 or 3; skill tags `HoradricCube_Utility_Mobility` and `HoradricCube_CoreStat_SkillRank`; affix tag `Cube_Resistances`.
  - Resolve prism and recipe English names from the game string lists that the recipe or ingredient refers to.
- [x] For each variant, collect its weight, `gbidAffixFamily`, `eCategory` and prisms (computed from the filters).
- [x] Write unit tests on fixtures covering:
  - each filter bit
  - AND versus OR label matching
  - prism overlap (one affix matching two prisms)
  - recipe classification
- [x] Run the project test suite; it must pass before task 4.

### Task 4: Display names, generation, validation and the committed data file

**Files:**
- Create: `scripts/data/extract/names.ts`, `scripts/data/validate.ts`, `scripts/data/generate.ts`, `scripts/data/*.test.ts`, `src/data/schema.ts`, `src/data/generated/barbarian.json`, `src/data/gameData.ts`, `src/data/gameData.test.ts`
- [x] Resolve display names, with no hand-written name table:
  - **Attribute lookup.** Affix → `ptItemAffixAttributes[].tAttribute` (`eAttribute`, `nParam`) → attribute record.
    - A non-negative `eAttribute` is a core attribute. Its name and `eParameterType` come from the root `attributes.json`.
    - A negative `eAttribute` is a data attribute. Its value equals `0x80000000` plus its key in `DataAttributes.gam.json`, and its parameter type comes from that entry's `eAttribParamType`.
  - **Label lookup.** Attribute name → `AttributeDescriptions` label.
    - Labels are stored with mixed case, so the match is case-insensitive. Life On Hit and Life on Kill fail without this.
    - Parameter-specific labels take precedence over generic ones.
  - **Parameter enums.** Enum values are recovered by decoding the compiled `Attr#Name` formulas in `ui.glo.json`. Expected values: damage types Physical 0, Fire 1, Lightning 2, Cold 3, Poison 4, Shadow 5; resource Fury 1.
  - **Parameter text from `UIToolTips`.**
    - A damage-type parameter takes the label `Damage_<Type>`.
    - A resource parameter takes the label `Resource_Type_<Name>`.
    - These are needed for Fire Resistance, Physical Damage Multiplier, Fury Regeneration and Fury On Kill.
  - **Skill-rank parameters.** These resolve either through the power SNO in `CoreTOC_flat.json` and the `Power_<name>` string, or through the GBID group 56 entry and the `SkillTags` string.
  - **Formatting tokens.** The format, value and colour tokens to strip are derived from the data, using `ui.glo.json` where relevant.
  - **Inferred name.** `X2_Evade_MovementSpeed` has two attributes and no label of its own. It resolves through the `Evade_Movement_Speed_Combined` label. This is an inference, and the variant's `nameSource` field in the data file says so (`"inferred"` versus `"label"`).
- [x] Group variants by display name into one entry per name, each carrying its variants (internal id, item types, weight, prisms, family, category, name source).
- [x] Define `schema.ts`. The file holds:
  - `schemaVersion` and a d4data block: repo, commit, build
  - the prisms, with id, English name and source recipes
  - the recipes
  - the item types
  - the affix entries, with a per-variant `nameSource`
- [x] Write `generate.ts` as the single command behind `npm run data:generate`: fetch → extract → validate → write the formatted JSON. The file holds only what the site needs.
- [x] Write `validate.ts` so the run fails when:
  - an affix has no display name, no prism or no item type
  - any name on the ticket's regression list is missing or not exact
  - the number of active affixes before item-type matching is not exactly 108, or not all 108 resolve to a display name
  - Life On Hit does not have exactly three variants
  - Weapon Damage does not have exactly nineteen variants before item-type matching
- [x] Run the pipeline and commit `barbarian.json`.
- [x] **Optional cross-check against the research reference outputs** (listed in Context):
  - If `barb_affix_names.json` and `barb_pools.json` are present when this task runs, compare against them:
    - the generated display names per internal affix id
    - the per-item-type prism pools, including members and weights
  - Investigate every difference and fix the extraction where it is wrong.
  - Use a throwaway comparison run that is not committed. No committed file, script or test references these paths or depends on them.
  - If the files are gone, skip this step silently.
- [x] In `gameData.ts`, build indexes from the data file: the legal affixes per item type, the pool per (item type, prism) and the variant lookup per item type.
- [x] Write the data acceptance tests against the committed file:
  - Boots: the Adept's pool totals 425, Strength is 300 and "to War Cry" is 25; the Resourceful pool is only Fury Regeneration.
  - Ring has Resource Generation in its Resourceful pool; Amulet has it in no pool.
  - No weapon has Critical Strike Chance, and each weapon type has exactly one Weapon Damage affix.
  - Legs have Armor, Resistance to All Elements, Fury Regeneration and Strength.
  - "to All Skills" exists only on Amulet.
  - The evade movement-speed variant is marked `nameSource: "inferred"`, and all other variants are `"label"`.
- [x] Add name-resolution unit tests on fixtures:
  - a negative data-attribute `eAttribute`
  - case-insensitive label matching
  - damage-type and resource parameter text via `UIToolTips`
  - enum decoding from an `Attr#Name` formula
  - the inferred combined label
- [x] Add a test that the validator rejects broken fixtures.
- [x] Run the project test suite; it must pass before task 5.

### Task 5: Rules layer

**Files:**
- Create: `src/rules/types.ts`, `src/rules/assumptions.ts`, `src/rules/classify.ts`, `src/rules/actions.ts`, `src/rules/target.ts`, `src/rules/*.test.ts`
- [x] Define the types:
  - `ItemState`: item type, rarity, up to four rows, each with affix key, GA, enchanted and manual-protect flags
  - `Target`: affix set plus must-be-GA flags
  - `PrismInventory`
  - `Assumptions`
- [x] Write the assumptions registry with ids, defaults and descriptions:
  - `families` (on)
  - `chaoticDestination` (`data` | `differentCategory`)
  - `sourceRowProbability` (`uniform` | `worstCase`)
  - `weights` (`nWeight` | `uniform`)
  - `occultistOffer` (option count, default 2)
- [x] Classify rows as protected or ready. Manual protection only marks a row as protected; it never makes the row ready.
- [x] Write the action model on concrete states. Enumerate every legal action and compute, for each one:
  - the exact source-row set
  - every possible outcome with its estimated probability
  - whether it is safe
  - the ready rows it can hit and the estimated chance of each
  - the assumptions it relies on
  Apply every confirmed rule:
  - The player never chooses a row in the Cube.
  - The enchanted row is skipped by every Cube operation.
  - The Occultist slot is single and permanent.
  - An Occultist "keep" locks the row.
  - The item becomes Legendary on its fourth affix.
  - A reroll may return the same affix.
  - An item never holds the same affix twice.
  - No operation creates a GA, and a changed GA row loses its GA.
- [x] Write the target checks, which produce impossibility reasons:
  - an affix is not legal on the item type
  - a must-be-GA affix has no existing GA row
  - the target or a protected row breaks the `families` assumption (the reason names the assumption)
  - more than four affixes, counting protected non-target rows
- [x] Write unit tests for each recipe's rarity gates, prism filtering with overlaps, Occultist slot rules, GA loss and keep, and family exclusion on and off.
- [x] Run the project test suite; it must pass before task 6.

### Task 6: Solver core: abstraction, exploration and the safe fixpoint

**Files:**
- Create: `src/solver/abstract.ts`, `src/solver/explore.ts`, `src/solver/winning.ts`, `src/solver/cost.ts`, `src/solver/*.test.ts`
- [x] Write the abstract state and junk classes as described in the solver design, with mappings both ways: from a concrete state to its abstract state, and from an abstract action to a concrete action.
- [x] Explore forward from the current state with a state-count cap. Hitting the cap is reported as an error, never as silently dropped states.
- [x] Implement the almost-sure winning-set fixpoint for W and W_clean.
- [x] Implement the lexicographic stochastic shortest path search (operations, then prisms) and evaluate per-material expected counts, including each prism kind, under the chosen policy.
- [x] Test the possibility sets: for random concrete states, the possibility set of each abstract action equals that of the matching concrete actions.
- [x] Test the fixpoint on small synthetic MDPs: one with a trap, one with a self-loop and one already at the goal.
- [x] Test that the computed policy is proper (reaches the goal with certainty).
- [x] Run the project test suite; it must pass before task 7.

### Task 7: Risky mode, prism inventory, assumption dependence and verdict assembly

**Files:**
- Create: `src/solver/risky.ts`, `src/solver/solve.ts`, `src/solver/types.ts`, `src/solver/*.test.ts`
- [x] Write risky mode: maximise the probability of reaching the goal with protected-row changes as failure, then minimise cost. Expand each route along its policy into steps that list the rows that can be hit and the estimated chances.
- [x] Write `solve(state, target, assumptions, inventory)`. It returns a verdict:
  - `done`
  - `safe`
  - `safeNeedsPrisms`, which names the prisms to farm
  - `risky`, with its ordered routes
  - `impossible`, with its reasons
  The result also carries:
  - the next step
  - the expected materials, including the estimated expected consumption per prism kind on the recommended route
  - the ready-row warnings
  - which assumptions the verdict depends on
  - whether its numbers are estimates
- [x] The solver uses inventory counts only as available or not. A positive count that is lower than the expected consumption never changes the verdict or the route.
- [x] Re-solve with the alternative values of `families` and `chaoticDestination` to detect dependence on them.
- [x] Unit-test:
  - each verdict path
  - the minimal choice of prisms to farm
  - that the verdict and route are identical for an inventory count of 1 and a blank count of the same prism
- [x] Run the project test suite; it must pass before task 8.

### Task 8: Solver regression tests, property test and performance measurement

**Files:**
- Create: `src/solver/regression.test.ts`, `src/solver/property.test.ts`, `src/solver/perf.test.ts`, `src/test/prng.ts`
- [x] Write regression tests 1–7 exactly as stated in the ticket. Route-wide assertions inspect every state the policy can reach, not just the most likely path. These cover:
  - no Pragmatic use in test 1
  - no Remove Affix or Add Affix, and no step that can hit Strength, in test 4
  - every removal before the fourth affix, and ready-row warnings, in test 5
  - the two-GA-row hit reports and the three inventory and enchant variants in test 2
  - the no-prism strip in test 6
  - the assumption toggle in test 7
- [x] Write the property test:
  - Generate reachable states with seeded random walks, starting from the regression items and from random legal items.
  - Check that no action classified as safe changes a protected row in any outcome.
  - Check that no recommendation picks a row inside the Cube: every Cube action is identified only by recipe and prism.
- [x] Measure solve time for each regression case in Node and log it. If any case takes over about 100 ms, move `solve` into a Vite module Web Worker behind the same async interface. Otherwise keep it on the main thread and record the measurement in README.
- [x] Fix any solver or rules defects these tests reveal, without weakening the ticket's assertions.
- [x] Run the project test suite; it must pass before task 9.

### Task 9: UI state, session and item editors

**Files:**
- Create: `src/ui/strings.ru.ts`, `src/ui/session.ts`, `src/ui/reducer.ts`, `src/ui/components/ItemEditor.tsx`, `src/ui/components/TargetEditor.tsx`, `src/ui/components/AffixPicker.tsx`, `src/ui/*.test.ts`
- Modify: `src/ui/App.tsx`
- [x] Put all Russian interface text in `strings.ru.ts`, including Russian item-type labels keyed by item-type id. Affix, prism and recipe names come from the data file in English.
- [x] Write a reducer for the current item, target, assumptions and prism inventory. Changing the item type filters the affix lists to what is legal for it and drops affixes that are no longer legal.
- [x] Add localStorage persistence under a key versioned with the data version. An unknown or corrupt saved session is discarded safely.
- [x] Build the two columns:
  - Left: item type and rarity, then rows with an affix picker with search, plus GA, "enchanted" and "protect" toggles.
  - Right: target rows with a "must be GA" toggle.
- [x] Test the reducer, search filtering, legality filtering and the persistence round trip, plus smoke-render the components.
- [x] Run the project test suite; it must pass before task 10.

### Task 10: UI for verdict, next action, outcome reporting and settings

**Files:**
- Create: `src/ui/viewModel.ts`, `src/ui/components/VerdictPanel.tsx`, `src/ui/components/NextAction.tsx`, `src/ui/components/OutcomePicker.tsx`, `src/ui/components/Settings.tsx`, `src/ui/*.test.ts`
- Modify: `src/ui/App.tsx`
- [ ] Show a verdict badge with a glyph and a text label for each state: safe, risky, impossible, needs prism, and depends on an unverified rule. The states must be distinguishable without colour.
- [ ] Build the next-action panel. It shows:
  - the recipe and prism, or the Occultist row and target affix
  - the rows the action can touch
  - the possible outcomes with chances marked "≈ … (оценка)"
  - why the action is or is not safe
  - the ready-row warning
  - the estimated total materials for the route
- [ ] Show the prism over-consumption warning on the verdict, without blocking anything. It appears for each prism whose entered count is lower than the estimated expected consumption on the recommended route, and shows both numbers, with the consumption labelled as an estimate. The verdict badge stays safe.
- [ ] Build the risky-routes list.
- [ ] Build the outcome picker. The player selects what happened from the concrete outcomes the rules layer enumerates, or edits the item by hand. The state then updates and the solver plans again.
- [ ] Build the settings panel: assumption toggles, each with its description and default, and optional prism counts.
- [ ] Show the game build and the d4data commit in the footer.
- [ ] Write view-model tests:
  - every percentage string carries the estimate label
  - each verdict has a glyph and a text label
  - dependence on an assumption is shown
  - applying an outcome updates the state
  - the over-consumption warning:
    - It appears with both numbers when the entered count is below the expected consumption.
    - It is absent when the count is blank or sufficient.
    - The verdict stays safe either way.
- [ ] Run the project test suite; it must pass before task 11.

### Task 11: Offline static build check

**Files:**
- Create: `scripts/check-dist.ts`, `scripts/check-dist.test.ts`
- Modify: `package.json`
- [ ] Write `check-dist.ts` and run it after `vite build`. It fails if `dist/` contains:
  - an absolute `http(s)` asset reference in `index.html` or the CSS
  - a call to `fetch`, `XMLHttpRequest` or `WebSocket` in the emitted JavaScript
  - a data file loaded at runtime instead of bundled
  It also checks that asset paths are relative.
- [ ] Unit-test the checker on sample HTML and JavaScript strings.
- [ ] Run the project test suite and `npm run build`; both must pass before task 12.

### Task 12: Verify acceptance criteria

- [ ] Run the full test suite (`npm test`).
- [ ] Run the linter (`npm run typecheck`, the strict TypeScript check; no separate linter is added, to keep dependencies minimal).
- [ ] Verify coverage meets 80%+ for rules, solver and the data pipeline (`npm run test:coverage`).
- [ ] Run `npm run build`, including the offline check.
- [ ] Re-run `npm run data:generate` and confirm the committed data file is unchanged.

### Task 13: Update documentation

- [ ] Rewrite `README.md` to cover:
  - what the site does
  - how to run, test and build it
  - how to regenerate the data: the pinned SHA, the cache directory and the size warning
  - the confirmed rules
  - every unverified assumption with its default, including:
    - the ones this plan adds: `occultistOffer`, Magic and Rare treated as one class, extra target rows are "don't care"
    - the inferred display name for the evade movement-speed affix
  - how prism counts are used: available or not, plus the non-blocking over-consumption warning
  - the Web Worker measurement
  - credit for DiabloTools/d4data as third-party extracted game data, alongside the MIT licence note
- [ ] Create `CLAUDE.md` with:
  - the layering rule (no UI imports in rules or solver; no game names in the logic)
  - the data regeneration command
  - the rule that the d4data checkout must stay outside the repo
  - the rule not to touch `diablo-4-chat-export/` or depend on research scratch outputs

