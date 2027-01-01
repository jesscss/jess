/**
 * CSS grammar reducer helpers, hoisted out of `css-parser/src/grammar.ts`.
 *
 * These are the module-private helpers the CSS grammar's `node(...)` reducers
 * call — token readers, node-shape guards, and the selector/value/statement
 * folders. They lived inside `grammar.ts` as free module scope, which is fine
 * for a standalone `composeLeaf(...)` grammar but not for a COMPOSABLE base: the
 * parseman compose analyzer can only carry a reducer across a package boundary
 * (into a dialect's fused module) when every name the reducer reads has import
 * provenance. A free module-private helper has none, so `compose([rules(css)])`
 * refused (`unsupported binding(s): tokenText`). Hoisting them here — the module
 * every dialect grammar already imports its AST constructors from — gives each
 * one a resolvable import, and the analyzer re-emits those imports verbatim into
 * the composing dialect.
 *
 * These are CSS's grammar reducers specifically (not the byte-identical
 * cross-dialect set that lives in `grammar-helpers.ts`); a dialect that composes
 * the CSS base inherits them through the base rather than redeclaring them.
 */
import {
  anPlusB,
  any,
  branch,
  block,
  cssBaseMathOutsideParens,
  interpolation,
  keyword,
  funcCall,
  interpolatedSimpleSelector,
  list,
  operation,
  pseudoSelector,
  selectorBranchCanonical,
  selectorBranchHasInterp,
  simpleSelector,
  spaced,
  compoundSelectorOf,
  selist,
  withFields
} from './nodes.js';
import { generalEnclosedSourceOf, sourceEndOf, sourceStartOf, valueLayoutOf, withGeneralEnclosedSource, withGeneralEnclosedTemplate, withGluedKeywordSpan, withValueLayout } from './provenance.js';
import { walkAuthoredValue } from './traversal.js';
import { isForBinding, isToken, semanticGapText, sourceFromState } from './grammar-helpers.js';
import type {
  AnPlusB,
  Any,
  AnonymousMixin,
  CompoundSelector,
  Block,
  Branch,
  Declaration,
  ExtendInstruction,
  For,
  ForBinding,
  FunctionCall,
  If,
  Interpolation,
  Keyword,
  List,
  MixinCall,
  MixinDefinition,
  Param,
  Quoted,
  Reference,
  Ruleset,
  SelectorBranch,
  SelectorList,
  SelectorTerm,
  SimpleSelector,
  SimpleToken,
  Statement,
  StyleImport,
  Stylesheet,
  Url,
  ValueNode,
  ValueSlot,
  VariableDeclaration,
  While
} from './nodes.js';
import type { AtRuleBlock, AtRuleStatement, UnknownAtRuleBlock } from './at-rule.js';
import type { AstSourceSpan } from './provenance.js';
import type { Token } from './grammar-helpers.js';
import type { GuardNode } from './guard.js';

/** The reducer field bag parseman hands a `build(children, fields, span)`. */
type FieldCapture = { readonly value: unknown; readonly span?: { readonly start: number; readonly end: number } };
type ReducerFields = Record<string, FieldCapture | ReadonlyArray<FieldCapture>>;

export function tokenText(child: unknown): string {
  if (typeof child === 'string') {
    return child;
  }
  if (typeof child === 'object' && child !== null && 'value' in child && typeof child.value === 'string') {
    return child.value;
  }
  throw new Error('CSS AST grammar lost a required token');
}

/*
 * Re-join the parts of a structured opaque at-rule body into the exact bytes
 * the flat capture used to hand over. The parts nest (a `{ … }` group is an
 * array), so this recurses; nothing is trimmed, re-spaced, or re-ordered,
 * which is what makes `rawBody` — and therefore the serialized output — the
 * same string it was before the body gained an interior.
 */
export function unknownBodyText(children: readonly unknown[]): string {
  let text = '';
  for (const child of children) {
    text += Array.isArray(child) ? unknownBodyText(child) : tokenText(child);
  }
  return text;
}

export function functionOpenName(child: unknown): string {
  const value = tokenText(child);
  return value.endsWith('(') ? value.slice(0, -1) : value;
}

export function authoredText(child: unknown): string {
  if (child === undefined || child === null) {
    return '';
  }
  return Array.isArray(child) ? child.map(authoredText).join('') : tokenText(child);
}

export function authoredSeparators(fields: ReducerFields | undefined): string[] {
  const capture = fields?.separator;
  if (capture === undefined) {
    return [];
  }
  const captures = Array.isArray(capture) ? capture : [capture];
  return captures.map(item => authoredText(item.value));
}

export function withAuthoredSeparators<T extends object>(value: T, fields: ReducerFields | undefined, expected: number): T {
  const separators = authoredSeparators(fields);
  return separators.length === expected
    ? withValueLayout(
        value,
        separators
      )
    : value;
}

/*
 * A dialect's keyword argument (Less `@name: value`), reduced to a call
 * argument: an object carrying a value node but no node type of its own.
 */
function isKeywordArgument(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && !('type' in value) && 'value' in value && typeof value.value === 'object';
}

/*
 * Split an argument list's children into its `;` groups, in one walk over the
 * grammar's own tokens. A comment is one whole trivia token, so a `;` inside
 * one is never read as a separator, and a value is checked first, so a value
 * node is never read as punctuation. Only children in `[from, to)` are read,
 * so a call can leave out its opener and `)`.
 *
 * - `segments`: the values of each group (empty where the author wrote none).
 * - `separators`: each `;`'s authored run — the padding before it (its left
 *   argument's gap), the `;`, and the padding after it.
 * - `commas`: per group, the authored run between each two comma-separated
 *   values — the left argument's gap, the `,`, and the padding after it.
 * - `branches`: a group whose first value is followed by a `:` terminal is a
 *   BRANCH (ledger P38); the run across its `:` is not a comma boundary.
 */
function splitArguments(children: readonly unknown[], from: number, to: number): { segments: ValueSlot[][]; separators: string[]; commas: string[][]; branches: boolean[] } {
  const segments: ValueSlot[][] = [[]];
  const separators: string[] = [];
  const commas: string[][] = [[]];
  const branches: boolean[] = [false];
  let padding = '';
  let afterDelimiter = false;
  for (let index = from; index < to; index++) {
    const child = children[index];
    if (isValueSlotValue(child)) {
      const segment = segments[segments.length - 1]!;
      if (afterDelimiter) {
        separators[separators.length - 1] += padding;
        afterDelimiter = false;
      } else if (segment.length > 0 && !(branches[branches.length - 1] === true && segment.length === 1)) {
        commas[commas.length - 1]!.push(padding);
      }
      padding = '';
      segment.push(child);
    } else if (isKeywordArgument(child)) {
      throw new SyntaxError('A keyword argument cannot be part of a branch list or a `;` group.');
    } else if (isTerminalText(child)) {
      const text = tokenText(child);
      if (text === ';') {
        separators.push(padding + text);
        padding = '';
        afterDelimiter = true;
        segments.push([]);
        commas.push([]);
        branches.push(false);
      } else {
        if (text === ':' && segments[segments.length - 1]!.length === 1) {
          branches[branches.length - 1] = true;
        }
        padding += text;
      }
    }
  }
  if (afterDelimiter) {
    separators[separators.length - 1] += padding;
  }
  return { segments, separators, commas, branches };
}

/*
 * The arguments of a call whose body holds no `;` and no branch `:` — nearly
 * every call — in the walk `splitArguments` makes, without its per-group
 * bookkeeping: the values, and the authored run between each two as layout.
 * An open branch is only ever built after a `:` among these same children, so
 * no branch list is missed. `undefined` sends the call to the general reading.
 */
function plainCallArguments(children: readonly unknown[]): ValueSlot[] | undefined {
  const args: ValueSlot[] = [];
  const commas: string[] = [];
  let padding = '';
  for (let index = 1; index < children.length - 1; index++) {
    const child = children[index];
    if (isValueSlotValue(child)) {
      if (args.length > 0) {
        commas.push(padding);
      }
      padding = '';
      args.push(child);
    } else if (isKeywordArgument(child)) {
      return undefined;
    } else if (isTerminalText(child)) {
      const text = tokenText(child);
      if (text === ';' || text === ':') {
        return undefined;
      }
      padding += text;
    }
  }
  return withLayoutWhenComplete(args, commas, Math.max(0, args.length - 1));
}

/** Record `separators` as `value`'s layout when there is one per boundary. */
function withLayoutWhenComplete<T extends object>(value: T, separators: readonly string[], expected: number): T {
  return separators.length === expected ? withValueLayout(value, separators) : value;
}

