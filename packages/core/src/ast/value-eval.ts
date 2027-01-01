/**
 * The VALUE domain + the synchronous VALUE-EVALUATOR seam.
 *
 * Two things live here, both boundary-clean (imports only pure types):
 *
 *  1. The runtime value nodes (`Value`) — the typed *results* an evaluation
 *     produces and hands to functions/visitors (`Dimension`/`Color`/`Quoted`/
 *     `Keyword`/`Any`/`UrlValue`/`List`/`Bool`/`Null`), distinct from the value AST
 *     (`Operation`/`FunctionCall`/…) that describes HOW to compute. A value
 *     `Color` has semantic fields such as `rgb` and `alpha`; a value
 *     `Dimension` has `number` and `unit`.
 *
 *  2. The `ValueEvaluator` seam — an injected interface whose currency is TYPED
 *     value objects rather than serialized bytes, so pattern-match-by-type,
 *     type-fns, and calc/escaping survive it. Implementation: `evaluator.ts`.
 *
 * REPRESENTATION: the internal emit lane may carry inert literal bytes as a BARE
 * `string` until a typed consumer needs a value node. That is an implementation
 * detail, not the function/visitor contract: any operation, comparison, typed
 * function parameter, plugin value lookup, or visitor value hook receives typed
 * value nodes with semantic payload fields. Adjacent value terms are the raw
 * recursive array shape, not a space-separator List.
 *
 * Sync by default: `operate`/`compare`/`typeCheck` are synchronous;
 * only `call` returns `MaybePromise` (a genuinely async built-in — `data-uri`, or
 * an async color-format fn — forces the enclosing declaration's emit onto the
 * async branch, scoped to that leaf).
 */

import type { MaybePromise } from '@jesscss/awaitable-pipe';
import type { FunctionMode, MathMode, UnitMode, UnresolvedBuiltinsMode } from '../types/modes.js';
import type { Fn, FnCtx, FnIo } from './functions/types.js';
import type { Operation, ValueSlot } from './nodes.js';

/* --------------------------------------------------------- value domain */

/**
 * A number + unit result, e.g. `3px`, `50%`, `5`. The value-domain `Dimension`
 * (module-qualified against the AST `Dimension` node in `nodes.ts`).
 */
export interface Dimension {
  readonly type: 'Dimension';
  readonly number: number;

  /**
   * The DISPLAY unit (what {@link serializeDimension} emits), e.g. `px`, `%`, ``.
   * For an arithmetic result it is derived from {@link numerator}/{@link denominator}
   * per less.js `Unit.genCSS` (single numerator → that unit; else the {@link backupUnit};
   * else the first denominator; else empty).
   */
  readonly unit: string;

  /**
   * CompoundSelector-unit multiset carried across chained arithmetic (less.js `Unit`).
   * Present only on an operation RESULT whose units don't collapse to a single
   * `unit` (e.g. `cats*dogs`, `px/s`); absent on a plain authored dimension, where
   * the unit multiset is simply `[unit]` (numerator) / `[]` (denominator).
   */
  readonly numerator?: readonly string[];
  readonly denominator?: readonly string[];

  /** less.js `Unit.backupUnit`: the authored unit, shown when the numerator isn't singular. */
  readonly backupUnit?: string;

  /**
   * §4.7 — the AUTHORED expression this value was computed from, WITHOUT a
   * `calc()` wrapper (`1.4em * 14px`), in authored operand order.
   *
   * Present only under `unitMode: 'preserve'` and only while the composed unit
   * multiset has no CSS spelling. It is a SPELLING, never the value: `number`
   * and `numerator`/`denominator` remain the computed truth, so `unit()` reads a
   * real magnitude and a later operation still cancels the multiset
   * (`1px * 1px / 1px` → `1px`, at which point the unit is expressible again and
   * this field is simply not carried forward).
   *
   * Math the author wrote in a `calc()` prints it (`calc((1px * 2px))`), and so
   * does `.scss`. A value on its own prints its number in `raw`, because a browser
   * drops a `calc()` of a unit CSS does not have.
   *
   * The same spelling is carried, in every unit mode, by a `calc()` whose
   * argument is written as a paren group: it stays a `calc()`, whose result the
   * property clamps (P35). Around one value nothing computes the group keeps its
   * parens (owner 2026-10-06: `calc((10px))` is `10px` spelled `(10px)`); around
   * a calculation that resolves they are dropped (owner 2026-10-07:
   * `calc((min(-5px, 1px)))` is `-5px` spelled `-5px`). A typed consumer still
   * reads the magnitude.
   */
  readonly preserved?: string;

  /** Whether {@link preserved} holds a `+` or `-`, so it is grouped as an operand. */
  readonly preservedSum?: boolean;

  /** Canonical emitted bytes (byte-faithful; produced by the free serializer). */
  readonly raw: string;
}

/** A color result. `format`/`modernSyntax`/`authored` preserve output spelling. */
export interface Color {
  readonly type: 'Color';

  /** RAW (unrounded, unclamped) channels; derived from `hsl` when that is present. */
  readonly rgb: readonly [number, number, number];
  readonly alpha: number;

  /**
   * OPTIONAL / LAZY HSL source of truth (perf-neutral, converged-shape addition).
   * Present ONLY when the color was authored or derived in HSL (`hsl(...)`, or an
   * hsl op like `lighten`/`desaturate`); ABSENT for static hex/rgb literals so
   * they never allocate it. When present, it is the exact hsl carried across
   * chained hsl ops (no rgb round-trip → no hue drift), mirroring the legacy
   * `Color._hslChannels`. Unclamped: `[h(deg), s(0-1), l(0-1)]`. Read it through
   * `colorHsl(c)` (which derives from rgb when absent).
   */
  readonly hsl?: readonly [number, number, number];

