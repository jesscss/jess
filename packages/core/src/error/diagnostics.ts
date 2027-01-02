import type { Deprecation } from '../deprecation.js';
import { type ParseErrorCode, type Phase, isJessErrorCode, isParseErrorCode, leadingSeparatorValueText, resolveTemplate } from './codes.js';
import { preludeUrlToken } from '../ast/css-syntax.js';
import { INJECTED_TEXT_NOTE, authoredLineCol, fileAt, lineColAt, extractRelevantLines, preparedOffsetAt, type SourceOwner } from './code-frame.js';
import {
  JessError,
  inlineSpanEnd,
  type JessErrorInit,
  type LocNode,
  type TreeContextLike
} from './jess-error.js';

/**
 * Normalized error format for all phases (lexing, parsing, evaluation).
 * This is the format returned by safeParse/safeRender methods.
 */
export interface ErrorDiagnostic {
  code: string;
  phase: Phase;
  message: string;
  reason: string;
  fix: string;
  note?: string;

  file?: {
    name: string;
    path: string;
    fullPath: string;
    source?: string;

    /** Where the authored file sits in a host-prepared `source` (see {@link SourceOwner}). */
    sourceOffset?: number;
    sourceEnd?: number;
  };
  filePath?: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;

  /**
   * Relevant source lines for code frame display, keyed by 1-indexed line number
   * (error line + before/after context), e.g. `{ 55: 'before', 56: 'err', 57: 'after' }`.
   */
  lines?: Record<number, string>;
}

/**
 * The fact shape exposed by a direct parser when Parseman cannot produce the
 * requested document. `offset` stays an internal recognition fact: the public
 * diagnostic boundary derives the user-facing line, column, and code frame
 * from the source that the plugin already owns.
 */
export interface ParserFailure {
  readonly code?: ParseErrorCode;
  readonly offset: number;
  readonly endOffset?: number;
  readonly line?: number;
  readonly column?: number;
  readonly endLine?: number;
  readonly endColumn?: number;
  readonly expected?: readonly string[];
  readonly reason?: string;
  readonly fix?: string;

  /** `offset` is the text the parser could not read, not the start of the statement it gave up on. */
  readonly exact?: boolean;
}

export type ParserDiagnosticOptions = {
  dialect: string;
  error: unknown;
  filePath: string;
  source: string;
};

function parserFailureFrom(error: unknown): ParserFailure | undefined {
  if (typeof error !== 'object' || error === null || !('offset' in error)) {
    return undefined;
  }
  const offset = error.offset;
  if (typeof offset !== 'number' || !Number.isFinite(offset)) {
    return undefined;
  }
  const endOffset =
    'endOffset' in error
    && typeof error.endOffset === 'number'
    && Number.isFinite(error.endOffset)
      ? error.endOffset
      : undefined;
  const line =
    'line' in error && typeof error.line === 'number' && Number.isFinite(error.line)
      ? error.line
      : undefined;
  const column =
    'column' in error && typeof error.column === 'number' && Number.isFinite(error.column)
      ? error.column
      : undefined;
  const endLine =
    'endLine' in error && typeof error.endLine === 'number' && Number.isFinite(error.endLine)
      ? error.endLine
      : undefined;
  const endColumn =
    'endColumn' in error && typeof error.endColumn === 'number' && Number.isFinite(error.endColumn)
      ? error.endColumn
      : undefined;
  const expected =
    'expected' in error && Array.isArray(error.expected)
      ? Array.from(new Set(error.expected.filter(
          (value): value is string => typeof value === 'string'
        )))
      : undefined;
  const code =
    'code' in error && typeof error.code === 'string' && isParseErrorCode(error.code)
      ? error.code
      : undefined;
  const reason =
    'reason' in error && typeof error.reason === 'string'
      ? error.reason
      : undefined;
  const fix =
    'fix' in error && typeof error.fix === 'string' ? error.fix : undefined;
  const exact = 'exact' in error && error.exact === true;
  return { code, offset, endOffset, line, column, endLine, endColumn, expected, reason, fix, exact };
}

type ParserExpectedSummary = {
  readonly code:
    | 'parse/invalid-value'
    | 'parse/syntax-error'
    | 'parse/unterminated-string';
  readonly message: string;
  readonly reason: string;
  readonly fix: string;
};

type ParserSourceSummary = ParserExpectedSummary & {
  readonly offset: number;

  /** For a delimiter still open at the end of the source: where it opens. */
  readonly openOffset?: number;
};

const SINGLE_QUOTE = '\u0027';

function hasExpected(expected: ReadonlySet<string>, value: string): boolean {
  return expected.has(value);
}

/**
 * A clean, human message for a parse failure, chosen from the SHAPE of the
 * expected set — never by printing the set. Parseman surfaces expected atoms as
 * regex literals and lexer token-class names; joining them into the message
 * leaks parser internals to the author and makes the text a function of the
 * compiled table. Each dialect surfaces its value atoms its own way, so its
 * parser says whether the set is a value position (`atValue`).
 */
export function expectedMessage(dialect: string, expected: readonly string[], atValue: boolean): string {
  if (expected.length === 0) {
    return `Unexpected ${dialect} syntax.`;
  }
  const expectedSet = new Set(expected);

  /*
   * The one at-rule-specific atom here. The `@charset` prelude is a
   * `<string>` and nothing else (css-syntax-3 §3.2), so a refusal there has a
   * real answer to give and must not read as the generic fallback. Emitted by
   * the css grammar's `CHARSET_PRELUDE_EXPECTED`; the spelling is duplicated
   * here for the same reason `'")"'` is — this module holds no grammar import.
   */
  if (hasExpected(expectedSet, '@charset quoted string')) {
    return 'An @charset prelude must be a quoted string, as in @charset "utf-8";.';
  }
  if (hasExpected(expectedSet, '")"')) {
    return 'Missing closing parenthesis.';
  }
  if (expectedSet.size === 1) {
    if (hasExpected(expectedSet, '"]"')) {
      return 'Missing closing bracket.';
    }
    if (hasExpected(expectedSet, '"}"')) {
      return 'Missing closing brace.';
    }
  }
  if (atValue) {
    return `Unexpected ${dialect} syntax. Expected a ${dialect} value.`;
  }
  if (hasExpected(expectedSet, '";"')) {
    return 'Missing semicolon.';
  }
  return `Unexpected ${dialect} syntax. Expected valid ${dialect} syntax here.`;
}

/** A `#` and its hex digits, where a value starts: here, or after a `:` or `,`. */
const HEX_DIGITS = /([:,]\s*)?#([\da-f]+)(?![\w-])/iy;

