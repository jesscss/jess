/**
 * An extender that opens with a combinator (`> .c`, `+ .c`, `~ .c`) or names its parent
 * (`& > .c`, `&.c`) is relative to the rule it is written in. Nested output
 * (`collapseNesting: false`) keeps that relation wherever the extender replaces its target:
 * it is written relative where that says the same (`.p { .b, > .c }`), and otherwise as
 * `:is(& > .c)`, with the header's own `&` written out, since a selector that holds a `&`
 * gets no implicit one (css-nesting-1) and a relative selector is invalid in `:is()`
 * (selectors-4). So nested and flat output match the same elements.
 */
import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

type Dialect = 'less' | 'scss' | 'jess';

async function render(source: string, dialect: Dialect, collapseNesting: boolean): Promise<string> {
  return new Compiler({ output: { collapseNesting } }).renderString(source, { filePath: `entry.${dialect}`, extension: `.${dialect}` });
}

/* --- a matcher for the selectors below: classes, `*`, `&`, `:is()`, combinators, `::after` and `::before` */

interface El { classes: string[]; parent: El | null; before: El[] }
type Simple = string | { is: Complex[] };

/** `relative` — it opens with a combinator; `parts` — its compounds, each with the combinator before it. */
interface Complex { relative: boolean; parts: Array<{ combinator: string; simples: Simple[] }> }

const isPseudoElement = (s: Simple): boolean => typeof s === 'string' && s.startsWith(':');

/**
 * Throws on what a browser drops the rule for: a relative selector or a pseudo-element in
 * `:is()`, or anything but another pseudo-element after one. A browser may not support the
 * pair, so it must be the rule's only selector.
 */
