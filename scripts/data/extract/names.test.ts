import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  cleanTemplate,
  commonPrefix,
  decodeAttributeFormula,
  decodeEnumNames,
  enumKey,
  labelIndex,
  loadNameTables,
  lookupAttribute,
  parseCoreAttributes,
  parseDataAttributes,
  powerSnoLookup,
  resolveAffixName,
  resolveAll,
  skillTagGbidLookup,
  type NameTables,
} from './names.ts';

const FIXTURE = fileURLToPath(new URL('../fixtures/mini', import.meta.url));

/** Base64 of a compiled formula made of little-endian int32 values. */
function compiled(...ints: number[]): string {
  const buf = Buffer.alloc(ints.length * 4);
  ints.forEach((v, i) => buf.writeInt32LE(v, i * 4));
  return buf.toString('base64');
}

const stl = (entries: Record<string, string>): unknown => ({
  arStrings: Object.entries(entries).map(([szLabel, szText]) => ({ szLabel, szText })),
});

const CORE = {
  Strength: { eAttrib: 10, eParameterType: -1 },
  Resistance: { eAttrib: 74, eParameterType: 0 },
  Resistance_Total: { eAttrib: 81, eParameterType: 0 },
  Resource_Regen_Per_Second: { eAttrib: 390, eParameterType: 7 },
  Skill_Rank_Bonus: { eAttrib: 1157, eParameterType: 5 },
  Skill_Rank_Skill_Tag_Bonus: { eAttrib: 1158, eParameterType: 32 },
  Bucketed_Multiplicative_Damage_Type: { eAttrib: 700, eParameterType: 0 },
  Evade_Movement_Speed: { eAttrib: 900, eParameterType: -1 },
  Evade_Movement_Speed_Duration: { eAttrib: 901, eParameterType: -1 },
  Flat_Hitpoints_On_Hit_Unscaled_By_Player_Health: { eAttrib: 950, eParameterType: -1 },
  Odd_Param: { eAttrib: 960, eParameterType: 99 },
};

const DATA_ATTRIBUTES = {
  ptData: [
    {
      tEntries: [
        { szName: 'Flurry_Consume', nDataAttribKey: 2147483648, eAttribParamType: -1 },
        { szName: 'Bucketed_Multiplicative_Crit_Damage', nDataAttribKey: 2147483649, eAttribParamType: -1 },
      ],
    },
  ],
};

const UI_GLO = {
  ptContent: [
    {
      arValues: [
        { tFormula: { value: 'Resistance_Total#Fire', compiled: compiled(5, 0, 81, 1, 0, 0) } },
        { tFormula: { value: 'Resistance_Total#Physical', compiled: compiled(5, 0, 81, 0, 0, 0) } },
        { nested: [{ value: 'Resource_Regen_Per_Second#Fury', compiled: compiled(5, 0, 390, 1, 0, 0) }] },
        // Not a bare attribute read, or the name does not match the attribute: ignored.
        { tFormula: { value: 'IdealResistance()', compiled: compiled(1, 62) } },
        { tFormula: { value: 'Strength#Fire', compiled: compiled(5, 0, 10, 1, 0, 0) } },
        { tFormula: { value: 'Resistance#Cold', compiled: compiled(5, 0, 81, 3, 0, 0) } },
      ],
    },
  ],
};

function tables(overrides: Partial<NameTables> = {}): NameTables {
  const coreAttributes = parseCoreAttributes(CORE);
  const dataAttributes = parseDataAttributes(DATA_ATTRIBUTES);
  return {
    coreAttributes,
    dataAttributes,
    enumNames: decodeEnumNames(UI_GLO, { coreAttributes, dataAttributes }),
    attributeDescriptions: labelIndex(
      stl({
        Strength: '+[{VALUE}] Strength',
        Resistance: '+[{VALUE2}] {VALUE1} Resistance',
        'Resistance#Fire_Gem': 'Gem text',
        Resource_Regen_Per_Second: '[{VALUE2}|~|] {VALUE1} Regeneration',
        Skill_Rank_Bonus: '+{VALUE2} to {c_important}{VALUE1}{/c}',
        Skill_Rank_Skill_Tag_Bonus: '+[{VALUE2}|0|] to {c_important}{VALUE1}{/c} Skills',
        Bucketed_Multiplicative_Damage_Type: 'x[{VALUE2}*100|%|] {VALUE1} Damage Multiplier',
        'Bucketed_Multiplicative_Damage_Type#Physical': 'x[{VALUE2}*100|%|] Physical Damage Multiplier',
        bucketed_multiplicative_CRIT_damage: 'x[{VALUE}*100|%|] Critical Strike Damage Multiplier',
        Evade_Movement_Speed_Combined: 'Evade Grants +[{VALUE1}*100|%|] Movement Speed for [{VALUE2}|1|] |4Second:Seconds;',
        Flat_Hitpoints_on_Hit_Unscaled_By_Player_Health: '+[{VALUE}] Life On Hit',
        Odd_Param: '{VALUE1} odd',
      }),
      'AttributeDescriptions',
    ),
    uiToolTips: labelIndex(stl({ Damage_Fire: 'Fire', Damage_Physical: 'Physical', Resource_Type_Fury: 'Fury' }), 'UIToolTips'),
    skillTags: labelIndex(stl({ Skill_Primary_Brawling_TagName: 'Brawling' }), 'SkillTags'),
    powerSno: powerSnoLookup({ '184600': ['Barbarian_WarCry', 29], '86': ['Checkpoint', 1], '5': ['NoName', 29] }),
    powerName: (p) => (p === 'Barbarian_WarCry' ? '{c_gold}War Cry{/c}' : undefined),
    skillTagGbid: skillTagGbidLookup({ '56': { '2286929143': ['Skill_Primary_Brawling'], '7': ['Missing_Tag'] } }),
    ...overrides,
  };
}

