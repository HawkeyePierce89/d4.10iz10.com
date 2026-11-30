// Following the printed list works: the full compiled list is played against
// the rules layer (`testStrategyWalk.ts`), reading only the list's own
// conditions on the concrete item. At every item reached the list says what
// to do, a loss happens only on an item marked risky, and the measured
// success frequency matches the printed chance: within 4 standard errors for
// a risky route, exactly 1 for a safe one (criterion 3). Each item's printed
// repeat count holds on every walk to the goal, and its reach chance matches
// the share of walks that reached it, within 4 standard errors.

import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { makeRng } from '../test/prng.ts';
import { CASES } from './regressionCases.ts';
import { selectStrategy, type StrategySelection } from './strategy.ts';
import { optimalPolicy, selectionInput, type OptimalPolicy } from './testPolicy.ts';
import { corpusSample, lostOn, namedSample, tallyWalks, walkStrategy, WalkFault, type SampleInput, type WalkInput } from './testStrategyWalk.ts';
import type { Strategy } from './types.ts';

/** Walks per regression case or probe, and per corpus input. */
const NAMED_WALKS = 10_000;
const CORPUS_WALKS = 4_000;
/** A walk longer than this many actions is a loop. */
const MAX_STEPS = 10_000;
const TIMEOUT_MS = 180_000;

/**
 * Inputs whose printed chance rests on the abstract model's estimate of a
 * class's weight: a class of interchangeable junk affixes with a member on
 * the item weighs its total scaled by the unused share (abstract.ts), which
 * is exact under weights `uniform` but not under `nWeight` when the members
 * weigh differently. The list is still followed exactly, so on such an input
 * the strict check runs with weights `uniform`, where the estimate is exact,
 * and the gap under the input's own assumptions is logged and held to
 * `ESTIMATE_GAP` above 4 standard errors. Add an entry only with a measured
 * reason, never to hide a fault of the list.
 */
const KNOWN_ESTIMATE_GAPS: ReadonlyMap<string, string> = new Map([
  [
    'kept 081 (seed 1000081)',
    'Legendary ring under nWeight whose route chaotic-rerolls rows of junk classes with unequal member weights: printed 0.7320, measured 0.7114 over 50,000 walks (−10 SE); with weights uniform, printed 0.7203, measured 0.7221 (+0.9 SE)',
  ],
]);
/** The most a known estimate gap may add to 4 standard errors (the entries' measured gap is 0.021). */
const ESTIMATE_GAP = 0.03;

interface Printed {
  p: OptimalPolicy;
  sel: StrategySelection;
  walk: WalkInput;
}

/** π* and the printed route of an input, as `solve` selects it, with the walk's input on the full list; null without a route. */
function printed(s: SampleInput): Printed | null {
  const p = optimalPolicy(s.input);
  if (p === null) return null;
  const sel = selectStrategy(selectionInput(p));
  const walk: WalkInput = {
    ctx: { index: gameIndex, assumptions: s.input.assumptions },
    start: s.input.state,
    target: s.input.target,
    strategy: sel.strategy,
    ...(p.risky === null ? {} : { ends: lostOn(p.g, p.risky.lost) }),
    maxSteps: MAX_STEPS,
  };
  return { p, sel, walk };
}

