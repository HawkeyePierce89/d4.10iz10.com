import { describe, expect, it } from 'vitest';
import { buildIndex, gameData, gameIndex } from '../data/gameData.ts';
import { item, prismId, target } from '../rules/testUtil.ts';
import { initialState, makeReducer, type PlannerState } from './reducer.ts';
import { MemoryStorage } from './testStorage.ts';
import { loadSession, parseSession, saveSession, serializeSession, sessionKey, SESSION_FORMAT, SESSION_KEY_PREFIX } from './session.ts';

class BrokenStorage extends MemoryStorage {
  override getItem(): string | null {
    throw new Error('blocked');
  }
  override setItem(): void {
    throw new Error('quota');
  }
}

function sample(): PlannerState {
  const base = initialState(gameIndex);
  return {
    item: item('Boots', ['Movement Speed+ga', 'Strength+ench', 'Armor+prot']),
    target: target('Movement Speed+ga', 'Strength', 'to War Cry'),
    assumptions: { ...base.assumptions, families: false, occultistOffer: 3 },
    inventory: { ...base.inventory, [prismId("Adept's Tuning Prism")]: 4, [prismId('Aggressive Tuning Prism')]: 0 },
  };
}

/** A stored envelope with the state replaced by a tampered copy. */
function tampered(edit: (state: Record<string, unknown>) => void): string {
  const envelope = JSON.parse(serializeSession(gameIndex, sample())) as { state: Record<string, unknown> };
  edit(envelope.state);
  return JSON.stringify(envelope);
}

