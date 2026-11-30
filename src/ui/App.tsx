import { useEffect, useMemo, useReducer, useState } from 'react';
import { gameIndex, type GameIndex } from '../data/gameData.ts';
import { createSolverClient, type SolverClient } from '../solver/client.ts';
import type { SolveProgress } from '../solver/progress.ts';
import { ItemBasics, ItemEditor } from './components/ItemEditor.tsx';
import { PlanPanel } from './components/PlanPanel.tsx';
import { Advanced } from './components/Settings.tsx';
import { TargetEditor } from './components/TargetEditor.tsx';
import { initialState, makeReducer, type PlannerState } from './reducer.ts';
import { browserStorage, loadSession, saveSession, type SessionStorage } from './session.ts';
import { STRINGS } from './strings.ru.ts';
import { editEvent, flowStatus, initialFlow, outcomeEvent, planFlowReducer, runningRequest } from './planFlow.ts';
import { errorMessage, PROGRESS_DETAIL_DELAY_MS, type ReportOutcomeAction } from './viewModel.ts';

export interface AppProps {
  index?: GameIndex;
  /** Where the session is kept; the browser's localStorage by default, null for none. */
  storage?: SessionStorage | null;
  /** The solver; a Web Worker client shared by the page by default. */
  solver?: SolverClient;
}

/** How often the elapsed time of a running request is updated, in milliseconds. */
const ELAPSED_TICK_MS = 250;

/**
 * Milliseconds since `key` (the running request) became current, updated
 * every `ELAPSED_TICK_MS` and once more at `PROGRESS_DETAIL_DELAY_MS`, so the
 * progress detail and Cancel appear on time rather than at the next tick;
 * 0 at the start of each request and while none runs.
 */
function useElapsed(key: object | null): number {
  const [elapsed, setElapsed] = useState<{ key: object | null; ms: number }>({ key: null, ms: 0 });
  useEffect(() => {
    if (key === null) return;
    const start = performance.now();
    const tick = (atLeast: number): void => setElapsed({ key, ms: Math.max(atLeast, performance.now() - start) });
    // A timer may fire a fraction of a millisecond early by performance.now().
    const detail = setTimeout(() => tick(PROGRESS_DETAIL_DELAY_MS), PROGRESS_DETAIL_DELAY_MS);
    const timer = setInterval(() => tick(0), ELAPSED_TICK_MS);
    return () => {
      clearTimeout(detail);
      clearInterval(timer);
    };
  }, [key]);
  return key !== null && elapsed.key === key ? elapsed.ms : 0;
}

let sharedSolver: SolverClient | null = null;

/** The page's solver client, created on first use and kept for the page's lifetime. */
function defaultSolver(): SolverClient {
  sharedSolver ??= createSolverClient();
  return sharedSolver;
}

export function App({ index = gameIndex, storage = browserStorage(), solver }: AppProps) {
  const reducer = useMemo(() => makeReducer(index), [index]);
  const [state, dispatch] = useReducer(
    reducer,
    null,
    (): PlannerState => loadSession(storage, index) ?? initialState(index),
  );
  const client = useMemo(() => solver ?? defaultSolver(), [solver]);

  useEffect(() => {
    saveSession(storage, index, state);
  }, [storage, index, state]);

  // The planning flow (planFlow.ts) names the requests to run; these effects
  // run them and feed the answers back, with their progress. A newer ticket
  // cancels both requests, so stale plans never hold up the current one.
  const { item, target, assumptions, inventory } = state;
  const inputs = useMemo(() => ({ item, target, assumptions, inventory }), [item, target, assumptions, inventory]);
  const [flow, send] = useReducer(planFlowReducer, inputs, initialFlow);

  // Every edit but a reported outcome (which sends its own event) plans afresh.
  useEffect(() => {
    const event = editEvent(flow, inputs);
    if (event !== null) send(event);
  }, [flow, inputs]);

  const { solveRequest, dependenceRequest } = flow;
  useEffect(() => {
    if (solveRequest === null) return;
    const controller = new AbortController();
    const { ticket, inputs: i, options } = solveRequest;
    const onProgress = (progress: SolveProgress): void => {
      if (!controller.signal.aborted) send({ type: 'progress', ticket, request: 'solve', progress });
    };
    client.solve(i.item, i.target, i.assumptions, i.inventory, options, controller.signal, onProgress).then(
      (result) => {
        if (!controller.signal.aborted) send({ type: 'solved', ticket, result });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) send({ type: 'failed', ticket, message: errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [client, solveRequest]);

  useEffect(() => {
    if (dependenceRequest === null) return;
    const controller = new AbortController();
    const { ticket, inputs: i, main } = dependenceRequest;
    const onProgress = (progress: SolveProgress): void => {
      if (!controller.signal.aborted) send({ type: 'progress', ticket, request: 'dependence', progress });
    };
    client.dependence(i.item, i.target, i.assumptions, i.inventory, main, {}, controller.signal, onProgress).then(
      (dependsOn) => {
        if (!controller.signal.aborted) send({ type: 'dependenceChecked', ticket, dependsOn });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) send({ type: 'failed', ticket, message: errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [client, dependenceRequest]);

  // A reported outcome follows the shown plan at once when it can, and the
  // confirming solve runs behind it.
  const onOutcome = (action: ReportOutcomeAction): void => {
    const event = outcomeEvent(flow, inputs, reducer(state, action), index);
    dispatch(action);
    send(event);
  };

  const elapsedMs = useElapsed(runningRequest(flow));

  const status = flowStatus(flow, inputs);

  return (
    <main className="app">
      <header className="app-header">
        <div>
          <h1>{STRINGS.appTitle}</h1>
          <p className="hint">{STRINGS.appSubtitle}</p>
        </div>
        <button type="button" title={STRINGS.session.resetTitle} onClick={() => dispatch({ type: 'reset' })}>
          {STRINGS.session.reset}
        </button>
      </header>
      <ItemBasics index={index} item={state.item} dispatch={dispatch} />
      <div className="columns">
        <ItemEditor index={index} item={state.item} target={state.target} dispatch={dispatch} />
        <TargetEditor index={index} item={state.item} target={state.target} dispatch={dispatch} />
      </div>
      <PlanPanel
        index={index}
        state={state}
        status={status}
        onOutcome={onOutcome}
        elapsedMs={elapsedMs}
        onCancel={() => send({ type: 'cancel' })}
        onRetry={() => send({ type: 'retry' })}
        onRetryDependence={() => send({ type: 'retryDependence' })}
      />
      <Advanced index={index} assumptions={state.assumptions} inventory={state.inventory} dispatch={dispatch} />
    </main>
  );
}