/**
 * A generic call's reduction. Without a `;` the arguments are the comma run,
 * with its authored separator layout — or, left-factored on a first condition
 * followed by a `:`, one branch-list argument. With a `;` (`foo(a; b)`) the
 * body is ONE argument, the `;` List of its groups, so the call carries the
 * separator it was written with instead of a comma it was not.
 */
export function semicolonGroupedCall(children: readonly unknown[]): FunctionCall {
  const name = functionOpenName(children[0]);
  const plain = plainCallArguments(children);
  if (plain !== undefined) {
    return funcCall(name, plain);
  }
  const { segments, separators, commas, branches } = splitArguments(children, 1, children.length - 1);
  if (segments.length === 1) {
    const args = segments[0]!;
    const branchList = args.length === 2 ? withFirstBranchCondition(args[0]!, args[1]!) : undefined;
    if (branchList !== undefined) {
      return funcCall(name, [branchList]);
    }
    return funcCall(name, withLayoutWhenComplete(args, commas[0]!, Math.max(0, args.length - 1)));
  }
  const groups = semicolonGroups(segments, commas, branches);
  return funcCall(name, [withLayoutWhenComplete(list(groups, ';'), separators, groups.length - 1)]);
}

/**
 * A var() fallback's function call (the permissive fallback reading). Without a
 * `;` or a branch its items are the call's arguments as they always were, an
 * empty item kept as the empty `Any`. A branch (ledger P38) is the same
 * `Branch` a generic call builds — one branch is the call's one argument — and
 * with a `;` (`foo(a; b)`) the body is ONE argument, the `;` List of its
 * groups, as a generic call's is.
 */
export function fallbackCall(children: readonly unknown[]): FunctionCall {
  const name = functionOpenName(children[0]);
  const { segments, separators, commas, branches } = splitArguments(children, 1, children.length - 1);
  if (segments.length === 1 && branches[0] !== true) {
    return funcCall(name, segments[0]!);
  }
  const groups = semicolonGroups(segments, commas, branches);
  return funcCall(name, [groups.length === 1 ? groups[0]! : withLayoutWhenComplete(list(groups, ';'), separators, groups.length - 1)]);
}

/**
 * A branch list after its first condition and colon (ledger P38): the first
 * branch's value — the branch still waiting for that condition, which the
 * call's reducer supplies through {@link withFirstBranchCondition} — then each
 * later `;` group, a `Branch` when its first value is followed by a `:`,
 * else a plain group. One group is the branch itself; several (or one with the
 * spec's trailing `;`, kept as an empty slot) are the `;` List they were
 * written as, with each `;`'s authored run as layout.
 */
export function branchRest(children: readonly unknown[]): ValueSlot {
  const { segments, separators, commas, branches } = splitArguments(children, 0, children.length);
  const groups = semicolonGroups(segments, commas, branches);
  const first = branch([], groups[0]!);
  if (groups.length === 1) {
    return first;
  }
  groups[0] = first;
  return withLayoutWhenComplete(list(groups, ';'), separators, groups.length - 1);
}

/* Is this the first branch of a `BranchRest`, still without its condition? */
function isOpenBranch(value: ValueSlot | undefined): value is Branch {
  return value !== undefined && !isValueSlotArray(value) && value.type === 'Branch'
    && isValueSlotArray(value.condition) && value.condition.length === 0;
}

/**
 * Give a branch list its first condition. A call body left-factored on its
 * first argument reduces to the two arguments `condition, rest`, where `rest`
 * is a {@link branchRest} result; this returns the one branch-list argument,
 * or `undefined` when they are not that shape. A parsed condition is never
 * empty, so an empty one only ever marks the branch awaiting it.
 */
export function withFirstBranchCondition(condition: ValueSlot, rest: ValueSlot): ValueSlot | undefined {
  if (isOpenBranch(rest)) {
    return branch(condition, rest.value);
  }
  if (!isValueSlotArray(rest) && rest.type === 'List' && rest.sep === ';' && isOpenBranch(rest.value[0])) {
    const groups = [branch(condition, rest.value[0].value), ...rest.value.slice(1)];
    const layout = valueLayoutOf(rest);
    return layout === undefined ? list(groups, ';') : withValueLayout(list(groups, ';'), layout);
  }
  return undefined;
}

/*
 * An `<if-test>` call (`media(…)`, `supports(…)`, `style(…)`): the opener the
 * value dispatch read and its one argument, the contents between the call's
 * parentheses. Empty contents are no argument.
 */
export function ifTestCall(children: readonly unknown[]): FunctionCall {
  const argument = generalEnclosedArgument(children.slice(1));
  return funcCall(functionOpenName(children[0]), argument === undefined ? [] : [argument]);
}

/*
 * The contents of a parenthesized query or `<general-enclosed>`, in order, as
 * one sequence: values; a feature name (the string a `Property` reduces to)
 * as a keyword; the words `not`/`and`/`or` as keywords; and any other token
 * (a comparison, `:`, `/`, `!`, `;`) as its authored delimiter. A top-level
 * comma makes it a comma `List` of such sequences, and an empty item between
 * commas is the empty slot. The group's own parentheses are not contents.
 */
export function generalEnclosedArgument(children: readonly unknown[]): ValueNode | undefined {
  const items: ValueSlot[] = [];
  let parts: ValueNode[] = [];
  let commas = 0;
  const flush = (): void => {
    items.push(parts.length === 1 ? parts[0]! : parts.length === 0 ? [] : spaced(parts));
    parts = [];
  };
  for (const child of children) {
    if (isCommaList(child)) {
      child.value.forEach((item, index) => {
        if (index > 0) {
          commas++;
          flush();
        }
        parts.push(...slotParts(item));
      });
    } else if (isValueSlotValue(child)) {
      parts.push(...slotParts(child));
    } else if (typeof child === 'string') {
      parts.push(keyword(child));
    } else if (isTerminalText(child)) {
      const text = tokenText(child);
      if (text === ',') {
        commas++;
        flush();
      } else if (/^(?:not|and|or)$/i.test(text)) {
        parts.push(keyword(text));
      } else if (text !== '(' && text !== ')') {
        parts.push(any(text));
      }
    }
  }
  if (commas === 0) {
    return parts.length === 0 ? undefined : parts.length === 1 ? parts[0]! : spaced(parts);
  }
  flush();
  return list(items, ',');
}

/*
 * The `<ident> : <declaration-value>` of `supports()`: the name alone, or the
 * `:` Operation over its value list (a multi-part value is one sequence), as
 * Less's supports declaration builds it. A colon with no value is
 * `<general-enclosed>`.
 */
export function supportsDeclaration(children: readonly unknown[]): ValueNode {
  const name = keyword(tokenText(children[0]));
  if (children.length === 1) {
    return name;
  }
  const value = children.find(isValueSlotValue);
  if (value === undefined) {
    return generalEnclosedSequence(children);
  }
  const parts = slotParts(value);
  return operation(':', name, parts.length === 1 ? parts[0]! : spaced(parts), false, cssBaseMathOutsideParens(':'));
}

function isCommaList(value: unknown): value is List {
  return isNodeType(value, 'List') && 'sep' in value && value.sep === ',';
}

/*
 * A style query's `<style-feature>`: the custom property alone, or it, `:`,
 * and its uncomputed value — the same Operation a Less style query builds.
 */
export function styleFeature(children: readonly unknown[]): ValueNode {
  const [name, value] = children.filter(isValue);
  return value === undefined
    ? name!
    : operation(':', name!, value, false, cssBaseMathOutsideParens(':'));
}

/*
 * A function-form or parenthesized `<general-enclosed>`: its grammar-owned
 * content is one `Interpolation`; a leading opener makes it a call.
 */
export function enclosedCall(children: readonly unknown[], span: AstSourceSpan, state: unknown): ValueNode {
  const content = children.find((child): child is Interpolation => isNodeType(
    child,
    'Interpolation'
  ));
  if (content === undefined) {
    throw new TypeError('CSS general-enclosed lost its grammar-owned content.');
  }
  const head = children[0];
  return generalEnclosedGroup(isTerminalText(head) && tokenText(head) !== '('
    ? funcCall(
        functionOpenName(head),
        [content]
      )
    : block(content), span, state);
}

/*
 * The value each `;` group reduces to: nothing is the empty slot `[]`, one
 * argument is itself, and several are the comma `List` they were written as,
 * carrying that group's authored comma runs. A branch group is a `Branch` of
 * its first value (the condition) and the rest (the value, reduced the same
 * way).
 */
