# d4.10iz10.com: Diablo IV Cube Planner (Barbarian v1)

A static, client-side site that finds the safest route from a Barbarian item you have to the item you want, using the Horadric Cube and the Occultist.

You describe the item in two lists. The left list holds the affixes the item has now (up to four, one of them possibly enchanted at the Occultist). The right list holds the affixes you want. You can also tell the site which prisms you have, and you select the item's rarity. The site then prints the whole route, from the item you have to the target, as a short straight recipe: a numbered list of steps you do top to bottom, written the way a knowledgeable friend would write it. Each step is finished before the next one starts, and the only condition a step carries is about its own result ("если выпало другое"). Each step gives the operation, the prism (or the Occultist), the affixes it applies to, what it needs and what to do when something else drops. Repeats are folded into an average, "any of" is stated, and risky steps are marked. You follow the recipe in game without reporting anything back. When something unexpected drops, you edit the current item and the plan is recomputed from it.

### Kept and expendable rows

- A row is **kept** when its affix is in both lists: the item has it and you want it. Both lists mark it with a lock.
- Every other row is **expendable**: the route may remove it or reroll it.
- A wanted affix the route obtains along the way **becomes kept** from then on. The route never changes it again, in any state it can reach.

The target is met once every wanted affix is on the item. When you want fewer than four affixes, whatever is on the remaining rows does not matter.

### Safe and risky

The site looks for a route that is safe by what is possible, not by what is likely. A step is safe when no outcome of it can change a kept row: no kept row is among the rows the Cube may pick, and an Occultist enchant of a kept row only keeps its affix. A route is safe when every step it can take is safe and the target stays reachable whatever the Cube rolls. Every result carries one verdict:

- **Safe**: a safe recipe exists with the prisms at hand.
- **Safe if you farm**: a safe recipe exists, but it needs prisms you do not have. The verdict names the smallest set of missing prisms (and the other sets of that size that also work) and prints the safe recipe with them. The best risky recipe with the prisms at hand, if there is one, is printed as a second list in a collapsed block, with its chance.
- **Risky**: no safe recipe exists. The printed recipe has the highest estimated chance of reaching the target without losing a kept row, then the fewest expected operations. Only the steps that can change a kept row carry a risk mark, which names the kept affixes the step can hit and the estimated chance that the recipe loses one in that step; these chances add up to the chance of loss. When even a risky recipe needs prisms you lack, the risky verdict names the prisms to farm.
- **Impossible**: the target cannot be reached from this item, with the reasons. For example, an affix is not legal on the item type, two wanted affixes are of one family, or there are too many affixes.
- **Done**: the item already meets the target.

The verdict describes the printed recipe. Where the best unrestricted route is clearly better (safe where the recipe is not, or more than a point likelier), the verdict block says so in one line, and in the rare case where no recipe exists at all, the verdict is the unrestricted route's (see below).

### How the route is chosen

The planner prints a recipe from a defined class of short straight recipes, found by an exact search, and keeps the unrestricted solver as the reference.

**The unrestricted route.** With a safe route: the fewest expected crafting operations (each Cube craft or Occultist enchant counts as one), then the fewest expected prisms. Remaining ties prefer removals, then additions, focused rerolls, chaotic rerolls and the Occultist. An item with no kept row is first stripped with Remove Affix without a prism. With no safe route: the highest estimated chance of reaching the target without losing a kept row, then the fewest expected operations. This route is called π\* below. It can branch on every roll, so it is not printed. It decides "impossible", supplies the bounds the recipe search prunes with, and is named in one line when it is clearly better than the recipe.

**The recipe class.** A recipe is a list of steps done top to bottom. A step whose aim already holds when you reach it does nothing, and once the item holds the target the recipe is over. The steps come from the operation semantics and the prism filters in the game data:

- **remove**: Remove Affix + prism, repeated while one of the named unwanted affixes is on an unlocked row;
- **change**: a reroll + prism on the named unwanted affixes; then, while the item holds fewer than n of the wanted affixes, its repair (a reroll) or the same craft again;
- **add**: Add Affix + prism; while the item holds fewer than n of the wanted affixes, its repair: a reroll repeated, or a removal once and then the Add again;
- **lock**: the Occultist keeps the wanted affix just obtained;
- **enchant**: the Occultist enchants one row until a wanted affix is offered, and you take it.

