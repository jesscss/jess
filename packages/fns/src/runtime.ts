import { isThenable } from '@jesscss/awaitable-pipe';
import { exposedVars, formatNumber, ratioOf, type ExportValues, type ExposedSpec, type Hold, type StyleTarget, type Vars } from '@jesscss/patch-css';
import type { Fn, Value, ValueGroup } from '@jesscss/core/value';
import { colorCompare, compare, compareMatch, DEFAULT_MODES, emitValue, holdsKeptOperation, isColorCall, isValueGroupArray, makeList, parseHex, readColorCall, sniffLiteral, sniffUnnamed, spelledColor, typeCheck } from '@jesscss/core/value';

/**
 * The browser runtime for a stylesheet's exposed variables (ledger A4,
 * docs/architecture/core/spec/R8-browser-runtime.md). The compiled CSS reads
 * each one as `var(--name, …)` and each value CSS cannot compute from one as a
 * generated custom property. The generated module writes, for each of those,
 * the compile's own steps as JavaScript over the functions the compile ran;
 * setting a variable sets its property and runs the ones that depend on it.
 * Nothing here serializes CSS.
 */

/** By key, each exposed variable's text: given, held by the page, or as compiled; none for one built from others that is not given. */
export type Texts = Readonly<Record<string, string>>;

/** An exposed variable's value, read once a `set()`; `own` computes one built from others, while it is not given. */
export type ReadValue = (key: string, own?: (texts: Texts, value: ReadValue) => ValueGroup) => ValueGroup;

/**
 * A generated custom property: its CSS, the keys of the exposed variables that
 * decide it, and of those only the CSS of one of its branches reads, through a `var()`.
 */
export type Derived = readonly [compute: (texts: Texts, value: ReadValue) => string, reads: readonly string[], named?: readonly string[]];

/** What a compiled stylesheet's module hands {@link createVars}. */
export interface RuntimeSpec extends ExposedSpec {
  /** The compile-time CSS of each exposed variable a computed value reads, but one built from others. */
  readonly defaults: Texts;
  readonly derived: Readonly<Record<string, Derived>>;

  /** The check a given value takes: the least the page's variables need, so a page bundles no other. */
  readonly hold?: Hold<ExposedSpec>;

  /** Runs each computed value over the variables' own values, where one reads them: {@link valuesBy} the reader the page needs. */
  readonly values?: (texts: Texts, defaults: Texts, given: ExportValues) => (compute: Derived[0], reads: readonly string[]) => string;

  /** What a variable's custom property stands for, where the page reads it: {@link percentHeld} for a `%` one. */
  readonly stands?: (key: string, text: string) => string;

  /** What the page holds of each variable read beside one that is given: {@link heldOn}, where a value is computed from several. */
  readonly held?: (spec: RuntimeSpec, reads: readonly string[], given: ExportValues, target: StyleTarget) => Texts;
}

/**
 * A reader of a value's text, the generated module's pick: {@link readHex} when
 * every variable is a hex colour and nothing else is read, {@link readNamed}
 * when the page takes colour names, else {@link readGiven}, or
 * {@link readUnnamed} for the hex check. So a page bundles only the reader it
 * needs, and the name table only when names can arrive. `hex`: the value is
 * given for a variable that takes the hex check.
 */
export type Reader = (text: string, hex?: boolean) => ValueGroup;

export type { ExportValues, StyleTarget, Vars };

/** The value writer, for a generated module whose computed values need it. */
export { emitValue } from '@jesscss/core/value';

/** A colour name the stylesheet writes for a colour parameter, as the value the compile reads it as. */
export { spelledColor as color, computedColor } from '@jesscss/core/value';

/** What text built from a value writes of it: a string's content, else its CSS. */
export const content = (value: ValueGroup): string => !isValueGroupArray(value) && value.type === 'Quoted' ? value.value : emitValue(value);

const CTX = { modes: DEFAULT_MODES, stringify: content };

/** `fn` of `args`, checked and bound as the compile binds them, so a page whose calls all go to a function's body bundles none of it. */
export function call(fn: Fn, args: ValueGroup[]): ValueGroup {
  const result = fn(args, CTX);
  if (isThenable(result)) {
    throw new TypeError(`${fn.name}() computes asynchronously, which the runtime cannot do.`);
  }
  return result;
}

