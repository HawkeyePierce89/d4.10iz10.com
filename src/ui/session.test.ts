import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildIndex, gameData, gameIndex } from '../data/gameData.ts';
import { item, prismId, target } from '../rules/testUtil.ts';
import { initialState, makeReducer, type PlannerState } from './reducer.ts';
import { App } from './App.tsx';
import { STRINGS } from './strings.ru.ts';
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
    item: item('Boots', ['Movement Speed', 'Strength+ench', 'Armor']),
    target: target('Movement Speed', 'Strength', 'to War Cry'),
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

  it('keeps an edited prism count and item', () => {
    const adept = prismId("Adept's Tuning Prism");
    const reduce = makeReducer(gameIndex);
    const edited = reduce(sample(), { type: 'replaceItem', item: item('Boots', ['Movement Speed', 'Strength+ench', 'Armor', 'Maximum Life']) });
    const after = reduce(edited, { type: 'setPrismCount', prism: adept, count: 3 });
    expect(after.inventory[adept]).toBe(3);
    const storage = new MemoryStorage();
    saveSession(storage, gameIndex, after);
    const loaded = loadSession(storage, gameIndex);
    expect(loaded).toEqual(after);
    expect(loaded?.inventory[adept]).toBe(3);
    expect(SESSION_FORMAT).toBe(3);
  });

  it('keeps a non-Legendary item with four rows', () => {
    const state: PlannerState = { ...sample(), item: item('Boots', ['Movement Speed', 'Strength+ench', 'Armor', 'Maximum Life'], 'nonLegendary') };
    const storage = new MemoryStorage();
    saveSession(storage, gameIndex, state);
    expect(loadSession(storage, gameIndex)).toEqual(state);
  });

  it('discards a format-2 session (a full item was promoted to Legendary) and starts fresh', () => {
    const storage = new MemoryStorage();
    const old = JSON.parse(serializeSession(gameIndex, sample())) as Record<string, unknown>;
    storage.setItem(sessionKey(gameIndex), JSON.stringify({ ...old, format: 2 }));
    expect(loadSession(storage, gameIndex)).toBeNull();
    expect(storage.map.has(sessionKey(gameIndex))).toBe(false);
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

  it('discards a format-1 session (Greater Affix and protection flags) and starts fresh', () => {
    const storage = new MemoryStorage();
    const old = {
      format: 1,
      dataVersion: gameIndex.dataVersion,
      state: {
        ...sample(),
        item: { itemType: 'Boots', rarity: 'nonLegendary', rows: [{ affix: 'Movement Speed', ga: true, enchanted: false, manualProtect: true }] },
        target: { affixes: [{ affix: 'Movement Speed', ga: true }] },
      },
    };
    storage.setItem(sessionKey(gameIndex), JSON.stringify(old));
    expect(loadSession(storage, gameIndex)).toBeNull();
    expect(storage.map.has(sessionKey(gameIndex))).toBe(false);
    // Even with the current format number, the old target shape ({ affix, ga }
    // entries) does not parse. Old rows alone would: their extra flags are
    // dropped, so the format number is what discards them.
    expect(parseSession(gameIndex, JSON.stringify({ ...old, format: SESSION_FORMAT }))).toBeNull();
    const oldRowsOnly = { ...old, format: SESSION_FORMAT, state: { ...old.state, target: { affixes: ['Movement Speed'] } } };
    expect(parseSession(gameIndex, JSON.stringify(oldRowsOnly))?.item.rows).toEqual([{ affix: 'Movement Speed', enchanted: false }]);

    // The page then starts from the initial state, without error.
    storage.setItem(sessionKey(gameIndex), JSON.stringify(old));
    const html = renderToStaticMarkup(createElement(App, { storage }));
    expect(html).toContain(STRINGS.verdict.noTarget);
    expect(html).not.toContain('Movement Speed');
    // Loading removed it; effects do not run in a server render, so nothing was saved back.
    expect(storage.map.has(sessionKey(gameIndex))).toBe(false);
  });

  it('saves no Greater Affix or protection key', () => {
    const text = serializeSession(gameIndex, sample());
    expect(text).not.toContain('"ga"');
    expect(text).not.toContain('manualProtect');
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
    ['an affix illegal on the item type', (s) => ((s.item as Record<string, unknown>).rows = [{ affix: 'Weapon Damage', enchanted: false }])],
    ['a duplicate row', (s) => {
      const r = { affix: 'Strength', enchanted: false };
      (s.item as Record<string, unknown>).rows = [r, r];
    }],
    ['two enchanted rows', (s) => {
      (s.item as Record<string, unknown>).rows = [
        { affix: 'Strength', enchanted: true },
        { affix: 'Armor', enchanted: true },
      ];
    }],
    ['five rows', (s) => {
      (s.item as Record<string, unknown>).rows = ['Strength', 'Armor', 'Movement Speed', 'Fire Resistance', 'Cold Resistance'].map((affix) => ({ affix, enchanted: false }));
    }],
    ['an unknown rarity', (s) => ((s.item as Record<string, unknown>).rarity = 'rare')],
    ['a missing target', (s) => delete s.target],
    ['an illegal target affix', (s) => (s.target = { affixes: ['Weapon Damage'] })],
    ['a duplicate target affix', (s) => (s.target = { affixes: ['Strength', 'Strength'] })],
    ['a target entry that is not an affix name', (s) => (s.target = { affixes: [{ affix: 'Strength' }] })],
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
