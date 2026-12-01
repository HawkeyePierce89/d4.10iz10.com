// Every piece of Russian interface text lives here. Affix, prism, recipe and
// operation names are not translated: they come from the data file in
// English, exactly as the game client shows them.

import type { StateProblem } from '../rules/state.ts';
import type { AssumptionId, Rarity } from '../rules/types.ts';
import type { SolveStage } from '../solver/progress.ts';
import type { SolveReason, VerdictKind } from '../solver/types.ts';

/** Russian item-type labels keyed by item-type id from the data file. */
export const ITEM_TYPE_LABELS: Readonly<Record<string, string>> = {
  Helm: 'Шлем',
  ChestArmor: 'Нагрудник',
  Gloves: 'Перчатки',
  Legs: 'Штаны',
  Boots: 'Сапоги',
  Amulet: 'Амулет',
  Ring: 'Кольцо',
  Axe: 'Топор',
  Mace: 'Булава',
  Sword: 'Меч',
  Flail: 'Цеп',
  Axe2H: 'Двуручный топор',
  Mace2H: 'Двуручная булава',
  Sword2H: 'Двуручный меч',
  Polearm: 'Древковое оружие',
};

/** The Russian label of an item type, falling back to its English name. */
export function itemTypeLabel(id: string, englishName: string): string {
  return ITEM_TYPE_LABELS[id] ?? englishName;
}

export const RARITY_LABELS: Readonly<Record<Rarity, string>> = {
  nonLegendary: 'Магический или редкий',
  legendary: 'Легендарный',
};

/**
 * The Russian plural form for a count: `one` for 1, 21, 31…; `few` for 2–4,
 * 22–24…; `many` for the rest (0, 5–20, 25…).
 */
