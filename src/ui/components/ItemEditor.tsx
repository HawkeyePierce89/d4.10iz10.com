import type { Dispatch } from 'react';
import type { GameIndex } from '../../data/gameData.ts';
import { checkItemState } from '../../rules/state.ts';
import type { ItemState, Rarity, Target } from '../../rules/types.ts';
import type { PlannerAction } from '../reducer.ts';
import { itemTypeLabel, RARITY_LABELS, stateProblemText, STRINGS } from '../strings.ru.ts';
import { affixListsView } from '../viewModel.ts';
import { AffixPicker } from './AffixPicker.tsx';
import { KeptMark } from './KeptMark.tsx';

export interface ItemEditorProps {
  index: GameIndex;
  item: ItemState;
  target: Target;
  dispatch: Dispatch<PlannerAction>;
}

const RARITIES: readonly Rarity[] = ['nonLegendary', 'legendary'];

/** The left column: item type, rarity and the item's rows. */
export function ItemEditor({ index, item, target, dispatch }: ItemEditorProps) {
  const list = affixListsView(index, { item, target }).current;
  const problems = checkItemState(index, item);
  const full = list.full;

  return (
    <section className="column item-editor" aria-labelledby="item-heading">
      <h2 id="item-heading">{STRINGS.item.heading}</h2>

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
        <select id="item-rarity" value={item.rarity} onChange={(e) => dispatch({ type: 'setRarity', rarity: e.target.value as Rarity })}>
          {RARITIES.map((r) => (
            <option key={r} value={r} disabled={r === 'nonLegendary' && full}>
              {RARITY_LABELS[r]}
            </option>
          ))}
        </select>
        <p className="hint">{STRINGS.item.rarityHint}</p>
      </div>

      <h3>{STRINGS.item.rowsHeading}</h3>
      {item.rows.length === 0 && <p className="empty">{STRINGS.item.noRows}</p>}
      <ol className="rows">
        {list.rows.map((row) => (
          <li key={row.key} className={row.kept ? 'row kept' : 'row'}>
            <span className="affix-name">
              {row.kept && <KeptMark />}
              {row.affix}
            </span>
            <div className="row-flags">
              <label title={STRINGS.item.enchantedTitle} className="toggle">
                <input type="checkbox" checked={row.enchanted} onChange={() => dispatch({ type: 'toggleEnchanted', index: row.index })} />
                {STRINGS.item.enchanted}
              </label>
              <button type="button" onClick={() => dispatch({ type: 'removeRow', index: row.index })}>
                {STRINGS.item.removeRow}
              </button>
            </div>
          </li>
        ))}
      </ol>

      {full ? (
        <p className="hint">{STRINGS.item.full}</p>
      ) : (
        <div className="add-row">
          <AffixPicker
            label={STRINGS.item.addRow}
            options={list.addOptions}
            value={null}
            onChange={(affix) => dispatch({ type: 'addRow', affix })}
          />
        </div>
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
