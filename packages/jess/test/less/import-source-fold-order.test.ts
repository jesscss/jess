import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Compiler } from '../../src/index.js';
import lessPlugin from '@jesscss/plugin-less';
import { lessCompatPlugin } from '@jesscss/plugin-less-compat';

/**
 * `@import` is a SOURCE FOLD: the imported statements belong at the import's
 * lexical position, so a local fact after the `@import` overrides the imported
 * one and a local fact before it does not. Every expectation here is
 * `lessc 4.9.1` output for the same input.
 */
const lib = [
  '@v: L;',
  '.m() { a: L; }',
  '#ns() { same: L; onlyLib: L; }',
  ''
].join('\n');

const consumers = [
  '.x { a: @v; }',
  '.y { .m(); }',
  '.r { same: #ns[same]; lib: #ns[onlyLib]; app: #ns[onlyApp]; }',
  ''
].join('\n');

const local = [
  '@v: A;',
  '.m() { a: A; }',
  '#ns() { same: A; onlyApp: A; }'
].join('\n');

/* Same three facts as plain rulesets: a ruleset is a namespace AND a zero-arg
 * mixin, and both reach lookup through a different publication path. */
const ruleLib = '#ns { same: L; onlyLib: L; }\n.rs { a: L; }\n';
const ruleLocal = '#ns { same: A; onlyApp: A; }\n.rs { a: A; }\n';
const ruleConsumers = [
  '.r { same: #ns[same]; lib: #ns[onlyLib]; app: #ns[onlyApp]; }',
  '.q { .rs(); }',
  ''
].join('\n');

async function render(
  entry: string,
  libSource = lib,
  extra?: ReadonlyMap<string, string>
): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'jess-import-fold-order-'));
  writeFileSync(join(dir, 'lib.less'), libSource);
  for (const [name, source] of extra ?? []) {
    writeFileSync(join(dir, name), source);
  }
  writeFileSync(join(dir, 'entry.less'), entry);
  return await new Compiler({ compile: { plugins: [lessPlugin()] } })
    .render(join(dir, 'entry.less'));
}

