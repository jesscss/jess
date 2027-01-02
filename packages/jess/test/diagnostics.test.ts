import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Compiler } from '../src/index.js';
import { outputDiagnostics } from '@jesscss/compiler/diagnostics';
import type { ErrorDiagnostic, WarningDiagnostic } from '@jesscss/core';
import { JessError, toDiagnostic } from '@jesscss/core';
import lessPlugin from '@jesscss/plugin-less';
import { lessCompatPlugin } from '@jesscss/plugin-less-compat';

describe('Diagnostic Output', () => {
  /*
   * A library call never prints what it throws: the caller receives the error
   * and reports it, once. A parse error is both recorded and thrown, and an
   * undefined variable is only thrown; neither is printed by the call.
   */
  it.each([
    ['compile', 'a parse error', '.invalid {\n  color: red;\n  missing brace', 'parse/syntax-error'],
    ['render', 'a parse error', '.invalid {\n  color: red;\n  missing brace', 'parse/syntax-error'],
    ['renderString', 'a parse error', '.invalid {\n  color: red;\n  missing brace', 'parse/syntax-error'],
    ['render', 'an undefined variable', '.a {\n  color: @missing;\n}\n', 'resolve/name-not-found'],
    ['renderString', 'an undefined variable', '.a {\n  color: @missing;\n}\n', 'resolve/name-not-found']
  ] as const)('%s throws %s without printing it', async (method, _name, source, code) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-thrown-'));
    try {
      const file = path.join(directory, 'entry.less');
      fs.writeFileSync(file, source);
      const compiler = new Compiler();
      let thrown: unknown;
      const printed = await captureAsync(async () => {
        try {
          if (method === 'compile') {
            await compiler.compile(file);
          } else if (method === 'render') {
            await compiler.render(file);
          } else {
            await compiler.renderString(source, { filePath: file, extension: '.less' });
          }
        } catch (error) {
          thrown = error;
        }
      });

      expect(thrown).toBeInstanceOf(JessError);
      expect((thrown as JessError).code).toBe(code);
      expect(printed.err).toBe('');
      expect(printed.out).toBe('');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('still prints the warnings a failed render collected', async () => {
    let thrown: unknown;
    const printed = await captureAsync(async () => {
      try {
        await new Compiler().renderString('.b { width: 1px + 3em; }\n.a { color: @missing; }\n', {
          filePath: '/proj/src/styles.less',
          extension: '.less'
        });
      } catch (error) {
        thrown = error;
      }
    });

    expect((thrown as JessError).code).toBe('resolve/name-not-found');
    expect(printed.err).toContain('eval/unexpressible-unit');
    expect(printed.err).not.toContain('resolve/name-not-found');
  });

  it('should format diagnostics correctly', () => {
    const error: ErrorDiagnostic = {
      code: 'parse/unexpected-token',
      phase: 'parse',
      message: 'Test error',
      reason: 'This is a test',
      fix: 'Fix the test',
      filePath: '/test/file.less',
      line: 5,
      column: 10,
      lines: {
        4: 'line before',
        5: 'error line here',
        6: 'line after'
      }
    };

    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

    outputDiagnostics([error], [], { breakOnError: false });

    // Should have written to stderr (errors go to stderr)
    expect(stdoutSpy).not.toHaveBeenCalled();

    stdoutSpy.mockRestore();
  });
});

describe('Eval error source location', () => {
  function evalCompiler() {
    return new Compiler({
      output: { collapseNesting: true },
      compile: {
        plugins: [lessPlugin(), lessCompatPlugin()],
        functionMode: 'error',
        unitMode: 'strict'
      }
    });
  }

  it('points an undefined-mixin-call error at the call site, not 1:1', async () => {
    const source = [
      '.a {',
      '  color: red;',
      '}',
      '.missing-mixin();'
    ].join('\n');

    const result = await evalCompiler().renderToResult(
      { source, filePath: '/proj/detached.less' },
      { suppressWarnings: true }
    );

    expect(result.errors).toHaveLength(1);
    const err = result.errors[0]!;
    expect(err.phase).toBe('resolve');
    expect(err.line).toBe(4);
    expect(err.column).toBe(1);
    expect(err.lines?.[4]).toContain('.missing-mixin');
  });

  it('points an undefined-variable error at the reference, not 1:1', async () => {
    const source = [
      '.a {',
      '  width: @nope;',
      '}'
    ].join('\n');

    const result = await evalCompiler().renderToResult(
      { source, filePath: '/proj/undef.less' },
      { suppressWarnings: true }
    );

    expect(result.errors).toHaveLength(1);
    const err = result.errors[0]!;

    // `@nope` sits at line 2, column 10.
    expect(err.line).toBe(2);
    expect(err.column).toBe(10);
    expect(err.lines?.[2]).toContain('@nope');
  });

  it('points a failed .jess member read or namespaced call at the reference, not 1:1', async () => {
    for (const [value, column] of [['$ns.fn(1)', 6], ['$ns.b', 6], ['$($ns.fn(1) + 1)', 8]] as const) {
      const result = await new Compiler().renderToResult(
        { source: `.a {\n  w: ${value};\n}`, filePath: '/proj/member.jess' },
        { suppressWarnings: true }
      );
      expect(result.errors, value).toHaveLength(1);
      const err = result.errors[0]!;
      expect(err.phase, value).toBe('resolve');
      expect([err.line, err.column], value).toEqual([2, column]);
    }

    /* A statement-position `$fn();` reads its name's span off the parsed token. */
    const call = await new Compiler().renderToResult(
      { source: '.a {\n  $fn();\n}', filePath: '/proj/call.jess' },
      { suppressWarnings: true }
    );
    expect(call.errors.map(err => [err.phase, err.line, err.column])).toEqual([['resolve', 2, 3]]);
  });

  it('keeps an undefined-variable diagnostic precise through the public file route', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-ast-diagnostic-'));
    const filePath = path.join(dir, 'undef.less');
    fs.writeFileSync(filePath, '.a {\n  width: @nope;\n}\n');
    try {
      const result = await evalCompiler().safeRender(filePath, { suppressWarnings: true });
      expect(result.errors).toHaveLength(1);
      const err = result.errors[0]!;
      expect(err.phase).toBe('resolve');
      expect(err.filePath).toBe(filePath);
      expect(err.line).toBe(2);
      expect(err.column).toBe(10);
      expect(err.lines?.[2]).toContain('@nope');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('points an undefined property accessor at the property reference', async () => {
    const source = [
      '.a {',
      '  width: $missing-width;',
      '}'
    ].join('\n');

    const result = await evalCompiler().renderToResult(
      { source, filePath: '/proj/undef-property.less', extension: '.less' },
      { suppressWarnings: true }
    );

    expect(result.errors).toHaveLength(1);
    const err = result.errors[0]!;
    expect(err.phase).toBe('resolve');
    expect(err.code).toBe('resolve/name-not-found');
    expect(err.line).toBe(2);
    expect(err.column).toBe(10);
    expect(err.reason).toContain('$missing-width');
    expect(err.lines?.[2]).toContain('$missing-width');
  });

  /*
   * An import statement and a `url()` carry their source span, so a missing or
   * cyclic import and a skipped URL option point at the statement or the
   * `url()`, in every dialect that writes one.
   */
  it('points import and url() diagnostics at the statement, not 1:1', async () => {
    /* Render `main.<ext>` (plus any further files) and report each diagnostic's code and place. */
    const located = async (ext: string, source: string, more: Array<[string, string]> = [], options = {}) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-import-diagnostic-'));
      for (const [name, text] of [[`main.${ext}`, source] as [string, string], ...more]) {
        fs.writeFileSync(path.join(dir, name), text);
      }
      try {
        const result = await new Compiler(options).renderToResult(path.join(dir, `main.${ext}`), { quiet: true });
        return [...result.errors, ...result.warnings]
          .map(d => `${d.code} ${path.basename(d.filePath ?? '')}:${d.line}:${d.column}`);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    };
    const missing = 'import/not-found main';
    expect(await located('less', '.a { b: 1; }\n\n@import "missing.less";\n')).toEqual([`${missing}.less:3:1`]);
    expect(await located('less', '.a { b: 1; }\n\n  @import url("missing.less");\n')).toEqual([`${missing}.less:3:3`]);
    expect(await located('less', '.a { b: 1; }\n\n@import "missing.less" screen;\n')).toEqual([`${missing}.less:3:1`]);
    expect(await located('less', '.a { b: 1; }\n\n@use "./missing.js";\n')).toEqual([`${missing}.less:3:1`]);
    expect(await located('less', '.a { b: 1; }\n@import (multiple) "c1.less";\n', [['c1.less', '.c1 { a: 1; }\n\n@import (multiple) "main.less";\n']]))
      .toEqual(['import/cycle main.less:2:1']);
    expect(await located('less', '.a { b: 1; }\n\n.x { a: url(~"e.png"); }\n', [], { language: { less: { urlArgs: 'v=1' } } }))
      .toEqual(['eval/url-option-skipped main.less:3:9']);
    expect(await located('scss', '.a { b: 1; }\n\n@import "missing";\n')).toEqual([`${missing}.scss:3:1`]);
    expect(await located('scss', '\n\n@use "missing";\n')).toEqual([`${missing}.scss:3:1`]);
    expect(await located('scss', '\n\n@forward "missing";\n')).toEqual([`${missing}.scss:3:1`]);
    expect(await located('jess', '.a { b: 1; }\n\n@-import "missing.jess";\n')).toEqual([`${missing}.jess:3:1`]);
    expect(await located('jess', '\n\n@-compose "missing.jess";\n')).toEqual([`${missing}.jess:3:1`]);
  });

  it('points a missing namespace member at the accessor chain', async () => {
    const source = [
      '#namespace {',
      '  @existing: value;',
      '}',
      '.a {',
      '  width: #namespace[@missing];',
      '}'
    ].join('\n');

    const result = await evalCompiler().renderToResult(
      { source, filePath: '/proj/undef-namespace-member.less', extension: '.less' },
      { suppressWarnings: true }
    );

    expect(result.errors).toHaveLength(1);
    const err = result.errors[0]!;
    expect(err.phase).toBe('resolve');
    expect(err.code).toBe('resolve/name-not-found');
    expect(err.line).toBe(5);
    expect(err.column).toBe(10);
    expect(err.reason).toContain('@missing');
    expect(err.lines?.[5]).toContain('#namespace[@missing]');
  });
});

/*
 * Less `banner` and `globalVars` are written ahead of the entry file before it
 * is parsed. A diagnostic still reports the line and column in the file as the
 * author wrote it, and frames that file's lines (DESIGN-DECISIONS O16,
 * orchestrator judgment under owner delegation 2026-10-06).
 */
describe('Diagnostic positions under injected source', () => {
  const injected = (extra: Record<string, unknown> = {}) => new Compiler({
    compile: { plugins: [lessPlugin()] },
    language: { less: { banner: '/* one */\n/* two */', globalVars: { a: '1px', b: 'red' }, ...extra } }
  });

  it('reports a parse error, an eval error and a warning in the authored file', async () => {
    const parse = await injected().renderToResult({ source: '.a {\n  b: 1;\n}\n!broken', filePath: '/proj/p.less' }, {});
    expect(parse.errors.map(e => [e.phase, e.line, e.column])).toEqual([['parse', 4, 1]]);
    expect(parse.errors[0]!.lines?.[4]).toBe('!broken');
    expect(parse.errors[0]!.lines?.[3]).toBe('}');

    const evaluated = await injected().renderToResult({ source: '.a {\n  width: @nope;\n}', filePath: '/proj/e.less' }, { suppressWarnings: true });
    expect(evaluated.errors.map(e => [e.line, e.column])).toEqual([[2, 10]]);
    expect(evaluated.errors[0]!.lines).toEqual({ 1: '.a {', 2: '  width: @nope;', 3: '}' });

    const warned = await injected().renderToResult({ source: '.a { w: @a; }\n.b { width: 1px + 3em; }', filePath: '/proj/w.less' }, {});
    const warning = warned.warnings.find(w => w.code === 'eval/unexpressible-unit')!;
    expect([warning.line, warning.column]).toEqual([2, 17]);
  });

  /*
   * Text the compiler added around the file has no line in it: a diagnostic
   * there is counted in the text as prepared and says where it is, never at a
   * line before 1 or past the file's end (DESIGN-DECISIONS O16).
   */
  it('reports a diagnostic in injected text where it is, and says so', async () => {
    const less = (options: Record<string, unknown>) => new Compiler({
      compile: { plugins: [lessPlugin()] },
      language: { less: options }
    });
    const ahead = await less({ globalVars: { a: '@nope', b: 'red' } })
      .renderToResult({ source: '.x { c: @a; }', filePath: '/proj/g.less' }, { suppressWarnings: true });
    expect(ahead.errors.map(e => [e.code, e.line, e.column])).toEqual([['resolve/name-not-found', 1, 5]]);
    expect(ahead.errors[0]!.lines).toEqual({ 1: '@a: @nope;', 2: '@b: red;' });
    expect(ahead.errors[0]!.note).toContain('globalVars');

    /*
     * A stray `)` stops the parse inside the injected text. An unclosed `(` or
     * `[` there is placed by the unclosed-delimiter scan at the next `{`, in the
     * file as written, and so carries no note: a known gap of that scan.
     */
    const parse = await less({ globalVars: { a: ')' } })
      .renderToResult({ source: '.x { c: @a; }', filePath: '/proj/p.less' }, { suppressWarnings: true });
    expect(parse.errors.map(e => e.line >= 1)).toEqual([true]);
    expect(parse.errors[0]!.note).toContain('globalVars');

    const after = await less({ modifyVars: { a: '@nope' } })
      .renderToResult({ source: '.x { c: @a; }\n.y { d: 1; }', filePath: '/proj/m.less' }, { suppressWarnings: true });
    expect(after.errors.map(e => [e.code, e.line, e.column])).toEqual([['resolve/name-not-found', 3, 5]]);
    expect(after.errors[0]!.lines?.[3]).toBe('@a: @nope;');
    expect(after.errors[0]!.note).toContain('modifyVars');

    const authored = await less({ globalVars: { a: '1px' } })
      .renderToResult({ source: '.x { c: @nope; }', filePath: '/proj/a.less' }, { suppressWarnings: true });
    expect(authored.errors.map(e => [e.line, e.column, e.note])).toEqual([[1, 9, undefined]]);
  });

  /*
   * The authored file ends where it ends, final newline included: the empty
   * line after that newline is part of the file and of its frame, whatever the
   * host added around it (DESIGN-DECISIONS O16).
   */
  it.each([
    ['ends in a newline', '.a {\n  b: 1;\n}\n.c { d: @nope; }\n', [4, 9, { 3: '}', 4: '.c { d: @nope; }', 5: '' }]],
    ['has no final newline', '.a {\n  b: 1;\n}\n.c { d: @nope; }', [4, 9, { 3: '}', 4: '.c { d: @nope; }' }]],
    ['has its error above the last line', '.c { d: @nope; }\n.e { f: 1; }\n', [1, 9, { 1: '.c { d: @nope; }', 2: '.e { f: 1; }' }]]
  ] as const)('frames a file that %s the same with or without injected text', async (_name, source, expected) => {
    const frame = async (options: Record<string, unknown>) => {
      const result = await new Compiler({ language: { less: options } })
        .renderToResult({ source, filePath: '/proj/t.less' }, { suppressWarnings: true });
      return result.errors.map(e => [e.line, e.column, e.lines]);
    };
    const plain = await frame({});
    expect(plain).toEqual([expected]);
    expect(await frame({ globalVars: { g: '1px' } })).toEqual(plain);
    expect(await frame({ modifyVars: { m: '2px' } })).toEqual(plain);
    expect(await frame({ banner: '/* b */', globalVars: { g: '1px' }, modifyVars: { m: '2px' } })).toEqual(plain);
  });

  /*
   * A block left open runs to the end of the input, past any text appended
   * after the file. The error belongs to the text that opened the block: the
   * file's own unclosed `{` is reported at the file's end, as without injected
   * text; an unclosed `{` in injected text is reported there, with the note
   * (DESIGN-DECISIONS O16).
   */
  it.each([
    ['ends in a newline', '.a {\n  c: red;\n', [3, 1, false, { 2: '  c: red;', 3: '' }]],
    ['has no final newline', '.a {\n  c: red;', [2, 10, false, { 1: '.a {', 2: '  c: red;' }]]
  ] as const)('reports a brace the file leaves open, in a file that %s, where it is without injected text', async (_name, source, expected) => {
    const missing = async (options: Record<string, unknown>) => {
      const result = await new Compiler({ language: { less: options } })
        .renderToResult({ source, filePath: '/proj/b.less' }, { suppressWarnings: true });
      return result.errors.map(e => [e.message, e.line, e.column, e.note !== undefined, e.lines]);
    };
    const plain = await missing({});
    expect(plain).toEqual([['Missing closing brace.', ...expected]]);
    expect(await missing({ modifyVars: { x: '1px' } })).toEqual(plain);
    expect(await missing({ globalVars: { x: '1px' } })).toEqual(plain);
    expect(await missing({ banner: '/* b */' })).toEqual(plain);
    expect(await missing({ banner: '/* b */', globalVars: { x: '1px' }, modifyVars: { y: '2px' } })).toEqual(plain);

    // A `//` in an unquoted `url(…)` is part of the URL, not a comment.
    for (const url of ['url(https://cdn.example.com/x.png)', 'url(//cdn/x.png)']) {
      expect(await missing({ modifyVars: { bg: url } })).toEqual(plain);
      expect(await missing({ globalVars: { bg: url } })).toEqual(plain);
    }
  });

  // A `{` in an unquoted `url(…)` is part of the URL: it opens no block.
  it('reports a brace left open after a URL that holds one, at the end of the file', async () => {
    const result = await new Compiler().renderToResult({ source: '.a { b: url(x{y.png); }\n.c {', filePath: '/proj/u.less' }, { suppressWarnings: true });
    expect(result.errors.map(e => [e.message, e.line, e.column])).toEqual([['Missing closing brace.', 2, 5]]);
  });

  it.each([
    ['globalVars', { globalVars: { q: 'red; } .evil { x: y' } }, [1, 18, { 1: '@q: red; } .evil { x: y;', 2: '.a { c: @q; }' }]],
    ['globalVars ahead of modifyVars', { globalVars: { q: 'red; } .evil { x: y' }, modifyVars: { r: '1' } }, [1, 18, { 1: '@q: red; } .evil { x: y;', 2: '.a { c: @q; }' }]],
    ['modifyVars', { modifyVars: { q: 'red; .evil { x: y' } }, [2, 16, { 1: '.a { c: @q; }', 2: '@q: red; .evil { x: y;' }]]
  ] as const)('reports a brace a %s value leaves open in the injected text, and says so', async (_name, options, [line, column, lines]) => {
    const result = await new Compiler({ language: { less: options } })
      .renderToResult({ source: '.a { c: @q; }', filePath: '/proj/v.less' }, { suppressWarnings: true });
    expect(result.errors.map(e => [e.message, e.line, e.column, e.lines])).toEqual([['Missing closing brace.', line, column, lines]]);
    expect(result.errors[0]!.note).toContain('not in the file as written');
  });
});

describe('Public parser diagnostic provenance', () => {
  const cases = [
    { dialect: 'Less', extension: '.less', source: '.ok { color: red; }\n!broken' },
    { dialect: 'SCSS', extension: '.scss', source: '.ok { color: red; }\n!broken' },
    { dialect: 'Jess', extension: '.jess', source: '.ok { color: red; }\n!broken' }
  ] as const;

  for (const testCase of cases) {
    it(`${testCase.dialect} retains source provenance through the public compiler route`, async () => {
      const filePath = `/proj/invalid${testCase.extension}`;
      const result = await new Compiler().renderToResult(
        { source: testCase.source, filePath, extension: testCase.extension },
        { suppressWarnings: true, breakOnError: false }
      );

      expect(result.errors).toHaveLength(1);
      const diagnostic = result.errors[0]!;
      expect(diagnostic).toMatchObject({
        code: 'parse/syntax-error',
        phase: 'parse',
        filePath,
        line: 2,
        column: 1,
        file: { source: testCase.source }
      });
      expect(diagnostic.lines?.[2]).toBe('!broken');
    });
  }

  it('renders the dynamic charset policy with path, source excerpt, and caret', async () => {
    const source = '@Eight: 8;\n@charset "UTF-@{Eight}";';
    const filePath = '/proj/charset.less';
    const captured = await captureAsync(() => new Compiler().renderToResult(
      { source, filePath, extension: '.less' },
      { breakOnError: false, colors: true }
    ));

    expect(captured.value.errors).toHaveLength(1);
    expect(captured.value.errors[0]).toMatchObject({
      code: 'parse/dynamic-charset',
      filePath,
      line: 2,
      column: 1
    });
    expect(captured.err).toContain('charset.less');
    expect(captured.err).toContain('@charset "UTF-@{Eight}";');
    expectLinecraftFrame(captured.err, {
      code: 'parse/dynamic-charset',
      phase: 'parse',
      filePath,
      line: 2,
      column: 1,
      sourceLine: '@charset "UTF-@{Eight}";'
    });
  });

  it('uses the imported file as the parse diagnostic source', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-import-parse-diagnostic-'));
    const entry = path.join(dir, 'entry.less');
    const imported = path.join(dir, 'broken.less');
    fs.writeFileSync(entry, '@import "./broken.less";\n');
    fs.writeFileSync(imported, '.ok { color: red; }\n!broken');
    try {
      const result = await new Compiler().safeRender(entry, { suppressWarnings: true });
      expect(result.errors).toHaveLength(1);
      const diagnostic = result.errors[0]!;
      expect(diagnostic).toMatchObject({
        code: 'parse/syntax-error',
        filePath: imported,
        line: 2,
        column: 1,
        file: { source: '.ok { color: red; }\n!broken' }
      });
      expect(diagnostic.lines?.[2]).toBe('!broken');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** Captures everything written to stdout + stderr while `fn` runs. */
function capture(fn: () => void): { out: string; err: string } {
  const out: string[] = [];
  const err: string[] = [];
  const outSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    out.push(String(chunk));
    return true;
  });
  const errSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
    err.push(String(chunk));
    return true;
  });
  try {
    fn();
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
  return { out: out.join(''), err: err.join('') };
}

async function captureAsync<T>(fn: () => Promise<T>): Promise<{ value: T; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const outSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    out.push(String(chunk));
    return true;
  });
  const errSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
    err.push(String(chunk));
    return true;
  });
  try {
    return { value: await fn(), out: out.join(''), err: err.join('') };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
}

const ESC = String.fromCharCode(0x1B);
const OSC8 = `${ESC}]8;;`;
const ANSI_SGR = new RegExp(`${ESC}\\[[0-9;]*m`);
const OSC8_SEQUENCE = new RegExp(`${ESC}\\]8;;.*?${ESC}\\\\`, 'g');
const ANSI_SGR_SEQUENCE = new RegExp(`${ESC}\\[[0-9;]*m`, 'g');
const LIVE_TERMINAL_CONTROLS = [
  `${ESC}[?1049h`,
  `${ESC}[?1049l`,
  `${ESC}[?25h`,
  `${ESC}[?25l`,
  `${ESC}[K`,
  `${ESC}[0K`,
  `${ESC}[1K`,
  `${ESC}[2K`
] as const;
const CURSOR_MOTION_CONTROL = new RegExp(`${ESC}\\[[0-9]*(?:A|B|G)`);

function expectNoLiveTerminalControls(output: string): void {
  for (const control of LIVE_TERMINAL_CONTROLS) {
    expect(output).not.toContain(control);
  }
  expect(output).not.toMatch(CURSOR_MOTION_CONTROL);
}

function diagnosticText(output: string): string {
  return output
    .replace(OSC8_SEQUENCE, '')
    .replace(ANSI_SGR_SEQUENCE, '');
}

function expectLinecraftFrame(
  output: string,
  opts: { code: string; phase: string; filePath: string; line: number; column: number; sourceLine: string }
): void {
  expect(output).toMatch(ANSI_SGR);
  expectNoLiveTerminalControls(output);
  const plain = diagnosticText(output);
  expect(plain).toContain(`${opts.code} [${opts.phase}]`);
  expect(plain).toContain(`${opts.filePath}:${opts.line}:${opts.column}`);
  expect(plain).toContain(opts.sourceLine);
  expect(plain).toMatch(/╭─\[/u);
  expect(plain).toMatch(/╰─/u);
  expect(plain).toMatch(/[╿┖]/u);
}

function warn(
  code: string,
  message: string,
  opts: { filePath?: string; line?: number; column?: number; sourceLine?: string } = {}
): WarningDiagnostic {
  const line = opts.line ?? 3;
  const filePath = 'filePath' in opts ? opts.filePath : '/proj/src/styles.less';
  const lines = opts.sourceLine !== undefined && filePath
    ? { [line - 1]: 'before', [line]: opts.sourceLine, [line + 1]: 'after' }
    : undefined;
  return {
    code,
    phase: 'eval',
    message,
    reason: 'r',
    fix: 'f',
    filePath,
    line: filePath ? line : 0,
    column: opts.column ?? 2,
    lines
  };
}

function err(
  code: string,
  message: string,
  opts: { filePath?: string; line?: number; sourceLine?: string } = {}
): ErrorDiagnostic {
  const line = opts.line ?? 4;
  const filePath = opts.filePath ?? '/proj/src/styles.less';
  return {
    code,
    phase: 'parse',
    message,
    reason: 'r',
    fix: 'f',
    filePath,
    line,
    column: 3,
    lines: {
      [line - 1]: 'above',
      [line]: opts.sourceLine ?? 'ERR_SOURCE_LINE',
      [line + 1]: 'below'
    }
  };
}

describe('Diagnostic display tiers', () => {
  it('defaults: a warning renders as a single line with an OSC-8 link, no frame', () => {
    const { out, err: stderr } = capture(() =>
      outputDiagnostics([], [warn('eval/deprecated', 'used foo', { sourceLine: 'WARN_SRC' })], {
        breakOnError: false,
        colors: true
      })
    );
    expect(stderr).toContain(OSC8);
    expect(stderr).toContain('eval/deprecated');
    expect(stderr).toContain('used foo');
    expect(stderr).not.toContain('WARN_SRC'); // no code frame
    expect(stderr.trimEnd().split('\n')).toHaveLength(1);
    expect(out).toBe(''); // stdout stays free for CSS
  });

  it('defaults: an error renders as a code frame', () => {
    const { err: stderr } = capture(() =>
      outputDiagnostics([err('parse/syntax-error', 'boom', { sourceLine: 'ERR_SRC' })], [], {
        breakOnError: false,
        colors: true
      })
    );
    expect(stderr.match(/parse\/syntax-error/g)).toHaveLength(1);
    expectLinecraftFrame(stderr, {
      code: 'parse/syntax-error',
      phase: 'parse',
      filePath: '/proj/src/styles.less',
      line: 4,
      column: 3,
      sourceLine: 'ERR_SRC'
    });
  });

  it('a caller formats the parser diagnostic renderString throws as one frame', async () => {
    let thrown: unknown;
    const printed = await captureAsync(async () => {
      try {
        await new Compiler().renderString('@charset "@{encoding}";', {
          filePath: '/proj/src/styles.less',
          extension: '.less'
        });
      } catch (error) {
        thrown = error;
      }
    });

    expect(thrown).toBeInstanceOf(JessError);
    expect(printed.err).toBe('');
    const { err: stderr } = capture(() =>
      outputDiagnostics([toDiagnostic(thrown as JessError)], [], { colors: true })
    );
    expect(stderr.match(/parse\/dynamic-charset/g)).toHaveLength(1);
    expect(stderr).toContain('Interpolation is not valid in @charset.');
    expect(stderr).not.toContain('LessDynamicCharsetError:');
    expect(stderr).not.toContain('JessError:');
    expectLinecraftFrame(stderr, {
      code: 'parse/dynamic-charset',
      phase: 'parse',
      filePath: '/proj/src/styles.less',
      line: 1,
      column: 1,
      sourceLine: '@charset "@{encoding}";'
    });
  });

  it('colors: false keeps the frame but strips ANSI styles and terminal links', () => {
    const { err: stderr } = capture(() =>
      outputDiagnostics([err('parse/syntax-error', 'boom', { sourceLine: 'PLAIN_SRC' })], [], {
        breakOnError: false,
        colors: false
      })
    );
    expect(stderr).not.toMatch(ANSI_SGR);
    expect(stderr).not.toContain(OSC8);
    expectNoLiveTerminalControls(stderr);
    expect(stderr).toContain('parse/syntax-error [parse]');
    expect(stderr).toContain('/proj/src/styles.less:4:3');
    expect(stderr).toContain('PLAIN_SRC');
    expect(stderr).toMatch(/╭─\[/u);
    expect(stderr).toMatch(/╰─/u);
  });

  /*
   * Without a `colors` option, color and hyperlinks follow the stream the
   * diagnostics are written to: on for a terminal, off for a pipe or file, and
   * off while NO_COLOR is set.
   */
  it.each([
    [false, undefined, false],
    [true, undefined, true],
    [true, '1', false]
  ])('colors default: stderr a terminal %s, NO_COLOR %s -> colored %s', (isTTY, noColor, colored) => {
    const descriptor = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY');
    Object.defineProperty(process.stderr, 'isTTY', { value: isTTY, configurable: true });
    vi.stubEnv('NO_COLOR', noColor);
    try {
      const { err: stderr } = capture(() =>
        outputDiagnostics([err('parse/syntax-error', 'boom', { sourceLine: 'TTY_SRC' })], [], { breakOnError: false })
      );
      expect(stderr).toContain('TTY_SRC');
      expect(ANSI_SGR.test(stderr) || stderr.includes(OSC8)).toBe(colored);
    } finally {
      vi.unstubAllEnvs();
      if (descriptor === undefined) {
        Reflect.deleteProperty(process.stderr, 'isTTY');
      } else {
        Object.defineProperty(process.stderr, 'isTTY', descriptor);
      }
    }
  });

  it('warnings: \'summary\' collapses to one line per code with count + files', () => {
    const warnings = [
      warn('extend/not-found', 'a missing', { filePath: '/proj/a.less' }),
      warn('extend/not-found', 'b missing', { filePath: '/proj/b.less' })
    ];
    const { err: stderr } = capture(() =>
      outputDiagnostics([], warnings, { breakOnError: false, warnings: 'summary' })
    );
    expect(stderr.trimEnd().split('\n')).toHaveLength(1);
    expect(stderr).toContain('extend/not-found');
    expect(stderr).toContain('2×');
    expect(stderr).toContain('a.less');
    expect(stderr).toContain('b.less');
    expect(stderr).not.toContain(OSC8);
  });

  it('warnings: { display: \'frame\' } frames warnings', () => {
    const { err: stderr } = capture(() =>
      outputDiagnostics([], [warn('eval/deprecated', 'x', { sourceLine: 'W_FRAME_SRC' })], {
        breakOnError: false,
        warnings: { display: 'frame' },
        colors: true
      })
    );
    expectLinecraftFrame(stderr, {
      code: 'eval/deprecated',
      phase: 'eval',
      filePath: '/proj/src/styles.less',
      line: 3,
      column: 2,
      sourceLine: 'W_FRAME_SRC'
    });
  });

  it('errors: \'line\' compacts errors to one line with a link', () => {
    const { err: stderr } = capture(() =>
      outputDiagnostics([err('parse/syntax-error', 'boom', { sourceLine: 'ERR_SRC' })], [], {
        breakOnError: false,
        errors: 'line',
        colors: true
      })
    );
    expect(stderr).toContain(OSC8);
    expect(stderr).not.toContain('ERR_SRC');
    expect(stderr.trimEnd().split('\n')).toHaveLength(1);
  });

  it.each(['frame', 'line'] as const)('%s says why and how to fix it, for an error and a warning, with and without colors', async (display) => {
    const { errors: [error] } = await new Compiler().renderToResult(
      { source: '.a { b: @nope; }', filePath: '/proj/src/styles.less' },
      { quiet: true }
    );
    for (const colors of [true, false]) {
      for (const [errors, warnings] of [[[error!], []], [[], [error!]]] as const) {
        const { err: stderr } = capture(() =>
          outputDiagnostics([...errors], [...warnings], { errors: display, warnings: { display }, colors })
        );
        const plain = diagnosticText(stderr).replace(/[\s│]+/gu, ' ');
        expect(plain).toContain('Name not found');
        expect(plain).toContain('"@nope" is undefined in this scope.');
        expect(plain).toContain('Fix: Define "@nope" or import a file that provides it.');
        expect(ANSI_SGR.test(stderr) || stderr.includes(OSC8)).toBe(colors);
      }
    }
  });

  it.each(['frame', 'line'] as const)('%s does not repeat a reason or a fix the message already says', (display) => {
    const repeated = { ...err('parse/syntax-error', 'Close the block with }'), reason: 'Close the block with }.', fix: '' };
    const { err: stderr } = capture(() => outputDiagnostics([repeated], [], { errors: display, colors: false }));
    expect(stderr.match(/Close the block/g)).toHaveLength(1);
    expect(stderr).not.toContain('Fix:');
  });

  it('category override promotes a chosen code to frame even as a warning', () => {
    const { err: stderr } = capture(() =>
      outputDiagnostics(
        [],
        [warn('selector/comma-list-interpolation', 'list in selector', { sourceLine: 'OVERRIDE_SRC' })],
        { breakOnError: false }
      )
    );

    // Default warning tier is line, but this code is pinned to frame.
    expect(stderr).toContain('OVERRIDE_SRC');
  });

  it('first-vs-repeat: first frame-tier site frames, later sites drop to line', () => {
    const warnings = [
      warn('eval/deprecated', 'first', { line: 3, sourceLine: 'FIRST_SRC' }),
      warn('eval/deprecated', 'second', { line: 9, sourceLine: 'SECOND_SRC' })
    ];
    const { err: stderr } = capture(() =>
      outputDiagnostics([], warnings, { breakOnError: false, warnings: { display: 'frame' }, colors: true })
    );
    expect(stderr).toContain('FIRST_SRC'); // first site framed
    expect(stderr).not.toContain('SECOND_SRC'); // second site demoted to line
    expect(stderr).toContain(OSC8); // ...which carries a link
  });

  it('no-location diagnostic renders a one-liner with no link and no frame', () => {
    const noLoc: WarningDiagnostic = {
      code: 'extend/not-found',
      phase: 'extend',
      message: '199 warnings suppressed',
      reason: '',
      fix: '',
      line: 0,
      column: 0
    };
    const { err: stderr } = capture(() =>
      outputDiagnostics([], [noLoc], { breakOnError: false })
    );
    expect(stderr).toContain('extend/not-found');
    expect(stderr).toContain('199 warnings suppressed');
    expect(stderr).not.toContain(OSC8);
    expect(stderr.trimEnd().split('\n')).toHaveLength(1);
  });

  it('verbose promotes: a default-line warning becomes a frame', () => {
    const { err: stderr } = capture(() =>
      outputDiagnostics([], [warn('eval/deprecated', 'x', { sourceLine: 'VERBOSE_SRC' })], {
        breakOnError: false,
        verbose: true
      })
    );
    expect(stderr).toContain('VERBOSE_SRC');
  });

  it('back-compat: suppressWarnings silences warning output', () => {
    const { out, err: stderr } = capture(() =>
      outputDiagnostics([], [warn('eval/deprecated', 'x')], {
        breakOnError: false,
        suppressWarnings: true
      })
    );
    expect(stderr).toBe('');
    expect(out).toBe('');
  });

  it('gives each warning its line of source with `verbose`, in an imported file too', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-verbose-'));
    try {
      fs.writeFileSync(path.join(dir, 'b.less'), '.b {\n  --y: @zz;\n}\n');
      fs.writeFileSync(path.join(dir, 'a.less'), '@import "b";\n');
      const { warnings } = await new Compiler().renderToResult(path.join(dir, 'a.less'), { verbose: true, suppressWarnings: true });
      expect(warnings[0]).toMatchObject({ line: 2, lines: { 2: '  --y: @zz;' } });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
