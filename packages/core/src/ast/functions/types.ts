/**
 * The built-in-fn module contract. A Tier-A/B function is a self-describing
 * value: a callable with its dispatch `name` and `params` metadata. `FnSpec` is
 * only factory input while a callable is being authored; it is never the
 * registry/runtime function representation.
 *
 * Co-locating a factory declaration with its implementation in one per-fn module is what makes the
 * registry tree-shakeable (a stylesheet that never calls `pow` must not ship
 * `pow`) and additive (a new fn = a new module + one line in the assembly list).
 *
 * This contract stays in core (it is the fn-authoring surface, re-exported via
 * `@jesscss/core`); dialect implementations live in the existing
 * `@jesscss/fns` `shared/`, `less/`, and `sass/` folders.
 *
 * HARD MODULE BOUNDARY: value domain only — no `../tree`, no legacy nodes.
 */
import type { MaybePromise } from '@jesscss/awaitable-pipe';
import type { Any, Bool, EvalModes, Value, ValueGroup } from '../value-eval.js';

export type Kind = Value['type'];
export type ParamType = Kind | readonly Kind[] | 'any';

interface ParamSpecBase {
  /** Name used by Sass/Jess direct record-style invocation. */
  readonly name?: string;

  /** A missing arg is allowed (no more required params follow). */
  readonly optional?: boolean;

  /** Value-domain default; makes the slot optional. */
  readonly default?: ValueGroup;

  /** Collect all remaining positional arguments in this final slot. */
  readonly rest?: boolean;

  /** Hand the body a typed thunk; evaluation and validation happen on invocation. */
  readonly lazy?: boolean;

  /**
   * Whether a built-in's CSS form holds this value where an exposed variable reads
   * it, given the call's other arguments (docs/design/CSS-NATIVE-BUILTINS.md Q2, Q3).
   * Any other value keeps the call's runtime recipe, as does a slot without this
   * field, which has no form.
   */
  readonly fits?: (value: ValueGroup, vals: readonly ValueGroup[]) => boolean;

  /**
   * Checks one argument for this slot and returns it as the body receives it,
   * or throws. An imported function (`check: checkColor`, `check: checkKinds`
   * for several types), so a function bundles only the checks it names;
   * `defineFunction` fills it from `type`.
   */
  readonly check?: Check;
}

/**
 * A parameter's check of one argument: the function's name and the slot, the
 * value, the call's colour-name reading ({@link FnCtx.colorName}), the
 * parameter's `type`, and every argument of the call, which a `rest` check
 * reads from its slot on. It returns the value as the body receives it: a
 * wrapper's check (`optional`, `withDefault`, `lazy`, `rest` in `define.ts`)
 * returns `undefined`, the default, a thunk or an array.
 */
export type Check = (name: string, index: number, value: unknown, colorName: FnCtx['colorName'], type: ParamType | undefined, inputs: readonly unknown[]) => unknown;

type ParamTypeSpec = ParamSpecBase & {
  /**
   * Accepted value node type(s) for this slot, or `'any'`. A function that says
   * `{ type: 'Color' }` receives a typed {@link Color} value node, not authored
   * source bytes.
   */
  readonly type: ParamType;
  readonly kinds?: never;
};

type LegacyParamKindSpec = ParamSpecBase & {
  readonly type?: never;

  /** @deprecated Public fn specs should use `type`. */
  readonly kinds: readonly Kind[] | 'any';
};

export type ParamSpec = ParamTypeSpec | LegacyParamKindSpec;

/**
 * The MINIMAL eval-context a VARIADIC (Tier-B) fn body receives — deliberately NOT
 * the whole legacy `Context` (owner complexity guardrail). It carries the two
 * things a context-sensitive fn genuinely needs:
 *
 *  - `modes`: the already-threaded {@link EvalModes} (math / unit / function mode).
 *  - `stringify`: the opaque host hook that renders a value to a string the way
 *    legacy `serializeNodeValue` does — a Quoted's INNER text (unquoted), any
 *    other value its canonical emitted bytes. Supplied by the host so a fn body
 *    never imports the serializer directly (keeps the seam injected + lean).
 *  - `io`: the OPTIONAL file-read capability the IO Tier-C fns (`data-uri`/
 *    `image-size`/`image-width`/`image-height`) need. Injected per-render by the
 *    host (bound to the source file's directory + search paths) — NOT a global,
 *    NOT the whole legacy `Context`. Absent on the idle path (a render with no IO
 *    host wired); an IO fn that finds it absent degrades gracefully (verbatim /
 *    `url()` fallback) rather than throwing.
 *  - `parseSelector`: the OPTIONAL selector-list read a selector-valued fn
 *    (`selector.parse()`) needs. Injected by the dialect plugin from its own
 *    parser's selector-list production, so a fn body never imports a parser.
 */
