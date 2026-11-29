import { STRINGS } from '../strings.ru.ts';

/** The mark of a kept affix (in both lists): a lock glyph and a visually hidden label. */
export function KeptMark() {
  return (
    <span className="kept-mark" title={STRINGS.lists.keptTitle}>
      <span aria-hidden="true">🔒 </span>
      <span className="visually-hidden">{`${STRINGS.lists.kept}: `}</span>
    </span>
  );
}
