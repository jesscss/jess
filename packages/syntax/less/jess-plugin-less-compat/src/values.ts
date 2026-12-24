import {
  coerceNamedColorKeyword,
  FunctionDeclined,
  HEX,
  makeAny,
  makeBool,
  makeColorRgb,
  makeDimension,
  makeList,
  makeQuoted,
  sniffLiteral,
  UNSUPPORTED_LESS_TREE_NODES,
  type PluginDetachedRuleset,
  type Value,
  type ValueGroup
} from '@jesscss/core';
import * as tree from './less-tree.js';

/*
 * The compiler's values as the Less 4 tree a function plugin reads
 * (`less-tree.ts`), and back. Both plugin runtimes convert here, so a plugin
 * reads and returns the same values whether it is passed as an object or loaded
 * by `@plugin` in the script sandbox (`@jesscss/plugin-js`).
 */

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isDetached = (value: unknown): value is PluginDetachedRuleset =>
  isRecord(value) && value.type === 'DetachedRuleset' && Array.isArray(value.rules);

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

const quoteOf = (quote: unknown): '"' | '\'' => (quote === '\'' ? '\'' : '"');

/** The declarations of a map or ruleset a plugin built, or read as an argument. */
const declarationsOf = (value: unknown): readonly unknown[] | undefined => {
  const rules = !isRecord(value)
    ? undefined
    : value.type === 'Ruleset' ? value.rules : (value.type === 'Mixin' || value.type === 'DetachedRuleset') && isRecord(value.ruleset) ? value.ruleset.rules : undefined;
  return Array.isArray(rules) ? rules : undefined;
};

/** Makes `target[key]` on its first read: most plugins never read a list's items or a map's declarations. */
const lazily = <T extends object>(target: T, key: string, make: () => unknown[]): T => {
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
    const carrier = new tree.Anonymous(String(node));
    carriedValues.set(carrier, node);
    return new tree.Declaration(name, carrier);
  }));
  return map;
};

const pluginItems = <T extends tree.Value>(list: T, items: readonly ValueGroup[]): T =>
  lazily(list, 'value', () => items.map(toNativeLessValue));

/** A compiler value as the Less 4 tree node a plugin reads. Any other value (a script's own data) is handed over as it is. */
export function toNativeLessValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return pluginItems(new tree.Expression([]), value);
  }
  if (isDetached(value)) {
    return pluginMap(value.rules);
  }
  const exported = isRecord(value) ? exportedMaps.get(value) : undefined;
  if (exported !== undefined) {
    return pluginMap(exported);
  }
  if (!isCompilerValue(value)) {
    return value;
  }

  /* A named colour (`white`) is a Color to a Less 4.x plugin (`{ rgb: [r, g, b] }`). */
  const node = coerceNamedColorKeyword(value);
  switch (node.type) {
    case 'Dimension': return new tree.Dimension(node.number, node.unit);
    case 'Color': return new tree.Color(node.rgb, node.alpha, node.bytes);
    case 'Quoted': return new tree.Quoted(quoteOf(node.quote), node.value, node.escaped);

    /* An escaped string (`~"…"`, `e()`) is an escaped Quoted to a 4.x plugin. */
    case 'Any': return node.escapedQuote === '' ? new tree.Anonymous(node.bytes) : new tree.Quoted(quoteOf(node.escapedQuote), node.bytes, true);
    case 'Keyword':
    case 'Arithmetic':
    case 'FunctionCall': return new tree.Keyword(node.bytes);
    case 'List':
      return node.sep === ',' || node.sep === '/'
        ? pluginItems(new tree.Value([], node.sep), node.value)
        : new tree.Anonymous(node.bytes);
    default: return new tree.Anonymous(node.bytes);
  }
}

/*
 * A function result with no CSS spelling (NaN, ±Infinity), or one that could
 * not be data at all (a BigInt, a cycle), is refused at its call: NaN would
 * otherwise read as a declined call or a dropped declaration. While a result
 * converts (`checkedResult`), `note` keeps the first such fact, in the order
 * the value's parts convert.
 */
let watch: { why: string | null } | null = null;

function note(part: unknown): void {
  if (watch === null || watch.why !== null) {
    return;
  }
  if (typeof part === 'number') {
    if (!Number.isFinite(part)) {
      watch.why = `is ${part}, which has no CSS spelling`;
    }
    return;
  }
  if (typeof part !== 'bigint' && !isRecord(part)) {
    return;
  }
  try {
    JSON.stringify(part, (_key, item: unknown) => {
      if (typeof item === 'number') {
        note(item);
      }
      return item;
    });
  } catch {
    watch.why = 'is not JSON-serializable';
  }
}

/**
 * A plugin's result, converted by `convert`, or an error saying why `what` has
 * no CSS value. A part already noted is the reason, also when the compiler then
 * refuses to make a value of it (`makeDimension(Infinity)` throws).
 */
export function checkedResult<T>(what: string, convert: () => T): T {
  const outer = watch;
  const facts: { why: string | null } = { why: null };
  const refusal = () => new Error(`Result for ${what} ${facts.why}.`);
  watch = facts;
  try {
    const value = convert();
    if (facts.why === null) {
      return value;
    }
    throw refusal();
  } catch (err) {
    throw facts.why === null ? err : refusal();
  } finally {
    watch = outer;
  }
}

