import { combineAll, isThenable, mapMaybe, observed, type MaybePromise } from '@jesscss/awaitable-pipe';
import type { Context } from '../context.js';
import { ERR } from '../error/diagnostics.js';
import { JessError } from '../error/jess-error.js';
import { callSiteLocation } from './call-site-location.js';
import { isValueSlotArray } from './css-grammar-helpers.js';
import { knownUnit } from './css-math.js';
import { writeCall } from './evaluator.js';
import { defaultText, withWarningsMuted, type ExposedDeclarations } from './exposed-declare.js';
import { derivedName, exactValue, pageOf, takenOf, type ExportRecipe, type Notes } from './exposed-page.js';
import type { Deciding } from './exposed-test.js';
import { noteForm, recordUnits } from './exposed-units.js';
import type { Fn, ParamSpec } from './functions/types.js';
import type { GuardNode } from './guard-node.js';
import { evalGuard, type TypedResolver } from './guard.js';
import type { ValueCheckLane } from './invalid-value-syntax.js';
import { calcOperand, groupedNumber, isLessReference, isSlashList, numberOperand, operated, printed } from './math-operand.js';
import type { Block, Operation, ValueSlot } from './nodes.js';
import { coerceNumberWord } from './literal-tag.js';
import { emitValue, isDimension, isValueGroupArray, type Dimension, type EvalModes, type EvalValue, type FunctionCall, type Value, type ValueEvaluator, type ValueGroup } from './value-eval.js';
import { copyValueLayout } from './provenance.js';
import { isBrowserColor } from './value-dispatch.js';
import { makeCollection, makeDimension, makeKeyword, makeList, withFields } from './value-factory.js';
import { copyValue, keepAsWritten, mathOnDeferred, standingFor } from './value-operate.js';

/**
 * Ledger A4: what a value was made from, when an exposed variable is in it.
 *
 * Every value is evaluated once, as in a stylesheet that exposes nothing, and
 * each step that makes one from others goes through {@link combine}. When one of
 * those holds an exposed variable, the step is kept beside the value it made
 * ({@link Made}), so a value knows what it depends on however many variables,
 * functions and mixins are between. A value with nothing kept depends on
 * nothing exposed, and is written as it is.
 *
 * One writer ({@link written}) turns a value with a {@link Made} into CSS where
 * it is written into a property: a read is `var(--name, …)`; a step CSS can
 * express is that step run again over its written parts; any other is a generated
 * custom property, with how the page computes it (`exposed-page.ts`).
 */
export interface Made {
  readonly how: How;
  readonly parts: readonly EvalValue[];

  /** The step again over other parts. */
  readonly again: ((part: Rewrite) => MaybePromise<EvalValue>) | undefined;

  /** What an error about it points at, and what its generated property is named for. */
  readonly node: object;
  readonly called: string;

  /** Whether the step was still pending when it returned, as an async function's is. */
  readonly pending: boolean;

  /** Whether the value is the one part's own, as a group around a number is, though what is written may not be. */
  readonly same: boolean;

  /** What {@link css} wrote for it. */
  css: ValueGroup | undefined;

  /** What the page computes, where the writer needed a generated property. */
  page: { readonly name: string; readonly recipe: ExportRecipe; readonly notes: Notes } | undefined;
  recorded: boolean;
}

/**
 * How a step makes its value: a read of an exposed variable, a function's call,
 * a choice between values, an operator (`+`), one of the steps named here, or, for
 * `undefined`, one CSS writes as it is written (a list, a group, a call no
 * function computes).
 */
export type How = undefined | string | Fn | Read | Choice;

/** Text a page puts together: a string, a template with more than its one value, and a `url()`. No CSS value is made so. */
export const TEXT = 'text';
export const TEXT_URL = 'url';
const isText = (how: How): boolean => how === TEXT || how === TEXT_URL;
const isMath = (how: How): boolean => typeof how === 'string' && !isText(how);

interface Read {
  readonly name: string;
  readonly symbol: string;
}

/** An `if()`: what decides it. Its parts are its conditions' operands, by `slots`, then its branches. */
export interface Choice extends Deciding {
  readonly guards: ReadonlyArray<GuardNode | null>;
  readonly slots: readonly ValueSlot[];

  /** The branch the compile takes. */
  readonly taken: number;
}

export const isFn = (how: How): how is Fn => typeof how === 'function' || (typeof how === 'object' && 'params' in how);
export const isRead = (how: How): how is Read => typeof how === 'object' && 'symbol' in how;
export const isChoice = (how: How): how is Choice => typeof how === 'object' && 'guards' in how;

/** Another value for a part: a value for a value, bytes for bytes. */
type Rewrite = (part: ValueGroup) => ValueGroup;

/** One render's exposed variables. */
export interface ExposedState<F> extends ExposedDeclarations<F> {
  /** By value, how it was made, for each that depends on an exposed variable. */
  readonly made: Map<object, Made>;

  /** By list, the list as a page reads it ({@link asGiven}). */
  readonly given: Map<object, ValueGroup>;

