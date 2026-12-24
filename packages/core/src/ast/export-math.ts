import { combineAll, type MaybePromise } from '@jesscss/awaitable-pipe';
import { lone, passesExport, reaching, readsOf, type ExportArg, type ExportInput, type ExportLane } from './export-reads.js';
import { minus, modulo, over, plus, times } from './page-math.js';
import { emitValue, isValueGroupArray, type Dimension, type ValueGroup } from './value-eval.js';
import { withFields } from './value-factory.js';

/** What math is reading: the inputs around it, and those of its own operands. */
interface MathReads {
  readonly outer: ExportInput[];
  readonly inputs: ExportInput[];
}

/** By operator, the runtime's function for it (`page-math.ts`), and its name there. */
const RUNTIME_MATH: ReadonlyMap<string, { readonly name: string; readonly run: (left: ValueGroup, right: ValueGroup) => Dimension }> = new Map([
  ['+', { name: 'plus', run: plus }],
  ['-', { name: 'minus', run: minus }],
  ['*', { name: 'times', run: times }],
  ['/', { name: 'over', run: over }],
  ['%', { name: 'modulo', run: modulo }]
]);

/** Whether an operand of math reads an export as an input (`ExportState.followsMath`). */
export const followsMath = <F>({ s: { exports: x } }: ExportLane<F>): boolean => x.followsMath && x.inputs !== undefined;

/** Starts reading the operands of math that is an input itself ({@link followsMath}): what they read is the math's ({@link exportMath}). */
export function mathReads<F>({ s: { exports: x } }: ExportLane<F>): MathReads | undefined {
  if (!x.followsMath || x.inputs === undefined) {
    return undefined;
  }
  const reads: MathReads = { outer: x.inputs, inputs: [] };
  x.inputs = reads.inputs;
  return reads;
}

/**
 * The value of math on two operands, evaluated since {@link mathReads}. When one
 * is an input, so is the math, which the runtime then computes: it is recorded
 * only where the runtime's own function gives the compile's value, so anything
 * else is the reader's to report, as an input inside a larger value.
 */
export function exportMath<F, V extends ValueGroup>(e: ExportLane<F>, reads: MathReads | undefined, op: string, operands: Array<MaybePromise<ValueGroup>>, compute: (values: readonly ValueGroup[]) => V): MaybePromise<ValueGroup> {
  if (reads === undefined) {
    return combineAll(operands, compute);
  }
  const { outer, inputs } = reads;
  const x = e.s.exports;
  x.inputs = outer;
  return combineAll(operands, (values) => {
    const result = compute(values);
    const { name, run } = RUNTIME_MATH.get(op)!;
    const read = new Map(inputs.map((input): [ValueGroup, ExportInput] => [input.value, input]));
    const args = values.map((value): ExportArg => read.get(lone(value))?.recipe ?? emitValue(value));
    values.forEach(value => read.delete(lone(value)));
    if (inputs.length === 0 || read.size > 0 || !isRunBy(run, values, result)) {
      outer.push(...inputs);
      return result;
    }
    x.runtime!.indirect ||= args.some(passesExport);
    const fn = { module: '@jesscss/fns/runtime', name };

    /* Its own object: a call's arguments are told apart by identity (`callRecipe`). */
    const own = withFields(result, {});
    outer.push({ recipe: { fn, args, body: { ...fn, any: true, bytes: true } }, value: own, reads: readsOf(inputs), passed: inputs.flatMap(reaching) });
    return own;
  });
}

function isRunBy(run: (left: ValueGroup, right: ValueGroup) => Dimension, [left, right]: readonly ValueGroup[], result: ValueGroup): result is Dimension {
  try {
    const { number, unit } = run(left!, right!);
    return !isValueGroupArray(result) && result.type === 'Dimension' && result.preserved === undefined && result.number === number && result.unit === unit;
  } catch {
    return false;
  }
}
