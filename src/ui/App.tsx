import { useEffect, useMemo, useReducer, useState } from 'react';
import { gameIndex, type GameIndex } from '../data/gameData.ts';
import { createSolverClient, type SolverClient } from '../solver/client.ts';
import { ItemEditor } from './components/ItemEditor.tsx';
import { PlanPanel } from './components/PlanPanel.tsx';
import { Settings } from './components/Settings.tsx';
import { TargetEditor } from './components/TargetEditor.tsx';
import { initialState, makeReducer, type PlannerState } from './reducer.ts';
import { browserStorage, loadSession, saveSession, type SessionStorage } from './session.ts';
import { STRINGS } from './strings.ru.ts';
import { errorMessage, footerView, type PlanStatus } from './viewModel.ts';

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

type SolveInputs = Pick<PlannerState, 'item' | 'target' | 'assumptions' | 'inventory'>;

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

  // Plan again whenever an input changes; a result is shown only for the inputs it was solved for.
  const { item, target, assumptions, inventory } = state;
  const inputs = useMemo((): SolveInputs => ({ item, target, assumptions, inventory }), [item, target, assumptions, inventory]);
  const [plan, setPlan] = useState<{ inputs: SolveInputs; status: PlanStatus } | null>(null);
  const hasTarget = target.affixes.length > 0;

  useEffect(() => {
    if (!hasTarget) return;
    let live = true;
    client.solve(inputs.item, inputs.target, inputs.assumptions, inputs.inventory).then(
      (result) => {
        if (live) setPlan({ inputs, status: { kind: 'ready', result } });
      },
      (error: unknown) => {
        if (live) setPlan({ inputs, status: { kind: 'error', message: errorMessage(error) } });
      },
    );
    return () => {
      live = false;
    };
  }, [client, inputs, hasTarget]);

  const status: PlanStatus = !hasTarget ? { kind: 'noTarget' } : plan !== null && plan.inputs === inputs ? plan.status : { kind: 'solving' };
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
      <PlanPanel index={index} state={state} status={status} dispatch={dispatch} />
      <Settings index={index} assumptions={state.assumptions} inventory={state.inventory} dispatch={dispatch} />
      <footer className="app-footer">
        {STRINGS.footer.data}: {STRINGS.footer.build} {footer.build}, {STRINGS.footer.commit}{' '}
        <code>{footer.commit}</code> ({footer.repo})
      </footer>
    </main>
  );
}