  /** The operation each value of a unit CSS cannot express came from (serialize.ts `rememberUnitOwner`), kept here for {@link keep}'s copy. */
  readonly unitOwners: Map<object, Operation>;

  /** The `var()`s and forms {@link css} wrote, which math reads as what the compile knows. */
  readonly forms: Set<object>;

  /** The at-rule being written whose descriptors take no `var()` ({@link inAtRuleBody}). */
  descriptorsOf: string | undefined;
}

/** What this module needs of the evaluator's lane (serialize.ts `Lane`). */
export interface ExposedLane<F> {
  readonly ev?: Pick<ValueEvaluator, 'operate' | 'sassOperands' | 'sassCalculations'> | null;

  /** What the value is checked as; undefined where it is not a property's value or a mixin argument. */
  checks: ValueCheckLane['checks'];
  readonly modes: EvalModes;
  readonly s: { readonly context: Context | undefined; readonly exports: ExposedState<F>; readonly importantMarks: number };

  /** How many `(reference)` imports the render walk is inside, where the lane walks one. */
  readonly referenceImportDepth?: number;
}

export const OUTSIDE_VALUE = 'outside a CSS value (a selector, an at-rule prelude, a mixin guard or other condition that picks rules)';

/** Where a variable is read for what is in it, whose rules or items a page cannot add or take away. */
export const PARTS = 'for its parts (a map by key, a list item by item or with `...`, a ruleset by its rules), and `set()` could change which are there';

/** The items of a list or a map, which hold their own {@link Made}. */
const itemsOf = (v: ValueGroup): readonly ValueGroup[] =>
  isValueGroupArray(v) ? v : v.type === 'List' ? v.value : v.type === 'Collection' ? v.entries.flatMap(({ key, value }) => [key, value]) : [];

/** Whether an exposed variable is in `v`. */
export const depends = (x: ExposedState<unknown>, v: EvalValue): boolean =>
  x.runtime !== undefined && typeof v !== 'string' && (x.made.has(v) || (isValueGroupArray(v)
    ? anyDepends(x, v)
    : v.type === 'List' ? depends(x, v.value) : v.type === 'Collection' && anyDepends(x, itemsOf(v))));

/** {@link depends} of any, asked of every value a stylesheet that exposes one makes, so it allocates nothing. */
function anyDepends(x: ExposedState<unknown>, values: readonly EvalValue[]): boolean {
  for (const value of values) {
    if (depends(x, value)) {
      return true;
    }
  }
  return false;
}

/** What `v` was made from: its own step, or its items when it is a list. */
export const madeFrom = (x: ExposedState<unknown>, v: EvalValue): readonly EvalValue[] =>
  typeof v === 'string' ? [] : x.made.get(v)?.parts ?? itemsOf(v);

/**
 * The one way a value is made from others: `make` over `parts` once they settle,
 * for `node`. With nothing exposed it is that and one check. When a part depends on an
 * exposed variable, how the value was made is kept beside it.
 */
export function combine<F, P extends EvalValue, V extends EvalValue>(e: ExposedLane<F>, node: object, parts: Array<MaybePromise<P>>, make: (parts: P[]) => MaybePromise<V>, how?: Exclude<How, Read | Choice>): MaybePromise<V | ValueGroup> {
  const x = e.s.exports;
  if (x.runtime === undefined) {
    return combineAll(parts, make);
  }
  return combineAll(parts, (known): MaybePromise<V | ValueGroup> => {
    const made = make(known);
    if (!anyDepends(x, known)) {
      return made;
    }

    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- a rewrite gives a value for a value
    const again = (rewrite: Rewrite): MaybePromise<V> => make(known.map(part => typeof part === 'string' ? part : rewrite(part) as P));
    return mapMaybe(made, (value) => {
      const same = Object.is(known[0], value);
      return (isText(how) && same) || isMember(x, known, value) ? value : keep(x, value, { how, parts: known, again, node, called: calledOf(node, how), pending: isThenable(made), same });
    });
  });
}

/** {@link combine} of one part: the same value spelled another way, a group around it say. */
export const respell = <F, P extends EvalValue, V extends EvalValue>(e: ExposedLane<F>, node: object, part: MaybePromise<P>, make: (part: P) => MaybePromise<V>, how?: Exclude<How, Read | Choice>): MaybePromise<V | ValueGroup> =>
  e.s.exports.runtime === undefined ? mapMaybe(part, make) : combine(e, node, [part], ([known]) => make(known!), how);

/**
 * `value` in the parens around a Less reference ({@link groupedNumber}), or
 * `write` of it where they hold no number. A slash list built from an exposed
 * variable is divided as a step a page runs too. One the page is given whole,
 * and math kept as written over one, keep their group, in the compile as in the
 * page ({@link groupNumber}).
 */
