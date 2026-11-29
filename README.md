# d4.10iz10.com: Diablo IV Cube Planner (Barbarian v1)

A static, client-side site that finds the safest route from a Barbarian item you have to the item you want, using the Horadric Cube and the Occultist.

You describe the item in two lists. The left list holds the affixes the item has now (up to four, one of them possibly enchanted at the Occultist). The right list holds the affixes you want. You can also tell the site which prisms you have. The site recommends one next action. You do it in game and report what happened with one click. When the safe plan expected that outcome, the site shows the next step at once and confirms it in the background; otherwise it plans again from the new item.

### Kept and expendable rows

- A row is **kept** when its affix is in both lists: the item has it and you want it. Both lists mark it with a lock.
- Every other row is **expendable**: the route may remove it or reroll it.
- A wanted affix the route obtains along the way **becomes kept** from then on. The route never changes it again, in any state it can reach.

The target is met once every wanted affix is on the item. When you want fewer than four affixes, whatever is on the remaining rows does not matter.

### Safe and risky

The site looks for a route that is safe by what is possible, not by what is likely. A step is safe when no outcome of it can change a kept row: no kept row is among the rows the Cube may pick, and an Occultist enchant of a kept row only keeps its affix. A route is safe when every step it can take is safe and the target stays reachable whatever the Cube rolls. Every result carries one verdict:

- **Safe**: a safe route exists with the prisms at hand.
- **Safe if you farm**: a safe route exists, but it needs prisms you do not have. The verdict names the smallest set of missing prisms and lists the risky alternatives with the prisms at hand.
- **Risky**: no safe route exists. Any route can change a kept row. The routes start with each legal first step and continue with the plan that maximises the estimated chance of reaching the target without losing a kept row. They are ranked by the estimated chance of loss, then by expected cost (operations, then prisms). Each step lists the kept rows it can change, with the estimated chance. When even a risky route needs prisms you lack, the risky verdict names the prisms to farm.
- **Impossible**: the target cannot be reached from this item, with the reasons. For example, an affix is not legal on the item type, two wanted affixes are of one family, or there are too many affixes.
- **Done**: the item already meets the target.

### How the route is chosen

Among safe routes, the planner minimises the expected number of crafting operations (each Cube craft or Occultist enchant counts as one), then the expected number of prisms used. Remaining ties prefer removals, then additions, focused rerolls, chaotic rerolls and the Occultist. An item with no kept row is first stripped with Remove Affix without a prism.

When the Occultist step may land on any of several interchangeable affixes the route does not care about, the next action says "any of" and lists them. The outcome buttons offer each of them, and the expected number of enchants counts an offer of any of them.

An Occultist enchant (other than keep) is planned as one step repeated until the wanted affix is offered, so its expected number of enchants is 1/p, where p is the chance that one enchant offers it. The outcome buttons show each wanted affix with its chance for one enchant (labelled as an estimate per enchant) and one more outcome: **"not offered"**, with the chance 1 − p (left out when p is 1). It means you enchanted, the wanted affix was not among the options, and you kept the old one. The row keeps its affix and is now the enchanted row. That item is not a state of the plan (the plan only models enchanting until the affix is offered), so the page does not follow the plan from it. It plans again from scratch, with the Occultist slot taken by that row. On a row that already holds the slot, "not offered" leaves the item unchanged, so the page follows the plan at once, shows the same step again and confirms it in the background.

### Expensive safe routes

When the recommended safe route is estimated to take more than `EXPENSIVE_ROUTE_OPERATIONS` (1,000) crafting operations (`src/solver/solve.ts`), the verdict stays safe and a warning shows the estimate. The warning also lists up to three prisms you have at zero whose availability alone would make the safe route cheaper, best first, each with its own estimate, or says that no single missing prism helps. When the graph with every prism exceeds the state cap, the prisms are not evaluated, and the warning says so instead of claiming that none helps. A step followed from the previous plan (see "How a reported outcome is handled") keeps that plan's prisms that are still below its new estimate, and shows no warning when the previous plan had none, until the confirming solve answers.

