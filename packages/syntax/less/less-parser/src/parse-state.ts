/**
 * The parseman `ctx.state` the Less grammar reads, and the one place it is typed.
 *
 * It lives in its own module because BOTH ends need it and neither may import
 * the other: `parse-with.ts` constructs the state and names the compiled grammar
 * table only as a type, while `grammar.ts` consumes it inside reducers. A shared
 * third module keeps that a straight line rather than a cycle.
 */
import type { Span } from 'parseman';
import type { MathMode } from '@jesscss/core';
import type { BareVariableRejection, DeprecatedSyntax, ForgivenSelectorItem, FunctionScope, SelectorCaptureProblem } from '@jesscss/core/ast';
import { deriveModuleNamespace, dropStatementStop } from '@jesscss/core/ast';
import { LessBareVariableInterpolationError, LessMissingSemicolonError, type LessRecoveredError } from './parse-error.js';

/** A held bare variable's start, end and name: what {@link rejectBareVariable} takes. */
export type HeldBareVariable = readonly [start: number, end: number, name: string];

/** What the reducers of one Less parse share and write ({@link LessParseState.document}). */
export interface LessDocumentFacts {
  /**
   * The document's built-in function scope (ledger P36): created by `parseWith`
   * from `moduleMode`, closed by the `@use`/`@compose` reducers, and attached to
   * every call node, so a close reaches the calls built before the directive.
   */
  readonly functions: FunctionScope;

  /**
   * The problems the grammar recovered from: a well-formed shape the dialect
   * cannot give meaning to — a `;`-list item (ledger P46), an ambiguous `not` —
   * is a located error diagnostic and the parse carries on (P45, owner
   * 2026-10-09). A run without it (the raw grammar) raises the problem instead.
   */
  readonly diagnostics: LessRecoveredError[];

  /** The name each `@use` before here binds. */
  readonly modules?: string[];

  /** Each bare variable ({@link holdBareVariable}) read after a call head, until the head's statement says what it is. */
  readonly bareVariables?: HeldBareVariable[];

  /** Each `:is()` / `:where()` item that is not a selector, for the compiler's warning (`forgivingSelectorItem`). */
  readonly forgivenSelectorItems?: ForgivenSelectorItem[];

  /** Each deprecated spelling read, for the compiler's warning. */
  readonly deprecated?: DeprecatedSyntax[];

  /** The furthest text in a block that nothing read, or -1 ({@link noteUnread}). */
  unread?: number;
}

/** Where a run notes the deprecated spellings it reads, on the one object its reducers share. */
export const deprecatedSyntaxOf = (state: unknown): DeprecatedSyntax[] | undefined =>
  stateOf(state)?.document?.deprecated;

export interface LessParseState extends Partial<BareVariableRejection> {
  /**
   * The input text, the trivia machinery's back-reference for slicing.
   *
   * `createLessParseState` always sets it. Without it — a run with no state —
   * `sourceFromState` returns `undefined` and the trivia helpers fall back to
   * structural layout, so the output can differ from `parse()`'s (jess#671). A
   * `<general-enclosed>` query group records its source bytes (ledger N14), so
   * an input holding one needs it.
   */
  readonly source?: string;

  /**
   * Less's `math:` policy, a PARSE-TIME input (ledger P1). The grammar resolves
   * it per operation and writes the answer onto `Operation.mathOutsideParens`;
   * the evaluator never sees the mode. `parseWith` checks the caller's option
   * once, before the run, and stores the checked mode here; reducers trust it.
   * A raw `run()` caller may omit it, and the default applies.
   */
  readonly mathMode?: MathMode;

  /**
   * What reducers write for the whole document, one shared object: a state
   * is never written in place (`withCtx` derives a new one for its scope and
   * restores the old one after), so only a reference reached from every
   * derived state carries a write back to the parse.
   */
  readonly document?: LessDocumentFacts;

