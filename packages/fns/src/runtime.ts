import { isThenable } from '@jesscss/awaitable-pipe';
import { exposedVars, formatNumber, ratioOf, writeVars, type ExportValues, type ExposedSpec, type Hold, type StyleTarget } from '@jesscss/patch-css';
import type { Fn, ValueGroup } from '@jesscss/core/value';
import type { Value } from '@jesscss/core/value';
import { colorCompare, compare, compareMatch, DEFAULT_MODES, emitValue, holdsKeptOperation, isColorCall, isValueGroupArray, makeList, parseHex, readColorCall, sniffLiteral, sniffUnnamed, spelledColor, typeCheck } from '@jesscss/core/value';

/**
 * The browser runtime for a stylesheet's exported variables (ledger A4,
 * docs/architecture/core/spec/R8-browser-runtime.md, slice 3). The compiled
 * CSS reads each export as `var(--name, …)` and each value derived from one as
 * a generated custom property; setting an export sets its property and
 * recomputes every derived value that reads it, with the same functions the
 * compile ran. Nothing here serializes CSS.
 */

/**
 * How a derived value is computed, as the generated module writes it: an
 * export, an argument's compile-time CSS, or a computation and its arguments.
 */
export type RuntimeRecipe<V = ValueGroup> = { readonly export: string } | string | Call<V, V>;

/** A computation and the recipes of its arguments. */
type Call<T, V = ValueGroup> = readonly [(args: V[]) => T, ReadonlyArray<RuntimeRecipe<V>>];

/**
 * A derived property's recipe: a {@link RuntimeRecipe}, or the call of a body
 * whose declared result is one node that is not `Any`, written as its text
 * (`(a) => body(...a).bytes`), so the page needs no value writer for it.
 */
export type Derived<V = ValueGroup> = RuntimeRecipe<V> | Call<string, V>;

/** What a recipe calls with its computed arguments: a built-in's body, {@link call} over a defined function, or {@link color}. */
export type Compute = (args: ValueGroup[]) => ValueGroup;

/**
 * A colour name a recipe's own argument writes for a colour parameter, read at
 * compile time: the colour the compile's binder makes of that name
 * ({@link spelledColor}), as a call of no arguments, so a page that writes none
 * bundles nothing for it.
 */
export function color(src: string, rgb: readonly [number, number, number], alpha: number): Compute {
  const value = spelledColor(src, rgb, alpha);
  return () => value;
}

const CTX = { modes: DEFAULT_MODES, stringify: (value: ValueGroup): string => !isValueGroupArray(value) && value.type === 'Quoted' ? value.value : emitValue(value) };

/** A defined function as a recipe calls it, with the runtime's context, so a page whose recipes all call bodies bundles neither the context nor the async refusal. */
export function call(fn: Fn): Compute {
  return (args) => {
    const result = fn(args, CTX);
    if (isThenable(result)) {
      throw new TypeError(`${fn.name}() computes asynchronously, which the runtime cannot do.`);
    }
    return result;
  };
}

/**
 * What a compiled stylesheet's module hands {@link createRuntime}. `V` is what
 * its reader makes of an export's text: a value, or the text itself on a page
 * with an `if()`, whose recipes read it only where a condition gets to it.
 */
export interface RuntimeSpec<V = ValueGroup> extends ExposedSpec {
  /** The compile-time CSS of each export a derived value reads. */
  readonly defaults: Readonly<Record<string, string>>;

  /** Each generated custom property, by name, with how it is computed. */
  readonly derived: Readonly<Record<string, Derived<V>>>;

  /** Writes a derived value that is not already text: `emitValue`, which the generated module passes only when a recipe's result needs it. */
  readonly emit?: (value: V) => string;

  /** The check a given export's value takes: `checkUnit` when a CSS form reads an export, `holdRatio` for a `%` export, none otherwise, so a page bundles only what its exports need. */
  readonly hold?: Hold<ExposedSpec>;

  /** By export, the key of each one a computed value reads as a colour, when the page takes no colour names for them (R8 spec, colour names). */
  readonly hex?: Readonly<Record<string, string>>;

  /**
   * How a value's text is read, the generated module's pick: {@link readHex}
   * when every export a recipe reads is a hex colour and no recipe holds text,
   * {@link readNamed} when the page takes colour names, {@link readUnnamed}
   * otherwise. So a page bundles only the reader it needs, and the name table
   * only when names can arrive (R8 spec, colour names).
   */
  readonly read: Reader<V>;
}

