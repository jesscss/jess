import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { lintFiles, lintText } from '../src/index.js';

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
    ['a rule in each mixin', '.m() { .a { top: 1px; } } .n() { .a { top: 2px; } }'],
    ['a line comment in a value', '.a { transition: opacity .2s, // fade\n width 1s; font-family: Arial, // first\n sans-serif; }'],
    ['a rule in each detached ruleset', '@r: { .b { top: 1px; } } @s: { .b { top: 2px; } }'],
    ['a rule in each block argument', '.a { each(@l, { .b { top: 1px; } }); each(@m, { .b { top: 1px; } }); .m({ .b { top: 1px; } }); .m({ .b { top: 2px; } }); }'],
    ['what Less has besides its library functions', '.a { width: if(boolean(@a), 1px, 2px); height: if(isdefined(@c), 1px, 2px); }'],
    ['the other arguments of a Less colour function', '.a { color: hsl(90, 1, 0.5); fill: rgba(#55FF5599); stroke: rgba(#fff, .5); }'],
    ['the keys of a map', '@theme: { color: primary; width: wide; brandColor: red; }'],
    ['descriptors a detached ruleset adds', '@font-face { @r(); } @font-face { font-family: x; src+: url(a.woff); }'],
    ['a standard property a detached ruleset or an interpolated name adds', '.a { -webkit-user-select: none; @r(); } .b { -webkit-user-select: none; @{p}: none; }']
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
    'pre { font-family: monospace, monospace; }',
    '@property --x { syntax: "<color>"; inherits: false; initial-value: red; }',
    '.a { color: rgb(0 0 0 / .5); background: hsl(120deg 100% 50%); fill: rgb(from red r g b / 50%); }',
    '.a { top: 1px; } @supports (display: grid) { .a { top: 2px; } }',
    '@page { size: A4 landscape; margin: 1cm; @top-left { content: "a"; } }',
    '.a { position-visibility: anchors-visible; cx: 10; text-justify: distribute; speak: none; color: -apple-system-blue; }',
    '.a { filter: url(#abcde); anchor-name: --tip; width: anchor-size(--tip width); }',
    `.a { text-shadow: ${Array(50).fill('1px 1px 2px red').join(', ')}; }`,
    `.a { background: ${Array(9).fill('url(a.png) no-repeat 10px 20px / 30px 40px').join(', ')}; }`
  ])('%s', async (source) => {
    await expect(rules(source, language)).resolves.toEqual([]);
  });
});

it('asks whether an extend has a target only of a file linted on its own', async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), 'jess-lint-extend-'));
  try {
    await writeFile(path.join(cwd, 'a.less'), '.b:extend(.a) { top: 1px; }');
    await writeFile(path.join(cwd, 'b.less'), '.a { left: 1px; }');
    const found = async (pattern: string) => (await lintFiles(pattern, { cwd })).results.flatMap(({ diagnostics }) => diagnostics.map(({ ruleName }) => ruleName));
    await expect(found('a.less')).resolves.toEqual(['jess/no-dead-extend']);
    await expect(found('*.less')).resolves.toEqual([]);
  } finally {
    await rm(cwd, { recursive: true });
  }
});