export function ruPlural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export const STRINGS = {
  appTitle: 'Diablo IV Cube Planner',
  appSubtitle: 'Самый безопасный путь от текущего предмета варвара к желаемому через Хорадрический куб и Оккультиста.',

  item: {
    heading: 'Текущий предмет',
    itemType: 'Тип предмета',
    rarity: 'Редкость',
    rarityHint: 'Редкость вы выбираете сами: рецепт куба, делающий предмет легендарным, не учитывается, и четвёртое свойство редкость не меняет.',
    addRow: 'Добавить свойство',
    removeRowLabel: (affix: string) => `Убрать «${affix}» с предмета`,
    noRows: 'Свойств пока нет.',
    enchanted: 'Зачаровано у Оккультиста',
    enchantedTitle: 'Это свойство уже изменено у Оккультиста; куб его не трогает, а зачаровать можно только его.',
    full: 'На предмете уже четыре свойства.',
  },

  target: {
    heading: 'Желаемый предмет',
    hint: 'Цель достигнута, когда на предмете есть все выбранные свойства. Свойство, которое есть в обоих списках, сохраняется: безопасный маршрут его не трогает. Остальные строки можно менять.',
    addAffix: 'Добавить свойство цели',
    removeAffixLabel: (affix: string) => `Убрать «${affix}» из цели`,
    noAffixes: 'Цель пока пуста.',
    full: 'В цели уже четыре свойства.',
  },

  /** Marks of an affix that is in both lists. */
  lists: {
    /** Visually hidden label of a kept row. */
    kept: 'сохраняется',
    keptTitle: 'Это свойство есть и на предмете, и в цели: безопасный маршрут его не меняет.',
  },

  /** The field that adds an affix to either list. */
  combobox: {
    placeholder: 'Начните вводить название…',
    noMatches: 'Ничего не найдено.',
  },

  session: {
    reset: 'Начать заново',
    resetTitle: 'Очистить предмет, цель и настройки.',
  },

  /** Appended to every estimated number and chance. */
  estimate: '(оценка)',

  verdict: {
    heading: 'Вердикт',
    noTarget: 'Добавьте свойства цели, и планировщик составит план.',
    solving: 'Планирую…',
    cancelled: 'Расчёт отменён.',
    retry: 'Рассчитать снова',
    error: 'Не удалось построить план:',
    capError: (cap: number) => `Слишком много состояний (больше ${cap}). Упростите цель или предмет.`,
    recipeCapError: (cap: number) => `Слишком много вариантов рецепта (больше ${cap}). Упростите цель или предмет.`,
    done: 'Цель уже достигнута: на предмете есть все нужные свойства.',
    safe: 'Есть безопасный маршрут: он не меняет сохраняемые свойства и доходит до цели наверняка.',
    safeNeedsPrisms: 'Безопасный маршрут есть, но для него нужны призмы, которых у вас нет.',
    risky: 'Безопасного маршрута нет. Любой путь может изменить сохраняемое свойство.',
    /** The verdicts of a printed recipe where they differ: the reference line may still name a better route. */
    ofRecipe: {
      safeNeedsPrisms: 'Безопасный рецепт есть, но для него нужны призмы, которых у вас нет.',
      risky: 'Безопасного короткого рецепта нет: шаги ниже могут изменить сохраняемое свойство.',
    } satisfies Partial<Record<'safe' | 'safeNeedsPrisms' | 'risky', string>>,
    impossible: 'Цель недостижима.',
    farmHeading: 'Добыть призмы:',
    farmAlternatives: 'Другие подходящие наборы призм:',
    riskyFarm: 'Лучшему рискованному маршруту нужны призмы, которых у вас нет:',
    successChance: 'Шанс дойти до цели без потерь',
    reasonsHeading: 'Почему:',
    dependsHeading: 'Вердикт или план зависят от непроверенного правила:',
    dependencePending: 'Проверяю зависимость от непроверенных правил…',
    dependenceCancelled: 'Проверка зависимости от непроверенных правил отменена: план на них не проверен.',
    retryDependence: 'Проверить снова',
    estimatesNote: 'Шансы и расход — оценки. Они опираются на допущения:',
    shortfallHeading: 'Призм может не хватить (это не мешает маршруту):',
    shortfall: (prism: string, expected: string, count: number) => `${prism}: ожидаемый расход ${expected}, у вас ${count}.`,
    costWarning: (operations: string) =>
      `Маршрут безопасный, но очень дорогой: ожидаемое число операций (крафтов в Кубе и зачарований у Оккультиста) ${operations}. Вердикт от этого не меняется.`,
    costWarningCheaper: 'Маршрут станет дешевле, если добыть одну из призм (оценка с этой призмой):',
    costWarningCheaperLine: (prism: string, operations: string) => `${prism}: ожидаемое число операций ${operations}.`,
    costWarningNoCheaper: 'Ни одна недостающая призма сама по себе не делает маршрут дешевле.',
    costWarningCheaperUnknown: 'Не удалось проверить, сделает ли маршрут дешевле недостающая призма: со всеми призмами вариантов слишком много.',
  },

  /** What the page shows while a solve or a dependence check runs. */
  progress: {
    /** The solver's stages (`SolveStage`), as the player reads them. */
    stages: {
      safeSearch: 'Ищу безопасный маршрут',
      allRoutes: 'Просматриваю все маршруты, включая рискованные',
      riskyChance: 'Оцениваю шанс рискованного маршрута',
      riskyCost: 'Считаю расход рискованного маршрута',
      prisms: 'Сравниваю варианты с недостающими призмами',
      recipe: 'Составляю список шагов',
    } satisfies Record<SolveStage, string>,
    /** `count` is already formatted, digits grouped. */
    states: (count: string) => `Просмотрено состояний: ${count}`,
    pass: (pass: number) => `Проход ${pass}`,
    /** `percent` is already formatted. */
    alternative: (index: number, count: number) => `Проверяю вариант ${index} из ${count}`,
    elapsed: (seconds: number) => `Прошло ${seconds} с`,
    cancel: 'Отмена',
  },

  /** Expected material use of the printed route. */
  materials: {
    /** The compact line under the list; both counts are already formatted. */
    line: (operations: string, prisms: string) => `Ожидаемый расход: операций ${operations}, призм ${prisms}.`,
    detailHeading: 'Подробнее о расходе',
    operations: 'Операций всего',
    cubeCrafts: 'Крафтов в кубе',
    occultistEnchants: 'Зачарований у Оккультиста',
    prismsTotal: 'Призм всего',
  },

  /** The printed route as a straight recipe: one short line per step. */
  recipe: {
    heading: 'План',
    noPrism: 'без призмы',
    occultist: 'Оккультист',
    /** An unwanted affix rolled along the way, not one of the starting item's own. */
    leftover: 'выпавшее свойство',
    /** The one unwanted affix a single-row step acts on, when which one it is depends on earlier rolls. */
    extra: 'лишнее свойство',
    /** The affix on the locked (Occultist) row. */
    locked: 'закреплённое свойство',
    /** The wanted affix an "any of" step obtained. */
    obtained: 'полученное свойство',
    /** `names` are already quoted. */
    anyOf: (names: string) => `одно из ${names}`,
    /** A step that needs several of its wanted affixes on the item. */
    someOf: (need: number, names: string) => `${need} из ${names}`,
    /** A fixed number of crafts. */
    times: (n: number) => `${n} ${ruPlural(n, 'раз', 'раза', 'раз')}`,
    /** The expected number of tries; `tries` is already formatted. */
    average: (tries: string) => `в среднем ${tries}`,
    /** A removal whose number of crafts varies. */
    removeAll: 'повторять, пока все они не уйдут',
    /** `want` is already formatted. */
    untilWant: (want: string) => `повторять, пока не выпадет ${want}`,
    /** `want` is `someOf`: the item must hold that many. */
    untilHolds: (want: string) => `повторять, пока на предмете не будет ${want}`,
    need: (want: string) => `нужно ${want}`,
    needHolds: (want: string) => `на предмете нужно ${want}`,
    /** The repair of a step whose craft missed: `craft` is already formatted. */
    repairReroll: (craft: string) => `если выпало другое — ${craft}, повторять, пока не выпадет нужное`,
    repairRemoveAndAdd: (craft: string, again: string) => `если выпало другое — ${craft}, затем снова ${again}; повторять, пока не выпадет нужное`,
    lock: (what: string) => `закрепить ${what}`,
    enchant: (row: string, want: string) => `зачаровывать ${row}, пока не предложат ${want}`,
    /** `names` are already quoted; `chance` is already formatted. */
    risk: (names: string, chance: string) => `Риск: этот шаг может изменить ${names}; шанс потери на этом шаге ${chance}`,
    riskLabel: 'Рискованный шаг',
    truncated: (steps: number) =>
      `Рецепт длинный: не показано ещё ${steps} ${ruPlural(steps, 'шаг', 'шага', 'шагов')}. Выполните показанные шаги, затем обновите текущий предмет — план будет пересчитан от него.`,
    /** Under the list: the steps run in order, and a step whose aim already holds when you reach it is skipped. */
    replan: 'Шаги выполняются по порядку. Шаг, цель которого уже есть на предмете, пропускается. Если выпало что-то неожиданное, исправьте текущий предмет: план пересчитается.',
    /** `chance` is already formatted. */
    alternative: (chance: string) => `Рискованный маршрут с призмами, которые есть сейчас: шанс без потерь ${chance}`,
    /** The unrestricted route, when it is clearly better than the printed recipe; `chance` is already formatted. */
    referenceSafe: 'Есть маршрут надёжнее: безопасный. Коротким рецептом он не записывается, поэтому здесь не показан.',
    /** A farmed safe recipe whose unrestricted route is safe with the prisms at hand. */
    referenceSafeAtHand: 'Есть безопасный маршрут и с призмами, которые у вас есть. Коротким рецептом он не записывается, поэтому здесь не показан.',
    referenceRisky: (chance: string) => `Есть маршрут надёжнее: шанс без потерь ${chance}. Коротким рецептом он не записывается, поэтому здесь не показан.`,
    /** The no-recipe state: a route exists, but no short recipe does. */
    noRecipe: 'Для этого предмета короткий рецепт не найден, поэтому список шагов не показан.',
  },

  advanced: {
    heading: 'Дополнительно',
    hint: 'Запасы призм, непроверенные правила и версия данных игры.',
    /** The notice parts, joined by ", ". */
    rulesChanged: (n: number) => `изменено: ${n} ${ruPlural(n, 'правило', 'правила', 'правил')}`,
    prismsSet: (n: number) => `заданы запасы ${n} ${ruPlural(n, 'призмы', 'призм', 'призм')}`,
  },

  settings: {
    assumptionsHeading: 'Непроверенные правила',
    assumptionsHint: 'Правила, которые данные игры не подтверждают. Изменение пересчитывает план.',
    default: 'по умолчанию',
    possibility: 'Меняет, что возможно',
    probability: 'Меняет только оценки',
    prismsHeading: 'Призмы',
    prismsHint: 'Необязательно. Пусто — призма есть, количество не указано. 0 — призмы нет. Количество используется только как «есть / нет» и для предупреждения о расходе.',
    prismCount: 'Количество',
  },

  footer: {
    data: 'Данные игры',
    build: 'сборка',
    commit: 'коммит d4data',
  },
} as const;

