import {
  coerceNamedColorKeyword,
  FunctionDeclined,
  HEX,
  makeAny,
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
    return value.every(isWellFormed);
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

/**
 * A map as a Less 4 plugin reads it: a Mixin of declarations. Legacy map
 * helpers read a declaration's `.value.value` as raw CSS text (e.g. "576px")
 * and parseFloat it, so each value is an `Anonymous` of its CSS. That shape
 * is a reading aid, not the value: one a plugin returns unchanged
 * (`theme-color` handing back a map colour) converts back from the value it
 * stands for (`carriedValues`), not from its text.
 */
const pluginMap = ({ rules }: PluginDetachedRuleset): tree.Mixin => {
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
    return pluginMap(value);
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

/* What a function plugin cannot return, nor pass to a built-in: a statement (A12, J7). */
const STATEMENT_NODES: ReadonlySet<unknown> = new Set(['Declaration', 'DetachedRuleset', 'Mixin', 'Ruleset', ...UNSUPPORTED_LESS_TREE_NODES]);

const refuseStatement = (type: string): never =>
  tree.refuseLessPluginApi(`tree.${type === 'Mixin' ? 'DetachedRuleset' : type} as a value`);

/** A value a plugin made — a tree node, a plain object of a node's shape, an array, a script value — as one CSS value. */
export function fromNativeLessValue(value: unknown): ValueGroup {
  if (isCompilerValue(value)) {
    if (value.type === 'Dimension') {
      note(value.number);
    }
    return isWellFormed(value) ? value : sniffLiteral(value.bytes);
  }
  if (Array.isArray(value)) {
    return value.map(fromNativeLessValue);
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
  return carried === undefined ? fromNode(value) : fromNativeLessValue(carried);
}

function fromNode(node: Record<string, unknown>): ValueGroup {
  const { type, value } = node;
  if (typeof type === 'string' && STATEMENT_NODES.has(type)) {
    return refuseStatement(type);
  }
  if ((type === 'Dimension' || type === 'Num') && typeof value === 'number') {
    note(value);
    return makeDimension(value, typeof node.unit === 'string' ? node.unit : '');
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
  if (type === 'Expression' && Array.isArray(value)) {
    return value.map(fromNativeLessValue);
  }
  if (type === 'Value' && Array.isArray(value)) {
    return makeList(value.map(fromNativeLessValue), node.separator === '/' ? '/' : ',');
  }
  return sniffLiteral(textOf(node));
}

/** The CSS text of a node with no value of its own (`tree.Call`, `tree.URL`), or of a plugin's own object. */
function textOf(node: Record<string, unknown>): string {
  if (typeof node.value === 'string' && (node.type === 'Quoted' || node.type === 'Anonymous' || !tree.writesCSS(node))) {
    return node.value;
  }
  if (tree.writesCSS(node)) {
    return String(node.toCSS());
  }
  note(node);
  const primitive: unknown = node.valueOf();
  const text = String(isRecord(primitive) ? node : primitive);
  return text.startsWith('[object ') ? tree.refuseLessPluginApi('an object that is not a tree node as a value') : text;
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
 * - any other value: {@link fromNativeLessValue}.
 */
export function fromNativeLessResult(result: unknown): ValueGroup {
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
  return isAnonymous(result) ? makeAny(String(result.value)) : fromNativeLessValue(result);
}

/** A plugin's map (or ruleset) as the Less 4 map shape a script export hands back. */
function exportedMap(rules: readonly unknown[]): object {
  const nil = { type: 'Nil', value: '' };
  return {
    type: 'Mixin',
    name: nil,
    args: nil,
    ruleset: {
      rules: rules.flatMap(rule => (rule instanceof tree.Declaration && typeof rule.name === 'string'
        ? [{
            type: 'Declaration',
            name: rule.name,
            value: fromNativeLessValue(rule.value),
            eval() {
              return this;
            }
          }]
        : []))
    },
    eval() {
      return this;
    }
  };
}

/** What a script module's export returned: a tree node as the compiler's value, a script value as it is. */
export function fromExportResult(result: unknown): unknown {
  if (result instanceof tree.Mixin || result instanceof tree.DetachedRuleset) {
    return exportedMap(result.ruleset.rules);
  }
  if (result instanceof tree.Ruleset) {
    return exportedMap(result.rules);
  }
  if (result instanceof tree.Node) {
    return fromNativeLessValue(result);
  }
  note(result);
  return result;
}
