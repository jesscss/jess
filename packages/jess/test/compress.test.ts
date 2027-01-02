/**
 * `output.compress` — minified output in the AST-v2 serializer.
 *
 * Every fold is driven by the value's CLASSIFICATION (its AST node type / typed
 * value), never by re-scanning serialized bytes. The two halves of the gate:
 *   - PRESERVED: a bare keyword (`white`) is never folded in ANY property; custom
 *     property values, strings, and urls stay verbatim.
 *   - FOLDED: a value classified as a color/dimension shortens; structure minifies.
 *
 * See docs/less/advanced/compressed-output.md for the settled spec.
 */
import { describe, expect, it } from 'vitest';
import { defineFunction, dimension } from '@jesscss/core';
import lessPlugin from '@jesscss/plugin-less';
import { lessCompatPlugin } from '@jesscss/plugin-less-compat';
import { Compiler } from '../src/index.js';

/** Render `src` with `output.compress: true` and return the CSS string. */
async function min(src: string, extension = '.less'): Promise<string> {
  const c = new Compiler({ output: { compress: true } });
  return String(await c.renderString(src, { extension, suppressWarnings: true }));
}

/** Render `src` pretty (compress off). */
async function pretty(src: string, extension = '.less'): Promise<string> {
  const c = new Compiler({ output: { compress: false } });
  return String(await c.renderString(src, { extension, suppressWarnings: true }));
}

describe('output.compress — preserved (must NOT fold)', () => {
  it('leaves a bare `white` keyword verbatim in every property (no property-grammar guessing)', async () => {
    expect(await min('a { animation-name: white }')).toBe('a{animation-name:white}');
    expect(await min('a { font-family: white }')).toBe('a{font-family:white}');
    expect(await min('a { will-change: white }')).toBe('a{will-change:white}');
    expect(await min('a { counter-reset: white 0 }')).toBe('a{counter-reset:white 0}');
  });

  it('keeps `white` verbatim across a @keyframes name and an animation-name', async () => {
    const out = await min('@keyframes white { from { color: red } } a { animation-name: white }');
    expect(out).toContain('@keyframes white{');
    expect(out).toContain('animation-name:white');

    // the ONLY folded `white`-adjacent token is the hex red inside the keyframe
    expect(out).toContain('color:red');
  });

  it('leaves a custom property value region EXACTLY as pretty (compress changes nothing from `:` onward)', async () => {
    /*
     * A custom property's value is an opaque token stream where whitespace can BE
     * the value: the `: ` separator, the value bytes, and the trailing `;` are all
     * emitted verbatim — only the outer indent/newline compress. The `;` is kept
     * even when the declaration is LAST in its block (dropping it would let the
     * value absorb trailing whitespace/`}`).
     */
    expect(await min('a { --foo: ; }')).toBe('a{--foo: ;}');
    expect(await min('a { --foo:; }')).toBe('a{--foo: ;}'); // pretty normalizes to `: `
    expect(await min('a { --gap: 0.5; }')).toBe('a{--gap: 0.5;}'); // `: ` kept, NOT `.5`
    expect(await min('a { --x: 1px  2px; }')).toBe('a{--x: 1px  2px;}'); // internal ws kept
    expect(await min('a { --token: white; }')).toBe('a{--token: white;}'); // keyword verbatim
  });

  it('keeps a custom property `;` when last in block; regular declarations still drop theirs', async () => {
    // last leaf is the custom property → its `;` is kept
    expect(await min('a { color: red; --foo: bar; }')).toBe('a{color:red;--foo: bar;}');

    // last leaf is a regular declaration → its `;` drops, the earlier custom keeps its own
    expect(await min('a { --foo: bar; color: red; }')).toBe('a{--foo: bar;color:red}');
  });

  it('leaves strings and urls untouched', async () => {
    expect(await min('a { content: "white" }')).toBe('a{content:"white"}');
    expect(await min('a { content: "#ffffff" }')).toBe('a{content:"#ffffff"}');
    expect(await min('a { content: "0.5" }')).toBe('a{content:"0.5"}');
    expect(await min('a { background: url(white.png) }')).toBe('a{background:url(white.png)}');
  });
});

