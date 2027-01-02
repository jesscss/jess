import { ERR, UNSUPPORTED_LESS_TREE_NODES } from '@jesscss/core';
import { Anonymous, Color, cssOf, Dimension, Expression, Keyword, Node, Quoted, Unit, Value } from './value-nodes.js';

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
export type LessTreeApi = { tree: LessTree; version: [number, number, number] } & {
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
  const less: Record<string, unknown> = { tree, version: [5, 0, 0] };
  for (const name of [...Object.keys(NODES), ...UNSUPPORTED_LESS_TREE_NODES]) {
    less[name.toLowerCase()] = (...args: unknown[]): unknown => Reflect.construct(Reflect.get(tree, name), args);
  }
  return less;
}
