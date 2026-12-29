import { describe, expect, it } from 'vitest';
import { makeLessRegistry } from '@jesscss/fns';
import { buildEvaluator } from '../../../../core/src/ast/evaluator.js';
import {
  bodySpanOf,
  sourceSpanOf,
  triviaMapOf,
  valueBoundaryTriviaOf,
  valueLayoutOf
} from '../../../../core/src/ast/provenance.js';
import { serialize } from '../../../../core/src/ast/serialize.js';
import { forgivenSelectorItemsOf } from '@jesscss/core/ast';
import {
  LessAmbiguousNotError,
  LessBareVariableInterpolationError,
  LessImportPostludeError,
  LessParseError,
  LessSourceImportSyntaxError,
  LessUnsupportedVariableNameError,
  parse,
  safeParse
} from '@jesscss/less-parser';
import { parseLessCst, parseLessDoc } from '@jesscss/less-parser/cst';

/*
 * Relative source imports, not the `/positions` package subpaths: vitest aliases
 * only the BARE package name to `src`, so a subpath import would resolve to
 * `lib` and put a second `LessParseError` class in the run — which is exactly
 * what `toBeInstanceOf` below would then fail on.
 */
import { parse as parseWithLines } from '../src/positions.js';
import { parseLessCst as parseLessCstWithLines } from '../src/cst/positions.js';
import { bare } from '../../../../../test/provenance-free.js';

const simpleSelector = (text: string | null, extra: object = {}) => ({
  type: 'SimpleSelector',
  text,
  interp: null,
  ...extra
});
const compoundSelector = (...value: object[]) => ({
  type: 'CompoundSelector',
  value
});
const simpleComplex = (text: string) => simpleSelector(text);
const compoundComplex = (...value: object[]) => compoundSelector(...value);