/** A reader of a value's text; `hexKey`, the export's key, when the value is given for an export that takes the hex check. */
export type Reader<V = ValueGroup> = (text: string, hexKey?: string) => V;

export type { ExportValues, StyleTarget };

/** The value writer, for a generated module whose recipes' results need it ({@link RuntimeSpec.emit}). */
export { emitValue } from '@jesscss/core/value';

export interface Runtime {
  /**
   * The custom properties `values` set: each export given, and each derived
   * value that reads one, computed from `values` and the compile-time value of
   * every export not given. Pure; usable as a React or Vue `style` object.
   */
  vars(values: ExportValues): Record<string, string>;

  /** Write {@link Runtime.vars} on `target`'s inline style, the document root by default, computed from what `target` holds of every export not given ({@link currentVars}). */
  set(values: ExportValues, target?: StyleTarget): void;
}

/** {@link Runtime.vars} alone, so a page that never calls `set` bundles no writer. */
export function createVars<V extends object | string>(spec: RuntimeSpec<V>): Runtime['vars'] {
  return (given: ExportValues): Record<string, string> => {
    const values: Record<string, string> = {};
    const out = exposedVars(spec, given, spec.hold, values);
    const parsed = new Map<string, V>();
    const read = (name: string): V => {
      let value = parsed.get(name);
      if (value === undefined) {
        const given = values[name];
        value = given === undefined ? spec.read(spec.defaults[name] ?? '') : spec.read(given, spec.hex?.[name]);
        parsed.set(name, value);
      }
      return value;
    };
    for (const property of Object.keys(spec.derived)) {
      const recipe = spec.derived[property]!;
      if (reads(recipe, values)) {
        const value = run(recipe, read, spec.read);
        out[property] = typeof value === 'string' ? value : spec.emit!(value);
      }
    }
    return out;
  };
}

/** What {@link currentVars} reads of a stylesheet. */
export interface CurrentSpec {
  readonly vars: Runtime['vars'];
  readonly keys: ExposedSpec['keys'];

  /** By generated property computed from several exports, the key of each, those its branches read included. */
  readonly reads: Readonly<Record<string, readonly string[]>>;

  /** What an export's custom property stands for: {@link percentHeld} when a `%` export is one of `reads`. */
  readonly held?: (name: string, text: string) => string;
}

/** The page's, in a browser. */
declare const document: { readonly documentElement: StyleTarget };
declare const getComputedStyle: (element: StyleTarget) => Pick<StyleTarget['style'], 'getPropertyValue'>;

/**
 * What `set` writes on a page where a value reads several exports: `vars` of
 * `given`, with each such value computed from what `target` holds of the
 * others, set on it or inherited, and the compile-time value of one it does not
 * hold. An export only a branch of an `if()` reads counts, as the `var()` in
 * that branch resolves where the property is written. A detached element has no
 * computed style, so its own is read.
 */
export function currentVars({ vars, keys, reads, held }: CurrentSpec, given: ExportValues, target: StyleTarget = document.documentElement): Record<string, string> {
  const out = vars(given);
  const all: Record<string, string> = { ...given };
  const several = Object.keys(reads).filter(property => reads[property]!.some(key => Object.hasOwn(given, key)));
  for (const key of several.flatMap(property => reads[property]!)) {
    const property = `--${keys[key]}`;
    const text = Object.hasOwn(all, key) ? '' : (getComputedStyle(target).getPropertyValue(property) || target.style.getPropertyValue(property)).trim();
    if (text !== '') {
      all[key] = held === undefined ? text : held(keys[key]!, text);
    }
  }
  const current = vars(all);
  for (const property of several) {
    if (current[property] !== undefined) {
      out[property] = current[property];
    }
  }
  return out;
}

/** A `%` export's percentage from the ratio its custom property holds, `0.5` as `50%`; any other export's text. */
export const percentHeld = (ratios: readonly string[]) => (name: string, text: string): string =>
  ratios.includes(name) ? `${formatNumber(ratioOf(Number(text) * 100, 1))}%` : text;

