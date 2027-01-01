import type { Trivia, TriviaMap } from '../types/index.js';
import type { Expression, FunctionCall, List, Statement, StyleImport, ValueNode } from './nodes.js';

/**
 * Parser-authored source spans for canonical AST nodes.
 *
 * AST v2 nodes remain plain semantic data, so source locations live in a side
 * table instead of changing every hot node shape. Parseman reductions provide
 * the exact span; evaluation reads it only when constructing a diagnostic.
 */
export type AstSourceSpan = Readonly<{ start: number; end: number }>;

/**
 * Inline provenance slots.
 *
 * A parser-authored span lives in two plain integer fields ON the node, the way
 * every production compiler carries it (TypeScript's `pos`/`end`, rustc's
 * `Span`, swc's `span`, esbuild's `Loc`). The prior design kept four
 * identity-keyed `WeakMap`s, which cost one `{ start, end }` object plus one
 * ephemeron entry per span; reads outnumber writes ~2.6:1 and the dominant
 * consumer is the renderer, so a hash probe sat on the hot path.
 *
 * `NO_SPAN` (-1) is the absent sentinel: it cannot collide with a real offset.
 * Every factory for a span-bearing node type initializes both slots
 * unconditionally, so a later `withSourceSpan` stores into an existing Smi field
 * and never transitions the hidden class.
 *
 * Prefer {@link sourceStartOf} / {@link sourceEndOf} on hot paths: they read the
 * integer directly. {@link sourceSpanOf} keeps the historical object-returning
 * signature for cold diagnostic callers and MATERIALIZES a `{ start, end }`
 * object per call, so it must not be used per-node in the renderer.
 *
 * The readers take `node: object`, which looks like it would force a
 * megamorphic load. It does not, on the workload measured: a throwaway
 * instrumented build over the 288,937-byte PostCSS/bootstrap document recorded
 * the key signature of every node reaching a reader and saw 58,586 calls with
 * **no site above 4 distinct signatures**. Read that as a LOWER BOUND and with
 * no margin: a key-list signature cannot see field-representation or
 * elements-kind splits, the build was minified so several source readers can
 * fold into one frame, and 4 is exactly V8's polymorphic-IC limit. It is
 * evidence that the load sites are not megamorphic today, not a guarantee.
 *
 * That measurement is why the slots stop where they do. `Dimension`, `Keyword`,
 * `Color`, `Quoted`, `List`, `Sequence`, and `Url` — 6,088 nodes, 95.1 KiB
 * per document at 16 B/node — NEVER receive a span: no path in any of the four
 * grammars passes one to `withSourceSpan`/`withBodySpan`, so slotting them
 * would buy no shape and cost real memory. Do not add them "for symmetry";
 * re-measure first.
 *
 * They are not, however, unreachable by a reader. `Operation` operands are
 * routinely `Dimension`/`Color`/`Keyword`/`Quoted`, and the operand readers in
 * `serialize.ts` (`sourceEndOf(node.left)` / `sourceStartOf(node.right)`) and
 * in the Less grammar's arithmetic fallback do load the slot off them — and
 * take an absent-property miss. Those paths are cold (an error site and a
 * non-AST-mode fallback), which is why the census never saw them, but the
 * `?? NO_SPAN` in each reader is load-bearing, not defensive.
 */
export const NO_SPAN = -1;

/** The two inline source-span slots carried by every span-bearing node. */
export interface SpanSlots {
  _s: number;
  _e: number;
}

/** The inline per-document trivia slot carried by a stylesheet root.
 *
 * Trivia is keyed by the ROOT only — one entry per document — so the former
 * `WeakMap` bought nothing but an ephemeron the collector had to track. The
 * field is initialized to `undefined` by the factory so a later
 * {@link withTriviaMap} stores into an existing Tagged slot without a
 * hidden-class transition. */
export interface TriviaSlot {
  _trivia?: TriviaMap;
}

