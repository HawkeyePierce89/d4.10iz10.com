// The affix combobox's logic: a text input controlling a listbox of the
// matching affix names (WAI-ARIA combobox with list autocomplete). Pure, so
// the component stays a thin view and every key path is unit-tested.

/** What the field shows: the typed query, whether the list is open, the active option (-1 for none). */
export interface ComboboxState {
  query: string;
  open: boolean;
  active: number;
}

/** What happened in the field. `key` carries `KeyboardEvent.key`; keys not handled change nothing. */
export type ComboboxEvent =
  | { type: 'focus' }
  | { type: 'blur' }
  | { type: 'input'; text: string }
  | { type: 'key'; key: string }
  | { type: 'select'; name: string };

/** The next state, the name to add (if any) and whether the key's default action must be prevented. */
export interface ComboboxStep {
  state: ComboboxState;
  add: string | null;
  preventDefault: boolean;
}

export const COMBOBOX_INITIAL: ComboboxState = { query: '', open: false, active: -1 };

function keep(state: ComboboxState, preventDefault = false): ComboboxStep {
  return { state, add: null, preventDefault };
}

/** After an add: the query is cleared, the list stays as it was, no option is active. */
function added(state: ComboboxState, name: string, preventDefault: boolean): ComboboxStep {
  return { state: { query: '', open: state.open, active: -1 }, add: name, preventDefault };
}

/** The active index if it points at one of the matches, else -1 (the matches may have shrunk). */
export function activeIn(state: ComboboxState, matches: readonly string[]): number {
  return state.active >= 0 && state.active < matches.length ? state.active : -1;
}

/**
 * One step of the combobox. `matches` are the options shown for the
 * current query (`searchAffixes` over the legal names). Only an option from
 * `matches` is ever added: free text never is.
 */
export function comboboxStep(state: ComboboxState, event: ComboboxEvent, matches: readonly string[]): ComboboxStep {
  switch (event.type) {
    case 'focus':
      return keep({ ...state, open: true });
    case 'blur':
      return keep({ ...state, open: false, active: -1 });
    case 'input':
      return keep({ query: event.text, open: true, active: -1 });
    case 'select':
      return matches.includes(event.name) ? added(state, event.name, false) : keep(state);
    case 'key':
      return keyStep(state, event.key, matches);
  }
}

function keyStep(state: ComboboxState, key: string, matches: readonly string[]): ComboboxStep {
  const active = activeIn(state, matches);
  const count = matches.length;
  switch (key) {
    case 'ArrowDown':
    case 'ArrowUp': {
      if (count === 0) return keep({ ...state, open: true, active: -1 }, true);
      const down = key === 'ArrowDown';
      let next: number;
      if (active < 0) next = down ? 0 : count - 1;
      else next = down ? (active + 1) % count : (active - 1 + count) % count;
      return keep({ ...state, open: true, active: next }, true);
    }
    case 'Enter': {
      const name = active >= 0 ? matches[active] : count === 1 ? matches[0] : undefined;
      return name === undefined ? keep(state, true) : added(state, name, true);
    }
    case 'Escape':
      // Prevented only when it closes the list, so an Escape with nothing to close keeps its default.
      return keep({ ...state, open: false, active: -1 }, state.open);
    case 'Tab':
      return keep({ ...state, open: false, active: -1 });
    default:
      return keep(state);
  }
}
