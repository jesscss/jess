/**
 * Dependency-free AST-v2 construction surface.
 *
 * Parsers may import this entry point to create the canonical AST without pulling
 * in evaluation, serialization, functions, or the legacy tree runtime.
 */
export * from './ast/node.js';
export * from './ast/nodes.js';
export { deriveModuleNamespace } from './ast/namespace-member.js';
export * from './ast/traversal.js';
export * from './ast/at-rule.js';
export * from './ast/math-functions.js';
export { MATH_MODES, MODULE_MODES } from './types/modes.js';
export { delimiterClose, delimiterOpen, sepGlue } from './ast/value-eval.js';
export {
  NO_SPAN,
  bodySpanOf,
  createTriviaMapFromRanges,
  createTriviaMapFromParseman,
  createTriviaMapFromRootIndex,
  generalEnclosedSourceOf,
  isGeneralEnclosedTemplate,
  isGluedConditionKeyword,
  hasAmbientFunctions,
  sourceEndOf,
  sourceStartOf,
  sourceSpanOf,
  triviaMapOf,
  valueBoundaryTriviaOf,
  valueLayoutOf,
  withBodySpan,
  withGluedKeywordSpan,
  withSourceSpan,
  withTriviaMap,
  withWrittenMath,
  withValueBoundaryTrivia,
  withFunctionScope,
  withGeneralEnclosedSource,
  withGeneralEnclosedTemplate,
  withValueLayout,
  wrappedImport
} from './ast/provenance.js';
export type { AstSourceSpan, FunctionScope, AstTriviaRange, ParserRootTriviaGap, ParserRootTriviaIndex, ParserTriviaEntriesView, ValueBoundaryTrivia, ValueLayout } from './ast/provenance.js';
export {
  bodySpanFromRaw,
  enterIfTest,
  inSourceOrder,
  isComplexSelector,
  isForBinding,
  isIfTest,
  isModuleImport,
  isRelativeSelector,
  isSpannedToken,
  isToken,
  keywordOrNull,
  leaveIfTest,
  recoveredInTree,
  reportRecovered,
  charsetPreludeFrom,
  scannedLeaf,
  selectorCaptureOf,
  selectorStringComponents,
  semanticGapText,
  sourceFromState,
  withoutLineComments, preludeUrlToken, holdsInterpolationOpener,
  withBlockBody
} from './ast/grammar-helpers.js';
export type { SelectorCaptureProblem, SourceSpan, SpannedToken, Token } from './ast/grammar-helpers.js';
export {
  appendCustomValueParts,
  appendInterpolationLiteral,
  authoredSeparators,
  authoredText,
  blockStatements,
  branchRest,
  fallbackCall,
  ifTestCall,
  withFirstBranchCondition,
  branchSegments,
  chainedQueryComparison,
  queryConditionChain,
  queryFeatureBlock,
  generalEnclosedGroup,
  authoredSource,
  queryFeatureContents,
  enclosedCall,
  styleFeature,
  supportsDeclaration,
  generalEnclosedArgument,
  queryValueRatio,
  attributeSelectorFrom,
  complexSegments,
  cssRelativeCombinator,
  customValueFromChildren,
  documentStatements,
  firstValue,
  flattenSequences,
  foldOperation,
  functionOpenName,
  groupValue,
  importPrelude,
  interpolationFromTemplateChildren,
  isAnonymousMixin,
  isAtRuleBlock,
  isAtRuleStatement,
  isComplex,
  isCompound,
  isDeclaration,
  isDocumentStatement,
  isElse,
  isExtendInstruction,
  isFor,
  isGuardNodeOf,
  isIf,
  isImportTarget,
  isInterpolation,
  isKeyword,
  isList,
  isMathOperator,
  isMixinCall,
  isMixinDefinition,
  isNodeType,
  isValueNode,
  isParam,
  isParamArray,
  isQuoted,
  isReference,
  isUnknownAtRuleBlock,
  isUrl,
  isRelative,
  isRuleset,
  isRulesetStatement,
  isSelectorBranch,
  isSelectorList,
  isSelectorTerm,
  isSimple,
  isSimpleToken,
  isStyleImport,
  isStylesheet,
  isTerminalText,
  isValue,
  isVarDeclaration,
  isValueSlotArray,
  isValueSlotOf,
  isValueSlotValue,
  isWhile,
  anPlusBFrom,
  commaListWithComments,
  directionKeyword,
  isAnPlusB,
  isNthArgument,
  keyframeSelectorList,
  languageRangeList,
  nthArgument,
  requireStructuredPseudo,
  structuredPseudoFrom,
  unknownBodyText,
  optionalValue,
  parenGroupBlock,
  queryComparisonOperators,
  requireForBinding,
  requireGuardNodeOf,
  requireInterpolation,
  requireSelectorList,
  requireString,
  requireToken,
  rulesetStatements,
  selectorArgumentText,
  selectorBranches,
  selectorCombinator,
  selectorTermFromTokens,
  semanticTextWithTriviaGaps,
  semicolonGroupedCall,
  sourceText,
  STRUCTURED_PSEUDOS,
  tokenText,
  triviaTextAt,
  valueChildren,
  valueSlot,
  valueSlotChildren,
  withAuthoredSeparators,
  withTriviaGaps
} from './ast/css-grammar-helpers.js';
export { enclosedContentText, queryFunctionCall, unicodeRangeGroup, unicodeRangeText } from './ast/style-query.js';
export { enterSupportsGroup, isInSupportsGroup } from './ast/supports-condition.js';
export { adoptForgivenSelectorItems, forgivenSelectorItemsOf, forgivingSelectorItem, forgivingSelectorList, forgivingSelectorRest, withForgivenSelectorItems } from './ast/forgiving-selector.js';
export type { ForgivenSelectorItem, ForgivingSelectorRest } from './ast/forgiving-selector.js';
export { RulePreludeRest, dropStatementStop, ruleRest, statementStopOf, unreadableRulePrelude } from './ast/rule-prelude.js';
export type { StatementStop } from './ast/rule-prelude.js';
export { componentRun } from './ast/component-run.js';
export { atRuleBlockFrom, atRuleStatementFrom, commaValues, joinedAny, leadingSeparatorValue, openedCall, preludeAny, pseudoArgumentValue, rulesetBlockFrom, selectorListFrom, spacedValues, statementBlockFrom, tokenAny, tokenKeyword, urlFrom, valueSlots } from './ast/shared-reducers.js';
export { parenGroupContent } from './ast/paren-group.js';
export { queryFeatureNameFrom, queryFeatureNameValue } from './ast/query-feature-name.js';
export type { GuardNode } from './ast/guard-node.js';
export { guardCall, guardCompare, guardDefault, guardLogical, guardNot, guardValue, hasCssTest, inParens, isIfTestCall, withParens } from './ast/guard-node.js';
export type { CallArg } from './ast/mixin-dispatch.js';
export type { BareVariableRejection, ComplexSegment, NthArgument } from './ast/css-grammar-helpers.js';