  /** Output-format tag (a small opaque enum value; see `color.ts` HEX/RGB/HSL). */
  readonly format: number;
  readonly modernSyntax?: boolean;

  /** Whether {@link raw} is how the author spelled it (`#aaa`, `blue`), which prints as it is; absent for a computed colour. */
  readonly authored?: true;

  /**
   * SOURCE-FORMAT preservation for an un-operated color CONSTRUCTOR (the verbatim
   * rule applied to `rgb`/`hsl` literals — `rgb(50%,0,0)` stays `rgb(50%, 0, 0)`,
   * `hsl(0deg,…)` keeps `deg`, an alpha `50%` stays `50%`). Mirrors what the legacy
   * `Color` reproduces from its channel/alpha source tuples. All ABSENT for hex/
   * named literals and for OPERATED results (a new color drops them → canonical
   * channels), so the common path allocates nothing.
   *
   * `rgbPct[i]` = the authored percent (raw number) when RGB channel `i` was written
   * as `%`, else `undefined`; the field is present only when some channel used `%`.
   */
  readonly rgbPct?: readonly (number | undefined)[];

  /** Authored alpha percent (raw number) when alpha was written as `%`; else absent (alpha emits as a decimal). */
  readonly alphaPct?: number;

  /** Authored hue unit (`deg`/`turn`/`rad`/`grad`/…) for an HSL constructor; absent → unitless/derived (non-modern drops it, modern defaults to `deg`). */
  readonly hueUnit?: string;
  readonly raw: string;
}

/** A quoted string result (`~"..."` escaping tracked). */
export interface Quoted {
  readonly type: 'Quoted';
  readonly value: string;
  readonly quote: string;
  readonly escaped: boolean;
  readonly raw: string;
}

/** A non-operable identifier (`solid`, `red` before color-ification). */
export interface Keyword {
  readonly type: 'Keyword';
  readonly value: string;
  readonly raw: string;

  /** The paren groups written around it where it is text ({@link Any.groups}); `0` otherwise. */
  readonly groups: number;

  /** The number a script's text spells, which `coerceNumberWord` reads it as. Not set on a word a stylesheet wrote or made. */
  readonly number?: number;
}

/**
 * The CSS type a call written out as-is produces, read from its name: `color`
 * for a colour function, `numeric` for a css-values-4 §10 math function (its
 * exact type follows from its arguments, §10.9), `null` when only the browser
 * knows (`var()`, an unknown function).
 */
export type CallResult = 'color' | 'numeric' | 'other' | null;

/**
 * A call written out as-is (an unknown or CSS function, a built-in that could
 * not compute, a built-in's CSS form), as structure: the evaluated twin of the
 * parse tree's `FunctionCall`. `args` are its evaluated arguments as written,
 * any of which may be such a call in turn, `bytes` its spelling. It travels
 * with the value, so a callable that receives it can read the call rather than
 * its bytes (docs/design/CSS-NATIVE-BUILTINS.md §3.2). Every reader that does
 * not ask for the structure reads it as the keyword that spells it.
 */
export interface FunctionCall {
  readonly type: 'FunctionCall';
  readonly name: string;
  readonly args: ValueGroup;
  readonly result: CallResult;

  /** A built-in's CSS form, which a type predicate reads by {@link result}; an authored call is not (Q10). */
  readonly computed: boolean;
  readonly raw: string;
}

/**
 * Arithmetic that has not computed, as structure: the evaluated twin of the
 * parse tree's `Operation`, spelled `bytes`. What a `calc()` holds when its math
 * cannot compute, and what math written in any math function is (css-values-4
 * §10; docs/design/CSS-NATIVE-BUILTINS.md §3.2). `kept` when the compile kept it
 * (V18, V27, V38) rather than the author writing it in a math function, so it
 * is that `calc()`'s arithmetic wherever more math reads it (V27). An `op` of
 * `''` is a paren group around `left`. Operands written in a math function that
 * nothing reads as values stay literal.
 */
export interface Arithmetic {
  readonly type: 'Arithmetic';
  readonly op: string;
  readonly left: EvalValue;
  readonly right: EvalValue;
  readonly kept: boolean;
  readonly raw: string;

  /** The operation written in a math function, whose number operands {@link arithmeticOperand} reads only if something asks. */
  readonly written: Operation | null;

  /**
   * What a value prints for Less math beside a `/` the math mode does not
   * divide, each side computed: `12px / 1 + 1` prints `12px / 2` (ledger P35).
   * Only printing reads it; whatever computes reads the math. `null` for any
   * other arithmetic, which prints `raw`.
   */
  readonly sides: readonly ValueGroup[] | null;
}

/**
 * Text of no known type, printed as it is: an escaped string, or what an
 * unquoting function such as Less `e()` returns. The parsed AST's `Any.raw` is
 * source text; this is already evaluated.
 */
export interface Any {
  readonly type: 'Any';

  /** The text, in the field a word and a string hold theirs in too. */
  readonly value: string;

  /** {@link value} as CSS, which every value has as `bytes`. */
  readonly raw: string;

  /**
   * PROVENANCE, not a second value: the quote an escaped string (`~"…"`,
   * `~'…'`, `e()`) was written with, `''` for any other opaque text. Nothing in
   * the value domain computes with it; it is what lets a legacy plugin receive
   * the escaped `tree.Quoted` Less 4.x hands it, and what keeps a URL rewrite
   * out of an escaped `url()` body. Non-optional and factory-defaulted, so
   * every `Any` realizes one hidden class.
   */
  readonly escapedQuote: string;

