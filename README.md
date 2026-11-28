# d4.10iz10.com: Diablo IV Cube Planner (Barbarian v1)

A static, client-side site that finds the safest route from a Barbarian item you have to the item you want, using the Horadric Cube and the Occultist.

You describe the current item: its type, rarity, up to four affixes, which of them are Greater Affixes (GA), which row is enchanted at the Occultist and which rows you want to protect. Then you describe the target: a set of affixes, each of which may be required to be a GA. You can also tell the site which prisms you have. The site recommends one next action. You do it in game and report what happened, and the site plans again from the new item.

The site looks for a route that is safe by what is possible, not by what is likely. A route is safe when no outcome of any step can destroy a row you need, and the target stays reachable whatever the Cube rolls. Every result carries one verdict:

- **Safe**: a route exists that never puts a needed row at risk.
- **Safe if you farm**: a safe route exists, but it needs prisms you do not have. The verdict names the smallest set of missing prisms and lists the risky alternatives with the prisms at hand.
- **Risky**: no safe route exists. The routes are ranked by the estimated chance of losing a needed row, then routes whose first step cannot hit a ready row come first, then by cost. When even a risky route needs prisms you lack, the risky verdict names the prisms to farm.
- **Impossible**: the target cannot be reached from this item, with the reasons. For example, an affix is not legal on the item type, a required GA is not already on the item, or there are too many affixes.
- **Done**: the item already meets the target.

### Protected and ready rows

- A row is **protected** when it is a GA row of a target affix (a GA cannot be recreated) or when you mark it by hand. A safe route never changes a protected row.
- A row is **ready** when it is not protected and already meets its target entry. A safe route avoids steps that can hit a ready row when it can. When it cannot, the step carries a warning with the estimated chance of hitting the row. A protected row is reported as protected only, never also as ready.

### How the route is chosen

Among safe routes, the planner first avoids steps that can hit a ready row. It then minimises the expected number of crafting operations (each Cube craft or Occultist enchant counts as one), then the expected number of prisms used. Remaining ties prefer removals, then additions, rerolls and the Occultist. An item with nothing to keep (no protected and no ready row) is first stripped with Remove Affix without a prism.

When the Occultist step may land on any of several interchangeable affixes the route does not care about, the next action says "any of" and lists them. The outcome picker offers each of them, and the expected number of enchants counts an offer of any of them.

### Interface and session

The interface is in Russian. Affix, prism, recipe and operation names are shown in English, exactly as the game client shows them. Item types are shown with a Russian label and the English name in brackets.

The session is saved in `localStorage` under a key that includes the data version. A session saved for another data version is discarded on load. The reset button clears the item, the target and the settings. The footer shows the game build and the d4data commit the data came from.

The page makes no network requests at runtime: the game data is bundled into the JavaScript.

## Running, testing and building

Requires Node 24.2 or newer (`scripts/data/fetch.ts` uses `import.meta.main`). The pipeline scripts are `.ts` files that Node runs directly through native type stripping; developed on Node 26.

```sh
npm install
npm run dev            # Vite dev server
npm test               # all tests (Vitest, node environment)
npm run test:coverage  # tests with coverage; 80% threshold on src/rules, src/solver, scripts/data
npm run typecheck      # strict TypeScript check (tsc -b); this is the project's lint step
npm run build          # typecheck, vite build, then the offline check of dist/
npm run check:dist     # rerun the offline check on an existing dist/ (from the repo root)
npm run preview        # serve dist/ locally
```

`npm run build` writes a self-contained `dist/` with relative asset paths (`base: './'`), so the site can be served from any static host or sub-path. The last build step, `scripts/check-dist.ts`, fails the build if `dist/` holds any of these:

- an absolute `http(s)`, protocol-relative (`//…`) or root-absolute (`/…`) asset reference
- a `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` or `navigator.sendBeacon` call
- a data file loaded at runtime instead of bundled, or game data missing from the JavaScript bundle

## Code layout

- `scripts/data/`: the data pipeline (fetch, extract, validate, generate).
- `src/data/`: the data file schema, the generated `barbarian.json` and the indexes built from it.
- `src/rules/`: the game rules on concrete items: assumptions, row classification, legal actions with their outcomes, target checks.
- `src/solver/`: the abstract state space, exploration, the safe and risky verdicts, cost ranking and the Web Worker client.
- `src/ui/`: React components, a pure reducer and view model, the Russian string table and session persistence.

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
- No operation creates a GA, and a row that changes loses its GA.
- An Occultist "keep" locks the row and keeps its GA.

## Unverified assumptions

The game data does not settle these rules. Each one is a named, switchable assumption in `src/rules/assumptions.ts` and is shown in the settings panel.

