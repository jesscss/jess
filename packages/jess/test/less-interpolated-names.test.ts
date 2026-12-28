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
    ['@container @{p}-box (width > 1px) { .a { b: c } }', '@container card-box (width > 1px) { .a { b: c; } }'],
    ['@container @{p} not (width > 1px) { .a { b: c } }', '@container card not (width > 1px) { .a { b: c; } }'],
    ['@container @{p} style(--x: 1) { .a { b: c } }', '@container card style(--x: 1) { .a { b: c; } }'],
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
    ['"\\"@{p}\\\\"', '"\\"card\\\\"'],

    // Quotes in the value choose or escape the string's own, as in any property.
    ['"@{font}"', '\'"Open Sans", serif\''],
    ['\'@{text}\'', '"it\'s"'],

    // `${…}` reads a property in other strings; here it is text.
    ['"Hi ${name}"', '"Hi ${name}"'],
    ['{ k: "${name}" }', '{ k: "${name}" }'],
    ['/*c*/ "@{p}"', '/*c*/ "card"'],
    ['/*c*/ url("@{p}.png")', '/*c*/ url("card.png")'],
    ['"/*q*/@{p}" /*c*/ "b"', '"/*q*/card" /*c*/ "b"']
  ])('--x: %s', async (value, expected) => {
    expect(await less(`@p: card; @font: '"Open Sans", serif'; @text: "it's"; .a { --x: ${value}; }`)).toBe(`.a { --x: ${expected}; }`);
  });

  /* A string ends with its line, so a stray quote never reaches one in a later rule. */
  it.each([
    '.a {\n  --x: it\'s;\n}\n.b {\n  --y: can\'t;\n}',
    '.a { --x: "a\nb"; }',
    '.a { --x: f("@{p}\n"); }'
  ])('is an error when it runs over its line: %j', async (source) => {
    await expect(less(`@p: card; ${source}`)).rejects.toMatchObject({ code: expect.stringContaining('parse/') });
  });

  it('runs on after an escaped line break', async () => {
    expect(await less('.a { --x: "a\\\nb"; }')).toContain('"a\\');
  });

  it('is an error when the variable does not exist', async () => {
    await expect(less('.a { --x: "@{nope}"; }')).rejects.toMatchObject({ line: 1, reason: expect.stringContaining('"@nope" is undefined') });
  });
});
