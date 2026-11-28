// Every piece of Russian interface text lives here. Affix, prism, recipe and
// operation names are not translated: they come from the data file in
// English, exactly as the game client shows them.

import type { StateProblem } from '../rules/state.ts';
import type { Rarity } from '../rules/types.ts';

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
} as const;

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