export interface AssumptionText {
  label: string;
  description: string;
  /** Choice labels keyed by `String(value)`. */
  choices: Readonly<Record<string, string>>;
}

/** Russian text for every switchable assumption and its choices. */
export const ASSUMPTION_TEXT: Readonly<Record<AssumptionId, AssumptionText>> = {
  families: {
    label: 'Семейства свойств',
    description: 'Два свойства одного семейства не могут быть на предмете одновременно. В игре не проверено.',
    choices: { true: 'Свойства одного семейства исключают друг друга', false: 'Семейства ничего не ограничивают' },
  },
  chaoticDestination: {
    label: 'Chaotic Reroll: во что превращается строка',
    description: 'Из каких свойств выбирается новое при хаотичном перебросе.',
    choices: { data: 'Любое свойство, допустимое на типе предмета (как в данных рецепта)', differentCategory: 'Только свойство другой категории' },
  },
  sourceRowProbability: {
    label: 'Выбор строки в кубе',
    description: 'Как куб выбирает строку среди подходящих.',
    choices: { uniform: 'Все подходящие строки равновероятны', worstCase: 'Худший случай: задеть можно любую подходящую строку (на план и показанные шансы не влияет: шансы и стоимость маршрутов считаются как при равновероятном выборе)' },
  },
  weights: {
    label: 'Веса свойств',
    description: 'Насколько вероятно каждое свойство пула.',
    choices: { nWeight: 'Пропорционально весу свойства в данных игры', uniform: 'Все свойства пула равновероятны' },
  },
  occultistOffer: {
    label: 'Предложение Оккультиста',
    description: 'Сколько случайных вариантов показывает одно зачарование, кроме сохранения текущего свойства. Варианты выпадают по весу из допустимых свойств.',
    choices: { '1': 'Один вариант', '2': 'Два варианта', '3': 'Три варианта' },
  },
};