describe('public Less parse()', () => {
  it('attaches line facts when parse() comes from the line-aware entry', () => {
    try {
      parseWithLines('.card {}\n@media');
      throw new Error('expected parse() to reject an incomplete at-rule');
    } catch (error) {
      expect(error).toBeInstanceOf(LessParseError);
      expect(error).toMatchObject({ line: 2 });
    }
  });

  it('attaches line facts to CST spans when parseLessCst() comes from the line-aware entry', () => {
    const result = parseLessCstWithLines('.card {\n  width: 1px;\n}', 'Stylesheet');

    expect(result.span.startLine).toBe(1);
    expect(result.span.endLine).toBe(3);
  });

  it('keeps provenance for composite math without storing it on standalone dimensions', () => {
    const source = '.x { plain: 10px; math: (1px * 1em / 1cm); }';
    const document = parse(source);
    const rule = document.rules[0];
    if (rule?.type !== 'Ruleset') {
      throw new Error('expected a ruleset');
    }
    const plain = rule.rules[0];
    const math = rule.rules[1];
    if (plain?.type !== 'Declaration' || math?.type !== 'Declaration') {
      throw new Error('expected two declarations');
    }

    /* A paren group that only opens a math context IS the `$( … )` boundary (P35). */
    if (
      math.value.type !== 'Expression'
      || Array.isArray(math.value.value)
      || math.value.value.type !== 'Operation'
    ) {
      throw new Error('expected parenthesized arithmetic');
    }
    expect(sourceSpanOf(math.value)).toEqual({
      start: source.indexOf('('),
      end: source.indexOf(')') + 1
    });

    expect(sourceSpanOf(plain.value)).toBeUndefined();
    const outer = math.value.value;
    if (outer.left.type !== 'Operation') {
      throw new Error('expected the left folded operation');
    }
    expect(sourceSpanOf(outer.left)).toEqual({
      start: source.indexOf('1px'),
      end: source.indexOf('/') - 1
    });
    expect(sourceSpanOf(outer)).toEqual({
      start: source.indexOf('1px'),
      end: source.indexOf(')')
    });
  });

  it('keeps trivia through a silent ruleset optional-semicolon tail', () => {
    const source = '.a{}/*between-close-and-semicolon*/;.b{color:blue;}';

    expect(
      serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.b {\n  color: blue;\n}\n'
    );
  });

  it('overrides a composed .less module variable with a `with` configuration end to end', async () => {
    const moduleDoc = parse('@x: blue;\n.a { color: @x; }');
    const importer = parse('@compose "m" with { @x: red; }');
    const result = await Promise.resolve(serialize(importer, {
      evaluator: buildEvaluator(makeLessRegistry()),
      importDocument: ({ specifier }) => specifier === 'm'
        ? { document: moduleDoc, key: 'm' }
        : undefined
    }));
    expect(result.css).toBe('.a {\n  color: red;\n}\n');
  });

  it('renders a composed .less module with its own variable when unconfigured', async () => {
    const moduleDoc = parse('@x: blue;\n.a { color: @x; }');
    const importer = parse('@compose "m";');
    const result = await Promise.resolve(serialize(importer, {
      evaluator: buildEvaluator(makeLessRegistry()),
      importDocument: ({ specifier }) => specifier === 'm'
        ? { document: moduleDoc, key: 'm' }
        : undefined
    }));
    expect(result.css).toBe('.a {\n  color: blue;\n}\n');
  });

  it('persists a `set` configuration to a later plain compose without re-emitting the shared module', async () => {
    const moduleDoc = parse('@x: blue;\n.a { color: @x; }');
    const importer = parse('@compose "m" set { @x: red; }\n@compose "m";');
    const result = await Promise.resolve(serialize(importer, {
      evaluator: buildEvaluator(makeLessRegistry()),
      importDocument: ({ specifier }) => specifier === 'm'
        ? { document: moduleDoc, key: 'm' }
        : undefined
    }));
    expect(result.css).toBe('.a {\n  color: red;\n}\n');
  });

  it('does not leak a `with` configuration to a later plain compose of the same module', async () => {
    const moduleDoc = parse('@x: blue;\n.a { color: @x; }');
    const importer = parse('@compose "m" with { @x: red; }\n@compose "m";');
    const result = await Promise.resolve(serialize(importer, {
      evaluator: buildEvaluator(makeLessRegistry()),
      importDocument: ({ specifier }) => specifier === 'm'
        ? { document: moduleDoc, key: 'm' }
        : undefined
    }));
    expect(result.css).toBe('.a {\n  color: red;\n}\n.a {\n  color: blue;\n}\n');
  });

  it('rejects a second conflicting `set` configuration of the same module', async () => {
    const moduleDoc = parse('@x: blue;\n.a { color: @x; }');
    const importer = parse('@compose "m" set { @x: red; }\n@compose "m" set { @x: green; }');
    await expect(Promise.resolve(serialize(importer, {
      evaluator: buildEvaluator(makeLessRegistry()),
      importDocument: ({ specifier }) => specifier === 'm'
        ? { document: moduleDoc, key: 'm' }
        : undefined
    }))).rejects.toThrow(/already configured with a different set of values/);
  });

  it('renders a shared `set` module once for two identical configured composes', async () => {
    const moduleDoc = parse('@x: blue;\n.a { color: @x; }');
    const importer = parse('@compose "m" set { @x: red; }\n@compose "m" set { @x: red; }');
    const result = await Promise.resolve(serialize(importer, {
      evaluator: buildEvaluator(makeLessRegistry()),
      importDocument: ({ specifier }) => specifier === 'm'
        ? { document: moduleDoc, key: 'm' }
        : undefined
    }));
    expect(result.css).toBe('.a {\n  color: red;\n}\n');
  });

  it('renders an unconfigured shared module once when composed twice', async () => {
    const moduleDoc = parse('@x: blue;\n.a { color: @x; }');
    const importer = parse('@compose "m";\n@compose "m";');
    const result = await Promise.resolve(serialize(importer, {
      evaluator: buildEvaluator(makeLessRegistry()),
      importDocument: ({ specifier }) => specifier === 'm'
        ? { document: moduleDoc, key: 'm' }
        : undefined
    }));
    expect(result.css).toBe('.a {\n  color: blue;\n}\n');
  });

  it('renders a per-edge `with` module once per edge with its own params', async () => {
    const moduleDoc = parse('@x: blue;\n.a { color: @x; }');
    const importer = parse('@compose "m" with { @x: red; }\n@compose "m" with { @x: green; }');
    const result = await Promise.resolve(serialize(importer, {
      evaluator: buildEvaluator(makeLessRegistry()),
      importDocument: ({ specifier }) => specifier === 'm'
        ? { document: moduleDoc, key: 'm' }
        : undefined
    }));
    expect(result.css).toBe('.a {\n  color: red;\n}\n.a {\n  color: green;\n}\n');
  });

  it('keeps a per-edge `with` independent of a shared `set` on the same module (no conflict)', async () => {
    const moduleDoc = parse('@x: blue;\n.a { color: @x; }');
    const importer = parse('@compose "m" set { @x: red; }\n@compose "m" with { @x: green; }');
    const result = await Promise.resolve(serialize(importer, {
      evaluator: buildEvaluator(makeLessRegistry()),
      importDocument: ({ specifier }) => specifier === 'm'
        ? { document: moduleDoc, key: 'm' }
        : undefined
    }));
    expect(result.css).toBe('.a {\n  color: red;\n}\n.a {\n  color: green;\n}\n');
  });

  it('keeps selector and body provenance without a duplicate ruleset span', () => {
    const source = '.a{color:red;}';
    const document = parse(source);
    const rule = document.rules[0];
    if (rule?.type !== 'Ruleset') {
      throw new Error('expected a ruleset');
    }

    expect(sourceSpanOf(rule)).toBeUndefined();
    expect(sourceSpanOf(rule.selector)).toEqual({ start: 0, end: 2 });
    expect(bodySpanOf(rule)).toEqual({ start: 3, end: 13 });
  });

  it('keeps a ruleset span only when an optional semicolon owns tail trivia', () => {
    const source = '.outer{.inner{}/*between-close-and-semicolon*/;}';
    const document = parse(source);
    const outer = document.rules[0];
    const inner = outer?.type === 'Ruleset' ? outer.rules[0] : undefined;
    if (outer?.type !== 'Ruleset' || inner?.type !== 'Ruleset') {
      throw new Error('expected nested rulesets');
    }

    expect(sourceSpanOf(outer)).toBeUndefined();
    expect(sourceSpanOf(inner)).toEqual({
      start: source.indexOf('.inner'),
      end: source.lastIndexOf(';') + 1
    });
  });

  it('parses CSS named colors as Keyword values, materialized to Color only when operated on', () => {
    const document = parse(
      '@tone: ReD; .card { color: lighten(@tone, 10%); enabled: iscolor(blue); plain: redder; current: currentColor; }'
    );

    expect(document).toMatchObject({
      rules: [
        {
          type: 'VariableDeclaration',
          name: 'tone',
          value: { type: 'Keyword', value: 'ReD', raw: 'ReD' }
        },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'color',
              value: {
                type: 'FunctionCall',
                name: 'lighten',
                args: [
                  { value: { type: 'Lookup', kind: 'var', name: 'tone', raw: '@tone', scope: 'scoped' } },
                  { value: { type: 'Dimension', raw: '10%' } }
                ]
              }
            },
            {
              type: 'Declaration',
              name: 'enabled',
              value: {
                type: 'FunctionCall',
                name: 'iscolor',
                args: [{ value: { type: 'Keyword', value: 'blue', raw: 'blue' } }]
              }
            },
            {
              type: 'Declaration',
              name: 'plain',
              value: { type: 'Keyword', value: 'redder', raw: 'redder' }
            },
            {
              type: 'Declaration',
              name: 'current',
              value: { type: 'Keyword', value: 'currentColor', raw: 'currentColor' }
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.card {\n  color: #ff3333;\n  enabled: true;\n  plain: redder;\n  current: currentColor;\n}\n'
    );
    expect(parse('.x { color: redder; }')).toMatchObject({
      rules: [{ rules: [{ value: { type: 'Keyword', value: 'redder', raw: 'redder' } }] }]
    });
    expect(parse('.x { color: red-2; }')).toMatchObject({
      rules: [{ rules: [{ value: { type: 'Keyword', value: 'red-2', raw: 'red-2' } }] }]
    });
    expect(parse('.x { color: red(foo); }')).toMatchObject({
      rules: [{ rules: [{ value: { type: 'FunctionCall', name: 'red' } }] }]
    });
  });

  it('retains parser provenance for direct function calls without changing their AST shape', () => {
    const source = '.x { color: rgb(50%,0,0); }';
    const document = parse(source);
    const rule = document.rules[0];
    const declaration = rule?.type === 'Ruleset' ? rule.rules[0] : undefined;
    if (
      declaration?.type !== 'Declaration'
      || typeof declaration.value !== 'object'
      || declaration.value === null
    ) {
      throw new Error('expected a declaration with a structured value');
    }

    expect(sourceSpanOf(declaration.value)).toEqual({
      start: source.indexOf('rgb'),
      end: source.indexOf(')') + 1
    });
  });

  it('reduces generic Less function delimiters into flat typed arguments', () => {
    const document = parse('.card { value: fn(red; 10px); emit(red; 10px); }');
    const rule = document.rules[0];
    if (rule?.type !== 'Ruleset') {
      throw new Error('expected a rule');
    }
    const declaration = rule.rules[0];
    const statement = rule.rules[1];
    if (
      declaration?.type !== 'Declaration'
      || declaration.value.type !== 'FunctionCall'
    ) {
      throw new Error('expected a function-valued declaration');
    }
    if (statement?.type !== 'FunctionCall') {
      throw new Error('expected a function statement');
    }

    expect(declaration.value).toMatchObject({
      type: 'FunctionCall',
      name: 'fn',
      args: [
        { value: { type: 'Keyword', value: 'red', raw: 'red' } },
        { value: { type: 'Dimension', raw: '10px' } }
      ]
    });
    expect(statement).toMatchObject({
      type: 'FunctionCall',
      name: 'emit',
      args: [
        { value: { type: 'Keyword', value: 'red', raw: 'red' } },
        { value: { type: 'Dimension', raw: '10px' } }
      ]
    });

    /*
     * `;` is authored layout, while the AST remains a flat typed positional
     * argument vector. Rendering canonicalizes generic call delimiters to `,`.
     */
    expect(valueLayoutOf(declaration.value.args)).toEqual(['; ']);
    expect(valueLayoutOf(statement.args)).toEqual(['; ']);

    const mixed = parse(
      '.card { first: fn(red, 10px; blue); second: fn(red; 10px, blue); final: fn(red;); }'
    );
    const mixedRule = mixed.rules[0];
    if (mixedRule?.type !== 'Ruleset') {
      throw new Error('expected a mixed-delimiter rule');
    }
    const [first, second, final] = mixedRule.rules;
    if (
      first?.type !== 'Declaration'
      || second?.type !== 'Declaration'
      || final?.type !== 'Declaration'
      || first.value.type !== 'FunctionCall'
      || second.value.type !== 'FunctionCall'
      || final.value.type !== 'FunctionCall'
    ) {
      throw new Error('expected mixed-delimiter function declarations');
    }
    expect(first.value.args).toMatchObject([
      { value: { type: 'Keyword', value: 'red', raw: 'red' } },
      { value: { type: 'Dimension', raw: '10px' } },
      { value: { type: 'Keyword', value: 'blue', raw: 'blue' } }
    ]);
    expect(second.value.args).toMatchObject([
      { value: { type: 'Keyword', value: 'red', raw: 'red' } },
      { value: { type: 'Dimension', raw: '10px' } },
      { value: { type: 'Keyword', value: 'blue', raw: 'blue' } }
    ]);
    expect(final.value.args).toMatchObject([{ value: { type: 'Keyword', value: 'red', raw: 'red' } }]);
    expect(valueLayoutOf(first.value.args)).toEqual([', ', '; ']);
    expect(valueLayoutOf(second.value.args)).toEqual(['; ', ', ']);

    /*
     * A final delimiter is valid Less syntax but has no following argument, so
     * the flat argument vector has no separator boundary to record.
     */
    expect(valueLayoutOf(final.value.args)).toEqual([]);
    expect(serialize(mixed).css).toBe(
      '.card {\n'
      + '  first: fn(red, 10px, blue);\n'
      + '  second: fn(red, 10px, blue);\n'
      + '  final: fn(red);\n'
      + '}\n'
    );

    const nested = parse(
      '.m(@x) { result: @x; } .card { .m(fn(red, 10px; blue)); }'
    );
    const nestedRule = nested.rules[1];
    if (
      nestedRule?.type !== 'Ruleset'
      || nestedRule.rules[0]?.type !== 'MixinCall'
    ) {
      throw new Error('expected a mixin call with a nested function argument');
    }
    const nestedFunction = nestedRule.rules[0].args[0]?.value;
    if (nestedFunction?.type !== 'FunctionCall') {
      throw new Error('expected a nested FunctionCall');
    }
    expect(nestedFunction.args).toMatchObject([
      { value: { type: 'Keyword', value: 'red', raw: 'red' } },
      { value: { type: 'Dimension', raw: '10px' } },
      { value: { type: 'Keyword', value: 'blue', raw: 'blue' } }
    ]);
    expect(valueLayoutOf(nestedFunction.args)).toEqual([', ', '; ']);
    expect(() => parse('.card { value: fn(red;;blue); }')).toThrow(SyntaxError);
  });

  it('keeps direct parse error messages free of raw Parseman expected tokens', () => {
    const source =
      '.theme(){foo:bar;} .val { @alias: #; foo: @alias[foo]; }';
    let thrown: unknown;

    try {
      parse(source);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(LessParseError);
    if (!(thrown instanceof LessParseError)) {
      throw new Error('expected a LessParseError');
    }

    /*
     * The failure lands on the `:` in `@alias:`, and its expected set mixes the
     * selector-context and value-atom facts. The direct-parse message summary
     * names neither, so it falls to the bare-generic form. That is clean (the
     * point of this test). `@alias: .theme;` used to be the input here; it now
     * parses as a mixin reference held in a variable (jess#236). So did
     * `@alias: ~;`, which now parses as a `~` delim (ledger N18).
     */
    expect(thrown.message).toBe(
      'Unexpected Less syntax. Expected valid Less syntax here.'
    );
    expect(thrown.message).not.toContain('NumberToken');
    expect(thrown.message).not.toContain('not(regex)');
    expect(thrown.message).not.toContain('/(?!');
    expect(thrown.message).not.toContain('[.#]');
    expect(thrown.message).not.toContain('u0080');

    /*
     * The raw recognition facts stay available on `.expected`, just never in the
     * user-facing message. The narrowed frame carries the selector-context set.
     */
    expect(thrown.expected).toContain('"{"');
    expect(thrown.expected).toContain('"("');
  });

  it('summarizes direct structural parse errors without hiding raw expected facts', () => {
    const cases = [
      {
        source: '.entry { color: rgb(1,2; }',
        message: 'Missing closing parenthesis.',
        expected: '")"'
      },
      {
        source: '@layer a b',
        message: 'Missing semicolon.',
        expected: '";"'
      }
    ] as const;

    for (const testCase of cases) {
      let thrown: unknown;

      try {
        parse(testCase.source);
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(LessParseError);
      if (!(thrown instanceof LessParseError)) {
        throw new Error('expected a LessParseError');
      }
      expect(thrown.message).toBe(testCase.message);
      expect(thrown.message).not.toContain('Expected:');
      expect(thrown.message).not.toContain('/(?!');
      expect(thrown.expected).toContain(testCase.expected);
    }
  });

  it('returns the canonical Stylesheet directly while named CST/document APIs remain available', () => {
    const source = '@tone: red;\n.card { color: @tone; }';
    const cst = parseLessCst(source);
    const doc = parseLessDoc(source);

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(doc.tree).not.toBeNull();
    expect(parse(source)).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'VariableDeclaration',
          name: 'tone',
          value: { type: 'Keyword', value: 'red', raw: 'red' }
        },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'color',
              value: { type: 'Lookup', kind: 'var', name: 'tone', raw: '@tone' }
            }
          ]
        }
      ]
    });
  });

  it('preserves structured rest arguments through the public parse and render route', () => {
    const source = `
.collect(@values...) {
  count: length(@values);
  first: extract(@values, 1);
  third: extract(@values, 3);
  args: @arguments;
}
.space { .collect(a b c); }
.comma { .collect(a, b, c); }
.semi { .collect(1; 2; 3); }
`;
    const document = parse(source);

    expect(document).toMatchObject({ type: 'Stylesheet' });
    expect(document.rules[0]).toMatchObject({
      type: 'MixinDefinition',
      params: [{ name: 'values', rest: true }]
    });
    expect(document.rules[1]).toMatchObject({
      type: 'Ruleset',
      rules: [
        {
          type: 'MixinCall',
          args: [
            {
              value: [
                { type: 'Keyword', value: 'a', raw: 'a' },
                { type: 'Keyword', value: 'b', raw: 'b' },
                { type: 'Keyword', value: 'c', raw: 'c' }
              ]
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.space {\n  count: 1;\n  first: a b c;\n  third: extract(a b c, 3);\n  args: a b c;\n}\n'
      + '.comma {\n  count: 3;\n  first: a;\n  third: c;\n  args: a b c;\n}\n'
      + '.semi {\n  count: 3;\n  first: 1;\n  third: 3;\n  args: 1 2 3;\n}\n'
    );
  });

  it('parses and renders attribute-targeted extends through the canonical AST', () => {
    const document = parse(`
.attributes {
  [data="test"] { extend: attributes; }
  .attribute-test { &:extend([data="test"] all); }
}
`);

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [{ type: 'Ruleset', rules: [{ type: 'Ruleset' }, { type: 'Ruleset' }] }]
    });
    expect(
      serialize(document, {
        evaluator: buildEvaluator(makeLessRegistry()),
        collapseNesting: false
      }).css
    ).toBe(
      '.attributes {\n'
      + '  [data="test"],\n'
      + '  .attribute-test {\n'
      + '    extend: attributes;\n'
      + '  }\n'
      + '}\n'
    );
  });

  it('preserves declaration and nested-rule source order when collapsing nesting', () => {
    const document = parse(
      '.parent { before: one; .child { inside: two; } after: three; }'
    );

    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.parent {\n'
      + '  before: one;\n'
      + '}\n'
      + '.parent .child {\n'
      + '  inside: two;\n'
      + '}\n'

      // Moving `after` ahead of the child would change cascade order.
      + '.parent {\n'
      + '  after: three;\n'
      + '}\n'
    );
  });

  it('does not expose a CST-to-AST compatibility route through parse()', () => {
    expect(() => parse('.card { color: red;')).toThrow(SyntaxError);
  });

  it('constructs standalone Plugin facts with grammar-owned targets and option segments', () => {
    const document = parse(
      '@plugin (mode=@{mode}, nested=(a b)) "./plugin-@{name}.js";'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Plugin',
          target: { type: 'Quoted', raw: '"./plugin-@{name}.js"', interp: { type: 'Interpolation' } },
          options: { type: 'Interpolation' }
        }
      ]
    });
    const directive = document.rules[0];
    expect(directive?.type).toBe('Plugin');
    if (directive?.type !== 'Plugin') {
      throw new Error('Expected Plugin AST fact.');
    }
    expect(directive.options?.parts).toEqual(
      expect.arrayContaining([{ lit: 'mode=' }, { lit: ', nested=(a b)' }])
    );
  });

  it('spans a Plugin directive, so a failed load is reported at its statement', () => {
    const source = '.a { color: red; }\n@plugin "./p";\n';
    const directive = parse(source).rules[1];
    expect(directive?.type).toBe('Plugin');
    const span = directive === undefined ? undefined : sourceSpanOf(directive);
    expect(span === undefined ? undefined : source.slice(span.start, span.end)).toBe('@plugin "./p";');
  });

  it('keeps explicit empty Less declaration values as canonical empty facts', () => {
    const document = parse('.card { margin: ; padding:; }');

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'margin',
              value: { type: 'Any', value: '', raw: '' }
            },
            {
              type: 'Declaration',
              name: 'padding',
              value: { type: 'Any', value: '', raw: '' }
            }
          ]
        }
      ]
    });
    expect(serialize(document)).toEqual({
      css: '.card {\n  margin: ;\n  padding: ;\n}\n'
    });
  });

  it('recognizes spaced Less priority markers as typed importance', () => {
    const document = parse(
      '.card { color: red !important; width: 100%!important; height: 20px ! important; }'
    );

    expect(document).toMatchObject({
      rules: [
        {
          type: 'Ruleset',
          rules: [
            { type: 'Declaration', name: 'color', important: true },
            { type: 'Declaration', name: 'width', important: true },
            { type: 'Declaration', name: 'height', important: true }
          ]
        }
      ]
    });
    expect(serialize(document)).toEqual({
      css: '.card {\n  color: red !important;\n  width: 100% !important;\n  height: 20px !important;\n}\n'
    });
  });

  it('returns interpolated general-enclosed supports facts through public parse()', () => {
    const source =
      '@kind: card; @supports selector(.@{kind} /* keep */ :is(.a, .b)) { .card { color: red; } }';
    const cst = parseLessCst(source);
    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();

    expect(parse(source)).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'kind' },
        {
          type: 'AtRuleBlock',
          name: '@supports',
          prelude: {
            type: 'FunctionCall',
            name: 'selector',
            args: [{ value: {
              type: 'Interpolation',
              parts: [
                { lit: '.' },
                {
                  ref: {
                    type: 'Lookup', kind: 'var',
                    name: 'kind',
                    raw: '@kind',
                    scope: 'scoped'
                  },
                  unquote: true
                },
                { lit: ' /* keep */ :is(.a, .b)' }
              ]
            } }]
          }
        }
      ]
    });
  });

  it('returns detached rulesets only through public Less call-argument and parameter-default routes', () => {
    const source =
      '@theme: { color: red; }; .m(@default: { width: 1px; }) { } .m({ color: blue; }); .m(@named: { color: green; }); fn({ display: block; });';
    const cst = parseLessCst(source);
    const document = parse(source);

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'VariableDeclaration',
          name: 'theme',
          value: { type: 'AnonymousMixin' }
        },
        {
          type: 'MixinDefinition',
          name: '.m',
          params: [{ name: 'default', default: { type: 'AnonymousMixin' } }]
        },
        {
          type: 'MixinCall',
          name: '.m',
          args: [{ value: { type: 'AnonymousMixin' } }]
        },
        {
          type: 'MixinCall',
          name: '.m',
          args: [{ name: 'named', value: { type: 'AnonymousMixin' } }]
        },
        {
          type: 'FunctionCall',
          name: 'fn',
          args: [{ value: { type: 'AnonymousMixin' } }]
        }
      ]
    });

    /*
     * A detached ruleset is valid as a function argument (including in a
     * declaration value); only a bare value or percent-format argument is invalid.
     */
    for (const rejected of [
      'value: { color: red; };',
      'value: %({ color: red; });'
    ]) {
      const legacy = parseLessCst(rejected);
      expect(legacy.unconsumedFrom, rejected).not.toBeNull();
      expect(() => parse(rejected), rejected).toThrow(SyntaxError);
    }
  });

  it('keeps an existing CSS import fact at its nested rule placement through public parse and render', () => {
    const source = '.card { @import url("nested.css"); color: red; }';
    const cst = parseLessCst(source);
    const document = parse(source);

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'AtRuleStatement',
              name: '@import',
              prelude: { type: 'Url', value: { value: 'nested.css' } }
            },
            { type: 'Declaration', name: 'color' }
          ]
        }
      ]
    });
    expect(serialize(document)).toEqual({
      css: '.card {\n  @import url("nested.css");\n  color: red;\n}\n'
    });
  });

  it('uses a static Less selector() capture through the public AST and render route', () => {
    const source =
      '@targets: selector(.notice, .tail:nth-child(-n+2)); @{targets} { color: red; }';
    const document = parse(source);

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'VariableDeclaration',
          name: 'targets',
          value: {
            type: 'SelectorCapture',
            branches: ['.notice', '.tail:nth-child(-n+2)']
          }
        },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'color',
              value: { type: 'Keyword', value: 'red', raw: 'red' }
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.notice,\n.tail:nth-child(-n+2) {\n  color: red;\n}\n');
  });

  it('returns the document with an error for what selector() cannot capture (P45)', () => {
    const source = '.a { b: selector(1px); }\n.g { h: i; }';
    const result = safeParse('/entry.less', source);

    expect(result.document?.rules).toHaveLength(2);
    expect(result.errors.map(error => [error.code, error.line, error.column, error.fix])).toEqual([
      ['parse/selector-capture-argument', 1, 18, 'Write a selector list, for example selector(.a, .b > .c).']
    ]);
    expect(() => parse(source)).toThrow('selector() takes a selector list.');
  });

  /* A `[…]` simple block is a value (css's `SquareValue`), so a product may take one as its operand (P45). */
  it.each(['a { b: 2*[3]; }', 'a { b: b*[3]; }'])('parses `%s`', (source) => {
    const result = safeParse('/entry.less', source);
    expect(result.errors).toEqual([]);
    expect(result.document?.rules[0]).toMatchObject({
      rules: [{ value: { type: 'Expression', value: { type: 'Operation', operator: '*', right: { type: 'Block', delimiter: 'square', value: { type: 'Dimension', raw: '3' } } } } }]
    });
  });

  /*
   * A paren group holding a space run, a padded delim or a `==` is balanced
   * input, and so is a value ending in a math operator: each parses (P45). The
   * group holds the run's components, as css's group does.
   */
  it.each([
    ['a { x: (1px 2px); }', { type: 'Block', delimiter: 'paren', value: [{ type: 'Dimension', raw: '1px' }, { type: 'Dimension', raw: '2px' }] }],
    ['a { x: (a ~ b); }', { type: 'Block', delimiter: 'paren', value: [{ type: 'Keyword', value: 'a', raw: 'a' }, { type: 'Any', value: '~', raw: '~' }, { type: 'Keyword', value: 'b', raw: 'b' }] }],
    ['a { x: (a==b); }', { type: 'Block', delimiter: 'paren', value: [{ type: 'Keyword', value: 'a', raw: 'a' }, { type: 'Any', value: '==', raw: '==' }, { type: 'Keyword', value: 'b', raw: 'b' }] }],
    ['a { x: a *; }', [{ type: 'Keyword', value: 'a', raw: 'a' }, { type: 'Any', value: '*', raw: '*' }]]
  ])('parses `%s`', (source, value) => {
    const result = safeParse('/entry.less', source);
    expect(result.errors).toEqual([]);
    expect(result.document?.rules[0]).toMatchObject({ rules: [{ type: 'Declaration', name: 'x', value }] });
  });

  /*
   * A comment before a paren group's operator, `and` or `or`, or after its
   * last operand, is padding: the comparison is read as without it.
   */
  it.each([
    ['a { x: (a > b /* c */); }', { g: 'cmp', op: '>' }],
    ['a { x: (a /* c */ > b); }', { g: 'cmp', op: '>' }],
    ['a { x: (1px /* c */ = 1px); }', { g: 'cmp', op: '=' }],
    ['a { x: (1 > 2 /* c */ or 1 = 1); }', { g: 'or' }],
    ['a { x: (@a >~"b"); }', { g: 'cmp', op: '>', right: { type: 'Quoted', escaped: true } }]
  ])('reads the condition in `%s`', (source, guard) => {
    const result = safeParse('/entry.less', source);
    expect(result.errors).toEqual([]);
    expect(result.document?.rules[0]).toMatchObject({ rules: [{ value: { type: 'Block', value: { type: 'Condition', guard } } }] });
  });

  /* A `*` with nothing on its left is a punctuation-led value (ledger P33): reported at the `*`, and the parse carries on (P45). */
  it('parses `@t: * [.notice];` and reports its leading `*`', () => {
    const result = safeParse('/entry.less', '@t: * [.notice];\n.a { b: c; }');
    expect(result.document?.rules).toHaveLength(2);
    expect(result.errors.map(error => [error.code, error.line, error.column, error.message])).toEqual([
      ['parse/leading-separator-value', 1, 5, 'A Less value cannot start with "*".']
    ]);
  });

  /*
   * Inside selector(), a selector pseudo whose own argument is not a selector
   * list (an interpolation, a non-selector) is the capture's error at that
   * argument, and the parse carries on (P45, ledger P49).
   */
  it.each([
    ['@t: selector(.a:not(@{t}));\n.g { h: i; }', 'selector(.a:not(@{t}))', 21],
    ['@t: selector(.a:is(@{t}));\n.g { h: i; }', 'selector(.a:is(@{t}))', 20],
    ['@t: selector(.a:lang(@{t}));\n.g { h: i; }', 'selector(.a:lang(@{t}))', 5],
    ['@t: selector(.a:hover(@{t}));\n.g { h: i; }', 'selector(.a:hover(@{t}))', 5]
  ])('parses `%s` and reports the pseudo argument', (source, written, column) => {
    const result = safeParse('/entry.less', source);
    expect(result.document?.rules).toHaveLength(2);
    expect(result.document?.rules[0]).toMatchObject({ value: { type: 'Any', value: written, raw: written } });
    expect(result.errors.map(error => [error.code, error.line, error.column])).toEqual([['parse/selector-capture-argument', 1, column]]);
  });

  it('captures a selector pseudo whose argument is a selector list', () => {
    const result = safeParse('/entry.less', '@t: selector(.a:is(.b, .c), .d:not(.e));');
    expect(result.errors).toEqual([]);
    expect(result.document?.rules[0]).toMatchObject({ value: { type: 'SelectorCapture', raw: 'selector(.a:is(.b, .c), .d:not(.e))' } });
  });

  /* Outside selector(), a pseudo argument reads as before: an interpolated one is the interpolated pseudo. */
  it('parses `.x:not(@{t}) {}`', () => {
    expect(safeParse('/entry.less', '.x:not(@{t}) {}').errors).toEqual([]);
  });

  /*
   * `:is()` and `:where()` take a forgiving selector list (Selectors 4 §16.1;
   * owner 2026-10-20): an item that is not a selector is kept as written, and
   * the document records it for the compiler's warning, in a capture too. An
   * item is a Less selector, so it reads an interpolated pseudo argument.
   */
  it.each([
    ['.a:is(1px) {}', ['1px']],
    ['@t: selector(.a:is(1px));', ['1px']],
    ['.x:is(.a:not(@{t})) {}', []]
  ])('parses `%s`', (source, forgiven) => {
    const result = safeParse('/entry.less', source);
    expect(result.errors).toEqual([]);
    expect(forgivenSelectorItemsOf(result.document!).map(item => item.written)).toEqual(forgiven);
  });

  it('captures a forgiving list as written', () => {
    expect(safeParse('/entry.less', '@t: selector(.a:is(1px));').document?.rules[0]).toMatchObject({
      value: { type: 'SelectorCapture', raw: 'selector(.a:is(1px))' }
    });
  });

  /*
   * P45 residuals inside selector() (ledger P49 NOTES): `:lang()` and `:dir()`
   * read their own arguments, which take no non-identifier there.
   */
  it.fails.each(['@t: selector(.a:lang(1px));', '@t: selector(.a:dir(1px));'])('parses `%s`', (source) => {
    expect(safeParse('/entry.less', source).document).toBeDefined();
  });

  it('retains top-level comments as public Stylesheet trivia', () => {
    const source = '/* before */ .card { color: red; } /* after */';
    const document = parse(source);
    const trivia = triviaMapOf(document);

    expect(
      trivia?.commentRuns().map(run => source.slice(run.start, run.end))
    ).toEqual(['/* before */ ', ' /* after */']);
    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'Ruleset', rules: [{ type: 'Declaration', name: 'color' }] }
      ]
    });
  });

  it('retains block comments at typed function-argument boundaries on the public route', () => {
    const source =
      '.card { background: linear-gradient(#333 /* keep */, #111); }';
    const document = parse(source);
    const trivia = triviaMapOf(document);

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              value: {
                type: 'FunctionCall',
                name: 'linear-gradient',
                args: [
                  { value: { type: 'Color', raw: '#333' } },
                  { value: { type: 'Color', raw: '#111' } }
                ]
              }
            }
          ]
        }
      ]
    });
    expect(
      trivia?.commentRuns().map(run => source.slice(run.start, run.end))
    ).toContain(' /* keep */');
    expect(serialize(document).css).toBe(
      '.card {\n  background: linear-gradient(#333 /* keep */, #111);\n}\n'
    );
  });

  it('retains comments in a mixin definition body after its signature closes', () => {
    const source =
      '.theme() { color: red; /* keep body trivia */ background: blue; } .card { .theme(); }';
    const document = parse(source);
    const trivia = triviaMapOf(document);

    expect(
      trivia?.commentRuns().map(run => source.slice(run.start, run.end))
    ).toContain(' /* keep body trivia */ ');
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.card {\n  color: red;\n  /* keep body trivia */\n  background: blue;\n}\n');
  });

  it('serializes function-boundary block comments from public trivia, not value nodes', () => {
    const source =
      '.card { shadow: rgb(1, /* note */ 2); mixed: mix(blue, #FFF /* explanation */, 50%); }';
    const document = parse(source);

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              value: {
                type: 'FunctionCall',
                name: 'rgb',
                args: [
                  { value: { type: 'Dimension', raw: '1' } },
                  { value: { type: 'Dimension', raw: '2' } }
                ]
              }
            },
            {
              type: 'Declaration',
              value: {
                type: 'FunctionCall',
                name: 'mix',
                args: [
                  { value: { type: 'Keyword', value: 'blue', raw: 'blue' } },
                  { value: { type: 'Color', raw: '#FFF' } },
                  { value: { type: 'Dimension', raw: '50%' } }
                ]
              }
            }
          ]
        }
      ]
    });
    expect(serialize(document).css).toBe(
      '.card {\n  shadow: rgb(1, /* note */ 2);\n  mixed: mix(blue, #FFF /* explanation */, 50%);\n}\n'
    );
  });

  it('retains declaration-head block comments as trivia, not property-name bytes', () => {
    const document = parse('.card { color/* survive */ /* me too */: grey; }');

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'color',
              value: { type: 'Keyword', value: 'grey', raw: 'grey' }
            }
          ]
        }
      ]
    });
    expect(serialize(document).css).toBe(
      '.card {\n  color/* survive */ /* me too */: grey;\n}\n'
    );
  });

  it('treats Less line comments as trivia', () => {
    expect(parse('// setup\n.card { color: red; }')).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'color',
              value: { type: 'Keyword', value: 'red', raw: 'red' }
            }
          ]
        }
      ]
    });
    expect(
      parse('.card { background: url(//cdn.example/icon.svg); }')
    ).toMatchObject({
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'background',
              value: {
                type: 'Url',
                value: { type: 'Any', value: '//cdn.example/icon.svg', raw: '//cdn.example/icon.svg' }
              }
            }
          ]
        }
      ]
    });
  });

  it('preserves wrapped unquoted data URLs through the public parser boundary', () => {
    expect(
      parse(
        '.asset { image: url( data:image/png;base64,\n  kiVBORw0K\n  k//+l2Z/dA== ); }'
      )
    ).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'image',
              value: {
                type: 'Url',
                value: {
                  type: 'Any',
                  value: 'data:image/png;base64,\n  kiVBORw0K\n  k//+l2Z/dA==', raw: 'data:image/png;base64,\n  kiVBORw0K\n  k//+l2Z/dA=='
                }
              }
            }
          ]
        }
      ]
    });
  });

  it('keeps keyframes-header block comments as typed prelude facts on the public route', () => {
    const document = parse(
      '@-webkit-keyframes /* Safari */ hover /* and Chrome */ { 0% { color: red; } }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'AtRuleBlock',
          name: '@-webkit-keyframes',
          prelude: { type: 'Keyword', value: 'hover', raw: 'hover' },
          rules: [
            { type: 'Ruleset', rules: [{ type: 'Declaration', name: 'color' }] }
          ]
        }
      ]
    });
  });

  it('accepts empty statements in an ordinary ruleset without inventing AST nodes', () => {
    expect(parse('.card { ; color: red; ; }')).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'color',
              value: { type: 'Keyword', value: 'red', raw: 'red' }
            }
          ]
        }
      ]
    });
  });

  it('requires a declaration-list separator before following nested Less body items', () => {
    /*
     * With no `;`, the declaration and what follows it up to the block are one
     * rule whose prelude no selector reads (P45). In Less `@media` there is a
     * variable in the declaration's value, so that rule's prelude holds it too.
     */
    for (const [source, prelude] of [
      ['.card { color: red .child { color: blue; } }', 'color: red .child'],
      ['.card { color: red @media (min-width: 1px) { color: blue; } }', 'color: red @media (min-width: 1px)']
    ] as const) {
      const { document, errors } = safeParse('entry.less', source);
      expect(errors.map(error => error.code), source).toEqual(['parse/invalid-rule-prelude']);
      expect(document, source).toMatchObject({ rules: [{ rules: [{ type: 'Ruleset', selector: { selectors: [{ text: prelude }] } }] }] });
      expect(() => parse(source), source).toThrow(SyntaxError);
    }
  });

  it('keeps CSS unicode-range tokens opaque and outside Less arithmetic on the public AST route', () => {
    const source =
      '@font-face { unicode-range: U+??????, U+0???, U+0-7F, U+A5; } .range { values: U+0-7F 1, U+A5; }';
    const document = parse(source);

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'AtRuleBlock',
          name: '@font-face',
          rules: [
            {
              type: 'Declaration',
              name: 'unicode-range',
              value: {
                type: 'List',
                sep: ',',
                value: [
                  { type: 'Keyword', value: 'U+??????', raw: 'U+??????' },
                  { type: 'Keyword', value: 'U+0???', raw: 'U+0???' },
                  { type: 'Keyword', value: 'U+0-7F', raw: 'U+0-7F' },
                  { type: 'Keyword', value: 'U+A5', raw: 'U+A5' }
                ]
              }
            }
          ]
        },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'values',
              value: {
                type: 'List',
                sep: ',',
                value: [
                  [
                    { type: 'Keyword', value: 'U+0-7F', raw: 'U+0-7F' },
                    { type: 'Dimension', raw: '1' }
                  ],
                  { type: 'Keyword', value: 'U+A5', raw: 'U+A5' }
                ]
              }
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '@font-face {\n  unicode-range: U+??????, U+0???, U+0-7F, U+A5;\n}\n.range {\n  values: U+0-7F 1, U+A5;\n}\n'
    );

    /* An operand like any other word: math over it parses, and evaluation reports it (V36). */
    expect(parse('.range { value: U+0-7F + 1; }').rules[0]).toMatchObject({
      rules: [{ value: { type: 'Expression', value: { type: 'Operation', operator: '+', left: { type: 'Keyword', value: 'U+0-7F', raw: 'U+0-7F' }, right: { type: 'Dimension', raw: '1' } } } }]
    });
  });

  it('retains escaped ordinary declaration names and the Less star hack, and reuses the CSS escape-aware ident in value keywords', () => {
    const source = '.card { \\63 olor: red; *zoom: 1; }';
    const cst = parseLessCst(source);
    const document = parse(source);

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: '\\63 olor',
              value: { type: 'Keyword', value: 'red', raw: 'red' }
            },
            {
              type: 'Declaration',
              name: '*zoom',
              value: { type: 'Dimension', raw: '1' }
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.card {\n  \\63 olor: red;\n  *zoom: 1;\n}\n');

    /*
     * A value keyword reuses the CSS escape-aware ident, so an escaped value is
     * one ident (`r\65 d` is `red`) and serializes verbatim, exactly as in CSS.
     */
    expect(parse('a { color: r\\65 d; }')).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            { type: 'Declaration', name: 'color', value: { type: 'Keyword', value: 'r\\65 d', raw: 'r\\65 d' } }
          ]
        }
      ]
    });

    /*
     * `@name: value;` is a variable declaration, and a variable name is a css
     * ident, so its escapes decode (css-syntax-3 §4.3.11): `@\63 olor` is the
     * variable `color` (P40).
     */
    expect(parse('@\\63 olor: red;')).toMatchObject({
      rules: [{ type: 'VariableDeclaration', name: 'color' }]
    });

    for (const invalid of [
      /* A backslash before a newline is not a valid escape. */
      '\\\ncolor: red;',
      '*\\\ncolor: red;'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  it('returns a structural interpolated quoted import target directly', () => {
    const document = parse(
      '@import (less, multiple) "theme-@{name}.css";'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'StyleImport',
          target: {
            type: 'Quoted',
            raw: '"theme-@{name}.css"',
            quote: '"',
            escaped: false,
            interp: {
              type: 'Interpolation',
              parts: [
                { lit: 'theme-' },
                {
                  ref: { type: 'Lookup', kind: 'var', name: 'name', raw: '@name' },
                  unquote: true
                },
                { lit: '.css' }
              ]
            }
          }
        }
      ]
    });
    expect(() => parse('@import "theme-@{name}.css;')).toThrow(SyntaxError);

    /*
     * The same target with a media postlude is a legacy `@import` carrying a
     * media query: it desugars to a `@media screen` wrapper around the compile-
     * time StyleImport (owner 2026-09-02), matching Less 4.x, not rejected.
     */
    expect(parse('@import (less, multiple) "theme-@{name}.css" screen;')).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'AtRuleBlock',
          name: '@media',
          prelude: { type: 'Keyword', value: 'screen', raw: 'screen' },
          rules: [{ type: 'StyleImport', name: '@import', mode: 'import' }]
        }
      ]
    });

    const loaded = [{ type: 'StyleImport', name: '@import', mode: 'import' }];
    expect(parse('@import (less) "theme.less" layer;')).toMatchObject({
      rules: [{ type: 'AtRuleBlock', name: '@layer', prelude: null, rules: loaded }]
    });
    expect(parse('@import (less) "theme.less" layer(a.b) supports(display: grid) print;')).toMatchObject({
      rules: [{
        name: '@media',
        rules: [{ name: '@supports', prelude: { type: 'Block' }, rules: [{ name: '@layer', rules: loaded }] }]
      }]
    });
  });

  /*
   * A string that interpolates is one `Quoted` whose `src` is what the author
   * wrote, so a source replay built from it reads the author's text — never
   * the literal text with every hole emptied (`~"@{x}"` as `~""`).
   */
  it('replays an interpolating string by its authored spelling', () => {
    const reference = parse('.a { b: .m(~"@{x}")[@r]; }').rules[0];
    expect(reference).toMatchObject({ rules: [{ value: { type: 'Reference', raw: '.m(~"@{x}")[@r]' } }] });

    // The Condition's replay (written verbatim when no evaluator is injected).
    expect(JSON.stringify(parse('.a { c: if((~"@{x}" = 0.5), y, n); }'))).toContain('"raw":"~\\"@{x}\\" = 0.5"');
    expect(parse('.a { b: ~"a@{x}b"; c: "a@{x}b"; }').rules[0]).toMatchObject({
      rules: [
        { value: { type: 'Quoted', raw: '~"a@{x}b"', value: 'a@{x}b', escaped: true } },
        { value: { type: 'Quoted', raw: '"a@{x}b"', value: 'a@{x}b', escaped: false } }
      ]
    });
  });

  it('keeps a static-only string slot static: @use, @charset', () => {
    expect(() => parse('@use "a-@{x}.js";')).toThrow();
    expect(() => parse('@x: 8; @charset "UTF-@{x}";')).toThrow(/@charset/u);
  });

  /*
   * Every slot that takes a string takes the one `Quoted`, interpolating or
   * not: a `url()` body, an import target, a `calc()` operand and a keyframes
   * name each receive it and write its spliced content.
   */
  it('reads an interpolating string the same in every slot that takes one', () => {
    const source = '@a: x; @n: kf; @w: 1px;\n'
      + '.u { b: url(~"@{a}/y.png"); c: url(\'@{a}/z.png\'); d: calc(~"@{w}" + 1px); }\n'
      + '@keyframes ~\'@{n}-x\' { from { a: b; } }\n'
      + '@import (css) url("@{a}.css");\n';
    const document = parse(source);
    expect(document.rules[3]).toMatchObject({
      rules: [
        { value: { type: 'Url', value: { type: 'Quoted', escaped: true, interp: { type: 'Interpolation' } } } },
        { value: { type: 'Url', value: { type: 'Quoted', escaped: false, quote: '\'', interp: { type: 'Interpolation' } } } },
        { value: { type: 'FunctionCall', name: 'calc' } }
      ]
    });
    expect(document.rules[4]).toMatchObject({ type: 'AtRuleBlock', prelude: { type: 'Quoted', escaped: true, interp: { type: 'Interpolation' } } });
    expect(serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '@import url("x.css");\n.u {\n  b: url(x/y.png);\n  c: url(\'x/z.png\');\n  d: calc(1px + 1px);\n}\n@keyframes kf-x {\n  from {\n    a: b;\n  }\n}\n'
    );
  });

  it('retains CSS import boundary comments outside the public AST shape', () => {
    const source = '@import /* lead */ "theme.css" /* between */ screen;';
    const document = parse(source);
    const statement = document.rules[0];
    if (statement?.type !== 'AtRuleStatement' || statement.prelude?.type !== 'Sequence') {
      throw new Error('expected a typed CSS import prelude');
    }
    expect(sourceSpanOf(statement)).toBeUndefined();
    expect(valueLayoutOf(statement.prelude)).toEqual([' ']);
    expect(valueBoundaryTriviaOf(statement.prelude)).toMatchObject({
      before: {
        start: source.indexOf(' /* lead */ '),
        end: source.indexOf(' /* lead */ ') + ' /* lead */ '.length
      },
      between: {
        start: source.indexOf(' /* between */ '),
        end: source.indexOf(' /* between */ ') + ' /* between */ '.length
      },
      after: null
    });
  });

  it('does not expose private import offsets as public source provenance', () => {
    const statement = parse('@import "theme.css";').rules[0];
    if (statement?.type !== 'AtRuleStatement') {
      throw new Error('expected a typed CSS import statement');
    }

    expect(sourceSpanOf(statement)).toBeUndefined();
  });

  it('distinguishes the target-tail boundary from trivia inside a typed tail', () => {
    const source = '@import "theme.css" /* boundary */ (color: /* inside */ red);';
    const statement = parse(source).rules[0];
    if (statement?.type !== 'AtRuleStatement' || statement.prelude?.type !== 'Sequence') {
      throw new Error('expected a typed CSS import prelude');
    }
    const start = source.indexOf(' /* boundary */ ');

    expect(valueBoundaryTriviaOf(statement.prelude)).toMatchObject({
      before: null,
      between: { start, end: start + ' /* boundary */ '.length },
      after: null
    });
  });

  it('retains an inner-only typed-tail boundary and selects typed emission', () => {
    const source = '@import "theme.css" (color: /* inside */ @x);';
    const statement = parse(source).rules[0];
    if (statement?.type !== 'AtRuleStatement' || statement.prelude?.type !== 'Sequence') {
      throw new Error('expected a typed CSS import prelude');
    }
    const tail = statement.prelude.parts[1];
    if (tail?.type !== 'Block' || !('type' in tail.value)
      || tail.value.type !== 'Operation') {
      throw new Error('expected a typed import query operation');
    }
    const start = source.indexOf('/* inside */');

    expect(valueBoundaryTriviaOf(statement.prelude)).toMatchObject({
      before: null,
      between: null,
      after: null
    });

    /* The boundary is the whole authored run after the `:`, its padding included. */
    expect(valueBoundaryTriviaOf(tail.value)).toMatchObject({
      between: { start: start - 1, end: start + '/* inside */ '.length }
    });
  });

  it('retains a target-only CSS import trailing comment as boundary trivia', () => {
    const source = '@import "theme.css" /* trail */;';
    const document = parse(source);
    const statement = document.rules[0];
    if (statement?.type !== 'AtRuleStatement' || statement.prelude?.type !== 'Quoted') {
      throw new Error('expected a target-only CSS import prelude');
    }
    const start = source.indexOf(' /* trail */');

    expect(valueBoundaryTriviaOf(statement.prelude)).toMatchObject({
      before: null,
      between: null,
      after: { start, end: start + ' /* trail */'.length }
    });
  });

  it('returns and renders one complete interpolated import tail directly', () => {
    const document = parse('@media: print; @import "theme.css" @{media};');

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'media' },
        {
          type: 'AtRuleStatement',
          name: '@import',
          prelude: {
            type: 'Sequence',
            parts: [
              { type: 'Quoted', value: 'theme.css' },
              {
                type: 'Interpolation',
                parts: [
                  {
                    ref: {
                      type: 'Lookup', kind: 'var',
                      name: 'media',
                      raw: '@media',
                      scope: 'scoped'
                    },
                    unquote: true
                  }
                ]
              }
            ]
          }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('@import "theme.css" print;\n');

    /*
     * The identical tail on a compile-time import desugars to a `@media`
     * wrapper (owner 2026-09-02): `@{media}` becomes the media prelude and the
     * compile-time StyleImport is its body.
     */
    expect(parse('@import "theme.less" @{media};')).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'AtRuleBlock',
          name: '@media',
          prelude: { type: 'Interpolation' },
          rules: [{ type: 'StyleImport', name: '@import', target: { type: 'Quoted', value: 'theme.less' } }]
        }
      ]
    });

    /*
     * The tail is the CSS base's media query list, whose terms may stand side by
     * side with no connective, so an interpolation beside a type is one list, as
     * in css. What is glued is one identifier (css-syntax-3 §4.3.11), so it is one term.
     */
    for (const [source, css] of [
      ['@media: print; @import "theme.css" @{media} screen;', '@import "theme.css" print screen;\n'],
      ['@media: print; @import "theme.css" screen @{media};', '@import "theme.css" screen print;\n'],
      ['@media: print; @print: tv; @import "theme.css" @{media}@{print};', '@import "theme.css" printtv;\n']
    ]) {
      expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css, source).toBe(css);
    }
  });

  it('returns and evaluates a variable-bearing import query tail directly', () => {
    const document = parse(
      '@var: 100px; @import url("//ha.com/file.css") (min-width:@var);'
    );

    expect(document).toMatchObject({
      rules: [
        { type: 'VariableDeclaration', name: 'var' },
        {
          type: 'AtRuleStatement',
          name: '@import',
          prelude: {
            type: 'Sequence',
            parts: [
              {
                type: 'Url',
                value: { type: 'Quoted', value: '//ha.com/file.css' }
              },
              {
                type: 'Block',
                delimiter: 'paren',
                value: { type: 'Operation', operator: ':' }
              }
            ]
          }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('@import url("//ha.com/file.css") (min-width: 100px);\n');
  });

  it('desugars a legacy compile-time @import with a media query into a @media wrapper', () => {
    /*
     * `(inline)` makes this compile-time; `(min-width:600px)` is a parenthesized
     * media feature, parsed by the `@media` query grammar (ledger P35). Owner
     * 2026-09-02: the legacy `@import` form
     * wraps the postlude-free StyleImport in `@media <query>`, matching Less 4.x.
     */
    expect(parse('@import (inline) url("x.css") (min-width:600px);')).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'AtRuleBlock',
          name: '@media',
          prelude: {
            type: 'Block',
            delimiter: 'paren',
            value: { type: 'Operation', operator: ':', left: { raw: 'min-width' }, right: { raw: '600px' } }
          },
          rules: [
            {
              type: 'StyleImport',
              name: '@import',
              mode: 'import',
              target: { type: 'Url', value: { type: 'Quoted', value: 'x.css' } },
              options: { type: 'List', value: [{ type: 'Any', value: 'inline', raw: 'inline' }] }
            }
          ]
        }
      ]
    });

    /* The conditions have one order (css-cascade-5 §2), so there is one nesting of blocks. */
    expect(() => parse('@import (inline) url("x.css") screen supports(display: flex);'))
      .toThrow(LessImportPostludeError);
  });

  it('renders public typed interpolation in dynamic URL, import, and block-header positions', () => {
    const source =
      '@asset: icons; @theme: theme; @query: screen; @condition: "(display: grid)"; @animation: fade; .asset { image: url(@asset/path.svg); template: url(@{theme}/icon.svg); } @import url(@{theme}.css); @media @{query} { .media { color: red; } } @supports @{condition} { .supports { display: grid; } } @keyframes @{animation} { from { opacity: 0; } }';
    const document = parse(source);

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'asset' },
        { type: 'VariableDeclaration', name: 'theme' },
        { type: 'VariableDeclaration', name: 'query' },
        { type: 'VariableDeclaration', name: 'condition' },
        { type: 'VariableDeclaration', name: 'animation' },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'image',
              value: { type: 'Url', value: { type: 'Interpolation' } }
            },
            {
              type: 'Declaration',
              name: 'template',
              value: { type: 'Url', value: { type: 'Interpolation' } }
            }
          ]
        },
        {
          type: 'AtRuleStatement',
          name: '@import',
          prelude: { type: 'Url', value: { type: 'Interpolation' } }
        },
        {
          type: 'AtRuleBlock',
          name: '@media',
          prelude: { type: 'Interpolation' }
        },
        {
          type: 'AtRuleBlock',
          name: '@supports',
          prelude: { type: 'Interpolation' }
        },
        {
          type: 'AtRuleBlock',
          name: '@keyframes',
          prelude: { type: 'Interpolation' }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '@import url(theme.css);\n.asset {\n  image: url(icons/path.svg);\n  template: url(theme/icon.svg);\n}\n@media screen {\n  .media {\n    color: red;\n  }\n}\n@supports (display: grid) {\n  .supports {\n    display: grid;\n  }\n}\n@keyframes fade {\n  from {\n    opacity: 0;\n  }\n}\n'
    );

    /*
     * `@container @a` is the bare-variable diagnostic, and its advice is
     * `@{a}`, so the interpolated container name parses as a static one does
     * (jess#319).
     */
    expect(
      serialize(parse('@query: card; @container @{query} { .c { color: red; } }'), { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('@container card {\n  .c {\n    color: red;\n  }\n}\n');

    expect(
      serialize(parse('@query: tv; @media @{query} screen { .media { color: red; } }'), { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('@media tv screen {\n  .media {\n    color: red;\n  }\n}\n');

    /* An unknown at-rule's prelude interpolates `@{…}` (ledger P2). */
    expect(
      serialize(parse('@query: card; @custom @{query} { .m { color: red; } } @custom foo@{query}; @custom foo @{query};'), { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('@custom card {\n  .m {\n    color: red;\n  }\n}\n@custom foocard;\n@custom foo card;\n');
  });

  it('keeps invalid interpolation-shaped quoted import text literal', () => {
    for (const source of [
      '@import "theme-@{bad.}.css";',
      '@import "theme-@{ x }.css";',
      '@import "theme-@{}.css";'
    ]) {
      expect(parse(source)).toMatchObject({
        rules: [{ type: 'AtRuleStatement', name: '@import', prelude: { type: 'Quoted' } }]
      });
    }
  });

  it('returns a structural custom-property interpolation and a final declaration without a semicolon', () => {
    const document = parse(
      '@name: accent; .card { --theme: pre-@{name}; color: red }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'name' },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: '--theme',
              value: {
                type: 'Interpolation',
                parts: [
                  { lit: 'pre-' },
                  {
                    ref: { type: 'Lookup', kind: 'var', name: 'name', raw: '@name' },
                    unquote: true
                  }
                ]
              }
            },
            {
              type: 'Declaration',
              name: 'color',
              value: { type: 'Keyword', value: 'red', raw: 'red' }
            }
          ]
        }
      ]
    });
  });

  it('renders a detached-ruleset binding and call from the public AST route', () => {
    const document = parse(
      '@theme: { ; @accent: blue; color: @accent; ; };\n.card { @theme(); }'
    );

    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.card {\n  color: blue;\n}\n');
  });

  it('returns and renders full detached-ruleset and each callback bodies from the public AST route', () => {
    const document = parse(
      '@theme: { .nested { color: red; } @media screen { .media { color: blue; } } .tone() { color: green; } each(1 2, { .item { order: @value; } }); }; .card { @theme(); } each(3 4, .(@entry) { .entry { order: @entry; } });'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'VariableDeclaration',
          value: {
            type: 'AnonymousMixin',
            rules: [
              { type: 'Ruleset' },
              { type: 'AtRuleBlock' },
              { type: 'MixinDefinition' },
              { type: 'For' }
            ]
          }
        },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Reference',
              base: { type: 'Lookup', kind: 'var' },
              steps: [{ type: 'Call', args: [] }]
            }
          ]
        },
        { type: 'For', rules: [{ type: 'Ruleset' }] }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.card .nested {\n  color: red;\n}\n@media screen {\n  .card .media {\n    color: blue;\n  }\n}\n.card .item {\n  order: 1;\n  order: 2;\n}\n.entry {\n  order: 3;\n}\n.entry {\n  order: 4;\n}\n'
    );
  });

  it('iterates a flat static mixin call through the existing public For evaluator path', () => {
    const source =
      '.values() { first: red; second: blue; } each(.values(), .(@value, @key) { .item { value: @value; key: @key; } });';
    const document = parse(source);

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'MixinDefinition', name: '.values' },
        {
          type: 'For',
          iterable: { type: 'MixinCall', name: '.values', args: [], path: [] },
          binding: { kind: 'comma', names: ['value', 'key', undefined] }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.item {\n  value: red;\n  key: first;\n}\n.item {\n  value: blue;\n  key: second;\n}\n'
    );
    for (const source of ['each(.@{name}(), { .item { value: @value; } });']) {
      expect(() => parse(source), source).toThrow(SyntaxError);
    }
  });

  it('iterates a static namespaced mixin call through the existing MixinCall path evaluator', () => {
    const source =
      '.library { .values() { first: red; second: blue; } } each(.library > .values(), .(@value, @key) { .item { value: @value; key: @key; } });';
    const document = parse(source);

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'Ruleset', rules: [{ type: 'MixinDefinition', name: '.values' }] },
        {
          type: 'For',
          iterable: {
            type: 'MixinCall',
            name: '.values',
            args: [],
            path: [{ combinator: ' ', selector: '.library' }]
          },
          binding: { kind: 'comma', names: ['value', 'key', undefined] }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.item {\n  value: red;\n  key: first;\n}\n.item {\n  value: blue;\n  key: second;\n}\n'
    );
    for (const invalid of [
      'each(.library > .@{name}(), { .item { value: @value; } });',
      'each(.library > .values() !important, { .item { value: @value; } });',
      'each(.library > .values();, { .item { value: @value; } });'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  it('binds a flat static mixin call as an existing callable declaration map', () => {
    const source =
      '.make-map() { tone: blue; } @map: .make-map(); .lookup { color: @map[tone]; } .call { @map(); }';
    const document = parse(source);

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'MixinDefinition', name: '.make-map' },
        {
          type: 'VariableDeclaration',
          name: 'map',
          value: {
            type: 'MixinCall',
            name: '.make-map',
            args: [],
            path: [],
            important: false
          }
        },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              value: {
                type: 'Reference',
                base: { type: 'Lookup', kind: 'var', name: 'map', raw: '@map' },
                steps: [{ type: 'LookupStep', kind: 'prop' }]
              }
            }
          ]
        },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Reference',
              base: {
                type: 'Lookup', kind: 'var',
                name: 'map',
                raw: '@map',
                scope: 'scoped'
              },
              steps: [{ type: 'Call', args: [] }]
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.lookup {\n  color: blue;\n}\n.call {\n  tone: blue;\n}\n');

    /*
     * A namespaced mixin call is a valid Less value: it carries the same
     * callable declaration map as the flat form, with its namespace path.
     */
    const namespaced = parse(
      '.library { .make-map() { tone: blue; } } @map: .library > .make-map(); .lookup { color: @map[tone]; } .call { @map(); }'
    );
    expect(namespaced.rules[0]).toMatchObject({
      type: 'Ruleset',
      rules: [{ type: 'MixinDefinition', name: '.make-map' }]
    });
    expect(namespaced.rules[1]).toMatchObject({
      type: 'VariableDeclaration',
      name: 'map',
      value: {
        type: 'MixinCall',
        name: '.make-map',
        args: [],
        path: [{ combinator: ' ', selector: '.library' }],
        important: false
      }
    });
    expect(
      serialize(namespaced, { evaluator: buildEvaluator(makeLessRegistry()) })
        .css
    ).toBe('.lookup {\n  color: blue;\n}\n.call {\n  tone: blue;\n}\n');

    /* A priority marks the call, flat or namespaced (tests-config/namespacing/namespacing-5.less). */
    for (const source of ['@map: .make-map() !important;', '@map: .make-map() ! important;']) {
      expect(parse(source).rules[0]).toMatchObject({
        type: 'VariableDeclaration',
        value: { type: 'MixinCall', name: '.make-map', path: [], important: true }
      });
    }
  });

  it('lowers empty Less namespace access to the existing final bracket index', () => {
    const document = parse(
      '.library { .answer() { value: blue; } } .out { value: .library.answer[]; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'Ruleset' },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'value',
              value: {
                type: 'Reference',
                base: {
                  type: 'MixinCall',
                  name: '.answer',
                  path: [{ combinator: ' ', selector: '.library' }],
                  args: []
                },
                steps: [{ type: 'LookupStep', kind: 'index', name: -1 }],
                raw: '.library .answer[-1]'
              }
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.out {\n  value: blue;\n}\n');
  });

  it('retains and renders typed static keyframes from detached-ruleset and each callback bodies', () => {
    const source =
      '@theme: { @keyframes fade { from { opacity: 0; } } }; .host { @theme(); } each(1, { @-webkit-keyframes "slide" { 50% { opacity: @value; } } });';
    const document = parse(source);

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'VariableDeclaration',
          value: {
            type: 'AnonymousMixin',
            rules: [
              {
                type: 'AtRuleBlock',
                name: '@keyframes',
                rules: [{ type: 'Ruleset' }]
              }
            ]
          }
        },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Reference',
              base: { type: 'Lookup', kind: 'var' },
              steps: [{ type: 'Call', args: [] }]
            }
          ]
        },
        {
          type: 'For',
          rules: [
            {
              type: 'AtRuleBlock',
              name: '@-webkit-keyframes',
              prelude: { type: 'Quoted', value: 'slide' },
              rules: [{ type: 'Ruleset' }]
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '@keyframes fade {\n  from {\n    opacity: 0;\n  }\n}\n@-webkit-keyframes "slide" {\n  50% {\n    opacity: 1;\n  }\n}\n'
    );
    expect(() =>
      parse('each(1, { @keyframes @name { from { opacity: 0; } } });')
    ).toThrow(SyntaxError);
  });

  it('retains a detached-ruleset call inside a parameterized keyframes body', () => {
    const document = parse(
      '.frames(@name) { @keyframes @{name} { @rules(); } @rules: { from { opacity: 1; } }; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'MixinDefinition',
          rules: [
            {
              type: 'AtRuleBlock',
              name: '@keyframes',
              prelude: { type: 'Interpolation' },
              rules: [{ type: 'Reference' }]
            },
            { type: 'VariableDeclaration', name: 'rules' }
          ]
        }
      ]
    });
  });

  it('unquotes a static escaped keyframe name through public parse', () => {
    const document = parse('@keyframes ~"spin" { from { opacity: 0; } }');
    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'AtRuleBlock',
          name: '@keyframes',
          prelude: {
            type: 'Quoted',
            raw: '~"spin"',
            value: 'spin',
            escaped: true
          }
        }
      ]
    });
    expect(serialize(document).css).toBe(
      '@keyframes spin {\n  from {\n    opacity: 0;\n  }\n}\n'
    );
  });

  it('discards empty statements while retaining simple and named each callback bodies on the public route', () => {
    const document = parse(
      'each(1, { ; .simple { order: @value; } ; }); each(2, .(@entry) { ; .named { order: @entry; } ; });'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'For',
          binding: { kind: 'comma', names: ['value', 'key', 'index'] },
          rules: [{ type: 'Ruleset' }]
        },
        {
          type: 'For',
          binding: { kind: 'single', name: 'entry' },
          rules: [{ type: 'Ruleset' }]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.simple {\n  order: 1;\n}\n.named {\n  order: 2;\n}\n');
  });

  it('returns and evaluates a typed indirect variable from the public Stylesheet route', () => {
    const document = parse('@name: tone; @tone: red; .card { color: @@name; }');

    expect(bare(document)).toEqual({
      type: 'Stylesheet',
      rules: [
        {
          type: 'VariableDeclaration',
          name: 'name',
          value: { type: 'Keyword', value: 'tone', raw: 'tone' },
          write: { mode: 'declare' }
        },
        {
          type: 'VariableDeclaration',
          name: 'tone',
          value: { type: 'Keyword', value: 'red', raw: 'red' },
          write: { mode: 'declare' }
        },
        {
          type: 'Ruleset',
          selector: {
            type: 'SelectorList',
            selectors: [
              simpleSelector('.card')
            ]
          },
          rules: [
            {
              type: 'Declaration',
              name: 'color',
              merge: null,
              important: false,

              /*
               * `@@name` is one `Lookup` whose NAME is another `Lookup` — the
               * shape that retires the separate `VarIndirect` kind, which
               * existed only because a name could not be a node.
               */
              value: {
                type: 'Lookup', kind: 'var',
                name: {
                  type: 'Lookup', kind: 'var',
                  name: 'name',
                  raw: '@name',
                  scope: 'scoped'
                },
                raw: '@@name',
                scope: 'scoped'
              }
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.card {\n  color: red;\n}\n');
  });

  it('returns and renders interpolated selector tokens through the public Stylesheet route', () => {
    const document = parse(
      '@name: card; @state: active; .@{name}-item, #tone-@{state} { color: red; &.@{state} { color: blue; } }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'name' },
        { type: 'VariableDeclaration', name: 'state' },
        {
          type: 'Ruleset',
          selector: {
            selectors: [
              simpleSelector(null, { interp: { type: 'Interpolation' } }),
              simpleSelector(null, { interp: { type: 'Interpolation' } })
            ]
          }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.card-item,\n#tone-active {\n  color: red;\n}\n:is(.card-item, #tone-active).active {\n  color: blue;\n}\n'
    );
    for (const invalid of [
      '. @{name}-item { color: red; }'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  it('returns and renders adjacent captured and quoted selector interpolation through the public route', () => {
    const source =
      '@cap-a: selector(.a, .b); @cap-b: selector(.c, .d); @quoted-a: ~".a, .b"; @quoted-b: ~".c, .d"; @{cap-a}@{cap-b}, @{quoted-a}@{quoted-b} { color: red; }';
    const document = parse(source);

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {},
        {},
        {},
        {},
        {
          type: 'Ruleset',
          selector: {
            selectors: [
              simpleSelector(null, {
                interp: {
                  type: 'Interpolation',
                  parts: [
                    {
                      ref: { type: 'Lookup', kind: 'var', name: 'cap-a', raw: '@cap-a' },
                      unquote: true
                    },
                    {
                      ref: { type: 'Lookup', kind: 'var', name: 'cap-b', raw: '@cap-b' },
                      unquote: true
                    }
                  ]
                }
              }),
              simpleSelector(null, {
                interp: {
                  type: 'Interpolation',
                  parts: [
                    {
                      ref: {
                        type: 'Lookup', kind: 'var',
                        name: 'quoted-a'
                      },
                      unquote: true
                    },
                    {
                      ref: {
                        type: 'Lookup', kind: 'var',
                        name: 'quoted-b'
                      },
                      unquote: true
                    }
                  ]
                }
              })
            ]
          }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      ':is(.a, .b):is(.c, .d),\n.a, .b.c, .d {\n  color: red;\n}\n'
    );
  });

  it('returns and renders glued parent-suffix selector interpolation through nesting', () => {
    const document = parse(
      '@suffix: active; @left: x; @right: y; .button { &-@{suffix}, &@{left}-@{right} { color: red; } }'
    );

    expect(document).toMatchObject({
      rules: [
        { type: 'VariableDeclaration' },
        { type: 'VariableDeclaration' },
        { type: 'VariableDeclaration' },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Ruleset',
              selector: {
                selectors: [
                  simpleSelector(null, { interp: { type: 'Interpolation' } }),
                  simpleSelector(null, { interp: { type: 'Interpolation' } })
                ]
              }
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.button-active,\n.buttonx-y {\n  color: red;\n}\n');
    expect(() => parse('.button { &(1) { color: red; } }')).toThrow(
      SyntaxError
    );
  });

  it('returns and evaluates an ordinary typed property reference without treating it as an accessor', () => {
    const source = '.card { color: red; border-color: $color; }';
    const cst = parseLessCst(source);
    const document = parse(source);

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'color',
              value: { type: 'Keyword', value: 'red', raw: 'red' }
            },
            {
              type: 'Declaration',
              name: 'border-color',
              value: {
                type: 'Lookup', kind: 'prop',
                name: 'color',
                raw: '$color'
              }
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.card {\n  color: red;\n  border-color: red;\n}\n');
  });

  it('keeps an ordinary property reference glued and does not widen it into map access', () => {
    for (const source of [
      '.card { border-color: $ color; }',
      '.card { border-color: $color[shade]; }'
    ]) {
      expect(() => parse(source), source).toThrow(SyntaxError);
    }
  });

  it('constructs a variable-keyed map accessor with a hyphenated Less variable name', () => {
    const document = parse(
      '@varToGet: default-color; .foo { color: @defaults[@default-color]; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'VariableDeclaration',
          name: 'varToGet',
          value: { type: 'Keyword', value: 'default-color', raw: 'default-color' }
        },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              value: {
                type: 'Reference',
                base: {
                  type: 'Lookup', kind: 'var',
                  name: 'defaults',
                  raw: '@defaults',
                  scope: 'scoped'
                },
                steps: [
                  {
                    type: 'LookupStep', name: 'default-color',
                    kind: 'var'
                  }
                ],
                raw: '@defaults[@default-color]'
              }
            }
          ]
        }
      ]
    });
  });

  it('constructs an indirect-variable map key without reparsing its source spelling', () => {
    const document = parse(
      '@key: default-color; .foo { color: @defaults[@@key]; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'key' },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              value: {
                type: 'Reference',
                raw: '@defaults[@@key]',
                steps: [
                  {
                    type: 'LookupStep', kind: 'var',
                    name: {
                      type: 'Lookup', kind: 'var',
                      name: {
                        type: 'Lookup', kind: 'var',
                        name: 'key',
                        raw: '@key',
                        scope: 'scoped' }
                    }
                  }
                ]
              }
            }
          ]
        }
      ]
    });
  });

  it('returns and evaluates typed Less arithmetic from the public Stylesheet route', () => {
    const document = parse(
      '@a: 2; .math { sum: 1 + 2 * 3; grouped: (1 + 2) * 3; neg: -(@a + 1); signed: -2px + 3px; unarySpace: - @a; ratio: 12px / 1.5; calc: calc(100% - (20px / 2)); }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'a' },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'sum',
              value: { type: 'Expression', value: { type: 'Operation', operator: '+' } }
            },
            {
              type: 'Declaration',
              name: 'grouped',
              value: { type: 'Expression', value: { type: 'Operation', operator: '*' } }
            },
            {
              type: 'Declaration',
              name: 'neg',
              value: { type: 'Expression', value: { type: 'Operation', operator: '*' } }
            },
            {
              type: 'Declaration',
              name: 'signed',
              value: { type: 'Expression', value: { type: 'Operation', operator: '+' } }
            },
            {
              type: 'Declaration',
              name: 'unarySpace',
              value: [
                { type: 'Keyword', value: '-', raw: '-' },
                { type: 'Lookup', kind: 'var', name: 'a', raw: '@a', scope: 'scoped' }
              ]
            },
            {
              type: 'Declaration',
              name: 'ratio',
              value: {
                type: 'List',
                sep: '/',
                value: [
                  { type: 'Dimension', raw: '12px' },
                  { type: 'Dimension', raw: '1.5' }
                ]
              }
            },
            {
              type: 'Declaration',
              name: 'calc',
              value: { type: 'FunctionCall', name: 'calc' }
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.math {\n  sum: 7;\n  grouped: 9;\n  neg: -3;\n  signed: 1px;\n  unarySpace: - 2;\n  ratio: 12px / 1.5;\n  calc: calc(100% - (20px / 2));\n}\n'
    );
  });

  it('evaluates comment-aware Less product operators on the public Stylesheet route', () => {
    const document = parse(
      '.math { product: 2 * // factor\n 3; modulo: 7 // divisor\n % 3; }'
    );
    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'product',
              value: { type: 'Expression', value: { type: 'Operation', operator: '*' } }
            },
            {
              type: 'Declaration',
              name: 'modulo',
              value: { type: 'Expression', value: { type: 'Operation', operator: '%' } }
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.math {\n  product: 6;\n  modulo: 1;\n}\n');

    /* A `*` with no operand after it parses (P45) as a delim (DESIGN-DECISIONS-NOTES § P45, agent judgment). */
    expect(parse('.math { product: 2 * // missing operand\n; }').rules[0]).toMatchObject({
      rules: [{ name: 'product', value: [{ type: 'Dimension', raw: '2' }, { type: 'Any', value: '*', raw: '*' }] }]
    });
  });

  it('returns and evaluates deprecated Less percent-format calls through the public route', () => {
    const document = parse('.card { text: %("hello %s", "world"); }');
    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              value: { type: 'FunctionCall', name: '%' }
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.card {\n  text: "hello world";\n}\n');

    const escaped = parse('.card { text: %(~"hello %s", "world"); }');
    expect(
      serialize(escaped, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.card {\n  text: hello world;\n}\n');
  });

  it('returns static attribute selectors from the public Stylesheet route', () => {
    const document = parse(
      '.card[data-state][role=button][title="Save" i] { color: red; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          selector: {
            type: 'SelectorList',
            selectors: [
              compoundComplex(
                simpleSelector('.card'),
                simpleSelector('[data-state]'),
                simpleSelector('[role=button]'),
                simpleSelector('[title="Save" i]')
              )
            ]
          }
        }
      ]
    });
  });

  it('returns static namespace attribute selectors from the public Stylesheet route', () => {
    const document = parse(
      '.card[svg|role=button][*|data-state][|title="Save" i] { color: red; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          selector: {
            type: 'SelectorList',
            selectors: [
              compoundComplex(
                simpleSelector('.card'),
                simpleSelector('[svg|role=button]'),
                simpleSelector('[*|data-state]'),
                simpleSelector('[|title="Save" i]')
              )
            ]
          }
        }
      ]
    });
  });

  it('returns and evaluates interpolated attribute selectors through the public route', () => {
    const document = parse(
      '@field: state; @value: active; @name: role; @quoted: button; .card[data-@{field}=@{value}][svg|@{name}="@{quoted}"] { color: red; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'field' },
        { type: 'VariableDeclaration', name: 'value' },
        { type: 'VariableDeclaration', name: 'name' },
        { type: 'VariableDeclaration', name: 'quoted' },
        {
          type: 'Ruleset',
          selector: {
            selectors: [
              compoundComplex(
                simpleSelector('.card'),
                simpleSelector(null, {
                  interp: {
                    type: 'Interpolation',
                    parts: [
                      { lit: '[data-' },
                      { ref: { type: 'Lookup', kind: 'var', name: 'field', raw: '@field' } },
                      { lit: '=' },
                      { ref: { type: 'Lookup', kind: 'var', name: 'value', raw: '@value' } },
                      { lit: ']' }
                    ]
                  }
                }),
                simpleSelector(null, {
                  interp: {
                    type: 'Interpolation',
                    parts: [
                      { lit: '[svg|' },
                      { ref: { type: 'Lookup', kind: 'var', name: 'name', raw: '@name' } },
                      { lit: '="' },
                      {
                        ref: { type: 'Lookup', kind: 'var', name: 'quoted', raw: '@quoted' }
                      },
                      { lit: '"]' }
                    ]
                  }
                })
              )
            ]
          }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.card[data-state=active][svg|role="button"] {\n  color: red;\n}\n');

    for (const invalid of ['.card[@{ spaced }=button] { color: red; }']) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }

    // `${…}` property interpolation is admitted in attribute selectors just like `@{…}`.
    expect(() => parse('.card[${name}=button] { color: red; }')).not.toThrow();
  });

  it('returns static namespace type selectors as one SimpleSelector from the public Stylesheet route', () => {
    const document = parse('svg|a, *|a, |a, svg|* { color: red; }');

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          selector: {
            type: 'SelectorList',
            selectors: [
              simpleComplex('svg|a'),
              simpleComplex('*|a'),
              simpleComplex('|a'),
              simpleComplex('svg|*')
            ]
          }
        }
      ]
    });
  });

  it('returns and renders static selector-valued functional pseudos from the public route', () => {
    const document = parse(
      '.card:not(.disabled):has(.child > .grandchild) { color: red; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          selector: {
            selectors: [
              compoundComplex(
                simpleSelector('.card'),
                {
                  type: 'PseudoSelector',
                  name: ':not',
                  text: null,
                  crossable: false
                },
                {
                  type: 'PseudoSelector',
                  name: ':has',
                  text: null,
                  crossable: false
                }
              )
            ]
          }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.card:not(.disabled):has(.child > .grandchild) {\n  color: red;\n}\n'
    );
  });

  it('returns and renders static non-selector functional pseudos from the public route', () => {
    const document = parse(
      '.card:lang(en-US)::part(icon):state(foo[bar]) { color: red; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          selector: {
            selectors: [
              compoundComplex(
                simpleSelector('.card'),
                { type: 'PseudoSelector', name: ':lang', text: null, arg: { type: 'List', value: [{ type: 'Keyword', value: 'en-US', raw: 'en-US' }] } },
                simpleSelector('::part(icon)'),
                simpleSelector(':state(foo[bar])')
              )
            ]
          }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.card:lang(en-US)::part(icon):state(foo[bar]) {\n  color: red;\n}\n'
    );
    for (const source of [
      /*
       * Less splices these as opaque text blobs; jess keeps pseudo arguments
       * structural and rejects them instead. Intentional divergence.
       */
      '.card:lang(@locale) { color: red; }',
      '.card:lang(@@locale) { color: red; }',
      '.card:nth-of-type(2n of .item) { color: red; }',
      '.card:nth-child { color: red; }'
    ]) {
      expect(() => parse(source), source).toThrow(SyntaxError);
    }

    /*
     * The nth-name boundary must span the FULL ident-continue set of
     * css-syntax-3 §4.3.11, which admits every code point >= U+0080. A boundary
     * narrower than that succeeds on `:nth-childé`, which reclassifies a plain
     * identifier as an nth name, excludes it from the keyword-pseudo arm and
     * then rejects it for lacking an immediate `(` — turning valid CSS into a
     * parse error. These are ordinary pseudos that merely share an nth prefix.
     */
    for (const source of [
      '.card:nth-childé(2n) { color: red; }',
      '.card:nth-child中(2n) { color: red; }',
      '.card:nth-of-typeé(2n) { color: red; }',
      '.card:nth-last-childé(2n) { color: red; }',
      '.card:nth-childé { color: red; }'
    ]) {
      expect(() => parse(source), source).not.toThrow();
    }

    /*
     * An `@{…}` argument is structural in Less too, so it round-trips as one
     * interpolation-backed selector token rather than being rejected.
     */
    expect(parse('.card:lang(@{locale}) { color: red; }')).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          selector: {
            selectors: [
              compoundComplex(
                simpleSelector('.card'),
                simpleSelector(null, {
                  interp: {
                    parts: [
                      { lit: ':lang(' },
                      { ref: { name: 'locale' } },
                      { lit: ')' }
                    ]
                  }
                })
              )
            ]
          }
        }
      ]
    });
  });

  it('returns and renders bounded typed static @supports conditions from the public route', () => {
    const document = parse(
      '@supports ((display: grid) or (color: red)) and (hover) { .card { color: red; } }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'AtRuleBlock',
          name: '@supports',
          prelude: {
            type: 'Sequence',
            parts: [
              {
                type: 'Block',
                delimiter: 'paren',
                value: { type: 'Sequence' }
              },
              { type: 'Keyword', value: 'and', raw: 'and' },
              {
                type: 'Block',
                delimiter: 'paren',
                value: { type: 'Keyword', value: 'hover', raw: 'hover' }
              }
            ]
          }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '@supports ((display: grid) or (color: red)) and (hover) {\n  .card {\n    color: red;\n  }\n}\n'
    );
  });

  /*
   * `@media` reads the CSS base's media query list: valid CSS the Less copy
   * rejected or rewrote parses and writes as written. A glued `and(` is a
   * function token (css-syntax-3 §4.3.4), a `<general-enclosed>` term, so it
   * keeps its spelling instead of becoming `and (color)`.
   */
  it.each([
    ['@media (foo: bar baz) { a { b: c; } }', '@media (foo: bar baz) {\n  a {\n    b: c;\n  }\n}\n'],
    ['@media ((a) and (b c)) { a { b: c; } }', '@media ((a) and (b c)) {\n  a {\n    b: c;\n  }\n}\n'],
    ['@media screen and(color) { a { b: c; } }', '@media screen and(color) {\n  a {\n    b: c;\n  }\n}\n'],
    ['@media (min-width:1px)and(max-width:2px) { a { b: c; } }', '@media (min-width: 1px) and(max-width:2px) {\n  a {\n    b: c;\n  }\n}\n'],
    ['@media screen print { a { b: c; } }', '@media screen print {\n  a {\n    b: c;\n  }\n}\n']
  ])('writes the CSS media query %j as written', (source, css) => {
    expect(serialize(parse(source)).css).toBe(css);
  });

  /* Media Queries excludes `layer` from `<media-type>` (it is `@import`'s keyword); the CSS base rejects it too. */
  it('rejects `layer` as a media type', () => {
    expect(() => parse('@media layer { a { b: c; } }')).toThrow();
  });

  it('returns and renders structural media/container query preludes from the public route', () => {
    const document = parse(
      '@limit: 40rem; @media only screen and (min-width: @limit), print { .card { color: red; } } @container sidebar (400px < width < @limit) { .card { color: blue; } }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'limit' },
        {
          type: 'AtRuleBlock',
          name: '@media',
          prelude: {
            type: 'List',
            sep: ',',
            value: [
              {
                type: 'Sequence',
                parts: [
                  { type: 'Keyword', value: 'only', raw: 'only' },
                  { type: 'Keyword', value: 'screen', raw: 'screen' },
                  { type: 'Keyword', value: 'and', raw: 'and' },
                  {
                    type: 'Block',
                    delimiter: 'paren',
                    value: { type: 'Operation', operator: ':' }
                  }
                ]
              },
              { type: 'Keyword', value: 'print', raw: 'print' }
            ]
          }
        },
        {
          type: 'AtRuleBlock',
          name: '@container',
          prelude: {
            type: 'Sequence',
            parts: [
              { type: 'Keyword', value: 'sidebar', raw: 'sidebar' },
              {
                type: 'Block',
                delimiter: 'paren',
                value: { type: 'Operation', operator: '<' }
              }
            ]
          }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '@media only screen and (min-width: 40rem), print {\n  .card {\n    color: red;\n  }\n}\n@container sidebar (400px < width < 40rem) {\n  .card {\n    color: blue;\n  }\n}\n'
    );

    /* A function the container grammar does not define is `<general-enclosed>`, written as authored, as in css (ledger N17). */
    expect(serialize(parse('@container selector(.card) { .card { color: red; } }')).css)
      .toBe('@container selector(.card) {\n  .card {\n    color: red;\n  }\n}\n');

    /* A media type and a group side by side are one media query list, as in css and lessc 4.9.1. */
    expect(serialize(parse('@media screen (width > 10px) { .card { color: red; } }')).css)
      .toBe('@media screen (width > 10px) {\n  .card {\n    color: red;\n  }\n}\n');
  });

  it('accepts unknown CSS block at-rules as opaque blocks on the public Less route', () => {
    const source = '@future {!!:foo > ; > ?bar}';
    const cst = parseLessCst(source);
    const document = parse(source);

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'UnknownAtRuleBlock',
          name: '@future',
          prelude: null,
          rawBody: '!!:foo > ; > ?bar'
        }
      ]
    });
    expect(serialize(document).css).toBe('@future {!!:foo > ; > ?bar}\n');
  });

  it('rejects removed bare at-variable prelude interpolation with a targeted parser error', () => {
    for (const source of [
      '@media @q { .card { color: red; } }',
      '@supports (@cond) { .card { color: red; } }',
      '@container @name (inline-size > 30em) { .card { color: red; } }',
      '@layer @name;',
      '@keyframes @name { from { opacity: 0; } }',
      '.card { color: supports(@cond); }'
    ]) {
      expect(() => parse(source), source).toThrow(
        LessBareVariableInterpolationError
      );
    }

    expect(
      parse('@media (min-width: @w) { .card { color: red; } }')
    ).toMatchObject({
      rules: [
        {
          type: 'AtRuleBlock',
          name: '@media',
          prelude: {
            type: 'Block',
            value: {
              type: 'Operation',
              right: { type: 'Lookup', kind: 'var', name: 'w', raw: '@w' }
            }
          }
        }
      ]
    });
  });

  it('rejects unsupported legacy Less variable names with targeted parser errors', () => {
    for (const source of [
      '@1: red;',
      '@-: red;',
      '.entry { color: @-; }',
      'each(1, .(@-) { color: red; });'
    ]) {
      expect(() => parse(source), source).toThrow(
        LessUnsupportedVariableNameError
      );
    }
  });

  /*
   * A Less variable name is a css ident, so every variable-name position
   * decodes its escapes (css-syntax-3 §4.3.11) to the plain name (P40). An
   * escaped at-keyword that is not in a variable shape stays the css at-rule.
   */
  it('decodes escaped Less variable names in every variable-name position', () => {
    const lookup = { type: 'Lookup', kind: 'var', name: 'vara' };
    expect(parse('@var\\61: 1;')).toMatchObject({
      rules: [{ type: 'VariableDeclaration', name: 'vara', value: { type: 'Dimension' } }]
    });

    /* A literal escape is its character; a zero code point is U+FFFD (§4.3.7). */
    expect(parse('@a\\.b\\0 c: 1;')).toMatchObject({
      rules: [{ type: 'VariableDeclaration', name: 'a.b\uFFFDc' }]
    });
    expect(parse('a { @var\\61: red; }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [{ type: 'VariableDeclaration', name: 'vara' }] }]
    });
    expect(parse('a { b: @var\\61; }')).toMatchObject({
      rules: [{ rules: [{ type: 'Declaration', value: lookup }] }]
    });
    expect(parse('a { b: @@var\\61; }')).toMatchObject({
      rules: [{ rules: [{ type: 'Declaration', value: { type: 'Lookup', name: lookup } }] }]
    });
    expect(parse('.@{var\\61} { b: c; }')).toMatchObject({
      rules: [{ selector: { selectors: [{ interp: { parts: [{ lit: '.' }, { ref: lookup }] } }] } }]
    });
    expect(parse('@var\\61();')).toMatchObject({
      rules: [{ type: 'Reference', base: lookup, steps: [{ type: 'Call' }] }]
    });

    expect(parse('@\\63 olor x;')).toMatchObject({
      rules: [{ type: 'AtRuleStatement', name: '@\\63 olor' }]
    });
    expect(parse('@var\\61 {}')).toMatchObject({
      rules: [{ type: 'AtRuleBlock', name: '@var\\61 ' }]
    });

    /* A decoded name obeys the plain-name rules: `@\31 x` is `@1x`, `@\2d` is `@-`. */
    for (const source of ['@\\31 x: 1;', '@\\2d: 1;', 'a { b: @\\31 x; }']) {
      expect(() => parse(source), source).toThrow(LessUnsupportedVariableNameError);
    }
    expect(parse('@\\2d foo: 1;')).toMatchObject({
      rules: [{ type: 'VariableDeclaration', name: '-foo' }]
    });
    for (const [source, name] of [
      ['@-f\\6fo: 1;', '-foo'],
      ['@-\\61: 1;', '-a'],
      ['@--\\61: 1;', '--a']
    ] as const) {
      expect(parse(source), source).toMatchObject({
        rules: [{ type: 'VariableDeclaration', name }]
      });
    }
    expect(parse('@-\\66 oo: red; .entry { color: @-\\66 oo; }')).toMatchObject({
      rules: [
        { type: 'VariableDeclaration', name: '-foo' },
        { type: 'Ruleset', rules: [{ type: 'Declaration', value: { type: 'Lookup', name: '-foo' } }] }
      ]
    });
    expect(
      serialize(parse('@-foo: red; .entry { color: @-\\66 oo; }'), {
        evaluator: buildEvaluator(makeLessRegistry())
      }).css
    ).toBe('.entry {\n  color: red;\n}\n');
  });

  it('keeps interpolated Less media-query terms structural in a multi-term header', () => {
    const document = parse(
      '@all: ~"all"; @tv: ~"(tv)"; @media @{all} and @{tv} { .card { color: red; } }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'all' },
        { type: 'VariableDeclaration', name: 'tv' },
        {
          type: 'AtRuleBlock',
          name: '@media',
          prelude: {
            type: 'Sequence',
            parts: [
              { type: 'Interpolation' },
              { type: 'Keyword', value: 'and', raw: 'and' },
              { type: 'Interpolation' }
            ]
          }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('@media all and (tv) {\n  .card {\n    color: red;\n  }\n}\n');
  });

  it('preserves a structural query prelude when a media block is emitted from nested mode', () => {
    const document = parse(
      '@limit: 40rem; .card { @media (min-width: @limit) { color: red; } }'
    );

    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('@media (min-width: 40rem) {\n  .card {\n    color: red;\n  }\n}\n');
  });

  it('accepts selector comments in static functional pseudo arguments on the public route', () => {
    const document = parse(
      '.card:not(/* before */ .disabled, /* between */ .muted, .a /* left */ > /* right */ .b):nth-child(/* numeric */ 2n + 1) { color: red; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          selector: {
            selectors: [
              compoundComplex(
                simpleSelector('.card'),
                {
                  type: 'PseudoSelector',
                  name: ':not',
                  text: null,
                  crossable: false
                },
                { type: 'PseudoSelector', name: ':nth-child', text: null, arg: { type: 'AnPlusB', raw: '2n+1' } }
              )
            ]
          }
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.card:not(.disabled, .muted, .a > .b):nth-child(2n+1) {\n  color: red;\n}\n'
    );
  });

  it('does not turn a comment-only simple-selector boundary into a descendant combinator', () => {
    const document = parse(
      '.card:not(.x/* glued */.y, .a /* descendant */ .b) { color: red; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          selector: {
            selectors: [
              compoundComplex(
                simpleSelector('.card'),
                {
                  type: 'PseudoSelector',
                  name: ':not',
                  text: null,
                  crossable: false
                }
              )
            ]
          }
        }
      ]
    });

    /*
     * A glued/comment boundary stays one compound inside the structured arg; the
     * canonical join renders `:not(.x.y, .a .b)` (spaced) via core serialization.
     */
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.card:not(.x.y, .a .b) {\n  color: red;\n}\n');
  });

  it('retains outer selector comments on the public route', () => {
    const document = parse(
      '#planadvisor, /* first *//* second */\n.first, /* third */.planning { color: red; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'Ruleset',
          selector: {
            selectors: [
              simpleComplex('#planadvisor'),
              simpleComplex('.first'),
              simpleComplex('.planning')
            ]
          }
        }
      ]
    });
    expect(serialize(document).css).toBe(
      '#planadvisor,\n/* first *//* second */\n.first,\n/* third */.planning {\n  color: red;\n}\n'
    );
  });

  it('attaches inline extend only to its later comma sibling and lowers !all as partial', () => {
    const document = parse(
      '.rules { &:extend(.target !all); } .first, .inline:extend(.target all), .sibling { color: red; }'
    );
    const body = document.rules[0];
    const inline = document.rules[1];
    if (body?.type !== 'Ruleset' || inline?.type !== 'Ruleset') {
      throw new Error('expected two rules with extend instructions');
    }

    expect(body.extendInstructions).toMatchObject([{ partial: true }]);
    expect(inline.extendInstructions).toMatchObject([
      {
        partial: true,
        subject: { selectors: [simpleComplex('.inline')] }
      }
    ]);
    expect(inline.selector.selectors).toHaveLength(3);
  });

  it('plans a later inline extend for only its attached selector', () => {
    const document = parse(
      '.target { color: navy; } .first, .inline:extend(.target), .sibling {}'
    );
    const css = serialize(document, {
      evaluator: buildEvaluator(makeLessRegistry())
    }).css;

    expect(css).toContain('.target,\n.inline {');
    expect(css).not.toContain('.first {');
    expect(css).not.toContain('.sibling {');
  });

  it('retains an interpolated extend target as a typed selector fact', () => {
    const document = parse(
      '@name: target; .target { color: red; } .replacement:extend(.@{name}) { color: blue; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'name' },
        { type: 'Ruleset' },
        {
          type: 'Ruleset',
          extendInstructions: [
            {
              partial: false,
              target: {
                type: 'SelectorList',
                selectors: [
                  simpleSelector(null, {
                    interp: {
                      type: 'Interpolation',
                      parts: [
                        { lit: '.' },
                        {
                          ref: {
                            type: 'Lookup', kind: 'var',
                            name: 'name',
                            raw: '@name',
                            scope: 'scoped'
                          },
                          unquote: true
                        }
                      ]
                    }
                  })
                ]
              }
            }
          ]
        }
      ]
    });
  });

  it('rejects a mixin call that mixes comma and semicolon separators', () => {
    const source =
      '.mixin(@a: 4, @b: 3, @c: 2) {} .mixin-test { .mixin(@a: 5, @b: 6; @c: 7); }';
    expect(() => parse(source)).toThrow(SyntaxError);
  });

  it('evaluates canonical statement bodies inside an inline extend rule through public parse', () => {
    const source =
      '.paint() { color: red; } .target { width: 1px; } .inline:extend(.target) { .paint(); each(1, { order: @value; }); @media screen { display: block; } }';
    const document = parse(source);
    expect(document).toMatchObject({
      rules: [
        { type: 'MixinDefinition' },
        { type: 'Ruleset' },
        {
          type: 'Ruleset',
          rules: [
            { type: 'MixinCall' },
            { type: 'For' },
            { type: 'AtRuleBlock', name: '@media' }
          ]
        }
      ]
    });
    const css = serialize(document, {
      evaluator: buildEvaluator(makeLessRegistry())
    }).css;
    expect(css).toContain('.inline {');
    expect(css).toContain('color: red;');
    expect(css).toContain('order: 1;');
    expect(css).toContain('@media screen');
    expect(css).toContain('display: block;');
  });

  it('returns and evaluates parenthesis-free namespaced mixin calls through the public route', () => {
    const document = parse(
      '#theme { .mixin() { color: red; } } .card { #theme > .mixin; } .important { #theme > .mixin !important; }'
    );

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'Ruleset', rules: [{ type: 'MixinDefinition', name: '.mixin' }] },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'MixinCall',
              name: '.mixin',
              args: [],
              path: [{ combinator: ' ', selector: '#theme' }]
            }
          ]
        },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'MixinCall',
              name: '.mixin',
              args: [],
              path: [{ combinator: ' ', selector: '#theme' }],
              important: true
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe(
      '.card {\n  color: red;\n}\n.important {\n  color: red !important;\n}\n'
    );
  });

  it('routes one parsed class/id prefix to its mixin or ruleset continuation', () => {
    const document = parse([
      '.simple() { color: red; }',
      '#library { .tone() { color: blue; } }',
      '.host { .simple(); #library > .tone(); #library .tone(); #library.tone(); }',
      '.compound.selector { color: black; }',
      '.descendant .selector { color: green; }',
      '.child > .selector { color: white; }'
    ].join('\n'));

    expect(document).toMatchObject({
      rules: [
        { type: 'MixinDefinition', name: '.simple' },
        { type: 'Ruleset', rules: [{ type: 'MixinDefinition', name: '.tone' }] },
        {
          type: 'Ruleset',
          rules: [
            { type: 'MixinCall', name: '.simple', path: [] },
            { type: 'MixinCall', name: '.tone', path: [{ selector: '#library' }] },
            { type: 'MixinCall', name: '.tone', path: [{ selector: '#library' }] },
            { type: 'MixinCall', name: '.tone', path: [{ selector: '#library' }] }
          ]
        },
        { type: 'Ruleset', selector: { selectors: [{ type: 'CompoundSelector' }] } },
        { type: 'Ruleset', selector: { selectors: [{ type: 'ComplexSelector' }] } },
        { type: 'Ruleset', selector: { selectors: [{ type: 'ComplexSelector' }] } }
      ]
    });
    expect(() => parse('.a.b() { color: red; }')).toThrow(SyntaxError);
  });

  it('lowers one parenthesized mixin interior by its definition or call continuation', () => {
    const document = parse([
      '@first: one; @second: two; @third: three;',
      '.join(@first, @second; @third,) { first: @first; second: @second; third: @third; }',
      '.host { .join(@first; @second, @third,); .join(@first - 1); }'
    ].join('\n'));

    /* Both lists hold a `;`, so each comma run is ONE comma-list value, stored as
     * the curly list `~( … )` builds (ledger P46): in the definition it is a pattern. */
    const commaList = (...names: string[]) => ({
      type: 'Block',
      delimiter: 'curly',
      escaped: true,
      value: {
        type: 'List',
        sep: ',',
        value: names.map(name => ({ type: 'Lookup', kind: 'var', name, raw: `@${name}` }))
      }
    });
    expect(document).toMatchObject({
      rules: [
        { type: 'VariableDeclaration', name: 'first' },
        { type: 'VariableDeclaration', name: 'second' },
        { type: 'VariableDeclaration', name: 'third' },
        {
          type: 'MixinDefinition',
          name: '.join',
          params: [{ pattern: commaList('first', 'second') }, { name: 'third' }]
        },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'MixinCall',
              name: '.join',
              args: [
                { value: { type: 'Lookup', kind: 'var', name: 'first', raw: '@first' } },
                { value: commaList('second', 'third') }
              ]
            },
            {
              type: 'MixinCall',
              name: '.join',
              args: [{
                value: { type: 'Expression', value: {
                  type: 'Operation',
                  operator: '-',
                  left: { type: 'Lookup', kind: 'var', name: 'first', raw: '@first' },
                  right: { type: 'Dimension', number: 1 }
                } }
              }]
            }
          ]
        }
      ]
    });
  });

  it('returns static ruleset guards from the public Stylesheet route', () => {
    expect(
      parse(
        '.wide when (not (@width < 20px) and iscolor(red), default()) { color: red; }'
      )
    ).toMatchObject({
      rules: [
        {
          type: 'Ruleset',
          guard: {
            g: 'or',
            left: {
              g: 'and',
              left: { g: 'not' },
              right: { g: 'call', name: 'iscolor' }
            },
            right: { g: 'default' }
          }
        }
      ]
    });

    /*
     * A guard operand is a value-position math run (`MathValue`, as in an
     * `if()` condition), so an interpolated value is an operand like any other
     * value atom rather than a syntax error.
     */
    expect(parse('.x when (@{dynamic}) { color: red; }')).toMatchObject({
      rules: [{ type: 'Ruleset', guard: { g: 'match', op: '==', left: { type: 'Interpolation' } } }]
    });
  });

  /*
   * Ledger A8: `.name(args)` on a module namespace is a statement call. A
   * statement call is the variable's lookup/call chain ending in a call, so it
   * reads the same steps as the value-position chain, in any order.
   */
  it('reads a statement call through a namespace member', () => {
    expect(parse('.a { @theme.ns.elevate(3px); }')).toMatchObject({
      rules: [{
        rules: [{
          type: 'Reference',
          base: { type: 'Lookup', kind: 'var', name: 'theme' },
          steps: [
            { type: 'LookupStep', kind: 'member', name: 'ns' },
            { type: 'LookupStep', kind: 'member', name: 'elevate' },
            { type: 'Call', args: [{ value: { type: 'Dimension', raw: '3px' } }] }
          ],
          raw: '@theme.ns.elevate(3px)'
        }]
      }]
    });
    expect(parse('.a { @map[@key].next(1px)(); }')).toMatchObject({
      rules: [{
        rules: [{
          type: 'Reference',
          base: { type: 'Lookup', kind: 'var', name: 'map' },
          steps: [
            { type: 'LookupStep', kind: 'var' },
            { type: 'LookupStep', kind: 'member', name: 'next' },
            { type: 'Call', args: [{ value: { type: 'Dimension', raw: '1px' } }] },
            { type: 'Call', args: [] }
          ],
          raw: '@map[@key].next(1px)()'
        }]
      }]
    });
    expect(parse('.a { @theme .elevate(3px); }')).toMatchObject({
      rules: [{ rules: [{ type: 'AtRuleStatement', name: '@theme' }] }]
    });
    expect(parse('.a { @foo.bar { c: d } }')).toMatchObject({
      rules: [{ rules: [{ type: 'AtRuleBlock', name: '@foo' }] }]
    });
  });

  /* lessc 4.x rejects whitespace inside the variable name of a statement call too. */
  it('rejects a statement call with whitespace after its `@`', () => {
    expect(() => parse('@detached: { a: b; }\n.a { @ detached(); }')).toThrow();
  });

  it('returns bare function-call statements through the public Stylesheet route', () => {
    const document = parse('e("x"); .card { e("y"); }');
    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'FunctionCall',
          name: 'e',
          args: [{ value: { type: 'Quoted', value: 'x' } }]
        },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'FunctionCall',
              name: 'e',
              args: [{ value: { type: 'Quoted', value: 'y' } }]
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('x\n.card {\n  y\n}\n');
  });

  it('returns and renders static escaped quoted values through the public route', () => {
    const document = parse(
      '.x { double: ~"a/b"; single: ~\'c d\'; ordinary: "e\\\\ f"; }'
    );

    expect(document).toMatchObject({
      rules: [
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              name: 'double',
              value: { type: 'Quoted', escaped: true, value: 'a/b' }
            },
            {
              type: 'Declaration',
              name: 'single',
              value: { type: 'Quoted', escaped: true, value: 'c d' }
            },
            {
              type: 'Declaration',
              name: 'ordinary',
              value: { type: 'Quoted', escaped: false }
            }
          ]
        }
      ]
    });
    expect(
      serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css
    ).toBe('.x {\n  double: a/b;\n  single: c d;\n  ordinary: "e\\\\ f";\n}\n');
  });

  it('carries static escaped quotes through import facts, URLs, and guards', () => {
    const document = parse(
      '@choice: ~"yes"; @import (css) ~"foo.css"; .m(@value) when (@value = ~"yes") { guarded: ok; } .card { asset: url(~"a b.svg"); .m(@choice); }'
    );
    const css = serialize(document, {
      evaluator: buildEvaluator(makeLessRegistry())
    }).css;

    expect(document).toMatchObject({
      rules: [
        {
          type: 'VariableDeclaration',
          value: { type: 'Quoted', escaped: true, value: 'yes' }
        },
        {
          type: 'AtRuleStatement',
          name: '@import',
          prelude: { type: 'Quoted', escaped: true, value: 'foo.css' }
        },
        { type: 'MixinDefinition', guard: { g: 'match', op: '=' } },
        {
          type: 'Ruleset',
          rules: [
            {
              type: 'Declaration',
              value: {
                type: 'Url',
                value: { type: 'Quoted', escaped: true, value: 'a b.svg' }
              }
            },
            { type: 'MixinCall' }
          ]
        }
      ]
    });
    expect(css).toContain('asset: url(a b.svg);');
    expect(css).toContain('guarded: ok;');
  });

  it('keeps terminal and at-rule-body function calls on the public Less route', () => {
    const evaluator = buildEvaluator(makeLessRegistry());

    expect(serialize(parse('e("x")'), { evaluator }).css).toBe('x\n');
    expect(serialize(parse('.card { e("y") }'), { evaluator }).css).toBe(
      '.card {\n  y\n}\n'
    );
    expect(
      serialize(parse('@media screen { e("z"); }'), { evaluator }).css
    ).toBe('@media screen {\n  z\n}\n');
    expect(
      serialize(parse('@keyframes a { from { e("k"); } }'), { evaluator }).css
    ).toBe('@keyframes a {\n  from {\n    k\n  }\n}\n');
    expect(
      serialize(parse('.a:extend(.b) { e("i"); }'), { evaluator }).css
    ).toBe('.a {\n  i\n}\n');
    expect(() => parse('e("x") e("y")')).toThrow(SyntaxError);
  });

  it('keeps condition syntax scoped to the current function argument', () => {
    /*
     * A quoted argument is a completed value piece, so comparison and logical
     * bytes inside it cannot route its containing argument through the Less
     * condition production.
     */
    const evaluator = buildEvaluator(makeLessRegistry());

    // `or` inside a plain string → a Quoted argument, not a condition
    expect(parse('.x { p: error("a or b"); }')).toMatchObject({
      rules: [
        {
          rules: [
            {
              value: {
                type: 'FunctionCall',
                name: 'error',
                args: [{ value: { type: 'Quoted' } }]
              }
            }
          ]
        }
      ]
    });

    // the exact bootstrap shape: interpolation + `or` inside the string
    expect(parse('.x { p: error("@{u} or x"); }')).toMatchObject({
      rules: [
        {
          rules: [
            {
              value: {
                type: 'FunctionCall',
                name: 'error',
                args: [{ value: { type: 'Quoted', interp: { type: 'Interpolation' } } }]
              }
            }
          ]
        }
      ]
    });

    // comparison chars inside a string are also opaque
    expect(parse('.x { p: fn("1 < 2"); }')).toMatchObject({
      rules: [
        {
          rules: [
            {
              value: {
                type: 'FunctionCall',
                name: 'fn',
                args: [{ value: { type: 'Quoted' } }]
              }
            }
          ]
        }
      ]
    });

    // sanity: a REAL condition (operator OUTSIDE any string) still parses as one
    expect(
      serialize(parse('.x { p: if((1 < 2), a, b); }'), { evaluator }).css
    ).toContain('p:');
  });
});