/** A `+` or `-` with a space before it and none after, as in `1px +2px`. */
const GLUED_SIGN = /(?<=\s)[+-](?=[\d.@$(])/y;

/** The wording for two mistakes that stop a parser on text it can name, and where that text is; else `undefined`. */
export function knownMistake(input: string, stop: number): { at: number; message: string; reason: string; fix: string } | undefined {
  HEX_DIGITS.lastIndex = stop;
  const hex = HEX_DIGITS.exec(input);
  const digits = hex?.[2]!.length;
  if (hex !== null && digits !== 3 && digits !== 4 && digits !== 6 && digits !== 8) {
    return {
      at: stop + (hex[1]?.length ?? 0),
      message: `"#${hex[2]}" is not a color.`,
      reason: `A hex color has 3, 4, 6 or 8 digits, and this has ${digits}.`,
      fix: 'Correct the color.'
    };
  }
  GLUED_SIGN.lastIndex = stop;
  const sign = GLUED_SIGN.exec(input)?.[0];
  return sign === undefined
    ? undefined
    : {
        at: stop,
        message: `A space is missing after "${sign}".`,
        reason: `With a space before "${sign}" and none after, it is the sign of the next value, not math.`,
        fix: `Write a space on both sides of "${sign}".`
      };
}

/** What a parser says when its run completed over a value that is not a document: a defect in the grammar, not in the source. */
export function noStylesheet(dialect: string): { message: string; reason: string; fix: string } {
  return {
    message: `${dialect} parser did not produce a stylesheet.`,
    reason: `The ${dialect} parser matched the input but returned a value that is not a stylesheet document.`,
    fix: 'Report this as a parser bug with the source that triggered it.'
  };
}

function expectedValueSummary(
  dialect: string,
  expected: readonly string[] | undefined
): ParserExpectedSummary | undefined {
  if (expected === undefined || expected.length === 0) {
    return undefined;
  }
  const expectedSet = new Set(expected);
  const looksLikeValueProduction =
    hasExpected(expectedSet, 'NumberToken')
    && hasExpected(expectedSet, 'DimensionUnit')
    && hasExpected(expectedSet, 'not(regex)')
    && (
      hasExpected(expectedSet, 'LessSyntaxKeyword')
      || hasExpected(expectedSet, 'HexColor')
    );
  if (!looksLikeValueProduction) {
    return undefined;
  }
  return {
    code: 'parse/invalid-value',
    message: 'Invalid value.',
    reason: `${dialect} expected a value here, but this token cannot start one.`,
    fix: 'Rewrite this position as a valid value or move the syntax into a statement position.'
  };
}

function expectedClosingDelimiterSummary(
  dialect: string,
  expected: readonly string[] | undefined
): ParserExpectedSummary | undefined {
  if (expected?.length !== 1) {
    return undefined;
  }
  switch (expected[0]) {
    case '")"':
      return {
        code: 'parse/syntax-error',
        message: 'Missing closing parenthesis.',
        reason: `${dialect} expected ')' to close the open construct before this token.`,
        fix: 'Add the missing \')\' or remove the unmatched \'(\'.'
      };
    case '"]"':
      return {
        code: 'parse/syntax-error',
        message: 'Missing closing bracket.',
        reason: `${dialect} expected ']' to close the open construct before this token.`,
        fix: 'Add the missing \']\' or remove the unmatched \'[\'.'
      };
    case '"}"':
      return {
        code: 'parse/syntax-error',
        message: 'Missing closing brace.',
        reason: `${dialect} expected '}' to close the open construct before this token.`,
        fix: 'Add the missing \'}\' or remove the unmatched \'{\'.'
      };
    default:
      return undefined;
  }
}

function expectedSemicolonSummary(
  dialect: string,
  expected: readonly string[] | undefined
): ParserExpectedSummary | undefined {
  /* An at-rule's header can end at a `{` too. */
  if (expected?.includes('";"') !== true || expected.some(token => token !== '";"' && token !== '"{"')) {
    return undefined;
  }
  return {
    code: 'parse/syntax-error',
    message: 'Missing semicolon.',
    reason: `${dialect} expected ';' before this token.`,
    fix: 'Add the missing \';\' or rewrite the statement.'
  };
}

/**
 * Parseman surfaces the class/id selector matcher as a regex literal whose
 * source begins with the `[.#]` character class. Recognizing it by that prefix
 * lets the classifier name a selector frame without ever printing the regex.
 */
function isClassOrIdSelectorToken(token: string): boolean {
  return token.startsWith('/[.#]');
}

/**
 * The deepest frame at a rule/selector position: the parser could continue with
 * a block (`{`), a combinator (`>`), another class/id selector, or a mixin call
 * (`(`), and the token here starts none of them. Under the 0.46.0 OP_CHOICE
 * union bug this set was widened into the value-atom signature and mislabeled
 * "Invalid value."; 0.48.1's honest narrowing exposes the true frame, so it gets
 * its own clean summary rather than falling through to a regex-leaking fallback.
 */
function expectedSelectorContextSummary(
  dialect: string,
  expected: readonly string[] | undefined
): ParserExpectedSummary | undefined {
  if (expected === undefined || expected.length === 0) {
    return undefined;
  }
  const expectedSet = new Set(expected);
  const canOpenBlock = hasExpected(expectedSet, '"{"');
  const canCallMixin = hasExpected(expectedSet, '"("');
  const canContinueSelector =
    hasExpected(expectedSet, '/>/') || expected.some(isClassOrIdSelectorToken);
  if (!(canOpenBlock && canCallMixin && canContinueSelector)) {
    return undefined;
  }
  return {
    code: 'parse/syntax-error',
    message: 'Expected a selector, mixin call, or block.',
    reason: `${dialect} expected a selector, mixin call, or block to continue here, but this token starts none of them.`,
    fix: 'Continue the selector, call a mixin, or open a block with \'{\'.'
  };
}

function expectedSyntaxSummary(
  dialect: string,
  expected: readonly string[] | undefined
): ParserExpectedSummary | undefined {
  return (
    expectedValueSummary(dialect, expected)
    ?? expectedClosingDelimiterSummary(dialect, expected)
    ?? expectedSemicolonSummary(dialect, expected)
    ?? expectedSelectorContextSummary(dialect, expected)
  );
}

/**
 * Which expected tokens are safe to print verbatim in the generic fallback
 * reason. Only quoted character/string literals (e.g. `";"`, `"{"`) name a
 * concrete character the author can act on; regex literals and lexer
 * token-class names are parser internals and must never reach the user. This is
 * defense in depth: every specific frame gets a summary above, but a frame no
 * summary recognizes still cannot dump a regex source string.
 */
function surfaceableExpectedTokens(expected: readonly string[]): string[] {
  return expected.filter(token => /^".*"$/.test(token));
}

function matchingCloser(opener: string): string | undefined {
  switch (opener) {
    case '(':
      return ')';
    case '[':
      return ']';
    case '{':
      return '}';
    default:
      return undefined;
  }
}

/** The delimiter that closes the one opened at `offset`, if one is open there. */
function closerAt(source: string, offset: number | undefined): string | undefined {
  return offset === undefined ? undefined : matchingCloser(source[offset]!);
}

function isOpeningDelimiter(value: string): boolean {
  return value === '(' || value === '[' || value === '{';
}

function isClosingDelimiter(value: string): boolean {
  return value === ')' || value === ']' || value === '}';
}

/**
 * Does the `{` at `index` open a block that follows a parenthesized head — the
 * `)` `{` signature of a Less mixin body, guard, or detached-ruleset argument
 * such as `each(list, #(k) { … })`? Its `{` sits inside the still-open `(` of
 * `each(`, which the naive scan would otherwise read as an unclosed paren. The
 * `(` is legitimately closed later, so a `{` whose previous non-space character
 * is a closing delimiter is a real block, not a missing `)`. A genuinely
 * unclosed prelude like `@media (foo {` has an identifier there, not a closer,
 * and still reports.
 */
function followsClosingDelimiter(source: string, index: number): boolean {
  for (let i = index - 1; i >= 0; i--) {
    const ch = source[i]!;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
      continue;
    }
    return isClosingDelimiter(ch);
  }
  return false;
}

