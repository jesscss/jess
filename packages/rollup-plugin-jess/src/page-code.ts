import { unquoted } from '@jesscss/fns/runtime';
import type { ExportArg, ExportCall, ExportColor, ExportRecipe, ExportRuntimeData, ExportTest, ExportText, TestArg } from './recipe.js';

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

  /** By generated property computed from several exposed variables, their names: what `set()` reads from the page (`heldVars`). */
  readonly several: readonly (readonly string[])[];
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
  const use = (name: string): string => local(RUNTIME, name);
  const recipes = [...Object.values(runtime.derived), ...Object.values(runtime.own)];

  /* What the page's reader reads: what calls take, and what a variable read as a value is built from; a variable, or text, a recipe's own argument, which only a text reader reads. */
  const taken = recipes.flatMap(callsIn).flatMap(call => call.args).flatMap(pickedFrom);
  for (const arg of new Set([...taken, ...recipes.flatMap(operandsIn)].flatMap(arg => typeof arg !== 'string' && 'export' in arg ? ownReads(arg.export, runtime) : []))) {
    taken.push(...pickedFrom(runtime.own[arg]!));
  }
  const text = taken.some(arg => typeof arg === 'string');
  const read = Object.entries(runtime.defaults).filter(([name]) => taken.some(arg => typeof arg !== 'string' && 'export' in arg && arg.export === name));

  /* Names are read when asked for, or when the stylesheet itself writes one the page reads: a colour variable's value, or a recipe's own argument. */
  const names = colorNames || runtime.names;

  /*
   * The reader is the least the page needs: hex only when no recipe holds text
   * and every variable a recipe reads goes straight to a colour parameter, so it
   * is one colour, and its compile-time CSS, which the reader also reads, is a
   * hex, or an `rgb()` or `hsl()`, which the page then takes too. A variable
   * passed through another function may be a list (`luma(extract(@list, 1))`).
   */
  const hexOnly = !names && !text && runtime.direct && taken.length > 0 && read.every(([, css]) => /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|hsl)a?\([^()]*\))$/i.test(css));

  /* Whether the stylesheet itself writes a value the page reads as an `rgb()` or `hsl()`, so the page takes one too (as it does a colour name, R8-13). */
  const calls = [...Object.values(runtime.defaults), ...taken, ...recipes.flatMap(operandsIn)].some(css => typeof css === 'string' && /(?:^|[\s,])(?:rgb|hsl)a?\(/i.test(css));

  /* The hex check stays the ruling's: off only when asked, or when a colour variable's own value is a name. */
  const keyed = !colorNames && !runtime.ownNames && runtime.colors.length > 0;
  const orCall = calls ? 'OrCall' : '';
  const condition = `readGiven${orCall}`;
  const reader = `${hexOnly ? 'readHex' : names ? 'readNamed' : keyed ? 'readUnnamed' : 'readGiven'}${orCall}`;

  let reads = false;
  const own: string[] = [];
  const owned = new Map<string, string>();

  /** The module's function for a variable built from others, its value or its text. */
  const ownOf = (name: string, write: (recipe: ExportRecipe | ExportColor) => string, kind: 'value' | 'text' | 'content'): string | undefined => {
    const recipe = Object.hasOwn(runtime.own, name) ? runtime.own[name] : undefined;
    if (recipe === undefined) {
      return undefined;
    }
    const key = `${kind} ${name}`;
    let id = owned.get(key);
    if (id === undefined) {
      id = `o${owned.size}`;
      owned.set(key, id);

      /* One a function computes is computed once a `set()`, however it is read. */
      own.push(`const ${id} = (a, v) => ${kind !== 'value' && 'fn' in recipe ? `${use(kind === 'text' ? 'emitValue' : 'content')}(${valueOf(name)})` : write(recipe)};`);
    }
    return id;
  };

  const member = (name: string): string => /^[a-z_$][\w$]*$/i.test(name) ? `a.${name}` : `a[${JSON.stringify(name)}]`;
  const textOf = (name: string): string => {
    const id = ownOf(name, css, 'text');
    return id === undefined ? member(name) : `(${member(name)} ?? ${id}(a, v))`;
  };
  const valueOf = (name: string): string => {
    const id = ownOf(name, value, 'value');
    return `v(${JSON.stringify(name)}${id === undefined ? '' : `, ${id}`})`;
  };
  const readOf = (name: string): string => {
    reads = true;
    return valueOf(name);
  };

  /*
   * A call whose arguments the page proves one colour each, on a page that
   * reads each variable as a colour, calls the function's body directly, so the
   * page bundles no definer or binder: the reader's parse is the check
   * (DESIGN-DECISIONS-NOTES.md, "Direct body calls"). So does a call of a
   * function whose parameters take any value, on any page. Any other call runs
   * the defined function, which checks its arguments.
   */
  const bodyOf = (recipe: ExportCall) => hexOnly || recipe.body?.any === true ? recipe.body : undefined;

  /** Whether a call gives one node, whose text is its `bytes`, so a page whose values all are bundles no value writer. */
  const bytes = (recipe: ExportCall): boolean => bodyOf(recipe)?.bytes === true;
  const call = (recipe: ExportCall): string => {
    const body = bodyOf(recipe);
    const args = recipe.args.map(value).join(', ');
    return body === undefined ? `${use('call')}(${local(recipe.fn.module, recipe.fn.name)}, [${args}])` : `${local(body.module, body.name)}(${args})`;
  };
  const color = ({ color, rgb, alpha, format }: ExportColor): string => `${use(format === undefined ? 'color' : 'computedColor')}(${JSON.stringify(color)}, ${JSON.stringify(rgb)}, ${alpha}${format === undefined ? '' : `, ${format}`})`;
  const literal = (text: string): string => `${use(reader)}(${text})`;

  /** A recipe as the text a property holds. */
  const css = (recipe: ExportArg): string =>
    typeof recipe === 'string'
      ? JSON.stringify(recipe)
      : 'export' in recipe
        ? `${textOf(recipe.export)}.trim()`
        : 'join' in recipe
          ? joined(recipe)
          : 'if' in recipe
            ? branches(recipe, css)
            : 'color' in recipe
              ? JSON.stringify(recipe.color)
              : bytes(recipe) ? `${call(recipe)}.bytes` : `${use('emitValue')}(${value(recipe)})`;

  /** A recipe as text built from it writes it: a string's content. */
  const content = (recipe: ExportArg): string => {
    if (typeof recipe === 'string') {
      return JSON.stringify(unquoted(recipe));
    }
    if ('export' in recipe) {
      const text = member(recipe.export);
      const id = ownOf(recipe.export, content, 'content');
      return id === undefined ? `${use('unquoted')}(${text})` : `(${text} === undefined ? ${id}(a, v) : ${use('unquoted')}(${text}))`;
    }
    return 'join' in recipe
      ? recipe.quote === undefined ? joined(recipe) : `${use('unquoted')}(${joined(recipe)})`
      : 'if' in recipe
        ? branches(recipe, content)
        : 'fn' in recipe && !bytes(recipe) ? `${use('content')}(${call(recipe)})` : css(recipe);
  };

  /** Text put together from its parts. */
  const joined = ({ join, quote }: ExportText): string => {
    const text = join.map(part => typeof part !== 'string' && 'unquote' in part ? content(part.unquote) : css(part)).join(' + ');
    return quote === undefined ? `(${text})` : `${use('quotedBytes')}(${text}, ${JSON.stringify(quote)})`;
  };

  const branches = <T extends TestArg>(recipe: { readonly if: ReadonlyArray<readonly [ExportTest | null, T]> }, write: (arg: T) => string): string =>
    `(${recipe.if.map(([test, arg]) => test === null ? write(arg) : `${decided(test)} ? ${write(arg)} : `).join('')})`;

  /** Text as a value: a string, or unquoted text, which is no literal it may spell. */
  const textValue = ({ join, quote }: ExportText): string =>
    quote === undefined ? `({ type: 'Any', bytes: ${joined({ join })}, escapedQuote: '', groups: 0 })` : `${use('quotedText')}(${joined({ join })}, ${JSON.stringify(quote)})`;

  /** A value a call takes. */
  const value = (arg: ExportArg): string =>
    typeof arg === 'string'
      ? literal(JSON.stringify(arg))
      : 'join' in arg
        ? textValue(arg)
        : 'export' in arg ? readOf(arg.export) : 'color' in arg ? color(arg) : 'if' in arg ? branches(arg, value) : call(arg);

  /** A value a condition reads. */
  const operand = (arg: TestArg): string => {
    const given = (text: string): string => `${use(condition)}(${text})`;
    if (typeof arg === 'string') {
      return given(JSON.stringify(arg));
    }
    if ('text' in arg) {
      return JSON.stringify({ type: 'Any', bytes: arg.text, escapedQuote: '', groups: 0 });
    }
    return 'export' in arg
      ? Object.hasOwn(runtime.own, arg.export) ? `(${member(arg.export)} === undefined ? ${valueOf(arg.export)} : ${given(member(arg.export))})` : given(member(arg.export))
      : 'join' in arg ? textValue(arg) : 'if' in arg ? branches(arg, operand) : value(arg);
  };

  const decided = (test: ExportTest): string => {
    switch (test.g) {
      case 'and': return `(${decided(test.left)} && ${decided(test.right)})`;
      case 'or': return `(${decided(test.left)} || ${decided(test.right)})`;
      case 'not': return `!${decided(test.inner)}`;
      case 'text': {
        const text = textOf(test.value.export);
        const tests = [isOneOf(`${text}.trim()`, test.in)];
        if (test.color !== undefined) {
          const { names, rgb, alpha } = test.color;
          tests.push(isOneOf(`${text}.trim().toLowerCase()`, names), `${use(calls || Object.hasOwn(runtime.own, test.value.export) ? 'isColorOf' : 'isHexOf')}(${text}, ${JSON.stringify(rgb)}, ${alpha})`);
        }
        return `(${tests.filter(each => each !== '').join(' || ')})`;
      }
      case 'node': return `${JSON.stringify(test.in)}.includes(((v) => \`\${v.type} \${v.bytes}\`)(${operand(test.value)}))`;
      case 'number': {
        const than = JSON.stringify({ type: 'Dimension', number: test.number, unit: test.unit, bytes: test.bytes });
        const measure = test.unit === '' ? '' : `, ${use('numericGround')}`;
        const compare = (value: string): string => test.op === '==' ? `${use('equalNumber')}(${value}, ${than}${measure})` : `${use('compareNumber')}(${JSON.stringify(test.op)}, ${value}, ${than}${measure})`;
        const value = operand(test.value);

        /* Only what a function computes can be math kept for its units, which no comparison is true of. */
        return typeof test.value === 'string' || !('fn' in test.value) || bytes(test.value) ? compare(value) : `((v) => !${use('holdsKeptOperation')}(v) && ${compare('v')})(${value})`;
      }
      case 'bool': return typeof test.value !== 'string' && 'fn' in test.value ? `(${css(test.value)} === 'true')` : '';
      case 'is': return `${use('typeIs')}(${operand(test.value)}, ${use(test.type)}${test.unit === undefined ? '' : `, ${JSON.stringify(test.unit)}`})`;
      case 'cmp':
      case 'match': return `${use(test.g === 'cmp' ? 'holds' : 'matches')}(${JSON.stringify(test.op)}, ${operand(test.left)}, ${operand(test.right)})`;
      case 'truth': return `${use('isTruthy')}(${operand(test.value)})`;
      case 'call': return `${use('typeOf')}(${JSON.stringify(test.name)}, [${test.args.map(operand).join(', ')}])`;
    }
  };

  const several: string[][] = [];
  const derived = Object.entries(runtime.derived).map(([property, recipe]) => {
    const { reads, named } = readsOf(recipe, runtime);
    if (reads.length + named.length > 1) {
      several.push([...reads, ...named]);
    }
    return `${JSON.stringify(property)}: [(a, v) => ${css(recipe)}, ${JSON.stringify(reads)}${named.length === 0 ? '' : `, ${JSON.stringify(named)}`}]`;
  });
  const hex = keyed && reads ? `, hex: ${JSON.stringify(Object.fromEntries(Object.entries(runtime.keys).filter(([, name]) => runtime.colors.includes(name)).map(([key, name]) => [name, key])))}` : '';
  return { own, derived, several, spec: `${hex}${reads ? `, read: ${use(reader)}` : ''}` };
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
  typeof arg === 'string' || 'color' in arg || 'export' in arg || 'text' in arg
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
const pickedFrom = (arg: ExportArg): readonly ExportArg[] =>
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