export function inGroup<F, V extends EvalValue, T extends EvalValue>(e: ExposedLane<F>, group: Block, value: MaybePromise<V>, write: (value: V) => MaybePromise<T>): MaybePromise<T | ValueGroup> {
  const x = e.s.exports;
  if (x.runtime === undefined) {
    return mapMaybe(value, write);
  }
  return mapMaybe(value, (v): MaybePromise<T | ValueGroup> => {
    const list = typeof v === 'string' ? v : lone(v);

    /* Parens around the parens that divided: `((@half))`. */
    if (typeof list !== 'string' && !isValueGroupArray(list) && list.type === 'Dimension' && group.delimiter === 'paren' && !isValueSlotArray(group.value) && group.value.type === 'Block' && x.made.get(list)?.how === '/') {
      return list;
    }
    const quotient = typeof list === 'string' || !isLessReference(group) ? undefined : pageQuotient(e, group, list);
    return quotient ?? respell(e, group, v, write);
  });
}

/**
 * The quotient of a slash list built from an exposed variable, as a step a page
 * runs too: `@n / 2` where a number is wanted, a side that is a slash list itself
 * divided first. `undefined` for any other value, for a list a page is given
 * whole, here or as a side, and for one with no quotient.
 */
export function pageQuotient<F>(e: ExposedLane<F>, node: object, list: ValueGroup): MaybePromise<ValueGroup> | undefined {
  const { ev, s: { exports: x } } = e;
  if (!ev || !isSlashList(list) || !depends(x, list) || x.made.has(list) || isSlashList(numberOperand<ValueGroup>(list, ev, e.modes))) {
    return undefined;
  }
  const sides = list.value.map((item): MaybePromise<ValueGroup> => {
    const side = lone(item);
    return pageQuotient(e, node, side) ?? (depends(x, side) ? side : numberOperand<ValueGroup>(side, ev, e.modes));
  });
  if (sides.some(side => !isThenable(side) && isSlashList(side))) {
    return undefined;
  }
  return sides.slice(1).reduce<MaybePromise<ValueGroup>>((left, right) => combine<F, ValueGroup, ValueGroup>(e, node, [left, right], ([a, b]) => {
    const dividend = lone(a!), divisor = lone(b!);
    return isValueGroupArray(dividend) || isValueGroupArray(divisor) ? makeList([dividend, divisor], '/') : operated('/', dividend, divisor, e.modes, false);
  }, '/'), sides[0]!);
}

/** {@link groupedNumber}, but not of a value a page is given, which {@link inGroup} leaves as it is. */
export const groupNumber = (group: Block, value: EvalValue, e: ExposedLane<unknown> & { readonly calcDepth: number }): Dimension | null =>
  typeof value !== 'string' && !isValueGroupArray(value) && value.type !== 'Dimension' && depends(e.s.exports, value) ? null : groupedNumber(group, value, e.ev ?? null, e);

/** What a step's generated property is named for: a call's function, text, or math. */
const calledOf = (node: object, how: How): string =>
  typeof how === 'string' ? isText(how) ? how : 'math' : 'name' in node && typeof node.name === 'string' ? node.name : '';

/** Whether a function only handed back a value of a map, which holds its own {@link Made}, by a key that depends on nothing exposed. */
const isMember = (x: ExposedState<unknown>, parts: readonly EvalValue[], value: EvalValue): boolean =>
  parts.every(part => !depends(x, part) || (typeof part !== 'string' && !isValueGroupArray(part) && part.type === 'Collection'
    && !x.made.has(part) && part.entries.some(entry => entry.value === value) && !part.entries.some(entry => depends(x, entry.key))));

/** `value`, its own object, with how it was made: one value can be read in several places, and a constant is every value of its kind. */
function keep(x: ExposedState<unknown>, value: EvalValue, made: Omit<Made, 'css' | 'page' | 'recorded'>): ValueGroup {
  const own = typeof value === 'string' ? grouped(value) : copyValue(value);
  x.made.set(own, { ...made, css: undefined, page: undefined, recorded: false });
  const owner = x.unitOwners.get(typeof value === 'string' ? own : value);
  if (owner !== undefined) {
    x.unitOwners.set(own, owner);
  }
  return own;
}

/** An exposed variable's value as a page reads one it is given: text from JSON or a script that is a number is that number, in a list too, which is read once. */
function asGiven(x: ExposedState<unknown>, v: ValueGroup): ValueGroup {
  if (x.made.has(v)) {
    return v;
  }
  if (!isValueGroupArray(v) && v.type !== 'List') {
    return coerceNumberWord(v);
  }
  let given = x.given.get(v);
  if (given === undefined) {
    const items = itemsOf(v);
    const read = items.map(item => asGiven(x, item));
    given = read.every((item, index) => item === items[index]) ? v : copyValueLayout(v, isValueGroupArray(v) ? read : makeList(read, v.sep));
    x.given.set(v, given);
  }
  return given;
}

/**
 * A variable's `value` as read by `node`: of exposed variable `name`, a value of
 * its own that is that read. Where a `var()` cannot stand, a value that depends
 * on one is an error, whichever variable, argument or loop it came through.
 */
