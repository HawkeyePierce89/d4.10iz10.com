import { useId, useState } from 'react';
import { searchAffixes } from '../affixOptions.ts';
import { STRINGS } from '../strings.ru.ts';

export interface AffixPickerProps {
  /** Accessible label of the picker, e.g. "Свойство 1". */
  label: string;
  /** The affix names it offers (already filtered to what is legal here). */
  options: readonly string[];
  /** The current affix, or null for an empty picker. It is always listed. */
  value: string | null;
  onChange: (affix: string) => void;
}

/** A search box over a list of affix names, with the matches in a select. */
export function AffixPicker({ label, options, value, onChange }: AffixPickerProps) {
  const id = useId();
  const [query, setQuery] = useState('');
  const matches = searchAffixes(options, query);
  const listed = value !== null && !matches.includes(value) ? [value, ...matches] : matches;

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
        value={value ?? ''}
        onChange={(e) => {
          if (e.target.value !== '') {
            onChange(e.target.value);
            setQuery('');
          }
        }}
      >
        <option value="">{matches.length === 0 ? STRINGS.picker.noMatches : STRINGS.picker.choose}</option>
        {listed.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}
