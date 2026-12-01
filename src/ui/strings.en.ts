// Every piece of interface text lives here, in English. Affix, prism, recipe,
// operation and item-type names come from the data file, exactly as the game
// client shows them.

import type { StateProblem } from '../rules/state.ts';
import type { AssumptionId, Rarity } from '../rules/types.ts';
import type { SolveStage } from '../solver/progress.ts';
import type { SolveReason, VerdictKind } from '../solver/types.ts';

export const RARITY_LABELS: Readonly<Record<Rarity, string>> = {
  nonLegendary: 'Magic or Rare',
  legendary: 'Legendary',
};

/** The English form for a count: `one` for exactly 1, `many` for every other count (0, 2, 1.5…). */
export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

export const STRINGS = {
  appTitle: 'Diablo IV Cube Planner',
  appSubtitle: 'The safest path from your current Barbarian item to the one you want, via the Horadric Cube and the Occultist.',

  item: {
    heading: 'Current item',
    itemType: 'Item type',
    rarity: 'Rarity',
    rarityHint: 'You choose the rarity yourself: the Cube recipe that makes an item Legendary is not considered, and the fourth affix does not change rarity.',
    addRow: 'Add an affix',
    removeRowLabel: (affix: string) => `Remove “${affix}” from the item`,
    noRows: 'No affixes yet.',
    /** The enchanted toggle's label: the lead is shown on wide screens only, the name always; together they are its accessible name. */
    enchantedLead: 'Enchanted by',
    enchanted: 'Occultist',
    enchantedTitle: 'This affix has already been changed at the Occultist: the Cube does not touch it, and it is the only one that can be enchanted.',
    full: 'The item already has four affixes.',
  },

  target: {
    heading: 'Desired item',
    hint: "The goal is reached when the item has all selected affixes. An affix present in both lists is kept: the safe route doesn't touch it. The other rows can be changed.",
    addAffix: 'Add a wanted affix',
    removeAffixLabel: (affix: string) => `Remove “${affix}” from the target`,
    noAffixes: 'The target is empty.',
    full: 'The target already has four affixes.',
  },

  /** Marks of an affix that is in both lists. */
  lists: {
    /** Visually hidden label of a kept row. */
    kept: 'kept',
    keptTitle: 'This affix is both on the item and in the target: the safe route does not change it.',
  },

  /** The field that adds an affix to either list. */
  combobox: {
    placeholder: 'Start typing a name…',
    noMatches: 'Nothing found.',
  },

  session: {
    reset: 'Start over',
    resetTitle: 'Clear the item, the target and the settings.',
  },

  /** Appended to every estimated number and chance. */
  estimate: '(estimate)',

  verdict: {
    heading: 'Verdict',
    noTarget: 'Add the affixes you want, and the planner will make a plan.',
    solving: 'Planning…',
    cancelled: 'Planning cancelled.',
    retry: 'Plan again',
    error: 'Could not build a plan:',
    capError: (cap: number) => `Too many states (more than ${cap}). Simplify the target or the item.`,
    recipeCapError: (cap: number) => `Too many recipe variants (more than ${cap}). Simplify the target or the item.`,
    done: 'The goal is already reached: the item has all the affixes you want.',
    safe: 'There is a safe route: it does not change the kept affixes and always reaches the goal.',
    safeNeedsPrisms: 'There is a safe route, but it needs prisms you do not have.',
    risky: 'There is no safe route. Any path may change an affix you want to keep.',
    /** The verdicts of a printed recipe where they differ: the unrestricted route may still be better. */
    ofRecipe: {
      safeNeedsPrisms: 'There is a safe recipe, but it needs prisms you do not have.',
      risky: 'There is no safe short recipe: the steps below may change an affix you want to keep.',
    } satisfies Partial<Record<'safe' | 'safeNeedsPrisms' | 'risky', string>>,
    impossible: 'The goal cannot be reached.',
    farmHeading: 'Prisms to farm:',
    farmAlternatives: 'Other prism sets that also work:',
    riskyFarm: 'The best risky route needs prisms you do not have:',
    reasonsHeading: 'Why:',
    shortfallHeading: 'You may run short of prisms (this does not block the route):',
    shortfall: (prism: string, expected: string, count: number) => `${prism}: expected use ${expected}, you have ${count}.`,
    costWarning: (operations: string) =>
      `The route is safe but very expensive: the expected number of operations (Cube crafts and Occultist enchants) is ${operations}. The verdict does not change.`,
    costWarningCheaper: 'The route gets cheaper if you farm one of these prisms (estimate with that prism):',
    costWarningCheaperLine: (prism: string, operations: string) => `${prism}: expected operations ${operations}.`,
    costWarningNoCheaper: 'No single missing prism makes the route cheaper.',
    costWarningCheaperUnknown: 'Could not check whether a missing prism makes the route cheaper: with every prism there are too many variants.',
  },

  /** What the page shows while a solve runs. */
  progress: {
    /** The solver's stages (`SolveStage`), as the player reads them. */
    stages: {
      safeSearch: 'Looking for a safe route',
      allRoutes: 'Exploring every route, risky ones included',
      riskyChance: "Estimating the risky route's chance",
      riskyCost: "Counting the risky route's cost",
      prisms: 'Comparing options with missing prisms',
      recipe: 'Writing the list of steps',
    } satisfies Record<SolveStage, string>,
    /** `count` is already formatted, digits grouped. */
    states: (count: string) => `States explored: ${count}`,
    pass: (pass: number) => `Pass ${pass}`,
    elapsed: (seconds: number) => `${seconds} s elapsed`,
    cancel: 'Cancel',
  },

  /** Expected material use of the printed route. */
  materials: {
    /** The summary under the list: this label, a chip per count, then the estimate label. */
    summary: 'Expected cost:',
    /** The chips' text; `count` is already formatted ("≈ 20.6"). */
    operationsChip: (count: string) => `operations ${count}`,
    prismsChip: (count: string) => `prisms ${count}`,
    detailHeading: 'Cost details',
    operations: 'Operations in total',
    cubeCrafts: 'Cube crafts',
    occultistEnchants: 'Occultist enchants',
    prismsTotal: 'Prisms in total',
  },

  /** The printed route as a straight recipe: one short line per step. */
  recipe: {
    heading: 'Plan',
    noPrism: 'without a prism',
    occultist: 'Occultist',
    /** An unwanted affix rolled along the way, not one of the starting item's own. */
    leftover: 'the rolled affix',
    /** The one unwanted affix a single-row step acts on, when which one it is depends on earlier rolls. */
    extra: 'the extra affix',
    /** The affix on the locked (Occultist) row. */
    locked: 'the locked affix',
    /** The wanted affix an "any of" step obtained. */
    obtained: 'the obtained affix',
    /** `names` are already quoted. */
    anyOf: (names: string) => `one of ${names}`,
    /** A step that needs several of its wanted affixes on the item. */
    someOf: (need: number, names: string) => `${need} of ${names}`,
    /** A fixed number of crafts. */
    times: (n: number) => `${n} ${plural(n, 'time', 'times')}`,
    /** The expected number of tries; `tries` is already formatted. */
    average: (tries: string) => `${tries} on average`,
    /** A removal whose number of crafts varies. */
    removeAll: 'repeat until all of them are gone',
    /** `want` is already formatted. */
    untilWant: (want: string) => `repeat until ${want} appears`,
    /** `want` is `someOf`: the item must hold that many. */
    untilHolds: (want: string) => `repeat until the item has ${want}`,
    need: (want: string) => `need ${want}`,
    needHolds: (want: string) => `the item needs ${want}`,
    /** The repair of a step whose craft missed: `craft` is already formatted. */
    repairReroll: (craft: string) => `if something else rolls — ${craft}, repeat until the right one appears`,
    repairRemoveAndAdd: (craft: string, again: string) => `if something else rolls — ${craft}, then ${again} again; repeat until the right one appears`,
    lock: (what: string) => `lock ${what}`,
    enchant: (row: string, want: string) => `enchant ${row} until ${want} is offered`,
    /** `names` are already quoted, `count` of them; `chance` is already formatted. */
    risk: (names: string, count: number, chance: string) =>
      `Risk: this step may change ${names}; chance of losing ${plural(count, 'it', 'one of them')} on this step ${chance}`,
    riskLabel: 'Risky step',
    truncated: (steps: number) =>
      `The recipe is long: ${steps} more ${plural(steps, 'step is', 'steps are')} not shown. Do the steps shown, then update the current item — the plan will be recalculated from it.`,
    /** Under the list: the steps run in order, and a step whose aim already holds when you reach it is skipped. */
    replan: 'Steps are performed in order. A step whose goal is already on the item is skipped. If something unexpected rolls, fix the current item and the plan will be recalculated.',
    /** `chance` is already formatted. */
    alternative: (chance: string) => `Risky route with the prisms you have now: chance of no loss ${chance}`,
    /** The no-recipe state: a route exists, but no short recipe does. */
    noRecipe: 'No short recipe was found for this item, so no list of steps is shown.',
  },

  advanced: {
    heading: 'Advanced',
    hint: 'Prism counts, unverified rules and the game data version.',
    /** The notice parts, joined by ", ". */
    rulesChanged: (n: number) => `${n} ${plural(n, 'rule', 'rules')} changed`,
    prismsSet: (n: number) => `counts set for ${n} ${plural(n, 'prism', 'prisms')}`,
  },

  settings: {
    assumptionsHeading: 'Unverified rules',
    assumptionsHint: 'Rules the game data does not confirm. Changing one recalculates the plan.',
    default: 'default',
    possibility: 'Changes what is possible',
    probability: 'Changes only the estimates',
    prismsHeading: 'Prisms',
    prismsHint: 'Optional. Blank: you have the prism, count not given. 0: you do not have it. The count is used only as “have / do not have” and for the usage warning.',
    prismCount: 'Count',
  },

  footer: {
    data: 'Game data',
    build: 'build',
    commit: 'd4data commit',
  },
} as const;

