import { FunctionDeclined, makeAny, makeBool, makeDimension, sniffLiteral, UNSUPPORTED_LESS_TREE_NODES, type PluginDetachedRuleset, type ScriptCaller, type Value, type ValueGroup } from '@jesscss/core';
import { moduleFunctionResult } from '@jesscss/core/value';
import { anyKind, colorKind, dimensionKind, finite, groupKind, isRecord, lazily, listKind, nodeOf, plainData, quotedKind, textKind, valueOfItem, wordKind, type NodeKinds, type Reading } from './convert.js';
import * as tree from './less-tree.js';
import { Anonymous, Node } from './value-nodes.js';

export { checkedResult } from './convert.js';

/*
 * The compiler's values as the Less 4 tree a function plugin reads
 * (`less-tree.ts`), and back. Both plugin runtimes convert here, so a plugin
 * reads and returns the same values whether it is passed as an object or loaded
 * by `@plugin` in the script sandbox (`@jesscss/plugin-js`).
 */

const isCompilerValue = (value: unknown): value is Value =>
  isRecord(value) && typeof value.type === 'string' && typeof value.bytes === 'string';

/**
 * Whether what a plugin returned as a compiler value has the fields the compiler
 * computes with. A plugin can write any object, and the sandbox can post one.
 */
const isWellFormed = (value: unknown): boolean => {
  if (Array.isArray(value)) {
    return Array.from<unknown>(value).every(isWellFormed);
  }
  if (!isRecord(value) || typeof value.bytes !== 'string') {
    return false;
  }
  switch (value.type) {
    case 'Any':
    case 'Keyword': return true;
    case 'Dimension': return Number.isFinite(value.number) && typeof value.unit === 'string';
    case 'Color': return Array.isArray(value.rgb) && value.rgb.length === 3 && [...value.rgb, value.alpha].every(Number.isFinite);
    case 'Quoted': return typeof value.value === 'string';
    case 'List': return typeof value.sep === 'string' && Array.isArray(value.value) && isWellFormed(value.value);
    default: return false;
  }
};

const isDetached = (value: unknown): value is PluginDetachedRuleset =>
  isRecord(value) && value.type === 'DetachedRuleset' && Array.isArray(value.rules);

/** The declarations of a map or ruleset a plugin built, or read as an argument. */
const declarationsOf = (value: unknown): readonly unknown[] | undefined => {
  const rules = !isRecord(value)
    ? undefined
    : value.type === 'Ruleset' ? value.rules : (value.type === 'Mixin' || value.type === 'DetachedRuleset') && isRecord(value.ruleset) ? value.ruleset.rules : undefined;
  return Array.isArray(rules) ? rules : undefined;
};

/** A map declaration's `Anonymous` reading aid → the plugin value it stands for. */
const carriedValues = new WeakMap<object, unknown>();

/** A map a script export returned → its declarations, so one passed to a plugin is read as a map again. */
const exportedMaps = new WeakMap<object, PluginDetachedRuleset['rules']>();

/**
 * A map as a Less 4 plugin reads it: a Mixin of declarations. Legacy map
 * helpers read a declaration's `.value.value` as raw CSS text (e.g. "576px")
 * and parseFloat it, so each value is an `Anonymous` of its CSS. That shape
 * is a reading aid, not the value: one a plugin returns unchanged
 * (`theme-color` handing back a map colour) converts back from the value it
 * stands for (`carriedValues`), not from its text.
 */
const pluginMap = (rules: PluginDetachedRuleset['rules']): tree.Mixin => {
  const map = new tree.Mixin([]);
  lazily(map.ruleset, 'rules', () => rules.map(({ name, value }) => {
    const node = toNativeLessValue(value);
    const carrier = new Anonymous(String(node));
    carriedValues.set(carrier, node);
    return new tree.Declaration(name, carrier);
  }));
  return map;
};

