import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import nodeResolve from '@rollup/plugin-node-resolve';
import { Compiler } from 'jess';
import * as rollup from 'rollup';
import { expect, vi } from 'vitest';
import jess from '../src/index.js';

export type Values = Readonly<Record<string, string>>;
export type Runtime = { vars: (values: Values) => Values; set: (values: Values, target?: PageElement) => void; modifyVars: (values: Readonly<Record<string, string | number>>, target?: PageElement) => void };

export const isRuntime = (module: unknown): module is Runtime =>
  typeof module === 'object' && module !== null && 'vars' in module && typeof module.vars === 'function' && 'set' in module && typeof module.set === 'function'
  && 'modifyVars' in module && typeof module.modifyVars === 'function';

/** The author's functions tests call as `@own`, from beside a stylesheet in this folder. */
export const OWN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'own.js');

const compiler = new Compiler();

export const compiled = async (source: string, language: string): Promise<string> => {
  const { css, errors } = await compiler.renderToResult({ filePath: path.join(path.dirname(OWN), `theme.${language}`), source, language });
  if (errors[0] !== undefined) {
    throw errors[0];
  }
  return css;
};

/** The bundled page module of a stylesheet, beside `files` and `own.js`, its CSS, its code and the modules bundled in it. */
export async function page(source: string, language = 'less', files: readonly (readonly [string, string])[] = []): Promise<Runtime & { css: string; code: string; modules: readonly string[] }> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-plugin-jess-'));
  try {
    const input = path.join(directory, `theme.${language}`);
    fs.writeFileSync(input, source);
    fs.copyFileSync(OWN, path.join(directory, 'own.js'));
    for (const [name, text] of files) {
      fs.mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
      fs.writeFileSync(path.join(directory, name), text);
    }
    const bundle = await rollup.rollup({ input, plugins: [nodeResolve(), jess()] });
    const { output } = await bundle.generate({ format: 'es' });
    const css = output.find(item => item.type === 'asset');
    const file = path.join(directory, 'theme.mjs');
    fs.writeFileSync(file, output[0].code);
    const module: unknown = await import(file);
    if (css?.type !== 'asset' || !isRuntime(module)) {
      throw new Error('no runtime');
    }
    return { vars: module.vars, set: module.set, modifyVars: module.modifyVars, css: String(css.source), code: output[0].code, modules: Object.entries(output[0].modules).flatMap(([id, { renderedLength }]) => renderedLength > 0 ? [id] : []) };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

export const plain = (values: Values, body: string): string =>
  `@use "#less";\n${Object.entries(values).map(([name, value]) => `@${name}: ${value};\n`).join('')}${body}`;

/** The stylesheet `body` with `@expose` naming each of `values`. */
export const exposing = (values: Values, body: string): string => `@expose ${Object.keys(values).join(', ')};\n${plain(values, body)}`;

/** `css` as the browser resolves it on an element holding `properties`. */
export function resolved(css: string, properties: Values): string {
  const start = css.search(/var\(--[\w-]+, /);
  if (start < 0) {
    return css;
  }
  const comma = css.indexOf(', ', start);
  let end = comma;
  for (let depth = 1; depth > 0; end++) {
    depth += css[end] === '(' ? 1 : css[end] === ')' ? -1 : 0;
  }
  return css.slice(0, start) + resolved(`${properties[css.slice(start + 4, comma)] ?? css.slice(comma + 2, end - 1)}${css.slice(end)}`, properties);
}

/** An element of a page as `set()` sees one: its inline style, and what it inherits. */
export interface PageElement {
  readonly parent: PageElement | undefined;
  readonly own: Map<string, string>;
  readonly style: { getPropertyValue: (name: string) => string; setProperty: (name: string, value: string) => void };
}

export function element(parent?: PageElement): PageElement {
  const own = new Map<string, string>();
  return { parent, own, style: { getPropertyValue: name => own.get(name) ?? '', setProperty: (name, value) => void own.set(name, value) } };
}

/** The custom properties an element computes: its own over those it inherits, each `var()` resolved where it is set. */
export function computed({ parent, own }: PageElement): Values {
  const properties = { ...parent === undefined ? {} : computed(parent), ...Object.fromEntries(own) };
  return { ...properties, ...Object.fromEntries(Array.from(own, ([name, value]) => [name, resolved(value, properties)])) };
}

/** A page: its root and an element inside it. `getComputedStyle` reads a page's elements. */
export function pageElements(): { root: PageElement; card: PageElement; read: ReturnType<typeof vi.fn> } {
  const root = element();
  const card = element(root);
  const read = vi.fn((target: PageElement) => ({ getPropertyValue: (name: string) => computed(target)[name] ?? '' }));
  vi.stubGlobal('document', { documentElement: root, querySelectorAll: () => [root, card].filter(({ own }) => own.size > 0) });
  vi.stubGlobal('getComputedStyle', read);
  return { root, card, read };
}

/**
 * `body` over `values`, exposed: the page holds what a compile of the new values
 * writes, for the values it compiled, for each of `given`, and for each set in
 * turn, with another stylesheet of the same variables on the page.
 */
export async function follows(body: string, values: Values, given: readonly Values[], read: (css: string) => string | Promise<string> = css => css): Promise<void> {
  const { vars, set, css } = await page(exposing(values, body));
  const other = await page(exposing(values, `.other { v: "x"; }\n${body}`));
  const fresh = (now: Values, of = body): Promise<string> => compiled(plain({ ...values, ...now }, of), 'less');
  expect(css).toContain('var(--');
  expect(await read(resolved(css, {}))).toBe(await fresh({}));
  for (const now of given) {
    expect(await read(resolved(css, vars(now))), JSON.stringify(now)).toBe(await fresh(now));
  }
  pageElements();
  const target = element();
  let now: Values = {};
  for (const each of given) {
    now = { ...now, ...each };
    set(each, target);
    other.set(each, target);
    expect(await read(resolved(css, computed(target))), `${JSON.stringify(each)} in turn`).toBe(await fresh(now));
  }
}
