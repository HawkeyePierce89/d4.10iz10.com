import type { ReactNode } from 'react';
import type { AffixRowView } from '../viewModel.ts';
import { Icon } from './Icon.tsx';
import { KeptMark } from './KeptMark.tsx';

export interface AffixRowProps {
  row: AffixRowView;
  /** Accessible label of the remove button, e.g. "Remove “Strength” from the item". */
  removeLabel: string;
  onRemove: () => void;
  /** Controls between the name and the remove button (the enchanted toggle). */
  children?: ReactNode;
}

/** One compact affix row of either list: the name (kept ones marked), extra controls, and a remove button. */
export function AffixRow({ row, removeLabel, onRemove, children }: AffixRowProps) {
  return (
    <li className={row.kept ? 'affix-row kept' : 'affix-row'}>
      <span className="affix-name">
        {row.kept && <KeptMark />}
        {row.affix}
      </span>
      {children}
      <button type="button" className="remove" aria-label={removeLabel} title={removeLabel} onClick={onRemove}>
        <Icon name="x" />
      </button>
    </li>
  );
}
