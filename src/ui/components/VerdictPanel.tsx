import type { ResultView } from '../viewModel.ts';
import { STRINGS } from '../strings.ru.ts';

function List({ items, className }: { items: readonly string[]; className?: string }) {
  return (
    <ul className={className}>
      {items.map((text, i) => (
        <li key={i}>{text}</li>
      ))}
    </ul>
  );
}

export interface VerdictPanelProps {
  view: ResultView;
}

/**
 * The verdict: one line (glyph, label, meaning), then what the player must do
 * about it (prisms to farm, a cost warning, a shortfall). The chance, the
 * reference route and the unconfirmed rules a result depends on are not
 * shown: the list's risky steps carry their own marks.
 */
export function VerdictPanel({ view }: VerdictPanelProps) {
  const { line } = view;
  return (
    <section className="verdict" aria-labelledby="verdict-heading">
      <h2 id="verdict-heading" className="visually-hidden">
        {STRINGS.verdict.heading}
      </h2>
      <p className={`verdict-line verdict-${line.kind}`} data-verdict={line.kind}>
        <span className="verdict-glyph" aria-hidden="true">
          {line.glyph}
        </span>{' '}
        <strong className="verdict-label">{line.label}.</strong> <span className="verdict-text">{line.text}</span>
      </p>
      {view.noRecipe !== null && <p className="no-recipe">{view.noRecipe}</p>}

      {view.reasons.length > 0 && (
        <>
          <h3>{STRINGS.verdict.reasonsHeading}</h3>
          <List items={view.reasons} />
        </>
      )}

      {view.farm.length > 0 && (
        <div className="farm">
          <p>{view.verdict === 'safeNeedsPrisms' ? STRINGS.verdict.farmHeading : STRINGS.verdict.riskyFarm}</p>
          <List items={view.farm} />
          {view.farmAlternatives.length > 0 && (
            <>
              <p className="hint">{STRINGS.verdict.farmAlternatives}</p>
              <List items={view.farmAlternatives} className="hint" />
            </>
          )}
        </div>
      )}

      {view.costWarning !== null && (
        <div className="warning cost-warning" role="status">
          <p>
            <span aria-hidden="true">⚠ </span>
            {view.costWarning.text}
          </p>
          <p>{view.costWarning.cheaperHeading}</p>
          {view.costWarning.cheaper.length > 0 && <List items={view.costWarning.cheaper} />}
        </div>
      )}

      {view.shortfalls.length > 0 && (
        <div className="warning shortfall" role="status">
          <p>
            <span aria-hidden="true">⚠ </span>
            {STRINGS.verdict.shortfallHeading}
          </p>
          <List items={view.shortfalls.map((s) => s.text)} />
        </div>
      )}
    </section>
  );
}
