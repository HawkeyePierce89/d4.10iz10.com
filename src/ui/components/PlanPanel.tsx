import type { GameIndex } from '../../data/gameData.ts';
import type { PlanStatus } from '../planFlow.ts';
import { STRINGS } from '../strings.ru.ts';
import { progressView, resultView, type MaterialLine, type ResultView } from '../viewModel.ts';
import { ProgressStatus } from './ProgressStatus.tsx';
import { StrategyList } from './StrategyList.tsx';
import { VerdictPanel } from './VerdictPanel.tsx';

/** The planning controls: cancelling the running request and running a cancelled one again. */
export interface PlanControls {
  /** Milliseconds the running request has run; 0 when none runs. */
  elapsedMs: number;
  onCancel: () => void;
  /** Runs the cancelled main solve again. */
  onRetry: () => void;
  /** Runs the cancelled dependence check again. */
  onRetryDependence: () => void;
}

export interface PlanPanelProps extends PlanControls {
  index: GameIndex;
  status: PlanStatus;
}

function MaterialsDetail({ lines }: { lines: readonly MaterialLine[] }) {
  return (
    <details className="materials-details">
      <summary>{STRINGS.materials.detailHeading}</summary>
      <dl className="materials">
        {lines.map((m) => (
          <div key={m.label}>
            <dt>{m.label}</dt>
            <dd>{m.value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** The printed route under the verdict: the list, the materials, the re-plan line, and the at-hand risky list of a safe-if-you-farm result. Hook-free. */
export function RoutePanel({ view }: { view: ResultView }) {
  if (view.list === null) return null;
  const alt = view.alternative;
  return (
    <section className="route-plan" aria-labelledby="plan-heading">
      <h2 id="plan-heading">{STRINGS.list.heading}</h2>
      <StrategyList view={view.list} />
      {view.materialsLine !== null && <p className="materials-line">{view.materialsLine}</p>}
      {view.materials !== null && <MaterialsDetail lines={view.materials} />}
      {view.replan !== null && <p className="hint replan">{view.replan}</p>}
      {alt !== null && (
        <details className="alternative">
          <summary>{alt.heading}</summary>
          <StrategyList view={alt.list} />
          <p className="materials-line">{alt.materialsLine}</p>
        </details>
      )}
    </section>
  );
}

/** The plan for the current item: the verdict line and what belongs to it, then the numbered list. */
export function PlanPanel({ index, status, elapsedMs, onCancel, onRetry, onRetryDependence }: PlanPanelProps) {
  if (status.kind === 'noTarget') return <p className="plan-status">{STRINGS.verdict.noTarget}</p>;
  if (status.kind === 'solving') return <ProgressStatus view={progressView(status.progress, elapsedMs, 'solve')} className="plan-status" onCancel={onCancel} />;
  if (status.kind === 'cancelled') {
    return (
      <div className="plan-status plan-cancelled">
        <p role="status">{STRINGS.verdict.cancelled}</p>
        <button type="button" className="plan-retry" onClick={onRetry}>
          {STRINGS.verdict.retry}
        </button>
      </div>
    );
  }
  if (status.kind === 'error') return <p className="plan-status problems" role="alert">{status.message}</p>;
  const view = resultView(index, status.result, status);
  const dependence = status.dependencePending ? progressView(status.dependenceProgress, elapsedMs, 'dependence') : null;
  return (
    <div className="plan">
      <VerdictPanel view={view} dependence={dependence} onCancel={onCancel} onRetryDependence={onRetryDependence} />
      <RoutePanel view={view} />
    </div>
  );
}
