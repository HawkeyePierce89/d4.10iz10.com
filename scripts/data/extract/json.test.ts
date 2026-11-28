import { describe, expect, it } from 'vitest';
import { asRecord, DataFormatError, numberField, parseStringList, refName, refNameList, stripMarkup } from './json.ts';

describe('json helpers', () => {
  it('narrows objects and numbers, naming the context on failure', () => {
    expect(asRecord({ a: 1 }, 'ctx')).toEqual({ a: 1 });
    expect(() => asRecord(null, 'ctx')).toThrow(new DataFormatError('ctx', 'expected an object'));
    expect(numberField({ a: 1 }, 'a', 'ctx')).toBe(1);
    expect(() => numberField({ a: Number.NaN }, 'a', 'ctx')).toThrow(/ctx: field a must be a number/);
    expect(() => numberField({}, 'a', 'ctx')).toThrow(/field a must be a number/);
  });

  it('reads named references and skips empty slots in lists', () => {
    expect(refName({ name: 'Thorns', __raw__: 1 }, 'ctx')).toBe('Thorns');
    expect(refName(null, 'ctx')).toBeNull();
    expect(refName(undefined, 'ctx')).toBeNull();
    expect(() => refName({ name: 3 }, 'ctx')).toThrow(/named reference/);
    expect(refNameList({ t: [{ name: 'A' }, null, { name: 'B' }] }, 't', 'ctx')).toEqual(['A', 'B']);
    expect(refNameList({}, 't', 'ctx')).toEqual([]);
  });

  it('parses string lists by label', () => {
    const list = parseStringList({ arStrings: [{ szLabel: 'Name', szText: 'Add Affix' }] }, 'ctx');
    expect(list.get('Name')).toBe('Add Affix');
    expect(() => parseStringList({ arStrings: [{ szLabel: 'Name' }] }, 'ctx')).toThrow(/szLabel and szText/);
  });

  it('strips client markup', () => {
    expect(stripMarkup("{icon:Cube_TooltipIcon, 2} Adept's Tuning Prism")).toBe("Adept's Tuning Prism");
    expect(stripMarkup('{c_important}Offensive{/c}  affixes ')).toBe('Offensive affixes');
  });
});