/**
 * Whether a document's built-in functions are ambient (ledger P36).
 *
 * ONE object per parsed document: the parser creates it, decides it (a Less
 * document that writes `@use`/`@compose`, or any Less document under
 * `moduleMode: 'modern'`, has none), and shares it with every call it builds.
 * A call therefore answers for the document it was WRITTEN in, wherever it is
 * evaluated — a variable from an imported partial, a mixin argument — and eval
 * reads one field instead of asking which document is active.
 */
export interface FunctionScope {
  ambient: boolean;
}

/** The inline function-scope slot carried by a call node. `null` (the factory
 *  default) is a call from a parser that records no scope: ambient. */
export interface FunctionScopeSlot {
  _fnScope: FunctionScope | null;
}

/** The two inline body-span slots carried by every block-bearing node. */
export interface BodySpanSlots {
  _bs: number;
  _be: number;
}

/*
 * Factories write `_s: NO_SPAN, _e: NO_SPAN` as LITERAL fields in their object
 * literal — never by spreading a helper's return, which would reintroduce the
 * per-node allocation this change exists to remove.
 */
export type AstTriviaRange = AstSourceSpan;
export interface ParserTriviaEntriesView {
  readonly length: number;
  start(index: number): number;
  end(index: number): number;
  kind?(index: number): string | undefined;
}
export interface ParserRootTriviaGap {
  readonly start: number;
  readonly end: number;
  hasKind?(kind: string): boolean;
}

/**
 * Parseman root trivia capture. Entries name the individual selected markers
 * inside an owned trivia range, so an entry span is never itself a renderable
 * gap range — the complete contiguous gap is only reachable through the gap
 * accessors below.
 */
export interface ParserRootTriviaIndex {
  readonly labels?: readonly string[];
  readonly entries: ParserTriviaEntriesView;
  gapBefore(offset: number): ParserRootTriviaGap | undefined;
  gapAfter(offset: number): ParserRootTriviaGap | undefined;
  gaps(): readonly ParserRootTriviaGap[];
  gapsWithKind?(kind: string | readonly string[]): readonly ParserRootTriviaGap[];
}

/**
 * Trivia labels a grammar may use for an authored comment. Each dialect parser
 * selects the subset its own grammar actually labels: Parseman root trivia is
 * opt-in, selected by label, and rejects a label the grammar never declares.
 */
const COMMENT_TRIVIA_KINDS = ['comment', 'blockComment', 'lineComment'] as const;
type CommentTriviaKind = typeof COMMENT_TRIVIA_KINDS[number];

function isCommentTriviaKind(label: string): label is CommentTriviaKind {
  return label === 'comment' || label === 'blockComment' || label === 'lineComment';
}

function gapHasCommentKind(gap: ParserRootTriviaGap): boolean {
  if (typeof gap.hasKind !== 'function') {
    return true;
  }
  return COMMENT_TRIVIA_KINDS.some(kind => gap.hasKind?.(kind) === true);
}

/** Authored separator/trivia facts for a raw ValueSlot array, a `List`, or a
 * `Sequence`.
 *
 * ValueSlot deliberately stays a plain readonly array in the public AST, and no
 * value node carries a `separators` field.  A parser may still retain each exact
 * authored boundary run—ordinary spaces or tabs, comments, line breaks, and
 * continuation indentation—in this side table, rather than adding a
 * dialect-specific field to the array or to the node.
 */
export type ValueLayout = readonly string[];

/**
 * Canonical trivia ranges at the outside edges of a typed value layout. Each
 * range is the identity returned by the document's existing `TriviaMap`;
 * `null` means that boundary carried no output block comment. The fixed-shape
 * record rides on the rare separator array retained by the existing layout
 * store, so it adds neither node fields nor another side table.
 */
export interface ValueBoundaryTrivia {
  readonly before: AstTriviaRange | null;
  readonly between: AstTriviaRange | null;
  readonly after: AstTriviaRange | null;
}

