// The planner's result as the page shows it: pure functions from a solver
// result, the planner state and the game index to display data. Components
// only lay this out, so every rule about what the player sees is tested
// here without a DOM.
//
// - Every chance and every expected count carries the estimate label, except
//   inside the printed list, whose lines carry none (the estimates note covers them).
// - Every verdict has a glyph and a text label, so the states differ
//   without colour; dependence on an unverified rule is a badge of its own.
// - A prism shortfall is a non-blocking warning: it never changes the badge.
// - The route is the numbered recipe (`recipeView.ts`), one line per step,
//   with the materials line and the re-plan line under it; nothing on the page asks for the
//   outcome of a step.
// - The verdict block names the unrestricted route in one line when it is
//   clearly better than the recipe (`reference`). In the no-recipe state the
//   verdict and chance are the reference's, one plain line says no short
//   recipe was found, and no list is printed.

import type { GameIndex } from '../data/gameData.ts';
import { ASSUMPTIONS, ASSUMPTION_IDS, DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { classifyRows } from '../rules/classify.ts';
import { MAX_ROWS, type AssumptionId, type Assumptions } from '../rules/types.ts';
import { ExplorationCapError } from '../solver/explore.ts';
import type { SolveProgress, SolveStage } from '../solver/progress.ts';
import { RecipeSearchCapError } from '../solver/recipeSearch.ts';
import type { ExpectedMaterials, SolveReason, SolveResult, VerdictKind } from '../solver/types.ts';
import { legalAffixNames } from './affixOptions.ts';
import { formatChance, formatEstimate, prismName } from './format.ts';
import type { InventoryInput, PlannerState } from './reducer.ts';
import { recipeView, type RecipeView } from './recipeView.ts';
import { ASSUMPTION_TEXT, BADGE_TEXT, itemTypeLabel, solveReasonText, stateProblemText, STRINGS, type BadgeKind } from './strings.ru.ts';

// --- Numbers and names ------------------------------------------------------

export { formatChance, formatEstimate, operationName, prismName } from './format.ts';

// --- Badges -----------------------------------------------------------------

export interface BadgeView {
  kind: BadgeKind;
  glyph: string;
  label: string;
}

export function badge(kind: BadgeKind): BadgeView {
  return { kind, ...BADGE_TEXT[kind] };
}

/** The plan's one verdict line: the verdict's glyph and label, then what it means. */
export interface VerdictLineView {
  kind: VerdictKind;
  glyph: string;
  label: string;
  text: string;
}

/** `ofRecipe`: the verdict is a printed recipe's, not the unrestricted route's of the no-recipe state. */
export function verdictLine(verdict: VerdictKind, ofRecipe = false): VerdictLineView {
  const recipeText: Partial<Record<VerdictKind, string>> = STRINGS.verdict.ofRecipe;
  return { kind: verdict, ...BADGE_TEXT[verdict], text: (ofRecipe ? recipeText[verdict] : undefined) ?? STRINGS.verdict[verdict] };
}


// --- Materials ----------------------------------------------------------------

export interface MaterialLine {
  label: string;
  value: string;
}

export function materialLines(index: GameIndex, m: ExpectedMaterials): MaterialLine[] {
  const lines: MaterialLine[] = [
    { label: STRINGS.materials.operations, value: formatEstimate(m.operations) },
    { label: STRINGS.materials.cubeCrafts, value: formatEstimate(m.cube) },
    { label: STRINGS.materials.occultistEnchants, value: formatEstimate(m.occultist) },
  ];
  if (m.prisms > 0) lines.push({ label: STRINGS.materials.prismsTotal, value: formatEstimate(m.prisms) });
  for (const p of index.prisms) {
    const n = m.byPrism[p.id];
    if (n !== undefined && n > 0) lines.push({ label: p.name, value: formatEstimate(n) });
  }
  return lines;
}

/** The compact materials line under the list: expected operations and prisms. */
export function materialsLine(m: ExpectedMaterials): string {
  return STRINGS.materials.line(formatEstimate(m.operations), formatEstimate(m.prisms));
}

// --- Reasons ----------------------------------------------------------------

export function reasonText(index: GameIndex, reason: SolveReason): string[] {
  if (reason.kind === 'invalidItem') return reason.problems.map(stateProblemText);
  if (reason.kind === 'notLegal') {
    const t = index.itemType(reason.itemType);
    return [solveReasonText(reason, itemTypeLabel(reason.itemType, t?.name ?? reason.itemType))];
  }
  return [solveReasonText(reason, '')];
}

// --- The whole result -------------------------------------------------------

export interface ShortfallView {
  prism: string;
  expected: string;
  count: number;
  text: string;
}

/** How many prisms the cost warning names at most: the cheapest routes. */
export const COST_WARNING_PRISMS = 3;

/** A safe route that is impractically expensive: the warning text and the prisms that make it cheaper. */
export interface CostWarningView {
  text: string;
  /** "With one of these prisms the route gets cheaper", or "no single prism helps". */
  cheaperHeading: string;
  /** The best prisms, at most `COST_WARNING_PRISMS`, each with its estimate. */
  cheaper: readonly string[];
}

export interface ResultView {
  verdict: VerdictKind;
  line: VerdictLineView;
  /**
   * The "depends on an unverified rule" badge when the result depends on one;
   * null otherwise, and while the dependence check is pending (an empty or
   * stale list says nothing yet).
   */
  dependsOnBadge: BadgeView | null;
  /** Risky only: the chance the recommended route reaches the goal without a loss (the reference's in the no-recipe state). */
  successChance: string | null;
  /** "There is a more reliable route": the unrestricted route's figure, when it is clearly better than the printed recipe; null otherwise and in the no-recipe state. */
  reference: string | null;
  /** The no-recipe state: the plain line that no short recipe was found; null otherwise. */
  noRecipe: string | null;
  reasons: readonly string[];
  /** Prism names to farm for the recommended route. */
  farm: readonly string[];
  /** Other smallest prism sets that also work, as lines. */
  farmAlternatives: readonly string[];
  /** Labels of the unverified rules the verdict or the list depend on; empty while the check is pending. */
  dependsOn: readonly string[];
  /** "Checking dependence on unverified rules…" while that check runs; null once it answered. */
  dependencePending: string | null;
  /** The dependence check was cancelled: the "not checked" notice; null otherwise. */
  dependenceCancelled: string | null;
  /** Labels of the assumptions the estimates rest on; empty when there are no numbers. */
  estimateAssumptions: readonly string[];
  shortfalls: readonly ShortfallView[];
  /** Safe and safe if you farm: the route is impractically expensive; the badge stays safe. */
  costWarning: CostWarningView | null;
  /** The printed route as a numbered recipe; null for done, impossible and the no-recipe state. */
  list: RecipeView | null;
  /** The compact materials line under the list; null without a route. */
  materialsLine: string | null;
  /** The materials in detail (operations, crafts, enchants, prisms by kind), collapsed; null without a route. */
  materials: readonly MaterialLine[] | null;
  /** "Edit the current item if something unexpected drops": shown under a list; null without one. */
  replan: string | null;
  /** Safe if you farm: the at-hand risky route, printed collapsed as its own list; null otherwise. */
  alternative: AlternativeView | null;
}

/** The at-hand risky route of a safe-if-you-farm result. */
export interface AlternativeView {
  /** The collapsed block's summary, with the route's chance. */
  heading: string;
  list: RecipeView;
  materialsLine: string;
}

/** Where the shown result stands in the page's planning flow (`planFlow.ts`). */
export interface ResultFlow {
  dependencePending?: boolean;
  dependenceCancelled?: boolean;
}

function costWarningView(index: GameIndex, result: SolveResult): CostWarningView | null {
  const w = result.costWarning;
  if (w === null || (result.verdict !== 'safe' && result.verdict !== 'safeNeedsPrisms')) return null;
  const text = STRINGS.verdict.costWarning(formatEstimate(w.operations));
  // Not evaluated (the graph with every prism exceeds the state cap): say so
  // rather than claim that no prism helps.
  if (w.cheaperWith === null) return { text, cheaperHeading: STRINGS.verdict.costWarningCheaperUnknown, cheaper: [] };
  const cheaper = w.cheaperWith.slice(0, COST_WARNING_PRISMS).map((c) => STRINGS.verdict.costWarningCheaperLine(prismName(index, c.prism), formatEstimate(c.operations)));
  return {
    text,
    cheaperHeading: cheaper.length > 0 ? STRINGS.verdict.costWarningCheaper : STRINGS.verdict.costWarningNoCheaper,
    cheaper,
  };
}

function alternativeView(index: GameIndex, result: SolveResult): AlternativeView | null {
  const alt = result.alternative;
  if (alt === null || result.verdict !== 'safeNeedsPrisms') return null;
  return { heading: STRINGS.recipe.alternative(formatChance(alt.successChance)), list: recipeView(index, alt.recipe), materialsLine: materialsLine(alt.materials) };
}

/**
 * The reference line: a safe route, or a risky one with its chance. Beside a
 * safe recipe that needs farming, the safe route is one with the prisms at
 * hand: it is not more reliable, it needs no farming.
 */
export function referenceText(result: SolveResult): string | null {
  const ref = result.reference;
  if (ref === null || result.noRecipe) return null;
  if (ref.verdict === 'risky') return STRINGS.recipe.referenceRisky(formatChance(ref.successChance));
  return result.verdict === 'safeNeedsPrisms' ? STRINGS.recipe.referenceSafeAtHand : STRINGS.recipe.referenceSafe;
}

/** The chance line of a risky verdict: the printed recipe's, or the reference's in the no-recipe state. */
function successChanceText(result: SolveResult): string | null {
  if (result.verdict !== 'risky') return null;
  const chance = result.noRecipe && result.reference !== null ? result.reference.successChance : result.successChance;
  return `${STRINGS.verdict.successChance}: ${formatChance(chance)}`;
}

export function resultView(index: GameIndex, result: SolveResult, flow: ResultFlow = {}): ResultView {
  const pending = flow.dependencePending === true;
  const cancelled = !pending && flow.dependenceCancelled === true;
  // Only a checked result says anything about dependence: an empty list of an
  // unchecked one is not independence.
  const checked = result.dependenceChecked && !pending && !cancelled;
  return {
    verdict: result.verdict,
    line: verdictLine(result.verdict, result.recipe !== null),
    dependsOnBadge: checked && result.dependsOn.length > 0 ? badge('dependsOn') : null,
    successChance: successChanceText(result),
    reference: referenceText(result),
    noRecipe: result.noRecipe ? STRINGS.recipe.noRecipe : null,
    reasons: result.reasons.flatMap((r) => reasonText(index, r)),
    farm: result.prismsToFarm.map((p) => prismName(index, p)),
    farmAlternatives: result.farmOptions.slice(1).map((set) => set.map((p) => prismName(index, p)).join(' + ')),
    dependsOn: checked ? result.dependsOn.map((id) => ASSUMPTION_TEXT[id].label) : [],
    dependencePending: pending ? STRINGS.verdict.dependencePending : null,
    dependenceCancelled: cancelled ? STRINGS.verdict.dependenceCancelled : null,
    estimateAssumptions: result.estimates ? result.estimateAssumptions.map((id) => ASSUMPTION_TEXT[id].label) : [],
    shortfalls: result.prismShortfalls.map((s) => {
      const prism = prismName(index, s.prism);
      const expected = formatEstimate(s.expected);
      return { prism, expected, count: s.count, text: STRINGS.verdict.shortfall(prism, expected, s.count) };
    }),
    costWarning: costWarningView(index, result),
    list: result.recipe === null ? null : recipeView(index, result.recipe),
    materialsLine: result.materials === null ? null : materialsLine(result.materials),
    materials: result.materials === null ? null : materialLines(index, result.materials),
    replan: result.recipe === null ? null : STRINGS.recipe.replan,
    alternative: alternativeView(index, result),
  };
}

// --- Progress ---------------------------------------------------------------

/** How long a request runs before its progress detail and the Cancel button appear, so fast solves flash neither. */
export const PROGRESS_DETAIL_DELAY_MS = 300;

/** The stages that explore states: only they show the state count. */
const EXPLORING_STAGES: ReadonlySet<SolveStage> = new Set<SolveStage>(['safeSearch', 'allRoutes', 'prisms']);

const COUNT = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });

export interface ProgressDetailView {
  /** The stage name; null before the first report. */
  stage: string | null;
  /** "вариант k из n" of the dependence check; null otherwise. */
  alternative: string | null;
  /** The state count (exploring stages only), the pass, the lower-bound chance: whichever the report carries. */
  counters: readonly string[];
  /** Whole seconds since the request started. */
  elapsed: string;
}

export interface ProgressView {
  /** The short text: "Планирую…" or the dependence-pending text. */
  text: string;
  /** The detail; null for the first `PROGRESS_DETAIL_DELAY_MS` of a request. */
  detail: ProgressDetailView | null;
  /** Whether the Cancel button is shown: with the detail. */
  cancel: boolean;
}

/**
 * What the page shows while a request runs: the short text at once, and
 * after `PROGRESS_DETAIL_DELAY_MS` the stage, its counters, the elapsed
 * time and the Cancel button. Exploration has no total, so no percentage or
 * "N of M" is shown for it. No running chance is shown.
 */
export function progressView(progress: SolveProgress | null, elapsedMs: number, request: 'solve' | 'dependence'): ProgressView {
  const text = request === 'solve' ? STRINGS.verdict.solving : STRINGS.verdict.dependencePending;
  if (elapsedMs < PROGRESS_DETAIL_DELAY_MS) return { text, detail: null, cancel: false };
  const elapsed = STRINGS.progress.elapsed(Math.floor(elapsedMs / 1000));
  if (progress === null) return { text, detail: { stage: null, alternative: null, counters: [], elapsed }, cancel: true };
  const counters: string[] = [];
  if (progress.states !== null && EXPLORING_STAGES.has(progress.stage)) counters.push(STRINGS.progress.states(COUNT.format(progress.states)));
  if (progress.pass !== null) counters.push(STRINGS.progress.pass(progress.pass));
  const a = progress.alternative;
  return {
    text,
    detail: {
      stage: STRINGS.progress.stages[progress.stage],
      alternative: a === null ? null : STRINGS.progress.alternative(a.index, a.count),
      counters,
      elapsed,
    },
    cancel: true,
  };
}