/** {@link Runtime.vars} and {@link Runtime.set}, writing each derived value with `emitValue` unless `spec` says otherwise. */
export function createRuntime(spec: RuntimeSpec): Runtime {
  const vars = createVars({ emit: emitValue, ...spec });
  const { keys, derived, ratios } = spec;
  const several = Object.fromEntries(Object.entries(derived).map(([property, recipe]): [string, string[]] =>
    [property, Object.keys(keys).filter(key => reads(recipe, { [keys[key]!]: '' }))]));
  return { vars, set: (values, target) => writeVars(currentVars({ vars, keys, reads: several, held: percentHeld(ratios) }, values, target), target) };
}

function reads<V>(recipe: Derived<V>, values: ExportValues): boolean {
  return typeof recipe === 'string'
    ? false
    : isCall(recipe)
      ? recipe[1].some(arg => reads(arg, values))
      : Object.hasOwn(values, recipe.export);
}

function isCall<R>(recipe: R): recipe is Extract<R, readonly unknown[]> {
  return Array.isArray(recipe);
}

/** `read` is an export's value, given or compile-time, parsed once per {@link Runtime.vars}; `text` reads a recipe's own argument. A derived property's call may give its result as text. */
function run<V>(recipe: RuntimeRecipe<V>, read: (name: string) => V, text: Reader<V>): V;
function run<V>(recipe: Derived<V>, read: (name: string) => V, text: Reader<V>): V | string;
function run<V>(recipe: Derived<V>, read: (name: string) => V, text: Reader<V>): V | string {
  if (typeof recipe === 'string') {
    return text(recipe);
  }
  if (!isCall(recipe)) {
    return read(recipe.export);
  }
  const [compute, args] = recipe;
  return compute(args.map(arg => run(arg, read, text)));
}

/** The hex check's error; `named` when what was given reads as a colour name, so the option that takes names would help. */
const notHex = (key: string, given: string, named: boolean): TypeError =>
  new TypeError(`\`${key}\` received \`${given.trim()}\`, which is not a hex colour${named ? '; set `colorNames: true` in the Jess plugin options to accept colour names' : ''}.`);

/** A hex colour, `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`, and nothing else: the reader of a page whose recipes read only colour exports. */
export function readHex(text: string, hexKey?: string): Value {
  const src = text.trim();
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(src)) {
    const { rgb, alpha } = parseHex(src);
    return spelledColor(src, rgb, alpha);
  }
  throw notHex(hexKey ?? 'a colour export', text, /^\s*[a-z]+(?:[\s,]|$)/i.test(text));
}

/** A value with colour names read as colours. */
export const readNamed: Reader = (text, hexKey) => parseValue(text, gated(sniffLiteral, text, hexKey));

/** A value with a colour name read as the keyword it spells. */
export const readUnnamed: Reader = (text, hexKey) => parseValue(text, gated(sniffUnnamed, text, hexKey));

type Literal = (word: string) => Value;

/**
 * `literal`, reading an `rgb()` or `hsl()` too: what each `…OrCall` reader does,
 * which a page has when its stylesheet itself gives an exposed variable as one,
 * so no other page bundles it.
 */
const orCall = (word: string, literal: Literal): Value => isColorCall(word) ? readColorCall(word) : readWord(word, literal);

export const readHexOrCall: Reader = (text, hexKey) => isColorCall(text.trim()) ? readColorCall(text.trim()) : readHex(text, hexKey);
export const readNamedOrCall: Reader = (text, hexKey) => parseValue(text, gated(sniffLiteral, text, hexKey), orCall);
export const readUnnamedOrCall: Reader = (text, hexKey) => parseValue(text, gated(sniffUnnamed, text, hexKey), orCall);

/** `literal`, refusing each word a colour name could be for an export that takes the hex check: a name anywhere in a list is refused, and a function word fails in the reader first. */
const gated = (literal: Literal, given: string, hexKey: string | undefined) => hexKey === undefined
  ? literal
  : (word: string): Value => {
      if (/^[a-z]/i.test(word)) {
        throw notHex(hexKey, given, true);
      }
      return literal(word);
    };

/**
 * A value as the runtime is given it: a comma list of space lists of
 * literals. ponytail: no `calc(…)`, nor any function but `rgb()` and
 * `hsl()` on a page that takes them ({@link orCall}).
 */
function parseValue(text: string, literal: Literal, read = readWord<Value>): ValueGroup {
  const items = split(text, ',').map((item) => {
    const words = split(item, ' ').map(word => read(word, literal));
    return words.length === 1 ? words[0]! : words;
  });
  return items.length === 1 ? items[0]! : makeList(items, ',');
}

