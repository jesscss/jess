import { combineAll, mapMaybe, type MaybePromise } from '@jesscss/awaitable-pipe';
import { namedColor } from './color-names.js';
import { derivedName, exporting, exportNotWritten, IN_LARGER_OPERAND, lone, markArgument, OUTSIDE_VALUE, reaching, readsOf, recordDefaults, spellsColorName, withChecks, type ExportArg, type ExportIf, type ExportInput, type ExportLane, type ExportState } from './export-reads.js';
import { isValueSlotArray } from './css-grammar-helpers.js';
import type { GuardNode } from './guard-node.js';
import { exportTest, type ExportTest, type Operand, type TestArg } from './export-test.js';
import { evalGuard, type GuardEvalDeps, type TypedResolver } from './guard.js';
import type { ValueSlot } from './nodes.js';
import { emitValue, isValueGroupArray, type EvalValue, type ValueGroup } from './value-eval.js';
import { writeCall } from './evaluator.js';
import { makeKeyword, makeList, withFields } from './value-factory.js';
import { exposedOperand } from './value-operate.js';

export { exportText } from './export-text.js';

/** An `if()`, or a condition that is a value itself, as {@link exportIf} reads one. */
export interface Choice<V, T extends EvalValue> {
  /** What an error with no better place points at. */
  readonly node: object;

  /** Its name in the generated property's. */
  readonly name: string;
  readonly branches: ReadonlyArray<Branch<V>>;

  /** What evaluates its conditions, under `located` for their errors. */
  readonly deps: GuardEvalDeps;
  readonly located: (run: () => MaybePromise<boolean>) => MaybePromise<boolean>;

  /** Evaluates a branch, none for a missing `else`: for the output's compression, or uncompressed (`canonical`) for the recipe, so the output mode changes no recipe. */
  readonly value: (taken: V | undefined, canonical: boolean) => MaybePromise<T>;
}

interface Branch<V> {
  readonly guard: GuardNode | null;
  readonly value: V;
}

/** What {@link recordReads} saw one value read. */
interface Recorded<T> {
  readonly value: MaybePromise<T>;
  readonly inputs: readonly ExportInput[];

  /** An export it read inside a call written out ({@link ExportState.writtenRead}). */
  readonly written: string | undefined;
}

/** Evaluate `read`, recording the exports it reads as inputs, or writing each as its `var()` when `asInput` is false. */
function recordReads<F, T>(x: ExportState<F>, asInput: boolean, read: () => MaybePromise<T>): Recorded<T> {
  const { inputs: outer, writtenRead, followsMath } = x;
  const inputs: ExportInput[] = [];
  x.inputs = asInput ? inputs : undefined;
  x.followsMath = true;
  x.writtenRead = undefined;
  try {
    const value = read();
    return { value, inputs, written: x.writtenRead };
  } finally {
    x.inputs = outer;
    x.followsMath = followsMath;
    x.writtenRead = writtenRead ?? x.writtenRead;
  }
}

/** `e`, noting `value` when it is a condition, through the groups around it: all of a computation (`boolean()`, `.jess` `$( … )`), so its own value is used. */
export function consuming<F, L extends { readonly s: { readonly exports: ExportState<F> } }>(e: L, value: ValueSlot): L {
  const runtime = e.s.exports.runtime;
  if (runtime === undefined || isValueSlotArray(value)) {
    return e;
  }
  if (value.type === 'Condition') {
    runtime.consumed.add(value);
  }
  return value.type === 'Block' ? consuming(e, value.value) : e;
}

/** Whether a condition may be a `var()` the page decides: its own value is used, alone or by a computed call. One in a call written out (`foo((@a = b))`) is neither, and a read there is an error. */
export const decidedByPage = (x: ExportState<unknown>, condition: object): boolean =>
  x.runtime !== undefined && (x.inputs !== undefined || x.runtime.consumed.has(condition));

/**
 * An `if()` or a condition in a value, in a document that exports a variable
 * ([A4], owner 2026-12-24). When deciding it reads no export the result is the
 * taken branch's, and nothing else is evaluated. When it does, every branch is
 * evaluated, as the page may need any of them, and it is
 * `var(--<export>-<name>, <the taken branch>)` with a recipe the runtime decides
 * again ({@link ExportIf}). As an input of a computed call it is that call's
 * argument, as an inner call is (`exportCall`).
 */
