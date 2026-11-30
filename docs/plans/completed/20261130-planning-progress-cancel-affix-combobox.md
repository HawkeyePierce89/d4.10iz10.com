# Show planning progress with Cancel; one autocomplete field for adding an affix

## Overview

Two independent page improvements. Neither changes what the solver computes.

1. Progress and Cancel. The solver reports what it is doing through an optional progress sink, which only exists on the worker side. The worker throttles the reports, at most one every 100 ms, and posts them as plain `{ id, progress }` messages. The first report of each request is posted immediately, so the page has a stage name from the start. The client forwards a message only while its request is the running one. `planFlow` folds progress into the flow state as events tied to a ticket. The page shows a stage name, a running state count, the pass number with a lower-bound chance where allowed, the dependence alternative "вариант k из n" and the elapsed seconds. All of this appears only after 300 ms. While a request runs, a "Отмена" button is shown. Cancelling the main solve shows a cancelled state with "run again". Cancelling the dependence check keeps the plan, marks it explicitly as not checked and offers "check again".
2. One autocomplete field. `AffixPicker` (a search box plus a select) is replaced by a WAI-ARIA combobox: a text input controlling a listbox. Its filtering, highlighting, key handling and active-option movement live in a pure module.

### Stage grouping

These are the human stages; each one maps to real code in `solveCore`, `planRisky` and `checkDependence`. Task 1's profiling step may add in-loop reports to them or split off a further honestly named stage (see "No silent stretches" below):

- `safeSearch` "Ищу безопасный маршрут": exploring through safe actions with the prisms at hand, plus `planSafe` on that graph.
- `allRoutes` "Просматриваю все маршруты, включая рискованные": `explorer.graph(inHand)` and `explorer.graph()` (the unsafe actions).
- `riskyChance` "Оцениваю шанс рискованного маршрута": `maxSuccessProbability`, the Gauss-Seidel value iteration, and its preparation (`almostSureWinning`, `reachesGoalByAnyAction`, `backwardOrder`) unless profiling splits that preparation into its own stage. Shows the pass number and, where allowed (see below), "пока не меньше X %".
- `riskyCost` "Сравниваю рискованные маршруты": `lexicographicSsp` inside `planRisky` and `riskyRouteValues`. Shows the pass number.
- `prisms` "Сравниваю варианты с недостающими призмами": the safe-only graph with every prism, `planSafe` on it, the farming `smallestSets` and the cost-warning `cheaperPrisms`.

The state count is shown only in the exploring stages (`safeSearch`, `allRoutes`, `prisms`). It is `GraphExplorer.examinedCount`, the distinct states examined so far in this solve (Task 1 chose it over `stateCount`, the interned states, which stands still while the exploration goes on; see the Notes), and it is monotone. It has no denominator. A pass number is shown whenever the current snapshot carries one, in any stage (value-iteration sweeps, and fixpoint rounds where Task 1 adds them).

### No silent stretches

Besides the explorer (every 1024 states) and the value-iteration sweeps, some work has no in-loop report today: `planSafe` (the winning fixpoint), the `almostSureWinning`, `reachesGoalByAnyAction` and `backwardOrder` preparation inside `maxSuccessProbability`, `riskyRouteValues` and `cheaperPrisms`. Task 1 profiles these on the two slow inputs (case 5 ring and the empty amulet probe) and on their dependence checks, and records the figures in the Notes. Every stretch that can last longer than about 1 s without a report gets a cheap in-loop report (the fixpoint round number reported as a pass, or a per-item counter), or is split into its own named stage. The goal: on those inputs the page never shows the same stage with frozen figures for more than about a second, apart from the elapsed time.

### Lower-bound check, confirmed from the code

`maxSuccessProbability` starts at 0 for live states and at 1 for almost-surely-winning states. Each Gauss-Seidel update is `max(0, max_a foldedQ)`, which is monotone in `v`. The true value `v*` satisfies `v*(s) >= foldedQ(s,a,v*)`. So by induction every iterate is `<= v*` and the sequence does not decrease. The figure the page finally shows (`successChance` of the best at-hand risky route, from policy evaluation) equals `v*(start)` up to the solver's own tolerances (1e-9 relative). So the running value at the start state is a true lower bound only in the main solve's at-hand `planRisky`, and only once it is positive. If it is zero at the start, the result comes from the farming branch or is impossible. To make it robust against floating-point noise, the page shows `floor((v - 1e-6) * 1000) / 10` %, with no "≈". A test asserts that this bound is at most the final displayed chance and that it never decreases.

