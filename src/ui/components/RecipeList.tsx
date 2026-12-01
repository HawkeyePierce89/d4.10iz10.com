import type { RecipeView } from '../recipeView.ts';
import { STRINGS } from '../strings.en.ts';
import { Icon } from './Icon.tsx';

/**
 * The printed route: a flat numbered list, one line per step beside its
 * number badge (decorative: the `<ol>` numbers the steps for assistive
 * technology), the step's risk mark under it inside the same item (never a
 * nested list), and the truncation line when the cap left steps out.
 * Hook-free.
 */
export function RecipeList({ view }: { view: RecipeView }) {
  return (
    <>
      <ol className="recipe-list">
        {view.steps.map((step, i) => (
          <li key={i} className={step.risk === null ? 'list-item' : 'list-item list-item-risky'} data-kind={step.kind}>
            <div className="step-row">
              <span className="step-number" aria-hidden="true">
                {i + 1}
              </span>
              <p className="list-item-line">{step.text}</p>
            </div>
            {step.risk !== null && (
              <p className="warning list-risk">
                <Icon name="triangle-alert" />
                <span>
                  <span className="visually-hidden">{STRINGS.recipe.riskLabel}: </span>
                  {step.risk}
                </span>
              </p>
            )}
          </li>
        ))}
      </ol>
      {view.truncated !== null && (
        <p className="warning list-truncated" role="note">
          <Icon name="triangle-alert" />
          <span>{view.truncated}</span>
        </p>
      )}
    </>
  );
}
