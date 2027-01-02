import { isThenable, observed } from '@jesscss/awaitable-pipe';
import { isAbsolute } from 'node:path';
import { hashKey, portablePath } from '../hash-key.js';
import { HEX } from './color.js';
import { isColorCall } from './color-call.js';
import { namedColor } from './color-names.js';
import { parseHex } from './literal-tag.js';
import { depends, emitWrittenPart, isChoice, isFn, isRead, lone, madeFrom, readsIn, rebuilt, refuse, TEXT_URL, type Choice, type ExposedLane, type ExposedState, type Made } from './exposed.js';
import { sheetKey } from './exposed-declare.js';
import { exportTest, type ExportTest, type Operand, type TestArg } from './exposed-test.js';
import type { BodyOrigin, Fn, FnOrigin, ParamSpec } from './functions/types.js';
import { isSlashList, numberOperand } from './math-operand.js';
import type { ValueSlot } from './nodes.js';
import { minus, minusColor, modulo, moduloColor, over, overColor, plus, plusColor, times, timesColor } from './page-math.js';
import { takesAny, takesColor, takesOnlyColor } from './value-dispatch.js';
import { emitValue, isValueGroupArray, type Any, type Color, type EvalValue, type FunctionCall, type UrlValue, type Value, type ValueGroup } from './value-eval.js';
import { makeQuoted, withFields } from './value-factory.js';

/**
 * How a page computes a value: an exposed variable's, or a call of `fn` over its
 * arguments. `body` is set when each argument's kind is proven at build time,
 * one colour for each parameter that takes only a colour, so a page whose reader
 * reads each export as a colour may call the body directly (DESIGN-DECISIONS-NOTES.md, "Direct body calls").
 * It is `any` when each parameter takes any value, so any page may.
 */
export type ExportRecipe = ExportLeaf | { readonly fn: FnOrigin; readonly args: readonly ExportArg[]; readonly body?: ExportBody } | ExportIf | ExportText;

interface ExportLeaf {
  readonly export: string;
}

type ExportBody = BodyOrigin & { readonly any?: true };

/** A CSS function or a `url()` a list of a recipe holds: the value itself, which no page reads back from its text. */
interface ExportWritten {
  readonly written: FunctionCall | UrlValue;
}

/** An argument of a recipe: another recipe, or the CSS text or colour name the stylesheet writes. */
export type ExportArg = ExportRecipe | ExportColor | ExportWritten | string;

/** Text built from exports, its parts in order, in `quote` when it is a string, or, `escaped`, one written without it (`~"…"`): a recipe's own text, or, for `unquote`, the content of what may be a string. */
export interface ExportText {
  readonly join: readonly TextPart[];
  readonly quote?: string;
  readonly escaped?: string;
}

export type TextPart = string | ExportRecipe | { readonly unquote: ExportRecipe };

/**
 * An `if()` whose condition reads an export: its branches in order, the last one
 * with no test. A branch is a value where a function takes the result; one
 * written to a property is its CSS text, which the runtime writes as it is.
 */
export interface ExportIf {
  readonly if: ReadonlyArray<readonly [ExportTest | null, ExportArg]>;
}

/**
 * A colour name a recipe's own argument writes for a parameter checked as a
 * colour (`gray` in `lightness(multiply(@brand, gray))`), read as that colour
 * at compile time, as the compile's binder reads it, so the runtime needs no
 * name table for it: the name as written, and its channels. Or a colour the
 * compile computed ({@link computedColor}).
 */
export interface ExportColor {
  readonly color: string;
  readonly rgb: readonly [number, number, number];
  readonly alpha: number;
  readonly format?: number;
  readonly hsl?: Color['hsl'];
}

/** What the exposed variables and the colours a recipe reads ask of the page that runs it. */
export interface Notes {
  /** What the page computes, for an error in a part of it that reads nothing. */
  readonly of: ValueGroup;

  /** Each exposed variable whose value holds a colour and reaches a parameter checked as one. */
  readonly colors: Set<string>;

  /** Whether one of those spells its own value as a colour name, so the page takes names for it (R8-13). */
  ownNames: boolean;

  /** Whether an exposed variable is passed where more than a colour is taken. */
  indirect: boolean;

  /** Whether an argument the stylesheet writes spells a colour name the page would read. */
  literalNames: boolean;

  /** The values whose CSS is in the recipe. */
  readonly css: Set<EvalValue>;
}

