import type { VerdictKind } from '../../solver/types.ts';
import type { ResultView } from '../viewModel.ts';
import { STRINGS } from '../strings.en.ts';
import { Icon, type IconName } from './Icon.tsx';

/** Each verdict's icon, all distinct: with the label, the states differ without colour. */
export const VERDICT_ICONS: Readonly<Record<VerdictKind, IconName>> = {
  done: 'circle-check-big',
  safe: 'shield-check',
  safeNeedsPrisms: 'gem',
  risky: 'triangle-alert',
  impossible: 'circle-x',
};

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
 * The verdict banner: the verdict's icon, then one line (label, meaning) and
 * what the player must do about it (prisms to farm, a cost warning, a
 * shortfall). The chance, the reference route and the unconfirmed rules a
 * result depends on are not shown: the list's risky steps carry their own
 * marks. Hook-free.
 */
export function VerdictPanel({ view }: VerdictPanelProps) {
  const { line } = view;
  return (
    <section className={`verdict verdict-${line.kind}`} aria-labelledby="verdict-heading">
      <Icon name={VERDICT_ICONS[line.kind]} size={20} className="verdict-icon" />
      <div className="verdict-body">
        <h2 id="verdict-heading" className="visually-hidden">
          {STRINGS.verdict.heading}
        </h2>
        <p className="verdict-line" data-verdict={line.kind}>
          <strong className="verdict-label">{line.label}.</strong> <span className="verdict-text">{line.text}</span>
        </p>
        {view.noRecipe !== null && <p className="no-recipe">{view.noRecipe}</p>}

        {view.reasons.length > 0 && (
          <div className="reasons">
            <h3>{STRINGS.verdict.reasonsHeading}</h3>
            <List items={view.reasons} />
          </div>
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
            <p className="warning-line">
              <Icon name="triangle-alert" />
              <span>{view.costWarning.text}</span>
            </p>
            <p>{view.costWarning.cheaperHeading}</p>
            {view.costWarning.cheaper.length > 0 && <List items={view.costWarning.cheaper} />}
          </div>
        )}

        {view.shortfalls.length > 0 && (
          <div className="warning shortfall" role="status">
            <p className="warning-line">
              <Icon name="triangle-alert" />
              <span>{STRINGS.verdict.shortfallHeading}</span>
            </p>
            <List items={view.shortfalls.map((s) => s.text)} />
          </div>
        )}
      </div>
    </section>
  );
}
