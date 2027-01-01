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
function wordOf(part: ValueNode): 'and' | 'or' | 'not' | '' {
  const word = part.type === 'Keyword' ? part.raw.toLowerCase() : '';
  return word === 'and' || word === 'or' || word === 'not' ? word : '';
}

function isComparison(part: ValueNode | undefined): part is Any {
  return part?.type === 'Any' && isComparisonOperator(part.raw);
}

// A call lowered to a condition: `and(…)`, `or(…)`, `not(…)`, `boolean(…)`.
function isConditionCall(part: ValueNode): boolean {
  return part.type === 'Expression' && !isValueSlotArray(part.value) && part.value.type === 'Condition';
}

// An argument of a form: the condition a paren group reads its `and`, `or` and
// `not` as, any other value itself, or `undefined`, an error at evaluation, where
// a guess would be a wrong answer: a word in another case, a word or comparison
// with no operand, `not 1 > 2`, which does not say what `not` negates, and
// `@a and(@b)`, where the glued word reads as a call.
function formArgument(value: ValueSlot, state: unknown): ValueSlot | undefined {
  const run = writtenRun(value);
  if (!run.some((part, at) => wordOf(part) !== '' || isComparison(part) || (at > 0 && isConditionCall(part)))) {
    return value;
  }
  const children: unknown[] = [];
  let worded = false;
  // After a `not` whose operand is no group.
  let vague = false;
  for (const [at, part] of run.entries()) {
    const last = children.at(-1);
    const operand = isValueNode(last);
    const word = wordOf(part);
    if (word !== '') {
      // `and` and `or` follow an operand, and `not` opens a term.
      if (part.type !== 'Keyword' || word !== part.raw || (word === 'not' ? last !== undefined && !isLessParenLogical(last) : !operand)) {
        return undefined;
      }
      children.push(word === 'not' ? { value: word } : parenLogicalFrom(word, [word], { start: NO_SPAN, end: NO_SPAN }));
      worded = true;
      vague = word === 'not';
    } else if (isComparison(part)) {
      if (vague || !operand) {
        return undefined;
      }
      children.push({ value: part.raw });
    } else if (operand) {
      if (isConditionCall(part)) {
        return undefined;
      }
      children.splice(-1, 1, runOperand(flattenRuns([last, part])));
    } else if (part.type === 'Block' && part.delimiter === 'paren' && part.escaped !== true) {
      vague = false;
      // A group alone is a condition; one a comparison compares is a value.
      children.push(isComparison(run[at - 1]) || isComparison(run[at + 1])
        ? part
        : block(condition(lessConditionGuard(runOperand(part.value), state), functionConditionSource(part.value))));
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
function formCall(chain: Reference, state: unknown): FunctionCall | undefined {
  const { form, args } = formOf(chain);
  if (form === undefined || !CONDITION_FORMS.includes(form)) {
    return undefined;
  }
  const read: LessCallArg[] = [];
  for (const { value, name, spread, sigil } of args) {
    const argument = spread || isMixinCall(value) ? undefined : formArgument(value, state);
    if (argument === undefined) {
      return undefined;
    }
    read.push(callArg(argument, name, false, sigil));
  }
  return funcCall(form, read);
}

// A chain in a value: `@less.if(c, a, b)` as the conditional it is, any other chain itself.
// Every variable read comes here, and reading the parse state would slow each one, so an
// error in the condition is thrown, not recorded.
export function valueFormFrom(chain: Reference, state?: unknown): ValueNode {
  const call = formCall(chain, state);
  const lowered = call === undefined ? chain : lowerLogicalCall(call, state, chain);
  return lowered === call ? chain : lowered;
}

// A chain as a statement: `@less.if(…)` as the choice and `@less.each(…)` as the
// loop they are, any other call itself. Everything before the callback is what the
// loop reads: `@less.each(a, b, {…})` loops over a comma list.
export function statementFormFrom(chain: Reference, state: unknown): Reference | For | If {
  const { form, args } = formOf(chain);

  // `!important` marks what a call writes; a choice or a loop is no call, so evaluation refuses it.
  if (chain.steps.some(step => step.type === 'Call' && step.important === true)) {
    return chain;
  }
  if (form !== 'each') {
    const call = formCall(chain, state);
    const lowered = call === undefined ? chain : lowerLogicalCallStatement(call, state, chain);
    return lowered.type === 'If' ? lowered : chain;
  }
  const callback = args.at(-1)?.value;
  const items = args.slice(0, -1).map(arg => arg.value);
  const iterable = items.length > 1 && items.every(isLessValueSlotValue) ? list(items, ',') : items[0];
  return isAnonymousMixin(callback) && iterable !== undefined && args.every(arg => arg.name === undefined) ? eachLoop(iterable, callback, chain) : chain;
}