An aim names every missing wanted affix the craft can produce at that point ("any of"), or a single one of them. A recipe is admissible when the action it prescribes is legal on every item it can reach, a lock or enchant always finds exactly one row to act on, every step ends with probability 1, and every end that is not a loss is the target. Only admissible recipes are printed.

The full class could not be searched in time: on the rare ring with four affixes (regression case 8), one step alone took 3.4 s, and even with only the first narrowing below, a search of 8 steps took 45 s and grew about fourfold per step. The search therefore covers the class in a canonical form (the header of `src/solver/recipeSearch.ts`):

1. Where the rarity allows a usable Remove Affix, a Cube reroll and the removal of a remove-then-add repair act only where their prism matches at most one unwanted row: they change "the one leftover row", never draw among several unwanted rows. On a Legendary item every reroll is in the class.
2. Removals come first, in the data's order of the removal recipes, each at most once. An enchant may come anywhere. Each aim is produced by at most one step, and a lock comes directly after the add or change whose aim holds the affix it locks.
3. A repair uses its step's own prism.

The narrowing has a cost where the wider class could be measured: on case 8, the class with only the first narrowing has a recipe of 8 steps at 34.3 %, against 22.2 % for the printed one. The measurements are in the plan `20261201-print-short-straight-recipe.md` (in `docs/plans/` or, once done, `docs/plans/completed/`).

**The ranking.**