// --- Errors ---------------------------------------------------------------

export function errorMessage(error: unknown): string {
  if (error instanceof ExplorationCapError) return STRINGS.verdict.capError(error.cap);
  if (error instanceof RecipeSearchCapError) return STRINGS.verdict.recipeCapError(error.cap);
  return `${STRINGS.verdict.error} ${error instanceof Error ? error.message : String(error)}`;
}

// --- Affix lists ----------------------------------------------------------

/** One affix of either list. */
export interface AffixRowView {
  key: string;
  /** The row's or target entry's index, for its remove action. */
  index: number;
  affix: string;
  /** The affix is in both lists: a safe route never changes it. */
  kept: boolean;
  /** Current rows only: the row is enchanted at the Occultist. */
  enchanted: boolean;
}

export interface AffixListView {
  rows: readonly AffixRowView[];
  /** The affixes the add picker offers: legal on the item type and not in this list yet; none when full. */
  addOptions: readonly string[];
  full: boolean;
}

/** The two lists: the affixes the item has now and the affixes wanted. */
export interface AffixListsView {
  current: AffixListView;
  wanted: AffixListView;
}

export function affixListsView(index: GameIndex, state: Pick<PlannerState, 'item' | 'target'>): AffixListsView {
  const { item, target } = state;
  const classes = classifyRows(item, target);
  const onItem = new Set(item.rows.map((r) => r.affix));
  const list = (rows: AffixRowView[], used: readonly string[]): AffixListView => {
    const full = used.length >= MAX_ROWS;
    return { rows, addOptions: full ? [] : legalAffixNames(index, item.itemType, used), full };
  };
  return {
    current: list(
      item.rows.map((r, i) => ({ key: `${i}-${r.affix}`, index: i, affix: r.affix, kept: classes[i]?.kept ?? false, enchanted: r.enchanted })),
      item.rows.map((r) => r.affix),
    ),
    wanted: list(
      target.affixes.map((a, i) => ({ key: `${i}-${a}`, index: i, affix: a, kept: onItem.has(a), enchanted: false })),
      target.affixes,
    ),
  };
}

