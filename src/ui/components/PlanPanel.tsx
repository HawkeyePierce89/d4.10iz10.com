import type { GameIndex } from '../../data/gameData.ts';
import type { PlanStatus } from '../planFlow.ts';
import type { PlannerState } from '../reducer.ts';
import { STRINGS } from '../strings.ru.ts';
import { resultView, type ReportOutcomeAction } from '../viewModel.ts';
import { NextAction } from './NextAction.tsx';
import { RiskyRoutes } from './RiskyRoutes.tsx';
import { VerdictPanel } from './VerdictPanel.tsx';

export interface PlanPanelProps {
  index: GameIndex;
  state: PlannerState;
  status: PlanStatus;
  /** The player reported an outcome of the shown next step: the action that reports it. */
  onOutcome: (action: ReportOutcomeAction) => void;
}

/** The plan for the current item: the verdict line, the next step with its outcome buttons, then the risky routes. */
export function PlanPanel({ index, state, status, onOutcome }: PlanPanelProps) {
  if (status.kind === 'noTarget') return <p className="plan-status">{STRINGS.verdict.noTarget}</p>;
  if (status.kind === 'solving') return <p className="plan-status" aria-busy="true">{STRINGS.verdict.solving}</p>;
  if (status.kind === 'cancelled') return <p className="plan-status">{STRINGS.verdict.cancelled}</p>;
  if (status.kind === 'error') return <p className="plan-status problems" role="alert">{status.message}</p>;
  const view = resultView(index, state, status.result, status);
  return (
    <div className="plan">
      {view.changed !== null && (
        <p className="warning plan-changed" role="alert">
          <span aria-hidden="true">⚠ </span>
          {view.changed}
        </p>
      )}
      <VerdictPanel view={view} />
      <NextAction view={view} onOutcome={onOutcome} />
      <RiskyRoutes view={view} />
    </div>
  );
}
