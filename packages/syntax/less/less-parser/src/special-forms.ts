/*
 * Less's special forms called as a module's member (`@less.if(…)`,
 * `@less.each(…)`), read from the ordinary reference chain they are written as.
 *
 * The forms are syntax, not functions, so `@jesscss/fns/less` exports no
 * callable by their names. A member call lowers through the one lowering its
 * ambient spelling has, and keeps the reference as the call it was lowered from
 * (ledger P36): evaluation takes the lowered node where the head is a module
 * that declares the form, and reads the reference as written anywhere else.
 */
import type { AnonymousMixin, Any, For, FunctionCall, If, MixinCall, Reference, Statement, ValueNode, ValueSlot } from '@jesscss/core/ast';
import { NO_SPAN, anonymousMixin, any, block, bodySpanFromRaw, bodySpanOf, callArg, condition, forNode, funcCall, isAnonymousMixin, isValueSlotArray, list, withBodySpan } from '@jesscss/core/ast';
import {
  functionConditionSource, isLessTerminalText, isLessValueSlotValue, isMixinCall, isValueNode, lessConditionGuard, lessParenFrom, lowerLogicalCall, lowerLogicalCallStatement,
  isLessParenLogical, parenLogicalFrom, readBody
} from './grammar-helpers.js';
import type { LessCallArg, MixinCallArgument } from './grammar-helpers.js';
import { flattenRuns, isComparisonOperator, runOperand } from './delim-runs.js';

// An `each()` callback: the names before its `{`, then the body.
export function callbackFrom(children: readonly unknown[], rawChildren: readonly unknown[]): AnonymousMixin {
  const rules: Statement[] = [];
  const open = children.findIndex(child => isLessTerminalText(child, '{'));
  const params = children.slice(0, open).flatMap(name => typeof name === 'string' ? [{ name }] : []);
  const extensions = readBody(children, open + 1, rules, true);
  const callback = anonymousMixin(rules, params.length === 0 ? undefined : params, extensions);
  const bodySpan = bodySpanFromRaw(rawChildren);
  return bodySpan === undefined ? callback : withBodySpan(callback, bodySpan);
}

// The loop `each(iterable, callback)` is, lowered from `asCall`.
export function eachLoop(iterable: ValueSlot | MixinCall, callback: AnonymousMixin, asCall: FunctionCall | Reference): For {
  const [value = 'value', key, index] = callback.params?.map(param => param.name) ?? ['value', 'key', 'index'];
  const loop = forNode(iterable, callback.rules, key === undefined ? { kind: 'single', name: value } : { kind: 'comma', names: [value, key, index] }, asCall, callback.extendInstructions);
  const bodySpan = bodySpanOf(callback);
  return bodySpan === undefined ? loop : withBodySpan(loop, bodySpan);
}

// The run a member's argument was written as: a mixin argument takes one
// comparison out of its run, and `@a > 1 and @b` is five parts, not a comparison
// with `1 and @b`.
function writtenRun(value: ValueSlot): readonly ValueNode[] {
  if (isValueSlotArray(value)) {
    return value.flatMap(writtenRun);
  }
  const guard = value.type === 'Condition' ? value.guard : undefined;
  return value.type === 'Sequence' ? value.parts : guard?.g === 'cmp' ? [...writtenRun(guard.left), any(guard.op), ...writtenRun(guard.right)] : [value];
}

// The word `and`, `or` or `not` a part of a run is, in lowercase, or ''.
function wordOf(part: ValueNode): string {
  const word = part.type === 'Keyword' ? part.src.toLowerCase() : '';
  return word === 'and' || word === 'or' || word === 'not' ? word : '';
}

function isComparison(part: ValueNode | undefined): part is Any {
  return part?.type === 'Any' && isComparisonOperator(part.src);
}

// `and(@b)` or `or(@b)`, which after an operand is the word and its group.
function joinedCall(part: ValueNode): 'and' | 'or' | undefined {
  const { src } = part.type === 'Expression' && !isValueSlotArray(part.value) && part.value.type === 'Condition' ? part.value : { src: '' };
  return src.startsWith('and(') ? 'and' : src.startsWith('or(') ? 'or' : undefined;
}