const newNotes = (of: ValueGroup): Notes => ({ of, colors: new Set(), ownNames: false, indirect: false, literalNames: false, css: new Set() });

const RUNTIME = '@jesscss/fns/runtime';
const IN_LARGER_ARGUMENT = 'inside a larger argument of a function Jess computes, which the runtime cannot follow';
const IN_LARGER_OPERAND = 'inside a CSS function an `if()` condition or branch computes with, which the runtime cannot follow';
const UNFOLLOWED = 'inside text the runtime cannot put together again';
const REWRITTEN = 'in an address `rootpath`, `rewriteUrls` or `urlArgs` changes, which the runtime cannot do';

/** What the page runs for `v`: as a value a function takes, or, for a property, with the CSS of the branches it picks between. */
export function pageOf(e: ExposedLane<unknown>, v: ValueGroup, css: boolean): { readonly recipe: ExportRecipe; readonly notes: Notes } {
  const notes = newNotes(v);
  const made = e.s.exports.made.get(v);
  const how = made?.how;
  return {
    recipe: css && made !== undefined && isChoice(how)
      ? { if: armsOf(e, made, how, notes).map(([test, arm]) => {
          notes.css.add(arm);
          return [test, emitWrittenPart(e, arm)] as const;
        }) }
      : recipeOf(e, v, IN_LARGER_ARGUMENT, notes),
    notes
  };
}

/** The branch a choice always takes, whatever the exposed variables are, or undefined. */
export function takenOf(e: ExposedLane<unknown>, v: ValueGroup, { how, parts }: Made): EvalValue | undefined {
  if (!isChoice(how)) {
    return undefined;
  }
  const arms = testsOf(e, parts, how, newNotes(v));
  return arms[0]?.[0] === null ? parts[how.slots.length + arms[0][1]] : undefined;
}

const armsOf = (e: ExposedLane<unknown>, { parts }: Made, how: Choice, notes: Notes): ReadonlyArray<readonly [ExportTest | null, EvalValue]> =>
  testsOf(e, parts, how, notes).map(([test, index]) => [test, parts[how.slots.length + index]!]);

/** What the page runs to decide each branch, up to the first that always holds, without those that never do. */
function testsOf(e: ExposedLane<unknown>, parts: readonly EvalValue[], how: Choice, notes: Notes): ReadonlyArray<readonly [ExportTest | null, number]> {
  const operands = new Map(how.slots.map((slot, index): [ValueSlot, Operand] => {
    const value = grouped(parts[index]!);
    const quotient = quotientOf(e, value, how, notes);
    return [slot, depends(e.s.exports, value)
      ? { value, quotient, reads: true, arg: () => recipeOf(e, value, IN_LARGER_OPERAND, notes) }
      : { value, quotient, reads: false, arg: () => compared(e, parts, value, notes) }];
  }));
  const kept: Array<readonly [ExportTest | null, number]> = [];
  for (const [index, guard] of how.guards.entries()) {
    const test = guard === null || exportTest(guard, operands, how);
    if (test !== false) {
      kept.push([test === true ? null : test, index]);
    }
    if (test === true) {
      break;
    }
  }
  return kept;
}

/** What a comparison with a number reads of a slash list the stylesheet writes: the page divides its items as the compile does. */
function quotientOf(e: ExposedLane<unknown>, v: ValueGroup, { deps }: Choice, notes: Notes): Operand | undefined {
  const list = lone(v);
  if (!isSlashList(list) || e.s.exports.made.has(list) || deps.ev === null) {
    return undefined;
  }
  const value = numberOperand<ValueGroup>(list, deps.ev, deps.modes);
  if (isSlashList(value)) {
    return undefined;
  }
  const fn = { module: RUNTIME, name: 'over' };
  return depends(e.s.exports, list)
    ? {
        value,
        reads: true,
        arg: () => {
          notes.indirect = true;
          const args = list.value.map(item => argOf(e, item, false, IN_LARGER_OPERAND, notes));
          return args.slice(1).reduce<ExportArg>((left, right) => ({ fn, args: [left, right], body: { ...fn, any: true, raw: true } }), args[0]!);
        }
      }
    : { value, reads: false, arg: () => emitValue(value) };
}

const grouped = (v: EvalValue): ValueGroup => typeof v === 'string' ? makeQuoted(v, '', true) : v;

