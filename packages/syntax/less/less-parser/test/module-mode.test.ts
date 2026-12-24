import { describe, expect, it } from 'vitest';
import type { FunctionCall, Stylesheet } from '@jesscss/core/ast';
import { hasAmbientFunctions } from '../../../../core/src/ast/provenance.js';
import { parse } from '@jesscss/less-parser';

/**
 * Ledger P36: the grammar decides, per document, whether Less built-ins are
 * ambient, and every call it builds shares that one answer.
 */
function calls(sheet: Stylesheet): FunctionCall[] {
  const found: FunctionCall[] = [];
  for (const rule of sheet.rules) {
    if (rule.type !== 'Ruleset') {
      continue;
    }
    for (const declaration of rule.rules) {
      if (declaration.type === 'Declaration' && !Array.isArray(declaration.value) && declaration.value.type === 'FunctionCall') {
        found.push(declaration.value);
      }
    }
  }
  return found;
}

describe('Less module mode (P36)', () => {
  it('leaves built-ins ambient in a document with no module directive', () => {
    const [call] = calls(parse('a { b: min(1px, 2px); }'));
    expect(call && hasAmbientFunctions(call)).toBe(true);
  });

  it.each(['@use "x";', '@-use "x";', '@compose "x";', '@-compose "x";', '.w { @compose "x"; }', '@expose x;', '@-expose x;'])(
    'closes them for every call in a document that writes %s',
    (directive) => {
      const found = calls(parse(`a { b: min(1px, 2px); }\n${directive}\nc { d: darken(red, 1%); }`));
      expect(found).toHaveLength(2);
      expect(found.map(hasAmbientFunctions)).toEqual([false, false]);
      expect(found[0]!._fnScope).toBe(found[1]!._fnScope);
    }
  );

  it('closes them in every document under moduleMode: modern', () => {
    const [call] = calls(parse('a { b: min(1px, 2px); }', { moduleMode: 'modern' }));
    expect(call && hasAmbientFunctions(call)).toBe(false);
  });

  it('keeps the parsed call on a lowered if()/boolean(), sharing the document scope', () => {
    const rule = parse('a { b: if( @x ,1px, 2px); c: boolean(@x); d: min(1px, 2px); }').rules[0];
    if (rule?.type !== 'Ruleset') {
      throw new TypeError('expected a ruleset');
    }
    const values = rule.rules.map(d => (d.type === 'Declaration' && !Array.isArray(d.value) ? d.value : undefined));
    const [ifValue, booleanValue, minValue] = values;
    expect(ifValue?.type).toBe('IfValue');
    expect(booleanValue?.type).toBe('Expression');
    const asCall = ifValue?.type === 'IfValue' ? ifValue._asCall : null;
    expect(asCall?.name).toBe('if');

    // The ordinary parsed call, not a copy of its bytes: its arguments are the lowered branches' own nodes.
    expect(asCall?.args).toHaveLength(3);
    expect(ifValue?.type === 'IfValue' ? ifValue.branches[0].value : undefined).toBe(asCall?.args[1]?.value);
    expect(booleanValue?.type === 'Expression' ? booleanValue._asCall?.name : undefined).toBe('boolean');
    expect(minValue?.type === 'FunctionCall' ? minValue._fnScope : undefined).toBe(asCall?._fnScope);
  });

  it('does not treat a legacy @import as a module directive', () => {
    const [call] = calls(parse('@import "x";\na { b: min(1px, 2px); }'));
    expect(call && hasAmbientFunctions(call)).toBe(true);
  });
});

