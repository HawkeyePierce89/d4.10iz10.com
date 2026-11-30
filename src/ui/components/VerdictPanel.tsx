import { progressView, type BadgeView, type ProgressView, type ResultView } from '../viewModel.ts';
import { STRINGS } from '../strings.ru.ts';
import { ProgressStatus } from './ProgressStatus.tsx';

/** A verdict badge: a glyph and a text label, so states differ without colour. */
export function Badge({ badge }: { badge: BadgeView }) {
  return (
    <span className={`badge badge-${badge.kind}`} data-verdict={badge.kind}>
      <span className="badge-glyph" aria-hidden="true">
        {badge.glyph}
      </span>{' '}
      <span className="badge-label">{badge.label}</span>
    </span>
  );
}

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
  /** The running dependence check's progress; without it, its short text alone is shown while it runs. */
  dependence?: ProgressView | null;
  onCancel: () => void;
  onRetryDependence: () => void;
}

/** The verdict: one line (glyph, label, meaning), then what the player must know about it. */
export function VerdictPanel({ view, dependence = null, onCancel, onRetryDependence }: VerdictPanelProps) {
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
      {view.dependsOnBadge !== null && (
        <p className="badges">
          <Badge badge={view.dependsOnBadge} />
        </p>
      )}
      {view.successChance !== null && <p>{view.successChance}</p>}
      {view.noRecipe !== null && <p className="no-recipe">{view.noRecipe}</p>}
      {view.reference !== null && <p className="reference">{view.reference}</p>}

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

      {view.dependencePending !== null && (
        <ProgressStatus view={dependence ?? progressView(null, 0, 'dependence')} className="hint dependence-pending" onCancel={onCancel} />
      )}

      {view.dependenceCancelled !== null && (
        <div className="hint dependence-cancelled">
          <p role="status">{view.dependenceCancelled}</p>
          <button type="button" className="dependence-retry" onClick={onRetryDependence}>
            {STRINGS.verdict.retryDependence}
          </button>
        </div>
      )}

      {view.dependsOn.length > 0 && (
        <div className="depends">
          <p>{STRINGS.verdict.dependsHeading}</p>
          <List items={view.dependsOn} />
        </div>
      )}

      {view.estimateAssumptions.length > 0 && (
        <p className="hint">
          {STRINGS.verdict.estimatesNote} {view.estimateAssumptions.join(', ')}.
        </p>
      )}
    </section>
  );
}
