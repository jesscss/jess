import { run } from 'parseman';
import { forgivenSelectorItemsOf, sourceSpanOf, type InterpPart, type SelectorBranch, type SelectorTerm, type Stylesheet, type Ruleset, type SimpleToken } from '@jesscss/core/ast';
import { JessError } from '@jesscss/core';
import { makeLessRegistry } from '@jesscss/fns';
import { buildEvaluator } from '../../../../core/src/ast/evaluator.js';
import { serialize } from '../../../../core/src/ast/serialize.js';
import { parseJessCst } from '../src/cst.js';
import { JessParseError, parse, parseRecovering } from '../src/index.js';
import { parse as parseCss } from '@jesscss/css-parser';
import { jessGrammar } from '../src/grammar.js';
import { bare } from '../../../../../test/provenance-free.js';

function isStylesheet(value: unknown): value is Stylesheet {
  return typeof value === 'object'
    && value !== null
    && 'type' in value
    && value.type === 'Stylesheet'
    && Array.isArray(value.rules);
}

function stylesheet(value: unknown): Stylesheet {
  if (!isStylesheet(value)) {
    throw new TypeError('Expected the Jess grammar to produce a Stylesheet');
  }
  return value;
}

function firstSelectorTerm(branch: SelectorBranch | undefined): SelectorTerm | undefined {
  if (branch === undefined) {
    return undefined;
  }
  if (branch.type === 'ComplexSelector') {
    return branch.value[0];
  }
  if (branch.type === 'RelativeSelector') {
    return branch.value[1];
  }
  return branch;
}

function expectExplicitListSeparators(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(expectExplicitListSeparators);
    return;
  }
  if (!isRecord(value)) {
    return;
  }
  if (value.type === 'List') {
    expect(value.sep).toSatisfy(separator => separator === ',' || separator === '/');
  }
  Object.values(value).forEach(expectExplicitListSeparators);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function hasCstGrammar(node: unknown, grammarType: string): boolean {
  if (typeof node !== 'object' || node === null) {
    return false;
  }
  if ('grammarType' in node && node.grammarType === grammarType) {
    return true;
  }
  return 'rules' in node && Array.isArray(node.rules)
    && node.rules.some(child => hasCstGrammar(child, grammarType));
}

