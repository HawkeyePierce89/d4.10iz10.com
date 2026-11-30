# d4.10iz10.com: Diablo IV Cube Planner (Barbarian v1)

A static, client-side site that finds the safest route from a Barbarian item you have to the item you want, using the Horadric Cube and the Occultist.

You describe the item in two lists. The left list holds the affixes the item has now (up to four, one of them possibly enchanted at the Occultist). The right list holds the affixes you want. You can also tell the site which prisms you have, and you select the item's rarity. The site then prints the whole route, from the item you have to the target, as one numbered list, written the way a knowledgeable friend would write it. Each item gives the operation, the prism (or the Occultist), the affixes it applies to, what counts as success and what to do otherwise. Repeats are folded, "any of" is stated, and risky items are marked. You follow the list in game without reporting anything back. When something unexpected drops, you edit the current item and the plan is recomputed from it.

### Kept and expendable rows

- A row is **kept** when its affix is in both lists: the item has it and you want it. Both lists mark it with a lock.
- Every other row is **expendable**: the route may remove it or reroll it.
- A wanted affix the route obtains along the way **becomes kept** from then on. The route never changes it again, in any state it can reach.

The target is met once every wanted affix is on the item. When you want fewer than four affixes, whatever is on the remaining rows does not matter.

### Safe and risky

The site looks for a route that is safe by what is possible, not by what is likely. A step is safe when no outcome of it can change a kept row: no kept row is among the rows the Cube may pick, and an Occultist enchant of a kept row only keeps its affix. A route is safe when every step it can take is safe and the target stays reachable whatever the Cube rolls. Every result carries one verdict:

- **Safe**: a safe route exists with the prisms at hand.
- **Safe if you farm**: a safe route exists, but it needs prisms you do not have. The verdict names the smallest set of missing prisms (and the other sets of that size that also work) and prints the safe route with them. The best risky route with the prisms at hand, if there is one, is printed as a second list in a collapsed block, with its chance.
- **Risky**: no safe route exists. Any route can change a kept row. The printed route maximises the estimated chance of reaching the target without losing a kept row, then minimises the expected number of operations. Only the list items that can change a kept row carry a risk mark, which names the kept affixes the item can hit and the estimated chance that the route loses one on that item; these chances add up to the chance of loss. When even a risky route needs prisms you lack, the risky verdict names the prisms to farm.
- **Impossible**: the target cannot be reached from this item, with the reasons. For example, an affix is not legal on the item type, two wanted affixes are of one family, or there are too many affixes.
- **Done**: the item already meets the target.

### How the route is chosen

The planner ranks routes by the player's priorities first and by simplicity only after that.

1. **The best route by the priorities.** With a safe route: the fewest expected crafting operations (each Cube craft or Occultist enchant counts as one), then the fewest expected prisms. Remaining ties prefer removals, then additions, focused rerolls, chaotic rerolls and the Occultist. An item with no kept row is first stripped with Remove Affix without a prism. With no safe route: the highest estimated chance of reaching the target without losing a kept row, then the fewest expected operations. This route is called π\* below.
2. **A route a list can state.** The page prints a route as a decision list: at any item, do the first item of the list that is not done yet, and within it the first case whose condition holds. The conditions are things you can check on the item at a glance: at least n of the named affixes are on unlocked rows, none of them is, a named affix is locked at the Occultist, the Occultist slot is free, the item has fewer than four affixes. A **statable** route is a list of rules, each an action with its natural condition, taken from the operation semantics and the prism filters in the game data:
   - Remove Affix + prism: an unwanted unlocked row matches the prism;
   - Add Affix + prism: the item has fewer than four affixes, and a missing wanted affix is in the prism's pool;
   - Focused Reroll + prism: an unwanted unlocked row matches the prism, and a missing wanted affix is in its pool;
   - Chaotic Reroll + prism: an unwanted unlocked row matches the prism;
   - Occultist, keep: lock a wanted affix of an "any of" group while the slot is free;
   - Occultist, enchant: enchant an unwanted row (or the row that already holds the slot) into any of a group of missing wanted affixes.

   An Add rule and the reroll or removal that repairs a wrong roll fold into one item: "Add Affix + p; needed: any of W; otherwise Focused Reroll + p until it is one of them".