describe('output.compress — value folds (must fold)', () => {
  it('folds a hex color to its shortest still-valid form', async () => {
    expect(await min('a { color: #ffffff }')).toBe('a{color:#fff}');
    expect(await min('a { color: #ff0000 }')).toBe('a{color:red}'); // red (3) < #f00 (4)
    expect(await min('a { color: #ffffffff }')).toBe('a{color:#ffff}');
  });

  it('folds a COMPUTED color by its result type', async () => {
    expect(await min('a { color: mix(#fff, #fff, 50%) }')).toBe('a{color:#fff}');
  });

  it('trims dimension zeros, keeping the unit', async () => {
    expect(await min('a { opacity: 0.5 }')).toBe('a{opacity:.5}');
    expect(await min('a { margin: 0.5px }')).toBe('a{margin:.5px}');
    expect(await min('a { margin: 0px }')).toBe('a{margin:0px}'); // unit kept, no drop
    expect(await min('a { margin: -0.5px }')).toBe('a{margin:-.5px}');
    expect(await min('a { width: 1.50px }')).toBe('a{width:1.5px}');
  });

  it('tightens a comma-separated value list', async () => {
    expect(await min('a { transition: color 1px, background 2px }'))
      .toBe('a{transition:color 1px,background 2px}');
  });

  it('tightens a slash between values, but not division, and the lists in a selector', async () => {
    expect(await min('@f: 12px/1.5; a { font: @f A; grid-area: 1 / 2 / 3 }')).toBe('a{font:12px/1.5 A;grid-area:1/2/3}');
    expect(await min('a { width: calc(1px / var(--n)); color: rgb(0 0 0 / 50%) }')).toBe('a{width:calc(1px / var(--n));color:rgb(0 0 0 / 50%)}');
    expect(await min('.a:not(.b, .c), [d="p, q"] { top: 1px }')).toBe('.a:not(.b,.c),[d="p, q"]{top:1px}');
  });

  it('tightens function-arg commas (list dividers) and folds args by classification', async () => {
    /*
     * The list-divider (comma) space is minified. A CSS-shaped call whose bytes are
     * PRESERVED (hsl/… in a .less doc) keeps its arg SEPARATORS verbatim,
     * but each arg is still folded by its NODE CLASSIFICATION — a `Dimension` arg
     * trims its leading zero (`0.1`→`.1`) off the node type, never by re-scanning the
     * joined string. Position does not change a token's shape.
     */
    expect(await min('a { color: rgba(255, 238, 170, 0.1) }'))
      .toBe('a{color:#ffeeaa1a}');

    // a generic (evaluated) call folds via typed nodes AND tightens commas
    expect(await min('a { transform: translate(1px, 2px) }'))
      .toBe('a{transform:translate(1px,2px)}');

    /*
     * modern space-separated color syntax: the spaces/`/` ARE the separators (kept),
     * but the alpha `Dimension` still folds its leading zero
     */
    expect(await min('a { color: rgb(15 23 42 / 0.5) }'))
      .toBe('a{color:rgb(15 23 42 / .5)}');
  });

  it('emits `!important` with no leading space', async () => {
    expect(await min('a { color: red !important }')).toBe('a{color:red!important}');
  });

  it('folds every dimension in a multi-part value, whatever its position', async () => {
    expect(await min('a { margin: 0.50px 10.00% }')).toBe('a{margin:.5px 10%}');
    expect(await min('a { transition: opacity 0.30s, color 1.0s }')).toBe('a{transition:opacity .3s,color 1s}');
    expect(await min('@m: 0.50px 1.0px; a { margin: @m }')).toBe('a{margin:.5px 1px}');
    expect(await min('a { transform: translate(0.5px, 1.0px) }')).toBe('a{transform:translate(.5px,1px)}');
  });

  it('writes an authored line break or comment between value parts as one space', async () => {
    expect(await min('a { margin: 1px\n    2px }')).toBe('a{margin:1px 2px}');
    expect(await min('a { margin: 1px /* gap */ 2px }')).toBe('a{margin:1px 2px}');
    expect(await min('a { transform: translate(\n    1px,\n    2px\n  ) }')).toBe('a{transform:translate(1px,2px)}');
    expect(await min('a { color: rgba(\n    0,\n    0,\n    0,\n    0.5\n  ) }')).toBe('a{color:#00000080}');
  });

  it('writes rgb() and rgba() as the hex or name when that is shorter and the same color', async () => {
    expect(await min('a { color: rgba(0, 0, 0, 0.65); background: rgb(255, 0, 0); border: 1px solid rgba(0, 0, 0, 0) }'))
      .toBe('a{color:#000000a6;background:red;border:1px solid #0000}');
    expect(await min('a { color: fade(#ff0000, 50%) }')).toBe('a{color:#ff000080}');
    expect(await min('a { background: linear-gradient(rgba(1, 2, 3, 0.5), white) }')).toBe('a{background:linear-gradient(#01020380,white)}');
    for (const kept of ['rgba(1,2,3,.125)', 'rgba(300,0,0,1)', 'rgb(1.5,0,0)', 'rgb(10%,20%,30%)', 'rgba(var(--x),.5)', 'hsl(0,100%,50%)', 'rgb(from red r g b)']) {
      expect(await min(`a { color: ${kept} }`)).toBe(`a{color:${kept}}`);
    }
  });

  it('reads each alpha of two decimals back from its hex byte', () => {
    for (let hundredths = 0; hundredths <= 100; hundredths += 1) {
      expect(Math.round(Math.round(hundredths / 100 * 255) / 255 * 100)).toBe(hundredths);
    }
  });

  it('drops the quotes a url() or an attribute value does not need', async () => {
    expect(await min('a { background: url("a.png"), url(\'b.png\') }')).toBe('a{background:url(a.png),url(b.png)}');
    expect(await min('@u: "a.png"; a { background: url(@u) }')).toBe('a{background:url(a.png)}');
    for (const kept of ['url("a b.png")', 'url("a(1).png")', 'url("")', 'url("a\\62 .png")', 'url("a\'b.png")']) {
      expect(await min(`a { background: ${kept} }`)).toBe(`a{background:${kept}}`);
    }
    expect(await min('[type="text"] > [a^=\'d-\' i] { b: 1 }')).toBe('[type=text]>[a^=d- i]{b:1}');
    for (const kept of ['[a="1b"]', '[a=""]', '[a="--b"]', '[a="b c"]', '[a="b"i]', '[a="[b=\'c\']"]', ':is([a="é"])']) {
      expect(await min(`${kept} { b: 1 }`)).toBe(`${kept}{b:1}`);
    }
  });

  it('writes a computed hsl() color compactly, in the same form', async () => {
    expect(await min('a { color: spin(hsla(10, 50%, 50%, 0.5), 10) }')).toBe('a{color:hsla(20,50%,50%,.5)}');
  });

  it('folds a list handed whole to an unknown function, item by item', async () => {
    expect(await min('@l: 0.50px, 1.0px; a { b: foo(@l) }')).toBe('a{b:foo(.5px,1px)}');
  });

  it('folds a value the same whether it reaches the declaration directly or through a mixin', async () => {
    const direct = await min('a { b: rgba(255, 0, 0, 0.5) }');
    expect(direct).toBe('a{b:#ff000080}');
    expect(await min('.m(@a) { b: @a } a { .m(rgba(255, 0, 0, 0.5)) }')).toBe(direct);
    expect(await min('@c: rgba(255, 0, 0, 0.5); .m(@a) { b: @a } a { .m(@c) }')).toBe(direct);
    expect(await min('.m(@a: rgba(255, 0, 0, 0.5)) { b: @a } a { .m() }')).toBe(direct);
    expect(await min('.m(@a) { b: @a } a { .m(fade(#ff0000, 50%)) }')).toBe(direct);
    expect(await min('.m(@a) { b: @a } a { .m(unit(0.5, px)) }')).toBe('a{b:.5px}');
    expect(await min('@d: 0.50px; .m(@a) { b: @a } a { .m(@d) }')).toBe('a{b:.5px}');
    expect(await min('@l: white 0.50px; .m(@a, @b) { b: @a @b } a { .m(@l...) }')).toBe('a{b:white .5px}');
    expect(await min('@l: 0.50px / 2px; .m(@a, @b, @c) { b: @a @b @c } a { .m(@l...) }')).toBe('a{b:.5px / 2px}');
    expect(await min('@w: white; .a(@x) { .b(@x 1px) } .b(@y) { b: @y } a { .a(@w) }')).toBe('a{b:white 1px}');
    expect(await min('@d: #ffffff 0.50px; .a(@x) { .b(@x 1px) } .b(@y) { b: @y } a { .a(@d) }')).toBe('a{b:#fff .5px 1px}');
  });

  /* A list an argument carries is iterated by its items, each folded. */
  it('folds the items each() takes from a mixin argument', async () => {
    expect(await min('@v: 0.50px 1px; .m(@a) { each(@a, { w+_: @value; }); } a { .m(@v); }')).toBe('a{w:.5px 1px}');
    expect(await min(
      '@t: background-color 0.15s ease-in-out, border-color 0.15s ease-in-out;'
      + ' .tr(@transition...) { each(@transition, #(@v) { transition+: @v; }); }'
      + ' a { .tr(transform 0.15s ease-in-out, @t); }'
    )).toBe('a{transition:transform .15s ease-in-out, background-color .15s ease-in-out,border-color .15s ease-in-out}');
  });

  /*
   * each() takes a mixin argument apart by the value's items, in both output
   * modes, exactly as it takes the same value passed directly: the escaped
   * `a,b` is one item, never re-split at its comma.
   */
  it('iterates the items of a mixin argument as the same value passed directly, in both modes', async () => {
    const viaMixin = '@l: ~"a,b" #FFFFFF; .e(@v) { each(@v, { w+: @value; }); } a { .e(@l); }';
    const direct = '@l: ~"a,b" #FFFFFF; a { each(@l, { w+: @value; }); }';
    expect(await min(viaMixin)).toBe('a{w:a,b, #fff}');
    expect(await min(viaMixin)).toBe(await min(direct));
    expect(await pretty(viaMixin)).toBe('a {\n  w: a,b, #FFFFFF;\n}\n');
    expect(await pretty(viaMixin)).toBe(await pretty(direct));
    expect(await min('@l: ~"a,b" 0.50px; .e(@v) { each(@v, { w+: @value; }); } a { .e(@l); }')).toBe('a{w:a,b, .5px}');
  });

  /*
   * An argument is evaluated once whatever the output setting: a function in it
   * runs once, so its splice and its declaration agree.
   */
  it('evaluates a mixin argument once', async () => {
    const render = async (source: string, compress: boolean): Promise<string> => {
      let calls = 0;
      const tick = defineFunction('tick', { params: [], body: () => dimension(++calls, 'px') });
      const css = await new Compiler({
        output: { compress, collapseNesting: true },
        compile: { plugins: [lessPlugin(), lessCompatPlugin({ functions: [tick] })] }
      }).renderString(source, { extension: '.less', suppressWarnings: true });
      return `${css.replace(/\s+/g, '').replace(/;}/g, '}')} calls=${calls}`;
    };
    for (const source of [
      '.m(@a) { .s-@{a} { x: @a } } .m((tick() + 0));',
      '.m(@a: (tick() + 0)) { .s-@{a} { x: @a } } .m();',
      '.m(@a...) { .s-@{a} { x: @a } } .m((tick() + 0), 2px);',
      '.n(@b) { .t-@{b} { y: @b } } .m(@a) { .n(@a); } .m((tick() + 0));'
    ]) {
      const once = await render(source, true);
      expect(once, source).toMatch(/calls=1$/u);
      expect(once, source).toBe(await render(source, false));
    }

    /* A variable a mixin leaks is a variable: evaluated per read (R1), in both output modes, and never when unread. */
    for (const [source, calls] of [
      ['.m() { @r: (tick() + 0) 1; } a { .m(); x: @r; y: "@{r}"; }', 2],
      ['.m() { @r: (tick() + 0) 1; } a { .m(); }', 0]
    ] as const) {
      const compressed = await render(source, true);
      expect(compressed, source).toMatch(new RegExp(`calls=${calls}$`, 'u'));
      expect(compressed, source).toBe(await render(source, false));
    }
  });

  /* A guard pattern compares the argument as written, as it does uncompressed. */
  it('reads a url() as it is written until it is printed', async () => {
    const guards = '.m(@u) when (@u = url(a.png)) { is: bare } .m(@u) when (default()) { is: other } .a { .m(url("a.png")); b: if((url("a.png") = url(a.png)), 1, 2) }';
    expect(await min(guards)).toBe('.a{is:other;b:2}');
    expect(await min('.a::after { content: %("%d", url(\'a.png\')); b: url(\'a.png\') }')).toBe('.a::after{content:"url(\'a.png\')";b:url(a.png)}');
    expect(await min('@if url("a.png") == url(a.png) { .a { f: 1 } } @else { .a { f: 2 } }', '.scss')).toBe('.a{f:2}');
  });

  it.each(['.less', '.css', '.scss'])('keeps a string that has an escaped quote in an attribute selector (%s)', async (extension) => {
    for (const selector of ['[title="\\"hi\\"now"]', '[a="\\"b\'c\'] \\""]', '[a=\'\\\'b\'] .c']) {
      expect(await min(`${selector} { b: 1 }`, extension)).toBe(`${selector}{b:1}`);
    }
    expect(await min('.a\\" > .b { b: 1 }', extension)).toBe('.a\\">.b{b:1}');
  });

  it('selects the same mixin as uncompressed output does', async () => {
    const source = '.m(#ffffff) { b: hit } .m(@a) when (default()) { b: miss } @c: #fff; a { .m(@c) }';
    expect(await min(source)).toBe('a{b:miss}');
    expect(await pretty(source)).toBe('a {\n  b: miss;\n}\n');
  });
});

