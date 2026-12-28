/**
 * A script module's exports as stylesheet values: its functions as `Fn`s and its
 * other exports as AST values, bound by the evaluator's module imports.
 */
import { mapMaybe } from '@jesscss/awaitable-pipe';
import type { Fn, FnOrigin } from './functions/types.js';
import { formatNumber } from './format-number.js';
import { coerceNamedColorKeyword, sniffLiteral, sniffUnnamed } from './literal-tag.js';
import { collection, collectionEntry, color, dimension, keyword, list, NULL_NODE } from './nodes.js';
import type { Keyword, ValueSlot } from './nodes.js';
import { withFields } from './value-factory.js';
import { defineFunction } from './value-dispatch.js';
import { isCssUnit } from './value-units.js';
import { scriptArgument, scriptResult } from './script-values.js';

export function isModuleFn(value: unknown): value is Fn {
  return typeof value === 'function'
    && 'params' in value
    && Array.isArray(value.params);
}

/** `origin` where a script's plugin says how a page calls it. */
export type ModuleCallable = ((...args: unknown[]) => unknown) & { readonly origin?: FnOrigin };

export function isModuleCallable(value: unknown): value is ModuleCallable {
  return typeof value === 'function';
}

export function bindModuleFunction(value: ModuleCallable | Fn, name: string, origin: FnOrigin): Fn {
  const defined = isModuleFn(value);
  const fn = defined
    ? defineFunction(name, {
        params: value.params,
        variadic: true,
        filter: value.filter,
        body: (args, context) => value(args, context)
      })
    : moduleCallable(value, name);

  return Object.assign(fn, defined ? { origin, bodyExport: value.bodyExport } : { origin: value.origin });
}

function moduleCallable(value: ModuleCallable, name: string): Fn {
  return defineFunction(name, {
    params: [],
    variadic: true,
    body: args => mapMaybe(
      value(...args.map(arg => scriptArgument(arg, coerceNamedColorKeyword))),
      result => scriptResult(result, name, sniffLiteral)
    )
  });
}

/**
 * Text no parser saw: a size or a hex colour is that value, as a function's result is, and
 * the rest stays text. A number with no CSS unit does too: `"500"` and `"2xl"` are names,
 * compared with a map's keys. Where a number is wanted, `"500"` is read as one
 * (`coerceNumberWord`).
 */
function textAstValue(text: string): ValueSlot {
  const value = sniffUnnamed(text);
  if (value.type === 'Dimension' && value.unit !== '' && isCssUnit(value.unit) && Number.isFinite(value.number)) {
    return dimension(value.number, value.unit, text.trim());
  }
  return value.type === 'Color' ? color(text.trim()) : wordOf(text, value);
}

/** A word, with the number it spells. */
const wordOf = (text: string, value = sniffUnnamed(text)): Keyword =>
  value.type === 'Dimension' && value.unit === '' && Number.isFinite(value.number) ? withFields(keyword(text), { number: value.number }) : keyword(text);

export function moduleAstValue(value: unknown, name: string, seen: Set<object> | null = null): ValueSlot {
  if (value === null) {
    return NULL_NODE;
  }
  if (typeof value === 'string') {
    return textAstValue(value);
  }
  if (typeof value === 'number') {
    /* A JS number has no authored spelling: write it as every computed number is (ledger V4). */
    return dimension(value, '', Number.isFinite(value) ? formatNumber(value) : `${value}`);
  }
  if (typeof value === 'boolean') {
    return keyword(value ? 'true' : 'false');
  }
  if (typeof value === 'object') {
    if (seen?.has(value)) {
      throw new TypeError(`Module export "${name}" is cyclic.`);
    }
    seen ??= new Set();
    seen.add(value);
    if (Array.isArray(value)) {
      const result = list(value.map((item, index) => moduleAstValue(item, `${name}[${index}]`, seen)));
      seen.delete(value);
      return result;
    }
    const entries = Object.entries(value).map(([key, member]) =>
      collectionEntry(wordOf(key), moduleAstValue(member, `${name}.${key}`, seen))
    );
    seen.delete(value);
    return collection(entries);
  }
  throw new TypeError(`Module export "${name}" is not a supported stylesheet value.`);
}

/**
 * The export holding a module's members whose names a JS identifier cannot
 * spell (`sass:math`'s `$max-number`): a plain object whose own string keys are
 * member names. Its entries are bound as if each were an export; the table
 * itself is not a member.
 */
export const MEMBER_TABLE = '$members';

const isMemberTable = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The export naming the members that are the dialect's special forms, syntax
 * its grammar lowers rather than functions (`@jesscss/fns/less`'s `if`): a plain
 * object of each form's name and its spelling, which the error for a call in
 * any other shape shows. It is not a member.
 */
export const FORM_TABLE = '$forms';

/** The spelling of the special form `name` that a module declares, if it does. */
export function moduleForm(module: Readonly<Record<string, unknown>> | undefined, name: string): string | undefined {
  const table = module?.[FORM_TABLE];
  const spelling = isMemberTable(table) && Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined;
  return typeof spelling === 'string' ? spelling : undefined;
}

/** A module's members by the names a stylesheet reads them under. */
export function moduleMembers(module: Readonly<Record<string, unknown>>): [string, unknown][] {
  const members = Object.entries(module).filter(([name]) => name !== MEMBER_TABLE && name !== FORM_TABLE);
  const table = module[MEMBER_TABLE];
  return isMemberTable(table) ? members.concat(Object.entries(table)) : members;
}

/** The member a stylesheet names `name`: an export, else an entry of the member table. */
export function requireModuleMember(module: Readonly<Record<string, unknown>>, name: string): unknown {
  const table = module[MEMBER_TABLE];
  if (name !== MEMBER_TABLE && name !== FORM_TABLE && Object.prototype.hasOwnProperty.call(module, name)) {
    return module[name];
  }
  if (isMemberTable(table) && Object.prototype.hasOwnProperty.call(table, name)) {
    return table[name];
  }
  throw new TypeError(`Module has no export named "${name}".`);
}

/**
 * The name a namespace calls an export by: a function's own name, the one it
 * dispatches under (`map.has-key`, never the export key `hasKey`); any other
 * callable's export key.
 */
export const moduleMemberName = (key: string, value: ModuleCallable | Fn): string => (isModuleFn(value) ? value.name : key);
