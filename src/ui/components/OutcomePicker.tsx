import { useState } from 'react';
import type { OutcomeView } from '../viewModel.ts';
import { STRINGS } from '../strings.ru.ts';

export interface OutcomePickerProps {
  outcomes: readonly OutcomeView[];
  onApply: (outcome: OutcomeView) => void;
}

/** Report what happened in game: pick one of the outcomes the rules layer enumerates. */
export function OutcomePicker({ outcomes, onApply }: OutcomePickerProps) {
  const [selected, setSelected] = useState('');
  const chosen = outcomes.find((o) => o.key === selected);
  const groups: { group: string; items: OutcomeView[] }[] = [];
  for (const o of outcomes) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.group === o.group) last.items.push(o);
    else groups.push({ group: o.group, items: [o] });
  }
  const option = (o: OutcomeView) => (
    <option key={o.key} value={o.key}>
      {`${o.text}: ${o.chance}`}
    </option>
  );

  return (
    <section className="outcome-picker" aria-labelledby="outcome-heading">
      <h2 id="outcome-heading">{STRINGS.outcomePicker.heading}</h2>
      <p className="hint">{STRINGS.outcomePicker.hint}</p>
      <div className="field">
        <select aria-labelledby="outcome-heading" value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">{STRINGS.outcomePicker.choose}</option>
          {groups.map((g, i) =>
            g.group === '' ? (
              g.items.map(option)
            ) : (
              <optgroup key={i} label={g.group}>
                {g.items.map(option)}
              </optgroup>
            ),
          )}
        </select>
        <button
          type="button"
          disabled={chosen === undefined}
          onClick={() => {
            if (chosen === undefined) return;
            setSelected('');
            onApply(chosen);
          }}
        >
          {STRINGS.outcomePicker.apply}
        </button>
      </div>
    </section>
  );
}