export function exportIf<F, V, T extends EvalValue>(e: ExportLane<F>, choice: Choice<V, T>): MaybePromise<T | ValueGroup> {
  const x = e.s.exports;
  const { branches, deps, located, value } = choice;
  const reads = new Map<ValueSlot, Recorded<ValueGroup>>();
  let first: { readonly at: ValueSlot; readonly name: string } | undefined;

  /* Each operand is evaluated once, when the deciding reaches it or for the recipe. */
  const operand = (slot: ValueSlot, group?: boolean): Recorded<ValueGroup> => {
    let read = reads.get(slot);
    if (read === undefined) {
      read = recordReads(x, true, () => deps.resolveTyped(slot, group));
      reads.set(slot, read);
      const name = read.written ?? readsOf(read.inputs)[0]?.name;
      first ??= name === undefined ? undefined : { at: slot, name };
    }
    return read;
  };
  const resolveTyped: TypedResolver = (slot, group) => operand(slot, group).value;
  const pick = (index: number): MaybePromise<number> => {
    const guard = branches[index]?.guard ?? null;
    return guard === null ? index : mapMaybe(located(() => evalGuard(guard, { ...deps, resolveTyped })), holds => holds ? index : pick(index + 1));
  };
  const lane = { outer: x.inputs, checks: e.checks, argument: e.checks === 'argument' ? x.argument : undefined };
  return mapMaybe(pick(0), (taken): MaybePromise<T | ValueGroup> =>
    first === undefined ? value(branches[taken]?.value, false) : recordIf(e, choice, { ...lane, taken, reader: writtenNode(first.at) ?? choice.node, name: first.name, operand }));
}

/** An `if()` that read an export: where it is, which branch the compile takes, and the first export it read. */
interface Reached<F> {
  readonly outer: ExportState<F>['inputs'];
  readonly checks: ExportLane<F>['checks'];
  readonly argument: ExportState<F>['argument'];
  readonly taken: number;
  readonly reader: object;
  readonly name: string;
  readonly operand: (slot: ValueSlot, group?: boolean) => Recorded<ValueGroup>;
}

function recordIf<F, V, T extends EvalValue>(e: ExportLane<F>, choice: Choice<V, T>, reached: Reached<F>): MaybePromise<ValueGroup> {
  const { branches, value } = choice;
  const { outer, checks, reader } = reached;
  const x = e.s.exports;
  if (outer === undefined && checks === undefined) {
    exportNotWritten(reader, `@${reached.name}`, reached.name, e, OUTSIDE_VALUE);
  }

  /* With no `else`, the last branch is no value. */
  const all: ReadonlyArray<Branch<V | undefined>> = branches.at(-1)!.guard === null ? branches : [...branches, { guard: null, value: undefined }];
  const operands = new Map<ValueSlot, Recorded<ValueGroup>>();
  for (const { guard } of all) {
    if (guard !== null) {
      eachOperand(guard, false, (slot, group) => operands.set(slot, reached.operand(slot, group)));
    }
  }
  const before = e.s.importantMarks;
  let important = 0;
  const arms = withChecks(e, checks, () => all.map((branch) => {
    const mark = e.s.importantMarks;
    const arm = recordReads(x, outer !== undefined, () => value(branch.value, true));
    important += e.s.importantMarks === mark ? 0 : 1;
    return arm;
  }));
  if (e.s.importantMarks !== before && important !== all.length) {
    exportNotWritten(reader, `@${reached.name}`, reached.name, e, 'to pick between a value that is `!important` and one that is not, which a custom property cannot hold');
  }
  const printed = outer === undefined && e.modes.compress === true ? withChecks(e, checks, () => value(all[reached.taken]!.value, false)) : arms[reached.taken]!.value;
  return mapMaybe(combineAll([...operands.values()].map(each => each.value), known => known), known => combineAll([printed, ...arms.map(arm => arm.value)], ([first, ...rest]) => {
    const args = new Map([...operands].map(([slot, each], index): [ValueSlot, Operand] =>
      [slot, each.inputs.length > 0 || each.written !== undefined
        ? { value: known[index]!, reads: true, arg: () => recordedArg(reader, each, known[index]!, false, e) }
        : { value: known[index]!, reads: false, arg: () => literalArg(reader, reached.name, each, known[index]!, e) }]));
    const reads = readsOf([...operands.values()].flatMap(({ inputs }) => inputs));
    const held = grouped(first!);
    const values = rest.map(grouped);
    const runtime = exporting(x)!.runtime;
    markArgument(reached.argument);
    if (outer === undefined) {
      /* A custom property set to nothing is removed, so no value is a space. */
      const recipe = decided(choice, all, args, index => emitValue(values[index]!) || ' ');
      if (recipe.if[0]![0] === null) {
        return held;
      }
      recordDefaults(runtime, reads);
      return exposedOperand(writeCall('var', makeList([makeKeyword(derivedName(runtime, recipe, choice.name, e)), held], ','), e.modes));
    }
    const inputs = arms.flatMap(arm => arm.inputs);
    const unit = dimensionUnit(held);

    const recipe = decided(choice, all, args, index => recordedArg(writtenNode(all[index]!.value) ?? reader, arms[index]!, values[index]!, true, e));
    if (recipe.if[0]![0] === null) {
      outer.push(...arms[reached.taken]!.inputs);
      return held;
    }

    /* Its own object: a call's arguments are told apart by identity (`callRecipe`). */
    const result: ValueGroup = isValueGroupArray(held) ? [...held] : withFields(held, {});
    outer.push({
      recipe,
      value: result,
      reads: [...reads, ...readsOf(inputs)],
      passed: inputs.flatMap(reaching),
      mixedUnits: values.some(each => dimensionUnit(each) !== unit)
    });
    return result;
  }));
}