/** Russian text for a problem with a hand-entered item. */
export function stateProblemText(problem: StateProblem): string {
  switch (problem.kind) {
    case 'unknownItemType':
      return `Неизвестный тип предмета: ${problem.itemType}.`;
    case 'tooManyRows':
      return `Слишком много свойств: ${problem.count}, а можно не больше четырёх.`;
    case 'illegalAffix':
      return `Свойство «${problem.affix}» не встречается на этом типе предмета.`;
    case 'duplicateAffix':
      return `Свойство «${problem.affix}» указано дважды.`;
    case 'severalEnchanted':
      return `Зачаровано несколько свойств (${problem.count}), а у Оккультиста можно изменить только одно.`;
  }
}

export type BadgeKind = VerdictKind | 'dependsOn';

/** Glyph and label of each verdict badge: the states differ without colour. */
export const BADGE_TEXT: Readonly<Record<BadgeKind, { glyph: string; label: string }>> = {
  done: { glyph: '★', label: 'Готово' },
  safe: { glyph: '✔', label: 'Безопасно' },
  safeNeedsPrisms: { glyph: '◇', label: 'Безопасно, если добыть призму' },
  risky: { glyph: '⚠', label: 'Рискованно' },
  impossible: { glyph: '✖', label: 'Невозможно' },
  dependsOn: { glyph: '?', label: 'Зависит от непроверенного правила' },
};

/**
 * Russian text for a reason the target cannot be reached. `itemTypeLabel` is
 * the item type's label, used by `notLegal`; an invalid item is described
 * problem by problem with `stateProblemText`.
 */
export function solveReasonText(reason: Exclude<SolveReason, { kind: 'invalidItem' }>, itemTypeLabel: string): string {
  switch (reason.kind) {
    case 'notLegal':
      return `Свойство «${reason.affix}» не встречается на типе предмета «${itemTypeLabel}».`;
    case 'familyConflict':
      return `«${reason.affixes[0]}» и «${reason.affixes[1]}» из одного семейства и не могут быть на предмете одновременно (правило «${ASSUMPTION_TEXT[reason.assumption].label}»).`;
    case 'tooManyAffixes':
      return `Нужно ${reason.count} свойств, а на предмете помещается не больше ${reason.max}.`;
    case 'duplicateTarget':
      return `Свойство «${reason.affix}» указано в цели дважды.`;
    case 'unreachable':
      return 'Никакая последовательность действий не приводит к цели, даже со всеми призмами.';
  }
}
