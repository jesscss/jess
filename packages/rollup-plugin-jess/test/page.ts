import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import nodeResolve from '@rollup/plugin-node-resolve';
import { Compiler } from 'jess';
import * as rollup from 'rollup';
import { vi } from 'vitest';
import jess from '../src/index.js';

export type Values = Readonly<Record<string, string>>;
type Runtime = { vars: (values: Values) => Values; set: (values: Values, target?: PageElement) => void };

const isRuntime = (module: unknown): module is Runtime =>
  typeof module === 'object' && module !== null && 'vars' in module && typeof module.vars === 'function' && 'set' in module && typeof module.set === 'function';

export const compiled = async (source: string, language: string): Promise<string> => {
  const { css, errors } = await new Compiler().renderToResult({ filePath: `theme.${language}`, source, language });
  if (errors[0] !== undefined) {
    throw errors[0];
  }
  return css;
};

/** The bundled page module of a stylesheet, its CSS, its code and the modules bundled in it. */
export async function page(source: string, language = 'less'): Promise<Runtime & { css: string; code: string; modules: readonly string[] }> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-plugin-jess-'));
  try {
    const input = path.join(directory, `theme.${language}`);
    fs.writeFileSync(input, source);
    const bundle = await rollup.rollup({ input, plugins: [nodeResolve(), jess()] });
    const { output } = await bundle.generate({ format: 'es' });
    const css = output.find(item => item.type === 'asset');
    const file = path.join(directory, 'theme.mjs');
    fs.writeFileSync(file, output[0].code);
    const module: unknown = await import(file);
    if (css?.type !== 'asset' || !isRuntime(module)) {
      throw new Error('no runtime');
    }
    return { vars: module.vars, set: module.set, css: String(css.source), code: output[0].code, modules: Object.entries(output[0].modules).flatMap(([id, { renderedLength }]) => renderedLength > 0 ? [id] : []) };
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
  const next = css.replace(/var\((--[\w-]+), ((?:[^()]|\([^()]*\))*)\)/g, (_match, name: string, fallback: string) => properties[name] ?? fallback);
  return next === css ? css : resolved(next, properties);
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
  const read = vi.fn((target: PageElement) => ({ getPropertyValue: (name: string) => computed(target)[name] ?? '' }));
  vi.stubGlobal('document', { documentElement: root });
  vi.stubGlobal('getComputedStyle', read);
  return { root, card: element(root), read };
}
