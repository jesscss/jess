import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Compiler } from '../src/index.js';

describe('Jess parser plugin render-through', () => {
  it('routes `.jess` through Context into the AST-v2 serializer', async () => {
    const compiler = new Compiler();
    const context = compiler.createContext('entry.jess');
    const parsed = await context.parseString('.entry { color: red; }', {
      filePath: 'entry.jess',
      extension: '.jess'
    });

    expect(parsed.node.type).toBe('Stylesheet');
    expect(context.document).toBe(parsed.node);
    await expect(compiler.renderString('.entry { color: red; }', {
      filePath: 'entry.jess',
      extension: '.jess'
    })).resolves.toContain('color: red');
  });

  it('renders bare-truth $if bodies and $apply through the public AST route', async () => {
    const css = await new Compiler().renderString(
      '.paint { color: red; } .entry { $if (true) { $apply .paint; } }',
      { filePath: 'entry.jess', extension: '.jess' }
    );

    expect(css).toBe('.paint {\n  color: red;\n}\n.entry {\n  color: red;\n}\n');
  });

  /*
   * Ruling J2 (ledger N15): a selected arm's declarations are inline
   * declarations at the `$if`. A condition that reads only scoped bindings
   * selects the same arm wherever it is read, so a scoped read before the `$if`
   * sees the arm, as the Less `if()` it converts from does.
   *
   * NOT RULED: a condition that reads a live binding (or a property accessor)
   * cannot be decided before execution reaches it, so today a scoped read
   * before such a `$if` does not see its arm. The second expectation pins that
   * current behaviour until the owner rules on it.
   */
  it('lets a scoped read before a $if see the arm its scoped condition selects', async () => {
    const render = (source: string) => new Compiler().renderString(source, { filePath: 'entry.jess', extension: '.jess' });
    await expect(render('$v: A;\n.x { a: $^v; }\n$if (true) { $v: B; }\n.y { a: $^v; }\n'))
      .resolves.toBe('.x {\n  a: B;\n}\n.y {\n  a: B;\n}\n');
    await expect(render('$on: 1;\n$v: A;\n.x { a: $^v; }\n$if ($on == 1) { $v: B; }\n.y { a: $^v; }\n'))
      .resolves.toBe('.x {\n  a: A;\n}\n.y {\n  a: B;\n}\n');
  });

  it('preserves repeated output from the core $apply operation', async () => {
    const css = await new Compiler().renderString(
      '.paint { color: red; } .entry { $apply .paint; $apply .paint; }',
      { filePath: 'entry.jess', extension: '.jess' }
    );

    expect(css).toBe('.paint {\n  color: red;\n}\n.entry {\n  color: red;\n  color: red;\n}\n');
  });

  /*
   * An applied body places the ruleset's own nested rules at the apply site, so an
   * extend reaches them there, written at the composed apply-site selector (never the
   * extended header of the ruleset's own copy).
   */
  it('extends the rules an $apply places where they land', async () => {
    const css = await new Compiler({ output: { collapseNesting: 'native' } }).renderString(
      '.u { .c { a: 1; } } .x { $apply .u; } .y { $extend .c; }',
      { filePath: 'entry.jess', extension: '.jess' }
    );

    expect(css).toBe('.u :is(.c, .y) {\n  a: 1;\n}\n.x :is(.c, .y) {\n  a: 1;\n}\n');
  });

  it('merges every matching plain ruleset without entering parameterized mixin dispatch', async () => {
    const css = await new Compiler().renderString(
      '.paint { color: red; } .paint { background: blue; } paint() { border: 1px solid; } .entry { $apply .paint; }',
      { filePath: 'entry.jess', extension: '.jess' }
    );

    expect(css).toBe(
      '.paint {\n  color: red;\n}\n.paint {\n  background: blue;\n}\n.entry {\n  color: red;\n  background: blue;\n}\n'
    );
  });

  it('defaults $apply to utility classes and gates broader targets through compile options', async () => {
    const source = 'button[data-x]:hover { color: red; } .entry { $apply button[data-x]:hover; }';
    await expect(new Compiler().renderString(source, {
      filePath: 'entry.jess',
      extension: '.jess'
    })).rejects.toThrow();

    await expect(new Compiler({ compile: { allowApplySelectors: ['compound'] } }).renderString(source, {
      filePath: 'entry.jess',
      extension: '.jess'
    })).resolves.toBe(
      'button[data-x]:hover {\n  color: red;\n}\n.entry {\n  color: red;\n}\n'
    );
  });

  it('routes class-only $extend policy through the Jess plugin', async () => {
    await expect(new Compiler({ compile: { allowExtendSelectors: ['class'] } }).renderString(
      '#target { color: red; } .source { $extend #target; }',
      { filePath: 'entry.jess', extension: '.jess' }
    )).rejects.toThrow();

    await expect(new Compiler({ compile: { allowExtendSelectors: ['basic'] } }).renderString(
      '#target { color: red; } .source { $extend #target; }',
      { filePath: 'entry.jess', extension: '.jess' }
    )).resolves.toContain('color: red');
  });

  it('renders documented $for bindings and exclusive ranges through the Jess plugin', async () => {
    const css = await new Compiler().renderString(
      '$items: red, blue; $for ($item, $key, $counter of $items) { .item-${key}-${counter} { color: $item; } } $for ($i of 1 to <3) { .range-${i} { order: $i; } }',
      { filePath: 'entry.jess', extension: '.jess' }
    );

    expect(css).toBe(
      '.item-1-1 {\n  color: red;\n}\n.item-2-2 {\n  color: blue;\n}\n.range-1 {\n  order: 1;\n}\n.range-2 {\n  order: 2;\n}\n'
    );
  });

  it('renders documented collection member and list-index references through the Jess plugin', async () => {
    const css = await new Compiler().renderString(
      '$theme: #{ colors: #{ primary: #06c; }; }; $sizes: 10px, 20px, 30px; .entry { color: $theme.colors.primary; first: $sizes[0]; padding: $sizes[-1]; }',
      { filePath: 'entry.jess', extension: '.jess' }
    );

    expect(css).toBe('.entry {\n  color: #06c;\n  first: 10px;\n  padding: 30px;\n}\n');
  });

  /*
   * A stylesheet-defined function is a value-position lambda bound to a `$name`.
   * Argument binding is the SAME path a named mixin call uses (positional, named,
   * defaults, arity), and the yielded value is the FINAL `result:` assignment.
   */
  it('renders stylesheet-defined functions through the public Jess route', async () => {
    const render = async (source: string): Promise<string> =>
      new Compiler().renderString(source, { filePath: 'entry.jess', extension: '.jess' });

    // The documented shape, verbatim.
    expect(await render('$foo: @($arg1, $arg2) > {\n  result: bar;\n}\n\n.box {\n  output: $foo(1, 2);\n}'))
      .toBe('.box {\n  output: bar;\n}\n');

    // Positional binding, then the same call by NAME, then a param default.
    expect(await render('$add: @($a, $b) > { result: $($a + $b); } .box { w: $add(1px, 2px); }'))
      .toBe('.box {\n  w: 3px;\n}\n');
    expect(await render('$add: @($a, $b) > { result: $($a + $b); } .box { w: $add($b: 2px, $a: 1px); }'))
      .toBe('.box {\n  w: 3px;\n}\n');
    expect(await render('$add: @($a, $b: 10px) > { result: $($a + $b); } .box { w: $add(1px); }'))
      .toBe('.box {\n  w: 11px;\n}\n');

    // The single-expression body.
    expect(await render('$f: @() > $(1 + 2); .box { v: $f(); }')).toBe('.box {\n  v: 3;\n}\n');

    // No early return: the LAST `result:` assignment wins.
    expect(await render('$f: @() > {\n  $if(true) {\n    result: one;\n  }\n  result: two;\n}\n.box { v: $f(); }'))
      .toBe('.box {\n  v: two;\n}\n');
  });

  /*
   * A function is an ordinary value, so it can be passed to another function and
   * called there — the arg binds BY REFERENCE rather than byte-flattening.
   */
  it('passes a function as a value and calls it', async () => {
    const render = async (source: string): Promise<string> =>
      new Compiler().renderString(source, { filePath: 'entry.jess', extension: '.jess' });

    expect(await render('$twice: @($fn, $v) > { result: $fn($fn($v)); }\n$inc: @($n) > { result: $($n + 1); }\n.box { v: $twice($inc, 1); }'))
      .toBe('.box {\n  v: 3;\n}\n');

    // A bare `$name` is just a variable that happens to hold a function.
    expect(await render('$inc: @($n) > { result: $($n + 1); }\n$alias: $inc;\n.box { v: $alias(1); }'))
      .toBe('.box {\n  v: 2;\n}\n');
  });

  it('reports an arity mismatch on a function call rather than emitting the raw call', async () => {
    await expect(new Compiler().renderString(
      '$f: @($a, $b) > { result: 1; } .box { v: $f(1); }',
      { filePath: 'entry.jess', extension: '.jess' }
    )).rejects.toThrow(/arity/i);
  });

  describe('parent selector', () => {
    const nested = async (source: string): Promise<string> =>
      new Compiler().renderString(source, { filePath: 'entry.jess', extension: '.jess' });
    const flat = async (source: string): Promise<string> =>
      new Compiler({ output: { collapseNesting: true } })
        .renderString(source, { filePath: 'entry.jess', extension: '.jess' });

    it('resolves selector-reference `&` exactly as the CSS Nesting spec does', async () => {
      expect(await flat('.a { & { color: red; } }')).toBe('.a {\n  color: red;\n}\n');
      expect(await flat('.a { &:hover { color: red; } }')).toBe('.a:hover {\n  color: red;\n}\n');
      expect(await flat('.a { &.mod { color: red; } }')).toBe('.a.mod {\n  color: red;\n}\n');
      expect(await flat('.a { & + & { color: red; } }')).toBe('.a + .a {\n  color: red;\n}\n');
      expect(await flat('.a { & > .b { color: red; } }')).toBe('.a > .b {\n  color: red;\n}\n');
      expect(await flat('.a { .b & { color: red; } }')).toBe('.b .a {\n  color: red;\n}\n');
      expect(await flat('.a { [foo]& { color: red; } }')).toBe('[foo].a {\n  color: red;\n}\n');
      expect(await flat('.a { :not(&) { color: red; } }')).toBe(':not(.a) {\n  color: red;\n}\n');

      // An omitted `&` is the descendant relation, same as an authored `& .b`.
      expect(await flat('.a { .b { color: red; } }')).toBe('.a .b {\n  color: red;\n}\n');
    });

    it('wraps a comma-list parent in `:is()` wherever `&` is a selector reference', async () => {
      /*
       * `:is()` takes the max specificity of its arguments, which is why the
       * whole parent list is wrapped ONCE rather than distributed per branch.
       */
      expect(await flat('.a, #b { & .c { color: red; } }')).toBe(':is(.a, #b) .c {\n  color: red;\n}\n');
      expect(await flat('.a, #b { & + & { color: red; } }')).toBe(':is(.a, #b) + :is(.a, #b) {\n  color: red;\n}\n');
      expect(await flat('.a, #b { &.c { color: red; } }')).toBe(':is(.a, #b).c {\n  color: red;\n}\n');
      expect(await flat('.a, #b { .c & { color: red; } }')).toBe('.c :is(.a, #b) {\n  color: red;\n}\n');

      /*
       * A `:not(…)` argument recurses instead: the parent list goes in BARE, so
       * the result is not the De-Morgan-wrong `:not(.a), :not(#b)`.
       */
      expect(await flat('.a, #b { :not(&) { color: red; } }')).toBe(':not(.a, #b) {\n  color: red;\n}\n');

      // A whole-branch `&` weighs as its most specific parent, so only parents of one specificity stay a list.
      expect(await flat('.a, #b { & { color: red; } }')).toBe(':is(.a, #b) {\n  color: red;\n}\n');
      expect(await flat('.a, .b { & { color: red; } }')).toBe('.a,\n.b {\n  color: red;\n}\n');
      expect(await flat('.a, #b { &, &:hover { color: red; } }')).toBe(':is(.a, #b),\n:is(.a, #b):hover {\n  color: red;\n}\n');
      expect(await flat('a:hover, .b[c="#d"], :is(i.e, u), :where(#f).g:not(p) { & { color: red; } }')).toBe(':is(a:hover, .b[c="#d"], :is(i.e, u), :where(#f).g:not(p)) {\n  color: red;\n}\n');
      expect(await flat('a:hover, i[c="#d"], :is(u.e, u), :where(#f).g:not(p) { & { color: red; } }')).toBe('a:hover,\ni[c="#d"],\n:is(u.e, u),\n:where(#f).g:not(p) {\n  color: red;\n}\n');
    });

    it('concatenates the parent NAME for a glued identifier suffix and its `&("X")` spelling', async () => {
      expect(await flat('.block { &__el { color: red; } }')).toBe('.block__el {\n  color: red;\n}\n');
      expect(await flat('.block { &--mod { color: red; } }')).toBe('.block--mod {\n  color: red;\n}\n');
      expect(await flat('.button { &-primary { color: red; } }')).toBe('.button-primary {\n  color: red;\n}\n');

      /*
       * `&("X")` is the quoted spelling of the same append: `&("-1")` renders what
       * Less's `&-1` renders, which `.jess` rejects because `-1` is no identifier.
       */
      expect(await flat('.button { &("-1") { color: red; } }')).toBe('.button-1 {\n  color: red;\n}\n');
      expect(await flat('.button { &("1") { color: red; } }')).toBe('.button1 {\n  color: red;\n}\n');

      expect(await flat('.button { &(\'-primary\') { color: red; } }')).toBe('.button-primary {\n  color: red;\n}\n');

      // A name concatenation DISTRIBUTES per parent — it never wraps in `:is()`.
      expect(await flat('.a, .b { &("-1") { color: red; } }')).toBe('.a-1,\n.b-1 {\n  color: red;\n}\n');
      expect(await flat('.a, .b { &__el { color: red; } }')).toBe('.a__el,\n.b__el {\n  color: red;\n}\n');

      // A glued `${…}` template is one atom, so it distributes too.
      expect(await flat('$t: primary; .a, .b { &-${t} { color: red; } }'))
        .toBe('.a-primary,\n.b-primary {\n  color: red;\n}\n');
    });

    it('rejects a `&` suffix that is not an identifier, and an unquoted or empty `&(…)`', async () => {
      for (const source of ['.a { &-1 { color: red; } }', '.a { &1 { color: red; } }', '.a { &() { color: red; } }', '.a { &(\'\') { color: red; } }', '.a { &(-1) { color: red; } }']) {
        await expect(new Compiler().renderString(source, { filePath: 'entry.jess', extension: '.jess' }))
          .rejects.toThrow(/This rule's prelude is not a selector/);
      }
    });

    it('preserves a parent-reference `&` verbatim in the default nested output until a boundary collapses', async () => {
      /*
       * `.jess` output is nested by DEFAULT. A `&` that references its parent only
       * resolves where a boundary is collapsed, so the authored form survives to the
       * emitted CSS.
       */
      expect(await nested('.a { &:hover { color: red; } }'))
        .toBe('.a {\n  &:hover {\n    color: red;\n  }\n}\n');
      expect(await nested('.a, #b { & + & { color: red; } }'))
        .toBe('.a,\n#b {\n  & + & {\n    color: red;\n  }\n}\n');
      expect(await nested('.a { :not(&) { color: red; } }'))
        .toBe('.a {\n  :not(&) {\n    color: red;\n  }\n}\n');

      /*
       * A `&` that builds a name is not CSS nesting, which would read `&__el` as `&` then
       * the type selector `__el`: the rule is written flattened, the name built (ledger
       * J13). The `&("X")` spelling normalizes to the fused form it is sugar for.
       */
      expect(await nested('.block { &__el { color: red; } }'))
        .toBe('.block__el {\n  color: red;\n}\n');
      expect(await nested('.button { &("-1") { color: red; } }'))
        .toBe('.button-1 {\n  color: red;\n}\n');

      // A `${…}` template glued after the `&` builds a name too.
      expect(await nested('$t: primary; .a { &-${t} { color: red; } }'))
        .toBe('.a-primary {\n  color: red;\n}\n');
    });

    it('hoists `&` per collapsed boundary rather than per document', async () => {
      /*
       * Two nesting levels with only the inner boundary collapsible: the outer
       * `&` stays authored while the inner one resolves against its own parent.
       */
      expect(await nested('.a { .b { &:hover { color: red; } } }'))
        .toBe('.a {\n  .b {\n    &:hover {\n      color: red;\n    }\n  }\n}\n');
      expect(await flat('.a { .b { &:hover { color: red; } } }'))
        .toBe('.a .b:hover {\n  color: red;\n}\n');
      expect(await flat('.a { &-x { &-y { color: red; } } }'))
        .toBe('.a-x-y {\n  color: red;\n}\n');
    });

    it('accepts `&` as a $extend target while keeping $apply class-only by default', async () => {
      /*
       * Resolving a parent reference in a lookup target is an EVAL gap both
       * routes share: like Less's `:extend(&)`, the target matches nothing today.
       * `$apply` is narrower: it is utility-class composition, not a general
       * selector-target lookup.
       */
      expect(await flat('.a { color: red; } .b { .c { $extend &; } }'))
        .toBe('.a {\n  color: red;\n}\n');
      await expect(flat('.a-1 { color: red; } .a { .b { $apply &("-1"); } }'))
        .rejects.toThrow();
    });
  });

  /**
   * `.jess` arithmetic and the DELIBERATE absence of a global builtin namespace
   * are two halves of one ruling (DESIGN-DECISIONS P17), and they are pinned
   * together on purpose: the obvious way to make the first pass is to register
   * a Less/Sass registry, which would silently break the second.
   */
  describe('value evaluation', () => {
    const render = async (source: string): Promise<string> =>
      String(await new Compiler().renderString(source, {
        filePath: 'entry.jess',
        extension: '.jess',
        functionMode: 'error'
      }));

    it('evaluates arithmetic in the `$( … )` expression form', async () => {
      // P13(d): `$( … )` is the ONLY arithmetic spelling in `.jess`.
      await expect(render('a { b: $(1 + 2); }')).resolves.toContain('b: 3;');
      await expect(render('$x: $(2 * 3px);\na { b: $x; }')).resolves.toContain('b: 6px;');
      await expect(render('$x: $(10px / 2);\na { b: $x; }')).resolves.toContain('b: 5px;');
      await expect(render('$a: 2;\n$b: 3;\nd { e: $($a + $b); }')).resolves.toContain('e: 5;');
    });

    it('rejects an infix operator outside an expression, and leaves CSS alone', async () => {
      // Owner: `1 + 2` outside an expression "shouldn't even parse".
      await expect(render('a { b: 1 + 2; }')).rejects.toThrow();
      await expect(render('a { b: 1 * 2; }')).rejects.toThrow();

      // …while plain CSS that merely LOOKS operator-ish keeps working.
      await expect(render('a { b: 1 2; }')).resolves.toContain('b: 1 2;');
      await expect(render('a { grid-area: 1 / 3; }')).resolves.toContain('grid-area: 1 / 3;');
      await expect(render('a:nth-child(2n+1) { b: c; }')).resolves.toContain('2n+1');
      await expect(render('a { transform: translate(+5px); }')).resolves.toContain('translate(+5px)');
    });

    it('serves NO ambient global builtin namespace', async () => {
      /*
       * Not a gap. `.jess` functions arrive via `@-use`/`@-compose` or as a
       * stylesheet-defined lambda; an unimported name is an unknown CSS
       * function and is emitted verbatim, exactly as `unknownfn(1)` would be.
       * A Less/Sass registry wired in here would turn these into values.
       */
      await expect(render('a { b: ceil(1.4); }')).resolves.toContain('b: ceil(1.4);');
      await expect(render('a { b: percentage(0.5); }')).resolves.toContain('b: percentage(0.5);');
      await expect(render('a { b: unit(10px); }')).resolves.toContain('b: unit(10px);');
    });
  });

  it('loads a `.jess` entry file through Context plugin resolution', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-plugin-jess-'));
    const entry = path.join(directory, 'entry.jess');
    fs.writeFileSync(entry, '.entry { color: red; }');

    await expect(new Compiler().render(entry)).resolves.toContain('color: red');
  });

  it('reports unresolved Jess interpolation through the public structured diagnostic route', async () => {
    const filePath = '/proj/missing-path.jess';
    const source = '@import url(${path}); $path: "images/icon.svg";';
    const result = await new Compiler().renderToResult(
      { source, filePath, extension: '.jess' },
      { suppressWarnings: true }
    );

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({
      code: 'resolve/name-not-found',
      phase: 'resolve',
      filePath,
      line: 1,
      column: 13
    });
    expect(result.errors[0]?.lines?.[1]).toContain('${path}');
  });
});
