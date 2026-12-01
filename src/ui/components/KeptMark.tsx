import { STRINGS } from '../strings.en.ts';
import { Icon } from './Icon.tsx';

/** The mark of a kept affix (in both lists): a lock icon and a visually hidden label. */
export function KeptMark() {
  return (
    <span className="kept-mark" title={STRINGS.lists.keptTitle}>
      <Icon name="lock" size={14} />
      <span className="visually-hidden">{`${STRINGS.lists.kept}: `}</span>
    </span>
  );
}
