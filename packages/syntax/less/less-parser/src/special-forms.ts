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
import type { FieldMap, Span } from 'parseman';
import type { AnonymousMixin, AtRuleBlock, AtRuleStatement, For, FunctionCall, If, Reference, SpannedToken, UnknownAtRuleBlock, ValueNode } from '@jesscss/core/ast';
import { anonymousMixin, authoredSource, bodySpanOf, forNode, funcCall, isAnonymousMixin, isMixinCall, isReference, isSpannedToken, list, referenceCall, variableReference, withBodySpan, withSourceSpan } from '@jesscss/core/ast';
import {
  isLessCallArg, isLessEachCallback, isLessTerminalText, isLessValueSlotValue, isReferenceTailFact, isVarRef, lowerLogicalCall, lowerLogicalCallStatement,
  mixinCallArgsFromInterior, mixinInteriorFromFields, referenceWithTails, requireMixinCallArgumentValue, requireSupportedVariableName, requireToken, variableNameText
} from './grammar-helpers.js';
import type { LessCallArg, LessEachCallback, MixinCallArgument, MixinInteriorItem, ReferenceTailFact } from './grammar-helpers.js';
import { LessParseError } from './parse-error.js';
import { atRuleAfterReferenceCall } from './reference-call-at-rule.js';

// What `ReferenceCallOrAtRule` read.
type ReferenceCallRead = {
  readonly children: readonly unknown[];
  readonly fields: FieldMap | undefined;
  readonly rawChildren: readonly unknown[];
  readonly triviaLog: readonly number[];
  readonly state: unknown;
};

// `@name` with the lookups and calls glued to it.
export function memberChain(variable: ValueNode, tails: readonly unknown[], span: Span): Reference {
  return withSourceSpan(referenceWithTails(variable, isVarRef(variable) ? `@${variable.name}` : '', tails), span);
}

// A callback, or a `{…}` body, as the block it is where a call takes it as an argument.
function callbackBlock({ binding, rules, extensions, bodySpan }: LessEachCallback): AnonymousMixin {
  const names = binding.kind === 'single' ? [binding.name] : binding.names;
  const params = names[0] === 'value' && names[1] === 'key' && names[2] === 'index' ? undefined : names.flatMap(name => name === undefined ? [] : [{ name }]);
  const callback = anonymousMixin(rules, params, extensions);
  return bodySpan === undefined ? callback : withBodySpan(callback, bodySpan);
}

// One argument of a form's call, as the mixin argument it is where the head is no module.
export function formArgumentFrom(children: readonly unknown[]): MixinInteriorItem {
  const read = children[0];
  const spread = children.length > 1;
  if (isLessEachCallback(read)) {
    return { kind: 'positional', value: callbackBlock(read), spread };
  }
  const name = isLessCallArg(read) && read.name !== undefined ? variableReference(read.name, 'scoped') : undefined;
  if (isLessCallArg(read) && isVarRef(name)) {
    return { kind: 'binding', reference: name, default: read.value, rest: spread };
  }

  // `.m()`, which a function argument holds as a reference to the call, is the call a mixin argument is.
  const called = isReference(read) && read.steps.length === 0 && isMixinCall(read.base);
  return { kind: 'positional', value: requireMixinCallArgumentValue(called ? read.base : read), spread };
}

// `.if(…)`: the member and its call, read together. `opener` is its `.if(`.
export const formTail = (opener: unknown, args: readonly MixinCallArgument[], span: Span, state: unknown): ReferenceTailFact =>
  ({ member: requireToken(opener).value.slice(1, -1), step: referenceCall(args), src: authoredSource(span, state, 'A member call') });

// The form a chain calls by its one member step (`@less.if(…)`), and the arguments.
function formOf({ steps }: Reference): { readonly form?: string; readonly args: readonly MixinCallArgument[] } {
  const [member, step] = steps;
  return steps.length === 2 && member?.type === 'LookupStep' && member.kind === 'member' && typeof member.name === 'string' && step?.type === 'Call'
    ? { form: member.name.toLowerCase(), args: step.args }
    : { args: [] };
}

