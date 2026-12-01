import { Fragment } from 'react';
import type { GameIndex } from '../../data/gameData.ts';
import type { PlanStatus } from '../planFlow.ts';
import { STRINGS } from '../strings.en.ts';
import { progressView, resultView, type MaterialLine, type MaterialsSummaryView, type ResultView } from '../viewModel.ts';
import { Icon } from './Icon.tsx';
import { ProgressStatus } from './ProgressStatus.tsx';
import { RecipeList } from './RecipeList.tsx';
import { VerdictPanel } from './VerdictPanel.tsx';

/** The planning controls: cancelling the running request and running a cancelled one again. */
export interface PlanControls {
  /** Milliseconds the running request has run; 0 when none runs. */
  elapsedMs: number;
  onCancel: () => void;
  /** Runs the cancelled main solve again. */
  onRetry: () => void;
}

export interface PlanPanelProps extends PlanControls {
  index: GameIndex;
  status: PlanStatus;
}

/** The summary under a list: its label, a chip per expected count, and the estimate label after them. */
function MaterialsSummary({ view }: { view: MaterialsSummaryView }) {
  return (
    <p className="materials-line">
      <span className="materials-label">{view.label}</span>{' '}
      {view.chips.map((chip, i) => (
        <Fragment key={i}>
          <span className="chip">{chip}</span>{' '}
        </Fragment>
      ))}
      <span className="materials-note">{view.note}</span>
    </p>
  );
}

/** A collapsed block's summary: the chevron that turns when it opens, then the text. */
function Toggle({ text }: { text: string }) {
  return (
    <summary>
      <Icon name="chevron-right" className="toggle-chevron" />
      {text}
    </summary>
  );
}

function MaterialsDetail({ lines }: { lines: readonly MaterialLine[] }) {
  return (
    <details className="materials-details">
      <Toggle text={STRINGS.materials.detailHeading} />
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

/** The printed route under the verdict: the recipe, the materials, the re-plan line, and the at-hand risky recipe of a safe-if-you-farm result. Hook-free. */
export function RoutePanel({ view }: { view: ResultView }) {
  if (view.list === null) return null;
  const alt = view.alternative;
  return (
    <section className="route-plan" aria-labelledby="plan-heading">
      <h2 id="plan-heading">{STRINGS.recipe.heading}</h2>
      <RecipeList view={view.list} />
      {view.materialsSummary !== null && <MaterialsSummary view={view.materialsSummary} />}
      {view.materials !== null && <MaterialsDetail lines={view.materials} />}
      {view.replan !== null && <p className="hint replan">{view.replan}</p>}
      {alt !== null && (
        <details className="alternative">
          <Toggle text={alt.heading} />
          <RecipeList view={alt.list} />
          <MaterialsSummary view={alt.materialsSummary} />
        </details>
      )}
    </section>
  );
}

/** The plan for the current item: the verdict banner and what belongs to it, then the numbered recipe; or the planning state. */
export function PlanPanel({ index, status, elapsedMs, onCancel, onRetry }: PlanPanelProps) {
  if (status.kind === 'noTarget') {
    return (
      <div className="plan-status plan-empty">
        <Icon name="info" size={20} className="status-icon" />
        <p>{STRINGS.verdict.noTarget}</p>
      </div>
    );
  }
  if (status.kind === 'solving') return <ProgressStatus view={progressView(status.progress, elapsedMs)} className="plan-status" onCancel={onCancel} />;
  if (status.kind === 'cancelled') {
    return (
      <div className="plan-status plan-cancelled">
        <Icon name="circle-pause" size={20} className="status-icon" />
        <p role="status">{STRINGS.verdict.cancelled}</p>
        <button type="button" className="plan-retry" onClick={onRetry}>
          <Icon name="rotate-ccw" />
          {STRINGS.verdict.retry}
        </button>
      </div>
    );
  }
  if (status.kind === 'error') {
    return (
      <div className="plan-status plan-error">
        <Icon name="circle-alert" size={20} className="status-icon" />
        <p role="alert">{status.message}</p>
      </div>
    );
  }
  const view = resultView(index, status.result);
  return (
    <div className="plan">
      <VerdictPanel view={view} />
      <RoutePanel view={view} />
    </div>
  );
}