Everywhere else only the pass number is shown:

- `planRisky` on the full graph and on the farming subsets, whose values can exceed the smallest farm set's chance;
- the dependence check's re-solves, whose figures are never shown.

### Cancel button timing

The Cancel button appears together with the progress detail, after the same 300 ms delay, so fast solves flash neither.

Cancelling the confirming solve of a followed step drops the followed step and shows the cancelled state. A step that was never confirmed is not left on screen as current.

## Context

- Files involved:
  - Solver: `src/solver/solve.ts`, `src/solver/explore.ts`, `src/solver/risky.ts`, `src/solver/cost.ts`, `src/solver/winning.ts`, new `src/solver/progress.ts`.
  - Worker and client: `src/solver/protocol.ts`, `src/solver/solve.worker.ts`, `src/solver/client.ts`.
  - Flow and app: `src/ui/planFlow.ts`, `src/ui/App.tsx`, `src/ui/viewModel.ts`, `src/ui/strings.ru.ts`, `src/ui/styles.css`.
  - Components: `src/ui/components/PlanPanel.tsx`, `src/ui/components/VerdictPanel.tsx`, `src/ui/components/ItemEditor.tsx`, `src/ui/components/TargetEditor.tsx`, `src/ui/components/AffixPicker.tsx` (removed).
  - Combobox: new `src/ui/combobox.ts`, new `src/ui/components/AffixCombobox.tsx`, `src/ui/affixOptions.ts`.
  - Tests: `src/solver/progress.test.ts` (new), `src/solver/client.test.ts`, `src/solver/perf.test.ts`, `src/solver/exactness.split.test.ts`, `src/ui/planFlow.test.ts`, `src/ui/viewModel.test.ts`, `src/ui/components.test.ts`, `src/ui/styles.test.ts`.
  - Docs: `README.md`, `CLAUDE.md`.
- Related patterns:
  - The ticketed events in `planFlow.ts` (`sameTicket`, stale answers ignored).
  - The `WorkerPort` fake in `client.test.ts`.
  - `handleSolveRequest` with an injectable clock.
  - `expensiveRouteOperations`, a solve option that never crosses the worker.
  - `profileSolve`, `SOLVE_PHASES` and the `ASSERT` (`PERF` not `off`) switch in `perf.test.ts`.
  - Hook-free component trees tested through `hostElements`.
  - Colour tokens with contrast pairs in `styles.test.ts`.
- Dependencies: none new. Runtime dependencies stay `react` and `react-dom`.
- No `PlannerState` change: progress, cancelled and elapsed state are transient flow and App state. `SESSION_FORMAT` is not bumped.

## Development Approach

- **Testing approach**: Regular (code first, then tests in the same task).
- Complete each task fully before moving to the next.
- The progress sink is optional. With no sink, every hook is a single `undefined` check. Hot loops report through cheap counters:
  - the explorer reports every 1024 interned states (Task 1 changed this to examined states, `examinedCount`; see the Notes);
  - value iteration reports once per sweep;
  - fixpoints and other long loops found by the profiling step report once per round or per item;
  - the reporter reads the clock only on those calls; it posts the first report of a request immediately and then at most every 100 ms.
- Results must be identical with and without a sink. Never re-record `src/solver/fixtures/exactness.json`. Never edit `src/solver/testReference.ts`; the bit-for-bit comparisons in `winning.test.ts` and `cost.test.ts` must stay green after the callbacks are added.
- Layering: `src/solver/progress.ts` holds no UI text and no game names. Stage ids are solver terms; the Russian names live in `strings.ru.ts`.
- While iterating, run single files with `npx vitest run <file>`. The full `npm test` takes about 7 minutes: run it in the background with a long timeout.
- **CRITICAL: every task MUST include new/updated tests**
- **CRITICAL: all tests must pass before starting next task**

## Implementation Steps

### Task 1: Solver progress reporting

**Files:**
- Create: `src/solver/progress.ts`
- Modify: `src/solver/solve.ts`, `src/solver/explore.ts`, `src/solver/risky.ts`, `src/solver/cost.ts`, `src/solver/winning.ts`
- Create: `src/solver/progress.test.ts`
- Modify: `src/solver/perf.test.ts`