/**
 * The last offset of a comment or an unquoted `url(…)` that starts at `at`, or
 * `at` when none does. Neither holds a delimiter: a `//` or `{` in a URL is URL.
 */
function delimiterFreeRunEnd(source: string, at: number): number {
  if (source.startsWith('//', at)) {
    const newline = source.indexOf('\n', at + 2);
    return newline === -1 ? source.length - 1 : newline;
  }
  if (source.startsWith('/*', at)) {
    const close = source.indexOf('*/', at + 2);
    return close === -1 ? source.length - 1 : close + 1;
  }
  preludeUrlToken.lastIndex = at;
  return (source[at] === 'u' || source[at] === 'U') && preludeUrlToken.test(source) ? preludeUrlToken.lastIndex - 1 : at;
}

function delimiterConflictSummary(
  dialect: string,
  source: string
): ParserSourceSummary | undefined {
  /* The offset of every delimiter still open, innermost last. */
  const opens: number[] = [];
  let quote: string | undefined;
  let quoteOffset = -1;

  for (let i = 0; i < source.length; i++) {
    const current = source[i]!;

    if (quote !== undefined) {
      if (current === '\\') {
        i++;
        continue;
      }
      if (current === quote) {
        quote = undefined;
        quoteOffset = -1;
      }
      continue;
    }

    const opaque = delimiterFreeRunEnd(source, i);
    if (opaque > i) {
      i = opaque;
      continue;
    }
    if (current === '"' || current === SINGLE_QUOTE) {
      quote = current;
      quoteOffset = i;
      continue;
    }
    if (isOpeningDelimiter(current)) {
      const top = closerAt(source, opens[opens.length - 1]);
      const insideBlock = opens.some(open => source[open] === '{');
      if (
        top !== undefined
        && top !== '}'
        && current === '{'
        && !insideBlock
        && !followsClosingDelimiter(source, i)
      ) {
        const summary = expectedClosingDelimiterSummary(dialect, [`"${top}"`]);
        return summary === undefined ? undefined : { ...summary, offset: i };
      }
      opens.push(i);
      continue;
    }
    if (isClosingDelimiter(current)) {
      const top = closerAt(source, opens[opens.length - 1]);
      if (top === undefined) {
        continue;
      }
      if (top !== current) {
        const summary = expectedClosingDelimiterSummary(dialect, [`"${top}"`]);
        return summary === undefined ? undefined : { ...summary, offset: i };
      }
      opens.pop();
    }
  }

  if (quote !== undefined) {
    return {
      code: 'parse/unterminated-string',
      message: 'Unterminated string.',
      reason: `${dialect} expected the quoted string to be closed before the end of the source.`,
      fix: 'Add the missing closing quote.',
      offset: quoteOffset
    };
  }

  const openOffset = opens[opens.length - 1];
  const top = closerAt(source, openOffset);
  if (top === undefined) {
    return undefined;
  }
  const summary = expectedClosingDelimiterSummary(dialect, [`"${top}"`]);
  return summary === undefined ? undefined : { ...summary, offset: source.length, openOffset };
}

function sourceSyntaxSummary(
  dialect: string,
  source: string,
  failure: ParserFailure | undefined
): ParserSourceSummary | undefined {
  if (
    failure === undefined
    || (failure.code !== undefined && failure.code !== 'parse/syntax-error')
  ) {
    return undefined;
  }
  if (expectedSyntaxSummary(dialect, failure.expected) !== undefined) {
    return undefined;
  }
  const summary = delimiterConflictSummary(dialect, source);

  /* The first problem in the source is the one to report. */
  return summary !== undefined && failure.exact === true && failure.offset < summary.offset ? undefined : summary;
}

/**
 * Convert a direct-parser failure into the compiler's source-backed diagnostic
 * contract. Parser packages expose recognition facts only; plugins call this
 * once with their source so every public parse diagnostic has a 1-based site
 * and a code frame.
 */
export function parserDiagnostic({
  dialect,
  error,
  filePath,
  source
}: ParserDiagnosticOptions): ErrorDiagnostic {
  const failure = parserFailureFrom(error);
  const sourceSummary = sourceSyntaxSummary(dialect, source, failure);
  const offset = Math.max(
    0,
    Math.min(source.length, sourceSummary?.offset ?? failure?.offset ?? 0)
  );
  const endOffset =
    failure?.endOffset === undefined
      ? undefined
      : Math.max(offset, Math.min(source.length, failure.endOffset));

  /*
   * The failure's own line/column describe `failure.offset`. A source summary
   * re-localises to a better offset, and taking the position from one and the
   * offset from the other would point the caret and the reported line at two
   * different places, so the summary's offset wins the position too.
   */
  const startLoc =
    sourceSummary === undefined && failure?.line !== undefined && failure.column !== undefined
      ? { line: failure.line, column: failure.column }
      : lineColAt(source, offset);
  const endLoc =
    failure?.endLine !== undefined && failure.endColumn !== undefined
      ? { line: failure.endLine, column: failure.endColumn }
      : endOffset === undefined ? undefined : lineColAt(source, endOffset);
  const message = error instanceof JessError
    ? error.message
    : error instanceof Error
      ? error.message
      : `${dialect} parser error.`;
  const expected = failure?.expected;
  const expectedSummary =
    failure?.code === undefined || failure.code === 'parse/syntax-error'
      ? expectedSyntaxSummary(dialect, expected)
      : undefined;
  const syntaxSummary = expectedSummary ?? sourceSummary;
  return {
    code: syntaxSummary?.code ?? failure?.code ?? 'parse/syntax-error',
    phase: 'parse',
    message: syntaxSummary?.message ?? message,
    reason:
      sourceSummary?.reason
      ?? failure?.reason
      ?? expectedSummary?.reason
      ?? ((): string => {
        const surfaceable = expected ? surfaceableExpectedTokens(expected) : [];
        return surfaceable.length > 0
          ? `The parser expected ${surfaceable.join(', ')}.`
          : 'The parser could not continue at this source location.';
      })(),
    fix:
      sourceSummary?.fix
      ?? failure?.fix
      ?? expectedSummary?.fix
      ?? `Check the ${dialect} source against the supported grammar.`,
    file: { name: filePath, path: filePath, fullPath: filePath, source },
    filePath,
    line: startLoc.line,
    column: startLoc.column,
    endLine: endLoc?.line,
    endColumn: endLoc?.column,
    lines: extractRelevantLines(source, startLoc.line)
  };
}

/**
 * A parse error at the end of host-prepared text, for a delimiter still open
 * there, belongs to the text that opened it, not to the text the input ends in:
 * an unclosed `{` in the file swallows `modifyVars` appended after it, and one
 * in `globalVars` swallows the file. One the file opened is placed at the end
 * of the file, where it is without injected text; one injected text opened is
 * placed at its opener, in that text (ledger O16).
 */