const T = tables();
const name = (eAttribute: number, nParam = -1, attrName?: string) =>
  resolveAffixName({ id: 'X', attributes: [{ eAttribute, nParam, ...(attrName === undefined ? {} : { name: attrName }) }] }, T);

describe('attribute records', () => {
  it('reads core attributes by index with their parameter type', () => {
    expect(lookupAttribute(T, 74)).toEqual({ name: 'Resistance', paramType: 0 });
    expect(lookupAttribute(T, 12345)).toBeUndefined();
  });

  it('reads a negative eAttribute as a data attribute: 0x80000000 plus its key', () => {
    expect(lookupAttribute(T, -2147483647)).toEqual({ name: 'Bucketed_Multiplicative_Crit_Damage', paramType: -1 });
    expect(lookupAttribute(T, -2147483648)?.name).toBe('Flurry_Consume');
    // Keys stored without the high bit resolve the same way.
    const unflagged = parseDataAttributes({ ptData: [{ tEntries: [{ szName: 'A', nDataAttribKey: 3, eAttribParamType: 0 }] }] });
    expect(unflagged.get(0x80000003)).toEqual({ name: 'A', paramType: 0 });
    expect(() => parseDataAttributes({ ptData: [{ tEntries: [{ nDataAttribKey: 3 }] }] })).toThrow(/szName/);
  });

  it('resolves a data-attribute affix through its case-insensitive label', () => {
    expect(name(-2147483647)).toEqual({ name: 'Critical Strike Damage Multiplier', nameSource: 'label', label: 'bucketed_multiplicative_CRIT_damage' });
  });

  it('fails on an unknown attribute or when the annotated attribute name disagrees', () => {
    expect(() => name(4242)).toThrow(/unknown attribute 4242/);
    expect(() => name(10, -1, 'Dexterity')).toThrow(/attribute 10 is Strength, but the affix names it Dexterity/);
    expect(name(10, -1, 'Strength').name).toBe('Strength');
  });
});

describe('enum decoding from compiled Attr#Name formulas', () => {
  it('decodes a single-attribute formula to (eAttribute, nParam)', () => {
    expect(decodeAttributeFormula(compiled(5, 0, 81, 1, 0, 0))).toEqual({ eAttribute: 81, nParam: 1 });
    expect(decodeAttributeFormula(compiled(5, 0, -2147483647, 2, 0, 0))).toEqual({ eAttribute: -2147483647, nParam: 2 });
    expect(decodeAttributeFormula(compiled(1, 62, 0, 0))).toBeNull();
    expect(decodeAttributeFormula(compiled(6, 0, 81, 1, 0, 0))).toBeNull();
    expect(decodeAttributeFormula(compiled(5, 0, 81, 1, 0, 9))).toBeNull();
  });

  it('names enum values by parameter type, ignoring formulas whose attribute does not match or takes no parameter', () => {
    expect(Object.fromEntries(T.enumNames)).toEqual({
      [enumKey(0, 1)]: 'Fire',
      [enumKey(0, 0)]: 'Physical',
      [enumKey(7, 1)]: 'Fury',
    });
  });

  it('fails on two names for one value', () => {
    const conflict = {
      a: { value: 'Resistance_Total#Fire', compiled: compiled(5, 0, 81, 1, 0, 0) },
      b: { value: 'Resistance#Flame', compiled: compiled(5, 0, 74, 1, 0, 0) },
    };
    expect(() => decodeEnumNames(conflict, T)).toThrow(/both Fire and Flame/);
  });
});

