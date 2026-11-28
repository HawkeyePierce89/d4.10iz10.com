// Registry of the rules the game data does not settle. Each one is a named,
// switchable assumption with a default, and the UI shows it. Descriptions here
// are the developer wording; the interface text lives in the UI string table.

import type { AssumptionId, Assumptions } from './types.ts';

export interface AssumptionChoice<V> {
  value: V;
  description: string;
}

export interface AssumptionDef<K extends AssumptionId = AssumptionId> {
  id: K;
  description: string;
  default: Assumptions[K];
  /** The legal values, each with what it means. */
  choices: readonly AssumptionChoice<Assumptions[K]>[];
  /**
   * True when the assumption changes what is possible (the solver re-solves
   * with the alternative to detect dependence); false when it only changes
   * probabilities, which are then shown as estimates.
   */
  affectsPossibility: boolean;
}

type Registry = { [K in AssumptionId]: AssumptionDef<K> };

export const ASSUMPTIONS: Registry = {
  families: {
    id: 'families',
    description: 'Two affixes of the same affix family cannot be on one item at the same time. Unverified in game.',
    default: true,
    choices: [
      { value: true, description: 'Affixes that share a family exclude each other.' },
      { value: false, description: 'Families impose no restriction.' },
    ],
    affectsPossibility: true,
  },
  chaoticDestination: {
    id: 'chaoticDestination',
    description: 'Which affixes a Chaotic Reroll can turn the source row into.',
    default: 'data',
    choices: [
      { value: 'data', description: 'Any affix legal on the item type, as the recipe data says.' },
      { value: 'differentCategory', description: 'Only affixes of a different category than the replaced one.' },
    ],
    affectsPossibility: true,
  },
  sourceRowProbability: {
    id: 'sourceRowProbability',
    description: 'How the Cube picks the row it changes among the rows that match.',
    default: 'uniform',
    choices: [
      { value: 'uniform', description: 'Every matching row is equally likely.' },
      {
        value: 'worstCase',
        description:
          'Any matching row may be hit every time: the reported chance of hitting a row is certain. Route odds and costs still treat the rows as equally likely.',
      },
    ],
    affectsPossibility: false,
  },
  weights: {
    id: 'weights',
    description: 'How likely each affix in a pool is to roll.',
    default: 'nWeight',
    choices: [
      { value: 'nWeight', description: 'Proportional to the affix weight in the game data.' },
      { value: 'uniform', description: 'Every affix in the pool is equally likely.' },
    ],
    affectsPossibility: false,
  },
  occultistOffer: {
    id: 'occultistOffer',
    description: 'How many random options one Occultist enchant offers, drawn by weight from the legal affixes, besides keeping the current affix.',
    default: 2,
    choices: [
      { value: 1, description: 'One random option.' },
      { value: 2, description: 'Two random options.' },
      { value: 3, description: 'Three random options.' },
    ],
    affectsPossibility: false,
  },
};

export const ASSUMPTION_IDS: readonly AssumptionId[] = [
  'families',
  'chaoticDestination',
  'sourceRowProbability',
  'weights',
  'occultistOffer',
];

/** Assumptions that change what is possible; the solver re-solves with the alternative. */
export const POSSIBILITY_ASSUMPTIONS: readonly AssumptionId[] = ASSUMPTION_IDS.filter((id) => ASSUMPTIONS[id].affectsPossibility);

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  families: ASSUMPTIONS.families.default,
  chaoticDestination: ASSUMPTIONS.chaoticDestination.default,
  sourceRowProbability: ASSUMPTIONS.sourceRowProbability.default,
  weights: ASSUMPTIONS.weights.default,
  occultistOffer: ASSUMPTIONS.occultistOffer.default,
};

function isChoice<K extends AssumptionId>(id: K, value: unknown): value is Assumptions[K] {
  return ASSUMPTIONS[id].choices.some((c) => c.value === value);
}

/**
 * Settings from an untrusted source (a saved session) merged over the
 * defaults. Unknown keys and illegal values are dropped.
 */
export function normalizeAssumptions(input: unknown): Assumptions {
  const result: Assumptions = { ...DEFAULT_ASSUMPTIONS };
  if (typeof input !== 'object' || input === null) return result;
  const record = input as Record<string, unknown>;
  const set = <K extends AssumptionId>(id: K): void => {
    const value = record[id];
    if (isChoice(id, value)) result[id] = value;
  };
  for (const id of ASSUMPTION_IDS) set(id);
  return result;
}

/** The other value of a two-valued assumption, for dependence checks. */
export function alternativeValue<K extends AssumptionId>(id: K, current: Assumptions[K]): Assumptions[K] | undefined {
  const others = ASSUMPTIONS[id].choices.filter((c) => c.value !== current);
  return others.length === 1 ? others[0]?.value : undefined;
}