3. **The choice.** Among the routes as good as π\* by the priorities, the planner prints the simplest. The candidates are π\* itself, rule-order routes (the rules in the order π\* first uses them, or by operation: remove, add, focused, chaotic, Occultist), local moves on those orders (move a rule up or down, drop one, or insert an unused rule where the order fails), and π\* with its ties broken by a rule order. A candidate is admissible when:
   - for a safe verdict: every action it can take is safe, it reaches the target surely, it strips wherever π\* strips, and its expected operations are at most 10 % above π\*'s (`STATABLE_COST_MARGIN` in `src/solver/strategy.ts`);
   - for a risky verdict: its chance equals π\*'s (within the solver's tolerance, 1e-9), and its expected operations are at most 10 % above π\*'s.

   π\* is always admissible, so the choice never loses safety and never lowers the chance. The printed route is the admissible candidate with the fewest exception cases (see below), then the fewest items, operations and prisms. The search is deterministic and stops after `STRATEGY_SEARCH_BUDGET` = 48 candidate evaluations. The budget counts evaluations, not time, so the printed route does not depend on the machine's speed.
4. **Exceptions.** When no admissible route is statable, the list still prints the chosen route exactly. Where the rules would do something else, an item gets a sub-list case ("if …: …") whose condition singles out the states concerned (which unwanted affixes are present, the slot, a free row and, if nothing shorter works, the exact leftover affixes). Such a case is an exception. `compileStrategy` checks that the list does exactly what the chosen route does at every item state it can reach, and a mismatch is a solver fault, not a silent difference.

Every figure on the page describes the printed route, not π\*: the success chance, the expected operations and prisms, the prism shortfalls and the cost warning's estimate come from the printed route's own evaluation, and each item's reach chance, expected operations and loss chance come from its expected visits.

The 10 % margin was measured on 81 inputs (the regression cases and probes and 70 seeded random items, 39 of them risky; `src/solver/strategy.bounds.test.ts` logs the figures):

| Margin | Plain lists (no exceptions) | Items, mean / max | Lines, mean / max | Extra operations, mean / max |
|---|---|---|---|---|
| 0 % | 56.8 % | 5.37 / 26 | 17.27 / 274 | 0 / 0 |
| 5 % | 60.5 % | 5.31 / 26 | 17.01 / 304 | 0.2 % / 3.8 % |
| 10 % | 61.7 % | 5.14 / 26 | 16.58 / 275 | 0.9 % / 9.8 % |
| 25 % | 63.0 % | 4.93 / 21 | 15.47 / 268 | 2.0 % / 20.6 % |

10 % gets most of what a margin buys (plain lists from 56.8 % to 61.7 %) for a mean overhead under 1 %; 25 % adds 1.3 points of plain lists at twice the mean overhead and a worst case of +20.6 %. Even 25 % does not turn the hardest inputs into short lists. The rare ring with four affixes (regression case 8), for example, prints π\* itself: a route that first removes the four affixes keeps the chance, but as a list it costs 13.1 % more operations.

When an Add or the Occultist may land on any of several interchangeable affixes the route does not care about, the list says "any of" and names them, and the expected number of operations counts any of them as a success. An Occultist enchant (other than keep) is planned as one step repeated until the wanted affix is offered, so its expected number of enchants is 1/p, where p is the chance that one enchant offers it; the list says to enchant until it is offered and to take it.

### Expensive safe routes

When the recommended safe route is estimated to take more than `EXPENSIVE_ROUTE_OPERATIONS` (1,000) crafting operations (`src/solver/solve.ts`), the verdict stays safe and a warning shows the estimate. The warning also lists up to three prisms you have at zero whose availability alone would make the safe route cheaper, best first, each with its own estimate, or says that no single missing prism helps. A prism's estimate is the fastest safe route with it (π\*), compared with the fastest safe route without it; the route printed with that prism may cost up to the selection margin (10 %) more. When the graph with every prism exceeds the state cap, the prisms are not evaluated, and the warning says so instead of claiming that none helps.