describe('@import folds imported facts in at the import\'s lexical position', () => {
  it('lets a local declaration after the import win', async () => {
    const css = await render(`@import "lib";\n${local}\n${consumers}`);

    expect(css).toBe([
      '.x {',
      '  a: A;',
      '}',
      '.y {',
      '  a: L;',
      '  a: A;',
      '}',
      '.r {',
      '  same: A;',
      '  lib: L;',
      '  app: A;',
      '}',
      ''
    ].join('\n'));
  });

  it('lets the imported declaration after a local one win (control: already passing)', async () => {
    const css = await render(`${local}\n@import "lib";\n${consumers}`);

    expect(css).toBe([
      '.x {',
      '  a: L;',
      '}',
      '.y {',
      '  a: A;',
      '  a: L;',
      '}',
      '.r {',
      '  same: L;',
      '  lib: L;',
      '  app: A;',
      '}',
      ''
    ].join('\n'));
  });

  it('places an imported plain ruleset at the import, as namespace and as mixin', async () => {
    const css = await render(`@import "lib";\n${ruleLocal}${ruleConsumers}`, ruleLib);

    expect(css).toBe([
      '#ns {',
      '  same: L;',
      '  onlyLib: L;',
      '}',
      '.rs {',
      '  a: L;',
      '}',
      '#ns {',
      '  same: A;',
      '  onlyApp: A;',
      '}',
      '.rs {',
      '  a: A;',
      '}',
      '.r {',
      '  same: A;',
      '  lib: L;',
      '  app: A;',
      '}',
      '.q {',
      '  a: L;',
      '  a: A;',
      '}',
      ''
    ].join('\n'));
  });

  it('folds a nested import in at its own position inside the imported document', async () => {
    const css = await render(
      '@import "lib";\n.x { a: @v; }\n.y { .m(); }\n',
      '@v: A1;\n.m() { a: A1; }\n@import "deep";\n@v: A2;\n.m() { a: A2; }\n',
      new Map([['deep.less', '@v: B;\n.m() { a: B; }\n']])
    );

    expect(css).toBe([
      '.x {',
      '  a: A2;',
      '}',
      '.y {',
      '  a: A1;',
      '  a: B;',
      '  a: A2;',
      '}',
      ''
    ].join('\n'));
  });

  /*
   * A frame whose body holds a lowered `if()` reads a declaration stack rebuilt
   * around the selected branch (jess#245). A read on either side of an `if()`
   * that declares nothing sees the same import fold.
   */
  it('resolves one binding across a frame that contains an if()', async () => {
    const consumersAroundIf = '.x { a: @v; }\nif((true), { .b { a: @v; } });\n.c { a: @v; }\n';
    const expected = (v: string): string => `.x {\n  a: ${v};\n}\n.b {\n  a: ${v};\n}\n.c {\n  a: ${v};\n}\n`;

    await expect(render(`@v: A;\n@import "lib";\n${consumersAroundIf}`, '@v: L;\n')).resolves.toBe(expected('L'));
    await expect(render(`@import "lib";\n@v: A;\n${consumersAroundIf}`, '@v: L;\n')).resolves.toBe(expected('A'));
    await expect(render(`.r {\n@v: A;\n@import "lib";\n${consumersAroundIf}}\n`, '@v: L;\n')).resolves.toBe(
      '.r {\n  .x {\n    a: L;\n  }\n  .b {\n    a: L;\n  }\n  .c {\n    a: L;\n  }\n}\n'
    );
  });

  it('files a declaration from a selected if() branch at the if()', async () => {
    await expect(render('@import "lib";\nif((true), { @v: B; });\n.x { a: @v; }\n', '@v: L;\n'))
      .resolves.toBe('.x {\n  a: B;\n}\n');
    await expect(render('if((true), { @v: B; });\n@import "lib";\n.x { a: @v; }\n', '@v: L;\n'))
      .resolves.toBe('.x {\n  a: L;\n}\n');
  });

  /*
   * A selected if() branch's declarations are inline declarations at the if()
   * (ledger N15): Less @name scoping is order-independent and last-wins in the
   * frame, so a read written BEFORE the if() sees the branch too. lessc rejects
   * the construct, so there is no reference behaviour.
   */
  it('lets a read before the if() see the selected branch, as an inline declaration', async () => {
    const around = '.x { a: @v; }\nif((true), { @v: B; });\n.y { a: @v; }\n';
    await expect(render(`@v: A;\n${around}`, '')).resolves.toBe('.x {\n  a: B;\n}\n.y {\n  a: B;\n}\n');
    await expect(render(`@v: A;\n${around}@v: C;\n`, '')).resolves.toBe('.x {\n  a: C;\n}\n.y {\n  a: C;\n}\n');
    await expect(render('@v: A;\n.x { a: @v; }\nif((false), { @v: B; }, { @v: E; });\n', ''))
      .resolves.toBe('.x {\n  a: E;\n}\n');
    await expect(render(`.r {\n@v: A;\n${around}}\n`, '')).resolves.toBe(
      '.r {\n  .x {\n    a: B;\n  }\n  .y {\n    a: B;\n  }\n}\n'
    );
  });

  it('selects an if() whose condition reads a binding declared after it', async () => {
    await expect(render('.x { a: @v; }\nif((iscolor(@c)), { @v: B; });\n@c: red;\n@v: A;\n', ''))
      .resolves.toBe('.x {\n  a: A;\n}\n');
    await expect(render('@v: A;\n.x { a: @v; }\nif((iscolor(@c)), { @v: B; });\n@c: red;\n', ''))
      .resolves.toBe('.x {\n  a: B;\n}\n');
  });

  it('keeps a nested import that follows the if() visible to later reads', async () => {
    await expect(render('.r {\n.x { a: @w; }\nif((true), { @w: B; });\n@import "lib";\n.c { a: @v; }\n}\n', '@v: L;\n'))
      .resolves.toBe('.r {\n  .x {\n    a: B;\n  }\n  .c {\n    a: L;\n  }\n}\n');
  });

  it('files a nested import published after the if() was decided at the import, ahead of the if()', async () => {
    await expect(render('.r {\n.x { a: @w; }\n@import "lib";\nif((true), { @w: B; });\n.c { a: @w; }\n}\n', '@w: L;\n'))
      .resolves.toBe('.r {\n  .x {\n    a: B;\n  }\n  .c {\n    a: B;\n  }\n}\n');
  });

  /*
   * Each if() is decided once per activation (ruling J2): the arm whose
   * declarations are visible is the arm that runs. A condition sees the arms
   * of the if()s before it, never its own or a later one, so the common
   * override pattern — a condition reading the name its arm redeclares —
   * selects its arm, and every other read of that name sees the arm.
   */
  it('runs the arm whose declarations a read before the if() saw', async () => {
    await expect(render('@c: red;\nif((iscolor(@c)), { @c: 1px; .y { c: d; } });\n.x { v: @c; }\n', ''))
      .resolves.toBe('.y {\n  c: d;\n}\n.x {\n  v: 1px;\n}\n');
    await expect(render('@c: red;\n.w { v: @c; }\nif((iscolor(@c)), { @c: 1px; .y { c: d; } }, { .z { c: d; } });\n.x { v: @c; }\n', ''))
      .resolves.toBe('.w {\n  v: 1px;\n}\n.y {\n  c: d;\n}\n.x {\n  v: 1px;\n}\n');
  });

  it('gives every read of a name one value across two if()s', async () => {
    await expect(render('@c: red;\n.w { v: @d; }\nif((iscolor(@c)), { @d: A; }, { @d: B; });\nif((true), { @c: 1px; });\n.x { v: @d; }\n', ''))
      .resolves.toBe('.w {\n  v: A;\n}\n.x {\n  v: A;\n}\n');
  });

  it('lets a read see an if() that follows another if() execution reached first', async () => {
    await expect(render('@v: A;\nif((true), { .a { b: c; } });\n.x { v: @v; }\nif((true), { @v: B; });\n.y { v: @v; }\n', ''))
      .resolves.toBe('.a {\n  b: c;\n}\n.x {\n  v: B;\n}\n.y {\n  v: B;\n}\n');
  });

  /*
   * A variable a mixin call leaks into the frame exists only once the call has
   * run, so a condition that reads one is decided when execution reaches the
   * if(), and a read before the if() does not see its arm.
   */
  it('decides an if() whose condition reads a leaked variable when execution reaches it', async () => {
    await expect(render('@w: A;\n.x { a: @w; }\n.m() { @c: red; }\n.m();\nif((iscolor(@c)), { .arm { k: v; } @w: B; });\n', ''))
      .resolves.toBe('.x {\n  a: A;\n}\n.arm {\n  k: v;\n}\n');
  });

  it('evaluates each if() condition once', async () => {
    let calls = 0;
    const plugin = {
      install(api: { tree: { Keyword: new (value: string) => unknown }; functions: { functionRegistry: { add(name: string, fn: () => unknown): void } } }) {
        api.functions.functionRegistry.add('tick', () => {
          calls++;
          return new api.tree.Keyword('true');
        });
      }
    };
    const compiler = new Compiler({ compile: { plugins: [lessPlugin(), lessCompatPlugin({ plugins: [plugin] })] } });
    await expect(compiler.renderString('@v: A;\n.x { a: @v; }\nif((tick()), { @v: B; .arm { k: v; } });\n.y { a: @v; }\n', { language: 'less' }))
      .resolves.toBe('.x {\n  a: B;\n}\n.arm {\n  k: v;\n}\n.y {\n  a: B;\n}\n');
    expect(calls).toBe(1);
  });

  it('keeps a later-imported plain ruleset ahead of the local one (control: already passing)', async () => {
    const css = await render(`${ruleLocal}@import "lib";\n${ruleConsumers}`, ruleLib);

    expect(css).toBe([
      '#ns {',
      '  same: A;',
      '  onlyApp: A;',
      '}',
      '.rs {',
      '  a: A;',
      '}',
      '#ns {',
      '  same: L;',
      '  onlyLib: L;',
      '}',
      '.rs {',
      '  a: L;',
      '}',
      '.r {',
      '  same: L;',
      '  lib: L;',
      '  app: A;',
      '}',
      '.q {',
      '  a: A;',
      '  a: L;',
      '}',
      ''
    ].join('\n'));
  });
});

