import type { GameIndex } from '../../data/gameData.ts';
import type { PlanStatus } from '../planFlow.ts';
import type { PlannerState } from '../reducer.ts';
import { STRINGS } from '../strings.ru.ts';
import { progressView, resultView, type ReportOutcomeAction } from '../viewModel.ts';
import { NextAction } from './NextAction.tsx';
import { ProgressStatus } from './ProgressStatus.tsx';
import { RiskyRoutes } from './RiskyRoutes.tsx';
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
  state: PlannerState;
  status: PlanStatus;
  /** The player reported an outcome of the shown next step: the action that reports it. */
  onOutcome: (action: ReportOutcomeAction) => void;
}

/** The plan for the current item: the verdict line, the next step with its outcome buttons, then the risky routes. */
export function PlanPanel({ index, state, status, onOutcome, elapsedMs, onCancel, onRetry, onRetryDependence }: PlanPanelProps) {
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
  const view = resultView(index, state, status.result, status);
  // The confirming solve and the dependence check never run together: the
  // check starts once the solve answers, so while it confirms, the elapsed
  // time, the progress and the Cancel button are the confirming solve's.
  const dependence = status.dependencePending && !status.confirming ? progressView(status.dependenceProgress, elapsedMs, 'dependence') : null;
  const confirming = view.confirming !== null ? { ...progressView(status.confirmingProgress, elapsedMs, 'solve'), text: view.confirming } : null;
  return (
    <div className="plan">
      {view.changed !== null && (
        <p className="warning plan-changed" role="alert">
          <span aria-hidden="true">⚠ </span>
          {view.changed}
        </p>
      )}
      <VerdictPanel view={view} dependence={dependence} onCancel={onCancel} onRetryDependence={onRetryDependence} />
      <NextAction view={view} onOutcome={onOutcome} confirming={confirming} onCancel={onCancel} />
      <RiskyRoutes view={view} />
    </div>
  );
}