The warning rarely fires. Under the kept-row model no regression case or probe comes near the threshold: the route it was set for, Legendary pants with every prism at zero (about 2,850 operations), has no safe route any more and is risky. Under the list model the largest safe route in the exactness corpus (300 seeded random inputs) is about 227 operations (general slot 62). The tests exercise the warning through a lowered threshold (the `expensiveRouteOperations` solve option, which the page never sets).

### The page

The page reads top to bottom:

- a header with the title and the reset button;
- one line with the item type and the rarity;
- two columns: the current affixes on the left and the wanted affixes on the right (one column below about 640 px). Each affix is one compact row with a remove button; a kept affix carries a lock mark and its own colour in both lists. A current row also has a small toggle for "enchanted at the Occultist" (at most one row). Each list adds affixes through one autocomplete field (a WAI-ARIA combobox) that offers only the affixes legal on the item type and not yet in the list, with the typed parts marked in each name. Typing or focusing opens the list; ArrowDown and ArrowUp move through it (wrapping around); Enter adds the highlighted affix, or the only match when exactly one fits; a click or tap on an option adds it; Escape closes the list and keeps the text; Tab closes it without adding. Free text is never added. An affix is never changed in place, it is removed and another added;
- the plan: one verdict line, followed by what belongs to the verdict (the reasons, the success chance of a risky route, the prisms to farm, the shortfall and cost warnings, the dependence badge, or a note while the dependence on unverified rules is being checked); then the route as a numbered list (see below). The list appears as soon as the plan is computed, without a click;
- a collapsed **"Дополнительно"** (Advanced) section with the prism counts, the unverified rules and the data footer. Its header stays plain while everything is at its default. When a rule is changed or a prism count is entered, it shows a short notice, for example "изменено: 1 правило, заданы запасы 2 призм", so a setting that changes the plan is never hidden.

### The printed list

Each item of the list states, in order, the operation, the prism or the Occultist, the affixes it applies to, what counts as success and what to do otherwise. Game names stay in English; the connecting text is Russian. The list recognises these shapes:

- a removal, with its count when it is fixed ("Remove Affix + Protector's Tuning Prism: Maximum Life, Life on Kill — 2 раза");
- an Add with "any of" and its folded repair ("если выпало другое — Focused Reroll + …, пока не выпадет одно из них"), with the estimated number of tries;
- a repeat until it works, with the estimated tries;
- successive items on one "any of" group: the first says "any of", the next ones "one of the remaining ones", and a lock says "keep the one you got";
- a reroll in place, used where Remove Affix is unavailable (on a Legendary item);
- an Occultist enchant until the wanted affix is offered;
- anything else as a generic item with its condition, and a sub-list of exception cases ("если …: …") that are checked, in order, before the item's main action. A case that is not an exception is printed on the item's own line, ahead of its action, so every sub-list line is an exception case and the line count below is what the page shows.

A removal or reroll that could hit a wanted affix stops as soon as one sits on an unlocked row its prism matches. The shape does not say that, so such an item (`guarded`) also prints its full condition ("пока не выполнится: …"), and an Add whose repair stops this way is printed as a generic item, with the repair and its condition at the head of the item line ("если …: Focused Reroll + …; иначе: Add Affix + …"). So is an Add with exception cases beside its repair, because the list checks the repair before them; the exceptions' note then says they are checked when the condition at the head of the item does not hold. A removal or reroll repeated a varying number of times without an aim (clearing a class off the item, say) prints its condition too, since "until it works" alone names no result.

The affixes an item applies to are the starting item's own names for its unwanted rows. Where a roll on the way can have replaced such a row with another member of its class (a reroll that stays in the class, say), the item names the whole class, the starting names first, so the player still recognises the row.

An item that some outcomes never reach is marked "может не понадобиться". Only risky items carry a risk mark. No per-outcome percentage is shown. Below the list:

- one compact materials line (expected operations and prisms), with the per-prism detail in a collapsed block;
- the truncation line, when anything was left out (see below);
- the re-plan line: if something unexpected drops, edit the current item and the plan is recomputed.

Under "safe if you farm", a collapsed block holds the at-hand risky list and its chance, with its own truncation line when needed.

The page prints at most 40 top-level items (`MAX_LIST_ITEMS`) and at most 80 lines in all (`MAX_LIST_LINES`), where a top-level item is one line and each sub-list case one more. A longer list is cut before the first item that would break either cap, keeping whole items in order. It is never cut silently: the truncation line says how many items and lines were left out, and tells you to follow the printed part, then update the current item and plan again from there. The printed part always reaches the item your current item needs. When the items up to it do not fit whole (a single item can be longer than 80 lines), each of them keeps its first exception cases, with the case your current item needs always among them, and its own action. Their other cases are left out, so a shown item can be wrong on a later item: the truncation line then says how many conditions were left out, and tells you to do one step, then update the current item and plan again. Names are never shortened: a condition, a row or an aim lists every affix it means. When an Occultist action can take a row of several kinds, the list names them in order, and you take the first one found on the item. The rare ring with four affixes is such a list: 26 items and 196 lines, of which the page shows the first 5 items. In the 300-item exactness corpus, 6 lists exceed 80 lines and none exceeds 40 items.

Every chance and every expected count is labelled as an estimate. The styles have light and dark colour schemes (`prefers-color-scheme`) with text contrast of at least 4.5:1 (checked by `src/ui/styles.test.ts`) and visible focus outlines.

### While the plan is computed

While a plan is being computed the page says "Планирую…" (or, after the plan is shown, that the dependence on unverified rules is being checked). After 300 ms, so a fast solve flashes nothing, it adds what the solver is doing and a "Отмена" (Cancel) button:

- the stage: "Ищу безопасный маршрут" (the search through safe actions with the prisms at hand), "Просматриваю все маршруты, включая рискованные", "Оцениваю шанс рискованного маршрута", "Считаю расход рискованного маршрута" (the cost search over the routes of maximal chance), "Сравниваю варианты с недостающими призмами" and "Составляю список шагов" (the choice of the printed route, one pass per candidate route evaluated);
- in the exploring stages, the number of states examined so far ("Просмотрено состояний: N"). It has no total, because the size of the state space is not known in advance, so there is no percentage and no "N из M";
- the pass of the running iteration ("Проход N"), whenever the stage has one;
- in the success-chance stage of the main solve's search with the prisms at hand, once it is positive, a lower bound on the chance the plan will show: "Шанс без потерь: пока не меньше X %". The running value only grows towards the final chance, and it is shown rounded down (`floor((v - 1e-6) * 1000) / 10` %), so it never exceeds the chance shown at the end. Elsewhere (the search with every prism, the farming subsets, the dependence check) the running value can exceed that chance, and only the pass is shown;
- during the dependence check, which alternative of an unverified rule is being solved ("Проверяю вариант k из n"), while the plan stays on screen;
- the elapsed time in whole seconds ("Прошло N с").

The stage and the alternative sit in a polite live region, so a screen reader announces a stage change; the counters and the elapsed time sit beside it, outside the region.

"Отмена" during the main solve stops it and shows "Расчёт отменён." with a "Рассчитать снова" (run again) button, which runs the same solve from the start. "Отмена" during the dependence check keeps the plan and marks it as not checked against the unverified rules, with no dependence badge and no list of rules, and offers "Проверить снова" (check again). Any edit plans afresh.

### Interface and session

The interface is in Russian. Affix, prism, recipe and operation names are shown in English, exactly as the game client shows them. Item types are shown with a Russian label and the English name in brackets.

The session is saved in `localStorage` under a key that includes the data version. A session saved for another data version, or in an older format (such as one from before the corrected rarity rule, or from before the kept-row model, with Greater Affix and protection flags), is discarded on load. The reset button clears the item, the target and the settings. The collapsed Advanced section (Дополнительно) ends with the game build and the d4data commit the data came from.

