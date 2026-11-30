import type { ActionView, ProgressView, ReportOutcomeAction, ResultView } from '../viewModel.ts';
import { STRINGS } from '../strings.ru.ts';
import { KeptMark } from './KeptMark.tsx';
import { ProgressStatus } from './ProgressStatus.tsx';

export interface OutcomeButtonsProps {
  next: ActionView;
  /**
   * One click on an outcome's button reports it. The second click of a
   * double-click, and the repeats of a held key, are ignored: a followed step
   * renders at once, so they would land on the next step's buttons and report
   * an outcome nobody saw.
   */
  onOutcome: (action: ReportOutcomeAction) => void;
}

/** What happened in game: one button per outcome, grouped by the row it changes, each with its estimated chance. */
export function OutcomeButtons({ next, onOutcome }: OutcomeButtonsProps) {
  return (
    <div className="outcomes" role="group" aria-labelledby="outcomes-heading">
      <h3 id="outcomes-heading">{STRINGS.next.outcomesHeading}</h3>
      <p className="hint">{STRINGS.next.outcomesHint}</p>
      {next.outcomeGroups.map((g) => (
        <div key={g.key} className="outcome-group" role="group" aria-label={g.label}>
          <p className="outcome-group-label">{g.label}</p>
          <div className="outcome-buttons">
            {g.outcomes.map((o) => (
              <button
                key={o.key}
                type="button"
                className="outcome"
                onClick={(e) => {
                  if (e.detail > 1) return;
                  onOutcome(o.action);
                }}
                onKeyDown={(e) => {
                  // A held key repeats the click on the next step's button, which keeps focus.
                  if (e.repeat) e.preventDefault();
                }}
              >
                <span className="outcome-text">{o.text}</span> <span className="outcome-chance">{o.chance}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export interface NextActionProps {
  view: ResultView;
  onOutcome: (action: ReportOutcomeAction) => void;
  /** The confirming solve's progress, with the confirming text; without it, that text alone is shown while it runs. */
  confirming?: ProgressView | null;
  /** Cancels the confirming solve of a followed step. */
  onCancel: () => void;
}

/** The next step as the primary card: what to do, the rows it can change, its safety and the outcome buttons. */
export function NextAction({ view, onOutcome, confirming = null, onCancel }: NextActionProps) {
  const next = view.next;
  if (next === null) return null;
  return (
    <section className="next-action card" aria-labelledby="next-heading">
      <h2 id="next-heading">{STRINGS.next.heading}</h2>
      {view.confirming !== null && (
        <ProgressStatus view={confirming ?? { text: view.confirming, detail: null, cancel: false }} className="plan-confirming" onCancel={onCancel} />
      )}
      <p className="action-title">
        <strong>{next.title}</strong> — {next.detail}
      </p>
      {next.expectedEnchants !== null && (
        <p>
          {STRINGS.next.enchantsExpected}: {next.expectedEnchants}
        </p>
      )}

      <h3>{STRINGS.next.touchesHeading}</h3>
      {next.touches.length === 0 ? (
        <p>{next.touchesNone}</p>
      ) : (
        <ul className="touches">
          {next.touches.map((t, i) => (
            <li key={i} className={t.kept ? 'kept' : undefined}>
              {t.kept && <KeptMark />}
              {t.text}
            </li>
          ))}
        </ul>
      )}

      <div className={next.safe ? 'safety safe' : 'safety unsafe'}>
        <p>
          <span aria-hidden="true">{next.safe ? '✔ ' : '⚠ '}</span>
          {next.safety[0]}
        </p>
        {next.safety.length > 1 && (
          <ul>
            {next.safety.slice(1).map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        )}
      </div>

      <OutcomeButtons next={next} onOutcome={onOutcome} />

      {view.materials !== null && (
        <details className="materials-details">
          <summary>{STRINGS.next.materialsHeading}</summary>
          <dl className="materials">
            {view.materials.map((m) => (
              <div key={m.label}>
                <dt>{m.label}</dt>
                <dd>{m.value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}

      {view.route.length > 0 && (
        <details className="route">
          <summary>{STRINGS.next.routeHeading}</summary>
          <ol>
            {view.route.map((s, i) => (
              <li key={i}>
                {s.text}
                {s.repeats && <span className="hint"> ({STRINGS.next.repeat})</span>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
