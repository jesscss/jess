import { ERR, UNSUPPORTED_LESS_TREE_NODES } from '@jesscss/core';
import { sepGlue } from '@jesscss/core/ast';

/*
 * The Less 4 `tree` a function plugin reads and builds: the one definition for
 * both plugin runtimes, a plugin passed as an object (`less-api-bridge.ts`) and
 * a `@plugin` file in the script sandbox (`@jesscss/plugin-js`). `values.ts`
 * converts the nodes to and from the compiler's values.
 */

/**
 * A plugin reached for a Less 4 API v5 does not provide (ledger A12). The
 * message is only the member refused (`tree.AtRule`, `less.visitors`): the
 * runtime that knows the plugin's name reports it as the
 * `plugin/unsupported-feature` diagnostic, whose wording lives in core.
 */
export class UnsupportedLessPluginApiError extends Error {
  constructor(feature: string) {
    super(feature);
    this.name = 'UnsupportedLessPluginApiError';
  }
}

/** A plugin function returned something that is no value; the message is only what it was (`a ruleset`). */
export class LessPluginResultError extends Error {
  constructor(what: string) {
    super(what);
    this.name = 'LessPluginResultError';
  }
}

/**
 * The diagnostic a refusal thrown by `plugin` is, or by its function `name`;
 * `undefined` for any other error, which is the plugin's own.
 */
export const lessPluginRefusal = (plugin: string, error: unknown, name = ''): Error | undefined =>
  error instanceof UnsupportedLessPluginApiError
    ? ERR.pluginUnsupported({ meta: { plugin, feature: error.message } })
    : error instanceof LessPluginResultError ? ERR.pluginInvalidResult({ meta: { plugin, name, what: error.message } }) : undefined;

export const refuseLessPluginApi = (feature: string): never => {
  throw new UnsupportedLessPluginApiError(feature);
};

/** Anything a plugin built that writes its own CSS, a tree node included. */
export const writesCSS = (item: unknown): item is { toCSS(): unknown } =>
  typeof item === 'object' && item !== null && 'toCSS' in item && typeof item.toCSS === 'function';

const cssOf = (item: unknown): string => String(writesCSS(item) ? item.toCSS() : item);

/**
 * The Less 4 `Node` base. `find` is the member bootstrap-era plugins reach for
 * through `tree.Variable.prototype.find(frames, cb)`; it is defined here (and
 * inherited) exactly as less.js defines it, so the prototype lookup that those
 * plugins perform resolves to the real helper rather than `undefined`.
 */
export class Node {
  eval(_context?: unknown): unknown {
    return this;
  }

  find(obj: ArrayLike<unknown>, fun: (item: unknown) => unknown): unknown {
    for (let index = 0; index < obj.length; index++) {
      const result = fun.call(obj, obj[index]);
      if (result) {
        return result;
      }
    }
    return null;
  }

  toCSS(): string {
    return String(Reflect.get(this, 'value') ?? '');
  }

  toString(): string {
    return this.toCSS();
  }

  valueOf(): unknown {
    return Reflect.get(this, 'value');
  }
}

/** Less's unit model: what `dim.unit` is, and what a `Dimension` is built from. In text it is its unit (`'px'`). */
export class Unit extends Node {
  readonly type: string = 'Unit';
  numerator: string[];
  denominator: string[];
  backupUnit: string | undefined;

  constructor(numerator?: string | readonly string[], denominator?: readonly string[], backupUnit?: string) {
    super();
    this.numerator = typeof numerator === 'string' ? [numerator].filter(Boolean) : [...numerator ?? []];
    this.denominator = [...denominator ?? []];
    this.backupUnit = backupUnit ?? this.numerator[0];
  }

  clone(): Unit {
    return new Unit(this.numerator, this.denominator, this.backupUnit);
  }

  is(unit: unknown): boolean {
    return this.toCSS().toUpperCase() === String(unit).toUpperCase();
  }

  isEmpty(): boolean {
    return this.numerator.length === 0 && this.denominator.length === 0;
  }

  override toCSS(): string {
    return this.numerator.join('*');
  }

  override valueOf(): string {
    return this.toCSS();
  }
}

const unitOf = (unit: unknown): Unit =>
  unit instanceof Unit ? unit.clone() : new Unit(unit === undefined || unit === null ? '' : String(unit));

export class Dimension extends Node {
  readonly type: string = 'Dimension';
  value: number;
  unit: Unit;