- [x] In `progress.ts`, define:
  - `SolveStage = 'safeSearch' | 'allRoutes' | 'riskyChance' | 'riskyCost' | 'prisms'` (extended only if the profiling step below splits off a stage);
  - the plain-data `SolveProgress { stage; states: number | null; pass: number | null; chanceAtLeast: number | null; alternative: { index: number; count: number } | null }`;
  - `ProgressSink = (p: SolveProgress) => void`;
  - `createProgressReporter(sink, clock, intervalMs = 100)`. It keeps the current snapshot and offers `stage(stage)`, `states(n)`, `pass(k, startValue?)` and `alternative(k, n)`. The first call posts immediately (no initial 100 ms wait). After that it posts a snapshot only when `intervalMs` has passed since the last post. A stage change is posted at the next allowed moment; snapshots in between are not queued.
- [x] Add `progress?: ProgressSink` to `SolveOptions`, documented as worker-side only and never sent across the worker (like `expensiveRouteOperations`). `SolveRequestOptions` does not change.
- [x] `GraphExplorer` takes an optional `onStates(count)` and calls it every 1024 interned states. `solveCore` creates one reporter per solve. It sets the stage around each phase it already times, using the mapping in the Overview, and reports `stateCount` at each stage change. (Task 1 changed both to examined states, `examinedCount`; see the Notes.)
- [x] `maxSuccessProbability` and `lexicographicSsp` (through `valueIteration`) take an optional per-sweep callback. `planRisky(mdp, report?)` passes it on. In `riskyChance` the start value is passed through only when `solveCore` runs the main solve's at-hand `planRisky`, and only when the value is positive; every other call reports the pass alone.
- [x] `checkDependence` counts the alternatives it will re-solve (those `POSSIBILITY_ASSUMPTIONS` that have an `alternativeValue`) and reports `alternative(k, n)` before each re-solve. Each re-solve's own stages and state counts are reported under that alternative.
- [x] `profileSolve` accepts the same `progress` option, so the performance test can time the page's path.
- [x] Profile the silent stretches. With temporary, uncommitted `performance.now()` instrumentation, time on the case 5 ring and the empty amulet probe, for the main solve and for their dependence checks (each re-solved alternative): every `SOLVE_PHASES` phase, and inside them `planSafe`'s fixpoint, the `almostSureWinning`, `reachesGoalByAnyAction` and `backwardOrder` preparation in `maxSuccessProbability`, the value iteration, `riskyRouteValues` and `cheaperPrisms`. Record the figures (machine, best of a few runs) and the longest gap without a report in the Notes section of this plan.
- [x] For every stretch the profiling shows can last longer than about 1 s without a report, add a cheap in-loop report: the fixpoint round number (`almostSureWinning`, the winning fixpoint inside `planSafe`) reported as a pass, a per-route counter in `riskyRouteValues`, a per-prism counter in `cheaperPrisms`, or a per-1024-state counter in a long linear pass. Where such work does not fit its stage's name, split it into its own stage with an honest name (added to `SolveStage` and given a Russian name in Task 4). Record in the Notes which reports were added and why, and the longest gap after the change.
- [x] Tests in `progress.test.ts`:
  - the reporter, with a fake clock, posts the first report at once (at clock time 0, before any interval has passed), then throttles to one post per 100 ms and keeps the latest snapshot;
  - for every regression case and the pants probe, `solve` with a recording sink returns a result deep-equal to `solve` without one, with the dependence check on and off;
  - a safe case reports only `safeSearch` (plus `prisms` where it farms), and case 4 reports `allRoutes`, `riskyChance` and `riskyCost`;
  - `states` never decreases within a solve;
  - for case 4, the pants probe and the risky entries of the seeded random corpus that run fast, every reported `chanceAtLeast` never decreases, and its displayed floor (the formula above) is at most the final displayed success chance;
  - the dependence check reports `alternative` with the right `count` and with `index` from 1 to `count`;
  - with an unthrottled recording sink on the case 5 ring, in report-count terms: each stretch the profiling step instrumented emits at least one in-loop report per round or item beyond its stage entry, and the raw reports between two stage changes never skip more than 1024 interned states or more than one fixpoint round or value-iteration sweep.
