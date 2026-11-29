// The planner's result as the page shows it: pure functions from a solver
// result, the planner state and the game index to display data. Components
// only lay this out, so every rule about what the player sees is tested
// here without a DOM.
//
// - Every chance and every expected count carries the estimate label.
// - Every verdict has a glyph and a text label, so the states differ
//   without colour; dependence on an unverified rule is a badge of its own.
// - A prism shortfall is a non-blocking warning: it never changes the badge.

import type { GameIndex } from '../data/gameData.ts';
import type { OperationId } from '../data/schema.ts';
import type { ActionAnalysis, Outcome } from '../rules/actions.ts';
import { ASSUMPTIONS, ASSUMPTION_IDS, DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { classifyRow, classifyRows } from '../rules/classify.ts';
import { MAX_ROWS, type AssumptionId, type Assumptions, type ItemState, type Target } from '../rules/types.ts';
import { ExplorationCapError } from '../solver/explore.ts';
import { chanceFloorPercent, type SolveProgress, type SolveStage } from '../solver/progress.ts';
import type { ExpectedMaterials, NextStep, RiskyRoute, RouteStep, SolveReason, SolveResult, StepAction, StepRow, VerdictKind } from '../solver/types.ts';
import { legalAffixNames } from './affixOptions.ts';
import type { InventoryInput, PlannerAction, PlannerState } from './reducer.ts';
import { ASSUMPTION_TEXT, BADGE_TEXT, itemTypeLabel, solveReasonText, stateProblemText, STRINGS, type BadgeKind } from './strings.ru.ts';

// --- Numbers ----------------------------------------------------------------

const NUMBER = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });

/** An estimated count: "≈ 3,4 (оценка)". */
export function formatEstimate(n: number): string {
  return `≈ ${NUMBER.format(n)} ${STRINGS.estimate}`;
}

/** An estimated chance: "≈ 33,3 % (оценка)". Tiny and near-certain chances are not rounded to 0 or 100. */
export function formatChance(p: number): string {
  const pct = p * 100;
  if (pct > 0 && pct < 0.1) return `< 0,1 % ${STRINGS.estimate}`;
  if (pct > 99.9 && pct < 100) return `> 99,9 % ${STRINGS.estimate}`;
  return `≈ ${NUMBER.format(pct)} % ${STRINGS.estimate}`;
}

// --- Names ------------------------------------------------------------------

export function prismName(index: GameIndex, id: string): string {
  return index.prism(id)?.name ?? id;
}

export function operationName(index: GameIndex, id: OperationId): string {
  return index.data.operations.find((o) => o.id === id)?.name ?? id;
}

function quoted(names: readonly string[]): string {
  return names.map((n) => `«${n}»`).join(', ');
}

/** A row of a route step: by index on the current item, by affix, or by the class it belongs to. */
export function stepRowText(row: StepRow): string {
  const base =
    row.affix !== null && row.index !== null
      ? STRINGS.row.indexed(row.index + 1, row.affix)
      : row.affix !== null
        ? STRINGS.row.known(row.affix)
        : STRINGS.row.anyOf(quoted(row.candidates.slice(0, 3)), row.candidates.length);
  const flags: string[] = [];
  if (row.kept) flags.push(STRINGS.row.kept);
  if (row.enchanted) flags.push(STRINGS.row.enchanted);
  return flags.length > 0 ? `${base} (${flags.join(', ')})` : base;
}

/** A row of a concrete item, with its flags against the target. */
export function itemRowText(item: ItemState, target: Target, index: number): string {
  const row = item.rows[index];
  if (row === undefined) return STRINGS.row.indexed(index + 1, '?');
  return stepRowText({
    index,
    affix: row.affix,
    candidates: [row.affix],
    kept: classifyRow(row, target).kept,
    enchanted: row.enchanted,
  });
}

/** One route step as a line: the Cube recipe and prism, or the Occultist row and what it becomes. */
export function stepActionText(index: GameIndex, action: StepAction): string {
  if (action.kind === 'cube') {
    return `${STRINGS.next.cube}: ${operationName(index, action.operation)} — ${action.prism === null ? STRINGS.next.noPrism : prismName(index, action.prism)}`;
  }
  const row = stepRowText(action.row);
  const into = action.into;
  const what =
    into === 'keep'
      ? STRINGS.next.occultistKeep(row)
      : into.affix !== null
        ? STRINGS.next.occultistInto(row, into.affix)
        : STRINGS.next.occultistAnyOf(row, into.candidates.length);
  return `${STRINGS.next.occultist}: ${what}`;
}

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

