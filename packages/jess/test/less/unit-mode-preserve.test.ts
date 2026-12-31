import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/index.js';
import lessPlugin from '@jesscss/plugin-less';
import { logger } from '@jesscss/core';

/*
 * V18 — `unitMode: 'preserve'` (the Less default) is `strict` WITHOUT the error.
 * Everything strict rejects warns `eval/unexpressible-unit` at the boundary
 * (§4.7: no rung of the ladder is silent). A non-convertible `+`/`-` renders as
 * the authored `calc(…)`; a unit CSS does not have (`px * px`), which would make
 * a browser drop the `calc()`, renders as its number. Everything strict computes,
 * preserve computes identically.
 *
 * The additive case is the one that used to be BOTH wrong and silent: it
 * folded to the Less 4.x guess (`1px + 3em` → `4px`) as a plain Dimension the
 * boundary had no reason to warn about.
 */
type UnitMode = 'loose' | 'preserve' | 'strict';

const render = (source: string, unitMode?: UnitMode) =>
  new Compiler({
    compile: { plugins: [lessPlugin()], ...(unitMode ? { unitMode } : {}) }
  }).renderToResult({ source, language: 'less', extension: '.less' }, {});

const value = (css: string) => /width:\s*([^;]+);/.exec(css)?.[1];
const codes = (r: Awaited<ReturnType<typeof render>>) => r.warnings.map(w => w.code);