export interface FnCtx {
  readonly modes: EvalModes;

  /** The call wrote CSS modern colour syntax (`rgb(0 128 255 / 50%)`), space and slash separated. */
  readonly modern?: boolean;
  readonly stringify: (v: ValueGroup) => string;

  /**
   * Reads a colour name passed to a parameter checked as a colour as that
   * colour (`lighten(red, 10%)`); a keyword that names no colour comes back as
   * given. The compile passes `coerceNamedColorKeyword`. The browser runtime
   * passes none, so it bundles no name table: a name it reads is already a
   * colour (R8 spec, colour names). Absent, a name stays the keyword it spells.
   */
  readonly colorName?: (keyword: Value) => Value;
  readonly io?: FnIo;
  readonly parseSelector?: SelectorParse;
}

/**
 * Reads `text` as a selector list: per branch, in order, its compound selectors and
 * combinators. Throws an error whose message says why when `text` is not a
 * selector list.
 */
export type SelectorParse = (text: string) => readonly (readonly string[])[];

/**
 * The per-render file-read capability handed to the IO built-ins. The host owns
 * path-resolution POLICY (base directory of the current file, configured search
 * paths); a fn body only supplies a specifier and gets back the raw bytes, or
 * `null` when nothing resolves/reads. Deliberately minimal — the mime/charset
 * decision, encoding, size handling and image-header parsing all live in the fn
 * bodies (pure), so this capability stays a single narrow read seam.
 */
export interface FnIo {
  /**
   * Resolve `specifier` against the render's base directory (+ search paths) and
   * return the referenced file's raw bytes, or `null` if it cannot be read. The
   * specifier is already stripped of any `#fragment` by the caller.
   */
  readFile(specifier: string): MaybePromise<Uint8Array | null>;
}

interface BaseSpec {
  /** A number only the browser knows leaves the call the CSS function of its name (`value-dispatch.ts` {@link declineOverUnknown}). */
  readonly cssFunction?: boolean;

  /** The name is also a CSS filter function (`filter-position.ts`). */
  readonly filter?: boolean;

  /** Dispatch name while this declarative spec is being assembled into a callable. */
  readonly name?: string;
  readonly params: readonly ParamSpec[];
}

/** A POSITIONAL fn: the dispatcher binds args by kind and spreads them. No ctx. */
export interface PositionalSpec extends BaseSpec {
  readonly variadic?: false;
  readonly body: (...args: never[]) => MaybePromise<ValueGroup>;
}

/**
 * A VARIADIC fn: the dispatcher skips the positional bind and hands the body the
 * call's arguments and the {@link FnCtx}, for a list or rest fn
 * (`length`/`extract`/`min`/`max`) or an overloaded or context-sensitive one
 * (`rgb`/`hsl`/`replace`/`%`). `params` is documentation-only.
 */
export interface VariadicSpec extends BaseSpec {
  readonly variadic: true;
  readonly body: (args: readonly ValueGroup[], ctx: FnCtx) => MaybePromise<ValueGroup>;
}

export type FnSpec = PositionalSpec | VariadicSpec;

/** A typed lazy argument. The thunk is deliberately the only deferral seam. */
export type LazyValue<T extends ValueGroup = ValueGroup> = () => MaybePromise<T>;

export type ValueForKinds<K> =
  K extends 'any' ? ValueGroup : K extends readonly Kind[] ? Extract<Value, { readonly type: K[number] }> : never;
export type ValueForType<T> =
  T extends 'any' ? ValueGroup : T extends Kind ? Extract<Value, { readonly type: T }> : T extends readonly Kind[] ? Extract<Value, { readonly type: T[number] }> : never;

export type ParamValue<P extends ParamSpec> = P extends { readonly type: infer T }
  ? ValueForType<T>
  : P extends { readonly kinds: infer K }
    ? ValueForKinds<K>
    : never;
export type ParamInput<P extends ParamSpec> = P['lazy'] extends true
  ? LazyValue<ParamValue<P>>
  : ParamValue<P>;
type RequiredBodyParam<P extends ParamSpec> = P['rest'] extends true
  ? readonly ParamInput<P>[]
  : ParamInput<P>;
