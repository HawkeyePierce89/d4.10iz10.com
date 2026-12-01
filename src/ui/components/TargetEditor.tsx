import type { Dispatch } from 'react';
import type { GameIndex } from '../../data/gameData.ts';
import type { ItemState, Target } from '../../rules/types.ts';
import type { PlannerAction } from '../reducer.ts';
import { STRINGS } from '../strings.en.ts';
import { affixListsView } from '../viewModel.ts';
import { AffixCombobox } from './AffixCombobox.tsx';
import { AffixRow } from './AffixRow.tsx';

export interface TargetEditorProps {
  index: GameIndex;
  item: ItemState;
  target: Target;
  dispatch: Dispatch<PlannerAction>;
}

/** The right list: the affixes wanted, kept ones marked. */
export function TargetEditor({ index, item, target, dispatch }: TargetEditorProps) {
  const list = affixListsView(index, { item, target }).wanted;

  return (
    <section className="column affix-list target-editor" aria-labelledby="target-heading">
      <h2 id="target-heading">{STRINGS.target.heading}</h2>
      {list.rows.length === 0 ? (
        <p className="empty">{STRINGS.target.noAffixes}</p>
      ) : (
        <ul className="rows">
          {list.rows.map((row) => (
            <AffixRow key={row.key} row={row} removeLabel={STRINGS.target.removeAffixLabel(row.affix)} onRemove={() => dispatch({ type: 'removeTargetAffix', index: row.index })} />
          ))}
        </ul>
      )}

      {list.full ? (
        <p className="hint">{STRINGS.target.full}</p>
      ) : (
        <AffixCombobox label={STRINGS.target.addAffix} options={list.addOptions} onAdd={(affix) => dispatch({ type: 'addTargetAffix', affix })} />
      )}
      <p className="hint">{STRINGS.target.hint}</p>
    </section>
  );
}