/** What a condition compares an exposed variable with, which the page reads: it reads no function. */
function compared(e: ExposedLane<unknown>, parts: readonly EvalValue[], v: ValueGroup, notes: Notes): TestArg {
  if (!isValueGroupArray(v) && v.type === 'Any') {
    return { text: v.raw };
  }
  const arg = literal(e, v, false, IN_LARGER_OPERAND, notes);
  if (typeof arg === 'string' && !isColorCall(arg) && arg.replace(/"[^"]*"|'[^']*'/g, '').includes('(')) {
    refuse(e, parts.find(part => depends(e.s.exports, part)) ?? v, `in a comparison with \`${arg}\`, a function the runtime cannot read`);
  }
  return arg;
}

/** A value the stylesheet writes, as its text; as its channels, a colour name where a colour is taken (`color`); as it is, one its text does not say ({@link exactValue}). */
function literal(e: ExposedLane<unknown>, v: ValueGroup, color: boolean, where: string, notes: Notes): ExportArg {
  const value = lone(v);
  const exact = exactValue(value);
  if (exact !== undefined) {
    return exact;
  }
  if (!isLiteral(value)) {
    return listOf(e, value, where, notes);
  }
  const text = emitValue(value);
  const named = color ? namedColor(text) : undefined;
  if (named !== undefined) {
    return { color: text, rgb: named.rgb, alpha: named.alpha };
  }
  notes.literalNames ||= color && spellsColorName(value);
  return text;
}

/** A colour no author wrote so, whose text does not say all a function reads of it: its exact channels, its hue, and the format a result takes. */
const computedColor = (v: ValueGroup): ExportColor | undefined =>
  isValueGroupArray(v) || v.type !== 'Color' || (v.authored && (v.format === HEX ? isSpelled(v, v.raw) : isColorCall(v.raw)))
    ? undefined
    : { color: v.raw, rgb: v.rgb, alpha: v.alpha, format: v.format, hsl: v.hsl };

/** Whether a hex or a name says a colour's channels: a script's function may return one it was given with others. */
function isSpelled({ rgb, alpha }: Color, src: string): boolean {
  const spelled = src.startsWith('#') ? parseHex(src) : namedColor(src);
  return isColorCall(src) || (spelled !== undefined && spelled.alpha === alpha && spelled.rgb.every((channel, i) => channel === rgb[i]));
}

/** A value the page does not read back from its text: unquoted text, a computed colour. */
export function exactValue(v: ValueGroup): ExportRecipe | ExportColor | undefined {
  const value = lone(v);
  return !isValueGroupArray(value) && value.type === 'Any' ? { join: [value.raw], ...unquotedFrom(value) } : computedColor(value);
}

/** The quote unquoted text was written in (`~"…"`), which a script's function reads. */
function unquotedFrom({ escapedQuote }: Any): Pick<ExportText, 'escaped'> {
  return escapedQuote === '' ? {} : { escaped: escapedQuote };
}

/** An argument the page passes: what computes it, or what the stylesheet writes. */
const argOf = (e: ExposedLane<unknown>, v: EvalValue, color: boolean, where: string, notes: Notes): ExportArg =>
  typeof v === 'string' ? v : depends(e.s.exports, v) ? recipeOf(e, v, where, notes) : literal(e, v, color, where, notes);

/** How the page computes `v`, which depends on an exposed variable; `where` it is, for the error when the page cannot. */
function recipeOf(e: ExposedLane<unknown>, v: ValueGroup, where: string, notes: Notes): ExportRecipe {
  const x = e.s.exports;
  const value = lone(v);
  const made = x.made.get(value);
  if (made === undefined) {
    return listOf(e, value, where, notes);
  }
  const { how, parts } = made;
  if (isRead(how)) {
    return { export: how.name };
  }
  if (isChoice(how)) {
    return { if: armsOf(e, made, how, notes).map(([test, arm]) => [test, argOf(e, arm, true, IN_LARGER_OPERAND, notes)]) };
  }
  if (isFn(how)) {
    return callOf(e, value, made, how, notes);
  }
  if (made.same && how === undefined && typeof parts[0] === 'object') {
    return recipeOf(e, parts[0], where, notes);
  }
  return mathOf(e, value, made, where, notes) ?? textOf(e, value, made, notes) ?? refuse(e, v, where);
}

