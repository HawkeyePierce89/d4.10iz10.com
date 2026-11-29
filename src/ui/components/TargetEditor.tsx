import type { Dispatch } from 'react';
import type { GameIndex } from '../../data/gameData.ts';
import type { ItemState, Target } from '../../rules/types.ts';
import type { PlannerAction } from '../reducer.ts';
import { STRINGS } from '../strings.ru.ts';
import { affixListsView } from '../viewModel.ts';
import { AffixPicker } from './AffixPicker.tsx';
import { KeptMark } from './KeptMark.tsx';

export interface TargetEditorProps {
  index: GameIndex;
  item: ItemState;
  target: Target;
  dispatch: Dispatch<PlannerAction>;
}

/** The right column: the target affixes. */
export function TargetEditor({ index, item, target, dispatch }: TargetEditorProps) {
  const list = affixListsView(index, { item, target }).wanted;
  const full = list.full;

  return (
    <section className="column target-editor" aria-labelledby="target-heading">
      <h2 id="target-heading">{STRINGS.target.heading}</h2>
      <p className="hint">{STRINGS.target.hint}</p>

      {target.affixes.length === 0 && <p className="empty">{STRINGS.target.noAffixes}</p>}
      <ol className="rows">
        {list.rows.map((row) => (
          <li key={row.key} className={row.kept ? 'row kept' : 'row'}>
            <span className="affix-name">
              {row.kept && <KeptMark />}
              {row.affix}
            </span>
            <div className="row-flags">
              <button type="button" onClick={() => dispatch({ type: 'removeTargetAffix', index: row.index })}>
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
            options={list.addOptions}
            value={null}
            onChange={(affix) => dispatch({ type: 'addTargetAffix', affix })}
          />
        </div>
      )}
    </section>
  );
}