export function verdictLine(verdict: VerdictKind): VerdictLineView {
  return { kind: verdict, ...BADGE_TEXT[verdict], text: STRINGS.verdict[verdict] };
}


// --- Next action ------------------------------------------------------------

/** The action that reports an outcome: the outcome's item, and the prism the step used. */
export type ReportOutcomeAction = Extract<PlannerAction, { type: 'reportOutcome' }>;

export interface OutcomeView {
  key: string;
  /** The row the outcome changes, or "" when it adds a row; outcomes are grouped by it. */
  group: string;
  text: string;
  chance: string;
  probability: number;
  /** The item after this outcome. */
  item: ItemState;
  /** Reports this outcome: one click on its button dispatches it. */
  action: ReportOutcomeAction;
}

/** Outcomes that change the same row (or that add a row), shown as one group of buttons. */
export interface OutcomeGroupView {
  key: string;
  /** The row the group's outcomes change, kept ones marked; "new row" for outcomes that add one. */
  label: string;
  outcomes: readonly OutcomeView[];
}

/** A row the next step can change: its text with the estimated chance, and whether it is kept. */
export interface TouchView {
  text: string;
  kept: boolean;
}

export interface ActionView {
  kind: 'cube' | 'occultist';
  title: string;
  detail: string;
  /** Rows the action can change, each with its estimated chance; kept ones flagged. */
  touches: readonly TouchView[];
  /** Shown instead of `touches` when the action changes no row. */
  touchesNone: string;
  /** Every outcome, in the order of `outcomeGroups`. */
  outcomes: readonly OutcomeView[];
  /** The outcomes, grouped by the row they change, in row order; each reports itself. */
  outcomeGroups: readonly OutcomeGroupView[];
  safe: boolean;
  /** Why the action is or is not safe: the reason, then each kept row it can hit. */
  safety: readonly string[];
  /** Occultist only: the estimated number of enchants. */
  expectedEnchants: string | null;
}

function outcomeText(item: ItemState, target: Target, analysis: ActionAnalysis, outcome: Outcome): string {
  const { action } = analysis;
  const row = outcome.sourceRow === null ? '' : itemRowText(item, target, outcome.sourceRow);
  if (action.kind === 'occultist') {
    if (outcome.offered === false) return STRINGS.outcome.notOffered(row);
    const keep = item.rows[action.row]?.affix === action.affix;
    return keep ? STRINGS.outcome.kept(row) : STRINGS.outcome.enchanted(row, outcome.affix ?? action.affix);
  }
  if (action.operation === 'addAffix') return STRINGS.outcome.added(outcome.affix ?? '?');
  if (outcome.affix === null) return STRINGS.outcome.removed(row);
  const before = outcome.sourceRow === null ? undefined : item.rows[outcome.sourceRow]?.affix;
  return before === outcome.affix ? STRINGS.outcome.rerolledSame(row) : STRINGS.outcome.rerolled(row, outcome.affix);
}

/**
 * Outcomes sorted by the row they change, in row order (outcomes that add a
 * row first), most likely first within a row. The chance of a non-keep
 * Occultist outcome is for one enchant, and says so. Each carries the
 * action that reports it.
 */
export function outcomeViews(item: ItemState, target: Target, next: NextStep): OutcomeView[] {
  const { action, analysis } = next;
  const prism = action.kind === 'cube' ? action.prism : null;
  const perEnchant = action.kind === 'occultist' && item.rows[action.row]?.affix !== action.affix;
  const views = analysis.outcomes.map(
    (o, i): OutcomeView & { row: number } => ({
      key: String(i),
      row: o.sourceRow ?? -1,
      group: o.sourceRow === null ? '' : itemRowText(item, target, o.sourceRow),
      text: outcomeText(item, target, analysis, o),
      chance: perEnchant ? `${formatChance(o.probability)}, ${STRINGS.outcome.perEnchant}` : formatChance(o.probability),
      probability: o.probability,
      item: o.state,
      action: { type: 'reportOutcome', item: o.state, prism },
    }),
  );
  views.sort((a, b) => a.row - b.row || b.probability - a.probability || a.text.localeCompare(b.text));
  return views.map(({ row: _row, ...v }) => v);
}

/** Outcome views, in their order, grouped by the row they change. */
export function groupOutcomes(outcomes: readonly OutcomeView[]): OutcomeGroupView[] {
  const groups: { key: string; label: string; outcomes: OutcomeView[] }[] = [];
  for (const o of outcomes) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.key === o.group) last.outcomes.push(o);
    else groups.push({ key: o.group, label: o.group === '' ? STRINGS.next.outcomesAdded : o.group, outcomes: [o] });
  }
  return groups;
}