  /**
   * Where a value run stops, set by what reads it and read between the run's
   * pieces: a function argument's run and an operand run stop before a
   * comparison operator, `and` or `or` (`condition`); a mixin argument's run
   * before a comparison operator only (`comparison`). A `ValueSequence` entered under a
   * stop clears it, so a value nested inside one of the run's pieces reads with
   * its own stop, never its parent's.
   */
  readonly valueStop?: ValueStop;

  /**
   * Set on the state derived inside a `selector(…)` capture (ledger P49), so a
   * selector pseudo in its argument reads a non-selector argument and records
   * it here for the capture to report (P45). Like {@link valueStop}, it exists
   * only on derived states, so the document-level state keeps four members.
   */
  readonly selectorCapture?: SelectorCaptureFacts;

  /**
   * The grammar context a derived state is read under, for the gates that
   * read it: `var-fallback` in a `var()` fallback, where a value run goes on past
   * an `@{…}`; `at-rule-value` in the
   * value of a generic prelude's `(name: value)`, where a bare `@name` is a Less
   * variable; `at-rule-braces` in a `{…}` of such a prelude, where it is text;
   * `at-rule-rest` in what follows the call head that opened one, where a call's text goes on;
   * `at-rule-body` in the block of an at-rule with no grammar of its own.
   * Like {@link valueStop}, it exists only on derived states.
   */
  readonly context?: LessContext;
}

/** The reducer of text in a block that nothing read: it notes the place, for the error of a run that stops there. */
export function noteUnread(_children: unknown, _fields: unknown, span: Span, _rawChildren: unknown, _triviaLog: unknown, state: unknown): undefined {
  const document = stateOf(state)?.document;
  if (document !== undefined) {
    document.unread = Math.max(document.unread ?? -1, span.start);
  }
  return undefined;
}

/** The start {@link noteUnread} noted, or -1. */
export function unreadOf(state: unknown): number {
  return stateOf(state)?.document?.unread ?? -1;
}

/** Entering a body read as text: a place noted in it, unread or where a declaration stopped, is no error. */
export function dropUnread(state: LessParseState | undefined): LessParseState | undefined {
  if (state?.document !== undefined) {
    state.document.unread = -1;
  }
  return dropStatementStop(state);
}

/** A grammar context ({@link LessParseState.context}). */
export type LessContext = 'var-fallback' | 'at-rule-value' | 'at-rule-braces' | 'at-rule-rest' | 'at-rule-body';

// The grammar context of the state a gate reads (LessParseState.context).
export function contextOf(state: unknown): LessContext | undefined {
  return stateOf(state)?.context;
}

/** What a selector pseudo inside a capture records for it ({@link LessParseState.selectorCapture}). */
export interface SelectorCaptureFacts {
  /** The first argument a pseudo in the capture could not read as a selector list. */
  problem?: SelectorCaptureProblem;
}

/** The capture being read ({@link LessParseState.selectorCapture}), or `undefined` outside one. */
export function selectorCaptureOfState(state: unknown): SelectorCaptureFacts | undefined {
  return stateOf(state)?.selectorCapture;
}

/** Where a call argument's value run stops ({@link LessParseState.valueStop}). */
export type ValueStop = 'condition' | 'comparison';

/** The stop of the value run being read ({@link LessParseState.valueStop}), for the grammar's gates. */
export function valueStopOf(state: unknown): ValueStop | undefined {
  return stateOf(state)?.valueStop;
}

/**
 * A bare `@name` in a query group outside a declaration value (ledger P7): the
 * shared query reducers see the group whole, and reject it through this.
 */
export function rejectBareVariable(start: number, end: number, name: string): never {
  throw new LessBareVariableInterpolationError(start, end, name);
}

// A bare `@name` in a prelude is an error (ledger P7), raised where it is read.
// After the call head that opened the prelude, in a document that imports a
// module, it is held until the statement is known: past `@less.each(…)`, what
// lost its `;` is the call.
export function holdBareVariable(name: string, { start, end }: Span, state: unknown): string {
  const document = contextOf(state) === 'at-rule-rest' ? documentOf(state) : undefined;
  if (!document?.modules?.length) {
    return rejectBareVariable(start, end, name);
  }
  document.bareVariables?.push([start, end, name]);
  return `@${name}`;
}