- [x] In `perf.test.ts`, run the case 5 ring and the empty amulet probe main solves once more with an unthrottled sink that timestamps each raw report, log the largest wall-clock gap between consecutive raw reports per entry, and assert it stays under 1000 ms only when `ASSERT` is on (`PERF` not `off`). Targets, `PERF_MARGIN` and `KNOWN_OVER_TARGET` are unchanged.
- [x] Run `npx vitest run src/solver` (winning, cost, risky, explore, exactness suites) and `npx vitest run src/solver/perf.test.ts`. They must pass before Task 2.

### Task 2: Worker protocol and client forward progress

**Files:**
- Modify: `src/solver/protocol.ts`, `src/solver/solve.worker.ts`, `src/solver/client.ts`
- Modify: `src/solver/client.test.ts`, `src/solver/exactness.split.test.ts`, `src/solver/perf.test.ts`

- [x] In `protocol.ts`, add `ProgressMessage = { id: number; progress: SolveProgress }` to `WorkerMessage`. `handleSolveRequest(request, fns, clock, onProgress?)` builds the throttled reporter on `clock` and passes it to `runRequest`, then into `solve` or `checkDependence` options. Progress messages carry only plain data.
- [x] The worker passes `(progress) => postMessage({ id: request.id, progress })`.
- [x] Client:
  - `solve` and `dependence` take an optional `onProgress` after `signal` (local to the page, never posted);
  - `listen` forwards a progress message only when `port === current` and `running?.request.id === message.id`, and drops it otherwise (queued id, unknown id, cancelled, settled, or from a replaced worker);
  - a progress message counts as "loaded";
  - the cancel policy is unchanged: cancelling the running request replaces the worker, and cancelling a queued one keeps the warm worker;
  - the thread fallback reports nothing.
- [x] Client tests (fake port):
  - progress for the running request reaches its callback;
  - progress for a queued id, an unknown id, or a request already settled or cancelled is dropped;
  - progress from a replaced worker after cancelling the running request is dropped and does not reach the next request;
  - cancelling a queued request still keeps the worker (the existing test stays).
- [x] Protocol tests: `handleSolveRequest` with a fake clock posts its first progress message immediately with the request id, throttles the rest, and returns the same response as without a sink.
- [x] `exactness.split.test.ts` runs the split path through `handleSolveRequest` with a recording progress sink, so the fixture comparison covers the reporting path.
- [x] `perf.test.ts` times the main result through `profileSolve` with a no-op sink behind the real throttled reporter. Targets, `PERF_MARGIN` and `KNOWN_OVER_TARGET` are unchanged.
- [x] Run `npx vitest run src/solver/client.test.ts src/solver/exactness.split.test.ts` and `npx vitest run src/solver/perf.test.ts`. They must pass before Task 3.

### Task 3: Planning flow: progress, cancel and retry events

**Files:**
- Modify: `src/ui/planFlow.ts`
- Modify: `src/ui/planFlow.test.ts`

- [x] State:
  - `main` gains `'cancelled'`;
  - `dependence` gains `'cancelled'`;
  - new `progress: { request: 'solve' | 'dependence'; value: SolveProgress } | null`.
- [x] Events:
  - `{ type: 'progress', ticket, request, progress }` is applied only for the current ticket, and only while that request is running (`main === 'running'` for solve; `dependence === 'pending'` with a `dependenceRequest` for dependence);
  - `{ type: 'cancel' }`: a running main solve becomes `main: 'cancelled'` with `shown: null`, `solveRequest: null` and `progress: null`. A followed step being confirmed is dropped too. A running dependence check becomes `dependence: 'cancelled'` with `dependenceRequest: null`; the shown result keeps `dependenceChecked: false`. In any other state, cancel is a no-op;
  - `{ type: 'retry' }` restarts the main solve for `state.inputs` with a new run number;
  - `{ type: 'retryDependence' }` builds a fresh `dependenceRequest` from the shown result under a new run of the same key.
- [x] `solved`, `dependenceChecked` and `failed` clear `progress`. An edit or a reported outcome starts afresh as today.
- [x] `PlanStatus`:
  - `solving` carries `progress: SolveProgress | null` (null when the flow is for other inputs);
  - new `{ kind: 'cancelled' }`;
  - `ready` carries `dependenceCancelled` and `dependenceProgress`.
- [x] Tests:
  - progress for a stale ticket, or after cancel with the same ticket, changes nothing;
  - cancel during the main solve, during the confirming solve and during the dependence check gives the states above;
  - cancel when idle is a no-op;
  - retry gives a solve request with a new run that equals the old one in inputs;
  - an answer for the cancelled run is ignored;
  - retryDependence after a cancel gives a new dependence request;
  - an edit after cancel plans afresh;
  - `flowStatus` maps every new state.
