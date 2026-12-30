import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const render = async (source: string, collapseNesting: boolean): Promise<string> =>
  (await new Compiler({ output: { collapseNesting } }).renderToResult({ source, filePath: '/x/entry.less', extension: '.less' }, { suppressWarnings: true })).css.replace(/\s+/g, ' ').trim();

/** Owner 2026-12-30: "the goal is that "collapsed" matches exactly like un-collapsed would". Each row: source, nested, collapsed. */
describe('collapsed output weighs and orders as nested output does', () => {
  it.each([
    [
      'a rule a mixin writes in an extended rule, beside one written there',
      '.btn.primary { &.f { o: 1; } .hv(); } .hv() { &.h { o: 2; } } #x:extend(.btn all) {}',
      '.btn.primary, #x.primary { &.f { o: 1; } &.h { o: 2; } }',
      ':is(.btn.primary, #x.primary).f { o: 1; } :is(.btn.primary, #x.primary).h { o: 2; }'
    ],
    [
      'an extended rule a mixin writes, and the rule in it',
      '.n() { .b.k { .c { o: 1; } } } .a { .n(); } #x:extend(.b all) {}',
      '.a { .b.k, #x.k { .c { o: 1; } } }',
      ':is(.a .b.k, .a #x.k) .c { o: 1; }'
    ],
    [
      'a rule in an at-rule, under parents of different specificity',
      '.a, #b { .c { o: 1; } @media all { .c { o: 2; } } }',
      '.a, #b { .c { o: 1; } @media all { .c { o: 2; } } }',
      ':is(.a, #b) .c { o: 1; } @media all { :is(.a, #b) .c { o: 2; } }'
    ],
    [
      'a declaration in an at-rule, under parents of different specificity',
      '.a, #b { .c { o: 1; @media all { o: 2; } } }',
      '.a, #b { .c { o: 1; @media all { o: 2; } } }',
      ':is(.a, #b) .c { o: 1; } @media all { :is(.a, #b) .c { o: 2; } }'
    ],
    [
      'a declaration after a rule in an at-rule',
      '.a { @media all { p: 1; &.x { o: 1; } o: 2; } }',
      '.a { @media all { p: 1; &.x { o: 1; } o: 2; } }',
      '@media all { .a { p: 1; } .a.x { o: 1; } .a { o: 2; } }'
    ],
    [
      'a lone `&` under a rule in parents of different specificity',
      '.a, #b { .c, .d { & { o: 1; } } }',
      '.a, #b { .c, .d { & { o: 1; } } }',
      ':is(.a, #b) :is(.c, .d) { o: 1; }'
    ]
  ])('%s', async (_name, source, nested, collapsed) => {
    expect(await render(source, false)).toBe(nested);
    expect(await render(source, true)).toBe(collapsed);
  });
});