export function read<F, V extends EvalValue>(e: ExposedLane<F>, name: string | undefined, sigil: string, node: object, value: MaybePromise<V>): MaybePromise<V | ValueGroup> {
  const { checks, s: { exports: x } } = e;
  return x.runtime === undefined
    ? value
    : mapMaybe(value, (given): V | ValueGroup => {
        const known = name === undefined || typeof given === 'string' ? given : asGiven(x, given);
        const own = name === undefined ? known : keep(x, known, { how: { name, symbol: `${sigil}${name}` }, parts: [known], again: undefined, node, called: name, pending: false, same: false });
        if (checks === undefined && depends(x, own)) {
          refuse(e, own, OUTSIDE_VALUE);
        }
        return own;
      });
}

/** The value a mixin argument's snapshot holds, where it depends on an exposed variable, which its bytes do not say. */
export function dependentRead(e: ExposedLane<unknown>, value: ValueGroup | undefined): ValueGroup | undefined {
  return value === undefined || !depends(e.s.exports, value) ? undefined : lone(e.checks === undefined ? unread(e, value) : value);
}

/** `value`, whose items are read one by one or which is not written as a value: an error when it is itself a read of an exposed variable, or made from one. */
export function structural<V extends ValueGroup>(e: ExposedLane<unknown>, value: V, where = PARTS): V {
  if (e.s.exports.made.has(value)) {
    refuse(e, value, where);
  }
  return value;
}

/** `value`, read where nothing can follow an exposed variable: an error when one is in it. */
export function unread<V extends ValueGroup>(e: ExposedLane<unknown>, value: V, where = OUTSIDE_VALUE): V {
  if (depends(e.s.exports, value)) {
    refuse(e, value, where);
  }
  return value;
}

/** Whether `v` is or lists what the writer wrote for an exposed variable. */
export const isForm = (x: ExposedState<unknown>, v: ValueGroup): boolean => x.forms.has(v) || itemsOf(v).some(item => isForm(x, item));