export function actionView(index: GameIndex, item: ItemState, target: Target, next: NextStep): ActionView {
  const { action, analysis } = next;
  // The same chance the kept-row hits carry, so the two lists agree under every assumption.
  const classes = classifyRows(item, target);
  // An Occultist keep only locks its row: it changes none.
  const keep = action.kind === 'occultist' && item.rows[action.row]?.affix === action.affix;
  const touches = keep
    ? []
    : analysis.sourceRows.map((r) => ({
        text: `${itemRowText(item, target, r)}: ${formatChance(analysis.sourceRowChance)}`,
        kept: classes[r]?.kept ?? false,
      }));
  const hitLine = (h: { row: number; chance: number }): string => `${itemRowText(item, target, h.row)}: ${formatChance(h.chance)}`;

  let title: string;
  let detail: string;
  if (action.kind === 'cube') {
    title = `${STRINGS.next.cube}: ${operationName(index, action.operation)}`;
    detail = action.prism === null ? STRINGS.next.noPrism : prismName(index, action.prism);
  } else {
    const row = itemRowText(item, target, action.row);
    title = STRINGS.next.occultist;
    detail = keep
      ? STRINGS.next.occultistKeep(row)
      : next.anyOf !== undefined
        ? STRINGS.next.occultistIntoAny(row, quoted(next.anyOf))
        : STRINGS.next.occultistInto(row, action.affix);
  }
  const outcomes = outcomeViews(item, target, next);
  const safety = analysis.safe ? [keep ? STRINGS.next.safeKeep : STRINGS.next.safe] : [STRINGS.next.unsafe, ...analysis.keptHits.map(hitLine)];
  return {
    kind: action.kind,
    title,
    detail,
    touches,
    touchesNone: keep ? STRINGS.next.touchesNoneKeep : STRINGS.next.touchesNone,
    outcomes,
    outcomeGroups: groupOutcomes(outcomes),
    safe: analysis.safe,
    safety,
    expectedEnchants: action.kind === 'occultist' && !keep ? formatEstimate(analysis.expectedOperations) : null,
  };
}

// --- Materials, steps and routes -------------------------------------------

export interface MaterialLine {
  label: string;
  value: string;
}

export function materialLines(index: GameIndex, m: ExpectedMaterials): MaterialLine[] {
  const lines: MaterialLine[] = [
    { label: STRINGS.next.operations, value: formatEstimate(m.operations) },
    { label: STRINGS.next.cubeCrafts, value: formatEstimate(m.cube) },
    { label: STRINGS.next.occultistEnchants, value: formatEstimate(m.occultist) },
  ];
  if (m.prisms > 0) lines.push({ label: STRINGS.next.prismsTotal, value: formatEstimate(m.prisms) });
  for (const p of index.prisms) {
    const n = m.byPrism[p.id];
    if (n !== undefined && n > 0) lines.push({ label: p.name, value: formatEstimate(n) });
  }
  return lines;
}

export interface StepView {
  text: string;
  /** Kept rows the step can change, with chances. */
  keptHits: readonly string[];
  /** The step is repeated until its outcome comes. */
  repeats: boolean;
}

export function stepView(index: GameIndex, step: RouteStep): StepView {
  const line = (h: { row: StepRow; chance: number }): string => `${STRINGS.routes.hits} ${stepRowText(h.row)}: ${formatChance(h.chance)}`;
  return {
    text: stepActionText(index, step.action),
    keptHits: step.keptHits.map(line),
    repeats: step.repeatChance > 0,
  };
}

export interface RouteView {
  rank: number;
  title: string;
  loss: string;
  success: string;
  steps: readonly StepView[];
  materials: readonly MaterialLine[];
}

