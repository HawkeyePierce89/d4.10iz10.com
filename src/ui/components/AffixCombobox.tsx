import { Fragment, useEffect, useId, useState } from 'react';
import { matchRanges, searchAffixes } from '../affixOptions.ts';
import { COMBOBOX_INITIAL, comboboxStep, type ComboboxEvent, type ComboboxState } from '../combobox.ts';
import { STRINGS } from '../strings.ru.ts';

/** The DOM id of the option at `index` of the combobox `id`. */
export function comboboxOptionId(id: string, index: number): string {
  return `${id}-option-${index}`;
}

/** The active option's index if the list is shown and it points at a match, else -1. */
function shownActive(state: ComboboxState, matches: readonly string[]): number {
  return state.open && state.active >= 0 && state.active < matches.length ? state.active : -1;
}

export interface AffixComboboxViewProps {
  /** Prefix of the field's DOM ids. */
  id: string;
  /** Accessible label of the field, e.g. "Добавить свойство". */
  label: string;
  state: ComboboxState;
  /** The options shown for the current query. */
  matches: readonly string[];
  /** Something happened in the field; returns whether to prevent the event's default action. */
  onEvent: (event: ComboboxEvent) => boolean;
}

/**
 * The combobox's markup: a text input controlling a listbox of the matching
 * affix names (WAI-ARIA combobox, list autocomplete). Hook-free; the state
 * and its steps live in `combobox.ts`.
 */
export function AffixComboboxView({ id, label, state, matches, onEvent }: AffixComboboxViewProps) {
  const inputId = `${id}-input`;
  const listId = `${id}-list`;
  const listShown = state.open && matches.length > 0;
  const active = shownActive(state, matches);
  // A press on an option (or on the list's scrollbar) must not move focus off the input.
  const keepFocus = (e: { preventDefault(): void }): void => e.preventDefault();

  return (
    <div className="affix-combobox">
      <label className="visually-hidden" htmlFor={inputId}>
        {label}
      </label>
      <input
        id={inputId}
        type="text"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        value={state.query}
        placeholder={STRINGS.combobox.placeholder}
        aria-autocomplete="list"
        aria-expanded={listShown}
        aria-controls={listId}
        aria-activedescendant={active >= 0 ? comboboxOptionId(id, active) : undefined}
        onChange={(e) => onEvent({ type: 'input', text: e.target.value })}
        onFocus={() => onEvent({ type: 'focus' })}
        onBlur={() => onEvent({ type: 'blur' })}
        onKeyDown={(e) => {
          if (onEvent({ type: 'key', key: e.key })) e.preventDefault();
        }}
      />
      <ul id={listId} role="listbox" aria-label={label} hidden={!listShown} onMouseDown={keepFocus}>
        {listShown &&
          matches.map((name, i) => (
            <li
              key={name}
              id={comboboxOptionId(id, i)}
              role="option"
              aria-selected={i === active}
              onMouseDown={keepFocus}
              onClick={() => onEvent({ type: 'select', name })}
            >
              {matchRanges(name, state.query).map((s, k) => (
                <Fragment key={k}>{s.match ? <mark>{s.text}</mark> : s.text}</Fragment>
              ))}
            </li>
          ))}
      </ul>
      {state.open && matches.length === 0 && <p className="combobox-empty">{STRINGS.combobox.noMatches}</p>}
    </div>
  );
}

/**
 * The view's event handler over a state: steps the combobox, stores the new
 * state, reports an added name and answers whether to prevent the default.
 */
export function comboboxHandler(
  state: ComboboxState,
  matches: readonly string[],
  setState: (state: ComboboxState) => void,
  onAdd: (affix: string) => void,
): (event: ComboboxEvent) => boolean {
  return (event) => {
    const step = comboboxStep(state, event, matches);
    setState(step.state);
    if (step.add !== null) onAdd(step.add);
    return step.preventDefault;
  };
}

export interface AffixComboboxProps {
  /** Accessible label of the field, e.g. "Добавить свойство". */
  label: string;
  /** The affix names it offers (already filtered to what is legal here). */
  options: readonly string[];
  /** The player picked an affix to add. */
  onAdd: (affix: string) => void;
}

/** Adds an affix: one autocomplete field over the legal affix names. */
export function AffixCombobox({ label, options, onAdd }: AffixComboboxProps) {
  const id = useId();
  const [state, setState] = useState(COMBOBOX_INITIAL);
  const matches = searchAffixes(options, state.query);
  const active = shownActive(state, matches);

  useEffect(() => {
    if (active >= 0) document.getElementById(comboboxOptionId(id, active))?.scrollIntoView({ block: 'nearest' });
  }, [id, active]);

  return <AffixComboboxView id={id} label={label} state={state} matches={matches} onEvent={comboboxHandler(state, matches, setState, onAdd)} />;
}