const valueBoundaryTriviaKey = Symbol.for('jess.ast.value-boundary-trivia');
const generalEnclosedSourceKey = Symbol.for('jess.ast.general-enclosed-source');
const generalEnclosedTemplateKey = Symbol.for('jess.ast.general-enclosed-template');
interface StoredValueLayout extends ReadonlyArray<string> {
  readonly [valueBoundaryTriviaKey]?: ValueBoundaryTrivia;
  readonly [generalEnclosedSourceKey]?: string;
  readonly [generalEnclosedTemplateKey]?: true;
}

/*
 * Value layout is the one side table that MUST stay identity-keyed: its subject
 * is a raw `ValueSlot` ARRAY, and named properties on an array are not a shape a
 * factory can pre-initialize (and would push the array out of its fast elements
 * kind). Measured on `benchmark.less`: 145 layout writes per render, versus
 * 9,813 span writes that are now inline fields. Spans, body spans, and the
 * per-document trivia map all moved onto the nodes themselves.
 *
 * Parser packages consume the public `@jesscss/core/ast` subpath while core
 * evaluation is also loaded through the package root, so build tools may
 * materialize more than one copy of this module. A process-global symbol keeps
 * this table shared across those module identities.
 */
const layoutStoreKey = Symbol.for('jess.ast.value-layout-store');
const layoutGlobal = globalThis as typeof globalThis & {
  [layoutStoreKey]?: WeakMap<object, StoredValueLayout>;
};
const layouts = layoutGlobal[layoutStoreKey] ??= new WeakMap<object, StoredValueLayout>();

function rangeHasComment(src: string, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    const c = src.charCodeAt(i);
    if (c !== 32 && c !== 9 && c !== 10 && c !== 13 && c !== 12) {
      return true;
    }
  }
  return false;
}

function makeAstTrivia(src: string, start: number, end: number, hasComment = rangeHasComment(src, start, end)): Trivia {
  return { start, end, src, hasComment };
}

/** Build the sparse renderer-facing trivia lookup from parser-owned source ranges. */
export function createTriviaMapFromRanges(
  src: string,
  ranges: Iterable<AstTriviaRange>
): TriviaMap {
  const before = new Map<number, Trivia>();
  const after = new Map<number, Trivia>();
  let sortedComments: readonly Trivia[] | undefined;
  for (const range of ranges) {
    if (range.end <= range.start) {
      continue;
    }
    const run = makeAstTrivia(src, range.start, range.end);
    after.set(range.start, run);
    before.set(range.end, run);
  }
  return {
    lookup(offset, direction) {
      if (offset === undefined) {
        return undefined;
      }
      return direction === 'before'
        ? before.get(offset)
        : after.get(offset);
    },
    entries(direction) {
      return direction === 'before'
        ? before.entries()
        : after.entries();
    },
    has(offset, direction) {
      if (offset === undefined) {
        return false;
      }
      return direction === 'before'
        ? before.has(offset)
        : after.has(offset);
    },
    commentRuns() {
      if (sortedComments === undefined) {
        const runs: Trivia[] = [];
        for (const run of after.values()) {
          if (run.hasComment) {
            runs.push(run);
          }
        }
        runs.sort((a, b) => a.start - b.start);
        sortedComments = runs;
      }
      return sortedComments;
    }
  };
}

/** Adapt Parseman's lazy root trivia index without rebuilding intermediate ranges.
 *
 * Root capture is sparse and opt-in: a parse whose input holds none of the
 * selected trivia kinds retains no root index at all. An absent index is
 * therefore an ordinary outcome — a document with no comments — and yields the
 * same empty lookup as an index with no gaps.
 */
