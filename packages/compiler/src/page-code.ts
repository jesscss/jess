import type { ExportArg, ExportColor, ExportRecipe, ExportRuntimeData, ExportTest, ExportText, TestArg } from '@jesscss/core';
import { unquoted } from '@jesscss/core/value';

type ExportCall = Extract<ExportRecipe, { fn: unknown }>;

const RUNTIME = '@jesscss/fns/runtime';

/** The local name of an import. */
type Local = (module: string, name: string) => string;

/** What a page's module writes for its computed values. */
export interface PageCode {
  /** Each exposed variable built from others, as the function that computes it. */
  readonly own: readonly string[];

  /** Each generated custom property: its name, how it is computed and what it reads. */
  readonly derived: readonly string[];

  /** The rest of what `createVars` takes. */
  readonly spec: string;

  /** Whether a generated property is computed from several exposed variables, so `set()` reads the others from the page (`heldOn`). */
  readonly several: boolean;
}

/**
 * Each recipe as JavaScript over the exposed variables, `a` their texts and `v`
 * their values: `and`, `or`, `not` and the branches are JavaScript's own, a
 * word's equality is a text comparison, and every other step names the one
 * function it needs, so a page bundles no more. An operand is read where a
 * condition gets to it, as in the compile. A variable built from others is
 * computed by its own recipe, once a `set()`, while it is not given.
 */
export function pageCode(runtime: ExportRuntimeData, colorNames: boolean, local: Local): PageCode {
  const writer = new Writer(runtime, readerOf(runtime, colorNames), local);
  let several = false;
  const derived = Object.entries(runtime.derived).map(([property, recipe]) => {
    const { reads, named } = readsOf(recipe, runtime);
    several ||= reads.length + named.length > 1;
    return `${JSON.stringify(property)}: [(a, v) => ${writer.css(recipe)}, ${JSON.stringify(reads.map(writer.key))}${named.length === 0 ? '' : `, ${JSON.stringify(named.map(writer.key))}`}]`;
  });
  return { own: writer.own, derived, several, spec: writer.spec() };
}

/** How a page reads a value from text. */
interface Reader {
  readonly hexOnly: boolean;

  /** Whether it reads a colour's name. */
  readonly names: boolean;

  /** Whether it reads an `rgb()` or `hsl()`. */
  readonly calls: boolean;

  /** Whether `set()` takes a colour variable as a hex only. */
  readonly keyed: boolean;

  /** The runtime's function that reads a value a call takes, and one a condition does. */
  readonly value: string;
  readonly condition: string;
}

/** The least reader the page needs. */
function readerOf(runtime: ExportRuntimeData, colorNames: boolean): Reader {
  const recipes = [...Object.values(runtime.derived), ...Object.values(runtime.own)];

  /* What the page's reader reads: what calls take, and what a variable read as a value is built from; a variable, or text, a recipe's own argument, which only a text reader reads. */
  const taken = recipes.flatMap(callsIn).flatMap(call => call.args).flatMap(pickedFrom);
  for (const arg of new Set([...taken, ...recipes.flatMap(operandsIn).flatMap(pickedFrom)].flatMap(arg => typeof arg !== 'string' && 'export' in arg ? ownReads(arg.export, runtime) : []))) {
    taken.push(...pickedFrom(runtime.own[arg]!));
  }
  const read = Object.entries(runtime.defaults).filter(([name]) => taken.some(arg => typeof arg !== 'string' && 'export' in arg && arg.export === name));

  /* Names are read when asked for, or when the stylesheet itself writes one the page reads: a colour variable's value, or a recipe's own argument. */
  const names = colorNames || runtime.names;

  /*
   * Hex only when no recipe holds text and every variable a recipe reads goes
   * straight to a colour parameter, so it is one colour, and its compile-time
   * CSS, which the reader also reads, is a hex, or an `rgb()` or `hsl()`, which
   * the page then takes too. A variable passed through another function may be a
   * list (`luma(extract(@list, 1))`).
   */
  const hexOnly = !names && runtime.direct && taken.length > 0 && !taken.some(arg => typeof arg === 'string')
    && read.every(([, css]) => /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|hsl)a?\([^()]*\))$/i.test(css));

  /* Where the stylesheet itself writes a value the page reads as an `rgb()` or `hsl()`, the page takes one too (as it does a colour name, R8-13). */
  const calls = [...Object.values(runtime.defaults), ...taken, ...recipes.flatMap(operandsIn)].some(css => typeof css === 'string' && /(?:^|[\s,])(?:rgb|hsl)a?\(/i.test(css));

  /* The hex check stays the ruling's: off only when asked, or when a colour variable's own value is a name. */
  const keyed = !colorNames && !runtime.ownNames && runtime.colors.length > 0;
  const orCall = calls ? 'OrCall' : '';
  return { hexOnly, names, calls, keyed, value: `${hexOnly ? 'readHex' : names ? 'readNamed' : keyed ? 'readUnnamed' : 'readGiven'}${orCall}`, condition: `readGiven${orCall}` };
}

