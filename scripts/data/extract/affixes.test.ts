import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { affixDir, isActiveAffix, loadActiveAffixes, parseAffix, type RawAffix } from './affixes.ts';
import { DataFormatError, readJsonFile } from './json.ts';

const FIXTURE = fileURLToPath(new URL('../fixtures/mini', import.meta.url));
const BARB = 2;

/** An affix that passes every condition; each test breaks exactly one. */
const ACTIVE: RawAffix = {
  id: 'Base',
  eAffixType: 2,
  eMagicType: 0,
  bIsTemperedAffix: false,
  dwFlags: 1027,
  fAllowedForPlayerClass: [0, 0, 1, 0, 0, 0, 0, 0],
  nWeight: 100,
  arAllowedItemLabels: [16],
  eCategory: 0,
  family: null,
  skillTags: [],
  affixTags: [],
  attributes: [],
};

const active = (o: Partial<RawAffix>): boolean => isActiveAffix({ ...ACTIVE, ...o }, BARB);

describe('isActiveAffix', () => {
  it('accepts the base affix and the three flag values seen in practice', () => {
    expect(active({})).toBe(true);
    expect(active({ dwFlags: 1035 })).toBe(true);
    expect(active({ dwFlags: 1091 })).toBe(true);
  });

  it('accepts eAffixType 0 and 2 only', () => {
    expect(active({ eAffixType: 0 })).toBe(true);
    expect(active({ eAffixType: 1 })).toBe(false);
    expect(active({ eAffixType: 3 })).toBe(false);
  });

  it('requires eMagicType 0 and a non-tempered affix', () => {
    expect(active({ eMagicType: 1 })).toBe(false);
    expect(active({ bIsTemperedAffix: true })).toBe(false);
  });

  it('requires bit 0x1 set', () => {
    expect(active({ dwFlags: 1027 & ~0x1 })).toBe(false);
  });

  it('requires bit 0x2 set', () => {
    expect(active({ dwFlags: 1027 & ~0x2 })).toBe(false);
  });

  it('requires bit 0x4 clear', () => {
    expect(active({ dwFlags: 1027 | 0x4 })).toBe(false);
  });

  it('requires bit 0x80 clear', () => {
    expect(active({ dwFlags: 1027 | 0x80 })).toBe(false);
  });

  it('ignores bits outside the filter, including the all-labels bit 0x40', () => {
    expect(active({ dwFlags: 0x3 })).toBe(true);
    expect(active({ dwFlags: 0x3 | 0x40 | 0x8 | 0x400 })).toBe(true);
  });

  it('requires the class slot to be truthy', () => {
    expect(active({ fAllowedForPlayerClass: [1, 1, 0, 1, 1, 1, 1, 1] })).toBe(false);
    expect(active({ fAllowedForPlayerClass: [1, 1] })).toBe(false);
    expect(isActiveAffix({ ...ACTIVE, fAllowedForPlayerClass: [0, 0, 0, 1] }, 3)).toBe(true);
  });

  it('requires a positive weight and at least one allowed label', () => {
    expect(active({ nWeight: 0 })).toBe(false);
    expect(active({ nWeight: -5 })).toBe(false);
    expect(active({ arAllowedItemLabels: [] })).toBe(false);
  });
});

describe('parseAffix', () => {
  it('reads the fields the pipeline uses from a fixture file', () => {
    const file = path.join(affixDir(FIXTURE), 'Resistance_Fire.aff.json');
    const affix = parseAffix('Resistance_Fire', readJsonFile(file));
    expect(affix).toEqual({
      id: 'Resistance_Fire',
      eAffixType: 2,
      eMagicType: 0,
      bIsTemperedAffix: false,
      dwFlags: 1035,
      fAllowedForPlayerClass: [0, 0, 1, 0, 0, 0, 0, 0],
      nWeight: 50,
      arAllowedItemLabels: [16, 26, 29],
      eCategory: 1,
      family: 'Resistance_Single',
      skillTags: [],
      affixTags: ['Cube_Resistances'],
      // `__eAttribute_name__` is kept as a cross-check for name resolution.
      attributes: [{ eAttribute: 20, nParam: 1, name: 'Resistance' }],
    });
  });

  it('treats missing tag and label arrays as empty', () => {
    const affix = parseAffix('X', {
      eAffixType: 2,
      eMagicType: 0,
      dwFlags: 3,
      nWeight: 1,
      eCategory: 0,
      gbidAffixFamily: null,
    });
    expect(affix.skillTags).toEqual([]);
    expect(affix.arAllowedItemLabels).toEqual([]);
    expect(affix.attributes).toEqual([]);
    expect(affix.bIsTemperedAffix).toBe(false);
  });

  it('fails on malformed fields instead of guessing', () => {
    const base = { eAffixType: 2, eMagicType: 0, dwFlags: 3, nWeight: 1, eCategory: 0 };
    expect(() => parseAffix('X', { ...base, nWeight: '100' })).toThrow(DataFormatError);
    expect(() => parseAffix('X', { ...base, arAllowedItemLabels: [16, 'helm'] })).toThrow(/arAllowedItemLabels\[1\]/);
    expect(() => parseAffix('X', { ...base, arAllowedItemLabels: 16 })).toThrow(/must be an array/);
    expect(() => parseAffix('X', { ...base, gbidAffixFamily: 7 })).toThrow(/gbidAffixFamily/);
    expect(() => parseAffix('X', { ...base, ptItemAffixAttributes: [{ tAttribute: null }] })).toThrow(/tAttribute/);
    expect(() => parseAffix('X', [])).toThrow(/expected an object/);
  });
});

describe('loadActiveAffixes', () => {
  it('keeps exactly the active fixture affixes, in file order', () => {
    expect(loadActiveAffixes(FIXTURE, BARB).map((a) => a.id)).toEqual([
      'MovementSpeed',
      'Resistance_Fire',
      'ResourceGen',
      'Thorns',
      'Weapon_Damage_Axe',
      'Weapon_Damage_Dagger',
    ]);
  });

  it('names the file when its JSON is unreadable', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'd4-affix-'));
    try {
      mkdirSync(affixDir(root), { recursive: true });
      writeFileSync(path.join(affixDir(root), 'Broken.aff.json'), '{ not json');
      expect(() => loadActiveAffixes(root, BARB)).toThrow(/Affix Broken: unreadable JSON/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
