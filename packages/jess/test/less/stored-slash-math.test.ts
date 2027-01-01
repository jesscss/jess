import { describe, expect, it } from 'vitest';
import { emitJess } from '@jesscss/core';
import { parse as parseLess } from '@jesscss/less-parser';
import { jessFunctions } from '@jesscss/plugin-less';
import { Compiler } from '../../src/index.js';

/*
 * A slash the math mode did not divide where it was written (`@d: 10px/2`) is a
 * slash list. Once math that computes reads it, it divides, and the operation
 * proceeds under the active `unitMode` — owner 2026-10-29 (DESIGN-DECISIONS
 * P35, FIXTURES): "A stored `10px/2` divides once it's used in math, so
 * `r: 10px`." Read anywhere else it stays the list.
 */
type MathMode = 'parens-division' | 'parens' | 'strict' | 'always';
type UnitMode = 'strict' | 'loose' | 'preserve';

async function render(source: string, mathMode: MathMode, unitMode: UnitMode = 'preserve', extension = '.less'): Promise<string> {
  const css = await new Compiler({ compile: { mathMode, unitMode } }).renderString(source, { extension });
  return css.replace(/\s+/g, ' ').trim();
}

const varArgs = '.m(@b) { height: (@b - 1%); depth: @b - 1%; } .x { @var: 9; .m((@var * 2) / 2); }';