/** Writes recipes ({@link pageCode}), and keeps the functions they share. */
class Writer {
  readonly own: string[] = [];
  private readonly owned = new Map<string, string>();
  private values = false;
  private reads = false;

  /** By name, each exposed variable's JavaScript key, which everything on the page is by. */
  private readonly keys: ReadonlyMap<string, string>;

  constructor(private readonly runtime: ExportRuntimeData, private readonly reader: Reader, private readonly local: Local) {
    this.keys = new Map(Object.entries(runtime.keys).map(([key, name]) => [name, key]));
  }

  readonly key = (name: string): string => this.keys.get(name) ?? name;

  private readonly use = (name: string): string => this.local(RUNTIME, name);

  spec(): string {
    const { runtime, reader } = this;
    if (!this.values) {
      return '';
    }
    const hex = reader.keyed ? `, ${JSON.stringify(runtime.colors.map(this.key))}` : '';
    return `, values: ${this.use('valuesBy')}(${this.reads ? this.use(reader.value) : ''}${this.reads ? hex : ''})`;
  }

  /** The module's function for a variable built from others, its value or its text. */
  private readonly ownOf = (name: string, write: (recipe: ExportRecipe | ExportColor) => string, kind: 'value' | 'text' | 'content'): string | undefined => {
    const recipe = Object.hasOwn(this.runtime.own, name) ? this.runtime.own[name] : undefined;
    if (recipe === undefined) {
      return undefined;
    }
    const key = `${kind} ${name}`;
    let id = this.owned.get(key);
    if (id === undefined) {
      id = `o${this.owned.size}`;
      this.owned.set(key, id);

      /* One a function computes is computed once a `set()`, however it is read. */
      this.own.push(`const ${id} = (a, v) => ${kind !== 'value' && 'fn' in recipe ? `${this.use(kind === 'text' ? 'emitValue' : 'content')}(${this.valueOf(name)})` : write(recipe)};`);
    }
    return id;
  };

  private readonly member = (name: string): string => {
    const key = this.key(name);
    return /^[a-z_$][\w$]*$/i.test(key) ? `a.${key}` : `a[${JSON.stringify(key)}]`;
  };

  private readonly textOf = (name: string): string => {
    const id = this.ownOf(name, this.css, 'text');
    return id === undefined ? this.member(name) : `(${this.member(name)} ?? ${id}(a, v))`;
  };

  private readonly valueOf = (name: string): string => {
    this.values = true;
    const id = this.ownOf(name, this.value, 'value');
    return `v(${JSON.stringify(this.key(name))}${id === undefined ? '' : `, ${id}`})`;
  };

  private readonly readOf = (name: string): string => {
    this.reads = true;
    return this.valueOf(name);
  };