/** The page's, in a browser. */
declare const getComputedStyle: (element: StyleTarget) => Pick<StyleTarget['style'], 'getPropertyValue'>;

/**
 * The custom properties `given` sets: each variable given, and each computed
 * one that depends on it, from `given`, what `target` holds of the others, and
 * their compile-time values. With no `target` it is pure, and usable as a React
 * or Vue `style` object.
 */
export const createVars = (spec: RuntimeSpec): Vars => (given, target) => {
  const { defaults, derived, hold, held, values } = spec;
  const out = exposedVars(spec, given, hold);
  const texts: Record<string, string> = { ...defaults, ...given };
  const run = values?.(texts, defaults, given) ?? (compute => compute(texts, undefined!));
  for (const [property, [compute, reads, named = []]] of Object.entries(derived)) {
    if ((target ? [...reads, ...named] : reads).some(key => key in given)) {
      if (target) {
        Object.assign(texts, held?.(spec, reads, given, target));
      }

      /* A custom property set to nothing is removed, and the fallback, what the compile wrote, is back: a space makes a declaration that reads it invalid. */
      out[property] = run(compute, reads) || ' ';
    }
  }
  return out;
};

/**
 * Runs what reads the variables' values, each `read` from its text once a
 * `set()`; `hex`, the key of each that takes the hex check. An error names what
 * was given.
 */
export const valuesBy = (read?: Reader, hex: readonly string[] = []): NonNullable<RuntimeSpec['values']> => (texts, defaults, given) => {
  const known: Record<string, ValueGroup> = {};
  const value: ReadValue = (key, own) => {
    const text = texts[key];
    return known[key] ??= text === undefined ? own!(texts, value) : read!(text, hex.includes(key) && text !== defaults[key]);
  };
  return (compute, reads) => {
    try {
      return compute(texts, value);
    } catch (error) {
      const from = reads.filter(key => key in given).map(key => `\`${key}\` received \`${given[key]!}\``).join(', ');
      const message = error instanceof Error ? error.message : String(error);
      throw new TypeError(`${from}${message[0] === ',' ? '' : ': '}${message}`);
    }
  };
};

/** What `target` holds of each of `reads` that is not given, set on it or inherited. A detached element has no computed style, so its own is read. */
export function heldOn({ keys, stands }: RuntimeSpec, reads: readonly string[], given: ExportValues, target: StyleTarget): Texts {
  const texts: Record<string, string> = {};
  for (const key of reads) {
    if (!(key in given)) {
      const name = `--${keys[key]!}`;
      const text = (getComputedStyle(target).getPropertyValue(name) || target.style.getPropertyValue(name)).trim();
      if (text) {
        texts[key] = stands?.(key, text) ?? text;
      }
    }
  }
  return texts;
}

/** A `%` variable's percentage from the ratio its custom property holds, `0.5` as `50%`; any other text, one a script wrote on the element too. */
export const percentHeld = (ratios: readonly string[]) => (key: string, text: string): string =>
  ratios.includes(key) && !Number.isNaN(Number(text)) ? `${formatNumber(ratioOf(Number(text) * 100, 1))}%` : text;

/** The hex check's error, which {@link valuesBy} puts the value given before; `named` when what was given reads as a colour name, so the option that takes names would help. */
const notHex = (named: boolean): TypeError =>
  new TypeError(`, which is not a hex colour${named ? '; set `colorNames: true` in the Jess plugin options to accept colour names' : ''}.`);

/** A hex colour, `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`, and nothing else: the reader of a page whose recipes read only colour exports. */
export function readHex(text: string): Value {
  const src = text.trim();
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(src)) {
    const { rgb, alpha } = parseHex(src);
    return spelledColor(src, rgb, alpha);
  }
  throw notHex(/^\s*[a-z]+(?:[\s,]|$)/i.test(text));
}

/** A value with colour names read as colours. */
export const readNamed: Reader = (text, hex) => parseValue(text, gated(literalOf(sniffLiteral), hex), makeList);

/** A value with a colour name read as the keyword it spells. */
export const readUnnamed: Reader = (text, hex) => parseValue(text, gated(literalOf(sniffUnnamed), hex), makeList);

type Literal = (word: string) => Value;

