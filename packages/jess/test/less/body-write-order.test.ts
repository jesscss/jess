import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Compiler } from '../../src/index.js';

/*
 * What a body writes, and what each part of it reads, in both outputs. A `.less`
 * rule's nested parts are written once the rule is read (ledger V19); an at-rule's,
 * and what another dialect or an import writes, stand where they are written.
 */
let dir: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-write-order-'));
  const files = [
    ['loop.scss', '$n: 0;\n@while $n < 2 { .w-#{$n} { v: $n; } $n: $n + 1; }\n'],
    ['two.jess', '.two() { $q: 1; .b { w: $q; } $q := 2; .c { w: $q; } }\n'],
    ['lib.less', '.lib() { .in { a: b; } }\n'],
    ['base.less', '.base { color: red; }\n']
  ] as const;
  for (const [name, text] of files) {
    fs.writeFileSync(path.join(dir, name), text);
  }
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const render = async (source: string, collapseNesting: boolean): Promise<string> => {
  const { css, errors } = await new Compiler({ output: { collapseNesting } })
    .renderToResult({ filePath: path.join(dir, 'main.less'), source, language: 'less' });
  expect(errors).toEqual([]);
  return css.replace(/\s+/g, ' ').trim();
};

const LOOP = '.calc(@i) { @w: (@i * 10%); } .loop(@i) when (@i > 0) { .calc(@i); .c-@{i} { width: @w; } .loop(@i - 1); } ';
const STEPS = '.c-3 { width: 30%; } .c-2 { width: 20%; } .c-1 { width: 10%; }';
const REM = '.rem(@px) { @rem: (@px * 1rem / 16); } .font(@px) { .rem(@px); font-size: @rem; } ';
const TWICE = '.rem(16); .t { a: @rem; } .rem(32); .h { a: @rem; }';
const IN_PLACE = '.t { a: 1rem; } .h { a: 2rem; }';