/** The recipe of `branches`: each with what a page runs to decide it ({@link exportTest}), up to the first that always holds, without those that never do. */
function decided(choice: { readonly deps: GuardEvalDeps; readonly located: (run: () => MaybePromise<boolean>) => MaybePromise<boolean> }, branches: ReadonlyArray<{ readonly guard: GuardNode | null }>, operands: ReadonlyMap<ValueSlot, Operand>, value: (index: number) => ExportArg): ExportIf {
  const kept: Array<readonly [ExportTest | null, ExportArg]> = [];
  for (const [index, { guard }] of branches.entries()) {
    const test = guard === null || exportTest(guard, operands, choice);
    if (test !== false) {
      kept.push([test === true ? null : test, value(index)]);
    }
    if (test === true) {
      break;
    }
  }
  return { if: kept };
}

/** The unit of a length or number, else undefined. */
const dimensionUnit = (v: ValueGroup): string | undefined => !isValueGroupArray(v) && v.type === 'Dimension' ? v.unit : undefined;

const grouped = (v: EvalValue): ValueGroup => typeof v === 'string' ? makeKeyword(v) : v;

/** A node of the value written at `slot`, for an error to point at; its first, when it is a list. */
function writtenNode(slot: unknown): object | undefined {
  return Array.isArray(slot) ? writtenNode(slot.find(part => typeof part === 'object')) : typeof slot === 'object' && slot !== null ? slot : undefined;
}

/** Each operand of `guard`, with the paren group {@link evalGuard} reads it in. */
function eachOperand(guard: GuardNode, outer: boolean, visit: (slot: ValueSlot, group: boolean | undefined) => void): void {
  const group = outer || guard.parens > 0;
  switch (guard.g) {
    case 'cmp':
    case 'match':
      visit(guard.left, group || undefined);
      visit(guard.right, group || undefined);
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
      visit(guard.value, group || undefined);
      break;
    case 'call':
      guard.args.forEach(slot => visit(slot, false));
      break;
    default:
      break;
  }
}

/** {@link recordedArg} of what a condition compares an export with, which the page reads: it reads no function. */
function literalArg<F>(reader: object, name: string, operand: Recorded<unknown>, v: ValueGroup, e: ExportLane<F>): TestArg {
  if (!isValueGroupArray(v) && v.type === 'Any') {
    return { text: v.bytes };
  }
  const arg = recordedArg(reader, operand, v, false, e);
  if (typeof arg === 'string' && arg.replace(/"[^"]*"|'[^']*'/g, '').includes('(')) {
    exportNotWritten(reader, `@${name}`, name, e, `in a comparison with \`${arg}\`, a function the runtime cannot read`);
  }
  return arg;
}

/**
 * The recipe argument of what an `if()` read: the export or computed call it is,
 * or what the stylesheet writes. In a branch (`branch`) a colour name is read as
 * the colour, so the runtime reads one by name only inside a list.
 */
function recordedArg<F>(reader: object, { inputs, written }: Recorded<unknown>, v: ValueGroup, branch: boolean, e: ExportLane<F>): ExportArg {
  const value = lone(v);

  /* An export of an export is both, with one value; the outer one is read last. */
  const input = inputs.filter(each => each.value === value).at(-1);
  const stray = written ?? readsOf(inputs.filter(each => each.value !== value))[0]?.name;
  if (stray !== undefined) {
    exportNotWritten(reader, `@${stray}`, stray, e, IN_LARGER_OPERAND);
  }
  if (input !== undefined) {
    return input.recipe;
  }
  const text = emitValue(value);
  const color = isValueGroupArray(value) ? undefined : value.type === 'Color' ? value : branch && value.type === 'Keyword' ? namedColor(value.text) : undefined;
  if (color !== undefined && !text.startsWith('#')) {
    return { color: text, rgb: color.rgb, alpha: color.alpha };
  }
  const runtime = exporting(e.s.exports)?.runtime;
  if (branch && runtime !== undefined && !runtime.literalNames) {
    runtime.literalNames = color === undefined && spellsColorName(value);
  }
  return text;
}