function semicolonGroups(segments: readonly ValueSlot[][], commas: readonly string[][], branches: readonly boolean[]): ValueSlot[] {
  const commaRun = (values: readonly ValueSlot[], layout: readonly string[]): ValueSlot => {
    if (values.length === 0) {
      return [];
    }
    if (values.length === 1) {
      return values[0]!;
    }
    return withLayoutWhenComplete(list([...values], ','), layout, values.length - 1);
  };
  return segments.map((group, index) => (branches[index] === true
    ? branch(group[0]!, commaRun(group.slice(1), commas[index]!))
    : commaRun(group, commas[index]!)));
}

/**
 * A parenthesized group that may hold `;`-separated parts (a `var()` fallback
 * `(a; b)`). Without a `;` it is the one value it always was; with one it is the
 * `;` List of its parts, an empty part as the empty slot `[]`.
 */
export function parenGroupBlock(children: readonly unknown[]): Block {
  const { segments, separators } = splitArguments(children, 1, children.length - 1);
  if (segments.length === 1) {
    return block(segments[0]![0] ?? any(''));
  }
  const parts = segments.map(segment => segment[0] ?? []);
  return block(withLayoutWhenComplete(list(parts, ';'), separators, parts.length - 1));
}

export function sourceText(child: unknown): string {
  if (typeof child === 'object' && child !== null && 'raw' in child && typeof child.raw === 'string') {
    return child.raw;
  }
  return tokenText(child);
}

/*
 * A per-node trivia entry is `[start, end, insertIndex]`, plus a trailing
 * kind index once the scope's arms are labeled. Every CSS trivia scope is
 * `classifiedTrivia()`, so the stride is four and the raw-child insertion
 * boundary sits at offset two. Reading it at the unlabeled stride would treat
 * source offsets as child indices and silently drop prelude gaps.
 */
const CSS_NODE_TRIVIA_STRIDE = 4;

/**
 * The children with a `' '` wherever trivia separated two of them (or led or
 * trailed them). The gap stands for whatever whitespace or comment was there:
 * one space, never the trivia's own bytes, which stay in the trivia index.
 */
export function withTriviaGaps(children: readonly unknown[], triviaLog: readonly number[]): readonly unknown[] {
  if (triviaLog.length === 0) {
    return children;
  }
  const gapped: unknown[] = [];
  let entry = 2;
  for (let index = 0; index <= children.length; index++) {
    entry = skipGapAt(triviaLog, entry, index);
    if (entry < 0) {
      gapped.push(' ');
      entry = -entry;
    }
    if (index < children.length) {
      gapped.push(children[index]);
    }
  }
  return gapped;
}

/**
 * The trivia log's insertion indices only grow, so the gaps are read with one
 * cursor: past every entry at `index`, negated when there was one.
 */
function skipGapAt(triviaLog: readonly number[], entry: number, index: number): number {
  if (entry >= triviaLog.length || triviaLog[entry] !== index) {
    return entry;
  }
  let next = entry;
  while (next < triviaLog.length && triviaLog[next] === index) {
    next += CSS_NODE_TRIVIA_STRIDE;
  }
  return -next;
}

/** {@link withTriviaGaps} as the joined source text, without the gapped array. */
function textWithTriviaGaps(children: readonly unknown[], triviaLog: readonly number[]): string {
  let text = '';
  let entry = 2;
  for (let index = 0; index <= children.length; index++) {
    entry = skipGapAt(triviaLog, entry, index);
    if (entry < 0) {
      text += ' ';
      entry = -entry;
    }
    if (index < children.length) {
      text += sourceText(children[index]);
    }
  }
  return text;
}

export function semanticTextWithTriviaGaps(children: readonly unknown[], triviaLog: readonly number[]): string {
  return semanticGapText(textWithTriviaGaps(children, triviaLog));
}

/** Whether the source holds a block comment's opener at `at`. */
const isBlockCommentAt = (source: string, at: number): boolean =>
  source.charCodeAt(at) === 0x2f && source.charCodeAt(at + 1) === 0x2a;

/**
 * The authored trivia a node's log records before raw child `insertIndex`, as the
 * layout of a list keeps it: when the run holds a block comment, each comment with
 * the whitespace either side of it; with none, the run whole where it
 * breaks a line; otherwise nothing. A `//` comment stays in the layout, and the replay that
 * writes CSS drops it with its line (`replayedRun`). An entry is classified by its own bytes (`/*` opens a block comment), so
 * any dialect's trivia scope reads the same. A caller reading the log in order
 * passes `from`, an entry at or before the run, so the read starts there.
 */
export function triviaTextAt(triviaLog: readonly number[], source: string, insertIndex: number, from = 0): string {
  return triviaRunText(triviaLog, source, triviaEntryAt(triviaLog, from, insertIndex), insertIndex);
}

/** The first log entry from `from` whose insert index is at least `insertIndex`: the indices never decrease. */
function triviaEntryAt(triviaLog: readonly number[], from: number, insertIndex: number): number {
  let entry = from;
  while (entry < triviaLog.length && triviaLog[entry + 2]! < insertIndex) {
    entry += CSS_NODE_TRIVIA_STRIDE;
  }
  return entry;
}

/** {@link triviaTextAt} for the run of entries that starts at `first`. */
function triviaRunText(triviaLog: readonly number[], source: string, first: number, insertIndex: number): string {
  let end = first;
  let hasBlockComment = false;
  let hasLineBreak = false;
  for (; end < triviaLog.length && triviaLog[end + 2] === insertIndex; end += CSS_NODE_TRIVIA_STRIDE) {
    if (isBlockCommentAt(source, triviaLog[end]!)) {
      hasBlockComment = true;
    } else if (!hasLineBreak) {
      for (let at = triviaLog[end]!, stop = triviaLog[end + 1]!; at < stop; at++) {
        const code = source.charCodeAt(at);
        if (code === 0x0a || code === 0x0d) {
          hasLineBreak = true;
          break;
        }
      }
    }
  }
  if (!hasBlockComment && !hasLineBreak) {
    return '';
  }
  let text = '';
  for (let entry = first; entry < end; entry += CSS_NODE_TRIVIA_STRIDE) {
    const start = triviaLog[entry]!;
    if (!hasBlockComment || isBlockCommentAt(source, start) || source.startsWith('//', start)
      || (entry > first && (isBlockCommentAt(source, triviaLog[entry - CSS_NODE_TRIVIA_STRIDE]!) || source.startsWith('//', triviaLog[entry - CSS_NODE_TRIVIA_STRIDE])))
      || (entry + CSS_NODE_TRIVIA_STRIDE < end && (isBlockCommentAt(source, triviaLog[entry + CSS_NODE_TRIVIA_STRIDE]!) || source.startsWith('//', triviaLog[entry + CSS_NODE_TRIVIA_STRIDE])))) {
      text += source.slice(start, triviaLog[entry + 1]);
    }
  }
  return text;
}

/**
 * A comma list whose layout keeps the comments written either side of each comma
 * (`screen /* a *\/, /* b *\/ print`). Its separator field captures the `,` and the
 * whitespace after it; ambient trivia took the comments, so they are read from the
 * node's trivia log: the run that ends where a separator starts and the run that
 * starts where it ends. Placing them by source offset needs no raw children, so a
 * reducer that leaves `rawChildren` unread does not pay for that capture tier.
 * A list whose separators cannot all be placed keeps the plain `, ` glue.
 */
export function commaListWithComments<T extends ValueSlot>(
  children: readonly unknown[],
  fields: ReducerFields | undefined,
  triviaLog: readonly number[],
  state: unknown,
  pick: (child: unknown) => child is T
): T | List {
  const values = children.filter(pick);
  if (values.length === 1) {
    return values[0]!;
  }
  const result = list(values, ',');
  const capture = fields?.separator;
  const captures = capture === undefined ? [] : Array.isArray(capture) ? capture : [capture];
  const source = sourceFromState(state);
  if (source === undefined || captures.length !== values.length - 1) {
    return result;
  }
  const layout: string[] = [];

  /* Log entries are in source order, so one cursor reads every separator's trivia. */
  let from = 0;
  for (const { value, span } of captures) {
    if (span === undefined) {
      return result;
    }
    let entry = from;
    while (entry < triviaLog.length && triviaLog[entry]! < span.start) {
      entry += CSS_NODE_TRIVIA_STRIDE;
    }
    const last = entry - CSS_NODE_TRIVIA_STRIDE;
    const before = last >= from && triviaLog[last + 1] === span.start
      ? triviaRunText(triviaLog, source, triviaEntryAt(triviaLog, from, triviaLog[last + 2]!), triviaLog[last + 2]!)
      : '';
    const after = entry < triviaLog.length && triviaLog[entry] === span.end
      ? triviaRunText(triviaLog, source, entry, triviaLog[entry + 2]!)
      : '';
    layout.push(before + authoredText(value) + after);
    from = entry;
  }
  return withValueLayout(result, layout);
}

