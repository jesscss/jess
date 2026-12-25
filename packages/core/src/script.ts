/**
 * What an author's own function takes from `@jesscss/core`, in the compile and
 * in a page: the values module with the constructors, `operate` and `compare`
 * checked. Plain JavaScript has no types to say that `color('red')` is wrong,
 * and has text and numbers where a stylesheet has nodes. The built-ins use the
 * values module itself, so a page that runs only them bundles no check.
 */
import * as V from './value.js';
import { ListValueNode } from './ast/node-ctors.js';
import type { UnitMode } from './types/modes.js';

export * from './value.js';

/* Each check is in the function that makes it: a bundler drops a function a page does not call. */
function need(ok: boolean, message: string): void {
  if (!ok) {
    throw new TypeError(message);
  }
}

const isNumbers = (value: unknown): boolean => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

/** Text and a number as the value they are, as a function's result is read. Text with no CSS unit, `2xl`, is a word. */
function read<T extends V.ValueGroup>(value: T | string | number): T | V.Value {
  if (typeof value === 'number') {
    return V.dimension(value);
  }
  if (typeof value !== 'string') {
    need(value !== null && value !== undefined, 'A value is missing: give a node, text or a number.');
    return value;
  }
  const node = V.sniffLiteral(value);
  return node.type === 'Dimension' && node.unit !== '' && !V.isCssUnit(node.unit) ? V.keyword(value) : node;
}

export function dimension(number: number, unit?: string | null): V.Dimension {
  need(typeof number === 'number' && typeof (unit ?? '') === 'string', 'dimension() takes a number and a unit: dimension(4, \'px\').');
  return V.dimension(number, unit ?? '');
}

export function color(rgb: readonly number[], alpha?: number | null, format?: number, opts?: Parameters<typeof V.color>[3]): V.Color {
  need(isNumbers(rgb) && typeof (alpha ?? 1) === 'number', 'color() takes an array of red, green and blue, and an alpha: color([255, 0, 0], 0.5).');
  const [r = 0, g = 0, b = 0] = rgb;
  return V.color([r, g, b], alpha ?? 1, format, opts);
}

export function quoted(...args: Parameters<typeof V.quoted>): V.Quoted {
  need(typeof args[0] === 'string', 'quoted() takes text: quoted(\'Arial\').');
  return V.quoted(...args);
}

export function keyword(...args: Parameters<typeof V.keyword>): V.Keyword {
  need(typeof args[0] === 'string', 'keyword() takes text: keyword(\'auto\').');
  return V.keyword(...args);
}

export function any(...args: Parameters<typeof V.any>): V.Any {
  need(typeof args[0] === 'string', 'any() takes text: any(\'a b\').');
  return V.any(...args);
}

/** One of a list's items: a node, text, a number, or an array of these, which is a comma-separated list. */
export type ListItem = V.ValueGroup | string | number | readonly ListItem[];

/** An item's CSS text. */
function textOf(item: ListItem): string {
  need(item !== null && item !== undefined, 'A value is missing: give a node, text or a number.');
  return Array.isArray(item) ? item.map(textOf).join(', ') : typeof item === 'object' && 'raw' in item ? item.raw : String(item);
}

/**
 * Text, numbers and arrays among the items stay as given: they are read once,
 * with the rest of what the function returns, so a page's `list()` bundles no reader.
 */
export function list(items: readonly ListItem[], separator?: V.List['sep'] | null): V.List {
  need(Array.isArray(items) && /^[, /;]$/.test(separator ?? ','), 'list() takes an array and a separator, one of `,` ` ` `/` `;`: list([a, b], \' \').');
  const sep = separator ?? ',';
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- `scriptResult` types what is not a node yet
  return new ListValueNode(items as V.ValueGroup[], sep, false, items.map(textOf).join(V.sepGlue(sep)));
}

export function collection(...args: Parameters<typeof V.collection>): V.Collection {
  need(Array.isArray(args[0]) && args[0].every(entry => (entry?.key ?? null) !== null && (entry.value ?? null) !== null), 'collection() takes an array of keys and values: collection([{ key: keyword(\'sm\'), value: dimension(4, \'px\') }]).');
  return V.collection(...args);
}

export function operate(op: string, left: V.Value | string | number, right: V.Value | string | number, modes?: V.EvalModes, sassUnits?: boolean): V.Value {
  return V.operate(op, read(left), read(right), modes, sassUnits);
}

export function compare(op: string, left: V.ValueGroup | string | number, right: V.ValueGroup | string | number, unitMode?: UnitMode): boolean {
  return V.compare(op, read(left), read(right), unitMode);
}
