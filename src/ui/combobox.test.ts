import { describe, expect, it } from 'vitest';
import { COMBOBOX_INITIAL, comboboxStep, type ComboboxEvent, type ComboboxState } from './combobox.ts';

const MATCHES = ['Critical Strike Chance', 'Critical Strike Damage Multiplier', 'Vulnerable Damage Multiplier'];
const key = (k: string): ComboboxEvent => ({ type: 'key', key: k });
const at = (active: number, query = 'mult', open = true): ComboboxState => ({ query, open, active });

/** Runs events from a state over fixed matches, returning the final step's state and every add. */
function run(state: ComboboxState, events: ComboboxEvent[], matches: readonly string[] = MATCHES) {
  const adds: string[] = [];
  for (const event of events) {
    const step = comboboxStep(state, event, matches);
    if (step.add !== null) adds.push(step.add);
    state = step.state;
  }
  return { state, adds };
}

describe('comboboxStep: focus, input and blur', () => {
  it('opens on focus and keeps the query and active option', () => {
    expect(comboboxStep(COMBOBOX_INITIAL, { type: 'focus' }, MATCHES)).toEqual({ state: { query: '', open: true, active: -1 }, add: null, preventDefault: false });
    expect(comboboxStep(at(1, 'crit', false), { type: 'focus' }, MATCHES).state).toEqual(at(1, 'crit', true));
  });

  it('opens on input and resets the active option', () => {
    expect(comboboxStep(at(2, 'mu', false), { type: 'input', text: 'mult' }, MATCHES)).toEqual({ state: at(-1, 'mult', true), add: null, preventDefault: false });
  });

  it('closes on blur and clears the active option, keeping the query', () => {
    expect(comboboxStep(at(1, 'crit'), { type: 'blur' }, MATCHES)).toEqual({ state: at(-1, 'crit', false), add: null, preventDefault: false });
  });
});

describe('comboboxStep: arrows', () => {
  it('ArrowDown opens a closed list and moves to the first option, wrapping after the last', () => {
    const closed = at(-1, '', false);
    const first = comboboxStep(closed, key('ArrowDown'), MATCHES);
    expect(first).toEqual({ state: at(0, '', true), add: null, preventDefault: true });
    expect(run(closed, [key('ArrowDown'), key('ArrowDown'), key('ArrowDown')]).state.active).toBe(2);
    expect(run(closed, [key('ArrowDown'), key('ArrowDown'), key('ArrowDown'), key('ArrowDown')]).state.active).toBe(0);
  });

  it('ArrowUp opens a closed list and moves to the last option, wrapping before the first', () => {
    expect(comboboxStep(at(-1, '', false), key('ArrowUp'), MATCHES)).toEqual({ state: at(2, '', true), add: null, preventDefault: true });
    expect(comboboxStep(at(0), key('ArrowUp'), MATCHES).state.active).toBe(2);
    expect(comboboxStep(at(2), key('ArrowUp'), MATCHES).state.active).toBe(1);
  });

  it('opens with no active option when nothing matches', () => {
    expect(comboboxStep(at(-1, 'zzz', false), key('ArrowDown'), [])).toEqual({ state: at(-1, 'zzz', true), add: null, preventDefault: true });
    expect(comboboxStep(at(-1, 'zzz', false), key('ArrowUp'), []).state).toEqual(at(-1, 'zzz', true));
  });

  it('starts over from an active index the matches no longer hold', () => {
    expect(comboboxStep(at(5), key('ArrowDown'), MATCHES).state.active).toBe(0);
    expect(comboboxStep(at(5), key('ArrowUp'), MATCHES).state.active).toBe(2);
  });
});

