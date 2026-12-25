/**
 * `sass:meta` — `type-of`, previously implemented nowhere in `packages/fns`.
 *
 * Cases from sass-spec `spec/core_functions/meta/type_of.hrx`.
 */
import { isValueGroupArray, block, bool, collection, color, dimension, keyword, list, NULL_LITERAL, quoted, HEX } from '@jesscss/core';
import type { UrlValue } from '@jesscss/core';
import { describe, it, expect } from 'vitest';
import { typeOf } from '../meta/type-of.js';
import { call } from '../../__tests__/harness.js';

/** Narrow `type-of`'s synchronous Keyword result without a type assertion. */
const text = (value: ReturnType<typeof typeOf>): string => {
  if (value instanceof Promise || isValueGroupArray(value) || value.type !== 'Keyword') {
    throw new TypeError('expected a Keyword result');
  }
  return value.value;
};

describe('sass:meta — type-of', () => {
  it('§ number/unitless and § number/unit', () => {
    expect(text(call(typeOf, dimension(1)))).toBe('number');
    expect(text(call(typeOf, dimension(1.5, 'px')))).toBe('number');
  });

  it('§ string/quoted and § string/unquoted', () => {
    expect(text(call(typeOf, quoted('c')))).toBe('string');
    expect(text(call(typeOf, keyword('c')))).toBe('string');
    const url: UrlValue = { type: 'Url', bytes: 'url(c)' };
    expect(text(call(typeOf, url))).toBe('string');
  });

  it('§ color', () => {
    expect(text(call(typeOf, color([255, 0, 0], 1, HEX)))).toBe('color');
  });

  it('§ boolean/true and § boolean/false', () => {
    expect(text(call(typeOf, bool(true)))).toBe('bool');
    expect(text(call(typeOf, bool(false)))).toBe('bool');
  });

  it('§ null', () => {
    expect(text(call(typeOf, NULL_LITERAL))).toBe('null');
  });

  it('§ list/empty and § list/non_empty', () => {
    expect(text(call(typeOf, []))).toBe('list');
    expect(text(call(typeOf, [dimension(1), dimension(2), dimension(3)]))).toBe('list');
    expect(text(call(typeOf, list([dimension(1), dimension(2)])))).toBe('list');
    expect(text(call(typeOf, block([dimension(1)], 'square')))).toBe('list');
  });

  it('§ map — a Collection is a map, but the empty list is still a list', () => {
    expect(text(call(typeOf, collection([{ key: keyword('a'), value: dimension(1) }])))).toBe('map');
    expect(text(call(typeOf, []))).toBe('list');
  });

  it('takes exactly one argument (§ error/too_many_args)', () => {
    expect(typeOf.params).toHaveLength(1);
    expect(typeOf.name).toBe('type-of');
  });
});
