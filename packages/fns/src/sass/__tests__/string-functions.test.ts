import { describe, it, expect } from 'vitest';
import { keyword, quoted, type Keyword, type Quoted } from '@jesscss/core';
import unquote from '../unquote.js';
import quote from '../quote.js';
import toUpperCase from '../to-upper-case.js';
import toLowerCase from '../to-lower-case.js';
import { call, named } from '../../__tests__/harness.js';

const unquoted = (text: string): Keyword => keyword(text);

describe('Sass string functions', () => {
  describe('unquote()', () => {
    it('removes quotes from quoted string', () => {
      const str = quoted('hello');
      const result = call(unquote, str);
      expect(result).toMatchObject({ type: 'Keyword', value: 'hello' });
    });

    it('returns unquoted string as-is', () => {
      const str = unquoted('hello');
      const result = call(unquote, str);
      expect(result).toBe(str);
    });

    it('works with object parameters', () => {
      const str = quoted('test');
      const result = named(unquote, { string: str });
      expect(result).toMatchObject({ type: 'Keyword', value: 'test' });
    });
  });

  describe('quote()', () => {
    it('adds quotes to unquoted string', () => {
      const str = unquoted('hello');
      const result = call(quote, str);
      expect(result).toMatchObject({ type: 'Quoted', quote: '"', value: 'hello' });
    });

    it('returns quoted string as-is', () => {
      const str = quoted('hello');
      const result = call(quote, str);
      expect(result).toMatchObject({ type: 'Quoted', quote: '"', value: 'hello' });
    });

    it('works with object parameters', () => {
      const str = unquoted('test');
      const result = named(quote, { string: str });
      expect(result).toMatchObject({ type: 'Quoted', quote: '"', value: 'test' });
    });
  });

  describe('to-upper-case()', () => {
    it('converts lowercase string to uppercase', () => {
      const str = quoted('hello');
      const result = call(toUpperCase, str);
      expect(result).toMatchObject({ type: 'Quoted', value: 'HELLO', quote: '"' });
    });

    it('handles mixed case', () => {
      const str = unquoted('Hello World');
      const result = call(toUpperCase, str);
      expect(result).toMatchObject({ type: 'Keyword', value: 'HELLO WORLD' });
    });

    it('preserves quote options', () => {
      const str = unquoted('test');
      const result = call(toUpperCase, str);
      expect(result).toMatchObject({ type: 'Keyword', value: 'TEST' });
    });

    it('works with object parameters', () => {
      const str = quoted('test');
      const result = named(toUpperCase, { string: str });
      expect(result).toMatchObject({ type: 'Quoted', value: 'TEST' });
    });
  });

  describe('to-lower-case()', () => {
    it('converts uppercase string to lowercase', () => {
      const str = quoted('HELLO');
      const result = call(toLowerCase, str);
      expect(result).toMatchObject({ type: 'Quoted', value: 'hello', quote: '"' });
    });

    it('handles mixed case', () => {
      const str = unquoted('Hello World');
      const result = call(toLowerCase, str);
      expect(result).toMatchObject({ type: 'Keyword', value: 'hello world' });
    });

    it('preserves quote options', () => {
      const str = quoted('TEST');
      const result = call(toLowerCase, str);
      expect(result).toMatchObject({ type: 'Quoted', value: 'test', quote: '"' });
    });

    it('works with object parameters', () => {
      const str = unquoted('TEST');
      const result = named(toLowerCase, { string: str });
      expect(result).toMatchObject({ type: 'Keyword', value: 'test' });
    });
  });
});