  /**
   * Mirrors less.js: the numeric part is `parseFloat`d off `value` and the unit
   * comes only from the second argument. `new tree.Dimension('25%')` is
   * therefore the unitless `25` — the same value less.js produces — not `25%`.
   */
  constructor(value: number | string, unit?: string | Unit) {
    super();
    this.value = parseFloat(String(value));
    if (Number.isNaN(this.value)) {
      throw new Error(`Less @plugin: tree.Dimension received a non-numeric value (${JSON.stringify(value)}).`);
    }
    this.unit = unitOf(unit);
  }

  override valueOf(): number {
    return this.value;
  }

  /** Read as a number it is its number; joined to text it keeps its unit (`'calc(' + size + ')'`). */
  [Symbol.toPrimitive](hint: string): number | string {
    return hint === 'number' || (hint === 'default' && String(this.unit) === '') ? this.value : this.toCSS();
  }

  override toCSS(): string {
    return `${this.value}${this.unit}`;
  }

  /**
   * less.js `Dimension.compare`: numbers are comparable when their units match
   * or when either side is unitless. Anything else is `undefined`, which is the
   * signal bootstrap's `valid-calc` plugin uses to emit a `calc()` instead.
   */
  compare(other: unknown): -1 | 0 | 1 | undefined {
    if (!(other instanceof Dimension)) {
      return undefined;
    }
    const a = String(this.unit);
    const b = String(other.unit);
    if (a !== b && a !== '' && b !== '') {
      return undefined;
    }
    if (other.value > this.value) {
      return -1;
    }
    return other.value < this.value ? 1 : 0;
  }

  operate(_context: unknown, op: string, other: unknown): Dimension {
    if (!(other instanceof Dimension)) {
      throw new Error(`Less @plugin: tree.Dimension.operate("${op}") needs a Dimension operand.`);
    }
    const a = String(this.unit);
    const b = String(other.unit);
    if ((op === '+' || op === '-') && a !== b && a !== '' && b !== '') {
      throw new Error(`Less @plugin: incompatible units "${a}" and "${b}" in a "${op}" operation.`);
    }
    switch (op) {
      case '+': return new Dimension(this.value + other.value, a || b);
      case '-': return new Dimension(this.value - other.value, a || b);
      case '*': return new Dimension(this.value * other.value, a || b);
      case '/': return new Dimension(this.value / other.value, a || b);
      default: throw new Error(`Less @plugin: tree.Dimension.operate does not implement "${op}".`);
    }
  }
}

const clampByte = (n: number): number => Math.min(255, Math.max(0, Math.round(n)));
const hexPair = (n: number): string => clampByte(n).toString(16).padStart(2, '0');

export class Color extends Node {
  readonly type: string = 'Color';
  rgb: number[];
  alpha: number;
  originalForm: string | undefined;

  /**
   * less.js accepts an RGB triple OR a hex string WITHOUT the leading `#`
   * (`new tree.Color(someColor.toCSS().substr(1))`), which is precisely the
   * form bootstrap's `theme-color-level` plugin round-trips through.
   *
   * `originalForm` is the authored spelling of a colour that reached the plugin
   * unmodified (`@white: #fff`), mirroring less.js's Color `value`/originalForm:
   * a pass-through keeps its short form, while a plugin-CONSTRUCTED colour has
   * none and serialises to 6-digit hex.
   *
   * An RGB triple keeps its raw channels, as in less.js: a computed colour
   * reaches the plugin unrounded, and only `toCSS` rounds and clamps.
   */
  constructor(rgb: string | readonly number[], alpha: number = 1, originalForm?: string) {
    super();
    this.originalForm = typeof originalForm === 'string' ? originalForm : undefined;
    this.alpha = typeof alpha === 'number' ? alpha : 1;
    if (Array.isArray(rgb)) {
      this.rgb = rgb.slice(0, 3);
      return;
    }
    const text = String(rgb).replace(/^#/, '');
    const width = text.length >= 6 ? 2 : 1;
    const channels = [0, 1, 2, 3].map(i => parseInt(text.slice(i * width, (i + 1) * width).repeat(3 - width), 16));
    this.rgb = channels.slice(0, 3);
    if (this.rgb.some(Number.isNaN)) {
      throw new Error(`Less @plugin: tree.Color received an unparsable hex value (${JSON.stringify(rgb)}).`);
    }

    /* A three- or six-digit hex has no alpha pair. */
    if (text.length >= width * 4) {
      this.alpha = channels[3]! / 255;
    }
  }

  get value(): string {
    return this.toCSS();
  }

  /** less.js renders an opaque colour as hex and a translucent one as `rgba()`. */
  override toCSS(): string {
    if (this.originalForm !== undefined) {
      return this.originalForm;
    }
    const [r = 0, g = 0, b = 0] = this.rgb;
    return this.alpha === 1
      ? `#${hexPair(r)}${hexPair(g)}${hexPair(b)}`
      : `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, ${this.alpha})`;
  }
}

export class Quoted extends Node {
  readonly type: string = 'Quoted';
  quote: string;
  value: string;
  escaped: boolean;