/**
 * An attribute selector keeps its authored whitespace (ledger O7): the tokens
 * as written, and one space wherever the author put whitespace or a comment
 * between two of them — `[ href = "x" i ]`, `[href="x" i]` and `[href="x"i]`
 * each keep their own spelling. The tokenizer already separates an unquoted
 * value from its flag only where trivia does, so no space is ever invented.
 */
export function attributeSelectorFrom(children: readonly unknown[], triviaLog: readonly number[]): SimpleSelector {
  if (!children.some(child => selectorTemplate(child) !== null)) {
    return simpleSelector(textWithTriviaGaps(children, triviaLog));
  }

  // A dialect's interpolating slot (SCSS `#{…}`): the rest stays literal text.
  return interpolatedSimpleSelector(interpolationFromTemplateChildren(
    withTriviaGaps(children, triviaLog).map(part => selectorTemplate(part) ?? { value: sourceText(part) })
  ));
}

/**
 * The template a selector child splices: an interpolation, or an interpolating
 * string (SCSS `[a="#{$x}"]`, Less `:lang("@{l}")`), whose quotes are selector
 * syntax and so splice around its content.
 */
function selectorTemplate(child: unknown): Interpolation | null {
  if (isInterpolation(child)) {
    return child;
  }
  return isQuoted(child) && child.interp !== null
    ? interpolation([{ lit: child.quote }, ...child.interp.parts, { lit: child.quote }])
    : null;
}

export function isNodeType<T extends string>(value: unknown, type: T): value is { readonly type: T } {
  return typeof value === 'object' && value !== null && 'type' in value && value.type === type;
}

/**
 * A value a parser reduced, by the constructor-written `type`. A comment and a nested property
 * block are `ValueNode`s no value position holds, so they are not.
 */
export function isValueNode(value: unknown): value is ValueNode {
  if (typeof value !== 'object' || value === null || !('type' in value)) {
    return false;
  }
  switch (value.type) {
    case 'Keyword':
    case 'Null':
    case 'Color':
    case 'Dimension':
    case 'Url':
    case 'JavaScript':
    case 'FunctionCall':
    case 'Sequence':
    case 'List':
    case 'Operation':
    case 'Condition':
    case 'Block':
    case 'Branch':
    case 'Expression':
    case 'Lookup':
    case 'Reference':
    case 'Interpolation':
    case 'Important':
    case 'SelectorCapture':
    case 'AnonymousMixin':
    case 'Collection':
    case 'IfValue':
    case 'Range':
    case 'Quoted':
    case 'Any':
      return true;
    default:
      return false;
  }
}

export function isSimple(value: unknown): value is SimpleSelector {
  return isNodeType(
    value,
    'SimpleSelector'
  );
}

/*
 * The selector-family guards check the constructor-written `type` in one call,
 * rather than one `isNodeType` call per member: the parsers run them on every
 * selector part.
 */
export function isSimpleToken(value: unknown): value is SimpleToken {
  return typeof value === 'object' && value !== null && 'type' in value
    && (value.type === 'SimpleSelector' || value.type === 'PseudoSelector');
}

/*
 * Selector-function pseudos whose argument is retained as a structured
 * `SelectorList` (P0): the logical combinations and the shadow-tree
 * `:host()` / `:host-context()` / `::slotted()`. Gated on the pseudo NAME
 * (lowercased, colon-stripped), never on colon count. `crossable` (a narrower
 * set) is decided in core, so the shadow-tree pseudos stay sealed to extend.
 */
export const STRUCTURED_PSEUDOS = new Set(['is', 'where', 'not', 'has', 'matches', 'host', 'host-context', 'slotted']);

/**
 * A reduced `:nth-*()` argument: its `An+B` and, on the child-indexed pseudos,
 * the `of S` selector list (Selectors-4 §6.6.2).
 */
export interface NthArgument {
  readonly nth: AnPlusB;
  readonly of: SelectorList | null;
}

/** An `:nth-*()` argument from its `An+B` and its `of S` list. */
export function nthArgument(nth: AnPlusB, of: SelectorList | null = null): NthArgument {
  return { nth, of };
}

/** The `<an+b>` fact a grammar recognized (css-syntax-3 §6.1). */
export function anPlusBFrom(child: unknown): AnPlusB {
  return anPlusB(tokenText(child));
}

export function isAnPlusB(value: unknown): value is AnPlusB {
  return isNodeType(
    value,
    'AnPlusB'
  );
}

export function isNthArgument(value: unknown): value is NthArgument {
  return typeof value === 'object' && value !== null && 'nth' in value && 'of' in value;
}

/**
 * The structured pseudo a functional pseudo's reduced argument makes, or
 * `null` when the argument has no structure of its own (an opaque or
 * malformed one, which the caller keeps as text): an `:nth-*()` `An+B`, a
 * `:lang()` range list, a `:dir()` direction, or a selector-function pseudo's
 * selector list. A `:lang()` range that interpolates leaves the argument a
 * template, so the pseudo is an interpolated selector like any other whose
 * bytes do not exist until evaluation.
 */
export function structuredPseudoFrom(head: string, name: string, arg: unknown): SimpleToken | null {
  if (isNthArgument(arg)) {
    return pseudoSelector(head, arg.of, null, null, arg.nth);
  }
  if (isList(arg) || isKeyword(arg)) {
    return pseudoSelector(head, null, null, null, arg);
  }
  if (isInterpolation(arg)) {
    return interpolatedSimpleSelector(interpolationFromTemplateChildren([{ value: `${head}(` }, arg, { value: ')' }]));
  }

  // An interpolated member has no text until evaluation, so its list stays structured whatever the pseudo.
  if (isSelectorList(arg) && (STRUCTURED_PSEUDOS.has(name.toLowerCase()) || arg.selectors.some(selectorBranchHasInterp))) {
    return pseudoSelector(head, arg);
  }
  return null;
}

/**
 * The structured pseudo of a dialect's glued `:name(` opener and its reduced
 * argument, for a pseudo whose argument grammar admits only structured shapes.
 */
export function requireStructuredPseudo(children: readonly unknown[]): SimpleToken {
  const head = tokenText(children[0]).slice(0, -1);
  const pseudo = structuredPseudoFrom(head, head.slice(head.startsWith('::') ? 2 : 1), children[1]);
  if (pseudo === null) {
    throw new TypeError('A structured pseudo lost its argument.');
  }
  return pseudo;
}

/**
 * A `:lang()` argument (Selectors-4 §7.2) from its `range` fields: identifiers
 * and strings in a comma `List`. A dialect string that interpolates makes the
 * whole argument a template, its ranges `, `-joined.
 */
export function languageRangeList(fields: ReducerFields | undefined): List | Interpolation {
  const capture = fields?.range;
  const captures = capture === undefined ? [] : Array.isArray(capture) ? capture : [capture];
  const ranges: Array<Keyword | Quoted | Interpolation> = [];
  let interpolated = false;
  for (const { value } of captures) {
    const template = selectorTemplate(value);
    if (template !== null) {
      interpolated = true;
      ranges.push(template);
    } else {
      ranges.push(isQuoted(value) ? value : keyword(tokenText(value)));
    }
  }
  if (!interpolated) {
    return list(ranges, ',');
  }
  const template: unknown[] = [];
  for (const range of ranges) {
    if (template.length > 0) {
      template.push({ value: ', ' });
    }
    template.push(range.type === 'Interpolation' ? range : { value: range.raw });
  }
  return interpolationFromTemplateChildren(template);
}

/** A `:dir()` argument (Selectors-4 §7.1): its `direction` field as a `Keyword`. */
export function directionKeyword(fields: ReducerFields | undefined): Keyword {
  const capture = fields?.direction;
  if (capture === undefined || !('value' in capture)) {
    throw new TypeError('A :dir() argument lost its direction.');
  }
  return keyword(tokenText(capture.value));
}

export function isCompound(value: unknown): value is CompoundSelector {
  return isNodeType(
    value,
    'CompoundSelector'
  );
}

export function isSelectorTerm(value: unknown): value is SelectorTerm {
  return typeof value === 'object' && value !== null && 'type' in value
    && (value.type === 'SimpleSelector' || value.type === 'PseudoSelector' || value.type === 'CompoundSelector');
}

/** The selector term the tokens spell: a lone token stays direct, adjacent tokens form a compound. */
export const selectorTermFromTokens = (tokens: readonly SimpleToken[]): SelectorTerm =>
  tokens[1] === undefined ? tokens[0]! : compoundSelectorOf([tokens[0]!, tokens[1], ...tokens.slice(2)]);