describe('output.compress — interpolated text is never rewritten', () => {
  /*
   * Spliced bytes become part of a larger token, so folding them would change
   * which element a selector matches or what a string says.
   */
  it('keeps an interpolated color as written in a selector, string, escape, and property name', async () => {
    expect(await min('@d: #ffffff; .s-@{d} { b: @d }')).toBe('.s-#ffffff{b:#fff}');
    expect(await min('@d: #ffffff; a { content: "@{d}" }')).toBe('a{content:"#ffffff"}');
    expect(await min('@d: #ffffff; a { b: ~"@{d}-x" }')).toBe('a{b:#ffffff-x}');
    expect(await min('@d: #ffffff; a { @{d}-x: 1 }')).toBe('a{#ffffff-x:1}');
    expect(await min('@c: rgba(255, 0, 0, 0.5); a { content: "@{c}" }')).toBe('a{content:"rgba(255, 0, 0, 0.5)"}');
  });

  /* A mixin parameter binds the value as written; only its declaration folds. */
  it('keeps a mixin parameter as written wherever it is spliced', async () => {
    expect(await min('@c: #ffffff; .m(@a) { .s-@{a} { x: @a } } .m(@c);')).toBe('.s-#ffffff{x:#fff}');
    expect(await min('@d: 0.50px 1.0em; .m(@a) { x: @a; .s-@{a} { z: 1 } } a { .m(@d) }'))
      .toBe('a{x:.5px 1em;.s-0.50px 1.0em{z:1}}');
    expect(await min('.m(@a; @b: @a) { x: @b; .s-@{b} { z: 1 } } @d: 0.50px; a { .m(@d) }'))
      .toBe('a{x:.5px;.s-0.50px{z:1}}');
    expect(await min('.a(@x) { .b(@x) } .b(@y) { x: @y; .s-@{y} { z: 1 } } @c: #ffffff; a { .a(@c) }'))
      .toBe('a{x:#fff;.s-#ffffff{z:1}}');
    expect(await min('@l: white, 0.50px; .m(@a, @b) { y: @b; .s-@{b} { z: 1 } } a { .m(@l...) }'))
      .toBe('a{y:.5px;.s-0.50px{z:1}}');
    expect(await min('.m(@rest...) { x: @rest; y: "@{rest}" } @d: 0.50px; a { .m(@d, #ffffff) }'))
      .toBe('a{x:.5px #fff;y:"0.50px #ffffff"}');
    expect(await min('@c: #ffffff; .m(@a) { x: e(%("%s", @a)) } a { .m(@c) }')).toBe('a{x:#ffffff}');
  });
});