function atUnclosedOpener<T extends ErrorDiagnostic | WarningDiagnostic>(diagnostic: T, source: string, owner: SourceOwner): T {
  if (diagnostic.phase !== 'parse' || preparedOffsetAt(source, diagnostic.line, diagnostic.column, owner) !== source.length) {
    return diagnostic;
  }

  /* The dialect only words the summary's reason, which is not read here. */
  const opener = delimiterConflictSummary('', source)?.openOffset;
  if (opener === undefined) {
    return diagnostic;
  }
  const at = lineColAt(source, fileAt(owner, source, opener) === owner ? owner.sourceEnd ?? source.length : opener);
  return {
    ...diagnostic,
    line: at.line,
    column: at.column,
    endLine: undefined,
    endColumn: undefined,
    lines: diagnostic.lines === undefined ? undefined : extractRelevantLines(source, at.line)
  };
}

/**
 * A diagnostic a parser reported against host-prepared text (Less `banner` /
 * `globalVars` written ahead of the file), re-positioned in the file as authored
 * (ledger O16): its line, column and code frame count from where the file
 * starts, and its file carries that start so a later frame does too. One in the
 * injected text keeps the prepared text's lines and says where it is
 * ({@link fileAt}).
 */
export function inAuthoredFile<T extends ErrorDiagnostic | WarningDiagnostic>(
  found: T,
  source: string,
  owner: SourceOwner
): T {
  const diagnostic = atUnclosedOpener(found, source, owner);
  const start = authoredLineCol(source, diagnostic.line, diagnostic.column, owner);
  if (start === undefined) {
    return { ...diagnostic, note: diagnostic.note ?? INJECTED_TEXT_NOTE };
  }
  const end = diagnostic.endLine === undefined || diagnostic.endColumn === undefined
    ? undefined
    : authoredLineCol(source, diagnostic.endLine, diagnostic.endColumn, owner);
  return {
    ...diagnostic,
    file: diagnostic.file === undefined ? undefined : { ...diagnostic.file, ...owner },
    line: start.line,
    column: start.column,
    endLine: end?.line,
    endColumn: end?.column,
    lines: diagnostic.lines === undefined ? undefined : extractRelevantLines(source, start.line, 1, owner)
  };
}

/**
 * Normalized warning format for all phases (lexing, parsing, evaluation).
 * This is the format returned by safeParse/safeRender methods.
 */
export interface WarningDiagnostic {
  code: string;
  phase: Phase;
  message: string;
  reason: string;
  fix: string;
  note?: string;

  file?: {
    name: string;
    path: string;
    fullPath: string;

    // Note: source is NOT included - use 'lines' property for code frame display
  };
  filePath?: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;

  /** Relevant source lines for code frame display (see `ErrorDiagnostic.lines`). */
  lines?: Record<number, string>;
}

/* =========================
 * Factories
 * ========================= */

export function makeJessError(init: JessErrorInit): JessError {
  return new JessError(init);
}

/**
 * A value led by a `/` or `*` with nothing on its left (ledger P33), which a
 * parser recognizes so the error sits on the value it leads; the parse
 * carries on (P45). One class for every dialect that reads one.
 */
export class LeadingSeparatorValueError extends SyntaxError {
  readonly code = 'parse/leading-separator-value' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason: string;
  readonly fix: string;

  /** The value the parse kept for it; a report whose value is not in the accepted tree is dropped. */
  readonly recoveredValue: object;

  constructor(offset: number, endOffset: number, operator: string, recoveredValue: object) {
    const text = leadingSeparatorValueText(operator);
    super(text.summary);
    this.name = 'LeadingSeparatorValueError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.reason = text.reason;
    this.fix = text.fix;
    this.recoveredValue = recoveredValue;
  }
}

/**
 * A rule whose prelude no selector reads: its block makes it a rule, so it parses
 * and the error sits on the prelude (ledger P45).
 */
export class InvalidRulePreludeError extends SyntaxError {
  readonly code = 'parse/invalid-rule-prelude' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason: string;
  readonly fix: string;

  /** The selector the parse kept for it; a report whose value is not in the accepted tree is dropped. */
  readonly recoveredValue: object;

  constructor(offset: number, endOffset: number, recoveredValue: object) {
    const text = ERR.invalidRulePrelude();
    super(text.message);
    this.name = 'InvalidRulePreludeError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.reason = text.reason ?? '';
    this.fix = text.fix ?? '';
    this.recoveredValue = recoveredValue;
  }
}

/**
 * How a dialect writes the statement that exposes variables and the sigil that
 * starts a read of one (ledger A20): Less `@expose` and `@`, `.jess` `@-expose`
 * and `$`.
 */
export type ExposeSpelling = {
  readonly keyword: string;
  readonly sigil: string;
};

/**
 * An expose written as a declaration, `@expose @brand: red;` (ledger A20): it
 * names variables and does not declare one. The declaration is kept, so the rest
 * of the document still evaluates (P45). One class for every dialect.
 */
export class ExposeDeclarationError extends SyntaxError {
  readonly code = 'parse/expose-declaration' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason: string;
  readonly fix: string;

  /** The declaration the parse kept; a report whose value is not in the accepted tree is dropped. */
  readonly recoveredValue: object;

  constructor(offset: number, endOffset: number, name: string, spelling: ExposeSpelling, recoveredValue: object) {
    const text = resolveTemplate('parse/expose-declaration', { ...spelling, name });
    super(text.summary);
    this.name = 'ExposeDeclarationError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.reason = text.reason;
    this.fix = text.fix;
    this.recoveredValue = recoveredValue;
  }
}

/**
 * An expose that is not a comma-separated list of variable names (ledger A20),
 * such as `@expose brand gap;` or `@expose;`: parsed whole, never written as
 * CSS, and reported (P45). One class for every dialect.
 */
export class MalformedExposeError extends SyntaxError {
  readonly code = 'parse/malformed-expose' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason: string;
  readonly fix: string;

  /** The statement the parse kept; a report whose value is not in the accepted tree is dropped. */
  readonly recoveredValue: object;

  constructor(offset: number, endOffset: number, spelling: ExposeSpelling, recoveredValue: object) {
    const text = resolveTemplate('parse/malformed-expose', { ...spelling });
    super(text.summary);
    this.name = 'MalformedExposeError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.reason = text.reason;
    this.fix = text.fix;
    this.recoveredValue = recoveredValue;
  }
}

/**
 * Sass's `if($condition, $if-true, $if-false)`, which Dart Sass deprecates in
 * favor of CSS `if()` (its deprecation `if-function`). A parse WARNING: the
 * call is still evaluated, as Dart Sass evaluates it.
 */
export class DeprecatedIfFunctionWarning extends SyntaxError {
  readonly code = 'parse/deprecated-if-function' as const;
  readonly severity = 'warn' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason: string;
  readonly fix: string;

  constructor(offset: number, endOffset: number) {
    const text = resolveTemplate('parse/deprecated-if-function', {});
    super(text.summary);
    this.name = 'DeprecatedIfFunctionWarning';
    this.offset = offset;
    this.endOffset = endOffset;
    this.reason = text.reason;
    this.fix = text.fix;
  }
}

const NO_VISITORS = 'Less v5 has no visitor API: remove the plugin, or port what it does to a function plugin or to a step that runs on the compiled CSS.';
const NO_PRE_PROCESSORS = 'Less v5 does not run source pre-processors: remove the plugin, and import what it adds or change the source before it reaches the compiler.';
const NO_POST_PROCESSORS = 'A script loaded with @plugin runs in a sandbox, and cannot change the finished CSS: pass the plugin in the plugins option of less.render() or lessPlugin({ plugins }), or to lessc as --plugin.';
const NO_FILE_MANAGERS = 'Only the Less plugin loads imports: pass the plugin that has the file manager to it, in the plugins option of less.render() or lessPlugin({ plugins }). Imports from packages need no plugin (@jesscss/plugin-node-modules).';
const VALUES_ONLY = 'A Less v5 plugin can add functions that return a value (a dimension, color, string, keyword or list), but cannot build or change rules: remove the plugin, and write the rules in the stylesheet.';

