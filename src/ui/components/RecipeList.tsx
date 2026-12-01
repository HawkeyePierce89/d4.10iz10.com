import type { RecipeView } from '../recipeView.ts';
import { STRINGS } from '../strings.ru.ts';

/** The printed route: a flat numbered list, one line per step (its risk mark inside it, never a nested list), and the truncation line when the cap left steps out. Hook-free. */
export function RecipeList({ view }: { view: RecipeView }) {
  return (
    <>
      <ol className="recipe-list">
        {view.steps.map((step, i) => (
          <li key={i} className={step.risk === null ? 'list-item' : 'list-item list-item-risky'} data-kind={step.kind}>
            <p className="list-item-line">{step.text}</p>
            {step.risk !== null && (
              <p className="warning list-risk">
                <span aria-hidden="true">⚠ </span>
                <span className="visually-hidden">{STRINGS.recipe.riskLabel}: </span>
                {step.risk}
              </p>
            )}
          </li>
        ))}
      </ol>
      {view.truncated !== null && (
        <p className="warning list-truncated" role="note">
          {view.truncated}
        </p>
      )}
    </>
  );
}
