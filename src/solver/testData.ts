// Small synthetic game data for solver tests that need exact control over
// prisms and recipes. Not imported by app code.

import { buildIndex, type GameIndex } from '../data/gameData.ts';
import { SCHEMA_VERSION, type OperationId, type RecipeData } from '../data/schema.ts';

export const THING = 'Thing';

export interface AffixSpec {
  name: string;
  prisms?: string[];
  family?: string | null;
  category?: number;
  weight?: number;
}

export function recipe(operation: OperationId, prism: string | null, maxQuality = 5): RecipeData {
  return { id: `${operation}_${prism ?? 'none'}`, operation, prism, minQuality: 1, maxQuality };
}

/** Game data with one item type, `THING`, holding every given affix. */
export function syntheticIndex(prisms: readonly string[], affixes: readonly AffixSpec[], recipes: readonly RecipeData[]): GameIndex {
  return buildIndex({
    schemaVersion: SCHEMA_VERSION,
    d4data: { repo: 'synthetic', commit: '0'.repeat(40), build: '0.0.0.0' },
    prisms: prisms.map((id) => ({ id, name: `${id} Prism`, sourceRecipes: recipes.filter((r) => r.prism === id).map((r) => r.id) })),
    operations: [
      { id: 'addAffix', name: 'Add Affix', prismOptional: true },
      { id: 'removeAffix', name: 'Remove Affix', prismOptional: true },
      { id: 'focusedReroll', name: 'Focused Reroll', prismOptional: false },
      { id: 'chaoticReroll', name: 'Chaotic Reroll', prismOptional: true },
    ],
    recipes: [...recipes],
    itemTypes: [{ id: THING, name: THING }],
    affixes: affixes.map((a) => ({
      name: a.name,
      variants: [
        {
          id: a.name,
          itemTypes: [THING],
          weight: a.weight ?? 1,
          prisms: a.prisms ?? [],
          family: a.family ?? null,
          category: a.category ?? 0,
          nameSource: 'label' as const,
        },
      ],
    })),
  });
}
