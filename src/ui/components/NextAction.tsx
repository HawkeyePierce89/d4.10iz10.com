import type { ResultView } from '../viewModel.ts';
import { STRINGS } from '../strings.ru.ts';

/** The recommended next action, with its rows, outcomes, safety, warnings and the route's materials. */
export function NextAction({ view }: { view: ResultView }) {
  const next = view.next;
  if (next === null) return null;
  return (
    <section className="next-action" aria-labelledby="next-heading">
      <h2 id="next-heading">{STRINGS.next.heading}</h2>
      {view.confirming !== null && (
        <p className="plan-confirming" role="status" aria-busy="true">
          {view.confirming}
        </p>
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
        <p>{STRINGS.next.touchesNone}</p>
      ) : (
        <ul>
          {next.touches.map((t, i) => (
            <li key={i}>{t}</li>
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

      {next.readyWarnings.length > 0 && (
        <div className="warning ready-warning" role="status">
          <p>
            <span aria-hidden="true">⚠ </span>
            {STRINGS.next.readyHeading}:
          </p>
          <ul>
            {next.readyWarnings.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </div>
      )}

      <details className="outcomes">
        <summary>
          {STRINGS.next.outcomesHeading} ({next.outcomes.length})
        </summary>
        <ul>
          {next.outcomes.map((o) => (
            <li key={o.key}>
              {o.text}: {o.chance}
            </li>
          ))}
        </ul>
      </details>

      {view.materials !== null && (
        <>
          <h3>{STRINGS.next.materialsHeading}</h3>
          <dl className="materials">
            {view.materials.map((m) => (
              <div key={m.label}>
                <dt>{m.label}</dt>
                <dd>{m.value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}

      {view.laterReadyWarnings.length > 0 && (
        <details className="later-ready">
          <summary>{STRINGS.next.laterReadyHeading}</summary>
          <ul>
            {view.laterReadyWarnings.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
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
