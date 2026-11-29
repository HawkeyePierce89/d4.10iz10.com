import type { Dispatch } from 'react';
import type { GameIndex } from '../../data/gameData.ts';
import type { PlannerAction, PlannerState } from '../reducer.ts';
import { STRINGS } from '../strings.ru.ts';
import { applyOutcome, resultView, type PlanStatus } from '../viewModel.ts';
import { NextAction } from './NextAction.tsx';
import { OutcomePicker } from './OutcomePicker.tsx';
import { RiskyRoutes } from './RiskyRoutes.tsx';
import { VerdictPanel } from './VerdictPanel.tsx';

export interface PlanPanelProps {
  index: GameIndex;
  state: PlannerState;
  status: PlanStatus;
  dispatch: Dispatch<PlannerAction>;
}

/** The plan for the current item: the verdict, the next action, outcome reporting and the risky routes. */
export function PlanPanel({ index, state, status, dispatch }: PlanPanelProps) {
  if (status.kind === 'noTarget') return <p className="plan-status">{STRINGS.verdict.noTarget}</p>;
  if (status.kind === 'solving') return <p className="plan-status" aria-busy="true">{STRINGS.verdict.solving}</p>;
  if (status.kind === 'error') return <p className="plan-status problems" role="alert">{status.message}</p>;
  const view = resultView(index, state, status.result);
  const { next } = status.result;
  return (
    <div className="plan">
      <VerdictPanel view={view} />
      <NextAction view={view} />
      {view.next !== null && next !== null && (
        <OutcomePicker key={JSON.stringify(state.item)} outcomes={view.next.outcomes} onApply={(o) => dispatch(applyOutcome(o, next))} />
      )}
      <RiskyRoutes view={view} />
    </div>
  );
}
