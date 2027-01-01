import type { MaybePromise } from '@jesscss/awaitable-pipe';
import { namedColor, namesOf, type NamedColor } from './color-names.js';
import type { ExportArg, ExportIf } from './exposed-page.js';
import type { GuardNode } from './guard-node.js';
import { comparesAsWritten, evalGuard, type GuardEvalDeps } from './guard.js';
import { coerceNumberWord, sniffUnnamed } from './literal-tag.js';
import type { ValueSlot } from './nodes.js';
import { isValueGroupArray, type Dimension, type Value, type ValueGroup } from './value-eval.js';
import { makeAny, makeBool, makeDimension, makeKeyword, makeQuoted } from './value-factory.js';
import { SASS_EQUAL } from './value-guards.js';
import { isTruthy } from './value-truth.js';

/**
 * What a page runs to decide a condition of an `if()` over an exposed variable
 * again (ledger A4). The compile knows the operator and every operand but the
 * exposed one, so it leaves the page the part of the comparison that is still
 * open and no more; the rest of the comparison, with the colour names and unit
 * tables it reads, is not bundled. Each form is the compiler's comparison:
 *
 * - `text`: the exposed text is one of `in`, which are the spellings
 *   {@link evalGuard} said yes to; nothing else can equal a word. With `color`,
 *   any spelling of that colour too: its `names`, in any letter case, or a hex.
 * - `node`: a function's result is one of `in`, each a node's type and its text.
 * - `number`: `compareNumber`, the arm the compiler runs for a number.
 * - `is`: one type predicate, `unit` its unit.
 * - `bool`: a function's result, which is a boolean, is true.
 * - `cmp`, `match`, `truth` and `call`: the whole comparison, truth test or
 *   type check, where neither side is known to be any of those.
 */
export type ExportTest =
  | { readonly g: 'and' | 'or'; readonly left: ExportTest; readonly right: ExportTest }
  | { readonly g: 'not'; readonly inner: ExportTest }
  | { readonly g: 'text'; readonly value: { readonly export: string }; readonly in: readonly string[]; readonly color?: NamedColor & { readonly names: readonly string[] } }
  | { readonly g: 'node'; readonly value: ExportArg; readonly in: readonly string[] }
  | { readonly g: 'number'; readonly op: string; readonly value: ExportArg; readonly number: number; readonly unit: string; readonly raw: string }
  | { readonly g: 'bool'; readonly value: ExportArg }
  | { readonly g: 'is'; readonly type: TypeTest; readonly value: ExportArg; readonly unit?: string }
  | { readonly g: 'cmp' | 'match'; readonly op: string; readonly left: TestArg; readonly right: TestArg }
  | { readonly g: 'truth'; readonly value: ExportArg }
  | { readonly g: 'call'; readonly name: string; readonly args: readonly TestArg[] };

/** What a condition compares: a value a call may take too, or unquoted text (`~"4"`), which compares as text and so is not read. */
export type TestArg = ExportArg | { readonly text: string };

/** A type predicate of value-guards.ts. */
type TypeTest = 'isColor' | 'isKeyword' | 'isNumber' | 'isString' | 'hasUnit';

/** What each operand of `test` is computed from. */
export function testArguments(test: ExportTest): readonly TestArg[] {
  switch (test.g) {
    case 'and':
    case 'or': return [...testArguments(test.left), ...testArguments(test.right)];
    case 'not': return testArguments(test.inner);
    case 'cmp':
    case 'match': return [test.left, test.right];
    case 'call': return test.args;
    default: return [test.value];
  }
}

/**
 * An operand of a condition: its value at compile time, its recipe, which raises when the page could not read it, and whether it reads an export.
 * One that is a slash list written in the stylesheet has its `quotient`, which a comparison with a number reads ({@link comparesAsWritten}).
 */
export type Operand = { readonly value: ValueGroup; readonly quotient?: Operand } & (
  | { readonly reads: true; readonly arg: () => ExportArg }
  | { readonly reads: false; readonly arg: () => TestArg }
);

/** What decides a condition at compile time, its errors `located`. */
export interface Deciding {
  readonly deps: GuardEvalDeps;
  readonly located: (run: () => MaybePromise<boolean>) => MaybePromise<boolean>;
}