export function createTriviaMapFromParseman(
  src: string,
  index: ParserRootTriviaIndex | undefined
): TriviaMap {
  if (index === undefined) {
    return createTriviaMapFromRanges(src, []);
  }
  const canonicalByStart = new Map<number, Map<number, Trivia>>();
  const hasCommentKind = index.labels?.some(isCommentTriviaKind) === true;
  let sortedComments: readonly Trivia[] | undefined;

  const triviaForRange = (
    start: number,
    end: number,
    knownHasComment?: boolean
  ): Trivia | undefined => {
    if (end <= start) {
      return undefined;
    }
    let byEnd = canonicalByStart.get(start);
    if (byEnd === undefined) {
      byEnd = new Map<number, Trivia>();
      canonicalByStart.set(start, byEnd);
    }
    let run = byEnd.get(end);
    if (run === undefined) {
      run = makeAstTrivia(src, start, end, knownHasComment);
      byEnd.set(end, run);
    }
    return run;
  };

  const triviaForGap = (gap: ParserRootTriviaGap | undefined): Trivia | undefined => {
    if (gap === undefined) {
      return undefined;
    }
    const start = gap.start;
    const end = gap.end;
    const labeledHasComment = hasCommentKind && typeof gap.hasKind === 'function'
      ? gapHasCommentKind(gap)
      : undefined;
    return triviaForRange(start, end, labeledHasComment === true ? true : undefined);
  };

  return {
    lookup(offset, direction) {
      if (offset === undefined) {
        return undefined;
      }
      return triviaForGap(direction === 'before'
        ? index.gapBefore(offset)
        : index.gapAfter(offset));
    },
    * entries(direction) {
      for (const gap of index.gaps()) {
        const run = triviaForGap(gap);
        if (run === undefined) {
          continue;
        }
        yield [
          direction === 'before' ? run.end : run.start,
          run
        ];
      }
    },
    has(offset, direction) {
      if (offset === undefined) {
        return false;
      }
      return direction === 'before'
        ? index.gapBefore(offset) !== undefined
        : index.gapAfter(offset) !== undefined;
    },
    commentRuns() {
      if (sortedComments === undefined) {
        const runs: Trivia[] = [];

        /* Selected-kind capture already retains only the gaps that own a
         * comment marker, so the labeled query walks no whitespace-only gap.
         * An unlabeled index still has to be read back out of the source. */
        const labeledGaps = hasCommentKind && index.gapsWithKind !== undefined
          ? index.gapsWithKind(COMMENT_TRIVIA_KINDS)
          : undefined;
        const gaps = labeledGaps ?? index.gaps();
        for (const gap of gaps) {
          if (labeledGaps === undefined && !rangeHasComment(src, gap.start, gap.end)) {
            continue;
          }
          const run = triviaForGap(gap);
          if (run?.hasComment === true) {
            runs.push(run);
          }
        }
        runs.sort((a, b) => a.start - b.start);
        sortedComments = runs;
      }
      return sortedComments;
    }
  };
}

/** @deprecated Use `createTriviaMapFromParseman`. */
export const createTriviaMapFromRootIndex = createTriviaMapFromParseman;

/**
 * Retain the exact Parseman reduction span for an AST factory result.
 *
 * The node's factory already initialized `_s`/`_e` to {@link NO_SPAN}, so this is
 * a same-map Smi store. A node built outside a factory (a hand-written literal
 * in a test) transitions once here and is not on any hot path.
 */
export function withSourceSpan<T extends object>(node: T, span: AstSourceSpan): T {
  const slots = node as Partial<SpanSlots>;
  slots._s = span.start;
  slots._e = span.end;
  return node;
}

/** The parser-authored start offset, or {@link NO_SPAN}. The hot-path reader. */
export function sourceStartOf(node: object): number {
  return (node as Partial<SpanSlots>)._s ?? NO_SPAN;
}

/** The parser-authored end offset, or {@link NO_SPAN}. The hot-path reader. */
export function sourceEndOf(node: object): number {
  return (node as Partial<SpanSlots>)._e ?? NO_SPAN;
}