The warning rarely fires. Under the kept-row model no regression case or probe comes near the threshold: the route it was set for, Legendary pants with every prism at zero (about 2,850 operations), has no safe route any more and is risky. The largest safe route in a seeded sample of 400 random inputs was about 181 operations. The tests exercise the warning through a lowered threshold (the `expensiveRouteOperations` solve option, which the page never sets).

### The page

The page reads top to bottom:

- a header with the title and the reset button;
- one line with the item type and the rarity;
- two columns: the current affixes on the left and the wanted affixes on the right (one column below about 640 px). Each affix is one compact row with a remove button; a kept affix carries a lock mark and its own colour in both lists. A current row also has a small toggle for "enchanted at the Occultist" (at most one row). Each list adds affixes through one autocomplete field (a WAI-ARIA combobox) that offers only the affixes legal on the item type and not yet in the list, with the typed parts marked in each name. Typing or focusing opens the list; ArrowDown and ArrowUp move through it (wrapping around); Enter adds the highlighted affix, or the only match when exactly one fits; a click or tap on an option adds it; Escape closes the list and keeps the text; Tab closes it without adding. Free text is never added. An affix is never changed in place, it is removed and another added;
- the plan: one verdict line, followed by what belongs to the verdict (the reasons, the success chance of a risky route, the prisms to farm, the shortfall and cost warnings, and a note while the dependence on unverified rules is being checked); then the next step as the main card. The card names the recipe and the prism, lists the rows the step can change (kept ones marked), and has one button per outcome, grouped by row, each with its estimated chance. One click reports the outcome; the second click of a double-click is ignored, so it cannot report an outcome of the step that appears under the pointer. Expected cost, the full route and the risky alternatives sit in collapsed sections below;
- a collapsed **"Дополнительно"** (Advanced) section with the prism counts, the unverified rules and the data footer. Its header stays plain while everything is at its default. When a rule is changed or a prism count is entered, it shows a short notice, for example "изменено: 1 правило, заданы запасы 2 призм", so a setting that changes the plan is never hidden.

Every chance and every expected count is labelled as an estimate. The styles have light and dark colour schemes (`prefers-color-scheme`) with text contrast of at least 4.5:1 (checked by `src/ui/styles.test.ts`) and visible focus outlines.

### While the plan is computed

While a plan is being computed the page says "Планирую…" (or, after the plan is shown, that the dependence on unverified rules is being checked, or, on a followed step, that the plan is being confirmed). After 300 ms, so a fast solve flashes nothing, it adds what the solver is doing and a "Отмена" (Cancel) button:

- the stage: "Ищу безопасный маршрут" (the search through safe actions with the prisms at hand), "Просматриваю все маршруты, включая рискованные", "Оцениваю шанс рискованного маршрута", "Сравниваю рискованные маршруты" and "Сравниваю варианты с недостающими призмами";
- in the exploring stages, the number of states examined so far ("Просмотрено состояний: N"). It has no total, because the size of the state space is not known in advance, so there is no percentage and no "N из M";
- the pass of the running iteration ("Проход N"), whenever the stage has one;
- in the success-chance stage of the main solve's search with the prisms at hand, once it is positive, a lower bound on the chance the plan will show: "Шанс без потерь: пока не меньше X %". The running value only grows towards the final chance, and it is shown rounded down (`floor((v - 1e-6) * 1000) / 10` %), so it never exceeds the chance shown at the end. Elsewhere (the search with every prism, the farming subsets, the dependence check) the running value can exceed that chance, and only the pass is shown;
- during the dependence check, which alternative of an unverified rule is being solved ("Проверяю вариант k из n"), while the plan stays on screen;
- the elapsed time in whole seconds ("Прошло N с").

The stage and the alternative sit in a polite live region, so a screen reader announces a stage change; the counters and the elapsed time sit beside it, outside the region.

"Отмена" during the main solve stops it and shows "Расчёт отменён." with a "Рассчитать снова" (run again) button, which runs the same solve from the start. The confirmation of a followed step shows the same detail and "Отмена" on the next-step card; cancelling it drops the followed step, which was never confirmed, and shows the same cancelled state. "Отмена" during the dependence check keeps the plan and marks it as not checked against the unverified rules, with no dependence badge and no list of rules, and offers "Проверить снова" (check again). Any edit plans afresh.

### Interface and session

The interface is in Russian. Affix, prism, recipe and operation names are shown in English, exactly as the game client shows them. Item types are shown with a Russian label and the English name in brackets.

