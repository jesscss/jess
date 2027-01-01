import type { ExposeDeclarationError, ExposeSpelling, InvalidRulePreludeError, MalformedExposeError } from '@jesscss/core/diagnostics';

/** Less writes the expose statement `@expose` and a variable's read `@` (ledger A20). */
export const LESS_EXPOSE: ExposeSpelling = { keyword: '@expose', sigil: '@' };

function expectedIncludes(expected: ReadonlySet<string>, value: string): boolean {
  return expected.has(value);
}

function expectedMessage(expected: readonly string[]): string {
  if (expected.length === 0) {
    return 'Unexpected Less syntax.';
  }
  const expectedSet = new Set(expected);
  /*
   * The one at-rule-specific atom in this file. The `@charset` prelude is a
   * `<string>` and nothing else (css-syntax-3 §3.2), so a refusal there has a
   * real answer to give and must not read as the generic fallback. Emitted by
   * the css grammar's `CHARSET_PRELUDE_EXPECTED`; the spelling is duplicated
   * here for the same reason `'")"'` is — this module holds no grammar import.
   */
  if (expectedIncludes(expectedSet, '@charset quoted string')) {
    return 'An @charset prelude must be a quoted string, as in @charset "utf-8";.';
  }
  if (expectedIncludes(expectedSet, '")"')) {
    return 'Missing closing parenthesis.';
  }
  if (expectedSet.size === 1) {
    if (expectedIncludes(expectedSet, '"]"')) {
      return 'Missing closing bracket.';
    }
    if (expectedIncludes(expectedSet, '"}"')) {
      return 'Missing closing brace.';
    }
  }
  const hasValueCore =
    expectedIncludes(expectedSet, 'NumberToken')
    && expectedIncludes(expectedSet, 'DimensionUnit')
    && expectedIncludes(expectedSet, 'not(regex)');
  const looksLikeValueProduction =
    hasValueCore
    && (
      expectedIncludes(expectedSet, 'ValueIdentifier')
      || expectedIncludes(expectedSet, 'HexColor')
    );
  if (looksLikeValueProduction) {
    return 'Unexpected Less syntax. Expected a Less value.';
  }
  if (expectedIncludes(expectedSet, '";"')) {
    return 'Missing semicolon.';
  }
  return 'Unexpected Less syntax. Expected valid Less syntax here.';
}

/** Structured failure from the public direct Less parser. */
export class LessParseError extends SyntaxError {
  readonly code = 'parse/syntax-error' as const;
  readonly offset: number;
  readonly expected: readonly string[];
  readonly line?: number;
  readonly column?: number;
  readonly endLine?: number;
  readonly endColumn?: number;
  readonly reason?: string;
  readonly fix?: string;

  /** `offset` is the text the parser could not read, not the start of the statement it gave up on. */
  readonly exact?: boolean;

  constructor(
    offset: number,
    expected: readonly string[],
    options: {
      message?: string;
      reason?: string;
      fix?: string;
      line?: number;
      column?: number;
      endLine?: number;
      endColumn?: number;
      exact?: boolean;
    } = {}
  ) {
    super(options.message ?? expectedMessage(expected));
    this.name = 'LessParseError';
    this.offset = offset;
    this.expected = expected;
    this.line = options.line;
    this.column = options.column;
    this.endLine = options.endLine;
    this.endColumn = options.endColumn;
    this.reason = options.reason;
    this.fix = options.fix;
    this.exact = options.exact;
  }
}

/** Interpolation is rejected inside the CSS @charset token. */
export class LessDynamicCharsetError extends SyntaxError {
  readonly code = 'parse/dynamic-charset' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason = 'Interpolation is not valid inside the CSS @charset token.';
  readonly fix = 'Use a static declaration such as @charset "UTF-8";';

  constructor(offset: number, endOffset: number) {
    super('Interpolation is not valid in @charset.');
    this.name = 'LessDynamicCharsetError';
    this.offset = offset;
    this.endOffset = endOffset;
  }
}

