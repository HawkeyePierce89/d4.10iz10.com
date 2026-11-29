import { useEffect, useMemo, useReducer } from 'react';
import { gameIndex, type GameIndex } from '../data/gameData.ts';
import { createSolverClient, type SolverClient } from '../solver/client.ts';
import type { NextStep } from '../solver/types.ts';
import { ItemEditor } from './components/ItemEditor.tsx';
import { PlanPanel } from './components/PlanPanel.tsx';
import { Settings } from './components/Settings.tsx';
import { TargetEditor } from './components/TargetEditor.tsx';
import { initialState, makeReducer, type PlannerState } from './reducer.ts';
import { browserStorage, loadSession, saveSession, type SessionStorage } from './session.ts';
import { STRINGS } from './strings.ru.ts';
import { followShown, flowStatus, initialFlow, inputsKey, inputsOf, planFlowReducer } from './planFlow.ts';
import { applyOutcome, errorMessage, footerView, type OutcomeView } from './viewModel.ts';

export interface AppProps {
  index?: GameIndex;
  /** Where the session is kept; the browser's localStorage by default, null for none. */
  storage?: SessionStorage | null;
  /** The solver; a Web Worker client shared by the page by default. */
  solver?: SolverClient;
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
  // run them and feed the answers back. A newer ticket cancels both requests,
  // so stale plans never hold up the current one.
  const { item, target, assumptions, inventory } = state;
  const inputs = useMemo(() => inputsOf({ item, target, assumptions, inventory }), [item, target, assumptions, inventory]);
  const key = inputsKey(inputs);
  const [flow, send] = useReducer(planFlowReducer, inputs, initialFlow);

  // Every edit but a reported outcome (which sends its own event) plans afresh.
  useEffect(() => {
    if (flow.ticket.key !== key) send({ type: 'edited', inputs });
  }, [key, flow.ticket.key, inputs]);

  const { solveRequest, dependenceRequest } = flow;
  useEffect(() => {
    if (solveRequest === null) return;
    const controller = new AbortController();
    const { ticket, inputs: i, options } = solveRequest;
    client.solve(i.item, i.target, i.assumptions, i.inventory, options, controller.signal).then(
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
    const { ticket, inputs: i, main, options } = dependenceRequest;
    client.dependence(i.item, i.target, i.assumptions, i.inventory, main, options, controller.signal).then(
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
  const onOutcome = (outcome: OutcomeView, next: NextStep): void => {
    const action = applyOutcome(outcome, next);
    const after = inputsOf(reducer(state, action));
    const followed = followShown(flow, inputs, after, index);
    dispatch(action);
    send({ type: 'outcomeReported', inputs: after, followed });
  };

  const status = flowStatus(flow, inputs);
  const footer = footerView(index);

  return (
    <main className="app">
      <header className="app-header">
        <h1>{STRINGS.appTitle}</h1>
        <p>{STRINGS.appSubtitle}</p>
        <button type="button" title={STRINGS.session.resetTitle} onClick={() => dispatch({ type: 'reset' })}>
          {STRINGS.session.reset}
        </button>
      </header>
      <div className="columns">
        <ItemEditor index={index} item={state.item} dispatch={dispatch} />
        <TargetEditor index={index} itemType={state.item.itemType} target={state.target} dispatch={dispatch} />
      </div>
      <PlanPanel index={index} state={state} status={status} onOutcome={onOutcome} />
      <Settings index={index} assumptions={state.assumptions} inventory={state.inventory} dispatch={dispatch} />
      <footer className="app-footer">
        {STRINGS.footer.data}: {STRINGS.footer.build} {footer.build}, {STRINGS.footer.commit}{' '}
        <code>{footer.commit}</code> ({footer.repo})
      </footer>
    </main>
  );
}
