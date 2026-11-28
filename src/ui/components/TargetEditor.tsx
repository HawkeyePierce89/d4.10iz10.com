import type { Dispatch } from 'react';
import type { GameIndex } from '../../data/gameData.ts';
import { MAX_ROWS, type Target } from '../../rules/types.ts';
import { legalAffixNames } from '../affixOptions.ts';
import type { PlannerAction } from '../reducer.ts';
import { STRINGS } from '../strings.ru.ts';
import { AffixPicker } from './AffixPicker.tsx';

export interface TargetEditorProps {
  index: GameIndex;
  itemType: string;
  target: Target;
  dispatch: Dispatch<PlannerAction>;
}

/** The right column: the target affixes, each with a "must be GA" toggle. */
export function TargetEditor({ index, itemType, target, dispatch }: TargetEditorProps) {
  const used = target.affixes.map((t) => t.affix);
  const full = target.affixes.length >= MAX_ROWS;

  return (
    <section className="column target-editor" aria-labelledby="target-heading">
      <h2 id="target-heading">{STRINGS.target.heading}</h2>
      <p className="hint">{STRINGS.target.hint}</p>

      {target.affixes.length === 0 && <p className="empty">{STRINGS.target.noAffixes}</p>}
      <ol className="rows">
        {target.affixes.map((entry, i) => (
          <li key={`${i}-${entry.affix}`} className="row">
            <AffixPicker
              label={`${STRINGS.target.heading} ${i + 1}`}
              options={legalAffixNames(index, itemType, used.filter((a) => a !== entry.affix))}
              value={entry.affix}
              onChange={(affix) => dispatch({ type: 'setTargetAffix', index: i, affix })}
            />
            <div className="row-flags">
              <label title={STRINGS.target.mustBeGaTitle} className="toggle">
                <input type="checkbox" checked={entry.ga} onChange={() => dispatch({ type: 'toggleTargetGa', index: i })} />
                {STRINGS.target.mustBeGa}
              </label>
              <button type="button" onClick={() => dispatch({ type: 'removeTargetAffix', index: i })}>
                {STRINGS.target.removeAffix}
              </button>
            </div>
          </li>
        ))}
      </ol>

      {full ? (
        <p className="hint">{STRINGS.target.full}</p>
      ) : (
        <div className="add-row">
          <AffixPicker
            label={STRINGS.target.addAffix}
            options={legalAffixNames(index, itemType, used)}
            value={null}
            onChange={(affix) => dispatch({ type: 'addTargetAffix', affix })}
          />
        </div>
      )}
    </section>
  );
}
