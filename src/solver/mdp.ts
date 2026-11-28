// A finite Markov decision process over numbered states, the shape the
// winning-set fixpoint and the cost search work on. The explored abstract
// graph is one; the tests build small synthetic ones by hand.

/** Outcome target meaning "a protected row changed": an absorbing failure. */
export const FAIL = -1;

export interface MdpOutcome {
  /** Successor state, or FAIL. */
  to: number;
  probability: number;
}

/** Material counters: `cube` (Cube crafts), `occultist` (enchants) and one entry per prism id. */
export type Materials = Readonly<Record<string, number>>;

export interface MdpAction {
  outcomes: readonly MdpOutcome[];
  /** Expected crafting operations per use (each Cube craft or Occultist enchant counts as one). */
  operations: number;
  /** Prisms consumed per use. */
  prisms: number;
  /** Material use per use. */
  materials: Materials;
  /** No protected row in the source set. */
  safe: boolean;
  /** The source set holds a ready row. */
  hitsReady: boolean;
  /**
   * The source set holds a row that was already ready when the solve
   * started: an affix the player has now. Implies `hitsReady`.
   */
  hitsHeld: boolean;
  /**
   * Remove Affix without a prism on an item that has nothing to keep (no
   * protected and no ready row): the strip the safe route prefers.
   */
  strip: boolean;
  /** Tie-break among equally cheap actions: the lowest value wins. */
  preference: number;
}

export interface Mdp {
  /** Goal states are absorbing and have no actions. */
  goal: readonly boolean[];
  actions: readonly (readonly MdpAction[])[];
}

export const CUBE_MATERIAL = 'cube';
export const OCCULTIST_MATERIAL = 'occultist';