- [x] Run `npx vitest run src/ui/planFlow.test.ts`. It must pass before Task 4.

### Task 4: Progress view, Cancel and retry on the page

**Files:**
- Modify: `src/ui/viewModel.ts`, `src/ui/strings.ru.ts`, `src/ui/App.tsx`
- Modify: `src/ui/components/PlanPanel.tsx`, `src/ui/components/VerdictPanel.tsx`, `src/ui/styles.css`
- Modify: `src/ui/viewModel.test.ts`, `src/ui/components.test.ts`

- [x] Russian strings: the stage names (including any stage Task 1 split off); "Просмотрено состояний: N" (grouped digits, no total); "Проход N"; "Шанс без потерь: пока не меньше X %"; "Проверяю вариант k из n"; "Прошло N с"; "Отмена"; "Расчёт отменён."; "Рассчитать снова"; "Проверка зависимости от непроверенных правил отменена: план на них не проверен."; "Проверить снова".
- [x] `progressView(progress, elapsedMs, request)` in `viewModel.ts` returns the short text and the details:
  - the short text is the current "Планирую…" or the dependence-pending text;
  - the details are the stage, counters and elapsed time, plus a flag for the Cancel button;
  - details and the button appear only when `elapsedMs >= 300`;
  - the state count appears only in the exploring stages, the pass whenever the snapshot carries one, the chance only when `chanceAtLeast` is set, formatted as `floor((v - 1e-6) * 1000) / 10` %;
  - no percentage or "N of M" appears for exploration;
  - elapsed is whole seconds.
- [x] `resultView` takes `dependenceCancelled`. It then shows the not-checked notice, with no depends list and no badge. It never reads an empty `dependsOn` as independence unless `dependenceChecked` is true.
- [x] App:
  - feed `onProgress` from both request effects as `progress` events, sent only while the controller has not aborted;
  - add a small elapsed timer keyed on the active request object, ticking every 250 ms, with one extra update at the 300 ms detail delay so the detail and Cancel are not held to the 500 ms tick, and starting from 0 for each request;
  - pass `onCancel`, `onRetry` and `onRetryDependence`, which send the flow events. App only runs requests and feeds events back.
- [x] Markup:
  - the solving and dependence-running blocks have a polite live region (`role="status"`) holding only the short text or the stage name and alternative, so a stage change is announced;
  - the counters and elapsed time sit in a sibling element outside the live region;
  - the Cancel button sits with them;
  - the cancelled state shows the message and a "Рассчитать снова" button;
  - the cancelled dependence check shows its notice and a "Проверить снова" button;
  - no new colour pair is needed; if one is added, it goes through tokens and into `styles.test.ts`.
- [x] Tests:
  - `progressView` hides detail before 300 ms (no flash for fast solves) and shows stage, states, pass, chance and alternative after it;
  - a pass carried by a non-value-iteration stage (a fixpoint round) is shown;
  - no "%" and no " из " in the exploration detail;
  - the lower-bound formatting floors;
  - `resultView` with `dependenceCancelled` shows no "depends" list and no badge;
  - smoke markup for the solving-with-progress, cancelled and dependence-cancelled states;
  - the Cancel and retry button handlers, found by walking hook-free trees with `hostElements`, call their callbacks;
  - the live region holds no counters.
- [x] Run `npx vitest run src/ui`. It must pass before Task 5.

### Task 5: Pure combobox module

**Files:**
- Create: `src/ui/combobox.ts`
- Modify: `src/ui/affixOptions.ts`
- Create: `src/ui/combobox.test.ts`; modify `src/ui/affixOptions.test.ts` (if present; otherwise add the cases to `combobox.test.ts`)

- [x] `ComboboxState { query: string; open: boolean; active: number }`, where `active` is -1 for none. `comboboxStep(state, event, matches)` returns `{ state, add: string | null, preventDefault: boolean }` for these events:
  - `focus` and `input(text)` open the list; input resets `active`;
  - `ArrowDown` and `ArrowUp` open the list if it is closed and move with wrap-around;
  - `Enter` adds `matches[active]`, or the only match when there is exactly one, then clears the query and resets `active`. In all other cases it adds nothing;
  - `Escape` closes the list and keeps the query;
  - `Tab` closes without adding and does not prevent default;
  - `blur` closes;
  - `select(name)` adds only a name present in `matches`.
