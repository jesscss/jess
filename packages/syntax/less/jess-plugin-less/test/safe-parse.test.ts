import { describe, expect, it } from "vitest";
import lessPlugin, { LessPluginResolver, prepareLessRootSource } from '../src/index.js';
/*
 * Line-aware parsing is an entry choice, not a plugin option: the plugin's
 * `safeParse` loads the offsets-only Less table. This is the same `safeParse`
 * bound to the line-aware table.
 */
import { safeParse as safeParseWithLines } from '@jesscss/less-parser/positions';

describe("@jesscss/plugin-less", () => {
  it("returns a source-backed parser diagnostic for invalid Less", () => {
    const source = ".entry { color: red; }\n!broken";
    const result = lessPlugin().safeParse!("entry.less", source);

    expect(result.document).toBeUndefined();
    expect(result.errors).toMatchObject([
      {
        code: "parse/syntax-error",
        phase: "parse",
        message: "Unexpected Less input after a complete stylesheet.",
        reason: expect.stringContaining("complete Less stylesheet"),
        fix: expect.stringContaining("valid Less syntax"),
        filePath: "entry.less",
        line: 2,
        column: 1,
        file: { source },
      },
    ]);
    expect(result.errors[0]?.lines?.[2]).toBe("!broken");
  });

  it("does not describe leading invalid input as trailing stylesheet text", () => {
    const source = "!broken";
    const result = lessPlugin().safeParse!("entry.less", source);

    expect(result.document).toBeUndefined();
    expect(result.errors).toMatchObject([
      {
        code: "parse/syntax-error",
        phase: "parse",
        message: "Unexpected Less syntax.",
        reason: expect.stringContaining("start of a Less rule"),
        fix: expect.stringContaining("valid Less syntax"),
        filePath: "entry.less",
        line: 1,
        column: 1,
        file: { source },
      },
    ]);
    expect(result.errors[0]?.message).not.toContain("complete stylesheet");
  });

  it('reports parser line facts when safeParse comes from the line-aware entry', () => {
    const source = '.entry {}\n@media';
    const result = safeParseWithLines('entry.less', source);

    expect(result.document).toBeUndefined();
    expect(result.errors).toMatchObject([
      {
        phase: 'parse',
        filePath: 'entry.less',
        line: 2,
        column: 7,
        file: { source }
      }
    ]);
  });

  it("reports the dynamic-charset policy at the authored statement", () => {
    const source = '@Eight: 8;\n@charset "UTF-@{Eight}";';
    const result = lessPlugin().safeParse!("entry.less", source);

    expect(result.document).toBeUndefined();
    expect(result.errors).toMatchObject([
      {
        code: "parse/dynamic-charset",
        phase: "parse",
        message: "Interpolation is not valid in @charset.",
        fix: 'Use a static declaration such as @charset "UTF-8";',
        filePath: "entry.less",
        line: 2,
        column: 1,
        file: { source },
      },
    ]);
    expect(result.errors[0]?.lines?.[2]).toBe('@charset "UTF-@{Eight}";');
  });

  it("reports inline backtick JavaScript as recognized unsupported Less syntax", () => {
    const source = ".entry { value: `1 + 1`; }";
    const result = lessPlugin().safeParse!("entry.less", source);

    expect(result.document).toBeUndefined();
    expect(result.errors).toMatchObject([
      {
        code: "parse/unsupported-inline-javascript",
        phase: "parse",
        message:
          'Inline JavaScript was removed in Less v5. Move it to a module loaded with @use.',
        reason: 'Backtick JavaScript expressions cannot be enabled or evaluated.',
        fix:
          'Move it to a module loaded with @use.',
        filePath: "entry.less",
        line: 1,
        column: source.indexOf("`") + 1,
        file: { source },
      },
    ]);
    expect(result.errors[0]?.lines?.[1]).toBe(source);
  });

  it("reports removed bare variable interpolation with the @{name} fix", () => {
    const source = "@media @q { .card { color: red; } }";
    const result = lessPlugin().safeParse!("entry.less", source);

    expect(result.document).toBeUndefined();
    expect(result.errors).toMatchObject([
      {
        code: "parse/unsupported-bare-variable-interpolation",
        phase: "parse",
        message: "Bare @variable interpolation is not valid here.",
        reason:
          "Bare @variable references are values; syntax and prelude interpolation must use @{variable}.",
        fix: "Use @{q} instead of @q.",
        filePath: "entry.less",
        line: 1,
        column: source.indexOf("@q") + 1,
        file: { source },
      },
    ]);
    expect(result.errors[0]?.lines?.[1]).toBe(source);
  });

  it('reports unsupported legacy Less variable names', () => {
    for (const { source, name } of [
      { source: '.entry { color: @1; }', name: '@1' },
      { source: '@-: red;', name: '@-' }
    ]) {
      const result = lessPlugin().safeParse!('entry.less', source);

      expect(result.document).toBeUndefined();
      expect(result.errors).toMatchObject([
        {
          code: 'parse/unsupported-variable-name',
          phase: 'parse',
          message: 'This Less variable name is not supported.',
          reason: 'Less variable names must not be numeric-leading or dash-only.',
          fix: expect.stringContaining('descriptive variable name'),
          filePath: 'entry.less',
          line: 1,
          column: source.indexOf(name) + 1,
          file: { source }
        }
      ]);
      expect(result.errors[0]?.lines?.[1]).toBe(source);
    }
  });

  it('reports unsupported legacy Less mixin names', () => {
    const source = '.-() { color: red; }';
    const result = lessPlugin().safeParse!('entry.less', source);

    expect(result.document).toBeUndefined();
    expect(result.errors).toMatchObject([
      {
        code: 'parse/unsupported-mixin-name',
        phase: 'parse',
        message: 'This Less mixin name is not supported.',
        reason: 'Dash-only Less mixin names are not supported.',
        fix: expect.stringContaining('.mixin()'),
        filePath: 'entry.less',
        line: 1,
        column: 1,
        file: { source }
      }
    ]);
    expect(result.errors[0]?.lines?.[1]).toBe(source);
  });

  it("continues to accept a static CSS @charset statement", () => {
    const result = lessPlugin().safeParse!("entry.less", '@charset "UTF-8";');

    expect(result.errors).toEqual([]);
    expect(result.document).toMatchObject({
      type: "Stylesheet",
      rules: [{ type: 'AtRuleStatement', name: '@charset' }]
    });
  });

  it('reuses Less plugin instances by effective Less options', () => {
    const resolver = new LessPluginResolver();

    const first = resolver.getOrCreate({ mathMode: 'always' });
    const second = resolver.getOrCreate({ mathMode: 'always' });
    const third = resolver.getOrCreate({ mathMode: 'parens' });

    expect(first).toBe(second);
    expect(first).not.toBe(third);
    resolver.dispose();
  });

  it('normalizes configured Less plugins with resolved language options', () => {
    const resolver = new LessPluginResolver();

    const configured = lessPlugin({ mathMode: 'always' });
    const normalized = resolver.normalizeConfiguredPlugin(configured, {
      optionsFor: () => ({ mathMode: 'parens' })
    });

    expect(normalized).not.toBe(configured);
    expect(normalized.name).toBe('less');
    expect(normalized.safeParse?.('entry.less', '.entry {}').dialectDefaults).toMatchObject({
      mathMode: 'parens'
    });
    resolver.dispose();
  });

  it('shares immutable dialect defaults across parse results', () => {
    const plugin = lessPlugin({ mathMode: 'parens' });
    const first = plugin.safeParse!('first.less', '.first {}');

    expect(Object.keys(plugin)).not.toContain('dialectDefaults');
    expect(Object.isFrozen(first.dialectDefaults)).toBe(true);
    expect(Reflect.set(first.dialectDefaults!, 'mathMode', 'always')).toBe(false);
    expect(plugin.safeParse!('second.less', '.second {}').dialectDefaults).toMatchObject({
      mathMode: 'parens'
    });
  });

  it('adds URL query arguments to an import target as to a `url()`', () => {
    const plugin = lessPlugin({ rootpath: 'folder (1)/', urlArgs: 'v=1' });

    expect(plugin.transformUrl?.({
      value: 'css/background.css',
      quoted: true,
      kind: 'import'
    })).toBe('folder (1)/css/background.css?v=1');
    expect(plugin.transformUrl?.({
      value: 'css/background.css',
      quoted: true,
      kind: 'url'
    })).toBe('folder (1)/css/background.css?v=1');
    expect(plugin.transformUrl?.({
      value: 'css/background.css',
      quoted: true
    })).toBe('folder (1)/css/background.css?v=1');
  });

  it('adds no URL query arguments to a reference into the same document', () => {
    const plugin = lessPlugin({ urlArgs: 'v=1' });
    for (const quoted of [true, false]) {
      expect(plugin.transformUrl?.({ value: '#clip', quoted, kind: 'url' })).toBe('#clip');
      expect(plugin.transformUrl?.({ value: 'a.svg#clip', quoted, kind: 'url' })).toBe('a.svg?v=1#clip');
    }
    expect(plugin.escapedUrlSkips?.({ value: '#clip', quoted: false, kind: 'url' })).toBeUndefined();
  });

  it.each([
    ['https://cdn.example/x/', '../up.png', 'https://cdn.example/up.png'],
    ['https://cdn.example/x/', '../../../up.png', 'https://cdn.example/up.png'],
    ['//cdn.example/x/', '../../up.png', '//cdn.example/up.png'],
    ['/x/', '../up.png', '/up.png'],
    ['/x/', '../../up.png', '/up.png'],
    ['x/', '../../up.png', '../up.png'],
    ['', 'https://cdn.example/x/../../up.png', 'https://cdn.example/up.png'],
    ['', 'https://cdn.example', 'https://cdn.example'],
    ['', 'a/../b.png?from=http://x', 'b.png?from=http://x'],
    ['', 'a.png?x=/../y', 'a.png?x=/../y'],
    ['x/', '../a.svg#/../y', './a.svg#/../y']
  ])('resolves dot segments of rootpath %j and %j within the origin', (rootpath, value, expected) => {
    expect(lessPlugin({ rootpath }).transformUrl?.({ value, quoted: false, kind: 'url' })).toBe(expected);
  });

  it('prepares only Less root source with Less variable override options', () => {
    expect(prepareLessRootSource('.a { color: @tone; }', {
      language: 'less',
      activeOptions: {
        banner: '/* banner */',
        globalVars: { tone: 'red' },
        modifyVars: { tone: 'blue' }
      }
    })).toEqual({
      source: '/* banner */\n@tone: red;\n.a { color: @tone; }\n@tone: blue;',
      sourceOffset: '/* banner */\n@tone: red;\n'.length
    });

    expect(prepareLessRootSource('.a { color: $tone; }', {
      language: 'scss',
      activeOptions: { banner: '/* banner */' }
    })).toEqual({ source: '.a { color: $tone; }', sourceOffset: 0 });
  });
});