  /**
   * How many paren groups the author wrote around this text (ledger J16): text
   * is never a resolved calculation, so the groups are printed where it is
   * written — a value, an operand of math — and not where it is spliced into a
   * selector, a property or a string, or read by a callable, which take
   * `bytes`, the text alone. Factory-defaulted to `0`, so every value keeps
   * one hidden class.
   */
  readonly groups: number;
}

/**
 * The separator fact carried by a materialized list value.
 *
 * A List is an explicit comma, slash or semicolon boundary. Adjacent terms are
 * the raw recursive {@link ValueGroup} array and emit with spaces by default.
 * Less semicolon argument groups lower to comma at the grammar boundary; a `;`
 * List only comes from a CSS function body (`if(style(--x: y): a; else: b)`).
 */
/** `' '` only in a list a script's function is given or returns (`script-values.ts`): the engine holds a space-separated list as the plain group. */
export type ListSeparator = ',' | '/' | ';' | ' ';

/** A list result with an explicit separator fact. Delimiters are `Block` values. */
export interface List {
  readonly type: 'List';

  /** The one semantic payload of a List. */
  readonly value: readonly ValueGroup[];
  readonly sep: ListSeparator;

  /**
   * Whether this is a selector list: a `selector(…)` capture, `&` read as a value or a
   * `selector.parse()` result. Interpolated into a selector it is placed as `&` is,
   * where a plain list is text (ledger P49, P50; owner 2026-10-21).
   */
  readonly selector: boolean;
  readonly raw: string;
}

/**
 * A delimiter-preserving value wrapper. Square `Block`s are Sass bracketed
 * lists around any structural value group; paren `Block`s preserve ordinary
 * grouping; curly `Block`s are css-values-5 §3.1.1 `{}`-wrapped arguments.
 * Delimiters are intentionally not folded into List, so a list can be reused
 * with or without brackets by a universal list function.
 */
export interface Block {
  readonly type: 'Block';
  readonly value: ValueGroup;
  readonly delimiter: 'paren' | 'square' | 'curly';
  readonly escaped?: boolean;
  readonly raw: string;
}

/** A boolean result (guards, logical fns). */
export interface Bool {
  readonly type: 'Bool';
  readonly value: boolean;
  readonly raw: string;
}

/**
 * An empty / absent value — the `null` literal (§4.3). It emits nothing AND
 * drops the separator that would follow it, which is Sass's list elision
 * (ledger M5, built for merge).
 *
 * `explicit` is PROVENANCE, not a second value: an author-written `null` and an
 * absent/unbound value are the same VALUE but not the same FACT, and core
 * already mints the implicit one (M5's unbound optional self-ref). A flag keeps
 * ONE value type rather than growing a second node — and it is NON-optional and
 * factory-defaulted so every `Null` realizes one hidden class (§9's
 * `inMathFunction` rule, NOT `Block.boundary`'s optional shape).
 */
export interface Null {
  readonly type: 'Null';

  /** The author WROTE `null`, rather than core minting an absent value. */
  readonly explicit: boolean;
  readonly raw: string;
}

/**
 * One effective key/value pair of a {@link Collection}. Entries retain the
 * first matching slot's order after later-wins overlay folding.
 *
 * `key` is a full {@link ValueGroup}, not a string: a Sass map key is a VALUE
 * (`(1: a)` keys on the number `1`, `(#c6538c: a)` on a colour), and equality is
 * value equality, never byte equality. It is a `ValueGroup` rather than a
 * scalar `Value` so parsers can hand over sequence keys without a breaking
 * narrowing here.
 *
 * `important` is a BYTE fact carried from the authoring dialect so the canonical
 * spelling survives a round trip (`{ a: 1 !important }`). It is omitted on the
 * ordinary entry, keeping the common shape monomorphic.
 */
export interface CollectionEntry {
  readonly key: ValueGroup;
  readonly value: ValueGroup;

  readonly important?: boolean;
}

/**
 * A MAP result — the value-domain projection of the AST `Collection` node in
 * `nodes.ts`, module-qualified against it exactly as the value {@link Dimension}
 * is against the AST `Dimension`.
 *
 * An AST `Collection` is always data. SCSS nested-property structure uses the
 * distinct AST `NestedPropertyBlock` and is expanded before this value boundary.
 *
 * Entries are ORDERED and key-equality-sensitive, matching Sass map semantics.
 * A Collection is also a LIST of pairs: `groupItems` yields each entry as a
 * two-item `[key, value]` group, so `length((a: 1, b: 2))` is 2 and
 * `nth((a: 1, b: 2), 1)` is `a 1` with no map-specific code in the list fns.
 *
 * `bytes` is the canonical Jess collection spelling `{ a: 1; b: 2 }` (`{}` when
 * empty) — deliberately NOT the Sass paren-map syntax, which is INPUT syntax the
 * parser lowers away.
 */
export interface Collection {
  readonly type: 'Collection';
  readonly entries: readonly CollectionEntry[];
  readonly raw: string;
}

/**
 * A `url(...)` consumed through the typed value boundary. The parser-owned AST
 * wrapper is projected here without exposing its inner syntax to functions;
 * `bytes` already includes the wrapper and any configured URL transform.
 */
export interface UrlValue {
  readonly type: 'Url';
  readonly raw: string;
}

export type Value = Dimension | Color | Quoted | Keyword | FunctionCall | Arithmetic | Any | UrlValue | List | Block | Bool | Null | Collection;

/**
 * The canonical structural value carrier. A raw array is a default
 * space-separated sequence; explicit comma/slash boundaries use {@link List}.
 * Arrays may nest only as syntax already permits nested value groups (for
 * example, rows inside a comma List); no wrapper node is introduced.
 */
export type ValueGroup = Value | readonly ValueGroup[];

/** Narrow a structural value group to its raw default-spaced array form. */
export const isValueGroupArray = (value: ValueGroup): value is readonly ValueGroup[] => Array.isArray(value);