- [x] Free text is never added.
- [x] `matchRanges(name, query)` in `affixOptions.ts` uses the same normalization as `searchAffixes`, with offsets kept against the original name. It returns the segments `{ text, match }` used to mark the matched parts.
- [x] Tests:
  - every key path, including wrap-around, Enter with one match, Enter with none, Enter with several matches and no active option, Escape keeping the text, Tab not adding, and select of a name outside the matches being refused;
  - `matchRanges` on multi-word, apostrophe and case variants, and on an empty query.
- [x] Run `npx vitest run src/ui/combobox.test.ts`. It must pass before Task 6.

### Task 6: AffixCombobox replaces AffixPicker in both lists

**Files:**
- Create: `src/ui/components/AffixCombobox.tsx`
- Delete: `src/ui/components/AffixPicker.tsx`
- Modify: `src/ui/components/ItemEditor.tsx`, `src/ui/components/TargetEditor.tsx`, `src/ui/styles.css`, `src/ui/strings.ru.ts`
- Modify: `src/ui/components.test.ts`, `src/ui/styles.test.ts`

- [x] `AffixComboboxView` is hook-free. It takes the id, label, state, matches and handlers, and renders:
  - a label for the field (visually hidden, as today);
  - an `<input role="combobox" aria-expanded aria-controls aria-activedescendant aria-autocomplete="list">`;
  - when open, a `<ul role="listbox">` with `<li role="option" aria-selected id>` items whose matched parts are wrapped in `<mark>`, or the existing "no matches" text.
- [x] Each option's `onMouseDown` prevents default, so the input keeps focus, and its `onClick` selects the option. This covers both mouse and touch.
- [x] `AffixCombobox` is a thin stateful wrapper: `useId`, `useState` over `comboboxStep`, and an effect that scrolls the active option into view with `{ block: 'nearest' }`. It calls `onAdd` for an `add` result.
- [x] `ItemEditor` and `TargetEditor` use it. Rows of added affixes do not change.
- [x] CSS:
  - the wrapper is `position: relative`;
  - the listbox is absolute with `left: 0; right: 0`, has `max-height` and `overflow-y: auto`, and has no horizontal overflow (`overflow-wrap: anywhere`);
  - the active option uses a new `--color-option-active-bg` token, defined in light and dark;
  - `<mark>` is bold with `color: inherit` and a transparent background;
  - the `[--color-text, --color-option-active-bg]` pair is added to `TEXT_PAIRS`;
  - the old `.affix-picker select` rules are removed.
- [x] Tests:
  - the markup renders `role="combobox"` with the aria attributes, a `listbox` with options and `<mark>`, and the no-matches text when nothing fits;
  - no `<datalist>` anywhere, and no select inside the add controls of either list (App smoke render);
  - walking `AffixComboboxView` with `hostElements`: `onKeyDown` with fake events for Down then Enter, and the option's `onClick`, lead to `onAdd` with the right name and the right `preventDefault` calls, while Tab does not add;
  - `styles.test.ts` contrast passes in both themes.
- [x] Run `npx vitest run src/ui`. It must pass before Task 7.

### Task 7: Verify acceptance criteria

- [x] Run `npm run typecheck`.
- [x] Run `npm test` (in the background, with a long timeout). The exactness suites must pass without re-recording the fixture, and the perf test must pass with its current targets and `KNOWN_OVER_TARGET`, including the new largest-gap assertion.
- [x] Run `npm run test:coverage`. The 80% thresholds for `src/rules`, `src/solver` and `scripts/data` must hold.
- [x] Run `npm run build`. It includes the offline `check-dist` and the single-worker-chunk check.
- [x] Confirm by grep that `AffixPicker` and `<datalist` are gone. Confirm that `src/solver` and `src/rules` import nothing from `src/ui` or React. Confirm that `progress.ts` holds no Russian text.
- [x] Manual check in a browser against the built page (`npm run build`, then `npx vite preview`), entering the empty amulet probe input, and record the result per criterion in the Notes section of this plan:
  - AC 1: within the first second a stage name and a changing state count appear, later the risky stage with a pass number, and the elapsed time; no percentage or "N of M" for state exploration; no stage stays with frozen figures (apart from the elapsed time) for more than about a second;
  - AC 2: during the dependence check "вариант k из n" is shown and the plan stays visible;
  - AC 3: "Отмена" during the main solve stops the run within about 100 ms and shows the cancelled state, and "Рассчитать снова" gives the same result as an uninterrupted run; "Отмена" during the dependence check keeps the plan and the "not checked" marking;
  - AC 6: a safe regression case shows no progress detail flash;
  - AC 7: adding an affix in both lists with the keyboard alone and with the mouse alone, through one field;
  - at 320 px width, in both colour themes, the open listbox causes no horizontal overflow.