export function isComplex(value: unknown): value is Extract<SelectorBranch, { readonly type: 'ComplexSelector' }> {
  return isNodeType(
    value,
    'ComplexSelector'
  );
}

export function isRelative(value: unknown): value is Extract<SelectorBranch, { readonly type: 'RelativeSelector' }> {
  return isNodeType(
    value,
    'RelativeSelector'
  );
}

export function isSelectorBranch(value: unknown): value is SelectorBranch {
  return typeof value === 'object' && value !== null && 'type' in value
    && (value.type === 'SimpleSelector' || value.type === 'PseudoSelector' || value.type === 'CompoundSelector'
      || value.type === 'ComplexSelector' || value.type === 'RelativeSelector');
}

export function isSelectorList(value: unknown): value is SelectorList {
  return isNodeType(
    value,
    'SelectorList'
  );
}

export function isKeyword(value: unknown): value is Keyword {
  return isNodeType(
    value,
    'Keyword'
  );
}

export function isUrl(value: unknown): value is Url {
  return typeof value === 'object' && value !== null && 'type' in value && value.type === 'Url';
}

export function isVarDeclaration(value: unknown): value is VariableDeclaration {
  return typeof value === 'object' && value !== null && 'type' in value && value.type === 'VariableDeclaration';
}

export function isStylesheet(value: unknown): value is Stylesheet {
  return isNodeType(
    value,
    'Stylesheet'
  );
}

export function isInterpolation(value: unknown): value is Interpolation {
  return typeof value === 'object' && value !== null && 'type' in value && value.type === 'Interpolation';
}

export function isDeclaration(value: unknown): value is Declaration {
  return isNodeType(
    value,
    'Declaration'
  );
}

export function isRuleset(value: unknown): value is Ruleset {
  return isNodeType(
    value,
    'Ruleset'
  );
}

export function isAtRuleBlock(value: unknown): value is AtRuleBlock {
  return isNodeType(
    value,
    'AtRuleBlock'
  );
}

export function isUnknownAtRuleBlock(value: unknown): value is UnknownAtRuleBlock {
  return isNodeType(
    value,
    'UnknownAtRuleBlock'
  );
}

/*
 * Every value node a dialect can hand a css-owned reducer. The superset
 * dialects reuse css ladders with their own operand slots — Less's `calc()`
 * takes the css math-function ladder with Less atoms (DESIGN-DECISIONS P35) —
 * so a variable read, a reference chain, an interpolation or a computation
 * boundary is an operand here too. The css grammar itself never builds those
 * kinds, so for css this is the same set it always was.
 */
export function isValue(value: unknown): value is ValueNode {
  if (typeof value !== 'object' || value === null || !('type' in value)) {
    return false;
  }
  switch (value.type) {
    case 'Keyword': case 'Color': case 'Dimension': case 'Quoted': case 'Url': case 'JavaScript':
    case 'FunctionCall': case 'Block': case 'Branch': case 'Operation': case 'Sequence': case 'List':
    case 'Any': case 'Null': case 'Lookup': case 'Reference': case 'Interpolation':
    case 'Expression': case 'Condition': case 'IfValue': case 'Important':
    case 'SelectorCapture': case 'AnonymousMixin':
      return true;
    default:
      return false;
  }
}

export function isValueSlotArray(value: unknown): value is readonly ValueSlot[] {
  return Array.isArray(value);
}

export function valueSlot(value: ValueSlot): ValueSlot {
  if (isValueSlotArray(value)) {
    return value;
  }
  if (!isValue(value)) {
    return value;
  }
  if (value.type === 'Sequence') {
    return value.parts;
  }
  if (value.type === 'Block' && isValue(value.value) && value.value.type === 'Sequence') {
    return withFields(value, { value: value.value.parts });
  }
  return value;
}

export function isValueSlotValue(value: unknown): value is ValueSlot {
  return isValueSlotArray(value) ? value.every(isValueSlotValue) : isValue(value);
}

export function isTerminalText(value: unknown): value is string | { readonly value: string } {
  return typeof value === 'string'
    || isToken(value);
}

export function queryComparisonOperators(children: readonly unknown[]): string[] {
  return children
    .filter(isTerminalText)
    .map(tokenText)
    .filter(value => value === '<' || value === '<=' || value === '=' || value === '>=' || value === '>');
}

/**
 * A superset's interpolated feature name (`QueryFeatureName`: `(${f}: 1px)`,
 * `(min-#{$d} > 1px)`) is a value in the name's place, followed by `:` or a
 * comparison. A value-first range whose name is an identifier has that
 * name, a string, after the comparison, so an `Interpolation` head followed
 * by one is the bound, not the name.
 */
const isInterpolatedName = (head: ValueNode, [, next, name]: readonly unknown[]): boolean =>
  head.type === 'Interpolation'
  && isTerminalText(next)
  && (tokenText(next) === ':' || queryComparisonOperators([next]).length === 1)
  && typeof name !== 'string';

export function chainedQueryComparison(left: ValueNode, children: readonly unknown[]): ValueNode {
  const operators = queryComparisonOperators(children);
  const values = valueChildren(children);
  if (operators.length === 0 || values.length === 0) {
    throw new Error('CSS AST query comparison requires an operator and value');
  }
  let result = operation(
    operators[0]!,
    left,
    values[0]!,
    false,
    cssBaseMathOutsideParens(operators[0]!)
  );
  for (let index = 1; index < operators.length; index++) {
    const right = values[index];
    if (right === undefined) {
      throw new Error('CSS AST query comparison lost its chained value');
    }
    result = operation(
      operators[index]!,
      result,
      right,
      false,
      cssBaseMathOutsideParens(operators[index]!)
    );
  }
  return result;
}

/** A `<mf-value>`: one value, or a `<ratio>` (`16/9`) as the `/` Operation. */
export function queryValueRatio(children: readonly unknown[]): ValueNode {
  const values = valueChildren(children);
  const numerator = values[0]!;
  const denominator = values[1];
  return denominator === undefined
    ? numerator
    : operation('/', numerator, denominator, false, cssBaseMathOutsideParens('/'));
}

/**
 * A query feature's contents (`QueryFeatureContents`): a name alone, a name
 * with `:` and a value, a name compared with one or two values, or a value
 * compared with the name — the same Operations the four feature forms built.
 */
export function queryFeatureContents(children: readonly unknown[], span: AstSourceSpan, state: unknown): ValueNode {
  const head = children[0];
  if (isValue(head) && !isInterpolatedName(head, children)) {
    /* A lone value is no `<mf-plain>`/`<mf-range>`: the feature is general-enclosed. */
    if (children.length === 1) {
      return withAuthoredGeneralEnclosed(withGluedKeywordSpan(head, span), span, state);
    }

    /*
     * A value-first range is exactly `value op name [op value]`; anything else
     * read is general-enclosed. The name is what the `QueryFeatureName` slot
     * reads: an identifier's text or, in a superset, an `Interpolation`
     * (`400px <= #{$d}`).
     */
    const isRange = (children.length === 3 || (children.length === 5 && isValue(children[4]) && queryComparisonOperators([children[3]]).length === 1))
      && (typeof children[2] === 'string' || isInterpolation(children[2]));
    if (!isRange) {
      return withAuthoredGeneralEnclosed(generalEnclosedSequence(children), span, state);
    }
    const operators = queryComparisonOperators(children);
    let result: ValueNode = operation(operators[0]!, head, isInterpolation(children[2]) ? children[2] : keyword(tokenText(children[2])), false, cssBaseMathOutsideParens(operators[0]!));
    if (operators.length > 1) {
      const right = children[4];
      if (!isValue(right)) {
        throw new Error('CSS AST query range lost its trailing value');
      }
      result = operation(operators[1]!, result, right, false, cssBaseMathOutsideParens(operators[1]!));
    }
    return result;
  }
  const name = isValue(head) ? head : keyword(tokenText(head));
  if (children.length === 1) {
    return name;
  }

  /* `not <media-in-parens>`: the routed `not` and its parenthesized operand. */
  if (children.length === 2 && isValue(children[1])) {
    return spaced([name, children[1]]);
  }
  if (tokenText(children[1]) === ':') {
    return children.length === 3 && isValue(children[2])
      ? operation(':', name, children[2], false, cssBaseMathOutsideParens(':'))
      : withAuthoredGeneralEnclosed(generalEnclosedSequence(children), span, state);
  }

  /* A comparison is exactly `name op value [op value]`; anything else read is general-enclosed. */
  const isComparison = (children.length === 3 && isValue(children[2]))
    || (children.length === 5 && isValue(children[2]) && isValue(children[4]));
  return isComparison ? chainedQueryComparison(name, children.slice(1)) : withAuthoredGeneralEnclosed(generalEnclosedSequence(children), span, state);
}