// --- Advanced ---------------------------------------------------------------

/** The collapsed Advanced section's header: its heading, and a notice when a setting is not at its default. */
export interface AdvancedView {
  heading: string;
  /** "изменено: 1 правило, заданы запасы 2 призм"; null when every assumption is at its default and every prism count is blank. */
  notice: string | null;
}

export function advancedView(assumptions: Assumptions, inventory: InventoryInput): AdvancedView {
  const rules = ASSUMPTION_IDS.filter((id) => assumptions[id] !== DEFAULT_ASSUMPTIONS[id]).length;
  const prisms = Object.values(inventory).filter((c) => c !== null && c !== undefined).length;
  const parts: string[] = [];
  if (rules > 0) parts.push(STRINGS.advanced.rulesChanged(rules));
  if (prisms > 0) parts.push(STRINGS.advanced.prismsSet(prisms));
  return { heading: STRINGS.advanced.heading, notice: parts.length > 0 ? parts.join(', ') : null };
}

// --- Settings ---------------------------------------------------------------

export interface ChoiceView {
  key: string;
  value: Assumptions[AssumptionId];
  label: string;
  isDefault: boolean;
  selected: boolean;
}

export interface AssumptionView {
  id: AssumptionId;
  label: string;
  description: string;
  /** Whether the rule changes what is possible or only the estimates. */
  effect: string;
  defaultLabel: string;
  choices: readonly ChoiceView[];
}