describe('output.compress — structural', () => {
  it('removes indentation/newlines, drops the last `;`, tightens the block', async () => {
    expect(await min('a { color: red; background: blue }'))
      .toBe('a{color:red;background:blue}');
    expect(await min('.a { color: red }')).toBe('.a{color:red}');
  });

  it('joins a selector list with a bare comma', async () => {
    expect(await min('.a, .b { color: red }')).toBe('.a,.b{color:red}');
  });

  it('tightens combinator spacing', async () => {
    expect(await min('.a > .b { color: red }')).toBe('.a>.b{color:red}');
    expect(await min('.a + .b { color: red }')).toBe('.a+.b{color:red}');
    expect(await min('.a ~ .b { color: red }')).toBe('.a~.b{color:red}');
    expect(await min('.a .b { color: red }')).toBe('.a .b{color:red}'); // descendant space kept
  });

  it('tightens `@media (` / `@supports (` and the feature colon', async () => {
    expect(await min('@media (min-width: 40em) { a { color: red } }'))
      .toBe('@media(min-width:40em){a{color:red}}');
    expect(await min('@supports (display: grid) { a { color: red } }'))
      .toBe('@supports(display:grid){a{color:red}}');
  });

  it('drops a comment or line break between at-rule query parts', async () => {
    expect(await min('@media screen, /* c */ print { a { b: c } }')).toBe('@media screen,print{a{b:c}}');
    expect(await min('@media screen and\n  (min-width: 10px) { a { b: c } }')).toBe('@media screen and (min-width:10px){a{b:c}}');
  });

  it('tightens the comma list of an at-rule statement prelude', async () => {
    expect(await min('@layer a, /* c */ b;')).toBe('@layer a,b;');
  });

  it('drops an empty rule entirely', async () => {
    expect(await min('.a {} .b { color: red }')).toBe('.b{color:red}');
  });

  it('drops non-bang comments and keeps bang comments', async () => {
    const out = await min('/* drop me */ /*! keep me */ a { color: red }');
    expect(out).toContain('/*! keep me */');
    expect(out).not.toContain('drop me');
    expect(out).toContain('a{color:red}');
  });
});

describe('output.compress — off is unchanged', () => {
  it('pretty output keeps whitespace, comments, and verbatim colors', async () => {
    const out = await pretty('a { color: #ffffff; background: red }');
    expect(out).toContain('color: #ffffff');
    expect(out).toContain('background: red');
    expect(out).toContain('\n');
  });
});