function parseList(text: string): Complex[] {
  let at = 0;
  const space = (): void => {
    while (text[at] === ' ' || text[at] === '\n') {
      at++;
    }
  };
  const combinatorHere = (): string => {
    space();
    const found = '>+~'.includes(text[at] ?? ',') ? text[at++]! : ' ';
    space();
    return found;
  };
  const list = (inIs: boolean): Complex[] => {
    const out: Complex[] = [];
    do {
      let combinator = combinatorHere();
      const complex: Complex = { relative: combinator !== ' ', parts: [] };
      if (inIs && complex.relative) {
        throw new Error(`relative selector in :is(): ${text}`);
      }
      for (;;) {
        const simples: Simple[] = [];
        for (;;) {
          const token = /^(?::is\(|&|\*|\.[a-z-]+|::?(?:after|before))/.exec(text.slice(at))?.[0];
          if (token === undefined) {
            break;
          }
          if ((simples.some(isPseudoElement) && (!isPseudoElement(token) || token === ':is(')) || (inIs && isPseudoElement(token) && token !== ':is(')) {
            throw new Error(`misplaced pseudo-element: ${text}`);
          }
          at += token.length;
          simples.push(token === ':is(' ? { is: list(true) } : token.replace(/^::?/, '::'));
        }
        if (simples.length === 0) {
          throw new Error(`unexpected selector: ${text} at ${at}`);
        }
        complex.parts.push({ combinator, simples });
        combinator = combinatorHere();
        if (at >= text.length || text[at] === ',' || text[at] === ')') {
          break;
        }
        if (simples.some(isPseudoElement)) {
          throw new Error(`misplaced pseudo-element: ${text}`);
        }
      }
      out.push(complex);
    } while (text[at] === ',' && at++ >= 0);
    if (inIs) {
      at++;
    }
    if (out.length > 1 && out.some(c => c.parts.some(part => part.simples.filter(isPseudoElement).length > 1))) {
      throw new Error(`two pseudo-elements in a list: ${text}`);
    }
    return out;
  };
  return list(false);
}

const hasParentRef = (c: Complex): boolean =>
  c.parts.some(part => part.simples.some(s => s === '&' || (typeof s !== 'string' && s.is.some(hasParentRef))));

/** `list` written in a rule of selector `parent`, as css-nesting-1 resolves it. */
function nest(list: Complex[], parent: Complex[] | null): Complex[] {
  if (parent === null) {
    return list;
  }
  const resolve = (c: Complex): Complex => ({
    relative: false,
    parts: c.parts.map(part => ({
      combinator: part.combinator,
      simples: part.simples.map(s => (s === '&' ? { is: parent } : typeof s === 'string' ? s : { is: s.is.map(resolve) }))
    }))
  });
  return list.map((c) => {
    const resolved = resolve(c);
    return c.relative || !hasParentRef(c)
      ? { relative: false, parts: [{ combinator: ' ', simples: [{ is: parent }] }, ...resolved.parts] }
      : resolved;
  });
}

const matches = (c: Complex, el: El, pseudo: string): boolean => matchesAt(c, c.parts.length - 1, el, pseudo);

function matchesAt(c: Complex, k: number, el: El, pseudo: string): boolean {
  const { combinator, simples } = c.parts[k]!;
  if (simples.filter(isPseudoElement).join('') !== pseudo
    || !simples.every(s => isPseudoElement(s) || (typeof s === 'string' ? s === '*' || el.classes.includes(s.slice(1)) : s.is.some(arm => matches(arm, el, ''))))) {
    return false;
  }
  if (k === 0) {
    return true;
  }
  if (combinator === '+' || combinator === '~') {
    return (combinator === '+' ? el.before.slice(-1) : el.before).some(sibling => matchesAt(c, k - 1, sibling, ''));
  }
  for (let up = el.parent; up !== null; up = combinator === '>' ? null : up.parent) {
    if (matchesAt(c, k - 1, up, '')) {
      return true;
    }
  }
  return false;
}

/** selectors-4 specificity, as classes * 100 + pseudo-elements. */
const specificity = (c: Complex): number => c.parts.flatMap(part => part.simples).reduce((sum, s) =>
  sum + (typeof s !== 'string' ? Math.max(...s.is.map(specificity)) : isPseudoElement(s) ? 1 : s === '*' ? 0 : 100), 0);

/** The resolved selector list of each rule of `css` that declares `c`, with the value, in order. */
function rulesOf(css: string): Array<{ value: string; list: Complex[] }> {
  const out: Array<{ value: string; list: Complex[] }> = [];
  const open: Array<Complex[] | null> = [null];
  for (const [, text, end] of css.matchAll(/([^{};]*)([{};])/g)) {
    const list = open[open.length - 1]!;
    const head = text!.trim();
    if (end === '{') {
      open.push(head.startsWith('@') ? list : nest(parseList(head), list));
    } else if (end === '}') {
      open.pop();
    } else if (head.startsWith('c: ') && list !== null) {
      out.push({ value: head.slice(3), list });
    }
  }
  return out;
}

/** A fixed forest: 200 trees of up to four levels, every element with one or two of the classes the cases use. */
const elements: El[] = [];
let state = 7;
const below = (n: number): number => {
  state = (state + 0x6D2B79F5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) % n;
};
const names = ['p', 'p', 'a', 'b', 'c', 'c', 'd', 'e', 'q', 'p-c'];
function grow(parent: El | null, before: El[], depth: number): El {
  const el: El = { classes: [names[below(10)]!, names[below(10)]!], parent, before };
  elements.push(el);
  const children: El[] = [];
  for (let n = depth === 0 ? 0 : 1 + below(3); n > 0; n--) {
    children.push(grow(el, children.slice(), depth - 1));
  }
  return el;
}
for (let tree = 0; tree < 200; tree++) {
  grow(null, [], 3);
}

/**
 * The values `css` gives `c` on each element, its `::after` and its `::before`, in
 * cascade order: what matches, and (last) what wins.
 */
function cascade(css: string): string[] {
  const rules = rulesOf(css);
  return elements.flatMap((el, index) => ['', '::after', '::before'].flatMap((pseudo) => {
    const won = new Map<string, number>();
    rules.forEach(({ value, list }, order) => {
      for (const c of list) {
        if (matches(c, el, pseudo)) {
          won.set(value, Math.max(won.get(value) ?? 0, specificity(c) * 1000 + order));
        }
      }
    });
    return won.size === 0 ? [] : [`${index}${pseudo}: ${[...won].sort((x, y) => x[1] - y[1]).map(([value]) => value).join(' < ')}`];
  }));
}

/* ------------------------------------------------------------------------------- cases */

/** The elements `css` gives `c: 1`, themselves or one of their pseudo-elements. */
const selects = (css: string): number[] =>
  [...new Set(cascade(css).filter(entry => /: .*1/.test(entry)).map(entry => Number.parseInt(entry)))];

const extendAll = (extender: string): string => `${extender}:extend(.b all) { c: 2; }`;

/** Nested and flat output give `c` the same values, in the same order, on every element; `some` is a key that must occur. */
async function sameCascade(source: string, dialect: Dialect, some: RegExp): Promise<string> {
  const nested = await render(source, dialect, false);
  const flat = cascade(await render(source, dialect, true));
  expect(flat.some(entry => some.test(entry)), 'no element of the forest tells').toBe(true);
  expect(cascade(nested)).toEqual(flat);
  return nested;
}

/** The header nested output writes for `.p { <own> { c: 1 } <extender>:extend(.b all) { c: 2 } }`. */
const headers: Array<[name: string, own: string, extender: string, header: string]> = [
  ['the last compound', '.a .b', '> .c', '.a .b,\n  & .a :is(& > .c)'],
  ['the last compound', '.a .b', '+ .c', '.a .b,\n  & .a :is(& + .c)'],
  ['the last compound', '.a .b', '~ .c', '.a .b,\n  & .a :is(& ~ .c)'],
  ['a middle compound', '.a .b .d', '> .c', '.a .b .d,\n  & .a :is(& > .c) .d'],
  ['the first compound, reduced', '.b .d', '> .c', '.b .d,\n  > .c .d'],
  ['the first compound', '.b .d', '+ .c', '.b .d,\n  & :is(& + .c) .d'],
  ['part of a compound, reduced', '.a.b', '> .c', '.a.b,\n  > .a.c'],
  ['part of a compound', '.a.b', '~ .c', '.a.b,\n  & .a:is(& ~ .c)'],
  ['part of a later compound', '.q .a.b', '> .c', '.q .a.b,\n  & .q .a:is(& > .c)'],
  ['the whole selector, reduced', '.b', '> .c', '.b,\n  > .c'],
  ['the whole selector', '.b', '+ .c', '.b,\n  & :is(& + .c)'],
  ['the whole selector', '.b', '~ .c', '.b,\n  & :is(& ~ .c)'],
  ['a child target', '> .b', '+ .c', '> .b,\n  & > :is(& + .c)'],
  ['a sibling target', '+ .b', '> .c', '+ .b,\n  & + :is(& > .c)'],
  ['a sibling target, reduced', '~ .b', '+ .c', '~ .b,\n  + .c'],
  ['a list branch', '.e, .a .b', '> .c', '.e,\n  .a .b,\n  & .a :is(& > .c)'],
  ['a target after an authored &', '.q & .b', '> .c', '.q & .b,\n  .q & :is(& > .c)'],
  ['an extender that writes the &', '.a .b', '& > .c', '.a .b,\n  & .a :is(& > .c)'],
  ['an extender that writes the &, reduced', '.b', '& > .c', '.b,\n  > .c'],
  ['an extender joined to the &', '.a .b', '&.c', '.a .b,\n  & .a &.c'],
  ['an extender under another selector', '.a .b', '.q & .c', '.a .b,\n  & .a :is(.q & .c)'],
  ['a plain extender is left as it was', '.a .b', '.c', '.a :is(.b, .c)'],

  /* The shared parent is written once only where the target's combinator still holds for the extender's last compound. */
  ['two compounds below a descendant target, reduced', '.b', '> .d > .c', '.b,\n  > .d > .c'],
  ['two compounds for a child target', '> .b', '> .d > .c', '> .b,\n  & > :is(& > .d > .c)'],
  ['two compounds for a child target', '> .b', '> .d .c', '> .b,\n  & > :is(& > .d .c)'],
  ['two compounds for a sibling target', '+ .b', '+ .d + .c', '+ .b,\n  & + :is(& + .d + .c)'],
  ['two compounds for part of a child target', '> .a.b', '> .d > .c', '> .a.b,\n  & > .a:is(& > .d > .c)'],
  ['one compound for a child target, reduced', '> .b', '> .c', '> .b,\n  > .c'],
  ['siblings for a child target, reduced', '> .b', '> .d + .c', '> .b,\n  > .d + .c'],
  ['siblings for a later sibling target, reduced', '~ .b', '+ .d ~ .c', '~ .b,\n  + .d ~ .c'],
  ['siblings for part of a child target, reduced', '> .a.b', '> .d + .c', '> .a.b,\n  > .d + .c.a'],

  /* An extender that says more about the parent than the target does stands for both. */
  ['a state of the parent', '.b', '&.q .c', '.b,\n  &.q .c'],
  ['a state of the parent', '.b', '&.q > .c', '.b,\n  &.q > .c'],
  ['a state of the parent and siblings', '> .b', '&.q > .d + .c', '> .b,\n  &.q > .d + .c'],
  ['a state of the parent for part of a compound', '.a.b', '&.q .c', '.a.b,\n  &.q .c.a'],
  ['a state of the parent for a middle compound', '.b .d', '&.q .c', '.b .d,\n  &.q .c .d'],
  ['a state of the parent with a pseudo-element', '.b', '&.q .c::after', '.b,\n  &.q .c::after'],
  ['a state of the parent, not on the parent of a child target', '> .b', '&.q .c', '> .b,\n  & > :is(&.q .c)'],
  ['a state of the parent, for a target with an ancestor of its own', '.a .b', '&.q .c', '.a .b,\n  & .a :is(&.q .c)'],
  ['the parent under another selector', '.b', '.q & .c', '.b,\n  .q & .c'],
  ['the parent under another selector', '.b', '.q & > .d + .c', '.b,\n  .q & > .d + .c'],
  ['the parent under another selector, for a child target', '> .b', '.q & > .c', '> .b,\n  & > :is(.q & > .c)'],
  ['the parent under another selector, beside the extender', '.b', '.q & + .c', '.b,\n  & :is(.q & + .c)'],

  /* An ancestor the extender names is below the parent too. */
  ['a plain extender of several compounds', '.a .b', '.d .c', '.a .b,\n  & .a :is(& .d .c)'],
  ['a plain extender of several compounds', '.a .b', '.d > .c::after', '.a .b,\n  & .a :is(& .d > .c)::after'],
  ['a plain extender of several compounds for a child target', '> .b', '.d .c', '> .b,\n  & > :is(& .d .c)'],
  ['a plain extender of several compounds, reduced', '.b', '.d .c', '.b,\n  .d .c'],

  /* A pseudo-element stays out of the :is(), last in its compound. */
  ['a pseudo-element', '.a .b', '> .c::after', '.a .b,\n  & .a :is(& > .c)::after'],
  ['a pseudo-element', '.a .b', '+ .c::after', '.a .b,\n  & .a :is(& + .c)::after'],
  ['a pseudo-element', '.a .b', '~ .c::after', '.a .b,\n  & .a :is(& ~ .c)::after'],
  ['a legacy pseudo-element', '.a .b', '> .c:before', '.a .b,\n  & .a :is(& > .c):before'],
  ['a pseudo-element for a whole selector', '.b', '> .c::after', '.b,\n  > .c::after'],
  ['a pseudo-element for a whole selector', '.b', '+ .c::after', '.b,\n  & :is(& + .c)::after'],
  ['a pseudo-element for a whole selector', '.b', '~ .c:before', '.b,\n  & :is(& ~ .c):before'],
  ['a pseudo-element for a child target', '> .b', '+ .c::after', '> .b,\n  & > :is(& + .c)::after'],
  ['a pseudo-element for part of a compound', '.a.b', '+ .c::after', '.a.b,\n  & .a:is(& + .c)::after'],
  ['a pseudo-element for the first part of a compound', '.b.a', '+ .c::after', '.b.a,\n  & :is(& + .c).a::after'],
  ['a pseudo-element for part of a compound, reduced', '.b.a', '> .c::after', '.b.a,\n  > .c.a::after'],
  ['a pseudo-element two compounds down', '> .b', '> .d > .c::after', '> .b,\n  & > :is(& > .d > .c)::after'],
  ['a pseudo-element of any element', '.a .b', '> ::after', '.a .b,\n  & .a :is(& > *)::after'],
  ['nothing is below a pseudo-element', '.a .b .d', '> .c::after', '.a .b .d'],
  ['nothing is below a pseudo-element', '.a .b .d', '+ .c:before', '.a .b .d'],
  ['a target with a pseudo-element', '.a .b::after', '+ .c', '.a .b::after,\n  & .a :is(& + .c)::after'],
  ['two pseudo-elements, in a rule of their own', '.a .b::after', '+ .c::before', '.a .b::after {\n    c: 1;\n  }\n  & .a :is(& + .c)::before::after']
];

const sources: Array<[name: string, dialect: Dialect, source: string, written: string]> = [
  ['under @media', 'less', `.p { @media print { .a .b { c: 1; } } ${extendAll('> .c')} }`, '& .a :is(& > .c) {'],
  ['a pseudo-element under @media', 'less', `.p { @media print { .a .b { c: 1; } } ${extendAll('> .c::after')} }`, '& .a :is(& > .c)::after {'],
  ['a rule with children', 'less', `.p { .a .b { c: 1; .d { c: 3; } } ${extendAll('> .c')} }`, '& .a :is(& > .c) {'],
  ['a parent list', 'less', `.p, .q { .a .b { c: 1; } ${extendAll('> .c')} }`, '& .a :is(& > .c) {'],
  ['a pseudo-element in a parent list', 'less', `.p, .q { .b { c: 1; } ${extendAll('+ .c::after')} }`, '.b,\n  & :is(& + .c)::after {'],
  ['a parent of several compounds', 'less', `.q > .p { &.b { c: 1; } ${extendAll('> .c')} }`, '&.b,\n  &:is(& > .c) {'],
  ['a state of a parent list', 'less', `.p, .a { .b { c: 1; } ${extendAll('&.q .c')} }`, '.b,\n  &.q .c {'],
  ['a parent list under another selector', 'less', `.p, .a { .b { c: 1; } ${extendAll('.q & .c')} }`, '.b,\n  .q & .c {'],
  ['a state of a parent of several compounds', 'less', `.a .p { .b { c: 1; } ${extendAll('&.q .c')} }`, '.b,\n  &.q .c {'],
  ['a parent of several compounds under another selector', 'less', `.a .p { .b { c: 1; } ${extendAll('.q & .c')} }`, '.b,\n  .q & .c {'],
  ['a state of the parent, nested deeper', 'less', `.p { .b { c: 1; } &.q { ${extendAll('> .c')} } }`, '.b,\n  &.q > .c {'],
  ['SCSS placeholder, a state of the parent', 'scss', '.p { %b { c: 1; } &.q .c { @extend %b; c: 2; } }', '.p {\n  &.q .c {\n    c: 1;'],
  ['an extended parent', 'less', `.p { .a .b { c: 1; } ${extendAll('> .c')} } .q:extend(.p all) {}`, ':is(.p, .q) > .c'],
  ['a deeper target: the parent is not its &', 'less', `.p { .q { .b { c: 1; } } ${extendAll('> .c')} }`, '.b,\n    :is(.p > .c) {'],
  ['a deeper target under the class the parent has', 'less', `.a { .p { .a .b { c: 1; } } ${extendAll('> .d > .c')} }`, '.a :is(.a > .d > .c) {'],
  ['a class the parent of the target has, from the top level', 'less', `.p { .a .b { c: 1; } } ${extendAll('.a > .d > .c')}`, '.a :is(.a > .d > .c) {'],
  ['a deeper target in a longer selector', 'less', `.p { .q { .a .b { c: 1; } } ${extendAll('+ .c')} }`, '.a :is(.p + .c) {'],
  ['an extender nested deeper', 'less', `.p { .a .b { c: 1; } > .c { ${extendAll('.d')} } }`, '& .a :is(& > .c .d) {'],
  ['a pseudo-element nested deeper', 'less', `.p { .a .b { c: 1; } > .c { ${extendAll('&::after')} } }`, '& .a :is(& > .c)::after {'],
  ['an extender list', 'less', '.p { .a .b { c: 1; } > .c, .e { &:extend(.b all); c: 2; } }', '& .a :is(& > .c)'],
  ['a name built on the parent', 'less', `.p { .a .b { c: 1; } ${extendAll('&-c')} }`, '.a :is(.b, .p-c) {'],
  ['a mixin-placed target', 'less', `.m() { .a .b { c: 1; } } .p { .m(); ${extendAll('> .c')} }`, '& .a :is(& > .c) {'],
  ['a mixin-placed extender', 'less', `.m() { ${extendAll('+ .c')} } .p { .b { c: 1; } .m(); }`, '& :is(& + .c) {'],
  ['SCSS @extend', 'scss', '.p { .a .b { c: 1; } > .c { @extend .b; c: 2; } }', '& .a :is(& > .c) {'],
  ['SCSS @extend, sibling', 'scss', '.p { .b { c: 1; } + .c { @extend .b; c: 2; } }', '& :is(& + .c) {'],
  ['SCSS @extend, pseudo-element', 'scss', '.p { .a .b { c: 1; } > .c::after { @extend .b; c: 2; } }', '& .a :is(& > .c)::after {'],
  ['Jess $extend', 'jess', '.p { .a .b { c: 1; } ~ .c { $extend .b; c: 2; } }', '& .a :is(& ~ .c) {'],
  ['Jess $extend, two compounds for a child target', 'jess', '.p { > .b { c: 1; } > .d > .c { $extend .b; c: 2; } }', '& > :is(& > .d > .c) {'],
  ['a target that crosses a child rule', 'less', '.p { > .a { .b { c: 1; } } } .c:extend(.a .b all) { c: 2; }', '  > .a .b,\n  > .c {']
];

/** Extenders written at the top level, with a header that is the same in both modes. */
const topLevel: Array<[name: string, extender: string, target: string, header: string]> = [
  ['a sibling of the parent', '.q + .c', '.q .b', '.q .b,\n.q :is(.q + .c)'],
  ['a pseudo-element on a sibling of the parent', '.q + .c::after', '.q .b', '.q .b,\n.q :is(.q + .c)::after'],
  ['a pseudo-element', '.q .c::after', '.a .b', '.a .b,\n.a :is(.q .c)::after'],
  ['a pseudo-element for part of a compound', '.c::after', '.b.a', '.b.a,\n.c.a::after'],
  ['a pseudo-element for a middle target', '.c::after', '.a .b .d', '.a .b .d'],
  ['a pseudo-element for a target with one', '.c::after', '.b::before', '.b::before {\n  c: 1;\n}\n.c::after::before'],
  ['a part with a pseudo-element', '.c::part(x)', '.a .b::before', '.a .b::before {\n  c: 1;\n}\n.a .c::part(x)::before'],
  ['a pseudo-element with a marker, for a list', '.c::before', '.b::marker, .q', '.b::marker,\n.q {\n  c: 1;\n}\n.c::before::marker'],
  ['below a pseudo-element its author wrote', '.q ::v-deep .c', '.b', '.b,\n.q ::v-deep .c'],
  ['below a pseudo-element its author wrote, for part of a compound', '.q ::v-deep .c', '.b.a', '.b.a,\n.q ::v-deep .c.a'],
  ['a pseudo-element for a target below one', '.c::after', '.q ::v-deep .b .d', '.q ::v-deep .b .d'],
  ['two compounds for a child target', '.p > .d > .c', '.p > .b', '.p > .b,\n.p > :is(.p > .d > .c)'],
  ['siblings for a child target, reduced', '.p > .d + .c', '.p > .b', '.p > .b,\n.p > .d + .c'],
  ['siblings for a later sibling target, reduced', '.p ~ .d + .c', '.p ~ .b', '.p ~ .b,\n.p ~ .d + .c'],
  ['siblings for a next sibling target', '.p + .d + .c', '.p + .b', '.p + .b,\n.p + :is(.p + .d + .c)']
];

describe('an extender relative to its parent, in nested output', () => {
  for (const [name, own, extender, header] of headers) {
    it(`${name}: ${own} extended by ${extender}`, async () => {
      const pseudo = /(?:after|before)/.exec(header.split(' {')[0]!.slice(own.length))?.[0] ?? '';
      const nested = await sameCascade(`.p { ${own} { c: 1; } ${extendAll(extender)} }`, 'less', new RegExp(`${pseudo}: .*1`));
      expect(nested.startsWith(`.p {\n  ${header} {\n    c: 1;\n  }\n`), nested).toBe(true);
    });
  }

  it.each(sources)('%s', async (_name, dialect, source, written) => {
    expect(await sameCascade(source, dialect, /: .*1/)).toContain(written);
  });

  it.each(topLevel)('writes a top-level rule the same way: %s', async (_name, extender, target, header) => {
    const source = `${target} { c: 1; } ${extendAll(extender)}`;
    const css = `${header} {\n  c: 1;\n}\n${extender} {\n  c: 2;\n}\n`;
    expect(await render(source, 'less', false)).toBe(css);
    expect(await render(source, 'less', true)).toBe(css);
  });

  const pseudoSources: Array<[source: string, dialect: Dialect]> = [
    ...headers.map(([, own, extender]): [string, Dialect] => [`.p { ${own} { c: 1; } ${extendAll(extender)} }`, 'less']),
    ...sources.map(([, dialect, source]): [string, Dialect] => [source, dialect]),
    ...topLevel.map(([, extender, target]): [string, Dialect] => [`${target} { c: 1; } ${extendAll(extender)}`, 'less']),
    ...['.b', '.a .b', '.b.a', '> .b', '+ .b'].flatMap(own => ['+ .c::after', '> .c:before', '.d .c::after', '.q & .c::after'].flatMap((extender): Array<[string, Dialect]> => [
      [`.p { ${own} { c: 1; } ${extendAll(extender)} }`, 'less'],
      [`.p { ${own} { c: 1; } ${extendAll(extender)} } .e:extend(.c all) {}`, 'less']
    ]))
  ];

  /* Left out: a target with more after it, or with a pseudo-element of its own. */
  it.each(pseudoSources.filter(([source]) => /::?(?:after|before)/.test(source) && !/\.b(?: \.d|::)/.test(source)))(
    'a pseudo-element does not change which elements its extender selects: %s', async (source, dialect) => {
      /* `> ::after` is a pseudo-element of any element. */
      const stripped = source.replace(/(?<=[ >+~])::?(?:after|before)/g, '*').replace(/::?(?:after|before)/g, '');
      for (const collapseNesting of [false, true]) {
        const selected = selects(await render(source, dialect, collapseNesting));
        expect(selected).toEqual(selects(await render(stripped, dialect, collapseNesting)));
        expect(selected.length).toBeGreaterThan(0);
      }
    });

  /** What flat output writes. */
  const flat: Array<[name: string, source: string, css: string]> = [
    ['a state of the parent', '.p { .b { c: 1; } &:hover .c:extend(.b all) {} }', '.p .b,\n.p:hover .c {\n  c: 1;\n}\n'],
    ['a state of a parent list', '.p, .q { .b { c: 1; } &.a .c:extend(.b all) {} }', ':is(.p, .q) .b,\n:is(.p, .q).a .c {\n  c: 1;\n}\n'],
    ['the parent under another selector', '.p { .b { c: 1; } .q & .c:extend(.b all) {} }', '.p .b,\n.q .p .c {\n  c: 1;\n}\n'],
    ['a parent of several compounds under another selector', '.a .p { .b { c: 1; } .q & .c:extend(.b all) {} }', '.a .p .b,\n.q :is(.a .p) .c {\n  c: 1;\n}\n'],
    ['a name built on the parent', '.p { .b { c: 1; } &-in &-alt:extend(.b all) {} }', '.p .b,\n.p :is(.p-in .p-alt) {\n  c: 1;\n}\n'],
    ['a chained extender is placed as one unit', `.p { .b { c: 1; } ${extendAll('+ .c')} } .e:extend(.c all) {}`,
      '.p .b,\n.p :is(.p + :is(.c, .e)) {\n  c: 1;\n}\n.p + :is(.c, .e) {\n  c: 2;\n}\n'],
    ['a chained extender with a pseudo-element', `.p { .b { c: 1; } ${extendAll('+ .c::after')} } .e:extend(.c all) {}`,
      '.p .b,\n.p :is(.p + :is(.c, .e))::after {\n  c: 1;\n}\n.p + :is(.c, .e)::after {\n  c: 2;\n}\n'],
    ['a chained extender of a list', '.p { .b, .a { c: 1; } } .x .c:extend(.b all) {} .q .d:extend(.c all) {}',
      '.p :is(.b, .a),\n.p :is(.x .c),\n.p :is(.x :is(.q .d)) {\n  c: 1;\n}\n'],
    ['a chained extender of a child target', '.p { > .b { c: 1; } > .q .c:extend(.b all) {} } .a .d:extend(.c all) {}',
      '.p > .b,\n.p > :is(.p > .q .c),\n.p > :is(.p > .q :is(.a .d)) {\n  c: 1;\n}\n'],
    ['nothing is below a pseudo-element: a child rule', '.q, .a .b { c: 1; .d { c: 3; } } .p > .c::after:extend(.b all) {}',
      '.q,\n.a .b,\n.a :is(.p > .c)::after {\n  c: 1;\n}\n:is(.q, .a .b) .d {\n  c: 3;\n}\n'],
    ['nothing is below a pseudo-element: a child rule, one compound', '.q, .a .b { c: 1; .d { c: 3; } } .c::after:extend(.b all) {}',
      '.q,\n.a .b,\n.a .c::after {\n  c: 1;\n}\n:is(.q, .a .b) .d {\n  c: 3;\n}\n'],
    ['nothing is below a pseudo-element: an extended parent', '.a .b, .q { .d { c: 3; } } .p > .c::after:extend(.b all) {}',
      ':is(.a .b, .q) .d {\n  c: 3;\n}\n'],
    ['nothing is below a pseudo-element: a bubbled rule', '.q, .a .b { @media print { .d { c: 3; } } } .c::after:extend(.b all) {}',
      '@media print {\n  :is(.q, .a .b) .d {\n    c: 3;\n  }\n}\n']
  ];
  it.each(flat)('flat output: %s', async (_name, source, css) => {
    expect(await render(source, 'less', true)).toBe(css);
  });

  it.each([
    ['siblings', '.d + .c:extend(.b all) {}', '.a .b,\n  .a :is(.d + .c)'],
    ['a list of siblings', '.d, .e { & + .c:extend(.b all) {} }', '.a .b,\n  .a :is(:is(.d, .e) + .c)']
  ])('leaves the parent out where the rule implies it: %s', async (_name, extender, header) => {
    const source = `.p { .a .b { c: 1; } ${extender} }`;
    const nested = await render(source, 'less', false);
    expect(nested).toBe(`.p {\n  ${header} {\n    c: 1;\n  }\n}\n`);
    expect(selects(nested)).toEqual(selects(await render(source, 'less', true)));
  });

  it('keeps an authored selector with more after a pseudo-element', async () => {
    const source = '.a::before .d { c: 1; } .q:extend(.a::before all) { c: 2; }';
    const css = '.a::before .d,\n.q .d {\n  c: 1;\n}\n.q {\n  c: 2;\n}\n';
    expect(await render(source, 'less', false)).toBe(css);
    expect(await render(source, 'less', true)).toBe(css);
  });

  it.each<[name: string, dialect: Dialect, source: string, headers: string[]]>([
    ['SCSS, with a child rule', 'scss', '%b { c: 1; &:hover { c: 3; } } :host ::ng-deep .c { @extend %b; c: 2; }', [':host ::ng-deep .c {\n  c: 1;', ':host ::ng-deep .c:hover {\n  c: 3;']],
    ['SCSS, nested', 'scss', '%b { c: 1; } :host { ::ng-deep { .c { @extend %b; c: 2; } } }', [':host ::ng-deep .c {\n  c: 1;']],
    ['Less, nested', 'less', '.b { c: 1; } .p { ::v-deep .c { &:extend(.b); c: 2; } }', ['.b,\n.p ::v-deep .c {\n  c: 1;']],
    ['under @media', 'less', '@media print { .b { c: 1; } } .p ::v-deep .c:extend(.b all) { c: 2; }', ['.b,\n  .p ::v-deep .c {\n    c: 1;']]
  ])('keeps an extender written below a pseudo-element: %s', async (_name, dialect, source, headers) => {
    for (const collapseNesting of [false, true]) {
      const css = await render(source, dialect, collapseNesting);
      for (const header of headers) {
        expect(css).toContain(header);
      }
    }
  });

  it('splits an exact extender off a target with children, relative to the parent they share', async () => {
    const source = '.p { .b { c: 1; .d { e: 1; } } & > .c:extend(.p .b) { q: 1; } }';
    expect(await render(source, 'less', false)).toBe('.p {\n  .b {\n    c: 1;\n    .d {\n      e: 1;\n    }\n  }\n  > .c {\n    c: 1;\n  }\n  & > .c {\n    q: 1;\n  }\n}\n');
  });
});
