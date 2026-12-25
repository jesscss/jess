import { coerceNamedColorKeyword, HEX, isValueGroupArray, makeAny, makeColorRgb, makeDimension, makeList, makeQuoted, type Any, type Color, type Dimension, type List, type Quoted, type Value, type ValueGroup } from '@jesscss/core/value';
import * as tree from './value-nodes.js';

/*
 * One value to a Less 4 tree node and back: the code a script's function is
 * called with in the compile (`values.ts`) and in a page (`page.ts`), so both
 * give it the same arguments and read its result the same way. Nothing here
 * may import the compiler.
 */

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const quoteOf = (quote: unknown): '"' | '\'' => (quote === '\'' ? '\'' : '"');

/** Makes `target[key]` on its first read: most plugins never read a list's items or a map's declarations. */
export const lazily = <T extends object>(target: T, key: string, make: () => unknown[]): T => {
  const settle = (value: unknown): void => {
    Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true });
  };
  return Object.defineProperty(target, key, {
    enumerable: true,
    configurable: true,
    get() {
      const made = make();
      settle(made);
      return made;
    },
    set: settle
  });
};

/** A number a function gave with no CSS spelling, or something that could not be data: `why`, as {@link checkedResult} says it. */
class NoSpelling extends Error {
  constructor(readonly why: string) {
    super(`A value ${why}.`);
  }
}

/** `value`, refused when it is NaN or infinite: NaN would otherwise read as a declined call or a dropped declaration. */
export function finite(value: number): number {
  if (!Number.isFinite(value)) {
    throw new NoSpelling(`is ${value}, which has no CSS spelling`);
  }
  return value;
}

/** Refuses a script's own data that no CSS value could be made of: a BigInt, a cycle, or a number in it with no spelling. */
export function plainData(value: unknown): void {
  if (typeof value === 'number') {
    finite(value);
  }
  if (typeof value !== 'bigint' && !isRecord(value)) {
    return;
  }
  try {
    JSON.stringify(value, (_key, item: unknown) => typeof item === 'number' ? finite(item) : item);
  } catch (err) {
    throw err instanceof NoSpelling ? err : new NoSpelling('is not JSON-serializable');
  }
}

/** A function's result, converted by `convert`, or an error saying why `what` has no CSS value. */
export function checkedResult<T>(what: string, convert: () => T): T {
  try {
    return convert();
  } catch (err) {
    throw err instanceof NoSpelling ? new Error(`Result for ${what} ${err.why}.`) : err;
  }
}

type Node = Record<string, unknown>;
type ToNode = (value: ValueGroup) => unknown;

/**
 * One kind of value as a node, and how the nodes it makes, by their type, are
 * read back. A page's module names the kinds its functions are given, so it
 * bundles no others.
 */
export interface NodeKind<V extends ValueGroup = Value> {
  /** What an author calls one. */
  readonly is: string;
  readonly node: (value: V, item: ToNode) => unknown;
  readonly value?: Readonly<Record<string, (node: Node, reading: Reading) => ValueGroup | undefined>>;
}

/** By a value's type; `Group` for a space list, and `Text` for any type not named. */
export type NodeKinds = {
  readonly Dimension?: NodeKind<Dimension>;
  readonly Color?: NodeKind<Color>;
  readonly Quoted?: NodeKind<Quoted>;
  readonly Any?: NodeKind<Any>;
  readonly Keyword?: NodeKind;
  readonly List?: NodeKind<List>;
  readonly Group?: NodeKind<readonly ValueGroup[]>;
  readonly Text?: NodeKind;
};

/** A dimension's unit: text, or a `tree.Unit`. */
const unitText = (unit: unknown): string =>
  typeof unit === 'string' ? unit : isRecord(unit) && Array.isArray(unit.numerator) ? unit.numerator.join('*') : '';

const dimensionValue = ({ value, unit }: Node): ValueGroup | undefined =>
  typeof value === 'number' ? makeDimension(finite(value), unitText(unit)) : undefined;

export const dimensionKind: NodeKind<Dimension> = {
  is: 'a number',
  node: ({ number, unit }) => new tree.Dimension(number, unit),
  value: { Dimension: dimensionValue }
};

const colorNode = ({ rgb, alpha, bytes }: Color): unknown => new tree.Color(rgb, alpha, bytes);

const colorValue = ({ rgb, alpha, originalForm }: Node): ValueGroup | undefined => {
  if (!Array.isArray(rgb)) {
    return undefined;
  }
  const [r = 0, g = 0, b = 0] = rgb.map(channel => finite(Number(channel)));
  return makeColorRgb([r, g, b], typeof alpha === 'number' ? finite(alpha) : 1, HEX, typeof originalForm === 'string' ? { src: originalForm } : undefined);
};

export const colorKind: NodeKind<Color> = { is: 'a colour', node: colorNode, value: { Color: colorValue } };

/*
 * An empty quote character is less.js's raw-text spelling (bootstrap's
 * escape-svg returns `new tree.Quoted('', str)`); it must not be re-quoted.
 */
const quotedValue = ({ value, quote, escaped }: Node): ValueGroup | undefined =>
  typeof value !== 'string' || quote === '' ? undefined : escaped === true ? makeAny(value, quoteOf(quote)) : makeQuoted(value, quoteOf(quote), false);

export const quotedKind: NodeKind<Quoted> = {
  is: 'a string in quotes',
  node: ({ quote, value, escaped }) => new tree.Quoted(quoteOf(quote), value, escaped),
  value: { Quoted: quotedValue }
};

