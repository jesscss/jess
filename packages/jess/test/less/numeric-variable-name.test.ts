import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const render = (source: string, extension = '.less') => new Compiler().renderToResult(
  { source, filePath: `/x/entry${extension}`, extension },
  { suppressWarnings: true, breakOnError: false }
);

describe('a Less variable name that starts with a digit', () => {
  it.each([
    ['a value', '@14px: 1rem; .a { b: @14px; }', '.a { b: 1rem; }'],
    ['a sum', '@2x: 2; .a { b: @2x + @2x; }', '.a { b: 4; }'],
    ['an interpolation', '@1: b; .a-@{1} { c: "@{1}"; }', '.a-b { c: "b"; }'],
    ['a name read from a variable', '@1px: 3; @n: "1px"; .a { b: @@n; }', '.a { b: 3; }'],
    ['a detached ruleset', '@1: { c: 3; }; .a { @1(); }', '.a { c: 3; }'],
    ['a mixin parameter', '.m(@1: 5) { w: @1; } .a { .m(); } .b { .m(@1: 6); }', '.a { w: 5; } .b { w: 6; }'],
    ['an `each()` name', '.a { each(1 2, .(@1) { n-@{1}: @1; }); }', '.a { n-1: 1; n-2: 2; }'],
    ['an at-rule prelude', '@1: 100px; @media (min-width: @1) { .a { b: c; } }', '@media (min-width: 100px) { .a { b: c; } }']
  ])('works as %s', async (_where, source, css) => {
    const result = await render(source);
    expect(result.errors).toEqual([]);
    expect(result.css.replace(/\s+/g, ' ').trim()).toBe(css);
  });

  it('warns that the name is deprecated and will be removed, where it is written', async () => {
    const { warnings } = await render('.a {\n  @14px: 1rem;\n  b: @14px;\n}');
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatchObject({
      code: 'deprecation/numeric-variable-name',
      reason: 'The variable name `@14px` is deprecated and will be removed in a future version.',
      fix: 'Start the name with a letter, `-` or `_`.',
      line: 2
    });
    expect(warnings[1]).toMatchObject({ line: 3 });
  });

  it.each(['--x: 10@2x;', '--x: @2x;', 'b: url(a@2x.png);', 'b: "a@2x.png";', '/* @2x */ b: c;'])('does not take text for a name: %s', async (declaration) => {
    const result = await render(`.a { ${declaration} }`);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('is an error where no variable has the name', async () => {
    expect((await render('.a { b: @1; }')).errors).toMatchObject([{ code: 'resolve/name-not-found' }]);
  });

  it('has no `.jess` form', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-numeric-name-'));
    try {
      fs.writeFileSync(path.join(dir, 'declared.less'), '@14px: 1rem;\n');
      const { files } = await new Compiler().convertToJess(path.join(dir, 'declared.less'));
      expect(files).toMatchObject([{ gaps: [expect.anything()] }]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('is not a name in `.jess` or `.scss`', async () => {
    expect((await render('$14px: 1rem;', '.jess')).errors).not.toEqual([]);
    expect((await render('$14px: 1rem;', '.scss')).errors).not.toEqual([]);
  });
});
