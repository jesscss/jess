import { describe, expect, it } from 'vitest';
import { makeLessRegistry } from '@jesscss/fns';
import { buildEvaluator } from '../evaluator.js';
import { serialize } from '../serialize.js';
import { parse as parseLess } from '../../../../syntax/less/less-parser/src/index.js';

/*
 * A `&` with a selector glued in front of it (`.active&`) does not build a name: it is a
 * plain reference to the parent, which follows CSS nesting, `.active:is(parent)` (owner
 * 2026-10-09). Name building (`&__el`, `&-x`) still glues onto the parent's last compound.
 *
 * Under a parent of several compounds, the compound that opens the selector writes the
 * parent in place, its other simples joined to the parent's LAST compound (the meaning
 * and specificity of `:is(parent)`); anywhere else the parent stays one `:is(parent)`
 * unit, since `.c .a .b` is not `.c :is(.a .b)`. Extend composes the same selector
 * (ledger X5): every case is checked on the rule's own flattened header and on the
 * header an `&:extend(.t)` in it writes into `.t`.
 */
const evaluator = buildEvaluator(makeLessRegistry());
const flat = (src: string): string => String(serialize(parseLess(src), { evaluator, collapseNesting: true }).css);

/** The rule's own header and the extender `.t` receives, for `child` nested under `parent`. */
function headers(parent: string, child: string): { own: string; extended: string } {
  const css = flat(`.t { m: 1 } ${parent.replace('K', `${child} { n: 1; &:extend(.t); }`)}`);
  const extended = /^\.t,\n([^{]*) \{\n {2}m: 1;/.exec(css)?.[1]?.replace(/,\n/g, ', ') ?? css;
  const own = /\n([^{}\n][^{}]*) \{\n {2}n: 1;/.exec(css)?.[1]?.replace(/,\n/g, ', ') ?? css;
  return { own, extended };
}

const POSITIONS: ReadonlyArray<readonly [child: string, written: string]> = [
  // The `&` opens the selector: the parent is written in place.
  ['&', '.a .b'],
  ['&.x', '.a .b.x'],
  ['&::before', '.a .b::before'],
  ['& > .c', '.a .b > .c'],
  ['&-sfx', '.a .b-sfx'],
  ['&__el', '.a .b__el'],

  // What is glued before the `&` stays first, and the parent is one unit after it.
  ['.x&', '.x:is(.a .b)'],
  ['.x&.y', '.x:is(.a .b).y'],
  ['div&', 'div:is(.a .b)'],
  ['.x&-sfx', '.x:is(.a .b-sfx)'],

  // Anywhere else the parent is one unit.
  ['.c &', '.c :is(.a .b)'],
  ['.c > &', '.c > :is(.a .b)'],
  ['.c &.x', '.c :is(.a .b).x'],
  ['.c .x&', '.c .x:is(.a .b)'],
  ['.c &-sfx', '.c :is(.a .b-sfx)'],
  ['> &', '> :is(.a .b)'],
  ['& + &', '.a .b + :is(.a .b)'],
  ['& &', '.a .b :is(.a .b)'],
  ['&&', '.a .b:is(.a .b)'],
  ['& + .y&', '.a .b + .y:is(.a .b)'],

  // A pseudo's selector argument is a selector of its own.
  ['.x:not(&)', '.x:not(.a .b)'],
  [':not(.c &)', ':not(.c :is(.a .b))'],
  [':not(.x&)', ':not(.x:is(.a .b))'],
  [':is(&) .y', ':is(.a .b) .y'],
  ['.x:is(.c &)', '.x:is(.c :is(.a .b))']
];

describe('a `&` is a plain reference to a parent of several compounds', () => {
  for (const parent of ['.a { .b { K } }', '.a .b { K }']) {
    for (const [child, written] of POSITIONS) {
      it(`writes \`${child}\` under ${parent.replace(' K ', ' … ')} as \`${written}\`, flattened and extended`, () => {
        expect(headers(parent, child)).toEqual({ own: written, extended: written });
      });
    }
  }

  it('keeps the parent one unit where its last compound and the glued simple both name an element', () => {
    expect(headers('.a span { K }', 'div&')).toEqual({ own: 'div:is(.a span)', extended: 'div:is(.a span)' });
  });

  it('keeps every parent but the first one a unit after a combinator (ruling-conformance audit)', () => {
    expect(headers('.p .q .r { K }', '& + &.s')).toEqual({ own: '.p .q .r + :is(.p .q .r).s', extended: '.p .q .r + :is(.p .q .r).s' });
    expect(headers('.a .b { K }', '.c &')).toEqual({ own: '.c :is(.a .b)', extended: '.c :is(.a .b)' });
  });

  it('writes a single-compound parent as before', () => {
    expect(headers('.a { K }', '.x&')).toEqual({ own: '.x.a', extended: '.x.a' });
    expect(headers('.a { K }', '.c &')).toEqual({ own: '.c .a', extended: '.c .a' });
    expect(headers('.a.b { K }', '& + &')).toEqual({ own: '.a.b + .a.b', extended: '.a.b + .a.b' });
  });

  it('writes a parent list after a glued selector as one unit', () => {
    expect(headers('.a, .c .d { K }', '.x&').own).toBe('.x:is(.a, .c .d)');
    expect(headers('.a, .c .d { K }', '.z .x&').own).toBe('.z .x:is(.a, .c .d)');
  });

  it('is matched by extend as written', () => {
    expect(flat('.a { .b { .x& { m: 1 } } } .z:extend(.x:is(.a .b)) {}')).toBe('.x:is(.a .b),\n.z {\n  m: 1;\n}\n');
    expect(flat('.a { .b { .c & { m: 1 } } } .z:extend(.c :is(.a .b)) {}')).toBe('.c :is(.a .b),\n.z {\n  m: 1;\n}\n');
  });

  // The selectors and extend-nest corpus cases (owner-accepted 2026-10-09).
  it('writes the corpus extenders', () => {
    expect(flat('.extend-this { c: 1 } .first-level { .second-level { .active&:extend(.extend-this) {} &.active2:extend(.extend-this) {} } }'))
      .toBe('.extend-this,\n.active:is(.first-level .second-level),\n.first-level .second-level.active2 {\n  c: 1;\n}\n');
    const x = ':is(.amp-test-a, .amp-test-b).amp-test-d:is(.amp-test-a, .amp-test-b).amp-test-e';
    expect(flat('.amp-test-a, .amp-test-b { .amp-test-c &.amp-test-d&.amp-test-e { .amp-test-f&+&.amp-test-g:extend(.amp-test-h) {} } } .amp-test-h { t: 1 }'))
      .toBe(`.amp-test-h,\n.amp-test-f:is(.amp-test-c ${x}) + :is(.amp-test-c ${x}).amp-test-g {\n  t: 1;\n}\n`);
  });

  /*
   * A selector glued before a `&` never builds a name, under any parent (owner
   * 2026-10-09: `.active&` "doesn't form a new name, so it's a plain reference to the
   * parent"; of `.fruit-cap-&`: "how do you know it's a prefix? that's why we can't do
   * that"). A one-compound parent that opens with a type or universal selector is one
   * unit: glued after `.active`, `li` would fuse into the class `.activeli`.
   */
  const ELEMENT_PARENTS: ReadonlyArray<readonly [parent: string, child: string, written: string]> = [
    ['li { K }', '.active&', '.active:is(li)'],
    ['a { K }', '.btn&:hover', '.btn:is(a):hover'],
    ['div { K }', '#id&', '#id:is(div)'],
    ['div { K }', '[x]&', '[x]:is(div)'],
    ['div { K }', ':hover&', ':hover:is(div)'],
    ['apple { K }', '.fruit-cap-&', '.fruit-cap-:is(apple)'],
    ['li { K }', '.x&.y', '.x:is(li).y'],
    ['li { K }', '.c .x&', '.c .x:is(li)'],
    ['li { K }', '&&', 'li:is(li)'],
    ['li { K }', 'div&', 'div:is(li)'],
    ['* { K }', '.x&', '.x:is(*)']
  ];

  for (const [parent, child, written] of ELEMENT_PARENTS) {
    it(`writes \`${child}\` under ${parent.replace(' K ', ' … ')} as \`${written}\`, flattened and extended`, () => {
      expect(headers(parent, child)).toEqual({ own: written, extended: written });
    });
  }

  it('places a parent list after a selector glued before `&` as one `:is()`, as nested CSS weighs it', () => {
    expect(headers('apple, pear { K }', '.fruit-cap-&')).toEqual({ own: '.fruit-cap-:is(apple, pear)', extended: '.fruit-cap-:is(apple, pear)' });
    expect(headers('li, .a { K }', '.x&').own).toBe('.x:is(li, .a)');
  });

  /*
   * A parent that ends with a pseudo-element: the simples glued to its `&` describe the
   * element the pseudo-element belongs to, and no simple but a user-action pseudo-class
   * may follow a pseudo-element (Selectors 4 §3.6.3), so they stand before it
   * (`.x:is(.a .b)::before`); never on the ancestor (`.x.a .b::before`). Where the
   * parent is one unit the pseudo-element stays outside the `:is()`, which cannot hold
   * one (`.c .x:is(.a .b)::before`).
   */
  const PSEUDO_ELEMENT_PARENTS: ReadonlyArray<readonly [parent: string, child: string, written: string]> = [
    ['.a .b::before { K }', '.x&', '.x:is(.a .b)::before'],
    ['.a .b:before { K }', '.x&', '.x:is(.a .b):before'],
    ['.a li::after { K }', '.x&', '.x:is(.a li)::after'],
    ['li::before { K }', '.x&', '.x:is(li)::before'],
    ['.a .b::before { K }', '.c .x&', '.c .x:is(.a .b)::before'],
    ['.a .b::before { K }', '.x&.y', '.x:is(.a .b).y::before'],
    ['.a .b::before { K }', '&.k', '.a .b.k::before'],
    ['.s::before { K }', '&.k', '.s.k::before'],
    ['.a .b::before { K }', '.c &', '.c :is(.a .b)::before']
  ];

  for (const [parent, child, written] of PSEUDO_ELEMENT_PARENTS) {
    it(`writes \`${child}\` under ${parent.replace(' K ', ' … ')} as \`${written}\`, flattened and extended`, () => {
      expect(headers(parent, child)).toEqual({ own: written, extended: written });
    });
  }

  it('keeps a user-action pseudo-class glued after `&` after the pseudo-element', () => {
    expect(headers('.a .b::before { K }', '.x&:hover').own).toBe('.x:is(.a .b)::before:hover');
  });

  it('places `.x&` on each parent of a list that holds a pseudo-element parent', () => {
    expect(headers('.a .b, .c::after { K }', '.x&')).toEqual({ own: '.x:is(.a .b), .x.c::after', extended: '.x:is(.a .b), .x.c::after' });
    expect(headers('.a .b::before, .c .d { K }', '.x&')).toEqual({ own: '.x:is(.a .b)::before, .x:is(.c .d)', extended: '.x:is(.a .b)::before, .x:is(.c .d)' });
  });

  it('places a selector glued before `&` on each branch of a selector capture', () => {
    expect(headers('@list: selector(apple, pear); @{list} { K }', '.fruit-cap-&').own).toBe('.fruit-cap-:is(apple, pear)');
  });

  it.each([
    ['@{e}', '.on:is(li)'],
    ['@{e}.a', '.on:is(li.a)'],
    ['@{e}.a-@{e}', '.on:is(li.a-li)'],
    ['@{e}-x.a', '.on:is(li-x.a)'],
    ['.w @{e}.a', '.on:is(.w li.a)'],
    ['@{e}.a::before', '.on:is(li.a)::before'],
    ['@{e}:@{pe}', '.on:is(li):before'],
    ['@{any}.a', '.on:is(*.a)']
  ])('places `.on&` under %s as under the name written out', (parent, written) => {
    expect(headers(`@e: li; @any: "*"; @pe: before; ${parent} { K }`, '.on&')).toEqual({ own: written, extended: written });
  });

  it.each([
    ['.a, .b', '.dark&', '&-t', '.dark:is(.a-t, .b-t)'],
    ['.sel .box', '.x&', '&-t', '.x:is(.sel .box-t)'],
    ['a', '.btn&', '&-t:hover', '.btn:is(a-t):hover'],
    ['.a, .b', '.c &', '&__t', '.c :is(.a__t, .b__t)'],
    ['.a', '.x&', '&-t', '.x.a-t'],
    ['.a', '&:not(.b)', '& .c-t', '.a:not(.b) .c-t']
  ])('continues each parent\'s name: %s { %s { %s {} } }', (parent, middle, child, written) => {
    expect(headers(`${parent} { ${middle} { K } }`, child)).toEqual({ own: written, extended: written });
  });

  it.each([
    ['.a ::before', '.x&', '.x:is(.a *)::before'],
    ['.a > ::before', '.x&', '.x:is(.a > *)::before'],
    ['.a ::-webkit-scrollbar', '.dark &', '.dark :is(.a *)::-webkit-scrollbar']
  ])('keeps the element of a pseudo-element that is a whole compound: %s { %s {} }', (parent, child, written) => {
    expect(headers(`${parent} { K }`, child)).toEqual({ own: written, extended: written });
  });

  it('writes escaped text a `&` references as written (owner 2026-10-09: "everywhere that is text should print AS WRITTEN")', () => {
    expect(headers('@s: ~".a .b"; @{s} { K }', '.active&').own).toBe('.active.a .b');
    expect(headers('@s: ~".a .b::before"; @{s} { K }', '.active&').own).toBe('.active.a .b::before');
  });

  it('keeps a complex alternative an extend splits out of a one-unit parent wrapped', () => {
    expect(flat('.a .b { .c & { m: 1 } } #z:extend(.a all) {}'))
      .toBe('.c :is(.a .b),\n.c :is(#z .b) {\n  m: 1;\n}\n');
  });
});