/** A special form called as a module's member keeps the reference it was written as; evaluation decides which it is. */
describe('a special form called as a member', () => {
  const first = (source: string) => {
    const rule = parse(source).rules[0];
    return rule?.type === 'Ruleset' ? rule.rules[0] : rule;
  };

  it.each([
    ['@less.each(1 2, { a: b });', 'For'],
    ['a { @less.each(1 2, #(@v, @k) { a: b }); }', 'For'],
    ['a { @less.if((true), { a: b }, { c: d }); }', 'If']
  ])('%s is a %s', (source, type) => {
    expect(first(source)).toMatchObject({ type, _asCall: { type: 'Reference', base: { name: 'less' } } });
  });

  it.each([
    ['@less.if((true), 1, 2)', 'IfValue'],
    ['@less.boolean(2 > 1)', 'Expression'],
    ['@other.not(true)', 'Expression']
  ])('%s is an %s', (call, type) => {
    expect(first(`a { b: ${call}; }`)).toMatchObject({ type: 'Declaration', value: { type, _asCall: { type: 'Reference' } } });
  });

  it.each(['@less.if()', '@less.if(1, 2, 3, 4)', '@less.darken(red, 1%)', '@less.if((true), 1, 2)()', '@less[if]', '@less.iffy(1)'])(
    '%s stays the reference it is',
    (call) => {
      expect(first(`a { b: ${call}; }`)).toMatchObject({ type: 'Declaration', value: { type: 'Reference' } });
    }
  );

  it('reads a form name as any member after a lookup, a space or a call', () => {
    for (const source of ['@r[k].if(1);', '@r.if (1);', '@r.n(1).if(2);', '@r ();', '@theme.pad(3px);']) {
      expect(first(source), source).toMatchObject({ type: 'Reference' });
    }
    expect(first('@a .pad(1);')).toMatchObject({ type: 'AtRuleStatement', name: '@a' });
    expect(first('a { b: @map.or (1); }')).toMatchObject({ value: [{ type: 'Reference' }, { type: 'Block' }] });
  });

  it('takes the arguments any member call takes', () => {
    expect(first('a { b: @map.if(@list...); }')).toMatchObject({ value: { type: 'Reference', steps: [{ name: 'if' }, { args: [{ spread: true }] }] } });
    expect(first('a { b: @map.not(if((1=1),1,2)); }')).toMatchObject({ value: { type: 'Expression' } });
  });

  /** A guard as it reads: no source positions, no spelling. */
  const guardOf = (call: string) => {
    const declaration = first(`a { b: ${call}; }`);
    const value = declaration?.type === 'Declaration' && !Array.isArray(declaration.value) ? declaration.value : undefined;
    return value !== undefined && 'type' in value && value.type === 'IfValue'
      ? JSON.parse(JSON.stringify(value.branches[0].guard, (key, part: unknown) => key.startsWith('_') ? undefined : part)) as unknown
      : `${call} is no if()`;
  };

  it.each([
    '(@a > 1)', '@a > 1', '(@a = 2) and (@b = 1)', '(@a) or (@b)', 'not (@a = 2)', 'not @a', '(iscolor(@a))', 'true', '@a and @b',
    '((@a) and (@b))', '(@a = 1) and not (@b)', '@a > 1 and @b < 2', '@a or @b and @c', 'not (@a) > 2', '(@a) = 2 and (@b)', '1 2 and @b', '@l = 1 2 and @b',
    '@a /* c */ and @b', '@a + 1 > 2 and @b', '@a < 1 < 2 and @b'
  ])('reads the condition %s as the bare if() does', (written) => {
    expect(guardOf(`@less.if(${written}, 1, 2)`)).toEqual(guardOf(`if(${written}, 1, 2)`));
  });

  it.each(['@a and @b', 'not @a', '@a > 0 and @b', '1 @a'])('reads a condition that ends in a variable, %s, before a block', (written) => {
    expect(first(`a { @less.if(${written}, { b: c }, { d: e }); }`)).toMatchObject({ type: 'If' });
    expect(first(`a { @less.each(${written}, { b: c }); }`)).toMatchObject({ type: 'For' });
    expect(first(`a { .m(${written}, { b: c }); }`)).toMatchObject({ type: 'MixinCall' });
  });

  it.each(['not @a > 1', '@a AND @b', '@a and', '@a = = 1'])('stays a reference with the condition %s, which the bare form rejects', (written) => {
    expect(first(`a { b: @less.if(${written}, 1, 2); }`)).toMatchObject({ value: { type: 'Reference' } });
    expect(() => parse(`a { b: if(${written}, 1, 2); }`)).toThrow();
  });

  it('stays a reference where a glued word reads as a call', () => {
    for (const written of ['(@a = 1) and(@b = 2)', '@a and(@b)', '@a or(@b) and @c']) {
      expect(first(`a { b: @less.if(${written}, 1, 2); }`)).toMatchObject({ value: { type: 'Reference' } });
    }
  });

  it('reads a nested statement once', () => {
    const start = performance.now();
    parse(`${'@m.each(1, { '.repeat(24)}a { b: c }${' });'.repeat(24)}`);

    /* Reading an argument twice doubles the time per level: 2^24 reads take minutes. */
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('a mixin call with an argument no source text is built for', () => {
  it.each(['@m.pad({a:b});', 'a { b: @m.pad(1, {a:b})[k]; }', '@r: .m(#(@v) {a:b});', '@r: .m({a:b});', '@r: .m(@a: {a:b});', '@r: #ns.m(.n({a:b}));', 'each(#ns.m({a:b}), {a:b});', '@r: .m(@{x});'])('%s parses', (source) => {
    expect(parse(source).rules).toHaveLength(1);
  });
});