describe('Jess AST grammar facts', () => {
  it('keeps ordinary adjacency as a raw value array and reserves List for explicit separators', () => {
    const direct = run(
      jessGrammar.Stylesheet,
      '$space: red blue; $comma: red, blue; $w: 1; .x { slash: $w / 2; }',
      { trivia: jessGrammar.whitespace }
    );
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(stylesheet(direct.value).rules).toMatchObject([
      { type: 'VariableDeclaration', name: 'space', value: [{ type: 'Keyword', value: 'red', raw: 'red' }, { type: 'Keyword', value: 'blue', raw: 'blue' }] },
      { type: 'VariableDeclaration', name: 'comma', value: { type: 'List', sep: ',' } },
      { type: 'VariableDeclaration', name: 'w' },
      { type: 'Ruleset', rules: [{ type: 'Declaration', name: 'slash', value: { type: 'List', sep: '/' } }] }
    ]);
    expectExplicitListSeparators(direct.value);
  });

  it('constructs ordered $if / $else if / $else branches directly and renders only the selected branch', () => {
    const source = '$theme: "dark"; $if ($theme = "light") { .card { color: black; } } $else if ($theme = "dark") { .card { color: white; } } $else { .card { color: gray; } }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'theme' },
        {
          type: 'If',
          branches: [
            { guard: { g: 'cmp', op: '=' }, rules: [{ type: 'Ruleset' }] },
            { guard: { g: 'cmp', op: '=' }, rules: [{ type: 'Ruleset' }] },
            { guard: null, rules: [{ type: 'Ruleset' }] }
          ]
        }
      ]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe('.card {\n  color: white;\n}\n');
  });

  it('parses a `with` module-configuration block on @-compose', () => {
    const source = '@-compose "m" with { $x: red; $y: blue; }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet',
      rules: [{
        type: 'StyleImport',
        name: '@-compose',
        mode: 'compose',
        config: {
          kind: 'with',
          bindings: [
            { type: 'VariableDeclaration', name: 'x' },
            { type: 'VariableDeclaration', name: 'y' }
          ]
        }
      }]
    });
  });

  it('parses a `set` module-configuration block and leaves an unconfigured @-compose config null', () => {
    const withSet = run(jessGrammar.Stylesheet, '@-compose "m" set { $x: red; }', { trivia: jessGrammar.whitespace });
    expect(withSet.ok).toBe(true);
    expect(withSet.value).toMatchObject({
      rules: [{ type: 'StyleImport', mode: 'compose', config: { kind: 'set' } }]
    });

    const plain = run(jessGrammar.Stylesheet, '@-compose "m";', { trivia: jessGrammar.whitespace });
    expect(plain.ok).toBe(true);
    expect(plain.value).toMatchObject({
      rules: [{ type: 'StyleImport', mode: 'compose', config: null }]
    });
  });

  it('constructs strict logical $if guard trees directly and evaluates their selected branch', () => {
    const source = '$enabled: true; $disabled: false; $if ((($enabled=true) and not($disabled)) or false) { .card { color: green; } } $else { .card { color: red; } }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'enabled' },
        { type: 'VariableDeclaration', name: 'disabled' },
        {
          type: 'If',
          branches: [
            {
              guard: {
                g: 'or',
                left: {
                  g: 'and',
                  left: { g: 'cmp', op: '=' },
                  right: { g: 'not', inner: { g: 'truth' } }
                },
                right: { g: 'truth' }
              }
            },
            { guard: null }
          ]
        }
      ]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe('.card {\n  color: green;\n}\n');
  });

  it('reads the logical operators case-insensitively in every ladder, as SCSS does', () => {
    /* A guard keeps the keyword as the author spelled it (ledger J20); that is its only difference. */
    const anyCase = (tree: unknown): unknown => JSON.parse(JSON.stringify(bare(tree), (key, value: unknown) =>
      key === 'word' && typeof value === 'string' ? value.toLowerCase() : value));
    for (const lower of [
      '$if ((($a=true) and not($b)) or false) { .c { d: e; } }',
      'm($v) when (($v = true) and not(false)) { color: red; } n() when (false or true) { color: red; }',
      'a { b: $(not(true)); c: $(true and false); d: $(true or false); }'
    ]) {
      const upper = lower.replace(/\b(and|or|not)\b/g, word => word.toUpperCase());
      expect(anyCase(parse(upper))).toEqual(anyCase(parse(lower)));
    }
    expect(parse('$if (($a=true) AND NOT($b)) { .c { d: e; } }').rules[0]).toMatchObject({
      branches: [{ guard: { g: 'and', word: 'AND', right: { g: 'not', word: 'NOT' } } }]
    });
  });

  it('ends a keyword only where the identifier ends: an escape continues it', () => {
    /* css-syntax-3 §4.3.11: `and\61` is the one identifier `anda`, not `and` then `\61`. */
    expect(() => parse('a { b: $(true and\\61 false); }')).toThrow(JessParseError);
    expect(bare(parse('a { b: $(true and false); }'))).toMatchObject({
      rules: [{ rules: [{ value: { parts: [{ ref: { value: { type: 'Operation', operator: 'and' } } }] } }] }]
    });
  });

  it('retains CST-admitted adjacent $if comparison operators through public parse and render', () => {
    const source = '$size: 6; $if ($size>5) { .card { color: green; } } $else { .card { color: red; } }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      rules: [{ type: 'VariableDeclaration', name: 'size' }, {
        type: 'If', branches: [{ guard: { g: 'cmp', op: '>' } }, { guard: null }]
      }]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe('.card {\n  color: green;\n}\n');
  });

  it('rejects mixin-only and ungrouped logical forms in direct $if conditions', () => {
    for (const source of [
      '$if ($a = true and $b = false) { color: red; }',
      '$if (true and false or true) { color: red; }',
      '$if (default()) { color: red; }',
      '$if ($type.iscolor(red)) { color: red; }',
      '$if (not true) { color: red; }'
    ]) {
      const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(direct.ok && direct.unconsumedFrom === null, source).toBe(false);
      expect(() => parse(source), source).toThrow(SyntaxError);
    }
  });

  it('publishes selected branch declarations into the containing live and scoped stores', () => {
    const source = '$tone: gray; $if (true) { $tone := blue; $^tone := navy; $if (true) { $nested: green; } } .after { live: $tone; scoped: $^tone; nested: $^nested; }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(parse(source)).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'tone', write: { mode: 'declare' } },
        {
          type: 'If',
          branches: [{
            rules: [
              { type: 'VariableDeclaration', name: 'tone', write: { mode: 'reassign', scope: 'live' } },
              { type: 'VariableDeclaration', name: 'tone', write: { mode: 'reassign', scope: 'scoped' } },
              { type: 'If', branches: [{ rules: [{ type: 'VariableDeclaration', name: 'nested', write: { mode: 'declare' } }] }] }
            ]
          }]
        },
        { type: 'Ruleset' }
      ]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.after {\n  live: blue;\n  scoped: navy;\n  nested: green;\n}\n'
    );
  });

  it('keeps unselected branch declarations isolated and publishes the selected else arm', () => {
    const source = '$tone: gray; $if (false) { $tone := red; $^tone := maroon; } $else { $tone := blue; $^tone := navy; } .after { live: $tone; scoped: $^tone; }';

    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.after {\n  live: blue;\n  scoped: navy;\n}\n'
    );
  });

  it('makes a selected $if mixin definition available only after its reached statement', () => {
    const source = '$if (true) { paint() { color: blue; } .after { $ > paint(); } }';

    expect(parse(source)).toMatchObject({
      rules: [{
        type: 'If',
        branches: [{ rules: [
          { type: 'MixinDefinition', name: 'paint' },
          { type: 'Ruleset', selector: { type: 'SelectorList' } }
        ] }]
      }]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.after {\n  color: blue;\n}\n'
    );

    const beforeDefinition = '$if (true) { .before { $ > paint(); } paint() { color: blue; } }';
    expect(() => serialize(parse(beforeDefinition), { evaluator: buildEvaluator(makeLessRegistry()) }))
      .toThrow(/Name not found/);
  });

  it('keeps false-arm mixins invisible and preserves A/$if(B)/C definition order', () => {
    const ordered = 'paint() { color: a; } $if (true) { paint() { color: b; } } paint() { color: c; } .after { $ > paint(); }';
    const falseArm = '$if (false) { paint() { color: wrong; } } .after { $ > paint(); }';

    expect(serialize(parse(ordered), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.after {\n  color: a;\n  color: b;\n  color: c;\n}\n'
    );
    expect(() => serialize(parse(falseArm), { evaluator: buildEvaluator(makeLessRegistry()) }))
      .toThrow(/Name not found/);
  });

  it('keeps selected $if mixin definitions in their parameterized activation closure', () => {
    const source = 'outer($tone) { $if (true) { paint() { color: $tone; } } .inside { $ > paint(); } } .one { $ > outer(red); } .two { $ > outer(blue); }';

    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.one .inside {\n  color: red;\n}\n.two .inside {\n  color: blue;\n}\n'
    );

    const outsideActivation = `${source} .after { $ > paint(); }`;
    expect(() => serialize(parse(outsideActivation), { evaluator: buildEvaluator(makeLessRegistry()) }))
      .toThrow(/Name not found/);
  });

  it('admits existing callable and loop statements inside selected direct $if bodies', () => {
    const source = 'paint() { color: red; } $held: @{ background: blue; }; $items: one, two; .host { $if (true) { $ > paint(); $held(); $apply .unused; $for ($item of $items) { .item-${item} { order: $item; } } } }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet', rules: [
        { type: 'MixinDefinition' },
        { type: 'VariableDeclaration' },
        { type: 'VariableDeclaration' },
        { type: 'Ruleset', rules: [{ type: 'If', branches: [{ rules: [
          { type: 'MixinCall', name: 'paint' },
          { type: 'Reference', base: { type: 'Lookup', kind: 'var', name: 'held', raw: '$held', scope: 'live' }, steps: [{ type: 'Call', args: [] }], raw: '$held()' },
          { type: 'Apply', selectors: [{ type: 'SimpleSelector', text: '.unused' }] },
          { type: 'For', binding: { kind: 'single', name: 'item' } }
        ] }] }] }
      ]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.host {\n  color: red;\n  background: blue;\n}\n.host .item-one {\n  order: one;\n}\n.host .item-two {\n  order: two;\n}\n'
    );
  });

  it('does not execute any newly admitted statement form from a false $if arm', () => {
    const source = 'paint() { color: red; } $held: @{ background: blue; }; $items: one, two; .host { $if (false) { $ > paint(); $held(); $apply .unused; $for ($item of $items) { .item-${item} { order: $item; } } } }';
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe('');
  });

  it('reads @-import and @-compose in a block, and @-use only at the top level', () => {
    for (const block of ['$if (true)', '@media print', '@supports (a: b)', '@layer base', '.a', '.m()']) {
      for (const name of ['@-import', '@-compose']) {
        expect(parse(`${block} { ${name} "./theme.jess"; }`), block).toMatchObject({ type: 'Stylesheet' });
      }
      expect(() => parse(`${block} { @-use "sass:math"; }`), block).toThrow(SyntaxError);
    }
  });

  it('constructs a first-class class-only Apply fact and rejects broader targets by default', () => {
    const source = '$apply .rounded, .shadow;';
    const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({ rules: [{
      type: 'Apply', selectors: [
        { type: 'SimpleSelector', text: '.rounded' },
        { type: 'SimpleSelector', text: '.shadow' }
      ]
    }] });
    for (const invalid of ['$apply #theme;', '$apply button[data-x]:hover;', '$apply paint;', '$apply $[.rounded];', '$apply .rounded-$[tone];']) {
      const rejected = run(jessGrammar.Stylesheet, invalid, { trivia: jessGrammar.whitespace });
      expect(rejected.ok && rejected.unconsumedFrom === null && (() => {
        try {
          parse(invalid);
          return true;
        } catch {
          return false;
        }
      })()).toBe(false);
    }
    expect(() => parse('$apply #theme;', { allowApplySelectors: ['basic'] })).not.toThrow();
    expect(() => parse('$apply button[data-x]:hover;', { allowApplySelectors: ['compound'] })).not.toThrow();

    expect(serialize(parse('.rounded { border: solid; } .card { $apply .rounded; }')).css).toBe(
      '.rounded {\n  border: solid;\n}\n.card {\n  border: solid;\n}\n'
    );
  });

  it('keeps $apply first-class inside mixin and $for bodies', () => {
    const source = '.paint { color: red; } wrapper() { $apply .paint; } $items: one, two; .host { $ > wrapper(); $for ($item of $items) { $apply .paint; } }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet', rules: [
        { type: 'Ruleset' },
        { type: 'MixinDefinition', name: 'wrapper', rules: [{ type: 'Apply', selectors: [{ type: 'SimpleSelector', text: '.paint' }] }] },
        { type: 'VariableDeclaration', name: 'items' },
        { type: 'Ruleset', rules: [{ type: 'MixinCall', name: 'wrapper' }, { type: 'For', rules: [{ type: 'Apply', selectors: [{ type: 'SimpleSelector', text: '.paint' }] }] }] }
      ]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.paint {\n  color: red;\n}\n.host {\n  color: red;\n  color: red;\n  color: red;\n}\n'
    );
    expect(() => parse('wrapper() { $apply $[paint]; }')).toThrow(SyntaxError);
  });

  it('applies allowExtendSelectors to Jess $extend targets', () => {
    expect(() => parse('.source { $extend .target; }')).not.toThrow();
    expect(() => parse('.source { $extend #target; }')).toThrow(SyntaxError);
    expect(() => parse('.source { $extend .target; }', { allowExtendSelectors: ['class'] })).not.toThrow();
    expect(() => parse('.source { $extend #target; }', { allowExtendSelectors: ['class'] })).toThrow(SyntaxError);
    expect(() => parse('.source { $extend #target; }', { allowExtendSelectors: ['basic'] })).not.toThrow();
  });

  it('hoists rule-body static $extend targets while rejecting unrepresentable root and dynamic forms', () => {
    const source = '.target { color: red; } .source { $extend .target, .other !exact; }';
    const cst = parseJessCst(source);
    const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({
      type: 'Stylesheet', rules: [
        { type: 'Ruleset', selector: { type: 'SelectorList' } },
        {
          type: 'Ruleset', extendInstructions: [
            { target: { type: 'SelectorList' }, partial: false },
            { target: { type: 'SelectorList' }, partial: false }
          ]
        }
      ]
    });
    expect(serialize(parse('.target { color: red; } .source { $extend .target; }')).css).toBe(
      '.target,\n.source {\n  color: red;\n}\n'
    );

    for (const invalid of ['$extend .target;', '.source { $extend .target-$[tone]; }', '.source { $extend $type; }']) {
      const direct = run(jessGrammar.Stylesheet, invalid, { trivia: jessGrammar.whitespace });
      expect(direct.ok && direct.unconsumedFrom === null, invalid).toBe(false);
    }
  });
  it('exposes the direct Stylesheet route as the package public parse API', () => {
    expect(parse('$tone: blue; .card { color: $tone; }')).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'tone' },
        { type: 'Ruleset', rules: [{ type: 'Declaration', name: 'color', value: { type: 'Lookup', kind: 'var', name: 'tone', raw: '$tone' } }] }
      ]
    });
    expect(parse('.card:hover { color: blue; }')).toMatchObject({
      type: 'Stylesheet',
      rules: [{ type: 'Ruleset', selector: { type: 'SelectorList' } }]
    });
  });

  it('constructs documented Jess member and index references as one typed value chain', () => {
    const source = '.card { member: $theme.colors.primary; last: $sizes[-1]; dynamic: $theme[$key]; }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet', rules: [{ type: 'Ruleset', rules: [
        { type: 'Declaration', name: 'member', value: {
          type: 'Reference', base: { type: 'Lookup', kind: 'entry', raw: '$' },
          steps: [{ type: 'LookupStep', kind: 'member', name: 'theme' }, { type: 'LookupStep', kind: 'member', name: 'colors' }, { type: 'LookupStep', kind: 'member', name: 'primary' }], raw: '$theme.colors.primary'
        } },
        { type: 'Declaration', name: 'last', value: {
          type: 'Reference', base: { type: 'Lookup', kind: 'var', name: 'sizes', raw: '$sizes', scope: 'live' },
          steps: [{ type: 'LookupStep', name: -1, kind: 'index', indexBase: 0 }], raw: '$sizes[-1]'
        } },
        { type: 'Declaration', name: 'dynamic', value: {
          type: 'Reference', base: { type: 'Lookup', kind: 'var', name: 'theme', raw: '$theme', scope: 'live' },
          steps: [{ type: 'LookupStep', name: { type: 'Lookup', kind: 'var', name: 'key', raw: '$key', scope: 'live' }, kind: 'var', indexBase: 0 }], raw: '$theme[$key]'
        } }
      ] }]
    });

    // Base-less `$[...]` remains a value-only lookup, not a Reference chain.
    expect(parse('.card { name: $[key]; }').rules[0]).toMatchObject({
      type: 'Ruleset', rules: [{ type: 'Declaration', value: { type: 'Interpolation' } }]
    });
  });

  it('routes normal-value dollar references without consuming expression and index heads', () => {
    const source = '.card { live: $tone; scoped: $^tone; rooted: $.theme.colors; expression: $(.w + 1); indexed: $[key]; }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
    const cst = parseJessCst(source);

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(hasCstGrammar(cst.tree, 'DollarValue')).toBe(true);
    expect(hasCstGrammar(cst.tree, 'VariableReference')).toBe(true);
    expect(hasCstGrammar(cst.tree, 'DeclarationReference')).toBe(true);
    expect(parse(source)).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [
        { name: 'live', value: { type: 'Lookup', kind: 'var', name: 'tone', raw: '$tone', scope: 'live' } },
        { name: 'scoped', value: { type: 'Lookup', kind: 'var', name: 'tone', raw: '$^tone', scope: 'scoped' } },
        {
          name: 'rooted', value: {
            type: 'Reference',
            base: { type: 'Lookup', kind: 'entry', raw: '$' },
            steps: [{ type: 'LookupStep', kind: 'member', name: 'theme' }, { type: 'LookupStep', kind: 'member', name: 'colors' }],
            raw: '$.theme.colors'
          }
        },
        { name: 'expression', value: { type: 'Interpolation' } },
        { name: 'indexed', value: { type: 'Interpolation' } }
      ] }]
    });

    expect(() => parse('.card { invalid: $tone + 1; }')).toThrow(SyntaxError);
  });

  it('parses declaration-member lookups without treating them as property-only accessors', () => {
    const source = '$tokens: #{ tone: blue; }; .card { value: $(.type.isnumber(.math.e)); namespaced: $tokens.tone; normal: $.tokens.tone; decimal: $(.1); }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    const rule = parse(source).rules[1];
    expect(rule).toMatchObject({
      type: 'Ruleset',
      rules: [
        {
          type: 'Declaration',
          name: 'value',
          value: {
            type: 'Interpolation',
            parts: [{
              ref: {
                type: 'Expression',
                value: {
                  type: 'Reference',
                  base: { type: 'Lookup', kind: 'entry', raw: '$' },
                  steps: [
                    { type: 'LookupStep', kind: 'member', name: 'type' },
                    { type: 'LookupStep', kind: 'member', name: 'isnumber' },
                    {
                      type: 'Call',
                      args: [{
                        value: {
                          type: 'Reference',
                          base: { type: 'Lookup', kind: 'entry', raw: '$' },
                          steps: [{ type: 'LookupStep', kind: 'member', name: 'math' }, { type: 'LookupStep', kind: 'member', name: 'e' }],
                          raw: '.math.e'
                        }
                      }]
                    }
                  ],
                  raw: '.type.isnumber(.math.e)'
                }
              },
              unquote: true
            }]
          }
        },
        {
          type: 'Declaration',
          name: 'namespaced',
          value: {
            type: 'Reference',
            base: { type: 'Lookup', kind: 'entry', raw: '$' },
            steps: [{ type: 'LookupStep', kind: 'member', name: 'tokens' }, { type: 'LookupStep', kind: 'member', name: 'tone' }],
            raw: '$tokens.tone'
          }
        },
        {
          type: 'Declaration',
          name: 'normal',
          value: {
            type: 'Reference',
            base: { type: 'Lookup', kind: 'entry', raw: '$' },
            steps: [{ type: 'LookupStep', kind: 'member', name: 'tokens' }, { type: 'LookupStep', kind: 'member', name: 'tone' }],
            raw: '$.tokens.tone'
          }
        },
        {
          type: 'Declaration',
          name: 'decimal',
          value: {
            type: 'Interpolation',
            parts: [{
              ref: {
                type: 'Expression',
                value: { type: 'Dimension', number: 0.1, unit: '', raw: '.1' }
              },
              unquote: true
            }]
          }
        }
      ]
    });

    for (const invalid of [
      '.card { value: .type; }',
      '.card { value: .type.isnumber(.math.e); }',
      '.card { $w: 1; value: $w + 1; }',
      '.card { $w: 1px; value: $w + 1px; }',
      '.card { $w: 1px; base: 2px; value: $w + .base; }',
      '.card { value: $.1; }'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
    expect(parse('.card { $w: 2; value: $(.w + 1); }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [
        { type: 'VariableDeclaration', name: 'w' },
        {
          type: 'Declaration',
          name: 'value',
          value: {
            type: 'Interpolation',
            parts: [{
              ref: {
                type: 'Expression',
                value: {
                  type: 'Operation',
                  operator: '+',
                  left: {
                    type: 'Reference',
                    base: { type: 'Lookup', kind: 'entry', raw: '$' },
                    steps: [{ type: 'LookupStep', kind: 'member', name: 'w' }],
                    raw: '.w'
                  },
                  right: { type: 'Dimension', number: 1, unit: '', raw: '1' }
                }
              },
              unquote: true
            }]
          }
        }
      ] }]
    });
    expect(parse('.card { $w: 2; value: $(.w > 0); }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [
        { type: 'VariableDeclaration', name: 'w' },
        {
          type: 'Declaration',
          name: 'value',
          value: {
            type: 'Interpolation',
            parts: [{
              ref: {
                type: 'Expression',
                value: {
                  type: 'Condition',
                  guard: {
                    g: 'cmp',
                    op: '>',
                    left: {
                      type: 'Reference',
                      base: { type: 'Lookup', kind: 'entry', raw: '$' },
                      steps: [{ type: 'LookupStep', kind: 'member', name: 'w' }],
                      raw: '.w'
                    },
                    right: { type: 'Dimension', number: 0, unit: '', raw: '0' }
                  }
                }
              },
              unquote: true
            }]
          }
        }
      ] }]
    });
    expect(parse('.card { value: .1; }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [{ value: { type: 'Dimension', number: 0.1, raw: '.1' } }] }]
    });
    expect(parse('$tokens: #{ tone: blue; }; .card { root: $($.tokens.tone); ns: $($tokens.tone); }')).toMatchObject({
      rules: [
        { type: 'VariableDeclaration', name: 'tokens' },
        { type: 'Ruleset', rules: [
          { name: 'root', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Reference', base: { type: 'Lookup', kind: 'entry', raw: '$' }, steps: [{ type: 'LookupStep', kind: 'member', name: 'tokens' }, { type: 'LookupStep', kind: 'member', name: 'tone' }], raw: '$.tokens.tone' } } }] } },
          { name: 'ns', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Reference', base: { type: 'Lookup', kind: 'entry', raw: '$' }, steps: [{ type: 'LookupStep', kind: 'member', name: 'tokens' }, { type: 'LookupStep', kind: 'member', name: 'tone' }], raw: '$tokens.tone' } } }] } }
        ] }
      ]
    });

    const evaluator = buildEvaluator(makeLessRegistry());
    const render = (text: string): string | undefined => serialize(parse(text), { evaluator }).css;
    expect(render('$tokens: #{ tone: blue; }; .card { $local: blue; tone: red; $w: 3px; base: 2px; from-ns: $tokens.tone; from-root: $.tokens.tone; expr-ns: $($tokens.tone); expr-root: $($.tokens.tone); from-var: $.local; from-prop: $.tone; width: $(.w + .base); decimal: $(.1); }')).toBe(
      '.card {\n  tone: red;\n  base: 2px;\n  from-ns: blue;\n  from-root: blue;\n  expr-ns: blue;\n  expr-root: blue;\n  from-var: blue;\n  from-prop: red;\n  width: 5px;\n  decimal: 0.1;\n}\n'
    );
    const ambiguity = (text: string): unknown => {
      try {
        render(text);
      } catch (error) {
        return error;
      }
      return undefined;
    };
    expect(ambiguity('.card { $same: blue; same: red; value: $.same; }'))
      .toMatchObject({ code: 'resolve/ambiguous-member' });
    expect(ambiguity('.card { $same: #{ tone: blue; }; same: red; value: $same.tone; }'))
      .toMatchObject({ code: 'resolve/ambiguous-member' });
  });

  it('lowers Jess live/scoped references and lookup-bearing writes directly', () => {
    const source = '$live: one; $^scoped: two; $live?: three; $^scoped?: four; $live := five; $^scoped := six; .card { live: $live; scoped: $^scoped; }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { name: 'live', write: { mode: 'declare' } },
        { name: 'scoped', write: { mode: 'declare' } },
        { name: 'live', write: { mode: 'if-absent', scope: 'live' } },
        { name: 'scoped', write: { mode: 'if-absent', scope: 'scoped' } },
        { name: 'live', write: { mode: 'reassign', scope: 'live' } },
        { name: 'scoped', write: { mode: 'reassign', scope: 'scoped' } },
        { type: 'Ruleset', rules: [
          { value: { type: 'Lookup', kind: 'var', name: 'live', raw: '$live', scope: 'live' } },
          { value: { type: 'Lookup', kind: 'var', name: 'scoped', raw: '$^scoped', scope: 'scoped' } }
        ] }
      ]
    });
    expect(parse(source)).toMatchObject({
      rules: [
        { write: { mode: 'declare' } }, { write: { mode: 'declare' } },
        { write: { mode: 'if-absent', scope: 'live' } }, { write: { mode: 'if-absent', scope: 'scoped' } },
        { write: { mode: 'reassign', scope: 'live' } }, { write: { mode: 'reassign', scope: 'scoped' } },
        { type: 'Ruleset' }
      ]
    });

    for (const unsupported of ['$!live: one;', '$$scoped: two;', '$$$scoped: two;', '$live ?: three;', '$live ? : three;', '$^ scoped: two;', '$ live: one;', '.card { value: $ live; }']) {
      expect(() => parse(unsupported), unsupported).toThrow(SyntaxError);
    }
  });

  it('lowers static unquoted Jess escape strings through public parse without widening escaped interpolation', () => {
    const source = '.asset { double: ~"theme"; single: ~\'tone\'; }';
    const cst = parseJessCst(source);
    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();

    expect(parse(source)).toMatchObject({
      type: 'Stylesheet',
      rules: [{ type: 'Ruleset', rules: [
        { type: 'Declaration', name: 'double', value: { type: 'Quoted', raw: '~"theme"', value: 'theme', quote: '"', escaped: true } },
        { type: 'Declaration', name: 'single', value: { type: 'Quoted', raw: '~\'tone\'', value: 'tone', quote: '\'', escaped: true } }
      ] }]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.asset {\n  double: theme;\n  single: tone;\n}\n'
    );

    /*
     * An escaped string that carries interpolation is the same escaped
     * `Quoted`, its content template in `interp` (owner 2026-10-06, ledger V3).
     */
    expect(parse('$theme: dark; .asset { value: ~"${theme}"; }')).toMatchObject({
      rules: [
        { type: 'VariableDeclaration', name: 'theme' },
        { type: 'Ruleset', rules: [{
          type: 'Declaration',
          name: 'value',
          value: {
            type: 'Quoted',
            raw: '~"${theme}"',
            value: '${theme}',
            quote: '"',
            escaped: true,
            interp: { type: 'Interpolation', parts: [{ ref: { type: 'Lookup', kind: 'var', name: 'theme', raw: '$theme' }, unquote: true }] }
          }
        }] }
      ]
    });
  });

  // Documented at docs/jess/02-Language/08-interpolation.mdx ("Any plain output").
  it('constructs escaped Jess strings that carry interpolation as escaped Quoted templates', () => {
    const source = '$color-name: "red"; $w: 4px; .container { color: ~"${color-name}"; tone: ~\'$($w * 2)\'; }';
    expect(parse(source)).toMatchObject({
      rules: [
        { type: 'VariableDeclaration', name: 'color-name' },
        { type: 'VariableDeclaration', name: 'w' },
        { type: 'Ruleset', rules: [
          { name: 'color', value: { type: 'Quoted', escaped: true, quote: '"', interp: { type: 'Interpolation', parts: [{ ref: { type: 'Lookup', kind: 'var', name: 'color-name', raw: '$color-name' }, unquote: true }] } } },
          { name: 'tone', value: { type: 'Quoted', escaped: true, quote: '\'', interp: { type: 'Interpolation', parts: [{ ref: { type: 'Expression' }, unquote: true }] } } }
        ] }
      ]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.container {\n  color: red;\n  tone: 8px;\n}\n'
    );
    expect(serialize(
      parse('$n: 3.5; .a { width: ~"calc(100% - ${n}px)"; }'),
      { evaluator: buildEvaluator(makeLessRegistry()) }
    ).css).toBe('.a {\n  width: calc(100% - 3.5px);\n}\n');
  });

  it('constructs plain CSS slash-separated declaration values as explicit slash lists', () => {
    expect(parse('.x { grid-area: 1 / 2; }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [{
        name: 'grid-area',
        value: { type: 'List', sep: '/', value: [{ type: 'Dimension', raw: '1' }, { type: 'Dimension', raw: '2' }] }
      }] }]
    });

    /*
     * The slash groups only its direct neighbours (P33 as amended 2026-09-24):
     * `(12px/1.5)` is the group, and `sans-serif` is the next space-list item.
     */
    expect(parse('.x { font: 12px/1.5 sans-serif; }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [{
        name: 'font',
        value: [
          { type: 'List', sep: '/', value: [{ type: 'Dimension', raw: '12px' }, { type: 'Dimension', raw: '1.5' }] },
          { type: 'Keyword', value: 'sans-serif', raw: 'sans-serif' }
        ]
      }] }]
    });
    const evaluator = buildEvaluator(makeLessRegistry());
    expect(serialize(parse('.x { grid-area: 1 / 2; a: 1 / 2 / 3; b: a / b; }'), { evaluator }).css).toBe(
      '.x {\n  grid-area: 1 / 2;\n  a: 1 / 2 / 3;\n  b: a / b;\n}\n'
    );

    /*
     * A `$`-headed left side keeps its existing left-factored slash reduction,
     * and a modern function component takes the same slash group a value does.
     */
    expect(serialize(parse('$w: 1; .x { slash: $w / 2; color: rgb(15 23 42 / 0.22); }'), { evaluator }).css).toBe(
      '.x {\n  slash: 1 / 2;\n  color: rgb(15 23 42 / 0.22);\n}\n'
    );
    for (const invalid of ['.x { a: / 2; }', '.x { a: 1 /; }']) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  it('routes value identifiers and glued function openers through owning value nodes', () => {
    expect(parse('.x { color: rgb(15 23 42 / 0.22); image: url(images/${file}.svg); keyword: red; custom: --accent; }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [
        { name: 'color', value: { type: 'FunctionCall', name: 'rgb' } },
        { name: 'image', value: { type: 'Url' } },
        { name: 'keyword', value: { type: 'Keyword', value: 'red', raw: 'red' } },
        { name: 'custom', value: { type: 'Keyword', value: '--accent', raw: '--accent' } }
      ] }]
    });

    /*
     * Only the GLUED `rgb(…)` opener is a FunctionCall. With a space, `rgb (…)`
     * is an identifier followed by a plain css-syntax-3 §5.4.7 paren block
     * (P18(a)) — the same two atoms CSS and SCSS produce — not a function call.
     */
    expect(parse('.x { color: rgb (15 23 42); }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [
        { name: 'color', value: [
          { type: 'Keyword', value: 'rgb', raw: 'rgb' },
          { type: 'Block', delimiter: 'paren' }
        ] }
      ] }]
    });
  });

  it('keeps css-syntax-3 §4.3.6 escapes inside an unquoted url() body', () => {
    /*
     * `\ ` and `\)` are ordinary escaped code points in an unquoted url-token,
     * so the base css/less/scss dialects accept them and Jess must too. The
     * escaped bytes stay verbatim in the Url payload.
     */
    expect(parse('a { background: url(a\\ b.png) }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [
        { name: 'background', value: { type: 'Url', value: { type: 'Any', value: 'a\\ b.png', raw: 'a\\ b.png' } } }
      ] }]
    });
    expect(parse('a { background: url(a\\)b.png) }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [
        { name: 'background', value: { type: 'Url', value: { type: 'Any', value: 'a\\)b.png', raw: 'a\\)b.png' } } }
      ] }]
    });
  });

  it('reads a collection member in condition position exactly as in value position', () => {
    const source = '$c: #{ x: 4px; }; $if ($c.x > 0) { .a { width: $($c.x * 2); } }';
    expect(parse(source)).toMatchObject({
      rules: [
        { type: 'VariableDeclaration', name: 'c' },
        { type: 'If', branches: [{ guard: { g: 'cmp', op: '>', left: { type: 'Reference', raw: '$c.x' } } }] }
      ]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.a {\n  width: 8px;\n}\n'
    );

    const truthyMember = '$flags: #{ enableShadow: true; }; $if ($flags.enableShadow) { .a { color: blue; } }';
    expect(parse(truthyMember)).toMatchObject({
      rules: [
        { type: 'VariableDeclaration', name: 'flags' },
        { type: 'If', branches: [{ guard: { g: 'truth', value: { type: 'Reference', raw: '$flags.enableShadow' } } }] }
      ]
    });
    expect(serialize(parse(truthyMember), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.a {\n  color: blue;\n}\n'
    );
  });

  it('constructs parenthesized sub-groups and comments inside $( … )', () => {
    expect(parse('.a { width: $(2px * (2 + 1)); }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [{
        name: 'width',
        value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Operation', operator: '*', right: { type: 'Block' } } } }] }
      }] }]
    });
    const evaluator = buildEvaluator(makeLessRegistry());
    expect(serialize(parse('.a { width: $(2px * (2 + 1)); height: $(2px /* nudge */ * 2); depth: $(/* lead */ 1px + 1px); }'), { evaluator }).css).toBe(
      '.a {\n  width: 6px;\n  height: 4px;\n  depth: 2px;\n}\n'
    );
  });

  it('constructs an authored literal tail after a value-position interpolation', () => {
    expect(parse('$w: 20; .a { width: $($w)px; }')).toMatchObject({
      rules: [
        { type: 'VariableDeclaration', name: 'w' },
        { type: 'Ruleset', rules: [{
          name: 'width',
          value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression' }, unquote: true }, { lit: 'px' }] }
        }] }
      ]
    });
    const evaluator = buildEvaluator(makeLessRegistry());
    expect(serialize(parse('$w: 20; $side: left; .a { width: $($w)px; margin-${side}: $[w]px; ratio: $[w]%; }'), { evaluator }).css).toBe(
      '.a {\n  width: 20px;\n  margin-left: 20px;\n  ratio: 20%;\n}\n'
    );
  });

  /*
   * `through` is the Sass `@for` spelling; a Jess range is `1 to 3` / `1 to <3`.
   * It has to fail as a positioned parse error, never as an internal reduction
   * throw from a space-adjacency run that has no iteration semantics.
   */
  it('keeps a non-iterable $for source out of the route as a parse error', () => {
    for (const invalid of ['$for ($i of 1 through 3) { .a { c: $i; } }', '$for ($i of red blue) { .a { c: $i; } }']) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
    expect(parse('$for ($i of 1 to 3) { .a { c: $i; } }')).toMatchObject({
      rules: [{ type: 'For', iterable: { type: 'Range' } }]
    });
  });

  it('keeps ordinary CSS declaration priority as a typed Declaration field', () => {
    for (const source of [
      '.card { color: red !IMPORTANT; }',
      '.card { color: red /* before */ ! /* between */ IMPORTANT /* after */; }',
      '.card { color: red // before marker\n !important; background: blue; }',
      '.card { color: red ! // between marker and name\n IMPORTANT; background: blue; }',
      '.card { color: red !important // after name\n; background: blue; }'
    ]) {
      const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(direct.ok, source).toBe(true);
      expect(direct.unconsumedFrom, source).toBeNull();
      const document = parse(source);
      expect(document).toMatchObject({ type: 'Stylesheet', rules: [{ type: 'Ruleset' }] });
      const rule = document.rules[0];
      if (rule?.type !== 'Ruleset') {
        throw new Error('expected a rule containing the important declaration');
      }
      expect(rule.rules[0]).toMatchObject(
        { type: 'Declaration', name: 'color', value: { type: 'Keyword', value: 'red', raw: 'red' }, important: true }
      );

      /*
       * A comment authored AFTER the priority marker is the declaration's
       * inline trailing comment and is retained, byte for byte as css and Less
       * retain it. Match the priority rather than the whole line so the one
       * source that carries such a comment is not a separate case.
       */
      expect(serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css, source)
        .toMatch(/ {2}color: red !important[^\n]*;\n/);
    }

    for (const source of [
      '.outer { .inner { color: red // before marker\n !important // after priority\n; background: blue; } }',
      '@media screen { color: red // before marker\n !important // after priority\n; background: blue; }'
    ]) {
      const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(direct.ok, source).toBe(true);
      expect(direct.unconsumedFrom, source).toBeNull();
      expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css, source).toContain(
        'color: red !important;\n'
      );
    }

    for (const source of [
      '.card { color: red !; }',
      '.card { color: red !important-extra; }',
      '.card { color: red !important blue; }',

      /*
       * A `//` comment owns the rest of its line, including a same-line `;`.
       * The priority must therefore end on a following line before its terminator.
       */
      '.card { color: red !important // consumes terminator; }'
    ]) {
      const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(direct.ok && direct.unconsumedFrom === null, source).toBe(false);
    }
  });

  it('keeps arithmetic expression-only while preserving slash and signed value boundaries', () => {
    const source = '$w: 2px; .card { signed: $w -1; slash: $w / 2; scoped: $^w; wrapped: $($w / 2); scoped-wrapped: $(^w + 1px); scoped-compare: $(^w > 0px); }';
    const cst = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'w' },
        { type: 'Ruleset', rules: [
          { type: 'Declaration', name: 'signed', value: [{ type: 'Lookup', kind: 'var', name: 'w', raw: '$w' }, { type: 'Dimension', raw: '-1' }] },
          { type: 'Declaration', name: 'slash', value: { type: 'List', sep: '/', value: [{ type: 'Lookup', kind: 'var', name: 'w', raw: '$w' }, { type: 'Dimension', raw: '2' }] } },
          { type: 'Declaration', name: 'scoped', value: { type: 'Lookup', kind: 'var', name: 'w', raw: '$^w', scope: 'scoped' } },
          { type: 'Declaration', name: 'wrapped', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Operation', operator: '/' } }, unquote: true }] } },
          { type: 'Declaration', name: 'scoped-wrapped', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Operation', operator: '+', left: { type: 'Lookup', kind: 'var', name: 'w', raw: '^w', scope: 'scoped' } } }, unquote: true }] } },
          { type: 'Declaration', name: 'scoped-compare', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Condition', guard: { g: 'cmp', op: '>', left: { type: 'Lookup', kind: 'var', name: 'w', raw: '^w', scope: 'scoped' } } } }, unquote: true }] } }
        ] }
      ]
    });
    expect(parse(source)).toMatchObject({
      rules: [{ type: 'VariableDeclaration' }, { type: 'Ruleset', rules: [
        { value: [{ type: 'Lookup', kind: 'var', name: 'w', raw: '$w' }, { type: 'Dimension', raw: '-1' }] },
        { value: { type: 'List', sep: '/' } },
        { value: { type: 'Lookup', kind: 'var', name: 'w', raw: '$^w', scope: 'scoped' } },
        { value: { type: 'Interpolation' } },
        { value: { type: 'Interpolation' } },
        { value: { type: 'Interpolation' } }
      ] }]
    });

    /*
     * `scoped-compare` used to emit `^w > 0px` — the un-evaluated source, with
     * the scoped-lookup sigil leaking into the output. That was OPERATIONS.md
     * §7.1: the `Condition` value lane emitted verbatim on the premise that a
     * condition reaching it must be a mis-parse, which is false for `.jess`,
     * where `$( … )` is exactly where a comparison legitimately lands.
     */
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.card {\n  signed: 2px -1;\n  slash: 2px / 2;\n  scoped: 2px;\n  wrapped: 1px;\n  scoped-wrapped: 3px;\n  scoped-compare: true;\n}\n'
    );

    /*
     * Arithmetic and comparison operators belong to the explicit `$(...)`
     * expression grammar. Glued signs remain ordinary value items.
     */
    expect(parse('$w: 2; .card { glued-plus: $w +1; }')).toMatchObject({
      rules: [
        { type: 'VariableDeclaration' },
        { type: 'Ruleset', rules: [
          { name: 'glued-plus', value: [{ type: 'Lookup', kind: 'var', name: 'w', raw: '$w' }, { type: 'Dimension', raw: '+1' }] }
        ] }
      ]
    });

    /* A `*` is the delim css reads, and between two numbers or variables an error at the `*` (P45), not a stop. */
    const multiplied = parseRecovering('$w: 2px; .card { x: $w * 2; }');
    expect(multiplied.recovered.map(error => error.code)).toEqual(['parse/arithmetic-outside-expression']);
    expect(multiplied.document.rules[1]).toMatchObject({
      rules: [{ value: [{ type: 'Lookup', name: 'w' }, { type: 'Any', value: '*', raw: '*' }, { type: 'Dimension', raw: '2' }] }]
    });
    for (const invalid of [
      '$w: 2px; .card { x: $w + 1px; }',
      '$w: 2px; .card { x: $w / 2 + 1; }',
      '$w: 2px; .card { x: $w % 2; }',
      '$w: 2px; .card { x: ^w; }',
      '$w: 2px; .card { x: ^w + 1px; }'
    ]) {
      const rejected = run(jessGrammar.Stylesheet, invalid, { trivia: jessGrammar.whitespace });
      expect(rejected.ok && rejected.unconsumedFrom === null, invalid).toBe(false);
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }

    /*
     * `=` is not a `.jess` operator outside `$( … )`: it is CSS's `=` delim
     * between component values (ledger N18), written as authored.
     */
    expect(parse('$w: 2px; .card { x: $w = 2px; }')).toMatchObject({
      rules: [{ type: 'VariableDeclaration' }, { type: 'Ruleset', rules: [
        { value: [{ type: 'Lookup', kind: 'var', name: 'w' }, { type: 'Any', value: '=', raw: '=' }, { type: 'Dimension', raw: '2px' }] }
      ] }]
    });
  });

  it('keeps declaration-entry lookup and operators inside explicit Jess expressions', () => {
    const source = '.card { predicate: $(.type.isnumber(.math.e)); math: $(.w + 1); comparison: $(.w > 0); rooted: $($.decl); namespaced: $($ns.decl); decimal: .1; }';
    const cst = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(parse(source)).toMatchObject({
      rules: [{
        type: 'Ruleset',
        rules: [
          { name: 'predicate', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Reference', base: { type: 'Lookup', kind: 'entry' }, raw: '.type.isnumber(.math.e)' } } }] } },
          { name: 'math', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Operation', operator: '+', left: { type: 'Reference', base: { type: 'Lookup', kind: 'entry' }, raw: '.w' } } } }] } },
          { name: 'comparison', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Condition', guard: { g: 'cmp', op: '>', left: { type: 'Reference', base: { type: 'Lookup', kind: 'entry' }, raw: '.w' } } } } }] } },
          { name: 'rooted', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Reference', base: { type: 'Lookup', kind: 'entry' }, raw: '$.decl' } } }] } },
          { name: 'namespaced', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Reference', base: { type: 'Lookup', kind: 'entry' }, raw: '$ns.decl' } } }] } },
          { name: 'decimal', value: { type: 'Dimension', number: 0.1, raw: '.1' } }
        ]
      }]
    });

    for (const invalid of [
      '.card { value: $w + 1; }',
      '.card { value: .type.isnumber(.math.e); }'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  it('parses a static selector list inside selector() and rejects dynamic selector content', () => {
    const source = '$targets: selector(.notice, main > .card:not(.muted, .disabled):nth-child(2n+1 of .item), .tail:nth-child(-n+2));';
    const cst = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(hasCstGrammar(cst.tree, 'SelectorCapture')).toBe(true);
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet',
      rules: [{
        type: 'VariableDeclaration',
        name: 'targets',
        value: {
          type: 'SelectorCapture',
          branches: ['.notice', 'main > .card:not(.muted, .disabled):nth-child(2n+1 of .item)', '.tail:nth-child(-n+2)'],
          raw: 'selector(.notice, main > .card:not(.muted, .disabled):nth-child(2n+1 of .item), .tail:nth-child(-n+2))'
        }
      }]
    });
    expect(parse(source)).toMatchObject({
      rules: [{ value: { type: 'SelectorCapture', branches: ['.notice', 'main > .card:not(.muted, .disabled):nth-child(2n+1 of .item)', '.tail:nth-child(-n+2)'] } }]
    });

    expect(parse('$s: selector( .a > .b ~ .c + .d , input[type=text], a:hover::before, &.x, & + & );')).toMatchObject({
      rules: [{ value: { type: 'SelectorCapture', branches: ['.a > .b ~ .c + .d', 'input[type=text]', 'a:hover::before', '&.x', '& + &'] } }]
    });
    expect(parse('$s: SELECTOR(apple, satsuma);')).toMatchObject({
      rules: [{ value: { type: 'SelectorCapture', branches: ['apple', 'satsuma'], raw: 'selector(apple, satsuma)' } }]
    });
    expect(parse('$s: selector(a), selector(b);')).toMatchObject({
      rules: [{ value: { type: 'List', value: [{ type: 'SelectorCapture', branches: ['a'] }, { type: 'SelectorCapture', branches: ['b'] }] } }]
    });
  });

  it('reads what selector() cannot capture, then reports it at its span (P45)', () => {
    for (const [source, code, at] of [
      ['$t: selector($[selector]);', 'parse/selector-capture-argument', '$[selector]'],
      ['$t: selector(.card-$[tone]);', 'parse/selector-capture-argument', '$[tone]'],
      ['$t: selector(1px);', 'parse/selector-capture-argument', '1px'],
      ['$t: selector($x);', 'parse/selector-capture-argument', '$x'],
      ['$t: selector( .a, "b" );', 'parse/selector-capture-argument', ', "b"'],
      ['$t: selector();', 'parse/selector-capture-argument', 'selector()'],
      ['$t: selector( );', 'parse/selector-capture-argument', 'selector( )'],
      ['$t: selector(x {)} y);', 'parse/selector-capture-argument', '{)} y']
    ] as const) {
      const { document, recovered } = parseRecovering(source);
      expect(recovered.map(error => `${error.code} ${source.slice(error.offset, error.endOffset)}`), source).toEqual([`${code} ${at}`]);
      expect(document.rules[0], source).toMatchObject({ value: { type: 'Any' } });
      expect(() => parse(source), source).toThrow(SyntaxError);
    }
  });

  it.each([
    ['.x { a: selector(1px) { b: c; } }', 'a: selector(1px)', 'b'],
    ['.x { a:hover selector(1px) { b: c; } }', 'a:hover selector(1px)', 'b'],
    ['.x { a:b selector(1px), .c { d: e } }', 'a:b selector(1px), .c', 'd']
  ])('reads %j as a nested rule whose prelude no selector reads, then reports it (P45)', (source, prelude, name) => {
    const { document, recovered } = parseRecovering(source);
    expect(recovered.map(error => [error.code, source.slice(error.offset, error.endOffset)])).toEqual([['parse/invalid-rule-prelude', prelude]]);
    expect(document.rules[0]).toMatchObject({
      type: 'Ruleset',
      rules: [{
        type: 'Ruleset',
        selector: { type: 'SelectorList', selectors: [{ type: 'SimpleSelector', text: prelude }] },
        rules: [{ type: 'Declaration', name }]
      }]
    });
    expect(() => parse(source)).toThrow(expect.objectContaining({ code: 'parse/invalid-rule-prelude' }));
  });

  it('still reads a glued pseudo before a block as the nested rule\'s selector', () => {
    const { document, recovered } = parseRecovering('.x { a:hover { b: c } }');
    expect(recovered).toEqual([]);
    expect(document.rules[0]).toMatchObject({
      rules: [{
        type: 'Ruleset',
        selector: { selectors: [{ type: 'CompoundSelector', value: [{ text: 'a' }, { text: ':hover' }] }] },
        rules: [{ type: 'Declaration', name: 'b' }]
      }]
    });
  });

  /* Once P45 residuals: a delim-led value and a `*` delim (balanced-value-shapes.test.ts). */
  it.each(['$t: * [.notice];', 'a { b: 2*[3]; }'])('parses `%s`', (source) => {
    expect(parseRecovering(source).document).toBeDefined();
  });

  /* P45 residual, balanced input that still stops the parse; it predates selector() (ledger P49 NOTES). */
  it.fails.each(['$t: selector(.a:nth-child(2n+1of .b));'])('parses `%s`', (source) => {
    expect(parseRecovering(source).document).toBeDefined();
  });

  /* A `:not()` argument reads interpolation as a selector does (ledger P21); a capture holds text, so it is the capture's error. */
  it('parses `$t: selector(.a:not(${t}));` and reports the capture', () => {
    const { document, recovered } = parseRecovering('$t: selector(.a:not(${t}));');
    expect(document).toBeDefined();
    expect(recovered.map(error => error.name)).toEqual(['JessSelectorCaptureArgumentError']);
  });

  /* `:is()` and `:where()` take a forgiving selector list (Selectors 4 §16.1, owner 2026-10-20): a capture keeps a non-selector item as written. */
  it.each([
    ['.a:is(1px) {}', ['1px']],
    ['$t: selector(.a:is(1px));', ['1px']],
    ['.a:where() {}', []]
  ])('parses `%s` and records each item that is not a selector', (source, forgiven) => {
    const { document, recovered } = parseRecovering(source);
    expect(recovered).toEqual([]);
    expect(forgivenSelectorItemsOf(document).map(item => item.written)).toEqual(forgiven);
  });

  it('keeps selector() inside an @supports prelude the CSS feature test', () => {
    const source = '@supports selector(.a ~ .b) { .x { c: d; } }';
    expect(JSON.stringify(parse(source))).not.toContain('SelectorCapture');
  });

  it('keeps static selector-list structure aligned with ordinary selectors', () => {
    for (const source of [
      '.notice',
      'main > .card:not(.muted, .disabled):nth-child(2n+1 of .item)',
      '.tail:nth-child(-n+2), [lang|=en]'
    ]) {
      const captured = run(jessGrammar.PseudoSelectorList, source, { trivia: jessGrammar.whitespace });
      const ordinary = run(jessGrammar.SelectorList, source, { trivia: jessGrammar.whitespace });
      expect(captured.ok && captured.unconsumedFrom === null, source).toBe(true);
      expect(ordinary.ok && ordinary.unconsumedFrom === null, source).toBe(true);

      /*
       * STRUCTURE, not provenance. The ordinary `SelectorList` carries a source
       * span — a ruleset reads its statement start off it — while a pseudo
       * argument never does, exactly as Less draws the line. The claim here is
       * that the two productions recognise the same selector, so compare the
       * semantic shape.
       */
      expect(bare(captured.value)).toEqual(bare(ordinary.value));
    }
  });

  it('retains whitelisted selector-function pseudo arguments as structure, not baked text', () => {
    const secondSimple = (source: string): SimpleToken => {
      const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(result.ok && result.unconsumedFrom === null, source).toBe(true);
      const rule = stylesheet(result.value).rules.find((child): child is Ruleset => isRecord(child) && child.type === 'Ruleset');
      expect(rule, source).toBeDefined();
      const term = firstSelectorTerm(rule!.selector.selectors[0]);
      if (term.type !== 'CompoundSelector') {
        throw new TypeError('Expected a compound selector');
      }
      return term.value[1]!;
    };

    /*
     * `:is` keeps the parsed `SelectorList` as `args` (structure), forces `text`
     * to null (core serialization owns the join), and is crossable.
     */
    const isPseudo = secondSimple('.x:is(.a, .b) { c: d; }');
    expect(isPseudo).toMatchObject({
      type: 'PseudoSelector',
      name: ':is',
      text: null,
      crossable: true,
      args: { type: 'SelectorList', selectors: [{ type: 'SimpleSelector', text: '.a' }, { type: 'SimpleSelector', text: '.b' }] }
    });

    /*
     * Parser stores STRUCTURE only: the inner complex `_canon` memo is never
     * populated at parse (the earlier baked-text approach set it eagerly).
     */
    expect(isPseudo.type).toBe('PseudoSelector');
    if (isPseudo.type === 'PseudoSelector') {
      expect(isPseudo.args).not.toBeNull();
      for (const branch of isPseudo.args!.selectors) {
        expect(branch._canon).toBeUndefined();
      }
    }

    // `:not` is structured too but SEALED — not a boundary extend forks through.
    expect(secondSimple('.x:not(.a, .b) { c: d; }')).toMatchObject({
      type: 'PseudoSelector',
      name: ':not',
      text: null,
      crossable: false,
      args: { type: 'SelectorList' }
    });

    /*
     * Core owns the inline `:is(a, b)` join, so authored spacing is normalized
     * identically whether or not the source had a space after the comma.
     */
    for (const source of ['.x:is(.a,.b) { c: d; }', '.x:is(.a, .b) { c: d; }']) {
      const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(serialize(stylesheet(result.value)).css).toBe('.x:is(.a, .b) {\n  c: d;\n}\n');
    }

    /*
     * An `$[…]` lookup is invalid in a pseudo argument, which is not a static `SelectorList`, so it
     * never reaches the structured path: it stays opaque exactly as before (the
     * Jess selector chain has no typed interpolation for pseudo args yet, so the
     * rule does not fully parse). In `:is()`'s forgiving selector list the item
     * is not a selector, so it is kept as written.
     */
    const rejected = run(jessGrammar.Stylesheet, '.x:not(.a-$[t]) { c: d; }', { trivia: jessGrammar.whitespace });
    expect(rejected.ok && rejected.unconsumedFrom === null).toBe(false);
    expect(forgivenSelectorItemsOf(parse('.x:is(.card-$[t]) { c: d; }')).map(item => item.written)).toEqual(['.card-$[t]']);
  });

  it('accepts a leading combinator in a selector-pseudo argument (selectors-4 §4.2)', () => {
    /*
     * A `:has()` argument is a `<relative-selector-list>`, so a branch may open
     * with a combinator (`:has(> .b)`). css/less/scss all admit a leading
     * combinator on the shared selector-pseudo argument; Jess converges to that
     * shape, keeping the branch as a structured `RelativeSelector` in `args`.
     */
    expect(parse('.x:has(> .b) { color: red; }')).toMatchObject({
      type: 'Stylesheet',
      rules: [{
        type: 'Ruleset',
        selector: {
          type: 'SelectorList',
          selectors: [{
            type: 'CompoundSelector',
            value: [
              { text: '.x' },
              {
                type: 'PseudoSelector',
                name: ':has',
                args: { type: 'SelectorList', selectors: [{ type: 'RelativeSelector', value: ['>', { text: '.b' }] }] }
              }
            ]
          }]
        }
      }]
    });

    // The structured relative branch serializes back byte-identically.
    for (const [source, expected] of [
      ['.x:has(> .b) { color: red; }', '.x:has(> .b) {\n  color: red;\n}\n'],
      ['.x:has(+ .b) { color: red; }', '.x:has(+ .b) {\n  color: red;\n}\n'],
      ['.x:has(~ .b) { color: red; }', '.x:has(~ .b) {\n  color: red;\n}\n']
    ] as const) {
      expect(serialize(parse(source)).css, source).toEqual(expected);
    }
  });

  it('rejects paren-less nth pseudo names at the identifier boundary (cross-dialect divergence unification)', () => {
    /*
     * A bare, paren-less nth name is not a keyword pseudo — it must reach the
     * structured nth arms with an immediate `(` or be rejected, matching Less's
     * identifier-boundary guard (design §7). Jess is already selector-only for
     * `:not`, so `:not(2n+1)` already rejects; this closes the remaining bare-nth
     * divergence with css/less.
     */
    for (const source of [
      '.x:nth-child { color: red; }',
      '.x:nth-of-type { color: red; }',
      '.x:nth-last-child { color: red; }',
      '.x:nth-last-of-type { color: red; }',
      '.x:not(2n+1) { color: red; }'
    ]) {
      const rejected = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(rejected.ok && rejected.unconsumedFrom === null, source).toBe(false);
    }

    for (const source of [
      '.x:nth-child(2n+1) { color: red; }',
      '.x:nth-of-type(2n) { color: red; }',
      '.x:not(.a) { color: red; }',
      '.x:is(.a, .b) { color: red; }',
      '.x:lang(en) { color: red; }'
    ]) {
      const accepted = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(accepted.ok && accepted.unconsumedFrom === null, source).toBe(true);
    }
  });

  it('rejects whitespace-separated static pseudo colons on the direct AST path', () => {
    for (const source of [
      '.card : hover { color: red; }',
      '.card: hover { color: red; }'
    ]) {
      const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

      expect(direct.ok && direct.unconsumedFrom === null, source).toBe(false);
    }
  });

  it('gives an unknown functional pseudo the general any-value argument (Selectors-4 §3.5)', () => {
    /*
     * Whether a pseudo-class exists is a language-service fact, not a parse
     * decision: an unknown functional pseudo takes `<any-value>`, so rejecting it
     * turned a diagnosable squiggle into a lost file. The other three dialects
     * already run this delimiter-aware verbatim scan for the same class.
     */
    for (const [source, text] of [
      ['.x:totally-made-up(1) { color: red; }', ':totally-made-up(1)'],
      ['.x:totally-made-up("en-US") { color: red; }', ':totally-made-up("en-US")'],

      /*
       * The scan is delimiter-aware: a `)` inside a string or a bracket group is
       * argument content, not the argument's close.
       */
      ['.x:future-thing("b(c)") { color: red; }', ':future-thing("b(c)")'],
      ['.x:future-thing([d]) { color: red; }', ':future-thing([d])'],
      ['.x:future-thing(foo(bar[qux])) { color: red; }', ':future-thing(foo(bar[qux]))'],
      ['.x:future-thing(/* nested ) */ [d]) { color: red; }', ':future-thing(/* nested ) */ [d])']
    ] as const) {
      expect(bare(parse(source)), source).toMatchObject({
        rules: [{ type: 'Ruleset', selector: { selectors: [{ type: 'CompoundSelector', value: [{ text: '.x' }, { text }] }] } }]
      });
    }

    /*
     * The selector-argument class keeps its selector-ONLY argument: a failed
     * selector must reject the whole pseudo rather than fall through to the
     * any-value scan, and a Jess interpolation must stay typed rather than being
     * flattened into opaque argument text. (`:is()` and `:where()` take a
     * forgiving selector list instead, which keeps a non-selector item.)
     */
    for (const source of [
      '.x:not(2n+1) { color: red; }',
      '.x:has(2n+1) { color: red; }',
      '.x:nth-child(+ n) { color: red; }',
      '.x:nth-child(+ n-5) { color: red; }',
      '.x:nth-child(1 - n) { color: red; }',
      '.x:nth-child(2 n + 2) { color: red; }',
      '.x:nth-child(- 2n) { color: red; }',
      '.x:totally-made-up($name) { color: red; }'
    ]) {
      const rejected = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(rejected.ok && rejected.unconsumedFrom === null, source).toBe(false);
    }
  });

  it('accepts An+B and selector pseudo whitespace as valid CSS, normalizing surrounding argument space', () => {
    /*
     * Valid CSS is valid .jess: Selectors-4 §6.6.2 permits OPTIONAL whitespace
     * around the `+`/`-` sign, and CSS permits insignificant whitespace
     * surrounding any functional pseudo's argument inside the parens
     * (https://www.w3.org/TR/selectors-4/#anb-microsyntax). Neither carries
     * meaning: the An+B emits unspaced (ledger F2) and surrounding paren
     * whitespace is normalized away, exactly as the canonical CSS grammar and
     * the other dialects do.
     */
    for (const [source, expected] of [
      ['a:nth-child(2n + 1) { color: red; }', 'a:nth-child(2n+1) {\n  color: red;\n}\n'],
      ['a:nth-last-child(n - 3) { color: red; }', 'a:nth-last-child(n-3) {\n  color: red;\n}\n'],
      ['a:lang( en , "fr" ):dir( rtl ) { color: red; }', 'a:lang(en, "fr"):dir(rtl) {\n  color: red;\n}\n'],
      ['a:nth-child(2n+1) { color: red; }', 'a:nth-child(2n+1) {\n  color: red;\n}\n'],
      ['a:nth-child( 2n+1 ) { color: red; }', 'a:nth-child(2n+1) {\n  color: red;\n}\n'],
      ['a:not( .b ) { color: red; }', 'a:not(.b) {\n  color: red;\n}\n']
    ] as const) {
      expect(serialize(parse(source)).css, source).toEqual(expected);
    }
  });

  /*
   * A `:lang()` range is an `<ident>` or a CSS `<string>`. A .jess escaped string
   * (`~"en"`) is neither, so it is rejected there, as in css, less and scss
   * (ledger G39).
   */
  it('rejects an escaped string as a :lang() range', () => {
    expect(() => parse(':lang(~"en") { a: b; }')).toThrow();
    expect(serialize(parse(':lang("en") { a: b; }')).css).toBe(':lang("en") {\n  a: b;\n}\n');
  });

  it('restricts `<An+B> of S` to the nth-child index, rejecting it on nth-of-type (Selectors-4 §6.6.2)', () => {
    /*
     * `of S` is defined ONLY for `:nth-child()`/`:nth-last-child()`; the
     * type-index families take a bare `<An+B>`. Mirroring the CSS reference, the
     * nth name now dispatches child vs of-type, so an `of` tail on the of-type
     * families fails to parse rather than being captured as opaque selector text.
     */
    for (const invalid of [
      'a:nth-of-type(2n of .a) { color: red; }',
      'a:nth-of-type(n of .a) { color: red; }',
      'a:nth-last-of-type(-n+3 of .a) { color: red; }',
      'a:nth-last-of-type(even of .a) { color: red; }'
    ]) {
      const rejected = run(jessGrammar.Stylesheet, invalid, { trivia: jessGrammar.whitespace });
      expect(rejected.ok && rejected.unconsumedFrom === null, invalid).toBe(false);
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }

    /*
     * `of S` on the child index and a bare `<An+B>` on the of-type index stay
     * accepted, serialized byte-identically to the authored argument.
     */
    for (const [source, expected] of [
      ['a:nth-child(2n of .a) { color: red; }', 'a:nth-child(2n of .a) {\n  color: red;\n}\n'],
      ['a:nth-child(n of .a) { color: red; }', 'a:nth-child(n of .a) {\n  color: red;\n}\n'],
      ['a:nth-of-type(2n+1) { color: red; }', 'a:nth-of-type(2n+1) {\n  color: red;\n}\n'],
      ['a:nth-last-of-type(odd) { color: red; }', 'a:nth-last-of-type(odd) {\n  color: red;\n}\n']
    ] as const) {
      expect(serialize(parse(source)).css, source).toEqual(expected);
    }
  });

  it('constructs static Jess stylesheet and module import facts directly without resolving them', () => {
    const source = [
      '@-compose "./theme.jess" as theme;',
      '@-compose "./public.jess" as *;',
      '@-export "./tokens.jess";',
      '@-import "./legacy.less";',
      '@-use "#sass/math" as math;',
      '@-use "#sass/color" as *;',
      '@-from "./default.ts" import main, (named as alias);',
      '@-from "#jess/fns" import (rgb, clamp as limit);',
      '@-from "./plugin.ts" import * as plugin;'
    ].join('\n');
    expect(parse(source)).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'StyleImport', mode: 'compose', target: { type: 'Quoted', value: './theme.jess' }, namespace: 'theme', forward: false },
        { type: 'StyleImport', mode: 'compose', target: { type: 'Quoted', value: './public.jess' }, namespace: '*', forward: false },
        { type: 'StyleImport', mode: 'compose', target: { type: 'Quoted', value: './tokens.jess' }, namespace: null, forward: true },
        { type: 'StyleImport', mode: 'import', target: { type: 'Quoted', value: './legacy.less' }, namespace: null, forward: false },
        { type: 'ModuleImport', mode: 'use', path: { type: 'Quoted', value: '#sass/math' }, defaultImport: null, namespace: 'math', imports: [] },
        { type: 'ModuleImport', mode: 'use', path: { type: 'Quoted', value: '#sass/color' }, defaultImport: null, namespace: '*', imports: [] },
        { type: 'ModuleImport', mode: 'from', path: { type: 'Quoted', value: './default.ts' }, defaultImport: 'main', namespace: null, imports: [{ name: 'named', alias: 'alias' }] },
        { type: 'ModuleImport', mode: 'from', path: { type: 'Quoted', value: '#jess/fns' }, defaultImport: null, namespace: null, imports: [{ name: 'rgb', alias: null }, { name: 'clamp', alias: 'limit' }] },
        { type: 'ModuleImport', mode: 'from', path: { type: 'Quoted', value: './plugin.ts' }, defaultImport: null, namespace: 'plugin', imports: [] }
      ]
    });
    expect(serialize(parse(source))).toEqual({ css: `${source}\n` });
    for (const invalid of [
      '@-compose $[path];',
      '@-use "./x.ts" as **;',
      '@-from "./x.ts" import *;',
      '@-from "./x.ts" import foo, bar;',
      '@-COMPOSE "./theme.jess";',
      '@-USE "./module.ts";',
      '@-from "./module.ts" IMPORT foo;',
      '@-use "./module.ts" AS mod;'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  it('constructs CSS at-rule facts directly, including nested documented media blocks', () => {
    const query = run(jessGrammar.QueryFeature, '(min-width: 48rem)', { trivia: jessGrammar.whitespace });
    expect(query.ok && query.unconsumedFrom === null).toBe(true);
    for (const source of [
      '@media screen { .card { color: blue; } }',
      '@media (min-width: 48rem) { .card { color: blue; } }',
      '@media ( min-width : 48rem ) { .card { color: blue; } }',
      '@media screen and (min-width: 48rem), print { .card { color: blue; } }',
      '@media screen { ; .card { color: blue; } ; }',
      '.card { @media screen { color: blue; } }',
      '.card { @media screen { @supports (display: grid) { display: grid; } } }'
    ]) {
      const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace, state: { source } });
      expect(result.ok && result.unconsumedFrom === null, source).toBe(true);
    }
    const source = [
      '@charset "UTF-8";',
      '@import "theme.css";',
      '.card {',
      '  padding: 1rem;',
      '  @media screen and (min-width: 48rem), print {',
      '    padding: 2rem;',
      '    @supports (display: grid) { display: grid; }',
      '  }',
      '}'
    ].join('\n');
    const cst = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace, state: { source } });

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(hasCstGrammar(cst.tree, 'AtRuleBlock')).toBe(true);
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'AtRuleStatement', name: '@charset', prelude: { type: 'Quoted', value: 'UTF-8' } },
        { type: 'AtRuleStatement', name: '@import', prelude: { type: 'Any', value: '"theme.css"', raw: '"theme.css"' } },
        {
          type: 'Ruleset',
          rules: [
            { type: 'Declaration', name: 'padding' },
            {
              type: 'AtRuleBlock', name: '@media',
              prelude: { type: 'List', sep: ',' },
              rules: [
                { type: 'Declaration', name: 'padding' },
                { type: 'AtRuleBlock', name: '@supports', prelude: { type: 'Block', delimiter: 'paren' } }
              ]
            }
          ]
        }
      ]
    });
    expect(serialize(parse(source))).toEqual({
      css: '@charset "UTF-8";\n@import "theme.css";\n.card {\n  padding: 1rem;\n}\n@media screen and (min-width: 48rem), print {\n  .card {\n    padding: 2rem;\n  }\n  @supports (display: grid) {\n    .card {\n      display: grid;\n    }\n  }\n}\n'
    });

    const compilerBeforeLiteral = '@-import "legacy.less"; @import url(theme.css);';
    const compilerBeforeLiteralDirect = run(jessGrammar.Stylesheet, compilerBeforeLiteral, { trivia: jessGrammar.whitespace, state: { source: compilerBeforeLiteral } });
    expect(compilerBeforeLiteralDirect.ok).toBe(true);
    expect(compilerBeforeLiteralDirect.unconsumedFrom).toBeNull();
    expect(parse(compilerBeforeLiteral)).toMatchObject({
      rules: [
        { type: 'StyleImport', mode: 'import', target: { type: 'Quoted', value: 'legacy.less' } },
        { type: 'AtRuleStatement', name: '@import', prelude: { type: 'Any', value: 'url(theme.css)', raw: 'url(theme.css)' } }
      ]
    });

    for (const invalid of [
      '@media $screen { .card { color: blue; } }',
      '.card { @charset "UTF-8"; }',
      '.card { @import "theme.css"; }',
      '.card { color: blue; } @charset "UTF-8";',
      '.card { color: blue; } @import "theme.css";',
      '.card { color: blue; } @CHARSET "UTF-8";',
      '.card { color: blue; } @IMPORT "theme.css";',
      '@charset "$[encoding]";',
      '@import "$[path]";',
      '@import "${path}.css";',
      '@import url($path);',
      '@import "theme.css" $media;'
    ]) {
      const rejected = run(jessGrammar.Stylesheet, invalid, { trivia: jessGrammar.whitespace, state: { source: invalid } });
      expect(rejected.ok && rejected.unconsumedFrom === null, invalid).toBe(false);
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
    expect(parse('.card { color: blue; } @-import "legacy.less";')).toMatchObject({
      rules: [{ type: 'Ruleset' }, { type: 'StyleImport', mode: 'import', target: { value: 'legacy.less' } }]
    });
  });

  it('constructs static unknown CSS blocks as terminal opaque grammar facts', () => {
    const source = '@vendor-rule screen /* header */ {\n  raw: fn("}", nested({ value: 1; }));\n  // } stays in the raw body\n  @nested { value: "{ }"; }\n}';
    const document = parse(source);

    expect(document.rules[0]).toMatchObject({
      type: 'UnknownAtRuleBlock',
      name: '@vendor-rule',
      prelude: 'screen /* header */',
      rawBody: '\n  raw: fn("}", nested({ value: 1; }));\n  // } stays in the raw body\n  @nested { value: "{ }"; }\n'
    });
    expect(serialize(document, { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(`${source}\n`);

    /*
     * A prelude-less unknown block is the common spelling. The prelude capture is
     * an `optional(scanTo(...))` that emits no child when it matches nothing, so
     * this reduces through a different child count than the prelude-bearing case
     * above; both must land the same raw facts.
     */
    expect(parse('@vendor-rule { raw: 1; }').rules[0]).toMatchObject({
      type: 'UnknownAtRuleBlock',
      name: '@vendor-rule',
      prelude: null,
      rawBody: ' raw: 1; '
    });

    /*
     * Which at-rules exist is a language-service fact: a vendor prefix is
     * ordinary unknown CSS and must pass through, exactly as it does in the other
     * three dialects. Only Jess's own compiler namespace is reserved.
     */
    for (const [source, name] of [
      ['@-webkit-madeup { raw: 1; }', '@-webkit-madeup'],
      ['@-future raw { value: 1; }', '@-future'],
      ['@-moz-whatever screen { raw: 1; }', '@-moz-whatever']
    ] as const) {
      expect(parse(source).rules[0], source).toMatchObject({ type: 'UnknownAtRuleBlock', name });
    }

    for (const invalid of [
      '@vendor-rule $[name] { raw: 1; }',
      '@vendor-rule ${name} { raw: 1; }',
      '@media { .card { color: red; } }',

      /*
       * The compiler namespace a module directive lowers to is never CSS output,
       * so it must reject rather than degrade to opaque bytes.
       */
      '@-use raw { value: 1; }',
      '@-compose raw { value: 1; }',
      '@-export raw { value: 1; }',
      '@-import raw { value: 1; }',
      '@-from raw { value: 1; }'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  it('constructs the CSS at-rule header shapes the generic static prelude could not reach', () => {
    /*
     * `@scope (<start>) [to (<end>)]` — css-cascade-6 §3. The prelude is a pair of
     * SELECTOR lists, not a media-style feature query, so it reduces to the same
     * verbatim `Any` css and scss carry while the body stays an ordinary
     * declaration list.
     */
    expect(parse('@scope (.a) to (.b) { a { color: red; } }')).toMatchObject({
      rules: [{
        type: 'AtRuleBlock',
        name: '@scope',
        prelude: { type: 'Any', value: '(.a) to (.b)', raw: '(.a) to (.b)' },
        rules: [{ type: 'Ruleset', rules: [{ type: 'Declaration', name: 'color' }] }]
      }]
    });
    expect(parse('@scope (.a) { a { color: red; } }').rules[0]).toMatchObject({ prelude: { type: 'Any', value: '(.a)', raw: '(.a)' } });

    // A prelude-less `@scope` and the statement form keep their existing shapes.
    expect(parse('@scope { a { color: red; } }').rules[0]).toMatchObject({ type: 'AtRuleBlock', name: '@scope', prelude: null });
    expect(parse('@scope;').rules[0]).toMatchObject({ type: 'AtRuleStatement', name: '@scope', prelude: null });

    /*
     * A `<dashed-ident>` header name — css-anchor-position-1 §5.1. The CSS ident
     * leaf admits one leading dash, so only the two-dash spelling was rejected.
     */
    expect(parse('@position-try --foo { top: 0; }')).toMatchObject({
      rules: [{ type: 'AtRuleBlock', name: '@position-try', prelude: { type: 'Keyword', value: '--foo', raw: '--foo' }, rules: [{ type: 'Declaration', name: 'top' }] }]
    });

    // CSS imports preserve their static prelude as one CSS-owned opaque value.
    expect(parse('@import "a.css" supports(display: grid);').rules[0]).toMatchObject({
      type: 'AtRuleStatement',
      name: '@import',
      prelude: { type: 'Any', value: '"a.css" supports(display: grid)', raw: '"a.css" supports(display: grid)' }
    });
    expect(parse('@import "a.css" layer(base);').rules[0]).toMatchObject({
      prelude: { type: 'Any', value: '"a.css" layer(base)', raw: '"a.css" layer(base)' }
    });
    expect(parse('@import "a.css" SUPPORTS(display: grid) LaYeR(base);').rules[0]).toMatchObject({
      prelude: { type: 'Any', value: '"a.css" SUPPORTS(display: grid) LaYeR(base)', raw: '"a.css" SUPPORTS(display: grid) LaYeR(base)' }
    });
    expect(parse('@import "a.css" supports((display: grid) and (color));').rules[0]).toMatchObject({
      prelude: { type: 'Any', value: '"a.css" supports((display: grid) and (color))', raw: '"a.css" supports((display: grid) and (color))' }
    });
    expect(parse('@import "a.css" supports(not (display: grid));').rules[0]).toMatchObject({
      prelude: { type: 'Any', value: '"a.css" supports(not (display: grid))', raw: '"a.css" supports(not (display: grid))' }
    });
    expect(parse('@import "a.css" supports (display: grid);').rules[0]).toMatchObject({
      prelude: { type: 'Any', value: '"a.css" supports (display: grid)', raw: '"a.css" supports (display: grid)' }
    });

    /*
     * A dynamic header stays rejected: the static prelude capture stops at a
     * top-level `$`, so nothing is hidden in raw bytes.
     */
    for (const source of ['@scope ($sel) { a { color: red; } }', '@scope (.a) to ($end) { a { color: red; } }']) {
      const rejected = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(rejected.ok && rejected.unconsumedFrom === null, source).toBe(false);
    }
  });

  it('keeps a lone ${…} interpolation as a typed dynamic @media prelude', () => {
    const source = '$type: screen; @media ${type} { .card { color: red; } }';
    const document = parse(source);

    expect(document).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'type' },
        {
          type: 'AtRuleBlock', name: '@media',
          prelude: { type: 'Interpolation', parts: [{ ref: { type: 'Lookup', kind: 'var', name: 'type', raw: '$type' }, unquote: true }] }
        }
      ]
    });
    expect(serialize(document).css).toBe('@media screen {\n  .card {\n    color: red;\n  }\n}\n');

    for (const invalid of [
      '$type: screen; @media $type { .card { color: red; } }',
      '$type: screen; @media ${type} screen { .card { color: red; } }',
      '$type: screen; @media ${$type} { .card { color: red; } }',
      '$type: screen; @media ${type};',
      '$type: screen; @container ${type} { .card { color: red; } }'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  /*
   * The CST route drives the editor and the AST route drives the compiler, so a
   * form either route accepts alone is a bug in whichever route disagrees. The
   * `${…}` prelude used to compile fine and light up red in the editor: the CST
   * inherited the shared CSS prelude primitive, whose stop set reads the `{` of
   * `${` as the block opener. Pin BOTH routes on the SAME accept/reject set.
   */
  it('accepts a ${…} @media prelude in the CST route and the AST route alike', () => {
    for (const source of [
      '@media ${type} { .card { color: red; } }',
      '@media ${[type]} { .card { color: red; } }',
      '@media ${["type"]} { .card { color: red; } }',
      '.card { @media ${type} { color: red; } }'
    ]) {
      const cst = parseJessCst(source);
      expect(cst.errors, source).toHaveLength(0);
      expect(cst.unconsumedFrom, source).toBeNull();

      /*
       * Reduced as an `AtRuleBlock` so every language-service grammarType
       * allow-list treats it exactly like a static `@media`.
       */
      expect(hasCstGrammar(cst.tree, 'AtRuleBlock'), source).toBe(true);
      expect(hasCstGrammar(cst.tree, 'DollarBrace'), source).toBe(true);

      const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(direct.ok && direct.unconsumedFrom === null, source).toBe(true);
    }

    /*
     * The CST arm mirrors `MediaPrelude` exactly: `@media` only, the
     * prelude is a WHOLE `${…}` (no mixed/comma/glued form), block form only.
     * Every one of these stays rejected by BOTH routes.
     */
    for (const source of [
      '@media ${type} screen { .card { color: red; } }',
      '@media ${type} and (min-width: 1px) { .card { color: red; } }',
      '@media screen, ${type} { .card { color: red; } }',
      '@media pre${type} { .card { color: red; } }',
      '@media ${type};',
      '@container ${type} { .card { color: red; } }',
      '@supports ${type} { .card { color: red; } }'
    ]) {
      const cst = parseJessCst(source);
      expect(cst.errors.length > 0 || cst.unconsumedFrom !== null || !cst.ok, source).toBe(true);
      const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(direct.ok && direct.unconsumedFrom === null, source).toBe(false);
    }
  });

  it('uses `only` only before a static media type', () => {
    expect(parse('@media only screen and (min-width: 1px) { .card { color: red; } }')).toMatchObject({
      rules: [{ type: 'AtRuleBlock', name: '@media', prelude: { type: 'Sequence' } }]
    });
    const invalid = '@media only (min-width: 1px) { .card { color: red; } }';
    const rejected = run(jessGrammar.Stylesheet, invalid, { trivia: jessGrammar.whitespace });
    expect(rejected.ok && rejected.unconsumedFrom === null, invalid).toBe(false);
    expect(() => parse('@container only screen { .card { color: red; } }')).toThrow(SyntaxError);
    expect(parse('@media not (min-width: 1px) { .card { color: red; } }')).toMatchObject({
      rules: [{ type: 'AtRuleBlock', name: '@media' }]
    });
  });

  it('uses `only` as a container name only in block-form container rules', () => {
    expect(parse('@container only { .card { color: red; } }').rules[0]).toMatchObject({
      type: 'AtRuleBlock',
      name: '@container',
      prelude: { type: 'Keyword', value: 'only', raw: 'only' }
    });
    expect(parse('@container only (width > 10px) { .card { color: red; } }').rules[0]).toMatchObject({
      type: 'AtRuleBlock',
      name: '@container',
      prelude: { type: 'Sequence', parts: [{ type: 'Keyword', value: 'only', raw: 'only' }, { type: 'Block' }] }
    });
    expect(serialize(parse('@container only { .card { color: red; } }'))).toEqual({
      css: '@container only {\n  .card {\n    color: red;\n  }\n}\n'
    });

    for (const rejected of [
      '@container only;',
      '@container none { .card { color: red; } }',
      '@container only screen { .card { color: red; } }'
    ]) {
      expect(() => parse(rejected), rejected).toThrow(SyntaxError);
    }
  });

  it('constructs and renders static CSS media/container comparison queries without widening dynamic or function headers', () => {
    for (const [source, operator] of [
      ['@media (width > 30rem) { .card { color: blue; } }', '>'],
      ['@media (width >= 30rem) { .card { color: blue; } }', '>='],
      ['@media (width < 30rem) { .card { color: blue; } }', '<'],
      ['@media (width <= 30rem) { .card { color: blue; } }', '<='],
      ['@media (width = 30rem) { .card { color: blue; } }', '='],
      ['@container sidebar (30rem < width < 80rem) { .card { color: blue; } }', '<'],
      ['@container sidebar (30rem <= width <= 80rem) { .card { color: blue; } }', '<=']
    ]) {
      const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(direct.ok && direct.unconsumedFrom === null, source).toBe(true);
      expect(parse(source).rules[0], source).toMatchObject({
        type: 'AtRuleBlock',
        prelude: source.startsWith('@media')
          ? { type: 'Block', delimiter: 'paren', value: { type: 'Operation', operator } }
          : { type: 'Sequence', parts: [{ type: 'Keyword', value: 'sidebar', raw: 'sidebar' }, { type: 'Block', delimiter: 'paren', value: { type: 'Operation', operator } }] }
      });
    }
    expect(serialize(parse('@container sidebar (30rem < width < 80rem) { .card { color: blue; } }'))).toEqual({
      css: '@container sidebar (30rem < width < 80rem) {\n  .card {\n    color: blue;\n  }\n}\n'
    });

    /*
     * `@media` reads the CSS base's media query list, so a group that is no
     * `<mf-range>` is `<general-enclosed>` (media-queries-4 §3.1): valid CSS,
     * emitted as written. Its component values are header terms, so a bare
     * `$limit` there — no `.jess` form in a prelude's names, where `${…}` is
     * the only one (ledger P13/P16) — is still rejected. A feature's value is
     * a value position (owner 2026-10-20), where `$limit` is a variable.
     */
    const generalEnclosed = '@media (width < 80rem < 100rem) {\n  .card {\n    color: blue;\n  }\n}\n';
    expect(serialize(parse(generalEnclosed)).css).toBe(generalEnclosed);
    expect(() => parse('@media (width < 1px $limit) { .card { color: blue; } }')).toThrow(SyntaxError);
    for (const dynamic of ['@media (width >= $limit) { .card { color: blue; } }', '@media (min-width: $limit) { .card { color: blue; } }', '@media (min-width: ${limit}px) { .card { color: blue; } }']) {
      expect(parse(dynamic).rules[0], dynamic).toMatchObject({ type: 'AtRuleBlock', name: '@media', prelude: { type: 'Block', value: { type: 'Operation' } } });
    }

    /*
     * css-contain-3 §3.3 `<style-query>`: a typed container-header function, the
     * structured `funcCall('style', [Operation(':', <name>, <value>)])` the other
     * dialects build — not a widened opaque header.
     */
    expect(parse('@container style(--theme: dark) { .card { color: blue; } }').rules[0]).toMatchObject({
      type: 'AtRuleBlock',
      prelude: {
        type: 'FunctionCall',
        name: 'style',
        args: [{ value: { type: 'Operation', operator: ':' } }]
      }
    });

    /*
     * css-contain-3 §3 `<query-in-parens> = ( not <query-in-parens> )`: the
     * leading-`not` arm negates its inner condition, including a `<style-query>`.
     * The group wraps a `Sequence[not, Block(...)]`, matching what css/scss emit.
     */
    expect(parse('@container (not (width > 1px)) { .card { color: blue; } }').rules[0]).toMatchObject({
      type: 'AtRuleBlock',
      prelude: {
        type: 'Block', delimiter: 'paren',
        value: { type: 'Sequence', parts: [
          { type: 'Keyword', value: 'not', raw: 'not' },
          { type: 'Block', delimiter: 'paren', value: { type: 'Operation', operator: '>' } }
        ] }
      }
    });
    expect(parse('@container (not (style(--x: 1))) { .card { color: blue; } }').rules[0]).toMatchObject({
      type: 'AtRuleBlock',
      prelude: {
        type: 'Block', delimiter: 'paren',
        value: { type: 'Sequence', parts: [
          { type: 'Keyword', value: 'not', raw: 'not' },
          { type: 'Block', delimiter: 'paren', value: { type: 'FunctionCall', name: 'style' } }
        ] }
      }
    });
  });

  it('constructs a media feature <ratio> value in every static query form', () => {
    const ratio = {
      type: 'Operation', operator: '/',
      left: { type: 'Dimension', raw: '16' },
      right: { type: 'Dimension', raw: '9' }
    };

    for (const [source, operator] of [
      ['@media (aspect-ratio: 16/9) { .card { color: blue; } }', ':'],
      ['@media (aspect-ratio: 16 / 9) { .card { color: blue; } }', ':'],
      ['@media (min-aspect-ratio: 16/9) { .card { color: blue; } }', ':'],
      ['@container (aspect-ratio: 16/9) { .card { color: blue; } }', ':'],
      ['@media (aspect-ratio >= 16/9) { .card { color: blue; } }', '>=']
    ] as const) {
      const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(direct.ok && direct.unconsumedFrom === null, source).toBe(true);
      expect(parse(source).rules[0], source).toMatchObject({
        type: 'AtRuleBlock',
        prelude: { type: 'Block', delimiter: 'paren', value: { type: 'Operation', operator, right: ratio } }
      });
    }

    expect(parse('@media (16/9 < aspect-ratio < 2/1) { .card { color: blue; } }').rules[0]).toMatchObject({
      type: 'AtRuleBlock',
      prelude: { type: 'Block', delimiter: 'paren', value: {
        type: 'Operation', operator: '<',
        left: { type: 'Operation', operator: '<', left: ratio, right: { type: 'Keyword', value: 'aspect-ratio', raw: 'aspect-ratio' } },
        right: { type: 'Operation', operator: '/', left: { type: 'Dimension', raw: '2' }, right: { type: 'Dimension', raw: '1' } }
      } }
    });

    expect(serialize(parse('@media (aspect-ratio: 16/9) { .card { color: blue; } }'))).toEqual({
      css: '@media (aspect-ratio: 16 / 9) {\n  .card {\n    color: blue;\n  }\n}\n'
    });

    // A single `<number>` is a whole ratio, so the slash tail stays optional.
    expect(parse('@media (aspect-ratio: 1) { .card { color: blue; } }').rules[0]).toMatchObject({
      prelude: { type: 'Block', delimiter: 'paren', value: { type: 'Operation', operator: ':', right: { type: 'Dimension', raw: '1' } } }
    });
  });

  it('constructs static URL-bearing CSS at-rule preludes without widening generic headers', () => {
    const source = '@namespace svg url("http://www.w3.org/2000/svg"); @document url(site.css) { .icon { color: blue; } }';
    const root = parse(source);

    expect(root).toMatchObject({
      type: 'Stylesheet', rules: [
        { type: 'AtRuleStatement', name: '@namespace', prelude: { type: 'Sequence', parts: [
          { type: 'Keyword', value: 'svg', raw: 'svg' }, { type: 'Url', value: { type: 'Quoted', value: 'http://www.w3.org/2000/svg' } }
        ] } },
        { type: 'AtRuleBlock', name: '@document', prelude: { type: 'Url', value: { type: 'Any', value: 'site.css', raw: 'site.css' } }, rules: [{ type: 'Ruleset' }] }
      ]
    });
    expect(serialize(root, { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '@namespace svg url("http://www.w3.org/2000/svg");\n@document url(site.css) {\n  .icon {\n    color: blue;\n  }\n}\n'
    );

    for (const dynamic of [
      '@namespace svg url($[path]);',
      '@document url("$[path]") { .icon { color: blue; } }',
      '@namespace svg url("$(.path)");',
      '@document url($( .path )) { .icon { color: blue; } }'
    ]) {
      expect(() => parse(dynamic), dynamic).toThrow(SyntaxError);
    }
  });

  it('constructs and renders a static CSS @property custom-property header directly', () => {
    const source = '@property --accent { syntax: "<color>"; inherits: false; initial-value: red; }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(parse(source)).toMatchObject({
      type: 'Stylesheet',
      rules: [{
        type: 'AtRuleBlock', name: '@property', prelude: { type: 'Keyword', value: '--accent', raw: '--accent' },
        rules: [{ type: 'Declaration', name: 'syntax' }, { type: 'Declaration', name: 'inherits' }, { type: 'Declaration', name: 'initial-value' }]
      }]
    });
    expect(serialize(parse(source))).toEqual({
      css: '@property --accent {\n  syntax: "<color>";\n  inherits: false;\n  initial-value: red;\n}\n'
    });
    for (const invalid of [
      '@property accent { syntax: "<color>"; }',
      '@property -- accent { syntax: "<color>"; }',
      '@property --$name { syntax: "<color>"; }',
      '@property --accent { syntax: $syntax; }',
      '@property --accent { initial-value: $[accent]; }',
      '@property --accent { .nested { color: red; } }'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  it('accepts an @property body whose last descriptor omits the trailing `;`', () => {
    const source = '@property --x { syntax: "*"; inherits: true }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(parse(source)).toMatchObject({
      type: 'Stylesheet',
      rules: [{
        type: 'AtRuleBlock', name: '@property', prelude: { type: 'Keyword', value: '--x', raw: '--x' },
        rules: [{ type: 'Declaration', name: 'syntax' }, { type: 'Declaration', name: 'inherits' }]
      }]
    });

    /* The optional final `;` is a separator, so the two spellings render identically. */
    expect(serialize(parse(source))).toEqual(serialize(parse('@property --x { syntax: "*"; inherits: true; }')));
  });

  it('keeps static @property descriptor lists and function values typed without admitting Jess values', () => {
    const source = '@property --offset { syntax: "<length>+"; inherits: false; initial-value: 1px 2px; } @property --accent { syntax: "<\\\\63olor>"; inherits: false; initial-value: color-mix(in srgb, rgb(1 2 3), blue); }';
    const root = parse(source);

    expect(root.rules).toMatchObject([
      {
        type: 'AtRuleBlock', name: '@property', prelude: { type: 'Keyword', value: '--offset', raw: '--offset' },
        rules: [{ type: 'Declaration', name: 'syntax' }, { type: 'Declaration', name: 'inherits' }, {
          type: 'Declaration', name: 'initial-value', value: [{ type: 'Dimension', raw: '1px' }, { type: 'Dimension', raw: '2px' }]
        }]
      },
      {
        type: 'AtRuleBlock', name: '@property', prelude: { type: 'Keyword', value: '--accent', raw: '--accent' },
        rules: [{ type: 'Declaration', name: 'syntax', value: { type: 'Quoted', escaped: false } }, { type: 'Declaration', name: 'inherits' }, {
          type: 'Declaration', name: 'initial-value', value: {
            type: 'FunctionCall', name: 'color-mix', args: [
              { value: [{ type: 'Keyword', value: 'in', raw: 'in' }, { type: 'Keyword', value: 'srgb', raw: 'srgb' }] },
              { value: { type: 'FunctionCall', name: 'rgb', args: [{ value: [{ type: 'Dimension', raw: '1' }, { type: 'Dimension', raw: '2' }, { type: 'Dimension', raw: '3' }] }] } },
              { value: { type: 'Keyword', value: 'blue', raw: 'blue' } }
            ]
          }
        }]
      }
    ]);
    expect(serialize(root)).toEqual({
      css: '@property --offset {\n  syntax: "<length>+";\n  inherits: false;\n  initial-value: 1px 2px;\n}\n@property --accent {\n  syntax: "<\\\\63olor>";\n  inherits: false;\n  initial-value: color-mix(in srgb, rgb(1 2 3), blue);\n}\n'
    });

    for (const invalid of [
      '@property --accent { syntax: "<color>"; initial-value: rgb($red 0 0); }',
      '@property --accent { syntax: "<color>"; initial-value: rgb(1, $green, 3); }',

      /*
       * css-syntax-3 §4.3.4: an ident is a function token only when `(` follows
       * it immediately. A detached paren is a different shape, not a function.
       */
      '@property --accent { syntax: "<color>"; initial-value: var (--theme); }',
      '@property --accent { syntax: "<color>"; initial-value: $(rgb)(1 2 3); }'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  /**
   * WHICH function may appear in a descriptor is a language-service fact — the
   * registered-property syntax decides whether `var()` is meaningful in an
   * `initial-value`, and a wrong one deserves a diagnostic, not a lost file. The
   * grammar's job stops at the function-token shape, so every function name
   * reduces the same way. `url()` keeps its own Url leaf, which is a real
   * css-syntax-3 §4.3.6 token type rather than a name the parser dislikes.
   */
  it('admits any static function shape in an @property descriptor, naming none', () => {
    const source = '@property --a { initial-value: var(--theme); } @property --b { initial-value: env(safe-area-inset-top); } @property --c { initial-value: url(a.png); }';

    expect(parse(source).rules).toMatchObject([
      { name: '@property', rules: [{ name: 'initial-value', value: { type: 'FunctionCall', name: 'var', args: [{ value: { type: 'Keyword', value: '--theme', raw: '--theme' } }] } }] },
      { name: '@property', rules: [{ name: 'initial-value', value: { type: 'FunctionCall', name: 'env', args: [{ value: { type: 'Keyword', value: 'safe-area-inset-top', raw: 'safe-area-inset-top' } }] } }] },
      { name: '@property', rules: [{ name: 'initial-value', value: { type: 'Url', value: { type: 'Any', value: 'a.png', raw: 'a.png' } } }] }
    ]);
    expect(serialize(parse(source))).toEqual({
      css: '@property --a {\n  initial-value: var(--theme);\n}\n@property --b {\n  initial-value: env(safe-area-inset-top);\n}\n@property --c {\n  initial-value: url(a.png);\n}\n'
    });
  });

  it('retains Jess @supports general-enclosed bodies as structural interpolation templates', () => {
    const source = '@supports selector(.card-${tone}:has([data-x="${state}"])) { .card { color: blue; } }';
    const cst = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(cst.errors).toHaveLength(0);
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(parse(source)).toMatchObject({
      type: 'Stylesheet', rules: [{
        type: 'AtRuleBlock', name: '@supports', prelude: {
          type: 'FunctionCall', name: 'selector', args: [{ value: {
            type: 'Interpolation', parts: [
              { lit: '.card-' }, { ref: { type: 'Lookup', kind: 'var', name: 'tone', raw: '$tone' }, unquote: true },
              { lit: ':has([data-x="' }, { ref: { type: 'Lookup', kind: 'var', name: 'state', raw: '$state' }, unquote: true }, { lit: '"])' }
            ]
          } }]
        }
      }]
    });
    expect(() => parse('@supports selector($[]) { .card { color: blue; } }')).toThrow(SyntaxError);
  });

  /*
   * Every interpolated position takes `${…}` only, and a general-enclosed body is
   * one: `$(…)` is a value-position EXPRESSION, not interpolation. A QUOTED
   * sub-template is a different position — an ordinary Jess string — and keeps
   * `$(…)` like every other string in the language. The two chains recurse, so
   * this pins the nesting in both directions: an extra paren must not unlock
   * `$(…)`, and a group nested inside a string must stay string content.
   */
  it('admits ${…} but not $(…) in an @supports general-enclosed body', () => {
    for (const source of [
      '@supports $(display) { .card { color: blue; } }',
      '@supports ($(display)) { .card { color: blue; } }',
      '@supports selector($(display)) { .card { color: blue; } }',

      /*
       * The strict chain is closed under its own wrappers, so wrapping does not
       * reopen the spelling.
       */
      '@supports selector(($(display))) { .card { color: blue; } }',
      '@supports selector([$(x)]) { .card { color: blue; } }',
      '@supports selector({$(x)}) { .card { color: blue; } }',
      '@supports selector(a $(x) b) { .card { color: blue; } }'
    ]) {
      expect(() => parse(source), source).toThrow(SyntaxError);
    }

    for (const source of [
      '@supports (${display}) { .card { color: blue; } }',
      '@supports selector(${display}) { .card { color: blue; } }',
      '@supports selector((${x})) { .card { color: blue; } }',
      '@supports selector([${x}]) { .card { color: blue; } }',
      '@supports selector({${x}}) { .card { color: blue; } }',
      '@supports selector(${[x]}) { .card { color: blue; } }'
    ]) {
      expect(() => parse(source), source).not.toThrow();
    }
  });

  it('keeps $(…) inside a quoted sub-template of an @supports general-enclosed body', () => {
    for (const source of [
      '@supports selector("a $(x) b") { .card { color: blue; } }',
      '@supports selector(\'a $(x) b\') { .card { color: blue; } }',

      /*
       * The permissive chain is closed under ITS wrappers too: once inside a
       * string you stay inside it, so a nested group is still string content.
       */
      '@supports selector("a ($(x)) b") { .card { color: blue; } }',
      '@supports selector("a [$(x)] b") { .card { color: blue; } }',
      '@supports selector("a {$(x)} b") { .card { color: blue; } }',
      '@supports selector("a ${x} b") { .card { color: blue; } }'
    ]) {
      expect(() => parse(source), source).not.toThrow();
    }

    expect(parse('@supports selector("$(x)") { .card { color: blue; } }').rules[0]).toMatchObject({
      type: 'AtRuleBlock', name: '@supports',
      prelude: { type: 'FunctionCall', name: 'selector' }
    });
  });

  it('constructs typed static @supports conditions without a generic at-rule or raw-function fallback', () => {
    const source = '@supports not ((display: grid) and (color)) { .card { color: blue; } }';
    const root = parse(source);

    expect(root.rules[0]).toMatchObject({
      type: 'AtRuleBlock',
      name: '@supports',
      prelude: {
        type: 'Sequence',
        parts: [
          { type: 'Keyword', value: 'not', raw: 'not' },
          { type: 'Block', delimiter: 'paren', value: { type: 'Sequence' } }
        ]
      },
      rules: [{ type: 'Ruleset' }]
    });
    expect(parse('@supports (display: grid) or (width: 1px) { .card { color: blue; } }').rules[0]).toMatchObject({
      type: 'AtRuleBlock',
      prelude: { type: 'Sequence', parts: [{ type: 'Block', delimiter: 'paren' }, { type: 'Keyword', value: 'or', raw: 'or' }, { type: 'Block', delimiter: 'paren' }] }
    });
    expect(serialize(root, { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '@supports not ((display: grid) and (color)) {\n  .card {\n    color: blue;\n  }\n}\n'
    );

    /* A bare identifier is no supports condition: it parses (ledger P45) and the compile reports it (owner 2026-10-22). */
    expect(parse('@supports color { .card { color: blue; } }').rules[0]).toMatchObject({ prelude: { type: 'Keyword', value: 'color', raw: 'color' } });
    expect(parse('@supports (display: grid), (color: blue) { .card { color: blue; } }').rules[0]).toMatchObject({ prelude: { type: 'List', sep: ',' } });
    for (const invalid of [
      '@supports { .card { color: blue; } }',
      '@supports $(display) { .card { color: blue; } }'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }

    /* A supports declaration's value is a value position (owner 2026-10-20): `$name` and `${name}` are variables there. */
    for (const dynamic of ['@supports (display: $theme) { .card { color: blue; } }', '@supports (display: ${theme}) { .card { color: blue; } }']) {
      expect(parse(dynamic).rules[0], dynamic).toMatchObject({
        type: 'AtRuleBlock',
        prelude: { type: 'Block', value: { type: 'Operation', operator: ':', right: dynamic.includes('${') ? { type: 'Interpolation' } : { type: 'Lookup', name: 'theme' } } }
      });
    }
  });

  it('constructs CSS and vendor keyframes as typed at-rule blocks with selector-only descriptor bodies', () => {
    const source = '@KEYFRAMES fade { from /* selector delimiter */, 50% { opacity: 0; } to { opacity: 1; } } @-MOZ-KEYFRAMES "zoom" { from { opacity: 0; } }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace, state: { source } });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(parse(source)).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'AtRuleBlock', name: '@KEYFRAMES', prelude: { type: 'Keyword', value: 'fade', raw: 'fade' },
          rules: [{ type: 'Ruleset', selector: { type: 'SelectorList', selectors: [{ type: 'SimpleSelector', text: 'from' }, { type: 'SimpleSelector', text: '50%' }] } }, { type: 'Ruleset' }]
        },
        { type: 'AtRuleBlock', name: '@-MOZ-KEYFRAMES', prelude: { type: 'Quoted', value: 'zoom' }, rules: [{ type: 'Ruleset' }] }
      ]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '@KEYFRAMES fade {\n  from,\n  50% {\n    opacity: 0;\n  }\n  to {\n    opacity: 1;\n  }\n}\n@-MOZ-KEYFRAMES "zoom" {\n  from {\n    opacity: 0;\n  }\n}\n'
    );

    for (const invalid of [
      '@keyframes fade { .card { opacity: 0; } }',
      '@keyframes fade { opacity: 0; }',
      '@keyframes fade { 50px { opacity: 0; } }',
      '@keyframes $name { from { opacity: 0; } }',
      '.card { @keyframes fade { from { opacity: 0; } } }'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  it('reads any identifier, and a timeline range name with its percentage, as a keyframe stop', () => {
    const source = '@keyframes x { foo { opacity: 0; } 10%, bar { opacity: 0.5; } entry 10%, exit 100% { opacity: 1; } }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace, state: { source } });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(parse(source).rules[0]).toMatchObject({
      type: 'AtRuleBlock',
      name: '@keyframes',
      rules: [
        { type: 'Ruleset', selector: { type: 'SelectorList', selectors: [{ type: 'SimpleSelector', text: 'foo' }] } },
        { type: 'Ruleset', selector: { type: 'SelectorList', selectors: [{ type: 'SimpleSelector', text: '10%' }, { type: 'SimpleSelector', text: 'bar' }] } },
        { type: 'Ruleset', selector: { type: 'SelectorList', selectors: [{ type: 'SimpleSelector', text: 'entry 10%' }, { type: 'SimpleSelector', text: 'exit 100%' }] } }
      ]
    });
    expect(parse('@keyframes x { to.5%, entry\n  10% { opacity: 1; } }').rules[0]).toMatchObject({
      rules: [{ selector: { selectors: [{ text: 'to.5%' }, { text: 'entry\n  10%' }] } }]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '@keyframes x {\n  foo {\n    opacity: 0;\n  }\n  10%,\n  bar {\n    opacity: 0.5;\n  }\n  entry 10%,\n  exit 100% {\n    opacity: 1;\n  }\n}\n'
    );
  });

  it('keeps block and line comments in trivia instead of statement children', () => {
    const source = '// root\n$theme: blue; /* between */ .card { // inside\n color: $theme; /* tail */ }';
    const legacy = parseJessCst(source);
    const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(result.ok).toBe(true);
    expect(result.unconsumedFrom).toBeNull();

    expect(bare(result.value)).toEqual({
      type: 'Stylesheet',
      rules: [
        expect.objectContaining({ type: 'VariableDeclaration', name: 'theme' }),
        expect.objectContaining({
          type: 'Ruleset',
          rules: [
            expect.objectContaining({ type: 'Declaration', name: 'color' })
          ]
        })
      ]
    });
    expect(JSON.stringify(result.value)).not.toContain('Comment');
  });

  it('keeps `//` out of the AST wherever it may appear, matching the Less parser', () => {
    for (const source of [
      '// only a comment\n',
      '.a { color: red; } // trailing\n',
      '.a {\n  // leading\n  color: red;\n}\n',
      '.a {\n  color: red; // after a declaration\n}\n',
      '$x: 1; // after a variable\n',
      '@media screen {\n  // inside an at-rule\n  .a { color: red; }\n}\n'
    ]) {
      const ast = parse(source);
      expect(JSON.stringify(ast), source).not.toContain('//');
    }
  });

  it('renders `/* */` but never renders a `//` line comment', () => {
    const source = '// dropped\n.card {\n  // dropped\n  color: red; // dropped\n}\n/* kept */\n';
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css)
      .toBe('.card {\n  color: red;\n}\n/* kept */\n');
  });

  it('does not let `//` trivia reach inside strings or url() bodies', () => {
    expect(parse('.a { content: "//not-a-comment"; }')).toMatchObject({
      rules: [{ rules: [{ value: { type: 'Quoted', value: '//not-a-comment' } }] }]
    });

    // A leading space belongs to the string, not to the ambient trivia.
    expect(parse('.a { content: " x"; }')).toMatchObject({
      rules: [{ rules: [{ value: { type: 'Quoted', value: ' x' } }] }]
    });
    expect(() => parse('.a { background: url(//cdn.example.com/x.png); }')).not.toThrow();
    expect(() => parse('.a { background: url("//cdn.example.com/x.png"); }')).not.toThrow();
  });

  it('constructs declarations, static rules, quoted, keyword, numeric, color, call, and variable-reference facts directly', () => {
    const source = '$base: "dark";\n$tone: $base;\n$accent: blue;\n$hex: #0a1B2c;\n$gap: -1.5e2rem;\n$ratio: .5;\n$percent: 50%;\n$shade: rgb(0, 10%, mix(blue, $percent));\n.card { color: $tone; margin: 1rem; filter: blur(2px); }';
    const legacy = parseJessCst(source);
    const result = run(
      jessGrammar.Stylesheet,
      source,
      { trivia: jessGrammar.whitespace }
    );

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(result.ok).toBe(true);
    expect(result.unconsumedFrom).toBeNull();
    expect(isStylesheet(result.value)).toBe(true);
    expect(bare(result.value)).toEqual({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'base', value: { type: 'Quoted', raw: '"dark"', value: 'dark', quote: '"', escaped: false, interp: null }, write: { mode: 'declare' } },
        { type: 'VariableDeclaration', name: 'tone', value: { type: 'Lookup', kind: 'var', name: 'base', raw: '$base', scope: 'live' }, write: { mode: 'declare' } },
        { type: 'VariableDeclaration', name: 'accent', value: { type: 'Keyword', value: 'blue', raw: 'blue' }, write: { mode: 'declare' } },
        { type: 'VariableDeclaration', name: 'hex', value: { type: 'Color', raw: '#0a1B2c' }, write: { mode: 'declare' } },
        { type: 'VariableDeclaration', name: 'gap', value: { type: 'Dimension', number: -150, unit: 'rem', raw: '-1.5e2rem' }, write: { mode: 'declare' } },
        { type: 'VariableDeclaration', name: 'ratio', value: { type: 'Dimension', number: 0.5, unit: '', raw: '.5' }, write: { mode: 'declare' } },
        { type: 'VariableDeclaration', name: 'percent', value: { type: 'Dimension', number: 50, unit: '%', raw: '50%' }, write: { mode: 'declare' } },
        {
          type: 'VariableDeclaration',
          name: 'shade',
          value: {
            type: 'FunctionCall',
            name: 'rgb',
            args: [
              { name: undefined, spread: false, value: { type: 'Dimension', number: 0, unit: '', raw: '0' } },
              { name: undefined, spread: false, value: { type: 'Dimension', number: 10, unit: '%', raw: '10%' } },
              { name: undefined, spread: false, value: {
                type: 'FunctionCall',
                name: 'mix',
                args: [
                  { name: undefined, spread: false, value: { type: 'Keyword', value: 'blue', raw: 'blue' } },
                  { name: undefined, spread: false, value: { type: 'Lookup', kind: 'var', name: 'percent', raw: '$percent', scope: 'live' } }
                ],
                modern: false
              } }
            ],
            modern: false
          },
          write: { mode: 'declare' }
        },
        {
          type: 'Ruleset',
          selector: {
            type: 'SelectorList',
            selectors: [{ type: 'SimpleSelector', text: '.card', interp: null }]
          },
          rules: [
            { type: 'Declaration', name: 'color', value: { type: 'Lookup', kind: 'var', name: 'tone', raw: '$tone', scope: 'live' }, merge: null, important: false },
            { type: 'Declaration', name: 'margin', value: { type: 'Dimension', number: 1, unit: 'rem', raw: '1rem' }, merge: null, important: false },
            { type: 'Declaration', name: 'filter', value: { type: 'FunctionCall', name: 'blur', args: [{ name: undefined, spread: false, value: { type: 'Dimension', number: 2, unit: 'px', raw: '2px' } }], modern: false }, merge: null, important: false }
          ]
        }
      ]
    });
  });

  it('constructs static CSS url values as Url facts rather than generic calls', () => {
    const source = '.asset { quoted: url("images/icon.svg"); raw: url(images/icon.svg); empty: url(); }';
    const cst = parseJessCst(source);
    const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(result.ok).toBe(true);
    expect(result.unconsumedFrom).toBeNull();
    expect(result.value).toMatchObject({
      type: 'Stylesheet', rules: [{ type: 'Ruleset', rules: [
        { type: 'Declaration', name: 'quoted', value: { type: 'Url', value: { type: 'Quoted', value: 'images/icon.svg' } } },
        { type: 'Declaration', name: 'raw', value: { type: 'Url', value: { type: 'Any', value: 'images/icon.svg', raw: 'images/icon.svg' } } },
        { type: 'Declaration', name: 'empty', value: { type: 'Url', value: { type: 'Any', value: '', raw: '' } } }
      ] }]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.asset {\n  quoted: url("images/icon.svg");\n  raw: url(images/icon.svg);\n  empty: url();\n}\n'
    );
  });

  it('constructs modern CSS slash-separated function components while retaining existing variable-led call expressions', () => {
    const source = '.card { box-shadow: rgb(15 23 42 / 0.22); }';
    const cst = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(parse(source)).toMatchObject({
      type: 'Stylesheet',
      rules: [{ type: 'Ruleset', rules: [{
        type: 'Declaration', name: 'box-shadow', value: {
          type: 'FunctionCall', name: 'rgb', args: [{ value: [
            { type: 'Dimension', raw: '15' },
            { type: 'Dimension', raw: '23' },
            { type: 'List', sep: '/', value: [{ type: 'Dimension', raw: '42' }, { type: 'Dimension', raw: '0.22' }] }
          ] }]
        }
      }] }]
    });
    expect(serialize(parse(source))).toEqual({ css: '.card {\n  box-shadow: rgb(15 23 42 / 0.22);\n}\n' });

    const variableCall = parse('$channel: 15; .card { color: rgb($($channel + 8) 23 42 / 0.22); }');
    expect(variableCall.rules[1]).toMatchObject({
      type: 'Ruleset', rules: [{
        type: 'Declaration', value: {
          type: 'FunctionCall', args: [{ value: [
            { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Operation', operator: '+' } }, unquote: true }] },
            { type: 'Dimension', raw: '23' },
            { type: 'List', sep: '/', value: [{ type: 'Dimension', raw: '42' }, { type: 'Dimension', raw: '0.22' }] }
          ] }]
        }
      }]
    });

    /*
     * A dangling or leading separator has no operand. A second slash is the
     * same direct-neighbour group the css base already accepts as a shape.
     */
    for (const invalid of [
      '.card { color: rgb(/ 0.22); }',
      '.card { color: rgb(15 23 42 /); }'
    ]) {
      const cst = parseJessCst(invalid);
      const rejected = run(jessGrammar.Stylesheet, invalid, { trivia: jessGrammar.whitespace });
      expect(!cst.ok || cst.errors.length + Number(cst.unconsumedFrom !== null) > 0, invalid).toBe(true);
      expect(rejected.ok && rejected.unconsumedFrom === null, invalid).toBe(false);
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  it('constructs structured Jess interpolation in ordinary URL value targets', () => {
    const source = '$path: "images/icon.svg"; $file: "hero"; .asset { direct: url(${path}); joined: url(images/${file}.svg); quoted: url("assets/${file}.svg"); }';
    const cst = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'path' },
        { type: 'VariableDeclaration', name: 'file' },
        { type: 'Ruleset', rules: [
          { type: 'Declaration', name: 'direct', value: { type: 'Url', value: { type: 'Interpolation', parts: [{ ref: { type: 'Lookup', kind: 'var', name: 'path', raw: '$path' }, unquote: true }] } } },
          { type: 'Declaration', name: 'joined', value: { type: 'Url', value: { type: 'Interpolation', parts: [{ lit: 'images/' }, { ref: { type: 'Lookup', kind: 'var', name: 'file', raw: '$file' }, unquote: true }, { lit: '.svg' }] } } },
          { type: 'Declaration', name: 'quoted', value: { type: 'Url', value: { type: 'Quoted', raw: '"assets/${file}.svg"', interp: { type: 'Interpolation', parts: [{ lit: 'assets/' }, { ref: { type: 'Lookup', kind: 'var', name: 'file', raw: '$file' }, unquote: true }, { lit: '.svg' }] } } } }
        ] }
      ]
    });
    expect(serialize(parse(source))).toEqual({
      css: '.asset {\n  direct: url(images/icon.svg);\n  joined: url(images/hero.svg);\n  quoted: url("assets/hero.svg");\n}\n'
    });

    let missingPath: unknown;
    try {
      void serialize(parse('.asset { image: url(${path}); }'));
    } catch (error) {
      missingPath = error;
    }
    expect(missingPath).toBeInstanceOf(JessError);
    expect(missingPath).toMatchObject({
      code: 'resolve/name-not-found',
      phase: 'resolve',
      reason: '"$path" is undefined in this scope.'
    });
    if (!(missingPath instanceof JessError) || !missingPath.node) {
      throw new Error('expected a JessError with parser provenance');
    }
    expect(sourceSpanOf(missingPath.node)).toEqual({ start: 20, end: 27 });

    expect(parse('@import url();')).toMatchObject({
      rules: [{ type: 'AtRuleStatement', name: '@import', prelude: { type: 'Any', value: 'url()', raw: 'url()' } }]
    });
  });

  it('constructs and evaluates a live dynamic variable name without changing existing bracket interpolation', () => {
    const source = '$name: color; $color: navy; $color := blue; .card { dynamic: $[$name]; existing: $[color]; color: red; property: $[color]; }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    const publicDocument = parse(source);
    expect(publicDocument.rules[2]).toMatchObject({
      type: 'VariableDeclaration', name: 'color', write: { mode: 'reassign', scope: 'live' }
    });
    const publicRule = publicDocument.rules[3];
    expect(publicRule).toMatchObject({ type: 'Ruleset' });
    if (publicRule?.type !== 'Ruleset') {
      throw new TypeError('Expected the dynamic-reference rule.');
    }
    expect(publicRule.rules[0]).toMatchObject({
      type: 'Declaration', name: 'dynamic', value: { type: 'Interpolation', parts: [{ ref: { type: 'Lookup', kind: 'var', scope: 'live', name: { type: 'Lookup', kind: 'var', name: 'name', raw: '$name', scope: 'live' } }, unquote: true }] }
    });
    expect(publicRule.rules[1]).toMatchObject({
      type: 'Declaration', name: 'existing', value: { type: 'Interpolation', parts: [{ ref: { type: 'Lookup', kind: 'var', name: 'color', raw: '$color', scope: 'live' }, unquote: true }] }
    });
    expect(serialize(publicDocument)).toEqual({
      css: '.card {\n  dynamic: blue;\n  existing: blue;\n  color: red;\n  property: blue;\n}\n'
    });
  });

  it('rejects unsupported dynamic CSS URL bodies rather than falling through to FunctionCall', () => {
    for (const source of [
      '.asset { image: url(images/$[path] icon.svg); }',
      '.asset { image: url($(path)); }',
      '.asset { image: url("images/icon.svg"; }'
    ]) {
      expect(() => parse(source), source).toThrow(SyntaxError);
    }
  });

  it('keeps unquoted declaration URLs distinct from the shared quoted override', () => {
    /*
     * Unquoted URL text admits only `${…}` as a dynamic segment; a bare `$` is
     * literal URL text rather than a Jess lookup. Quoted URL bodies use the
     * universal Quoted override and therefore retain `$(…)` expressions.
     */
    for (const source of [
      '.asset { image: url(images/${file}.svg); }',
      '.asset { image: url($asset); }',
      '.asset { image: url($[asset]); }',
      '.asset { image: url("${file}/$(.path).svg"); }'
    ]) {
      const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(direct.ok && direct.unconsumedFrom === null, source).toBe(true);
    }
    const rule = parse('.asset { image: url("${file}/$(.path).svg"); }').rules[0];
    expect(rule).toMatchObject({
      type: 'Ruleset',
      rules: [{
        type: 'Declaration', name: 'image',
        value: { type: 'Url', value: { type: 'Quoted', raw: '"${file}/$(.path).svg"', interp: { type: 'Interpolation' } } }
      }]
    });
    for (const [source, urlText] of [
      ['.asset { image: url($asset); }', '$asset'],
      ['.asset { image: url($[asset]); }', '$[asset]']
    ]) {
      expect(parse(source).rules[0]).toMatchObject({
        type: 'Ruleset',
        rules: [{
          type: 'Declaration', name: 'image',
          value: { type: 'Url', value: { type: 'Any', value: urlText, raw: urlText } }
        }]
      });
    }
  });

  it('constructs public static selector lists, compounds, combinators, and nested rules directly', () => {
    const source = '.card:hover > .title.active, #hero + button::before { color: blue; .icon ~ .label { color: red; } }';
    const legacy = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet',
      rules: [{
        type: 'Ruleset',
        selector: {
          type: 'SelectorList',
          selectors: [
            {
              type: 'ComplexSelector',
              value: [{ type: 'CompoundSelector', value: [{ type: 'SimpleSelector', text: '.card' }, { type: 'SimpleSelector', text: ':hover' }] }, '>', { type: 'CompoundSelector', value: [{ type: 'SimpleSelector', text: '.title' }, { type: 'SimpleSelector', text: '.active' }] }]
            },
            {
              type: 'ComplexSelector',
              value: [{ type: 'SimpleSelector', text: '#hero' }, '+', { type: 'CompoundSelector', value: [{ type: 'SimpleSelector', text: 'button' }, { type: 'SimpleSelector', text: '::before' }] }]
            }
          ]
        },
        rules: [
          { type: 'Declaration', name: 'color' },
          {
            type: 'Ruleset',
            selector: {
              type: 'SelectorList',
              selectors: [{
                type: 'ComplexSelector',
                value: [{ type: 'SimpleSelector', text: '.icon' }, '~', { type: 'SimpleSelector', text: '.label' }]
              }]
            }
          }
        ]
      }]
    });
  });

  it('constructs public static attribute selectors as exact canonical SimpleSelector atoms', () => {
    const source = '[role], [data-kind="primary" i], [lang|=en] { color: blue; }';
    const legacy = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet',
      rules: [{
        type: 'Ruleset',
        selector: {
          type: 'SelectorList',
          selectors: [
            { type: 'SimpleSelector', text: '[role]' },
            { type: 'SimpleSelector', text: '[data-kind="primary" i]' },
            { type: 'SimpleSelector', text: '[lang|=en]' }
          ]
        }
      }]
    });
  });

  it('constructs parent selectors as canonical `&`-bearing SimpleSelector text', () => {
    /*
     * `SimpleSelector.text` retaining `&` IS the dedicated semantic reduction:
     * core's selector path identifies a parent reference from that text and owns
     * both the spec substitution and the name concatenation.
     */
    const source = '.parent { & { color: blue; } &:hover { color: red; } & + & { color: green; } [foo]& { color: teal; } }';
    const legacy = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();

    expect(stylesheet(direct.value).rules[0]).toMatchObject({
      type: 'Ruleset',
      rules: [
        { selector: { selectors: [{ type: 'SimpleSelector', text: '&', interp: null }] } },
        { selector: { selectors: [{ type: 'CompoundSelector', value: [{ text: '&' }, { type: 'SimpleSelector', text: ':hover' }] }] } },
        { selector: { selectors: [{ value: [{ text: '&' }, '+', { text: '&' }] }] } },
        { selector: { selectors: [{ type: 'CompoundSelector', value: [{ text: '[foo]' }, { text: '&' }] }] } }
      ]
    });
  });

  it('fuses a parent selector with its identifier suffix into one selector atom', () => {
    /*
     * The name-concatenation extension. One token keeps "is this compound's
     * subject a bare `&`?" a single string compare, and `&(X)` is the explicit
     * spelling of the same append for suffixes that are not identifiers.
     */
    const source = '.block { &__el { color: blue; } &--mod { color: red; } &-suffix { color: green; } &(-1) { color: teal; } }';
    const legacy = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();

    expect(stylesheet(direct.value).rules[0]).toMatchObject({
      type: 'Ruleset',
      rules: [
        { selector: { selectors: [{ type: 'SimpleSelector', text: '&__el', interp: null }] } },
        { selector: { selectors: [{ type: 'SimpleSelector', text: '&--mod', interp: null }] } },
        { selector: { selectors: [{ type: 'SimpleSelector', text: '&-suffix', interp: null }] } },
        { selector: { selectors: [{ type: 'SimpleSelector', text: '&-1', interp: null }] } }
      ]
    });
  });

  it('keeps $[…] value-only while ${…} remains selector interpolation', () => {
    const value = run(
      jessGrammar.Stylesheet,
      '.card { tone: $[theme]; }',
      { trivia: jessGrammar.whitespace }
    );
    expect(value.ok).toBe(true);
    expect(value.unconsumedFrom).toBeNull();

    for (const selector of ['.card-$[theme] { tone: blue; }', '&-$[theme] { tone: blue; }']) {
      const rejected = run(jessGrammar.Stylesheet, selector, { trivia: jessGrammar.whitespace });
      expect(rejected.ok && rejected.unconsumedFrom === null, selector).toBe(false);
    }

    const interpolatedSelector = run(
      jessGrammar.Stylesheet,
      '.card-${theme} { tone: blue; }',
      { trivia: jessGrammar.whitespace }
    );
    expect(interpolatedSelector.ok).toBe(true);
    expect(interpolatedSelector.unconsumedFrom).toBeNull();
  });

  it('fuses a parent selector with a glued `${...}` template into one selector atom', () => {
    /*
     * A split representation would resolve the bare `&` to `:is(parents)` first
     * and append to that; only the fused atom distributes per parent.
     */
    const source = '$tone: primary; .a, .b { &-${tone} { color: blue; } }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(stylesheet(direct.value).rules[1]).toMatchObject({
      type: 'Ruleset',
      rules: [{
        type: 'Ruleset',
        selector: {
          selectors: [{
            type: 'SimpleSelector',
            text: null,
            interp: {
              type: 'Interpolation',
              parts: [{ lit: '&-' }, { ref: { type: 'Lookup', kind: 'var', name: 'tone', raw: '$tone' }, unquote: true }]
            }
          }]
        }
      }]
    });
  });

  it('keeps `&` suffixes that are not identifiers, and the at-root template, out of the route', () => {
    /*
     * `&-1` is rejected because `-1` is not an identifier: `&(-1)` is how the
     * append is spelled. `&('')` is an output-PLACEMENT instruction (Sass's
     * `@at-root`), which has no AST v2 carrier, and `nil` is not a Jess keyword,
     * so neither may degrade into an append of nothing. Each is a rule whose
     * prelude no selector reads: it parses, with the error at the prelude (P45).
     */
    for (const prelude of ['&-1', '&1', '&()', '&(\'\')', '&(nil)', '&-$[tone]']) {
      const source = `.a { ${prelude} { color: blue; } }`;
      const { document, recovered } = parseRecovering(source);
      expect(recovered.map(error => [error.code, source.slice(error.offset, error.endOffset)]), source).toEqual([['parse/invalid-rule-prelude', prelude]]);
      expect(document.rules[0], source).toMatchObject({ rules: [{ type: 'Ruleset', selector: { selectors: [{ type: 'SimpleSelector', text: prelude }] } }] });
    }
  });

  it('admits `&` as an $extend target by default (no-op at eval) while $apply rejects parent-refs', () => {
    const source = '.a { color: blue; } .b { .c { $extend &; $apply .a-1; } }';
    const legacy = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();

    expect(stylesheet(direct.value).rules[1]).toMatchObject({
      type: 'Ruleset',
      rules: [{
        type: 'Ruleset',
        extendInstructions: [{ target: { selectors: [{ type: 'SimpleSelector', text: '&' }] }, partial: true }],
        rules: [{ type: 'Apply', selectors: [{ text: '.a-1' }] }]
      }]
    });

    /*
     * `$extend &` is a legitimate shape (a bare parent-ref simple selector), so
     * the parser admits it by default; that it can only ever no-op-match is a
     * semantic fact for eval to warn on, not a parse rejection (ledger X11).
     */
    expect(() => parse(source)).not.toThrow();
    expect(() => parse(source, { allowExtendSelectors: ['basic'] })).not.toThrow();

    // `$apply &` stays rejected: a parent-ref carries no utility class to apply.
    expect(() => parse('.a { .b { $apply &(-1); } }')).toThrow(SyntaxError);
  });

  it('constructs public `${...}` selector templates as Interp-backed SimpleSelector atoms', () => {
    const source = '$side: left; .widget-${side}-${[tone]} { tone: dark; color: blue; }';
    const legacy = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'side' },
        {
          type: 'Ruleset',
          selector: {
            selectors: [{
              type: 'SimpleSelector', text: null,
              interp: {
                type: 'Interpolation',
                parts: [
                  { lit: '.widget-' },
                  { ref: { type: 'Lookup', kind: 'var', name: 'side', raw: '$side' }, unquote: true },
                  { lit: '-' },
                  { ref: { type: 'Lookup', kind: 'prop', name: 'tone', raw: '${[tone]}' }, unquote: true }
                ]
              }
            }]
          }
        }
      ]
    });
  });

  it('evaluates parsed bare and bracketed `${...}` selector templates in their nesting scope', () => {
    const document = parse('$side: left; .shell { tone: dark; .widget-${side}-${[tone]} { color: blue; } }');

    expect(serialize(document).css).toBe(
      '.shell {\n'
      + '  tone: dark;\n'
      + '}\n'
      + '.shell .widget-left-dark {\n'
      + '  color: blue;\n'
      + '}\n'
    );
  });

  it('feeds parsed bare and bracketed `${...}` selector templates through the extend planner', () => {
    const parsed = parse('$side: bare; .scope { tone: quoted; .target { color: blue; } .bare-${side} {} .quoted-${[tone]} {} }');
    const scope = parsed.rules[1];
    if (scope?.type !== 'Ruleset') {
      throw new TypeError('Expected parsed scope rule.');
    }
    const target = scope.rules[1];
    const bare = scope.rules[2];
    const quoted = scope.rules[3];
    if (target?.type !== 'Ruleset' || bare?.type !== 'Ruleset' || quoted?.type !== 'Ruleset') {
      throw new TypeError('Expected parsed nested rules.');
    }
    const extend = (candidate: Ruleset): Ruleset => ({
      ...candidate,
      extendInstructions: [{ target: target.selector, partial: true }]
    });
    const document: Stylesheet = {
      ...parsed,
      rules: [
        parsed.rules[0]!,
        { ...scope, rules: [scope.rules[0]!, target, extend(bare), extend(quoted)] }
      ]
    };

    /* A complex extender cannot join an `:is()` group after a combinator, so each
     * is written in place (ledger X3, owner 2026-10-05), the `.scope` it shares
     * with the target written once (PINNED-DEFECTS DF8). */
    expect(serialize(document).css).toBe(
      '.scope {\n'
      + '  tone: quoted;\n'
      + '}\n'
      + '.scope .target,\n'
      + '.scope .bare-bare,\n'
      + '.scope .quoted-quoted {\n'
      + '  color: blue;\n'
      + '}\n'
    );
  });

  it('constructs Jess value lookups and expressions, plus string interpolation', () => {
    const source = '$tone: blue; $gap: 2px; $key: $[tone]; $quoted-key: $["theme"]; $single-quoted-key: $[\'theme\']; $math: $(1 + 2 * $gap); $compare: $(1  +  2 = 3); $quoted-compare: $("a-${tone}" = foo); .card { content: "tone-${tone}-$(1 + 2)"; color: rgb($[tone], $(1 + 2), blue); }';
    const legacy = parseJessCst(source);
    const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(result.ok).toBe(true);
    expect(result.unconsumedFrom).toBeNull();
    expect(result.value).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'tone' },
        { type: 'VariableDeclaration', name: 'gap' },
        { type: 'VariableDeclaration', name: 'key', value: { type: 'Interpolation', parts: [{ ref: { type: 'Lookup', kind: 'var', name: 'tone', raw: '$tone' }, unquote: true }] } },
        { type: 'VariableDeclaration', name: 'quoted-key', value: { type: 'Interpolation', parts: [{ ref: { type: 'Lookup', kind: 'prop', name: 'theme', raw: '$["theme"]' }, unquote: true }] } },
        { type: 'VariableDeclaration', name: 'single-quoted-key', value: { type: 'Interpolation', parts: [{ ref: { type: 'Lookup', kind: 'prop', name: 'theme', raw: '$[\'theme\']' }, unquote: true }] } },
        { type: 'VariableDeclaration', name: 'math', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Operation', operator: '+' } }, unquote: true }] } },
        { type: 'VariableDeclaration', name: 'compare', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Condition', guard: { g: 'cmp', op: '=' }, raw: '1  +  2 = 3' } }, unquote: true }] } },
        { type: 'VariableDeclaration', name: 'quoted-compare', value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression', value: { type: 'Condition', guard: { g: 'cmp', op: '=' }, raw: '"a-${tone}" = foo' } }, unquote: true }] } },
        { type: 'Ruleset', rules: [{ type: 'Declaration', name: 'content', value: { type: 'Quoted', raw: '"tone-${tone}-$(1 + 2)"', interp: { type: 'Interpolation' } } }, { type: 'Declaration', name: 'color', value: { type: 'FunctionCall', args: [{ value: { type: 'Interpolation' } }, { value: { type: 'Interpolation' } }, { value: { type: 'Keyword', value: 'blue', raw: 'blue' } }] } }] }
      ]
    });
  });

  it('keeps bare and quoted key lookups distinct through direct AST render', () => {
    const document = parse('$tone: teal; .card { color: blue; bare: $[tone]; quoted: $["color"]; }');

    expect(document).toMatchObject({
      rules: [
        { type: 'VariableDeclaration', name: 'tone' },
        {
          type: 'Ruleset',
          rules: [
            { type: 'Declaration', name: 'color', value: { type: 'Keyword', value: 'blue', raw: 'blue' } },
            { type: 'Declaration', name: 'bare', value: { type: 'Interpolation', parts: [{ ref: { type: 'Lookup', kind: 'var', name: 'tone', raw: '$tone' }, unquote: true }] } },
            { type: 'Declaration', name: 'quoted', value: { type: 'Interpolation', parts: [{ ref: { type: 'Lookup', kind: 'prop', name: 'color', raw: '$["color"]' }, unquote: true }] } }
          ]
        }
      ]
    });
    expect(serialize(document).css).toBe('.card {\n  color: blue;\n  bare: teal;\n  quoted: blue;\n}\n');
  });

  it('constructs public Jess $for single, comma, and bracket bindings directly', () => {
    const source = '$for ($item of $items) { .single { value: $item; } }\n$for ($item, $key, $counter of $items) { .comma { value: $item; key: $key; counter: $counter; } }\n$for ([$key, $value] of $collection) { .bracket { key: $key; value: $value; } }';
    const legacy = parseJessCst(source);
    const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(result.ok).toBe(true);
    expect(result.unconsumedFrom).toBeNull();
    expect(bare(result.value)).toEqual({
      type: 'Stylesheet',
      rules: [
        {
          type: 'For',
          binding: { kind: 'single', name: 'item' },
          iterable: { type: 'Lookup', kind: 'var', name: 'items', raw: '$items', scope: 'live' },
          rules: [{
            type: 'Ruleset',
            selector: { type: 'SelectorList', selectors: [{ type: 'SimpleSelector', text: '.single', interp: null }] },
            rules: [{ type: 'Declaration', name: 'value', value: { type: 'Lookup', kind: 'var', name: 'item', raw: '$item', scope: 'live' }, merge: null, important: false }]
          }]
        },
        {
          type: 'For',
          binding: { kind: 'comma', names: ['item', 'key', 'counter'] },
          iterable: { type: 'Lookup', kind: 'var', name: 'items', raw: '$items', scope: 'live' },
          rules: [{
            type: 'Ruleset',
            selector: { type: 'SelectorList', selectors: [{ type: 'SimpleSelector', text: '.comma', interp: null }] },
            rules: [
              { type: 'Declaration', name: 'value', value: { type: 'Lookup', kind: 'var', name: 'item', raw: '$item', scope: 'live' }, merge: null, important: false },
              { type: 'Declaration', name: 'key', value: { type: 'Lookup', kind: 'var', name: 'key', raw: '$key', scope: 'live' }, merge: null, important: false },
              { type: 'Declaration', name: 'counter', value: { type: 'Lookup', kind: 'var', name: 'counter', raw: '$counter', scope: 'live' }, merge: null, important: false }
            ]
          }]
        },
        {
          type: 'For',
          binding: { kind: 'bracket', names: ['key', 'value'] },
          iterable: { type: 'Lookup', kind: 'var', name: 'collection', raw: '$collection', scope: 'live' },
          rules: [{
            type: 'Ruleset',
            selector: { type: 'SelectorList', selectors: [{ type: 'SimpleSelector', text: '.bracket', interp: null }] },
            rules: [
              { type: 'Declaration', name: 'key', value: { type: 'Lookup', kind: 'var', name: 'key', raw: '$key', scope: 'live' }, merge: null, important: false },
              { type: 'Declaration', name: 'value', value: { type: 'Lookup', kind: 'var', name: 'value', raw: '$value', scope: 'live' }, merge: null, important: false }
            ]
          }]
        }
      ]
    });
  });

  it('recognizes a documented $for loop as one direct grammar production', () => {
    const source = '$for ($item of $items) { .item { value: $item; } }';
    const result = run(jessGrammar.For, source, { trivia: jessGrammar.whitespace });

    expect(result.ok).toBe(true);
    expect(result.unconsumedFrom).toBeNull();
    expect(result.value).toMatchObject({
      type: 'For',
      binding: { kind: 'single', name: 'item' },
      iterable: { type: 'Lookup', kind: 'var', name: 'items', raw: '$items', scope: 'live' },
      rules: [{ type: 'Ruleset', rules: [{ type: 'Declaration', name: 'value' }] }]
    });
  });

  it('constructs typed Jess $for ranges, including an exclusive end', () => {
    const source = '$for ($i of 1 to 3) { .inclusive { value: $i; } }\n$for ($i of 1 to <3) { .exclusive { value: $i; } }';
    const legacy = parseJessCst(source);
    const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(result.ok).toBe(true);
    expect(result.unconsumedFrom).toBeNull();
    expect(result.value).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'For', binding: { kind: 'single', name: 'i' },
          iterable: { type: 'Range', start: { type: 'Dimension', number: 1 }, end: { type: 'Dimension', number: 3 }, step: null, includeStart: true, includeEnd: true }
        },
        {
          type: 'For', binding: { kind: 'single', name: 'i' },
          iterable: { type: 'Range', start: { type: 'Dimension', number: 1 }, end: { type: 'Dimension', number: 3 }, step: null, includeStart: true, includeEnd: false }
        }
      ]
    });
  });

  it('keeps the documented source-dependent $for list and range behavior on the public Stylesheet route', () => {
    const listDocument = parse('$sections: header, sidebar, footer; $for ($section, $i of $sections) { .box-${section} { padding-left: $($i * 20px); } }');
    expect(serialize(listDocument, { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.box-header {\n  padding-left: 20px;\n}\n.box-sidebar {\n  padding-left: 40px;\n}\n.box-footer {\n  padding-left: 60px;\n}\n'
    );

    const rangeDocument = parse('$for ($i of 1 to <3) { .box-${i} { value: $i; } }');
    expect(serialize(rangeDocument, { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.box-1 {\n  value: 1;\n}\n.box-2 {\n  value: 2;\n}\n'
    );
  });

  it('constructs a documented Jess collection RHS for public bracket $for rendering', () => {
    const source = '$collection: #{ header: red; footer: blue; }; $for ([$key, $value] of $collection) { .box-${key} { color: $value; } }';
    const legacy = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(bare(parse(source))).toEqual(bare(direct.value));
    expect(parse(source)).toMatchObject({
      type: 'Stylesheet',
      rules: [
        {
          type: 'VariableDeclaration',
          name: 'collection',
          value: {
            type: 'Collection',
            entries: [
              { type: 'CollectionEntry', key: { type: 'Keyword', value: 'header', raw: 'header' }, value: { type: 'Keyword', value: 'red', raw: 'red' } },
              { type: 'CollectionEntry', key: { type: 'Keyword', value: 'footer', raw: 'footer' }, value: { type: 'Keyword', value: 'blue', raw: 'blue' } }
            ]
          }
        },
        { type: 'For', binding: { kind: 'bracket', names: ['key', 'value'] } }
      ]
    });
    expect(serialize(parse(source)).css).toBe(
      '.box-header {\n  color: red;\n}\n.box-footer {\n  color: blue;\n}\n'
    );
    expect(parse('$collection: #{ slot: @{ color: red; }; };')).toMatchObject({
      rules: [{
        value: {
          type: 'Collection',
          entries: [{
            type: 'CollectionEntry',
            key: { type: 'Keyword', value: 'slot', raw: 'slot' },
            value: { type: 'AnonymousMixin', rules: [{ type: 'Declaration', name: 'color' }] }
          }]
        }
      }]
    });
  });

  it('constructs computed collection keys and ordered spread items', () => {
    const source = '$key: accent; $defaults: #{ red: 1; }; $collection: #{ ...$defaults; [red]: 2; [#c6538c]: 3; [$key]: 4; };';
    const legacy = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(bare(parse(source))).toEqual(bare(direct.value));
    expect(parse(source)).toMatchObject({
      rules: [
        { type: 'VariableDeclaration', name: 'key' },
        { type: 'VariableDeclaration', name: 'defaults' },
        {
          type: 'VariableDeclaration',
          name: 'collection',
          value: {
            type: 'Collection',
            entries: [
              { type: 'CollectionSpread', value: { type: 'Lookup', name: 'defaults' } },
              { type: 'CollectionEntry', key: { type: 'Keyword', value: 'red', raw: 'red' } },
              { type: 'CollectionEntry', key: { type: 'Color', raw: '#c6538c' } },
              { type: 'CollectionEntry', key: { type: 'Lookup', name: 'key' } }
            ]
          }
        }
      ]
    });
    expect(serialize(parse(`${source} .x { value: emit($collection); }`)).css).toBe(
      '.x {\n  value: emit({ red: 2; #c6538c: 3; accent: 4 });\n}\n'
    );
  });

  it('keeps nested collection values and direct collection spread operands structural', () => {
    const source = '$collection: #{ nested: #{ inner: 1; }; direct: #{ ...#{ a: 1; }; b: 2; }; };';
    const legacy = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(bare(parse(source))).toEqual(bare(direct.value));
    expect(parse(source)).toMatchObject({
      rules: [{
        value: {
          type: 'Collection',
          entries: [
            {
              type: 'CollectionEntry',
              key: { type: 'Keyword', value: 'nested', raw: 'nested' },
              value: { type: 'Collection', entries: [{ type: 'CollectionEntry' }] }
            },
            {
              type: 'CollectionEntry',
              key: { type: 'Keyword', value: 'direct', raw: 'direct' },
              value: {
                type: 'Collection',
                entries: [
                  { type: 'CollectionSpread', value: { type: 'Collection' } },
                  { type: 'CollectionEntry', key: { type: 'Keyword', value: 'b', raw: 'b' } }
                ]
              }
            }
          ]
        }
      }]
    });
  });

  it('requires a semicolon to delimit a collection spread from the next item', () => {
    const source = '$defaults: #{ a: 1; }; $map: #{ ...$defaults b: 2; };';
    const legacy = parseJessCst(source);
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors.length > 0 || legacy.unconsumedFrom !== null).toBe(true);
    expect(direct.ok && direct.unconsumedFrom === null).toBe(false);
    expect(() => parse(source)).toThrow();
  });

  it('iterates the effective later-wins entries of a spread collection', () => {
    const source = '$left: #{ a: 1; b: 2; }; $right: #{ a: 3; c: 4; }; $map: #{ ...$left; ...$right; b: 5; }; $for ([$key, $value] of $map) { .${key} { value: $value; } }';

    expect(serialize(parse(source)).css).toBe(
      '.a {\n  value: 3;\n}\n.b {\n  value: 5;\n}\n.c {\n  value: 4;\n}\n'
    );
  });

  it('preserves public variable range bounds, exclusions, steps, and descending order as typed Range fields', () => {
    const source = '$start: 9; $end: 1; $step: 2; $for ($i of >$start to <$end step $step) { .item { value: $i; } }';
    const legacy = parseJessCst(source);
    const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(result.ok).toBe(true);
    expect(result.unconsumedFrom).toBeNull();
    expect(result.value).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'start' },
        { type: 'VariableDeclaration', name: 'end' },
        { type: 'VariableDeclaration', name: 'step' },
        {
          type: 'For',
          binding: { kind: 'single', name: 'i' },
          iterable: {
            type: 'Range',
            start: { type: 'Lookup', kind: 'var', name: 'start', raw: '$start' },
            end: { type: 'Lookup', kind: 'var', name: 'end', raw: '$end' },
            step: { type: 'Lookup', kind: 'var', name: 'step', raw: '$step' },
            includeStart: false,
            includeEnd: false
          }
        }
      ]
    });
  });

  it('constructs public Jess mixin definitions, defaults, calls, and namespace chains directly', () => {
    const source = 'button-base($bg: #1a73e8, $pad: 1rem) { color: $bg; padding: $pad; }\n#ns() { .inner() { color: blue; } }\n.button { $ > button-base(); $ > #ns > .inner(); }';
    const legacy = parseJessCst(source);
    const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(legacy.errors).toHaveLength(0);
    expect(legacy.unconsumedFrom).toBeNull();
    expect(result.ok).toBe(true);
    expect(result.unconsumedFrom).toBeNull();
    expect(bare(result.value)).toEqual({
      type: 'Stylesheet',
      rules: [
        {
          type: 'MixinDefinition', name: 'button-base',
          params: [
            { name: 'bg', default: { type: 'Color', raw: '#1a73e8' } },
            { name: 'pad', default: { type: 'Dimension', number: 1, unit: 'rem', raw: '1rem' } }
          ],
          rules: [
            { type: 'Declaration', name: 'color', value: { type: 'Lookup', kind: 'var', name: 'bg', raw: '$bg', scope: 'live' }, merge: null, important: false },
            { type: 'Declaration', name: 'padding', value: { type: 'Lookup', kind: 'var', name: 'pad', raw: '$pad', scope: 'live' }, merge: null, important: false }
          ]
        },
        {
          type: 'MixinDefinition', name: '#ns', params: [], rules: [
            { type: 'MixinDefinition', name: '.inner', params: [], rules: [
              { type: 'Declaration', name: 'color', value: { type: 'Keyword', value: 'blue', raw: 'blue' }, merge: null, important: false }
            ] }
          ]
        },
        {
          type: 'Ruleset',
          selector: { type: 'SelectorList', selectors: [{ type: 'SimpleSelector', text: '.button', interp: null }] },
          rules: [
            { type: 'MixinCall', name: 'button-base', args: [], path: [], important: false, content: null },
            { type: 'MixinCall', name: '.inner', args: [], path: [{ combinator: '>', selector: '#ns' }], important: false, content: null }
          ]
        }
      ]
    });
  });

  it('constructs named Jess mixin arguments as canonical CallArg facts and evaluates defaults', () => {
    const source = 'button-base($bg: #1a73e8, $pad: 1rem) { color: $bg; padding: $pad; } .button { $ > button-base($pad: 0.25rem); }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({
      type: 'Stylesheet',
      rules: [{ type: 'MixinDefinition' }, {
        type: 'Ruleset', rules: [{
          type: 'MixinCall', name: 'button-base', args: [{
            name: 'pad', value: { type: 'Dimension', number: 0.25, unit: 'rem', raw: '0.25rem' }
          }]
        }]
      }]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe('.button {\n  color: #1a73e8;\n  padding: 0.25rem;\n}\n');
  });

  it('keeps named mixin arguments source-ordered and variable-valued arguments positional', () => {
    const source = '.button { $ > button-base($pad: 2px, $bg: red); $ > button-base($tone); }';
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({ rules: [{
      type: 'Ruleset', rules: [
        { type: 'MixinCall', args: [
          { name: 'pad', value: { type: 'Dimension', number: 2, unit: 'px' } },
          { name: 'bg', value: { type: 'Keyword', value: 'red', raw: 'red' } }
        ] },
        { type: 'MixinCall', args: [{ value: { type: 'Lookup', kind: 'var', name: 'tone', raw: '$tone', scope: 'live' } }] }
      ]
    }] });
  });

  it('constructs zero-argument variable-held callable statements as final Reference calls', () => {
    const source = '$my-mixin: @{ color: red; }; .box { $my-mixin(); }';
    expect(parse(source)).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'my-mixin', value: { type: 'AnonymousMixin' } },
        { type: 'Ruleset', rules: [{ type: 'Reference', base: { type: 'Lookup', kind: 'var', name: 'my-mixin', raw: '$my-mixin', scope: 'live' }, steps: [{ type: 'Call', args: [] }], raw: '$my-mixin()' }] }
      ]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.box {\n  color: red;\n}\n'
    );
    expect(() => parse('.box { $my-mixin(red); }')).toThrow(SyntaxError);
  });

  it('constructs static Jess mixin guards directly, retains the CST guard route, and exposes them through public parse', () => {
    const source = 'match($value) when (($value = true) and not(false)) { color: red; } fallback($value) when (default()) { color: blue; } either() when (false or true) { color: green; } numeric($value) when ($type.isnumber($value)) { color: purple; } unit($value) when ($type.isunit($value, px)) { color: orange; } .yes { $ > match(true); } .no { $ > fallback(false); } .or { $ > either(); } .number { $ > numeric(2px); } .word { $ > numeric(word); } .unit { $ > unit(3px); }';
    const cst = parseJessCst('match($value) when ($value = true) {}');
    const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });

    expect(cst.errors).toHaveLength(0);
    expect(cst.unconsumedFrom).toBeNull();
    expect(hasCstGrammar(cst.tree, 'MixinDefinition')).toBe(true);
    expect(direct.ok).toBe(true);
    expect(direct.unconsumedFrom).toBeNull();
    expect(direct.value).toMatchObject({ type: 'Stylesheet' });
    expect(stylesheet(direct.value).rules.slice(0, 5)).toMatchObject([
      {
        type: 'MixinDefinition', name: 'match',
        guard: {
          g: 'and',

          /*
           * GUARD position, so the comparison is a MATCH test, not the
           * value-position assertion `$if` builds (§4.2a).
           */
          left: { g: 'match', op: '=' },
          right: { g: 'not', inner: { g: 'truth' } }
        }
      },
      { type: 'MixinDefinition', name: 'fallback', guard: { g: 'default' } },
      { type: 'MixinDefinition', name: 'either', guard: { g: 'or', left: { g: 'truth' }, right: { g: 'truth' } } },
      { type: 'MixinDefinition', name: 'numeric', guard: { g: 'call', name: 'isnumber', args: [{ type: 'Lookup', kind: 'var', name: 'value', raw: '$value' }] } },
      { type: 'MixinDefinition', name: 'unit', guard: { g: 'call', name: 'isunit', args: [{ type: 'Lookup', kind: 'var', name: 'value', raw: '$value' }, { type: 'Keyword', value: 'px', raw: 'px' }] } }
    ]);
    expect(bare(parse(source))).toEqual(bare(direct.value));
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.yes {\n  color: red;\n}\n.no {\n  color: blue;\n}\n.or {\n  color: green;\n}\n.number {\n  color: purple;\n}\n.unit {\n  color: orange;\n}\n'
    );

    for (const invalid of [
      'm() WHEN (true) {}',
      'm($value) when ($value = true and $value = false) {}',
      'm() when ((true) and (false) or (true)) {}',
      'm() when (default(1)) {}',
      'm($value) when ($type.unknown($value)) {}',
      'm($value) when ($type.isnumber()) {}',
      'm($value) when ($type.isnumber($value, px)) {}',
      'm($value) when ($type.isunit($value, px, extra)) {}'
    ]) {
      const directInvalid = run(jessGrammar.Stylesheet, invalid, { trivia: jessGrammar.whitespace });
      expect(directInvalid.ok && directInvalid.unconsumedFrom === null, invalid).toBe(false);
    }
  });

  it('keeps malformed Jess mixin argument lists out of the direct route instead of treating them as text', () => {
    for (const source of [
      '.button { $ > mixin(1,); }',
      '.button { $ > mixin($a:); }',
      '.button { $ > mixin(a: red); }',
      '.button { $ > mixin($^a: red); }',
      '.button { $ > mixin($a?: red); }',
      '.button { $ > mixin($a := red); }',
      '.button { $ > mixin($[a]: red); }'
    ]) {
      const direct = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(direct.ok && direct.unconsumedFrom === null && isStylesheet(direct.value), source).toBe(false);
    }
  });

  it('matches public rejection of malformed Jess interpolation without a text fallback', () => {
    for (const source of ['$key: $[];', '$key: $[tone;', '$key: $ [tone];', '$key: $[ tone];', '$key: $[tone ];', '$key: $(1 + );', '$key: "tone-$[tone";']) {
      const legacy = parseJessCst(source);
      const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(legacy.errors.length + Number(legacy.unconsumedFrom !== null), source).toBeGreaterThan(0);
      expect(result.ok && result.unconsumedFrom === null && isStylesheet(result.value), source).toBe(false);
    }
  });

  it('constructs documented ${…} declaration-name interpolation through public parse', () => {
    const source = '$radius: top-right; $property: accent; .card { border-${radius}-radius: 12px; ${property}: blue; }';
    expect(parse(source)).toMatchObject({
      type: 'Stylesheet',
      rules: [
        { type: 'VariableDeclaration', name: 'radius' },
        { type: 'VariableDeclaration', name: 'property' },
        { type: 'Ruleset', rules: [
          { type: 'Declaration', name: { type: 'Interpolation', parts: [{ lit: 'border-' }, { ref: { type: 'Lookup', kind: 'var', name: 'radius', raw: '$radius', scope: 'live' }, unquote: true }, { lit: '-radius' }] } },
          { type: 'Declaration', name: { type: 'Interpolation', parts: [{ ref: { type: 'Lookup', kind: 'var', name: 'property', raw: '$property', scope: 'live' }, unquote: true }] } }
        ] }
      ]
    });
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css).toBe(
      '.card {\n  border-top-right-radius: 12px;\n  accent: blue;\n}\n'
    );

    for (const invalid of [
      '.card { $[]: blue; }',
      '.card { $[property: blue; }',
      '.card { $[ property]: blue; }',
      '.card { $(property): blue; }',
      '.card { $theme.foo: blue; }'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  /*
   * `${…}` is THE interpolation form for every name, selector, and string
   * position. `$[…]` is a value-position LOOKUP and is rejected here; `$(…)` is
   * a value-position expression. One form per position, no overlap.
   */
  it('constructs ${…} name interpolation in every name, selector, and string position', () => {
    const evaluator = buildEvaluator(makeLessRegistry());
    const source = [
      '$radius: top-right; $property: accent; $side: left; $tone: primary; $family: serif;',
      '.card-${side} { border-${radius}-radius: 12px; ${property}: blue; --${side}-pad: 4px;',
      '  content: "font-${family}"; background: url(${family}.woff);',
      '  &-${tone} { color: red; } }'
    ].join('\n');
    expect(serialize(parse(source), { evaluator }).css).toBe(
      '.card-left {\n'
      + '  border-top-right-radius: 12px;\n'
      + '  accent: blue;\n'
      + '  --left-pad: 4px;\n'
      + '  content: "font-serif";\n'
      + '  background: url(serif.woff);\n'
      + '}\n'
      + '.card-left-primary {\n'
      + '  color: red;\n'
      + '}\n'
    );
  });

  /*
   * Inside `${…}`, BARE-vs-BRACKETED selects the namespace — the same rule `[…]`
   * follows everywhere else in the language. Quoting selects nothing: `[foo]` and
   * `["foo"]` are the same plain-string key, so quotes appear only when the
   * string is not a valid identifier.
   */
  it('splits the ${…} namespace on bare-vs-bracketed, never on quoting', () => {
    /*
     * The first simple selector's interpolation, minus its leading literal — the
     * one part whose `ref` carries the namespace this test is about.
     */
    const parts = (source: string): InterpPart => {
      const rule = parse(source).rules[0];
      if (rule?.type !== 'Ruleset') {
        throw new TypeError('Expected a Ruleset');
      }
      const term = firstSelectorTerm(rule.selector.selectors[0]);
      const simple = term?.type === 'CompoundSelector' ? term.value[0] : term;
      const interp = simple?.interp;
      const part = interp?.parts[1];
      if (part === undefined) {
        throw new TypeError('Expected an interpolated simple selector');
      }
      return part;
    };

    expect(parts('.w-${side} { a: b; }')).toMatchObject({
      ref: { type: 'Lookup', kind: 'var', name: 'side', raw: '$side', scope: 'live' }
    });
    expect(parts('.w-${[tone]} { a: b; }')).toMatchObject({
      ref: { type: 'Lookup', kind: 'prop', name: 'tone', raw: '${[tone]}' }
    });

    // Quotes are escaping only — `a b` is not a valid identifier.
    expect(parts('.w-${["a b"]} { a: b; }')).toMatchObject({
      ref: { type: 'Lookup', kind: 'prop', name: 'a b' }
    });
    expect(parts('.w-${[\'a b\']} { a: b; }')).toMatchObject({
      ref: { type: 'Lookup', kind: 'prop', name: 'a b' }
    });

    // A computed key stays the two-step indirection.
    expect(parts('.w-${[$k]} { a: b; }')).toMatchObject({
      ref: { type: 'Lookup', kind: 'var', name: { type: 'Lookup', kind: 'var', name: 'k', raw: '$k' } }
    });
  });

  /*
   * One form per position. Each of these is the RIGHT spelling in some other
   * position, which is exactly why it must fail here rather than degrade.
   */
  it('rejects each $ form outside the position it belongs to', () => {
    for (const invalid of [
      // `${…}` is not a value form — `$name` / `$[…]` / `$(…)` are.
      '.card { color: ${tone}; }',
      '.card { color: ${[tone]}; }',

      // `$[…]` is not an identifier or string form.
      '.card-$[side] { a: b; }',
      '.card { border-$[radius]-radius: 12px; }',
      '.card { --$[side]-pad: 4px; }',
      '.a { &-$[tone] { color: red; } }',
      '.card { content: "font-$[family]"; }',
      '.card { content: ~"font-$[family]"; }',

      // Malformed bodies must be positioned errors, never raw bytes.
      '.card { ${}: blue; }',
      '.card { ${$property}: blue; }',
      '.card { ${m.key}: blue; }',
      '.card { ${property: blue; }',
      '.card { ${[tone}: blue; }',
      '.card-${[]} { a: b; }'
    ]) {
      expect(() => parse(invalid), invalid).toThrow(SyntaxError);
    }
  });

  /*
   * css-syntax-3 §5.4.7 "consume a list of declarations": `;` SEPARATES
   * declarations, it does not terminate them. The last declaration in a block
   * needs no `;`, and an empty declaration between two separators is skipped
   * rather than being an error. Replicated as a matrix in
   * `conditional-at-rule-value.test.ts` for every dialect.
   */
  it('treats `;` as a declaration-list separator, not a required terminator', () => {
    const evaluator = buildEvaluator(makeLessRegistry());
    for (const source of [
      'a { color: red }',
      'a { color: red; }',
      'a { color: red;; }',
      'a { ; color: red }',
      'a { color: red; background: blue }',
      'a { color: red !important }',
      'a { --x: 1px }',
      'a { color: red; b { x: 1 } }',
      'a { color: red; @media all { x: 1 } }'
    ]) {
      expect(() => parse(source), source).not.toThrow();
    }
    expect(serialize(parse('a { ; color: red;; background: blue }'), { evaluator }).css).toBe(
      'a {\n  color: red;\n  background: blue;\n}\n'
    );
  });

  /*
   * A function is an anonymous mixin that yields one value: `@(params)` is the
   * parameter list a named mixin declares and `>` is the "yield one value"
   * marker. It reduces to the SAME `AnonymousMixin` an SCSS `@function` lowers
   * to, so one binder and one `result:` convention serve both dialects.
   */
  it('constructs a stylesheet-defined function as a params-carrying AnonymousMixin', () => {
    expect(parse('$foo: @($arg1, $arg2) > {\n  result: bar;\n}\n\n.box {\n  output: $foo(1, 2);\n}')).toMatchObject({
      rules: [
        {
          type: 'VariableDeclaration',
          name: 'foo',
          value: {
            type: 'AnonymousMixin',
            params: [{ name: 'arg1' }, { name: 'arg2' }],
            rules: [{ type: 'Declaration', name: 'result', value: { type: 'Keyword', value: 'bar', raw: 'bar' } }]
          }
        },
        {
          type: 'Ruleset',
          rules: [{
            type: 'Declaration',
            name: 'output',
            value: {
              type: 'Reference',
              base: { type: 'Lookup', kind: 'var', name: 'foo', raw: '$foo' },
              steps: [{ type: 'Call', args: [{ value: { raw: '1' } }, { value: { raw: '2' } }] }]
            }
          }]
        }
      ]
    });

    /*
     * The single-expression body is sugar for a body whose only statement is
     * `result: <expr>`, so evaluation never sees which spelling was authored.
     */
    expect(parse('$f: @() > some-val;')).toMatchObject({
      rules: [{ value: { type: 'AnonymousMixin', rules: [{ type: 'Declaration', name: 'result', value: { raw: 'some-val' } }] } }]
    });
  });

  it('admits calls as `$(…)` expression atoms and nests them to any depth', () => {
    /*
     * A call is a value, so it is an arithmetic atom. Both spellings work, in
     * any position an atom may appear, nested arbitrarily.
     */
    for (const source of [
      '$d: @($n) > $($n * 2);\n$quad: @($n) > $($d($d($n)));\n.box { width: $quad(2); }',
      '.box { width: $($d($d($d(2)))); }',
      '.box { width: $($d(2) * 2); }',
      '.box { width: $(2 * $d(2)); }',
      '.box { width: $($d(1) + $d(3)); }',
      '.box { width: $($map.entry($n)); }',
      '.box { width: $($e(\'100%\')); }'
    ]) {
      expect(() => parse(source), source).not.toThrow();
    }

    /*
     * A BARE-name call stays out of the expression atom: this atom is shared
     * with `$if`/`when`, whose conditions must keep rejecting mixin-only
     * `default()`. Dispatch is spelled `$fn(…)`.
     */
    expect(() => parse('.box { width: $(max(1, 2)); }')).toThrow(SyntaxError);

    /*
     * An explicit imported or value-held call accepts the same complete value
     * slots as an ordinary call. Nested expression boundaries retain their raw
     * spelling, and a space-list argument stays one positional argument.
     */
    expect(parse('$a: 1px; $b: 2px; .box { width: $min($($^a + $^b)); }')).toMatchObject({
      rules: [{ name: 'a' }, { name: 'b' }, { rules: [{
        value: { type: 'Reference', raw: '$min($(^a + ^b))', steps: [{
          type: 'Call', args: [{ value: { type: 'Interpolation', parts: [{ ref: { type: 'Expression' } }] } }]
        }] }
      }] }]
    });
    expect(parse('.box { color: $hsl(from #0000ff calc(h - 1) s l); }')).toMatchObject({
      rules: [{ rules: [{
        value: { type: 'Reference', raw: '$hsl(from #0000ff calc(h - 1) s l)', steps: [{
          type: 'Call', args: [{ value: [
            { type: 'Keyword', value: 'from', raw: 'from' },
            { type: 'Color' },
            { type: 'FunctionCall', name: 'calc' },
            { type: 'Keyword', value: 's', raw: 's' },
            { type: 'Keyword', value: 'l', raw: 'l' }
          ] }]
        }] }
      }] }]
    });

    /*
     * The call reduces to the same typed fact `$d(2)` already produces in value
     * position — a Reference carrying a Call step — not to opaque text.
     */
    expect(parse('.box { width: $($d($d(2))); }')).toMatchObject({
      rules: [{
        rules: [{
          type: 'Declaration',
          name: 'width',
          value: {
            type: 'Interpolation',
            parts: [{
              ref: {
                type: 'Expression',
                value: {
                  type: 'Reference',
                  base: { type: 'Lookup', kind: 'var', name: 'd', raw: '$d' },
                  steps: [{
                    type: 'Call',
                    args: [{
                      value: {
                        type: 'Reference',
                        base: { type: 'Lookup', kind: 'var', name: 'd', raw: '$d' },
                        steps: [{ type: 'Call', args: [{ value: { raw: '2' } }] }]
                      }
                    }]
                  }]
                }
              }
            }]
          }
        }]
      }]
    });

    // A plain reference is still a plain reference — no empty call step.
    expect(parse('.box { width: $($n); }')).toMatchObject({
      rules: [{ rules: [{ value: { parts: [{ ref: { value: { type: 'Lookup', kind: 'var', name: 'n', raw: '$n' } } }] } }] }]
    });
  });

  it('evaluates a nested call', () => {
    const source = '$d: @($n) > $($n * 2);\n.box {\n  width: $d($d(2px));\n}';
    expect(serialize(parse(source), { evaluator: buildEvaluator(makeLessRegistry()) }).css)
      .toBe('.box {\n  width: 8px;\n}\n');
  });

  /*
   * The `$( … )` block is a math BOUNDARY, not an authored paren group: its
   * delimiters are the `$(`/`)` of the spelling itself. It must open the
   * parens-division context without ever emitting a paren, however its inner
   * folds — a call result and a bare keyword both reach it as plain bytes, and
   * used to come back wrapped in parens nobody wrote.
   */
  it('never emits the `$( … )` delimiters, whatever the boundary wraps', () => {
    const evaluator = { evaluator: buildEvaluator(makeLessRegistry()) };
    const render = (source: string) => serialize(parse(source), evaluator).css;
    const double = '$d: @($n) > $($n * 2);\n';

    // A call — directly, and as the sole value of another function's body.
    expect(render(`${double}.box { width: $($d(2px)); }`)).toBe('.box {\n  width: 4px;\n}\n');
    expect(render(`${double}$q: @($n) > $($d($d($n)));\n.box { width: $q(2px); }`))
      .toBe('.box {\n  width: 8px;\n}\n');

    // Values that never materialize to a typed object reach the boundary as bytes.
    expect(render('.box { width: $(foo); }')).toBe('.box {\n  width: foo;\n}\n');
    expect(render('.box { color: $(red); }')).toBe('.box {\n  color: red;\n}\n');
    expect(render('.box { content: "x$(foo)y"; }')).toBe('.box {\n  content: "xfooy";\n}\n');

    // An AUTHORED group inside the boundary is a real paren group and stays.
    expect(render('.box { width: $((foo)); }')).toBe('.box {\n  width: (foo);\n}\n');

    // The boundary still opens the math context it exists to mark.
    expect(render('.box { width: $(4px / 2); }')).toBe('.box {\n  width: 2px;\n}\n');
  });

  /*
   * Before emitting a declaration, the serializer probes whether its value is a
   * detached ruleset by walking the binding chain. Each hop lands in the scope
   * that OWNS it — a call yields its `result:` in the activation frame holding
   * the params — so the walk has to keep resolving there. Restarting every hop
   * in the frame the walk began in loses the params, and a `result:` that calls
   * on through died with `Name not found` on its own argument.
   */
  it('keeps a chained call in its own frame while probing a declaration value', () => {
    const evaluator = { evaluator: buildEvaluator(makeLessRegistry()) };
    const render = (source: string) => serialize(parse(source), evaluator).css;
    const double = '$double: @($n) > $($n * 2);\n';

    // A block body calling an OUTER stylesheet function, passing its own param.
    expect(render(`${double}$q: @($v) > { result: $double($v); }\n.box { width: $q(2px); }`))
      .toBe('.box {\n  width: 4px;\n}\n');
    expect(render(`${double}$q: @($v) > { result: $double($double($v)); }\n.box { width: $q(2px); }`))
      .toBe('.box {\n  width: 8px;\n}\n');

    // The documented higher-order shape (06-functions.mdx), function by param.
    expect(render(`${double}$twice: @($fn, $v) > { result: $fn($fn($v)); }\n.box { value: $twice($double, 3); }`))
      .toBe('.box {\n  value: 12;\n}\n');

    /*
     * A Jess `{ ... }` value is collection data, not a detached ruleset. It can
     * be assigned, aliased, and serialized as a declaration value.
     */
    expect(render('$dr: #{ color: red; }\n.box { width: $dr; }'))
      .toBe('.box {\n  width: { color: red };\n}\n');
    expect(render('$dr: #{ color: red; }\n$a: $dr;\n.box { width: $a; }'))
      .toBe('.box {\n  width: { color: red };\n}\n');

    /*
     * The probe still does its job for the explicit anonymous-mixin spelling: a
     * ruleset on a property is rejected, direct or through an alias hop.
     */
    expect(() => render('$dr: @{ color: red; }\n.box { width: $dr; }'))
      .toThrow(/Rulesets cannot be evaluated on a property/);
    expect(() => render('$dr: @{ color: red; }\n$a: $dr;\n.box { width: $a; }'))
      .toThrow(/Rulesets cannot be evaluated on a property/);
  });

  /*
   * A block-valued assignment auto-terminates at its closing brace; the block
   * must be the WHOLE value, since a value preceding it would have no
   * unambiguous end. Less has the same rule for a detached ruleset.
   */
  it('auto-terminates a block-valued assignment and rejects a value before the block', () => {
    for (const source of [
      '$foo: #{ }', '$foo: @{}', '$foo: @() > { }',
      '$foo: #{ };', '$foo: @{};', '$foo: @() > { };'
    ]) {
      expect(() => parse(source), source).not.toThrow();
    }

    // Whatever follows the closing brace begins a NEW statement.
    expect(parse('$foo: #{} $bar: 1;')).toMatchObject({
      rules: [
        { type: 'VariableDeclaration', name: 'foo', value: { type: 'Collection' } },
        { type: 'VariableDeclaration', name: 'bar' }
      ]
    });

    /*
     * Nothing may precede the block — with OR without a `;`. Compose instead:
     * `$foo: #{}` then `$bar: $foo bar;`.
     */
    for (const source of ['$foo: bar { }', '$foo: bar @() > { }', '$foo: bar @() > { };', '$foo: bar { };']) {
      expect(() => parse(source), source).toThrow(SyntaxError);
    }

    /*
     * `;` SEPARATES declarations, so a non-block value that is last in its run
     * needs no terminator either — the block exception is about a `;` staying
     * optional when more declarations FOLLOW, not about non-blocks requiring one.
     */
    expect(() => parse('$foo: @() > some-val')).not.toThrow();
  });

  it('separates declarations with `;` rather than terminating them', () => {
    /*
     * `;` is a SEPARATOR (css-syntax-3 §5.4.7). A declaration that is last in
     * its run — before `}`, before EOF, or before something that is not another
     * declaration — needs no `;`. A variable assignment IS a declaration, so
     * every case below holds identically for `$c:` and for `color:`.
     */
    for (const source of [
      '.a { color: red }',
      '.a { color: red; background: blue }',
      '$c: red',
      '$c: red\n.a { color: $c; }',
      '$c: red\n@media screen { .a { color: $c; } }',
      '.a { $c: red }',
      '$c: red;\n$d: blue',

      /*
       * The block exception: a variable declaration whose SOLE value is a curly
       * block auto-terminates at `}`, so its `;` is optional. (A CSS property
       * declaration takes no block value, so the exception cannot arise there.)
       */
      '$m: #{ family: serif; }\n.a { color: red; }',
      '$mx: @() { color: red; }\n.a { $mx(); }',

      // A trailing separator is allowed and an empty declaration is skipped.
      '.a { color: red; }',
      '.a { color: red;; }',
      '.a { ; }',
      '.a { ; color: red }'
    ]) {
      expect(() => parse(source), source).not.toThrow();
    }

    /*
     * An unterminated declaration before a NESTED RULE stays invalid — `{`
     * makes the value's end ambiguous. This holds for `$c:` exactly as it does
     * for `color:`; it is the one shape a missing separator must not buy.
     */
    for (const source of ['a { color: red b { x: 1 } }', 'a { $c: red b { x: 1 } }']) {
      expect(() => parse(source), source).toThrow(SyntaxError);
    }

    // Two declarations still need the separator BETWEEN them.
    for (const source of ['.a { color: red background: blue }', '.a { $c: red $d: blue }']) {
      expect(() => parse(source), source).toThrow(SyntaxError);
    }

    /*
     * Making the separator optional must NOT buy the dropped permissive form:
     * a value may never precede the block, with OR without a `;`.
     */
    for (const source of ['$foo: bar { }', '$foo: bar { };', '$foo: bar @() > { }', '$foo: bar @() > { };']) {
      expect(() => parse(source), source).toThrow(SyntaxError);
    }
  });

  it('does not widen the closed direct declaration/value subset', () => {
    for (const source of [
      'color: red;',
      '$tone: $;',
      '$tone: 17px-1px;',
      '$\\66 oo: blue;',
      '$tone: rgb(1,);',
      '$tone: #12345;',
      '$tone: #123456789;',

      /*
       * `--` alone is reserved by css-variables-1 §2, so it is not a custom
       * property name in any dialect. Jess `${...}` is the only dynamic
       * custom-property-name form, as asserted in custom-property.test.ts.
       */
      '.card { --: blue; }'
    ]) {
      const result = run(jessGrammar.Stylesheet, source, { trivia: jessGrammar.whitespace });
      expect(result.ok && result.unconsumedFrom === null && isStylesheet(result.value), source).toBe(false);
    }
  });
});

describe('`$( … )` arithmetic', () => {
  /** The value inside the one `$( … )` of `.a { k: $( … ); }`. */
  const computed = (source: string) => {
    const ruleset = parse(source).rules[0];
    const declaration = ruleset?.type === 'Ruleset' ? ruleset.rules[0] : undefined;
    const value = declaration?.type === 'Declaration' ? declaration.value : undefined;
    const part = value !== undefined && !Array.isArray(value) && value.type === 'Interpolation' ? value.parts[0] : undefined;
    const inner = part !== undefined && 'ref' in part && part.ref.type === 'Expression' ? part.ref.value : undefined;
    if (inner === undefined || Array.isArray(inner)) {
      throw new TypeError('expected one value inside $( … )');
    }
    return inner;
  };
  const text = (source: string, node: object) => source.slice(sourceSpanOf(node)!.start, sourceSpanOf(node)!.end);

  it('spans each operation of a run, so a unit diagnostic points at it', () => {
    const source = '.a { k: $(1 + 2px + 3em); }';
    const outer = computed(source);
    if (outer.type !== 'Operation') {
      throw new TypeError('expected an operation inside $( … )');
    }
    expect(text(source, outer)).toBe('1 + 2px + 3em');
    expect(text(source, outer.left)).toBe('1 + 2px');
  });

  it('spans a comparison, so a unit diagnostic points at it', () => {
    const source = '.a { k: $(1em > 1px); }';
    expect(text(source, computed(source))).toBe('1em > 1px');
  });
});

/*
 * A keyword ends at the css-syntax-3 §4.3.11 ident-continue boundary, which
 * includes every non-ASCII ident character. `$applyé` is a name of its own, and
 * `@supportsé` is one unknown at-keyword rather than `@supports` with an `é`
 * prelude. @see https://drafts.csswg.org/css-syntax/#ident-token-diagram
 */
describe('keyword boundaries run to full ident-continue', () => {
  it('continues an at-keyword through a non-ASCII ident character', () => {
    for (const name of ['@supportsé', '@mediaé', '@containeré']) {
      expect(parse(`${name} { a { color: red; } }`), name).toMatchObject({
        rules: [{ type: 'UnknownAtRuleBlock', name, prelude: null }]
      });
    }
  });

  it('does not read $applyé or $extendé as the instruction keyword', () => {
    expect(() => parse('$apply .rounded;')).not.toThrow();
    expect(() => parse('$applyé .rounded;')).toThrow(JessParseError);
    expect(() => parse('.a { $extend .b; }')).not.toThrow();
    expect(() => parse('.a { $extendé .b; }')).toThrow(JessParseError);
  });
});

describe('@layer dotted sub-layer names', () => {
  it('reads a dotted name in a statement list as ONE Keyword, not a class selector', () => {
    expect(parse('@layer a, b.c;')).toMatchObject({
      rules: [{
        type: 'AtRuleStatement',
        name: '@layer',
        prelude: {
          type: 'List',
          sep: ',',
          value: [{ type: 'Keyword', value: 'a', raw: 'a' }, { type: 'Keyword', value: 'b.c', raw: 'b.c' }]
        }
      }]
    });
    expect(serialize(parse('@layer a, b.c;')).css).toBe('@layer a, b.c;\n');
  });

  it('reads a dotted block-header name as ONE Keyword', () => {
    expect(parse('@layer a.b { c { color: red } }')).toMatchObject({
      rules: [{
        type: 'AtRuleBlock',
        name: '@layer',
        prelude: { type: 'Keyword', value: 'a.b', raw: 'a.b' }
      }]
    });
    expect(serialize(parse('@layer a.b { c { color: red } }')).css)
      .toBe('@layer a.b {\n  c {\n    color: red;\n  }\n}\n');
  });
});

/*
 * An at-rule with a typed BLOCK production also has a statement spelling, and
 * CSS pairs the two inside ONE dispatch case
 * (`choice(g.RoutedAtRuleStatement, g.Keyframes)`). Jess instead rejected those
 * names inside `AtRuleHeader`'s dispatch, and a parseman dispatch branch failure
 * is COMMITTED — it aborts the whole statement list, so `AtRuleStatement` (the
 * last arm) was never reached and `@keyframes a;` / `@property --x;` failed the
 * document outright. The exclusion is now a declining `not()` on `AtRuleBlock`.
 */
describe('statement spelling of the typed at-rules', () => {
  it.each([
    ['@keyframes a;', '@keyframes'],
    ['@-webkit-keyframes a;', '@-webkit-keyframes'],
    ['@property --x;', '@property'],
    ['@scope (.a);', '@scope']
  ])('reads %s as the canonical AtRuleStatement fact', (source, name) => {
    expect(parse(source)).toMatchObject({
      rules: [{ type: 'AtRuleStatement', name }]
    });
  });

  it('still routes the BLOCK spelling of those names to its typed production', () => {
    expect(parse('@keyframes a { 0% { opacity: 0 } }')).toMatchObject({
      rules: [{ type: 'AtRuleBlock', name: '@keyframes', rules: [{ type: 'Ruleset' }] }]
    });
    expect(parse('@property --x { syntax: "*"; inherits: false; }')).toMatchObject({
      rules: [{ type: 'AtRuleBlock', name: '@property', prelude: { raw: '--x' } }]
    });
    expect(parse('@scope (.a) { b { color: red } }')).toMatchObject({
      rules: [{ type: 'AtRuleBlock', name: '@scope', prelude: { raw: '(.a)' } }]
    });
  });

  it('still keeps a malformed typed block out of the generic at-rule block', () => {
    expect(() => parse('@keyframes { }')).toThrow(JessParseError);
    expect(() => parse('@property { }')).toThrow(JessParseError);
  });

  it('keeps a typed block header that is NOT a generic statement prelude working', () => {
    /* `style(--x: 1)` is not a value the typed `AtRulePrelude` can hold. The
     * statement arm must therefore stay AFTER `AtRuleBlock`, or its committed
     * dispatch failure takes the whole container rule with it. */
    expect(parse('@container style(--x: 1) { a { color: red } }')).toMatchObject({
      rules: [{ type: 'AtRuleBlock', name: '@container' }]
    });
  });
});

/*
 * css-cascade-5 §3 admits a layer statement in the document prologue, BEFORE
 * `@import`. Jess had no spelling for that position, so `@layer base;` matched
 * as an ordinary body item, which ends the prologue and left the following
 * `@import` unparseable. This is the one entry of the nine that is valid CSS.
 */
describe('@layer statement in the document prologue', () => {
  it('admits a CSS @import after a layer statement', () => {
    expect(parse('@layer base;\n@import "a.css";')).toMatchObject({
      rules: [
        { type: 'AtRuleStatement', name: '@layer', prelude: { type: 'Keyword', value: 'base', raw: 'base' } },
        { type: 'AtRuleStatement', name: '@import' }
      ]
    });
    expect(serialize(parse('@layer base;\n@import "a.css";')).css)
      .toBe('@layer base;\n@import "a.css";\n');
  });

  it('keeps the prologue layer statement on the same typed prelude as the body one', () => {
    expect(parse('@layer a, b.c;\n@import "a.css";')).toMatchObject({
      rules: [
        {
          type: 'AtRuleStatement',
          name: '@layer',
          prelude: {
            type: 'List',
            sep: ',',
            value: [{ type: 'Keyword', value: 'a', raw: 'a' }, { type: 'Keyword', value: 'b.c', raw: 'b.c' }]
          }
        },
        { type: 'AtRuleStatement', name: '@import' }
      ]
    });
  });

  it('still refuses a CSS @import after an ordinary rule', () => {
    expect(() => parse('a { color: red }\n@import "a.css";')).toThrow(JessParseError);
  });

  it.each([
    '@-import "lib" layer(x);',
    '@-import "lib" supports(display: grid);',
    '@-import "lib" screen;',
    '@-compose "lib" layer(x);'
  ])('takes no import condition, which is written as a block instead: %s', (source) => {
    expect(() => parse(source)).toThrow(JessParseError);
  });
});

/*
 * CSS `if()` (css-values-5 §8.3, ledger P38) is the value-position conditional
 * SCSS builds for it (owner 2026-10-19: "parse to the equivalent structure that
 * would be intepreted the same way in .jess"): a CSS test is a `css` condition
 * the browser answers, written as authored; `$( … )` is a truth test decided at
 * compile time; `else` is the branch with no condition. `selector(…)` inside
 * `supports()` stays CSS's feature test, not a capture (ledger P49).
 */
describe('CSS if()', () => {
  const declarationValue = (document: Stylesheet): unknown => {
    const rule = document.rules[0];
    return rule !== undefined && 'rules' in rule ? (rule.rules[0] as { value?: unknown } | undefined)?.value : undefined;
  };

  it.each([
    'if(media(width >= 600px): 1px; else: 2px)',
    'if(supports(display: grid): grid; else: block)',
    'if(style(--theme: dark): white; else: black)',
    'if(supports(selector(.a ~ .b)): a; else: b)',
    'if(media(width < 600px): 1px; media(width < 900px): 2px; else: 3px)',
    'if(media(print) and supports(display: grid): a; else: b)'
  ])('builds an IfValue for %s', (value) => {
    expect(declarationValue(parse(`a { x: ${value}; }`))).toMatchObject({ type: 'IfValue', _asCall: null });
  });

  /* A test is css's structure, its values `.jess` values (owner 2026-10-20: "intuitively it can be $bp or ${bp}"). */
  it('reads a test as css reads it, with `.jess` values, and `$( … )` as a truth test', () => {
    expect(bare(declarationValue(parse('a { x: if(media(width >= $w) and $($a): 1px; else: 2px); }')))).toMatchObject({
      type: 'IfValue',
      branches: [
        {
          guard: {
            g: 'and',
            left: { g: 'css', value: { type: 'FunctionCall', name: 'media', args: [{ value: { type: 'Operation', operator: '>=', left: { type: 'Keyword', value: 'width', raw: 'width' }, right: { type: 'Lookup', name: 'w' } } }] }, parens: 0 },
            right: { g: 'truth', value: { type: 'Lookup', name: 'a' }, parens: 0 },
            parens: 0
          },
          value: { type: 'Dimension', raw: '1px' }
        },
        { guard: null, value: { type: 'Dimension', raw: '2px' } }
      ]
    });
  });

  it('keeps selector() inside supports() the CSS feature test', () => {
    expect(JSON.stringify(parse('a { x: if(supports(selector(.a ~ .b)): a; else: b); }'))).not.toContain('SelectorCapture');
  });

  it('reads `$name:` in a call as a named argument', () => {
    expect(declarationValue(parse('a { x: foo($a: 1px); }'))).toMatchObject({ type: 'FunctionCall', name: 'foo', args: [{ name: 'a' }] });
  });
});
