import type { Value, ValueGroup } from './value-eval.js';
import { isValueGroup } from './value-eval.js';
import { makeBool, makeDimension, NULL } from './value-factory.js';

/** What a script's function returned as a stylesheet value, in the compile and in a page; `read` types a string, which no parser saw. */
export function moduleFunctionResult(value: unknown, name: string, read: (text: string) => Value): ValueGroup {
  if (isValueGroup(value)) {
    return value;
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
  throw new TypeError(`Module function "${name}" returned an unsupported value.`);
}