describe('final declaration without a trailing semicolon', () => {
  const css = (source: string) =>
    serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css;

  it('accepts a variable declaration as the last statement in a block', () => {
    expect(css('.a { @o: 3 }')).toBe('');
    expect(css('.a { @o: 3; }')).toBe('');
  });

  it('accepts the idiomatic Less value-map forms', () => {
    expect(css('.m()  { @o: 3 }  .x { b: .m()[@o]; }')).toBe('.x {\n  b: 3;\n}\n');
    expect(css('@d: { @o: 3 };   .x { b: @d[@o]; }')).toBe('.x {\n  b: 3;\n}\n');
    expect(css('#n()  { @o: 3 }  .x { b: #n[@o]; }')).toBe('.x {\n  b: 3;\n}\n');
  });

  it('still requires the semicolon at end of stylesheet', () => {
    /* `lessc` 4.8.1: "@o rule is missing block or ending semi-colon". The `}` is
     * what licenses the omission, so a root declaration has nothing to lean on. */
    expect(() => parse('@o: 3')).toThrow(LessParseError);
    expect(css('@o: 3;')).toBe('');
  });

  it('still rejects a declaration running into the next statement', () => {
    expect(() => parse('.a { @o: 3 color: red; }')).toThrow(LessParseError);
    expect(() => parse('.a { @o: 3 b { x: 1 } }')).toThrow(LessParseError);

    /* Into a block, the two are one rule whose prelude no selector reads (P45): the document survives. */
    const { document, errors } = safeParse('entry.less', '.a { color: red b { x: 1 } }');
    expect(errors.map(error => error.code)).toEqual(['parse/invalid-rule-prelude']);
    expect(document).toMatchObject({ rules: [{ rules: [{ type: 'Ruleset', selector: { selectors: [{ text: 'color: red b' }] } }] }] });
  });
});

