/**
 * `@{…}` in the name of a `@keyframes` or `@container`, and in a string inside a
 * custom property.
 */
import { describe, expect, it } from 'vitest';
import lessPlugin from '@jesscss/plugin-less';
import { Compiler } from '../src/index.js';

const less = async (source: string) =>
  String(await new Compiler({ plugins: [lessPlugin()] }).renderString(source, { extension: '.less' })).replace(/\s+/g, ' ').trim();

describe('`@{…}` in a Less name', () => {
  it.each([
    ['@keyframes fade-@{p} { to { a: b } }', '@keyframes fade-card { to { a: b; } }'],
    ['@keyframes @{p}-fade { to { a: b } }', '@keyframes card-fade { to { a: b; } }'],
    ['@-webkit-keyframes @{p} { to { a: b } }', '@-webkit-keyframes card { to { a: b; } }'],
    ['@container box-@{p} (width > 1px) { .a { b: c } }', '@container box-card (width > 1px) { .a { b: c; } }'],
    ['@container box (width > 1px) { .a { b: c } }', '@container box (width > 1px) { .a { b: c; } }'],
    ['@keyframes --fade-@{p} { to { a: b } }', '@keyframes --fade-card { to { a: b; } }'],
    ['@keyframes "fade" { to { a: b } }', '@keyframes "fade" { to { a: b; } }']
  ])('%s', async (source, expected) => {
    expect(await less(`@p: card; ${source}`)).toBe(expected);
  });
});

describe('`@{…}` in a string of a custom property', () => {
  it.each([
    ['"@{p}"', '"card"'],
    ['\'a @{p}\'', '\'a card\''],
    ['url("@{p}.png")', 'url("card.png")'],
    ['f("a@{p}", [ \'@{p}\' ])', 'f("a card", [ \'card\' ])'.replace('a card', 'acard')],
    ['"@p $x"', '"@p $x"'],
    ['"\\"@{p}\\\\"', '"\\"card\\\\"']
  ])('--x: %s', async (value, expected) => {
    expect(await less(`@p: card; .a { --x: ${value}; }`)).toBe(`.a { --x: ${expected}; }`);
  });

  it('is an error when the variable does not exist', async () => {
    await expect(less('.a { --x: "@{nope}"; }')).rejects.toThrow();
  });
});
