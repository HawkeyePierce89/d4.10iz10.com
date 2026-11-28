// Builders for small synthetic MDPs in the solver tests. Not imported by app code.

import type { Mdp, MdpAction } from './mdp.ts';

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
