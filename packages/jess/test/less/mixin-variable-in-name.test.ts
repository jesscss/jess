/** A variable a mixin call gives its caller (DESIGN-DECISIONS R9) names a rule beside the call, as it does anywhere else. */
import { describe, expect, it } from 'vitest';
import { defineFunction, keyword } from '@jesscss/core';
import lessPlugin from '@jesscss/plugin-less';
import { lessCompatPlugin } from '@jesscss/plugin-less-compat';
import { Compiler } from '../../src/index.js';

const render = async (source: string, collapseNesting = false): Promise<string> =>
  (await new Compiler({ output: { collapseNesting } }).renderString(source, { filePath: '/entry.less', extension: '.less' })).replace(/\s+/g, ' ').trim();

describe('a mixin variable in a selector name', () => {
  it.each([
    ['beside the call', '.m() { @n: q; } .m(); .b-@{n} { c: d }', '.b-q { c: d; }'],
    ['written before the call', '.m() { @n: q; } .p { .b-@{n} { c: d } .m(); }', '.p { .b-q { c: d; } }'],
    ['in a rule', '.m(@x) { @n: @x; } .p { .m(5); .w-@{n} { c: @n } }', '.p { .w-5 { c: 5; } }'],
    ['on the parent', '.m() { @n: q; } .p { .m(); &-@{n} { c: d } }', '.p-q { c: d; }'],
    ['through another variable', '.m() { @n: q; } .m(); @o: @n; .b-@{o} { c: d }', '.b-q { c: d; }'],
    ['called as a mixin after', '.m() { @n: q; } .m(); .b-@{n} { c: d } .x { .b-q(); }', '.b-q { c: d; } .x { c: d; }'],
    ['of two calls', '.m() { @n: q; } .k() { @j: r; } .m(); .k(); .b-@{n}-@{j} { c: d }', '.b-q-r { c: d; }'],
    ['not over one the file declares', '@n: own; .m() { @n: q; } .m(); .b-@{n} { c: d }', '.b-own { c: d; }'],
    ['in a list', '.m() { @n: q; } .m(); .a, .b-@{n} { c: d } .x { .a(); }', '.a, .b-q { c: d; } .x { c: d; }']
  ])('%s', async (_, source, expected) => {
    expect(await render(source)).toBe(expected);
    expect(await render(source, true)).toBe(expected.replace(/^\.p \{ (.*) \}$/, '.p $1'));
  });

  it.each([
    ['the last of two calls names the rule and the mixin', '.m(@v) { @n: @v; } .p { .m(1); .m(2); .b-@{n} { c: @n } .x { .b-2(); } }', '.p { .b-2 { c: 2; } .x { c: 2; } }', '.p .b-2 { c: 2; } .p .x { c: 2; }'],
    ['beside a written rule of the same name', '.m() { @n: q; } .p { .m(); .b-@{n} { c: d } .b-q { e: f } .x { .b-q(); } }', '.p { .b-q { c: d; } .b-q { e: f; } .x { c: d; e: f; } }', '.p .b-q { c: d; e: f; } .p .x { c: d; e: f; }'],
    ['given by a namespaced call', '#u { .m(@v) { @n: @v; } } .p { #u.m(1); .b-@{n} { c: d } }', '.p { .b-1 { c: d; } }', '.p .b-1 { c: d; }'],
    ['given after a namespaced call', '#u { .f() { i: j; } } .m() { @n: q; } .y { #u.f(); } .m(); .b-@{n} { c: d }', '.y { i: j; } .b-q { c: d; }', '.y { i: j; } .b-q { c: d; }'],
    ['beside an extend of another rule', '.m() { @n: q; } .w { .m(); .a, .b-@{n} { c: d } } .z:extend(.k) {} .k { e: f }', '.w { .a, .b-q { c: d; } } .k, .z { e: f; }', '.w :is(.a, .b-q) { c: d; } .k, .z { e: f; }'],
    ['extended by its name', '.m() { @n: q; } .m(); .b-@{n} { c: d } .z:extend(.b-q) {}', '.b-q, .z { c: d; }', '.b-q, .z { c: d; }'],
    ['with an extend of its own', '.m() { @n: q; } .m(); .b-@{n}:extend(.k) { c: d } .k { e: f }', '.b-q { c: d; } .k, .b-q { e: f; }', '.b-q { c: d; } .k, .b-q { e: f; }']
  ])('%s', async (_, source, nested, flat) => {
    expect(await render(source)).toBe(nested);
    expect(await render(source, true)).toBe(flat);
  });

  /* A name is the one the rule is written with, and a mixin body's rules reach its caller under theirs. */
  it.each([
    ['one variable names two rules', '.v(@v) { @n: @v; } .v(sm); .@{n} { w: 1 } .v(lg); .@{n} { w: 2 } .x { .sm(); } .y { .lg(); }', '.sm { w: 1; } .lg { w: 2; } .x { w: 1; } .y { w: 2; }'],
    ['the variable comes from a namespaced call', '#u { .v(@v) { @n: @v; } } #u.v(sm); .b-@{n} { w: 1 } #u.v(lg); .b-@{n} { w: 2 } .x { .b-lg(); }', '.b-sm { w: 1; } .b-lg { w: 2; } .x { w: 2; }'],
    ['a mixin called twice names a rule in its body', '.v(@v) { @n: @v; } .c(@s) { .v(@s); .btn-@{n} { w: @n } } .c(sm); .c(lg); .x { .btn-sm(); } .y { .btn-lg(); }', '.btn-sm { w: sm; } .btn-lg { w: lg; } .x { w: sm; } .y { w: lg; }']
  ])('%s', async (_, source, expected) => {
    expect(await render(source)).toBe(expected);
    expect(await render(source, true)).toBe(expected);
  });

  it('a rule a mixin body writes answers a call before one of its name further out', async () => {
    const source = '.v(@v) { @n: @v; } .b-q() { f: 1 } .w() { .v(q); .b-@{n} { i: 0 } } .x { .w(); .y { .b-q(); } }';
    expect(await render(source)).toBe('.x { .b-q { i: 0; } .y { i: 0; } }');
    expect(await render(source, true)).toBe('.x .b-q { i: 0; } .x .y { i: 0; }');
  });

  it.each([
    ['is read beside a name an async function gives', '@e: zed(); .m() { @n: q; } .@{e} { a: b } .m(); .b-@{n} { c: d }', '.zed { a: b; } .b-q { c: d; }'],
    ['leaves a name an async function gives in a mixin body', '@e: zed(); .in() { @h: 1; w: @h } .m() { .@{e} { c: d } .in(); } .x { .m(); }', '.x { .zed { c: d; } w: 1; }'],
    ['leaves one that reads a mixin variable and an async function', '.v() { @f: zed(); } .in() { @h: 1; w: @h } .m() { .v(); .@{f} { c: d } .in(); } .x { .m(); }', '.x { .zed { c: d; } w: 1; }']
  ])('%s', async (_, source, expected) => {
    const zed = defineFunction('zed', { variadic: true, params: [], body: async () => keyword('zed') });
    const compiler = new Compiler({ compile: { plugins: [lessPlugin(), lessCompatPlugin({ functions: [zed] })] } });
    const css = await compiler.renderString(source, { filePath: '/entry.less', extension: '.less' });
    expect(css.replace(/\s+/g, ' ').trim()).toBe(expected);
  });

  it.each([
    ['', '.m() { a: b; } .m(); .@{e}-@{n} { c: d }'],
    [' in a rule', '.m() { a: b; } .p { .m(); .@{e}-@{n} { c: d } .m(); }']
  ])('is an error beside an async name where nothing gives the other%s', async (_, source) => {
    const zed = defineFunction('zed', { variadic: true, params: [], body: async () => keyword('zed') });
    const compiler = new Compiler({ compile: { plugins: [lessPlugin(), lessCompatPlugin({ functions: [zed] })] } });
    await expect(compiler.renderString(`@e: zed(); ${source}`, { filePath: '/entry.less', extension: '.less' })).rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });

  it('is an error where nothing gives the name', async () => {
    for (const flat of [false, true]) {
      await expect(render('.m() { a: b; } .p { .m(); .b-@{n} { c: d } }', flat)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
    }
  });
});
