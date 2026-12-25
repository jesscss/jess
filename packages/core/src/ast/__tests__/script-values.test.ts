import { describe, expect, it } from 'vitest';
import { any, block, collection, color, dimension, emitValue, isValueGroupArray, keyword, list, NULL, quoted, type Value } from '../../value.js';
import { coerceNamedColorKeyword, sniffLiteral } from '../literal-tag.js';
import { copyNode } from '../node-ctors.js';
import { scriptArgument, scriptResult } from '../script-values.js';
import { makeArithmetic, makeFunctionCall, makeUrlValue } from '../value-factory.js';

const asIs = (value: Value): Value => value;
const returned = (value: unknown) => scriptResult(value, 'f', sniffLiteral);

describe('what a script\'s function returns', () => {
  it.each([
    ['4px', dimension(4, 'px')],
    [3, dimension(3)],
    [undefined, NULL],
    [null, NULL],
    [['4px', 3, dimension(1, 'em')], list([dimension(4, 'px'), dimension(3), dimension(1, 'em')])],
    [[[1, 2], ['a b']], list([list([dimension(1), dimension(2)]), list([keyword('a b')])])]
  ])('reads %s', (value, node) => {
    expect(returned(value)).toEqual(node);
  });

  /* Owner 2026-12-25: "I just meant it has to conform to a valid type". */
  it.each([
    [{ type: 'Dimension', number: 4, unit: 'px' }, '4px'],
    [{ type: 'Dimension', number: 4 }, '4'],
    [{ ...dimension(4, 'px'), number: 8 }, '8px'],
    [{ type: 'Color', rgb: [255, 0, 0] }, '#ff0000'],
    [{ ...color([204, 0, 0]), alpha: 0.5 }, '#cc000080'],
    [{ type: 'Quoted', value: 'a' }, '"a"'],
    [{ ...quoted('a', '\''), value: 'b' }, '\'b\''],
    [{ type: 'Keyword', value: 'auto' }, 'auto'],
    [{ type: 'Bool', value: true }, 'true'],
    [{ type: 'Any', value: 'a b' }, 'a b'],
    [{ ...any('a b'), value: 'c' }, 'c'],
    [{ type: 'List', value: ['4px', { type: 'Dimension', number: 8, unit: 'px' }] }, '4px, 8px'],
    [{ type: 'List', value: [1, 2], sep: '/' }, '1 / 2'],
    [list([dimension(1), { ...dimension(1), number: 2 }]), '1, 2'],
    [{ type: 'Collection', entries: [{ key: 'sm', value: '4px' }] }, '{ sm: 4px }'],
    [{ ...any('a b') }, 'a b']
  ])('is an object with a node type and the fields of that type: %o', (value, css) => {
    expect(emitValue(returned(value))).toBe(css);
  });

  it.each([
    [{ sm: '4px' }, 'an object whose `type` is `undefined`'],
    [{ type: 'button' }, 'an object whose `type` is `button`'],
    [{ type: 'Dimension', number: '4' }, 'an object whose `type` is `Dimension`'],
    [{ type: 'Color', rgb: [1, 2] }, 'an object whose `type` is `Color`'],
    [{ type: 'List', value: [1], sep: '|' }, 'an object whose `type` is `List`'],
    [['4px', { sm: '4px' }], 'an object whose `type` is `undefined`'],
    [() => 1, 'a function']
  ])('is not any other object: %o', (value, what) => {
    expect(() => returned(value)).toThrow(`f() returned ${what}, which is not a valid node.`);
  });

  it('keeps the text of a node that another copy of core made', () => {
    const elsewhere = Object.assign(Object.create({ [Symbol.for('jess.value')]: true }), { type: 'Dimension', number: 0.5, unit: 'px', raw: '.50px' });
    expect(emitValue(returned(elsewhere))).toBe('.50px');
  });

  it.each([
    ['url(a.png)', makeUrlValue('url(a.png)')],
    ['foo(1px)', makeFunctionCall('foo', [dimension(1, 'px')], 'foo(1px)')],
    ['1px + 1vw', makeArithmetic('+', dimension(1, 'px'), dimension(1, 'vw'), true, '1px + 1vw')],
    ['[a b]', block([keyword('a'), keyword('b')], 'square')]
  ])('is the text of a copy of what has no constructor: %s', (text, node) => {
    expect(emitValue(returned({ ...node }))).toBe(text);
    expect(emitValue(returned(JSON.parse(JSON.stringify(node))))).toBe(text);
  });

  it('refuses a number with no CSS spelling', () => {
    expect(() => returned(NaN)).toThrow('NaN is not a finite number and has no CSS spelling');
  });

  it('is a space-separated group when it is a list with a space between its items', () => {
    expect(returned(list([dimension(1, 'px'), dimension(2, 'px')], ' '))).toEqual([dimension(1, 'px'), dimension(2, 'px')]);
  });
});