/**
 * The math a slash list was written as, where a side of it computes: `1 / 2 + 1`
 * is the list `1 / 3`, and `1.5` where a number is wanted. Shared between copies
 * of this module, as the layouts are: the parser writes it and the evaluator reads it.
 */
const mathStoreKey = Symbol.for('jess.ast.written-math-store');
const mathGlobal = globalThis as typeof globalThis & {
  [mathStoreKey]?: WeakMap<List, ValueNode>;
};
const writtenAsMath = mathGlobal[mathStoreKey] ??= new WeakMap<List, ValueNode>();

/** `list`, remembering the one piece of math it was written as. */
export function withWrittenMath(list: List, math: ValueNode): List {
  writtenAsMath.set(list, math);
  return list;
}

export const writtenMathOf = (list: List): ValueNode | undefined => writtenAsMath.get(list);

/**
 * An `Expression` the author spelled as a paren group — its span opens at the
 * `(` before its value does. A `.jess` `$( … )` carries no span of its own and a
 * bare Less computation starts where its value starts, so neither is one. The
 * evaluator keeps such a group's parens around math kept as written, and the
 * `.jess` printer writes it as `$(( … ))`, the same group inside the boundary.
 */
export function isAuthoredGroupExpression(node: Expression): boolean {
  const start = sourceStartOf(node);
  return start !== NO_SPAN && !Array.isArray(node.value) && start < sourceStartOf(node.value);
}

/**
 * Read a parser-authored span, if the AST node originated in source.
 *
 * MATERIALIZES an object per call. Cold diagnostic callers only — hot readers
 * use {@link sourceStartOf} / {@link sourceEndOf}.
 */
export function sourceSpanOf(node: object): AstSourceSpan | undefined {
  const slots = node as Partial<SpanSlots>;
  const start = slots._s;
  if (start === undefined || start === NO_SPAN) {
    return undefined;
  }
  return { start, end: slots._e ?? NO_SPAN };
}

/**
 * The `@import` that `node` is the postlude of: the Less grammar reads `@import "x" q;` as
 * `@media q { @import "x"; }`, both spanning the one statement, where an authored block
 * starts before anything in its body. Null for every other statement.
 */
export function wrappedImport(node: Statement): StyleImport | null {
  const child = node.type === 'AtRuleBlock' && node.rules.length === 1 ? node.rules[0]! : null;
  if (child === null || sourceStartOf(child) === NO_SPAN || sourceStartOf(child) !== sourceStartOf(node)) {
    return null;
  }
  return child.type === 'StyleImport' ? child : wrappedImport(child);
}

/**
 * Retain parser-owned document trivia.
 *
 * Keyed by the stylesheet ROOT only — one entry per document — so a `WeakMap`
 * bought nothing but an ephemeron the collector had to track. It rides on the
 * root as an ordinary field.
 */
export function withTriviaMap<T extends object>(node: T, trivia: TriviaMap): T {
  (node as { _trivia?: TriviaMap })._trivia = trivia;
  return node;
}

/** Read parser-owned document trivia attached to a canonical AST root. */
export function triviaMapOf(node: object): TriviaMap | undefined {
  return (node as { _trivia?: TriviaMap })._trivia;
}

/** Attach the parsing document's function scope to a call it built (ledger P36). */
export function withFunctionScope<T extends FunctionScopeSlot>(call: T, scope: FunctionScope | null): T {
  call._fnScope = scope;
  return call;
}

/** Whether built-in functions are ambient where this call was written. */
export function hasAmbientFunctions(call: FunctionScopeSlot): boolean {
  const scope = call._fnScope;
  return scope === null || scope.ambient;
}

/** Retain the exact source span inside a block's braces. */
export function withBodySpan<T extends object>(node: T, span: AstSourceSpan): T {
  const slots = node as Partial<BodySpanSlots>;
  slots._bs = span.start;
  slots._be = span.end;
  return node;
}

