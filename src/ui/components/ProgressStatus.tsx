import { STRINGS } from '../strings.ru.ts';
import type { ProgressView } from '../viewModel.ts';

export interface ProgressStatusProps {
  view: ProgressView;
  /** The block's class: `plan-status` for the main solve, `dependence-pending` for the dependence check. */
  className: string;
  onCancel: () => void;
}

/**
 * A running request: a polite live region with the short text, the stage and
 * the alternative, so a stage change is announced; the counters, the elapsed
 * time and the Cancel button sit beside it, outside the live region, so their
 * ticking is not read out.
 */
export function ProgressStatus({ view, className, onCancel }: ProgressStatusProps) {
  const { detail } = view;
  return (
    <div className={`progress ${className}`}>
      <p className="progress-status" role="status">
        {view.text}
        {detail?.alternative != null && <span className="progress-alternative"> {detail.alternative}.</span>}
        {detail?.stage != null && <span className="progress-stage"> {detail.stage}.</span>}
      </p>
      {detail !== null && (
        <p className="progress-detail">
          {[...detail.counters, detail.elapsed].map((text, i) => (
            <span key={i} className="progress-counter">
              {text}
            </span>
          ))}
          {view.cancel && (
            <button type="button" className="progress-cancel" onClick={onCancel}>
              {STRINGS.progress.cancel}
            </button>
          )}
        </p>
      )}
    </div>
  );
}