  /*
   * A call whose arguments the page proves one colour each, on a page that
   * reads each variable as a colour, calls the function's body directly, so the
   * page bundles no definer or binder: the reader's parse is the check
   * (DESIGN-DECISIONS-NOTES.md, "Direct body calls"). So does a call of a
   * function whose parameters take any value, on any page. Any other call runs
   * the defined function, which checks its arguments.
   */
  private readonly bodyOf = (recipe: ExportCall) => this.reader.hexOnly || recipe.body?.any === true ? recipe.body : undefined;

  /** Whether a call gives one node, whose text is its `raw`, so a page whose values all are bundles no value writer. */
  private readonly isOneNode = (recipe: ExportCall): boolean => this.bodyOf(recipe)?.raw === true;

  private readonly call = (recipe: ExportCall, result: 'value' | 'text' = 'value'): string => {
    const body = this.bodyOf(recipe);
    const args = recipe.args.map(this.value).join(', ');
    const { fn: { module, name, script } } = recipe;
    if (script === true) {
      return `${this.use(result === 'text' ? 'scriptText' : 'scriptValue')}(${JSON.stringify(name)}, ${this.local(module, name)}, [${args}]${this.reader.names ? ', true' : ''})`;
    }
    return body === undefined ? `${this.use('call')}(${this.local(module, name)}, [${args}])` : `${this.local(body.module, body.name)}(${args})`;
  };

  private readonly color = ({ color, rgb, alpha, format, hsl }: ExportColor): string =>
    `${this.use(format === undefined ? 'color' : 'computedColor')}(${JSON.stringify(color)}, ${JSON.stringify(rgb)}, ${alpha}${format === undefined ? '' : `, ${format}`}${hsl === undefined ? '' : `, ${JSON.stringify(hsl)}`})`;

  private readonly literal = (text: string): string => `${this.use(this.reader.value)}(${text})`;

  /** A recipe as the text a property holds. */
  readonly css = (recipe: ExportArg): string =>
    typeof recipe === 'string'
      ? JSON.stringify(recipe)
      : 'export' in recipe
        ? `${this.textOf(recipe.export)}.trim()`
        : 'join' in recipe
          ? this.joined(recipe)
          : 'if' in recipe
            ? this.branches(recipe, this.css)
            : 'color' in recipe || 'written' in recipe
              ? JSON.stringify('color' in recipe ? recipe.color : recipe.written.raw)
              : recipe.fn.script === true ? this.call(recipe, 'text') : this.isOneNode(recipe) ? `${this.call(recipe)}.raw` : `${this.use('emitValue')}(${this.value(recipe)})`;

  /** A recipe as text built from it writes it: a string's content. */
  private readonly content = (recipe: ExportArg): string => {
    if (typeof recipe === 'string') {
      return JSON.stringify(unquoted(recipe));
    }
    if ('export' in recipe) {
      const text = this.member(recipe.export);
      const id = this.ownOf(recipe.export, this.content, 'content');
      return id === undefined ? `${this.use('unquoted')}(${text})` : `(${text} === undefined ? ${id}(a, v) : ${this.use('unquoted')}(${text}))`;
    }
    return 'join' in recipe
      ? this.joined({ join: recipe.join })
      : 'if' in recipe
        ? this.branches(recipe, this.content)
        : 'fn' in recipe && !this.isOneNode(recipe) ? `${this.use('content')}(${this.call(recipe)})` : this.css(recipe);
  };

  /** Text put together from its parts. */
  private readonly joined = ({ join, quote }: ExportText): string => {
    const text = join.map(part => typeof part !== 'string' && 'unquote' in part ? this.content(part.unquote) : this.css(part)).join(' + ');
    return quote === undefined ? `(${text})` : `${this.use('quotedBytes')}(${text}, ${JSON.stringify(quote)})`;
  };

  private readonly branches = <T extends TestArg>(recipe: { readonly if: ReadonlyArray<readonly [ExportTest | null, T]> }, write: (arg: T) => string): string =>
    `(${recipe.if.map(([test, arg]) => test === null ? write(arg) : `${this.decided(test)} ? ${write(arg)} : `).join('')})`;

