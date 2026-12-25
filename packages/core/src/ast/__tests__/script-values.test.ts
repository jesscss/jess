import { describe, expect, it } from 'vitest';
import { any, collection, color, dimension, emitValue, keyword, list, NULL, quoted } from '../../value.js';
import { sniffLiteral } from '../literal-tag.js';
import { scriptArgument, scriptResult } from '../script-values.js';

const returned = (value: unknown) => scriptResult(value, 'f', sniffLiteral);

describe('what a script\'s function returns', () => {
  it.each([
    ['4px', dimension(4, 'px')],
    [3, dimension(3)],
    [undefined, NULL],
    [null, NULL]
  ])('reads %s', (value, node) => {
    expect(returned(value)).toEqual(node);
  });

  it('is a node by the mark its constructor gave, which every copy of core shares', () => {
    const elsewhere = Object.assign(Object.create({ [Symbol.for('jess.value')]: true }), { type: 'Dimension', number: 4, unit: 'px', bytes: '4px' });
    expect(emitValue(returned(elsewhere))).toBe('4px');
    expect(() => returned({ type: 'Dimension', number: 4, unit: 'px', bytes: '4px' })).toThrow('f() returned an object, which is no stylesheet value.');
  });

  it('refuses a number with no CSS spelling', () => {
    expect(() => returned(NaN)).toThrow('NaN is not a finite number and has no CSS spelling');
  });

  it('is a space-separated group when it is a list with a space between its items', () => {
    expect(returned(list([dimension(1, 'px'), dimension(2, 'px')], ' '))).toEqual([dimension(1, 'px'), dimension(2, 'px')]);
  });
});

describe('what a script\'s function is given', () => {
  it('is a list for a space-separated group, at any depth, and a node for plain data', () => {
    const given = scriptArgument([list([[dimension(1, 'px'), keyword('a')]]), JSON.parse('{"type":"Keyword","value":"b","bytes":"b","groups":0}')], value => value);
    expect(`${given}`).toBe('1px a b');
    expect(given).toMatchObject({ type: 'List', sep: ' ', value: [{ type: 'List', sep: ',', value: [{ type: 'List', sep: ' ' }] }, { type: 'Keyword' }] });
  });
});

it('writes each node as its CSS in a template string', () => {
  const nodes = [dimension(4, 'px'), color([255, 0, 0]), quoted('Arial'), keyword('auto'), any('a b'), list([dimension(1), dimension(2)]), list([dimension(1), dimension(2)], ' '), collection([{ key: keyword('sm'), value: dimension(4, 'px') }])];
  expect(nodes.map(node => `${node}`)).toEqual(['4px', '#ff0000', '"Arial"', 'auto', 'a b', '1, 2', '1 2', '{ sm: 4px }']);
});