/*
 * A parenthesized query group: its contents between the parentheses (one query,
 * or what `generalEnclosedArgument` builds from more). Unless the contents are
 * exactly one query that is not itself `<general-enclosed>`, the group is
 * `<general-enclosed>`, and the whole group — parentheses and padding included
 * — records its source bytes, so the emitter prints it as written.
 */
export function queryFeatureBlock(children: readonly unknown[], span: AstSourceSpan, state: unknown): ValueNode {
  rejectBareVariableOutsideValue(children, state);
  let count = 0;
  let only: unknown;
  for (const child of children) {
    if (!isTerminalText(child) || (tokenText(child) !== '(' && tokenText(child) !== ')')) {
      count++;
      only = child;
    }
  }

  /*
   * Only the group whose own contents are general-enclosed; a group around a
   * marked group is a condition. One whose contents are the dialect's
   * interpolation (SCSS `(#{$q})`) is a template, substituted then printed.
   */
  if (count === 1 && isValue(only) && (generalEnclosedSourceOf(only) === undefined || only.type === 'Block')) {
    /*
     * One query is its own contents — `generalEnclosedArgument` would hand the
     * same node back — except a comma list, whose items it reads one by one.
     */
    return block(isCommaList(only) ? generalEnclosedArgument(children) ?? [] : only);
  }
  return generalEnclosedGroup(block(generalEnclosedArgument(children) ?? []), span, state);
}

/*
 * Condition functions a spec defines, which are therefore not
 * `<general-enclosed>`: css-contain-5 `scroll-state()`, css-conditional-4/5
 * `selector()`, `font-tech()` and `font-format()`. `style()` is one too, but
 * `queryFunctionCall` structures the feature it holds, so what reaches here is a
 * payload it could not structure.
 * Each is defined for one at-rule only (`selector()` in `@supports`), but the
 * exemption is by name in every query prelude: the reducers are shared across
 * at-rules, so `@container selector(a>b)` is normalized too. Ledger N14 records
 * this as an owner-pending scope choice.
 */
const DEFINED_CONDITION_FUNCTIONS = new Set(['scroll-state', 'selector', 'font-tech', 'font-format']);

/*
 * A function-form or parenthesized `<general-enclosed>` read as a template
 * (`Enclosed`, a query function's scanned payload): it records its source
 * bytes so the emitter prints it as written — unless it is a defined condition
 * function. A template carrying the dialect's interpolation, which P16
 * evaluates, is marked a template instead: substituted, then printed as written.
 */
export function generalEnclosedGroup<T extends ValueNode>(group: T, span: AstSourceSpan, state: unknown): T {
  if (group.type === 'FunctionCall' && DEFINED_CONDITION_FUNCTIONS.has(group.name.toLowerCase())) {
    return group;
  }
  const value = withGluedKeywordSpan(group, span);
  const payload = value.type === 'FunctionCall' ? value.args[0]?.value : value.type === 'Block' ? value.value : undefined;
  if (isInterpolation(payload) && payload.parts.some(part => 'ref' in part)) {
    return withGeneralEnclosedTemplate(value);
  }
  return withAuthoredGeneralEnclosed(value, span, state);
}

/*
 * Record a structured `<general-enclosed>` value's source bytes: the slice of
 * the parse input its span covers. The parse state carries the input; a run
 * without it is a grammar wiring defect, so it throws rather than falling back
 * to normalized, evaluated output.
 */
function withAuthoredGeneralEnclosed<T extends ValueNode>(value: T, span: AstSourceSpan, state: unknown): T {
  /*
   * Contents that read a binding — the dialect's interpolation (SCSS `(#{$q})`,
   * Less `(foo: @{x} baz)`) or a variable reference (SCSS `(foo: $bar baz)`) —
   * have no authored bytes to print: the binding is evaluated (P16), so the
   * value stays structured and the emitter substitutes it, as dart-sass and
   * lessc 4.9.1 write `(foo: 1px baz)`.
   */
  if (readsBinding(value)) {
    return value;
  }
  return withGeneralEnclosedSource(value, authoredSource(span, state, 'A general-enclosed query group'));
}

/**
 * The bytes of the parse input a reducer's span covers, read from the parse
 * state. A run without the input in its state is a grammar wiring defect, so
 * this throws rather than inventing a spelling.
 */
export function authoredSource(span: AstSourceSpan, state: unknown, what: string): string {
  if (typeof state !== 'object' || state === null || !('source' in state) || typeof state.source !== 'string') {
    throw new TypeError(`${what} needs the parse input in its parse state to keep its authored spelling.`);
  }
  return state.source.slice(span.start, span.end);
}

/**
 * Whether general-enclosed contents read a binding — the dialect's
 * interpolation, which P16 evaluates whatever its hole holds, or a variable or
 * property reference — anywhere the authored value walker reaches (math,
 * negation, `if()`, function arguments, groups).
 */
function readsBinding(value: ValueNode): boolean {
  let reads = false;
  walkAuthoredValue(value, {
    enterNode(node) {
      if (node.type === 'Lookup' || node.type === 'Reference' || (node.type === 'Interpolation' && node.parts.some(part => 'ref' in part))) {
        reads = true;
      }
      return reads ? 'skip-children' : undefined;
    }
  });
  return reads;
}

/** The parse-state member a dialect sets when its bare variable is a value only (Less, ledger P7). */
export interface BareVariableRejection {
  readonly rejectBareVariable: (start: number, end: number, name: string) => never;
}

function rejectsBareVariable(state: unknown): state is BareVariableRejection {
  return typeof state === 'object' && state !== null && 'rejectBareVariable' in state && typeof state.rejectBareVariable === 'function';
}

/*
 * Ledger P7: where a dialect's bare variable is a value only (its parse state
 * carries `rejectBareVariable`), a query group admits one only as a
 * declaration value — after a feature's `name:`, together with everything the
 * group holds after it — or as a range's bound. Anywhere else in the group
 * (`(@x)`, `(@x baz)`, `(foo @x)`, `(foo(@x))`) it is a prelude position, where
 * only the dialect's interpolation substitutes. A nested group was checked
 * when it was built, so the walk does not enter one; an interpolation or a
 * string is the dialect's own substitution.
 */
function rejectBareVariableOutsideValue(children: readonly unknown[], state: unknown): void {
  if (!rejectsBareVariable(state)) {
    return;
  }
  const contents = children.find(isValue);
  if (contents?.type === 'Operation' && contents.operator === ':') {
    return;
  }
  for (const child of children) {
    if (!isValue(child)) {
      continue;
    }
    walkAuthoredValue(child, {
      enterNode(node) {
        if (node.type === 'Block' || node.type === 'Interpolation' || node.type === 'Quoted'
          || (node.type === 'Operation' && QUERY_VALUE_OPERATORS.has(node.operator))) {
          return 'skip-children';
        }
        if (node.type === 'Lookup' && node.kind === 'var') {
          state.rejectBareVariable(sourceStartOf(node), sourceEndOf(node), node.raw.slice(1));
        }
        return undefined;
      }
    });
  }
}

/* The operators whose operands are a feature's values: `name: value` and the range comparisons. */
const QUERY_VALUE_OPERATORS: ReadonlySet<string> = new Set([':', '<', '>', '<=', '>=', '=']);

/*
 * `<general-enclosed>` read as a query's contents (media-queries-4 §3.1): what
 * was read, in order, as one sequence. A feature name (the string a `Property`
 * reduces to) stays a keyword and a comparison or colon token the authored
 * delimiter. The query-prelude emitter joins it with single spaces, as it does
 * every structured query feature.
 */
function generalEnclosedSequence(children: readonly unknown[]): ValueNode {
  return generalEnclosedArgument(children) ?? spaced([]);
}

/** The values of a component-value slot, in order: a multi-part slot is its parts. */
export function slotParts(slot: ValueSlot): ValueNode[] {
  /* A run's authored separator other than a space (`16/9`) is a part, as a delim is. */
  return isValueSlotArray(slot)
    ? slot.flatMap((item, index) => index > 0 && valueLayoutOf(slot)?.[index - 1]?.trim()
        ? [any(valueLayoutOf(slot)![index - 1]!.trim()), ...slotParts(item)]
        : slotParts(item))
    : [slot];
}

/**
 * A `not`/`and`/`or` chain of parenthesized query operands (media-queries-4
 * `<media-condition>`, css-contain-3 `<container-condition>`): the operands,
 * with each combinator word kept as a keyword. One operand is itself; an
 * operand read as component values contributes its parts.
 */