/*
 * `not` negates a group, which a comparison may follow, or a bare operand,
 * which none may: `not 1 > 2` does not say what `not` negates. It is still
 * well-formed, so it is an error diagnostic at the comparison and the parse
 * carries on (P45, owner 2026-10-09), reading it as `not (1 > 2)`, the reading
 * `not (1) > 2` already gets.
 */
describe('a `not` before a bare compared operand', () => {
  const CASES = [
    ['a { b: boolean(not 1 > 2); }', '>'],
    ['a { b: if(not 1 > 2, y, n); }', '>'],
    ['@x: (not 1px > 2px);', '>'],
    ['@x: (1 and not 2 >= 1);', '>=']
  ] as const;

  it.each(CASES)('%s is reported at its comparison and the document survives', (source, operator) => {
    const at = source.indexOf(operator);
    const result = safeParse('entry.less', source);
    expect(result.document?.rules).toHaveLength(1);
    expect(result.errors.map(error => [error.code, error.line, error.column])).toEqual([['parse/ambiguous-not', 1, at + 1]]);
    expect(() => parse(source)).toThrow(LessAmbiguousNotError);
  });

  it('accepts a group or an uncompared operand after it', () => {
    for (const source of ['@x: (not (1px) > 2px);', '@x: (not 1);', 'a { b: boolean(not (1) > 2); c: boolean(not false); }']) {
      expect(() => parse(source), source).not.toThrow();
    }
  });
});