/*
 * Less 4 tree nodes beyond the function-plugin value surface, each with the
 * reason it is not provided. Both plugin runtimes refuse `tree.<Name>` and its
 * 4.x factory `less.<name>()` (A12).
 */
const UNSUPPORTED_TREE_NODE_REASONS: ReadonlyArray<readonly [string, string]> = [
  ['AtRule', `At-rules are statements, not values. ${VALUES_ONLY}`],
  ['Attribute', `Attribute selectors are selector structure. ${VALUES_ONLY}`],
  ['Combinator', `Combinators are selector structure. ${VALUES_ONLY}`],
  ['Condition', `Guard conditions are evaluated by the compiler. ${VALUES_ONLY}`],
  ['Element', `Selector elements are selector structure. ${VALUES_ONLY}`],
  ['Extend', `:extend is resolved by the compiler. ${VALUES_ONLY}`],
  ['Import', `@import is resolved while documents load, before plugin functions run. ${VALUES_ONLY}`],
  ['JavaScript', 'Inline JavaScript evaluation was removed: write the expression as a function plugin.'],
  ['Media', `@media is a statement, not a value. ${VALUES_ONLY}`],
  ['MixinCall', `Mixin calls are dispatched by the compiler. ${VALUES_ONLY}`],
  ['MixinDefinition', `Mixin definitions are statements, not values. ${VALUES_ONLY}`],
  ['mixin', `Mixins are defined and called by the compiler. ${VALUES_ONLY}`],
  ['NamespaceValue', `Namespace lookups are resolved by the compiler. ${VALUES_ONLY}`],
  ['Selector', `Selectors are statement structure. ${VALUES_ONLY}`],
  ['VariableCall', `Detached-ruleset calls are dispatched by the compiler. ${VALUES_ONLY}`]
];

/** The Less 4 `tree` constructors a Less v5 plugin runtime refuses (A12). */
export const UNSUPPORTED_LESS_TREE_NODES: readonly string[] = UNSUPPORTED_TREE_NODE_REASONS.map(([name]) => name);

/**
 * The Less 4 plugin-manager API that Less v5 deliberately does not run, keyed
 * by the member a plugin reaches for, with the replacement its refusal names.
 * One table for both Less plugin runtimes: the in-process bridge of
 * `@jesscss/plugin-less-compat`, and the `@plugin` sandbox of
 * `@jesscss/plugin-js`, whose worker reports only the member it refused.
 * Every other 4.x `PluginManager` member (`addPlugin`, `addPlugins`, `get`,
 * `less`, `installedPlugins`, `pluginCache`) works in both runtimes.
 */
const UNSUPPORTED_PLUGIN_API_REPLACEMENTS: ReadonlyMap<string, string> = new Map([
  ['pluginManager.addVisitor()', NO_VISITORS],
  ['pluginManager.getVisitors()', NO_VISITORS],
  ['pluginManager.visitor()', NO_VISITORS],
  ['pluginManager.visitors', NO_VISITORS],
  ['pluginManager.iterator', NO_VISITORS],
  ['pluginManager.addPreProcessor()', NO_PRE_PROCESSORS],
  ['pluginManager.getPreProcessors()', NO_PRE_PROCESSORS],
  ['pluginManager.preProcessors', NO_PRE_PROCESSORS],
  ['pluginManager.addPostProcessor()', NO_POST_PROCESSORS],
  ['pluginManager.getPostProcessors()', NO_POST_PROCESSORS],
  ['pluginManager.postProcessors', NO_POST_PROCESSORS],
  ['pluginManager.addFileManager()', NO_FILE_MANAGERS],
  ['pluginManager.getFileManagers()', NO_FILE_MANAGERS],
  ['pluginManager.fileManagers', NO_FILE_MANAGERS],
  ['pluginManager.Loader', 'Less v5 loads plugins only from @plugin and the plugins option: declare the plugin there, or install it from this one with pluginManager.addPlugin().'],

  /* 4.x plugins reach these before the hook call (`new less.visitors.Visitor(this)`). */
  ['less.visitors', NO_VISITORS],
  ['less.FileManager', NO_FILE_MANAGERS],
  ['less.environment', NO_FILE_MANAGERS],
  ...UNSUPPORTED_TREE_NODE_REASONS.map(([name, reason]): [string, string] => [`tree.${name}`, reason]),
  ['tree.Ruleset with selectors', `Only an anonymous declaration list crosses the plugin value boundary. ${VALUES_ONLY}`]
]);

export function makeJessErrorFromDiagnostic(
  diagnostic: ErrorDiagnostic
): JessError {
  const code = isJessErrorCode(diagnostic.code)
    ? diagnostic.code
    : 'parse/syntax-error';
  return new JessError({
    code,
    phase: diagnostic.phase,
    severity: 'error',
    summary: diagnostic.message,
    ctx: diagnostic.file ? { file: diagnostic.file } : undefined,
    filePath: diagnostic.filePath,
    source: diagnostic.file?.source,
    line: diagnostic.line,
    column: diagnostic.column,
    endLine: diagnostic.endLine,
    endColumn: diagnostic.endColumn,
    reason: diagnostic.reason,
    fix: diagnostic.fix,
    note: diagnostic.note
  });
}

type Common = {
  ctx?: TreeContextLike;
  node?: LocNode;

  filePath?: string;
  source?: string;
  line?: number;
  column?: number;

  note?: string;
  summary?: string;
  reason?: string;
  fix?: string;
  severity?: JessErrorInit['severity'];

  meta?: Record<string, unknown>;
  cause?: unknown;
};

/**
 * The reason and fix of a read that missed because it is inside the value of the
 * variable it names (`cycle` is that variable, then each one its value read on
 * the way back to it). `symbol` is the read as written (`$^x` for `$x`).
 */
function readCycleText(symbol: string, cycle: readonly string[]): { reason: string; fix: string } {
  const variable = cycle[0] ?? symbol;
  const written = symbol === variable ? '' : ` (read as "${symbol}")`;
  return cycle.length < 2
    ? {
        reason: `The value of "${variable}" refers to "${variable}" itself${written}, and a variable is not visible inside its own value.`,
        fix: `Rename the variable, or define a different "${variable}" in an outer scope for its value to read.`
      }
    : {
        reason: `The value of "${variable}" refers back to "${variable}"${written} through ${[...cycle, variable].join(' → ')}, and a variable is not visible inside its own value.`,
        fix: `Give one of ${cycle.map(name => `"${name}"`).join(', ')} a value that does not read the others, or define a different "${variable}" in an outer scope.`
      };
}

/**
 * Primary **error** helpers. Each returns a `JessError` ready to throw or emit.
 */