export function queryConditionChain(children: readonly unknown[]): ValueNode {
  const values: ValueNode[] = [];
  for (const child of children) {
    if (isValueSlotValue(child)) {
      values.push(...slotParts(child));
    } else {
      const normalized = tokenText(child).toLowerCase();
      if (normalized === 'not' || normalized === 'and' || normalized === 'or') {
        values.push(keyword(tokenText(child)));
      }
    }
  }
  return values.length === 1 ? values[0]! : spaced(values);
}

export function isImportTarget(value: unknown): value is Quoted | { readonly type: 'Url'; readonly value: ValueNode } {
  return isNodeType(
    value,
    'Quoted'
  ) || isNodeType(
    value,
    'Url'
  );
}

/** CSS `@import` is an ordinary statement at-rule. Its dedicated grammar only
 * validates the required target and retains its authored prelude; it does not
 * make import loading or resolution part of the AST. */
export function importPrelude(target: Quoted | { readonly type: 'Url'; readonly value: ValueNode }, tail: ValueNode | null): ValueNode {
  const targetText = target.type === 'Url'
    ? `url(${sourceText(target.value)})`
    : target.raw;
  const tailText = tail === null ? '' : sourceText(tail);
  return any(tailText === '' ? targetText : `${targetText} ${tailText}`);
}

export function isRulesetStatement(value: unknown): value is Statement {
  return isDeclaration(value) || isDocumentStatement(value);
}

export function isDocumentStatement(value: unknown): value is Statement {
  return isRuleset(value)
    || isNodeType(
      value,
      'AtRuleStatement'
    )
    || isNodeType(
      value,
      'AtRuleBlock'
    )
    || isUnknownAtRuleBlock(value);
}

export const selectorBranches = (children: readonly unknown[]): SelectorBranch[] =>
  children.filter(isSelectorBranch);

export function selectorArgumentText(value: unknown): string {
  if (isSelectorList(value)) {
    return value.selectors.map(selectorBranchCanonical).join(',');
  }
  return tokenText(value);
}

export type ComplexSegment = { combinator?: ' ' | '>' | '+' | '~' | '|' | '||'; term: SelectorTerm };

/*
 * A namespaced type selector (`svg|circle`) is ONE SimpleSelector with a glued
 * namespace prefix (`NamespaceTypeSelector` below), not two compounds joined by
 * a `|` combinator, so parsing no longer produces a `|` combinator token. The
 * core `Combinator` union still admits `|` (a `SelectorBranch` built through the
 * public AST API may carry it), so this reader keeps handling it.
 */
export function selectorCombinator(child: unknown): NonNullable<ComplexSegment['combinator']> {
  const token = tokenText(child);
  if (token === '>' || token === '+' || token === '~' || token === '|' || token === '||') {
    return token;
  }
  return ' ';
}

export function cssRelativeCombinator(child: unknown): '>' | '+' | '~' {
  const token = tokenText(child);
  if (token === '>' || token === '+') {
    return token;
  }
  return '~';
}

export function complexSegments(children: readonly unknown[]): [ComplexSegment, ...ComplexSegment[]] {
  const segments: Array<{ combinator?: ' ' | '>' | '+' | '~' | '|' | '||'; term: SelectorTerm }> = [];
  let combinator: ' ' | '>' | '+' | '~' | '|' | '||' = ' ';
  for (const child of children) {
    if (isSelectorTerm(child)) {
      segments.push(segments.length === 0 ? { term: child } : { combinator, term: child });
      combinator = ' ';
      continue;
    }
    combinator = selectorCombinator(child);
  }
  return [segments[0]!, ...segments.slice(1)];
}

export function branchSegments(branch: SelectorBranch): [ComplexSegment, ...ComplexSegment[]] {
  if (branch.type !== 'ComplexSelector' && branch.type !== 'RelativeSelector') {
    return [{ term: branch }];
  }
  const segments: ComplexSegment[] = [];
  let combinator: ' ' | '>' | '+' | '~' | '|' | '||' = ' ';
  const start = branch.type === 'RelativeSelector' ? 1 : 0;
  for (let index = start; index < branch.value.length; index++) {
    const part = branch.value[index]!;
    if (typeof part === 'string') {
      combinator = part;
    } else {
      segments.push(segments.length === 0 ? { term: part } : { combinator, term: part });
      combinator = ' ';
    }
  }
  return [segments[0]!, ...segments.slice(1)];
}

export function valueChildren(children: readonly unknown[]): ValueNode[] {
  const values = children.filter(isValue);
  if (values.length === 0) {
    throw new Error('CSS AST value grammar lost its value child');
  }
  return values;
}

export function flattenSequences(values: readonly ValueNode[]): ValueNode[] {
  const flattened: ValueNode[] = [];
  for (const value of values) {
    if (value.type === 'Sequence') {
      flattened.push(...value.parts);
      continue;
    }
    flattened.push(value);
  }
  return flattened;
}

/** First structured value child without allocating a filtered array. The
 * component-value reducers only need the leading value; the whole-array
 * `valueChildren` above stays for the math/query reducers that fold every
 * operand. */
export function firstValue(children: readonly unknown[]): ValueNode {
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (isValue(child)) {
      return child;
    }
  }
  throw new Error('CSS AST value grammar lost its value child');
}

export function optionalValue(value: unknown): ValueNode | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (isValue(value)) {
    return value;
  }
  throw new Error('CSS AST grammar produced an invalid optional value.');
}

/** Reduce authored declaration/value children without flattening recursive
 * ValueSlot arrays. Scalar grammar (calc/query operations) intentionally uses
 * valueChildren above; only component-value and call-argument productions use
 * this slot-aware reducer. */
export function valueSlotChildren(children: readonly unknown[]): ValueSlot[] {
  const values = children.filter(isValueSlotValue);
  if (values.length === 0) {
    throw new Error('CSS AST value grammar lost its value child');
  }
  return values;
}

export function isMathOperator(text: string): boolean {
  return text === '+' || text === '-' || text === '*' || text === '/' || text === '%';
}

/*
 * Operands and operator characters, in authored order, with the operators'
 * padding interleaved. The fold reads the shape rather than a fixed stride: the
 * pads are their own terms now, so an operator no longer sits a constant distance
 * from its operand, and a pad can hold a comment whose own `/` and `*` would
 * defeat any attempt to recover the operator from the padded text.
 */
export function foldOperation(children: readonly unknown[]): ValueNode {
  const first = children.find(isValue);
  if (first === undefined) {
    throw new Error('CSS AST math grammar requires an operand');
  }
  let result = first;
  let operator: string | undefined;
  for (let index = children.indexOf(first) + 1; index < children.length; index++) {
    const child = children[index];
    if (isValue(child)) {
      if (operator === undefined) {
        throw new Error('CSS AST math grammar lost an operator operand');
      }

      /*
       * `inMathFunction` is TRUE for every operand pair this fold builds: the
       * ladder is only reachable from a css-values-4 §10 math function, so an
       * operation reaching here was AUTHORED inside one. The flag records that
       * positional fact; whether the operation then folds is decided
       * downstream, together with `unitMode` and `mathMode`.
       */
      result = operation(
        operator,
        result,
        child,
        true,
        cssBaseMathOutsideParens(operator)
      );
      operator = undefined;
      continue;
    }
    if (child === undefined || child === null) {
      continue;
    }
    const text = tokenText(child);
    if (isMathOperator(text)) {
      operator = text;
    }
  }
  if (operator !== undefined) {
    throw new Error('CSS AST math grammar lost an operator operand');
  }
  return result;
}

export function rulesetStatements(children: readonly unknown[]): Statement[] {
  return children.filter(isRulesetStatement);
}

export function documentStatements(children: readonly unknown[]): Statement[] {
  const statements = children.filter(isDocumentStatement);
  if (statements.length !== children.length) {
    throw new Error('Stylesheet has an unexpected child');
  }
  return statements;
}

export function blockStatements(children: readonly unknown[]): Statement[] {
  return children.filter(isDocumentStatement);
}

export function keyframeSelectorList(children: readonly unknown[]): SelectorList {
  const selectors = children.filter(isSimple);
  return selist(...selectors);
}

/*
 * Reducer helpers the preprocessor dialects share. Each was written once per
 * dialect in that dialect's own `grammar-helpers.ts`.
 *
 * - A helper that differed only in the dialect name inside its error message
 *   takes that name as `dialect`, so the message an author sees is unchanged.
 * - A helper that differed only in the value predicate it recurses into takes
 *   that predicate as `isOperand`: the dialects' value sets genuinely differ,
 *   so the predicate stays theirs and only the structure is shared.
 * - A type guard checks the node's tag. The dialect copies also re-checked
 *   fields that every core constructor always sets; on the scss and jess
 *   corpora and suites the two checks never disagreed.
 */

