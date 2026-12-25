import { HEX, toHex } from './color.js';
import { asValueNode, BlockValueNode, CollectionValueNode, ColorValueNode, ListValueNode, VALUE_NODE } from './node-ctors.js';
import { serializeEntries } from './serialize-value.js';
import { emitValue, isValueGroupArray, joinGroup, sepGlue, type Block, type CollectionEntry, type Color, type List, type ListSeparator, type Value, type ValueGroup } from './value-eval.js';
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

const withItems = (list: List, items: readonly ValueGroup[]): List => new ListValueNode(items, list.sep, list.selector, list.raw);

const withContent = (block: Block, content: ValueGroup): Block => Object.assign(new BlockValueNode(content, block.delimiter, block.raw), block.escaped && { escaped: true });

const asIs = (value: Value): Value => value;

/**
 * `value` as a function is given it: a space-separated group is a list like any
 * other, its `sep` a space, and `read` gives each item, in a map and in brackets
 * too; a map's keys are names, which `read` does not type. A page's module writes
 * some nodes as plain data, which are made nodes here. The stylesheet still holds
 * the value, so it is frozen: changing it is an error, not a result with the old text.
 */
export function scriptArgument(value: ValueGroup, read: (value: Value) => Value): ValueGroup {
  const item = (each: ValueGroup): ValueGroup => scriptArgument(each, read);
  if (isValueGroupArray(value)) {
    return Object.freeze(listOf(Object.freeze(value.map(item)), ' '));
  }
  if (value.type === 'List') {
    return Object.freeze(withItems(value, Object.freeze(value.value.map(item))));
  }
  if (value.type === 'Collection') {
    const entries = value.entries.map(entry => Object.freeze({ ...entry, key: scriptArgument(entry.key, asIs), value: item(entry.value) }));
    return Object.freeze(new CollectionValueNode(Object.freeze(entries), value.raw));
  }
  if (value.type === 'Block') {
    return Object.freeze(withContent(value, item(value.value)));
  }
  const made: boolean = isMade(value);
  const node = read(made ? value : value.type === 'Any' ? makeAny(value.raw, value.escapedQuote, value.groups) : asValueNode(value));
  if (node.type === 'Color') {
    Object.freeze(node.rgb);
  }
  return Object.freeze(node);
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
    return listOf(Array.from(value, item));
  }
  const node = isObject(value) && nodeOf(value, item);
  if (!node) {
    throw new TypeError(`${name}() returned ${isObject(value) ? `an object whose \`type\` is \`${String(value.type)}\`` : `a ${typeof value}`}, which is not a valid node.`);
  }
  return node;
}

/** Whether `item`, one of a list's, was a node whose text says what `read` does, so the list's own text does too. */
const isWrittenAs = (read: ValueGroup, item: unknown): boolean => !isValueGroupArray(read) && isObject(item) && item.raw === read.raw;

/** `node` by its `type` and that type's fields, when they are what the type holds; `item` reads what a list or map holds. */
function nodeOf(node: Record<string, unknown>, item: (value: unknown) => ValueGroup): ValueGroup | false {
  const { type, value, sep = ',', entries, number, unit = '', rgb, alpha = 1, quote = '"', escaped = false, raw } = node;
  if (Array.isArray(value) && type === 'List' && isSeparator(sep)) {
    const items = value.map(item);
    return sep === ' ' ? items : isMade(node) && node.type === type && items.every((read, index) => isWrittenAs(read, value[index])) ? withItems(node, items) : listOf(items, sep);
  }
  if (Array.isArray(entries) && type === 'Collection') {
    const read = entries.map((entry: CollectionEntry): CollectionEntry => ({ ...entry, key: item(entry.key), value: item(entry.value) }));
    return new CollectionValueNode(read, serializeEntries(read));
  }
  if (isMade(node)) {
    return node.type === 'Block' ? withContent(node, item(node.value)) : node;
  }
  if (typeof value === 'boolean' && type === 'Bool') {
    return makeBool(value);
  }
  if (typeof value === 'string') {
    if (type === 'Keyword') {
      return makeKeyword(value);
    }
    if (type === 'Any') {
      return makeAny(value);
    }
    return type === 'Quoted' && typeof quote === 'string' && makeQuoted(value, quote, escaped === true);
  }
  if (typeof number === 'number' && typeof unit === 'string' && type === 'Dimension') {
    return makeDimension(number, unit);
  }
  if (isChannels(rgb) && isNumber(alpha) && type === 'Color') {
    const color: { -readonly [K in keyof Color]: Color[K] } = new ColorValueNode(rgb, alpha, HEX, '');
    color.raw = toHex(color);
    return color;
  }

  /* The rest are read as their text. */
  return typeof raw === 'string' && /^(?:Url|FunctionCall|Arithmetic|Block)$/.test(String(type)) && makeAny(raw);
}

const isNumber = (value: unknown): value is number => Number.isFinite(value);

const isChannels = (value: unknown): value is [number, number, number] => Array.isArray(value) && value.length === 3 && value.every(isNumber);