export interface AssumptionText {
  label: string;
  description: string;
  /** Choice labels keyed by `String(value)`. */
  choices: Readonly<Record<string, string>>;
}

/** Text for every switchable assumption and its choices. */
export const ASSUMPTION_TEXT: Readonly<Record<AssumptionId, AssumptionText>> = {
  families: {
    label: 'Affix families',
    description: 'Two affixes of one family cannot be on an item at the same time. Not verified in the game.',
    choices: { true: 'Affixes of one family exclude each other', false: 'Families restrict nothing' },
  },
  chaoticDestination: {
    label: 'Chaotic Reroll: what a row turns into',
    description: 'Which affixes the new one is chosen from on a chaotic reroll.',
    choices: { data: 'Any affix legal on the item type (as in the recipe data)', differentCategory: 'Only an affix of another category' },
  },
  sourceRowProbability: {
    label: 'Row choice in the Cube',
    description: 'How the Cube picks a row among the matching ones.',
    choices: {
      uniform: 'All matching rows are equally likely',
      worstCase: 'Worst case: any matching row may be hit (does not affect the plan or the chances shown: route chances and costs are computed as for a uniform choice)',
    },
  },
  weights: {
    label: 'Affix weights',
    description: 'How likely each affix of the pool is.',
    choices: { nWeight: 'In proportion to the affix weight in the game data', uniform: 'All affixes of the pool are equally likely' },
  },
  occultistOffer: {
    label: 'Occultist offer',
    description: 'How many random options one enchant shows besides keeping the current affix. The options are drawn by weight from the legal affixes.',
    choices: { '1': 'One option', '2': 'Two options', '3': 'Three options' },
  },
};