// An argument of a form: the condition a paren group reads its `and`, `or` and
// `not` as, any other value itself, or `undefined` where the bare form's is an
// error: a word in another case, a word or comparison with no operand, or
// `not 1 > 2`, which does not say what `not` negates.
function formArgument(value: ValueSlot): ValueSlot | undefined {
  const run = writtenRun(value);
  if (!run.some((part, at) => wordOf(part) !== '' || isComparison(part) || (at > 0 && joinedCall(part) !== undefined))) {
    return value;
  }
  const children: unknown[] = [];
  let worded = false;
  // After a `not` whose operand is no group.
  let vague = false;
  for (const [at, part] of run.entries()) {
    const last = children.at(-1);
    const word = wordOf(part);
    const joined = word === 'and' || word === 'or' ? word : isValueNode(last) ? joinedCall(part) : undefined;
    if (word !== '' && part.type === 'Keyword' && word !== part.src) {
      return undefined;
    }
    if (joined !== undefined) {
      if (!isValueNode(last)) {
        return undefined;
      }
      children.push(parenLogicalFrom(joined, [joined], { start: NO_SPAN, end: NO_SPAN }));
      worded = true;
      vague = false;
      if (part.type === 'Expression') {
        children.push(block(part.value));
      }
    } else if (word === 'not') {
      if (last !== undefined && !isLessParenLogical(last)) {
        return undefined;
      }
      children.push({ value: word });
      worded = vague = true;
    } else if (isComparison(part)) {
      if (vague || !isValueNode(last)) {
        return undefined;
      }
      children.push({ value: part.src });
    } else if (isValueNode(last)) {
      children.splice(-1, 1, runOperand(flattenRuns([last, part])));
    } else if (part.type === 'Block' && part.delimiter === 'paren' && part.escaped !== true) {
      vague = false;
      // A group alone is a condition; one a comparison compares is a value.
      children.push(isComparison(run[at - 1]) || isComparison(run[at + 1])
        ? part
        : block(condition(lessConditionGuard(runOperand(part.value)), functionConditionSource(part.value))));
    } else {
      children.push(part);
    }
  }
  return !isValueNode(children.at(-1)) ? undefined : worded ? lessParenFrom(children, [], undefined, false) : value;
}

// The form a chain calls by its one member step (`@less.if(…)`), and the arguments.
function formOf({ steps }: Reference): { readonly form?: string; readonly args: readonly MixinCallArgument[] } {
  const [member, step] = steps;
  return steps.length === 2 && member?.type === 'LookupStep' && member.kind === 'member' && typeof member.name === 'string' && step?.type === 'Call'
    ? { form: member.name.toLowerCase(), args: step.args }
    : { args: [] };
}

// The forms that take a condition.
const CONDITION_FORMS: readonly string[] = ['if', 'boolean', 'not', 'and', 'or'];

// The call a condition form is, or `undefined` where an argument is none it takes.
function formCall(chain: Reference): FunctionCall | undefined {
  const { form, args } = formOf(chain);
  if (form === undefined || !CONDITION_FORMS.includes(form)) {
    return undefined;
  }
  const read: LessCallArg[] = [];
  for (const { value, name, spread, sigil } of args) {
    const argument = spread || isMixinCall(value) ? undefined : formArgument(value);
    if (argument === undefined) {
      return undefined;
    }
    read.push(callArg(argument, name, false, sigil));
  }
  return funcCall(form, read);
}

// A chain in a value: `@less.if(c, a, b)` as the conditional it is, any other chain itself.
export function valueFormFrom(chain: Reference): ValueNode {
  const call = formCall(chain);
  const lowered = call === undefined ? chain : lowerLogicalCall(call, chain);
  return lowered === call ? chain : lowered;
}

// A chain as a statement: `@less.if(…)` as the choice and `@less.each(…)` as the
// loop they are, any other call itself. Everything before the callback is what the
// loop reads: `@less.each(a, b, {…})` loops over a comma list.
export function statementFormFrom(chain: Reference): Reference | For | If {
  const { form, args } = formOf(chain);
  if (form !== 'each') {
    const call = formCall(chain);
    const lowered = call === undefined ? chain : lowerLogicalCallStatement(call, chain);
    return lowered.type === 'If' ? lowered : chain;
  }
  const callback = args.at(-1)?.value;
  const items = args.slice(0, -1).map(arg => arg.value);
  const iterable = items.length > 1 && items.every(isLessValueSlotValue) ? list(items, ',') : items[0];
  return isAnonymousMixin(callback) && iterable !== undefined && args.every(arg => arg.name === undefined) ? eachLoop(iterable, callback, chain) : chain;
}