function callOf(e: ExposedLane<unknown>, v: ValueGroup, { parts, pending }: Made, fn: Fn, notes: Notes): ExportRecipe {
  const { origin, bodyExport: body } = fn;
  if (pending) {
    /* Of Less's own functions, only those that read a file wait. */
    refuse(e, v, origin?.script !== true ? 'as the name of a file to read, which a page cannot do' : 'as the input of an async function, which a page cannot wait for');
  }
  if (origin === undefined) {
    refuse(e, v, 'as the input of a function a page cannot run');
  }
  const rest = fn.params.find(param => param.rest === true);
  const args = parts.map((part, index): ExportArg => {
    const param = fn.params[index] ?? rest;

    /* A script's function reads a colour name as a colour, whatever its parameter. */
    const color = origin.script === true || takesColor(param);
    if (color) {
      markColors(e, part, notes);
    }
    const arg = argOf(e, part, color, IN_LARGER_ARGUMENT, notes);
    notes.indirect ||= !takesOnlyColor(param) && passesExport(arg);
    return arg;
  });
  if (origin.script === true) {
    notes.literalNames ||= parts.some(part => mayBeWord(e.s.exports, part));
    return { fn: origin, args };
  }
  return body !== undefined && args.length === fn.params.length && fn.params.every(takesAny)
    ? { fn: origin, args, body: { ...body, any: true } }
    : body !== undefined && provesColors(fn.params, args) ? { fn: origin, args, body } : { fn: origin, args };
}

/**
 * Whether `v`, which a script's function is given, may be a word in a page: as
 * the stylesheet gives it, or in what it is made from, any of a script's. The
 * page then reads one as the compile does, a colour's name as that colour.
 */
function mayBeWord(x: ExposedState<unknown>, v: EvalValue): boolean {
  const value = lone(grouped(v));
  const { how, parts = [] } = x.made.get(value) ?? {};
  return (isFn(how) && how.origin?.script === true) || holdsWord(value) || parts.some(part => mayBeWord(x, part));
}

const holdsWord = (v: ValueGroup): boolean =>
  isValueGroupArray(v) ? v.some(holdsWord) : v.type === 'List' ? holdsWord(v.value) : v.type === 'Keyword' || v.type === 'Bool' || v.type === 'Any';

/** Each exposed variable that reaches a colour parameter through `v` and whose value holds a colour is a colour one (R8-13; owner, 2026-11-13). */
function markColors(e: ExposedLane<unknown>, v: EvalValue, notes: Notes): void {
  for (const { name, value } of readsIn(e.s.exports, v, false)) {
    if (holdsColor(value)) {
      notes.colors.add(name);
      notes.ownNames ||= spellsColorName(value);
    }
  }
}

/** Whether a value is or lists a colour: a hex, a function's colour, or a name. */
const holdsColor = (v: ValueGroup): boolean =>
  isValueGroupArray(v)
    ? v.some(holdsColor)
    : v.type === 'List'
      ? holdsColor(v.value)
      : v.type === 'Color' || (v.type === 'Keyword' && namedColor(v.value) !== undefined);

/** Whether a value spells a colour name in any of its items: what the runtime would have to read back as a colour. */
const spellsColorName = (v: ValueGroup): boolean =>
  isValueGroupArray(v)
    ? v.some(spellsColorName)
    : v.type === 'List'
      ? spellsColorName(v.value)
      : v.type === 'Keyword'
        ? namedColor(v.value) !== undefined
        : v.type === 'Color' && namedColor(emitValue(v)) !== undefined;

/** Whether each argument is one colour for a parameter that takes only one: an export the runtime reads as a colour, or a colour the recipe writes. */
const provesColors = (params: readonly ParamSpec[], args: readonly ExportArg[]): boolean =>
  params.length === args.length
  && params.every(param => takesOnlyColor(param) && param.optional !== true && param.rest !== true && param.lazy !== true && param.default === undefined)
  && args.every(isColorArgument);

const isColorArgument = (arg: ExportArg): boolean =>
  typeof arg !== 'string' && ('export' in arg || 'color' in arg || ('if' in arg && arg.if.every(([, value]) => isColorArgument(value))));

/** Whether an argument is an export, or an `if()` that may pick one. */
const passesExport = (arg: ExportArg): boolean =>
  typeof arg !== 'string' && ('export' in arg || ('if' in arg && arg.if.some(([, value]) => passesExport(value))));

/** The runtime's function that makes a list of its items, by separator. */
const LISTS: ReadonlyMap<string, string> = new Map([[' ', 'spaced'], [',', 'commas'], ['/', 'slashes']]);