describe('what a script\'s function is given', () => {
  it('is nodes in a map and in brackets too, and gives the same value back', () => {
    const map = collection([
      { key: keyword('red'), value: keyword('red') },
      { key: keyword('pad'), value: [dimension(4, 'px'), dimension(8, 'px')] },
      { key: keyword('in'), value: block([keyword('a'), dimension(1, 'px')], 'square') }
    ]);
    const given = scriptArgument(map, coerceNamedColorKeyword);
    if (isValueGroupArray(given) || given.type !== 'Collection') {
      throw new Error('not a map');
    }
    expect(given.entries.map(entry => isValueGroupArray(entry.value) ? 'group' : entry.value.type)).toEqual(['Color', 'List', 'Block']);
    expect(given.entries[0]!.key).toMatchObject({ type: 'Keyword', value: 'red' });
    expect(`${given.entries[1]!.value}`).toBe('4px 8px');
    for (const result of [given, { ...given }, collection([...given.entries])]) {
      expect(emitValue(returned(result))).toBe(emitValue(map));
    }
  });

  it('cannot be changed, as the stylesheet still holds it', () => {
    const size = scriptArgument(dimension(10, 'px'), asIs);
    expect(() => Object.assign(size, { number: 3 })).toThrow(TypeError);
    const red = scriptArgument(color([204, 0, 0]), asIs);
    expect(() => !isValueGroupArray(red) && red.type === 'Color' && Reflect.apply(Array.prototype.reverse, red.rgb, [])).toThrow(TypeError);
  });

  it('is a list for a space-separated group, at any depth, and a node for plain data', () => {
    const given = scriptArgument([list([[dimension(1, 'px'), keyword('a')]]), JSON.parse('{"type":"Keyword","value":"b","raw":"b","groups":0}')], value => value);
    expect(`${given}`).toBe('1px a b');
    expect(given).toMatchObject({ type: 'List', sep: ' ', value: [{ type: 'List', sep: ',', value: [{ type: 'List', sep: ' ' }] }, { type: 'Keyword' }] });
  });
});

it('writes each node as its CSS in a template string', () => {
  const nodes = [dimension(4, 'px'), color([255, 0, 0]), quoted('Arial'), keyword('auto'), any('a b'), list([dimension(1), dimension(2)]), list([dimension(1), dimension(2)], ' '), collection([{ key: keyword('sm'), value: dimension(4, 'px') }])];
  expect(nodes.map(node => `${node}`)).toEqual(['4px', '#ff0000', '"Arial"', 'auto', 'a b', '1, 2', '1 2', '{ sm: 4px }']);
});

describe('a copy of a value', () => {
  it.each<[string, Value]>([
    ['Dimension', dimension(1.5, 'px')],
    ['Color', color([1, 2, 3])],
    ['Quoted', quoted('a')],
    ['Keyword', keyword('a')],
    ['Any', any('a b')],
    ['Block', block(keyword('a'), 'square')],
    ['Url', makeUrlValue('url(a.png)')],
    ['FunctionCall', makeFunctionCall('foo', keyword('a'), 'foo(a)')],
    ['Null', NULL]
  ])('is a value of its kind, with its CSS: %s', (_type, value) => {
    const copy = copyNode(value);
    expect(Object.getPrototypeOf(copy)).toBe(Object.getPrototypeOf(value));
    expect(`${copy}`).toBe(`${value}`);
  });
});