  /** Text as a value: a string, or unquoted text, which is no literal it may spell. */
  private readonly textValue = ({ join, quote, escaped = '' }: ExportText): string =>
    quote === undefined ? `({ type: 'Any', raw: ${this.joined({ join })}, escapedQuote: ${JSON.stringify(escaped)}, groups: 0 })` : `${this.use('quotedText')}(${this.joined({ join })}, ${JSON.stringify(quote)})`;

  /** A value a call takes. */
  private readonly value = (arg: ExportArg): string =>
    typeof arg === 'string'
      ? this.literal(JSON.stringify(arg))
      : 'join' in arg
        ? this.textValue(arg)
        : 'written' in arg
          ? JSON.stringify(arg.written)
          : 'export' in arg ? this.readOf(arg.export) : 'color' in arg ? this.color(arg) : 'if' in arg ? this.branches(arg, this.value) : this.call(arg);

  /** A value a condition reads. */
  private readonly operand = (arg: TestArg): string => {
    const given = (text: string): string => `${this.use(this.reader.condition)}(${text})`;
    if (typeof arg === 'string') {
      return given(JSON.stringify(arg));
    }
    if ('text' in arg) {
      return JSON.stringify({ type: 'Any', raw: arg.text, escapedQuote: '', groups: 0 });
    }
    return 'export' in arg
      ? Object.hasOwn(this.runtime.own, arg.export) ? `(${this.member(arg.export)} === undefined ? ${this.valueOf(arg.export)} : ${given(this.member(arg.export))})` : given(this.member(arg.export))
      : 'join' in arg ? this.textValue(arg) : 'if' in arg ? this.branches(arg, this.operand) : this.value(arg);
  };

  private readonly decided = (test: ExportTest): string => {
    switch (test.g) {
      case 'and': return `(${this.decided(test.left)} && ${this.decided(test.right)})`;
      case 'or': return `(${this.decided(test.left)} || ${this.decided(test.right)})`;
      case 'not': return `!${this.decided(test.inner)}`;
      case 'text': {
        const text = this.textOf(test.value.export);
        const tests = [isOneOf(`${text}.trim()`, test.in)];
        if (test.color !== undefined) {
          const { names, rgb, alpha } = test.color;
          tests.push(isOneOf(`${text}.trim().toLowerCase()`, names), `${this.use(this.reader.calls || Object.hasOwn(this.runtime.own, test.value.export) ? 'isColorOf' : 'isHexOf')}(${text}, ${JSON.stringify(rgb)}, ${alpha})`);
        }
        return `(${tests.filter(each => each !== '').join(' || ')})`;
      }
      case 'node': return `${JSON.stringify(test.in)}.includes(((v) => \`\${v.type} \${v.raw}\`)(${this.operand(test.value)}))`;
      case 'number': {
        const than = JSON.stringify({ type: 'Dimension', number: test.number, unit: test.unit, raw: test.raw });
        const measure = test.unit === '' ? '' : `, ${this.use('numericGround')}`;
        const compare = (value: string): string => test.op === '==' ? `${this.use('equalNumber')}(${value}, ${than}${measure})` : `${this.use('compareNumber')}(${JSON.stringify(test.op)}, ${value}, ${than}${measure})`;
        const value = this.operand(test.value);

        /* Only what a function computes can be math kept for its units, which no comparison is true of. */
        return typeof test.value === 'string' || !('fn' in test.value) || this.isOneNode(test.value) ? compare(value) : `((v) => !${this.use('holdsKeptOperation')}(v) && ${compare('v')})(${value})`;
      }
      case 'bool': return typeof test.value !== 'string' && 'fn' in test.value ? `(${this.css(test.value)} === 'true')` : '';
      case 'is': return `${this.use('typeIs')}(${this.operand(test.value)}, ${this.use(test.type)}${test.unit === undefined ? '' : `, ${JSON.stringify(test.unit)}`})`;
      case 'cmp':
      case 'match': return `${this.use(test.g === 'cmp' ? 'holds' : 'matches')}(${JSON.stringify(test.op)}, ${this.operand(test.left)}, ${this.operand(test.right)})`;
      case 'truth': return `${this.use('isTruthy')}(${this.operand(test.value)})`;
      case 'call': return `${this.use('typeOf')}(${JSON.stringify(test.name)}, [${test.args.map(this.operand).join(', ')}])`;
    }
  };
}