describe('unitMode preserve = strict without the error (V18)', () => {
  it('a non-convertible + / - preserves as calc() AND warns, under the default', async () => {
    for (const [expr, spelled] of [
      ['1px + 3em', 'calc(1px + 3em)'],
      ['100% - 10px', 'calc(100% - 10px)']
    ]) {
      const r = await render(`.a { width: ${expr}; }`);
      expect(r.errors, expr).toHaveLength(0);
      expect(value(r.css), expr).toBe(spelled);
      expect(codes(r), `${expr} must warn`).toContain('eval/unexpressible-unit');
    }
  });

  it('a unit CSS does not have is written as its number, and the warning says how to fix it', async () => {
    for (const [expr, written, units, fix] of [
      ['(10px / 14) * 8px', '5.714285714px', 'px * px', 'Remove one unit: `(10px / 14) * 8`.'],
      ['(1em / 2px)', '0.5em', 'em / px', 'Remove the second unit: `1em / 2`.'],
      ['(1 / 2px)', '0.5px', '1 / px', 'Remove the second unit: `1 / 2`.'],
      ['2px * 3s', '6px', 'px * s', 'Remove one unit: `2px * 3`.'],
      ['2 * (10px * 8px)', '160px', 'px * px', 'Remove one unit: `10px * 8`.'],
      ['1px * 2px * 3px', '6px', 'px * px * px', 'Remove all but one unit.'],
      ['(10px / 5em) * 3px', '6px', 'px * px / em', 'Remove all but one unit.'],
      ['1px * 2px + 1px', '3px', 'px * px', 'Remove one unit: `1px * 2`.'],
      ['((1px * 2px + 1px) / 1px)', '3px', 'px * px', 'Remove one unit: `1px * 2`.'],
      ['1cm + 10mm * 1mm', '20mm', 'mm * mm', 'Remove one unit: `10mm * 1`.'],
      ['1px * 2px + 1em', 'calc(2px + 1em)', 'px * px', 'Remove one unit: `1px * 2`.'],
      ['1px * 2px + var(--x)', 'calc(2px + var(--x))', 'px * px', 'Remove one unit: `1px * 2`.']
    ] as const) {
      const r = await render(`.a { width: ${expr}; }`);
      expect(value(r.css), expr).toBe(written);
      expect(r.warnings, expr).toHaveLength(1);
      expect(r.warnings[0], expr).toMatchObject({
        code: 'eval/unexpressible-unit',
        message: `\`${units}\` isn't a valid CSS unit`,
        reason: `With \`unitMode: 'preserve'\` (current), this was output as \`${written}\`.`,
        fix
      });
    }
  });

  it('warns once where a function or a calc() writes such a value, at the operation that made it', async () => {
    for (const [expr, written] of [
      ['max(@a, 1vw)', 'max(8px, 1vw)'],
      ['translate(@a, 0)', 'translate(8px, 0)'],
      ['round(@a)', '8px'],
      ['calc(@a)', 'calc(8px)'],
      ['calc(@a + 1vw)', 'calc(8px + 1vw)']
    ] as const) {
      const r = await render(`@a: 2px * 4px;\n.a { width: ${expr}; }`);
      expect(value(r.css), expr).toBe(written);
      expect(r.warnings.map(w => [w.code, w.line, w.fix]), expr).toEqual([['eval/unexpressible-unit', 1, 'Remove one unit: `2px * 4`.']]);
    }
  });

  it('warns where a mixin body writes an argument, not where it computes with it', async () => {
    for (const [body, written] of [
      ['@area', '16px'],
      ['@arguments', '16px'],
      ['1px @area', '1px 16px'],
      ['foo(@area)', 'foo(16px)'],
      ['@area * 2', '32px']
    ] as const) {
      const r = await render(`.m(@area) { width: ${body}; }\n.a { .m(4px * 4px); }`);
      expect(value(r.css), body).toBe(written);
      expect(r.warnings.map(w => [w.code, w.line, w.fix]), body).toEqual([['eval/unexpressible-unit', 2, 'Remove one unit: `4px * 4`.']]);
    }
  });

  it('is silent where the number is only read, or its units cancel later', async () => {
    const sheets = [
      ['.a when (2px * 3px > 0) { width: 1px; }', '1px'],
      ['@a: 2px * 3px; .a when (isnumber(@a)) { width: unit(@a, px); }', '6px'],
      ['.m(@area) { width: (@area / 2px); } .a { .m(4px * 4px); }', '8px']
    ] as const;
    for (const [source, written] of sheets) {
      const r = await render(source);
      expect(value(r.css), source).toBe(written);
      expect(codes(r), source).toEqual([]);
    }
    for (const [expr, written] of [
      ['extract(2px * 3px 1px, 2)', '1px'],
      ['get-unit(2px * 3px)', 'px'],
      ['if((2px * 3px > 5), 1px, 2px)', '1px'],
      ['unit(2px * 3px)', '6'],
      ['unit(2px * 3px, px)', '6px'],
      ['calc((1px * 2px))', 'calc((1px * 2px))']
    ] as const) {
      const r = await render(`.a { width: ${expr}; }`);
      expect(value(r.css), expr).toBe(written);
      expect(codes(r), expr).toEqual([]);
    }
  });

  it('the warning names the unitMode in effect', async () => {
    const r = await render('.a { width: 1px * 2px; }', 'loose');
    expect(r.warnings[0]?.reason).toBe('With `unitMode: \'loose\'` (current), this was output as `2px`.');
  });

  it('what strict computes, preserve computes identically and silently', async () => {
    for (const [expr, spelled] of [
      ['(8cats * 9dogs / 4cats)', '18dogs'],
      ['(10px / 5em) * 3em', '6px'],
      ['1cm + 0mm', '1cm']
    ]) {
      const p = await render(`.a { width: ${expr}; }`);
      const s = await render(`.a { width: ${expr}; }`, 'strict');
      expect(value(p.css), expr).toBe(spelled);
      expect(value(s.css), expr).toBe(spelled);
      expect(codes(p), `${expr} is expressible; nothing to warn about`).toHaveLength(0);
    }
  });

  it('loose keeps the Less 4.x fold, selected only by an explicit unitMode', async () => {
    const r = await render('.a { width: 1px + 3em; }', 'loose');
    expect(value(r.css)).toBe('4px');
  });

  it('deprecated strictUnits: false means preserve, and warns', async () => {
    const warned: string[] = [];
    const prev = logger.warn;
    logger.warn = (...args: unknown[]) => {
      warned.push(args.map(String).join(' '));
    };
    try {
      const r = await new Compiler({
        compile: { plugins: [lessPlugin({ strictUnits: false })] }
      }).renderToResult({ source: '.a { width: 1px + 3em; }', language: 'less', extension: '.less' }, {});
      expect(value(r.css)).toBe('calc(1px + 3em)');
    } finally {
      logger.warn = prev;
    }
    expect(warned.join('\n')).toMatch(/strictUnits is deprecated.*unitMode: 'preserve'/);
  });
});
