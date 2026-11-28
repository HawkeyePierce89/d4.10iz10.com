import type { ResultView } from '../viewModel.ts';
import { STRINGS } from '../strings.ru.ts';

/** The risky routes, best first, each with the rows its steps can hit. */
export function RiskyRoutes({ view }: { view: ResultView }) {
  if (view.routes.length === 0) return null;
  return (
    <section className="risky-routes" aria-labelledby="routes-heading">
      <h2 id="routes-heading">{view.routesHeading}</h2>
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
                    {(s.protectedHits.length > 0 || s.readyHits.length > 0) && (
                      <ul>
                        {s.protectedHits.map((h, j) => (
                          <li key={`p${j}`}>{h}</li>
                        ))}
                        {s.readyHits.map((h, j) => (
                          <li key={`r${j}`}>{h}</li>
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
    </section>
  );
}
