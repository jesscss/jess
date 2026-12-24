/*
 * Less's special forms where they are more than a call: `each()`'s callback and
 * loop, and a form called as a module's member (`@less.if(…)`, `@less.each(…)`).
 *
 * The forms are syntax, not functions, so `@jesscss/fns/less` exports no
 * callable by their names. A member call lowers through the one lowering its
 * ambient spelling has, and keeps the reference as the call it was lowered from
 * (ledger P36): evaluation takes the lowered node where the head is a module
 * that declares the form, and reads the reference as written anywhere else.
 */
import type { Span } from 'parseman';
import type { AnonymousMixin, For, FunctionCall, If, MixinCall, Reference, ValueNode, ValueSlot } from '@jesscss/core/ast';
import { bodySpanOf, forNode, funcCall, isAnonymousMixin, isMixinCall, isSpannedToken, list, referenceCall, withBodySpan } from '@jesscss/core/ast';
import {
  isLessValueSlotValue, isReferenceTailFact, lowerLogicalCall, lowerLogicalCallStatement
} from './grammar-helpers.js';
import type { LessCallArg, MixinCallArgument, ReferenceTailFact } from './grammar-helpers.js';

// Where a call's own `)` ends: a nested call's is inside that call's node.
export function callEnd(rawChildren: readonly unknown[], span: Span): number {
  const close = rawChildren.find(child => isSpannedToken(child) && child.value === ')');
  return isSpannedToken(close) ? close.span.end : span.end;
}

// `.if(…)`: the member and its call, read together.
export const formTail = (member: string, args: readonly MixinCallArgument[], src: string): ReferenceTailFact => ({ member, step: referenceCall(args), src });

// What a callback written without names binds.
const IMPLICIT_NAMES = ['value', 'key', 'index'];

// The loop `each(iterable, callback)` is, written as a call or as a member (`asCall`).
export function eachLoop(iterable: ValueSlot | MixinCall, callback: AnonymousMixin, asCall: FunctionCall | Reference): For {
  const [value, key, index] = callback.params?.map(param => param.name) ?? IMPLICIT_NAMES;
  const loop = forNode(
    iterable,
    callback.rules,
    key === undefined ? { kind: 'single', name: value! } : { kind: 'comma', names: [value!, key, index] },
    asCall,
    callback.extendInstructions
  );
  const bodySpan = bodySpanOf(callback);
  return bodySpan === undefined ? loop : withBodySpan(loop, bodySpan);
}

// `@less.each(…)`: the loop, everything before the callback its iterable
// (`@less.each(a, b, {…})` iterates a comma list), or the chain where no loop is
// written.
function eachMember(chain: Reference, args: readonly MixinCallArgument[]): Reference | For {
  const callback = args.at(-1)?.value;
  const items = args.slice(0, -1).map(arg => arg.value);
  const iterable = items.length > 1 && items.every(isLessValueSlotValue) ? list(items, ',') : items.length === 1 ? items[0] : undefined;
  return isAnonymousMixin(callback) && iterable !== undefined && args.every(arg => arg.name === undefined) && !(isMixinCall(iterable) && iterable.important)
    ? eachLoop(iterable, callback, chain)
    : chain;
}

// The form a chain calls, by its one tail (`@less.if(…)`), and the arguments.
function formOf(chain: Reference, tails: readonly unknown[]): { readonly form: string | undefined; readonly args: readonly MixinCallArgument[] } {
  const tail = tails[0];
  const step = chain.steps[1];
  return {
    form: tails.length === 1 && isReferenceTailFact(tail) ? tail.member?.toLowerCase() : undefined,
    args: step?.type === 'Call' ? step.args : []
  };
}

// The call a form member is, or `undefined` where an argument is a mixin call, which no condition or arm is.
const formCall = (form: string | undefined, args: readonly MixinCallArgument[]): FunctionCall | undefined =>
  form !== undefined && args.every((arg): arg is LessCallArg => !isMixinCall(arg.value)) ? funcCall(form, args) : undefined;

// A chain in a value: `@less.if(c, a, b)` as the conditional it is, any other chain itself.
export function valueFormFrom(chain: Reference, tails: readonly unknown[]): ValueNode {
  const { form, args } = formOf(chain, tails);
  const call = formCall(form, args);
  const lowered = call === undefined ? chain : lowerLogicalCall(call, chain);
  return lowered === call ? chain : lowered;
}

// A chain as a statement: `@less.each(…)` as the loop and `@less.if(…)` as the choice they are, any other call itself.
export function statementFormFrom(chain: Reference, tails: readonly unknown[]): Reference | For | If {
  const { form, args } = formOf(chain, tails);
  if (form === 'each') {
    return eachMember(chain, args);
  }
  const call = formCall(form, args);
  const lowered = call === undefined ? chain : lowerLogicalCallStatement(call, chain);
  return lowered.type === 'FunctionCall' ? chain : lowered;
}
