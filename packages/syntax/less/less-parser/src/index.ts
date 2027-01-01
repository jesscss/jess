import type { Stylesheet } from '@jesscss/core/ast';
import { lessGrammar } from './grammar/ast.js';
import { parseWith, safeParseWith, type LessParseOptions, type LessSafeParseResult } from './parse-with.js';

export { createLessParseState, recoveredProblemsOf, type LessRunState } from './parse-with.js';
export type { LessParseOptions, LessSafeParseResult } from './parse-with.js';

export {
  LessAmbiguousNotError,
  LessBareVariableInterpolationError,
  LessConditionKeywordCaseError,
  LessConditionOperatorError,
  LessSelectorCaptureArgumentError,
  LessDynamicCharsetError,
  LessImportantMixinReferenceError,
  LessImportPostludeError,
  LessLeadingSeparatorValueError,
  LessMissingSemicolonError,
  LessMixinArgumentError,
  LessParseError,
  LessSourceImportSyntaxError,
  LessUnresolvedPreludeInterpolationError,
  LessUncalledMixinReferenceError,
  LessUnparenthesizedMixinGuardError,
  LessUnsupportedMixinNameError,
  LessUnsupportedVariableNameError
} from './parse-error.js';

/**
 * Parse Less directly into the canonical AST v2 document.
 *
 * Spans carry offsets only. For `startLine`/`startColumn` facts import `parse`
 * from `@jesscss/less-parser/positions` — the same function bound to the
 * line-aware compiled table. This entry never loads that table.
 */
export function parse(input: string, options: LessParseOptions = {}): Stylesheet {
  return parseWith(lessGrammar, input, options);
}

/**
 * Parse Less for the product plugin path. Parser packages own recognition
 * facts; this boundary attaches file/source context once and returns
 * normalized diagnostics for compiler and CLI consumers to render.
 */
export function safeParse(
  filePath: string,
  input: string,
  options: LessParseOptions = {}
): LessSafeParseResult {
  return safeParseWith(lessGrammar, filePath, input, options);
}