/** The first read of an exposed variable in `v`. */
function firstRead(x: ExposedState<unknown>, v: EvalValue): { readonly how: Read; readonly node: object } | undefined {
  const made = typeof v === 'string' ? undefined : x.made.get(v);
  if (made !== undefined && isRead(made.how)) {
    return { how: made.how, node: made.node };
  }
  for (const part of madeFrom(x, v)) {
    const found = firstRead(x, part);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** The one refusal: `v` cannot follow its exposed variable `where` it is, reported at the read. */
export function refuse(e: ExposedLane<unknown>, v: EvalValue, where: string): never {
  const at = firstRead(e.s.exports, v);
  return rejectRead(e, at?.node, at?.how.symbol ?? '', where);
}

/** A read, by `node`, of an exposed variable written `symbol`, which cannot be followed `where` it is. */
export function rejectRead(e: ExposedLane<unknown>, node: object = {}, symbol: string, where: string): never {
  throw ERR.exposeNotAValue({ node, ...callSiteLocation(node, e.s), meta: { symbol, name: symbol.slice(1), where } });
}

/** The exposed variables read in `v` with the value each was read as; `conditions`, in what decides an `if()` too. */
export function readsIn(x: ExposedState<unknown>, v: EvalValue, conditions: boolean): ReadonlyArray<{ readonly name: string; readonly value: ValueGroup }> {
  if (typeof v === 'string') {
    return [];
  }
  const made = x.made.get(v);
  const how = made?.how;
  const parts = made === undefined ? itemsOf(v) : isChoice(how) && !conditions ? made.parts.slice(how.slots.length) : made.parts;
  const inner = parts.flatMap(part => readsIn(x, part, conditions));
  const own = made?.parts[0];
  return isRead(how) && own !== undefined && typeof own !== 'string' ? [{ name: how.name, value: own }, ...inner] : inner;
}

/**
 * The one writer: `v` as CSS that follows the exposed variables in it, for a
 * property's value, with what the page needs for it recorded.
 */
export function written(e: ExposedLane<unknown>, value: EvalValue): EvalValue {
  const x = e.s.exports;
  if (typeof value === 'string' || !depends(x, value)) {
    return value;
  }

  /* A read is its variable's `var()`, whose own value prints the sides of math beside a `/`. */
  const v = isRead(x.made.get(value)?.how) ? value : printed(value);
  if (x.descriptorsOf !== undefined) {
    refuse(e, v, `in a descriptor of ${x.descriptorsOf}, where CSS allows no var() and a browser ignores one`);
  }
  const out = css(e, v);
  record(e, v);
  return out;
}

/** {@link written}, recording nothing: what it finds may be what a step around it cannot use. */
function css(e: ExposedLane<unknown>, v: ValueGroup): ValueGroup {
  const x = e.s.exports;
  if (!depends(x, v)) {
    return v;
  }
  const made = x.made.get(v);
  if (made === undefined) {
    return rebuilt(v, item => css(e, item));
  }
  if (made.css === undefined) {
    made.css = readCss(e, made) ?? formOf(e, v, made) ?? generated(e, v, made);
    x.forms.add(made.css);
  }
  return made.css;
}

/** A list or a map again, of `item` for each of its items. */
export const rebuilt = (v: ValueGroup, item: Rewrite): ValueGroup =>
  isValueGroupArray(v)
    ? copyValueLayout(v, v.map(item))
    : v.type === 'List'
      ? copyValueLayout(v, makeList(v.value.map(item), v.sep))
      : v.type === 'Collection' ? makeCollection(v.entries.map(entry => ({ ...entry, key: item(entry.key), value: item(entry.value) }))) : v;

/** Bytes as a value written as they are. */
const grouped = (v: EvalValue): ValueGroup => typeof v === 'string' ? keepAsWritten(makeKeyword(v)) : v;

export const lone = (v: ValueGroup): ValueGroup => isValueGroupArray(v) && v.length === 1 ? v[0]! : v;

/** `var(--name, held)`, of the type of the value it stands for, so what reads it knows a colour from a length. */
function variable(e: ExposedLane<unknown>, name: string, held: ValueGroup, known: ValueGroup): Value {
  const call = writeCall('var', makeList([makeKeyword(name), held], ','), e.modes);
  const value = lone(known);
  return !isValueGroupArray(value) && value.type === 'Keyword' && isBrowserColor(value.value) ? withFields(call, { result: 'color' }) : standingFor(call, value);
}

/**
 * A read, over what its own value is written as. The browser holds a `%`
 * variable's ratio (`@a: 50%` is `--a: 0.5`) and every read multiplies it back,
 * so a form that reads it as a number or a length never divides a percentage the
 * property resolves first (docs/architecture/core/spec/R8-browser-runtime.md, *Percentages*).
 */
const ONE = makeDimension(1);

function readCss(e: ExposedLane<unknown>, { how, parts: [own] }: Made): ValueGroup | undefined {
  const runtime = e.s.exports.runtime;
  if (!isRead(how) || own === undefined || typeof own === 'string' || runtime === undefined) {
    return undefined;
  }
  const { name } = how;
  const held = css(e, own);
  const ratio = noteForm(runtime, name, lone(own), lone(held));
  return ratio === undefined ? variable(e, `--${name}`, held, own) : mathOnDeferred('*', variable(e, `--${name}`, ratio, ONE), makeDimension(100, '%'));
}

/** A step CSS expresses: the step again over its written parts. Undefined where CSS has no such value. */
function formOf(e: ExposedLane<unknown>, known: ValueGroup, made: Made): ValueGroup | undefined {
  const { how, again } = made;
  if (isRead(how) || isChoice(how)) {
    const taken = takenOf(e, known, made);
    return taken === undefined ? undefined : css(e, grouped(taken));
  }
  if (again === undefined || isText(how) || (isFn(how) && !mayForm(e, how, known, made))) {
    return undefined;
  }
  if (isMath(how) && made.parts.some(part => typeof part === 'object' && isClamped(e, part))) {
    return undefined;
  }
  try {
    if (isFn(how) && !made.parts.every(part => typeof part === 'string' || readable(e, part, css(e, part)))) {
      return undefined;
    }
    const out = withWarningsMuted(e.s.context, () => again(part => css(e, part)));
    if (isThenable(out)) {
      void observed(out);
      return undefined;
    }

    /* A group around one value is that value, as it is around the known one; around math it is what holds the math together. */
    const [only] = made.parts;
    const inner = made.same && how === undefined && typeof only === 'object' ? css(e, only) : undefined;
    if (inner !== undefined && isVariable(inner)) {
      return inner;
    }
    return isFn(how) ? isUnwritten(out) ? undefined : ownForm(grouped(out)) : grouped(out);
  } catch (error) {
    /* The page computes what the compile does, so a step CSS has no value for is its step ({@link generated}). */
    if (how !== undefined && isNoForm(error)) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Whether colour math of `v` is written as a custom property, which holds each
 * channel between 0 and 255, where the compile's next step reads it as computed
 * (`#333 - #444` is -17): the page computes the two as one. `held`: an exposed
 * variable's own value, or a branch, which are one however they are written.
 */
function isClamped(e: ExposedLane<unknown>, v: ValueGroup, held = false): boolean {
  const value = lone(v);
  const made = isValueGroupArray(value) || value.type !== 'Color' ? undefined : e.s.exports.made.get(value);
  if (made === undefined) {
    return false;
  }
  css(e, value);
  const { how, parts, page } = made;
  return isMath(how)
    ? held || page !== undefined
    : (isRead(how) || isChoice(how) || made.same) && parts.some((part, i) => typeof part === 'object' && !(isChoice(how) && i < how.slots.length) && isClamped(e, part, held || !made.same));
}

/**
 * Whether a step failed because CSS has no value for it: a form that says so, or
 * maths on what CSS has no maths for. By name: `@jesscss/core/value` holds its own
 * copy of the class.
 */
const isNoForm = (error: unknown): boolean =>
  (error instanceof Error && error.name === 'NoCssForm') || (error instanceof JessError && error.code === 'eval/invalid-operand');

/** A function's form, whose calls it wrote, so math on it knows its unit ({@link knownUnit}). */
const ownForm = (v: ValueGroup): ValueGroup =>
  isValueGroupArray(v) || v.type !== 'FunctionCall' || v.computed ? v : withFields(v, { computed: true });

const isVariable = (v: ValueGroup): v is FunctionCall => {
  const call = lone(v);
  return !isValueGroupArray(call) && call.type === 'FunctionCall' && call.name === 'var';
};

/** The parameter a slot fills: past the last, a variadic's or a rest's last. */
const slotParam = (fn: Fn, slot: number): ParamSpec | undefined => fn.params[Math.min(slot, fn.params.length - 1)];

/** What fills a slot at compile time: the number a `calc()` computes to. */
function slotValue(e: ExposedLane<unknown>, v: EvalValue): ValueGroup {
  const value = typeof v === 'string' ? makeKeyword(v) : lone(v);
  return e.ev != null && !isValueGroupArray(value) && value.type === 'FunctionCall' ? calcOperand(value, e.ev) : value;
}

const isCall = (v: EvalValue): boolean => {
  const value = typeof v === 'string' ? v : lone(v);
  return typeof value !== 'string' && !isValueGroupArray(value) && value.type === 'FunctionCall';
};

/**
 * Whether a function's result may have a CSS form: each argument that depends on
 * an exposed variable is one its parameter's form takes, or a call only the
 * browser computes, for which the function wrote a form already.
 */
function mayForm(e: ExposedLane<unknown>, fn: Fn, known: ValueGroup, { parts }: Made): boolean {
  const value = lone(known);
  if (isValueGroupArray(value) || !(value.type === 'Color' || value.type === 'Dimension' || (value.type === 'FunctionCall' && (value.computed || value.result !== null || parts.some(isCall))))) {
    return false;
  }
  const slots = parts.map(part => slotValue(e, part));
  return parts.every((part, index) => !depends(e.s.exports, part) || isCall(slots[index]!) || slotParam(fn, index)?.fits?.(slots[index]!, slots) === true);
}

/**
 * Whether a form can read an argument as one quantity: it is written for the
 * argument's compile-time unit, so math has to say its unit ({@link knownUnit}),
 * and a value the page computes has to keep it ({@link keepsUnit}).
 */
function readable(e: ExposedLane<unknown>, part: ValueGroup, form: ValueGroup): boolean {
  const value = slotValue(e, part);
  if (part === form || !isDimension(value)) {
    return true;
  }
  const call = lone(form);
  return e.s.exports.made.get(lone(part))?.page !== undefined
    ? keepsUnit(e.s.exports, part, value.unit)
    : isValueGroupArray(call) || isVariable(call) || (!mixedSum(call) && (value.unit === '' || knownUnit(call) !== undefined));
}

/** Whether `v` is a number of `unit` whatever the page is given: each branch of a choice is, and a variable a form reads takes no other ({@link recordUnits}). */
function keepsUnit(x: ExposedState<unknown>, v: EvalValue, unit: string): boolean {
  if (typeof v === 'string') {
    return false;
  }
  const value = lone(v);
  const made = x.made.get(value);
  return made === undefined || isRead(made.how)
    ? isDimension(value) && value.unit === unit
    : (made.same || isChoice(made.how)) && made.parts.slice(isChoice(made.how) ? made.how.slots.length : 0).every(part => keepsUnit(x, part, unit));
}

/**
 * Whether `v` adds terms of two known units (`(@a + 1px)` of `@a: 50%`), which the
 * known value does not compute either: no form reads it as one quantity.
 */
function mixedSum(v: EvalValue): boolean {
  if (typeof v === 'string' || isValueGroupArray(v)) {
    return false;
  }
  if (v.type === 'FunctionCall') {
    return v.name === 'calc' && mixedSum(v.args);
  }
  return v.type === 'Arithmetic' && (mixedSum(v.left) || mixedSum(v.right)
    || ((v.op === '+' || v.op === '-') && knownUnit(v.left) !== undefined && knownUnit(v.right) !== undefined && knownUnit(v) === undefined));
}

/** A built-in's own call written out because it failed, which is no CSS, unlike a call its callable declined. */
const isUnwritten = (result: EvalValue): boolean =>
  typeof result !== 'string' && !isValueGroupArray(result) && result.type === 'FunctionCall' && !result.computed && result.result === null;

/** A step the page computes: `var(--generated, <its value>)`; a choice's is what the branch taken writes, which the page follows without it. */
function generated(e: ExposedLane<unknown>, known: ValueGroup, made: Made): ValueGroup {
  const { recipe, notes } = pageOf(e, known, true);
  const name = derivedName(e, known, recipe, made.called);
  made.page = { name, recipe, notes };
  const { how, parts } = made;
  return variable(e, name, isChoice(how) ? css(e, grouped(parts[how.slots.length + how.taken]!)) : known, known);
}

/** Records what the page needs for what {@link css} wrote of `v`: its generated properties, and the units its forms read. */
function record(e: ExposedLane<unknown>, v: EvalValue): void {
  const x = e.s.exports;
  const runtime = x.runtime;
  if (typeof v === 'string' || runtime === undefined || !depends(x, v)) {
    return;
  }
  const made = x.made.get(v);
  if (made?.recorded === true) {
    return;
  }
  const { how, page } = made ?? {};
  if (made !== undefined) {
    made.recorded = true;
  }
  if (isRead(how) && e.checks === `--${how.name}`) {
    refuse(e, v, `in \`--${how.name}\` itself, which it already publishes: a custom property that reads itself has no value`);
  }
  if (page !== undefined) {
    recordPage(e, v, page);
    page.notes.css.forEach(part => record(e, part));
    return;
  }
  const taken = made === undefined ? undefined : takenOf(e, v, made);
  const parts = taken === undefined ? madeFrom(x, v) : [taken];
  parts.forEach(part => record(e, part));
  if (made?.css !== undefined && (isFn(how) || isMath(how))) {
    const [left, right] = isFn(how) ? [] : parts.map(part => typeof part === 'string' ? undefined : knownUnit(lone(css(e, part))));
    const mixes = left !== right && left !== undefined && right !== undefined && (how === '+' || how === '-' || how === '%');
    if (isFn(how) || mixes) {
      recordUnits(e, parts.flatMap(part => readsWritten(x, part)), made);
    }
  }
}

/** The exposed variables whose `var()` is in what `v` is written as. */
function readsWritten(x: ExposedState<unknown>, v: EvalValue): ReturnType<typeof readsIn> {
  const made = typeof v === 'string' ? undefined : x.made.get(v);
  if (made?.page !== undefined) {
    return [];
  }
  const own = isRead(made?.how) ? made.parts[0] : undefined;
  const inner = madeFrom(x, v).flatMap(part => readsWritten(x, part));
  return own !== undefined && typeof own !== 'string' && isRead(made?.how) ? [{ name: made.how.name, value: own }, ...inner] : inner;
}

/** What the page runs for `v`, and for each exposed variable it reads that is built from others. */
export function recordPage(e: ExposedLane<unknown>, v: EvalValue, { name, recipe, notes }: NonNullable<Made['page']>): void {
  const x = e.s.exports;
  const runtime = x.runtime!;
  runtime.derived.set(name, recipe);
  recordNotes(e, notes);
  for (const read of readsIn(x, v, true)) {
    recordValue(e, read.name, read.value);
  }
}

function recordNotes(e: ExposedLane<unknown>, notes: Notes): void {
  const runtime = e.s.exports.runtime!;
  notes.colors.forEach(color => runtime.colors.add(color));
  runtime.ownNames ||= notes.ownNames;
  runtime.indirect ||= notes.indirect;
  runtime.literalNames ||= notes.literalNames;
}

/** What the custom property of `name` holds, whose last value is `value`. */
export const recordForm = (e: ExposedLane<unknown>, name: string, value: ValueGroup): void =>
  void noteForm(e.s.exports.runtime!, name, lone(value), lone(css(e, value)));

/** An exposed variable's own value, for a page that reads it: its CSS, or how it is computed from other exposed variables. */
export function recordValue(e: ExposedLane<unknown>, name: string, value: ValueGroup, last = false): void {
  const x = e.s.exports;
  const runtime = x.runtime!;
  if (!last && (runtime.defaults.has(name) || runtime.own.has(name))) {
    return;
  }
  runtime.defaults.delete(name);
  runtime.own.delete(name);
  if (depends(x, value)) {
    const { recipe, notes } = pageOf(e, value, false);
    runtime.own.set(name, recipe);
    recordNotes(e, notes);
    return;
  }
  const exact = exactValue(value);
  if (exact === undefined) {
    runtime.defaults.set(name, defaultText(value));
  } else {
    runtime.own.set(name, exact);
  }
}

/** An `if()`, or a condition that is a value itself, as {@link choose} reads one. */
export interface Choosing<V, T extends EvalValue> extends Deciding {
  readonly node: object;

  /** Its name in the generated property's. */
  readonly called: string;
  readonly branches: ReadonlyArray<{ readonly guard: GuardNode | null; readonly value: V }>;

  /** The taken branch, or none for a missing `else`; `typed` where the page may need any of them. */
  readonly value: (taken: V | undefined, typed: boolean) => MaybePromise<T>;
}

/**
 * The value an `if()` picks. When nothing that decides it depends on an exposed
 * variable that is the taken branch, and nothing else is evaluated. Otherwise
 * every branch is evaluated, as the page may need any of them, and the value is
 * made from them and the conditions' operands.
 */
export function choose<F, V, T extends EvalValue>(e: ExposedLane<F>, choosing: Choosing<V, T>): MaybePromise<T | ValueGroup> {
  const { branches, deps, located, node, called, value } = choosing;
  const x = e.s.exports;
  const { checks } = e;
  const read = new Map<ValueSlot, MaybePromise<ValueGroup>>();
  const resolveTyped: TypedResolver = (slot, group) => {
    let operand = read.get(slot);
    if (operand === undefined) {
      operand = deps.resolveTyped(slot, group);
      read.set(slot, operand);
    }
    return operand;
  };
  const pick = (index: number): MaybePromise<number> => {
    const guard = branches[index]?.guard ?? null;
    return guard === null ? index : mapMaybe(located(() => evalGuard(guard, { ...deps, resolveTyped })), holds => holds ? index : pick(index + 1));
  };
  return mapMaybe(pick(0), (taken): MaybePromise<T | ValueGroup> => mapMaybe(combineAll([...read.values()], known => known.some(operand => depends(x, operand))), (dependent): MaybePromise<T | ValueGroup> => {
    if (!dependent) {
      return value(branches[taken]?.value, false);
    }

    /* With no `else`, the last branch is no value. */
    const all: ReadonlyArray<{ readonly guard: GuardNode | null; readonly value: V | undefined }> = branches.at(-1)!.guard === null ? branches : [...branches, { guard: null, value: undefined }];
    all.forEach(({ guard }) => guard !== null && eachOperand(guard, false, resolveTyped));
    let important = 0;
    const current = e.checks;
    e.checks = checks;
    const arms = all.map((branch) => {
      const before = e.s.importantMarks;
      const arm = value(branch.value, true);
      important += e.s.importantMarks === before ? 0 : 1;
      return arm;
    });
    e.checks = current;
    const slots = [...read.keys()];
    return combineAll<EvalValue, ValueGroup>([...read.values(), ...arms], (parts) => {
      const known = parts[slots.length + taken]!;
      const chosen = keep(x, typeof known !== 'string' && !isValueGroupArray(known) && known.type === 'Null' ? '' : known, {
        how: { deps, located, guards: all.map(({ guard }) => guard), slots, taken },
        parts,
        again: undefined,
        node,
        called,
        pending: false,
        same: false
      });
      if (important !== 0 && important !== all.length) {
        refuse(e, chosen, 'to pick between a value that is `!important` and one that is not, which a custom property cannot hold');
      }
      return chosen;
    });
  }));
}

/** Reads each operand of `guard`, with the paren group {@link evalGuard} reads it in. */
function eachOperand(guard: GuardNode, outer: boolean, visit: TypedResolver): void {
  const group = outer || guard.parens > 0;
  switch (guard.g) {
    case 'cmp':
    case 'match':
      void visit(guard.left, group || undefined);
      void visit(guard.right, group || undefined);
      break;
    case 'and':
    case 'or':
      eachOperand(guard.left, group, visit);
      eachOperand(guard.right, group, visit);
      break;
    case 'not':
      eachOperand(guard.inner, group, visit);
      break;
    case 'truth':
      void visit(guard.value, group || undefined);
      break;
    case 'call':
      guard.args.forEach(slot => void visit(slot, false));
      break;
    default:
      break;
  }
}

/**
 * At-rules whose descriptors take no `var()`: a substitution function is valid
 * only in a property's value (css-values-5, "Resolving in Properties"), and an
 * `initial-value` with one is not computationally independent
 * (css-properties-values-api-1 §4.1). `@font-palette-values` takes one
 * (css-fonts-4), as `@page` margins and `@keyframes` declarations, being
 * properties, do.
 */
const NO_VAR_AT_RULES: ReadonlySet<string> = new Set(['@font-face', '@property', '@counter-style', '@font-feature-values', '@view-transition', '@color-profile']);

/** Write the body of at-rule `name`, in which {@link written} takes no exposed variable where its descriptors take no `var()`. */
export function inAtRuleBody<F, T>(x: ExposedState<F>, name: string, write: () => T): T {
  if (x.runtime === undefined || !NO_VAR_AT_RULES.has(name.toLowerCase())) {
    return write();
  }
  const outer = x.descriptorsOf;
  x.descriptorsOf = name.toLowerCase();
  try {
    return write();
  } finally {
    x.descriptorsOf = outer;
  }
}

/** What a value that is only read is checked as, so what is written of it follows an exposed variable. */
export const UNCHECKED = '--';

/** Where a legacy plugin's function reads a value: the page cannot run it. */
export const UNRUNNABLE = 'as the input of a `@plugin` function, which a page cannot run';

/** What a custom property's value is checked as: its name, where a stylesheet exposes a variable ({@link record}); what it holds is any text (P47). */
export const customChecks = (x: ExposedState<unknown>, name: string | object = {}): `--${string}` | undefined =>
  x.runtime === undefined ? undefined : typeof name === 'string' ? `--${name.slice(2)}` : '--';

/**
 * Whether math a call written out keeps as written is the compile's own
 * (`translate(@a * 2, 0)`), so it is a `calc()` there as it is at the top level,
 * `translate(calc(var(--a, 2px) * 2), 0)`, when the other operand is a number, a
 * colour or a function, which math computes. Math on an authored `var()`, or beside a
 * keyword or a string (`foo(@a + bar)`), stays as written.
 */
export function computesOver(e: ExposedLane<unknown>, left: ValueGroup, right: ValueGroup): boolean {
  const { runtime, forms } = e.s.exports;
  const operand = (v: ValueGroup): boolean => !isValueGroupArray(v) && (v.type === 'Dimension' || v.type === 'Color' || v.type === 'FunctionCall');
  return runtime !== undefined && ((forms.has(left) && operand(right)) || (forms.has(right) && operand(left)));
}

/** The CSS of a value in a page's text: what {@link written} writes, uncompressed. */
export const emitWrittenPart = (e: ExposedLane<unknown>, v: EvalValue): string => typeof v === 'string' ? v : emitValue(css(e, v));
