import { describe, expect, it } from 'vitest';
import { lintText } from '../src/index.js';

/** What the recommended rules report, by rule. */
async function rules(source: string, language: 'css' | 'less' = 'less'): Promise<string[]> {
  const { diagnostics } = await lintText({ source, language, filePath: `/tmp/input.${language}` });
  return diagnostics.map(({ ruleName, code }) => ruleName ?? code);
}

describe('what only evaluation decides is left alone', () => {
  it.each([
    ['a value from a variable', '.a { display: @x; margin: 1px @y; width: 10px + 5; color: darken(red, 10%); }'],
    ['an escaped value', '.a { width: ~"calc(1px)"; filter: ~"alpha(opacity=50)"; }'],
    ['a function from a plugin', '@plugin "p"; .a { width: tripled(1px); }'],
    ['merged properties', '.a { background+: url(a.png); background+: url(b.png); }'],
    ['interpolated selectors and properties', '.@{x} > @{y} b@{z} { @{p}: nope; }'],
    ['a rule that only extends', '.a { top: 1px; } .b:extend(.a) {}'],
    ['a guarded rule written twice', '.a when (@x) { top: 1px; } .a when not (@x) { top: 2px; }'],
    ['groups of imports', '& { @import (inline) "a.css"; } & { @import (inline) "b.css"; }'],
    ['a zero that math needs a unit for', '@gap: 0px; .a { width: calc(100% - 0px); height: (0px + @gap); --x: 0px; }'],
    ['a standard property a mixin adds', '.a { -webkit-transform: none; .transform(none); }'],
    ['a rule in each mixin', '.m() { .a { top: 1px; } } .n() { .a { top: 2px; } }']
  ])('%s', async (_name, source) => {
    await expect(rules(source)).resolves.toEqual([]);
  });
});

describe.each(['css', 'less'] as const)('valid %s is not reported', (language) => {
  it.each([
    '.a { border: none; outline: none; pointer-events: auto; background-repeat: no-repeat; background-clip: padding-box; }',
    '.a { transition-property: opacity, border, transform; animation-timing-function: linear; }',
    '.a { color: oklch(from red l c h / .5); width: calc-size(auto, size + 1px); order: sibling-index(); top: anchor(bottom); }',
    '.a { background-color: rgba(0, 0, 0, 0); -webkit-text-decoration-skip: objects; text-decoration-skip: auto; }',
    '.a { display: block; display: flex; } .b { color: red; color: rgba(0, 0, 0, .5); }',
    '.a { background: -webkit-linear-gradient(top, red, blue); background: linear-gradient(red, blue); }',
    '@-ms-viewport { width: device-width; }',
    'pre { font-family: monospace, monospace; }'
  ])('%s', async (source) => {
    await expect(rules(source, language)).resolves.toEqual([]);
  });
});