  constructor(quote?: string, value?: string, escaped = false) {
    super();
    this.quote = quote === undefined ? '"' : String(quote);

    /*
     * less.js: `this.value = content || ''`. `new tree.Quoted('"')` is the empty
     * string, NOT the text "undefined" — bootstrap relies on that for its
     * "no breakpoint" sentinel.
     */
    this.value = value === undefined || value === null ? '' : String(value);
    this.escaped = escaped;
  }

  /** An escaped string's CSS is its text. */
  override toCSS(): string {
    return this.escaped ? this.value : `${this.quote}${this.value}${this.quote}`;
  }
}

export class Anonymous extends Node {
  readonly type: string = 'Anonymous';

  constructor(public value: unknown) {
    super();
  }

  override toCSS(): string {
    return String(this.value);
  }
}

export class Keyword extends Anonymous {
  static readonly True = new Keyword('true');
  static readonly False = new Keyword('false');
  override readonly type: string = 'Keyword';
}

export class Comment extends Anonymous {
  override readonly type: string = 'Comment';
}

export class UnicodeDescriptor extends Anonymous {
  override readonly type: string = 'UnicodeDescriptor';
}

export class Property extends Node {
  readonly type: string = 'Property';
  value: string;

  constructor(public name: string) {
    super();
    this.value = name;
  }

  override toCSS(): string {
    return String(this.name);
  }
}

/** The variable of a plugin call's frame (`this.context.frames[n]`), as `tree.Variable` reads it. */
type VariableFrame = { variable?(name: string): { value?: unknown } | null | undefined };

/**
 * `tree.Variable` exists so plugins can (a) reach `Variable.prototype.find` —
 * the `Node` helper every bootstrap-era scope lookup goes through — and (b)
 * name a variable for the shim to resolve against the live evaluation frames.
 */
export class Variable extends Node {
  readonly type: string = 'Variable';

  constructor(public name: string, public index?: unknown, public currentFileInfo?: unknown) {
    super();
  }

  override eval(context?: { frames?: readonly VariableFrame[] }): unknown {
    for (const frame of context?.frames ?? []) {
      const hit = frame.variable?.(this.name);
      if (hit?.value !== undefined) {
        return hit.value;
      }
    }
    throw new Error(`Less @plugin: variable "${this.name}" is undefined.`);
  }

  override toCSS(): string {
    return String(this.name);
  }
}

export class Declaration extends Node {
  readonly type: string = 'Declaration';

  constructor(public name: string, public value: unknown, public important: string = '') {
    super();
  }

  override toCSS(): string {
    return `${this.name}: ${cssOf(this.value)}${this.important}`;
  }
}

export class Nil extends Node {
  readonly type: string = 'Nil';
  readonly value = '';
}

/**
 * A read-only view of a declaration list. Less plugins reach `ruleset.rules`
 * (and `instanceof tree.Declaration` on each entry); a plugin value has no
 * shape for a ruleset's selectors or nesting, so the shim exposes the
 * declaration list only and refuses anything that would need more.
 */
export class Ruleset extends Node {
  readonly type: string = 'Ruleset';
  readonly selectors: readonly unknown[] = [];
  rules: unknown[];

  constructor(selectors?: unknown, rules?: unknown[]) {
    super();
    if (selectors !== undefined && selectors !== null && (!Array.isArray(selectors) || selectors.length > 0)) {
      refuseLessPluginApi('tree.Ruleset with selectors');
    }
    this.rules = Array.isArray(rules) ? rules : [];
  }
}

export class DetachedRuleset extends Node {
  readonly type: string = 'DetachedRuleset';
  ruleset: { rules: unknown[] };

  constructor(ruleset?: { rules: unknown[] }) {
    super();
    this.ruleset = ruleset ?? new Ruleset(null, []);
  }
}

/*
 * The legacy-plugin map façade is an anonymous callable Mixin, not a second
 * detached-ruleset value model.  Existing helpers inspect `ruleset.rules` and
 * declaration values; Nil carries the intentionally absent name/args facts.
 */
export class Mixin extends Node {
  readonly type: string = 'Mixin';
  readonly name = new Nil();
  readonly args = new Nil();
  ruleset: { rules: unknown[] };

