import type { Dispatch } from 'react';
import type { GameIndex } from '../../data/gameData.ts';
import type { Assumptions } from '../../rules/types.ts';
import type { InventoryInput, PlannerAction } from '../reducer.ts';
import { STRINGS } from '../strings.ru.ts';
import { parseCountInput, prismCountsView, settingsView } from '../viewModel.ts';

export interface SettingsProps {
  index: GameIndex;
  assumptions: Assumptions;
  inventory: InventoryInput;
  dispatch: Dispatch<PlannerAction>;
}

/** The unverified rules, each with its description and default, and the optional prism counts. */
export function Settings({ index, assumptions, inventory, dispatch }: SettingsProps) {
  return (
    <section className="column settings" aria-labelledby="settings-heading">
      <h2 id="settings-heading">{STRINGS.settings.heading}</h2>

      <h3>{STRINGS.settings.assumptionsHeading}</h3>
      <p className="hint">{STRINGS.settings.assumptionsHint}</p>
      {settingsView(assumptions).map((a) => (
        <fieldset key={a.id} className="assumption">
          <legend>{a.label}</legend>
          <p className="hint">
            {a.description} {a.effect}; {a.defaultLabel}.
          </p>
          {a.choices.map((c) => (
            <label key={c.key} className="toggle">
              <input
                type="radio"
                name={`assumption-${a.id}`}
                value={c.key}
                checked={c.selected}
                onChange={() => dispatch({ type: 'setAssumption', id: a.id, value: c.value })}
              />
              {c.isDefault ? `${c.label} (${STRINGS.settings.default})` : c.label}
            </label>
          ))}
        </fieldset>
      ))}

      <h3>{STRINGS.settings.prismsHeading}</h3>
      <p className="hint">{STRINGS.settings.prismsHint}</p>
      <div className="prism-counts">
        {prismCountsView(index, inventory).map((p) => (
          <div key={p.id} className="field">
            <label htmlFor={`prism-${p.id}`}>{p.name}</label>
            <input
              id={`prism-${p.id}`}
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              placeholder={STRINGS.settings.prismCount}
              value={p.value}
              onChange={(e) => dispatch({ type: 'setPrismCount', prism: p.id, count: parseCountInput(e.target.value) })}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
