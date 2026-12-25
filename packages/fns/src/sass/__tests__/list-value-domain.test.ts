import { describe, expect, it } from 'vitest';
import { call as evaluate, ctx, sync } from '../../__tests__/harness.js';
import { isValueGroupArray, block, dimension, keyword, list, quoted, type Fn, type ValueGroup } from '@jesscss/core';
import append from '../list/append.js';
import isBracketed from '../list/is-bracketed.js';
import listIndex from '../list/list-index.js';
import length from '../list/length.js';
import nth from '../list/nth.js';
import separator from '../list/separator.js';
import setNth from '../list/set-nth.js';
import zip from '../list/zip.js';
import join from '../list/join.js';

const call = (fn: Fn, ...args: ValueGroup[]): ValueGroup => sync(evaluate(fn, ...args));

describe('Sass list functions on the AST-v2 value domain', () => {
  it('uses List.value and preserves separator facts for append and join', () => {
    const comma = list([dimension(1), dimension(2)]);
    const appended = call(append, comma, dimension(3));
    expect(appended).toMatchObject({ type: 'List', sep: ',', value: [{ number: 1 }, { number: 2 }, { number: 3 }] });

    const joined = call(join, appended, list([dimension(4)], '/'), quoted('slash'));
    expect(joined).toMatchObject({ type: 'List', sep: '/', value: [{ number: 1 }, { number: 2 }, { number: 3 }, { number: 4 }] });
  });

  it('preserves a square Block wrapper when Sass list operations create a result', () => {
    const square = block([dimension(1)], 'square');
    const result = call(append, square, dimension(2));
    expect(result).toMatchObject({ type: 'Block', delimiter: 'square', value: [{ number: 1 }, { number: 2 }] });
    expect(call(isBracketed, result)).toMatchObject({ type: 'Bool', value: true });
  });

  it('uses raw arrays for space-separated sequences and requires integral indexes', () => {
    const listNode = [keyword('a'), keyword('b'), keyword('c')];
    expect(call(nth, listNode, dimension(2))).toMatchObject({ type: 'Keyword', value: 'b' });
    expect(call(setNth, listNode, dimension(2), keyword('x'))).toMatchObject([{ value: 'a' }, { value: 'x' }, { value: 'c' }]);
    expect(() => call(nth, listNode, dimension(2.9))).toThrow('integer');
    expect(() => call(setNth, listNode, dimension(2.9), keyword('x'))).toThrow('integer');
    expect(() => call(nth, listNode, dimension(0))).toThrow('out of bounds');
  });

  it('normalizes negative Sass indexes from the end before core access', () => {
    const listNode = [keyword('a'), keyword('b'), keyword('c')];
    expect(call(nth, listNode, dimension(-1))).toMatchObject({ type: 'Keyword', value: 'c' });
    expect(call(setNth, listNode, dimension(-2), keyword('x'))).toMatchObject([{ value: 'a' }, { value: 'x' }, { value: 'c' }]);
    expect(() => call(nth, listNode, dimension(-4))).toThrow('out of bounds');
  });

  it('returns Sass list facts and value-domain nil/index results', () => {
    const listNode = list([keyword('a'), keyword('b')]);
    expect(call(length, listNode)).toMatchObject({ type: 'Dimension', number: 2, unit: '' });
    expect(call(listIndex, listNode, keyword('b'))).toMatchObject({ type: 'Dimension', number: 2 });
    expect(call(listIndex, listNode, keyword('x'))).toMatchObject({ type: 'Null' });
    expect(call(separator, listNode)).toMatchObject({ type: 'Keyword', value: 'comma' });
  });

  it('uses the variadic registry contract for zip', () => {
    const value = sync(zip([
      [dimension(1), dimension(2)],
      [dimension(3), dimension(4)]
    ], ctx));
    if (isValueGroupArray(value) || value.type !== 'List') {
      throw new TypeError('Expected zip() to return a list.');
    }
    const result = value;
    expect(result).toMatchObject({ type: 'List', sep: ',' });
    expect(result.value).toHaveLength(2);
    expect(result.value[0]).toMatchObject([{ number: 1 }, { number: 3 }]);
  });

  it('treats scalar and raw groups as space-separated without materializing a List', () => {
    const scalar = keyword('a');
    const spaced = [keyword('a'), keyword('b')];
    expect(call(separator, scalar)).toMatchObject({ type: 'Keyword', value: 'space' });
    expect(call(separator, spaced)).toMatchObject({ type: 'Keyword', value: 'space' });
    expect(call(append, scalar, keyword('b'))).toMatchObject([{ value: 'a' }, { value: 'b' }]);
  });
});
