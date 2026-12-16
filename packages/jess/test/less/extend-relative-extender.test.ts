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

/* ---------------- a matcher for the selectors below: classes, `&`, `:is()`, combinators */

interface El { classes: string[]; parent: El | null; before: El[] }
type Simple = string | { is: Complex[] };

/** `relative` — it opens with a combinator; `parts` — its compounds, each with the combinator before it. */
interface Complex { relative: boolean; parts: Array<{ combinator: string; simples: Simple[] }> }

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
          const token = /^(?::is\(|&|\.[a-z]+)/.exec(text.slice(at))?.[0];
          if (token === undefined) {
            break;
          }
          at += token.length;
          simples.push(token === ':is(' ? { is: list(true) } : token);
        }
        if (simples.length === 0) {
          throw new Error(`unexpected selector: ${text} at ${at}`);
        }
        complex.parts.push({ combinator, simples });
        combinator = combinatorHere();
        if (at >= text.length || text[at] === ',' || text[at] === ')') {
          break;
        }
      }
      out.push(complex);
    } while (text[at] === ',' && at++ >= 0);
    if (inIs) {
      at++;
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

const matches = (list: Complex[], el: El): boolean => list.some(c => matchesAt(c, c.parts.length - 1, el));

function matchesAt(c: Complex, k: number, el: El): boolean {
  const { combinator, simples } = c.parts[k]!;
  if (!simples.every(s => (typeof s === 'string' ? el.classes.includes(s.slice(1)) : matches(s.is, el)))) {
    return false;
  }
  if (k === 0) {
    return true;
  }
  if (combinator === '+' || combinator === '~') {
    return (combinator === '+' ? el.before.slice(-1) : el.before).some(sibling => matchesAt(c, k - 1, sibling));
  }
  for (let up = el.parent; up !== null; up = combinator === '>' ? null : up.parent) {
    if (matchesAt(c, k - 1, up)) {
      return true;
    }
  }
  return false;
}

/** The resolved selector list of each rule of `css` that declares `c: 1`, by the at-rules around it. */
function targetSelectors(css: string): Array<{ media: string; list: Complex[] }> {
  const out: Array<{ media: string; list: Complex[] }> = [];
  const open: Array<{ media: string; list: Complex[] | null }> = [{ media: '', list: null }];
  for (const [, text, end] of css.matchAll(/([^{};]*)([{};])/g)) {
    const { media, list } = open[open.length - 1]!;
    const head = text!.trim();
    if (end === '{') {
      open.push(head.startsWith('@') ? { media: media + head, list } : { media, list: nest(parseList(head), list) });
    } else if (end === '}') {
      open.pop();
    } else if (head === 'c: 1' && list !== null) {
      out.push({ media, list });
    }
  }
  return out;
}

/**
 * One fixed forest: every `outer > (aunt, parent > (sibling, el > .b.c.d))` whose first four
 * elements each carry one of a few class sets, and whose `el` is one a header below can name.
 */
const elements: El[] = [];
const sets = [[], ['p'], ['a', 'q'], ['p', 'a', 'q']];
for (const [o, u, p, s] of sets.flatMap(a => sets.flatMap(b => sets.flatMap(c => sets.map(d => [a, b, c, d] as const))))) {
  const outer: El = { classes: o, parent: null, before: [] };
  const aunt: El = { classes: u, parent: outer, before: [] };
  const parent: El = { classes: p, parent: outer, before: [aunt] };
  const sibling: El = { classes: s, parent, before: [] };
  for (const classes of [['b'], ['c'], ['a', 'c'], ['a', 'b'], ['c', 'p'], ['e']]) {
    const el: El = { classes, parent, before: [sibling] };
    const child: El = { classes: ['b', 'c', 'd'], parent: el, before: [] };
    elements.push(el, child);
  }
}

/** The elements `css` gives `c: 1`, as `at-rules#index`. */
function styled(css: string): string[] {
  const rules = targetSelectors(css);
  return elements.flatMap((el, index) =>
    [...new Set(rules.filter(rule => matches(rule.list, el)).map(rule => `${rule.media}#${index}`))]).sort();
}

/* ------------------------------------------------------------------------------- cases */

const extendAll = (extender: string): string => `${extender}:extend(.b all) { q: 1; }`;

/** The header nested output writes for `.p { <own> { c: 1 } <extender>:extend(.b all) {} }`. */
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
  ['an extender of several compounds', '.a .b', '> .c .d', '.a .b,\n  & .a :is(& > .c .d)'],
  ['an extender that writes the &', '.a .b', '& > .c', '.a .b,\n  & .a :is(& > .c)'],
  ['an extender that writes the &, reduced', '.b', '& > .c', '.b,\n  > .c'],
  ['an extender joined to the &', '.a .b', '&.c', '.a .b,\n  & .a &.c'],
  ['an extender under another selector', '.a .b', '.q & .c', '.a .b,\n  & .a :is(.q & .c)'],
  ['a plain extender is left as it was', '.a .b', '.c', '.a :is(.b, .c)']
];

