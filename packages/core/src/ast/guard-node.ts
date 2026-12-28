/*
 * The guard condition node and its factories. It imports only the node constructors,
 * so the parsers that build guards through `@jesscss/core/ast` do not load the guard
 * evaluator (`guard.ts`) and its value domain.
 */
import { GuardCallNode, GuardCompareNode, GuardDefaultNode, GuardLogicalNode, GuardNotNode, GuardValueNode } from './node-ctors.js';
import type { FunctionCall, ValueSlot } from './nodes.js';
import { NO_SPAN } from './provenance.js';

/**
 * A guard condition tree, evaluated to a boolean; one that nothing consumes is
 * written as the author wrote it (ledger J20).
 *
 * `cmp` and `match` are the SAME comparison in the two positions §4.2a
 * distinguishes, and carry the identical shape so they are one hidden class:
 *
 *  - `cmp` — VALUE position (`if(@a < @b, …)`, `$( … )`, `@if`). An ASSERTION:
 *    operands with no common ground raise, because "is a less than b" has no
 *    honest answer and `false` in both directions is a lie (§4.2).
 *  - `match` — GUARD position (`when ( … )`). A MATCH TEST: no common ground
 *    means this definition does not apply to these arguments, which IS an
 *    answer. `.m(1, true) when (@a < @b)` must not fail the compile.
 *
 * Which one a comparison is, is decided by the front end at PARSE time from the
 * position it was written in (§12.0 — lower to the `.jess` you want, then read
 * off the node). Nothing at eval time inspects context or a mode to choose.
 *
 * The facts the parser records so a written condition is written as authored
 * (ledger J20). Evaluation reads only `parens`, and every instance of a kind
 * carries them, so each kind keeps one hidden class:
 *
 *  - `parens` — how many paren groups the author wrote around exactly this
 *    condition: `((1 = 1) or 2)` gives the `or` none and its `cmp` one. They are
 *    paren groups for the math in the condition, except the outermost pair
 *    of each condition of a `when` guard (ledger V35).
 *  - `implied` — the comparison is a dialect's lowering of a bare operand
 *    (Less's `== true`, §4.4.2), not one the author wrote.
 *  - `word` — the `and` / `or` / `not` keyword as the author spelled it
 *    (`AND`; a keyword is ASCII case-insensitive, CSS Values 4 §6.1), or the
 *    keyword itself where a dialect lowers another spelling to it (Sass `!=`).
 *  - `gluedAt` — where that keyword starts when the author glued it to the
 *    group after it (`or(2)`, which CSS reads as one function token, CSS
 *    Syntax 3 §4.3.4), else `-1`: written so, it is written without a gap and
 *    warned about there (ledger N17).
 */
/*
 * `css` is a CSS `if()` test (css-values-5 §8.3: `supports()`, `media()`,
 * `style()`, or any other condition the browser answers when it computes the
 * value). Nothing decides it at compile time: an `IfValue` holding one keeps
 * the branches it cannot decide and writes them as a CSS `if()` (ledger P38).
 * It carries `truth`'s fields, so the two are one hidden class.
 */
export type GuardNode =
  | { readonly g: 'cmp'; readonly op: string; readonly left: ValueSlot; readonly right: ValueSlot; readonly implied: boolean; readonly parens: number }
  | { readonly g: 'match'; readonly op: string; readonly left: ValueSlot; readonly right: ValueSlot; readonly implied: boolean; readonly parens: number }
  | { readonly g: 'and'; readonly left: GuardNode; readonly right: GuardNode; readonly word: string; readonly gluedAt: number; readonly parens: number }
  | { readonly g: 'or'; readonly left: GuardNode; readonly right: GuardNode; readonly word: string; readonly gluedAt: number; readonly parens: number }
  | { readonly g: 'not'; readonly inner: GuardNode; readonly word: string; readonly gluedAt: number; readonly parens: number }
  | { readonly g: 'truth'; readonly value: ValueSlot; readonly parens: number }
  | { readonly g: 'css'; readonly value: ValueSlot; readonly parens: number }
  | { readonly g: 'call'; readonly name: string; readonly args: ValueSlot[]; readonly parens: number }
  | { readonly g: 'default'; readonly parens: number };