const isOneOf = (text: string, words: readonly string[]): string =>
  words.length === 0 ? '' : words.length === 1 ? `${text} === ${JSON.stringify(words[0])}` : `${JSON.stringify(words)}.includes(${text})`;

/** What a condition computes from. */
function operands(test: ExportTest): readonly TestArg[] {
  switch (test.g) {
    case 'and':
    case 'or': return [...operands(test.left), ...operands(test.right)];
    case 'not': return operands(test.inner);
    case 'cmp':
    case 'match': return [test.left, test.right];
    case 'call': return test.args;
    default: return [test.value];
  }
}

/** What a recipe is made of. */
const partsOf = (arg: TestArg): readonly TestArg[] =>
  typeof arg === 'string' || 'color' in arg || 'written' in arg || 'export' in arg || 'text' in arg
    ? []
    : 'if' in arg
      ? arg.if.flatMap(([test, value]) => [...test === null ? [] : operands(test), value])
      : 'join' in arg ? arg.join.map(part => typeof part !== 'string' && 'unquote' in part ? part.unquote : part) : arg.args;

/** Every call in a recipe. */
const callsIn = (arg: TestArg): readonly ExportCall[] =>
  [...typeof arg !== 'string' && 'fn' in arg ? [arg] : [], ...partsOf(arg).flatMap(callsIn)];

/** What every condition in a recipe computes from. */
const operandsIn = (arg: TestArg): readonly TestArg[] =>
  [...typeof arg !== 'string' && 'if' in arg ? arg.if.flatMap(([test]) => test === null ? [] : operands(test)) : [], ...partsOf(arg).flatMap(operandsIn)];

/** The variables built from others whose value a read of `name` computes. */
const ownReads = (name: string, runtime: ExportRuntimeData): readonly string[] =>
  Object.hasOwn(runtime.own, name) ? [name, ...pickedFrom(runtime.own[name]!).flatMap(arg => typeof arg !== 'string' && 'export' in arg ? ownReads(arg.export, runtime) : [])] : [];

/** The values an argument may be: itself, or those an `if()` picks from. */
const pickedFrom = (arg: TestArg): readonly TestArg[] =>
  typeof arg !== 'string' && 'if' in arg ? arg.if.flatMap(([, value]) => pickedFrom(value)) : [arg];

/**
 * The exposed variables a recipe reads, those they are built from too, and the
 * ones only the CSS text in it does, through the generated properties that text names.
 */
function readsOf(recipe: ExportRecipe, runtime: ExportRuntimeData): { readonly reads: string[]; readonly named: string[] } {
  const reads = new Set<string>();
  const named = new Set<string>();
  const visit = (arg: TestArg, found: Set<string>): void => {
    if (typeof arg === 'string') {
      for (const [, name = ''] of arg.matchAll(/var\(--([^\s,)]+)/g)) {
        const derived = runtime.derived[`--${name}`];
        if (derived !== undefined) {
          visit(derived, named);
        } else if (runtime.exports.includes(name)) {
          named.add(name);
        }
      }
    } else if ('export' in arg) {
      if (!found.has(arg.export)) {
        found.add(arg.export);
        const own = Object.hasOwn(runtime.own, arg.export) ? runtime.own[arg.export] : undefined;
        if (own !== undefined) {
          visit(own, found);
        }
      }
    } else {
      partsOf(arg).forEach(part => visit(part, found));
    }
  };
  visit(recipe, reads);
  return { reads: [...reads], named: [...named].filter(name => !reads.has(name)) };
}
