import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { item, target } from '../rules/testUtil.ts';
import * as exploreModule from './explore.ts';
import { solve } from './solve.ts';

vi.mock('./explore.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./explore.ts')>();
  return { ...actual, explore: vi.fn(actual.explore) };
});

describe('dependence check errors', () => {
  it('propagates an error of the alternative re-solve that is not the state cap', () => {
    const explore = vi.mocked(exploreModule.explore);
    const actual = explore.getMockImplementation();
    if (actual === undefined) throw new Error('no implementation');
    // The main solve is safe with the prisms at hand and explores once; the next call is a re-solve.
    explore.mockImplementationOnce(actual).mockImplementationOnce(() => {
      throw new TypeError('broken invariant');
    });
    const state = item('Axe', ['Strength+ga', 'Life On Hit']);
    const goal = target('Strength+ga', 'Weapon Damage', 'Maximum Life');
    expect(() => solve(state, goal, DEFAULT_ASSUMPTIONS, {})).toThrow('broken invariant');
  });
});