/*
 * An imported document's lookup facts are published once per render
 * (DESIGN-DECISIONS N10). Import planning and the render publish them into
 * separate root indexes; were the two to share one, an imported ruleset would
 * become two candidates and a call to it would expand twice. The importing
 * document defines a mixin of its own so its root has a mixin index at all.
 */
describe('@import publishes an imported ruleset once', () => {
  it('a plainly imported ruleset called as a mixin expands once', async () => {
    const css = await render('.m() {}\n@import "lib";\n.y { .r(); }\n', '.r { c: R; }\n');

    expect(css).toBe('.r {\n  c: R;\n}\n.y {\n  c: R;\n}\n');
  });

  it('a (reference)-imported ruleset called as a mixin expands once', async () => {
    const css = await render('.m() {}\n@import (reference) "lib";\n.y { .r(); }\n', '.r { c: R; }\n');

    expect(css).toBe('.y {\n  c: R;\n}\n');
  });
});

describe('a file that imports another and overrides its variable', () => {
  const files = new Map([
    ['base.less', '@c: white;\n'],
    ['dark.less', '@import "base";\n@c: black;\n'],
    ['button.less', '@import "base";\n.b { c: @c; }\n']
  ]);

  it.each([
    ['the override', '@import "dark";\n.b { c: @c; }'],
    ['the override, when a later file imports the base again', '@import "dark";\n@import "button";'],
    ['the override, when an earlier file imported the base', '@import "button";\n@import "dark";']
  ])('gives %s', async (_what, entry) => {
    expect(await render(entry, lib, files)).toBe('.b {\n  c: black;\n}\n');
  });
});