/** Syntax/prelude slots require explicit @{name} interpolation. */
export class LessBareVariableInterpolationError extends SyntaxError {
  readonly code = 'parse/unsupported-bare-variable-interpolation' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason: string;
  readonly fix: string;

  constructor(offset: number, endOffset: number, name: string) {
    super('Bare @variable interpolation is not valid here.');
    this.name = 'LessBareVariableInterpolationError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.reason =
      'Bare @variable references are values; syntax and prelude interpolation must use @{variable}.';
    this.fix = `Use @{${name}} instead of @${name}.`;
  }
}

/** Legacy Less variable names are recognized so diagnostics can be precise. */
export class LessUnsupportedVariableNameError extends SyntaxError {
  readonly code = 'parse/unsupported-variable-name' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason = 'A variable name cannot be a lone dash, and one in `@expose` cannot start with a digit.';
  readonly fix: string;

  constructor(offset: number, endOffset: number, name: string) {
    super('This Less variable name is not supported.');
    this.name = 'LessUnsupportedVariableNameError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.fix = `Rename @${name} to a descriptive variable name and update its references.`;
  }
}

/** A name CSS does not have (`.-`, `.1`) is read as a mixin's so the diagnostic can sit on it; the parse carries on (P45). */
export class LessUnsupportedMixinNameError extends SyntaxError {
  readonly code = 'parse/unsupported-mixin-name' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason = 'A mixin, class or id name cannot be just a dash or start with a number.';
  readonly fix = 'Rename it to start with a letter, for example `.mixin()`.';

  constructor(offset: number, endOffset: number) {
    super('This Less mixin name is not supported.');
    this.name = 'LessUnsupportedMixinNameError';
    this.offset = offset;
    this.endOffset = endOffset;
  }
}

/**
 * A value led by `/` or `*` (ledger P33) is recognized so the diagnostic can sit
 * on that token; the parse carries on (P45).
 */
export class LessLeadingSeparatorValueError extends SyntaxError {
  readonly code = 'parse/leading-separator-value' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason: string;
  readonly fix: string;

  /** The value the parse kept for it; a report whose value is not in the accepted tree is dropped. */
  readonly recoveredValue: object;

  constructor(offset: number, endOffset: number, operator: string, recoveredValue: object) {
    super(`A Less value cannot start with "${operator}".`);
    this.name = 'LessLeadingSeparatorValueError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.reason = operator === '/'
      ? 'A slash separates two values, so it needs a value before it. A path is a value only inside url() or a string.'
      : 'A `*` multiplies two values, so it needs a value before it.';
    this.fix = operator === '/'
      ? 'Write the path as url(/path) or as an escaped string such as ~"/path".'
      : 'Write the value it multiplies before it, or remove it.';
    this.recoveredValue = recoveredValue;
  }
}

/** A mixin reference in a value that is neither called nor looked up. */
export class LessUncalledMixinReferenceError extends SyntaxError {
  readonly code = 'parse/uncalled-mixin-reference' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason = 'In a value, a mixin reference must be called or looked up; on its own it has no value.';
  readonly fix: string;

  constructor(offset: number, endOffset: number, name: string) {
    super('A mixin reference is not a value.');
    this.name = 'LessUncalledMixinReferenceError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.fix = `Call it as ${name}() to use its result, or write ~"${name}" to keep it as text.`;
  }
}

/**
 * `!important` after a mixin reference that is a variable's whole value
 * (ledger P33): parsed, then an error at the `!important` (P45).
 */
export class LessImportantMixinReferenceError extends SyntaxError {
  readonly code = 'parse/important-on-mixin-reference' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason = 'A mixin reference names a mixin without calling it, so it has no declarations for !important to mark.';
  readonly fix = 'Remove !important, or call the mixin: .mixin() !important.';

