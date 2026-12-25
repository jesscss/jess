import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Compiler } from 'jess';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { moduleCode } from '../src/index.js';
import { computed, exposing, isRuntime, pageElements, plain, resolved, type Runtime, type Values } from './page.js';
import { sheet } from './random-sheets.js';

/*
 * `SHEETS=20000 FROM=1 OUT=file` checks more, and writes what it found: what
 * differs only as a browser would compute it is for a browser to compare.
 *
 * Accepted, as it takes unusual input and changes at most a shade or a quote:
 * - a string that holds its own unescaped quote (`""a b" of 2"`), read back as another string;
 * - a colour computed twice, one step off in a channel, as the first result is read back rounded,
 *   and an equality with such a colour;
 * - white written as `#fff` in one and `#ffffff` in the other.
 * In Chrome, also: `round()` of a half (0.25 to one decimal), and a white computed out of range.
 */
const SHEETS = Number(process.env['SHEETS'] ?? 60);
const FROM = Number(process.env['FROM'] ?? 1);
const OUT = process.env['OUT'];

/** One sheet in this many calls an author's own functions: each of its compiles runs in Deno. */
const OWN = Number(process.env['OWN'] ?? 4);
const CACHE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../node_modules/.cache/random-sheets');

/** One compiler, and so one Deno process, for every sheet; `own.js` is beside this file. */
const compiler = new Compiler();
const FILE = fileURLToPath(new URL('./theme.less', import.meta.url));

/** Each stylesheet of a page, by its place. */
const FILES = [FILE, FILE.replace('.less', '-1.less'), FILE.replace('.less', '-2.less')];
const cssOf = async (source: string): Promise<string> => {
  const { css, errors } = await compiler.renderToResult({ filePath: FILE, source, language: 'less' });
  if (errors[0] !== undefined) {
    throw errors[0];
  }
  return css;
};

afterAll(() => compiler.dispose());

afterEach(() => {
  vi.unstubAllGlobals();
});

const declarations = (css: string): readonly string[] => css.split('\n').filter(line => line.includes(': ')).map(line => line.trim().replace(/;$/, ''));
const message = (error: unknown): string => error instanceof Error ? error.message : String(error);
const valueOf = (declaration: string): string => declaration.slice(declaration.indexOf(': ') + 2);

