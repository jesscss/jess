import { type MaybePromise, isThenable, mapMaybe, observed } from '@jesscss/awaitable-pipe';
import type { Context } from '../context.js';
import { ERR } from '../error/diagnostics.js';
import { JessError } from '../error/jess-error.js';
import { callSiteLocation } from './call-site-location.js';
import { sourceSpanOf } from './provenance.js';
import type { FunctionCall, MixinCall, Reference } from './nodes.js';

/**
 * A call that expands a body: a mixin call, in a statement or as a value
 * (`.m()[r]`), or a call of a function the stylesheet defines (`$f()`, a Sass
 * `@function`), whose result is read where the call is written.
 */
export type RecursiveCall = MixinCall | FunctionCall | Reference;

type Session = { readonly context: Context | undefined };

/**
 * [recursion-backstop] Maximum depth of NESTED mixin expansions. Parametric
 * self-recursion is terminated by its guard; a bad guard is a runaway. This
 * limit stops a runaway whose levels do not grow the JS stack, because each one
 * awaits before the next. A synchronous runaway usually exhausts the native
 * stack first: one level costs a dozen or more JS frames, and more through an
 * at-rule body, so a cold process overflows at a few hundred levels. That
 * overflow is reported as this same error ({@link runawayMixinError}). It is a
 * runaway BACKSTOP, not a recursion cap.
 */
const MAX_MIXIN_DEPTH = 500;

/** The error for a mixin call that never stops expanding itself, at that call, or unplaced until a call catches it. */
function mixinRecursionLimit(call: RecursiveCall | undefined, s: Session): JessError {
  return ERR.mixinRecursionLimit({
    ...(call === undefined ? {} : { node: call, ...callSiteLocation(call, s) }),
    meta: { name: call === undefined ? 'function' : callName(call), limit: MAX_MIXIN_DEPTH }
  });
}

/** The name a call is written with: `.m` of `.m()[r]`, `$f` of `$f()`. */
function callName(call: RecursiveCall): string {
  if (call.type !== 'Reference') {
    return call.name;
  }
  const base = call.base;
  return base.type === 'MixinCall' ? base.name : base.type === 'Lookup' ? base.raw : call.raw;
}

/**
 * The depth of the activation a call opens from `caller`, the frame the call is
 * evaluated in: one more than the caller's. A frame carries its activation's
 * depth down to everything evaluated in it, so the depth is how deeply the call
 * is nested, wherever its levels await; calls running side by side are each as
 * deep as their caller. One past {@link MAX_MIXIN_DEPTH} is
 * {@link mixinRecursionLimit} at `call`; without a `call` the error is
 * unplaced, and the call that catches it places it ({@link runawayMixinError}).
 */
export function activationDepth(caller: { readonly callDepth: number } | null, s: Session, call?: RecursiveCall): number {
  const depth = caller === null ? 1 : caller.callDepth + 1;
  if (depth > MAX_MIXIN_DEPTH) {
    throw mixinRecursionLimit(call, s);
  }
  return depth;
}

/**
 * The error a call that expands a body rethrows: a native stack overflow becomes the
 * recursion error at `call`, as does that error raised at a call the source
 * does not place (a mixin a reference or a variable names, `.m()[r]`, carries no
 * span of its own) when `call` is placed. Anything else passes through unchanged.
 *
 * The depth limit cannot stand in for this. The native stack is measured in
 * bytes, and what a level costs depends on the path through the walker (about
 * 12 frames for a plain self-call, about 25 through an at-rule body), on how
 * much of the code is optimized yet, and on the host's stack size and starting depth. A limit low
 * enough to fire first everywhere would also reject guarded recursion that
 * renders today. The innermost expansion with room to build the error reports
 * it; one without room overflows again, and the next one out does.
 */
export function runawayMixinError(error: unknown, call: RecursiveCall, s: Session): unknown {
  return isStackOverflow(error) || (isUnplacedRunaway(error) && sourceSpanOf(call) !== undefined) ? mixinRecursionLimit(call, s) : error;
}

/**
 * `result`, the expansion of `call`, with what it rejects with once it awaits
 * passed through {@link runawayMixinError} at `call`, as the call's own
 * `catch` passes what it throws before then.
 */
export function rejectedAt<T>(call: RecursiveCall, s: Session, result: MaybePromise<T>): MaybePromise<T> {
  if (!isThenable(result)) {
    return result;
  }
  return observed(result.then(undefined, (error: unknown) => {
    throw runawayMixinError(error, call, s);
  }));
}

function isUnplacedRunaway(error: unknown): boolean {
  return error instanceof JessError && error.code === 'eval/mixin-recursion-limit' && (error.node === undefined || sourceSpanOf(error.node) === undefined);
}

/**
 * V8 and JavaScriptCore raise a `RangeError`, SpiderMonkey an `InternalError`.
 * V8 raises a `SyntaxError` for a regular expression it runs out of stack
 * compiling, as building the error's message can.
 */
function isStackOverflow(error: unknown): boolean {
  return error instanceof RangeError
    ? error.message.startsWith('Maximum call stack size exceeded')
    : error instanceof SyntaxError
      ? error.message.startsWith('Invalid regular expression: ') && error.message.endsWith(': Stack overflow')
      : error instanceof Error && error.name === 'InternalError' && error.message === 'too much recursion';
}

/**
 * [partition] Work a body deferred past its parent's block, in order: the
 * children a collapsed rule writes after its own declarations.
 */
export interface Trailing {

  /** Ordered deferred containers plus existing trailing-leaf blocks. */
  trailing: Array<() => MaybePromise<void>>;

  /**
   * By `trailing` index, the call a deferred container was placed in; null until
   * one is placed inside a call ({@link queueTrailing}). It runs after that call
   * returned, so a runaway in it is reported at this call.
   */
  trailingWithin: Array<RecursiveCall | undefined> | null;
}

/**
 * [partition] Append one `trailing` entry and the call it was placed in. The
 * calls are kept packed beside the entries from the first one placed in a call
 * on; before that, none is.
 */
export function queueTrailing(p: Trailing, run: () => MaybePromise<void>, within: RecursiveCall | undefined): void {
  const at = p.trailing.push(run) - 1;
  let calls = p.trailingWithin;
  if (calls === null) {
    if (within === undefined) {
      return;
    }
    calls = p.trailingWithin = [];
    while (calls.length < at) {
      calls.push(undefined);
    }
  }
  calls.push(within);
}

/** [partition] Run `p.trailing` from `index` in order; a runaway in a deferred child is reported at the call it was placed in. */
export function runTrailing(p: Trailing, index: number, s: Session): MaybePromise<void> {
  for (let i = index; i < p.trailing.length; i++) {
    const within = p.trailingWithin === null ? undefined : p.trailingWithin[i];
    let emitted: MaybePromise<void>;
    try {
      emitted = p.trailing[i]!();
    } catch (error) {
      throw within === undefined ? error : runawayMixinError(error, within, s);
    }
    if (isThenable(emitted)) {
      return mapMaybe(within === undefined ? emitted : rejectedAt(within, s, emitted), () => runTrailing(p, i + 1, s));
    }
  }
}