describe('a stored slash divides once it is used in math', () => {
  it('divides where the operation computes, in each math mode', async () => {
    expect(await render('@d: 10px/2; .x { r: @d * 2; }', 'parens-division')).toBe('.x { r: 10px; }');
    expect(await render('@d: 10px/2; .x { r: (@d * 2); }', 'parens')).toBe('.x { r: 10px; }');
    expect(await render('@d: 10px/2/2; .x { r: (@d * 2); }', 'parens')).toBe('.x { r: 5px; }');

    /* Under `parens`, a `*` outside parens is not math, so nothing divides. */
    expect(await render('@d: 10px/2; .x { r: @d * 2; }', 'parens')).toBe('.x { r: 10px / 2 * 2; }');
  });

  it('divides a slash list a mixin argument carries (math-*/mixins-args `.var-args`)', async () => {
    expect(await render(varArgs, 'parens-division')).toBe('.x { height: 8%; depth: 8%; }');
    expect(await render(varArgs, 'parens')).toBe('.x { height: 8%; depth: 18 / 2 - 1%; }');
  });

  it('keeps a slash list no math reads', async () => {
    expect(await render('@f: 12px/1.5; @r: 2px/5px; @d: 10px/2; .x { font: @f; border-radius: @r; grid-area: 1 / 2; r: @d; }', 'parens-division'))
      .toBe('.x { font: 12px / 1.5; border-radius: 2px / 5px; grid-area: 1 / 2; r: 10px / 2; }');
  });

  it('keeps an operation inside calc() as written', async () => {
    for (const unitMode of ['strict', 'loose', 'preserve'] as const) {
      expect(await render('@v: 50vh/2; .x { w: calc(50% + (@v - 20px)); }', 'parens-division', unitMode))
        .toBe('.x { w: calc(50% + (50vh / 2 - 20px)); }');
    }
  });

  it('answers unitMode for the quotient', async () => {
    for (const unitMode of ['strict', 'loose', 'preserve'] as const) {
      expect(await render('@d: 10px/2; .x { r: @d + 1px; }', 'parens-division', unitMode)).toBe('.x { r: 6px; }');
    }
    const clash = '@d: 10px/2em; .x { r: @d + 1px; }';
    expect(await render(clash, 'parens-division', 'preserve')).toBe('.x { r: 6px; }');
    expect(await render(clash, 'parens-division', 'loose')).toBe('.x { r: 6px; }');

    /* Reported at the operation's operator, the `+`. */
    await expect(render(clash, 'parens-division', 'strict')).rejects.toMatchObject({ code: 'eval/invalid-unit-arithmetic', line: 1, column: 26 });
  });

  it('never lets a raw TypeError out of an operation', async () => {
    const sources = [
      '@d: 10px/2; .x { r: (@d * 2); }',
      '@d: 10px/2em; .x { r: (@d + 1px); }',
      '@d: 10px/2 3px; .x { r: (@d * 2); }',
      '@c: 1, 2; .x { r: (@c * 2); }',
      varArgs
    ];
    for (const unitMode of ['strict', 'loose', 'preserve'] as const) {
      for (const mathMode of ['parens-division', 'parens'] as const) {
        for (const source of sources) {
          const error = await render(source, mathMode, unitMode).then(() => undefined, (e: unknown) => e);
          expect(error, `${unitMode} ${mathMode} ${source}`).not.toBeInstanceOf(TypeError);
          if (error !== undefined) {
            expect(error, `${unitMode} ${mathMode} ${source}`).toMatchObject({ code: expect.stringMatching(/^eval\//) });
          }
        }
      }
    }
  });

  it('checks the division as any division that computes, in Less and its .jess lowering', async () => {
    await expect(render('@f: 12px/normal; .x { r: (@f * 2); }', 'parens-division')).rejects.toMatchObject({ code: 'eval/invalid-operand' });
    await expect(render('$f: 12px / normal; .x { r: $(($f * 2)); }', 'parens-division', 'preserve', '.jess')).rejects.toMatchObject({ code: 'eval/invalid-operand' });
  });

  it('divides in .scss and .jess as in Less', async () => {
    expect(await render('$b: 18 / 2; .x { h: ($b - 1%); g: $b; }', 'parens-division', 'preserve', '.scss')).toBe('.x { h: 8%; g: 18 / 2; }');
    expect(await render('$d: 10px / 2; .x { r: $($d * 2); s: $d; }', 'parens-division', 'preserve', '.jess')).toBe('.x { r: 10px; s: 10px / 2; }');
  });
});

/*
 * A slash list converts to its quotient only where its use is unambiguous —
 * owner 2026-10-30 (DESIGN-DECISIONS P35): "the only time we can do division
 * is when the use is unambiguous". It is the whole argument of a parameter
 * typed as a number, one operand of math, which a reference always is, or a side
 * of a comparison with a number or for order (V35, owner 2026-12-31). Written
 * out as a value, the math on each side of it computes (owner 2027-01-01).
 */
describe('a slash list is its quotient where its use is unambiguous', () => {
  const guarded = (call: string): string =>
    `.m(@a) when (@a > 4px) { g: yes; } .m(@a) when (default()) { g: no; } ${call}`;

  it('converts for a parameter typed as a number', async () => {
    expect(await render('@d: 10px/2; .x { a: percentage(@d); b: round(@d); c: unit(@d, em); d: min(@d, 4px); e: max(@d, 4px); }', 'parens-division'))
      .toBe('.x { a: 500%; b: 5px; c: 5em; d: 4px; e: 5px; }');
    expect(await render('@f: 12px/1.5; .x { a: percentage(@f); b: round(@f); }', 'parens-division')).toBe('.x { a: 800%; b: 8px; }');
  });

  /*
   * Owner 2026-10-30: "so `percentage(@contains-slash + 1)` is unambiguous ...
   * since it can't “add 1 to one side”". A reference is one operand.
   */
  it('converts a reference as one operand of math', async () => {
    expect(await render('@d: 1/2; @contains-slash: 16/17; .x { a: percentage(@d + 1); b: percentage(@contains-slash + 1); c: @d + 1; }', 'parens-division'))
      .toBe('.x { a: 150%; b: 194.11764706%; c: 1.5; }');
  });

  /*
   * Owner 2027-01-01: "If parens-division is on, then we don't divide, but it
   * implies other math expressions are calculated". Only the
   * division waits for parens: the math on each side of the slash computes. An
   * argument that only takes a number computes the whole: on
   * `percentage(1/2 + 1)`, owner 2026-12-31, "Yeah I'd be happy with 150%".
   */
  it('computes the whole of stored math, with var() in it or not, where a number is wanted', async () => {
    const source = `@v: 12px / var(--a) + 1px; @n: var(--n) / 2 + 1; @m: 12px / 1 + 1; @l: 12px / 1 + 1, 2; .m(@q) { q: @q (@q) @q * 2; }
      .x { a: (@v); b: @v * 2; c: calc(1px + @v); d: @v; e: percentage(@n); f: percentage(var(--n) / 2 + 1); g: ceil(var(--a) * 2 / 3); h: -@m; i: calc(1px + (@m)); j: extract(@l, 1) * 2; .m(12px / 1 + 1); }`;
    expect(await render(source, 'parens-division')).toBe('.x { a: calc(12px / var(--a) + 1px); b: calc((12px / var(--a) + 1px) * 2); c: calc(1px + 12px / var(--a) + 1px); d: 12px / calc(var(--a) + 1px); '
      + 'e: calc((var(--n) / 2 + 1) * 100%); f: calc((var(--n) / 2 + 1) * 100%); g: round(up, var(--a) * 2 / 3, 1); h: -13px; i: calc(1px + 13px); j: 26px; q: 12px / 2 13px 26px; }');
  });

  /* In a CSS math function a slash can only divide, so the math in it is CSS's: `2rem + 4rem / 2` is 4rem, never `6rem / 2`. */
  it('leaves the math in a CSS math function whole', async () => {
    for (const value of [
      'clamp(1rem, 1rem + 10vw / 2, 2rem)', 'clamp(1rem, 2rem + 4rem / 2, 5rem)', 'min(100% - 20px / 2, 400px)', 'min(100vw / 2 - 10px, 400px)',
      'max(1rem + 10vw / 2, 2rem)', 'hypot(3px + 10vw / 2, 4px)', 'round(up, 100vw / 3 + 1px, 5px)', 'mod(100vw / 3 + 1px, 5px)'
    ]) {
      expect(await render(`.x { a: ${value}; }`, 'parens-division')).toBe(`.x { a: ${value}; }`);
    }
    expect(await render('@w: 100vw; @v: var(--gap) / 2 + 1px; .x { a: clamp(1rem, @w / 2 - 10px, 4rem); b: min(@v, 100px); }', 'parens-division'))
      .toBe('.x { a: clamp(1rem, 100vw / 2 - 10px, 4rem); b: min(var(--gap) / 2 + 1px, 100px); }');
  });

  it('gives a mixin argument the same math as a variable, in a function, in calc() and passed on', async () => {
    const used = '{ a: @v; b: (@v); c: @v * 2; d: -@v; e: ceil(@v); f: calc(100% - @v); }';
    const written = '.x { a: 30px / 3px; b: 16px; c: 32px; d: -16px; e: 16px; f: calc(100% - (30px / 2 + 1px)); }';
    for (const source of [
      `.m(@v) ${used} .x { .m(30px / 2 + 1px); }`,
      `.m(@v: 30px / 2 + 1px) ${used} .x { .m(); }`,
      `.m(@v) ${used} .x { .m(@v: 30px / 2 + 1px); }`,
      `@s: 30px / 2 + 1px; .m(@v) ${used} .x { .m(@s); }`,
      `.in(@v) ${used} .m(@v) { .in(@v); } .x { .m(30px / 2 + 1px); }`
    ]) {
      expect(await render(source, 'parens-division')).toBe(written);
    }
    expect(await render('@base: 16px; .font(@size) { a: round(@size, 2); } .col(@v) { b: percentage(@v); } .x { .font(24px / @base * 1rem); .col(3 * 1 / 12); }', 'parens-division'))
      .toBe('.x { a: 1.5rem; b: 25%; }');
    expect(await render('.loop(@i, @v) when (@i > 0) { a-@{i}: @v * 2; .loop(@i - 1, @v); } .x { .loop(2, 12px / 1 + 1); }', 'parens-division'))
      .toBe('.x { a-2: 26px; a-1: 26px; }');
  });

  /* A side that does not compute, or to a unit CSS does not have, leaves the run as written: one side computed beside one that is not would be neither. */
  it('writes the math as written where a side does not compute', async () => {
    for (const unitMode of ['preserve', 'strict'] as const) {
      const result = await new Compiler({ compile: { unitMode } }).renderToResult(
        { source: '@px: 24px; @base: 16px; @r: @px / @base * 1rem; .x { a: @r; b: @r foo; c: foo(@r); d: gap * 2 / 3; e: @px / @base * 1rem; f: (@r); g: round(@r, 2); w: @r; h: ($w); }', filePath: '/w.less', language: 'less' },
        { suppressWarnings: true }
      );
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
      expect(result.css.replace(/\s+/g, ' ').trim()).toBe('.x { a: 24px / 16px * 1rem; b: 24px / 16px * 1rem foo; c: foo(24px / 16px * 1rem); d: gap * 2 / 3; e: 24px / 16px * 1rem; f: 1.5rem; g: 1.5rem; w: 24px / 16px * 1rem; h: 1.5rem; }');
    }
  });

  it('computes a minus right before its operand beside a slash, in every math mode', async () => {
    for (const mathMode of ['parens', 'strict'] as const) {
      expect(await render('@a: 2; .x { a: 1 / -@a + 1; b: -(10px + 2) * 2 / 4; }', mathMode)).toBe('.x { a: 1 / -2 + 1; b: -12px * 2 / 4; }');
    }
    expect(await render('@a: 2; .x { a: 1 / -@a + 1; b: -(10px + 2) * 2 / 4; c: foo + 1/-@a; }', 'parens-division')).toBe('.x { a: 1 / -1; b: -24px / 4; c: foo + 1 / -2; }');
  });

  it('prints a variable that holds such math by its sides, beside another slash too', async () => {
    expect(await render('@v: 12px / 1 + 1; .x { a: @v / 2; b: @v / 2 + 1; c: 1 + 1 / @v; }', 'parens-division'))
      .toBe('.x { a: 12px / 2 / 2; b: 12px / 2 / 3; c: 2 / 12px / 2; }');
  });

  it('warns about the units of a side wherever it prints, once', async () => {
    for (const [source, unitMode, css] of [
      ['.x { a: 2em + 1px / 2; }', 'preserve', 'calc(2em + 1px) / 2'],
      ['.x { a: 2em + 1px / 2 foo; }', 'preserve', 'calc(2em + 1px) / 2 foo'],
      ['@m: 2em + 1px / 2; .x { a: @m, foo; }', 'preserve', 'calc(2em + 1px) / 2, foo'],
      ['.x { a: 16px * 1rem / 2 foo; }', 'loose', '16px / 2 foo']
    ] as const) {
      const result = await new Compiler({ compile: { unitMode } }).renderToResult({ source, filePath: '/w.less', language: 'less' });
      expect(result.css.replace(/\s+/g, ' ').trim()).toBe(`.x { a: ${css}; }`);
      expect(result.warnings).toHaveLength(1);
    }
  });

  it('does not warn about a side that is never printed', async () => {
    for (const [source, unitMode, printed, warnings] of [
      ['@m: 100% - 10px / 2; .x { a: ~"calc(@{m})"; }', 'preserve', 'calc(100% - 10px / 2)', 0],
      ['@m: 100% - 10px / 2; .x { --m: @{m}; }', 'preserve', '100% - 10px / 2', 0],
      ['@m: 2em + 1px / 2; .x { a: "@{m}"; }', 'preserve', '"2em + 1px / 2"', 0],
      ['.x { a: min(2em + 1px / 2em + 1px, 1px); }', 'preserve', 'min(2em + 1px / 2em + 1px, 1px)', 0],
      ['@m: 16px * 1rem / 2; .x { a: "@{m}"; }', 'loose', '"16px * 1rem / 2"', 0],
      ['.x { a: percentage(16px * 1rem / 2); }', 'loose', '800%', 0],
      ['@m: 100% - 10px / 2; .x { a: @m * 2 / 3; }', 'preserve', 'calc((100% - 5px) * 2) / 3', 1]
    ] as const) {
      const result = await new Compiler({ compile: { unitMode } }).renderToResult({ source, filePath: '/w.less', language: 'less' });
      expect(result.css).toContain(`: ${printed};`);
      expect([source, result.warnings.length]).toEqual([source, warnings]);
    }
  });

  it('computes a whole `$( … )` in .jess, where a slash always divides', async () => {
    const result = await new Compiler({}).renderToResult({ source: '.x { a: $(1 / 2 + 1); b: $(12px / 1 + 1px); }', filePath: '/w.jess', language: 'jess' }, { suppressWarnings: true });
    expect(result.errors).toEqual([]);
    expect(result.css.replace(/\s+/g, ' ').trim()).toBe('.x { a: 1.5; b: 13px; }');
  });

  it('leaves the math in the css-values-5 functions whole', async () => {
    expect(await render('@v: 100% / 2 - 10px; .x { a: calc-size(auto, size / 2 + 10px); b: calc-size(auto, @v); c: progress(100vw / 2 - 10px, 0px, 20px); d: -calc-size(auto, size / 2 + 10px); }', 'parens-division'))
      .toBe('.x { a: calc-size(auto, size / 2 + 10px); b: calc-size(auto, 100% / 2 - 10px); c: progress(100vw / 2 - 10px, 0px, 20px); d: -calc-size(auto, size / 2 + 10px); }');
  });

  it('computes the math on each side of a slash it does not divide', async () => {
    expect(await render('@s: 12px; @r: 6px; .x { font: bold @s*1.2/1.5 Arial; border-radius: @r*2/@r; c: @s * 2 / 4 * 3; d: @s*2 - @r/2; e: foo(12px / 1 + 1); f: rgb(0 0 0 / .1 * 2); g: (12px / 1 + 1); }', 'parens-division'))
      .toBe('.x { font: bold 14.4px / 1.5 Arial; border-radius: 12px / 6px; c: 24px / 12; d: 18px / 2; e: foo(12px / 2); f: rgb(0 0 0 / 0.2); g: 13px; }');
    expect(await render('@m: 12px / 1 + 1; .x { a: @m; b: (@m); c: @m * 2; d: calc(@m); e: calc(1px + @m); f: if(1/2 + 1 = 1.5, y, n) if(1/2 + 1 = 3/2, y, n) if(1/2 + 1 = 1/3, y, n) if(2/4 = 1/2, y, n); }', 'parens-division'))
      .toBe('.x { a: 12px / 2; b: 13px; c: 26px; d: calc(13px); e: calc(1px + 13px); f: y y n n; }');
    expect(await render('.x { font-size: 12px / 1 + 1; a: 2px * 3 / 4; }', 'parens')).toBe('.x { font-size: 12px / 1 + 1; a: 2px * 3 / 4; }');
    expect(await render('@w: 4 / 2 + 5em; .x { a: percentage(1/2 + 1); font-size: 12px / 1 + 1; b: round(10px/3 * 2); c: 1/2 * 3; w: @w; }', 'parens-division'))
      .toBe('.x { a: 150%; font-size: 12px / 2; b: 7px; c: 1 / 6; w: 4 / 7em; }');
    expect(await render('.x { a: percentage((1/2) + 1); b: percentage(1/(2 + 1)); c: 12px / (1 + 1); }', 'parens-division'))
      .toBe('.x { a: 150%; b: 33.33333333%; c: 12px / 2; }');
  });

  /*
   * Owner 2026-12-31: "if the comparison would essentially be an error, but
   * mathing it wouldn't be, then those cases we should math" (ledger V35).
   */
  it('divides a slash list compared with a number or for order, stored or written', async () => {
    expect(await render('@d: 1/2; .m() when (@d = 0.5) { g: yes; } .m() when (default()) { g: no; } .x { .m(); }', 'parens-division')).toBe('.x { g: yes; }');
    expect(await render(guarded('@d: 10px/2; .x { .m(@d); } .y { .m(10px/2); }'), 'parens-division')).toBe('.x { g: yes; } .y { g: yes; }');
    expect(await render('@d: 10px/2; .x when (@d > 4px) { g: yes; } .y { g: no; }', 'parens-division')).toBe('.x { g: yes; } .y { g: no; }');
    expect(await render('@d: 10px/2; .x { a: if(@d > 4px, y, n); }', 'parens-division')).toBe('.x { a: y; }');
    expect(await render('$d: 10px / 2; .x { @if $d > 4px { i: yes; } }', 'parens-division', 'preserve', '.scss')).toBe('.x { i: yes; }');
  });

  it('rejects math on a list a mixin argument carries, as on one a variable holds', async () => {
    for (const use of ['b: @x * 2', 'margin: -@x', 'b: (@x / 2)', 'b: if(@x * 2 = 20px, y, n)', 'b: percentage(@x * 2)']) {
      await expect(render(`@p: 10px 20px; .m(@x) { ${use}; } .a { .m(@p); }`, 'parens-division'), use).rejects.toThrow();
    }
  });

  it('keeps the parens of a list in math kept as written, and around a reference to one', async () => {
    expect(await render('@paren: (1, 2); @t: (1 2 10px/2); .a { b: foo(@paren + 1); c: 2*@t; }', 'strict')).toBe('.a { b: foo((1, 2) + 1); c: 2 * (1 2 10px / 2); }');
    expect(await render('@paren: (1, 2); @l: 1 2; @s: 12px/normal; .a { c: ((@l)); d: (@paren); e: ((@s)); f: (@s); }', 'parens-division'))
      .toBe('.a { c: ((1 2)); d: ((1, 2)); e: ((12px / normal)); f: (12px / normal); }');
  });

  it('is a calc() as an operand of math when a side is only known in the browser', async () => {
    const css = '.a { b: calc(-1 * var(--gap) / 2); c: calc(var(--gap) / 2 * 3); d: calc(var(--gap) / 2 + 1px); e: calc(var(--gap) / 2 * 3); f: calc(2 / (var(--gap) / 2)); g: calc(1px - var(--gap) / 2); }';
    const uses = (name: string): string => `b: -${name}; c: ${name} * 3; d: ${name} + 1px; e: (${name}) * 3; f: (2 / ${name}); g: 1px - ${name};`;
    expect(await render(`@half: var(--gap)/2; .a { ${uses('@half')} }`, 'parens-division')).toBe(css);
    expect(await render(`@half: var(--gap)/2; .m(@x) { ${uses('@x')} } .a { .m(@half); }`, 'parens-division')).toBe(css);
  });

  it('drops the parens around a colour a reference holds, as around any one value', async () => {
    for (const mathMode of ['parens-division', 'parens', 'strict', 'always'] as const) {
      expect(await render('@c: rgb(255,0,0); @h: #fff; @y: @c; .m(@x) { e: (@x); } .a { b: (@c); c: 1px solid (@c); d: ((@c)); f: (@h); g: (@y); .m(@c); }', mathMode))
        .toBe('.a { b: rgb(255, 0, 0); c: 1px solid rgb(255, 0, 0); d: rgb(255, 0, 0); f: #fff; g: rgb(255, 0, 0); e: rgb(255, 0, 0); }');
    }
  });

  it('rejects parens around a ruleset or a map, as the value without them', async () => {
    for (const held of ['{ a: b; }', '{ k: 10px/2; }']) {
      for (const use of ['b: (@r)', 'b: 0 (@r)', 'b: ((@r))']) {
        await expect(render(`@r: ${held}; .a { ${use}; }`, 'parens-division'), `${held} ${use}`).rejects.toThrow(/ruleset/i);
      }
    }
  });

  it('converts a slash list a mixin argument carries for a parameter typed as a number', async () => {
    expect(await render('.m(@a) { p: percentage(@a); r: @a; } @d: 10px/2; .x { .m(@d); }', 'parens-division'))
      .toBe('.x { p: 500%; r: 10px / 2; }');
  });

  /*
   * Owner 2026-10-30, on `percentage(16/17)` staying as written: "Since
   * functions can specify types, it seems like we could use type hints to
   * auto-convert here? since obviously percentage() does not accept a slash
   * list?" A slash written in place converts where its parameter takes a
   * number, by the same conversion a stored slash takes.
   */
  it('converts a slash written in place where the parameter takes a number', async () => {
    for (const mathMode of ['parens-division', 'parens', 'strict', 'always'] as const) {
      expect(await render('.x { a: percentage(16/17); b: unit(80/16, rem); c: round(10px/3); d: min(10px/2, 4px); e: max(10px/2, 4px); }', mathMode))
        .toBe('.x { a: 94.11764706%; b: 5rem; c: 3px; d: 4px; e: 5px; }');
    }
    await expect(new Compiler({ compile: { functionMode: 'error' } }).renderString('.x { a: percentage(16/17); b: unit(80/16, rem); }', { extension: '.less' }))
      .resolves.toBe('.x {\n  a: 94.11764706%;\n  b: 5rem;\n}\n');
  });

  it('keeps a slash written in place where nothing expects a number', async () => {
    expect(await render('.x { a: length(16/17); b: extract(16/17, 1); c: calc(10px/2); d: clamp(1px, 10px/2, 9px); e: foo(10px/2); r: 10px/2; }', 'parens-division'))
      .toBe('.x { a: 2; b: 16; c: calc(10px / 2); d: clamp(1px, 10px / 2, 9px); e: foo(10px / 2); r: 10px / 2; }');
    expect(await render('.x { a: percentage(1/0); b: percentage(12px/normal); }', 'parens-division'))
      .toBe('.x { a: percentage(1 / 0); b: percentage(12px / normal); }');
  });

  it('compares a slash written in place as its quotient', async () => {
    expect(await render('.x { c: if(10px/2 = 5px, y, n); d: boolean(10px/2 = 5px); }', 'parens-division')).toBe('.x { c: y; d: true; }');
    expect(await render('.x { c: if((10px/2) = 5px, y, n); }', 'parens-division')).toBe('.x { c: y; }');
    expect(await render('.m() when (10px/2 = 5px) { g: yes; } .m() when (default()) { g: no; } .x { .m(); }', 'parens-division')).toBe('.x { g: yes; }');
    expect(await render('.m() when ((10px/2) = 5px) { g: yes; } .m() when (default()) { g: no; } .x { .m(); }', 'parens-division')).toBe('.x { g: yes; }');
  });

  it('keeps a slash list with no quotient, as any value that is not a number', async () => {
    expect(await render('@z: 1/0; .x { a: percentage(@z); }', 'parens-division')).toBe('.x { a: percentage(1 / 0); }');
    await expect(new Compiler({ compile: { functionMode: 'error' } }).renderString('@z: 1/0; .x { a: percentage(@z); }', { extension: '.less' }))
      .rejects.toMatchObject({ code: 'eval/invalid-function' });
    expect(await render(guarded('@z: 0/0; .x { .m(@z); }'), 'parens-division')).toBe('.x { g: no; }');
    await expect(render('$z: 1 / 0; .x { @if $z > 1 { a: b; } }', 'parens-division', 'preserve', '.scss')).rejects.toMatchObject({ code: 'eval/incomparable-operands' });
    await expect(render('@z: 1/0; .x { a: if(@z > 1, y, n); }', 'parens-division')).rejects.toMatchObject({ code: 'eval/incomparable-operands' });
  });

  it('keeps the list where it is written out or a parameter accepts any value', async () => {
    expect(await render('@d: 10px/2; @f: 12px/1.5; .x { r: @d; font: @f; a: length(@d); b: extract(@d, 1); }', 'parens-division'))
      .toBe('.x { r: 10px / 2; font: 12px / 1.5; a: 2; b: 10px; }');
  });

  it('keeps a slash list that does not divide to a number, as any value that is not a number', async () => {
    expect(await render('@f: 12px/normal; .x { a: percentage(@f); b: if(@f = 12px/normal, y, n); }', 'parens-division'))
      .toBe('.x { a: percentage(12px / normal); b: y; }');
    await expect(render('@f: 12px/normal; .x { a: if(@f > 1px, y, n); }', 'parens-division')).rejects.toMatchObject({ code: 'eval/incomparable-operands' });
    expect(await render(guarded('@f: 12px/normal; .x { .m(@f); }'), 'parens-division')).toBe('.x { g: no; }');
  });

  it('answers unitMode as the same division written in a group does', async () => {
    const pairs = [
      ['@d: 10px/2em; .x { a: percentage(@d); b: round(@d); c: unit(@d, em); }', '.x { a: percentage((10px/2em)); b: round((10px/2em)); c: unit((10px/2em), em); }'],
      ['.x { a: percentage(10px/2em); b: round(10px/2em); c: unit(10px/2em, em); }', '.x { a: percentage((10px/2em)); b: round((10px/2em)); c: unit((10px/2em), em); }']
    ] as const;
    for (const unitMode of ['strict', 'loose', 'preserve'] as const) {
      for (const [stored, written] of pairs) {
        const answer = (source: string): Promise<unknown> => render(source, 'parens-division', unitMode).catch((e: { code?: string }) => e.code);
        expect(await answer(stored), `${unitMode} ${stored}`).toBe(await answer(written));
      }
    }
  });

  it('converts in .scss and .jess as in Less', async () => {
    expect(await render('@use "sass:math"; $d: 10px / 2; $h: 1 / 2; .x { a: percentage($h); b: round($d); c: math.unit($d); d: min($d, 4px); e: math.max($d, 4px); f: math.div($d, 2); r: $d; }', 'parens-division', 'preserve', '.scss'))
      .toBe('.x { a: 50%; b: 5px; c: "px"; d: 4px; e: 5px; f: 2.5px; r: 10px / 2; }');
    expect(await render('@-from "#less" import (percentage, round); $d: 10px / 2; .x { a: $percentage($d); b: $round($d); r: $d; }', 'parens-division', 'preserve', '.jess'))
      .toBe('.x { a: 500%; b: 5px; r: 10px / 2; }');
  });

  it('converts a slash written in place in .scss and .jess as in Less', async () => {
    expect(await render('@use "sass:math"; .x { a: percentage(16 / 17); b: round(10px / 3); c: min(10px / 2, 4px); d: math.unit(80 / 16); e: math.max(10px / 2, 4px); f: length(16 / 17); g: calc(10px / 2); r: 10px / 2; }', 'parens-division', 'preserve', '.scss'))
      .toBe('.x { a: 94.11764706%; b: 3px; c: 4px; d: ""; e: 5px; f: 2; g: calc(10px / 2); r: 10px / 2; }');
    expect(await render('@-from "#less" import (percentage, unit, round, length); .x { a: $percentage(16 / 17); b: $unit(80 / 16, rem); c: $round(10px / 3); d: $length(16 / 17); e: min(10px / 2, 4px); f: calc(10px / 2); r: 10px / 2; }', 'parens-division', 'preserve', '.jess'))
      .toBe('.x { a: 94.11764706%; b: 5rem; c: 3px; d: 2; e: min(10px / 2, 4px); f: calc(10px / 2); r: 10px / 2; }');
  });

  it('gives the same CSS through .jess', async () => {
    const LESS_FUNCTIONS = jessFunctions();
    const sources = [
      '@d: 10px/2; @f: 12px/1.5; .x { a: percentage(@d); b: round(@d); c: unit(@d, em); d: min(@d, 4px); r: @d; font: @f; }',
      guarded('@d: 10px/2; .x { .m(@d); }'),
      '@d: 10px/2; .m(@a) when (@a >= 5px) and (@a <= 5px) and (@a = 5px) { g: yes; } .m(@a) when (default()) { g: no; } .x { .m(@d); }',
      '@d: 1/2; .m() when (@d = 0.5) { g: yes; } .m() when (default()) { g: no; } .x { .m(); }',
      '@d: 1/2; @contains-slash: 16/17; .x { a: percentage(@d + 1); b: percentage(@contains-slash + 1); }',
      '.x { a: percentage(16/17); b: unit(80/16, rem); c: round(10px/3); d: min(10px/2, 4px); e: length(16/17); f: calc(10px/2); r: 10px/2; }'
    ];
    for (const less of sources) {
      const jess = emitJess(parseLess(less), { functions: LESS_FUNCTIONS });
      expect(await render(jess, 'parens-division', 'preserve', '.jess'), jess).toBe(await render(less, 'parens-division'));
    }
  });
});