1. If a safe recipe exists, the printed recipe is safe: the fewest expected operations, then the fewest expected prisms, then the fewest steps.
2. Otherwise: the highest estimated success chance (within the solver's tolerance, 1e-9), then the fewest expected operations, then the fewest steps.

Remaining ties break on a fixed canonical order of the steps. There is no cost margin. The searches run in this order: a safe recipe with the prisms at hand (where π\* is safe with them); a safe recipe with the smallest sets of missing prisms (only where π\* is safe with the set; the cheapest set is recommended); the risky recipe with the prisms at hand; the risky recipe with the sets of missing prisms, ranked by chance, then operations.

**The search** (`src/solver/recipeSearch.ts`) is exact over the class: a depth-first branch-and-bound over beliefs (the distributions over the items a recipe can be at when a step starts), memoised, and pruned only by admissible bounds from π\* (its maximal chance, its minimal safe operations). The same belief reached by different step orders differs by a few rounding errors; the memo reuses a searched belief's best rest on such a near belief only within a margin the search measured there (the distance at which none of its comparisons could turn), so the result is, bit for bit, the one a memo reused only on identical beliefs gives, at a quarter of its time on the slowest entries. A rule or bound that could change the result is not used. A recipe has at most 20 steps (`RECIPE_MAX_STEPS`). A deterministic cap of 1,000,000 expanded beliefs (`RECIPE_NODE_CAP`) is a safety net, not a cut: reaching it is an error, and no regression case, probe or corpus input reaches it. The tests compare the search with an exhaustive enumerator on small inputs (`src/solver/testRecipeReference.ts`) and with the search with its bounds off on the cases, the probes and a corpus sample.

**The reference line.** The printed recipe is compared with π\* over the same prisms. When π\* is safe and the recipe is not (or the recipe needs farming and π\* is safe with the prisms at hand), or when π\*'s chance beats the recipe's by more than one point (`REFERENCE_MARGIN` in `src/solver/solve.ts`), the verdict block adds one line: "Есть маршрут надёжнее: …", with π\*'s chance, and that it cannot be written as a short recipe, so it is not shown. Beside a farmed safe recipe the line says instead that a safe route exists with the prisms at hand (it needs no farming; it is not more reliable). The verdict lines of a printed risky or farmed recipe speak of the recipe ("Безопасного короткого рецепта нет…", "Безопасный рецепт есть, но…"), so they never contradict the reference line. On the 81 measured inputs (the regression cases and probes and 70 seeded random items; `src/solver/recipe.bounds.test.ts` logs the figures) it appears on 40: on 2 of the 39 safe recipes, both farmed with a safe route at hand, and on 38 of the 42 risky ones.

**No recipe.** When π\* has a route but the class has none, the page prints no list. The verdict, the chance and the prisms to farm are π\*'s (safe if you farm, with the smallest set, when π\* is safe only with missing prisms; risky with the likeliest smallest set when its route needs them), one plain line says that no short recipe was found for this item, and no separate reference line is shown, since π\* is the verdict itself. This is a gap of the class, not a verdict of its own; no regression case, probe or corpus input is in this state.

Every figure on the page describes the printed recipe, not π\*: the success chance, the expected operations and prisms, the prism shortfalls and the cost warning's estimate come from the recipe's own exact evaluation, and each step's reach chance, expected operations and loss chance come from its expected visits. The steps' loss chances add up to the chance of loss.

The gap to π\* with the recipe's own prisms, on the same 81 inputs:

- Safe recipes: median 2.3 % more operations than the cheapest safe route (the search's bound, without π\*'s forced strip), p90 57 %, at most 571 % (40.3 against 6.0 operations). Seven are cheaper than π\*'s own safe plan, because that plan strips the item first.
- Risky recipes where π\* is risky too (40 inputs): median 21.7 points of chance below it, p90 63.6, at most 75.3; 4 are within a point. Two recipes are risky where π\* is safe with the same prisms.
- The regression cases: the Legendary pants (case 4) 14.5 % against 87.1 %, the ring of case 5 34.3 % against 82.4 %, the ring with four affixes (case 8) 22.2 % against 82.4 %.

Recipes stay short: 1 to 9 steps on these inputs (median 2), at most 7 on a regression case or probe, and 5 on the ring with four affixes.

When an Add or the Occultist may land on any of several interchangeable affixes the recipe does not care about, the step says "any of" and names them, and the expected number of operations counts any of them as a success. An Occultist enchant is planned as one step repeated until the wanted affix is offered, so its expected number of enchants is 1/p, where p is the chance that one enchant offers it; the step says to enchant until it is offered.

### Expensive safe routes

When the recommended safe route is estimated to take more than `EXPENSIVE_ROUTE_OPERATIONS` (1,000) crafting operations (`src/solver/solve.ts`), the verdict stays safe and a warning shows the estimate. The warning also lists up to three prisms you have at zero whose availability alone would make the safe route cheaper, best first, each with its own estimate, or says that no single missing prism helps. A prism's estimate is the best safe recipe with it, the one the page would print, compared with the printed recipe. When the graph with every prism exceeds the state cap, the prisms are not evaluated, and the warning says so instead of claiming that none helps.

The warning rarely fires. Under the kept-row model no regression case or probe comes near the threshold: the route it was set for, Legendary pants with every prism at zero (about 2,850 operations), has no safe route any more and is risky. Under the recipe model the largest safe recipe in the exactness corpus (300 seeded random inputs) is about 173 operations (general slot 140). The tests exercise the warning through a lowered threshold (the `expensiveRouteOperations` solve option, which the page never sets).

### The page

The page reads top to bottom:

- a header with the title and the reset button;
- one line with the item type and the rarity;
- two columns: the current affixes on the left and the wanted affixes on the right (one column below about 640 px). Each affix is one compact row with a remove button; a kept affix carries a lock mark and its own colour in both lists. A current row also has a small toggle for "enchanted at the Occultist" (at most one row). Each list adds affixes through one autocomplete field (a WAI-ARIA combobox) that offers only the affixes legal on the item type and not yet in the list, with the typed parts marked in each name. Typing or focusing opens the list; ArrowDown and ArrowUp move through it (wrapping around); Enter adds the highlighted affix, or the only match when exactly one fits; a click or tap on an option adds it; Escape closes the list and keeps the text; Tab closes it without adding. Free text is never added. An affix is never changed in place, it is removed and another added;
- the plan: one verdict line, followed by what belongs to the verdict (the reasons, the success chance of a risky route, the prisms to farm, the shortfall and cost warnings, the dependence badge, or a note while the dependence on unverified rules is being checked); the reference line when the unrestricted route is clearly better, or the no-recipe line; then the recipe as a numbered list (see below). The list appears as soon as the plan is computed, without a click;
- a collapsed **"Дополнительно"** (Advanced) section with the prism counts, the unverified rules and the data footer. Its header stays plain while everything is at its default. When a rule is changed or a prism count is entered, it shows a short notice, for example "изменено: 1 правило, заданы запасы 2 призм", so a setting that changes the plan is never hidden.

### The printed recipe

The plan is one flat numbered list, one short line per step, with no nested list. Each line states the operation and the prism, or the Occultist, then the affixes the step acts on and when it is done. Game names stay in English; the connecting text is Russian. The step wordings:

- a removal, with its count when it is fixed ("Remove Affix + Protector's Tuning Prism: «Life on Kill», «Fire Resistance» — 2 раза"), or "повторять, пока все они не уйдут";
- a change, repeated until a wanted affix drops ("повторять, пока не выпадет …"), or, when it has its own repair, its aim once ("нужно …") and then the repair;
- an Add with its aim and its repair: "нужно «Cooldown Reduction»; если выпало другое — Focused Reroll + Pragmatic Tuning Prism, повторять, пока не выпадет нужное", or, for a removal repair, "…, затем снова Add Affix + …; повторять, пока не выпадет нужное";
- an aim of several affixes at once, since the item already holds some of them: "на предмете нужно 2 из …" or "повторять, пока на предмете не будет 2 из …";
- an Occultist enchant: "зачаровывать «Maximum Life», пока не предложат «Critical Strike Damage Multiplier»";
- an Occultist lock: "закрепить …", or "закрепить полученное свойство" after an "any of" step.

A step repeated a varying number of times ends with its average number of tries ("— в среднем 4,5"); a fixed count above one is "— 2 раза".

The affixes a step acts on are the starting item's own names. An unwanted affix a roll left along the way is "выпавшее свойство". A step that acts on one unwanted row, where earlier rolls decide which one it is, says "лишнее свойство", and the row locked at the Occultist is "закреплённое свойство". Names are never shortened: an aim lists every affix it means.

Only a step whose own crafts can change a kept affix carries a risk mark, inside its list item: the kept affixes it can hit and the estimated chance of losing one in that step. No per-outcome percentage is shown. Below the list:

- one compact materials line (expected operations and prisms), with the per-prism detail in a collapsed block;
- the truncation line, when steps were left out (see below);
- the order and re-plan line: the steps run in order, a step whose aim is already on the item when you reach it is skipped, and if something unexpected drops, edit the current item and the plan is recomputed.

Under "safe if you farm", a collapsed block holds the at-hand risky recipe and its chance. The verdict block holds the reference line, when π\* is clearly better, and the no-recipe line.

The page prints at most 20 steps (`MAX_RECIPE_STEPS` in `src/solver/recipe.ts`), the same limit the search has, so a recipe is never cut in practice. If one were, the truncation line would say how many steps were left out and tell you to do the shown steps, then update the current item and plan again. On the regression cases and probes a recipe has 1 to 7 steps, in the exactness corpus at most 9.

The rare ring with four affixes (regression case 8), every prism at hand, prints:

1. Оккультист: зачаровывать «Maximum Life», пока не предложат «Critical Strike Damage Multiplier» — в среднем 8,1
2. Remove Affix + Protector's Tuning Prism: «Life on Kill», «Fire Resistance» — 2 раза
3. Focused Reroll + Aggressive Tuning Prism: «Strength», выпавшее свойство — повторять, пока на предмете не будет 2 из «Critical Strike Chance», «Critical Strike Damage Multiplier», «Vulnerable Damage Multiplier» — в среднем 4,5
4. Add Affix + Aggressive Tuning Prism: на предмете нужно 3 из «Critical Strike Chance», «Critical Strike Damage Multiplier», «Vulnerable Damage Multiplier»; если выпало другое — Focused Reroll + Aggressive Tuning Prism, повторять, пока не выпадет нужное — в среднем 2,6 (risk mark: «Critical Strike Chance», «Vulnerable Damage Multiplier», ≈ 77,8 %)
5. Add Affix + Pragmatic Tuning Prism: нужно «Cooldown Reduction»; если выпало другое — Focused Reroll + Pragmatic Tuning Prism, повторять, пока не выпадет нужное — в среднем 3

Its chance is about 22.2 %, with the reference line at 82.4 %.

The list's lines carry no "(оценка)": the verdict block's note says that every chance and expected count is an estimate, and every other percentage on the page keeps the label. The styles have light and dark colour schemes (`prefers-color-scheme`) with text contrast of at least 4.5:1 (checked by `src/ui/styles.test.ts`) and visible focus outlines.

### While the plan is computed

While a plan is being computed the page says "Планирую…" (or, after the plan is shown, that the dependence on unverified rules is being checked). After 300 ms, so a fast solve flashes nothing, it adds what the solver is doing and a "Отмена" (Cancel) button:

- the stage: "Ищу безопасный маршрут" (the search through safe actions with the prisms at hand), "Просматриваю все маршруты, включая рискованные", "Оцениваю шанс рискованного маршрута", "Считаю расход рискованного маршрута" (the cost search over the routes of maximal chance), "Сравниваю варианты с недостающими призмами" and "Составляю список шагов" (the recipe search, one pass per 256 beliefs expanded);
- in the exploring stages, the number of states examined so far ("Просмотрено состояний: N"). It has no total, because the size of the state space is not known in advance, so there is no percentage and no "N из M";
- the pass of the running iteration ("Проход N"), whenever the stage has one;
- no running chance: the success-chance iteration's running value bounds π\*'s chance, not the printed recipe's, so it is no lower bound on the chance the plan will show, and only the pass is shown;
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
npm test               # all tests (Vitest, node environment), about 7 to 8 minutes; PERF=off npm test skips the timing assertions and scales the long tests' timeouts
npm run test:coverage  # tests with coverage, about 25 minutes; 80% threshold on src/rules, src/solver, scripts/data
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
- `src/solver/`: the abstract state space, exploration, the safe and risky verdicts, cost ranking, the printed recipe (`recipe.ts`: the recipe model, its semantics, admissibility, exact evaluation and the step cap; `recipeSearch.ts`: the exact search over the canonical class), progress reporting (`progress.ts`: the stages and the reporter the solver's loops feed) and the Web Worker client.
- `src/ui/`: React components, a pure reducer, view model, recipe view (`recipeView.ts`: a recipe as one Russian line per step, laid out by the hook-free `RecipeList`) and plan flow (`planFlow.ts`: the solve, the deferred dependence check, progress, cancel and retry), the affix combobox's logic (`combobox.ts`), the Russian string table and session persistence.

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

- **Possibility assumptions** (`families`, `chaoticDestination`): the solver solves again with the alternative value. If the verdict or the printed recipe's shape changes (`recipeShape`, per step: the kind, the craft and prism or the Occultist, the named affixes, the aim and the repair; figures left out), the result is marked as depending on that assumption. This check runs after the plan is shown, as a separate request (`checkDependence` in `src/solver/solve.ts`). Until it completes, the verdict says that the dependence on unverified rules is being checked, in place of the badge and the list of rules. If you cancel the check, the plan stays and is marked as not checked against these rules until you check again or edit. A result carries `dependenceChecked`, so an empty `dependsOn` is never read as independence. A done verdict, and an impossible verdict on an invalid item, are settled before any assumption is read and need no check.
- **Probability assumptions** (`sourceRowProbability`, `weights`, `occultistOffer`): they never change the verdict. Every probability and expected count is labelled as an estimate.

## How prism counts are used

The solver reads prism counts only as available or not. A prism is available when its count is greater than zero or left blank.

It first searches a safe recipe with the available prisms. If there is none, but one exists with more prisms, the verdict is "safe if you farm". The missing prisms are tried by set size: singles first, then pairs, and so on; a set is searched only where the unrestricted safe route exists with it. Among the smallest sets that give a safe recipe, the one with the fewest expected operations (then prisms) is recommended, and the other sets of that size are listed. When no set gives a safe recipe, the risky recipe with the available prisms is printed. Only when there is none does the same search run for risky recipes that need missing prisms: the sets are ranked by their recipe's chance, then its expected operations, and the recipe of the best set is printed.

The over-consumption warning does not block anything. It appears when you have entered a count for a prism and the printed recipe is estimated to use more of that prism than the count. The warning shows both numbers: the estimated expected use and the count you entered. The verdict stays safe and the recipe does not change.

## Solver performance

Solve times in Node, measured by the performance test (`src/solver/perf.test.ts`; to see the figures, run `npx vitest run src/solver/perf.test.ts --silent=false --reporter=verbose`). The main result is the plan the page shows first, with the dependence check off, the best of 3 solves, the recipe search included. "Without the search" is the same solve less its `recipe` phase: the reference solve (exploration, π\*'s safe and risky plans). The `recipe` column is the search's own time. The dependence check is the deferred request the page sends after the main result (one run). The probes are the ring of case 5 and the pants of case 4 with every prism at zero, and an empty amulet with a four-affix target.

| Case | Verdict | Main result (target) | Without the search | `recipe` | Dependence check |
|---|---|---|---|---|---|
| 1 magic boots | safe | 58 ms (1 s) | 50 ms | 7 ms | 0.1 s |
| 2 rare axe, Adept's at hand | safe | 1 ms (1 s) | 0 ms | 0 ms | under 0.25 s |
| 2 rare axe, no Adept's | safe if you farm | 1 ms (1 s) | 1 ms | 0 ms | under 0.25 s |
| 2 rare axe, a row enchanted, no Adept's | safe if you farm | 1 ms (1 s) | 0 ms | 0 ms | under 0.25 s |
| 3 rare amulet | impossible | 0 ms (1 s) | 0 ms | 0 ms | under 0.25 s |
| 4 legendary pants | risky | 346 ms (1 s) | 134 ms | 212 ms | 0.8 s, depends on `chaoticDestination` |
| 5 rare ring | risky | **3,847 ms** (1 s) | 2,609 ms | 1,238 ms | 14.7 s |
| 6 rare boots, three unwanted affixes | safe | 211 ms (1 s) | 184 ms | 27 ms | 0.6 s |
| 7 two skill ranks | impossible | 0 ms (1 s) | 0 ms | 0 ms | under 0.25 s, depends on `families` |
| 8 rare ring, four affixes | risky | **3,924 ms** (1 s) | 2,498 ms | 1,426 ms | 14.6 s, depends on `families` |
| probe: 5 rare ring, no prisms | risky | 2,005 ms (4 s) | 1,969 ms | 36 ms | 5.6 s, depends on `families` and `chaoticDestination` |
| probe: 4 legendary pants, no prisms | risky | 101 ms (4 s) | 52 ms | 49 ms | 0.5 s |
| probe: empty amulet, four-affix target | risky | **7,651 ms** (4 s) | 6,341 ms | 1,310 ms | 20.8 s |

The table is one run on the development machine, kept awake for the run (`caffeinate -dimsu` on macOS: a sleeping machine freezes the run and produces stray gaps of tens of seconds). Cases 4, 5 and 8 and all three probes have no safe recipe and take the risky path: the graph with every action and the success-probability iteration over it (`planRisky`), which dominates the reference solve, then the risky recipe search. Three figures miss their targets, all on that path and all without the search too: case 5's ring and case 8's ring (`planRisky` about 2.1 and 2.0 s) and the empty-amulet probe (`planRisky` about 5.1 s). The recipe search adds about 1.2 to 1.4 s to each. They are listed with the reason in `KNOWN_OVER_TARGET` in the performance test, logged and not asserted; no result was approximated to make them faster. The page shows the main result first and runs the solve in the worker, so the page stays responsive, but the plan for these inputs takes that long to appear. The dependence check takes about 2.5 to 4 times the main result on these entries, because it solves once per possibility assumption with the other value, the recipe search included.

The performance test fails when a main result exceeds its target by more than 50% (1 s for each regression case, 4 s for each probe), or when the largest wall-clock gap between two raw progress reports of the slowest main results (case 5's ring, case 8's ring and the empty-amulet probe) reaches 1 s (105, 110 and 415 ms in the run above); it also checks that the `recipe` stage reported on each of them. Main results are timed as the page runs them, reporting progress through the worker's throttle to a sink that drops it. The recipe search has its own rule: an entry whose reference solve meets its target must meet it with the search too. A miss the search causes is fixed by optimising the search (candidate order, memo, bounds), never by approximation, and such an entry is never added to `KNOWN_OVER_TARGET`; the test fails a known miss whose figure without the search is within its limit. The test runs after every other test file, because with the other workers busy its figures more than double. `npm run test:coverage` sets `PERF=off`, which keeps the logging and skips the assertions, because coverage instrumentation distorts the timings. On a slow or loaded machine, `PERF=off npm test` does the same for the plain test run.

The solver's results are pinned by an exactness fixture. Every result of the recipe model's solver (`solver: recipe`) on the regression cases and probes (with the dependence check, through `solve` and through the page's split worker path) and on 300 seeded random items (200 general, 100 with kept rows) was recorded once in `src/solver/fixtures/exactness.json`, from the final recipe solver, on top of commit `937064f` (`RECORD_EXACTNESS_FIXTURE=1`, never re-recorded from a later solver). The first recording, on top of commit `f0e5cec`, was retired when the locked-row naming fix changed, on purpose, the affixes four entries' steps name (general 066, 090, 155 and 161; no figure, verdict or dependence changed). Its 313 entries are 164 safe, 37 safe if you farm, 63 risky and 49 impossible (the generators skip seeds that are already done or exceed the state cap); none is in the no-recipe state, and the longest recipe has 9 steps. `src/solver/exactness.test.ts`, `exactness.named.test.ts` and `exactness.split.test.ts` check that the current solver prints the same recipe (per step: the kind, the craft, the affixes it applies to, the aim, the repair, the count and the risk mark with its loss chance), with the same omitted steps, verdict, reasons, success chance, expected operations and prisms, prisms to farm, at-hand alternative's chance, reference, no-recipe flag and dependence. A speed-up must keep them green. The decision-list model's fixture (`staged-list`, commit `3596726`) was retired when the recipe replaced the printed decision list on purpose, as the kept-row model's fixture (commit `244c4a8`) and the v1 fixture (commit `95b18af`) were before it. The earlier speed-ups (graphs explored through safe actions first and reused across the solve's phases, integer state keys, per-state action caches, worklist fixpoints, and value iteration that skips actions whose lower bound shows they cannot win) were checked the same way against the v1 solver; the fixpoint and value iteration are still compared bit for bit with v1's in `src/solver/testReference.ts`.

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

While it runs a request, the worker posts its progress as plain `{ id, progress }` messages (`ProgressMessage` in `src/solver/protocol.ts`): the stage, the states examined, the pass and the dependence alternative. The solver reports through an optional sink that only exists on the worker side, so a solve without one does exactly the same work. The first report of a request is posted at once, so the page has a stage name from the start; the rest are throttled to at most one every 100 ms (10 per second), and reports in between are dropped, not queued, since each is a full snapshot. The client passes a progress message on only while its request is the one the current worker is running; progress for a queued, settled or cancelled request, or from a replaced worker, is dropped. On the calling-thread fallback nothing is reported. Cancelling the running request replaces the worker, which stops the solve at once.

## Licence and credits

The code is released under the MIT licence (see `LICENSE`).

The game data in `src/data/generated/barbarian.json` is third-party data. It was extracted from Diablo IV game files by the [DiabloTools/d4data](https://github.com/DiabloTools/d4data) project, and this repository only derives a subset of it. The MIT licence covers this project's code, not the game data. Diablo IV and its game content are the property of Blizzard Entertainment. This project is not affiliated with or endorsed by Blizzard Entertainment.