/** Text for a problem with a hand-entered item. */
export function stateProblemText(problem: StateProblem): string {
  switch (problem.kind) {
    case 'unknownItemType':
      return `Unknown item type: ${problem.itemType}.`;
    case 'tooManyRows':
      return `Too many affixes: ${problem.count}, but an item holds at most four.`;
    case 'illegalAffix':
      return `The affix “${problem.affix}” does not occur on this item type.`;
    case 'duplicateAffix':
      return `The affix “${problem.affix}” is listed twice.`;
    case 'severalEnchanted':
      return `Several affixes are enchanted (${problem.count}), but the Occultist can change only one.`;
  }
}

/** Label of each verdict; with its icon (`VERDICT_ICONS` in `VerdictPanel.tsx`) the states differ without colour. */
export const BADGE_TEXT: Readonly<Record<VerdictKind, { label: string }>> = {
  done: { label: 'Done' },
  safe: { label: 'Safe' },
  safeNeedsPrisms: { label: 'Safe if you farm a prism' },
  risky: { label: 'Risky' },
  impossible: { label: 'Impossible' },
};

/**
 * Text for a reason the target cannot be reached. `itemTypeName` is the item
 * type's name, used by `notLegal`; an invalid item is described problem by
 * problem with `stateProblemText`.
 */
export function solveReasonText(reason: Exclude<SolveReason, { kind: 'invalidItem' }>, itemTypeName: string): string {
  switch (reason.kind) {
    case 'notLegal':
      return `The affix “${reason.affix}” does not occur on the item type “${itemTypeName}”.`;
    case 'familyConflict':
      return `“${reason.affixes[0]}” and “${reason.affixes[1]}” are of one family and cannot be on an item at the same time (rule “${ASSUMPTION_TEXT[reason.assumption].label}”).`;
    case 'tooManyAffixes':
      return `${reason.count} affixes are needed, but an item holds at most ${reason.max}.`;
    case 'duplicateTarget':
      return `The affix “${reason.affix}” is listed twice in the target.`;
    case 'unreachable':
      return 'No sequence of actions leads to the goal, even with every prism.';
  }
}