/*
 * Owner 2026-10-13: "B: CSS any case, Less lowercase". A Less condition — a
 * mixin guard, an `if()` or `boolean()` condition — reads lowercase `and`,
 * `or` and `not`; another case is an error diagnostic at the keyword, and the
 * parse carries on reading it as the keyword (P45).
 */
describe('a Less condition keyword is lowercase', () => {
  it.each([
    ['.m(@a) when (@a) AND (@b) { x: y }', 'AND'],
    ['.m(@a) when NOT (@a) { x: y }', 'NOT'],
    ['.m(@a) when (@a) Or (@b) { x: y }', 'Or'],
    ['.m(@a) when (@a), (@b) AND (@c) { x: y }', 'AND'],
    ['a { b: if((1 = 1) OR (2 = 2), 1, 2); }', 'OR'],
    ['a { b: if(NOT (1 = 1), 1, 2); }', 'NOT'],
    ['a { b: boolean((1 = 1) And (2 = 2)); }', 'And']
  ])('%s reports %s', (source, keyword) => {
    const result = safeParse('entry.less', source);
    expect(result.document?.rules).toHaveLength(1);
    expect(result.errors.map(error => [error.code, error.column])).toEqual([['parse/condition-keyword-case', source.indexOf(keyword) + 1]]);
    expect(result.errors[0]?.message).toBe(`Write \`${keyword.toLowerCase()}\` in lowercase: a Less condition reads lowercase \`and\`, \`or\` and \`not\`.`);
  });

  it('accepts lowercase keywords without a diagnostic', () => {
    for (const source of ['.m(@a) when (@a) and (@b), not (@c) or (@d) { x: y }', 'a { b: if(not (1 = 1) and (2 = 2) or (3 = 3), 1, 2); }']) {
      expect(safeParse('entry.less', source).errors, source).toEqual([]);
    }
  });
});