/** The body-span start offset inside a block's braces, or {@link NO_SPAN}. */
export function bodyStartOf(node: object): number {
  return (node as Partial<BodySpanSlots>)._bs ?? NO_SPAN;
}

/** The body-span end offset inside a block's braces, or {@link NO_SPAN}. */
export function bodyEndOf(node: object): number {
  return (node as Partial<BodySpanSlots>)._be ?? NO_SPAN;
}

/**
 * Read the parser-authored source span inside a block's braces.
 *
 * MATERIALIZES an object per call — see {@link sourceSpanOf}.
 */
export function bodySpanOf(node: object): AstSourceSpan | undefined {
  const slots = node as Partial<BodySpanSlots>;
  const start = slots._bs;
  if (start === undefined || start === NO_SPAN) {
    return undefined;
  }
  return { start, end: slots._be ?? NO_SPAN };
}

/** Retain authored separator/trivia runs for a raw ValueSlot array, a List, or a
 * Sequence.
 *
 * The carrier deliberately remains out-of-band: neither recursive ValueSlot
 * arrays nor the public List shape grows a dialect-specific `separators` field.
 * The same side table can therefore preserve a comma boundary on a List while
 * keeping the semantic payload (`value` + `sep`) minimal.
 */
export function withValueLayout<T extends object>(
  value: T,
  separators: ValueLayout
): T {
  /* The normal raw ValueSlot renderer already joins absent layout with one space,
   * so recording `[' ', …]` duplicates an implied fact. The one exception is a
   * Less top-level slash: its authored spacedness carries deferred-division
   * semantics (see `variableValueSlot`), so keep that boundary explicit. */
  let hasOnlyDefaultSpaces = true;
  for (const separator of separators) {
    if (separator !== ' ') {
      hasOnlyDefaultSpaces = false;
      break;
    }
  }
  if (separators.length > 0 && hasOnlyDefaultSpaces && !hasTopLevelSlash(value)) {
    return value;
  }
  layouts.set(value, separators);
  return value;
}

/**
 * Retain comment-bearing outer-boundary trivia on the separator array already
 * stored for this rare value. The symbol is non-enumerable, so public AST and
 * layout projections remain byte-identical.
 */
export function withValueBoundaryTrivia<T extends object>(
  value: T,
  separators: ValueLayout,
  boundary: ValueBoundaryTrivia
): T {
  const stored: string[] = [...separators];
  Object.defineProperty(stored, valueBoundaryTriviaKey, { value: boundary });
  layouts.set(value, stored);
  return value;
}

function hasTopLevelSlash(value: object): boolean {
  /* The same preserved-division fact reaches this table in two spellings: the raw
   * `ValueSlot[]` a declaration value keeps, and the `Sequence` a variable
   * declaration / value piece wraps it in. Both must keep the boundary explicit. */
  const own: unknown = 'parts' in value ? value.parts : undefined;
  const parts = Array.isArray(value) ? value : Array.isArray(own) ? own : null;
  if (parts === null) {
    return false;
  }
  for (const raw of parts) {
    /*
     * A call's argument array is a third carrier spelling: its items are
     * `CallArg`s (`{ value, name, spread }`), so the operand to test is the
     * argument's PAYLOAD. Reading `src` off the wrapper would answer "no slash"
     * for every function call and silently drop its authored boundary.
     */
    let part: unknown = raw;
    if (typeof part === 'object' && part !== null && 'value' in part && !('type' in part)) {
      part = part.value;
    }
    if (
      typeof part === 'object'
      && part !== null
      && 'raw' in part
      && typeof part.raw === 'string'
      && part.raw.trim() === '/'
    ) {
      return true;
    }
  }
  return false;
}

/** Read parser-authored separators for a raw ValueSlot array, List, or Sequence. */
export function valueLayoutOf(value: object): ValueLayout | undefined {
  return layouts.get(value);
}