const KINDS: NodeKinds = { Dimension: dimensionKind, Color: colorKind, Quoted: quotedKind, Any: anyKind, Keyword: wordKind, List: listKind, Group: groupKind, Text: textKind };

/** A compiler value as the Less 4 tree node a plugin reads. Any other value (a script's own data) is handed over as it is. */
export function toNativeLessValue(value: unknown): unknown {
  if (isDetached(value)) {
    return pluginMap(value.rules);
  }
  const exported = isRecord(value) ? exportedMaps.get(value) : undefined;
  if (exported !== undefined) {
    return pluginMap(exported);
  }
  return Array.isArray(value) || isCompilerValue(value) ? nodeOf(value, KINDS, toNativeLessValue) : value;
}

/* What is no value, so a function plugin cannot return it: a statement (A12, J7). */
const STATEMENTS: ReadonlyMap<unknown, string> = new Map([
  ...UNSUPPORTED_LESS_TREE_NODES.map((name): [string, string] => [name, `a tree.${name} node`]),
  ['Declaration', 'a declaration'],
  ['DetachedRuleset', 'a detached ruleset'],
  ['Mixin', 'a detached ruleset'],
  ['Ruleset', 'a ruleset']
]);

const refuseResult: Reading['refuse'] = (node, what) => {
  plainData(node);
  throw new tree.LessPluginResultError(what);
};

/** Reads what a plugin made; `refuse` answers what is no value. */
const readingWith = (refuse: Reading['refuse']): Reading => {
  const reading: Reading = {
    kinds: KINDS,
    read: sniffLiteral,
    refuse,
    standsFor(node) {
      if (isCompilerValue(node)) {
        return node.type === 'Dimension' && !Number.isFinite(node.number) ? makeDimension(finite(node.number)) : isWellFormed(node) ? node : sniffLiteral(node.bytes);
      }
      const { type, value, rgb } = node;
      const carried = carriedValues.get(node);
      if (carried !== undefined) {
        return valueOfItem(carried, reading);
      }
      const statement = STATEMENTS.get(type);
      return statement !== undefined
        ? refuse(node, statement)

        /* Two shapes only a plugin's plain object has. */
        : type === 'Num' && typeof value === 'number'
          ? makeDimension(finite(value))
          : type === 'Color' && typeof rgb === 'string' ? sniffLiteral(rgb.startsWith('#') ? rgb : `#${rgb}`) : undefined;
    }
  };
  return reading;
};

/** A built-in is passed a map as the text it is written with: `length(@map)` is 1, as it is in a stylesheet. */
const ARGUMENT = readingWith((node, what) => {
  const rules = declarationsOf(node);
  if (rules !== undefined) {
    return makeAny(['{', ...rules.map(rule => `${String(rule)};`), '}'].join(' '));
  }
  if (node instanceof tree.Declaration) {
    return makeAny(node.toCSS());
  }
  throw new Error(`${what} is not a value a built-in function can be passed.`);
});
const RESULT = readingWith(refuseResult);

/** A value a plugin made as one CSS value ({@link valueOfItem}). */
export const fromNativeLessValue = (value: unknown): ValueGroup => valueOfItem(value, RESULT);

/**
 * A value {@link fromNativeLessValue} already converted, in the script sandbox:
 * an array is the compiler's space-separated sequence. It is checked again,
 * since a script can reach what the sandbox hands over.
 */
export const fromConvertedValue = (value: unknown): ValueGroup =>
  Array.isArray(value) ? Array.from<unknown, ValueGroup>(value, fromConvertedValue) : fromNativeLessValue(value);

/**
 * A built-in function called from a plugin's body, answered by `call`.
 * `isruleset` asks what the plugin holds, which no compiler value says.
 */
export const callBuiltIn = (name: string, args: readonly unknown[], call: (name: string, args: ValueGroup[]) => unknown): unknown =>
  name.toLowerCase() === 'isruleset'
    ? makeBool(declarationsOf(args[0]) !== undefined)
    : call(name, args.map(arg => valueOfItem(arg, ARGUMENT)));