function readWord<T>(word: string, literal: (word: string) => T): T {
  if (word.includes('(') && word[0] !== '"' && word[0] !== '\'') {
    throw new TypeError(`The runtime computes from CSS literals (#c00, 8px, red); "${word}" is a function.`);
  }
  return literal(word);
}

/** `text` split at each `separator` outside parentheses and quotes; `' '` splits at any whitespace run. */
function split(text: string, separator: ',' | ' '): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote !== '') {
      quote = c === quote && text[i - 1] !== '\\' ? '' : quote;
    } else if (c === '"' || c === '\'') {
      quote = c;
    } else if (c === '(') {
      depth++;
    } else if (c === ')') {
      depth--;
    } else if (depth === 0 && (separator === ',' ? c === ',' : /\s/.test(c))) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter(part => part);
}

/*
 * What the condition of an `if()` over an exported variable runs (core's
 * `ExportTest`). The generated module writes `and`, `or`, `not`, the branches
 * and a word's equality as JavaScript over the export's text, so a page bundles
 * below only what its own conditions ask.
 */
export { compareNumber, equalNumber, hasUnit, holdsKeptOperation, isColor, isKeyword, isNumber, isString, isTruthy, numericGround } from '@jesscss/core/value';

/** What text built from an exposed variable writes of a string: `quotedBytes` puts it in quotes, {@link unquoted} takes it out of them, as `@{x}` does. */
export { quotedBytes } from '@jesscss/core/value';

/** Math on an exposed variable that a function, a condition or text reads. */
export { minus, modulo, over, plus, times } from '@jesscss/core/value';

export const unquoted = (text: string): string => text.trim().replace(/^(["'])((?:\\.|(?!\1)[^\\])*)\1$/s, '$2');

/** An export's text as a condition reads it, as {@link readUnnamed} does; a comma list's text is its items', so no value writer comes with it. */
export function readGiven(text: string, read = readWord<Value>): ValueGroup {
  const items = split(text, ',').map((item) => {
    const words = split(item, ' ').map(word => read(word, sniffUnnamed));
    return words.length === 1 ? words[0]! : words;
  });
  return items.length === 1 ? items[0]! : { type: 'List', value: items, sep: ',', selector: false, bytes: items.map(bytesOf).join(', ') };
}

/** A list an exposed variable is an item of, made of its items: what a function over that list takes. */
export const spaced = (...items: readonly ValueGroup[]): ValueGroup => items;
export const commas = (...items: readonly ValueGroup[]): ValueGroup => makeList(items, ',');

export const readGivenOrCall = (text: string): ValueGroup => readGiven(text, orCall);

const bytesOf = (value: ValueGroup): string => isValueGroupArray(value) ? value.map(bytesOf).join(' ') : value.bytes;

/** Whether `text` is a hex of the colour. A function is refused, as one could be that colour. */
export const isHexOf = (text: string, rgb: readonly number[], alpha: number): boolean =>
  readWord(text.trim(), word => /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(word) && colorCompare(parseHex(word), { rgb, alpha }) === 0);

/** {@link isHexOf}, of an `rgb()` or `hsl()` too. */
export const isColorOf = (text: string, rgb: readonly number[], alpha: number): boolean =>
  isColorCall(text.trim()) ? colorCompare(readColorCall(text.trim()), { rgb, alpha }) === 0 : isHexOf(text, rgb, alpha);

/** The compiler's comparison of two values as a condition asks it (core `evalGuard`): not true of math kept for its units, which has no value. */
export const holds = (op: string, left: ValueGroup, right: ValueGroup): boolean =>
  !holdsKeptOperation(left) && !holdsKeptOperation(right) && compare(op, left, right);

/** {@link holds}, false where two values have no order. */
export const matches = (op: string, left: ValueGroup, right: ValueGroup): boolean =>
  !holdsKeptOperation(left) && !holdsKeptOperation(right) && compareMatch(op, left, right);

/** A type predicate of one value; a space list is of none. */
export const typeIs = (value: ValueGroup, is: (value: Value, unit?: string) => boolean, unit?: string): boolean =>
  !isValueGroupArray(value) && is(value, unit);

/** The type check `name` of `values`. */
export const typeOf = (name: string, values: readonly ValueGroup[]): boolean =>
  values.every((value): value is Value => !isValueGroupArray(value)) && typeCheck(name, values);