export const isDimension = (value: ValueGroup | undefined): value is Dimension =>
  value !== undefined && !isValueGroupArray(value) && value.type === 'Dimension';

/** Guard untrusted direct-call input without creating a compatibility wrapper. */
export const isValueGroup = (value: unknown): value is ValueGroup =>
  Array.isArray(value)
    ? value.every(isValueGroup)
    : typeof value === 'object' && value !== null && 'type' in value;

/**
 * A value in the internal evaluation lane: either a typed value node/group, or
 * inert literal bytes that have not yet crossed a typed boundary.
 */
export type EvalValue = ValueGroup | string;

/** Emit a value's bytes. A bare-string literal is its own bytes. */
/**
 * Whether a value ELIDES from the group holding it. `null` emits nothing AND
 * drops the separator that would follow it (§4.3, ledger M5) — measured on
 * dart-sass 1.101.0: `b: 1px null 2px` is `b: 1px 2px`, not `b: 1px  2px`.
 *
 * A nested group elides only when it is NON-EMPTY and every member elides, so an
 * authored empty group keeps its present (empty-bytes) behavior.
 */
export const isElided = (v: ValueGroup): boolean =>
  isValueGroupArray(v) ? v.length > 0 && v.every(isElided) : v.type === 'Null';

/**
 * Join a group's members with `glue`, DROPPING each elided member along with the
 * separator it would have carried. Written as a loop rather than
 * `filter().map().join()` so the common (no-`null`) path allocates nothing.
 * `authored` holds the run written before each member, replayed by
 * {@link itemBoundary} (a call written out as-is, ledger F11).
 */
export const joinGroup = (
  v: readonly ValueGroup[],
  glue: string,
  emit: (item: ValueGroup) => string,
  authored?: readonly (string | undefined)[],
  compress = false
): string => {
  let out = '';
  let empty = true;
  for (let i = 0; i < v.length; i++) {
    const item = v[i]!;
    if (isElided(item)) {
      continue;
    }
    const bytes = emit(item);
    out = empty ? bytes : out + itemBoundary(authored?.[i - 1], glue, compress, bytes) + bytes;
    empty = false;
  }
  return out;
};

export const emitValue = (v: EvalValue): string =>
  typeof v === 'string' ? v : isValueGroupArray(v) ? joinGroup(v, ' ', emitValue) : v.type === 'Any' && v.groups !== 0 ? writtenText(v) : v.raw;

/**
 * Text as it is written: in the paren groups the author wrote around it
 * ({@link Any.groups}). Owner 2026-10-09: "everywhere that is text should print
 * AS WRITTEN".
 */
export const writtenText = (v: Any | Keyword, bytes = v.raw): string =>
  v.groups === 0 ? bytes : `${'('.repeat(v.groups)}${bytes}${')'.repeat(v.groups)}`;

/**
 * A value as an interpolation splices it or a callable reads it: text without
 * the groups written around it ({@link Any.groups}), anything else as
 * {@link emitValue} writes it.
 */
export const readText = (v: EvalValue): string =>
  typeof v !== 'string' && !isValueGroupArray(v) && (v.type === 'Any' || v.type === 'Keyword') ? v.raw : emitValue(v);

/**
 * The glue joining a list's items for its separator (`,`→`, `, `/`→` / `).
 * Compressed output tightens the comma (`,`); `/` stays spaced in both.
 */
export const sepGlue = (sep: ListSeparator, compress = false): string => {
  switch (sep) {
    case ',': return compress ? ',' : ', ';
    case '/': return ' / ';
    case ' ': return ' ';
    case ';': return compress ? ';' : '; ';
  }
};

/**
 * The emitted opener of a `Block` delimiter. A curly block is padded inside its
 * braces (`{ a, b }`), the spelling css-values-5 §3.1.1 and css-mixins-1 write
 * it in.
 */
export const delimiterOpen = (delimiter: Block['delimiter']): string =>
  delimiter === 'paren' ? '(' : delimiter === 'square' ? '[' : '{ ';

/** The emitted closer of a `Block` delimiter; see {@link delimiterOpen}. */
export const delimiterClose = (delimiter: Block['delimiter']): string =>
  delimiter === 'paren' ? ')' : delimiter === 'square' ? ']' : ' }';

/**
 * The bytes between two items of a list or call: the canonical `glue`, except
 * that pretty output replays an authored run carrying a line break (with its
 * indentation) or a block comment ({@link replayedRun}). Compressed output
 * always takes the glue. A `;` group the author left empty
 * (`if(media(print): 1px;)`) keeps its delimiter but not the space that would
 * only precede a value, so `next` (the following item's bytes) is consulted
 * when the caller has it. Between the members of a space-separated group, a run
 * with no whitespace in it (a glued `/`, SCSS `local(Foo/Bar)`) is the value's
 * own spelling, not layout, so it is written as authored in every mode, as
 * {@link authoredSpace} writes it in a declaration.
 */
export const itemBoundary = (authored: string | undefined, glue: string, compress: boolean, next?: string): string =>
  authored !== undefined && glue === ' ' && !/\s/u.test(authored)
    ? authored
    : !compress && authored !== undefined && runReplays(authored) ? replayedRun(authored, glue) : next === '' && glue === '; ' ? ';' : glue;

/** Whether pretty output replays an authored run between two items: it carries a line break or a block comment. */
export const runReplays = (authored: string): boolean => /[\r\n]|\/\*/u.test(authored);

/**
 * The authored run between two members of a space-separated group, as CSS
 * output replays it ({@link replayedRun}); one space when nothing was recorded.
 */
export const authoredSpace = (authored: string | undefined): string =>
  authored === undefined ? ' ' : replayedRun(authored, ' ');