/** Give `copy` the side-table entry `value` has (layout, boundary trivia, general-enclosed source). */
export function copyValueLayout<T extends object>(value: object, copy: T): T {
  const stored = layouts.get(value);
  if (stored !== undefined) {
    layouts.set(copy, stored);
  }
  return copy;
}

/**
 * Record the source bytes of a structured `<general-enclosed>` group
 * (media-queries-4 §3.1). The parser keeps its structure for tooling; the
 * emitter prints these bytes instead, because a browser treats the group as
 * unknown syntax that jess must neither normalize nor evaluate. Rare, so it
 * rides the same side table as value layout, under a non-enumerable key.
 */
export function withGeneralEnclosedSource<T extends object>(value: T, source: string): T {
  const previous = layouts.get(value);
  const stored: string[] = [...(previous ?? [])];
  const boundary = previous?.[valueBoundaryTriviaKey];
  if (boundary !== undefined) {
    Object.defineProperty(stored, valueBoundaryTriviaKey, { value: boundary });
  }
  Object.defineProperty(stored, generalEnclosedSourceKey, { value: source });
  layouts.set(value, stored);
  return value;
}

/**
 * Mark a `<general-enclosed>` template that carries the dialect's
 * interpolation (P16): it records no source bytes, because the interpolation is
 * evaluated, but the emitter prints the substituted template as written.
 */
export function withGeneralEnclosedTemplate<T extends object>(value: T): T {
  const previous = layouts.get(value);
  const stored: string[] = [...(previous ?? [])];
  const boundary = previous?.[valueBoundaryTriviaKey];
  if (boundary !== undefined) {
    Object.defineProperty(stored, valueBoundaryTriviaKey, { value: boundary });
  }
  Object.defineProperty(stored, generalEnclosedTemplateKey, { value: true });
  layouts.set(value, stored);
  return value;
}

/** Whether the parser marked this value a `<general-enclosed>` interpolated template. */
export function isGeneralEnclosedTemplate(value: object): boolean {
  return layouts.get(value)?.[generalEnclosedTemplateKey] === true;
}

/*
 * A condition keyword glued to its `(`: `and(`, `or(`, `not(`. CSS reads it as
 * one `<function-token>` (css-syntax-3 §4.3.4), so in a condition it is a
 * `<general-enclosed>` call, never the keyword, and the condition matches
 * nothing (media-queries-4 §3.2). The parser keeps it as that call, written as
 * authored, with its span; the condition emitter warns there.
 */
const GLUED_CONDITION_KEYWORDS = new Set(['and', 'or', 'not']);

/** Whether a condition operand is a glued `and(` / `or(` / `not(` call. */
export function isGluedConditionKeyword(value: ValueNode): value is FunctionCall {
  return value.type === 'FunctionCall' && GLUED_CONDITION_KEYWORDS.has(value.name.toLowerCase());
}

/** A glued condition keyword keeps its span: its warning points at it. */
export function withGluedKeywordSpan<T extends ValueNode>(value: T, span: AstSourceSpan): T {
  return isGluedConditionKeyword(value) ? withSourceSpan(value, span) : value;
}

/** The recorded source bytes of a structured `<general-enclosed>` group, if any. */
export function generalEnclosedSourceOf(value: object): string | undefined {
  return layouts.get(value)?.[generalEnclosedSourceKey];
}

/** Read rare parser-owned trivia at the outside edges of a typed value. */
export function valueBoundaryTriviaOf(value: object): ValueBoundaryTrivia | undefined {
  return layouts.get(value)?.[valueBoundaryTriviaKey];
}

/** Record `owner` against everything a parsed document holds. The document's own nodes are plain data, so this needs no per-type walk. */
export function recordNodeOwner<O extends object>(document: object, owner: O, owners: WeakMap<object, O>): void {
  const pending = [document];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (owners.has(value)) {
      continue;
    }
    owners.set(value, owner);
    for (const child of Object.values(value) as unknown[]) {
      if (typeof child === 'object' && child !== null) {
        pending.push(child);
      }
    }
  }
}
