import { STRINGS } from '../strings.en.ts';
import type { ProgressView } from '../viewModel.ts';
import { Icon } from './Icon.tsx';

export interface ProgressStatusProps {
  view: ProgressView;
  /** The block's class: `plan-status` for the solve. */
  className: string;
  onCancel: () => void;
}

/**
 * A running request: a turning loader, then a polite live region with the
 * short text and the stage, so a stage change is announced; the counters,
 * the elapsed time and the Cancel button sit under it, outside the live
 * region, so their ticking is not read out.
 */
export function ProgressStatus({ view, className, onCancel }: ProgressStatusProps) {
  const { detail } = view;
  return (
    <div className={`progress ${className}`}>
      <Icon name="loader-circle" size={20} className="status-icon spin" />
      <div className="status-body">
        <p className="progress-status" role="status">
          {view.text}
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
    </div>
  );
}
