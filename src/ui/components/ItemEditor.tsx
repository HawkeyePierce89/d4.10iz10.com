import type { Dispatch } from 'react';
import type { GameIndex } from '../../data/gameData.ts';
import { checkItemState } from '../../rules/state.ts';
import { MAX_ROWS, type ItemState, type Rarity } from '../../rules/types.ts';
import { legalAffixNames } from '../affixOptions.ts';
import type { PlannerAction, RowFlag } from '../reducer.ts';
import { itemTypeLabel, RARITY_LABELS, stateProblemText, STRINGS } from '../strings.ru.ts';
import { AffixPicker } from './AffixPicker.tsx';

export interface ItemEditorProps {
  index: GameIndex;
  item: ItemState;
  dispatch: Dispatch<PlannerAction>;
}

const RARITIES: readonly Rarity[] = ['nonLegendary', 'legendary'];

const FLAGS: readonly { flag: RowFlag; label: string; title: string }[] = [
  { flag: 'ga', label: STRINGS.item.ga, title: STRINGS.item.gaTitle },
  { flag: 'enchanted', label: STRINGS.item.enchanted, title: STRINGS.item.enchantedTitle },
  { flag: 'manualProtect', label: STRINGS.item.protect, title: STRINGS.item.protectTitle },
];

/** The left column: item type, rarity and the item's rows. */
export function ItemEditor({ index, item, dispatch }: ItemEditorProps) {
  const used = item.rows.map((r) => r.affix);
  const problems = checkItemState(index, item);
  const full = item.rows.length >= MAX_ROWS;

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
        {item.rows.map((row, i) => (
          <li key={`${i}-${row.affix}`} className="row">
            <AffixPicker
              label={`${STRINGS.item.rowsHeading} ${i + 1}`}
              options={legalAffixNames(index, item.itemType, used.filter((a) => a !== row.affix))}
              value={row.affix}
              onChange={(affix) => dispatch({ type: 'setRowAffix', index: i, affix })}
            />
            <div className="row-flags">
              {FLAGS.map(({ flag, label, title }) => (
                <label key={flag} title={title} className="toggle">
                  <input type="checkbox" checked={row[flag]} onChange={() => dispatch({ type: 'toggleRowFlag', index: i, flag })} />
                  {label}
                </label>
              ))}
              <button type="button" onClick={() => dispatch({ type: 'removeRow', index: i })}>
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
            options={legalAffixNames(index, item.itemType, used)}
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