/** A list the page makes again of its items: one depends on an exposed variable, or is text no reader reads back. */
function listOf(e: ExposedLane<unknown>, v: ValueGroup, where: string, notes: Notes): ExportRecipe {
  const name = LISTS.get(isValueGroupArray(v) ? ' ' : v.type === 'List' ? v.sep : '');
  if (name === undefined) {
    refuse(e, depends(e.s.exports, v) ? v : notes.of, where);
  }
  const args = madeFrom(e.s.exports, v).map((item) => {
    /* What only counts items or picks one writes a function again as it is, its arguments unread. */
    if (typeof item !== 'string' && !isValueGroupArray(item) && !depends(e.s.exports, item)) {
      if (item.type === 'FunctionCall' || item.type === 'Url') {
        return { written: item.type === 'Url' ? item : { ...item, args: [] } };
      }
      if (item.type === 'Arithmetic') {
        refuse(e, notes.of, where);
      }
    }
    notes.literalNames ||= typeof item !== 'string' && !depends(e.s.exports, item) && spellsColorName(item);
    return argOf(e, item, false, where, notes);
  });
  notes.indirect = true;
  const fn = { module: RUNTIME, name };
  return { fn, args, body: { ...fn, any: true } };
}

/** Whether the page's reader reads `v` back from its CSS: a literal, or a list of them. */
const isLiteral = (v: ValueGroup): boolean =>
  isValueGroupArray(v)
    ? v.every(isLiteral)
    : v.type === 'List' ? LISTS.has(v.sep) && v.value.every(isLiteral) : exactValue(v) === undefined;

type PageMath = (left: ValueGroup, right: ValueGroup) => ValueGroup;

/** By operator, the runtime's functions for it (`page-math.ts`): of numbers, and of colours. */
const MATH: ReadonlyMap<string, ReadonlyArray<readonly [string, PageMath]>> = new Map([
  ['+', [['plus', plus], ['plusColor', plusColor]]],
  ['-', [['minus', minus], ['minusColor', minusColor]]],
  ['*', [['times', times], ['timesColor', timesColor]]],
  ['/', [['over', over], ['overColor', overColor]]],
  ['%', [['modulo', modulo], ['moduloColor', moduloColor]]]
]);

/** Math the page computes, where its own function gives the compile's value of the two operands. */
function mathOf(e: ExposedLane<unknown>, v: ValueGroup, { how, parts }: Made, where: string, notes: Notes): ExportRecipe | undefined {
  const [left, right] = parts.map(part => lone(grouped(part)));
  const found = typeof how !== 'string' || left === undefined || right === undefined ? undefined : MATH.get(how)?.find(([, run]) => isRunBy(run, left, right, v));
  if (found === undefined) {
    return undefined;
  }
  const color = found[0].endsWith('Color');
  const args = parts.map((part) => {
    const taken = color && holdsColor(grouped(part));
    if (taken) {
      markColors(e, part, notes);
    }
    const arg = argOf(e, part, taken, where, notes);
    notes.indirect ||= !taken && passesExport(arg);
    return arg;
  });
  const fn = { module: RUNTIME, name: found[0] };
  return { fn, args, body: { ...fn, any: true, raw: true } };
}

function isRunBy(run: PageMath, left: ValueGroup, right: ValueGroup, v: ValueGroup): boolean {
  try {
    const result = run(left, right);
    return !isValueGroupArray(result) && !isValueGroupArray(v) && result.type === v.type && result.raw === v.raw;
  } catch {
    return false;
  }
}

/** Marks a part's place in the text a step writes: `UNQUOTED` where it writes a string's content, `WHOLE` where it writes the value. */
const UNQUOTED = '\uE000';
const WHOLE = '\uE001';
const END = '\uE002';
const PLACE = new RegExp(`([${UNQUOTED}${WHOLE}])(\\d+)${END}`);

/**
 * Text a step writes around exposed variables: a string, a `url()`, a template.
 * The step runs again over a mark in place of each, and what is around the
 * marks is the text the page puts them in.
 */