  /** The declaration the parse kept for it; a report whose declaration is not in the accepted tree is dropped. */
  readonly recoveredValue: object;

  constructor(offset: number, endOffset: number, recoveredValue: object) {
    super('A mixin reference cannot carry !important.');
    this.name = 'LessImportantMixinReferenceError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.recoveredValue = recoveredValue;
  }
}

/**
 * A `@{…}` in the prelude of `@name (…) …` that the prelude keeps as bytes (ledger
 * P52). The at-rule is kept, so the rest of the document still evaluates (P45).
 */
export class LessUnresolvedPreludeInterpolationError extends SyntaxError {
  readonly code = 'parse/unresolved-prelude-interpolation' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason = 'In the parenthesized group right after an at-rule\'s name, a `@{…}` does not resolve.';
  readonly fix = 'Write the `@{…}` on its own in the prelude, or put it in a variable that holds the whole prelude.';

  /** The at-rule the parse kept for it; a report whose at-rule is not in the accepted tree is dropped. */
  readonly recoveredValue: object;

  constructor(offset: number, endOffset: number, recoveredValue: object) {
    super('This `@{…}` cannot be resolved in an at-rule prelude that opens with a group.');
    this.name = 'LessUnresolvedPreludeInterpolationError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.recoveredValue = recoveredValue;
  }
}

/** A call such as `@rules()` or `@theme.lift()` that another statement follows, with no `;` between them. */
export class LessMissingSemicolonError extends SyntaxError {
  readonly code = 'parse/syntax-error' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly expected = ['";"'];
  readonly reason = 'A call such as `@rules()` or `@theme.lift()` ends with `;` when another statement follows it.';
  readonly fix = 'Add a `;` after the call.';

  /** The call the parse kept; a report whose call is not in the accepted tree is dropped. */
  readonly recoveredValue: object;

  constructor(offset: number, recoveredValue: object) {
    super('Missing semicolon.');
    this.name = 'LessMissingSemicolonError';
    this.offset = offset;
    this.endOffset = offset + 1;
    this.recoveredValue = recoveredValue;
  }
}

/** Ungrouped Less mixin guards are recognized so diagnostics can point at the guard. */
export class LessUnparenthesizedMixinGuardError extends SyntaxError {
  readonly code = 'parse/unparenthesized-mixin-guard' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason = 'Top-level Less mixin guards require each condition after when to be wrapped in parentheses.';
  readonly fix = 'Wrap the guard condition, for example: when (default()).';

  constructor(offset: number, endOffset: number) {
    super('Less mixin guard conditions must be parenthesized.');
    this.name = 'LessUnparenthesizedMixinGuardError';
    this.offset = offset;
    this.endOffset = endOffset;
  }
}

/**
 * What is wrong with one item of a mixin argument or parameter list. `named` and
 * `rest` exist only because the list holds a `;` (ledger P46): every `,` then
 * belongs to a comma-list value, which a name or a spread cannot be part of.
 */
export type LessMixinArgumentProblem = 'named' | 'rest' | 'anonymousRest' | 'value' | 'spreadPattern';

const MIXIN_ARGUMENT_PROBLEMS: Record<LessMixinArgumentProblem, { message: string; reason: string; fix: string }> = {
  named: {
    message: 'A named argument must start its ;-separated argument.',
    reason: 'This list uses ";", so ";" separates its arguments and every "," belongs to a comma-list value. A name can only begin an argument.',
    fix: 'Put a ";" before the named argument.'
  },
  rest: {
    message: 'A spread or rest argument cannot be part of a comma list.',
    reason: 'This list uses ";", so ";" separates its arguments and every "," belongs to a comma-list value. A spread or rest is not a value.',
    fix: 'Separate it from the comma list with ";".'
  },
  anonymousRest: {
    message: 'A mixin call cannot pass "..." on its own.',
    reason: 'A bare "..." declares a rest parameter in a mixin definition. A call spreads a value.',
    fix: 'Spread a variable, for example @rest..., or remove the "...".'
  },
  value: {
    message: 'A mixin call is not a value here.',
    reason: 'A parameter default, a pattern parameter and an item of a comma-list argument must be values.',
    fix: 'Replace the mixin call with a value, or pass it as an argument of its own.'
  },
  spreadPattern: {
    message: 'A pattern parameter cannot be spread.',
    reason: 'In a mixin definition "..." follows a parameter name (@rest...) or stands alone. A value pattern matches one argument.',
    fix: 'Name a rest parameter, for example @rest..., or remove the "...".'
  }
};

