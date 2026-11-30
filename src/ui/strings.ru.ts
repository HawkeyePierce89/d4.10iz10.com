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
    rarityHint: 'Магические и редкие предметы куб обрабатывает одинаково. Четвёртое свойство делает предмет легендарным.',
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
    noTarget: 'Добавьте свойства цели, и планировщик предложит следующий шаг.',
    solving: 'Планирую…',
    cancelled: 'Расчёт отменён.',
    retry: 'Рассчитать снова',
    error: 'Не удалось построить план:',
    capError: (cap: number) => `Слишком много состояний (больше ${cap}). Упростите цель или предмет.`,
    done: 'Цель уже достигнута: на предмете есть все нужные свойства.',
    safe: 'Есть безопасный маршрут: он не меняет сохраняемые свойства и доходит до цели наверняка.',
    safeNeedsPrisms: 'Безопасный маршрут есть, но для него нужны призмы, которых у вас нет.',
    risky: 'Безопасного маршрута нет. Любой путь может изменить сохраняемое свойство.',
    impossible: 'Цель недостижима.',
    farmHeading: 'Добыть призмы:',
    farmAlternatives: 'Другие подходящие наборы призм:',
    riskyFarm: 'Лучшему рискованному маршруту нужны призмы, которых у вас нет:',
    successChance: 'Шанс дойти до цели без потерь',
    reasonsHeading: 'Почему:',
    dependsHeading: 'Вердикт или следующий шаг зависят от непроверенного правила:',
    dependencePending: 'Проверяю зависимость от непроверенных правил…',
    confirming: 'Шаг взят из прежнего плана. План подтверждается…',
    dependenceCancelled: 'Проверка зависимости от непроверенных правил отменена: план на них не проверен.',
    retryDependence: 'Проверить снова',
    changed: 'Пересчитанный план отличается от показанного: изменился следующий шаг или вердикт. Сверьтесь с шагом ниже.',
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
      riskyCost: 'Сравниваю рискованные маршруты',
      prisms: 'Сравниваю варианты с недостающими призмами',
    } satisfies Record<SolveStage, string>,
    /** `count` is already formatted, digits grouped. */
    states: (count: string) => `Просмотрено состояний: ${count}`,
    pass: (pass: number) => `Проход ${pass}`,
    /** `percent` is already formatted. */
    chanceAtLeast: (percent: string) => `Шанс без потерь: пока не меньше ${percent} %`,
    alternative: (index: number, count: number) => `Проверяю вариант ${index} из ${count}`,
    elapsed: (seconds: number) => `Прошло ${seconds} с`,
    cancel: 'Отмена',
  },

  next: {
    heading: 'Следующий шаг',
    cube: 'Хорадрический куб',
    noPrism: 'без призмы',
    occultist: 'Оккультист',
    occultistInto: (row: string, affix: string) => `зачаровать ${row} в «${affix}»`,
    occultistIntoAny: (row: string, affixes: string) => `зачаровать ${row} в любое из свойств: ${affixes}`,
    occultistKeep: (row: string) => `сохранить ${row} (строка закрепится)`,
    occultistAnyOf: (row: string, count: number) => `зачаровать ${row} в одно из ${count} свойств`,
    enchantsExpected: 'Ожидаемое число зачарований',
    touchesHeading: 'Какие строки может изменить',
    touchesNone: 'Ни одну: свойство добавится в свободную строку.',
    touchesNoneKeep: 'Ни одну: строка только закрепится.',
    outcomesHeading: 'Что получилось?',
    outcomesHint: 'Нажмите исход, который выпал в игре: предмет обновится и план пересчитается. Если вышло что-то другое, исправьте списки свойств вручную.',
    /** The group of outcomes that add a row rather than change one. */
    outcomesAdded: 'новая строка',
    safe: 'Безопасно: шаг не может изменить ни одну нужную строку.',
    safeKeep: 'Безопасно: сохранение у Оккультиста строку не меняет.',
    unsafe: 'Небезопасно: шаг может изменить нужную строку.',
    materialsHeading: 'Ожидаемый расход на весь маршрут',
    operations: 'Операций всего',
    cubeCrafts: 'Крафтов в кубе',
    occultistEnchants: 'Зачарований у Оккультиста',
    prismsTotal: 'Призм всего',
    routeHeading: 'Дальше по наиболее вероятному пути',
    repeat: 'повторять, пока не выпадет нужное',
  },

  row: {
    indexed: (n: number, affix: string) => `строка ${n} «${affix}»`,
    known: (affix: string) => `«${affix}»`,
    anyOf: (names: string, total: number) => `одно из свойств: ${names}${total > 3 ? '…' : ''} (всего ${total})`,
    kept: 'нужная',
    enchanted: 'зачарована',
  },

  outcome: {
    added: (affix: string) => `Добавилось «${affix}»`,
    removed: (row: string) => `Убрана ${row}`,
    rerolled: (row: string, affix: string) => `${row} → «${affix}»`,
    rerolledSame: (row: string) => `${row} осталась тем же свойством (значения перекатились)`,
    enchanted: (row: string, affix: string) => `${row} стала «${affix}» (зачарована)`,
    kept: (row: string) => `${row} сохранена и закреплена`,
    notOffered: (row: string) => `Нужное свойство не предложено: ${row} осталась прежней и теперь зачарована`,
    /** Appended to the chance of an Occultist outcome: the chance is for one enchant. */
    perEnchant: 'за одно зачарование',
  },

  routes: {
    heading: 'Рискованные маршруты',
    count: (n: number) => `(${n})`,
    alternativesHeading: 'Рискованные варианты с призмами, которые есть',
    loss: 'шанс потери',
    success: 'шанс успеха',
    step: (n: number) => `Шаг ${n}`,
    hits: 'может задеть',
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
    choices: { uniform: 'Все подходящие строки равновероятны', worstCase: 'Худший случай: задеть можно любую подходящую строку, шанс задеть строку показывается полным (шансы и стоимость маршрутов считаются как при равновероятном выборе)' },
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
    case 'fullButNotLegendary':
      return 'Предмет с четырьмя свойствами — легендарный.';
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