/*
 * A keyword ends at the css-syntax-3 §4.3.11 ident-continue boundary, which
 * includes every non-ASCII ident character. An ASCII-only boundary recognized
 * the keyword and then failed on the remainder, turning valid CSS into a Less
 * parse error.
 * @see https://drafts.csswg.org/css-syntax/#ident-token-diagram
 */
describe('keyword boundaries run to full ident-continue', () => {
  it('continues an at-keyword through a non-ASCII ident character', () => {
    for (const name of ['@supportsé', '@mediaé', '@containeré', '@layeré', '@importé']) {
      expect(parse(`${name} { a { color: red; } }`), name).toMatchObject({
        rules: [{ type: 'AtRuleBlock', name, prelude: null }]
      });
    }
  });

  it('continues a named color through a non-ASCII ident character', () => {
    expect(parse('a { color: redé; }')).toMatchObject({
      rules: [{ rules: [{ value: { type: 'Keyword', value: 'redé', raw: 'redé' } }] }]
    });
    expect(parse('a { color: tané; }')).toMatchObject({
      rules: [{ rules: [{ value: { type: 'Keyword', value: 'tané', raw: 'tané' } }] }]
    });
  });

  it('still binds the real keywords', () => {
    expect(parse('a { color: red; }')).toMatchObject({
      rules: [{ rules: [{ value: { type: 'Keyword', value: 'red', raw: 'red' } }] }]
    });
    expect(parse('a { color: tan; }')).toMatchObject({
      rules: [{ rules: [{ value: { type: 'Keyword', value: 'tan', raw: 'tan' } }] }]
    });
    expect(parse('@supports (color: red) { a { color: red; } }')).toMatchObject({
      rules: [{ type: 'AtRuleBlock', name: '@supports', prelude: { type: 'Block', delimiter: 'paren' } }]
    });
  });
});