The session is saved in `localStorage` under a key that includes the data version. A session saved for another data version, or in an older format (such as one from before the kept-row model, with Greater Affix and protection flags), is discarded on load. The reset button clears the item, the target and the settings. The collapsed Advanced section (Дополнительно) ends with the game build and the d4data commit the data came from.

The page makes no network requests at runtime: the game data is bundled into the JavaScript.

## Running, testing and building

Requires Node 24.2 or newer (`scripts/data/fetch.ts` uses `import.meta.main`). The pipeline scripts are `.ts` files that Node runs directly through native type stripping; developed on Node 26.

```sh
npm install
npm run dev            # Vite dev server
npm test               # all tests (Vitest, node environment), about 6 to 7 minutes; PERF=off npm test skips the timing assertions
npm run test:coverage  # tests with coverage; 80% threshold on src/rules, src/solver, scripts/data
npm run typecheck      # strict TypeScript check (tsc -b); this is the project's lint step
npm run build          # typecheck, vite build, then the offline and build-settings checks of dist/
npm run check:dist     # rerun the offline check on an existing dist/ (from the repo root)
npm run preview        # serve dist/ locally
```

`npm run build` writes a self-contained `dist/` with relative asset paths (`base: './'`), so the site can be served from any static host or sub-path. The last build step, `scripts/check-dist.ts`, fails the build if `dist/` holds any of these:

- an absolute `http(s)`, protocol-relative (`//…`) or root-absolute (`/…`) asset reference
- a `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` or `navigator.sendBeacon` call
- a data file loaded at runtime instead of bundled, or game data missing from the JavaScript bundle
- a JavaScript chunk that is not minified (under 500 characters per line on average)
- no solver worker chunk (`solve.worker-*.js`), or more than one
- a worker chunk without ES2020 syntax (`??` and `?.`) or without the game data, or any chunk that holds the game data more than once

## Code layout