export function routeView(index: GameIndex, route: RiskyRoute, rank: number): RouteView {
  const steps = route.steps.map((s) => stepView(index, s));
  return {
    rank,
    // A route always has its first step: the start is never the goal.
    title: steps[0]?.text ?? '',
    loss: `${STRINGS.routes.loss} ${formatChance(route.lossChance)}`,
    success: `${STRINGS.routes.success} ${formatChance(route.successChance)}`,
    steps,
    materials: materialLines(index, route.materials),
  };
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
  /** Risky only: the chance the recommended route reaches the goal without a loss. */
  successChance: string | null;
  reasons: readonly string[];
  /** Prism names to farm for the recommended route. */
  farm: readonly string[];
  /** Other smallest prism sets that also work, as lines. */
  farmAlternatives: readonly string[];
  /** Labels of the unverified rules the verdict or next step depend on; empty while the check is pending. */
  dependsOn: readonly string[];
  /** "Checking dependence on unverified rules…" while that check runs; null once it answered. */
  dependencePending: string | null;
  /** The dependence check was cancelled: the "not checked" notice; null otherwise. */
  dependenceCancelled: string | null;
  /** A followed step whose confirming solve is still running: the status line; null otherwise. */
  confirming: string | null;
  /** The confirming solve changed the followed step or verdict: the notice; null otherwise. */
  changed: string | null;
  /** Labels of the assumptions the estimates rest on; empty when there are no numbers. */
  estimateAssumptions: readonly string[];
  shortfalls: readonly ShortfallView[];
  /** Safe and safe if you farm: the route is impractically expensive; the badge stays safe. */
  costWarning: CostWarningView | null;
  next: ActionView | null;
  materials: readonly MaterialLine[] | null;
  /** The route after the next step, along its most likely path. */
  route: readonly StepView[];
  routesHeading: string;
  routes: readonly RouteView[];
}

/** Where the shown result stands in the page's planning flow (`planFlow.ts`). */
export interface ResultFlow {
  confirming?: boolean;
  changed?: boolean;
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

export function resultView(index: GameIndex, state: Pick<PlannerState, 'item' | 'target'>, result: SolveResult, flow: ResultFlow = {}): ResultView {
  const { item, target } = state;
  const pending = flow.dependencePending === true;
  const cancelled = !pending && flow.dependenceCancelled === true;
  // Only a checked result says anything about dependence: an empty list of an
  // unchecked one is not independence.
  const checked = result.dependenceChecked && !pending && !cancelled;
  return {
    verdict: result.verdict,
    line: verdictLine(result.verdict),
    dependsOnBadge: checked && result.dependsOn.length > 0 ? badge('dependsOn') : null,
    successChance: result.verdict === 'risky' ? `${STRINGS.verdict.successChance}: ${formatChance(result.successChance)}` : null,
    reasons: result.reasons.flatMap((r) => reasonText(index, r)),
    farm: result.prismsToFarm.map((p) => prismName(index, p)),
    farmAlternatives: result.farmOptions.slice(1).map((set) => set.map((p) => prismName(index, p)).join(' + ')),
    dependsOn: checked ? result.dependsOn.map((id) => ASSUMPTION_TEXT[id].label) : [],
    dependencePending: pending ? STRINGS.verdict.dependencePending : null,
    dependenceCancelled: cancelled ? STRINGS.verdict.dependenceCancelled : null,
    confirming: flow.confirming === true ? STRINGS.verdict.confirming : null,
    changed: flow.changed === true ? STRINGS.verdict.changed : null,
    estimateAssumptions: result.estimates ? result.estimateAssumptions.map((id) => ASSUMPTION_TEXT[id].label) : [],
    shortfalls: result.prismShortfalls.map((s) => {
      const prism = prismName(index, s.prism);
      const expected = formatEstimate(s.expected);
      return { prism, expected, count: s.count, text: STRINGS.verdict.shortfall(prism, expected, s.count) };
    }),
    costWarning: costWarningView(index, result),
    next: result.next === null ? null : actionView(index, item, target, result.next),
    materials: result.materials === null ? null : materialLines(index, result.materials),
    route: result.steps.slice(1).map((s) => stepView(index, s)),
    routesHeading: result.verdict === 'safeNeedsPrisms' ? STRINGS.routes.alternativesHeading : STRINGS.routes.heading,
    routes: result.routes.map((r, i) => routeView(index, r, i + 1)),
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
 * "N of M" is shown for it; the chance is a lower bound, rounded down.
 */
export function progressView(progress: SolveProgress | null, elapsedMs: number, request: 'solve' | 'dependence'): ProgressView {
  const text = request === 'solve' ? STRINGS.verdict.solving : STRINGS.verdict.dependencePending;
  if (elapsedMs < PROGRESS_DETAIL_DELAY_MS) return { text, detail: null, cancel: false };
  const elapsed = STRINGS.progress.elapsed(Math.floor(elapsedMs / 1000));
  if (progress === null) return { text, detail: { stage: null, alternative: null, counters: [], elapsed }, cancel: true };
  const counters: string[] = [];
  if (progress.states !== null && EXPLORING_STAGES.has(progress.stage)) counters.push(STRINGS.progress.states(COUNT.format(progress.states)));
  if (progress.pass !== null) counters.push(STRINGS.progress.pass(progress.pass));
  if (progress.chanceAtLeast !== null) counters.push(STRINGS.progress.chanceAtLeast(NUMBER.format(chanceFloorPercent(progress.chanceAtLeast))));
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
