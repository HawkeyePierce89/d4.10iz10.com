import type { GameIndex } from '../../data/gameData.ts';
import type { NextStep } from '../../solver/types.ts';
import type { PlanStatus } from '../planFlow.ts';
import type { PlannerState } from '../reducer.ts';
import { STRINGS } from '../strings.ru.ts';
import { resultView, type OutcomeView } from '../viewModel.ts';
import { NextAction } from './NextAction.tsx';
import { OutcomePicker } from './OutcomePicker.tsx';
import { RiskyRoutes } from './RiskyRoutes.tsx';
import { VerdictPanel } from './VerdictPanel.tsx';

export interface PlanPanelProps {
  index: GameIndex;
  state: PlannerState;
  status: PlanStatus;
  /** The player reported an outcome of the shown next step. */
  onOutcome: (outcome: OutcomeView, next: NextStep) => void;
}

/** The plan for the current item: the verdict, the next action, outcome reporting and the risky routes. */
export function PlanPanel({ index, state, status, onOutcome }: PlanPanelProps) {
  if (status.kind === 'noTarget') return <p className="plan-status">{STRINGS.verdict.noTarget}</p>;
  if (status.kind === 'solving') return <p className="plan-status" aria-busy="true">{STRINGS.verdict.solving}</p>;
  if (status.kind === 'error') return <p className="plan-status problems" role="alert">{status.message}</p>;
  const view = resultView(index, state, status.result, status);
  const { next } = status.result;
  return (
    <div className="plan">
      {view.changed !== null && (
        <p className="warning plan-changed" role="alert">
          <span aria-hidden="true">⚠ </span>
          {view.changed}
        </p>
      )}
      <VerdictPanel view={view} />
      <NextAction view={view} />
      {view.next !== null && next !== null && (
        <OutcomePicker key={JSON.stringify([state.item, next])} outcomes={view.next.outcomes} onApply={(o) => onOutcome(o, next)} />
      )}
      <RiskyRoutes view={view} />
    </div>
  );
}