The page makes no network requests at runtime: the game data is bundled into the JavaScript.

## Running, testing and building

Requires Node 24.2 or newer (`scripts/data/fetch.ts` uses `import.meta.main`). The pipeline scripts are `.ts` files that Node runs directly through native type stripping; developed on Node 26.

```sh
npm install
npm run dev            # Vite dev server
npm test               # all tests (Vitest, node environment), about 5 to 7 minutes; PERF=off npm test skips the timing assertions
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
- `src/solver/`: the abstract state space, exploration, the safe and risky verdicts, cost ranking, the printed list (`strategy.ts`: the list model, compiling a route into a list, choosing the printed route and the caps), progress reporting (`progress.ts`: the stages and the reporter the solver's loops feed) and the Web Worker client.
- `src/ui/`: React components, a pure reducer, view model, list view (`strategyView.ts`: a list as Russian item text) and plan flow (`planFlow.ts`: the solve, the deferred dependence check, progress, cancel and retry), the affix combobox's logic (`combobox.ts`), the Russian string table and session persistence.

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
- Rarity is what you select. No operation changes it, and the fourth affix does not make an item Legendary. Every recipe follows its quality range in the data, applied to the selected rarity: Remove Affix works on any non-Legendary item, with four affixes or fewer, and not on a Legendary one. The Cube recipe that makes an item Legendary is not modelled.
- An item holds at most four affixes, whatever its rarity. Neither list accepts a fifth.
- A reroll can return the same affix it replaced. The current affix is not excluded from the pool.

The rules layer also applies these:

- An item never holds the same affix twice.
- An Occultist "keep" locks the row: it becomes the enchanted row and keeps its affix.
- A reroll changes its row even when the same affix comes back, so a safe step never rerolls a kept row.

## Unverified assumptions

The game data does not settle these rules. Each one is a named, switchable assumption in `src/rules/assumptions.ts` and is shown in the settings panel.

- **`families`**: two affixes of the same affix family (`gbidAffixFamily`) cannot be on one item. Default: on. This is an interpretation of a data field and has not been checked in game. It changes what is possible.
- **`chaoticDestination`**: which affixes a Chaotic Reroll can produce. Default: `data`, meaning any affix legal on the item type, as the recipe data says. The alternative, `differentCategory`, allows only affixes of a different category than the replaced one. It changes what is possible.
- **`sourceRowProbability`**: how the Cube picks the source row among the matching rows. Default: `uniform`. The alternative, `worstCase`, treats any matching row as hit every time. It changes only the chance of hitting a row that the rules layer reports for a single step. The page no longer shows per-step hit chances, and route odds, loss chances and costs treat the matching rows as equally likely, so it changes nothing the page shows.
- **`weights`**: how likely each affix in a pool is to roll. Default: `nWeight`, proportional to the affix weight in the data. The alternative is `uniform`. It changes only the numbers.
- **`occultistOffer`**: how many random options one Occultist enchant shows, besides keeping the current affix. Default: 2, drawn by weight from the legal affixes. Settings 1 and 3 are also available. It changes only the expected number of enchants.

The planner also makes these assumptions. They are fixed and have no setting:

- **Magic and Rare are one class.** Both are treated as "non-Legendary", because no operation behaves differently between them.
- **Extra target rows are "don't care".** The target is met once every target affix is present. When the target has fewer than four affixes, whatever is on the remaining rows does not matter.
- **Greater Affixes are not modelled.** The planner does not track whether a row is a Greater Affix. A Greater Affix you want to keep is in both lists, so it is a kept row like any other and no safe step changes it.
- **The evade movement-speed name is inferred.** The affix `X2_Evade_MovementSpeed` has two attributes and no label of its own. Its display name, "Evade Grants +X% Movement Speed for X Seconds", comes from the combined `Evade_Movement_Speed_Combined` label. In the data file this variant is marked `nameSource: "inferred"`; every other variant is `"label"`.

One reported rule is deliberately not modelled: that Focused Reroll with the Adept's prism refuses when a main stat and a skill rank are both on the item.

Dependence on assumptions is reported in each result:

- **Possibility assumptions** (`families`, `chaoticDestination`): the solver solves again with the alternative value. If the verdict or the printed list's shape changes (per item: the actions, prisms, named affixes and aims; figures left out), the result is marked as depending on that assumption. This check runs after the plan is shown, as a separate request (`checkDependence` in `src/solver/solve.ts`). Until it completes, the verdict says that the dependence on unverified rules is being checked, in place of the badge and the list of rules. If you cancel the check, the plan stays and is marked as not checked against these rules until you check again or edit. A result carries `dependenceChecked`, so an empty `dependsOn` is never read as independence. A done verdict, and an impossible verdict on an invalid item, are settled before any assumption is read and need no check.
- **Probability assumptions** (`sourceRowProbability`, `weights`, `occultistOffer`): they never change the verdict. Every probability and expected count is labelled as an estimate.

## How prism counts are used

The solver reads prism counts only as available or not. A prism is available when its count is greater than zero or left blank.

It first solves with the available prisms. If that gives no safe route but solving with all prisms does, the verdict is "safe if you farm". The missing prisms are tried by set size: singles first, then pairs, and so on. Among the smallest sets that work, the one with the fewest expected operations (then prisms) is recommended, and the other sets of that size are listed. When no safe route exists even with every prism, the same search runs for risky routes: the sets are ranked by their best route's chance, then its expected operations, and the route of the best set is printed.

The over-consumption warning does not block anything. It appears when you have entered a count for a prism and the recommended route is estimated to use more of that prism than the count. The warning shows both numbers: the estimated expected use and the count you entered. The verdict stays safe and the route does not change.

## Solver performance

Solve times in Node, measured by the performance test (`src/solver/perf.test.ts`; to see the figures, run `npx vitest run src/solver/perf.test.ts --silent=false --reporter=verbose`). The main result is the plan the page shows first, with the dependence check off, the best of 3 solves. It is timed twice: with the choice of the printed route (the default budget of 48 candidate evaluations, as the page runs it) and without it (a budget of 1: π\* compiled into a list only). The `strategy` column is the time of that choice within the first figure. The dependence check is the deferred request the page sends after the main result (one run). The probes are the ring of case 5 and the pants of case 4 with every prism at zero, and an empty amulet with a four-affix target.

| Case | Verdict | Main result (target) | Without the choice | `strategy` | Dependence check |
|---|---|---|---|---|---|
| 1 magic boots | safe | 44 ms (1 s) | 36 ms | 4 ms | under 0.25 s, depends on `families` |
| 2 rare axe, Adept's at hand | safe | 0 ms (1 s) | 0 ms | 0 ms | under 0.25 s |
| 2 rare axe, no Adept's | safe | 0 ms (1 s) | 0 ms | 0 ms | under 0.25 s, depends on `families` |
| 2 rare axe, a row enchanted, no Adept's | safe if you farm | 1 ms (1 s) | 0 ms | 0 ms | under 0.25 s |
| 3 rare amulet | impossible | 0 ms (1 s) | 0 ms | 0 ms | under 0.25 s |
| 4 legendary pants | risky | 268 ms (1 s) | 170 ms | 138 ms | 0.4 s, depends on `families` and `chaoticDestination` |
| 5 rare ring | risky | **2,569 ms** (1 s) | 2,643 ms | 30 ms | 5.4 s, depends on `families` |
| 6 rare boots, three unwanted affixes | safe | 162 ms (1 s) | 156 ms | 6 ms | 0.4 s, depends on `families` |
| 7 two skill ranks | impossible | 0 ms (1 s) | 0 ms | 0 ms | under 0.25 s, depends on `families` |
| 8 rare ring, four affixes | risky | **2,753 ms** (1 s) | 2,525 ms | 323 ms | 5.4 s, depends on `families` and `chaoticDestination` |
| probe: 5 rare ring, no prisms | risky | 2,508 ms (4 s) | 2,345 ms | 307 ms | 6.7 s, depends on `families` and `chaoticDestination` |
| probe: 4 legendary pants, no prisms | risky | 69 ms (4 s) | 59 ms | 18 ms | under 0.25 s, depends on `families` and `chaoticDestination` |
| probe: empty amulet, four-affix target | risky | **6,411 ms** (4 s) | 6,271 ms | 195 ms | 12.5 s, depends on `families` and `chaoticDestination` |

The table is one run on the development machine, kept awake for the run (`caffeinate -dimsu` on macOS: a sleeping machine freezes the run and produces stray gaps of tens of seconds). The choice of the printed route costs at most about 0.3 s on any entry. Cases 4, 5 and 8 and all three probes have no safe route and take the risky path: the graph with every action and the success-probability iteration over it (`planRisky`), which dominates their time. Three figures miss their targets, all on that path and all without the choice too: case 5's ring and case 8's ring (`planRisky` about 2.1 and 2.0 s) and the empty-amulet probe (`planRisky` about 5.0 s). They are listed with the reason in `KNOWN_OVER_TARGET` in the performance test, logged and not asserted; no result was approximated to make them faster. The page shows the main result first and runs the solve in the worker, so the page stays responsive, but the plan for these inputs takes that long to appear. The dependence check takes about 1.5 to 2 times the main result, because it solves once per possibility assumption with the other value, the choice of the printed route included.

The performance test fails when a main result exceeds its target by more than 50% (1 s for each regression case, 4 s for each probe), or when the largest wall-clock gap between two raw progress reports of the slowest main results (case 5's ring, case 8's ring and the empty-amulet probe) reaches 1 s; it also checks that the `strategy` stage reported on each of them. Main results are timed as the page runs them, reporting progress through the worker's throttle to a sink that drops it. The choice of the printed route has its own rule: an entry that meets its target without the choice must meet it with the choice too. If the choice pushes such an entry over, `STRATEGY_SEARCH_BUDGET` is lowered by evaluation count (48, 32, 24, 16, 8) until it does; such an entry is never added to `KNOWN_OVER_TARGET`, and the test refuses a known miss whose figure without the choice is within its limit. So far the budget has stayed at 48. The test runs after every other test file, because with the other workers busy its figures more than double. `npm run test:coverage` sets `PERF=off`, which keeps the logging and skips the assertions, because coverage instrumentation distorts the timings. On a slow or loaded machine, `PERF=off npm test` does the same for the plain test run.

The solver's results are pinned by an exactness fixture. Every result of the list model's solver (`staged-list`) on the regression cases and probes (with the dependence check, through `solve` and through the page's split worker path) and on 300 seeded random items (200 general, 100 with kept rows) was recorded once in `src/solver/fixtures/exactness.json`, after the model's last solver change, on top of commit `3596726` (`RECORD_EXACTNESS_FIXTURE=1`, never re-recorded from a later solver). Its 313 entries are 186 safe, 34 safe if you farm, 44 risky and 49 impossible (the generators skip seeds that are already done or exceed the state cap). `src/solver/exactness.test.ts`, `exactness.named.test.ts` and `exactness.split.test.ts` check that the current solver prints the same list (per item: the actions, the affixes it applies to, the aims, the kinds of its `done` condition and the risk mark with its loss chance), with the same omission counts, verdict, reasons, success chance, expected operations and prisms, prisms to farm, at-hand alternative's chance and dependence. A speed-up must keep them green. The kept-row model's fixture (commit `244c4a8`) was retired when the corrected rarity rule changed results on purpose, as the v1 fixture (commit `95b18af`) was before it. The earlier speed-ups (graphs explored through safe actions first and reused across the solve's phases, integer state keys, per-state action caches, worklist fixpoints, and value iteration that skips actions whose lower bound shows they cannot win) were checked the same way against the v1 solver; the fixpoint and value iteration are still compared bit for bit with v1's in `src/solver/testReference.ts`.

### In the browser

The page logs every solver request to the console (`console.info`): its kind (`solve` or `dependence`), the verdict, the outcome, the time on the page and the compute time in the worker, for example `solver solve (safe): ok; 812 ms on the page, 790 ms in the worker`.

Figures in Chrome, measured on `npm run build && npm run preview` in a normal session with no automation extension and the tab in the foreground, read from those log lines:

| Case | First plan | Dependence check |
|---|---|---|
| 4 legendary pants | _to be measured_ | _to be measured_ |
| 5 rare ring | _to be measured_ | _to be measured_ |
| 8 rare ring, four affixes | _to be measured_ | _to be measured_ |
| probe: 5 rare ring, no prisms | _to be measured_ | _to be measured_ |
| probe: 4 legendary pants, no prisms | _to be measured_ | _to be measured_ |
| probe: empty amulet, four-affix target | _to be measured_ | _to be measured_ |

Earlier plans took about five times as long in the browser as in Node. The project-side causes found and fixed:

- The solver client replaced the worker on every cancel, even of a request the worker had not started yet. Every edit while a plan was pending, and React StrictMode's double effect in `npm run dev`, made the next plan run on a new, cold worker. A cold first solve takes about 35% longer than a warm one (measured before the kept-row model, when case 5 was safe: 852 to 877 ms against 621 to 643 ms for case 5 with the built bundle in Node). Now the worker holds one request at a time and the others wait in the client. Cancelling a request that was not posted keeps the loaded worker warm; only cancelling the running request replaces it, because a synchronous solve cannot be interrupted.
- The dependence check ran inside every solve and tripled its time. It now runs after the main result is shown.

These were checked and are not causes:

- One solve starts per input in a production build.
- The built worker chunk is minified, keeps ES2020 syntax and holds one copy of the game data; `scripts/check-dist.ts` now checks this on every build. The built worker is not slower than the source in Node.
- Measured before the kept-row model: the posted result is small for the regression cases (95 KB of JSON for case 5, cloned in 0.26 ms). The largest, the ring probe with no prisms, is 4.5 MB and clones in about 11 ms, against a 3 s solve.

Nothing else on the project side explains a fivefold gap. The rest is expected to come from the browser: an automation extension or DevTools attached to the tab, a background tab, or a dev build. The Chrome measurement above is meant to confirm it.

### The worker

Several cases take far longer than the 100 ms a main-thread call can run without freezing the page. The page therefore plans through `createSolverClient` (`src/solver/client.ts`), which runs the solve and the dependence check in a module Web Worker (`src/solver/solve.worker.ts`). Where no Worker is available (Node, tests), or if the worker fails to load, the same async interface runs them on the calling thread. When an input changes, the requests for the old input are cancelled, so plans never queue up. A worker that fails after it loaded (out of memory, say) rejects the request it was running and is replaced; waiting requests go to the new worker, and nothing moves to the page's thread. Exploration stops at 100,000 abstract states and reports an error instead of hanging. When a dependence solve hits that limit but the main solve did not, the result is kept and marked as depending on that assumption.

While it runs a request, the worker posts its progress as plain `{ id, progress }` messages (`ProgressMessage` in `src/solver/protocol.ts`): the stage, the states examined, the pass, the lower-bound chance where it applies and the dependence alternative. The solver reports through an optional sink that only exists on the worker side, so a solve without one does exactly the same work. The first report of a request is posted at once, so the page has a stage name from the start; the rest are throttled to at most one every 100 ms (10 per second), and reports in between are dropped, not queued, since each is a full snapshot. The client passes a progress message on only while its request is the one the current worker is running; progress for a queued, settled or cancelled request, or from a replaced worker, is dropped. On the calling-thread fallback nothing is reported. Cancelling the running request replaces the worker, which stops the solve at once.

## Licence and credits

The code is released under the MIT licence (see `LICENSE`).

The game data in `src/data/generated/barbarian.json` is third-party data. It was extracted from Diablo IV game files by the [DiabloTools/d4data](https://github.com/DiabloTools/d4data) project, and this repository only derives a subset of it. The MIT licence covers this project's code, not the game data. Diablo IV and its game content are the property of Blizzard Entertainment. This project is not affiliated with or endorsed by Blizzard Entertainment.