function textOf(e: ExposedLane<unknown>, v: ValueGroup, { parts, again, how }: Made, notes: Notes): ExportRecipe | undefined {
  if (again === undefined || isValueGroupArray(v) || (v.type !== 'Quoted' && v.type !== 'Any' && v.type !== 'Keyword' && v.type !== 'Url')) {
    return undefined;
  }
  const x = e.s.exports;
  const marked: ValueGroup[] = [];
  const mark = (part: ValueGroup): ValueGroup => {
    if (!depends(x, part) || !x.made.has(part)) {
      return depends(x, part) ? rebuilt(part, mark) : part;
    }
    const at = marked.push(part) - 1;
    return withFields(makeQuoted(`${UNQUOTED}${at}${END}`, '"', false), { raw: `${WHOLE}${at}${END}` });
  };
  const out = again(mark);
  if (isThenable(out)) {
    void observed(out);
    return undefined;
  }
  const quoted = typeof out !== 'string' && !isValueGroupArray(out) && out.type === 'Quoted' && !out.escaped ? out : undefined;
  const pieces = (quoted?.value ?? emitValue(out)).split(PLACE);
  let text = '';
  const join: TextPart[] = [];
  for (let index = 0; index < pieces.length; index += 3) {
    if (pieces[index] !== '') {
      join.push(pieces[index]!);
      text += pieces[index]!;
    }
    const part = marked[Number(pieces[index + 2] ?? -1)];
    if (part !== undefined) {
      const recipe = recipeOf(e, part, UNFOLLOWED, notes);
      const single = lone(part);
      const unquote = pieces[index + 1] === UNQUOTED;
      join.push(unquote ? { unquote: recipe } : recipe);
      text += unquote && !isValueGroupArray(single) && single.type === 'Quoted' ? single.value : emitValue(part);
    }
  }
  if (text !== (v.type === 'Quoted' && quoted !== undefined ? v.value : emitValue(v)) || (how === TEXT_URL && rewrites(e))) {
    refuse(e, parts.find(part => depends(x, part)) ?? v, how === TEXT_URL ? REWRITTEN : how === undefined ? IN_LARGER_ARGUMENT : UNFOLLOWED);
  }
  const [only] = join;
  return quoted !== undefined
    ? { join, quote: quoted.quote }
    : join.length === 1 && typeof only === 'object' && !('unquote' in only) ? only : { join, ...!isValueGroupArray(v) && v.type === 'Any' ? unquotedFrom(v) : {} };
}

/** Whether a URL option changes an address, a relative one say, which a page cannot know of the one it is given. */
const rewrites = (e: ExposedLane<unknown>): boolean =>
  rewritesOne(e, 'a', true) || rewritesOne(e, 'a', false) || rewritesOne(e, './a', true) || rewritesOne(e, './a', false);

const rewritesOne = ({ s: { context } }: ExposedLane<unknown>, address: string, quoted: boolean): boolean =>
  (context?.transformUrl(address, quoted) ?? address) !== address;

/** The first exposed variable a recipe reads. */
const firstOf = (e: ExposedLane<unknown>, v: EvalValue): string => readsIn(e.s.exports, v, true)[0]?.name ?? '';

/**
 * The generated custom property a recipe writes: `--<export>-<fn>`, with the
 * function as `called` names it, then the stylesheet's key (context.ts
 * `generateId`) and the recipe's. The first keeps two stylesheets on one page
 * apart; the second is made from the recipe, not its place, so an edit
 * elsewhere in the file renames nothing `set()` has written (owner 2026-12-24).
 * Four characters (36^4 keys): among 300 recipes of one export and function the
 * odds of a shared key are about 1 in 37, and then the later one is keyed again.
 */
export function derivedName(e: ExposedLane<unknown>, v: EvalValue, recipe: ExportRecipe, called: string): string {
  const { runtime } = e.s.exports;
  const key = JSON.stringify(recipe);
  const known = runtime!.named.get(key);
  if (known !== undefined) {
    return known;
  }
  const word = called.slice(called.lastIndexOf('.') + 1);

  /* Less's `%()` is no part of a name, so the function's own stands for it. */
  const base = `--${firstOf(e, v)}-${word === '%' && 'fn' in recipe ? recipe.fn.name : word}-${sheetKey(e.s.context)}`;

  /* An author's own function is named by its file, which is somewhere else on each machine. */
  const portable = (key: string, value: unknown): unknown => key === 'module' && typeof value === 'string' && isAbsolute(value) ? portablePath(value) : value;
  for (let text = key.includes('"script"') ? JSON.stringify(recipe, portable) : key; ; text += ' ') {
    const name = `${base}-${hashKey(text, 4)}`;
    if (!runtime!.exports.has(name.slice(2)) && !runtime!.taken.has(name)) {
      runtime!.taken.add(name);
      runtime!.named.set(key, name);
      return name;
    }
  }
}