/* What is no value, so a function plugin cannot return it: a statement (A12, J7). */
const STATEMENTS: ReadonlyMap<unknown, string> = new Map([
  ...UNSUPPORTED_LESS_TREE_NODES.map((name): [string, string] => [name, `a tree.${name} node`]),
  ['Declaration', 'a declaration'],
  ['DetachedRuleset', 'a detached ruleset'],
  ['Mixin', 'a detached ruleset'],
  ['Ruleset', 'a ruleset']
]);

/** What stands for `node`, which is `what` and so no value. */
type NotAValue = (node: Record<string, unknown>, what: string) => ValueGroup;

const refuseResult: NotAValue = (_node, what) => {
  throw new tree.LessPluginResultError(what);
};

/** A built-in is passed a map as the text it is written with: `length(@map)` is 1, as it is in a stylesheet. */
const argumentText: NotAValue = (node, what) => {
  const rules = declarationsOf(node);
  if (rules !== undefined) {
    return makeAny(['{', ...rules.map(rule => `${String(rule)};`), '}'].join(' '));
  }
  if (node instanceof tree.Declaration) {
    return makeAny(node.toCSS());
  }
  throw new Error(`${what} is not a value a built-in function can be passed.`);
};

/** A value a plugin made — a tree node, a plain object of a node's shape, an array, a script value — as one CSS value. */
export function fromNativeLessValue(value: unknown, notAValue: NotAValue = refuseResult): ValueGroup {
  if (isCompilerValue(value)) {
    if (value.type === 'Dimension') {
      note(value.number);
    }
    return isWellFormed(value) ? value : sniffLiteral(value.bytes);
  }
  if (Array.isArray(value)) {
    /* A script's own array is a comma list, as JavaScript writes one: a missing item is empty, and one item is itself. */
    const items = Array.from<unknown, ValueGroup>(value, item => fromNativeLessValue(item ?? '', notAValue));
    return items.length > 1 ? makeList(items, ',') : items[0] ?? makeAny('');
  }
  if (typeof value === 'number') {
    note(value);
    return makeDimension(value);
  }
  if (!isRecord(value)) {
    /* A plugin's string never passed through a parser: it is typed by its text, its only fact. */
    note(value);
    return sniffLiteral(String(value));
  }
  const carried = carriedValues.get(value);
  return carried === undefined ? fromNode(value, notAValue) : fromNativeLessValue(carried, notAValue);
}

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
    : call(name, args.map(arg => fromNativeLessValue(arg, argumentText)));

/** A dimension's unit: text, or a `tree.Unit`. */
const unitText = (unit: unknown): string =>
  typeof unit === 'string' ? unit : isRecord(unit) && Array.isArray(unit.numerator) ? unit.numerator.join('*') : '';

function fromNode(node: Record<string, unknown>, notAValue: NotAValue): ValueGroup {
  const { type, value } = node;
  const statement = STATEMENTS.get(type);
  if (statement !== undefined) {
    return notAValue(node, statement);
  }
  if ((type === 'Dimension' || type === 'Num') && typeof value === 'number') {
    note(value);
    return makeDimension(value, unitText(node.unit));
  }
  if (type === 'Color' && Array.isArray(node.rgb)) {
    const [r = 0, g = 0, b = 0] = node.rgb.map(Number);
    const alpha = typeof node.alpha === 'number' ? node.alpha : 1;
    [r, g, b, alpha].forEach(note);
    return makeColorRgb([r, g, b], alpha, HEX, typeof node.originalForm === 'string' ? { src: node.originalForm } : undefined);
  }
  if (type === 'Color' && typeof node.rgb === 'string') {
    return sniffLiteral(node.rgb.startsWith('#') ? node.rgb : `#${node.rgb}`);
  }

  /*
   * An empty quote character is less.js's raw-text spelling (bootstrap's
   * escape-svg returns `new tree.Quoted('', str)`); it must not be re-quoted.
   */
  if (type === 'Quoted' && typeof value === 'string' && node.quote !== '') {
    const quote = quoteOf(node.quote);
    return node.escaped === true ? makeAny(value, quote) : makeQuoted(value, quote, false);
  }
  if ((type === 'Expression' || type === 'Value') && Array.isArray(value)) {
    const items = Array.from<unknown, ValueGroup>(value, item => fromNativeLessValue(item, notAValue));
    return type === 'Expression' ? items : makeList(items, tree.listSeparator(node.separator));
  }
  const text = textOf(node);
  return text === undefined ? notAValue(node, 'an object that is not a tree node') : sniffLiteral(text);
}

/** The CSS text of a node with no value of its own (`tree.Call`, `tree.URL`), or of a plugin's own object; `undefined` when it has none. */
function textOf(node: Record<string, unknown>): string | undefined {
  if (typeof node.value === 'string' && (node.type === 'Quoted' || node.type === 'Anonymous' || !tree.writesCSS(node))) {
    return node.value;
  }
  if (tree.writesCSS(node)) {
    return String(node.toCSS());
  }
  note(node);
  const primitive: unknown = node.valueOf();
  const text = String(isRecord(primitive) ? node : primitive);
  return text.startsWith('[object ') ? undefined : text;
}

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
  note(result);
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

/** What a script module's export returned: a tree node as the compiler's value, a script value as it is. */
export function fromExportResult(result: unknown): unknown {
  if (result instanceof tree.Node) {
    const rules = declarationsOf(result);
    return rules === undefined ? fromNativeLessValue(result) : exportedMap(rules);
  }
  note(result);
  return result;
}