/** What a page runs to decide `guard`, or its answer, when that reads no export. */
export function exportTest(guard: GuardNode, operands: ReadonlyMap<ValueSlot, Operand>, by: Deciding): ExportTest | boolean {
  const known = (slot: ValueSlot): Operand => operands.get(slot)!;

  /* The compiler's own answer, with `value` for the operand `at`. Settled operands settle it. */
  const answer = (at?: ValueSlot, value?: ValueGroup): boolean =>
    evalGuard(guard, { ...by.deps, resolveTyped: slot => slot === at && value !== undefined ? value : known(slot).value }) === true;
  switch (guard.g) {
    case 'and':
    case 'or': {
      const left = exportTest(guard.left, operands, by);
      const right = exportTest(guard.right, operands, by);
      return guard.g === 'and' ? both(left, right) : either(left, right);
    }
    case 'not':
      return negated(exportTest(guard.inner, operands, by));
    case 'cmp':
    case 'match': {
      const compared = (left: Operand, right: Operand): ExportTest | boolean => {
        if (left.reads !== right.reads) {
          const [read, literal, at, op] = left.reads ? [left, right, guard.left, guard.op] : [right, left, guard.right, FLIPPED.get(guard.op) ?? guard.op];
          const test = read.reads ? againstLiteral(guard.g, op, read.arg(), literal.value, value => answer(at, value)) : undefined;
          if (test !== undefined) {
            return test;
          }
        }
        return left.reads || right.reads ? { g: guard.g, op: guard.op, left: left.arg(), right: right.arg() } : by.located(answer) === true;
      };
      const left = known(guard.left);
      const right = known(guard.right);
      const literal = left.reads ? right : left;
      const read = left.reads ? left : right;
      if (EQUALITY.has(guard.op) && read.reads && !literal.reads && literal.quotient !== undefined && read.quotient === undefined) {
        /* A page may be given a slash list, equal to the literal as written, or a number, equal to its quotient. */
        return either(compared(left, right), left.reads ? compared(left, literal.quotient) : compared(literal.quotient, right));
      }
      return comparesAsWritten(guard.op, left.value, right.value)
        ? compared(left, right)
        : compared(left.quotient ?? left, right.quotient ?? right);
    }
    case 'truth': {
      const value = known(guard.value);
      return value.reads ? truthTest(value.arg()) : answer();
    }
    case 'call': {
      const args = guard.args.map(known);
      return args.some(({ reads }) => reads) ? typeTest(guard.name.toLowerCase(), args) : answer();
    }
    default:
      return answer();
  }
}

const both = (left: ExportTest | boolean, right: ExportTest | boolean): ExportTest | boolean =>
  left === false || right === false ? false : left === true ? right : right === true ? left : { g: 'and', left, right };
const either = (left: ExportTest | boolean, right: ExportTest | boolean): ExportTest | boolean =>
  left === true || right === true ? true : left === false ? right : right === false ? left : { g: 'or', left, right };
const negated = (test: ExportTest | boolean): ExportTest | boolean =>
  typeof test === 'boolean' ? !test : test.g === 'not' ? test.inner : { g: 'not', inner: test };

/** The operator with its operands swapped. */
const FLIPPED: ReadonlyMap<string, string> = new Map([['<', '>'], ['>', '<'], ['<=', '>='], ['=<', '>='], ['>=', '<=']]);
const EQUALITY: ReadonlySet<string> = new Set(['=', '==', SASS_EQUAL]);

/** An exposed `arg` compared with a value the compile knows; `holds` is the compiler's answer for another value of it. Undefined when only the whole comparison decides it. */
function againstLiteral(g: 'cmp' | 'match', op: string, arg: ExportArg, given: ValueGroup, holds: (value: ValueGroup) => boolean): ExportTest | boolean | undefined {
  const equality = EQUALITY.has(op);
  if (typeof arg === 'string' || isValueGroupArray(given)) {
    return undefined;
  }
  const literal = g === 'cmp' && op !== '==' && op !== SASS_EQUAL ? coerceNumberWord(given) : given;
  if ('if' in arg && equality) {
    return pickedTest(arg, holds);
  }
  if (isBoolean(arg) && equality) {
    const yes = holds(makeBool(true));
    const no = holds(makeBool(false));
    return yes === no ? yes : yes ? { g: 'bool', value: arg } : { g: 'not', inner: { g: 'bool', value: arg } };
  }
  if (literal.type === 'Null' && equality) {
    /* `null` is a number's zero too. */
    return 'export' in arg ? either({ g: 'text', value: arg, in: ['null'] }, holds(makeDimension(0)) && { g: 'number', op: '=', value: arg, number: 0, unit: '', raw: '0' }) : undefined;
  }
  if (equality && literal.type !== 'Dimension') {
    return textTest(arg, literal, holds);
  }
  return literal.type === 'Dimension' && isPlain(literal) && (op === '=' || op === '==' || (g === 'cmp' && FLIPPED.has(op)))
    ? { g: 'number', op, value: arg, number: literal.number, unit: literal.unit, raw: literal.raw }
    : undefined;
}