/**
 * An authored run as CSS output replays it: its block comments and line breaks
 * stay, with the indentation after a line break (owner 2026-09-06), and any other
 * run of spaces and tabs is one space (owner 2026-10-13: "they're never
 * meaningful unless in a custom property, so they can be collapsed"; a
 * custom-property value is text and never reaches here). A `//` line comment
 * (Less, SCSS and .jess source only) is dropped with the blanks before it, and
 * with its own line when it stands alone on one, and a
 * Less `;` argument separator is spelled as the list's own `,`. A block comment
 * is copied whole, so a `//`, `;` or blank inside it is text. A run with none of
 * these is returned as it is.
 */
function replayedRun(run: string, glue: string): string {
  if (!run.includes('//') && !run.includes(';') && !run.includes('\t') && !run.includes('  ')) {
    return run;
  }
  const comma = glue.trim() === ',';
  let out = '';
  let inComment = false;
  let lineStart = false;
  for (let index = 0; index < run.length; index++) {
    const char = run[index]!;
    if (!inComment && (char === ' ' || char === '\t')) {
      if (lineStart) {
        out += char;
      } else if (!out.endsWith(' ')) {
        out += ' ';
      }
      continue;
    }
    lineStart = !inComment && (char === '\n' || char === '\r');
    if (inComment) {
      out += char;
      if (char === '*' && run[index + 1] === '/') {
        out += '/';
        index++;
        inComment = false;
      }
    } else if (char === '/' && run[index + 1] === '*') {
      out += '/*';
      index++;
      inComment = true;
    } else if (char === '/' && run[index + 1] === '/') {
      out = out.replace(/[ \t]+$/u, '');
      while (index + 1 < run.length && run[index + 1] !== '\n' && run[index + 1] !== '\r') {
        index++;
      }
      if (out.endsWith('\n') || out.endsWith('\r')) {
        index += run[index + 1] === '\r' && run[index + 2] === '\n' ? 2 : 1;
        lineStart = true;
      }
    } else {
      out += char === ';' && comma ? ',' : char;
    }
  }
  return out;
}

/** Whether a value is an internal bare-byte literal leaf. */
export const isLiteral = (v: EvalValue): v is string => typeof v === 'string';

/**
 * Construct an internal bare-byte literal leaf. Typed boundaries materialize it
 * before function/plugin/visitor code observes the value.
 */
export const literal = (bytes: string): string => bytes;

/* --------------------------------------------------------------- modes */

/**
 * The configured mode value evaluation honors, injected at the seam. `unitMode`
 * (the canonical {@link UnitMode}) governs the unit-clash → `calc()` fallback.
 * No mode says where an operation is READ: one written inside a math function is
 * kept as written by its own `inMathFunction` fact and never operates, and every
 * other operation answers `unitMode` the same wherever its value lands.
 */
export interface EvalModes {
  readonly unitMode: UnitMode;

  /** Less arithmetic policy; parentheses are tracked by the AST walker. */
  readonly mathMode?: MathMode;

  /** Registered-function failure policy supplied by the active compile Context. */
  readonly functionMode?: FunctionMode;

  /** Whether a namespaced built-in that did not compute is reported ({@link unresolvedWatch}). */
  readonly unresolvedBuiltins?: UnresolvedBuiltinsMode;

  /**
   * [R16] Legacy Less dynamic caller-read. Carried here so a context-free
   * serialize consumer can opt into it via `modes` on the same path the Context
   * supplies it (its resolved options already carry the field). Absent = hermetic.
   */
  readonly allowCallerScope?: boolean;

  /**
   * [compress] Minified output. Carried here so the evaluator's verbatim
   * unknown-fn fallback can tighten the comma list-divider (`a(1, 2)`→`a(1,2)`)
   * on the same `modes` path the Context supplies; absent = pretty.
   */
  readonly compress?: boolean;
}

export const DEFAULT_MODES: EvalModes = {
  unitMode: 'preserve',
  mathMode: 'parens-division'
};

/**
 * A computed division whose divisor is zero. Deliberately NOT a `TypeError`: the
 * `preserve` rung catches `TypeError`s to spell an unexpressible result as
 * `calc(…)`, and a division by zero has no result to spell (DESIGN-DECISIONS
 * P35) — it is an error in every `unitMode`.
 */
export class DivisionByZeroError extends Error {
  constructor(readonly expr: string) {
    super(`${expr} divides by zero`);
    this.name = 'DivisionByZeroError';
  }
}

/**
 * An operand pair whose units cannot reconcile, raised under `unitMode: 'strict'`.
 *
 * Lives in the value domain rather than in `value-operate.ts` because BOTH
 * arithmetic and comparison raise it: `1px + 3em` and `2px > 1em` are the same
 * defect, and `serialize.ts` re-raises either with its source location by
 * matching this one class. `value-guards.ts` declares a hard module boundary
 * that admits the value domain, so a shared home here is what lets comparison
 * throw without importing the arithmetic module.
 */
export class UnitArithmeticError extends TypeError {
  constructor(message: string) {
    super(message);
    this.name = 'UnitArithmeticError';
  }
}

/**
 * A dimension's unit as a diagnostic names it: the whole multiset (`em*px`,
 * `px/em`), less.js `Unit.toString`. `unit` is the CSS display spelling and
 * collapses a compound to one member, which would name the wrong unit in an
 * error about exactly that compound.
 */
export function unitName(d: Dimension): string {
  let name = (d.numerator ?? (d.unit ? [d.unit] : [])).join('*');
  for (const unit of d.denominator ?? []) {
    name += `/${unit}`;
  }
  return name;
}