// Drop what was held since `start`, where the statement there is a module's call. Any other stays, and is the error.
export function dropBareVariables(start: number, state: unknown): void {
  const held = documentOf(state)?.bareVariables ?? [];
  const from = held.findIndex(([at]) => at >= start);
  if (from >= 0) {
    held.splice(from);
  }
}

// A bare variable still held when a run ends is its error, and the first: over any the run raised after it.
export function rejectHeldBareVariable(state: unknown): void {
  const held = documentOf(state)?.bareVariables?.[0];
  if (held !== undefined) {
    rejectBareVariable(...held);
  }
}

// Whether `name` is a module an `@use` before here imports.
export function isImportedModule(name: string, state: unknown): boolean {
  return documentOf(state)?.modules?.includes(name) === true;
}

// An `@use` binds its module's name and puts the document in modern mode ({@link closeAmbientFunctions}).
export function importModule(path: string, state: unknown): void {
  closeAmbientFunctions(state);
  const name = deriveModuleNamespace(path);
  if (name !== null) {
    documentOf(state)?.modules?.push(name);
  }
}

/** The public Less default, shared by wrapper and raw-grammar entry points. */
export const DEFAULT_LESS_MATH_MODE: MathMode = 'parens-division';

/**
 * The state a reducer runs under. `parseWith` builds it from checked options,
 * and a raw `run()` caller supplies it as a `LessParseState` or not at all;
 * parseman passes it through as `unknown`, so this is the one place it is
 * typed. Nothing here re-checks it.
 */
function stateOf(state: unknown): LessParseState | undefined {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the state is parseWith's LessParseState or absent; parseman types it `unknown`.
  return state as LessParseState | undefined;
}

/** The `math:` policy of the parse a reducer runs in ({@link LessParseState.mathMode}). */
export function mathModeOf(state: unknown): MathMode {
  return stateOf(state)?.mathMode ?? DEFAULT_LESS_MATH_MODE;
}

/** What the reducers of this parse share ({@link LessParseState.document}), or `undefined` for a raw `run()`. */
function documentOf(state: unknown): LessDocumentFacts | undefined {
  return stateOf(state)?.document;
}

/**
 * The document's function scope, or `null` for a state without one (a raw
 * `run()` with no state). Read on every call node, so no re-validation of the
 * state `parseWith` itself built.
 */
export function functionScopeOf(state: unknown): FunctionScope | null {
  return documentOf(state)?.functions ?? null;
}

/** The recovered-problem sink `parseWith` gave this run, or `null` (a raw `run()`). */
export function diagnosticsOf(state: unknown): LessRecoveredError[] | null {
  return documentOf(state)?.diagnostics ?? null;
}

/** A problem the grammar recovered from (P45): kept on the document, or raised by a raw-grammar run that keeps none. */
export function reportRecovered(error: LessRecoveredError, state: unknown): void {
  const sink = diagnosticsOf(state);
  if (sink === null) {
    throw error;
  }
  sink.push(error);
}

/** Where a call's `;` is missing: the start of what follows it. */
export class MissingSemicolon {
  readonly at: number;

  constructor(at: number) {
    this.at = at;
  }
}

/** The statement a call is, with its missing `;` reported where the grammar found it gone (owner 2026-12-26). */
export function endedCall<T extends object>(call: T, children: readonly unknown[], state: unknown): T {
  const missing = children.find(child => child instanceof MissingSemicolon);
  if (missing !== undefined) {
    reportRecovered(new LessMissingSemicolonError(missing.at, call), state);
  }
  return call;
}

/** A module directive (`@use`/`@compose`) puts the document in modern mode (ledger P36). */
export function closeAmbientFunctions(state: unknown): void {
  const scope = functionScopeOf(state);
  if (scope !== null) {
    scope.ambient = false;
  }
}