- **`families`**: two affixes of the same affix family (`gbidAffixFamily`) cannot be on one item. Default: on. This is an interpretation of a data field and has not been checked in game. It changes what is possible.
- **`chaoticDestination`**: which affixes a Chaotic Reroll can produce. Default: `data`, meaning any affix legal on the item type, as the recipe data says. The alternative, `differentCategory`, allows only affixes of a different category than the replaced one. It changes what is possible.
- **`sourceRowProbability`**: how the Cube picks the source row among the matching rows. Default: `uniform`. The alternative, `worstCase`, treats any matching row as hit every time. It changes only the shown chance of hitting a row (in the touched-row list and the protected and ready warnings); route odds, loss chances and costs still treat the matching rows as equally likely.
- **`weights`**: how likely each affix in a pool is to roll. Default: `nWeight`, proportional to the affix weight in the data. The alternative is `uniform`. It changes only the numbers.
- **`occultistOffer`**: how many random options one Occultist enchant shows, besides keeping the current affix. Default: 2, drawn by weight from the legal affixes. Settings 1 and 3 are also available. It changes only the expected number of enchants.

The planner also makes these assumptions. They are fixed and have no setting:

- **Magic and Rare are one class.** Both are treated as "non-Legendary", because no operation behaves differently between them.
- **Extra target rows are "don't care".** The target is met once every target affix is present, with GA where required. When the target has fewer than four affixes, whatever is on the remaining rows does not matter.
- **The evade movement-speed name is inferred.** The affix `X2_Evade_MovementSpeed` has two attributes and no label of its own. Its display name, "Evade Grants +X% Movement Speed for X Seconds", comes from the combined `Evade_Movement_Speed_Combined` label. In the data file this variant is marked `nameSource: "inferred"`; every other variant is `"label"`.

One reported rule is deliberately not modelled: that Focused Reroll with the Adept's prism refuses when a main stat and a skill rank are both on the item.

Dependence on assumptions is reported in each result:

- **Possibility assumptions** (`families`, `chaoticDestination`): the solver solves again with the alternative value. If the verdict or the recommended next step changes, the result is marked as depending on that assumption.
- **Probability assumptions** (`sourceRowProbability`, `weights`, `occultistOffer`): they never change the verdict. Every probability and expected count is labelled as an estimate.

## How prism counts are used

The solver reads prism counts only as available or not. A prism is available when its count is greater than zero or left blank.

It first solves with the available prisms. If that gives no safe route but solving with all prisms does, the verdict is "safe if you farm". The missing prisms are tried by set size: singles first, then pairs, and so on. Among the smallest sets that work, the one with the fewest expected operations (then prisms) is recommended, and the other sets of that size are listed. When no safe route exists even with every prism, the same search runs for risky routes, ranked by chance of success.

The over-consumption warning does not block anything. It appears when you have entered a count for a prism and the recommended route is estimated to use more of that prism than the count. The warning shows both numbers: the estimated expected use and the count you entered. The verdict stays safe and the route does not change.

## Solver performance

Solve time of each ticket regression case, measured in Node (`src/solver/perf.test.ts`, logged on every test run). The figures include the two extra solves that check dependence on the `families` and `chaoticDestination` assumptions. A single solve is shown in brackets.

| Case | Verdict | Time |
|---|---|---|
| 1 magic boots | safe | 423 ms (130 ms) |
| 2 rare axe, Adept's at hand | safe | 6 ms (3 ms) |
| 2 rare axe, no Adept's | safe | 4 ms (1 ms) |
| 2 rare axe, a row enchanted, no Adept's | safe if you farm | 3 ms (1 ms) |
| 3 rare amulet | impossible | 0 ms |
| 4 legendary pants | safe | 1021 ms (295 ms) |
| 5 rare ring | safe | 4837 ms (1674 ms) |
| 6 rare boots, three unwanted affixes | safe | 1757 ms (544 ms) |
| 7 two skill ranks | impossible | 1195 ms (0 ms) |

Timings depend on the machine; the table is one run on the development machine.

Several cases take far longer than the 100 ms a main-thread call can run without freezing the page. The page therefore plans through `createSolverClient` (`src/solver/client.ts`), which runs `solve` in a module Web Worker (`src/solver/solve.worker.ts`). Where no Worker is available (Node, tests), or if the worker fails to load, the same async interface runs `solve` on the calling thread. When an input changes while a plan is running, the stale plan is cancelled: the busy worker is replaced, so plans never queue up. A worker that fails after it loaded (out of memory, say) reports an error and is replaced; it does not move the plan to the page's thread. Exploration stops at 100,000 abstract states and reports an error instead of hanging. When the extra dependence solve hits that limit but the main solve did not, the result is kept and marked as depending on that assumption.

## Licence and credits

The code is released under the MIT licence (see `LICENSE`).

The game data in `src/data/generated/barbarian.json` is third-party data. It was extracted from Diablo IV game files by the [DiabloTools/d4data](https://github.com/DiabloTools/d4data) project, and this repository only derives a subset of it. The MIT licence covers this project's code, not the game data. Diablo IV and its game content are the property of Blizzard Entertainment. This project is not affiliated with or endorsed by Blizzard Entertainment.