/** Name, source, nested output, flattened output (where it differs). */
const cases: ReadonlyArray<readonly [string, string, string, string?]> = [
  /* R9: a variable a mixin passes on from its own calls never beats one a call left directly. */
  ['a loop that calls a helper, in a rule', `${LOOP}.grid { .loop(3); }`, `.grid { ${STEPS} }`, '.grid .c-3 { width: 30%; } .grid .c-2 { width: 20%; } .grid .c-1 { width: 10%; }'],
  ['a loop that calls a helper, at the root', `${LOOP}.loop(3);`, STEPS],
  ['a loop that calls a helper, in @media', `${LOOP}@media print { .loop(3); }`, `@media print { ${STEPS} }`],
  ['a helper called at the root and passed on in a rule', `${REM}.rem(16); .a { margin: @rem; .font(32); padding: @rem; }`, '.a { margin: 1rem; font-size: 2rem; padding: 1rem; }'],
  ['a helper called directly, then passed on, in one rule', `${REM}.a { .rem(16); .font(32); padding: @rem; }`, '.a { font-size: 2rem; padding: 1rem; }'],
  ['a helper passed on, then called directly', `${REM}.a { .font(32); .rem(16); padding: @rem; }`, '.a { font-size: 2rem; padding: 1rem; }'],
  ['a helper called directly and passed on in @media', `${REM}@media print { .rem(16); .font(32); .a { margin: @rem; } }`, '@media print { font-size: 2rem; .a { margin: 1rem; } }'],

  /* An import writes what the rule holds; what was placed before the call that reads `@r` is not inside that read. */
  ['a ruleset with an import, in a nested rule and then its parent', '@r: { @import "base"; }; .a { .b { @r(); } @r(); }', '.a { .b { .base { color: red; } } .base { color: red; } }', '.a .b .base { color: red; } .a .base { color: red; }'],
  ['the same ruleset asked about first', '@r: { @import "base"; }; .a { .b { x: isdefined(@r); } @r(); }', '.a { .b { x: true; } .base { color: red; } }', '.a .b { x: true; } .a .base { color: red; }'],
  ['the same ruleset called again after its import loaded', '@r: { @import (multiple) "base"; }; .n() { @r(); } .n(); .a { .b { @r(); } @r(); } .n();', '.base { color: red; } .a { .b { .base { color: red; } } .base { color: red; } } .base { color: red; }', '.base { color: red; } .a .b .base { color: red; } .a .base { color: red; } .base { color: red; }'],
  ['a ruleset argument with an import, in @media and then its parent', '.m(@r) { @media print { @r(); } @r(); } .a { .m({ @import "base"; x: 1; }); }', '.a { @media print { .base { color: red; } x: 1; } .base { color: red; } x: 1; }', '@media print { .a .base { color: red; } .a { x: 1; } } .a .base { color: red; } .a { x: 1; }'],

  /* A helper called twice: the last call in a rule, the last so far in an at-rule. */
  ['twice in a rule', `${REM}.card { ${TWICE} }`, '.card { .t { a: 2rem; } .h { a: 2rem; } }', '.card .t { a: 2rem; } .card .h { a: 2rem; }'],
  ['twice in @media', `${REM}@media print { ${TWICE} }`, `@media print { ${IN_PLACE} }`],
  ['twice in @supports', `${REM}@supports (a: b) { ${TWICE} }`, `@supports (a: b) { ${IN_PLACE} }`],
  ['twice in @layer', `${REM}@layer x { ${TWICE} }`, `@layer x { ${IN_PLACE} }`],
  ['twice in a mixin\'s @media', `${REM}.m() { @media print { ${TWICE} } } .m();`, `@media print { ${IN_PLACE} }`],
  ['twice in a rule\'s @media', `${REM}.card { @media print { ${TWICE} } }`, `.card { @media print { ${IN_PLACE} } }`, '@media print { .card .t { a: 1rem; } .card .h { a: 2rem; } }'],

  /* Another dialect's `$x` is read in binding order, wherever its document is placed. */
  ['a .scss sheet in @media', '@media print { @import "loop.scss"; }', '@media print { .w-0 { v: 0; } .w-1 { v: 1; } }'],
  ['a .jess mixin in @media', '@import (reference) "two.jess"; @media print { .two(); }', '@media print { .b { w: 1; } .c { w: 2; } }'],

  /* The branch an `if()` takes is part of the body it is in: its declarations join the ones around it. */
  ['an if() after a declaration in a rule\'s @media', '.a { @media print { margin: a; if((true), { margin: b; }); padding: $margin; } }', '.a { @media print { margin: a; margin: b; padding: b; } }', '@media print { .a { margin: a; margin: b; padding: b; } }'],
  ['an if() with a rule in it, in a rule\'s @media', '.a { @media print { margin: a; if((true), { margin: b; .x { y: z; } }); margin: c; } }', '.a { @media print { margin: a; margin: b; .x { y: z; } margin: c; } }', '@media print { .a { margin: a; margin: b; } .a .x { y: z; } .a { margin: c; } }'],
  ['an if() in a top-level @media', '@media print { margin: a; /* 1 */ if((true), { /* 2 */ margin: b; }); /* 3 */ margin: c; }', '@media print { margin: a; /* 1 */ /* 2 */ margin: b; /* 3 */ margin: c; }'],
  ['an if() in an at-rule that does not bubble', '@font-face { font-family: a; if((true), { font-family: b; }); src: c; }', '@font-face { font-family: a; font-family: b; src: c; }'],
  ['a merge across an if() that is not taken', '.a { transition+: color 1s; if((false), { transition+: top 1s; }); transition+: width 1s; }', '.a { transition: color 1s, width 1s; }'],
  ['a merge across and in an if()', '.a { box-shadow+: a; if((true), { color: red; box-shadow+: b; }); box-shadow+: c; }', '.a { color: red; box-shadow: a, b, c; }'],
  ['a space merge across and in an if() in @media', '.a { @media print { transform+_: a; if((true), { transform+_: b; }); transform+_: c; } }', '.a { @media print { transform: a b c; } }', '@media print { .a { transform: a b c; } }'],
  ['a merge across a mixin that holds an if()', '.m() { if((true), { m+: b; }); } .a { m+: a; .m(); m+: c; }', '.a { m: a, b, c; }'],
  ['a merge across an if() in @font-face', '@font-face { src+: a; if((true), { src+: b; }); src+: c; }', '@font-face { src: a, b, c; }'],
  ['a $prop read before an if() reads the body\'s last value', '.a { @media print { p: 1; q: $p; if((true), { z: z; }); p: 2; } }', '.a { @media print { p: 1; q: 2; z: z; p: 2; } }', '@media print { .a { p: 1; q: 2; z: z; p: 2; } }'],

  ['comments in a top-level if()', 'if((true), { /* 1 */ .a { c: d; } /* 2 */ .b { e: f; } /* 3 */ });', '/* 1 */ .a { c: d; } /* 2 */ .b { e: f; } /* 3 */'],
  ['comments around a top-level if()', '.a { b: c; } /* 1 */ if((true), { /* 2 */ .d { e: f; } /* 3 */ }); /* 4 */ .g { h: i; } /* 5 */', '.a { b: c; } /* 1 */ /* 2 */ .d { e: f; } /* 3 */ /* 4 */ .g { h: i; } /* 5 */'],
  ['comments in the else arm of a top-level if()', 'if((false), { .a { b: c; } }, { /* 1 */ @media print { .d { e: f; } } });', '/* 1 */ @media print { .d { e: f; } }'],

  /* An import in a body. */
  ['a library imported again after its use', '.a { @import (reference) "lib.less"; .b { .lib(); } @import (reference) "lib.less"; }', '.a { .b { .in { a: b; } } }', '.a .b .in { a: b; }'],
  ['an extender a mixin writes before an import in @media', '.m() { .x:extend(.base) { } } @media print { .m(); @import "base.less"; }', '@media print { .base, .x { color: red; } }'],
  ['comments before an import a mixin holds', '.m() { /* 3 */ @import "base.less"; } .t { .u { w: x; } /* 4 */ .m(); }', '.t { .u { w: x; } /* 4 */ /* 3 */ .base { color: red; } }', '.t .u { w: x; } .t { /* 4 */ /* 3 */ } .t .base { color: red; }']
];

describe('what a .less body writes, in order', () => {
  it.each(cases)('%s', async (_name, source, nested, flat = nested) => {
    await expect(render(source, false)).resolves.toBe(nested);
    await expect(render(source, true)).resolves.toBe(flat);
  });

  /* Flattened, a rule's body is one block its nested rules wait for, so these read the last `$x`. */
  it('another dialect\'s document in a rule, nested', async () => {
    await expect(render('.a { @import "loop.scss"; }', false)).resolves.toBe('.a { .w-0 { v: 0; } .w-1 { v: 1; } }');
    await expect(render('@import (reference) "two.jess"; .a { .two(); }', false)).resolves.toBe('.a { .b { w: 1; } .c { w: 2; } }');
  });

  it('every comment of a mixin that holds an import, on its second call', async () => {
    const source = '.m() { @import (reference) "lib.less"; /* 1 */ a: b; /* 2 */ } .t { .n { .m(); } .m(); }';
    await expect(render(source, false)).resolves.toBe('.t { .n { /* 1 */ a: b; /* 2 */ } /* 1 */ a: b; /* 2 */ }');
  });
});
