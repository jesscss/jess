import { HEX, toHex } from './color.js';
import { asValueNode, CollectionValueNode, ColorValueNode, ListValueNode, VALUE_NODE } from './node-ctors.js';
import { serializeEntries } from './serialize-value.js';
import { emitValue, isValueGroupArray, joinGroup, sepGlue, type CollectionEntry, type Color, type List, type ListSeparator, type Value, type ValueGroup } from './value-eval.js';
import { makeAny, makeBool, makeDimension, makeKeyword, makeQuoted, NULL } from './value-factory.js';

/*
 * What a script's own function is given and returns, in the compile and in a
 * page (owner 2026-12-25): the nodes `dimension()`, `color()`, `list()` and the
 * other constructors make, the same from `.less`, `.scss` and `.jess`.
 */

/** Whether a constructor made `value`, so its text says what its fields do. An object a script wrote or spread is read by its fields. */
const isMade = (value: object): value is Value => VALUE_NODE in value;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isSeparator = (value: unknown): value is ListSeparator => value === ',' || value === ' ' || value === '/' || value === ';';

/** A list written from its items' own text, so a page bundles no writer for what none of them is. */
const listOf = (items: readonly ValueGroup[], sep: ListSeparator = ','): List => new ListValueNode(items, sep, false, joinGroup(items, sepGlue(sep), emitValue));

const withItems = (list: List, items: readonly ValueGroup[]): List => new ListValueNode(items, list.sep, list.selector, list.bytes);

/**
 * `value` as a function is given it: a space-separated group is a list like any
 * other, its `sep` a space, and `read` gives each item. A page's module writes
 * some nodes as plain data, which are made nodes here.
 */
export function scriptArgument(value: ValueGroup, read: (value: Value) => Value): ValueGroup {
  const item = (each: ValueGroup): ValueGroup => scriptArgument(each, read);
  if (isValueGroupArray(value)) {
    return listOf(value.map(item), ' ');
  }
  if (value.type === 'List') {
    return withItems(value, value.value.map(item));
  }
  const made: boolean = isMade(value);
  return read(made ? value : value.type === 'Any' ? makeAny(value.bytes, value.escapedQuote, value.groups) : asValueNode(value));
}

/**
 * What the function `name` returned as a stylesheet value: a node, text, a number,
 * a boolean, nothing, or an array of these, which is a comma-separated list.
 * `read` types text, which no parser saw.
 */
export function scriptResult(value: unknown, name: string, read: (text: string) => Value): ValueGroup {
  if (value === null || value === undefined) {
    return NULL;
  }
  if (typeof value === 'string') {
    return read(value);
  }
  if (typeof value === 'boolean') {
    return makeBool(value);
  }
  if (typeof value === 'number') {
    return makeDimension(value);
  }
  const item = (each: unknown): ValueGroup => scriptResult(each, name, read);
  if (Array.isArray(value)) {
    return listOf(value.map(item));
  }
  const node = isObject(value) && nodeOf(value, item);
  if (!node) {
    throw new TypeError(`${name}() returned ${isObject(value) ? `an object whose \`type\` is \`${String(value.type)}\`` : `a ${typeof value}`}, which is not a valid node.`);
  }
  return node;
}

/** `node` by its `type` and that type's fields, when they are what the type holds; `item` reads what a list or map holds. */
function nodeOf(node: Record<string, unknown>, item: (value: unknown) => ValueGroup): ValueGroup | false {
  const { type, value, sep = ',', entries, number, unit = '', rgb, alpha = 1, quote = '"', escaped = false, bytes } = node;
  if (Array.isArray(value) && type === 'List' && isSeparator(sep)) {
    const items = value.map(item);
    return sep === ' ' ? items : isMade(node) && node.type === type && value.every(isObject) ? withItems(node, items) : listOf(items, sep);
  }
  if (Array.isArray(entries) && type === 'Collection') {
    const read = entries.map((entry: CollectionEntry): CollectionEntry => ({ ...entry, key: item(entry.key), value: item(entry.value) }));
    return new CollectionValueNode(read, serializeEntries(read));
  }
  if (isMade(node)) {
    return node;
  }
  if (typeof value === 'boolean' && type === 'Bool') {
    return makeBool(value);
  }
  if (typeof value === 'string') {
    if (type === 'Keyword') {
      return makeKeyword(value);
    }
    return type === 'Quoted' && typeof quote === 'string' && makeQuoted(value, quote, escaped === true);
  }
  if (typeof number === 'number' && typeof unit === 'string' && type === 'Dimension') {
    return makeDimension(number, unit);
  }
  if (isChannels(rgb) && isNumber(alpha) && type === 'Color') {
    const color: { -readonly [K in keyof Color]: Color[K] } = new ColorValueNode(rgb, alpha, HEX, '');
    color.bytes = toHex(color);
    return color;
  }

  /* The rest are read as their text. */
  return typeof bytes === 'string' && /^(?:Any|Url|FunctionCall|Arithmetic|Block)$/.test(String(type)) && makeAny(bytes);
}

const isNumber = (value: unknown): value is number => Number.isFinite(value);

const isChannels = (value: unknown): value is [number, number, number] => Array.isArray(value) && value.length === 3 && value.every(isNumber);