/** `+`/`-` or a comparison over two dimensions whose units do not reconcile. */
export function incompatibleUnits(a: Dimension, b: Dimension): UnitArithmeticError {
  return new UnitArithmeticError(`Incompatible units. Change the units or use the unit function. Bad units: '${unitName(a)}' and '${unitName(b)}'.`);
}

/**
 * A RELATIONAL comparison whose operands share no common ground
 * (`RESOLVED-SEMANTICS-AND-NAMING.md` §4.1's last row — `1px > red`).
 *
 * Relational is trichotomous over every pair that HAS a ground (§4.2): `a > b`
 * and `b > a` must not both be false, and the only honest answer for a pair with
 * no ground is to refuse rather than to invent one. Equality is deliberately
 * different — it returns `false` on the same pair and never raises — so this is
 * a distinct outcome from "there is a ground and the pair is not ordered on it"
 * (`2px > 1em` outside `unitMode: 'strict'`), which stays a silent `false`.
 *
 * Lives beside {@link UnitArithmeticError} for the same reason: `value-guards.ts`
 * declares a hard module boundary that admits the value domain, and `serialize.ts`
 * re-raises either with its source location by matching the class.
 */
export class IncomparableOperandsError extends TypeError {
  constructor(message: string) {
    super(message);
    this.name = 'IncomparableOperandsError';
  }
}

/**
 * An arithmetic operand that is EMPTY: the result of a function that returns
 * nothing (a Less "null function", such as a legacy `@plugin` returning
 * `false`). There is nothing to operate on, and no spelling of the operation
 * that is not a hole (`calc( + 1px)`), so it raises in every unit mode — Less
 * 4.x rejects it too ("Operation on an invalid type"). Not a `TypeError`, so the
 * preserve-mode fallback in `operate` cannot swallow it.
 */
export class EmptyOperandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmptyOperandError';
  }
}

/**
 * No CSS form holds this call over what only the browser knows. It fails as any
 * call does, except that one reading an exposed variable runs on the runtime
 * instead (docs/design/CSS-NATIVE-BUILTINS.md §3.4a, rung 4).
 */
export class NoCssForm extends TypeError {
  constructor(message: string) {
    super(message);
    this.name = 'NoCssForm';
  }
}

/**
 * An operation on an operand it is not defined on (ledger V36): a keyword or a
 * string in every dialect that computes; in Less also a function call written
 * out as-is; in `.scss` and `.jess` also a boolean, a list and a map. Not a `TypeError`, so the preserve-mode fallback in
 * `operate` cannot swallow it.
 */
export class InvalidOperandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidOperandError';
  }
}

/**
 * An operand `operate` has no arithmetic for: a list, or bytes kept as written.
 * A `TypeError`, so `unitMode: 'preserve'` keeps the operation as written, as
 * it keeps a unit clash; elsewhere it is `eval/invalid-operand` at the
 * operation (ledger V36).
 */
export class UnoperableOperandError extends TypeError {
  constructor(message: string) {
    super(message);
    this.name = 'UnoperableOperandError';
  }
}

/**
 * An empty list written where CSS needs a value, in `.scss` and `.jess`: an
 * argument of a call written out as-is, or a declaration's value (ledger P51;
 * Dart Sass: "() isn't a valid CSS value"). Writing nothing would lose the
 * authored `()` (P37), so the compile fails.
 */
export class EmptyListValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmptyListValueError';
  }
}

/** An empty list: the value an empty `()` / `{}` is read as, or a list a function built with no items (a bracketed `[]` is written). */
export const isEmptyList = (value: ValueGroup): boolean =>
  isValueGroupArray(value) ? value.length === 0 : value.type === 'List' && value.value.length === 0;

/* --------------------------------------------------------------- seam */

/**
 * The synchronous, typed value evaluator (replaces `ValueService`). Operands and
 * results are typed value nodes, not bytes — pattern-match-by-typed-value,
 * type-fns, and calc/escaping become possible because types survive the seam.
 */
/**
 * [plugin/P1] A scope-frame function view passed alongside a named call: walks the
 * `Frame.fns` chain nearest-first and returns a native {@link Fn} when the name is
 * registered by a `@plugin`/`@use` (or scoped `.jess`) directive in scope. `null`
 * (and an omitted `scope` arg) mean "no scoped functions anywhere" — the idle path,
 * where the evaluator consults only the flat global registry, exactly as before.
 */
export interface FnScope {
  lookup(name: string): Fn | undefined;
}

/**
 * [plugin/P2] The driver-injected plugin runtime — core's ONLY coupling to the
 * Less/`@use` plugin world. Core knows the AST shape of a `@plugin` directive and
 * the `Fn` contract; it knows NOTHING about module resolution, the `less`/`tree`
 * shim, or CJS sandboxing — those live entirely in the consumer package
 * (`@jesscss/plugin-less`), which builds this host and passes it in. Core scans a
 * block's statements for `@plugin` directives, extracts each specifier, and asks
 * the host to turn it into native `Fn`s for the block's frame (Lane 1). Absent
 * (the idle path: no plugins) means no scoped functions anywhere — byte- and
 * cost-identical to a plain render.
 */
/** Evaluated grammar facts handed to the Context-injected Plugin capability. */
export interface PluginRequest {
  readonly specifier: string;
  readonly options: string | null;
}

/**
 * A declaration map projected only for an optional legacy-plugin invocation.
 * This is a transport fact, not a value-domain node: a detached ruleset remains
 * an AST statement/binding everywhere else.
 */
export interface PluginDetachedRuleset {
  readonly type: 'DetachedRuleset';
  readonly rules: readonly PluginDetachedDeclaration[];
}

export interface PluginDetachedDeclaration {
  readonly name: string;
  readonly value: ValueGroup;
}

/** A raw recursive value-sequence is the legacy `tree.Expression` source. */
export type PluginRawArgument = Value | PluginDetachedRuleset | readonly ValueGroup[];