const textNode = ({ bytes }: Value): unknown => new tree.Anonymous(bytes);

/** An escaped string (`~"…"`, `e()`) is an escaped Quoted to a 4.x plugin. */
export const anyKind: NodeKind<Any> = {
  is: 'unquoted text',
  node: value => value.escapedQuote === '' ? textNode(value) : new tree.Quoted(quoteOf(value.escapedQuote), value.bytes, true),
  value: { Quoted: quotedValue }
};

/** A named colour (`white`) is a Color to a Less 4.x plugin (`{ rgb: [r, g, b] }`). */
export const wordKind: NodeKind = {
  is: 'a word',
  node: (value) => {
    const color = coerceNamedColorKeyword(value);
    return color.type === 'Color' ? colorNode(color) : new tree.Keyword(value.bytes);
  },
  value: { Color: colorValue }
};

const filled = <T extends tree.Value>(list: T, values: readonly ValueGroup[], item: ToNode): T => lazily(list, 'value', () => values.map(item));

export const listKind: NodeKind<List> = {
  is: 'a list',
  node: (value, item) => value.sep === ',' || value.sep === '/' ? filled(new tree.Value([], value.sep), value.value, item) : textNode(value),
  value: { Value: ({ value, separator }, reading) => Array.isArray(value) ? makeList(itemsOf(value, reading), tree.listSeparator(separator)) : undefined }
};

export const groupKind: NodeKind<readonly ValueGroup[]> = {
  is: 'a list with spaces',
  node: (value, item) => filled(new tree.Expression([]), value, item),
  value: { Expression: ({ value }, reading) => Array.isArray(value) ? itemsOf(value, reading) : undefined }
};

export const textKind: NodeKind = { is: 'other CSS', node: textNode };

/** `value` as the node a script's function, `name` in an error, reads. */
export function nodeOf(value: ValueGroup, kinds: NodeKinds, item: ToNode, name?: string): unknown {
  const taken = <T>(kind: T | undefined): T => kind ?? noKind(kinds, name);
  if (isValueGroupArray(value)) {
    return taken(kinds.Group).node(value, item);
  }
  switch (value.type) {
    case 'Dimension': return taken(kinds.Dimension).node(value, item);
    case 'Color': return taken(kinds.Color).node(value, item);
    case 'Quoted': return taken(kinds.Quoted).node(value, item);
    case 'Any': return taken(kinds.Any).node(value, item);
    case 'Keyword':
    case 'Bool':
    case 'Arithmetic':
    case 'FunctionCall': return taken(kinds.Keyword).node(value, item);
    case 'List': return taken(kinds.List).node(value, item);
    default: return taken(kinds.Text).node(value, item);
  }
}

/** A page has only the kinds its stylesheet gives the function. */
function noKind(kinds: NodeKinds, name = 'the function'): never {
  throw new TypeError(`${name}() was compiled with ${Object.values<Pick<NodeKind, 'is'>>(kinds).map(({ is }) => is).join(' or ')} here, so give one.`);
}

/** How a result is read: `read` types its text, `refuse` answers what has no value, `standsFor` gives the value of an object that only stands for one. */
export interface Reading {
  readonly kinds: NodeKinds;
  readonly read: (text: string) => Value;
  readonly refuse: (node: Node, what: string) => ValueGroup;
  readonly standsFor?: (node: Node) => ValueGroup | undefined;
}

/** A node, or a plain object of a node's shape, as one CSS value. */
export function valueOfNode(node: Node, reading: Reading): ValueGroup {
  for (const { value: read } of Object.values<Pick<NodeKind, 'value'>>(reading.kinds)) {
    const value = read?.[String(node.type)]?.(node, reading);
    if (value !== undefined) {
      return value;
    }
  }
  const text = textOf(node);
  return text === undefined ? reading.refuse(node, 'an object that is not a tree node') : reading.read(text);
}

/** What a script put in a list, or a plugin returned: a node, an array, a script value. */
export function valueOfItem(value: unknown, reading: Reading): ValueGroup {
  if (Array.isArray(value)) {
    /* A script's own array is a comma list, as JavaScript writes one: a missing item is empty, and one item is itself. */
    const items = itemsOf(Array.from<unknown, unknown>(value, item => item ?? ''), reading);
    return items.length > 1 ? makeList(items, ',') : items[0] ?? makeAny('');
  }
  if (typeof value === 'number') {
    return makeDimension(finite(value));
  }

  /* A script's string never passed through a parser: it is typed by its text, its only fact. */
  return isRecord(value) ? reading.standsFor?.(value) ?? valueOfNode(value, reading) : reading.read(String(value));
}

const itemsOf = (values: readonly unknown[], reading: Reading): ValueGroup[] => Array.from(values, item => valueOfItem(item, reading));

/** The CSS text of a node with no value of its own (`tree.Call`, `tree.URL`), or of a plugin's own object; `undefined` when it has none. */
function textOf(node: Node): string | undefined {
  if (typeof node.value === 'string' && (node.type === 'Quoted' || node.type === 'Anonymous' || !tree.writesCSS(node))) {
    return node.value;
  }
  if (tree.writesCSS(node)) {
    return String(node.toCSS());
  }
  const primitive: unknown = node.valueOf();
  const text = String(isRecord(primitive) ? node : primitive);
  return text.startsWith('[object ') ? undefined : text;
}