describe('dashed spellings of Less at-rules', () => {
  it('parses @-plugin as the same Plugin directive as @plugin', () => {
    for (const source of ['@plugin (x=1) "./plugin.js";', '@-plugin (x=1) "./plugin.js";', '@-PLUGIN "./plugin.js";']) {
      expect(parse(source)).toMatchObject({
        type: 'Stylesheet',
        rules: [{ type: 'Plugin', target: { type: 'Quoted', value: './plugin.js' } }]
      });
    }
  });

  it('keeps @-import to Less stylesheet import syntax', () => {
    expect(parse('@-import (reference, optional) "theme.less";')).toMatchObject({
      type: 'Stylesheet',
      rules: [{ type: 'StyleImport', name: '@-import', mode: 'import' }]
    });
    expect(parse('@-import "theme.css";')).toMatchObject({
      type: 'Stylesheet',
      rules: [{ type: 'StyleImport', name: '@-import', mode: 'import' }]
    });
    expect(parse('@-import (inline) "theme.css";')).toMatchObject({
      type: 'Stylesheet',
      rules: [{ type: 'StyleImport', name: '@-import', mode: 'import' }]
    });

    for (const source of [
      '@-import "theme.less" screen;',
      '@-import url("theme.less") print;',
      '@-import "theme.less" supports(display: grid);',
      '@-import "theme.less" layer;'
    ]) {
      expect(() => parse(source), source).toThrow(LessSourceImportSyntaxError);
    }
  });

  it('parses @-import (css) as a CSS @import', () => {
    for (const tail of ['', ' screen', ' layer(base) supports(display: grid) print']) {
      const dashed = parse(`@-import (css) "theme.css"${tail};`);
      expect(dashed.rules[0], tail).toMatchObject({ type: 'AtRuleStatement', name: '@import' });
      expect(bare(dashed), tail).toEqual(bare(parse(`@import (css) "theme.css"${tail};`)));
      expect(serialize(dashed).css, tail).toBe(`@import "theme.css"${tail};\n`);
    }
  });
});

/* A curly list in a condition keeps its authored `~( … )` spelling in the condition's source (ledger P51). */
describe('a `~( … )` list in a condition', () => {
  it('is spelled as written', () => {
    expect(parse('@r: boolean(~(a, b));').rules[0]).toMatchObject({ value: { value: { type: 'Condition', raw: 'boolean(~(a, b))' } } });
  });
});