describe('an extender relative to its parent, in nested output', () => {
  for (const [name, own, extender, header] of headers) {
    it(`${name}: ${own} extended by ${extender}`, async () => {
      const source = `.p { ${own} { c: 1; } ${extendAll(extender)} }`;
      const nested = await render(source, 'less', false);
      expect(nested.startsWith(`.p {\n  ${header} {\n    c: 1;\n  }\n`), nested).toBe(true);
      const flat = styled(await render(source, 'less', true));
      expect(flat.length).toBeGreaterThan(0);
      expect(styled(nested)).toEqual(flat);
    });
  }

  it.each<[string, Dialect, string, string]>([
    ['under @media', 'less', `.p { @media print { .a .b { c: 1; } } ${extendAll('> .c')} }`, '& .a :is(& > .c) {'],
    ['a rule with children', 'less', `.p { .a .b { c: 1; .d { c: 1; } } ${extendAll('> .c')} }`, '& .a :is(& > .c) {'],
    ['a parent list', 'less', `.p, .q { .a .b { c: 1; } ${extendAll('> .c')} }`, '& .a :is(& > .c) {'],
    ['an extended parent', 'less', `.p { .a .b { c: 1; } ${extendAll('> .c')} } .q:extend(.p all) {}`, ':is(.p, .q) > .c'],
    ['a deeper target: the parent is not its &', 'less', `.p { .q { .b { c: 1; } } ${extendAll('> .c')} }`, '.b,\n    :is(.p > .c) {'],
    ['a deeper target in a longer selector', 'less', `.p { .q { .a .b { c: 1; } } ${extendAll('+ .c')} }`, '.a :is(.p + .c) {'],
    ['an extender nested deeper', 'less', `.p { .a .b { c: 1; } > .c { ${extendAll('.d')} } }`, '& .a :is(& > .c .d) {'],
    ['a target of several compounds', 'less', '.p { .a .b { c: 1; } > .c:extend(.a .b all) { q: 1; } }', '.a .b,\n  :is(.p > .c) {'],
    ['a target of several compounds, part of the selector', 'less', '.p { .a .b .d { c: 1; } + .c:extend(.a .b all) { q: 1; } }', '.a .b .d,\n  :is(.p + .c) .d {'],
    ['a target of several compounds, plain extender', 'less', '.p { .a .b { c: 1; } } .c:extend(.a .b all) { q: 1; }', '.a .b,\n  .c {'],
    ['an extender list', 'less', '.p { .a .b { c: 1; } > .c, .e { &:extend(.b all); q: 1; } }', '& .a :is(& > .c)'],
    ['a name built on the parent', 'less', `.p { .a .b { c: 1; } ${extendAll('&-c')} }`, '.a :is(.b, .p-c) {'],
    ['a mixin-placed target', 'less', `.m() { .a .b { c: 1; } } .p { .m(); ${extendAll('> .c')} }`, '& .a :is(& > .c) {'],
    ['a mixin-placed extender', 'less', `.m() { ${extendAll('+ .c')} } .p { .b { c: 1; } .m(); }`, '& :is(& + .c) {'],
    ['SCSS @extend', 'scss', '.p { .a .b { c: 1; } > .c { @extend .b; q: 1; } }', '& .a :is(& > .c) {'],
    ['SCSS @extend, sibling', 'scss', '.p { .b { c: 1; } + .c { @extend .b; q: 1; } }', '& :is(& + .c) {'],
    ['Jess $extend', 'jess', '.p { .a .b { c: 1; } ~ .c { $extend .b; q: 1; } }', '& .a :is(& ~ .c) {'],
    ['a target that crosses a child rule', 'less', '.p { > .a { .b { c: 1; } } > .c:extend(.a .b all) { q: 1; } }', '> .a .b,\n  > :is(.p > .c) {']
  ])('%s', async (_name, dialect, source, written) => {
    const nested = await render(source, dialect, false);
    expect(nested).toContain(written);
    if (written.includes('.p-c')) {
      return;
    }
    expect(styled(nested)).toEqual(styled(await render(source, dialect, true)));
  });

  it('splits an exact extender off a target with children, relative to the parent they share', async () => {
    const source = '.p { .b { c: 1; .d { e: 1; } } & > .c:extend(.p .b) { q: 1; } }';
    expect(await render(source, 'less', false)).toBe('.p {\n  .b {\n    c: 1;\n    .d {\n      e: 1;\n    }\n  }\n  > .c {\n    c: 1;\n  }\n  & > .c {\n    q: 1;\n  }\n}\n');
  });
});
