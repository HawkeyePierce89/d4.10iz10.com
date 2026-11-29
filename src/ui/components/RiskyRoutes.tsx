import type { ResultView } from '../viewModel.ts';
import { STRINGS } from '../strings.ru.ts';

/** The risky routes, best first, each with the rows its steps can hit; collapsed below the next step. */
export function RiskyRoutes({ view }: { view: ResultView }) {
  if (view.routes.length === 0) return null;
  return (
    <details className="risky-routes">
      <summary>
        <h2 className="summary-heading">
          {view.routesHeading} {STRINGS.routes.count(view.routes.length)}
        </h2>
      </summary>
      <ol>
        {view.routes.map((r) => (
          <li key={r.rank} className="route-item">
            <p>
              <strong>{r.title}</strong>
            </p>
            <p>
              <span aria-hidden="true">⚠ </span>
              {r.loss}; {r.success}
            </p>
            <details>
              <summary>{STRINGS.next.routeHeading}</summary>
              <ol>
                {r.steps.map((s, i) => (
                  <li key={i}>
                    {s.text}
                    {s.repeats && <span className="hint"> ({STRINGS.next.repeat})</span>}
                    {s.keptHits.length > 0 && (
                      <ul>
                        {s.keptHits.map((h, j) => (
                          <li key={j}>{h}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ol>
              <dl className="materials">
                {r.materials.map((m) => (
                  <div key={m.label}>
                    <dt>{m.label}</dt>
                    <dd>{m.value}</dd>
                  </div>
                ))}
              </dl>
            </details>
          </li>
        ))}
      </ol>
    </details>
  );
}
