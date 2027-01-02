/**
 * The Less docs pages, executed: each ```less example that is followed by the
 * ```css it gives, and each function page's "Example:" with its "Output:". The
 * migration guides have a test of their own (`migration-docs.test.ts`).
 *
 * `<!-- v5-example {options} -->` before a css block compiles it with those
 * options (`collapseNesting`, `math`); without one, the default options give it.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Compiler } from '../src/index.js';

const DOCS = new URL('../../docs/docs-content/docs/less/', import.meta.url);

/* Examples a single compile cannot give. */
const SKIPPED: [RegExp, string][] = [
  [/@import|@plugin|@use "\.|@compose/, 'reads another file'],
  [/^(?:image-size|image-width|image-height|data-uri)\(/, 'reads an image'],
  [/`/, 'needs JavaScript turned on']
];

/* What a page says and the code does not do yet, with the ruling (as in `migration-docs.test.ts`). */
const DRIFT: [RegExp, string][] = [
  [/link:hover:visited/, 'X6: the order of pseudo-classes is significant to extend']
];

interface Example { at: number; input: string; output: string; options: string }

/* A function call a page shows alone, and its value, as a declaration. */
const declared = (value: string): string => `.a { v: ${value.replace(/;?\s*(?:\/\/.*)?$/, '')}; }`;

/* Whitespace and comments aside; strings are compared as written. */
const normal = (css: string): string => css
  .replace(/("(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*')|\/\*[^]*?\*\//g, (_, string = '') => string)
  .replace(/("(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*')|\s+/g, (_, string = ' ') => string)
  .replace(/("(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\[^])*')| ?([{};,>]) ?|(:) /g, (_, string, mark, colon) => string ?? mark ?? colon)
  .replace(/;\}/g, '}').trim();

/* The file the pages name; the names `@expose` generates hold a key for its path. */
const FILE = fileURLToPath(new URL('../theme.less', import.meta.url));

function examples(text: string): Example[] {
  const found: Example[] = [];
  const line = (at: number): number => text.slice(0, at).split('\n').length;
  for (const m of text.matchAll(/Example(?: #\d)?: `([^`]+)`\s+Output(?: #\d)?: `([^`]+)`/g)) {
    found.push({ at: line(m.index), input: declared(m[1]!), output: declared(m[2]!), options: '{}' });
  }
  let input: string | undefined;
  let end = 0;
  let given = false;
  for (const m of text.matchAll(/^```+(\w*)[^\n]*\n([^]*?)^```+$/gm)) {
    const between = text.slice(end, m.index);
    end = m.index + m[0].length;
    if (m[1] === 'less') {
      input = m[2]!;
      given = false;
    } else if (input !== undefined && (/^#/m.test(between) || (m[1] !== 'css' && m[1] !== ''))) {
      input = undefined;
    } else if (input !== undefined) {
      const marked = /v5-example\s*(\{.*\})/.exec(between)?.[1];
      if (marked === undefined && given) {
        input = undefined;
        continue;
      }
      given = true;
      const options = marked ?? '{}';
      const calls = input.trim().split('\n');
      if (calls.every(call => /^[a-z%][\w-]*\(.*\)\s*;?\s*(?:\/\/.*)?$/.test(call))) {
        const values = m[2]!.trim().split('\n');
        calls.forEach((call, i) => found.push({ at: line(m.index) + 1 + i, input: declared(call), output: declared(values[i] ?? ''), options }));
      } else {
        found.push({ at: line(m.index), input, output: m[2]!, options });
      }
    }
  }
  return found;
}

const pages = readdirSync(DOCS, { recursive: true, encoding: 'utf8' })
  .filter(name => name.endsWith('.md') && !name.endsWith('migrating-to-v5.md')).sort()
  .map(name => ({ name, found: examples(readFileSync(new URL(name, DOCS), 'utf8')) })).filter(page => page.found.length > 0);

async function compile(source: string, options: string): Promise<string> {
  const { collapseNesting, math, ...unknown }: { collapseNesting?: 'native' | 'compact' | 'concat'; math?: 'always' | 'parens' } = JSON.parse(options);
  expect(unknown, 'options this test does not pass on').toEqual({});
  const result = await new Compiler({ compile: math === undefined ? {} : { mathMode: math }, output: { collapseNesting: collapseNesting ?? false } })
    .renderToResult({ source, filePath: FILE, language: 'less' }, { suppressWarnings: true });
  return result.errors.length > 0 ? `${result.errors[0]!.message}: ${result.errors[0]!.reason}` : result.css;
}

describe.each(pages)('docs page $name', ({ found }) => {
  for (const { at, input, output, options } of found) {
    const title = `line ${at}: ${input.replace(/\s+/g, ' ').trim().slice(0, 80)}`;
    const skipped = SKIPPED.find(([test]) => test.test(input.replace('.a { v: ', '')));
    if (skipped !== undefined) {
      it.skip(`${title} (${skipped[1]})`);
    } else {
      (DRIFT.some(([test]) => test.test(input)) ? it.fails : it)(title, async () => {
        expect(normal(await compile(input, options))).toBe(normal(output));
      });
    }
  }
});
