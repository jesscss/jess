import type { ExportArg, ExportCall, ExportColor, ExportRecipe, ExportRuntimeData, ExportTest, ExportText, TestArg } from './recipe.js';

/** How a page's module writes what a recipe with an `if()` or text in it is made of. */
export interface ConditionalWriter {
  /** The local name of an import. */
  readonly local: (module: string, name: string) => string;

  /** An export's text. */
  readonly text: (name: string) => string;

  /** An export's value, as an argument of a call. */
  readonly read: (name: string) => string;

  /** What `text`, JavaScript that gives a string, spells, as an argument of a call. */
  readonly literal: (text: string) => string;

  /** Whether the page reads an `rgb()` or `hsl()` ({@link takesCalls}). */
  readonly calls: boolean;

  /** A colour name the stylesheet writes, as its value. */
  readonly color: (recipe: ExportColor) => string;

  /** A call of its arguments, its result's text when `top` and {@link ConditionalWriter.bytes}. */
  readonly call: (recipe: ExportCall, args: readonly string[], top: boolean) => string;

  /** Whether a call gives one node, whose text is its `bytes`. */
  readonly bytes: (recipe: ExportCall) => boolean;
}

const RUNTIME = '@jesscss/fns/runtime';

/**
 * A derived property's recipe as JavaScript over the exports' texts, on a page
 * with an `if()` or text built from one: `and`, `or`, `not` and the branches are JavaScript's own, a
 * word's equality is a text comparison, and each other condition names the one
 * function of `@jesscss/fns/runtime` it needs, so a page bundles no more. An
 * operand is read where the condition gets to it, as in the compile.
 */
export function conditional(recipe: ExportRecipe, w: ConditionalWriter): string {
  if ('fn' in recipe && !w.bytes(recipe)) {
    return `${w.local(RUNTIME, 'emitValue')}(${argument(recipe, w)})`;
  }
  return 'join' in recipe
    ? joined(recipe, w)
    : 'if' in recipe
      ? branches(recipe, w, value => typeof value === 'string' ? JSON.stringify(value) : 'color' in value ? argument(value, w) : conditional(value, w))
      : 'fn' in recipe ? call(recipe, w, true) : `${w.text(recipe.export)}.trim()`;
}

/** Text put together from its parts. */
function joined({ join, quote }: ExportText, w: ConditionalWriter): string {
  const text = join.map(part => typeof part === 'string' ? JSON.stringify(part) : 'unquote' in part ? `${w.local(RUNTIME, 'unquoted')}(${conditional(part.unquote, w)})` : conditional(part, w)).join(' + ');
  return quote === undefined ? `(${text})` : `${w.local(RUNTIME, 'quotedBytes')}(${text}, ${JSON.stringify(quote)})`;
}

const branches = (recipe: Extract<ExportRecipe, { if: unknown }>, w: ConditionalWriter, write: (value: ExportArg) => string): string =>
  `(${recipe.if.map(([test, value]) => test === null ? write(value) : `${condition(test, w)} ? ${write(value)} : `).join('')})`;

const call = (recipe: ExportCall, w: ConditionalWriter, top: boolean): string =>
  w.call(recipe, recipe.args.map(arg => argument(arg, w)), top);

/** A value a call takes. */
const argument = (arg: ExportArg, w: ConditionalWriter): string =>
  typeof arg === 'string' ? w.literal(JSON.stringify(arg)) : 'join' in arg ? textValue(arg, w, w.literal) : 'export' in arg ? w.read(arg.export) : 'color' in arg ? w.color(arg) : 'if' in arg ? branches(arg, w, value => argument(value, w)) : call(arg, w, false);

/** Text as a value: a string, or unquoted text, which is no literal it may spell. */
const textValue = (arg: ExportText, w: ConditionalWriter, read: (text: string) => string): string =>
  arg.quote === undefined ? `{ type: 'Any', bytes: ${joined(arg, w)}, escapedQuote: '', groups: 0 }` : read(joined(arg, w));

/** A value a condition reads. */
function operand(arg: TestArg, w: ConditionalWriter): string {
  const given = (text: string): string => `${w.local(RUNTIME, w.calls ? 'readGivenOrCall' : 'readGiven')}(${text})`;
  if (typeof arg === 'string') {
    return given(JSON.stringify(arg));
  }
  if ('text' in arg) {
    return JSON.stringify({ type: 'Any', bytes: arg.text, escapedQuote: '', groups: 0 });
  }
  return 'export' in arg ? given(w.text(arg.export)) : 'join' in arg ? textValue(arg, w, given) : 'if' in arg ? branches(arg, w, value => operand(value, w)) : argument(arg, w);
}