/** One argument or parameter of a mixin list, located at that item. */
export class LessMixinArgumentError extends SyntaxError {
  readonly code = 'parse/invalid-mixin-argument' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason: string;
  readonly fix: string;

  constructor(offset: number, endOffset: number, problem: LessMixinArgumentProblem) {
    const text = MIXIN_ARGUMENT_PROBLEMS[problem];
    super(text.message);
    this.name = 'LessMixinArgumentError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.reason = text.reason;
    this.fix = text.fix;
  }
}

/**
 * `not` before a bare operand a comparison follows (`not 1 > 2`): it does not
 * say whether `not` negates the operand or the comparison. Located at the
 * comparison operator.
 */
export class LessAmbiguousNotError extends SyntaxError {
  readonly code = 'parse/ambiguous-not' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason = '`not` negates the condition or the group written right after it. After a bare operand, a comparison leaves open whether `not` negates the operand or the comparison; it is read as negating the comparison.';
  readonly fix = 'Group what `not` negates, for example: not (1 > 2).';

  constructor(offset: number, endOffset: number) {
    super('`not` before a compared operand does not say what it negates.');
    this.name = 'LessAmbiguousNotError';
    this.offset = offset;
    this.endOffset = endOffset;
  }
}

/**
 * A Less condition keyword in another case than lowercase (`AND`, `Not`): a
 * mixin guard, `if()` and `boolean()` read lowercase `and`, `or` and `not`
 * (owner 2026-10-13: "B: CSS any case, Less lowercase"). Located at the
 * keyword; the parse reads it as the keyword and carries on.
 */
export class LessConditionKeywordCaseError extends SyntaxError {
  readonly code = 'parse/condition-keyword-case' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason = 'A Less condition reads lowercase `and`, `or` and `not`; a CSS condition (`@media`, `@supports`, `@container`) reads them in any case.';
  readonly fix: string;

  constructor(offset: number, endOffset: number, keyword: string) {
    const lower = keyword.toLowerCase();
    super(`Write \`${lower}\` in lowercase: a Less condition reads lowercase \`and\`, \`or\` and \`not\`.`);
    this.name = 'LessConditionKeywordCaseError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.fix = `Write \`${lower}\`.`;
  }
}

/** What to write for a condition operator other languages have and Less does not. */
const NOT_EQUAL_FIX = 'Negate an equality: `not (@a = 1)`.';
const CONDITION_OPERATOR_FIXES: ReadonlyMap<string, string> = new Map([
  ['==', 'Write `=`.'],
  ['===', 'Write `=`.'],
  ['!=', NOT_EQUAL_FIX],
  ['!==', NOT_EQUAL_FIX],
  ['<>', NOT_EQUAL_FIX],
  ['<==', 'Write `<=`.'],
  ['>==', 'Write `>=`.'],
  ['&&', 'Write `and`.'],
  ['||', 'Write `or`.']
]);

/** Whether a comparison or joining operator is another language's. */
export function isForeignOperator(operator: string): boolean {
  return CONDITION_OPERATOR_FIXES.has(operator);
}

