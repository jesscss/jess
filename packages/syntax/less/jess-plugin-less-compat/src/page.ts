import { isThenable } from '@jesscss/awaitable-pipe';
import { emitValue, makeAny, moduleFunctionResult, sniffLiteral, type Value, type ValueGroup } from '@jesscss/core/value';
import { checkedResult, nodeOf, valueOfNode, type NodeKinds } from './convert.js';
import { Node } from './value-nodes.js';

/**
 * A script module's own function called in a page as the compile calls it: over
 * the same nodes, its result read by the same code (ledger A4,
 * docs/architecture/core/spec/R8-browser-runtime.md). A generated module names
 * the kinds of value its functions are given, so it bundles no others.
 */
type ScriptFunction = (...args: unknown[]) => unknown;

export { anyKind, colorKind, dimensionKind, groupKind, listKind, quotedKind, textKind, wordKind } from './convert.js';

/** `name`, as the stylesheet calls the function: a minifier renames the function itself. */
function called(name: string, fn: ScriptFunction, args: readonly ValueGroup[], kinds: NodeKinds, read: (text: string) => Value): ValueGroup {
  const item = (value: ValueGroup): unknown => nodeOf(value, kinds, item, name);
  const raw = fn(...args.map(item));
  if (isThenable(raw)) {
    throw new TypeError(`${name}() is async, and a page cannot wait for it.`);
  }
  const refuse = (_node: unknown, what: string): never => {
    throw new TypeError(`${name}() returned ${what}.`);
  };
  return checkedResult(`${name}()`, () => moduleFunctionResult(raw, name, read, value => value instanceof Node ? valueOfNode(Object(value), { kinds, read, refuse }) : undefined));
}

/** The call's value, for a function, a condition or text to read. */
export const scriptValue = (name: string, fn: ScriptFunction, args: readonly ValueGroup[], kinds: NodeKinds): ValueGroup => called(name, fn, args, kinds, sniffLiteral);

/** The call's CSS, whose text needs no type. */
export const scriptText = (name: string, fn: ScriptFunction, args: readonly ValueGroup[], kinds: NodeKinds): string => emitValue(called(name, fn, args, kinds, text => makeAny(text.trim())));
