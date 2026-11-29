import { useId, useState } from 'react';
import { searchAffixes } from '../affixOptions.ts';
import { STRINGS } from '../strings.ru.ts';

export interface AffixPickerProps {
  /** Accessible label of the picker, e.g. "Добавить свойство". */
  label: string;
  /** The affix names it offers (already filtered to what is legal here). */
  options: readonly string[];
  /** The player picked an affix to add. */
  onAdd: (affix: string) => void;
}

/** Adds an affix: a search box over the legal affix names, with the matches in a select. */
export function AffixPicker({ label, options, onAdd }: AffixPickerProps) {
  const id = useId();
  const [query, setQuery] = useState('');
  const matches = searchAffixes(options, query);

  return (
    <div className="affix-picker">
      <label className="visually-hidden" htmlFor={`${id}-search`}>
        {`${label}: ${STRINGS.picker.search}`}
      </label>
      <input
        id={`${id}-search`}
        type="search"
        value={query}
        placeholder={STRINGS.picker.searchPlaceholder}
        onChange={(e) => setQuery(e.target.value)}
      />
      <label className="visually-hidden" htmlFor={`${id}-select`}>
        {label}
      </label>
      <select
        id={`${id}-select`}
        value=""
        onChange={(e) => {
          if (e.target.value !== '') {
            onAdd(e.target.value);
            setQuery('');
          }
        }}
      >
        <option value="">{matches.length === 0 ? STRINGS.picker.noMatches : `${label}…`}</option>
        {matches.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}
