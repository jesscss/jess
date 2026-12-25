import { describe, it, expect } from 'vitest';
import { emitValue, isValueGroupArray, color, dimension, keyword, list, quoted, HEX } from '@jesscss/core';
import type { Fn, FnCtx, UrlValue, ValueGroup } from '@jesscss/core';
import {
  iscolor,
  isem,
  iskeyword,
  isnumber,
  ispercentage,
  ispixel,
  isstring,
  isurl,
  isunit
} from '../types.js';

describe('types()', () => {
  it('checks node categories and units', () => {
    const quotedNode = quoted('hello');
    const keywordNode = keyword('screen');
    const px = dimension(3, 'px');
    const em = dimension(3, 'em');
    const pct = dimension(3, '%');
    const colorNode = color([255, 0, 0], 1, HEX);
    const url: UrlValue = { type: 'Url', bytes: 'url("test.png")' };
    const context: FnCtx = { modes: { unitMode: 'preserve' }, stringify: emitValue };

    expect(bool(iscolor, [colorNode], context)).toBe(true);
    expect(bool(isnumber, [px], context)).toBe(true);
    expect(bool(isstring, [quotedNode], context)).toBe(true);
    expect(bool(iskeyword, [keywordNode], context)).toBe(true);
    expect(bool(iskeyword, [url], context)).toBe(false);
    expect(bool(isurl, [url], context)).toBe(true);
    expect(bool(isurl, [keyword('url("test.png")')], context)).toBe(false);
    expect(bool(ispixel, [px], context)).toBe(true);
    expect(bool(ispercentage, [pct], context)).toBe(true);
    expect(bool(isem, [em], context)).toBe(true);
    expect(bool(isunit, [px, quoted('PX')], context)).toBe(true);
    expect(bool(isunit, [px, quoted('em')], context)).toBe(false);
    expect(bool(isunit, [keywordNode, quoted('px')], context)).toBe(false);
  });

  it('treats a nested raw space group as one non-scalar argument', () => {
    const context: FnCtx = { modes: { unitMode: 'preserve' }, stringify: emitValue };
    const group = [dimension(1, 'px'), dimension(2, 'px')];

    expect(bool(iscolor, [group], context)).toBe(false);
    expect(bool(isnumber, [group], context)).toBe(false);
    expect(bool(isstring, [group], context)).toBe(false);
    expect(bool(iskeyword, [group], context)).toBe(false);
    expect(bool(isurl, [group], context)).toBe(false);
    expect(bool(ispixel, [group], context)).toBe(false);
    expect(bool(isunit, [group, keyword('px')], context)).toBe(false);
  });
});

function bool(fn: Fn, args: readonly ValueGroup[], context: FnCtx): boolean {
  const result = fn(args, context);
  if (result instanceof Promise || isValueGroupArray(result) || result.type !== 'Bool') {
    throw new TypeError('Expected a synchronous Bool result.');
  }
  return result.value;
}