/** `==`, `!=`, `&&` and the like in a guard or an `if()`. Located at the operator; the parse carries on (P45). */
export class LessConditionOperatorError extends SyntaxError {
  readonly code = 'parse/condition-operator' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason = 'A Less condition compares with `=`, `<`, `>`, `<=` and `>=`, and joins conditions with `and`, `or` and `not`.';
  readonly fix: string;

  constructor(offset: number, operator: string) {
    super(`Less has no \`${operator}\` operator.`);
    this.name = 'LessConditionOperatorError';
    this.offset = offset;
    this.endOffset = offset + operator.length;
    this.fix = CONDITION_OPERATOR_FIXES.get(operator) ?? '';
  }
}

/**
 * A value-position `selector(…)` whose argument is not a selector list
 * (`selector()`, `selector(1px)`, `selector(@x)`): it captures a selector list,
 * the argument `:is()` takes (owner 2026-10-16, ledger P49). Located at the
 * argument; the parse reads the rest of it as opaque text and carries on (P45).
 */
export class LessSelectorCaptureArgumentError extends SyntaxError {
  readonly code = 'parse/selector-capture-argument' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason = 'In a value, selector() captures a selector list, the argument :is() takes, and this argument is not one.';
  readonly fix = 'Write a selector list, for example selector(.a, .b > .c).';

  /** The value the parse kept for it; a report whose value is not in the accepted tree is dropped. */
  readonly recoveredValue: object;

  constructor(offset: number, endOffset: number, recoveredValue: object) {
    super('selector() takes a selector list.');
    this.name = 'LessSelectorCaptureArgumentError';
    this.offset = offset;
    this.endOffset = endOffset;
    this.recoveredValue = recoveredValue;
  }
}

/**
 * A problem the grammar recovered from: a located error diagnostic the parse
 * carries on past (ledger P45).
 */
export type LessRecoveredError = LessMixinArgumentError | LessAmbiguousNotError | LessConditionKeywordCaseError | LessConditionOperatorError
  | LessSelectorCaptureArgumentError | LessLeadingSeparatorValueError | LessImportantMixinReferenceError
  | ExposeDeclarationError | MalformedExposeError | LessUnresolvedPreludeInterpolationError
  | LessMissingSemicolonError | InvalidRulePreludeError | LessUnsupportedMixinNameError;

/**
 * `@-import` is the dashed spelling of a Less import. Unlike bare `@import`, it
 * never detects a CSS import, so it rejects a media, `supports(...)` or `layer`
 * postlude. The `(css)` option is the one explicit request for a CSS import;
 * with it, the postlude parses and emits as a plain CSS `@import`.
 */
export class LessSourceImportSyntaxError extends SyntaxError {
  readonly code = 'parse/source-import-css-syntax' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason =
    '@-import has Less import semantics, so a CSS import condition needs the (css) option.';

  readonly fix =
    'Remove the media, supports or layer condition, or add (css) to emit a CSS @import.';

  constructor(offset: number, endOffset: number) {
    super('@-import cannot carry a media, supports or layer condition without (css).');
    this.name = 'LessSourceImportSyntaxError';
    this.offset = offset;
    this.endOffset = endOffset;
  }
}

/**
 * A compile-time `@import` whose postlude is out of order, so no blocks around
 * the loaded sheet mean it (`wrapImport`). A CSS `@import`, which stays in the
 * output, keeps its postlude as written and never reaches this error (A10).
 */
export class LessImportPostludeError extends SyntaxError {
  readonly code = 'parse/import-postlude-on-compile-time-import' as const;
  readonly offset: number;
  readonly endOffset: number;
  readonly reason =
    'After its file, an import takes `layer` or `layer(…)`, then `supports(…)`, then a media query. Each is optional.';

  readonly fix =
    'Put the conditions in that order, or end the import with `;` if they are another statement.';

  constructor(offset: number, endOffset: number) {
    super('An import condition is out of place.');
    this.name = 'LessImportPostludeError';
    this.offset = offset;
    this.endOffset = endOffset;
  }
}
