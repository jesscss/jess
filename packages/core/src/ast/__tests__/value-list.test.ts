import { describe, expect, it } from 'vitest';
import {
  emitValue,
  groupItems,
  groupSeparator,
  isBracketedList,
  listValueAt,
  block,
  keyword,
  list,
  serializeValue
} from '../../value.js';

describe('core typed value lists', () => {
  it('uses raw arrays for ordinary adjacency and List only for comma/slash facts', () => {
    const values = [keyword('a'), keyword('b')];
    expect(serializeValue(values)).toBe('a b');
    expect(serializeValue(list(values))).toBe('a, b');
    expect(serializeValue(list(values, '/'))).toBe('a / b');
    expect(groupSeparator(values)).toBe(' ');
    expect(groupSeparator(list(values))).toBe(',');
    expect(groupItems(list(values)).map(emitValue)).toEqual(['a', 'b']);
  });

  it('keeps square and paren delimiters as Block facts around any structural group', () => {
    const values = [keyword('a'), keyword('b')];
    const square = block(values, 'square');
    const paren = block(values, 'paren');

    expect(serializeValue(square)).toBe('[a b]');
    expect(serializeValue(paren)).toBe('(a b)');
    expect(isBracketedList(square)).toBe(true);
    expect(isBracketedList(paren)).toBe(false);
    expect(groupItems(square).map(emitValue)).toEqual(['a', 'b']);
  });

  it('never recovers sequence structure from flattened bytes', () => {
    const authored = keyword('one fn(a, b) "two three"');
    expect(groupItems(authored)).toEqual([authored]);
    expect(serializeValue([keyword('one'), authored])).toBe('one one fn(a, b) "two three"');
  });

  it('keeps index policy outside core and enforces zero-based bounds', () => {
    const values = [keyword('one'), keyword('two')];
    expect(emitValue(listValueAt(values, 1))).toBe('two');
    expect(() => listValueAt(values, -1)).toThrow(RangeError);
    expect(() => listValueAt(values, 2)).toThrow(RangeError);
    expect(() => listValueAt(values, 1.5)).toThrow(RangeError);
  });
});
