import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { item, target } from '../rules/testUtil.ts';
import { GraphExplorer } from './explore.ts';
import { solve } from './solve.ts';

describe('dependence check errors', () => {
  it('propagates an error of the alternative re-solve that is not the state cap', () => {
    const original = GraphExplorer.prototype.graph;
    let calls = 0;
    // The main solve is safe with the prisms at hand and explores once; the next call is a re-solve.
    const graph = vi.spyOn(GraphExplorer.prototype, 'graph').mockImplementation(function (this: GraphExplorer, keep) {
      calls++;
      if (calls === 2) throw new TypeError('broken invariant');
      return original.call(this, keep);
    });
    try {
      const state = item('Axe', ['Strength+ga', 'Life On Hit']);
      const goal = target('Strength+ga', 'Weapon Damage', 'Maximum Life');
      expect(() => solve(state, goal, DEFAULT_ASSUMPTIONS, {})).toThrow('broken invariant');
      expect(calls).toBe(2);
    } finally {
      graph.mockRestore();
    }
  });
});
