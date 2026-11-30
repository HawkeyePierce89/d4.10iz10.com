// The bound the printed route keeps (criterion 4), over the regression
// cases, the probes and a seeded sample of the corpus: the printed route is
// safe whenever π* is, its chance equals π*'s when π* is risky, and its
// expected operations exceed π*'s by at most the margin. The test also
// measures the selection at several margins (the share of plain lists, item
// and line counts, the overhead) and logs the figures the plan's Notes
// record to justify `STATABLE_COST_MARGIN`.

import { describe, expect, it } from 'vitest';
import { OPTIMAL } from './risky.ts';
import { MAX_LIST_ITEMS, MAX_LIST_LINES, selectStrategy, STATABLE_COST_MARGIN, strategyLines, type StrategySelection } from './strategy.ts';
import { optimalPolicy, selectionInput } from './testPolicy.ts';
import { corpusSample, namedSample, type SampleInput } from './testStrategyWalk.ts';
import { policyReachable, policyReachesGoalSurely } from './winning.ts';

/** The margins measured; the default is among them. */
const MARGINS = [0, 0.05, 0.1, 0.25] as const;
const TIMEOUT_MS = 300_000;

interface Row {
  name: string;
  /** The corpus sample, or the regression cases and probes. */
  corpus: boolean;
  kind: 'safe' | 'risky';
  /** π*'s own figures. */
  star: { operations: number; successChance: number };
  /** The selection at each margin of `MARGINS`, in order. */
  at: StrategySelection[];
}

/** Every input with a route, with π* and the selection at each margin; computed once. */
let measured: Row[] | null = null;
function measurements(): Row[] {
  if (measured !== null) return measured;
  const rows: Row[] = [];
  const add = (s: SampleInput, corpus: boolean): void => {
    const p = optimalPolicy(s.input);
    if (p === null) return;
    const input = selectionInput(p);
    const star = selectStrategy(input, { budget: 1 });
    rows.push({
      name: s.name,
      corpus,
      kind: p.kind,
      star: { operations: star.operations, successChance: star.successChance },
      at: MARGINS.map((margin) => selectStrategy(input, { margin })),
    });
    // The safety of the printed route, read on its own policy.
    if (p.kind === 'safe') {
      for (const sel of rows[rows.length - 1]?.at ?? []) {
        expect(policyReachesGoalSurely(p.g, sel.policy, p.g.start), s.name).toBe(true);
        for (const st of policyReachable(p.g, sel.policy, p.g.start)) {
          if (p.g.goal[st] === true) continue;
          expect(p.g.actions[st]?.[sel.policy[st] ?? -1]?.safe, s.name).toBe(true);
        }
      }
    }
  };
  for (const s of namedSample()) add(s, false);
  for (const s of corpusSample()) add(s, true);
  measured = rows;
  return rows;
}

const overhead = (row: Row, sel: StrategySelection): number => sel.operations / row.star.operations - 1;
const lines = (sel: StrategySelection): number => strategyLines(sel.strategy);
const mean = (xs: readonly number[]): number => xs.reduce((m, x) => m + x, 0) / Math.max(1, xs.length);
const max = (xs: readonly number[]): number => xs.reduce((m, x) => Math.max(m, x), -Infinity);
const pct = (x: number): string => `${(100 * x).toFixed(1)} %`;

describe('the printed route stays within the player’s priorities', () => {
  it(
    'is safe whenever π* is, as likely as π* when π* is risky, and at most the margin dearer, at every margin measured',
    () => {
      const rows = measurements();
      expect(rows.filter((r) => !r.corpus).length).toBe(11);
      expect(rows.filter((r) => r.corpus).length).toBeGreaterThanOrEqual(30);
      for (const row of rows) {
        row.at.forEach((sel, i) => {
          const margin = MARGINS[i] as number;
          const where = `${row.name} at ${pct(margin)}`;
          if (row.kind === 'safe') {
            expect(sel.successChance, where).toBe(1);
            expect(sel.strategy.items.every((it) => it.risk === null), where).toBe(true);
          } else {
            expect(sel.successChance, where).toBeGreaterThanOrEqual(row.star.successChance - OPTIMAL * Math.max(1, row.star.successChance));
            expect(Math.abs(sel.successChance - row.star.successChance), where).toBeLessThanOrEqual(1e-6);
          }
          expect(overhead(row, sel), where).toBeLessThanOrEqual(margin + 1e-9);
          expect(overhead(row, sel), where).toBeGreaterThanOrEqual(-1e-6);
        });
      }

      // The default margin's figures, per input.
      const at = MARGINS.indexOf(STATABLE_COST_MARGIN as (typeof MARGINS)[number]);
      expect(at).toBeGreaterThanOrEqual(0);
      console.log(
        [
          `At the default margin (${pct(STATABLE_COST_MARGIN)}): input, verdict, origin, overhead, plain, items, lines`,
          ...rows.map((row) => {
            const sel = row.at[at] as StrategySelection;
            return `${row.name}: ${row.kind}, ${sel.origin}, ${pct(overhead(row, sel))}, ${sel.strategy.plain ? 'plain' : 'with exceptions'}, ${sel.strategy.items.length} items, ${lines(sel)} lines`;
          }),
        ].join('\n'),
      );
    },
    TIMEOUT_MS,
  );

  it(
    'is measured at each margin: plain lists, items, lines, overhead and the caps',
    () => {
      const rows = measurements();
      const table = MARGINS.map((margin, i) => {
        const sels = rows.map((row) => row.at[i] as StrategySelection);
        const overheads = rows.map((row) => overhead(row, row.at[i] as StrategySelection));
        return {
          margin,
          plain: sels.filter((s) => s.strategy.plain).length / sels.length,
          items: sels.map((s) => s.strategy.items.length),
          lines: sels.map(lines),
          overheads,
          overItems: sels.filter((s) => s.strategy.items.length > MAX_LIST_ITEMS).length,
          overLines: sels.filter((s) => lines(s) > MAX_LIST_LINES).length,
        };
      });
      console.log(
        [
          `${rows.length} inputs (${rows.filter((r) => !r.corpus).length} cases and probes, ${rows.filter((r) => r.corpus).length} corpus; ${rows.filter((r) => r.kind === 'risky').length} risky)`,
          'margin | plain | items mean / max | lines mean / max | overhead mean / max | over the item cap | over the line cap',
          ...table.map(
            (t) =>
              `${pct(t.margin)} | ${pct(t.plain)} | ${mean(t.items).toFixed(2)} / ${max(t.items)} | ${mean(t.lines).toFixed(2)} / ${max(t.lines)} | ${pct(mean(t.overheads))} / ${pct(max(t.overheads))} | ${t.overItems} | ${t.overLines}`,
          ),
        ].join('\n'),
      );

      // At margin 0, a route costs what π* costs.
      for (const o of table[0]?.overheads ?? []) expect(Math.abs(o)).toBeLessThanOrEqual(1e-6);
    },
    TIMEOUT_MS,
  );
});
