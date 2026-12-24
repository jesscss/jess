/**
 * A rule whose prelude no selector reads (ledger P45). In a block, a statement
 * that is not a declaration and is followed by `{…}` is a rule (css-syntax-3
 * §5.5.5 "consume a block's contents", §5.5.6; css-nesting-1 §3.1), so it parses, and the
 * error sits on its prelude. Every dialect's grammar reads the prelude's rest
 * with the CSS base's `RulePreludeRest` (an override where a dialect adds
 * interpolation) and builds the rule's selector here.
 */
import { InvalidRulePreludeError } from '../error/diagnostics.js';
import { authoredSource } from './css-grammar-helpers.js';
import { selist, simpleSelector } from './nodes.js';
import type { SelectorList } from './nodes.js';

/** What a rule's prelude holds past any selector: its span, and the parse state its error reports through. */
export class RulePreludeRest {
  readonly start: number;
  readonly end: number;
  readonly state: unknown;

  constructor(start: number, end: number, state: unknown) {
    this.start = start;
    this.end = end;
    this.state = state;
  }
}

/** What a parse keeps on `state.document` to say where a run failed. */
export type StatementStop = {
  /** The furthest text in a block that no declaration or rule read, or -1. */
  statementStop: number;
};

function keepsStatementStop(document: unknown): document is StatementStop {
  return typeof document === 'object' && document !== null && 'statementStop' in document && typeof document.statementStop === 'number';
}

function statementStopIn(state: unknown): StatementStop | undefined {
  return typeof state === 'object' && state !== null && 'document' in state && keepsStatementStop(state.document)
    ? state.document
    : undefined;
}

/** {@link StatementStop} of a run, or -1. */
export function statementStopOf(state: unknown): number {
  return statementStopIn(state)?.statementStop ?? -1;
}

/** Entering the body of an at-rule of an unknown name as text: what no declaration read in it is no error. */
export function dropStatementStop<S>(state: S): S {
  const stop = statementStopIn(state);
  if (stop !== undefined) {
    stop.statementStop = -1;
  }
  return state;
}

/**
 * The rest of a prelude. It starts at the first text no declaration or selector
 * reads, which is where the parse stops when no `{` follows ({@link StatementStop}).
 */
export function ruleRest(start: number, end: number, state: unknown): RulePreludeRest {
  const stop = statementStopIn(state);
  if (stop !== undefined) {
    stop.statementStop = Math.max(stop.statementStop, start);
  }
  return new RulePreludeRest(start, end, state);
}

/** The error kept on the run's `state.diagnostics`, the sink the CSS, SCSS and `.jess` parses give their reducers; a raw-grammar run keeps none. */
function keepOnStateDiagnostics(error: InvalidRulePreludeError, state: unknown): void {
  const sink: unknown = typeof state === 'object' && state !== null && 'diagnostics' in state ? state.diagnostics : null;
  if (Array.isArray(sink)) {
    sink.push(error);
  }
}

/**
 * The prelude from `start` to the end of its rest, as written, in one simple
 * selector, and the error at it, reported through `report`. A raw-grammar run,
 * with no source in its state, keeps an empty selector.
 */
export function unreadableRulePrelude(
  { end, state }: RulePreludeRest,
  start: number,
  report: (error: InvalidRulePreludeError, state: unknown) => void = keepOnStateDiagnostics
): SelectorList {
  const written = typeof state === 'object' && state !== null && 'source' in state
    ? authoredSource({ start, end }, state, 'A rule prelude')
    : '';
  const text = written.trim();
  const offset = start + written.length - written.trimStart().length;
  const selector = simpleSelector(text);
  report(new InvalidRulePreludeError(offset, offset + text.length, selector), state);
  return selist(selector);
}