export function isAtRuleStatement(value: unknown): value is AtRuleStatement {
  return isNodeType(
    value,
    'AtRuleStatement'
  );
}

export function isMixinDefinition(value: unknown): value is MixinDefinition {
  return isNodeType(
    value,
    'MixinDefinition'
  );
}

export function isMixinCall(value: unknown): value is MixinCall {
  return isNodeType(
    value,
    'MixinCall'
  );
}

export function isStyleImport(value: unknown): value is StyleImport {
  return isNodeType(
    value,
    'StyleImport'
  );
}

export function isAnonymousMixin(value: unknown): value is AnonymousMixin {
  return isNodeType(
    value,
    'AnonymousMixin'
  );
}

export function isReference(value: unknown): value is Reference {
  return isNodeType(
    value,
    'Reference'
  );
}

export function isList(value: unknown): value is List {
  return isNodeType(
    value,
    'List'
  );
}

export function isQuoted(value: unknown): value is Quoted {
  return isNodeType(
    value,
    'Quoted'
  );
}

export function isFor(value: unknown): value is For {
  return isNodeType(
    value,
    'For'
  );
}

export function isIf(value: unknown): value is If {
  return isNodeType(
    value,
    'If'
  );
}

export function isWhile(value: unknown): value is While {
  return isNodeType(
    value,
    'While'
  );
}

/*
 * A mixin parameter is the one param-shaped reduction a grammar produces: it
 * carries no `type` tag, which is what tells it apart from every AST node, and
 * it has at least one of the three fields a `Param` is made of.
 */
export function isParam(value: unknown): value is Param {
  return typeof value === 'object'
    && value !== null
    && !('type' in value)
    && ('name' in value || 'pattern' in value || 'rest' in value);
}

/** A parameter list; an empty list is still one. */
export function isParamArray(value: unknown): value is Param[] {
  return Array.isArray(value) && value.every(isParam);
}

export function isExtendInstruction(value: unknown): value is ExtendInstruction {
  return typeof value === 'object'
    && value !== null
    && 'target' in value
    && isSelectorList(value.target)
    && 'partial' in value
    && typeof value.partial === 'boolean';
}

/** The child as a token. Callers read its `value`, so it is not copied. */
export function requireToken(value: unknown, dialect: string): Token {
  if (!isToken(value)) {
    throw new TypeError(`${dialect} grammar produced a non-token child.`);
  }
  return value;
}

export function requireString(value: unknown, dialect: string): string {
  if (typeof value !== 'string') {
    throw new TypeError(`${dialect} grammar produced a non-string child.`);
  }
  return value;
}

export function requireForBinding(value: unknown, dialect: string): ForBinding {
  if (!isForBinding(value)) {
    throw new TypeError(`${dialect} grammar produced an invalid for binding.`);
  }
  return value;
}

export function requireInterpolation(value: unknown, dialect: string): Interpolation {
  if (!isInterpolation(value)) {
    throw new TypeError(`${dialect} grammar produced a non-interpolation child.`);
  }
  return value;
}

export function requireSelectorList(value: unknown, dialect: string): SelectorList {
  if (!isSelectorList(value)) {
    throw new TypeError(`${dialect} grammar produced a non-selector-list child.`);
  }
  return value;
}

/** A value slot: one value, or an authored array of slots, each accepted by `isOperand`. */
export function isValueSlotOf(value: unknown, isOperand: (value: unknown) => value is ValueNode): value is ValueSlot {
  if (!Array.isArray(value)) {
    return isOperand(value);
  }
  for (const item of value) {
    if (!isValueSlotOf(
      item,
      isOperand
    )) {
      return false;
    }
  }
  return true;
}

/** A guard tree whose operands `isOperand` accepts. */
export function isGuardNodeOf(value: unknown, isOperand: (value: unknown) => value is ValueNode): value is GuardNode {
  if (typeof value !== 'object' || value === null || !('g' in value) || !('parens' in value) || typeof value.parens !== 'number') {
    return false;
  }
  switch (value.g) {
    case 'default':
      return true;
    case 'truth':
    case 'css':
      return 'value' in value && isOperand(value.value);
    case 'cmp':
    case 'match':
      return 'op' in value && typeof value.op === 'string'
        && 'implied' in value && typeof value.implied === 'boolean'
        && 'left' in value && isOperand(value.left)
        && 'right' in value && isOperand(value.right);
    case 'call':
      return 'name' in value && typeof value.name === 'string'
        && 'args' in value && Array.isArray(value.args) && value.args.every(isOperand);
    case 'not':
      return 'word' in value && typeof value.word === 'string'
        && 'gluedAt' in value && typeof value.gluedAt === 'number'
        && 'inner' in value && isGuardNodeOf(
        value.inner,
        isOperand
      );
    case 'and':
    case 'or':
      return 'word' in value && typeof value.word === 'string'
        && 'gluedAt' in value && typeof value.gluedAt === 'number'
        && 'left' in value && isGuardNodeOf(
        value.left,
        isOperand
      )
      && 'right' in value && isGuardNodeOf(
        value.right,
        isOperand
      );
    default:
      return false;
  }
}

export function requireGuardNodeOf(value: unknown, isOperand: (value: unknown) => value is ValueNode, dialect: string): GuardNode {
  if (!isGuardNodeOf(
    value,
    isOperand
  )) {
    throw new TypeError(`${dialect} grammar produced a non-guard child.`);
  }
  return value;
}

/** Append literal text, merging it into a trailing literal part. */
export function appendInterpolationLiteral(parts: Interpolation['parts'], text: string): void {
  const previous = parts[parts.length - 1];
  if (previous !== undefined && 'lit' in previous) {
    parts[parts.length - 1] = { lit: previous.lit + text };
  } else {
    parts.push({ lit: text });
  }
}

/** Flatten a grammar-owned raw template without ever reparsing its bytes. */
export function interpolationFromTemplateChildren(children: readonly unknown[]): Interpolation {
  const parts: Interpolation['parts'] = [];
  for (const child of children) {
    if (isInterpolation(child)) {
      for (const part of child.parts) {
        if ('lit' in part) {
          appendInterpolationLiteral(
            parts,
            part.lit
          );
        } else {
          parts.push(part);
        }
      }
    } else {
      appendInterpolationLiteral(parts, tokenText(child));
    }
  }
  return interpolation(parts);
}

/**
 * Flatten the grammar-owned parts of a custom-property value. Custom-property
 * values are never evaluated, so every byte outside a typed interpolation stays
 * literal `<declaration-value>` text and the reduction only joins grammar
 * children — it never rescans source. Nested balanced groups arrive as nested
 * arrays from the paren/square/curly productions.
 */
export function appendCustomValueParts(children: readonly unknown[], parts: Interpolation['parts'], seen: { interpolated: boolean }, dialect: string): void {
  for (const child of children) {
    if (Array.isArray(child)) {
      appendCustomValueParts(
        child,
        parts,
        seen,
        dialect
      );
    } else if (isInterpolation(child)) {
      seen.interpolated = true;
      for (const part of child.parts) {
        if ('lit' in part) {
          appendInterpolationLiteral(
            parts,
            part.lit
          );
        } else {
          parts.push(part);
        }
      }
    } else {
      appendInterpolationLiteral(
        parts,
        requireToken(
          child,
          dialect
        ).value
      );
    }
  }
}

/** Reduce a whole custom-property value to `Interpolation` (when it carries an
 * interpolation) or to verbatim `Any` text. */
export function customValueFromChildren(children: readonly unknown[], dialect: string): Any | Interpolation {
  const parts: Interpolation['parts'] = [];
  const seen = { interpolated: false };
  appendCustomValueParts(
    children,
    parts,
    seen,
    dialect
  );
  if (seen.interpolated) {
    return interpolation(parts);
  }
  return any(parts.map(part => 'lit' in part ? part.lit : '').join(''));
}

/** A group's arguments as one value: its one argument, or the comma list of them with their authored separators. */
export function groupValue(values: readonly ValueSlot[], separators: readonly string[]): ValueSlot {
  if (values.length === 1) {
    return values[0]!;
  }
  return withValueLayout(list([...values], ','), [...separators]);
}

/** The `else` of a CSS `if()` (css-values-5 §8.3): the branch with no condition. */
export function isElse(condition: ValueSlot): boolean {
  return !isValueSlotArray(condition) && condition.type === 'Keyword' && condition.raw.length === 4 && condition.raw.toLowerCase() === 'else';
}