// The call a form is, or `undefined` where an argument is a mixin call, which no condition or arm is.
function formCall(chain: Reference): FunctionCall | undefined {
  const { form, args } = formOf(chain);
  return form !== undefined && args.every((arg): arg is LessCallArg => !isMixinCall(arg.value)) ? funcCall(form, args) : undefined;
}

// `@less.each(…)`: the loop, everything before the callback its iterable
// (`@less.each(a, b, {…})` iterates a comma list), or `undefined` where no loop
// is written.
function loopFrom(chain: Reference): For | undefined {
  const { form, args } = formOf(chain);
  const callback = args.at(-1)?.value;
  const items = args.slice(0, -1).map(arg => arg.value);
  const iterable = items.length > 1 && items.every(isLessValueSlotValue) ? list(items, ',') : items.length === 1 ? items[0] : undefined;
  if (form !== 'each' || !isAnonymousMixin(callback) || iterable === undefined || args.some(arg => arg.name !== undefined) || (isMixinCall(iterable) && iterable.important)) {
    return undefined;
  }
  const [value = 'value', key, index] = callback.params?.map(param => param.name) ?? ['value', 'key', 'index'];
  const loop = forNode(iterable, callback.rules, key === undefined ? { kind: 'single', name: value } : { kind: 'comma', names: [value, key, index] }, chain, callback.extendInstructions);
  const bodySpan = bodySpanOf(callback);
  return bodySpan === undefined ? loop : withBodySpan(loop, bodySpan);
}

// A chain in a value: `@less.if(c, a, b)` as the conditional it is, any other chain itself.
export function valueFormFrom(chain: Reference): ValueNode {
  const call = formCall(chain);
  const lowered = call === undefined ? chain : lowerLogicalCall(call, chain);
  return lowered === call ? chain : lowered;
}

// A chain as a statement: `@less.each(…)` as the loop and `@less.if(…)` as the choice they are, any other call itself.
export function statementFormFrom(chain: Reference): Reference | For | If {
  const call = formCall(chain);
  const lowered = call === undefined ? chain : lowerLogicalCallStatement(call, chain);
  return loopFrom(chain) ?? (lowered.type === 'If' ? lowered : chain);
}

// `ReferenceCallOrAtRule`: the call, or the at-rule whose prelude it opened. A
// form's arguments are that node's own children after its `.if(`; any other step
// is a tail. An `if(…)` needs its `;` unless it is last, as the bare one does.
export function referenceCallFrom(read: ReferenceCallRead, span: Span): Reference | For | If | AtRuleBlock | UnknownAtRuleBlock | AtRuleStatement {
  const { fields, state } = read;
  let { children, rawChildren } = read;
  const name = requireSupportedVariableName(children[1], span.start, span.start + variableNameText(children[1]).length + 1);
  const form = !isReferenceTailFact(children[2]);
  if (form) {
    const args = mixinCallArgsFromInterior(mixinInteriorFromFields(fields, rawChildren, read.triviaLog, state));
    const close = children.findIndex(child => isLessTerminalText(child, ')'));
    const closed = rawChildren[close];
    const at = { start: span.start + name.length + 1, end: isSpannedToken(closed) ? closed.span.end : span.end };
    const tail = formTail(children[2], args, at, state);
    const source: SpannedToken = { value: tail.src, span: at };
    children = [children[0], children[1], tail, ...children.slice(close + 1)];
    rawChildren = [rawChildren[0], rawChildren[1], source, ...rawChildren.slice(close + 1)];
  }
  const atRule = atRuleAfterReferenceCall(children, rawChildren, span, state);
  if (atRule !== null) {
    return atRule;
  }
  const statement = statementFormFrom(memberChain(variableReference(name, 'scoped'), children.filter(isReferenceTailFact), span));
  if (form && statement.type === 'If' && fields?.end === undefined) {
    // NOT-WELL-FORMED: nothing separates this statement from the next one, so an at-keyword would take both as its prelude (CSS Syntax 3, 5.5.2).
    throw new LessParseError(span.end, ['\";\"']);
  }
  return statement;
}
