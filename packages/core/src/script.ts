/**
 * What an author's own function takes from `@jesscss/core`, in the compile and
 * in a page: the values module with the constructors, `operate` and `compare`
 * checked. Plain JavaScript has no types to say that `color('red')` is wrong,
 * and has text and numbers where a stylesheet has nodes. The built-ins use the
 * values module itself, so a page that runs only them bundles no check.
 */
import * as V from './value.js';
import type { UnitMode } from './types/modes.js';

export * from './value.js';

/* Each check is in the function that makes it: a bundler drops a function a page does not call. */
function need(ok: boolean, message: string): void {
  if (!ok) {
    throw new TypeError(message);
  }
}

const isNumbers = (value: unknown): boolean => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

/** Text and a number as the value they are, as a function's result is read. */
const read = <T extends V.ValueGroup>(value: T | string | number): T | V.Value =>
  typeof value === 'string' ? V.sniffLiteral(value) : typeof value === 'number' ? V.dimension(value) : value;

export function dimension(...args: Parameters<typeof V.dimension>): V.Dimension {
  need(typeof args[0] === 'number' && (args[1] === undefined || typeof args[1] === 'string'), 'dimension() takes a number and a unit: dimension(4, \'px\').');
  return V.dimension(...args);
}

export function color(rgb: readonly number[], alpha?: number, format?: number, opts?: Parameters<typeof V.color>[3]): V.Color {
  need(isNumbers(rgb) && (alpha === undefined || typeof alpha === 'number'), 'color() takes an array of red, green and blue, and an alpha: color([255, 0, 0], 0.5).');
  const [r = 0, g = 0, b = 0] = rgb;
  return V.color([r, g, b], alpha, format, opts);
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

export function list(...args: Parameters<typeof V.list>): V.List {
  need(Array.isArray(args[0]) && (args[1] === undefined || /^[, /;]$/.test(args[1])), 'list() takes an array and a separator, one of `,` ` ` `/` `;`: list([a, b], \' \').');
  return V.list(...args);
}

export function collection(...args: Parameters<typeof V.collection>): V.Collection {
  need(Array.isArray(args[0]) && args[0].every(entry => entry?.key !== undefined && entry.value !== undefined), 'collection() takes an array of keys and values: collection([{ key: keyword(\'sm\'), value: dimension(4, \'px\') }]).');
  return V.collection(...args);
}

export function operate(op: string, left: V.Value | string | number, right: V.Value | string | number, modes?: V.EvalModes, sassUnits?: boolean): V.Value {
  return V.operate(op, read(left), read(right), modes, sassUnits);
}

export function compare(op: string, left: V.ValueGroup | string | number, right: V.ValueGroup | string | number, unitMode?: UnitMode): boolean {
  return V.compare(op, read(left), read(right), unitMode);
}