export const ERR = {
  // Parse/Lex
  unexpectedToken(args: Common & { meta: { token: string } }) {
    return makeJessError({
      code: 'parse/unexpected-token',
      phase: 'parse',
      ...args
    });
  },
  unterminatedString(args: Common = {}) {
    return makeJessError({
      code: 'parse/unterminated-string',
      phase: 'parse',
      ...args
    });
  },

  // Resolve/Import
  /**
   * A name, or with `in` a key looked up in a value (`"b"` in `"@map[a]"`), that reads nothing.
   * With `cycle`, the name is bound but was read inside its own value (`@a: darken(@a, 30%)`),
   * or through the values `cycle` names (`@a: @b; @b: @a`), where a variable is not visible.
   */
  nameNotFound(args: Common & { meta: { symbol: string; in?: string; cycle?: readonly string[] | undefined } }) {
    const { symbol, in: inside, cycle } = args.meta;
    return makeJessError({
      code: 'resolve/name-not-found',
      phase: 'resolve',
      ...(cycle === undefined ? {} : readCycleText(symbol, cycle)),
      ...args,
      meta: inside === undefined
        ? { symbol, where: 'this scope', fix: `Define "${symbol}" or import a file that provides it.` }
        : { symbol, in: inside, where: `"${inside}"`, fix: `Read a key that "${inside}" has.` }
    });
  },

  /** A parentless root `&` whose removal leaves no selector (`&&`) or a combinator with nothing on one side (`& + &`, `& > .x`; owner 2026-12-14). */
  parentlessAmpersandCombinators(args: Common & { meta: { selector: string; left: string; result: string } }) {
    return makeJessError({
      code: 'selector/parentless-ampersand-combinators',
      phase: 'eval',
      ...args
    });
  },
  ambiguousMember(args: Common & { meta: { symbol: string } }) {
    return makeJessError({
      code: 'resolve/ambiguous-member',
      phase: 'resolve',
      ...args
    });
  },
  namespaceShadowed(args: Common & { meta: { local: string; name: string; at: string } }) {
    return makeJessError({
      code: 'resolve/namespace-shadowed',
      phase: 'resolve',
      ...args
    });
  },
  circularCompose(args: Common & { meta: { chain: string } }) {
    return makeJessError({
      code: 'import/circular-compose',
      phase: 'import',
      ...args
    });
  },
  composeNotTopLevel(args: Common & { meta: { keyword: string; importKeyword: string } }) {
    return makeJessError({
      code: 'compose/not-top-level',
      phase: 'import',
      ...args
    });
  },
  moduleNameTaken(args: Common & { meta: { name: string; path: string; first: string } }) {
    return makeJessError({
      code: 'compose/name-taken',
      phase: 'import',
      ...args
    });
  },
  importCycle(args: Common & { meta: { specifier: string } }) {
    return makeJessError({
      code: 'import/cycle',
      phase: 'import',
      ...args
    });
  },
  importNotFound(args: Common & { meta: { specifier: string; from: string } }) {
    return makeJessError({
      code: 'import/not-found',
      phase: 'import',
      ...args
    });
  },
  importLoadFailed(args: Common & { meta: { specifier: string; reason: string } }) {
    return makeJessError({
      code: 'import/load-failed',
      phase: 'import',
      ...args
    });
  },

  // Eval
  arity(
    args: Common & {
      meta: { callee: string; expectedCount: number; gotCount: number };
    }
  ) {
    return makeJessError({
      code: 'eval/bad-call-arity',
      phase: 'eval',
      ...args
    });
  },
  typeMismatch(
    args: Common & { meta: { callee: string; expected: string; got: string } }
  ) {
    return makeJessError({
      code: 'eval/type-mismatch',
      phase: 'eval',
      ...args
    });
  },
  exposeNotAValue(args: Common & { meta: { symbol: string; name: string; where: string } }) {
    return makeJessError({
      code: 'eval/expose-not-a-value',
      phase: 'eval',
      ...args
    });
  },
  exposeNotTopLevel(args: Common & { meta: ExposeSpelling }) {
    return makeJessError({
      code: 'eval/expose-not-top-level',
      phase: 'eval',
      ...args
    });
  },
  exposeNotDeclared(args: Common & { meta: ExposeSpelling & { name: string } }) {
    return makeJessError({
      code: 'eval/expose-not-declared',
      phase: 'eval',
      ...args
    });
  },
  exposeConflict(args: Common & { meta: ExposeSpelling & { name: string; other: string; otherKeyword: string } }) {
    return makeJessError({
      code: 'eval/expose-conflict',
      phase: 'eval',
      ...args
    });
  },
  exposeKeyConflict(args: Common & { meta: ExposeSpelling & { name: string; key: string; other: string; at: string; otherKeyword: string } }) {
    return makeJessError({
      code: 'eval/expose-key-conflict',
      phase: 'eval',
      ...args
    });
  },
  exposeUnitConflict(args: Common & { meta: { name: string; fn: string; unit: string; other: string; otherUnit: string } }) {
    return makeJessError({
      code: 'eval/expose-unit-conflict',
      phase: 'eval',
      ...args
    });
  },
  invalidFunction(args: Common & { meta: { name: string; reason: string } }) {
    return makeJessError({
      code: 'eval/invalid-function',
      phase: 'eval',
      ...args
    });
  },
  invalidStatement(args: Common & { meta: { what: string } }) {
    return makeJessError({
      code: 'eval/invalid-statement',
      phase: 'eval',
      ...args
    });
  },
  ambiguousDefault(args: Common & { meta: { callee: string } }) {
    return makeJessError({
      code: 'eval/ambiguous-default',
      phase: 'eval',
      ...args
    });
  },
  propertyInRoot(args: Common & { meta: { what: string } }) {
    return makeJessError({
      code: 'eval/property-in-root',
      phase: 'eval',
      ...args
    });
  },
  rulesetArgumentWithRules(args: Common & { meta: { what: string } }) {
    return makeJessError({
      code: 'eval/ruleset-argument-with-rules',
      phase: 'eval',
      ...args
    });
  },
  guardedSelectorList(args: Common & { meta: { count: number } }) {
    return makeJessError({
      code: 'eval/guarded-selector-list',
      phase: 'eval',
      ...args
    });
  },
  rulesetOnProperty(args: Common & { meta: { what: string } }) {
    return makeJessError({
      code: 'eval/ruleset-on-property',
      phase: 'eval',
      ...args
    });
  },
  uncalledMixinReference(args: Common & { meta: { name: string } }) {
    return makeJessError({
      code: 'eval/uncalled-mixin-reference',
      phase: 'eval',
      ...args
    });
  },

  /**
   * A `$while` whose condition never settled false. The limit is a TERMINATION
   * guarantee, not a tuning knob: without it a loop whose body never moves the
   * condition hangs the compiler with no output and no message.
   */
  loopIterationLimit(args: Common & { meta: { limit: number } }) {
    return makeJessError({
      code: 'eval/loop-iteration-limit',
      phase: 'eval',
      ...args
    });
  },

  /**
   * A mixin that never stops expanding itself: a guard that never fails, or no
   * guard. Reported at the call, whether the expansion depth limit or the native
   * call stack ran out first.
   */
  mixinRecursionLimit(args: Common & { meta: { name: string; limit: number } }) {
    return makeJessError({
      code: 'eval/mixin-recursion-limit',
      phase: 'eval',
      ...args
    });
  },

  /**
   * A division the author asked for — `math: always`, a paren group, `$( … )` —
   * whose divisor is zero. There is no quotient to print, and printing the
   * operation verbatim would hide the mistake, so it is an error in every
   * `unitMode` (DESIGN-DECISIONS P35).
   */
  divisionByZero(args: Common & { meta: { expr: string } }) {
    return makeJessError({
      code: 'eval/division-by-zero',
      phase: 'eval',
      ...args
    });
  },
  invalidUnitArithmetic(args: Common & { meta: { reason: string } }) {
    return makeJessError({
      code: 'eval/invalid-unit-arithmetic',
      phase: 'eval',
      ...args
    });
  },

  /**
   * A Sass `@error` directive — the author asked the compile to halt with this
   * message. The evaluated message IS the summary; there is nothing to add.
   */
  scssError(args: Common & { meta: { message: string } }) {
    return makeJessError({
      code: 'eval/scss-error',
      phase: 'eval',
      ...args
    });
  },

  /**
   * A RELATIONAL comparison whose operands share no common ground (`1px > red`).
   * Relational is trichotomous over every grounded pair, so the alternative is
   * answering `false` to both `a > b` and `b > a` — which is what the author
   * cannot distinguish from a genuine "not greater".
   */
  emptyOperand(args: Common & { meta: { reason: string } }) {
    return makeJessError({
      code: 'eval/empty-operand',
      phase: 'eval',
      ...args
    });
  },

  /**
   * An empty list written where CSS needs a value: a declaration value or an
   * argument of a call written out as-is (ledger P51; Dart Sass: "() isn't a
   * valid CSS value"). Writing nothing would lose the authored `()` (P37).
   */
  emptyListValue(args: Common & { meta: { name?: string; reason: string } }) {
    return makeJessError({
      code: 'eval/empty-list-value',
      phase: 'eval',
      ...args
    });
  },

  /**
   * An operation on an operand it is not defined on, where the operation
   * computes (DESIGN-DECISIONS V36): a keyword or a string in every dialect, in
   * Less also a call written out as-is, in `.scss` and `.jess` also a boolean,
   * a list and a map. The result would mean nothing, so the compile fails.
   */
  invalidOperand(args: Common & { meta: { reason: string } }) {
    return makeJessError({
      code: 'eval/invalid-operand',
      phase: 'eval',
      ...args
    });
  },
  incomparableOperands(args: Common & { meta: { reason: string } }) {
    return makeJessError({
      code: 'eval/incomparable-operands',
      phase: 'eval',
      ...args
    });
  },

  /**
   * A value resolved asynchronously in one of the few positions still confined
   * to the synchronous lane. A real limitation, not a wrong answer: it names the
   * position and the site rather than silently picking a branch.
   */
  asyncInSyncPosition(args: Common & { meta: { where: string } }) {
    return makeJessError({
      code: 'eval/async-in-sync-position',
      phase: 'eval',
      ...args
    });
  },

  // Extend
  extendBoundary(args: Common & { meta: { target: string } }) {
    return makeJessError({
      code: 'extend/protected-boundary',
      phase: 'extend',
      ...args
    });
  },
  extendNotFound(args: Common & { meta: { target: string } }) {
    return makeJessError({
      code: 'extend/not-found',
      phase: 'extend',
      ...args
    });
  },
  extendNotAccessible(args: Common & { meta: { target: string } }) {
    return makeJessError({
      code: 'extend/not-accessible',
      phase: 'extend',
      ...args
    });
  },
  commaListInterpolation(args: Common & { meta: { selector: string } }) {
    return makeJessError({
      code: 'selector/comma-list-interpolation',
      phase: 'eval',
      ...args
    });
  },

  /**
   * Legacy Internet Explorer syntax — a `progid:` value or a `name=value` call
   * argument — parsed as balanced CSS and is then an error (owner 2026-10-16:
   * "parsed fine, but then errored").
   */
  legacyIeSyntax(args: Common & { meta: { what: string; fix: string } }) {
    return makeJessError({
      code: 'css/legacy-ie-syntax',
      phase: 'parse',
      ...args
    });
  },

  /**
   * A value-position `selector(…)` whose argument is not a selector list
   * (ledger P49): parsed, then an error (P45).
   */
  selectorCaptureArgument(args: Common = {}) {
    return makeJessError({
      code: 'parse/selector-capture-argument',
      phase: 'parse',
      ...args
    });
  },

  /** A rule whose prelude no selector reads (`InvalidRulePreludeError`). */
  invalidRulePrelude(args: Common = {}) {
    return makeJessError({
      code: 'parse/invalid-rule-prelude',
      phase: 'parse',
      ...args
    });
  },

  /** A value led by a `/` or `*` with nothing on its left (ledger P33), parsed and then an error (P45). */
  leadingSeparatorValue(operator: string, args: Common = {}) {
    const text = leadingSeparatorValueText(operator);
    return makeJessError({
      code: 'parse/leading-separator-value',
      phase: 'parse',
      summary: text.summary,
      reason: text.reason,
      fix: text.fix,
      ...args
    });
  },

  /** A `@return` no function can read: parsed, then an error where it is reached (ledger P45). */
  returnPlacement(args: Common = {}) {
    return makeJessError({
      code: 'parse/return-placement',
      phase: 'parse',
      ...args
    });
  },

  /** A `.jess` `*` between two numbers or variables outside `$( … )` (ledger P17; P45: parsed, then an error). */
  arithmeticOutsideExpression(args: Common = {}) {
    return makeJessError({
      code: 'parse/arithmetic-outside-expression',
      phase: 'parse',
      ...args
    });
  },

  /**
   * A delim no CSS value accepts — `.`, `~`, `=`, `|`, `^` or `?` — parsed as
   * balanced CSS and is then an error (owner 2026-10-16: "the point of parsing
   * valid CSS isn't that we're obligated to actually accept everything").
   */
  invalidValuePunctuation(args: Common & { meta: { what: string; fix: string } }) {
    return makeJessError({
      code: 'css/invalid-value-punctuation',
      phase: 'parse',
      ...args
    });
  },

  /**
   * An `@supports` prelude term that is no `<supports-in-parens>` — an
   * identifier, as in `selector (a)` or `color` — parsed as balanced CSS and
   * then an error (owner 2026-10-22; ledger P45).
   */
  invalidSupportsCondition(args: Common & { meta: { what: string } }) {
    return makeJessError({
      code: 'css/invalid-supports-condition',
      phase: 'parse',
      ...args
    });
  },

  /** `@at-root`, which has no output carrier (ledger P10): parsed, then an error (P45). */
  atRootPlacement(args: Common = {}) {
    return makeJessError({
      code: 'parse/at-root-placement',
      phase: 'parse',
      ...args
    });
  },

  // Plugin
  /**
   * A plugin reached for an API this compiler deliberately does not provide
   * (e.g. a Less 4 plugin-manager hook). The fix names the native replacement
   * from {@link UNSUPPORTED_PLUGIN_API_REPLACEMENTS}.
   */
  pluginUnsupported(
    args: Common & { meta: { plugin: string; feature: string } }
  ) {
    return makeJessError({
      code: 'plugin/unsupported-feature',
      phase: 'plugin',
      ...args,
      meta: {
        ...args.meta,
        replacement: UNSUPPORTED_PLUGIN_API_REPLACEMENTS.get(args.meta.feature)
          ?? 'Remove the plugin, or replace what it does with a supported plugin API.'
      }
    });
  },

  /** A Less plugin function returned something that is not a value: a ruleset, a declaration, an object that is no tree node. */
  pluginInvalidResult(
    args: Common & { meta: { plugin: string; name: string; what: string } }
  ) {
    return makeJessError({
      code: 'plugin/invalid-result',
      phase: 'plugin',
      ...args
    });
  },

  /**
   * A plugin option is set to a value outside its documented set. Options are
   * not a stylesheet, so the diagnostic names the option, and `filePath` is the
   * config file when one sets the value; a value passed in code has no file.
   */
  pluginInvalidOption(
    args: Common & { meta: { plugin: string; option: string; value: string; allowed: string } }
  ) {
    return makeJessError({
      code: 'plugin/invalid-option',
      phase: 'plugin',
      ...args
    });
  },

  /** A `@plugin`/`@use` function raised — user code failed, not a value mismatch. */
  unresolvedBuiltin(args: Common & { meta: { name: string; printed: string } }) {
    return makeJessError({
      severity: 'error',
      code: 'eval/unresolved-builtin',
      phase: 'eval',
      ...args
    });
  },
  pluginFunctionThrew(
    args: Common & { meta: { name: string; reason: string } }
  ) {
    return makeJessError({
      code: 'plugin/function-threw',
      phase: 'plugin',
      ...args
    });
  },

  /**
   * A `@plugin` could not be loaded — the path did not resolve, or the script
   * threw while installing. The phase is `eval` because the load happens while
   * the enclosing body evaluates, at the `@plugin` statement's position.
   */
  pluginLoadFailed(
    args: Common & { meta: { specifier: string; reason: string } }
  ) {
    return makeJessError({
      code: 'plugin/load-failed',
      phase: 'eval',
      ...args
    });
  }
};

