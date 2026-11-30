import { isThenable, type MaybePromise } from '@jesscss/awaitable-pipe';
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

/** The render-wide count of expansions open ({@link expanding}). */
interface ExpansionSession {
  readonly context: Context | undefined;
  mixinDepth: number;
}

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

/** The error for a mixin call that never stops expanding itself, at that call. */
function mixinRecursionLimit(call: RecursiveCall, s: { readonly context: Context | undefined }): JessError {
  return ERR.mixinRecursionLimit({
    node: call,
    ...callSiteLocation(call, s),
    meta: { name: callName(call), limit: MAX_MIXIN_DEPTH }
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
 * `run`, one expansion of `call` deeper. A nested expansion past
 * {@link MAX_MIXIN_DEPTH}, or a native stack overflow inside `run`, is
 * {@link mixinRecursionLimit} at `call`. A value-position call counts until the
 * value it yields is read, since that read is where it recurses.
 */
export function expanding<T>(s: ExpansionSession, call: RecursiveCall, run: () => MaybePromise<T>): MaybePromise<T> {
  enterExpansion(s, call);
  try {
    return leaveExpansion(s, run());
  } catch (error) {
    throw abandonExpansion(s, error, call);
  }
}

/**
 * Open one expansion of `call`, the first step of {@link expanding}, for a
 * caller that runs the expansion in its own frame: the native stack is the
 * limit a synchronous runaway meets first, and a frame per level lowers it.
 */
export function enterExpansion(s: ExpansionSession, call: RecursiveCall): void {
  if (s.mixinDepth >= MAX_MIXIN_DEPTH) {
    throw mixinRecursionLimit(call, s);
  }
  s.mixinDepth++;
}

/** Close the expansion {@link enterExpansion} opened, once `expanded` settles. */
export function leaveExpansion<T>(s: ExpansionSession, expanded: MaybePromise<T>): MaybePromise<T> {
  if (isThenable(expanded)) {
    return expanded.then(
      (value) => {
        s.mixinDepth--;
        return value;
      },
      (error: unknown) => {
        s.mixinDepth--;
        throw error;
      }
    );
  }
  s.mixinDepth--;
  return expanded;
}

/** Close the expansion {@link enterExpansion} opened when it throws, and the error to rethrow. */
export function abandonExpansion(s: ExpansionSession, error: unknown, call: RecursiveCall): unknown {
  s.mixinDepth--;
  return runawayMixinError(error, call, s);
}

/**
 * The error a mixin expansion rethrows: a native stack overflow becomes the
 * recursion error at `call`, as does that error raised at a call the source
 * does not place (a mixin a reference or a variable names, `.m()[r]`, carries no
 * span of its own) when `call` is placed. Anything else passes through unchanged.
 *
 * The depth limit cannot stand in for this. The native stack is measured in
 * bytes, and what a level costs depends on the path through the walker (about
 * 12 frames for a plain self-call, about 25 through an at-rule body, plus the
 * candidate lookup's walk over the open callers), on how much of the code is
 * optimized yet, and on the host's stack size and starting depth. A limit low
 * enough to fire first everywhere would also reject guarded recursion that
 * renders today. The innermost expansion with room to build the error reports
 * it; one without room overflows again, and the next one out does.
 */
function runawayMixinError(error: unknown, call: RecursiveCall, s: { readonly context: Context | undefined }): unknown {
  return isStackOverflow(error) || (isUnplacedRunaway(error) && sourceSpanOf(call) !== undefined) ? mixinRecursionLimit(call, s) : error;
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