/**
 * `literal`, reading an `rgb()` or `hsl()` too: what each `…OrCall` reader does,
 * which a page has when its stylesheet itself gives an exposed variable as one,
 * so no other page bundles it.
 */
const orCall = (literal: Literal): Literal => word => isColorCall(word) ? readColorCall(word) : literal(word);

const literalOf = (literal: Literal): Literal => word => readWord(word, literal);

export const readHexOrCall: Reader = text => isColorCall(text.trim()) ? readColorCall(text.trim()) : readHex(text);
export const readNamedOrCall: Reader = (text, hex) => parseValue(text, orCall(gated(literalOf(sniffLiteral), hex)), makeList);
export const readUnnamedOrCall: Reader = (text, hex) => parseValue(text, orCall(gated(literalOf(sniffUnnamed), hex)), makeList);

/** `literal`, refusing each word a colour name could be for an export that takes the hex check: a name, or a function, anywhere in a list is refused. */
const gated = (literal: Literal, hex = false): Literal => hex
  ? (word) => {
      if (/^[a-z]/i.test(word)) {
        throw notHex(!word.includes('('));
      }
      return literal(word);
    }
  : literal;

/** A list of `items`, whose text needs no value writer. */
type Listed = (items: readonly ValueGroup[], sep: ',' | '/') => ValueGroup;

/**
 * A value as the runtime is given it: a comma list of space lists of `/` lists
 * of literals, as a stylesheet reads one. ponytail: no `calc(…)`, nor any
 * function but `rgb()` and `hsl()` on a page that takes them ({@link orCall}).
 */
function parseValue(text: string, read: Literal, list: Listed): ValueGroup {
  const listed = (part: string, sep: ',' | '/', of: (item: string) => ValueGroup): ValueGroup => {
    const items = split(part, sep).map(of);
    return items.length === 1 ? items[0]! : list(items, sep);
  };
  return listed(text, ',', (item) => {
    const words = split(item, ' ').map(word => listed(word, '/', read));
    return words.length === 1 ? words[0]! : words;
  });
}

function readWord<T>(word: string, literal: (word: string) => T): T {
  if (word.includes('(') && word[0] !== '"' && word[0] !== '\'') {
    throw new TypeError(`The runtime computes from CSS literals (#c00, 8px, red); "${word}" is a function.`);
  }
  return literal(word);
}

/** `text` split at each `separator` outside parentheses and quotes; `' '` splits at any whitespace run that is not beside a `/`. */
function split(text: string, separator: ',' | ' ' | '/'): string[] {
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
    } else if (depth === 0 && (separator === ' ' ? /\s/.test(c) && !/^\s*\//.test(text.slice(i)) && !/\/\s*$/.test(text.slice(0, i)) : c === separator)) {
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

/** What text built from an exposed variable writes of a string: `quotedBytes` puts it in quotes, {@link unquoted} takes what a page is given out of them, as `@{x}` does. */
export { quotedBytes, quotedText } from '@jesscss/core/value';

/** Math on an exposed variable that a function, a condition or text reads. */
export { minus, minusColor, modulo, moduloColor, over, overColor, plus, plusColor, times, timesColor } from '@jesscss/core/value';

export const unquoted = (text: string): string => text.trim().replace(/^(["'])((?:\\.|(?!\1)[^\\])*)\1$/s, '$2');

/** An export's text as a condition reads it, as {@link readUnnamed} does; a list's text is its items', so no value writer comes with it. */
export const readGiven = (text: string): ValueGroup => givenBy(literalOf(sniffUnnamed), text);
export const readGivenOrCall = (text: string): ValueGroup => givenBy(orCall(literalOf(sniffUnnamed)), text);

const givenBy = (read: Literal, text: string): ValueGroup =>
  parseValue(text, read, (value, sep) => ({ type: 'List', value, sep, selector: false, bytes: value.map(bytesOf).join(sep === ',' ? ', ' : ' / ') }));

/** A list an exposed variable is an item of, made of its items: what a function over that list takes. */
export const spaced = (...items: readonly ValueGroup[]): ValueGroup => items;
export const commas = (...items: readonly ValueGroup[]): ValueGroup => makeList(items, ',');
export const slashes = (...items: readonly ValueGroup[]): ValueGroup => makeList(items, '/');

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