/**
 * One `!important`-flagged binding fact, alongside the value itself. Less's
 * `importantScope` lets a variable's importance ride out to the declaration
 * that read it; a legacy plugin reads the pair, so the shim carries both.
 */
export interface PluginVariableHit {
  readonly value: PluginRawArgument;
  readonly important: boolean;
}

/**
 * The live-frame capabilities a LEGACY plugin function body needs but the
 * value-domain `Fn` contract deliberately does not expose: reading a variable
 * from the call-site scope, calling a built-in by name, the source position the
 * call was written at, and a sink for `less.logger` output. Supplied only on the
 * `invokeRawFunction` seam — the ordinary function contract stays
 * value-domain-only.
 */
export interface PluginCallCtx extends FnCtx {
  /** Resolve `@name` against the LIVE call-site frame chain. */
  readonly lookupVariable: (name: string) => PluginVariableHit | null;

  /** Evaluate a built-in function by name on already-typed arguments. */
  readonly callFunction: (name: string, args: readonly ValueGroup[]) => ValueGroup | undefined;

  /** The file the call was written in, and the entry file of the render. */
  readonly currentFileInfo: { readonly filename: string; readonly entryPath: string };

  /** Records one `less.logger` record emitted while the plugin ran. */
  readonly log: (record: { level: string; message: string }) => void;

  /** Hoists `!important` onto the declaration whose value this call folds into. */
  readonly markImportant: () => void;
}

export interface PluginHost {
  /**
   * GLOBAL functions contributed by config-injected `install`-style Less plugins
   * (not `@plugin` directives) — registered into the ROOT frame so they are
   * visible document-wide. Empty/absent on renders with no configured plugins.
   */
  globalFns?: readonly Fn[];

  /**
   * Resolve and execute one grammar-owned Plugin fact. The caller supplies
   * already-evaluated target/options; this capability never recovers syntax
   * from source bytes. Context and its plugins own path/module dispatch, while
   * the dialect adapter converts any legacy plugin ABI to native Fns here.
   */
  loadPlugin?(request: PluginRequest): MaybePromise<readonly Fn[]>;

  /**
   * Legacy-plugin invocation seam. A function selected from this host receives
   * its arguments in raw form (detached rulesets survive as declaration maps)
   * plus the live-frame {@link PluginCallCtx}, because a Less 4 plugin body
   * reads scope and built-ins directly. The ordinary `Fn` contract stays
   * value-domain-only; this method is never consulted for a built-in call.
   * `undefined` declines the call and leaves normal function dispatch intact.
   */
  invokeRawFunction?(
    fn: Fn,
    args: readonly PluginRawArgument[],
    ctx: PluginCallCtx
  ): MaybePromise<ValueGroup | undefined>;
}

/**
 * An argument as the parser recorded it — the `name`/`sigil`/`value` of a
 * `CallArg`, which satisfies this shape structurally. `name` is `undefined` for
 * a positional argument. `value` is the authored argument, read only as the key
 * its recorded layout is stored under.
 */
export interface ArgumentKeyword {
  readonly name: string | undefined;
  readonly sigil: string | undefined;
  readonly value: ValueSlot;
}

/**
 * A call's arguments in AUTHORED order, each paired with its keyword at the same
 * index: `keywords` is the call's own argument list, so building one allocates
 * nothing per argument.
 */
export interface WrittenArguments {
  readonly args: ValueGroup;
  readonly keywords: readonly ArgumentKeyword[];
}

/**
 * The ONE spelling of an argument in a call written out as-is (ledger P23): the
 * keyword exactly as authored, then the argument's bytes. Under compress the
 * keyword's colon tightens as every other separator does.
 */
export const writtenArgument = (keyword: ArgumentKeyword, bytes: string, compress: boolean | undefined): string =>
  keyword.name === undefined
    ? bytes
    : `${keyword.sigil ?? ''}${keyword.name}${compress === true ? ':' : ': '}${bytes}`;

/** The keyword of an item a `$list...` stands for: none, and no layout of its own. */
const SPREAD_ITEM: ArgumentKeyword = { name: undefined, sigil: undefined, value: [] };

/** The opening word of a relative colour (`hsl(from red h s l)`), as a value. */
const opensRelativeColor = (value: ValueGroup): boolean =>
  !isValueGroupArray(value) && value.type === 'Keyword' && value.value.toLowerCase() === 'from';

/**
 * A call's arguments with each `$list...` as its items, and at the same index the
 * keyword each is written with, so a keyword stays on its own value. `builtin` is
 * the called built-in's name. A map's keys would name arguments, and a relative
 * colour is one argument, so neither has items to pass: they are errors, not a
 * call that reads its map as a value (ledger P55). A built-in left with no
 * arguments reads as `foo($e...)` does.
 */
export function spreadArguments(
  args: ReadonlyArray<ArgumentKeyword & { readonly spread?: boolean | undefined }>,
  evaluated: readonly ValueGroup[],
  builtin: string | undefined,
  color: boolean
): { readonly vals: ValueGroup[]; readonly keywords: readonly ArgumentKeyword[] } {
  const vals: ValueGroup[] = [];
  const keywords: ArgumentKeyword[] = [];
  for (let index = 0; index < evaluated.length; index++) {
    const value = evaluated[index]!;
    if (args[index]?.spread !== true) {
      vals.push(value);
      keywords.push(args[index] ?? SPREAD_ITEM);
      continue;
    }
    const items = isValueGroupArray(value) ? value : value.type === 'List' ? value.value : [value];
    if (!isValueGroupArray(value) && value.type === 'Collection') {
      throw new Error('A map passed with `...` names its arguments, which is not implemented for a function call.');
    }
    if (color && items[0] !== undefined && opensRelativeColor(items[0])) {
      throw new Error('A colour function takes a relative colour as one argument, not as the items of a list passed with `...`.');
    }
    for (const item of items) {
      vals.push(item);
      keywords.push(SPREAD_ITEM);
    }
  }
  if (builtin !== undefined && vals.length === 0) {
    throw new EmptyListValueError(`An empty list passed with \`...\` leaves \`${builtin}()\` no arguments; an empty list has no CSS spelling.`);
  }
  return { vals, keywords };
}