/** What a CSS form writes, which only a browser computes. */
const isForm = (value: string): boolean => /\b(?:calc|round|rem|sign|abs|clamp|color-mix|rgb|hsl|min|max|sqrt|pow)\(/.test(value);

/** The page reads an exposed variable's compiled value back from its CSS, which holds ten digits. */
const NUMBER = /\d+\.\d+/g;
const same = (left: string, right: string): boolean => {
  const others = right.match(NUMBER) ?? [];
  return left === right || (left.replace(NUMBER, '#') === right.replace(NUMBER, '#') && (left.match(NUMBER) ?? []).every((text, i) => Math.abs(Number(text) - Number(others[i])) < 1e-6));
};

it('a page holds what a compile of the same values writes', async () => {
  const counts = { modules: 0, sheets: 0, sets: 0, compared: 0, equal: 0, forBrowser: 0, mismatches: 0, pageThrew: 0, refused: 0, invalid: 0 };
  const refusals: Record<string, number> = {};
  const found: object[] = [];
  fs.mkdirSync(CACHE, { recursive: true });
  for (let seed = FROM; seed < FROM + SHEETS; seed++) {
    const own = seed % OWN === 0;
    const { values, bodies: rules, zeros, steps } = sheet(seed, own);
    const bodies = rules.map(rule => own ? `@use "./own.js";\n${rule}` : rule);
    const source = bodies.map(body => exposing(values, body)).join('\n/* another stylesheet */\n');
    const fresh = (now: Values): Promise<string[]> => Promise.all(bodies.map(body => cssOf(plain({ ...values, ...now }, body))));
    let known: string[];
    try {
      known = await fresh({});
    } catch {
      counts.invalid++;
      continue;
    }
    const sheets = await Promise.all(bodies.map((body, i) => compiler.renderToResult({ filePath: FILES[i]!, source: exposing(values, body), language: 'less' })));
    const error = sheets.flatMap(({ errors }) => errors)[0];
    if (error !== undefined || sheets.some(({ runtime }) => runtime === undefined)) {
      const reason = `${error?.code ?? ''} ${(error?.reason ?? 'no runtime').replace(/[@$]\w+/g, '@x').replace(/`[^`]*`/g, '`…`')}`;
      refusals[reason] = (refusals[reason] ?? 0) + 1;
      counts.refused++;
      found.push({ kind: 'refused', seed, reason, detail: error?.reason, source });
      continue;
    }
    counts.sheets++;
    const mismatch = (what: string, page: string, compile: string | undefined): void => {
      counts.mismatches++;
      found.push({ kind: 'mismatch', seed, what, page, compile, source });
    };
    const compareOne = (page: string, compile: string, what: string): void => {
      const theirs = declarations(compile);
      const ours = declarations(page);
      if (theirs.length !== ours.length) {
        mismatch(what, page, compile);
        return;
      }
      ours.forEach((mine, i) => {
        counts.compared++;
        if (same(mine, theirs[i]!)) {
          counts.equal++;
        } else if (isForm(valueOf(mine))) {
          counts.forBrowser++;
          found.push({ kind: 'browser', seed, what, page: valueOf(mine), compile: valueOf(theirs[i]!), source });
        } else {
          mismatch(what, mine, theirs[i]);
        }
      });
    };

    /** Every stylesheet of the page but one not loaded yet, whose CSS is not there either. */
    const compare = (properties: Values, compile: readonly string[], what: string, loaded = sheets.length): void =>
      sheets.slice(0, loaded).forEach(({ css }, i) => compareOne(resolved(css, properties), compile[i]!, `${what}, in stylesheet ${i + 1}`));

    /* A form is left to a browser, so that each stylesheet holds a variable alike is asked of what they say. */
    const holds = sheets.map(({ runtime }) => JSON.stringify([[...runtime!.ratios].sort(), Object.entries({ ...runtime!.zeros, ...runtime!.units }).filter(([, unit]) => unit !== '').sort()]));
    holds.filter(each => each !== holds[0]).forEach(each => mismatch('what a variable holds', each, holds[0]));
    compare({}, known, 'nothing given');
    const { root, card } = pageElements();
    const load = async (i: number, runtime = sheets[i]!.runtime): Promise<Runtime> => {
      const file = path.join(CACHE, `${process.pid}-${counts.modules++}.mjs`);
      fs.writeFileSync(file, moduleCode('', runtime));
      try {
        const module: unknown = await import(pathToFileURL(file).href);
        if (!isRuntime(module)) {
          throw new Error('no runtime');
        }
        return module;
      } finally {
        fs.rmSync(file);
      }
    };

    /* The last of several is loaded after the first `set()` on every other page, as a lazy route's is. */
    const late = sheets.length > 1 && seed % 2 === 0;
    const pages: Runtime[] = [];
    while (pages.length < sheets.length - Number(late)) {
      pages.push(await load(pages.length));
    }
    let onRoot: Values = {};
    let onCard: Values = {};
    for (const [index, { given, child }] of steps.entries()) {
      const meant = Object.fromEntries(Object.entries(given).map(([name, text]) => [name, text === '0' ? zeros[name] ?? text : text]));
      const now = { ...onRoot, ...onCard, ...meant };
      let next: string[];
      try {
        next = await fresh(now);
      } catch {
        counts.invalid++;
        break;
      }
      const by = (seed + index) % pages.length;
      const what = `${JSON.stringify(given)}${child ? ' on a child' : ''} by ${by + 1} after ${JSON.stringify({ ...onRoot, ...onCard })}`;
      try {
        pages[by]!.set(given, child ? card : root);
      } catch (error) {
        counts.pageThrew++;
        found.push({ kind: 'threw', seed, what, error: message(error), source });
        break;
      }
      counts.sets++;
      if (child) {
        onCard = { ...onCard, ...meant };
      } else {
        onRoot = { ...onRoot, ...meant };
      }
      compare(computed(card), next, what, pages.length);
      if (pages.length < sheets.length) {
        pages.push(await load(pages.length));
        compare(computed(card), next, `loaded after ${what}`);
      }
    }

    /* The next page is another page: what takes this one's stylesheets' places there exposes nothing. */
    for (const [i, { runtime }] of sheets.entries()) {
      await load(i, { ...runtime!, keys: {}, ratios: [], derived: { none: { join: [''] } } });
    }
  }
  if (OUT !== undefined) {
    fs.writeFileSync(OUT, JSON.stringify({ counts, refusals, found }));
  }
  expect(found.filter(each => 'kind' in each && each.kind === 'mismatch')).toEqual([]);
  expect(counts.sheets).toBeGreaterThan(SHEETS / 10);
}, 3_600_000);
