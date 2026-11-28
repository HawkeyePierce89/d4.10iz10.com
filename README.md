# d4.10iz10.com

## Solver performance

Solve time of each ticket regression case, measured in Node (`src/solver/perf.test.ts`, logged on every test run). The figures include the two re-solves that detect dependence on the `families` and `chaoticDestination` assumptions. A single solve is shown in brackets.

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

Several cases are well over the 100 ms a main-thread call can take without the page freezing. The page therefore plans through `createSolverClient` (`src/solver/client.ts`), which runs `solve` in a module Web Worker (`src/solver/solve.worker.ts`). Where no Worker exists (Node, tests), or if the worker fails to load, the same async interface runs `solve` on the calling thread.
