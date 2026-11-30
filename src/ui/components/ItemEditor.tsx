import type { Dispatch } from 'react';
import type { GameIndex } from '../../data/gameData.ts';
import { checkItemState } from '../../rules/state.ts';
import { MAX_ROWS, type ItemState, type Rarity, type Target } from '../../rules/types.ts';
import type { PlannerAction } from '../reducer.ts';
import { itemTypeLabel, RARITY_LABELS, stateProblemText, STRINGS } from '../strings.ru.ts';
import { affixListsView } from '../viewModel.ts';
import { AffixCombobox } from './AffixCombobox.tsx';
import { AffixRow } from './AffixRow.tsx';

export interface ItemBasicsProps {
  index: GameIndex;
  item: ItemState;
  dispatch: Dispatch<PlannerAction>;
}

const RARITIES: readonly Rarity[] = ['nonLegendary', 'legendary'];

/** One line above the lists: the item type and the rarity. */
export function ItemBasics({ index, item, dispatch }: ItemBasicsProps) {
  const full = item.rows.length >= MAX_ROWS;
  return (
    <div className="item-line">
      <div className="field">
        <label htmlFor="item-type">{STRINGS.item.itemType}</label>
        <select id="item-type" value={item.itemType} onChange={(e) => dispatch({ type: 'setItemType', itemType: e.target.value })}>
          {index.itemTypes.map((t) => (
            <option key={t.id} value={t.id}>
              {`${itemTypeLabel(t.id, t.name)} (${t.name})`}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="item-rarity">{STRINGS.item.rarity}</label>
        <select
          id="item-rarity"
          value={item.rarity}
          aria-describedby="item-rarity-hint"
          onChange={(e) => dispatch({ type: 'setRarity', rarity: e.target.value as Rarity })}
        >
          {RARITIES.map((r) => (
            <option key={r} value={r} disabled={r === 'nonLegendary' && full}>
              {RARITY_LABELS[r]}
            </option>
          ))}
        </select>
      </div>
      <p id="item-rarity-hint" className="hint">
        {STRINGS.item.rarityHint}
      </p>
    </div>
  );
}

export interface ItemEditorProps {
  index: GameIndex;
  item: ItemState;
  target: Target;
  dispatch: Dispatch<PlannerAction>;
}

/** The left list: the affixes the item has now, kept ones marked, each with its enchanted toggle. */
export function ItemEditor({ index, item, target, dispatch }: ItemEditorProps) {
  const list = affixListsView(index, { item, target }).current;
  const problems = checkItemState(index, item);

  return (
    <section className="column affix-list item-editor" aria-labelledby="item-heading">
      <h2 id="item-heading">{STRINGS.item.heading}</h2>
      {list.rows.length === 0 ? (
        <p className="empty">{STRINGS.item.noRows}</p>
      ) : (
        <ul className="rows">
          {list.rows.map((row) => (
            <AffixRow key={row.key} row={row} removeLabel={STRINGS.item.removeRowLabel(row.affix)} onRemove={() => dispatch({ type: 'removeRow', index: row.index })}>
              <label title={STRINGS.item.enchantedTitle} className="toggle enchanted-toggle">
                <input type="checkbox" checked={row.enchanted} onChange={() => dispatch({ type: 'toggleEnchanted', index: row.index })} />
                {STRINGS.item.enchanted}
              </label>
            </AffixRow>
          ))}
        </ul>
      )}

      {list.full ? (
        <p className="hint">{STRINGS.item.full}</p>
      ) : (
        <AffixCombobox label={STRINGS.item.addRow} options={list.addOptions} onAdd={(affix) => dispatch({ type: 'addRow', affix })} />
      )}

      {problems.length > 0 && (
        <ul className="problems" role="alert">
          {problems.map((p, i) => (
            <li key={i}>{stateProblemText(p)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