describe('labels', () => {
  it('matches labels case-insensitively (Life On Hit is stored as Flat_Hitpoints_on_Hit_...)', () => {
    expect(name(950)).toEqual({ name: 'Life On Hit', nameSource: 'label', label: 'Flat_Hitpoints_on_Hit_Unscaled_By_Player_Health' });
  });

  it('rejects two labels that differ only in case with different text', () => {
    expect(() => labelIndex(stl({ Life: 'a', LIFE: 'b' }), 'S')).toThrow(/differ only in case/);
    expect(labelIndex(stl({ Life: 'a', LIFE: 'a' }), 'S').size).toBe(1);
  });

  it('prefers a parameter-specific label over the generic one', () => {
    expect(name(700, 0)).toMatchObject({ name: 'Physical Damage Multiplier', label: 'Bucketed_Multiplicative_Damage_Type#Physical' });
    expect(name(700, 1)).toMatchObject({ name: 'Fire Damage Multiplier', label: 'Bucketed_Multiplicative_Damage_Type' });
  });

  it('fails when no label exists', () => {
    const bare = tables({ attributeDescriptions: labelIndex(stl({}), 'AD') });
    expect(() => resolveAffixName({ id: 'S', attributes: [{ eAttribute: 10, nParam: -1 }] }, bare)).toThrow(/no label Strength/);
    expect(() => resolveAffixName({ id: 'R', attributes: [{ eAttribute: 74, nParam: 1 }] }, bare)).toThrow(/no label Resistance/);
  });
});

describe('parameter text', () => {
  it('takes damage-type text from UIToolTips Damage_<Type>', () => {
    expect(name(74, 1).name).toBe('Fire Resistance');
  });

  it('takes resource text from UIToolTips Resource_Type_<Name>', () => {
    expect(name(390, 1).name).toBe('Fury Regeneration');
  });

  it('takes a skill rank from the power SNO and its Power_<name> string, without markup', () => {
    expect(name(1157, 184600).name).toBe('to War Cry');
  });

  it('takes a skill-group rank from GBID group 56 and SkillTags', () => {
    expect(name(1158, -2008038153).name).toBe('to Brawling Skills');
  });

  it('treats an attribute without a parameter value as unparameterised', () => {
    const t = tables({ attributeDescriptions: labelIndex(stl({ Resistance: '+[{VALUE}] Resistance' }), 'AD') });
    expect(resolveAffixName({ id: 'R', attributes: [{ eAttribute: 74, nParam: -1 }] }, t).name).toBe('Resistance');
  });

  it('fails with the reason when a parameter cannot be named', () => {
    expect(() => name(74, 3)).toThrow(/no enum name/);
    expect(() => resolveAffixName({ id: 'R', attributes: [{ eAttribute: 74, nParam: 1 }] }, tables({ uiToolTips: new Map() }))).toThrow(
      /UIToolTips has no label Damage_Fire/,
    );
    expect(() => name(1157, 86)).toThrow(/not a power SNO/);
    expect(() => name(1157, 5)).toThrow(/Power_NoName has no name/);
    expect(() => name(1158, 99)).toThrow(/not a skill tag GBID/);
    expect(() => name(1158, 7)).toThrow(/SkillTags has no label Missing_Tag_TagName/);
    expect(() => name(960, 1)).toThrow(/unsupported parameter type 99/);
  });

  it('fails when the generic label has no {VALUE1} slot for the parameter', () => {
    const t = tables({ attributeDescriptions: labelIndex(stl({ Resistance: '+[{VALUE}] Resistance' }), 'AD') });
    expect(() => resolveAffixName({ id: 'R', attributes: [{ eAttribute: 74, nParam: 1 }] }, t)).toThrow(/no \{VALUE1\}/);
  });
});

describe('several attributes: the inferred combined label', () => {
  it('resolves X2_Evade_MovementSpeed through Evade_Movement_Speed_Combined and marks it inferred', () => {
    const evade = { id: 'X2_Evade_MovementSpeed', attributes: [{ eAttribute: 900, nParam: -1 }, { eAttribute: 901, nParam: -1 }] };
    expect(resolveAffixName(evade, T)).toEqual({
      name: 'Evade Grants +X% Movement Speed for X Seconds',
      nameSource: 'inferred',
      label: 'Evade_Movement_Speed_Combined',
    });
  });

  it('fails without a combined label, with no common prefix, or with a parameter', () => {
    expect(() => resolveAffixName({ id: 'A', attributes: [{ eAttribute: 10, nParam: -1 }, { eAttribute: 74, nParam: -1 }] }, T)).toThrow(
      /several attributes and no _Combined label/,
    );
    expect(() => resolveAffixName({ id: 'A', attributes: [{ eAttribute: 74, nParam: 1 }, { eAttribute: 81, nParam: -1 }] }, T)).toThrow(
      /several attributes with a parameter/,
    );
    expect(() => resolveAffixName({ id: 'A', attributes: [] }, T)).toThrow(/has no attributes/);
  });

  it('computes the common prefix by name segment', () => {
    expect(commonPrefix(['Evade_Movement_Speed', 'Evade_Movement_Speed_Duration'])).toBe('Evade_Movement_Speed');
    expect(commonPrefix(['Evade_Move', 'Evade_Movement'])).toBe('Evade');
    expect(commonPrefix(['A_B', 'C_D'])).toBe('');
    expect(commonPrefix([])).toBe('');
  });
});

