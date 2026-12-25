import { asValueNode, CollectionValueNode, ListValueNode, VALUE_NODE } from './node-ctors.js';
import { isValueGroupArray, type List, type Value, type ValueGroup } from './value-eval.js';
import { makeAny, makeBool, makeDimension, makeList, NULL } from './value-factory.js';

/*
 * What a script's own function is given and returns, in the compile and in a
 * page (owner 2026-12-25): the nodes `dimension()`, `color()`, `list()` and the
 * other constructors make, the same from `.less`, `.scss` and `.jess`.
 */

/** Whether a constructor made `value`: the mark it gave says so, never the fields a plain object can have too. */
const isNode = (value: object): value is Value => VALUE_NODE in value;

const withItems = (list: List, items: readonly ValueGroup[]): List => new ListValueNode(items, list.sep, list.selector, list.bytes);

/**
 * `value` as a function is given it: a space-separated group is a list like any
 * other, its `sep` a space, and `read` gives each item. A page's module writes
 * some nodes as plain data, which are made nodes here.
 */
export function scriptArgument(value: ValueGroup, read: (value: Value) => Value): ValueGroup {
  const item = (each: ValueGroup): ValueGroup => scriptArgument(each, read);
  if (isValueGroupArray(value)) {
    return makeList(value.map(item), ' ');
  }
  if (value.type === 'List') {
    return withItems(value, value.value.map(item));
  }
  const made: boolean = isNode(value);
  return read(made ? value : value.type === 'Any' ? makeAny(value.bytes, value.escapedQuote, value.groups) : asValueNode(value));
}

/** What the function `name` returned as a stylesheet value: a node, text, a number, a boolean or nothing. `read` types text, which no parser saw. */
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
  return typeof value === 'number' ? makeDimension(value) : resultNode(value, name, '');
}

/** `value`, a node the function `name` returned or, `within` a list or map, one that node holds. */
function resultNode(value: unknown, name: string, within: string): ValueGroup {
  if (typeof value !== 'object' || value === null || !isNode(value)) {
    throw new TypeError(`${name}() returned ${within}${Array.isArray(value) ? 'an array' : typeof value === 'object' ? 'an object' : `a ${typeof value}`}, which is no stylesheet value. ${within === '' ? 'Return text, a number, or a node' : 'Each item must be a node'} made with \`@jesscss/core\`, such as \`dimension(4, 'px')\` or \`list([a, b])\`.`);
  }
  switch (value.type) {
    case 'List': {
      const items = value.value.map(item => resultNode(item, name, 'a list holding '));
      return value.sep === ' ' ? items : withItems(value, items);
    }
    case 'Collection': {
      const item = (each: unknown): ValueGroup => resultNode(each, name, 'a map holding ');
      return new CollectionValueNode(value.entries.map(entry => ({ ...entry, key: item(entry.key), value: item(entry.value) })), value.bytes);
    }
    default: return value;
  }
}
