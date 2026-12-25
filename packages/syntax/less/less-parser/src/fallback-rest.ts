import { callArg, interpolation, isSpannedToken, isValueSlotArray } from '@jesscss/core/ast';
import type { Interpolation, ValueSlot } from '@jesscss/core/ast';
import { runOperand } from './delim-runs.js';
import { has, isLessCallArg, isLessValueSlotValue, isMathOperand, type LessCallArg } from './grammar-helpers.js';
import { sourceFromState } from './trivia-layout.js';

/** The css a group in a `var()` fallback still held where Less stopped reading it. */
export type FallbackRest = { readonly rest: Interpolation['parts']; readonly start: number };

/** A call's arguments; in a `var()` fallback the last takes any css left in the call. */
export function callArgumentsFrom(children: readonly unknown[], rawChildren: readonly unknown[], state: unknown): Array<ValueSlot | LessCallArg> {
  const args = children.slice(1, -1).filter((child): child is ValueSlot | LessCallArg => isLessCallArg(child) || isLessValueSlotValue(child));
  if (isFallbackRest(children.at(-2))) {
    const last = args.pop();
    const value = withFallbackRest(children, rawChildren, state, () => isLessCallArg(last) ? last.value : last!);
    args.push(isLessCallArg(last) ? callArg(value, last.name, last.spread, last.sigil) : value);
  }
  return args;
}

export function isFallbackRest(value: unknown): value is FallbackRest {
  return has(value, 'rest');
}

/** What `read` makes of a group up to its last value, and the css after it. */
export function withFallbackRest(children: readonly unknown[], rawChildren: readonly unknown[], state: unknown, read: (children: readonly unknown[]) => ValueSlot): ValueSlot {
  const rest = children.at(-2);
  if (!isFallbackRest(rest)) {
    return read(children);
  }
  const at = children.findLastIndex(child => isMathOperand(child) || isLessCallArg(child) || isValueSlotArray(child));
  const last = rawChildren[at];
  return interpolation(isSpannedToken(last)
    ? [{ ref: runOperand(read(children.slice(0, at + 1))), unquote: false }, { lit: sourceFromState(state)!.slice(last.span.end, rest.start) }, ...rest.rest]
    : rest.rest);
}
