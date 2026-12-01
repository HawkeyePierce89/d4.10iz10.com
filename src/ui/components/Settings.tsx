import type { Dispatch } from 'react';
import type { GameIndex } from '../../data/gameData.ts';
import type { Assumptions } from '../../rules/types.ts';
import type { InventoryInput, PlannerAction } from '../reducer.ts';
import { STRINGS } from '../strings.en.ts';
import { advancedView, footerView, parseCountInput, prismCountsView, settingsView } from '../viewModel.ts';
import { Icon } from './Icon.tsx';

export interface SettingsProps {
  index: GameIndex;
  assumptions: Assumptions;
  inventory: InventoryInput;
  dispatch: Dispatch<PlannerAction>;
}

/** The optional prism counts and the unverified rules, each with its description and default. */
export function Settings({ index, assumptions, inventory, dispatch }: SettingsProps) {
  return (
    <div className="settings">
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
    </div>
  );
}

/**
 * The collapsed Advanced section: the prism counts, the unverified rules and
 * the data footer. Its summary shows a notice when a setting is not at its
 * default, so a changed setting is never hidden.
 */
export function Advanced(props: SettingsProps) {
  const view = advancedView(props.assumptions, props.inventory);
  const footer = footerView(props.index);
  return (
    <details className="advanced">
      <summary>
        <Icon name="chevron-right" className="toggle-chevron" />
        <h2 className="summary-heading">{view.heading}</h2>
        {view.notice !== null && (
          <span className="advanced-notice">
            <span aria-hidden="true">● </span>
            {view.notice}
          </span>
        )}
      </summary>
      <div className="advanced-body">
        <p className="hint">{STRINGS.advanced.hint}</p>
        <Settings {...props} />
        <footer className="app-footer">
          {STRINGS.footer.data}: {STRINGS.footer.build} {footer.build}, {STRINGS.footer.commit} <code>{footer.commit}</code> ({footer.repo})
        </footer>
      </div>
    </details>
  );
}