### Task 8: Update documentation

- [x] README:
  - the worker protocol: progress messages carry the request id, the first is posted at once and the rest are throttled to 10 per second; the client drops progress not for the running request;
  - what the page shows while planning: the stages, the state count without a total, the pass and the lower-bound chance and when it is shown, "вариант k из n", the elapsed time and the 300 ms delay;
  - Cancel and the retry buttons, including the dependence check left "not checked";
  - the single autocomplete field and its keys.
- [x] `CLAUDE.md`:
  - under the worker boundary: the progress sink is worker-side only and progress messages are plain data handled in `protocol.ts`;
  - the solver: long loops report in-loop (explorer every 1024 states, a sweep or fixpoint round per pass), and `perf.test.ts` asserts the largest gap between raw reports on the slow entries under `PERF` on;
  - the planning flow: progress, cancel, retry and retryDependence events, with stale progress ignored by ticket and by running state;
  - the combobox: pure logic in `combobox.ts`, a hook-free view tested through `hostElements`.
- [x] Update the README performance table only if the figures moved materially (they should not). Not updated: Task 1's profiling gave 4,196 ms (ring) and 26,589 ms (amulet) against the table's 4,498 and 26,381 ms.

## Notes

- Phase timings and report gaps (Task 1). Apple M4 Pro, 12 cores, Node via Vitest, load average 3 to 7 (other work running); the better of 2 runs, with temporary `performance.now()` instrumentation that was not committed. A gap is wall-clock time without a raw report, from the start of the solve to its end.
  - Case 5 ring, main solve, 4,196 ms. Phases: `exploreAtHand` 438, `planSafe` 65, `planRisky` 3,444, `routeValues` 249 (the rest 0). Inside them: the safe-at-hand graph 355; `planSafe`'s winning fixpoint and strip pruning 56 (10 fixpoint rounds), its cost search 9; the at-hand graph 84; the `maxSuccessProbability` preparation 87 (edges 63, `almostSureWinning` 10, `reachesGoalByAnyAction` 2, predecessors and `backwardOrder` 12); the value iteration 3,184; the cost MDP build 82; `lexicographicSsp` 90; `riskyRouteValues` 248 (one policy evaluation, 234). Longest gap 267 ms (end of the safe exploration and `planSafe`).
  - Case 5 ring, dependence check, 7,386 ms (2 alternatives): value iteration 5,148 in all, `riskyRouteValues` 467. Longest gap 334 ms (alternative 1's cost MDP build before its cost search).
  - Empty amulet probe, main solve, 26,589 ms. Phases: `exploreAtHand` 1,222, `planSafe` 123, `planRisky` 21,195, `routeValues` 4,049. Inside them: the safe-at-hand graph 1,096; `planSafe`'s fixpoint 118 (10 rounds), its cost search 5; the at-hand graph 125; the preparation 156 (edges 99, `almostSureWinning` 18, `reachesGoalByAnyAction` 6, order 33); the value iteration 20,483; the cost MDP build 203; `lexicographicSsp` 352; `riskyRouteValues` 4,048 (3 policy evaluations of 1.3 to 1.5 s each). Longest gap 4,049 ms (all of `riskyRouteValues`), next 956 ms (the safe exploration had interned every state 263 ms in, then went on examining them until 1,097 ms with no new state to report, then `planSafe`).
  - Empty amulet probe, dependence check, 66,502 ms (2 alternatives): value iteration 47,580 in all, `riskyRouteValues` 14,212 (9 policy evaluations, 1.4 to 1.6 s each). Longest gap 9,891 ms (alternative 1's `riskyRouteValues`), then 4,322 ms (alternative 2's), 882 and 867 ms (the safe explorations), 770 ms (a cost MDP build).
  - `cheaperPrisms` and the farming sets do not run on these inputs (both take the risky path with every prism at hand; no safe route is above the cost-warning threshold). The other stretches without an in-loop report stay well under 1 s: `almostSureWinning` (10 rounds, at most 36 ms in all), `planSafe`'s fixpoint (at most 150 ms), the success-probability preparation (at most 280 ms), the cost MDP build (at most 770 ms, under load).
  - Reports added: (1) every policy evaluation in `riskyRouteValues` reports each sweep (`policyValuesOf` takes an `onSweep`), as the pass of the `riskyCost` stage, which the routes' valuation enters again so the pass counts from 1; "Сравниваю рискованные маршруты" names this work, so no stage was split off. (2) `GraphExplorer` reports every 1024 examined states (states whose legal actions it enumerated), not interned ones, and `SolveProgress.states` is that examined count (`GraphExplorer.examinedCount`, monotone within a solve): the interned count stands still while the exploration examines states it has already interned, which was the 956 ms gap. No stage was added to `SolveStage`.
  - After the change: largest gap 114 ms (ring, main), 174 ms (ring, dependence), 433 ms (amulet, main: one 1024-state block of the safe exploration), 558 ms (amulet, dependence: the same). The perf test asserts the main-solve figure under 1,000 ms; its runs gave 126 ms (ring) and 790 ms (amulet, at a load average above 30), and three more amulet runs at that load gave at most 336 ms (between two route evaluations in `riskyRouteValues`).
  - The chance-bound test uses the 35 risky samples of the seeded corpus whose main result took under 400 ms (`FAST_RISKY` in `progress.test.ts`); the five others took 1.2 s to 44 s.
- Manual browser check (Task 7), 2026-11-30, Chrome 158 (headless, driven by a Playwright script kept outside the repository), against `npm run build` served by `npx vite preview`, on the Apple M4 Pro. A MutationObserver logged every change of the progress block with its time; the figures below come from that log.
  - AC 1, met. Empty amulet probe (Amulet, no rows, target Critical Strike Chance, Critical Strike Damage Multiplier, Vulnerable Damage Multiplier, Cooldown Reduction), main solve 15.4 s. The first stage name and the state count appeared 604 ms after the last target edit began (the mouse click on the option included; the 300 ms delay is part of it): "Ищу безопасный маршрут", "Просмотрено состояний: 11 264", then 17 408. The stages followed in order: "Просматриваю все маршруты, включая рискованные" (24 383 states) at 0.9 s, "Оцениваю шанс рискованного маршрута" with "Проход 1" and "пока не меньше 4,6 %" at 1.1 s, rising to 82.4 % by pass 21 (the final chance shown is ≈ 82,4 %), then "Сравниваю рискованные маршруты" with passes up to 1032. The elapsed time ticked "Прошло N с". The state counter never had a percentage or "N из M". The longest stretch with unchanged figures (elapsed time aside) was 342 ms.
  - AC 2, met. During the dependence check the plan (verdict, chance, next step, outcome buttons) stayed on screen with "Проверяю зависимость от непроверенных правил… Проверяю вариант 1 из 2. Оцениваю шанс рискованного маршрута." and "Проход 93, Прошло 3 с, Отмена" under it. Its details appeared 83 ms after the plan did (the solve's 300 ms had already passed); the longest frozen stretch was 244 ms.
  - AC 3, met. "Отмена" during the dependence check kept the plan and replaced the progress with "Проверка зависимости от непроверенных правил отменена: план на них не проверен." and "Проверить снова". "Отмена" 5 s into the main solve (after a reload, which restored the session) showed "Расчёт отменён." and "Рассчитать снова" 35 ms after the click. "Рассчитать снова" gave a plan whose text matched the uninterrupted run's exactly (14.9 s).
  - AC 6, met. Case 1 magic boots (Boots with Movement Speed and Life Regeneration, target Movement Speed, Strength, Fury Regeneration, to War Cry; verdict safe): no progress detail and no Cancel button appeared at any point, including during the intermediate solves while the target was being entered.
  - AC 7, met. Both lists through the one field: the item list got Movement Speed by keyboard (typing, ArrowDown, Enter) and Life Regeneration by mouse (a click on the field, a click on the option); the target list got two affixes by keyboard and two by mouse, in both scenarios. Every name landed in the right list.
  - 320 px, light and dark: the open listbox (in either list) ends at 287 px and adds no overflow; the page width is the same 345 px with the list open or closed. That 345 px is not from this plan: the item-type select is as wide as its longest option label and the footer's d4data commit hash does not wrap (neither file is touched by this branch). Left as is; worth a separate small fix.
