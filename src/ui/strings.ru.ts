// Every piece of Russian interface text lives here. Affix, prism, recipe and
// operation names are not translated: they come from the data file in
// English, exactly as the game client shows them.

import type { StateProblem } from '../rules/state.ts';
import type { AssumptionId, Rarity } from '../rules/types.ts';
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

export const STRINGS = {
  appTitle: 'Diablo IV Cube Planner',
  appSubtitle: 'Самый безопасный путь от текущего предмета варвара к желаемому через Хорадрический куб и Оккультиста.',

  item: {
    heading: 'Текущий предмет',
    itemType: 'Тип предмета',
    rarity: 'Редкость',
    rarityHint: 'Магические и редкие предметы куб обрабатывает одинаково. Четвёртое свойство делает предмет легендарным.',
    rowsHeading: 'Свойства',
    addRow: 'Добавить свойство',
    removeRow: 'Убрать',
    noRows: 'Свойств пока нет.',
    ga: 'GA',
    gaTitle: 'Великое свойство (Greater Affix)',
    enchanted: 'Зачаровано',
    enchantedTitle: 'Это свойство уже изменено у Оккультиста; куб его не трогает.',
    protect: 'Защитить',
    protectTitle: 'Это свойство нельзя менять: безопасный маршрут его не заденет.',
    full: 'На предмете уже четыре свойства.',
  },

  target: {
    heading: 'Желаемый предмет',
    hint: 'Цель достигнута, когда на предмете есть все выбранные свойства (с GA, где это отмечено). Остальные строки — «всё равно».',
    addAffix: 'Добавить свойство цели',
    removeAffix: 'Убрать',
    noAffixes: 'Цель пока пуста.',
    mustBeGa: 'Должно быть GA',
    mustBeGaTitle: 'Свойство должно быть великим. Куб и Оккультист GA не создают.',
    full: 'В цели уже четыре свойства.',
  },

  picker: {
    search: 'Поиск свойства',
    searchPlaceholder: 'Начните вводить название…',
    choose: '— выберите свойство —',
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
    error: 'Не удалось построить план:',
    capError: (cap: number) => `Слишком много состояний (больше ${cap}). Упростите цель или предмет.`,
    done: 'Цель уже достигнута: на предмете есть все нужные свойства.',
    safe: 'Есть безопасный маршрут: он не задевает защищённые строки и доходит до цели наверняка.',
    safeNeedsPrisms: 'Безопасный маршрут есть, но для него нужны призмы, которых у вас нет.',
    risky: 'Безопасного маршрута нет. Любой путь может задеть защищённую строку.',
    impossible: 'Цель недостижима.',
    farmHeading: 'Добыть призмы:',
    farmAlternatives: 'Другие подходящие наборы призм:',
    riskyFarm: 'Лучшему рискованному маршруту нужны призмы, которых у вас нет:',
    successChance: 'Шанс дойти до цели без потерь',
    reasonsHeading: 'Почему:',
    dependsHeading: 'Вердикт или следующий шаг зависят от непроверенного правила:',
    dependencePending: 'Проверяю зависимость от непроверенных правил…',
    confirming: 'Шаг взят из прежнего плана. План подтверждается…',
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
    outcomesHeading: 'Возможные исходы',
    safe: 'Безопасно: шаг не может изменить ни одну защищённую строку.',
    safeKeep: 'Безопасно: сохранение у Оккультиста строку не меняет.',
    unsafe: 'Небезопасно: шаг может изменить защищённую строку.',
    readyHeading: 'Внимание: шаг может задеть готовую строку',
    laterReadyHeading: 'Дальше маршрут может задеть готовые строки',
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
    ga: 'GA',
    protected: 'защищена',
    ready: 'готова',
    enchanted: 'зачарована',
  },

  outcome: {
    added: (affix: string) => `Добавилось «${affix}»`,
    removed: (row: string) => `Убрана ${row}`,
    rerolled: (row: string, affix: string) => `${row} → «${affix}»`,
    rerolledSame: (row: string) => `${row} осталась тем же свойством (значения перекатились, GA пропадает)`,
    enchanted: (row: string, affix: string) => `${row} стала «${affix}» (зачарована)`,
    kept: (row: string) => `${row} сохранена и закреплена`,
    notOffered: (row: string) => `Нужное свойство не предложено: ${row} осталась прежней и теперь зачарована`,
    /** Appended to the chance of an Occultist outcome: the chance is for one enchant. */
    perEnchant: 'за одно зачарование',
  },

  outcomePicker: {
    heading: 'Что получилось?',
    hint: 'Выберите исход из игры — предмет обновится и план пересчитается. Если вышло что-то другое, исправьте предмет вручную слева.',
    choose: '— выберите исход —',
    apply: 'Применить исход',
  },

  routes: {
    heading: 'Рискованные маршруты',
    alternativesHeading: 'Рискованные варианты с призмами, которые есть',
    loss: 'шанс потери',
    success: 'шанс успеха',
    step: (n: number) => `Шаг ${n}`,
    hits: 'может задеть',
  },

  settings: {
    heading: 'Настройки',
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
    case 'gaMissing':
      return `«${reason.affix}» должно быть GA, а GA-строки с ним на предмете нет. Куб и Оккультист GA не создают.`;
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