/*
 * Every guard is built here, through its shape's constructor (V8 invariant 12): a literal or
 * a spread of a guard would give its kind a second hidden class.
 */
export const guardCompare = <G extends 'cmp' | 'match'>(g: G, op: string, left: ValueSlot, right: ValueSlot, implied = false): Extract<GuardNode, { readonly g: G }> =>
  new GuardCompareNode(g, op, left, right, implied, 0);
export const guardLogical = <G extends 'and' | 'or'>(g: G, left: GuardNode, right: GuardNode, word: string, gluedAt = NO_SPAN): Extract<GuardNode, { readonly g: G }> =>
  new GuardLogicalNode(g, left, right, word, gluedAt, 0);
export const guardNot = (inner: GuardNode, word: string, gluedAt = NO_SPAN, parens = 0): GuardNode =>
  new GuardNotNode(inner, word, gluedAt, parens);
export const guardValue = <G extends 'truth' | 'css'>(g: G, value: ValueSlot, parens = 0): Extract<GuardNode, { readonly g: G }> =>
  new GuardValueNode(g, value, parens);
export const guardCall = (name: string, args: ValueSlot[], parens = 0): GuardNode => new GuardCallNode(name, args, parens);
export const guardDefault = (parens = 0): GuardNode => new GuardDefaultNode(parens);

/** `guard` with `parens` paren groups around it, through its constructor. */
export function withParens(guard: GuardNode, parens: number): GuardNode {
  switch (guard.g) {
    case 'cmp':
    case 'match':
      return new GuardCompareNode(guard.g, guard.op, guard.left, guard.right, guard.implied, parens);
    case 'and':
    case 'or':
      return new GuardLogicalNode(guard.g, guard.left, guard.right, guard.word, guard.gluedAt, parens);
    case 'not':
      return new GuardNotNode(guard.inner, guard.word, guard.gluedAt, parens);
    case 'truth':
    case 'css':
      return new GuardValueNode(guard.g, guard.value, parens);
    case 'call':
      return new GuardCallNode(guard.name, guard.args, parens);
    case 'default':
      return new GuardDefaultNode(parens);
  }
}

/** `guard` inside one more paren group the author wrote around it (same shape, so the same hidden class). */
export const inParens = (guard: GuardNode): GuardNode => withParens(guard, guard.parens + 1);

/** Whether a guard tree is CSS `if()` tests alone, joined by `and`, `or` and `not`: nothing in it is decided at compile time. */
export function onlyCssTests(node: GuardNode): boolean {
  switch (node.g) {
    case 'css':
      return true;
    case 'and':
    case 'or':
      return onlyCssTests(node.left) && onlyCssTests(node.right);
    case 'not':
      return onlyCssTests(node.inner);
    default:
      return false;
  }
}

/**
 * A CSS `if()` test call (css-values-5 §8.3 `<if-test>`): `media()`,
 * `supports()` or `style()`, any case. The browser answers it, so it is never
 * a call to a function of that name.
 */
export function isIfTestCall(value: ValueSlot): value is FunctionCall {
  if (!('type' in value) || value.type !== 'FunctionCall') {
    return false;
  }
  const name = value.name.toLowerCase();
  return name === 'media' || name === 'supports' || name === 'style';
}

/** Whether an `if()` of these branches is a CSS `if()`: it holds a CSS test, or only `else` branches. */
export const isCssIf = (branches: ReadonlyArray<{ readonly guard: GuardNode | null }>): boolean =>
  branches.some(({ guard }) => guard !== null && hasCssTest(guard)) || branches.every(({ guard }) => guard === null);

/** Whether a guard tree holds a CSS `if()` test, which leaves it undecided at compile time. */
export function hasCssTest(node: GuardNode): boolean {
  switch (node.g) {
    case 'css':
      return true;
    case 'and':
    case 'or':
      return hasCssTest(node.left) || hasCssTest(node.right);
    case 'not':
      return hasCssTest(node.inner);
    default:
      return false;
  }
}