type BodyParam<P extends ParamSpec> = P extends { readonly default: ValueGroup }
  ? RequiredBodyParam<P>
  : IsOptional<P> extends true
    ? RequiredBodyParam<P> | undefined
    : RequiredBodyParam<P>;
type IsOptional<P extends ParamSpec> = P extends { readonly optional: true } | { readonly default: ValueGroup } ? true : false;

/** Tuple passed to a direct function body, including lazy/rest semantics. */
export type FunctionBodyArgs<P extends readonly ParamSpec[]> =
  P extends readonly [infer Head extends ParamSpec, ...infer Tail extends readonly ParamSpec[]]
    ? [BodyParam<Head>, ...FunctionBodyArgs<Tail>]
    : [];

/** A named record (`callNamed`) may leave out an optional or defaulted slot, and a rest slot (it binds zero items). */
type IsRecordOptional<P extends ParamSpec> = P['rest'] extends true ? true : IsOptional<P>;
type RequiredRecord<P extends readonly ParamSpec[]> = {
  [Item in P[number] as IsRecordOptional<Item> extends true ? never : Item['name'] & string]: ParamValue<Item>;
};
type OptionalRecord<P extends readonly ParamSpec[]> = {
  [Item in P[number] as IsRecordOptional<Item> extends true ? Item['name'] & string : never]?: Item['rest'] extends true
    ? readonly ParamValue<Item>[]
    : ParamValue<Item>;
};

/** Named arguments for `callNamed`: each an evaluated value, which the function hands a `lazy` parameter as a thunk. */
export type FnRecord<P extends readonly ParamSpec[] = readonly ParamSpec[]> = Readonly<
  RequiredRecord<P> & OptionalRecord<P>
>;

/** A function {@link defineFunction} built, its parameters typed. */
export type DefinedFunction<P extends readonly ParamSpec[]> = Fn & {
  readonly params: P;
  readonly variadic?: false;
};

/**
 * The one calling convention: the call's arguments, evaluated, in the order the
 * call wrote them (keyword arguments already at their parameters' positions), and
 * the {@link FnCtx}. A JS caller holding named arguments uses `callNamed`
 * (`@jesscss/core/call-named`).
 */
export type Fn = ((args: readonly ValueGroup[], ctx: FnCtx) => MaybePromise<ValueGroup>) & {
  /** The name is also a CSS filter function (`filter-position.ts`). */
  readonly filter?: boolean;
  readonly name: string;
  readonly params: readonly ParamSpec[];
  readonly variadic?: boolean;

  /** The module export a function imported into a stylesheet binds (module-values.ts `bindModuleFunction`). */
  readonly origin?: FnOrigin;

  /**
   * Where this function's body is exported, so a generated runtime module can
   * call it directly where it proves each argument's kind at build time: the
   * reader's parse is the check (DESIGN-DECISIONS-NOTES.md,
   * "Direct body calls"). The defined function is `define` over that same body.
   */
  readonly bodyExport?: BodyOrigin;
};

/**
 * Where a built-in's body is exported. `bytes` when the body's declared result
 * is one node that is not `Any`, whose text is its `bytes` (what `emitValue`
 * writes for it), so a generated runtime module writes that text without the
 * value writer (DESIGN-DECISIONS-NOTES.md, "Direct body calls"). `bool` when
 * that result is a boolean, so a condition reads it without a comparison.
 */
export interface BodyOrigin extends FnOrigin {
  readonly bytes?: true;
  readonly bool?: true;
}

/** A body's {@link BodyOrigin}, which may say `bytes` only when the body's declared result `R` is one node that is not `Any`, and `bool` only when it is a boolean. */
export type BodyExport<R> = FnOrigin & { readonly bytes?: [R] extends [Exclude<Value, Any>] ? true : never; readonly bool?: [R] extends [Bool] ? true : never };

/** Where an imported function comes from: the module as the stylesheet names it, and the export. */
export interface FnOrigin {
  readonly module: string;
  readonly name: string;

  /** How a page calls it, when it is not a defined function: a script's own (`@jesscss/plugin-js`). */
  readonly caller?: ScriptCaller;
}

/** The exports of `module` that call a script's function in a page as the compile does. */
export interface ScriptCaller {
  readonly module: string;

  /** Each `(fn, args, kinds)`: the call's value, and its CSS text. */
  readonly value: string;
  readonly text: string;

  /** By kind of value, a value's type, `Group` for a space list or `Text` for any other, what makes an argument of it and reads it back. */
  readonly kinds: Readonly<Record<string, string>>;
}
