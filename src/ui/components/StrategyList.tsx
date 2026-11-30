import { STRINGS } from '../strings.ru.ts';
import type { ListItemView, StrategyView } from '../strategyView.ts';

/** One numbered item: what to do, on which affixes, how often, what counts as success, what to do otherwise. */
function StrategyItem({ item }: { item: ListItemView }) {
  const details = [item.repeat, item.optional].filter((d): d is string => d !== null);
  return (
    <li className={item.risk === null ? 'list-item' : 'list-item list-item-risky'} data-kind={item.kind}>
      <p className="list-item-line">
        {item.lead !== null && <>{item.lead}; {STRINGS.list.leadElse} </>}
        <strong className="list-action">{item.action}</strong>
        {item.affixes !== null && <>: <span className="list-affixes">{item.affixes}</span></>}
        {details.length > 0 && <span className="hint"> — {details.join(', ')}</span>}
        {item.aim !== null && <>; {item.aim}</>}
        {item.otherwise !== null && <>; {item.otherwise}</>}
        {item.until !== null && <>; {item.until}</>}
        .
      </p>
      {item.risk !== null && (
        <p className="warning list-risk">
          <span aria-hidden="true">⚠ </span>
          <span className="visually-hidden">{STRINGS.list.riskLabel}: </span>
          {item.risk}
        </p>
      )}
      {item.cases.length > 0 && (
        <>
          <p className="hint list-cases-note">{item.casesNote}</p>
          <ul className="list-cases">
            {item.cases.map((c, i) => (
              <li key={i} className={c.exception ? 'list-case list-case-exception' : 'list-case'}>
                {c.text}
              </li>
            ))}
          </ul>
        </>
      )}
    </li>
  );
}

/** The printed route: a numbered list, with nested lists for an item's cases, and the truncation line when the caps left anything out. Hook-free. */
export function StrategyList({ view }: { view: StrategyView }) {
  return (
    <>
      <ol className="strategy-list">
        {view.items.map((item, i) => (
          <StrategyItem key={i} item={item} />
        ))}
      </ol>
      {view.truncated !== null && (
        <p className="warning list-truncated" role="note">
          {view.truncated}
        </p>
      )}
    </>
  );
}