/** Whether `arg` is a call of a function that gives a boolean. */
const isBoolean = (arg: ExportArg): boolean => typeof arg !== 'string' && 'fn' in arg && arg.body?.any === true && arg.body.bool === true;

const isPlain = (v: Dimension): boolean => v.numerator === undefined && v.denominator === undefined;

/** A word: text only a keyword or a string of it spells; and what unquoted text (`~"5"`) may be instead, as it compares by spelling alone. */
const WORD = /^(?!-?\d)[-\w\u0080-\uffff]+$/;
const UNQUOTED = /^[^\s,()"'\\]+$/;

/**
 * Equality with a word, a string of one, a boolean or a colour. Every ground
 * but the colour's compares spelling (value-guards.ts `compareNodes`), so what
 * can equal the word is it, bare or quoted; `holds` picks among those.
 */
function textTest(value: Exclude<ExportArg, string>, literal: Value, holds: (value: ValueGroup) => boolean): ExportTest | boolean | undefined {
  const color = literal.type === 'Color' ? literal : literal.type === 'Keyword' ? namedColor(literal.value) : undefined;
  const word = literal.type === 'Quoted' ? literal.value : literal.raw;
  const bare = (literal.type === 'Any' ? UNQUOTED : WORD).test(word);
  if (color === undefined ? word !== '' && !bare : /["'\\]/.test(word)) {
    return undefined;
  }
  const spelled = [...bare ? [word] : [], `"${word}"`, `'${word}'`].filter(text => holds(sniffUnnamed(text)));
  if (!('export' in value)) {
    /* A function gives a node, so its kind counts too: only these spell a word, and a list never equals one. */
    const nodes = [makeBool(word === 'true'), makeKeyword(word), makeAny(word), makeQuoted(word, '"', true), makeQuoted(word, '"', false), makeQuoted(word, '\'', false)];
    return color === undefined && WORD.test(word) && word !== 'null' ? { g: 'node', value, in: nodes.filter(node => node.raw.includes(word) && holds(node)).map(node => `${node.type} ${node.raw}`) } : undefined;
  }
  return color === undefined
    ? spelled.length > 0 && { g: 'text', value, in: spelled }
    : { g: 'text', value, in: spelled, color: { rgb: color.rgb, alpha: color.alpha, names: namesOf(color).filter(name => [name, name.toUpperCase()].every(text => holds(sniffUnnamed(text)))) } };
}

/** A test of an `if()`'s picked value, such as `boolean()`'s, where every branch is a word or a number: the conditions of those it holds for. */
function pickedTest(arg: ExportIf, holds: (value: ValueGroup) => boolean): ExportTest | boolean | undefined {
  let test: ExportTest | boolean = false;
  for (const [condition, value] of [...arg.if].reverse()) {
    if (typeof value !== 'string' || !/^[-+.%\w]+$/.test(value)) {
      return undefined;
    }
    const picked = condition ?? true;
    test = holds(sniffUnnamed(value)) ? either(picked, test) : both(negated(picked), test);
  }
  return test;
}

/** The texts `.jess` truthiness ({@link isTruthy}) takes as false. */
const FALSY = ['false', 'null', '""', '\'\''];

function truthTest(value: ExportArg): ExportTest | boolean {
  if (typeof value !== 'string' && 'export' in value) {
    return { g: 'not', inner: { g: 'text', value, in: FALSY } };
  }
  if (isBoolean(value)) {
    return { g: 'bool', value };
  }
  return (typeof value !== 'string' && 'if' in value ? pickedTest(value, isTruthy) : undefined) ?? { g: 'truth', value };
}

const PREDICATES: Readonly<Record<string, TypeTest>> = { iscolor: 'isColor', isnumber: 'isNumber', isstring: 'isString', iskeyword: 'isKeyword' };
const UNITS: Readonly<Record<string, string>> = { ispixel: 'px', ispercentage: '%', isem: 'em' };

/** A type check (value-guards.ts `typeCheck`) of `args`, one of which reads an export. */
function typeTest(name: string, args: readonly Operand[]): ExportTest {
  const [subject, unit] = args;
  const type = PREDICATES[name];
  if (subject?.reads === true && type !== undefined) {
    return { g: 'is', type, value: subject.arg() };
  }
  const literal = unit?.value;
  const wanted = UNITS[name] ?? (name !== 'isunit' || unit?.reads === true || (literal !== undefined && isValueGroupArray(literal)) ? undefined : literal === undefined ? '' : literal.type === 'Quoted' ? literal.value : literal.raw);
  return subject?.reads === true && wanted !== undefined
    ? { g: 'is', type: 'hasUnit', value: subject.arg(), unit: wanted }
    : { g: 'call', name, args: args.map(({ arg }) => arg()) };
}