export interface ValueEvaluator {
  /** Binary operation on two materialized operands (direct / delegated math). */
  operate(op: string, left: Value, right: Value, modes: EvalModes): Value;

  /** The CSS math functions a built-in's form computes on known inputs (`css-math.ts`); no document's evaluator has them. */
  readonly cssMath?: (name: string, args: readonly ValueGroup[]) => Dimension | null;

  /** The value of an authored CSS math function a built-in reads as a number (`known-math.ts`), its arguments read by `known`. */
  readonly knownMath?: (call: FunctionCall, known: (argument: ValueGroup) => Dimension | undefined) => Dimension | undefined;

  /** Named-function call on a materialized arg list. Sync unless a genuinely
   * async built-in forces a thenable (scoped to the forcing leaf). `scope`, when
   * supplied non-null, is consulted FIRST (scoped `@plugin`/`@use` fns shadow
   * built-ins); omitted/`null` is the idle path — flat global registry only.
   * `io`, when supplied, is the per-render file-read capability an IO built-in
   * (`data-uri`/`image-*`) reaches through {@link FnCtx.io}; absent on renders
   * with no IO host wired. `scopedFn`, when supplied, is an already-resolved
   * lexical function. It avoids repeating the caller's scope lookup; `scope`
   * remains for direct consumers that need the legacy lazy lookup seam.
   * `ambient: false` says the calling document has no ambient built-in
   * namespace (ledger P36): the registry is not consulted, so a name that is
   * not scoped takes the unknown-function path, exactly as in a document whose
   * registry is empty (ledger P17). */
  call(
    name: string,
    args: ValueGroup,
    modes: EvalModes,
    scope?: FnScope | null,
    io?: FnIo,

    /** A caller-resolved scoped function; takes precedence over `scope`. */
    scopedFn?: Fn,

    /** Whether the registry's built-ins are in scope; default `true`. */
    ambient?: boolean,

    /**
     * The arguments as written, for a call that names any of them. A call that
     * is written out as-is — an unknown name, or a function that could not
     * produce a value — is written from these, so `darken(@color: red)` keeps
     * its keyword. Omitted for a positional call, whose `args` are already as
     * written. Only read on that write-out; a call that produces a value never
     * touches it.
     */
    written?: WrittenArguments,

    /**
     * The call's own authored arguments. A call written out as-is keeps the
     * comments and line breaks the parser recorded between and inside them
     * (ledger F11), so `radial-gradient(#333 /*c*&#47;, #111)` keeps its
     * comment; they are looked up only on that write-out, in pretty output.
     */
    authored?: readonly ArgumentKeyword[],
  ): MaybePromise<ValueGroup>;

  /**
   * The callee's DECLARED parameter names, in positional order, or `undefined`
   * when `name` resolves to no known function.
   *
   * A KEYWORD argument (`color.adjust($c, $lightness: -10%)`,
   * `fade(@c, @amount: 50%)`) binds against these — the same names the function
   * was DEFINED with, which is the only place the mapping exists. An entry is
   * `undefined` for a parameter its definition left unnamed, so a keyword can
   * never bind to a position that declared no name. `ambient` is as in
   * {@link ValueEvaluator.call}.
   */
  paramNames(name: string, scopedFn?: Fn, ambient?: boolean): readonly (string | undefined)[] | undefined;

  /**
   * Whether the registry defines a built-in named `name`. A call with no scoped
   * function and no built-in is written out as-is, so its arguments are values,
   * not inputs to a callable (ledger F11).
   */
  has(name: string): boolean;

  /** The registered implementation for `name`. */
  fn(name: string): Fn | undefined;

  /** Comparison leaf in VALUE position (`if(@a > 0, …)`) on typed operands -> boolean. */
  compare(op: string, left: ValueGroup, right: ValueGroup, modes: EvalModes): boolean;

  /** Comparison leaf in GUARD position (`when (@a > 0)`) -> boolean; groundless is a
   *  non-match rather than a raise (§4.2a). */
  compareMatch(op: string, left: ValueGroup, right: ValueGroup, modes: EvalModes): boolean;

  /** Guard type-function leaf (`iscolor(@a)`) on typed args -> boolean. */
  typeCheck(name: string, args: ValueGroup, modes: EvalModes): boolean;

  /**
   * Whether a `calc()` this dialect writes is a Sass calculation (dart-sass),
   * as in `.scss`: one that resolves to one number is that number
   * (`calc(percentage(0.5))` is `50%`). Its unquoted strings are text (ledger
   * J16), so a paren group around one keeps its parens where it is written
   * into math (`calc(2 * (unquote("1px + 2px")))`, `(unquote("1px + 2px")) * 2`
   * is `calc((1px + 2px) * 2)`). Elsewhere a `calc()` is written out as a
   * `calc()` (ledger V32). Absent means `false`.
   */
  readonly sassCalculations?: boolean;

  /**
   * Whether operations read their operands as `.scss` and `.jess` do (ledger
   * V36): the operand rule covers every operator but `/` and also rejects a
   * boolean, a list and a map; with {@link sassCalculations} (`.scss`) a
   * colour too. Absent means `false`, as in Less: every operator `/` divides
   * included, and colour math computes.
   */
  readonly sassOperands?: boolean;
}