/**
 * Primary **warning** helpers. Same API shape as `ERR`, but default `severity: 'warn'`.
 * Pass `WARN.*(...)` to `context.warn(...)` to surface without throwing.
 */
export const WARN = {
  deprecated(
    args: Common & {
      meta: { what: string; use: string; deprecation?: Deprecation };
    }
  ) {
    return makeJessError({
      severity: 'warn',
      code: 'eval/deprecated',
      phase: 'eval',
      ...args
    });
  },
  unusedVar(args: Common & { meta: { symbol: string } }) {
    return makeJessError({
      severity: 'warn',
      code: 'resolve/unused-variable',
      phase: 'resolve',
      ...args
    });
  },
  duplicateSelector(args: Common & { meta: { selector: string } }) {
    return makeJessError({
      severity: 'warn',
      code: 'selector/duplicate',
      phase: 'extend',
      ...args
    });
  },
  parentlessAmpersand(args: Common & { meta: { selector: string } }) {
    return makeJessError({
      severity: 'warn',
      code: 'selector/parentless-ampersand',
      phase: 'eval',
      ...args
    });
  },

  /**
   * §4.7 — a value whose unit CSS does not have. Raised on the `loose` and
   * `preserve` rungs of the `unitMode` ladder, which both PRODUCE a value; only
   * `strict`, which refuses the value outright, reports through `ERR` instead.
   *
   * `units` are the ones multiplied or divided (`px * px`). Without them the
   * value is a `+` or `-` of two units that do not convert, which `calc()` can
   * hold (`calc(100% - 10px)`). `output` is the value as it was output,
   * undefined where a page's variable is in it, whose value the page decides.
   */
  unexpressibleUnit({ unitMode, units, output, ...args }: Common & { unitMode: string; units: string | undefined; output: string | undefined; meta: { expr: string } }) {
    return makeJessError({
      severity: 'warn',
      code: 'eval/unexpressible-unit',
      phase: 'eval',
      summary: units === undefined ? 'Different units are left to the browser' : `\`${units}\` isn't a valid CSS unit`,
      reason: `${units === undefined ? 'The units do not convert into each other. ' : ''}${output === undefined ? 'The math is left to the browser.' : `With \`unitMode: '${unitMode}'\` (current), this was output as \`${output}\`.`}`,
      ...(units === undefined && { fix: 'Write the calc() yourself if you meant it, or use units that convert.' }),
      ...args
    });
  },

  /** Owner 2026-11-19 (ledger A22): an exposed variable assigned more than once is still one variable. */
  exposeReassigned(args: Common & { meta: ExposeSpelling & { name: string } }) {
    return makeJessError({
      severity: 'warn',
      code: 'eval/expose-reassigned',
      phase: 'eval',
      ...args
    });
  },
  unitConversion(args: Common & { meta: { value: string } }) {
    return makeJessError({
      severity: 'warn',
      code: 'eval/unit-conversion',
      phase: 'eval',
      ...args
    });
  },
  extendNotFound(args: Common & { meta: { target: string } }) {
    return makeJessError({
      severity: 'warn',
      code: 'extend/not-found',
      phase: 'extend',
      ...args
    });
  },
  extendNotAccessible(args: Common & { meta: { target: string } }) {
    return makeJessError({
      severity: 'warn',
      code: 'extend/not-accessible',
      phase: 'extend',
      ...args
    });
  },

  /**
   * A `@plugin`/`@use` function raised and the render continued. The call is
   * preserved verbatim, but never silently: this names the function, the throw,
   * and the call site.
   */
  pluginFunctionThrew(
    args: Common & { meta: { name: string; reason: string } }
  ) {
    return makeJessError({
      severity: 'warn',
      code: 'plugin/function-threw',
      phase: 'plugin',
      ...args
    });
  },

  /** A record a plugin emitted through `less.logger`, attributed to its call site. */
  pluginLog(
    args: Common & { meta: { name: string; level: string; message: string } }
  ) {
    return makeJessError({
      severity: 'warn',
      code: 'plugin/log',
      phase: 'plugin',
      ...args
    });
  }
};

/**
 * Converts a JessError to a normalized ErrorDiagnostic or WarningDiagnostic,
 * extracting the source lines around the site for code-frame display.
 *
 * Both shapes are the same object; the diagnostic does not record which one it
 * is. A caller routing it to an errors or warnings list decides by
 * `error.severity`, never by inspecting the result's keys.
 */
export function toDiagnostic(
  error: JessError,
  options?: { includeLines?: boolean }
): ErrorDiagnostic | WarningDiagnostic {
  const source = error.source ?? error.fileObj?.source;
  const lines = options?.includeLines === false
    ? undefined
    : extractRelevantLines(source, error.line, 1, error.fileObj);

  // Prefer explicit parser-provided end ranges, then derive from a node span.
  const endOffset = inlineSpanEnd(error.node);
  const endLc =
    error.endLine === undefined
    && error.endColumn === undefined
    && endOffset !== undefined
    && source !== undefined
      ? lineColAt(source, endOffset, error.fileObj)
      : undefined;

  // File object without source (we only use 'lines' for code frames).
  const file = error.fileObj
    ? {
        name: error.fileObj.name,
        path: error.fileObj.path,
        fullPath: error.fileObj.fullPath
      }
    : undefined;

  return {
    code: error.code,
    phase: error.phase,
    message: error.message,
    reason: error.reason,
    fix: error.fix,
    note: error.note,
    file,
    filePath: error.filePath,
    line: error.line,
    column: error.column,
    endLine: error.endLine ?? endLc?.line,
    endColumn: error.endColumn ?? endLc?.column,
    lines
  };
}