- `scripts/data/`: the data pipeline (fetch, extract, validate, generate).
- `src/data/`: the data file schema, the generated `barbarian.json` and the indexes built from it.
- `src/rules/`: the game rules on concrete items: assumptions, row classification, legal actions with their outcomes, target checks.
- `src/solver/`: the abstract state space, exploration, the safe and risky verdicts, cost ranking, following a plan after a reported outcome (`follow.ts`), progress reporting (`progress.ts`: the stages and the reporter the solver's loops feed) and the Web Worker client.
- `src/ui/`: React components, a pure reducer, view model and plan flow (`planFlow.ts`: the followed step, the confirmation, the deferred dependence check, progress, cancel and retry), the affix combobox's logic (`combobox.ts`), the Russian string table and session persistence.

`src/rules` and `src/solver` do not depend on the UI or React. They contain no affix, prism, recipe or item-type names. Everything game-specific comes from the generated data file.

## Game data and how to regenerate it

All game data comes from [DiabloTools/d4data](https://github.com/DiabloTools/d4data), pinned to one commit:

- commit `75e619f0d90a0951945747f45feef59c076a5db0`, "Rebuilt JSON 3.2.4.74043", 2026-10-29
- game build `3.2.4.74043`

The extracted result is committed as `src/data/generated/barbarian.json`. A normal checkout needs nothing else to run, test or build. To regenerate it:

```sh
npm run data:generate
```

This one command fetches the pinned commit, extracts the Barbarian data, validates it and writes the formatted JSON. Rerunning it on the same commit leaves the committed file unchanged.

**Size warning.** The d4data repository is about 10 GB. The fetch avoids downloading it: it is a shallow (`--depth 1`), blob-filtered (`--filter=blob:none`), sparse checkout of the pinned commit, so only the files the pipeline reads are downloaded (roughly 260 MB on disk). The first run still takes a while and needs network access to GitHub.

**Cache directory.** The checkout goes into `$D4DATA_DIR`, by default `~/.cache/d4-cube-planner/d4data`. It must stay outside this repository; the fetch script refuses any directory inside the repository or containing it. Reruns reuse the cache, recognised by a `d4cubeplanner.managed` marker in its local git config; the script refuses an existing git repository without that marker and any other non-empty directory, so a mistyped `$D4DATA_DIR` cannot overwrite an unrelated checkout. The script checks that `HEAD` equals the pinned commit and that the build version matches.

The checkout is treated as untrusted data. It is only ever parsed as JSON, never executed. Hooks, submodules and symlinks are disabled.

Validation fails the run unless all of these hold:

- Every affix has a display name, at least one prism and at least one item type.
- The regression names are present and exact.
- There are exactly 108 active Barbarian affixes before item-type matching, and every one has a display name.
- Life On Hit has three variants.
- Weapon Damage has nineteen variants.
- The six prisms select exactly the expected affixes:

| Prism | Selects |
|---|---|
| Aggressive Tuning Prism | affix category 0 (offensive) |
| Protector's Tuning Prism | affix category 1 (defensive) |
| Resourceful Tuning Prism | affix category 3 (resource) |
| Pragmatic Tuning Prism | skill tag `HoradricCube_Utility_Mobility` |
| Adept's Tuning Prism | skill tag `HoradricCube_CoreStat_SkillRank` |
| Chromatic Tuning Prism | affix tag `Cube_Resistances` |

Display names are resolved from the game's own string lists, with no hand-written name table. One name is inferred (see below).

## Confirmed rules

These rules are not in the game data. They are engine behaviour confirmed from play, and the planner applies them as facts:

- The Cube never lets you choose a row. A prism only narrows which rows can be picked. The source row is random among the matching rows.
- Every Cube operation skips the row enchanted at the Occultist.
- An item has one Occultist slot, and the choice of row is permanent.
- An item becomes Legendary on its fourth affix. Remove Affix then no longer works on it.
- A reroll can return the same affix it replaced. The current affix is not excluded from the pool.

The rules layer also applies these:

- An item never holds the same affix twice.
- An Occultist "keep" locks the row: it becomes the enchanted row and keeps its affix.
- A reroll changes its row even when the same affix comes back, so a safe step never rerolls a kept row.

## Unverified assumptions

The game data does not settle these rules. Each one is a named, switchable assumption in `src/rules/assumptions.ts` and is shown in the settings panel.

- **`families`**: two affixes of the same affix family (`gbidAffixFamily`) cannot be on one item. Default: on. This is an interpretation of a data field and has not been checked in game. It changes what is possible.
- **`chaoticDestination`**: which affixes a Chaotic Reroll can produce. Default: `data`, meaning any affix legal on the item type, as the recipe data says. The alternative, `differentCategory`, allows only affixes of a different category than the replaced one. It changes what is possible.
- **`sourceRowProbability`**: how the Cube picks the source row among the matching rows. Default: `uniform`. The alternative, `worstCase`, treats any matching row as hit every time. It changes only the shown chance of hitting a row (in the list of rows a step can change, kept rows included); route odds, loss chances and costs still treat the matching rows as equally likely.
- **`weights`**: how likely each affix in a pool is to roll. Default: `nWeight`, proportional to the affix weight in the data. The alternative is `uniform`. It changes only the numbers.
- **`occultistOffer`**: how many random options one Occultist enchant shows, besides keeping the current affix. Default: 2, drawn by weight from the legal affixes. Settings 1 and 3 are also available. It changes only the expected number of enchants.

The planner also makes these assumptions. They are fixed and have no setting:

- **Magic and Rare are one class.** Both are treated as "non-Legendary", because no operation behaves differently between them.
- **Extra target rows are "don't care".** The target is met once every target affix is present. When the target has fewer than four affixes, whatever is on the remaining rows does not matter.
- **Greater Affixes are not modelled.** The planner does not track whether a row is a Greater Affix. A Greater Affix you want to keep is in both lists, so it is a kept row like any other and no safe step changes it.
- **The evade movement-speed name is inferred.** The affix `X2_Evade_MovementSpeed` has two attributes and no label of its own. Its display name, "Evade Grants +X% Movement Speed for X Seconds", comes from the combined `Evade_Movement_Speed_Combined` label. In the data file this variant is marked `nameSource: "inferred"`; every other variant is `"label"`.

One reported rule is deliberately not modelled: that Focused Reroll with the Adept's prism refuses when a main stat and a skill rank are both on the item.

Dependence on assumptions is reported in each result:

- **Possibility assumptions** (`families`, `chaoticDestination`): the solver solves again with the alternative value. If the verdict or the recommended next step changes, the result is marked as depending on that assumption. This check runs after the plan is shown, as a separate request (`checkDependence` in `src/solver/solve.ts`). Until it completes, the verdict says that the dependence on unverified rules is being checked, in place of the badge and the list of rules. If you cancel the check, the plan stays and is marked as not checked against these rules until you check again or edit. A result carries `dependenceChecked`, so an empty `dependsOn` is never read as independence. A done verdict, and an impossible verdict on an invalid item, are settled before any assumption is read and need no check.
- **Probability assumptions** (`sourceRowProbability`, `weights`, `occultistOffer`): they never change the verdict. Every probability and expected count is labelled as an estimate.

## How a reported outcome is handled

After you report an outcome, the next step appears at once, without waiting for a solve:

1. **The followed step.** When the shown plan is safe or safe if you farm, the page follows it (`followPlan`, `src/solver/follow.ts`). A safe result carries its policy (`PlanPolicy`): the item it was planned from, the prisms it may use, and the action for every state the policy can reach. The new item is mapped into that plan's state space and the policy's action there becomes the next step. Only the states the policy reaches from the new item are explored, so this runs on the page's thread in well under 50 ms (see the figures below). The step is shown with the status "the step comes from the previous plan; the plan is being confirmed".
2. **The confirmation.** A plain full solve of the new item runs in the background. The planning context depends on the item only through its item type, so the confirming solve plans in the same state space as the followed step and needs no information about the earlier item. Routes, farming and warnings all come from it.
3. **The change notice.** When the confirmed plan names a different verdict or next step than the followed one, the page replaces the step and shows a notice (`role="alert"`) asking you to check the step again. On the regression walks (cases 1, 2 without Adept's, 6, and case 4's pants with three wanted affixes already on, five seeded walks each: 116 reported outcomes, 102 followed steps), the confirmed result never differs from the followed one: the measured disagreement rate is 0 (`src/ui/planFlow.test.ts` asserts it, and `src/solver/follow.test.ts` checks that a followed result equals a plain solve of the new item on every followed step of its seeded walks).

You can report the next outcome while a confirmation is still running; the newer report cancels it. Following chains across several reports.

An outcome that adds a wanted affix makes that row kept. The plan already counted on it, so the page keeps following the plan, and the next step never touches the new kept row.

The page does not follow the plan, and solves normally instead, only when the plan cannot be followed:

- the shown verdict is risky, impossible or done (only safe plans are followed);
- the item type differs, or the new item is not a valid item;
- the new item is not a state of the plan: an outcome outside the policy, an Occultist "not offered" on a row that did not hold the slot, or the goal itself (the page then solves to "done");
- a prism the policy needs has run out and is not among the prisms to farm;
- you edit the item, the target, the prisms or the settings by hand. A manual edit never follows a plan and starts a fresh plan from the new item.

## How prism counts are used

The solver reads prism counts only as available or not. A prism is available when its count is greater than zero or left blank.

When you report the outcome of a Cube step that uses a prism, its count goes down by one, never below zero. A blank count stays blank. At zero the prism is no longer available, so the next plan does without it.

It first solves with the available prisms. If that gives no safe route but solving with all prisms does, the verdict is "safe if you farm". The missing prisms are tried by set size: singles first, then pairs, and so on. Among the smallest sets that work, the one with the fewest expected operations (then prisms) is recommended, and the other sets of that size are listed. When no safe route exists even with every prism, the same search runs for risky routes, ranked by chance of success.

The over-consumption warning does not block anything. It appears when you have entered a count for a prism and the recommended route is estimated to use more of that prism than the count. The warning shows both numbers: the estimated expected use and the count you entered. The verdict stays safe and the route does not change.

## Solver performance

Solve times in Node, measured by the performance test (`src/solver/perf.test.ts`; to see the figures, run `npx vitest run src/solver/perf.test.ts --silent=false --reporter=verbose`). The main result is the plan the page shows first, with the dependence check off, the best of 3 solves. The dependence check is the deferred request the page sends after it (one run). The followed step is the longest single `followPlan` call along 5 seeded walks (the best of 3 per call), against the 50 ms main-thread budget. The probes are the ring of case 5 and the pants of case 4 with every prism at zero, and an empty amulet with a four-affix target.

| Case | Verdict | Main result (target) | Dependence check | Followed step, maximum (calls) |
|---|---|---|---|---|
| 1 magic boots | safe | 46 ms (1 s) | 96 ms | 0.1 ms (46) |
| 2 rare axe, Adept's at hand | safe | 0 ms (1 s) | 1 ms | one step, no call |
| 2 rare axe, no Adept's | safe | 0 ms (1 s) | 3 ms | one step, no call |
| 2 rare axe, a row enchanted, no Adept's | safe if you farm | 1 ms (1 s) | 1 ms | one step, no call |
| 3 rare amulet | impossible | 0 ms (1 s) | 0 ms | not followed |
| 4 legendary pants | risky | 176 ms (1 s) | 304 ms, depends on `families` and `chaoticDestination` | not followed |
| 5 rare ring | risky | **4,498 ms** (1 s) | 9,154 ms, depends on `families` | not followed |
| 6 rare boots, three unwanted affixes | safe | 156 ms (1 s) | 420 ms | 0.1 ms (75) |
| 7 two skill ranks | impossible | 0 ms (1 s) | 58 ms, depends on `families` | not followed |
| probe: 5 rare ring, no prisms | risky | 2,001 ms (4 s) | 5,669 ms | not followed |
| probe: 4 legendary pants, no prisms | risky | 66 ms (4 s) | 172 ms, depends on `chaoticDestination` | not followed |
| probe: empty amulet, four-affix target | risky | **26,381 ms** (4 s) | 62,200 ms | not followed |

The table is one run on the development machine (load average about 3 on 12 cores). Under the kept-row model, cases 4 and 5 and all three probes have no safe route and take the risky path: the graph with every action and the success-probability iteration over it (`planRisky`), which dominates their time. Two figures miss their targets, both on that path: case 5's ring (about 4.5 s, of which `planRisky` about 3.8 s) and the empty-amulet probe (about 26 s, of which `planRisky` about 21 s). They are listed with the reason in `KNOWN_OVER_TARGET` in the performance test, logged and not asserted; no result was approximated to make them faster. The page shows the main result first and runs the solve in the worker, so the page stays responsive, but the plan for these inputs takes that long to appear. The dependence check takes about 2 to 3 times the main result, because it solves once per possibility assumption with the other value. Only safe plans are followed, so the risky entries make no `followPlan` call.

The performance test fails when a main result exceeds its target by more than 50% (1 s for each regression case, 4 s for each probe) or a `followPlan` call exceeds 50 ms by more than 50%, or when the largest wall-clock gap between two raw progress reports of the two slowest main results (case 5's ring and the empty-amulet probe) reaches 1 s. Main results are timed as the page runs them, reporting progress through the worker's throttle to a sink that drops it. It runs after every other test file, because with the other workers busy its figures more than double. `npm run test:coverage` sets `PERF=off`, which keeps the logging and skips the assertions, because coverage instrumentation distorts the timings. On a slow or loaded machine, `PERF=off npm test` does the same for the plain test run.

The solver's results are pinned by an exactness fixture. Every result of the kept-row model's solver on the regression cases and probes (with the dependence check, through `solve` and through the page's split worker path) and on 300 seeded random items is recorded once in `src/solver/fixtures/exactness.json` (`RECORD_EXACTNESS_FIXTURE=1`, never re-recorded from a later optimisation). `src/solver/exactness.test.ts`, `exactness.named.test.ts` and `exactness.split.test.ts` check that the current solver gives the same verdicts, reasons, next steps (with the kept rows they can change), prisms to farm, risky routes (their first steps and loss chances), success chances, expected operations and prisms, and dependence. A speed-up must keep them green. The earlier speed-ups (graphs explored through safe actions first and reused across the solve's phases, integer state keys, per-state action caches, worklist fixpoints, and value iteration that skips actions whose lower bound shows they cannot win) were checked the same way against the v1 solver (commit `95b18af`); the fixpoint and value iteration are still compared bit for bit with v1's in `src/solver/testReference.ts`.

### In the browser

The page logs every solver request to the console (`console.info`): its kind (`solve` or `dependence`), the verdict, the outcome, the time on the page and the compute time in the worker, for example `solver solve (safe): ok; 812 ms on the page, 790 ms in the worker`.

Figures in Chrome, measured on `npm run build && npm run preview` in a normal session with no automation extension and the tab in the foreground, read from those log lines:

| Case | First plan | After a reported outcome |
|---|---|---|
| 4 legendary pants | _to be measured_ | _to be measured_ |
| 5 rare ring | _to be measured_ | _to be measured_ |
| probe: 5 rare ring, no prisms | _to be measured_ | _to be measured_ |
| probe: 4 legendary pants, no prisms | _to be measured_ | _to be measured_ |
| probe: empty amulet, four-affix target | _to be measured_ | _to be measured_ |

Earlier plans took about five times as long in the browser as in Node. The project-side causes found and fixed:

- The solver client replaced the worker on every cancel, even of a request the worker had not started yet. Every edit while a plan was pending, and React StrictMode's double effect in `npm run dev`, made the next plan run on a new, cold worker. A cold first solve takes about 35% longer than a warm one (measured before the kept-row model, when case 5 was safe: 852 to 877 ms against 621 to 643 ms for case 5 with the built bundle in Node). Now the worker holds one request at a time and the others wait in the client. Cancelling a request that was not posted keeps the loaded worker warm; only cancelling the running request replaces it, because a synchronous solve cannot be interrupted.
- The dependence check ran inside every solve and tripled its time. It now runs after the main result is shown.
- After every reported outcome the page solved from scratch. It now shows the followed step at once.

These were checked and are not causes:

- One solve starts per input in a production build.
- The built worker chunk is minified, keeps ES2020 syntax and holds one copy of the game data; `scripts/check-dist.ts` now checks this on every build. The built worker is not slower than the source in Node.
- Measured before the kept-row model: the posted result is small for the regression cases (95 KB of JSON for case 5, cloned in 0.26 ms). The largest, the ring probe with no prisms, is 4.5 MB and clones in about 11 ms, against a 3 s solve.

Nothing else on the project side explains a fivefold gap. The rest is expected to come from the browser: an automation extension or DevTools attached to the tab, a background tab, or a dev build. The Chrome measurement above is meant to confirm it.

### The worker

Several cases take far longer than the 100 ms a main-thread call can run without freezing the page. The page therefore plans through `createSolverClient` (`src/solver/client.ts`), which runs the solve and the dependence check in a module Web Worker (`src/solver/solve.worker.ts`). Where no Worker is available (Node, tests), or if the worker fails to load, the same async interface runs them on the calling thread. When an input changes, the requests for the old input are cancelled, so plans never queue up. A worker that fails after it loaded (out of memory, say) rejects the request it was running and is replaced; waiting requests go to the new worker, and nothing moves to the page's thread. Exploration stops at 100,000 abstract states and reports an error instead of hanging. When a dependence solve hits that limit but the main solve did not, the result is kept and marked as depending on that assumption.

While it runs a request, the worker posts its progress as plain `{ id, progress }` messages (`ProgressMessage` in `src/solver/protocol.ts`): the stage, the states examined, the pass, the lower-bound chance where it applies and the dependence alternative. The solver reports through an optional sink that only exists on the worker side, so a solve without one does exactly the same work. The first report of a request is posted at once, so the page has a stage name from the start; the rest are throttled to at most one every 100 ms (10 per second), and reports in between are dropped, not queued, since each is a full snapshot. The client passes a progress message on only while its request is the one the current worker is running; progress for a queued, settled or cancelled request, or from a replaced worker, is dropped. On the calling-thread fallback nothing is reported. Cancelling the running request replaces the worker, which stops the solve at once.

`followPlan` runs on the page's thread, because it explores only the states the plan reaches and stays within its 50 ms budget.

## Licence and credits

The code is released under the MIT licence (see `LICENSE`).

The game data in `src/data/generated/barbarian.json` is third-party data. It was extracted from Diablo IV game files by the [DiabloTools/d4data](https://github.com/DiabloTools/d4data) project, and this repository only derives a subset of it. The MIT licence covers this project's code, not the game data. Diablo IV and its game content are the property of Blizzard Entertainment. This project is not affiliated with or endorsed by Blizzard Entertainment.
