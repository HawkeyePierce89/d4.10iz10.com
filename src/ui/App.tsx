import { useEffect, useMemo, useReducer } from 'react';
import { gameIndex, type GameIndex } from '../data/gameData.ts';
import { ItemEditor } from './components/ItemEditor.tsx';
import { TargetEditor } from './components/TargetEditor.tsx';
import { initialState, makeReducer, type PlannerState } from './reducer.ts';
import { browserStorage, loadSession, saveSession, type SessionStorage } from './session.ts';
import { STRINGS } from './strings.ru.ts';

export interface AppProps {
  index?: GameIndex;
  /** Where the session is kept; the browser's localStorage by default, null for none. */
  storage?: SessionStorage | null;
}

export function App({ index = gameIndex, storage = browserStorage() }: AppProps) {
  const reducer = useMemo(() => makeReducer(index), [index]);
  const [state, dispatch] = useReducer(
    reducer,
    null,
    (): PlannerState => loadSession(storage, index) ?? initialState(index),
  );

  useEffect(() => {
    saveSession(storage, index, state);
  }, [storage, index, state]);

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
    </main>
  );
}
