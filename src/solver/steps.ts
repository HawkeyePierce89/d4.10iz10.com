// Material totals as the result reports them.

import { CUBE_MATERIAL, OCCULTIST_MATERIAL, type Materials } from './mdp.ts';
import type { ExpectedMaterials } from './types.ts';

export function toExpectedMaterials(operations: number, prisms: number, materials: Materials): ExpectedMaterials {
  const byPrism: Record<string, number> = {};
  for (const [k, v] of Object.entries(materials)) {
    if (k !== CUBE_MATERIAL && k !== OCCULTIST_MATERIAL && v > 0) byPrism[k] = v;
  }
  return { operations, prisms, cube: materials[CUBE_MATERIAL] ?? 0, occultist: materials[OCCULTIST_MATERIAL] ?? 0, byPrism };
}
