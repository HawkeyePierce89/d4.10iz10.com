// Number and name formatting shared by the view models.

import type { GameIndex } from '../data/gameData.ts';
import type { OperationId } from '../data/schema.ts';
import { STRINGS } from './strings.en.ts';

const NUMBER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

/** A number as the page prints it: a decimal point, digits grouped by commas, at most one decimal. */
export function formatNumber(n: number): string {
  return NUMBER.format(n);
}

/** An approximate count without the estimate label: "≈ 3.4". Only where the label follows it (the materials summary). */
export function formatApprox(n: number): string {
  return `≈ ${NUMBER.format(n)}`;
}

/** An estimated count: "≈ 3.4 (estimate)". */
export function formatEstimate(n: number): string {
  return `${formatApprox(n)} ${STRINGS.estimate}`;
}

/** A chance as a bare percentage: "≈ 33.3%". Tiny and near-certain chances are not rounded to 0 or 100. */
export function formatPercent(p: number): string {
  const pct = p * 100;
  if (pct > 0 && pct < 0.1) return '< 0.1%';
  if (pct > 99.9 && pct < 100) return '> 99.9%';
  return `≈ ${NUMBER.format(pct)}%`;
}

/** An estimated chance: "≈ 33.3% (estimate)". */
export function formatChance(p: number): string {
  return `${formatPercent(p)} ${STRINGS.estimate}`;
}

export function prismName(index: GameIndex, id: string): string {
  return index.prism(id)?.name ?? id;
}

export function operationName(index: GameIndex, id: OperationId): string {
  return index.data.operations.find((o) => o.id === id)?.name ?? id;
}

/** Names in curly quotes, comma-separated: “Armor”, “Thorns”. */
export function quoted(names: readonly string[]): string {
  return names.map((n) => `“${n}”`).join(', ');
}