export function settingsView(assumptions: Assumptions): AssumptionView[] {
  return ASSUMPTION_IDS.map((id) => {
    const def = ASSUMPTIONS[id];
    const text = ASSUMPTION_TEXT[id];
    const choices = (def.choices as readonly { value: Assumptions[AssumptionId] }[]).map((c) => ({
      key: String(c.value),
      value: c.value,
      label: text.choices[String(c.value)] ?? String(c.value),
      isDefault: c.value === DEFAULT_ASSUMPTIONS[id],
      selected: c.value === assumptions[id],
    }));
    return {
      id,
      label: text.label,
      description: text.description,
      effect: def.affectsPossibility ? STRINGS.settings.possibility : STRINGS.settings.probability,
      defaultLabel: `${STRINGS.settings.default}: ${text.choices[String(DEFAULT_ASSUMPTIONS[id])] ?? String(DEFAULT_ASSUMPTIONS[id])}`,
      choices,
    };
  });
}

export interface PrismCountView {
  id: string;
  name: string;
  /** The input's text: "" for blank. */
  value: string;
}

export function prismCountsView(index: GameIndex, inventory: InventoryInput): PrismCountView[] {
  return index.prisms.map((p) => {
    const count = inventory[p.id];
    return { id: p.id, name: p.name, value: count === null || count === undefined ? '' : String(count) };
  });
}

/**
 * A count input's text as the inventory stores it. Only blank is null (the
 * prism counts as available); a number is clamped to a whole count of zero or
 * more, and any other text is 0, so a bad entry never makes a prism the
 * player lacks available.
 */
export function parseCountInput(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

// --- Footer -----------------------------------------------------------------

export interface FooterView {
  build: string;
  commit: string;
  repo: string;
}

export function footerView(index: GameIndex): FooterView {
  const { build, commit, repo } = index.data.d4data;
  return { build, commit, repo };
}