describe('comboboxStep: Enter', () => {
  it('adds the active option, then clears the query and the active option', () => {
    expect(comboboxStep(at(1), key('Enter'), MATCHES)).toEqual({ state: at(-1, '', true), add: MATCHES[1], preventDefault: true });
  });

  it('adds the only match when there is exactly one, with no active option', () => {
    expect(comboboxStep(at(-1, 'vuln'), key('Enter'), ['Vulnerable Damage Multiplier'])).toEqual({
      state: at(-1, '', true),
      add: 'Vulnerable Damage Multiplier',
      preventDefault: true,
    });
  });

  it('adds the only match after Escape closed the list, which stays closed, and nothing with several', () => {
    const closed = comboboxStep(at(-1, 'vuln'), key('Escape'), ['Vulnerable Damage Multiplier']).state;
    expect(closed).toEqual(at(-1, 'vuln', false));
    expect(comboboxStep(closed, key('Enter'), ['Vulnerable Damage Multiplier'])).toEqual({
      state: at(-1, '', false),
      add: 'Vulnerable Damage Multiplier',
      preventDefault: true,
    });
    const severalClosed = comboboxStep(at(1), key('Escape'), MATCHES).state;
    expect(comboboxStep(severalClosed, key('Enter'), MATCHES).add).toBeNull();
  });

  it('adds nothing with no match, keeping the typed text', () => {
    const step = comboboxStep(at(-1, 'no such affix'), key('Enter'), []);
    expect(step.add).toBeNull();
    expect(step.state).toEqual(at(-1, 'no such affix'));
  });

  it('adds nothing with several matches and no active option', () => {
    const step = comboboxStep(at(-1), key('Enter'), MATCHES);
    expect(step.add).toBeNull();
    expect(step.state).toEqual(at(-1));
  });

  it('adds nothing for an active index the matches no longer hold', () => {
    expect(comboboxStep(at(3), key('Enter'), MATCHES).add).toBeNull();
  });

  it('adds through the keyboard alone: type, move down, Enter', () => {
    const { state, adds } = run(COMBOBOX_INITIAL, [{ type: 'focus' }, { type: 'input', text: 'mult' }, key('ArrowDown'), key('ArrowDown'), key('Enter')]);
    expect(adds).toEqual([MATCHES[1]]);
    expect(state).toEqual(at(-1, '', true));
  });
});

describe('comboboxStep: Escape and Tab', () => {
  it('Escape closes the list and keeps the query', () => {
    expect(comboboxStep(at(1, 'crit'), key('Escape'), MATCHES)).toEqual({ state: at(-1, 'crit', false), add: null, preventDefault: true });
  });

  it('Escape on a closed list leaves its default alone', () => {
    expect(comboboxStep(at(-1, 'crit', false), key('Escape'), MATCHES)).toEqual({ state: at(-1, 'crit', false), add: null, preventDefault: false });
  });

  it('Tab closes without adding and does not prevent default', () => {
    expect(comboboxStep(at(1, 'crit'), key('Tab'), MATCHES)).toEqual({ state: at(-1, 'crit', false), add: null, preventDefault: false });
    expect(comboboxStep(at(-1, 'vuln'), key('Tab'), ['Vulnerable Damage Multiplier']).add).toBeNull();
  });

  it('ignores other keys', () => {
    const state = at(1, 'crit');
    expect(comboboxStep(state, key('a'), MATCHES)).toEqual({ state, add: null, preventDefault: false });
    expect(comboboxStep(state, key('Home'), MATCHES)).toEqual({ state, add: null, preventDefault: false });
  });
});

describe('comboboxStep: select', () => {
  it('adds a name present in the matches and clears the query', () => {
    expect(comboboxStep(at(-1, 'crit'), { type: 'select', name: MATCHES[0]! }, MATCHES)).toEqual({ state: at(-1, '', true), add: MATCHES[0], preventDefault: false });
  });

  it('refuses a name outside the matches', () => {
    const state = at(0, 'crit');
    expect(comboboxStep(state, { type: 'select', name: 'Fire Resistance' }, MATCHES)).toEqual({ state, add: null, preventDefault: false });
    expect(comboboxStep(state, { type: 'select', name: 'crit' }, MATCHES).add).toBeNull();
  });
});

describe('comboboxStep: free text', () => {
  it('never adds typed text that is not an option', () => {
    const events: ComboboxEvent[] = [
      { type: 'focus' },
      { type: 'input', text: 'Critical' },
      key('Enter'),
      key('Tab'),
      { type: 'blur' },
      key('Escape'),
      { type: 'select', name: 'Critical' },
    ];
    expect(run(COMBOBOX_INITIAL, events, MATCHES.slice(0, 2)).adds).toEqual([]);
  });
});