describe('cleanTemplate', () => {
  it('drops a leading value with its sign or multiplier', () => {
    expect(cleanTemplate('+[{VALUE}] Armor')).toBe('Armor');
    expect(cleanTemplate('x[{VALUE2}*100|%|] Fire Damage Multiplier')).toBe('Fire Damage Multiplier');
    expect(cleanTemplate('[{VALUE}*100|1%|] Impairment Reduction')).toBe('Impairment Reduction');
    expect(cleanTemplate('+{VALUE2} to War Cry')).toBe('to War Cry');
  });

  it('removes style tags and icons and resolves plurals', () => {
    expect(cleanTemplate('{icon:bullet, 1.2} {c_important}{u}Thorns{/u}{/c}')).toBe('Thorns');
    expect(cleanTemplate("Attacks Reduce Evade's Cooldown by [{VALUE}|1|] |4Second:Seconds;")).toBe(
      "Attacks Reduce Evade's Cooldown by X Seconds",
    );
  });

  it('a template that cleans to nothing or leaves residue fails resolution', () => {
    const t = tables({ attributeDescriptions: labelIndex(stl({ Strength: '+[{VALUE}]', Resistance: '{VALUE1} | Resistance' }), 'AD') });
    expect(() => resolveAffixName({ id: 'S', attributes: [{ eAttribute: 10, nParam: -1 }] }, t)).toThrow(/does not clean to a name/);
    expect(() => resolveAffixName({ id: 'R', attributes: [{ eAttribute: 74, nParam: 1 }] }, t)).toThrow(/does not clean to a name/);
  });
});

describe('resolveAll', () => {
  it('collects failures instead of stopping', () => {
    const out = resolveAll(
      [
        { id: 'Ok', attributes: [{ eAttribute: 10, nParam: -1 }] },
        { id: 'Bad', attributes: [{ eAttribute: 4242, nParam: -1 }] },
      ],
      T,
    );
    expect(out[0]).toEqual({ id: 'Ok', resolved: { name: 'Strength', nameSource: 'label', label: 'Strength' } });
    expect(out[1]).toMatchObject({ id: 'Bad', resolved: null, error: expect.stringMatching(/Affix Bad: unknown attribute/) });
  });

  it('rethrows unexpected errors', () => {
    const broken = tables({
      powerSno: () => {
        throw new TypeError('boom');
      },
    });
    expect(() => resolveAll([{ id: 'P', attributes: [{ eAttribute: 1157, nParam: 1 }] }], broken)).toThrow(TypeError);
  });
});

describe('loadNameTables on the fixture d4data', () => {
  const t = loadNameTables(FIXTURE);

  it('loads attributes, enum names, string lists and the SNO and GBID lookups', () => {
    expect(lookupAttribute(t, -2147483647)?.name).toBe('Resource_Gain_Percent');
    expect(t.enumNames.get(enumKey(0, 1))).toBe('Fire');
    expect(t.enumNames.get(enumKey(7, 1))).toBe('Fury');
    expect(t.powerSno(184600)).toBe('Barbarian_WarCry');
    expect(t.powerSno(86)).toBeUndefined();
    expect(t.powerName('Barbarian_WarCry')).toBeUndefined();
    expect(t.skillTagGbid(-2008038153)).toBe('Skill_Primary_Brawling');
    expect(t.skillTagGbid(1)).toBeUndefined();
  });

  it('resolves the fixture affixes', () => {
    const r = (eAttribute: number, nParam: number) => resolveAffixName({ id: 'F', attributes: [{ eAttribute, nParam }] }, t).name;
    expect(r(20, 1)).toBe('Fire Resistance');
    expect(r(-2147483647, -1)).toBe('Resource Generation');
    expect(r(374, -1)).toBe('Thorns');
  });

  it('treats a missing GBID group as empty', () => {
    expect(skillTagGbidLookup({})(1)).toBeUndefined();
  });
});
