import { combineAll, mapMaybe, type MaybePromise } from '@jesscss/awaitable-pipe';
import { namedColor } from './color-names.js';
import { derivedName, exporting, exportNotWritten, IN_LARGER_OPERAND, lone, markArgument, OUTSIDE_VALUE, reaching, readsOf, recordDefaults, spellsColorName, withChecks, type ExportArg, type ExportIf, type ExportInput, type ExportLane, type ExportState } from './export-reads.js';
import type { GuardNode } from './guard-node.js';
import { evalGuard, type Decision, type GuardEvalDeps, type TypedResolver } from './guard.js';
import type { ValueSlot } from './nodes.js';
import { emitValue, isValueGroupArray, type EvalValue, type ValueGroup } from './value-eval.js';
import { writeCall } from './evaluator.js';
import { makeKeyword, makeList, withFields } from './value-factory.js';
import { exposedOperand } from './value-operate.js';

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
  const { inputs: outer, writtenRead } = x;
  const inputs: ExportInput[] = [];
  x.inputs = asInput ? inputs : undefined;
  x.writtenRead = undefined;
  try {
    const value = read();
    return { value, inputs, written: x.writtenRead };
  } finally {
    x.inputs = outer;
    x.writtenRead = writtenRead ?? x.writtenRead;
  }
}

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
  const operands: Array<Recorded<ValueGroup>> = [];
  const guards = all.map(({ guard }) => guard === null ? null : recipeGuard(guard, false, (slot, group) => operands.push(reached.operand(slot, group)) - 1));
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
  return mapMaybe(combineAll(operands.map(each => each.value), known => known), known => combineAll([printed, ...arms.map(arm => arm.value)], ([first, ...rest]) => {
    const args = operands.map((each, index) => recordedArg(reader, each, known[index]!, false, e));
    const reads = readsOf(operands.flatMap(({ inputs }) => inputs));
    const held = grouped(first!);
    const values = rest.map(grouped);
    const runtime = exporting(x)!.runtime;
    runtime.indirect = true;
    markArgument(reached.argument);
    if (outer === undefined) {
      /* A custom property set to nothing is removed, so no value is a space. */
      const recipe: ExportIf = { if: guards.map((guard, index) => [guard, emitValue(values[index]!) || ' ']), args };
      recordDefaults(runtime, reads);
      return exposedOperand(writeCall('var', makeList([makeKeyword(derivedName(runtime, recipe, choice.name, e)), held], ','), e.modes));
    }
    const inputs = arms.flatMap(arm => arm.inputs);
    const unit = dimensionUnit(held);

    /* Its own object: a call's arguments are told apart by identity (`callRecipe`). */
    const result: ValueGroup = isValueGroupArray(held) ? [...held] : withFields(held, {});
    outer.push({
      recipe: {
        if: guards.map((guard, index) => [guard, operands.length + index]),
        args: [...args, ...arms.map((arm, index) => recordedArg(writtenNode(all[index]!.value) ?? reader, arm, values[index]!, true, e))]
      },
      value: result,
      reads: [...reads, ...readsOf(inputs)],
      passed: inputs.flatMap(reaching),
      mixedUnits: values.some(each => dimensionUnit(each) !== unit)
    });
    return result;
  }));
}

/** The unit of a length or number, else undefined. */
const dimensionUnit = (v: ValueGroup): string | undefined => !isValueGroupArray(v) && v.type === 'Dimension' ? v.unit : undefined;

const grouped = (v: EvalValue): ValueGroup => typeof v === 'string' ? makeKeyword(v) : v;

/** A node of the value written at `slot`, for an error to point at; its first, when it is a list. */
function writtenNode(slot: unknown): object | undefined {
  return Array.isArray(slot) ? writtenNode(slot.find(part => typeof part === 'object')) : typeof slot === 'object' && slot !== null ? slot : undefined;
}

/** `guard` over places in a recipe's arguments, each operand given its place by `place` with the paren group {@link evalGuard} reads it in. */
function recipeGuard(guard: GuardNode, outer: boolean, place: (slot: ValueSlot, group: boolean | undefined) => number): Decision<number> {
  const group = outer || guard.parens > 0;
  switch (guard.g) {
    case 'cmp':
    case 'match':
      return { g: guard.g, op: guard.op, left: place(guard.left, group || undefined), right: place(guard.right, group || undefined), parens: 0 };
    case 'and':
    case 'or':
      return { g: guard.g, left: recipeGuard(guard.left, group, place), right: recipeGuard(guard.right, group, place), parens: 0 };
    case 'not':
      return { g: 'not', inner: recipeGuard(guard.inner, group, place), parens: 0 };
    case 'truth':
      return { g: 'truth', value: place(guard.value, group || undefined), parens: 0 };
    case 'call':
      return { g: 'call', name: guard.name, args: guard.args.map(slot => place(slot, false)), parens: 0 };
    default:
      return { g: guard.g, parens: 0 };
  }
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