/** Whether a function's result is raw text, which Less 4.x writes as it is, also as a statement. */
const isAnonymous = (result: unknown): result is { value: unknown } =>
  isRecord(result) && result.type === 'Anonymous' && 'value' in result && !isCompilerValue(result) && !carriedValues.has(result);

/**
 * A `@plugin` function's result as data: a script value as it is, raw
 * `Anonymous` text marked as such, any other value converted.
 * {@link fromNativeLessResult} reads it at the compiler's end.
 */
export function toResultData(result: unknown): unknown {
  if (isAnonymous(result)) {
    return { type: 'Anonymous', value: String(result.value) };
  }
  if (typeof result === 'object' && result !== null) {
    return fromNativeLessValue(result);
  }
  plainData(result);
  return result;
}

/**
 * A function plugin's RESULT, converted as Less 4.x converts it
 * (`less/lib/less/tree/call.js`):
 * - `null` / `undefined`: the function declined, so the call is written out
 *   as-is ({@link FunctionDeclined});
 * - `false`, `true` and any other falsy value: Less's documented "null
 *   functions", an empty result with no output (valid as a statement);
 * - a string, and an `Anonymous` node: raw text;
 * - a number stays a number, NOT raw text as 4.x's `Anonymous(String(n))`:
 *   the owner's v5 fixture `tests-unit/import/import.less` (a plugin `pi()`)
 *   expects it rounded like any computed number, and the owner-maintained
 *   fixtures are the v5 spec;
 * - any other value: `convert`, which is {@link fromNativeLessValue}, or
 *   {@link fromConvertedValue} for a result of the script sandbox.
 */
export function fromNativeLessResult(result: unknown, convert: (value: unknown) => ValueGroup = fromNativeLessValue): ValueGroup {
  if (result === null || result === undefined) {
    throw new FunctionDeclined();
  }

  /* NaN is falsy, but it is a fault in the plugin, not a "null function". */
  if (result === true || (!result && !Number.isNaN(result))) {
    return makeAny('');
  }
  if (typeof result === 'string') {
    return makeAny(result);
  }
  return isAnonymous(result) ? makeAny(String(result.value)) : convert(result);
}

/** A plugin's map (or ruleset) as the Less 4 map shape a script export hands back. */
function exportedMap(rules: readonly unknown[]): object {
  const nil = { type: 'Nil', value: '' };
  const declarations = rules.flatMap(rule => (rule instanceof tree.Declaration && typeof rule.name === 'string'
    ? [{
        type: 'Declaration',
        name: rule.name,
        value: fromNativeLessValue(rule.value),
        eval() {
          return this;
        }
      }]
    : []));
  const map = {
    type: 'Mixin',
    name: nil,
    args: nil,
    ruleset: { rules: declarations },
    eval() {
      return this;
    }
  };
  exportedMaps.set(map, declarations);
  return map;
}

/** What a script module's export returned: a tree node, a list or an object as the compiler's value, any other script value as it is. */
export function fromExportResult(result: unknown): unknown {
  const rules = result instanceof Node ? declarationsOf(result) : undefined;
  if (rules !== undefined) {
    return exportedMap(rules);
  }
  if (result instanceof Node) {
    return fromNativeLessValue(result);
  }
  plainData(result);
  return typeof result === 'object' && result !== null
    ? moduleFunctionResult(result, 'export', sniffLiteral, value => value instanceof Node ? fromNativeLessValue(value) : undefined)
    : result;
}

/** How a page calls a script module's function (`page.ts`). */
export const SCRIPT_CALLER: ScriptCaller = {
  module: '@jesscss/plugin-less-compat/page',
  value: 'scriptValue',
  text: 'scriptText',
  kinds: { Dimension: 'dimensionKind', Color: 'colorKind', Quoted: 'quotedKind', Any: 'anyKind', Keyword: 'wordKind', List: 'listKind', Group: 'groupKind', Text: 'textKind' }
};
