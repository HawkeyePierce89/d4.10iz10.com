// Builders for small synthetic MDPs in the solver tests. Not imported by app code.

import type { Rng } from '../test/prng.ts';
import { FAIL, type Mdp, type MdpAction } from './mdp.ts';

export function act(outcomes: [number, number][], extra: Partial<MdpAction> = {}): MdpAction {
  return {
    outcomes: outcomes.map(([to, probability]) => ({ to, probability })),
    operations: 1,
    prisms: 0,
    materials: { cube: 1 },
    safe: true,
    hitsReady: false,
    hitsHeld: false,
    strip: false,
    preference: 0,
    ...extra,
  };
}

export function mdp(goal: boolean[], actions: MdpAction[][]): Mdp {
  return { goal, actions };
}

/**
 * A random MDP: goal states, actions with self-loops, outcomes into FAIL,
 * zero-probability outcomes and duplicated successors, and random flags and
 * costs. Every operations cost is at least 1, as in the solver's graphs.
 */
export function randomMdp(rng: Rng, size: number): Mdp {
  const goal = Array.from({ length: size }, () => rng.chance(0.15));
  if (!goal.includes(true)) goal[size - 1] = true;
  const actions = goal.map((g, s) => {
    if (g) return [];
    return Array.from({ length: rng.int(0, 4) }, () => {
      const outcomes: [number, number][] = [];
      const count = rng.int(1, 4);
      for (let k = 0; k < count; k++) {
        const roll = rng.next();
        const to = roll < 0.08 ? FAIL : roll < 0.2 ? s : rng.int(0, size - 1);
        outcomes.push([to, rng.chance(0.05) ? 0 : rng.int(1, 9)]);
      }
      const total = outcomes.reduce((n, [, w]) => n + w, 0);
      const prisms = rng.chance(0.3) ? 1 : 0;
      return act(
        outcomes.map(([to, w]) => [to, total > 0 ? w / total : 0]),
        {
          operations: rng.chance(0.2) ? 1 + rng.int(1, 30) / 7 : 1,
          prisms,
          materials: prisms > 0 ? { cube: 1, [`p${rng.int(0, 2)}`]: 1 } : rng.chance(0.3) ? { occultist: 1 + rng.int(0, 5) / 3 } : { cube: 1 },
          safe: rng.chance(0.8),
          hitsReady: rng.chance(0.3),
          hitsHeld: rng.chance(0.15),
          strip: rng.chance(0.1),
          preference: rng.int(0, 4),
        },
      );
    });
  });
  return { goal, actions };
}
