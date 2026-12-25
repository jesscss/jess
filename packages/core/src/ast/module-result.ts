import type { Value, ValueGroup } from './value-eval.js';
import { isValueGroup } from './value-eval.js';
import { makeBool, makeCollection, makeDimension, makeKeyword, makeList, NULL } from './value-factory.js';

/**
 * What a script's function returned as a stylesheet value, in the compile and in a page;
 * `read` types a string, which no parser saw, and `made` converts a node the script made or
 * was given. An array is a list and a plain object a map, as a module's exports are
 * (`moduleAstValue`).
 */
export function moduleFunctionResult(value: unknown, name: string, read: (text: string) => Value, made?: (value: unknown) => ValueGroup | undefined): ValueGroup {
  const converted = made === undefined ? isValueGroup(value) ? value : undefined : made(value);
  if (converted !== undefined) {
    return converted;
  }
  const item = (part: unknown): ValueGroup => moduleFunctionResult(part, name, read, made);
  if (Array.isArray(value)) {
    return makeList(Array.from(value, item));
  }
  if (typeof value === 'number') {
    return makeDimension(value);
  }
  if (typeof value === 'string') {
    return read(value);
  }
  if (typeof value === 'boolean') {
    return makeBool(value);
  }
  if (value === null || value === undefined) {
    return NULL;
  }
  if (Object.prototype.toString.call(value) === '[object Object]') {
    return makeCollection(Object.entries(value).map(([key, member]) => ({ key: makeKeyword(key), value: item(member) })));
  }
  throw new TypeError(`Module function "${name}" returned an unsupported value.`);
}