  constructor(rules: unknown[]) {
    super();
    this.ruleset = { rules };
  }

  get rules(): unknown[] {
    return this.ruleset.rules;
  }
}

/** The separator a `tree.Value` is written with: a comma, but for a slash. */
export const listSeparator = (separator: unknown): ',' | '/' => (separator === '/' ? '/' : ',');

export class Value extends Node {
  readonly type: string = 'Value';

  constructor(public value: unknown[], public separator: string = ',') {
    super();
  }

  override toCSS(): string {
    return this.value.map(cssOf).join(this.separator === ' ' ? ' ' : sepGlue(listSeparator(this.separator)));
  }

  override valueOf(): string {
    return this.toCSS();
  }
}

export class Expression extends Value {
  override readonly type: string = 'Expression';

  constructor(value: unknown[]) {
    super(value, ' ');
  }
}

export class Paren extends Node {
  readonly type: string = 'Paren';

  constructor(public value: unknown) {
    super();
  }

  override toCSS(): string {
    return `(${cssOf(this.value)})`;
  }
}

export class Negative extends Node {
  readonly type: string = 'Negative';

  constructor(public value: unknown) {
    super();
  }

  override toCSS(): string {
    return `-${cssOf(this.value)}`;
  }
}

export class Operation extends Node {
  readonly type: string = 'Operation';
  op: string;
  operands: unknown[];

  constructor(op: string, operands?: unknown[]) {
    super();
    this.op = String(op).trim();
    this.operands = operands ?? [];
  }

  override eval(context?: unknown): unknown {
    const [left, right] = this.operands;
    if (left instanceof Dimension) {
      return left.operate(context, this.op, right);
    }
    throw new Error(`Less @plugin: tree.Operation cannot evaluate "${this.op}" on this operand.`);
  }

  override toCSS(): string {
    return this.operands.map(cssOf).join(` ${this.op} `);
  }
}

export class Call extends Node {
  readonly type: string = 'Call';
  args: unknown[];

  constructor(public name: string, args?: unknown[]) {
    super();
    this.args = args ?? [];
  }

  override toCSS(): string {
    return `${this.name}(${this.args.map(cssOf).join(', ')})`;
  }
}

class Url extends Node {
  readonly type: string = 'Url';

  constructor(public value: unknown) {
    super();
  }

  override toCSS(): string {
    return `url(${cssOf(this.value)})`;
  }
}

export class Assignment extends Node {
  readonly type: string = 'Assignment';

  constructor(public key: string, public value: unknown) {
    super();
  }

  override toCSS(): string {
    return `${this.key}=${cssOf(this.value)}`;
  }
}

const NODES = {
  Anonymous,
  Assignment,
  Call,
  Color,
  Comment,
  Declaration,
  DetachedRuleset,
  Dimension,
  Expression,
  Keyword,
  Mixin,
  Negative,
  Nil,
  Node,
  Operation,
  Paren,
  Property,
  Quoted,
  Ruleset,
  UnicodeDescriptor,
  Unit,
  URL: Url,
  Value,
  Variable
};

export type LessTree = typeof NODES;

/** `less.tree`, and every node's constructor as a lowercase factory (`less.dimension(1, 'px')`). */
export type LessTreeApi = { tree: LessTree } & {
  [Name in keyof LessTree as Lowercase<Name>]: (...args: ConstructorParameters<LessTree[Name]>) => InstanceType<LessTree[Name]>;
};

/**
 * The part of the plugin's `less` object that builds nodes. The nodes a value
 * cannot be (at-rules, selectors, …) call `refuse` when read as `tree.<Name>`,
 * and when their factory is called.
 */
export function lessTreeApi(refuse?: (feature: string) => never): LessTreeApi;
export function lessTreeApi(refuse: (feature: string) => never = refuseLessPluginApi): object {
  const tree: object = Object.defineProperties(
    { ...NODES },
    Object.fromEntries(UNSUPPORTED_LESS_TREE_NODES.map(name => [name, { get: () => refuse(`tree.${name}`) }]))
  );
  const less: Record<string, unknown> = { tree };
  for (const name of [...Object.keys(NODES), ...UNSUPPORTED_LESS_TREE_NODES]) {
    less[name.toLowerCase()] = (...args: unknown[]): unknown => Reflect.construct(Reflect.get(tree, name), args);
  }
  return less;
}