describe('session persistence', () => {
  it('round-trips the planner state through storage', () => {
    const storage = new MemoryStorage();
    saveSession(storage, gameIndex, sample());
    expect(storage.map.has(sessionKey(gameIndex))).toBe(true);
    expect(loadSession(storage, gameIndex)).toEqual(sample());
  });

  it('keeps a prism count decremented by a reported outcome', () => {
    const adept = prismId("Adept's Tuning Prism");
    const reduce = makeReducer(gameIndex);
    const after = reduce(sample(), { type: 'reportOutcome', item: item('Boots', ['Movement Speed+ga', 'Strength+ench', 'Armor+prot', 'Maximum Life']), prism: adept });
    expect(after.inventory[adept]).toBe(3);
    const storage = new MemoryStorage();
    saveSession(storage, gameIndex, after);
    const loaded = loadSession(storage, gameIndex);
    expect(loaded).toEqual(after);
    expect(loaded?.inventory[adept]).toBe(3);
    expect(SESSION_FORMAT).toBe(1);
  });

  it('versions the key with the data version', () => {
    expect(sessionKey(gameIndex)).toBe(`${SESSION_KEY_PREFIX}${gameIndex.dataVersion}`);
    const other = buildIndex({ ...gameData, d4data: { ...gameData.d4data, build: '9.9.9.1' } });
    expect(sessionKey(other)).not.toBe(sessionKey(gameIndex));
  });

  it('does not read a session saved against another data version, and clears it', () => {
    const other = buildIndex({ ...gameData, d4data: { ...gameData.d4data, build: '9.9.9.1' } });
    const storage = new MemoryStorage();
    saveSession(storage, other, sample());
    storage.setItem('unrelated', 'keep me');
    expect(loadSession(storage, gameIndex)).toBeNull();
    expect(storage.map.has(sessionKey(other))).toBe(false);
    expect(storage.getItem('unrelated')).toBe('keep me');
  });

  it('returns null when nothing is saved or there is no storage', () => {
    expect(loadSession(new MemoryStorage(), gameIndex)).toBeNull();
    expect(loadSession(null, gameIndex)).toBeNull();
    saveSession(null, gameIndex, sample());
  });

  it('survives storage that throws', () => {
    const storage = new BrokenStorage();
    expect(() => saveSession(storage, gameIndex, sample())).not.toThrow();
    expect(loadSession(storage, gameIndex)).toBeNull();
  });

  it('discards a corrupt session under the current key', () => {
    const storage = new MemoryStorage();
    storage.setItem(sessionKey(gameIndex), '{not json');
    expect(loadSession(storage, gameIndex)).toBeNull();
    expect(storage.map.has(sessionKey(gameIndex))).toBe(false);
  });

  it('rejects envelopes of another format or data version', () => {
    const text = serializeSession(gameIndex, sample());
    const env = JSON.parse(text) as Record<string, unknown>;
    expect(parseSession(gameIndex, text)).toEqual(sample());
    expect(parseSession(gameIndex, JSON.stringify({ ...env, format: SESSION_FORMAT + 1 }))).toBeNull();
    expect(parseSession(gameIndex, JSON.stringify({ ...env, dataVersion: 'other' }))).toBeNull();
    expect(parseSession(gameIndex, JSON.stringify({ ...env, state: null }))).toBeNull();
    expect(parseSession(gameIndex, '42')).toBeNull();
    expect(parseSession(gameIndex, '[]')).toBeNull();
  });

  const corruptions: [string, (s: Record<string, unknown>) => void][] = [
    ['an unknown item type', (s) => ((s.item as Record<string, unknown>).itemType = 'NoSuchType')],
    ['an unknown rarity', (s) => ((s.item as Record<string, unknown>).rarity = 'mythic')],
    ['rows that are not a list', (s) => ((s.item as Record<string, unknown>).rows = 'x')],
    ['a row without flags', (s) => ((s.item as Record<string, unknown>).rows = [{ affix: 'Strength' }])],
    ['an affix illegal on the item type', (s) => ((s.item as Record<string, unknown>).rows = [{ affix: 'Weapon Damage', ga: false, enchanted: false, manualProtect: false }])],
    ['a duplicate row', (s) => {
      const r = { affix: 'Strength', ga: false, enchanted: false, manualProtect: false };
      (s.item as Record<string, unknown>).rows = [r, r];
    }],
    ['two enchanted rows', (s) => {
      (s.item as Record<string, unknown>).rows = [
        { affix: 'Strength', ga: false, enchanted: true, manualProtect: false },
        { affix: 'Armor', ga: false, enchanted: true, manualProtect: false },
      ];
    }],
    ['five rows', (s) => {
      (s.item as Record<string, unknown>).rows = ['Strength', 'Armor', 'Movement Speed', 'Fire Resistance', 'Cold Resistance'].map((affix) => ({ affix, ga: false, enchanted: false, manualProtect: false }));
    }],
    ['four rows on a non-Legendary item', (s) => {
      const i = s.item as Record<string, unknown>;
      i.rarity = 'nonLegendary';
      i.rows = ['Strength', 'Armor', 'Movement Speed', 'Fire Resistance'].map((affix) => ({ affix, ga: false, enchanted: false, manualProtect: false }));
    }],
    ['a missing target', (s) => delete s.target],
    ['an illegal target affix', (s) => (s.target = { affixes: [{ affix: 'Weapon Damage', ga: false }] })],
    ['a duplicate target affix', (s) => (s.target = { affixes: [{ affix: 'Strength', ga: false }, { affix: 'Strength', ga: true }] })],
    ['a target entry without a GA flag', (s) => (s.target = { affixes: [{ affix: 'Strength' }] })],
    ['a negative prism count', (s) => ((s.inventory as Record<string, unknown>)[prismId("Adept's Tuning Prism")] = -1)],
    ['a fractional prism count', (s) => ((s.inventory as Record<string, unknown>)[prismId("Adept's Tuning Prism")] = 1.5)],
    ['a text prism count', (s) => ((s.inventory as Record<string, unknown>)[prismId("Adept's Tuning Prism")] = '3')],
    ['a missing inventory', (s) => delete s.inventory],
  ];

  it.each(corruptions)('discards a session with %s', (_label, edit) => {
    const storage = new MemoryStorage();
    storage.setItem(sessionKey(gameIndex), tampered(edit));
    expect(loadSession(storage, gameIndex)).toBeNull();
    expect(storage.map.size).toBe(0);
  });

  it('falls back to defaults for bad assumption values and blank for missing prism counts', () => {
    const text = tampered((s) => {
      s.assumptions = { families: 'maybe', occultistOffer: 3, extra: 1 };
      s.inventory = {};
    });
    const state = parseSession(gameIndex, text);
    expect(state?.assumptions.families).toBe(initialState(gameIndex).assumptions.families);
    expect(state?.assumptions.occultistOffer).toBe(3);
    expect(Object.values(state?.inventory ?? { x: 1 }).every((c) => c === null)).toBe(true);
  });
});