function condition(test: ExportTest, w: ConditionalWriter): string {
  const use = (name: string): string => w.local(RUNTIME, name);
  switch (test.g) {
    case 'and': return `(${condition(test.left, w)} && ${condition(test.right, w)})`;
    case 'or': return `(${condition(test.left, w)} || ${condition(test.right, w)})`;
    case 'not': return `!${condition(test.inner, w)}`;
    case 'text': {
      const text = w.text(test.value.export);
      const tests = [isOneOf(`${text}.trim()`, test.in)];
      if (test.color !== undefined) {
        const { names, rgb, alpha } = test.color;
        tests.push(isOneOf(`${text}.trim().toLowerCase()`, names), `${use(w.calls ? 'isColorOf' : 'isHexOf')}(${text}, ${JSON.stringify(rgb)}, ${alpha})`);
      }
      return `(${tests.filter(each => each !== '').join(' || ')})`;
    }
    case 'node': return `${JSON.stringify(test.in)}.includes(((v) => \`\${v.type} \${v.bytes}\`)(${operand(test.value, w)}))`;
    case 'number': {
      const than = JSON.stringify({ type: 'Dimension', number: test.number, unit: test.unit, bytes: test.bytes });
      const measure = test.unit === '' ? '' : `, ${use('numericGround')}`;
      const compare = (value: string): string => test.op === '==' ? `${use('equalNumber')}(${value}, ${than}${measure})` : `${use('compareNumber')}(${JSON.stringify(test.op)}, ${value}, ${than}${measure})`;
      const value = operand(test.value, w);

      /* Only what a function computes can be math kept for its units, which no comparison is true of. */
      return typeof test.value === 'string' || !('fn' in test.value) || w.bytes(test.value) ? compare(value) : `((v) => !${use('holdsKeptOperation')}(v) && ${compare('v')})(${value})`;
    }
    case 'bool': return typeof test.value !== 'string' && 'fn' in test.value ? `(${call(test.value, w, true)} === 'true')` : '';
    case 'is': return `${use('typeIs')}(${operand(test.value, w)}, ${use(test.type)}${test.unit === undefined ? '' : `, ${JSON.stringify(test.unit)}`})`;
    case 'cmp':
    case 'match': return `${use(test.g === 'cmp' ? 'holds' : 'matches')}(${JSON.stringify(test.op)}, ${operand(test.left, w)}, ${operand(test.right, w)})`;
    case 'truth': return `${use('isTruthy')}(${operand(test.value, w)})`;
    case 'call': return `${use('typeOf')}(${JSON.stringify(test.name)}, [${test.args.map(arg => operand(arg, w)).join(', ')}])`;
  }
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

/** Whether the stylesheet itself gives an exposed variable the page reads as an `rgb()` or `hsl()`, so the page takes one too (as it does a colour name, R8-13). */
export const takesCalls = (runtime: ExportRuntimeData): boolean =>
  Object.values(runtime.defaults).some(css => /(?:^|[\s,])(?:rgb|hsl)a?\(/i.test(css));

/** Every call in a recipe. */
export const callsIn = (arg: TestArg): readonly ExportCall[] =>
  typeof arg === 'string' || 'color' in arg || 'export' in arg || 'text' in arg
    ? []
    : 'if' in arg
      ? arg.if.flatMap(([test, value]) => [...test === null ? [] : operands(test), value]).flatMap(callsIn)
      : 'join' in arg ? partsOf(arg).flatMap(callsIn) : [arg, ...arg.args.flatMap(callsIn)];

/** What text is put together from, but its own. */
const partsOf = ({ join }: ExportText): readonly ExportRecipe[] =>
  join.flatMap(part => typeof part === 'string' ? [] : 'unquote' in part ? [part.unquote] : [part]);

/** The exports a recipe reads, and those the CSS text of its branches does, through the generated properties that text names. */
const exportsIn = (arg: TestArg, runtime: ExportRuntimeData): readonly string[] =>
  typeof arg === 'string'
    ? Array.from(arg.matchAll(/var\(--([^\s,)]+)/g), ([, name = '']) => {
        const derived = runtime.derived[`--${name}`];
        return derived === undefined ? [name] : exportsIn(derived, runtime);
      }).flat()
    : 'export' in arg
      ? [arg.export]
      : 'if' in arg
        ? arg.if.flatMap(([test, value]) => [...test === null ? [] : operands(test), value]).flatMap(each => exportsIn(each, runtime))
        : 'fn' in arg || 'join' in arg ? ('fn' in arg ? arg.args : partsOf(arg)).flatMap(each => exportsIn(each, runtime)) : [];

/** By generated property computed from several exports, their keys: what `set()` reads from the page (`currentVars`). */
export const severalReads = (runtime: ExportRuntimeData): Readonly<Record<string, readonly string[]>> =>
  Object.fromEntries(Object.entries(runtime.derived).map(([property, recipe]): [string, string[]] => {
    const names = exportsIn(recipe, runtime);
    return [property, Object.keys(runtime.keys).filter(key => names.includes(runtime.keys[key]!))];
  }).filter(([, keys]) => keys.length > 1));

/** The values an argument may be: itself, or those an `if()` picks from. */
export const pickedFrom = (arg: ExportArg): readonly ExportArg[] =>
  typeof arg !== 'string' && 'if' in arg ? arg.if.flatMap(([, value]) => pickedFrom(value)) : [arg];

/** Whether a recipe has an `if()` or text in it, so it is written as JavaScript. */
export const isWritten = (arg: ExportArg): boolean =>
  typeof arg !== 'string' && ('if' in arg || 'join' in arg || ('fn' in arg && arg.args.some(isWritten)));