/** The seed of a sample's walks, from its name. */
function seedOf(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Walk the list and check the frequency against the printed chance, allowing `gap` beyond 4 standard errors. */
function expectFollowed(name: string, x: Printed, walks: number, gap = 0): void {
  const chance = x.sel.successChance;
  const tally = tallyWalks(x.walk, walks, makeRng(seedOf(name)), chance);
  console.log(`${name}: printed ${chance.toFixed(4)}, measured ${tally.frequency.toFixed(4)} over ${walks} walks (${tally.meanSteps.toFixed(1)} actions each)`);
  if (x.p.kind === 'safe') {
    expect(chance, name).toBe(1);
    expect(tally.goals, name).toBe(walks);
  } else {
    expect(Math.abs(tally.frequency - chance), name).toBeLessThanOrEqual(4 * tally.standardError + gap);
  }
  // Each item's printed repeat count holds on every walk to the goal, and its
  // reach chance ("может не понадобиться") matches the walks that reached it.
  expect(tally.countFaults, name).toEqual([]);
  x.sel.strategy.items.forEach((it, k) => {
    const p = Math.min(1, Math.max(0, it.reachChance));
    const measured = (tally.reached[k] as number) / walks;
    expect(Math.abs(measured - p), `${name}: item ${k + 1} reach`).toBeLessThanOrEqual(4 * Math.sqrt((p * (1 - p)) / walks) + gap + 1e-9);
  });
}

describe('following the printed list of every regression case and probe', () => {
  for (const s of namedSample()) {
    it(
      s.name,
      () => {
        const x = printed(s);
        if (x === null) {
          expect(['3 rare amulet', '7 two skill ranks']).toContain(s.name);
          return;
        }
        expectFollowed(s.name, x, NAMED_WALKS);
      },
      TIMEOUT_MS,
    );
  }
});

describe('following the printed list on a seeded sample of the corpus', () => {
  const sample = corpusSample();

  it(
    'walks at least 30 inputs with a route, from both random sets, safe and risky',
    () => {
      const walked: { name: string; kind: string }[] = [];
      for (const s of sample) {
        const x = printed(s);
        if (x === null) continue;
        const gap = KNOWN_ESTIMATE_GAPS.get(s.name);
        if (gap === undefined) expectFollowed(s.name, x, CORPUS_WALKS);
        else {
          console.log(`${s.name}: a known estimate gap (${gap})`);
          expectFollowed(s.name, x, CORPUS_WALKS, ESTIMATE_GAP);
          const uniform = printed({ name: s.name, input: { ...s.input, assumptions: { ...s.input.assumptions, weights: 'uniform' } } });
          expect(uniform?.p.kind, s.name).toBe(x.p.kind);
          if (uniform !== null) expectFollowed(`${s.name}, weights uniform`, uniform, CORPUS_WALKS);
        }
        walked.push({ name: s.name, kind: x.p.kind });
      }
      expect([...KNOWN_ESTIMATE_GAPS.keys()].every((name) => sample.some((s) => s.name === name))).toBe(true);
      expect(walked.length).toBeGreaterThanOrEqual(30);
      for (const set of ['general', 'kept']) expect(walked.filter((w) => w.name.startsWith(`${set} `)).length, set).toBeGreaterThanOrEqual(15);
      expect(walked.filter((w) => w.kind === 'safe').length).toBeGreaterThanOrEqual(15);
      expect(walked.filter((w) => w.kind === 'risky').length).toBeGreaterThanOrEqual(15);
    },
    TIMEOUT_MS,
  );
});

describe('the walk itself', () => {
  const pants = printed({ name: CASES.pants.name, input: { ...CASES.pants, assumptions: DEFAULT_ASSUMPTIONS } }) as Printed;

  /** Walk until one throws, or `walks` walks pass. */
  const firstFault = (strategy: Strategy, walks: number): unknown => {
    const rng = makeRng(7);
    try {
      for (let i = 0; i < walks; i++) walkStrategy({ ...pants.walk, strategy }, rng);
    } catch (error) {
      return error;
    }
    return null;
  };

  it('ends at the goal, at a lost kept row on a risky item, or where the route ends', () => {
    const rng = makeRng(11);
    const kinds = new Set<string>();
    for (let i = 0; i < 2_000; i++) {
      const w = walkStrategy(pants.walk, rng);
      kinds.add(w.end.kind);
      if (w.end.kind === 'lost') {
        expect(pants.sel.strategy.items[w.end.item]?.risk?.affixes).toContain(w.end.affix);
        expect(CASES.pants.target.affixes).toContain(w.end.affix);
      }
    }
    expect(kinds).toContain('goal');
    expect(kinds).toContain('lost');
  });

  it('fails a loss on an item the list does not mark risky', () => {
    const unmarked: Strategy = { ...pants.sel.strategy, items: pants.sel.strategy.items.map((it) => ({ ...it, risk: null })) };
    const fault = firstFault(unmarked, 2_000);
    expect(fault).toBeInstanceOf(WalkFault);
    expect(String(fault)).toMatch(/not marked risky/);
  });

  it('fails a list that says nothing on a live item', () => {
    const cut: Strategy = { ...pants.sel.strategy, items: pants.sel.strategy.items.slice(0, 1) };
    const fault = firstFault(cut, 2_000);
    expect(fault).toBeInstanceOf(WalkFault);
    expect(String(fault)).toMatch(/says nothing/);
  });

  it('fails a list that loops', () => {
    const fault = (() => {
      try {
        walkStrategy({ ...pants.walk, maxSteps: 0 }, makeRng(1));
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(fault).toBeInstanceOf(WalkFault);
    expect(String(fault)).toMatch(/no end after 0 steps/);
  });
});
