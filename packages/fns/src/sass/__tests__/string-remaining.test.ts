import { describe, it, expect } from 'vitest';
import { node, call } from '../../__tests__/harness.js';
import {
  dimension,
  keyword,
  quoted,
  type Keyword,
  type Quoted
} from '@jesscss/core';
import uniqueId from '../unique-id.js';
import strInsert from '../str-insert.js';
import strIndex from '../str-index.js';
import strSlice from '../str-slice.js';

const unquoted = (text: string): Keyword => keyword(text);

describe('Sass remaining string functions', () => {
  describe('unique-id()', () => {
    it('returns a unique unquoted string', () => {
      const result = node(call(uniqueId), 'Keyword');
      expect(result.value).toMatch(/^u[0-9a-z]{6}$/);
    });

    it('returns different IDs on subsequent calls', () => {
      const id1 = call(uniqueId);
      const id2 = call(uniqueId);
      expect(node(id1, 'Keyword').value).not.toBe(node(id2, 'Keyword').value);
    });

    it('starts with "u"', () => {
      const result = call(uniqueId);
      expect(node(result, 'Keyword').value).toMatch(/^u/);
    });
  });

  describe('str-insert()', () => {
    it('inserts string at positive index (1-based)', () => {
      const str = unquoted('Hello');
      const insert = unquoted('X');
      const index = dimension(3);
      const result = call(strInsert, str, insert, index);
      expect(result).toMatchObject({ type: 'Keyword', value: 'HeXllo' });
    });

    it('inserts at beginning when index is 1', () => {
      const str = unquoted('Hello');
      const insert = unquoted('X');
      const index = dimension(1);
      const result = call(strInsert, str, insert, index);
      expect(result).toMatchObject({ type: 'Keyword', value: 'XHello' });
    });

    it('inserts at end when index is length+1', () => {
      const str = unquoted('Hello');
      const insert = unquoted('X');
      const index = dimension(6);
      const result = call(strInsert, str, insert, index);
      expect(result).toMatchObject({ type: 'Keyword', value: 'HelloX' });
    });

    it('handles negative index', () => {
      const str = unquoted('Hello');
      const insert = unquoted('X');

      const index = dimension(-3);
      const result = call(strInsert, str, insert, index);

      expect(result).toMatchObject({ type: 'Keyword', value: 'HelXlo' });
    });

    it('preserves quote style', () => {
      const str = quoted('Hello');
      const insert = unquoted('X');
      const index = dimension(3);
      const result = call(strInsert, str, insert, index);
      expect(result).toMatchObject({ type: 'Quoted', value: 'HeXllo', quote: '"' });
    });
  });

  describe('str-index()', () => {
    it('returns 1-based index when substring is found', () => {
      const str = unquoted('Hello');
      const substring = unquoted('ll');
      const result = call(strIndex, str, substring);
      expect(node(result, 'Dimension').number).toBe(3);
    });

    it('returns 1 for first character', () => {
      const str = unquoted('Hello');
      const substring = unquoted('H');
      const result = call(strIndex, str, substring);
      expect(node(result, 'Dimension').number).toBe(1);
    });

    it('returns Null when substring is not found', () => {
      const str = unquoted('Hello');
      const substring = unquoted('x');
      const result = call(strIndex, str, substring);
      expect(result).toMatchObject({ type: 'Null' });
    });

    it('returns first occurrence index', () => {
      const str = unquoted('Hello Hello');
      const substring = unquoted('ll');
      const result = call(strIndex, str, substring);
      expect(node(result, 'Dimension').number).toBe(3);
    });
  });

  describe('str-slice()', () => {
    it('extracts substring with start and end', () => {
      const str = unquoted('Hello');
      const start = dimension(2);
      const end = dimension(4);
      const result = call(strSlice, str, start, end);
      expect(result).toMatchObject({ type: 'Keyword', value: 'ell' });
    });

    it('extracts from start to end when end not provided', () => {
      const str = unquoted('Hello');
      const start = dimension(2);
      const result = call(strSlice, str, start);
      expect(result).toMatchObject({ type: 'Keyword', value: 'ello' });
    });

    it('handles negative start index', () => {
      const str = unquoted('Hello');
      const start = dimension(-3);
      const result = call(strSlice, str, start);

      expect(result).toMatchObject({ type: 'Keyword', value: 'llo' });
    });

    it('handles negative end index', () => {
      const str = unquoted('Hello');
      const start = dimension(2);
      const end = dimension(-1);
      const result = call(strSlice, str, start, end);

      expect(result).toMatchObject({ type: 'Keyword', value: 'ello' });
    });

    it('preserves quote style', () => {
      const str = quoted('Hello');
      const start = dimension(1);
      const end = dimension(3);
      const result = call(strSlice, str, start, end);
      expect(result).toMatchObject({ type: 'Quoted', value: 'Hel', quote: '"' });
    });
  });
});
