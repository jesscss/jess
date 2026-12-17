/**
 * Functional Less host-mode grammar.
 *
 * CSS base: ../../../css/css-parser/src/grammar.ts
 *
 * Less extends CSS and adds or overrides only:
 * - Language-specific features: @variables, property variables, detached
 *   rulesets, mixins, guards, loops, plugin/import options, escaped strings,
 *   and inline :extend(...). Extends are collected while parsing selectors
 *   because reparsing selectors to discover them loses source ownership.
 * - Expanded CSS shapes: dynamic/interpolated values, selectors, property
 *   names, imports, and media/query terms where Less permits runtime data.
 * - Less-specific placement: block and at-rule ordering/nesting deviations
 *   that are documented Less behavior rather than generic CSS structure.
 * Unchanged CSS productions remain CSS-owned; an override changes the smallest
 * child, value slot, or reference that Less syntax actually changes.
 *
 * Its structural `node(parser)` entries are consumed by the CST runner or by
 * parser-local AST reductions; core supplies neither a parse host nor a
 * parse entry.
 */
import {
  attempt, rules, classifiedTrivia, compose,
  node, regex, literal, sequence, choice, many, oneOrMore, oneOrMoreSep, optional,
  not, scanTo, balanced, expect, parser, noTrivia, label, word, keywords, field, leaf, sourceLeaf, peek,
  dispatch, endsWith, startsWith, makeWhen, makeWord, matches, otherwise, routed, token, transform, when, withCtx
} from 'parseman' with { type: 'macro' };
import type { Combinator, FieldCapture, FieldMap, Span } from 'parseman';
import { lessSyntax } from '@jesscss/parser-shared/recognition';
import { cssPseudoSyntax } from '@jesscss/parser-shared/pseudo-consts';
import { cssBaseRules } from '@jesscss/css-parser/grammar/base';
import { any, forgivingSelectorRest, scannedLeaf, atRuleBlock, keyframeSelectorList, commaListWithComments, isAnPlusB, nthArgument, requireStructuredPseudo, atRuleStatement, attributeSelectorFrom, block, bodySpanFromRaw, callArg, classifyValueBlock, color, condition, decl, dimension, expression, foldOperation, forNode, funcCall, generalEnclosedGroup, ifNode, ifTestCall, ifValue, important, importIsCompileTime, importOptionWords, inParens, interpolatedSimpleSelector, interpolation, isForBinding, isSpannedToken, isToken, keyword, list, mixinCall, mixinDef, moduleImport, NO_SPAN, operation, plugin, propertyReference, pseudoSelector, quoted, relativeSelector, rule, selectorBranchCanonical, isSelectorList, isSimpleToken, branchSegments, selist, semanticGapText, simpleSelector, sourceSpanOf, spaced, styleImport, stylesheet, url, valueLayoutOf, variableDeclaration, variableExpose, exposedName, variableReference, withBlockBody, withBodySpan, withFunctionScope, withImportSourceSpan, withImportTailStart, withSourceSpan, withTriviaGaps, withValueLayout, queryFeatureNameFrom, queryFeatureNameValue, withMixinPath, guardNot, mixinPathSegment, authoredSource } from '@jesscss/core/ast';
import type { ForgivingSelectorRest as ForgivingRest, RulePreludeRest, SourceSpan, SpannedToken, Token, AnPlusB, AnonymousMixin, Any, AtRuleBlock, AtRuleStatement, CallArg, Combinator as SelectorCombinator, ComplexSelector, Declaration, ExtendInstruction, For, ForBinding, Expression, FunctionCall, IfBranch, IfValueBranch, Block, Interpolation, Keyword, List, NthArgument, Lookup, MixinCall, MixinDefinition, ModuleImport, UnknownAtRuleBlock, Param, Plugin, Quoted, Reference, ReferenceStep, SelectorBranch, SelectorCapture, SelectorTerm, Stylesheet, Ruleset, SelectorList, SimpleSelector, SimpleToken, Statement, StyleImport, StyleImportConfig, Url, ValueNode, ValueSlot, VariableDeclaration, VariableExpose } from '@jesscss/core/ast';
import { closeAmbientFunctions, contextOf, functionScopeOf, reportRecovered, selectorCaptureOfState, valueStopOf, type LessParseState } from './parse-state.js';
import { ExposeDeclarationError, MalformedExposeError } from '@jesscss/core/diagnostics';
import { LESS_EXPOSE, LessBareVariableInterpolationError, LessDynamicCharsetError, LessImportantMixinReferenceError, LessImportPostludeError, LessInlineJavaScriptError, LessLeadingSeparatorValueError, LessSourceImportSyntaxError, LessUncalledMixinReferenceError, LessUnparenthesizedMixinGuardError, LessUnsupportedMixinNameError, LessUnsupportedVariableNameError } from './parse-error.js';
import {
  appendInterpolationLiteral,
  combinatorTailReducer,
  selectorBranchFactFrom,
  queryListHasImportCondition,
  customPartsFromChildren,
  customValueFromParts,
  trimCustomValueEnd,
  enclosedInterpolationFromChildren,
  foldFunctionCondition,
  foldMixinGuards,
  reportConditionKeywordCase,
  functionConditionOperandFrom,
  functionConditionParenFrom,
  functionConditionTermFrom,
  isLessGuardOperand,
  mixinGuardTermFrom,
  requireGuardTerm,
  functionNameFromOpener,
  hasRulesetTerminator,
  enclosedFrom,
  interpolationFactFromChildren,
  interpolationPartsFrom,
  isAny,
  isExtendTargetListFact,
  isFunctionConditionFact,
  isInterp,
  isInterpolationFact,
  isLessCallArg,
  isMixinCall,
  isMixinGuard,
  isMixinPathTail,
  isMixinReferenceBaseFact,
  isPropRef,
  isQuoted,
  isReference,
  isReferenceTailFact,
  isSelectorBranchFact,
  isSequence,
  isStatement,
  isLessKeyword,
  isLessTerminalText,
  isUrl,
  isVarDeclaration,
  isValueNode,
  isLessValueSlotValue,
  isVarIndirect,
  isVarRef,
  keywordOrValue,
  lessMathInValue,
  lessMathOutsideParens,
  lessMathRun,
  lessParenFrom,
  parenLogicalFrom,
  requireMathOperand,
  statementCallFromChildren,
  valueCallFromChildren,
  mixinArgumentsFromChildren,
  mixinCallArgsFromInterior,
  mixinCallFromSelectorBranch,
  mixinDefinitionNameFromSelectorBranch,
  mixinInteriorFromFields,
  mixinParamsFromInterior,
  queryClauseReducer,
  quotedFromChildren,
  lessQueryComparisonOperators,
  referenceWithTails,
  requireCombinator,
  readBody,
  compoundFromChildren,
  selectorBranchFrom,
  isExtendTargetsFact,
  requireExtendTargetsFact,
  requireSelectorBranch,
  requireSelectorBranchFact,
  NO_EXTENSIONS,
  requireClassIdTailFact,
  requireLessEachCallback,
  requireMixinInteriorFact,
  requireMixinStatementFact,
  rulesetFromChildren,
  NO_EXTEND_TARGETS,
  requireDeclaration,
  requireField,
  requireFields,
  requireInterpolationFact,
  requireMixinCallArgumentValue,
  requireMixinReferenceBaseFact,
  referenceBracketTailFact,
  referenceCallTailFact,
  referenceDotTailFact,
  requireSelectorList,
  selectorListWithExtendsFrom,
  requireString,
  requireSupportedVariableName,
  requireTerminalText,
  requireToken,
  requireValueNode,
  requireValueSlot,
  requiredTokenStart,
  selectorBranchesFrom,
  staticNonSelectorPseudoFrom,
  staticSelectorPseudoFrom,
  staticText,
  staticTextWithTriviaGaps,
  valuePieceReducerWithTrivia,
  lessValueSlot,
  sourceFromState,
  variableNameText,
  variableValueSlot
} from './grammar-helpers.js';
import { declarationOrRuleFrom, declarationPreludeBlockFrom, type DeclarationPreludeBlock as DeclarationPreludeBlockFact } from './declaration-prelude.js';
import { capturedPseudoFrom, selectorCaptureFrom } from './selector-capture.js';
import { mixinReferenceBaseFrom } from './mixin-reference-base.js';
import { operatorRun, runOperand } from './delim-runs.js';
import { lessParenListFrom } from './paren-list.js';
import { plainUrlBodyFrom } from './url-argument.js';
import { atRulePreludeFrom, gluedTerm, preludePiecesFrom } from './at-rule-prelude.js';
import { atRuleAfterReferenceCall, atRuleBlockTailFrom, genericAtRuleFrom, unknownAtRuleBlockTailFrom } from './reference-call-at-rule.js';
import type {
  BodyExtendFact,
  CustomValuePart,
  EnclosedNameFact,
  ExtendTargetListFact,
  FunctionConditionFact,
  InterpolationAccessorFact,
  InterpolationFact,
  LessCallArg,
  LessEachCallback,
  LessGuardOperand,
  LessMathRun,
  MixinCallArgument,
  MixinGuard,
  MixinInteriorFact,
  ReferenceTailFact,
  RulesetTailFact,
  SelectorBranchFact,
  MixinDefinitionFact,
  MixinCallFact,
  MixinStatementFact,
  BareMixinCallFact,
  MixinArgumentsFact
} from './grammar-helpers.js';

// ---------------------------------------------------------------------------
// Grammar — Less host-mode grammar.
// ---------------------------------------------------------------------------

/** A `Lookup` whose target is named literally — the `@name` / `$prop` shapes. */

/** Rules this file defines; macro-fused recognition inputs are not local output. */
type LessRules = {
  Stylesheet: Combinator<Stylesheet>;
  Document: Combinator<Stylesheet>;
  VarDeclaration: Combinator<VariableDeclaration>;
  ImportStatement: Combinator<StyleImport | AtRuleStatement | AtRuleBlock>;
  UseStatement: Combinator<ModuleImport>;
  ComposeStatement: Combinator<StyleImport>;
  ComposeStatementNamespace: Combinator<string>;
  ComposeStatementConfig: Combinator<StyleImportConfig>;
  ExposeStatement: Combinator<VariableExpose | VariableDeclaration>;
  PluginDirective: Combinator<Plugin>;
  ValueBlockDeclaration: Combinator<VariableDeclaration>;
  ValueBlock: Combinator<ValueNode>;
  IndirectVariableReference: Combinator<Lookup>;
  VariableReferenceChain: Combinator<ValueNode>;
  VariableReference: Combinator<Lookup>;
  PropertyReference: Combinator<ValueNode>;
  VariableInterpolation: Combinator<InterpolationFact>;
  PropertyInterpolation: Combinator<InterpolationFact>;
  Interpolation: Combinator<InterpolationFact>;
  AtRuleInterpolation: Combinator<Interpolation>;
  ReferenceTail: Combinator<ReferenceTailFact>;
  InterpolatedValue: Combinator<Interpolation>;
  InterpolatedProperty: Combinator<Interpolation>;
  Keyword: Combinator<ValueNode>;
  EscapeValue: Combinator<Any>;
  DoubledQuoteArgument: Combinator<Any>;
  FunctionArgument: Combinator<ValueSlot | LessCallArg>;
  FunctionScalarArgument: Combinator<[ValueNode, null]>;
  FunctionKeywordArgument: Combinator<LessCallArg>;
  FunctionCondition: Combinator<ValueSlot>;
  FunctionConditionOr: Combinator<FunctionConditionFact>;
  FunctionConditionAnd: Combinator<FunctionConditionFact>;
  FunctionConditionTerm: Combinator<FunctionConditionFact>;
  FunctionConditionOperand: Combinator<LessGuardOperand | ValueNode>;
  FunctionConditionParen: Combinator<FunctionConditionFact>;
  Call: Combinator<ValueNode>;
  FormatFunction: Combinator<ValueNode>;
  CallArgumentValue: Combinator<MixinCallArgument['value']>;
  FunctionStatement: Combinator<Statement | string>;
  Value: Combinator<unknown>;
  SelectorCapture: Combinator<SelectorCapture | Any>;
  calcValueAtom: Combinator<unknown>;
  CalcProduct: Combinator<ValueNode>;
  CalcSum: Combinator<ValueNode>;
  MathUnary: Combinator<ValueNode>;
  MathSum: Combinator<ValueNode | LessMathRun>;
  OperandRun: Combinator<ValueNode | LessMathRun>;
  MathValue: Combinator<ValueNode>;
  EscapedParen: Combinator<ValueNode>;
  Paren: Combinator<ValueNode>;
  ValueRun: Combinator<ValueSlot>;
  ValueSequence: Combinator<ValueSlot>;
  ValueList: Combinator<ValueSlot>;
  VariableValue: Combinator<ValueSlot>;
  ValueListWithPriority: Combinator<[null, ValueSlot]>;
  CustomPropertyName: Combinator<string | Interpolation>;
  CustomPart: Combinator<CustomValuePart>;
  CustomInnerPart: Combinator<CustomValuePart>;
  CustomGroup: Combinator<readonly CustomValuePart[]>;
  CustomValue: Combinator<ValueNode>;
  CustomPropertyValue: Combinator<Keyword>;
  CustomAtKeywordText: Combinator<string>;
  VarFallback: Combinator<ValueNode>;
  VarFunction: Combinator<ValueNode>;
  CustomDeclaration: Combinator<Declaration>;
  Declaration: Combinator<Declaration>;
  DeclarationPreludeBlock: Combinator<DeclarationPreludeBlockFact>;
  ClassIdStatement: Combinator<Statement>;
  MixinArguments: Combinator<MixinArgumentsFact>;
  MixinInterior: Combinator<MixinInteriorFact>;
  ClassIdSelectorPrefix: Combinator<SelectorBranchFact>;
  SelectorBranchTail: Combinator<SelectorBranchFact>;
  FlatMixinCall: Combinator<MixinCall>;
  MixinCallArgument: Combinator<Reference>;
  NamespacedMixinCall: Combinator<MixinCall>;
  MixinCallValue: Combinator<MixinCall>;
  MixinReference: Combinator<ValueNode>;
  MixinReferenceChain: Combinator<Reference>;
  ReferenceCall: Combinator<Reference>;
  CustomSelectorAtRule: Combinator<AtRuleBlock | AtRuleStatement | UnknownAtRuleBlock>;
  ReferenceCallOrAtRule: Combinator<Reference | AtRuleBlock | UnknownAtRuleBlock | AtRuleStatement>;
  ReservedAtRuleName: Combinator<string>;
  MixinGuard: Combinator<MixinGuard>;
  MixinGuardTopOr: Combinator<MixinGuard>;
  MixinGuardTopAnd: Combinator<MixinGuard>;
  MixinGuardTopTerm: Combinator<MixinGuard>;
  MixinGuardOr: Combinator<MixinGuard | LessGuardOperand>;
  MixinGuardAnd: Combinator<MixinGuard | LessGuardOperand>;
  MixinGuardTerm: Combinator<MixinGuard | LessGuardOperand>;
  MixinGuardOperand: Combinator<ValueNode | LessMathRun>;
  EachName: Combinator<string>;
  /** A complete Less statement body, shared by detached rulesets and `each()` callbacks. */
  BodyStatement: Combinator<Statement | string | [null, Reference] | [null, Ruleset]>;
  EachCallback: Combinator<LessEachCallback>;
  EachFunctionStatement: Combinator<For>;
  SupportsValue: Combinator<ValueNode>;
  SupportsFeature: Combinator<ValueNode>;
  EnclosedContent: Combinator<Interpolation>;
  EnclosedGroup: Combinator<Interpolation>;
  EnclosedQuoted: Combinator<Interpolation>;
  EnclosedFunctionName: Combinator<EnclosedNameFact>;
  Enclosed: Combinator<FunctionCall | Block>;
  SupportsBlock: Combinator<AtRuleBlock>;
  QueryValue: Combinator<ValueNode>;
  QueryColonFeature: Combinator<ValueNode>;
  /** A media query's term outside parentheses: the CSS base's slot, with Less's `@{…}` / `@name` terms. */
  MediaTypeTerm: Combinator<ValueNode>;
  RoutedQueryFunction: Combinator<FunctionCall | Block>;
  /** A query feature's name: the CSS base's slot, with Less's `@{…}`. */
  QueryFeatureName: Combinator<string | Interpolation>;
  /** What a media feature's contents open with: the CSS base's slot, with a name an interpolation opens. */
  MediaFeatureOpener: Combinator<unknown>;
  /** What a value-first bound's comparison is followed by: the CSS base's slot, with a range name an interpolation opens. */
  QueryComparedHead: Combinator<unknown>;
  QueryFeature: Combinator<ValueNode>;
  /* `style()`, `scroll-state()`, or a function-form general-enclosed routed through its opener. */
  ContainerStyleQuery: Combinator<unknown>;
  ContainerScrollStateQuery: Combinator<FunctionCall>;
  ContainerName: Combinator<Keyword>;
  ContainerCondition: Combinator<ValueNode>;
  /** A `@media`/`@container` body's children, braces and all: its block reads the statements and extends from them. */
  MediaContainerBody: Combinator<readonly unknown[]>;
  MediaContainerBlock: Combinator<AtRuleBlock>;
  KeyframeBlock: Combinator<Ruleset>;
  Keyframes: Combinator<AtRuleBlock>;
  DottedAtRuleKeyword: Combinator<ValueNode>;
  AtRulePreludeValueAtom: Combinator<ValueNode>;
  AtRulePreludeValueTerm: Combinator<ValueNode>;
  AtRulePreludeValue: Combinator<ValueNode>;
  AtRulePreludeGroup: Combinator<unknown>;
  AtRulePreludeQuoted: Combinator<unknown>;
  AtRulePreludeUrl: Combinator<unknown>;
  AtRulePreludeBraces: Combinator<unknown>;
  AtRulePrelude: Combinator<ValueNode | null>;
  NamespacePrelude: Combinator<ValueNode>;
  AtRuleBlock: Combinator<AtRuleBlock | AtRuleStatement | UnknownAtRuleBlock>;
  AtRuleName: Combinator<string>;
  CustomValueAtKeyword: Combinator<string>;
  AtRuleStatement: Combinator<AtRuleStatement>;
  GenericAtRule: Combinator<AtRuleBlock | AtRuleStatement | UnknownAtRuleBlock>;
  PseudoSelector: Combinator<SimpleToken>;
  InterpolatedPseudo: Combinator<SimpleSelector>;
  InterpolatedNthPseudo: Combinator<SimpleSelector>;
  InterpolatedArgumentPseudo: Combinator<SimpleSelector>;
  NthPseudoSelector: Combinator<SimpleToken>;
  NthPseudoArgument: Combinator<NthArgument>;
  PseudoArgumentText: Combinator<string>;
  PseudoArgumentGroup: Combinator<string>;
  PseudoArgumentCompound: Combinator<SelectorTerm>;
  PseudoArgumentComplex: Combinator<SelectorBranch>;
  PseudoArgumentSelectorTail: Combinator<SelectorBranch>;
  PseudoArgumentSelector: Combinator<SelectorList>;
  NamespaceTypeSelector: Combinator<SimpleSelector>;
  AttributeSelector: Combinator<SimpleSelector>;
  InterpolatedAttributeToken: Combinator<Interpolation>;
  InterpolatedAttributeValueToken: Combinator<Interpolation>;
  InterpolatedAttributeQuoted: Combinator<Interpolation>;
  InterpolatedAttributeSelector: Combinator<SimpleSelector>;
  /** An interpolated class/id simple, or a plain one's name token: the node collapses when there is no interpolation. */
  InterpolatedSimpleSelector: Combinator<SimpleSelector | Token>;
  BareInterpolatedSelector: Combinator<SimpleSelector>;
  AdjacentInterpolatedSelector: Combinator<SimpleSelector>;
  BareInterpolatedSelectorWithSuffix: Combinator<SimpleSelector>;
  InterpolatedParentSuffix: Combinator<SimpleSelector>;
  CompoundSelector: Combinator<SelectorTerm>;
  ComplexSelector: Combinator<SelectorBranch>;
  RelativeSelector: Combinator<SelectorBranch>;
  ForgivingSelectorRest: Combinator<ForgivingRest>;
  SelectorList: Combinator<SelectorList>;
  ExtendTarget: Combinator<ExtendTargetListFact>;
  ExtendStatement: Combinator<BodyExtendFact>;
  RulesetWithExtends: Combinator<Ruleset>;
  NestedRulesetWithExtends: Combinator<Ruleset>;
  Quoted: Combinator<Quoted>;
  LiteralQuoted: Combinator<Quoted>;
  EscapedQuoted: Combinator<Quoted>;
  PlainUrl: Combinator<Url>;
  UrlInterpolation: Combinator<Interpolation>;
  VariableUrl: Combinator<Url>;
  ImportOption: Combinator<Any>;
  ImportOptions: Combinator<List>;
  ImportTarget: Combinator<Quoted | Url | Interpolation>;
  ImportTail: Combinator<unknown>;
  ImportTailText: Combinator<unknown>;
  ImportTailGroup: Combinator<unknown>;
  ImportTailParen: Combinator<unknown>;
  whitespace: Combinator<unknown>;
  blockBody: Combinator<unknown>;
  BareVariableInterpolation: Combinator<never>;
  terminalValuePiece: Combinator<unknown>;
  valuePiece: Combinator<unknown>;
  pseudoArgumentInner: Combinator<unknown>;
  queryLeaf: Combinator<unknown>;
  interpolatedValueTail: Combinator<unknown>;
  GenericFunction: Combinator<unknown>;
  CalcFunction: Combinator<unknown>;
  FunctionArguments: Combinator<unknown>;
  branchLead: Combinator<unknown>;
  StyleTest: Combinator<unknown>;
  StyleFeature: Combinator<ValueNode>;
  MediaTest: Combinator<ValueNode>;
  SupportsTest: Combinator<ValueNode>;
  SupportsDeclaration: Combinator<ValueNode>;
  functionArgument: Combinator<unknown>;
  functionArgumentGap: Combinator<unknown>;
};

/** Macro-fused shared recognition plus this file's recursively defined outputs. */
type LessInputRules = LessRules & typeof lessSyntax;

type SharedSyntax = {
  // Inherited from the CSS base: what is left of a rule's prelude when no selector reads the current token.
  RulePreludeRest: Combinator<RulePreludeRest>;
  // Inherited from the CSS base: the `!important` priority marker, read by VariableValue, MixinCallValue and MixinReferenceImportant.
  Important: Combinator<unknown>;
  // Inherited from the CSS base: a `[…]` simple block in a value (grid line names), over Less's ValueList.
  SquareValue: Combinator<ValueNode>;
  // Inherited from the CSS base: the glued `ns|` / `*|` / `|` prefix terminal.
  AttributeNamespace: Combinator<unknown>;
  // Inherited from the CSS base: `:lang()` / `:dir()`'s structured arguments and the `<an+b>` fact.
  LangPseudoArgument: Combinator<List | Interpolation>;
  DirPseudoArgument: Combinator<Keyword>;
  AnPlusB: Combinator<AnPlusB>;
  // Inherited from the CSS base: `:is()` / `:where()`'s forgiving selector list.
  ForgivingSelectorList: Combinator<SelectorList>;
  // Inherited from the CSS base: the media query list (`@media`, an import postlude).
  QueryPrelude: Combinator<ValueNode>;
  // Inherited from the CSS base: an only-clause or a chain of media terms.
  QueryClause: Combinator<ValueNode>;
  // Inherited from the CSS base: a media type, keyword or function term — MediaTypeTerm's last arm.
  QueryIdentOrFunctionTerm: Combinator<ValueNode>;
  // Inherited from the CSS base: the media feature opener dispatch — MediaFeatureOpener's first arm — and a feature's name and what follows it.
  mediaFeatureOpener: Combinator<unknown>;
  queryFeatureName: Combinator<unknown>;
  // Inherited from the CSS base: the compared-head dispatch — QueryComparedHead's first arm — and a range name and what follows it.
  queryComparedHead: Combinator<unknown>;
  queryRangeName: Combinator<unknown>;
  // Inherited from the CSS base: an and/or connective, or a peeked glued and( / or( operand.
  QueryConnective: Combinator<unknown>;
  // Inherited from the CSS base: ( <container-condition> ), whose atoms reach Less's QueryFeature and ContainerStyleQuery leaves.
  ContainerQueryInParens: Combinator<ValueNode>;
  // Inherited from the CSS base: a nested group, a feature, or the ContainerStyleQuery leaf Less binds.
  ContainerQueryAtom: Combinator<ValueNode>;
  // Inherited from the CSS base: a nested condition, the SupportsFeature leaf Less overrides, or Enclosed.
  SupportsInParens: Combinator<ValueNode>;
  // Inherited from the CSS base: the same not/and/or chain over SupportsInParens.
  SupportsCondition: Combinator<ValueNode>;
  // Inherited from the CSS base: the comma list of supports conditions an @supports prelude reads.
  SupportsPrelude: Combinator<ValueNode>;
  // Inherited from the CSS base: one `<ident-token>`, escapes and `--` included.
  IdentToken: Combinator<string>;
  // Inherited from the CSS base: the `<ident-token>` / `<function-token>` opener of a value and of a pseudo's name.
  identOrFunction: Combinator<string>;
  AttributeModifier: Combinator<unknown>;
  AttributeOperator: Combinator<unknown>;
  HexColor: Combinator<string>;
  // Overrides the CSS base: a Less `#` head is shared with namespace references,
  // so a hex run continued by `.`/`[`/`(` is a reference, never a colour.
  Color: Combinator<ValueNode>;
  UnicodeRangeToken: Combinator<string>;
  // Converged to the CSS base (inherited via compose): same named
  // UnicodeRangeToken; reducer differs only requireToken().value vs tokenText().
  UnicodeRange: Combinator<Any>;
  // Inherited from the CSS base: the math-function ladder `calc()` uses. Less
  // overrides its operand slot (`calcValueAtom`) and its operator rungs.
  CalcParen: Combinator<ValueNode>;
  CalcValue: Combinator<ValueNode>;
  // Inherited from the CSS base: the rest of a P38 branch argument list after
  // its first condition.
  BranchRest: Combinator<ValueNode>;
  // Inherited from the CSS base: the bodies of the media(), style() and
  // supports() if-tests, read with the query grammar.
  MediaTestBody: Combinator<unknown>;
  StyleTestBody: Combinator<unknown>;
  SupportsTestBody: Combinator<unknown>;
  /*
   * Inherited from the CSS base: one keyframe stop, a SimpleSelector. Less adds
   * its interpolated stop in `KeyframeBlock`, not here.
   */
  keyframeSelector: Combinator<SimpleSelector>;
  // Converged to the CSS base (inherited via compose): same token rule
  // token(noTrivia(sequence(<number>, '%'))), used only by keyframeSelector.
  Percentage: Combinator<string>;
  // Overrides the CSS base: same shape (number + optional unit, `%` admitted as
  // a unit) and same `dimension()` reducer (differs only requireToken().value vs
  // tokenText()), but swaps the unit terminal for `lessDimensionUnit` so a `-`
  // glued to the unit before a comment is freed as a sum operator (G32/G34).
  Dimension: Combinator<ValueNode>;
  NthExpression: Combinator<unknown>;
  NthChildPseudoSelectorName: Combinator<string>;
  NthTypePseudoSelectorName: Combinator<string>;
  NthPseudoSelectorName: Combinator<string>;
  NthOfKeyword: Combinator<string>;
  NumberToken: Combinator<string>;
  DimensionUnit: Combinator<string>;
  InterpolatedPropertyStart: Combinator<unknown>;
  InterpolatedPropertyTail: Combinator<unknown>;
  Identifier: Combinator<string>;
  SupportsAtKeyword: Combinator<unknown>;
  KeyframesAtKeyword: Combinator<unknown>;
  MediaContainerAtKeyword: Combinator<unknown>;
  MediaAtKeyword: Combinator<unknown>;
  ContainerAtKeyword: Combinator<unknown>;
  QueryNot: Combinator<unknown>;
  QueryOnly: Combinator<unknown>;
  QueryAndOr: Combinator<unknown>;
  QueryGluedConnective: Combinator<unknown>;
  PagePseudoRun: Combinator<unknown>;
  QueryComparisonOperator: Combinator<unknown>;
  QueryFunctionName: Combinator<unknown>;
  QueryFunctionOpen: Combinator<unknown>;
  ImportantToken: Combinator<unknown>;
  BlockCommentToken: Combinator<unknown>;
};

const lineComment = regex(/\/\/[^\n\r]*/);
const blockComment = regex(/\/\*(?:[^*]|\*(?!\/))*\*\//);
/*
 * Parseman trivia labels belong to terminal identity. This dedicated terminal
 * keeps custom-value comments classed as `blockComment` in the root index rather
 * than inheriting the generic whitespace label of the shared scanner terminal.
 */
const customValueBlockCommentRun = regex(/\/\*(?:[^*]|\*(?!\/))*\*\//);
const whitespaceRun = regex(/[ \t\n\r\f]+/);

// Less comments are trivia. Line comments must not become renderable CSS
// comments; block comments may still make an otherwise empty ruleset renderable
// through body-span trivia, not through a `Comment` statement node.
// URL bodies explicitly disable trivia below, so `url(//host/path)` remains
// URL content rather than a comment.
const whitespace = classifiedTrivia({
  whitespace: whitespaceRun,
  lineComment,
  blockComment
});
/*
 * Where every keyword ends. css-syntax-3 §4.3.11 consumes a valid escape into
 * the identifier it follows, so `@import\61` is the one at-keyword `@importa`:
 * the backslash continues the word. The same boundary as parser-shared's.
 * @see https://drafts.csswg.org/css-syntax-3/#consume-name
 */
const IDENT_BOUNDARY = '-_a-zA-Z0-9\\u0080-\\uFFFF\\\\';
const importKeyword = keywords(
  ['@-import', '@import'],
  { caseInsensitive: true, boundary: IDENT_BOUNDARY }
);
/* `customValueAtKeyword` is now the composed `g.CustomValueAtKeyword` rule. */
// Quoted-string skippers for the grammar-level ambient `scanSkip`.
// `scanTo`/`balanced` with no per-call skip consults these so a delimiter hidden
// inside a string is never matched. Consumes quote-to-quote including escapes;
// used only as a scan hole, so it builds nothing.
const scanSkipDoubleString = noTrivia(sequence(literal('"'), regex(/(?:[^"\\]|\\.)*/), literal('"')));
const scanSkipSingleString = noTrivia(sequence(literal('\''), regex(/(?:[^'\\]|\\.)*/), literal('\'')));
// An unknown at-rule body is scanned to its closing `}` reusing the grammar's
// ambient scan skippers (strings, block comments) for balance; the balanced brace
// keeps a nested `{ … }` inert. This is the same tolerant scan every dialect
// uses, not a renamed copy of the string/comment/group productions.
const unknownAtRuleBrace = balanced(
  '{',
  '}'
);
const unknownAtRuleBody = noTrivia(scanTo(
  literal('}'),
  { skip: [unknownAtRuleBrace] }
));
/*
 * What a `selector(` holds past the point the selector list stops: read to
 * `)` as opaque text, nested groups inert, and strings and comments inert
 * through the grammar's ambient scan skippers (P45: well-formed input parses;
 * the reducer reports it). The leading `not(')')` keeps the rest from
 * matching empty: `scanTo` matches nothing when its sentinel is next, and an
 * empty argument is the reducer's to report.
 */
const captureParens = balanced('(', ')');
const captureBrackets = balanced('[', ']');
const selectorCaptureRest = noTrivia(sequence(
  not(literal(')')),
  scanTo(literal(')'), { skip: [captureParens, captureBrackets, unknownAtRuleBrace] })
));
// Trivia that may surround an arithmetic operator: whitespace, `//` line
// comments, or `/* */` block comments. This matches CSS, where `*` and `/` need
// no whitespace and comments are freely allowed around them (`1/**/*/**/2`,
// `1 // c\n * 2`). Both the product operators (`*`/`/`/`%`) and the sum operator
// (`+`/`-`, see `sumOperator`) name this same table for their gaps — a comment
// counts as a separator wherever whitespace does (css-syntax-3 §4). The sum
// operator additionally states its own sign POLICY: `+`/`-` is sign-ambiguous,
// so a real-whitespace pad before a glued digit is a signed list item, not
// subtraction — that distinction is the operator's business, not this table's.
// In operator position this trivia is a separator the arithmetic consumes; a
// comment in value-LIST position (`1 /* c */ 2`, no operator char follows) makes
// the operator loop backtrack and is left as preserved value syntax.
const mathTrivia = classifiedTrivia({
  whitespace: whitespaceRun,
  lineComment,
  blockComment
});
// Function argument comments are trivia. Block comments stay out of the value
// AST and are replayed through the call argument ValueLayout when they sit on an
// argument boundary.
const functionTrivia = classifiedTrivia({
  whitespace: whitespaceRun,
  lineComment,
  blockComment
});
const lineCommentTrivia = classifiedTrivia({ lineComment });
// Mixin signatures and guards are invisible definition syntax. Unlike an
// ordinary declaration value, a block comment at one of their token boundaries
// is lexical trivia (the legacy MixinArgs production used the same rule). The
// signature scope still needs the normal classified trivia: it spans a
// continuation which may contain a block body, so collapsing comments into a
// synthetic `whitespace` label here would hide them from selected root capture.
const mixinSignatureGap = regex(/(?:(?:[ \t\n\r\f]+)|(?:\/\/[^\n\r]*)|(?:\/\*(?:[^*]|\*(?!\/))*\*\/))+/);
const mixinGuardGap = regex(/(?:(?:[ \t\n\r\f]+)|(?:\/\/[^\n\r]*)|(?:\/\*(?:[^*]|\*(?!\/))*\*\/))+/);
const mixinSignatureTrivia = whitespace;
const mixinGuardTrivia = classifiedTrivia({ whitespace: mixinGuardGap });
// Selector grammar components used inside functional pseudos retain their
// established lexical-comment behavior.
const staticSelectorTrivia = classifiedTrivia({
  whitespace: whitespaceRun,
  lineComment,
  blockComment
});
const compoundSelectorTrivia = classifiedTrivia({
  lineComment,
  blockComment
});
/*
 * The trivia of a `@supports selector(…)` argument. General-enclosed content
 * is otherwise read with no trivia, its `//` kept as written (F13: a custom
 * property's `//` is value text). A `selector(` argument is a
 * `<complex-selector>` (css-conditional-4 §6.1), and in a Less selector a `//`
 * line comment is trivia, so there it never reaches the output.
 */
const enclosedTrivia = classifiedTrivia({ lineComment });
const customValueCommentTrivia = classifiedTrivia({ blockComment: customValueBlockCommentRun });
// The trivia before a custom-property value — after a declaration's `:`, a
// `var()` fallback's `,`, a style query's `:` — is only the whitespace
// css-syntax-3 §5.5.6 step 3 discards, as in the CSS base. The value is CSS
// `<declaration-value>`, which has no `//` comment, so a `//` or a block comment
// there starts the value (see CustomDeclaration).
const customValueGapTrivia = classifiedTrivia({ whitespace: whitespaceRun });
// Outer selector comments are lexical trivia. Render-time body/source spans own
// whether a trivia-only body remains output-bearing; selectors do not invent
// comment simple selectors.
const outerSelectorTrivia = classifiedTrivia({
  whitespace: whitespaceRun,
  lineComment,
  blockComment
});
/*
 * A class or id name may start `--`: `--b` is an ident (css-syntax-3 §4.3.9), so
 * `.--b` is a class selector and `#--b` an id selector (selectors-4 §3.2). A type
 * selector may not, so `--x:…` stays a custom property's.
 */
const staticSimpleSelector = regex(/(?:(?:[.#]?-?(?:[_a-zA-Z\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))|[.#]--)(?:[-_a-zA-Z0-9\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))*|\*)/);
const staticIdentifier = regex(/-?(?:[_a-zA-Z\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))(?:[-_a-zA-Z0-9\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))*/);
// A selector simple that contains Less interpolation stays one selector atom.
// Its literal runs deliberately exclude `.`, `#`, `[`, `:`, whitespace, and
// combinators: those have separate selector grammar roles and must not be
// flattened into an interpolation template.
const interpolatedSelectorTail = regex(/(?:[-_a-zA-Z0-9\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))+/);
// A bare `@{name}` is one selector simple, so a combinator, another compound,
// a glued simple, a guard, `,` or `{` may follow it (`@{s} > .r`, `.r @{s} .t`).
// Only a glued `|` is refused: that `@{ns}` is the namespace prefix of a
// namespaced type selector (`@{ns}|a`, `NamespaceTypeSelector`), not a simple of
// its own.
const bareInterpolatedSelectorEnd = regex(/(?!\|)/);
// Semantically identical to the production Less `ampToken` terminal. A static ampersand
// is already the canonical AST representation: `SimpleSelector.text` retains `&` and
// core's selector path identifies parent references from that text.  The
// parenthesized and interpolation forms stay outside this static slice
// until their typed semantic payloads are constructed by grammar reductions.
const staticAmpersand = regex(/&[-_a-zA-Z0-9\u0080-\uffff]*/);
// Ordered longest-first, identical to the production Less `combinator`
// terminal. A missing authored token between compounds is the canonical
// descendant relation; grammar trivia provides the separating whitespace.
const staticCombinator = keywords(['||', '>', '+', '~', '|']);
// A leading `|` belongs to namespace selector syntax (`|a`), not a relative
// selector. Keep relative starts to the Less nested-selector combinators.
const relativeSelectorCombinator = keywords(['>', '+', '~']);
const pseudoDelimiter = keywords(['::', ':']);
const commaOrSemicolon = keywords([',', ';']);
const eachCallbackSigil = keywords(['.', '#']);
// The production Less `urlInner` terminal, narrowed only at a dynamic Less
// opener. A leading `@name` / `@{…}` belongs to the unimplemented Reference /
// interpolation path, so this static slice rejects it instead of
// misrepresenting it as `Any`. Other URL-token escapes and control boundaries
// remain the production terminal exactly.
const staticUrlText = regex(/(?!@(?:-?[_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*|\{))(?:[^"'()\\ \t\n\f\r\x00-\x08\x0B\x0E-\x1F\x7F]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))+/);
// Less accepts formatting whitespace in an unquoted data URL and preserves it
// in the URL payload (for example, a wrapped base64 body). CSS's shared
// unquoted URL terminal remains strict: this is a Less-only Parseman leaf.
// Keep the production URL exclusions intact—quotes, unescaped parentheses,
// controls, and malformed escapes never become opaque URL text.
const staticDataUrlText = regex(/data:(?:[^"'()\\\x00-\x08\x0B\x0E-\x1F\x7F]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))+?(?=[ \t\n\r\f]*\))/i);
// URL-edge whitespace is deliberately not the Less `whitespace` production:
// that production also recognizes `//` comments, while `url(//cdn.example)`
// is an ordinary URL payload.
const urlBoundaryWhitespace = regex(/[ \t\n\r\f]+/);
const urlFunctionOpen = token(noTrivia(regex(/url\(/i)));
const staticTailText = regex(/[^()\[\]{};@'"]+/);
const importLayerOrSupports = keywords(
  ['layer', 'supports'],
  { caseInsensitive: true, boundary: IDENT_BOUNDARY }
);
const importOption = keywords(
  ['reference', 'optional', 'once', 'multiple', 'inline', 'css', 'less'],
  { caseInsensitive: true, boundary: IDENT_BOUNDARY }
);
type VariableNameEscapeFact = {
  readonly variableNamePart: string;
  readonly variableNameSource: string;
  readonly supportedStart: boolean;
};
function isVariableNameEscapeFact(value: unknown): value is VariableNameEscapeFact {
  return typeof value === 'object'
    && value !== null
    && 'variableNamePart' in value
    && typeof value.variableNamePart === 'string'
    && 'variableNameSource' in value
    && typeof value.variableNameSource === 'string'
    && 'supportedStart' in value
    && typeof value.supportedStart === 'boolean';
}
function requireVariableNameEscapeFact(value: unknown): VariableNameEscapeFact {
  if (!isVariableNameEscapeFact(value)) {
    throw new TypeError('Less variable escape lost its grammar facts.');
  }
  return value;
}
/** A hexadecimal CSS escape tail, decoded once and retaining its authored slash. */
const variableNameHexEscapeTail = transform(
  sequence(regex(/[0-9a-fA-F]{1,6}/), optional(regex(/[ \t\n\r\f]/))),
  (children) => {
    const digits = requireTerminalText(children[0]);
    const whitespace = children[1] === null ? '' : requireTerminalText(children[1]);
    const codePoint = parseInt(digits, 16);
    return {
      variableNamePart: codePoint === 0 || (codePoint >= 0xD800 && codePoint <= 0xDFFF) || codePoint > 0x10FFFF
        ? '\uFFFD'
        : String.fromCodePoint(codePoint),
      variableNameSource: `\\${digits}${whitespace}`,
      supportedStart: codePoint < 48 || codePoint > 57
    };
  }
);
/** A one-character CSS escape tail, decoded once and retaining its authored slash. */
const variableNameSimpleEscapeTail = transform(
  regex(/[^0-9a-fA-F\n\r\f]/),
  (value) => {
    const decoded = requireTerminalText(value);
    return {
      variableNamePart: decoded,
      variableNameSource: `\\${decoded}`,
      supportedStart: true
    };
  }
);
/** One complete CSS escape, left-factored on its shared backslash. */
const variableNameEscape = transform(
  sequence(literal('\\'), choice(variableNameHexEscapeTail, variableNameSimpleEscapeTail)),
  children => children[1]
);
/**
 * The allocation-free common path for an unescaped Less variable name. A dash
 * start requires a following name byte, leaving lone `-` to its diagnostic
 * route. The final boundary keeps an authored escape on the structural route.
 */
const plainSupportedVariableName = regex(/(?:[_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*|[-][-_a-zA-Z0-9\u0080-\uffff]+)(?![-_a-zA-Z0-9\u0080-\uffff\\])/);
/**
 * Plain bytes before the first variable-name escape. The dash arm preserves
 * Less's existing dash-leading name spellings, including `-1` and `--name`.
 */
const escapedVariableNamePrefix = regex(/(?:[_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*|[-][-_a-zA-Z0-9\u0080-\uffff]*)/);
/**
 * The rare escaped-name route. Parseman returns decoded grammar facts to AST
 * reducers while exposing the whole authored name as one CST leaf.
 */
const escapedVariableName = sourceLeaf(
  noTrivia(sequence(
    optional(escapedVariableNamePrefix),
    variableNameEscape,
    many(choice(regex(/[-_a-zA-Z0-9\u0080-\uffff]+/), variableNameEscape))
  )),
  (parts: unknown) => {
    if (!Array.isArray(parts) || !Array.isArray(parts[2])) {
      throw new TypeError('Less escaped variable name lost its grammar facts.');
    }
    const prefix = parts[0] === null ? '' : requireTerminalText(parts[0]);
    const firstEscape = requireVariableNameEscapeFact(parts[1]);
    let variableName = `${prefix}${firstEscape.variableNamePart}`;
    let variableNameSource = `${prefix}${firstEscape.variableNameSource}`;
    for (const part of parts[2]) {
      if (typeof part === 'string') {
        variableName += part;
        variableNameSource += part;
      } else {
        const escape = requireVariableNameEscapeFact(part);
        variableName += escape.variableNamePart;
        variableNameSource += escape.variableNameSource;
      }
    }
    return {
      variableName,
      variableNameSource,
      unsupportedVariableName: (prefix !== '' || firstEscape.supportedStart) && variableName !== '-'
        ? null
        : variableName
    };
  }
);
/** A Less variable name using either the raw-string fast path or decoded escapes. */
const lessSupportedVariableName = choice(plainSupportedVariableName, escapedVariableName);
const lessUnsupportedNumericVariableName = node(
  'UnsupportedVariableName',
  regex(/[0-9][-_a-zA-Z0-9\u0080-\uffff]*/),
  children => ({ unsupportedVariableName: requireToken(children[0]).value })
);
/** The unsupported lone-dash diagnostic route. */
const lessDashVariableName = leaf(
  noTrivia(literal('-')),
  () => ({ unsupportedVariableName: '-' })
);
const lessVariableName = choice(lessUnsupportedNumericVariableName, lessSupportedVariableName, lessDashVariableName);
const inlineJavaScriptDoubleQuoted = noTrivia(sequence(
  literal('"'),
  regex(/(?:[^"\\]|\\[\s\S])*/),
  literal('"')
));
const inlineJavaScriptSingleQuoted = noTrivia(sequence(
  literal('\''),
  regex(/(?:[^'\\]|\\[\s\S])*/),
  literal('\'')
));
const inlineJavaScriptRegexLiteral = noTrivia(sequence(
  literal('/'),
  regex(/(?:[^/\\`\n\r]|\\[^\n\r])*/),
  literal('/'),
  regex(/[a-z]*/i)
));
const inlineJavaScriptInterpolation = sequence(
  literal('@'),
  balanced('{', '}', {
    skip: [inlineJavaScriptDoubleQuoted, inlineJavaScriptSingleQuoted, lineComment, blockComment, inlineJavaScriptRegexLiteral],
    strict: true
  })
);
const inlineJavaScriptParen = balanced(
  '(', ')', {
    skip: [inlineJavaScriptDoubleQuoted, inlineJavaScriptSingleQuoted, lineComment, blockComment, inlineJavaScriptRegexLiteral],
    strict: true
  }
);
const inlineJavaScriptBracket = balanced(
  '[', ']', {
    skip: [inlineJavaScriptDoubleQuoted, inlineJavaScriptSingleQuoted, lineComment, blockComment, inlineJavaScriptRegexLiteral],
    strict: true
  }
);
const inlineJavaScriptBrace = balanced(
  '{', '}', {
    skip: [inlineJavaScriptDoubleQuoted, inlineJavaScriptSingleQuoted, lineComment, blockComment, inlineJavaScriptRegexLiteral],
    strict: true
  }
);
const inlineJavaScriptEscapedLineEnd = sequence(
  literal('\\'),
  choice(literal('\r\n'), literal('\n'), literal('\r'))
);
const inlineJavaScriptRecoveryBoundary = choice(
  literal(';'),
  literal('}'),
  literal(')'),
  literal(']'),
  literal('{')
);
// Math productions run under `noTrivia`, so their operators own precisely the
// gap that distinguishes arithmetic from a Less space-list. `leaf()` keeps the
// comment-aware structural gap hidden from `lessMathRun`: it receives a flat
// `*`/`/`/`%` terminal stream, with no scanner or post-parse text recovery.
// This is the ONE terminal that reads a Less slash between values (ledger P34):
// there is no separate slash production, only the division operator, and the
// math policy decides what shape its result takes. Keep the sum terminal below
// unchanged: its glued numeric-sign lookahead is intentional Less syntax, not
// an operator gap.
const productOperator = leaf(
  noTrivia(sequence(optional(mathTrivia), keywords(['*', '/', '%']), optional(mathTrivia))),
  children => children[1] as string
);
/*
 * `+`/`-` are ambiguous between a binary operator and a leading sign. A sign is
 * the ONE non-arithmetic shape: real whitespace immediately before the operator
 * AND a digit glued immediately after it — `1 -2` is a space list whose second
 * item is the signed dimension. Everything else is arithmetic: `1 - 2`, `1-2`,
 * `1px-2px` all subtract.
 *
 * What may sit between the operator and its operands is the DIALECT'S trivia,
 * consumed through `mathTrivia` — the same `classifiedTrivia` the `*`/`/`/`%`
 * product operators above already use — rather than a private `[ \t\n\r\f]`
 * spelling of it (DESIGN-DECISIONS G24). The gap runs are `optional()` because a
 * fully glued `1-2` has no gap at all; naming the table (not re-spelling it) is
 * what lets a comment count wherever whitespace does (css-syntax-3 §4).
 *
 * The sign is then a POLICY the production states, not something a separator
 * regex decides by accident (G24). `sumOperatorChar` matches a `+`/`-` UNLESS it
 * is that sign: the first arm takes any operator not glued to a digit; the
 * second takes one glued to a digit only when the byte before it is not
 * whitespace — a comment is trivia, not that whitespace, so a comment-padded
 * `1px/**\/-2px` folds to `-1px` like lessc while `1px -2px` stays a list (G32,
 * pinned in `packages/jess/test/less/operator-comment-boundary.test.ts`). The
 * lookbehind reads the byte the leading `mathTrivia` just consumed, so the sign
 * test sees the real operand boundary whether or not a comment padded it. The
 * mirror `1px-/**\/2px` needs a second fix upstream: the shared `dimensionUnit`
 * absorbs the glued `-` into the unit (`px-`) before this operator can see it,
 * so that half of G32 waits on the dimension-unit terminal, not this arm.
 *
 * `notAdjacent({ kinds: ['whitespace'] })` is the blessed spelling of this
 * left-boundary test, but it is inert here: the whole math region runs under
 * `noTrivia`, and an adjacency assertion probes AMBIENT trivia (which `noTrivia`
 * clears), so it always reports "adjacent" no matter the input. It also may not
 * be a sequence's first term, and the operand whose gap must be measured lives
 * in the enclosing `many(...)`, one sequence out. So the lookbehind states the
 * same policy in place; a `noTrivia`-compatible adjacency feature would retire
 * it (tracked as G34 in DESIGN-DECISIONS.md).
 *
 * `leaf()` keeps the operator a single flat child — its value is exactly the
 * sign — so `lessMathRun` still reads an alternating operand/operator stream
 * and no CST arity moves.
 */
const sumOperatorChar = noTrivia(regex(/[-+](?![0-9.@(])|(?<![ \t\n\r\f])[-+](?=[0-9.@(])/));
const sumOperator = leaf(
  noTrivia(sequence(optional(mathTrivia), sumOperatorChar, optional(mathTrivia))),
  children => children[1] as string
);
/*
 * A Less dimension unit is the CSS unit, EXCEPT a `-` glued to the unit and
 * immediately followed by a comment is not part of it — it is a sum operator
 * whose right operand a comment pads. The shared/CSS `dimensionUnit` admits any
 * `-` not glued to a digit (`-(?![0-9])`), so `1px-/**\/2px` reads as one
 * dimension with unit `px-` and never reaches `sumOperator` — the same
 * comment-blind boundary G32 removed from the operator, one layer up in the
 * operand. Rejecting a `-` before a comment opener (`/*` or `//`) as well stops
 * the dimension at `px`, so the operator folds `1px-/**\/2px` to `-1px` like
 * lessc while `1px-2px` (`-` glued to a digit) and `1px- /**\/2px` (`-` glued to
 * whitespace, then a comment) are untouched. This narrower boundary is a
 * Less-only value-math delta: CSS and SCSS keep the shared terminal, where the
 * same input is a two-item list per their oracles (G32/G34, DESIGN-DECISIONS).
 */
const lessDimensionUnit = regex(/-?[_a-zA-Z\u0080-\uFFFF](?:[_a-zA-Z0-9\u0080-\uFFFF]|-(?![0-9]|\/[*/]))*|%/);
// Generic Less at-rule names are grammar terminals. This grammar keeps
// their prelude/body semantic only where the existing canonical AST has a
// truthful structured representation; it never captures a block as text.
// Imports are typed facts with stricter target validation. Excluding their names
// here prevents a malformed import from falling through as a generic at-rule.
const charsetAtRuleName = word(
  '@charset',
  IDENT_BOUNDARY,
  { caseInsensitive: true }
);
const layerAtRuleName = word(
  '@layer',
  IDENT_BOUNDARY,
  { caseInsensitive: true }
);
const namespaceAtRuleName = word(
  '@namespace',
  IDENT_BOUNDARY,
  { caseInsensitive: true }
);
/**
 * The Less-only compiler-namespace at-rule names, declared ONCE. The CSS names
 * this must also exclude (@import, @layer, @media/@container/@supports,
 * @keyframes) are NOT re-spelled: `AtRuleName` below inverts cssSyntax's own
 * leaves for them, so the two polarities cannot drift apart and the
 * css-syntax-3 §4.3.11 boundary is inherited rather than re-typed.
 */
const lessOwnAtKeyword = keywords(
  ['@-import', '@-compose', '@compose', '@-use', '@use', '@-export'],
  { caseInsensitive: true, boundary: IDENT_BOUNDARY }
);
/**
 * A `.` / `#` name: a mixin's, and a class or id simple selector's. It may start
 * `--`, as `staticSimpleSelector` says.
 */
const mixinName = regex(/[.#](?:-?(?:[_a-zA-Z\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))|--)(?:[-_a-zA-Z0-9\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))*/);
const mixinPathCombinator = regex(/>/);
const mixinGuardOperator = regex(/>=|<=|=>|=<|=~|[<>=]/);
/*
 * A comparison operator in a call argument, read as the whole CSS delim run at
 * that point (`=`, `>=`, `==`): only the Less spellings (`guardOperatorText`)
 * compare, and only one per argument — `foo(a==b)`, `foo(a=b=c)` and
 * `foo(a = b < c)` are a CSS run of component values, written as authored
 * (ledger N18). Its padding is ambient trivia, which the run reads back.
 */
const functionConditionOperator = regex(/[<>=]*=~|[<>=]+/);

/**
 * The `<` of a `<syntax>` type name (css-values-5 §3.3,
 * `'<' <syntax-type-name> '>'`): a `<` glued to a name and its `>`. Where a
 * value run could stop at a comparison, one is not (`valueRunEndAhead`).
 */
const syntaxTypeOpen = regex(/<(?=-?[_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*>)/);
/**
 * The `>` that closes a `<syntax>` type name, with its `<syntax-multiplier>`,
 * `#` or `+`, unless that `#` or `+` starts a hash or a number
 * (`<length>+1` is `>` and `+1`, css-syntax-3 §4.3.1).
 */
const syntaxTypeClose = regex(/>(?:[#+](?![-_a-zA-Z0-9.\u0080-\uffff\\]))?/);

/**
 * A run of CSS delims (css-syntax-3 §4.3.1 delim-tokens) that a Less value
 * gives no meaning, glued or padded: `x: a=b`, `x: a ~ b`. It is the css
 * `punctuationValueCharacter` run less the characters Less reads itself: `@`,
 * `$`, `#`, `&`, `!`, `%`, `<`, `>`, the math operators, and `:` and `.` (see
 * `gluedDelim`). A `~` that opens an escape (`~"…"`, `~(…)`) is the escape: the
 * value piece is tried first. In a call argument `=` is a comparison (the
 * value run's stop decides first: `valueRunEndAhead`, `gluedValueBoundary`).
 */
const delimRun = regex(/[=~|^?]+/);

/**
 * `:` and `.` join a value only glued on both sides, inside one authored
 * component (`progid:DXImageTransform.Microsoft.gradient(…)`): after
 * whitespace a `.` leads a mixin call and a `:` ends a property name. A `.`
 * that starts a number (`a.5em`) is that number's (css-syntax-3 §4.3.1).
 */
const gluedDelim = regex(/:|\.(?![0-9])/);

/**
 * What may open a piece glued to the one before it (`gluedValueBoundary`): a
 * Less variable's `@`, a `delimRun`, or a `gluedDelim`. In a call argument `=`
 * is a comparison, so a value run with a stop reads no glued `=`
 * (`gluedValueBoundary`).
 */
const gluedValueStart = regex(/[@=~|^?:.]/);
/**
 * What may open a component value glued after a piece that ends where it cannot
 * continue it (`adjacentComponentBoundary`): an identifier or a `(`.
 */
const adjacentComponentStart = regex(/[(_a-zA-Z\u0080-\uffff\\]/);
/** Either glued opener: one test decides there is a glued piece at all (`gluedContinuation`). */
const gluedStart = regex(/[@=~|^?:.(_a-zA-Z\u0080-\uffff\\]/);
const gluedPunctuationStart = regex(/[:.]/);
/**
 * What opens a trivia gap (`whitespace`): a whitespace character, or the `//` /
 * `/*` of a comment. The gap itself is read once, as the sequence's trivia; this
 * only decides that one is there, so a `/` that opens a division is not a gap.
 */
const triviaStart = regex(/[ \t\n\r\f]|\/[/*]/);
const functionConditionAnd = regex(/[ \t\n\r\f]*and(?![-_a-zA-Z0-9\u0080-\uffff\\])[ \t\n\r\f]*/i);
const functionConditionOr = regex(/[ \t\n\r\f]*or(?![-_a-zA-Z0-9\u0080-\uffff\\])[ \t\n\r\f]*/i);
/*
 * Where a value in a condition-bearing position stops: a comparison operator,
 * `and` or `or`, after the gap before it, comments included, so a comment
 * before the operator (`(@a /* c *\/ = 1)`) does not change the reading.
 */
const functionConditionStop = sequence(optional(whitespace), choice(functionConditionOperator, functionConditionAnd, functionConditionOr));
const functionConditionNot = word(
  'not',
  IDENT_BOUNDARY,
  { caseInsensitive: true }
);
// A non-selector functional pseudo is still one canonical SimpleSelector leaf.
// A pseudo body cannot quietly turn a Less variable read into static bytes.
// Keep only `@` that cannot start `@{...}`, `@@name`, or `@name`; nested
// delimiters, quoted strings, and comments are reduced below rather than
// recovered from source after recognition.
const staticPseudoChunk = regex(/(?:[^()\[\]'"@/]|@(?![@{_a-zA-Z\u0080-\uffff-])|\/(?!\*))+/);
// General-enclosed content is a raw template assembled by Parseman: structural
// delimiters, strings, comments, and `@{…}` each have their own grammar arm.
// This terminal owns only the remaining literal bytes; no completed source span
// is scanned or re-parsed after recognition. A run stops before `//`, which is
// read on its own (`enclosedDoubleSlash`) so that where the content is a
// selector, the trivia read between items sees it first (`enclosedTrivia`).
const enclosedText = regex(/(?:\\[\s\S]|\/(?![*/])|@(?!\{)|[^\\/'"@()[\]{}]+)+/);
const enclosedDoubleSlash = literal('//');
const enclosedDoubleChunk = regex(/(?:\\[\s\S]|@(?!\{)|[^"\\@])+/);
const enclosedSingleChunk = regex(/(?:\\[\s\S]|@(?!\{)|[^'\\@])+/);
const lessGrammarFactory = (g: LessInputRules & SharedSyntax) => {
  const caseOf = makeWhen({ caseInsensitive: true });
  const lessWord = makeWord(IDENT_BOUNDARY);
  const lessCaseWord = makeWord(IDENT_BOUNDARY, { caseInsensitive: true });
  /**
   * A `when` guard next; only ever asserted, never consumed. Every caller reads
   * it where its trivia (whitespace and both comments) has just been skipped,
   * as a `many()` item or a later `sequence()` term, so the guard is the word
   * itself: at the `.`, `>` or `{` of a selector tail one character rules it out.
   */
  const whenGuardAhead = lessCaseWord('when');
  const mixinGuardDefaultCall = regex(/default[ \t\n\r\f]*\([ \t\n\r\f]*\)(?![-_a-zA-Z0-9\u0080-\uffff\\])/);
  // `@@name` is a variable reference whose lookup name is the resolved value
  // of `@name`; retain that two-step lookup as a typed AST edge.  The doubled
  // sigil is glued just like the production `nestedRef`, so trivia cannot turn
  // it into two unrelated tokens.
  const IndirectVariableReference = node(
    'Reference',
    noTrivia(sequence(literal('@@'), lessVariableName)),
    (children, _fields, span) => {
      const name = requireSupportedVariableName(children[1], span.start, span.end);
      return withSourceSpan(
        variableReference(variableReference(name, 'scoped'), 'scoped', `@@${name}`),
        span
      );
    }
  );
  const VariableReference = node(
    'Reference',
    sequence(literal('@'), lessVariableName),
    (children, _fields, span) => withSourceSpan(
      variableReference(requireSupportedVariableName(children[1], span.start, span.end), 'scoped'),
      span
    )
  );
  /*
   * A bare `@name` where only `@{name}` interpolates: a diagnostic. Its `@`
   * is read only when a variable name follows, so on `@{`, `@(` or a lone `@`
   * the rule fails at its start and the alternative after it reads the `@`
   * once; after the `@`, `lessVariableName` has an arm for every character
   * the `@` admitted, so the rule never fails past it.
   */
  const BareVariableInterpolation = node(
    'BareVariableInterpolation',
    noTrivia(sequence(regex(/@(?=[-_a-zA-Z0-9\u0080-\uffff])/), lessVariableName)),
    (children, _fields, span) => {
      const name = requireSupportedVariableName(children[1], span.start, span.end);
      throw new LessBareVariableInterpolationError(span.start, span.end, name);
    }
  );
  const PropertyReference = node(
    'Reference',
    noTrivia(sequence(literal('$'), g.LessIdentifier)),
    (children, _fields, span) => withSourceSpan(propertyReference(requireToken(children[1]).value), span)
  );
  /**
   * `[]`: the final declaration of a namespace/mixin result, lowered to the
   * established negative-one index contract (the Reference evaluator applies a
   * negative index from the end of its declaration map).
   */
  const InterpolationLastAccessor = node(
    'InterpolationLastAccessor',
    noTrivia(literal('[]')),
    (): InterpolationAccessorFact => ({ key: -1, keyKind: 'index', src: '-1' })
  );
  /** `[0]` after its `[`: a positional index (ledger P15). */
  const InterpolationIndexAccessor = node(
    'InterpolationIndexAccessor',
    noTrivia(sequence(routed(), g.InterpolationIndex, literal(']'))),
    (children): InterpolationAccessorFact => {
      const text = requireToken(children[1]).value;
      return { key: Number(text), keyKind: 'index', src: text };
    }
  );
  /**
   * `[$@name]` after its `[`: a property-map key selected by the VALUE of
   * `@name` (`#namespace[$@prop-name]`). The indirection and the property
   * namespace both stay explicit: the resolver evaluates the key, then
   * `keyKind: 'prop'` selects the declaration-member map.
   */
  const InterpolationPropertyVariableAccessor = node(
    'InterpolationPropertyVariableAccessor',
    noTrivia(sequence(routed(), literal('$'), g.VariableReference, literal(']'))),
    (children): InterpolationAccessorFact => {
      const key = requireValueNode(children[2]);
      if (!isVarRef(key)) {
        throw new TypeError('Less property-variable map key must retain its variable reference.');
      }
      return { key, keyKind: 'prop', src: `$@${key.name}` };
    }
  );
  /** `[@@name]`, `[@name]`, `[$name]` or `[name]` after its `[`: a member key. */
  const InterpolationReferenceAccessor = node(
    'InterpolationReferenceAccessor',
    noTrivia(sequence(
      routed(),
      choice(g.IndirectVariableReference, g.VariableReference, g.PropertyReference, g.InterpolationKey),
      literal(']')
    )),
    (children): InterpolationAccessorFact => {
      const key = children[1];
      if (isVarIndirect(key)) {
        const nameRef = key.name;
        if (!isVarRef(nameRef)) {
          throw new TypeError('Less indirect map key must retain its variable reference.');
        }
        return { key, keyKind: 'var', src: `@@${nameRef.name}` };
      }
      if (isVarRef(key)) {
        return { key: key.name, keyKind: 'var', src: `@${key.name}` };
      }
      if (isPropRef(key)) {
        return { key, keyKind: 'prop', src: key.raw };
      }
      const text = requireToken(key).value;
      return { key: keyword(text), keyKind: 'prop', src: text };
    }
  );
  // The keyed arms after a routed `[`: the one definition both the accessor
  // below and the namespace chain's committed route (`ReferenceTailFromDelimiter`) read.
  const keyedAccessor = choice(
    InterpolationIndexAccessor,
    InterpolationPropertyVariableAccessor,
    InterpolationReferenceAccessor
  );
  /**
   * An interpolation's (`@{name[key]}`) or variable chain's (`@map[key]`)
   * accessor. A `[` is read once and the key picks the arm; if none does
   * (`"@{m[ k ]}"`), it fails without committing. `#ns[key]` shares only
   * `keyedAccessor`, via `ReferenceTailFromDelimiter`. Glued: `@map[ k ]` is
   * no accessor.
   */
  const InterpolationAccessor = choice(
    InterpolationLastAccessor,
    dispatch(literal('['), otherwise(keyedAccessor, { commit: false }))
  );
  // Left-factored `@`+name so the ubiquitous plain `@var` is parsed ONCE: the
  // accessor tails are optional, so a bare variable reference no longer parses
  // `@name`, fails a required tail, backtracks, and re-parses `@name` through a
  // separate plain-reference production. With tails this reduces to the tailed
  // Reference node; without, to the plain VariableReference (identical shapes).
  const VariableReferenceChain = node(
    'Reference',
    noTrivia(sequence(literal('@'), lessVariableName, optional(oneOrMore(g.ReferenceTail)))),
    (children, _fields, span) => {
      const name = requireSupportedVariableName(children[1], span.start, span.end);
      const base = variableReference(name, 'scoped');
      return children.length > 2
        ? withSourceSpan(referenceWithTails(base, `@${name}`, children.slice(2)), span)
        : withSourceSpan(base, span);
    }
  );
  const MixinPathTail = node(
    'MixinPathTail',
    sequence(optional(mixinPathCombinator), mixinName),
    (children) => {
      const combToken = children.find(child => isLessTerminalText(child, '>'));
      return mixinPathSegment(combToken === undefined ? ' ' : '>', requireToken(children.at(-1)).value);
    }
  );
  const UnsupportedDashVariableInterpolation = node(
    'UnsupportedVariableName',
    noTrivia(literal('@{-}')),
    (_children, _fields, span) => {
      throw new LessUnsupportedVariableNameError(span.start, span.end, '-');
    }
  );
  const VariableInterpolation = node(
    'VariableInterpolation',
    choice(
      UnsupportedDashVariableInterpolation,
      noTrivia(sequence(literal('@{'), lessVariableName, many(InterpolationAccessor), literal('}')))
    ),
    (children, _fields, span) => interpolationFactFromChildren(children, span)
  );
  const PropertyInterpolation = node(
    'PropertyInterpolation',
    noTrivia(sequence(literal('${'), g.InterpolationHead, many(InterpolationAccessor), literal('}'))),
    (children, _fields, span) => interpolationFactFromChildren(children, span)
  );
  const Interpolation = node(
    'Interpolation',
    choice(g.VariableInterpolation, g.PropertyInterpolation),
    children => requireInterpolationFact(children[0])
  );
  // A complete Less at-rule header can be deferred through one `@{…}` lookup.
  // Keep that as the existing typed Interpolation value rather than treating a header
  // as raw text; dedicated query/supports reducers still own static structure.
  const AtRuleInterpolation = node(
    'AtRuleInterpolation',
    g.VariableInterpolation,
    (children) => {
      const fact = requireInterpolationFact(children[0]);
      return interpolation([{ ref: fact.ref, unquote: true }]);
    }
  );
  const interpolatedValueTail = choice(g.InterpolatedValueTail, g.Interpolation);
  const InterpolatedValue = node(
    'InterpolatedValue',
    noTrivia(sequence(
      g.Interpolation,
      many(g.interpolatedValueTail)
    )),
    children => interpolation(interpolationPartsFrom(children, true))
  );
  /** A double-quoted string's content: text, `@{…}` / `${…}` holes, and a lone `@` / `$`. */
  const doubleQuotedContent = many(choice(g.VariableInterpolation, g.PropertyInterpolation, g.QuotedDoubleText, literal('@'), literal('$')));
  /** A single-quoted string's content, as {@link doubleQuotedContent}. */
  const singleQuotedContent = many(choice(g.VariableInterpolation, g.PropertyInterpolation, g.QuotedSingleText, literal('@'), literal('$')));
  /**
   * A Less string, `"…"` / `'…'`: one `Quoted` whether or not it interpolates
   * (ledger C2 — that it is a string is the parser's fact, not a reading of
   * its delimiters later).
   */
  const Quoted = node(
    'Quoted',
    choice(
      noTrivia(sequence(literal('"'), doubleQuotedContent, literal('"'))),
      noTrivia(sequence(literal('\''), singleQuotedContent, literal('\'')))
    ),
    children => quotedFromChildren(children, false)
  );
  /*
   * Plain (interpolation-free) single/double-quoted body shared by the quoted
   * value, functional-pseudo, and attribute-selector static grammars.
   */
  const staticQuotedBody = choice(
    noTrivia(sequence(literal('"'), many(choice(g.QuotedDoubleText, sequence(not(noTrivia(literal('@{'))), literal('@')), literal('$'))), literal('"'))),
    noTrivia(sequence(literal('\''), many(choice(g.QuotedSingleText, sequence(not(noTrivia(literal('@{'))), literal('@')), literal('$'))), literal('\'')))
  );
  const LiteralQuoted = node(
    'Quoted',
    staticQuotedBody,
    children => quotedFromChildren(children, false)
  );
  /**
   * A Less escaped string, `~"…"` / `~'…'`: the {@link Quoted} body with its
   * escaped fact set — one `Quoted` whether or not it interpolates (ledger V3).
   */
  const EscapedQuoted = node(
    'Quoted',
    choice(
      noTrivia(sequence(literal('~"'), doubleQuotedContent, literal('"'))),
      noTrivia(sequence(literal('~\''), singleQuotedContent, literal('\'')))
    ),
    children => quotedFromChildren(children, true)
  );
  /**
   * What follows a `url(` opener: the address, quoted or not, to its `)`. Its
   * edge whitespace is not the Less `whitespace` production, so a `//` in it is
   * address, not a comment. Every function whose argument is an address reads
   * it (`url(`, and `@document`'s `url-prefix(` and `domain(`).
   */
  const plainUrlArgument = sequence(
    optional(urlBoundaryWhitespace),
    optional(field('body', choice(g.EscapedQuoted, g.Quoted, staticDataUrlText, staticUrlText))),
    optional(urlBoundaryWhitespace),
    literal(')')
  );
  const PlainUrl = node(
    'Url',
    noTrivia(sequence(
      urlFunctionOpen,
      plainUrlArgument
    )),
    (_children, fields, span) => withSourceSpan(url(plainUrlBodyFrom(fields) ?? any('')), span)
  );
  // Bare `@name` and `@{name}` URL bodies are structural Less values, not
  // opaque URL text. The interpolation branch retains its literal suffixes as
  // `Interpolation` parts, so neither form needs a source scan or a value re-parser.
  const UrlInterpolation = node(
    'UrlInterpolation',
    noTrivia(choice(
      sequence(g.VariableReference, oneOrMore(choice(staticUrlText, g.Interpolation))),
      sequence(g.Interpolation, many(choice(staticUrlText, g.Interpolation)))
    )),
    children => interpolation(interpolationPartsFrom(children, true))
  );
  const VariableUrl = node(
    'Url',
    sequence(urlFunctionOpen, choice(g.UrlInterpolation, g.VariableReference), literal(')')),
    (children, _fields, span) => withSourceSpan(url(requireValueNode(children[1])), span)
  );
  const RoutedVariableUrl = node(
    'Url',
    sequence(routed(), choice(g.UrlInterpolation, g.VariableReference), literal(')')),
    (children, _fields, span) => withSourceSpan(url(requireValueNode(children[1])), span)
  );
  const RoutedPlainUrl = node(
    'Url',
    noTrivia(sequence(
      routed(),
      plainUrlArgument
    )),
    (_children, fields, span) => withSourceSpan(url(plainUrlBodyFrom(fields) ?? any('')), span)
  );
  const UrlTarget = choice(g.VariableUrl, g.PlainUrl);
  const ImportOption = node(
    'ImportOption',
    importOption,
    children => any(requireToken(children[0]).value)
  );
  const ImportOptions = node(
    'ImportOptions',
    sequence(
      literal('('),
      oneOrMoreSep(
        field('option', g.ImportOption),
        literal(',')
      ),
      literal(')')
    ),
    (_children, fields) => {
      const options = requireFields(fields, 'option').map((option) => {
        const value = option.value;
        if (!isAny(value)) {
          throw new TypeError('Less grammar produced a non-static import option.');
        }
        return value;
      });
      return list(options, ',');
    }
  );
  /*
   * Inside a `layer(…)`/`supports(…)` group a variable interpolates as
   * `@{name}`, as in any at-rule prelude; a bare `@name` is the prelude
   * diagnostic, whose advice therefore parses here (jess#319). Outside a group
   * the tail is a media-query list or one complete `@{…}`.
   */
  const ImportTailParen = noTrivia(sequence(
    literal('('),
    many(choice(staticTailText, g.Quoted, g.ImportTailGroup, g.VariableInterpolation, g.BareVariableInterpolation)),
    literal(')')
  ));
  const ImportTailGroup = g.ImportTailParen;
  const ImportTailText = noTrivia(oneOrMore(choice(
    staticTailText,
    g.Quoted,
    g.ImportTailGroup
  )));
  const quotedOrUrlTarget = choice(g.EscapedQuoted, g.Quoted, UrlTarget);
  /**
   * Keep the import target as the original typed grammar child. The enclosing
   * import reducer owns target/tail structure; root boundary trivia stays in
   * Parseman's sparse document index and this leaf gains no source slots.
   */
  const ImportTarget = node(
    'ImportTarget',
    quotedOrUrlTarget,
    (children) => {
      const target = children.find(child => isQuoted(child) || isUrl(child) || isInterp(child));
      if (target === undefined) {
        throw new TypeError('Less import target lost its typed value.');
      }
      return target;
    }
  );
  /*
   * A CSS import postlude is `[ layer | layer(…) ]? [ supports(…) ]?
   * <media-query-list>`. A postlude that is only a media-query list goes through
   * the same query grammar as `@media`, so `@import url(x) (min-width: 2*3px)`
   * and `@media (min-width: 2*3px)` are one value (ledger P35: no media-query
   * exception to the division rule). A `layer`/`supports` postlude stays
   * authored text; the list must run to the terminating `;`.
   */
  const ImportTail = node(
    'ImportTail',
    choice(
      sequence(not(importLayerOrSupports), g.QueryPrelude, peek(literal(';'))),
      g.AtRuleInterpolation,
      g.ImportTailText
    ),
    (children) => {
      if (!children.some(isInterpolationFact)) {
        return children.length === 1 ? children[0] : children;
      }
      // Text with `@{…}` in it is one typed interpolation, literal runs and refs.
      return enclosedInterpolationFromChildren(children.map(child => isInterpolationFact(child) ? child : staticText(child)));
    }
  );
  /**
   * There are TWO import nodes and this reducer picks between them. A plain CSS
   * `@import` is an ordinary `AtRuleStatement`; a compile-time import — one with
   * options, or with a loadable target — is a `StyleImport`. `importIsCompileTime`
   * is the ONE definition of that split, shared by every dialect, and all of its
   * inputs are authored syntax, so nothing about the shape defers to eval.
   *
   * The CSS-terminal prelude stays TYPED (`target`, then the tail) rather than
   * being flattened to bytes: the root CSS-import hoist reads the target node
   * back out of it, and a variable-bearing media feature still has to evaluate.
   * The option clause is import machinery with no CSS meaning, so it is simply
   * absent from that statement — exactly as Less 4.x emits it.
   * Root boundary trivia is projected later from Parseman's sparse root index;
   * this reducer stays on its original children/fields/span ABI.
   *
   * A postlude on the COMPILE-TIME branch is handled by KEYWORD and TAIL KIND.
   * The legacy `@import`/`@-import` form carrying a MEDIA QUERY is desugared —
   * as Less 4.x does — into a `@media <query>` wrapper around the spliced
   * `StyleImport`, so the loaded document renders inside the media block. A
   * `supports(...)`/`layer` condition, and every non-`@import` compile-time form
   * (`@-compose`), still reject the postlude here: only a media query has a
   * wrapping desugaring, and `@compose` admits none. The tail stays TYPED on the
   * wrapping `@media`; `StyleImport` remains postlude-free (nodes.ts §StyleImport).
   * See docs/architecture/core/DESIGN-DECISIONS.md (owner-ruled 2026-09-02).
   */
  /**
   * `@compose "m" [ (with|set) { @x: red; … } ]` — the v5 module form (spec R6
   * Part E); `@-compose` is its accepted transition alias. Unlike a legacy
   * `@import`, a compose directive never folds into the importer
   * or carries a media tail; it loads an isolated module and OPTIONALLY configures
   * it with a rule-style `{ … }` block (NOT a `with (map)` paren form). `with`
   * configures this import edge only, `set` persists onward. The block reuses the
   * ordinary `VarDeclaration` rule, so config bindings are plain `@x:` assignments.
   */
  const composeKeyword = keywords(
    ['@-compose', '@compose'],
    { caseInsensitive: true, boundary: IDENT_BOUNDARY }
  );
  /** The typed `with`/`set` configuration block attached to one compose edge. */
  const ComposeStatementConfig = node<StyleImportConfig>(
    'StyleImportConfig',
    sequence(choice(lessWord('with'), lessWord('set')), literal('{'), many(g.VarDeclaration), literal('}')),
    (children) => {
      const kind = requireToken(children[0]).value === 'set' ? 'set' : 'with';
      const bindings = children.filter(
        (child): child is VariableDeclaration =>
          typeof child === 'object' && child !== null && 'type' in child && child.type === 'VariableDeclaration'
      );
      return { kind, bindings };
    }
  );
  /**
   * `@compose "m" as ns` / `as *` — the module namespace clause (spec R6 Part E).
   * `as *` merges the module's members unqualified into the importer; `as ns`
   * binds them under `@ns`; omitting it auto-derives the namespace from the
   * specifier. Mirrors the SCSS `@use … as` qualifier (grammar UseNamespace).
   */
  const ComposeStatementNamespace = node<string>(
    'ComposeStatementNamespace',
    sequence(lessWord('as'), choice(literal('*'), staticIdentifier)),
    children => requireToken(children[1]).value
  );
  /**
   * A quoted or URL stylesheet module plus its optional namespace and typed
   * configuration. The reducer retains the accepted dashed or plain keyword.
   */
  const ComposeStatement = node(
    'ComposeStatement',
    sequence(composeKeyword, g.ImportTarget, optional(g.ComposeStatementNamespace), optional(g.ComposeStatementConfig), optional(literal(';'))),
    (children, _fields, span, _rawChildren, _triviaLog, state) => {
      const target = children.find((child): child is Quoted | Url | Interpolation => isQuoted(child) || isUrl(child) || isInterp(child));
      if (target === undefined) {
        throw new TypeError('Less grammar produced no @compose target.');
      }
      closeAmbientFunctions(state);
      const namespace = children.find((child): child is string => typeof child === 'string') ?? null;
      const config = children.find(
        (child): child is StyleImportConfig =>
          typeof child === 'object' && child !== null && !('type' in child) && 'kind' in child && 'bindings' in child
      ) ?? null;
      return withSourceSpan(styleImport(requireToken(children[0]).value, target, { mode: 'compose', namespace, config }), span);
    }
  );
  // `;` separates block-list items, so the final item in a braced body may omit
  // it — `.a { @o: 3 }` and `.a { o: 3 }` are both Less. The omission is allowed
  // ONLY against the block's own `}`: `@o: 3` at end-of-stylesheet stays a parse
  // error (`lessc` 4.8.1: "@o rule is missing block or ending semi-colon"), and
  // a declaration still may not run into a following declaration or nested rule.
  const declarationEnd = choice(
    literal(';'),
    peek(literal('}'))
  );
  /**
   * `@expose brand, gap;` publishes root variables by name (ledger A20): the `@`
   * starts a read, so the names are bare, read as every variable name is. It
   * parses in every body, as `@compose` does, and evaluation rejects one below
   * the stylesheet root. Like `@use` and `@compose` it puts the document in
   * modern mode (ledger P36). Both spellings read the same: the declaration form
   * (`@expose @brand: red;`) and any other shape after the keyword parse whole
   * and are reported, never written as CSS (P45). `@expose: red;` and
   * `@expose();` stay a variable and its call.
   */
  const ExposeStatement = node(
    'ExposeStatement',
    sequence(
      keywords(['@-expose', '@expose'], { caseInsensitive: true, boundary: IDENT_BOUNDARY }),
      not(choice(literal(':'), literal('('))),
      choice(
        field('declaration', g.VarDeclaration),
        sequence(
          optional(oneOrMoreSep(field('name', lessVariableName), literal(','))),
          optional(field('rest', g.AtRulePrelude)),
          choice(field('block', unknownAtRuleBrace), declarationEnd)
        )
      )
    ),
    (_children, fields, span, _rawChildren, _triviaLog, state) => {
      closeAmbientFunctions(state);
      const declaration = fields?.declaration === undefined ? undefined : requireField(fields, 'declaration').value;
      if (isVarDeclaration(declaration)) {
        reportRecovered(new ExposeDeclarationError(span.start, span.end, declaration.name, LESS_EXPOSE, declaration), state);
        return declaration;
      }
      const names = fields?.name === undefined
        ? []
        : requireFields(fields, 'name').map(name => withSourceSpan(exposedName(requireSupportedVariableName(name.value, name.span.start, name.span.end)), name.span));
      const rest = fields?.rest === undefined ? null : requireField(fields, 'rest').value;
      const exposed = withSourceSpan(variableExpose(names, LESS_EXPOSE), span);
      if (names.length === 0 || rest !== null || fields?.block !== undefined) {
        reportRecovered(new MalformedExposeError(span.start, span.end, LESS_EXPOSE, exposed), state);
      }
      return exposed;
    }
  );
  /** The two Less spellings share one case-insensitive, identifier-bounded terminal. */
  const useKeyword = keywords(['@-use', '@use'], {
    caseInsensitive: true,
    boundary: IDENT_BOUNDARY
  });
  /**
   * Less script/data modules accept only a quoted static target and optional
   * semicolon. Namespace derivation belongs to module binding, so this grammar
   * deliberately admits neither Jess's `as` clause nor an `@from` production.
   */
  const UseStatement = node<ModuleImport>(
    'ModuleImport',
    sequence(useKeyword, g.Quoted, optional(literal(';'))),
    (children, _fields, span, _rawChildren, _triviaLog, state) => {
      const path = children[1];
      if (!isQuoted(path) || path.interp !== null) {
        throw new TypeError('Less @use requires a quoted module path.');
      }
      closeAmbientFunctions(state);
      return withSourceSpan(moduleImport(path, 'use', null), span);
    }
  );
  const ImportStatement = node(
    'ImportStatement',
    sequence(importKeyword, optional(g.ImportOptions), g.ImportTarget, optional(field('tail', g.ImportTail)), literal(';')),
    (children, fields, span) => {
      // Every accepted import fact is a grammar child or a field capture. In
      // particular, the opaque tail is reconstructed from terminal values only
      // after the recursive grammar has closed every delimiter.
      const keyword = requireToken(children[0]);
      const options = children.find((child): child is List => typeof child === 'object' && child !== null && 'type' in child && child.type === 'List') ?? null;
      const target = children.find((child): child is Quoted | Url | Interpolation => isQuoted(child) || isUrl(child) || isInterp(child));
      if (target === undefined) {
        throw new TypeError('Less grammar produced no import target.');
      }
      const tailField = fields?.tail;
      // The variable-bearing query feature and a complete `@{…}` tail are
      // structural values. Mixed text and interpolation stays rejected until
      // the import tail has a typed segment model; do not flatten it back into
      // opaque source bytes.
      const tailValue = tailField === undefined ? undefined : requireField(fields, 'tail').value;
      const tail = tailValue === undefined ? null : isValueNode(tailValue) ? tailValue : any(staticText(tailValue));
      const lowered = keyword.value.toLowerCase();
      // `@-import` never detects a CSS import. Only `(css)` asks for one, and
      // then the rest parses and emits as a plain CSS `@import`; without it a
      // CSS postlude is an error rather than a silent `@media` wrapper.
      const isSourceImport = lowered === '@-import';
      if (isSourceImport && tail !== null && !importOptionWords(options).includes('css')) {
        throw new LessSourceImportSyntaxError(span.start, span.end);
      }
      if (importIsCompileTime(keyword.value, target, options)) {
        if (tail !== null) {
          // Only the legacy `@import` form desugars a media tail into
          // a `@media` wrapper; `@-compose` and any `supports(...)`/`layer` tail
          // still reject. A CSS import postlude is `[ layer | layer(…) ]? [
          // supports(…) ]? <media-query-list>`; only the trailing media-query-
          // list has a `@media` desugaring. A pure media-query-list never spells
          // the `supports`/`layer` keyword, so a text tail carrying either is a
          // supports/layer condition (or a malformed mix) and is rejected. A
          // typed media-query list (`QueryPrelude`) is checked for a
          // `supports()`/`layer()` term written after the query, a misplaced
          // condition; an interpolated tail is checked on its literal parts.
          // `@-import` rejected every tail above, so this is always a bare
          // `@import`; the `!isLegacyImport` guard is defensive against a future
          // keyword (a compile-time `@-compose` admits no media wrap).
          const isLegacyImport = lowered === '@import';
          // ponytail: substring test over the text tail and an interpolated
          // tail's literal parts, NOT a regex — grammars forbid regex literals
          // outside `regex()` — so it also fires inside a word (`player`).
          // Upgrade path: a typed `ImportTail` split (media-query vs
          // supports/layer), the same gap the tail comment above records; then
          // this branches on `.type`. A typed Block tail bypasses it.
          const tailTemplate = isInterp(tail) ? tail : isQuoted(tail) ? tail.interp : null;
          const tailText = isAny(tail)
            ? tail.src.toLowerCase()
            : tailTemplate !== null ? tailTemplate.parts.map(part => 'lit' in part ? part.lit : '').join('').toLowerCase() : '';
          const tailHasSupportsOrLayer = tailText.includes('supports') || tailText.includes('layer') || queryListHasImportCondition(tail);
          if (!isLegacyImport || tailHasSupportsOrLayer) {
            throw new LessImportPostludeError(span.start, span.end);
          }
          return withSourceSpan(
            atRuleBlock('@media', tail, [withSourceSpan(styleImport(keyword.value, target, { options, mode: 'import' }), span)]),
            span
          );
        }
        return withSourceSpan(styleImport(keyword.value, target, { options, mode: 'import' }), span);
      }
      return withImportSourceSpan(
        withImportTailStart(
          atRuleStatement(
            isSourceImport ? '@import' : keyword.value,
            tail === null ? target : spaced([target, tail])
          ),
          tailField === undefined || Array.isArray(tailField) ? NO_SPAN : tailField.span.start
        ),
        span.start,
        span.end
      );
    }
  );
  /**
   * `@plugin`/`@-plugin` is a compile-time directive, not an unknown CSS at-rule.
   * Its target and the *inner* option string are grammar facts so the evaluator
   * never rediscovers either from raw prelude bytes. EnclosedContent
   * recursively closes delimiters and preserves arbitrary option text as
   * interpolation literal/ref segments, matching Less's opaque option string.
   * The node carries the statement's span, so a plugin that fails to load or is
   * refused is reported at its `@plugin`.
   */
  const PluginDirective = node(
    'Plugin',
    sequence(
      keywords(
        ['@-plugin', '@plugin'],
        { caseInsensitive: true, boundary: IDENT_BOUNDARY }
      ),
      optional(sequence(literal('('), field('options', g.EnclosedContent), literal(')'))),
      field('target', quotedOrUrlTarget),
      literal(';')
    ),
    (_children, fields, span): Plugin => {
      const target = requireField(fields, 'target').value;
      if (!isQuoted(target) && !isUrl(target) && !isInterp(target)) {
        throw new TypeError('Less Plugin lost its typed target.');
      }
      const optionValue = fields?.options === undefined ? null : requireField(fields, 'options').value;
      if (optionValue !== null && !isInterp(optionValue)) {
        throw new TypeError('Less Plugin options must remain an interpolation template.');
      }
      return withSourceSpan(plugin(target, optionValue), span);
    }
  );
  const variableName = node(
    'VariableName',
    noTrivia(sequence(literal('@'), lessVariableName)),
    (children, _fields, span) => `@${requireSupportedVariableName(children[1], span.start, span.end)}`
  );
  // Once removed inline JavaScript is unfinished, a later backtick is
  // ambiguous: it may close this expression or open one in the next
  // declaration. Reuse the declaration grammar's names and trivia so escaped
  // and interpolated properties, variables, and comment-separated heads all
  // establish the same recovery boundary as their real productions.
  const inlineJavaScriptFollowingDeclaration = noTrivia(sequence(
    literal(';'),
    optional(whitespace),
    peek(choice(
      literal('}'),
      sequence(
        choice(
          variableName,
          g.PunctuationMapKeyToken,
          sequence(
            choice(g.InterpolatedProperty, g.NumericMapKeyToken, g.DeclarationPropertyToken),
            optional(whitespace),
            optional(sequence(
              choice(literal('+_'), literal('+')),
              optional(whitespace)
            ))
          )
        ),
        optional(whitespace),
        literal(':'),
        optional(whitespace),
        literal('`')
      )
    ))
  ));
  // Scan the removed expression once. The enclosing Less boundary is retained
  // as a recovery checkpoint while Parseman continues toward the real closing
  // tick. Its paired-sentinel parity keeps complete statements and object
  // literals intact without joining an unfinished value to a later
  // declaration's ticks.
  const inlineJavaScriptBody = scanTo(
    literal('`'),
    {
      recoverAt: inlineJavaScriptRecoveryBoundary,
      stopAt: choice(inlineJavaScriptEscapedLineEnd, inlineJavaScriptFollowingDeclaration),
      skip: [
        inlineJavaScriptDoubleQuoted,
        inlineJavaScriptSingleQuoted,
        lineComment,
        blockComment,
        sequence(literal('\\'), regex(/[^\n\r]/)),
        inlineJavaScriptInterpolation,
        inlineJavaScriptParen,
        inlineJavaScriptBracket,
        inlineJavaScriptBrace,
        inlineJavaScriptRegexLiteral
      ]
    }
  );
  // In a generic at-rule header, an unmatched `{` belongs to the surrounding
  // CSS block. Keep that boundary visible to recovery. A leading object literal
  // is still unambiguous and is consumed structurally before the recovery scan,
  // which preserves the common complete ``@legacy `{...}` { ... }`` form.
  const atRuleInlineJavaScriptBody = sequence(
    optional(inlineJavaScriptBrace),
    scanTo(
      literal('`'),
      {
        recoverAt: inlineJavaScriptRecoveryBoundary,
        stopAt: choice(inlineJavaScriptEscapedLineEnd, inlineJavaScriptFollowingDeclaration),
        skip: [
          inlineJavaScriptDoubleQuoted,
          inlineJavaScriptSingleQuoted,
          lineComment,
          blockComment,
          sequence(literal('\\'), regex(/[^\n\r]/)),
          inlineJavaScriptInterpolation,
          inlineJavaScriptParen,
          inlineJavaScriptBracket,
          inlineJavaScriptRegexLiteral
        ]
      }
    )
  );
  /*
   * Two value starts Less rejects, recognized only so the diagnostic sits on
   * the token that starts them and names the cause. Each is the last arm of a
   * value position, so valid input never reaches it.
   *
   * A leading `/` is a separator, and a leading `*` an operator, with nothing
   * on its left (ledger P33: a punctuation-led value is rejected, in a variable
   * and in a property alike); a comment opener is trivia and never
   * matches, nor does a `*` followed by another `*` or a `/`. The rest of the value is read as the permissive custom-property
   * value — the one place a bare path is a value — and the value is kept as
   * written, reported at the token, and the parse carries on (P45).
   */
  const LeadingSeparatorValue = node(
    'LeadingSeparatorValue',
    sequence(regex(/[/*](?![*/])/), g.CustomValue),
    (children, _fields, span, _rawChildren, _triviaLog, state) => {
      const operator = any(requireTerminalText(children[0]));
      reportRecovered(new LessLeadingSeparatorValueError(span.start, span.end, operator.src, operator), state);
      return [operator, requireValueNode(children[1])];
    }
  );
  /**
   * A mixin reference that is the whole value, neither called nor looked up
   * (jess#236): the called and looked-up forms are value arms ahead of this
   * one, so it only names a reference that ends the value. It is the chain
   * `MixinReference` builds, with no steps: in a variable it is the value
   * (owner 2026-10-29, ledger P33). A lone `#` and hex digits there is a
   * mistyped colour (`#fffff`), not a reference, so it keeps the ordinary
   * value failure.
   */
  const MixinReferenceValue = node(
    'MixinReference',
    sequence(
      not(regex(/#[0-9a-fA-F]+[ \t\n\r\f]*[;}!]/)),
      mixinName,
      many(MixinPathTail),
      peek(regex(/[;}!]/))
    ),
    (children, _fields, span) => {
      const base = mixinReferenceBaseFrom(children);
      return withSourceSpan(referenceWithTails(base.call, base.raw, []), span);
    }
  );
  /** In a property the same reference is rejected (ledger P33, 2026-09-23). */
  const UncalledMixinReference = node(
    'UncalledMixinReference',
    MixinReferenceValue,
    (children, _fields, span, _rawChildren, _triviaLog, state) => {
      const name = sourceFromState(state)?.slice(span.start, span.end) ?? (isReference(children[0]) ? children[0].raw : '');
      throw new LessUncalledMixinReferenceError(span.start, span.end, name);
    }
  );
  const rejectedValueStart = choice(LeadingSeparatorValue, UncalledMixinReference);
  /**
   * `!important` after a mixin reference that is a variable's whole value: the
   * owner ruled the construction meaningless (2026-10-29, ledger P33). It
   * parses (P45); the declaration reports it at this span. CSS's `Important`
   * reduces to `true` with no span, so this node wraps it only to give the
   * diagnostic and its language-service twin that span.
   */
  const MixinReferenceImportant = node(
    'MixinReferenceImportant',
    g.Important,
    (_children, _fields, span) => ({ value: '!important', span })
  );
  /**
   * `@name: value;` — the value arms in order. A mixin call is the value only
   * when the declaration ends after it; a lookup or call chain on it
   * (`.m()[x]`, `.m().n`, `.m()()`) is read by the value arms.
   */
  const VarDeclaration = node(
    'VariableDeclaration',
    sequence(
      variableName,
      literal(':'),
      choice(
        sequence(g.MixinCallValue, peek(declarationEnd)),
        sequence(not(literal('{')), g.VariableValue),
        LeadingSeparatorValue,
        sequence(MixinReferenceValue, optional(MixinReferenceImportant))
      ),
      declarationEnd
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => {
      const name = requireTerminalText(children[0]).slice(1);
      const value = children[2];
      const declaration = withSourceSpan(
        variableDeclaration(name, isMixinCall(value) ? value : variableValueSlot(value), { mode: 'declare' }),
        span
      );
      const tail = children[3];
      if (isSpannedToken(tail) && tail.value === '!important') {
        reportRecovered(new LessImportantMixinReferenceError(tail.span.start, tail.span.end, declaration), state);
      }
      return declaration;
    }
  );
  const ValueBlockDeclaration = node(
    'VariableDeclaration',
    sequence(
      variableName,
      literal(':'),
      g.ValueBlock
    ),
    (children, _fields, span) => {
      const name = requireTerminalText(children[0]).slice(1);
      return withSourceSpan(
        variableDeclaration(
          name,
          lessValueSlot(requireValueNode(children[2])),
          { mode: 'declare' }
        ),
        span
      );
    }
  );
  const Keyword = node(
    'Keyword',
    g.ValueIdentifier,
    children => keyword(requireToken(children[0]).value)
  );
  // CSS declaration hacks such as `#000 \\9` are a real one-token value
  // suffix. Keep the escape structural and narrow; this is not a raw-value
  // fallback or a second scanner for declaration text.
  const EscapeValue = node(
    'EscapeValue',
    regex(/(?:\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))+/),
    children => any(requireToken(children[0]).value)
  );
  const PercentEscape = node(
    'PercentEscape',
    g.PercentEscapeToken,
    children => any(requireToken(children[0]).value)
  );
  // Unknown at-rule functions are intentionally permissive.  This legacy Less
  // argument spelling is one opaque grammar fact—not two quoted strings around
  // a value—and remains available to any unknown function name.
  const DoubledQuoteArgument = node(
    'DoubledQuoteArgument',
    sequence(literal('""'), regex(/[^"()]+/), literal('""')),
    children => any(`""${requireToken(children[1]).value}""`)
  );
  // This is the AST reduction of the public Less `ArgCondition` grammar. Its
  // operands are bounded ordinary values; comparison/logical structure is added
  // only after those values have been recognized.
  const FunctionConditionOperand = node(
    'FunctionConditionOperand',
    oneOrMore(sequence(not(functionConditionStop), g.OperandRun)),
    (children, _fields, _span, _rawChildren, _triviaLog, state) => functionConditionOperandFrom(children, state)
  );
  const FunctionConditionParen = node(
    'FunctionConditionParen',
    sequence(literal('('), g.FunctionConditionOr, literal(')')),
    (children, _fields, span, _rawChildren, _triviaLog, state) => functionConditionParenFrom(children, span, state)
  );
  /*
   * The `<operator> <operand>` pairs after a math run's first operand: `MathSum`'s
   * tail, and the rest of a run a condition or guard group heads.
   */
  const mathRunTail = many(sequence(choice(productOperator, sumOperator), g.MathUnary));

  /*
   * A group is read once, as a condition; the token after its `)` decides what
   * it was, as in `MixinGuardTerm`: the rest of a math run makes it an operand
   * (`if(((1 + 1) * 2 = 4), …)`), and a comparison compares the value it holds.
   */
  const functionConditionGroupLed = sequence(g.FunctionConditionParen, noTrivia(mathRunTail));
  const functionConditionCompared = many(sequence(functionConditionOperator, choice(g.FunctionConditionParen, g.FunctionConditionOperand)));
  /*
   * `not`?, an operand, an optional comparison. `not` negates a group, which a
   * comparison may follow (`not (1) > 2`), or a bare operand, which none may:
   * `not 1 > 2` does not say what `not` negates. It is well-formed, so the
   * reducer reports it at the comparison and reads it as `not (1 > 2)` (P45).
   * A further operator (`a=b=c`) makes the operands a CSS run (ledger N18).
   */
  const FunctionConditionTerm = node(
    'FunctionConditionTerm',
    sequence(
      optional(functionConditionNot),
      choice(functionConditionGroupLed, g.FunctionConditionOperand),
      functionConditionCompared
    ),
    (children, _fields, _span, rawChildren, triviaLog, state) => functionConditionTermFrom(children, rawChildren, state, undefined, triviaLog)
  );
  const FunctionConditionAnd = node(
    'FunctionConditionAnd',
    sequence(g.FunctionConditionTerm, many(sequence(functionConditionAnd, g.FunctionConditionTerm))),
    (children, _fields, _span, rawChildren, _triviaLog, state) => foldFunctionCondition('and', children, rawChildren, state)
  );
  const FunctionConditionOr = node(
    'FunctionConditionOr',
    sequence(g.FunctionConditionAnd, many(sequence(functionConditionOr, g.FunctionConditionAnd))),
    (children, _fields, _span, rawChildren, _triviaLog, state) => foldFunctionCondition('or', children, rawChildren, state)
  );
  const FunctionCondition = node(
    'FunctionCondition',
    g.FunctionConditionOr,
    (children) => {
      const fact = children.find(isFunctionConditionFact);
      if (fact === undefined) {
        throw new TypeError('Less function condition lost its fact.');
      }
      return fact.css ?? fact.run ?? condition(fact.guard, fact.src);
    }
  );
  /**
   * A math expression may claim a function argument only at an actual argument
   * boundary. The enclosing call's ambient `functionTrivia` reaches this
   * sequence boundary first; this one-code-unit-or-end rejection then proves
   * that the next non-trivia byte is comma, semicolon, colon, or close — a `:`
   * ends a branch condition (ledger P38), so a condition is read once here
   * rather than read, rejected, and read again by a later arm. The enclosing
   * call still consumes the real delimiter, while Parseman's negative assertion
   * lowers to a capture-free recognizer instead of creating and rolling back
   * speculative delimiter CST leaves.
   */
  const functionArgumentBoundaryAhead = not(regex(/[^,;:)]|$/));
  const FunctionScalarArgument = sequence(g.MathValue, functionArgumentBoundaryAhead);
  // `not` is an explicit Less condition opener even without a comparison, in
  // BOTH its grouped `not(<cond>)` and its bare `not <operand>` forms — the
  // fixture asserts they behave identically. Without this the bare form is eaten
  // as a two-keyword value by the argument's `ValueSequence` before `FunctionCondition`
  // is tried, so `boolean(not false)` truthiness-tests the value instead of
  // negating. Keep this bounded opener test local: it only distinguishes the
  // condition form from an ordinary function value, and does not inspect an
  // opaque argument body. A bare `not` with no following operand (`not`, `not)`,
  // `not,`) is left to reduce as an ordinary keyword value.
  const functionConditionNotAhead = peek(choice(
    parser({ trivia: functionTrivia }, sequence(functionConditionNot, literal('('))),
    noTrivia(sequence(functionConditionNot, whitespaceRun, regex(/[^,;)]/)))
  ));
  // `@name: value` is a KEYWORD argument — the SAME construct `.m(@name: 1)`
  // already spells on the mixin lane (§12.0: one `.less` source, one node), so
  // it reduces to the same `CallArg` and the callee's own parameter names bind
  // it. The key regex carries the operator LOOKAHEAD, so a positional `@c`
  // fails the key match outright instead of parsing a variable and backtracking
  // out of it. `@name:` must open no other operator, keeping `::` out.
  const keywordArgumentKey = regex(/@[-_a-zA-Z\u0080-\uffff][-\w\u0080-\uffff]*(?=[ \t\n\r\f]*:(?!:))/);
  const keywordArgumentOperator = regex(/[ \t\n\r\f]*:[ \t\n\r\f]*/);
  /**
   * A function argument's value run (`ValueRun`), stopping where a Less
   * condition would go on, and failing when one follows so the argument is
   * read as a FunctionCondition. Function bodies use their own argument
   * delimiters, but comments *inside* an argument are still lexical trivia;
   * the enclosing argument list owns comma, semicolon, close, and their trivia.
   */
  const conditionArgumentValue = withCtx(
    (state: LessParseState | undefined) => ({ ...state, valueStop: 'condition' as const }),
    noTrivia(sequence(g.ValueRun, not(functionConditionStop)))
  );
  const FunctionKeywordArgument = node(
    'FunctionKeywordArgument',
    noTrivia(sequence(field('key', keywordArgumentKey), keywordArgumentOperator, conditionArgumentValue)),
    (children, fields) => {
      const value = children.find(isLessValueSlotValue);
      if (value === undefined) {
        throw new TypeError('Less function keyword argument lost its value.');
      }
      return callArg(value, staticText(requireField(fields, 'key').value).slice(1), false, '@');
    }
  );
  const FunctionArgument = node(
    'FunctionArgument',
    choice(
      sequence(functionConditionNotAhead, g.FunctionCondition),
      g.FunctionKeywordArgument,
      g.FunctionScalarArgument,
      conditionArgumentValue,
      g.FunctionCondition,
      g.MixinCallArgument
    ),
    (children) => {
      const named = children.find(isLessCallArg);
      if (named !== undefined) {
        return named;
      }
      const value = children.find(isLessValueSlotValue);
      if (value === undefined) {
        throw new TypeError('Less function argument lost its value.');
      }
      return value;
    }
  );
  // Generic Less function calls carry one flat positional argument vector.
  // Unlike mixin arguments, commas and semicolons do not create nested groups
  // here: either delimiter separates the next typed argument, and evaluation
  // canonicalizes both to the ordinary function-call comma spelling.
  // A final delimiter has no following argument, so it intentionally has no
  // ValueLayout boundary to retain.
  // The `separator` capture records the authored delimiter gap for byte-faithful
  // replay; it is layout, never a substitute for trivia. The following argument
  // therefore stays under ambient trivia (`functionTrivia` here), so a `//` line
  // comment after a delimiter is skipped exactly as it is before the first
  // argument. Block comments on argument boundaries stay in that trivia stream
  // and are replayed through ValueLayout; only comments inside a value sequence
  // still reach the argument's ValueSequence.
  const functionArgumentSeparator = field('separator', regex(/[;,][ \t\n\r\f]*/));
  const trailingFunctionArgumentSeparator = field('trailingSeparator', noTrivia(regex(/[;,][ \t\n\r\f]*/)));
  // A Less function argument: a quoted argument, a detached ruleset (a `{`
  // is always a declaration list here — ledger P37, "LATER" for `{}`-wrapped
  // values), or a Less value/condition/keyword argument. It is also CSS's
  // `functionArgument` slot, so the values of a branch list (`if(c: …)`) are
  // read by this same Less reader.
  const functionArgument = choice(
    g.DoubledQuoteArgument,
    g.ValueBlock,
    g.FunctionArgument
  );
  /** A mixin call as a whole call argument (`foo(.m())`), kept as a reference to it (P37); last, after `#fff` / `.5px`. */
  // TODO(jess#707): carry the called `MixinCall` itself once `FunctionCall.args` admits it; this zero-step reference reads as uncalled.
  const MixinCallArgument = node(
    'MixinReference',
    g.MixinCallValue,
    (children, _fields, span, _rawChildren, _triviaLog, state) => {
      const call = children.find(isMixinCall);
      if (call === undefined) {
        throw new TypeError('Less mixin-call argument lost its call.');
      }
      return withSourceSpan(referenceWithTails(call, authoredSource(span, state, 'A mixin-call argument'), []), span);
    }
  );
  // CSS's `functionArgumentGap` slot. The gap runs with trivia cleared, so it reads
  // whitespace and block comments as the padding it keeps, and a `//` line comment,
  // which CSS has no such thing as, stays trivia and leaves no bytes.
  const functionArgumentGap = parser(
    { trivia: lineCommentTrivia },
    many(choice(whitespaceRun, blockComment))
  );
  // BRANCH arguments (ledger P38): a call whose first argument is followed by a
  // top-level `:` takes CSS's branch-list shape, `condition: value; …` —
  // css-values-5 §8.3 `if()` is its first user — in legacy and modern mode
  // alike, with the `;`s preserved. The arguments are LEFT-FACTORED on the
  // first one, read once as a Less argument, and the token after it decides:
  // `:` continues as CSS's `BranchRest`, inherited; anything else continues
  // Less's flat vector, where `;` separates arguments like `,` (`foo(a; b)`)
  // and a legacy `if(cond, a, b)` is still lowered. A keyword argument
  // (`darken(@color: red)`) is read whole, colon and value, as the first
  // argument; one followed by a further `:` (`foo(@k: v: x)`) is not a
  // condition, and the call's reducer rejects it. CSS's later branch
  // conditions read through `branchLead`, which is this same Less argument.
  const plainArgumentsAfterFirst = sequence(
    many(sequence(functionArgumentSeparator, functionArgument)),
    optional(trailingFunctionArgumentSeparator)
  );
  const FunctionArguments = optional(sequence(
    functionArgument,
    choice(
      g.BranchRest,
      plainArgumentsAfterFirst
    )
  ));
  /**
   * A function opener, `name(` with the `(` glued (`foo (` is a keyword and a
   * paren). `url(` and `calc(` are not one: each has its own grammar, so a
   * statement or call never opens on them.
   */
  const genericFunctionOpen = token(noTrivia(sequence(
    not(keywords(['url(', 'calc('], { caseInsensitive: true })),
    g.InterpolatedValueStart,
    literal('(')
  )));
  /*
   * A routed call's arguments and `)`: the one argument reader of a Less call,
   * in a value (`GenericFunction`) and as a statement (`StatementCall`). The
   * lanes differ only in their reducer's lowering.
   */
  const routedCallTail = parser({ trivia: functionTrivia }, sequence(routed(), g.FunctionArguments, literal(')')));
  const GenericFunction = node(
    'Call',
    routedCallTail,
    valueCallFromChildren
  );
  const Call = node(
    'Call',
    parser({ trivia: functionTrivia }, sequence(genericFunctionOpen, g.FunctionArguments, literal(')'))),
    valueCallFromChildren
  );
  // Deprecated Less percent-format syntax is a normal existing function fact.
  // The glued `%(` opener keeps it distinct from the `%` arithmetic operator.
  // A comma may close its argument list (`%("x",)`): it is still the call.
  const FormatFunction = node(
    'Call',
    sequence(
      noTrivia(literal('%(')),
      optional(sequence(not(literal('{')), g.ValueSequence)),
      many(noTrivia(sequence(regex(/,[ \t\n\r\f]*/), not(literal('{')), g.ValueSequence))),
      optional(noTrivia(regex(/,[ \t\n\r\f]*/))),
      literal(')')
    ),
    (children, _fields, _span, _rawChildren, _triviaLog, state) =>
      withFunctionScope(funcCall('%', children.slice(1, -1).filter(isLessValueSlotValue)), functionScopeOf(state))
  );
  // A bare call is a Less statement only with its terminator: its `;`, or,
  // last in its body, the body's `}` or the end of input. Keep this distinct
  // from Call, which is also a value piece and must not consume a
  // declaration/list boundary.
  const stylesheetEnd = not(regex(/[\s\S]/));
  const terminalFunctionBoundary = noTrivia(peek(sequence(
    optional(g.whitespace),
    choice(literal('}'), stylesheetEnd)
  )));
  /**
   * A call in statement position, read by the value call's argument reader
   * with the statement lane's reducer: a legacy `if(<cond>, { … }, { … })`
   * lowers to the statement it chooses, and every other call stays a call
   * (P37 decides at evaluation what it leaves).
   */
  const StatementCall = node(
    'Call',
    routedCallTail,
    statementCallFromChildren
  );
  /** A statement call, ended by `;` or, last in its body, by `}` or the end of input (P37). */
  const FunctionCallStatement = node(
    'Call',
    sequence(StatementCall, choice(literal(';'), terminalFunctionBoundary)),
    (children) => {
      const statement = children.find(isStatement);
      if (statement === undefined) {
        throw new TypeError('Less function statement lost its call fact.');
      }
      return statement;
    }
  );
  /**
   * A statement-position call (`each(…)`, `if(…)`, `foo(…);`). The dispatch
   * opens only on a function opener, so a property or a type selector fails it
   * at the character after its name, before any case is looked up, and
   * `url(` / `calc(` fail it in the opener and fall through to the other
   * statements (a committed dispatch failure would not).
   */
  const FunctionStatement = transform(
    dispatch(
      genericFunctionOpen,
      caseOf('each(', g.EachFunctionStatement),
      otherwise(FunctionCallStatement)
    ),
    ([, statement]) => statement
  );
  /*
   * `calc(` owns its boundary gaps: the math ladder runs under `noTrivia`, so an
   * interior that admits authored padding has to spell it (`calc( 1px + 2px )`,
   * `calc( (1px + 2px) )`).
   *
   * Its interior is the css base's math-function ladder (`CalcSum` /
   * `CalcProduct` / `CalcParen`), so every operation authored inside it is marked
   * `inMathFunction` exactly as css and `.jess` mark it, and is kept as written
   * with variables substituted — owner 2026-09-24 (DESIGN-DECISIONS P35): a math
   * function's result is clamped to what the property allows (css-values-4
   * §10.12), so `calc(1px - 5px)` folded to `-4px` would be a different value.
   * Less overrides only the ladder's operand slot (`calcValueAtom`, below).
   */
  const CalcFunction = node(
    'CalcCall',
    noTrivia(sequence(routed(), optional(whitespace), g.CalcSum, optional(whitespace), literal(')'))),
    children => funcCall(functionNameFromOpener(children[0]), [requireValueNode(children.find(isValueNode))])
  );
  const Identifier = node(
    'Identifier',
    noTrivia(sequence(routed(), many(g.interpolatedValueTail))),
    (children) => {
      if (children.some(isInterpolationFact)) {
        return interpolation(interpolationPartsFrom(children, true));
      }
      return keyword(children.map(child => requireToken(child).value).join(''));
    }
  );
  // The value-position opener also admits a dashed ident (css-syntax-3 §4.3.9),
  // read as one token like any other: glued to `(` it is a css-mixins-1
  // `<dashed-function>` and takes the generic call tail, and bare it is the
  // custom-property value. `FunctionStatement` keeps the plain
  // `genericFunctionOpen`: widening it would scan every `--x: …` custom-property
  // declaration through its dispatch and turn `--f(…);` into a statement call.
  //
  // That opener is css's `identOrFunction` rule key.
  //
  // BLOCKED restatement (checklist item 1, outcome 4): `RoutedCustomPropertyValue`
  // is css's rule of that name, which routes through `routed()` — the case
  // parseman does not see through a composed rule (jess#298, as for the if-test
  // shells below). It goes when jess#298 lands.
  const RoutedCustomPropertyValue = node(
    'CustomPropertyValue',
    routed(),
    children => keyword(requireToken(children[0]).value)
  );
  const IdentifierOrFunction = dispatch(
    g.identOrFunction,
    caseOf('url(', choice(RoutedVariableUrl, RoutedPlainUrl)),
    caseOf('calc(', g.CalcFunction),
    caseOf('var(', g.VarFunction),
    caseOf('media(', g.MediaTest),
    caseOf('supports(', g.SupportsTest),
    caseOf('style(', g.StyleTest),
    caseOf('selector(', g.SelectorCapture),
    /*
     * A trailing escaped paren is a value ident, not a function opener: `\(` and
     * `a\(` are escaped code points (css-syntax-3 4.3.7). This more-specific
     * suffix arm wins over the generic `(` arm below, which cannot tell an
     * escaped paren from a real one. (`\\(` — an escaped backslash then a real
     * paren, i.e. a function named `\` — is not valid CSS, so the suffix test's
     * parity blind spot has no reachable input.)
     */
    when(endsWith('\\('), Identifier),
    when(endsWith('('), g.GenericFunction),
    when(startsWith('--'), RoutedCustomPropertyValue),
    otherwise(Identifier)
  );
  // Less 5 removed inline backtick JavaScript. Recognize the complete legacy
  // value shape so public diagnostics can point at the removed construct instead
  // of reporting a generic value-position expected-token failure.
  const BacktickJavaScript = node(
    'BacktickJavaScript',
    noTrivia(sequence(
      literal('`'),
      choice(
        {
          gate: state => contextOf(state) === 'at-rule-javascript',
          combinator: atRuleInlineJavaScriptBody
        },
        inlineJavaScriptBody
      ),
      optional(literal('\\')),
      optional(literal('`'))
    )),
    (_children, _fields, span) => {
      throw new LessInlineJavaScriptError(span.start, span.end);
    }
  );
  /*
   * `~(...)` passes the complete inner list as one value (rather than a math
   * grouping). It builds the curly list, the one node every dialect's "a list
   * passed as one value" parses to (owner 2026-10-09 and 2026-10-23: "none of
   * the languages should be parsing to that, it should be the {} list"; ledger
   * P51, P46): a `curly` `Block` written without its delimiters, which `.jess`
   * spells `{ … }`. Read typed it is the inner list, indexable by `each()` and
   * list functions. Inside the group the gaps are the document's trivia, as in
   * a value list anywhere else: `~( a, b )` and `~(a /* c *\/, b)`.
   */
  const EscapedParen = node(
    'Block',
    noTrivia(sequence(
      literal('~('),
      optional(whitespace),
      parser({ trivia: whitespace }, sequence(g.ValueList, literal(')')))
    )),
    (children, _fields, span) => withSourceSpan(
      block(requireValueSlot(children.find(isLessValueSlotValue)), 'curly', true),
      span
    )
  );
  /** The `,` between the items of a value comma list, and the gap after it. */
  const commaSeparator = field('separator', regex(/,[ \t\n\r\f]*/));
  /*
   * A bare `(...)` is a math grouping in Less. Function/mixin argument lists
   * have their own productions above; do not widen this value position into a
   * permissive raw list. The group is read once, and the token after its first
   * operand decides what it is, as in `FunctionConditionTerm`: `)` closes a
   * math group, and a comparison, `and` or `or` continues it as a group around
   * the condition `if()` and `boolean()` read, as does a leading `not`
   * (`@x: (1px > 2px)`, `@x: ((1px > 2px) and (1 = 1))`, `@x: (not (1px > 2px))`
   * hold that group; written out, it keeps its parens and its variables
   * substitute). A term is the `FunctionConditionTerm` shape over a math
   * operand: `not`?, an operand, an optional comparison — which, after `not`,
   * says what `not` negates only after a group (`(not (1px) > 2px)`;
   * `(not 1px > 2px)` is reported at its `>`). An operand is the operand run a
   * function argument reads (`(1px 2px)`, `(a ~ b)`), and an operator is the
   * whole delim run at that point, so `(a==b)` is one operator Less does not
   * spell and the group the CSS run it is (ledger N18, open), whose `==` is
   * the invalid-value-punctuation error (P48).
   *
   * Each term owns the gap after its operands, read once, so the operator and
   * the `and` / `or` after it are matched where they start. `and` and `or` are
   * their own facts, so the reduction folds them without reading their bytes;
   * a group with neither, nor a comparison or `not`, is the ordinary math group
   * and its tree is unchanged. A comma after the first term makes it a group
   * around a comma list instead (`parenListRest`).
   */
  const parenConditionCompared = many(sequence(functionConditionOperator, optional(whitespace), g.OperandRun, optional(whitespace)));
  const parenConditionTerm = sequence(
    optional(sequence(functionConditionNotAhead, functionConditionNot, optional(whitespace))),
    g.OperandRun,
    optional(whitespace),
    parenConditionCompared
  );
  const parenConditionAnd = node(
    'ParenConditionAnd',
    lessCaseWord('and'),
    (children, _fields, span) => parenLogicalFrom('and', children, span)
  );
  const parenConditionOr = node(
    'ParenConditionOr',
    lessCaseWord('or'),
    (children, _fields, span) => parenLogicalFrom('or', children, span)
  );
  /** One item of a paren group: its terms, joined by `and` / `or`. */
  const parenTerms = sequence(
    parenConditionTerm,
    many(sequence(choice(parenConditionAnd, parenConditionOr), optional(whitespace), parenConditionTerm))
  );
  /**
   * The items after a paren group's first, each behind `commaSeparator`:
   * `(1, 2)`, `(a b, c d)`, `foo((c, d), e)` — the css paren group around a
   * comma list, well-formed in every dialect (ledger P45). Every item is read as
   * the first is, so the same bytes build the same item in any position; the
   * gap after a comma is ambient trivia, so its comments reach the trivia log
   * the list's layout reads, as they do in `ValueList`. The first item is read
   * once; a `,` after it decides. An item may be empty, as a simple block's
   * content may (css-syntax-3 §5.4.8): a comma closing the list, `(1,)`, ends
   * it with an empty slot.
   */
  const parenListRest = parser({ trivia: whitespace }, many(sequence(commaSeparator, optional(noTrivia(parenTerms)))));
  const Paren = node(
    'Block',
    // Math itself is deliberately no-trivia so space-list and glued-sign rules
    // stay exact. Parentheses own their boundary gaps, including Less `//`
    // comments before the first or after the final operand.
    noTrivia(sequence(
      literal('('),
      optional(whitespace),
      optional(sequence(parenTerms, parenListRest)),
      optional(whitespace),
      literal(')')
    )),
    (children, fields, span, rawChildren, triviaLog, state) => withSourceSpan(
      block(fields?.separator === undefined
        ? lessParenFrom(children, rawChildren, state, false)
        : lessParenListFrom(children, rawChildren, fields, triviaLog, state)),
      span
    )
  );
  // A parenthesized `feature: value` is an ordinary typed Less value as well
  // as a media/container query fact: `@tablet: (min-width: @size)`.  Keep the
  // one canonical Block(paren, Operation(':')) reduction outside QueryValue so the
  // value and query grammars share it without a recursive query-value cycle.
  const QueryColonFeature = node(
    'QueryColonFeature',
    sequence(literal('('), g.QueryFeatureName, regex(/:[ \t\n\r\f]*/), g.MathValue, literal(')')),
    (children, _fields, span, _rawChildren, _triviaLog, state) => withSourceSpan(
      block(operation(':', queryFeatureNameValue(children[1]), requireValueNode(children[3]), false,
        lessMathOutsideParens(state, ':'))),
      span
    )
  );
  /*
   * Same node as the CSS base, overridden only to swap the shared unit terminal
   * for `lessDimensionUnit`: in Less a `-` glued to a unit and followed by a
   * comment is a sum operator, not unit bytes, so `1px-/**\/2px` folds to `-1px`
   * (G32/G34). Number recognition, the `%` unit, and the reduction are the CSS
   * base's, unchanged — this is the smallest child Less value-math actually
   * changes.
   */
  const Dimension = node(
    'Dimension',
    noTrivia(sequence(
      g.NumberToken,
      optional(lessDimensionUnit)
    )),
    (children) => {
      const numberText = requireToken(children[0]).value;
      const unit = children.length > 1 ? requireToken(children[1]).value : '';
      return dimension(
        Number(numberText),
        unit,
        `${numberText}${unit}`
      );
    }
  );
  /*
   * Overrides the css base's math-function operand slot with the Less value
   * atoms (variables, escapes, Less calls), keeping the css `CalcParen` as the
   * group: a paren inside a math function is part of the math-function ladder,
   * so its operations are `inMathFunction` too.
   */
  /*
   * Override the css math-function ladder's two operator rungs, and only their
   * operators: Less's `productOperator` / `sumOperator` admit its comment
   * padding (G25) and its glued-sum spelling (`calc(1rem+1vw)`, emitted spaced),
   * where the css terminals require real whitespace. The reduction is the css
   * base's `foldOperation`, so every operation is `inMathFunction`.
   */
  const CalcProduct = node(
    'CalcProduct',
    noTrivia(sequence(g.CalcValue, many(sequence(productOperator, g.CalcValue)))),
    children => foldOperation(children)
  );
  const CalcSum = node(
    'CalcSum',
    noTrivia(sequence(g.CalcProduct, many(sequence(sumOperator, g.CalcProduct)))),
    children => foldOperation(children)
  );
  const calcValueWithoutBacktick = choice(
    g.MixinReference,
    g.InterpolatedValue,
    g.EscapedQuoted,
    g.Quoted,
    g.IndirectVariableReference,
    g.VariableReferenceChain,
    g.PropertyReference,
    g.Dimension,
    g.FormatFunction,
    IdentifierOrFunction,
    g.CalcParen,
    g.EscapeValue,
    PercentEscape
  );
  // Less 4 admitted inline JavaScript as a glued fragment inside calc values,
  // for example `calc(foo`x`bar)`. Keep the whole legacy shape reachable so
  // both strict parsing and tolerant diagnostics encounter the typed removed
  // construct instead of failing later on calc's closing delimiter.
  const calcBacktickTail = noTrivia(sequence(
    BacktickJavaScript,
    many(choice(BacktickJavaScript, calcValueWithoutBacktick))
  ));
  const calcValueAtom = choice(
    calcBacktickTail,
    noTrivia(sequence(calcValueWithoutBacktick, optional(calcBacktickTail)))
  );
  const Value = choice(
    g.MixinReference,
    g.InterpolatedValue,
    g.EscapedQuoted,
    g.Quoted,
    BacktickJavaScript,
    g.IndirectVariableReference,
    g.VariableReferenceChain,
    g.PropertyReference,
    g.Dimension,
    g.FormatFunction,
    IdentifierOrFunction,
    g.EscapedParen,
    g.QueryColonFeature,
    g.Paren,
    g.SquareValue,
    g.EscapeValue,
    PercentEscape
  );
  // Signed numerics are already one Dimension leaf (`-2px`).  Less unary minus
  // is glued to a variable or grouping (`-@x`, `-(...)`); `- @x` is instead a
  // preserved space-list. The grammar keeps that source-order/spacing
  // distinction rather than normalizing both spellings to negation. A sign is
  // not an operator the `math` mode governs, so the negation computes in every
  // mode: `-@x` with `@x: 1` is `-1` under `math: parens` too, never `-1 * 1`.
  const MathUnary = node(
    'MathUnary',
    sequence(
      optional(noTrivia(regex(/-(?=[(@])/))),
      g.Value
    ),
    children => children.length === 1
      ? requireValueNode(children[0])
      : operation(
          '*',
          dimension(-1, '', '-1'),
          requireValueNode(children[1]),
          false,
          true
        ),
    { collapse: true }
  );
  // Every Less math operator is parsed HERE, the division slash included —
  // there is no second production that reads a slash (ledger P34). The run is
  // flat because its precedence is not fixed: a slash is a product operator in
  // a math group or `calc(…)`, and in a plain value it is either that or the
  // loosest math operator, a separator between two sides, depending on the
  // math policy (P1/P35). So the
  // run's consumer folds it once, by the rule for its own position
  // (`lessMathInGroup` / `lessMathInValue`), instead of the grammar folding it
  // one way and a later step re-reading the result.
  const MathSum = noTrivia(node(
    'MathSum',
    sequence(g.MathUnary, mathRunTail),
    lessMathRun,
    { collapse: true }
  ));
  // A math run in a plain value position: the math policy picks what shape its
  // slashes take (`lessMathInValue`).
  const MathValue = node(
    'MathValue',
    g.MathSum,
    (children, _fields, _span, _rawChildren, _triviaLog, state) => lessMathInValue(requireMathOperand(children[0]), state)
  );
  /**
   * A delim Less gives no meaning, as the component css builds for it: the
   * `Any` its `PunctuationValue` reduces to (ledger N18). Private: a dialect
   * override of `PunctuationValue` itself would narrow every css rule that
   * reaches the css value atom.
   */
  const punctuationDelim = node(
    'PunctuationValue',
    delimRun,
    children => any(requireTerminalText(children[0]))
  );
  const gluedPunctuationDelim = node(
    'PunctuationValue',
    gluedDelim,
    children => any(requireTerminalText(children[0]))
  );

  /** A delim piece and the piece glued after it: `x: a = b`, `x: a=b`. */
  const delimValue = sequence(punctuationDelim, optional(g.valuePiece));
  /** The `<` of a `<syntax>` type name, as the delim css reads it. */
  const syntaxTypeOpenDelim = node(
    'PunctuationValue',
    syntaxTypeOpen,
    children => any(requireTerminalText(children[0]))
  );
  /** Its `>`, and the multiplier on it, as the delim css reads it. */
  const syntaxTypeCloseDelim = node(
    'PunctuationValue',
    syntaxTypeClose,
    children => any(requireTerminalText(children[0]))
  );
  /**
   * A `<syntax>` type name, `<number>` or `<length>+`, as the argument of
   * `attr()`'s `type()` spells it (css-values-5 §3.3): the three component
   * values css reads it as, a `<` delim, the name and a `>` delim, written as
   * authored (ledger N18). Neither bracket is a comparison here. In a
   * declaration value its delims are the invalid-value-punctuation error, as in
   * css (P48); `attr()`'s `type()` is not a value, so there they are not.
   */
  const syntaxTypeName = noTrivia(sequence(syntaxTypeOpenDelim, g.Keyword, syntaxTypeCloseDelim));

  /**
   * A piece no math value starts: a lone `-` or `%`, a `<syntax>` type name, a
   * delim. `ValueRun` reads it by reference, which restores the trivia its
   * `noTrivia` cleared, so the gap after a delim (`~/*c*\/"all"`) stays in the
   * run's frame, where a comment is kept. Written inline there, that gap would
   * fall inside the next piece and the comment would be lost.
   */
  const terminalValuePiece = choice(literal('-'), literal('%'), syntaxTypeName, delimValue);

  /*
   * Value pieces are separated by grammar-owned whitespace. Keeping that token
   * here is what lets a canonical Sequence retain multiline CSS layout without
   * scanning/re-splitting a completed declaration value later.
   *
   * No bare `literal('/')` arm: a slash is only ever reachable BETWEEN two
   * operands, through the division operator in `MathSum`. So `p: / 1` fails for
   * the same structural reason a leading `,` does (DESIGN-DECISIONS P33/P34).
   * A `<` reaches a piece only as a `<syntax>` type name (`syntaxTypeName`);
   * anywhere else it is a comparison.
   */
  const valuePiece = choice(g.UnicodeRange, g.MathValue, g.terminalValuePiece);
  const nestedAtRuleValueStart = regex(/@[^;{}()'"]*\{/);
  /**
   * A `*` or `+` with no operand after it (`x: a *`): the delim it is in a CSS
   * value (css-syntax-3 §4.3.1). Reached only from a piece after whitespace,
   * where the math run before it has declined it, so `a * b` stays a product.
   * Not `punctuationDelim`: that one is a value piece, so it may lead a value,
   * and a value a `*` leads is the punctuation-led value P33 rejects
   * (`LeadingSeparatorValue`). Not `productOperator` / `sumOperator`: those own
   * the gap after them, which here separates the next piece. No `/`: a slash is
   * a separator, never a value atom (P33), so `x: a /` still stops. Writing it
   * as authored is an agent judgment (DESIGN-DECISIONS-NOTES § P45).
   */
  const danglingOperator = node(
    'PunctuationValue',
    regex(/[*+]/),
    children => any(requireTerminalText(children[0]))
  );
  /**
   * What ends a value run at the gap before its next piece: a nested at-rule
   * header, or the run's stop (`LessParseState.valueStop`) — a comparison
   * operator, and in a function argument `and` or `or` too. The arms dispatch
   * on the next character, so a run with no stop pays a gate only where an
   * operator, `and` or `or` could start.
   */
  const valueRunEndAhead = choice(
    nestedAtRuleValueStart,
    {
      gate: state => valueStopOf(state) !== undefined,
      combinator: sequence(not(syntaxTypeOpen), functionConditionOperator)
    },
    {
      gate: state => valueStopOf(state) === 'condition',
      combinator: choice(functionConditionAnd, functionConditionOr)
    }
  );
  /**
   * The next piece of a value run after a trivia gap (`1px solid`). The gap is
   * read once, as this sequence's trivia after `triviaStart` has decided there
   * is one; peeking the whole gap first would read it twice.
   */
  const valueTriviaBoundary = parser(
    { trivia: whitespace },
    sequence(
      peek(triviaStart),
      not(valueRunEndAhead),
      choice(g.valuePiece, danglingOperator)
    )
  );
  /*
   * A piece glued to the one before it: a Less variable (`1px@v`), a delim
   * (`a=b`, `a~b`), or a `:` or `.` glued on both sides
   * (`progid:DX.Microsoft.f()`), the adjacent component values of a CSS run
   * (ledger N18). One peek decides there is a glued piece at all, so a value's
   * end pays one failed test. The other openers are only PEEKED, then read as a
   * value piece, so a glued escape (`a~"b"`, `a~(b)`) still reaches the escape
   * in `MathValue` before the delim arm; a `:` or `.` is the delim itself, never
   * a piece's start (`a.5em` is not `a` and `.5em`). In a call argument `=` is a
   * comparison, so a run with a stop glues no `=`, and neither does an operand
   * run.
   */
  const gluedPiece = choice(
    sequence(gluedPunctuationDelim, not(triviaStart), g.valuePiece),
    sequence(not(gluedPunctuationStart), g.valuePiece)
  );
  /**
   * A value run's glued piece. `=` opens one too, except in a run with a stop
   * (`LessParseState.valueStop`), where `=` is the comparison: the lookahead
   * after the opener refuses an `=` there. It runs only once an opener is
   * there, and its gate only at an `=`.
   */
  const gluedValueBoundary = sequence(
    leaf(peek(gluedValueStart), () => ({ kind: 'glued-value-boundary' })),
    not(choice({ gate: state => valueStopOf(state) !== undefined, combinator: literal('=') })),
    gluedPiece
  );
  /**
   * An identifier or a `(` glued after a piece that ends where neither can
   * continue it: adjacent component values (css-syntax-3 §5.4.7), `(1)px`,
   * `(1, 2)px`, `foo(a)(b)`, written as authored, with no space (the
   * `adjacent-component` marker). In a run with the `condition` stop a glued
   * `and` / `or` is the keyword (`(a)and(b)`), not a piece; the gate runs only
   * there.
   */
  const adjacentComponentBoundary = sequence(
    leaf(peek(adjacentComponentStart), () => ({ kind: 'adjacent-component' })),
    not(choice({
      gate: state => valueStopOf(state) === 'condition',
      combinator: choice(functionConditionAnd, functionConditionOr)
    })),
    g.valuePiece
  );
  const gluedBacktickValueBoundary = noTrivia(sequence(
    BacktickJavaScript,
    optional(g.valuePiece)
  ));
  /*
   * A glued piece of either kind, behind one test, so a value's end pays one
   * failed peek for both.
   */
  const gluedContinuation = sequence(
    peek(gluedStart),
    choice(gluedValueBoundary, adjacentComponentBoundary)
  );
  const valueContinuation = choice(
    valueTriviaBoundary,
    gluedContinuation,
    gluedBacktickValueBoundary
  );
  /**
   * An operand of a comparison or a paren group: a math run, and the component
   * values after it, read as a function argument reads them — a space run
   * (`1px 2px`), a delim Less gives no meaning and what follows it (`a.b`,
   * `a ~ b`), the run a value reads there (ledger N18) — up to the comparison
   * operator, `and` or `or` that ends it, so `=` stays the comparison — the
   * `condition` stop a function argument's run has, wherever the operand is
   * read (a paren group, a guard, a function condition). With
   * nothing after it it is the math run itself, left unfolded for its consumer;
   * with more, the run is a value's, so its math run is folded as a value's is
   * (`lessMathInValue`).
   */
  const OperandRun = noTrivia(node(
    'OperandRun',
    sequence(
      g.MathSum,
      withCtx((state: LessParseState | undefined) => ({ ...state, valueStop: 'condition' as const }), many(valueContinuation))
    ),
    (children, _fields, _span, _rawChildren, triviaLog, state) => runOperand(valuePieceReducerWithTrivia(
      [lessMathInValue(requireMathOperand(children[0]), state), ...children.slice(1)],
      triviaLog,
      state
    )),
    { collapse: true }
  ));
  // Adjacent value pieces are normally separated by authored whitespace, but a
  // Less variable reference may also be glued straight onto the previous piece
  // (`1px@v`, `calc(@w + 2vw)@suffix`). Less treats the glued form as the same
  // space-separated expression as `1px @v` — the missing gap is layout, not a
  // different value shape — so the `@` boundary is a zero-width separator here.
  // One shared piece-tail keeps declaration values and `@name:` variable values
  // on the same rule instead of diverging on the glued spelling.
  // The piece separator stops the value before a nested at-rule. `;` separates
  // declarations rather than terminating them (css-syntax-3 §5.4.7), so the last
  // declaration in a block ends at whatever follows it — and in Less that
  // successor may be `@media all { … }`, whose at-keyword this term would
  // otherwise take as an ordinary `@name` variable reference, leaving the `{`
  // with no statement to open. Less cannot resolve this by reserving the CSS
  // at-rule names the way css/scss/jess do: `@name` IS Less's variable spelling,
  // so `color: red @media` must stay a two-piece value. The discriminator is
  // therefore the shape that follows, not the name — an at-keyword run that
  // reaches `{` before any `;`, `}`, group, or quote is a nested at-rule header
  // and nothing else, because a value piece can never contain a top-level `{`.
  // The lookahead is name-independent (so `@foo all { … }` works too) and costs
  // nothing on ordinary values: it fails on its first character unless the next
  // non-space character is `@`, and even then stops at the declaration's own
  // terminator a few characters later.
  /** The pieces after a run's first (`ValueRun`). */
  const valueRunTail = many(valueContinuation);
  /**
   * One value run, wherever it is read; only where it stops differs. A value
   * has no stop, and a glued `=` joins it (`a=b`). A call argument reads the
   * same run up to its comparison, which it sets as `LessParseState.valueStop`,
   * read between the run's pieces: a function argument stops before a
   * comparison operator, `and` or `or` (and fails when one follows, so the
   * argument is a FunctionCondition instead); a mixin argument stops before a
   * comparison operator only, reading `and` / `or` as words.
   *
   * A call argument reads the run itself (`ValueRun`). Every other caller
   * reads `ValueSequence`, which clears a stop it was entered under, so a run
   * nested inside a piece of an argument's run (`foo(~(a=b) c)`) never reads
   * its parent's stop.
   */
  const ValueRun = noTrivia(choice(
    node(
      'ValueSequence',
      sequence(g.UnicodeRange, valueRunTail),
      (children, _fields, _span, _rawChildren, triviaLog, state) => valuePieceReducerWithTrivia(children, triviaLog, state),
      { collapse: true }
    ),
    node(
      'ValueSequence',
      sequence(g.MathValue, valueRunTail),
      (children, _fields, _span, _rawChildren, triviaLog, state) => valuePieceReducerWithTrivia(children, triviaLog, state),
      { collapse: true }
    ),
    node(
      'ValueSequence',
      sequence(g.terminalValuePiece, valueRunTail),
      (children, _fields, _span, _rawChildren, triviaLog, state) => valuePieceReducerWithTrivia(children, triviaLog, state)
    )
  ));
  /**
   * The value run every caller but a call argument reads: `ValueRun`, with any
   * stop it is entered under cleared (see `ValueRun`).
   */
  const ValueSequence = withCtx(
    (state: LessParseState | undefined) => state?.valueStop === undefined ? state : { ...state, valueStop: undefined },
    g.ValueRun
  );
  /**
   * A comma list of value runs; a single run is not wrapped. A lookup or
   * namespace read (`@t[family]`, `#ns.m()[x]`) is one value piece like any
   * other, so `@t[family], sans-serif` keeps both items.
   */
  const ValueList = node(
    'ValueList',
    oneOrMoreSep(g.ValueSequence, commaSeparator),
    (children, fields, _span, _rawChildren, triviaLog, state) =>
      commaListWithComments(children, fields, triviaLog, state, isLessValueSlotValue)
  );
  /**
   * A variable's value, read once. Less trivia is allowed right after `:` and
   * after each comma; a `//` line comment is trivia, never a value node.
   *
   * The tail is decided on its first token: `!` is CSS's `Important`
   * (`!important`, or with whitespace or a comment after `!`), `,` a trailing
   * comma. A trailing comma ends the value, so `a, !important` is rejected.
   * The value carries the `Important` wrapper so a reference hoists its
   * importance once; the `Declaration` reducer unwraps the same wrapper into
   * its own flag.
   */
  const VariableValue = node(
    'VariableValue',
    sequence(
      optional(whitespace),
      oneOrMoreSep(g.ValueSequence, commaSeparator),
      optional(choice(
        g.Important,
        sequence(literal(','), optional(whitespace))
      ))
    ),
    (children, fields, _span, _rawChildren, triviaLog, state) => {
      const value = commaListWithComments(children, fields, triviaLog, state, isLessValueSlotValue);
      return children.at(-1) === true ? important(value) : value;
    }
  );
  /**
   * A declaration value, read once, then an optional `!important` tail (`!`,
   * trivia, `important`): an `Important` wrapper when the tail matched, else
   * the bare value. `choice(<value> !important, <value>)` would share the value
   * first-set, so every value without a priority would be read twice.
   *
   * No value starts with `{`, but the `not` still earns its place: the gap after
   * it is where the trivia before a value is read. Without it, `/*c*\/U+26` reaches
   * the value run's first arm with the gap still ahead, and reads as `U + 26`.
   */
  const ValueListWithPriority = sequence(not(literal('{')), node(
    'ValueListWithPriority',
    sequence(
      g.ValueList,
      optional(sequence(literal('!'), g.ImportantToken))
    ),
    (children) => {
      const value = requireValueSlot(children[0]);
      return children.some(child => isLessTerminalText(child, '!')) ? important(value) : value;
    },
    { collapse: true }
  ));
  // Less custom properties retain CSS declaration-value text.  The direct
  // route therefore treats every ordinary byte run — a bare `@name` included —
  // as literal `Any` content, and only the shared strict `@{…}` grammar
  // surfaces interpolation as typed AST facts (ledger P2).  Delimiters and
  // strings are grammar children—not a captured source span—while block
  // comments stay in Parseman's trivia log.
  // Gating note: the static and interpolated `--*` name arms share `-`; keep the
  // public name branches explicit until the custom-property family has a shared
  // opener that preserves both AST construction and CST ownership.
  const CustomPropertyName = node(
    'CustomPropertyName',
    choice(
      noTrivia(sequence(
        literal('--'),
        optional(choice(g.InterpolatedCustomPropertyStart, g.InterpolatedCustomPropertyDash)),
        g.Interpolation,
        many(choice(g.InterpolatedCustomPropertyTail, g.Interpolation))
      )),
      g.CustomPropertyToken
    ),
    (children) => {
      if (!children.some(isInterpolationFact)) {
        return requireToken(children[0]).value;
      }
      return interpolation(interpolationPartsFrom(children, false));
    }
  );
  const CustomGroup = node(
    'CustomGroup',
    parser(
      { trivia: customValueCommentTrivia },
      choice(
        sequence(literal('('), many(g.CustomInnerPart), literal(')')),
        sequence(literal('['), many(g.CustomInnerPart), literal(']')),
        sequence(literal('{'), many(g.CustomInnerPart), literal('}'))
      )
    ),
    children => customPartsFromChildren(children)
  );
  /* A typed at-keyword (`@media`) in a `var()` fallback: text, never a variable. */
  const CustomAtKeywordText = node(
    'CustomAtKeywordText',
    g.CustomValueAtKeyword,
    children => requireToken(children[0]).value
  );

  /*
   * A bare `@name` in the custom-value token stream. In a custom-property value
   * it is text, written as authored (ledger P2). In an ordinary declaration's
   * `var()` fallback — the one context that reads the same parts under
   * `var-fallback` context (`VarFallback`) — a Less variable is read there as in
   * any argument, and a typed at-keyword (`@media`) stays text (ledger P2,
   * owner 2026-10-09: "it's a CSS function"). One family, one gated arm.
   */
  const customAtName: Combinator<CustomValuePart> = choice(
    {
      gate: state => contextOf(state) === 'var-fallback',
      combinator: choice(g.CustomAtKeywordText, g.VariableReference)
    },
    g.CustomValueAtName
  );
  const CustomInnerPart: Combinator<CustomValuePart> = choice(
    g.Interpolation,
    BacktickJavaScript,
    g.CustomValueInnerContent,
    g.CustomValueSingleQuoted,
    g.CustomValueDoubleQuoted,
    g.CustomGroup,
    customAtName
  );
  const CustomPart: Combinator<CustomValuePart> = choice(
    g.Interpolation,
    BacktickJavaScript,
    g.CustomValueOuterContent,
    g.CustomValueSingleQuoted,
    g.CustomValueDoubleQuoted,
    g.CustomGroup,
    customAtName
  );
  const CustomValue = node(
    'CustomValue',
    parser({ trivia: customValueCommentTrivia }, many(g.CustomPart)),
    (children, _fields, span, _rawChildren, triviaLog) => withSourceSpan(
      customValueFromParts(customPartsFromChildren(children), triviaLog),
      span
    )
  );
  // A CSS custom-property token is an ordinary component value in Less
  // functions such as `var(--accent)`. It is not a Less declaration name here.
  // It reduces to the same Keyword the css/scss/jess grammars produce, and the
  // same one the at-rule prelude custom-property branch produces for the
  // identical token in an at-rule header.
  /*
   * Overrides the CSS base's `var()` fallback slot, and only that slot. The
   * fallback is the custom-property token stream (`CustomPart`), read under
   * the `var-fallback` context, where a Less variable is read as in any
   * argument (`customAtName`); its end is trimmed at the `)`.
   *
   * BLOCKED from overriding only the slot: the inherited css `VarCall` gives the
   * call no source span and this one does, so `VarFunction` is restated here
   * with the css shape — opener, custom property, optional `, <fallback>` — and
   * Less trivia.
   * The gap after the comma is the custom-property value's own gap, so a `//`
   * that opens the fallback is value text (see CustomDeclaration).
   */
  const VarFallback = node(
    'VarFallback',
    parser({ trivia: customValueCommentTrivia }, withCtx((state: LessParseState | undefined) => ({ ...state, context: 'var-fallback' as const }), many(g.CustomPart))),
    (children, _fields, span, _rawChildren, triviaLog) => trimCustomValueEnd(withSourceSpan(
      customValueFromParts(customPartsFromChildren(children), triviaLog),
      span
    ))
  );
  /**
   * The `var()` name: css's `<custom-property-name>`, or a Less form that
   * evaluates to one — a variable (`@v`, `@@v`, `@m[k]`), an escape
   * (`~"--x"`), or a call (`e("--x")`). The parser keeps the shape; evaluation
   * supplies the name, as Less 4.x does (`var(@v)` with `@v: --x` is `var(--x)`).
   * An identifier or a plain string is no custom-property name, but Less 4.x
   * writes `var(foo)` and `var("--x")` as authored, so the parser accepts
   * those shapes too. The identifier family — `--x`, `foo`, `e(` — is read
   * once and routed, as in any value position.
   */
  const varName = choice(
    IdentifierOrFunction,
    g.EscapedQuoted,
    g.Quoted,
    g.IndirectVariableReference,
    g.VariableReferenceChain
  );
  const VarFunction = node(
    'VarCall',
    sequence(
      routed(),
      optional(whitespace),
      varName,
      optional(whitespace),
      optional(parser({ trivia: customValueGapTrivia }, sequence(literal(','), g.VarFallback))),
      literal(')')
    ),
    (children, _fields, span) => withSourceSpan(funcCall(functionNameFromOpener(children[0]), children.filter(isValueNode)), span)
  );
  const CustomPropertyValue = node(
    'CustomPropertyValue',
    g.CustomPropertyToken,
    children => keyword(requireToken(children[0]).value)
  );
  const CustomDeclaration = node(
    'CustomDeclaration',
    // A trailing `!important` is declaration priority, not value text: css-syntax-3
    // §5.5.6 strips it before the custom-property original-text step. The value leaf
    // already stops before the marker (and before the whitespace preceding it), so
    // this tail simply claims it. It mirrors the ordinary-declaration tail exactly:
    // `!`, trivia, `important`.
    //
    // Only whitespace is trivia between the colon and the value, so a block
    // comment written before the first value part (`--x: /* c */ @{v}`) starts
    // the value and its span, and is replayed in place rather than after the
    // declaration; a `//` there is value text (`--x: //b;`), as in CSS.
    sequence(
      g.CustomPropertyName,
      parser({ trivia: customValueGapTrivia }, sequence(literal(':'), g.CustomValue)),
      optional(sequence(literal('!'), g.ImportantToken))
    ),
    (children) => {
      const name = children[0];
      // A custom property name may itself be an `Interpolation`, so choose the final
      // value child rather than treating the first AST value in this reduction
      // as the declaration value.
      const value = children.filter(isValueNode).at(-1);
      if (name === undefined || value === undefined) {
        throw new TypeError('Less grammar produced an incomplete custom declaration.');
      }
      return decl(
        isInterp(name) ? name : requireTerminalText(name),
        lessValueSlot(value),
        null,
        children.some(child => isLessTerminalText(child, '!'))
      );
    }
  );
  const InterpolatedProperty = node(
    'InterpolatedProperty',
    choice(
      noTrivia(sequence(optional(literal('*')), optional(literal('-')), optional(g.InterpolatedPropertyStart), g.Interpolation, many(choice(g.InterpolatedPropertyTail, g.Interpolation)))),
      noTrivia(sequence(literal('--'), optional(choice(g.InterpolatedCustomPropertyStart, g.InterpolatedCustomPropertyDash)), g.Interpolation, many(choice(g.InterpolatedCustomPropertyTail, g.Interpolation))))
    ),
    children => interpolation(interpolationPartsFrom(children, false))
  );
  // An interpolated property name always carries a `@{`/`${` marker before the
  // declaration `:`; a plain property never does. `DeclarationHead` reaches
  // this arm only after the plain property failed, and this positive lookahead
  // enters InterpolatedProperty only when a marker is actually present before
  // the delimiter, so a head that is neither (`color foo`) does not scan the
  // name a third time. The collapsed semantic node keeps the
  // marker off the declaration reducer's `children[0]` property slot without
  // adding a second public CST name for the same InterpolatedProperty concept.
  const interpolatedPropertyAhead = peek(regex(/[^:;{}]*[@$]\{/));
  const interpolatedPropertyHead = node(
    'InterpolatedProperty',
    sequence(interpolatedPropertyAhead, g.InterpolatedProperty),
    (children) => {
      const property = children.find(isInterp);
      if (property === undefined) {
        throw new TypeError('Less interpolated-property gate lost its interpolation.');
      }
      return property;
    },
    { collapse: true }
  );
  // Declaration-head gaps are trivia, not declaration-name syntax. The AST keeps
  // the semantic property name clean; rendering replays output-bearing block
  // comments from the source trivia map before writing the colon.
  //
  // A plain property is read first, so `color:` never runs the interpolation
  // lookahead. The arms cannot both succeed: the property token holds no
  // `@{` / `${`, and the interpolated head needs one before the colon, so an
  // interpolated name fails the plain arm at its marker and is read by the next.
  // The tail sits inside every arm: one shared tail after the choice would
  // commit `color-@{n}:` to the plain arm (`color-`) and fail at the `@`.
  const declarationHeadTail = sequence(optional(choice(literal('+_'), literal('+'))), literal(':'));
  const DeclarationHead = parser({ trivia: whitespace }, choice(
    sequence(g.DeclarationPropertyToken, declarationHeadTail),
    sequence(interpolatedPropertyHead, declarationHeadTail),
    sequence(g.NumericMapKeyToken, declarationHeadTail)
  ));
  const StandardDeclaration = node(
    'Declaration',
    noTrivia(sequence(
      DeclarationHead,
      noTrivia(sequence(
        field('valueGap', regex(/[ \t\n\r\f]*/)),
        // Less accepts an explicit empty declaration value (`margin: ;`). Keep
        // it as a canonical empty opaque value rather than dropping the
        // declaration or falling back to a second parser.
        optional(choice(g.ValueListWithPriority, rejectedValueStart))
      ))
    )),
    (children, _fields, span) => {
      // Property, delimiter, and value are independently recognized grammar
      // children; AST construction does not split or reclassify authored text.
      // The head fixes the positions: the name, an optional `+` / `+_`, `:`, the
      // `valueGap` leaf, then the optional value (an interpolated property name
      // is itself an `Interpolation` value node, so the value is only read after
      // `:`). The merge modifier is the `+` / `+_` before `:`, else a `+` / `+_`
      // token value, as the first-match search it replaces read it.
      const rawName = children[0];
      const colonIndex = isLessTerminalText(children[1], ':') ? 1 : isLessTerminalText(children[2], ':') ? 2 : -1;
      const last = children[colonIndex + 2];
      const valueChild = children.length === colonIndex + 3 && isLessValueSlotValue(last) ? last : undefined;
      const mergeChild = colonIndex === 2 ? children[1] : last;
      const mergeText = isToken(mergeChild) ? mergeChild.value : '';
      if (colonIndex < 0) {
        throw new TypeError('Less grammar produced no declaration delimiter.');
      }
      // `isLessValueSlotValue` has checked it, so a non-array value only needs `lessValueSlot`.
      const value: ValueSlot = valueChild === undefined ? any('') : Array.isArray(valueChild) ? valueChild : lessValueSlot(valueChild);
      const merge = mergeText === '+_' ? ' ' : mergeText === '+' ? ',' : null;
      // The `valueGap` field's leaf, read where the grammar puts it: right after `:`.
      const gap = children[colonIndex + 1];
      const valueGap = isToken(gap) ? gap.value : '';
      // A lone line break after `:` is ordinary parser layout and canonicalizes
      // back to `: value`. Preserve the declaration break only when the value
      // itself carries multiline separator facts (grid-area style output); the
      // layout is read only after such a break.
      let valueOnNewLine = false;
      if ((valueGap.includes('\n') || valueGap.includes('\r')) && (Array.isArray(value) || isSequence(value))) {
        for (const separator of valueLayoutOf(value) ?? []) {
          if (separator.includes('\n') || separator.includes('\r')) {
            valueOnNewLine = true;
            break;
          }
        }
      }
      const name = isInterp(rawName) ? rawName : isToken(rawName) ? rawName.value : requireToken(rawName).value;
      // `lessValueSlot` has already been applied to a non-array value.
      const node = !Array.isArray(value) && isValueNode(value) && value.type === 'Important'
        ? decl(name, lessValueSlot(value.value), merge, true, valueOnNewLine)
        : decl(name, value, merge, false, valueOnNewLine);
      return withSourceSpan(node, span);
    }
  );
  // Ordered before the ordinary value grammar: a `--*` declaration has the
  // custom-property semantics above, while every other property remains on the
  // typed Less value path.
  // Gating note: `CustomDeclaration` and ordinary `Declaration` overlap on
  // `--*`; the real fix is the custom-property factoring/trivia pass above,
  // not a zero-width dispatch wrapper around the same ambiguous opener.
  const Declaration: Combinator<Declaration> = choice(
    g.CustomDeclaration,
    StandardDeclaration
  );
  /** Less detached maps can use punctuation members (`<: %3c; #: %23;`).
   * This is a declaration fact with a non-CSS name, not an opaque body slice. */
  const PunctuationMapDeclaration = node(
    'PunctuationMapDeclaration',
    sequence(
      g.PunctuationMapKeyToken,
      literal(':'),
      optional(g.ValueListWithPriority)
    ),
    (children, _fields, span) => {
      const value = children.find(isLessValueSlotValue);
      return withSourceSpan(
        decl(requireToken(children[0]).value, value === undefined ? any('') : value),
        span
      );
    }
  );
  /*
   * A class/id statement has one parenthesized interior. It becomes a mixin
   * definition only when the continuation reaches `when` / `{`; otherwise it
   * is a call. Keep the shared syntax as facts until that continuation is
   * known, rather than retrying the entire parameter list as call arguments.
   */
  // A bare `@name` is a parameter binding only at an item boundary. In a call,
  // `@name - 1` is one positional value, so the boundary gate leaves that form
  // to CallArgumentValue without reparsing the variable reference.
  const mixinInteriorBoundary = choice(literal(','), literal(';'), literal(')'));
  const MixinInteriorBinding = node(
    'MixinBinding',
    sequence(
      g.VariableReference,
      choice(
        literal('...'),
        sequence(literal(':'), g.CallArgumentValue),
        peek(mixinInteriorBoundary)
      )
    ),
    (children) => {
      const reference = children[0];
      if (!isVarRef(reference)) {
        throw new TypeError('Less mixin binding lost its variable reference.');
      }
      const defaultValue = children.slice(1).find(value => isLessValueSlotValue(value) || isMixinCall(value));
      return {
        kind: 'binding',
        reference,
        ...(defaultValue === undefined ? {} : { default: requireMixinCallArgumentValue(defaultValue) }),
        rest: children.some(child => isLessTerminalText(child, '...'))
      };
    }
  );
  const MixinInteriorAnonymousRest = node(
    'MixinRestParam',
    literal('...'),
    () => ({ kind: 'anonymous-rest' })
  );
  /* A positional item may spread its value (`.m(foo...)`, `@r: .m(@list...)`). */
  const MixinInteriorPositional = node(
    'MixinArgument',
    sequence(g.CallArgumentValue, optional(literal('...'))),
    children => ({
      kind: 'positional',
      value: requireMixinCallArgumentValue(children[0]),
      spread: children.some(child => isLessTerminalText(child, '...'))
    })
  );
  const mixinInteriorItem = choice(
    MixinInteriorBinding,
    MixinInteriorAnonymousRest,
    MixinInteriorPositional
  );
  const mixinInteriorSeparator = parser({ trivia: mixinSignatureTrivia }, commaOrSemicolon);
  // Items and separators only: whether a `,` separates arguments or belongs to a
  // comma-list value is decided once the list has ended (ledger P46), by the
  // reducer that reassembles it, so the list is read forward exactly once.
  const mixinInteriorItems = oneOrMoreSep(
    field('item', mixinInteriorItem),
    field('separator', mixinInteriorSeparator)
  );
  const mixinInteriorTrailingSeparator = optional(field('trailingSeparator', choice(literal(','), literal(';'))));
  const MixinInterior = node(
    'MixinInterior',
    parser({ trivia: mixinSignatureTrivia }, sequence(
      literal('('),
      optional(mixinInteriorItems),
      mixinInteriorTrailingSeparator
    )),
    (_children, fields, _span, rawChildren, triviaLog, state): MixinInteriorFact =>
      mixinInteriorFromFields(fields, rawChildren, triviaLog, state)
  );
  // The arguments of a call in value position (`@r: .m(…)`, `each(.m(), …)`,
  // `@dr(…)`): the statement interior's items and separators, reassembled as
  // call arguments at once, since nothing after its `)` can make it a definition.
  const MixinArguments = node(
    'MixinArguments',
    parser({ trivia: mixinSignatureTrivia }, sequence(mixinInteriorItems, mixinInteriorTrailingSeparator)),
    (_children, fields, _span, rawChildren, triviaLog, state): MixinArgumentsFact => ({
      fact: 'mixinArguments',
      args: mixinCallArgsFromInterior(mixinInteriorFromFields(fields, rawChildren, triviaLog, state))
    })
  );
  /*
   * The steps of the one lookup/call chain (REFERENCE-CALL-PLAN): a `[key]`
   * lookup, a `.name` member lookup, or an `(args)` call, any following any.
   * A bracket step is the bracket accessor an interpolation reads. The
   * value-position chain reads them through `ReferenceTail`; the statement
   * call `@name…(…);` (`ReferenceCall`) reads the same three.
   */
  const ReferenceBracketTail = node(
    'ReferenceBracketTail',
    InterpolationAccessor,
    referenceBracketTailFact
  );
  const ReferenceDotTail = node(
    'ReferenceDotTail',
    sequence(literal('.'), g.VariableNameToken),
    referenceDotTailFact
  );
  const ReferenceCallTail = node(
    'ReferenceCallTail',
    sequence(literal('('), optional(g.MixinArguments), literal(')')),
    referenceCallTailFact
  );
  const ReferenceTail = choice(
    ReferenceBracketTail,
    ReferenceDotTail,
    ReferenceCallTail
  );
  /** `[]` routed by the namespace chain's delimiter dispatch: the final declaration, index -1. */
  const InterpolationLastAccessorFromRouted = node(
    'InterpolationLastAccessor',
    noTrivia(routed()),
    (): InterpolationAccessorFact => ({ key: -1, keyKind: 'index', src: '-1' })
  );
  /** The namespace chain's `[]` step, after its delimiter was read once. */
  const ReferenceLastTailFromRouted = node(
    'ReferenceBracketTail',
    InterpolationLastAccessorFromRouted,
    referenceBracketTailFact
  );
  /** The namespace chain's `[key]` step, after its `[` was read once: the keyed arms the bracket accessor reads. */
  const ReferenceBracketTailFromRouted = node(
    'ReferenceBracketTail',
    keyedAccessor,
    referenceBracketTailFact
  );
  /** The namespace chain's `.name` step, after its `.` was read once. */
  const ReferenceDotTailFromRouted = node(
    'ReferenceDotTail',
    sequence(routed(), g.VariableNameToken),
    referenceDotTailFact
  );
  /** The namespace chain's `(args)` step, after its `(` was read once. */
  const ReferenceCallTailFromRouted = node(
    'ReferenceCallTail',
    sequence(routed(), optional(g.MixinArguments), literal(')')),
    referenceCallTailFact
  );
  /**
   * A namespace chain's step, routed by its delimiter (`[]`, `[`, `.`, `(`) read
   * once. The route commits, so a malformed step (`#ns.m()[a=b]`) is reported
   * at its delimiter.
   */
  const ReferenceTailFromDelimiter = dispatch(
    choice(literal('[]'), literal('['), literal('.'), literal('(')),
    when('[]', ReferenceLastTailFromRouted),
    when('[', ReferenceBracketTailFromRouted),
    when('.', ReferenceDotTailFromRouted),
    when('(', ReferenceCallTailFromRouted)
  );
  // The callable value `each(.mixin(), …)` iterates. Keep it narrower than an
  // ordinary MixinCall: namespace paths, dynamic names, and call-level
  // modifiers have no approved binding contract in this direct slice. A
  // variable's call value is MixinCallValue.
  const FlatMixinCall = node(
    'MixinCall',
    sequence(
      mixinName,
      literal('('),
      optional(g.MixinArguments),
      literal(')')
    ),
    children => mixinCall(requireToken(children[0]).value, mixinArgumentsFromChildren(children))
  );
  // `each()` can iterate the emitted declaration map of an existing static
  // namespaced MixinCall.  This is intentionally narrower than statement-level
  // calls: a namespace path is required, and call-level `!important`/`;` forms
  // are not iterable values.  The resulting `path` is the ordinary MixinCall
  // path already consumed by `forItemsFromMixinCall` / `expandCall`.
  const NamespacedMixinCall = node(
    'MixinCall',
    sequence(
      mixinName,
      oneOrMore(MixinPathTail),
      literal('('),
      optional(g.MixinArguments),
      literal(')')
    ),
    (children) => {
      const head = requireToken(children[0]).value;
      const tails = children.filter(isMixinPathTail);
      const last = tails.at(-1);
      if (last === undefined) {
        throw new TypeError('Less namespaced iterable lost its final mixin name.');
      }
      const path: MixinCall['path'] = [mixinPathSegment(' ', head), ...tails.slice(0, -1)];
      return withMixinPath(mixinCall(last.selector, mixinArgumentsFromChildren(children)), path);
    }
  );
  /**
   * A mixin call that is a variable's whole value, flat (`.m()`) or namespaced
   * (`#ns.m()`), kept as the lazy map its lookups read. A priority after it
   * marks the call (`important: true`), so every value read through the
   * variable is `!important`: the owner-maintained fixture
   * tests-config/namespacing/namespacing-5.less (`@theme-colors:
   * #theme.dark.navbar.colors() !important;`) and its golden. The priority is
   * CSS's `Important`, so `! important` reads as `!important` does.
   */
  const MixinCallValue = node(
    'MixinCallValue',
    sequence(
      mixinName,
      many(MixinPathTail),
      literal('('),
      optional(g.MixinArguments),
      literal(')'),
      optional(g.Important)
    ),
    (children) => {
      const head = requireToken(children[0]).value;
      const tails = children.filter(isMixinPathTail);
      const last = tails.at(-1);
      const args = mixinArgumentsFromChildren(children);
      const path: MixinCall['path'] = last === undefined ? [] : [mixinPathSegment(' ', head), ...tails.slice(0, -1)];
      return withMixinPath(mixinCall(last === undefined ? head : last.selector, args), path, children.at(-1) === true);
    }
  );
  const MixinReferenceBase = node(
    'MixinReferenceBase',
    sequence(
      mixinName,
      many(MixinPathTail),
      optional(sequence(
        literal('('),
        optional(g.MixinArguments),
        literal(')')
      ))
    ),
    children => mixinReferenceBaseFrom(children)
  );
  /*
   * Overrides the CSS base `Color`. In Less a `#` head is shared with namespace
   * references (`#ns.m()`, `#ns[key]`), so a hex run continued by a reference
   * opener (`.`/`[`/`(`) is decided FORWARD as a reference head, never a colour:
   * `@x: #add.m;` is the namespace `#add`, and it gets the reference's own
   * diagnostic instead of a colour followed by stray bytes. The negative
   * lookahead also excludes a trailing hex digit, so a longer run (`#fffff`)
   * declines here. CSS keeps its plain hash colour: it has no `#name.` path.
   * Leading the shared-head arm (`MixinReference`) with it keeps the ubiquitous
   * `#fff` out of the reference chain, so no colour enters it and rewinds.
   */
  const Color = node(
    'Color',
    regex(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-fA-F.[(])/),
    children => color(requireToken(children[0]).value)
  );
  /**
   * A namespace/mixin read: the shared base followed by at least one
   * lookup/call accessor, as one `Reference` value (a static invocation with no
   * accessor stays the typed `MixinCall`, selector-path combinators included).
   * The first accessor delimiter is consumed once and routed to the matching
   * tail builder, so malformed accessor bodies stay on the selected reference
   * route instead of probing forward with a broad value-position lookahead.
   * This is the ONE chain builder: the value atom below (`MixinReference`) and
   * the media-query term (`MediaTypeTerm`) both project through it.
   */
  const MixinReferenceChain = node(
    'MixinReference',
    sequence(
      MixinReferenceBase,
      oneOrMore(ReferenceTailFromDelimiter)
    ),
    (children, _fields, span) => {
      const base = requireMixinReferenceBaseFact(children.find(isMixinReferenceBaseFact));
      return withSourceSpan(referenceWithTails(base.call, base.raw, children.filter(isReferenceTailFact)), span);
    }
  );
  // The value-atom reference arm: a forward hex color OR a Reference chain, first
  // set `[.#]`, no rewind on the hot path. `Color` recognizes `#fff`
  // outright; a head continued by an accessor declines that lookahead and routes
  // to the chain (`#ns[key]`, `#library.add(1)[result]`). A tail-less non-color
  // head (`.class`, `#ns`, `.mixin()`) matches NEITHER and fails cleanly — the
  // enclosing choice then falls to its selector/color siblings, exactly as the
  // old `attempt(MixinReference)` did after rewinding, but without throwing.
  const MixinReference = choice(
    g.Color,
    g.MixinReferenceChain
  );
  /*
   * A statement-position call: the lookup/call chain of a variable, ending in a
   * call. `@detached();`, `@theme.elevate(3px);` — on a `@compose` namespace
   * that is the module's `.elevate` mixin (ledger A8) — or `@map[key]();`. The
   * lookups are glued to the name, so the `.` or `[` after `@name` decides the
   * chain on the current token and the generic at-rule arms never see it; a
   * spaced `@theme .elevate();` stays an at-rule statement. As before, the
   * first call may follow the name after whitespace (`@detached ();`).
   */
  const referenceLookupTail = choice(ReferenceBracketTail, ReferenceDotTail);
  const referenceCallHead = sequence(
    noTrivia(sequence(
      literal('@'), not(word(
        'supports',
        IDENT_BOUNDARY,
        { caseInsensitive: true }
      )), lessVariableName, many(referenceLookupTail)
    )),
    ReferenceCallTail,
    noTrivia(many(sequence(many(referenceLookupTail), ReferenceCallTail)))
  );
  const ReferenceCall = node(
    'VarCall',
    sequence(referenceCallHead, optional(literal(';'))),
    (children, _fields, span) => {
      const name = requireSupportedVariableName(children[1], span.start, span.start + variableNameText(children[1]).length + 1);
      return withSourceSpan(referenceWithTails(variableReference(name, 'scoped'), `@${name}`, children.filter(isReferenceTailFact)), span);
    }
  );
  const mixinGuardDefaultOperand = node(
    'MixinGuardDefaultOperand',
    mixinGuardDefaultCall,
    () => funcCall('default', [])
  );
  const MixinGuardOperand = node(
    'MixinGuardOperand',
    // A complete `default()` is a typed FunctionCall when used as a comparison
    // operand; the evaluator already supplies its mixin-dispatch value in that
    // exact context. Leading with that arm is the whole disambiguation needed —
    // a bare `default` is an ordinary ident SHAPE and reduces to a Keyword, as
    // less.js does (`@a: default; .m() when (@a = default)` matches there).
    // Whether that comparison means anything is a language-service fact.
    //
    // Every other operand is a math run (`g.MathSum`, the operand of an `if()`
    // condition too), as Less 4's `atomicCondition` reads an `addition()`:
    // `when (2 * 2 > 1)` and `when (@n - 1 > 0)` compute. The run is left
    // UNFOLDED for the term to fold: as a guard operand it follows the math
    // policy exactly as a value does, and inside a group read as an operand it
    // is that group's math (`mixinGuardTermFrom`). With component values after
    // it (`a.b`, `a b`, `OperandRun`) the operand is a run instead, folded as a
    // value's run is, and a comparison with a delim-run side is the CSS run
    // (ledger N18, open), never matched.
    choice(
      mixinGuardDefaultOperand,
      g.OperandRun
    ),
    children => requireMathOperand(children[0])
  );
  /*
   * A `(` opens a group that is read ONCE, as a guard. What follows its `)`
   * decides what it was: the rest of a math run or a comparison makes it a math
   * group in an operand (`((1 + 1) = 2)`, `((@a + @b) * 2 > 10)`), and nothing
   * makes it a grouped guard. The operand arm never starts with `(`.
   */
  const mixinGuardGroupTail = sequence(
    noTrivia(mathRunTail),
    optional(sequence(mixinGuardOperator, g.MixinGuardOperand))
  );
  const MixinGuardTerm = node(
    'MixinGuardTerm',
    sequence(
      optional(lessCaseWord('not')),
      choice(
        sequence(literal('('), g.MixinGuardOr, literal(')'), mixinGuardGroupTail),
        sequence(not(literal('(')), g.MixinGuardOperand, optional(sequence(mixinGuardOperator, g.MixinGuardOperand)))
      )
    ),
    (children, _fields, _span, rawChildren, _triviaLog, state) => mixinGuardTermFrom(children, rawChildren, state)
  );
  const MixinGuardAnd = node(
    'MixinGuardAnd',
    sequence(g.MixinGuardTerm, many(sequence(lessCaseWord('and'), g.MixinGuardTerm))),
    (children, _fields, _span, rawChildren, _triviaLog, state) => foldMixinGuards('and', children, rawChildren, state)
  );
  const MixinGuardOr = node(
    'MixinGuardOr',
    sequence(g.MixinGuardAnd, many(sequence(choice(lessCaseWord('or'), literal(',')), g.MixinGuardAnd))),
    (children, _fields, _span, rawChildren, _triviaLog, state) => foldMixinGuards('or', children, rawChildren, state)
  );
  const unparenthesizedMixinGuard = node(
    'UnparenthesizedMixinGuard',
    choice(
      sequence(
        optional(lessCaseWord('not')),
        choice(mixinGuardDefaultOperand, g.Call),
        optional(sequence(mixinGuardOperator, g.MixinGuardOperand))
      ),
      sequence(
        optional(lessCaseWord('not')),
        g.MixinGuardOperand,
        mixinGuardOperator,
        g.MixinGuardOperand
      )
    ),
    (_children, _fields, span) => {
      throw new LessUnparenthesizedMixinGuardError(span.start, span.end);
    }
  );
  const MixinGuardTopTerm = node(
    'MixinGuardTopTerm',
    // The parenthesized term leads: a guard operand is a math run whose atoms
    // include a math group, so the unparenthesized diagnostic arm would
    // otherwise read every `(` as a math group first, fail at the comparison,
    // and leave the group to be read again.
    choice(
      sequence(optional(lessCaseWord('not')), literal('('), g.MixinGuardOr, literal(')')),
      unparenthesizedMixinGuard,
      sequence(lessCaseWord('not'), g.MixinGuardTerm)
    ),
    (children, _fields, _span, rawChildren, _triviaLog, state): MixinGuard => {
      const term = requireGuardTerm(children.find(child => isMixinGuard(child) || isLessGuardOperand(child)), state);
      const guard = children.some(child => isLessTerminalText(child, '(')) ? inParens(term) : term;
      const at = children.findIndex(child => isLessKeyword(child, 'not'));
      if (at < 0) {
        return guard;
      }
      reportConditionKeywordCase(rawChildren[at], state);
      return guardNot(guard, requireTerminalText(children[at]), NO_SPAN, 0);
    }
  );
  const MixinGuardTopAnd = node(
    'MixinGuardTopAnd',
    sequence(g.MixinGuardTopTerm, many(sequence(lessCaseWord('and'), g.MixinGuardTopTerm))),
    (children, _fields, _span, rawChildren, _triviaLog, state) => requireGuardTerm(foldMixinGuards('and', children, rawChildren, state), state)
  );
  const MixinGuardTopOr = node(
    'MixinGuardTopOr',
    sequence(g.MixinGuardTopAnd, many(sequence(choice(lessCaseWord('or'), literal(',')), g.MixinGuardTopAnd))),
    (children, _fields, _span, rawChildren, _triviaLog, state) => requireGuardTerm(foldMixinGuards('or', children, rawChildren, state), state)
  );
  const MixinGuard = node(
    'MixinGuard',
    parser({ trivia: mixinGuardTrivia }, sequence(lessWord('when'), g.MixinGuardTopOr)),
    (children) => {
      const guard = children.find(isMixinGuard);
      if (guard === undefined) {
        throw new TypeError('Less grammar produced a missing mixin guard.');
      }
      return guard;
    }
  );
  // Shared block-body statement choice. Every braced Less body (mixin
  // definitions, `@supports`/media/container/generic at-rule blocks, and the
  // ruleset body via the extend-augmented reuse below) accepts this exact
  // ordered arm set. Factoring it into one named combinator keeps the arm-win
  // precedence identical across all block contexts instead of hand-copying the
  // arms per production. The root document and the detached-ruleset/`each`
  // `BodyStatement` deliberately keep their own ordered arm sets
  // because they legitimately differ (comment-first root ordering; the
  // punctuation-map arm and function/ruleset reordering in body statements).
  /**
   * `@`-led statement group. Every body context lists these thirteen arms in this
   * exact contiguous order, so grouping them into one nested choice is
   * byte-identical to the flat listing: a bare `choice` passes its winning arm's
   * value through unchanged, and firstMatch order is preserved. Parseman
   * first-set-gates the whole group behind one `@` check, so a non-`@` statement
   * skips every arm with one integer compare. This is deliberately not a
   * `dispatch(...)`: Less `@name` forms need more than the keyword to distinguish
   * variable declarations, reference calls, known at-rules, generic blocks, and
   * generic statements.
   */
  const atStatement = choice(
    g.ImportStatement,
    g.ComposeStatement,
    g.ExposeStatement,
    g.PluginDirective,
    g.CustomSelectorAtRule,
    g.ValueBlockDeclaration,
    g.VarDeclaration,
    g.SupportsBlock,
    g.MediaContainerBlock,
    sequence(peek(g.ReservedAtRuleName), g.ReferenceCall),
    g.ReferenceCallOrAtRule,
    g.Keyframes,
    g.AtRuleBlock,
    g.AtRuleStatement,
    g.GenericAtRule
  );
  // Class/id statement starts are resolved by `ClassIdStatement` below. It
  // parses the selector prefix once, then the literal-led continuation decides
  // whether the retained structure is a mixin definition/call or a ruleset.
  // Keep the unsupported dash-only spelling separate because it has a dedicated
  // public diagnostic and cannot form the shared selector prefix.
  /**
   * A `.` / `#` statement. The arms share their first character and part on
   * the second: `mixinName` needs a name after the optional `-`, where the
   * dash-only spelling has its `(` or `;`, so no input reaches both. The common
   * arm goes first, so `.r { }` never enters the dash-only node.
   */
  const mixinStatement = choice(
    g.ClassIdStatement,
    node(
      'UnsupportedMixinName',
      noTrivia(sequence(
        choice(literal('.'), literal('#')),
        literal('-'),
        choice(sequence(literal('('), optional(g.MixinArguments), literal(')')), literal(';'))
      )),
      (_children, _fields, span) => {
        throw new LessUnsupportedMixinNameError(span.start, span.end);
      }
    )
  );
  // Chevrotain disambiguated a nested rule from a declaration on the colon's
  // trailing trivia, not a full selector speculation: `foo: bar` (colon then
  // whitespace) is always a declaration, never a selector, because a selector
  // pseudo requires its name glued to the colon (`foo:hover`). Ruleset is tried
  // before Declaration (a bare type-selector nested rule must win over a property
  // name), so every `foo: value` otherwise parses `foo` as a type-selector
  // compound and only fails at the missing `{`. This negative lookahead skips the
  // Ruleset arm for the unambiguous `<ident><ws?>:<ws>` declaration shape, leaving
  // the rarer `foo:bar` / `@{p}:` / `foo+:` forms on the original
  // Ruleset-then-Declaration path. No real selector matches `<ident>:<ws>`, so the
  // emitted AST and PEG priority are unchanged.
  const rulesetNotDeclaration = not(regex(/[-\w]+[ \t]*:[ \t\n\r\f]/));
  const guardedRuleset = sequence(rulesetNotDeclaration, g.RulesetWithExtends);
  const declarationItem = node(
    'DeclarationItem',
    sequence(
      g.Declaration,
      choice(literal(';'), peek(literal('}')), g.DeclarationPreludeBlock)
    ),
    declarationOrRuleFrom,
    { collapse: true }
  );
  const rootDeclarationItem = node(
    'RootDeclarationItem',
    sequence(
      g.Declaration,
      choice(
        literal(';'),
        stylesheetEnd
      )
    ),
    children => requireDeclaration(children[0]),
    { collapse: true }
  );
  const punctuationMapDeclarationItem = node(
    'PunctuationMapDeclarationItem',
    sequence(
      PunctuationMapDeclaration,
      declarationEnd
    ),
    children => requireDeclaration(children[0]),
    { collapse: true }
  );
  const nestedGuardedRuleset = sequence(rulesetNotDeclaration, g.NestedRulesetWithExtends);
  const blockItem = choice(atStatement, mixinStatement, g.FunctionStatement, nestedGuardedRuleset, declarationItem, literal(';'));
  // Every braced statement body — a ruleset's, a mixin definition's, an
  // at-rule block's — takes a body-form `&:extend()` after the shared arms
  // (ledgers X16, X19). An extend head never matches `;` or a shared arm, so the
  // shared arms keep their precedence. The reducer of the node that owns the
  // body hoists the extends; a body with no rule to land in extends nothing.
  const blockBody = many(choice(blockItem, g.ExtendStatement));

  /**
   * The block after a statement that reads as a declaration up to a token no
   * declaration ends at: `a: selector(1px) { … }`, `a:b f(1px), .c { … }`. In a
   * block, a statement that is not a declaration and runs into `{…}` is a rule
   * (css-syntax-3 §5.5.5, §5.5.6; css-nesting-1 §3.1), so it parses, its prelude in one
   * simple selector and the error at it (ledger P45). What the declaration left
   * before the `{` is the prelude's rest. The `{` is tried first.
   */
  const DeclarationPreludeBlock = node(
    'DeclarationPreludeBlock',
    sequence(
      choice(literal('{'), sequence(g.RulePreludeRest, literal('{'))),
      g.blockBody,
      literal('}')
    ),
    (children, _fields, span, rawChildren, _triviaLog, state) => declarationPreludeBlockFrom(children, rawChildren, span.start, state)
  );
  const EachName = node(
    'EachName',
    sequence(literal('@'), lessVariableName),
    (children, _fields, span) => requireSupportedVariableName(
      children[1],
      span.start,
      span.start + variableNameText(children[1]).length + 1
    )
  );
  // Detached rulesets and `each()` callbacks are both statement containers.
  // Keep their accepted content on the same grammar path as normal Less
  // bodies: reductions above construct each canonical statement, and these
  // containers merely retain those typed children.  This is deliberately not a
  // CST/tree conversion or an opaque body fallback.
  // The ruleset arm is `nestedGuardedRuleset`, the same arm `blockItem` uses:
  // a detached-ruleset body is a nested context, so a child selector may lead
  // with a combinator (`> td { … }`). Only `Stylesheet` keeps the absolute
  // `guardedRuleset`, where a leading combinator stays an error.
  const BodyStatement = choice(punctuationMapDeclarationItem, atStatement, mixinStatement, nestedGuardedRuleset, g.FunctionStatement, declarationItem, literal(';'));
  // A body-form `&:extend()` in either container extends the rule each call or
  // iteration lands in (ledger X19).
  const detachedBody = many(choice(g.BodyStatement, g.ExtendStatement));
  const ValueBlock = node(
    'ValueBlock',
    sequence(literal('{'), detachedBody, literal('}')),
    /* The braces are the node's first and last tokens, so its own span gives the
     * body span (where its comments are) with no raw-children capture. */
    (children, _fields, span) => {
      // `{`, then the body.
      const rules: Statement[] = [];
      const extensions = readBody(children, 1, rules, true);
      return withBodySpan(
        classifyValueBlock(rules, extensions),
        { start: span.start + 1, end: span.end - 1 }
      );
    }
  );
  const CallArgumentValue = node(
    'CallArgumentValue',
    /*
     * Each operator and the value after it are read once, forward: one Less
     * comparison of two plain values compares (`.m(1 < 2)` binds `true`); a
     * chain, a spelling Less has no operator for, a side that is a delim run
     * or an operator with nothing after it is the CSS run it is (ledger N18).
     * Its value run stops before a comparison operator and glues no `=` (it
     * reads `and` / `or` as words).
     */
    choice(
      attempt(g.FlatMixinCall),
      g.ValueBlock,
      withCtx(
        (state: LessParseState | undefined) => ({ ...state, valueStop: 'comparison' as const }),
        sequence(g.ValueRun, many(sequence(functionConditionOperator, optional(g.ValueRun))))
      )
    ),
    (children, _fields, _span, rawChildren, triviaLog, state) => {
      const value = children[0];
      if (children.length % 2 === 0) {
        return operatorRun(children.map((child, at) => at % 2 === 0 ? runOperand(requireValueSlot(child)) : requireTerminalText(child)));
      }
      if (children.length > 1) {
        const fact = functionConditionTermFrom(children.map((child, at) => at % 2 === 0 ? runOperand(requireValueSlot(child)) : child), rawChildren, state, NO_SPAN, triviaLog);
        return fact.run ?? condition(fact.guard, fact.src);
      }
      if (isMixinCall(value) || isLessValueSlotValue(value)) {
        return value;
      }
      throw new TypeError('Less call argument must reduce to a value or typed mixin call.');
    }
  );
  const EachCallback = node(
    'EachCallback',
    choice(
      sequence(
        literal('{'),
        detachedBody,
        literal('}')
      ),
      sequence(
        // Less anonymous mixin callbacks accept either `.(...) { ... }` or
        // `#(...) { ... }`; both lower to the same canonical For binding.
        eachCallbackSigil, literal('('), g.EachName,
        optional(sequence(commaOrSemicolon, g.EachName, optional(sequence(commaOrSemicolon, g.EachName)))),
        literal(')'), literal('{'),
        detachedBody,
        literal('}')
      )
    ),
    /* The body span, inside the callback's own braces, is where its comments are. */
    (children, _fields, _span, rawChildren): LessEachCallback => {
      const bodySpan = bodySpanFromRaw(rawChildren);
      const rules: Statement[] = [];
      if (requireToken(children[0]).value === '{') {
        // `{`, then the body.
        const extensions = readBody(children, 1, rules, true);
        return {
          fact: 'eachCallback',
          binding: { kind: 'comma', names: ['value', 'key', 'index'] },
          rules,
          extensions,
          bodySpan
        };
      }
      const names = children.filter((child): child is string => typeof child === 'string');
      const bodyStart = children.findIndex(child => isLessTerminalText(child, '{'));
      if (bodyStart < 0) {
        throw new TypeError('Less grammar produced a named each() callback without a body.');
      }
      const extensions = readBody(children, bodyStart + 1, rules, true);
      if (names.length === 1) {
        return { fact: 'eachCallback', binding: { kind: 'single', name: names[0]! }, rules, extensions, bodySpan };
      }
      if (names.length === 2 || names.length === 3) {
        return {
          fact: 'eachCallback',
          binding: { kind: 'comma', names: [names[0]!, names[1]!, names[2]] },
          rules,
          extensions,
          bodySpan
        };
      }
      throw new TypeError('Less grammar produced an invalid each() callback binding.');
    }
  );
  const EachFunctionStatement = node(
    'For',
    // An inline detached ruleset is an ordinary `each()` iterable
    // (`each({ margin: m; padding: p; }, \u2026)`). It is listed here rather than in
    // ValueList because the call-only `{ \u2026 }` first set must stay out of
    // ordinary declaration values.
    sequence(
      routed(),
      choice(
        g.NamespacedMixinCall,
        g.FlatMixinCall,
        g.ValueBlock,
        g.ValueList
      ),
      choice(
        literal(','),
        literal(';')
      ),
      g.EachCallback,
      literal(')'),
      optional(literal(';'))
    ),
    (children, _fields, span, rawChildren, _triviaLog, state) => {
      // The sequence fixes the positions: the `each(` opener, the iterable, `,` or `;`, then the callback.
      const iterable = children[1];
      const callback = requireLessEachCallback(children[3]);
      /*
       * [P36] The call this lowers, as the ordinary call reducer would build it
       * (the callback body as a detached-ruleset argument), so a modern-mode
       * document evaluates it like any other unimported call. It ends at its
       * own `)`, before the optional statement `;`.
       */
      const close = rawChildren.findLast(child => isSpannedToken(child) && child.value === ')');
      const asCall = withSourceSpan(
        withFunctionScope(
          funcCall(functionNameFromOpener(children[0]), [iterable, classifyValueBlock(callback.rules, callback.extensions)].filter(isLessValueSlotValue)),
          functionScopeOf(state)
        ),
        { start: span.start, end: isSpannedToken(close) ? close.span.end : span.end }
      );
      const loop = forNode(isMixinCall(iterable) ? iterable : requireValueSlot(iterable), callback.rules, callback.binding, asCall, callback.extensions);
      return callback.bodySpan === undefined ? loop : withBodySpan(loop, callback.bodySpan);
    }
  );
  const enclosedRaw = node(
    'EnclosedRaw',
    noTrivia(choice(g.BlockCommentToken, enclosedText, enclosedDoubleSlash)),
    children => requireToken(children[0]).value
  );
  const EnclosedQuoted = node(
    'EnclosedQuoted',
    choice(
      noTrivia(sequence(literal('"'), many(choice(g.VariableInterpolation, g.BareVariableInterpolation, enclosedDoubleChunk)), literal('"'))),
      noTrivia(sequence(literal('\''), many(choice(g.VariableInterpolation, g.BareVariableInterpolation, enclosedSingleChunk)), literal('\'')))
    ),
    enclosedInterpolationFromChildren
  );
  const EnclosedGroup = node(
    'EnclosedGroup',
    choice(
      noTrivia(sequence(literal('('), g.EnclosedContent, literal(')'))),
      noTrivia(sequence(literal('['), g.EnclosedContent, literal(']'))),
      noTrivia(sequence(literal('{'), g.EnclosedContent, literal('}')))
    ),
    enclosedInterpolationFromChildren
  );
  const enclosedContentItems = many(choice(
    g.BareVariableInterpolation,
    enclosedRaw,
    g.VariableInterpolation,
    g.EnclosedQuoted,
    g.EnclosedGroup
  ));
  const EnclosedContent = node(
    'EnclosedContent',
    noTrivia(enclosedContentItems),
    enclosedInterpolationFromChildren
  );
  /*
   * The same content, read with the trivia of the place that reads it: a
   * `selector(` argument's `enclosedTrivia`. It is not a rule because a rule
   * reads with its own trivia, which is why `EnclosedContent` spells
   * `noTrivia`. Its nested groups are `EnclosedGroup`s, so a `//` inside one
   * (`selector(:is(a // c⏎))`) is still read as text.
   */
  const SelectorEnclosedContent = node(
    'EnclosedContent',
    enclosedContentItems,
    enclosedInterpolationFromChildren
  );
  const enclosedFunctionOpen = token(noTrivia(sequence(g.QueryFunctionName, literal('('))));
  const EnclosedFunctionName = node(
    'EnclosedFunctionName',
    routed(),
    children => ({ name: functionNameFromOpener(children[0]) })
  );
  /*
   * A function-form `<general-enclosed>` reads its content with no trivia,
   * except a `selector(` argument, which reads Less's `//` line comment as
   * trivia (`enclosedTrivia`).
   */
  const Enclosed = node(
    'Enclosed',
    choice(
      dispatch(
        enclosedFunctionOpen,
        caseOf(
          'selector(',
          parser({ trivia: enclosedTrivia }, sequence(g.EnclosedFunctionName, SelectorEnclosedContent, literal(')')))
        ),
        otherwise(noTrivia(sequence(g.EnclosedFunctionName, g.EnclosedContent, literal(')'))))
      ),
      noTrivia(sequence(literal('('), g.EnclosedContent, literal(')')))
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => enclosedFrom(
      children.find((child): child is EnclosedNameFact => typeof child === 'object' && child !== null && 'name' in child)?.name,
      children,
      span,
      state
    )
  );

  /*
   * The CSS base's media type function, reached through its ident/function
   * dispatch, with the payload read as `Enclosed` content (`foo(bar @{x})`)
   * where css keeps it opaque.
   */
  const RoutedQueryFunction = node(
    'QueryFunction',
    noTrivia(sequence(routed(), g.EnclosedContent, literal(')'))),
    (children, _fields, span, _rawChildren, _triviaLog, state) =>
      enclosedFrom(functionNameFromOpener(children[0]), children, span, state)
  );
  // `@supports` has its own typed condition grammar. Keep this narrower than
  // ordinary Less values: feature values are static leaf facts, logical terms
  // and nested conditions retain their authored parentheses as `Block`, and
  // functions/general-enclosed/dynamic forms fail instead of becoming raw text.
  const SupportsValue = node(
    'SupportsValue',
    g.ValueList,
    (children) => {
      const value = requireValueSlot(children[0]);
      if (isValueNode(value)) {
        return value;
      }
      return spaced(value.map(requireValueNode));
    }
  );
  const SupportsFeature = node(
    'SupportsFeature',
    sequence(
      literal('('),
      g.QueryFeatureName,
      optional(sequence(literal(':'), g.SupportsValue)),
      literal(')')
    ),
    (children, _fields, _span, _rawChildren, _triviaLog, state) => {
      const property = queryFeatureNameValue(children[1]);
      const value = children.findLast(isValueNode);
      return value === undefined || value === property
        ? block(property)
        : block(operation(':', property, value, false, lessMathOutsideParens(state, ':')));
    }
  );
  const SupportsBlock = node(
    'SupportsBlock',
    sequence(
      g.SupportsAtKeyword,
      choice(g.AtRuleInterpolation, g.BareVariableInterpolation, g.SupportsPrelude),
      literal('{'),
      g.blockBody,
      literal('}')
    ),
    (children, _fields, span, rawChildren) => {
      // The keyword, the prelude, `{`, then the body. A function-form prelude
      // (`selector(a)`, a glued `not(`) is also a legal statement; the body read
      // starts after it.
      const rules: Statement[] = [];
      const extensions = readBody(children, 3, rules);
      return withSourceSpan(
        withBlockBody(atRuleBlock(requireToken(children[0]).value, requireValueNode(children[1]), rules, extensions), rawChildren),
        span
      );
    }
  );
  const queryIdentifier = regex(/(?!(?:url)(?=\())-?[_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*/i);
  const queryIdentOrFunction = token(noTrivia(sequence(
    queryIdentifier,
    optional(literal('('))
  )));
  const QueryKeyword = node(
    'Keyword',
    routed(),
    children => keyword(requireToken(children[0]).value)
  );
  const QueryIdentOrFunction = dispatch(
    queryIdentOrFunction,
    caseOf('calc(', g.CalcFunction),
    when(
      endsWith('('),
      g.GenericFunction
    ),
    otherwise(QueryKeyword)
  );
  const queryLeaf = choice(g.VariableReferenceChain, g.Dimension, g.Color, g.LiteralQuoted, QueryIdentOrFunction);
  // Media/container query syntax shares CSS's grammar-owned comparison terminal
  // and canonical `Block(paren, Operation)` shape. Less only supplies the additional
  // variable-bearing value leaves; it does not capture a query prelude as raw
  // text or run a second scanner over it. A slash here is the same division
  // operator as in any Less value — a `<ratio>` (`16/9`) takes the shape the
  // math policy gives it, and a computed single number is itself a valid
  // `<ratio>` (css-values-4 §6.5).
  const QueryValue = node(
    'QueryValue',
    choice(g.MathValue, g.queryLeaf),
    children => requireValueNode(children[0])
  );
  /*
   * A query feature's name, which may be interpolated (`(min-@{d}: 1px)`,
   * `(@{f}: 1px)`). css's `QueryFeatureName` slot: in css's media opener
   * dispatch it owns the identifier the dispatch read (`routed`), and anywhere
   * else, as in the `@container` and `@supports` features here and a media
   * feature an interpolation opens (`MediaFeatureOpener`), it reads it.
   */
  const QueryFeatureName = node(
    'Property',
    noTrivia(sequence(
      routed(choice(g.Identifier, g.Interpolation)),
      many(choice(g.Interpolation, g.InterpolatedPropertyTail))
    )),
    children => queryFeatureNameFrom(children.map(child => isInterpolationFact(child) ? interpolation([{ ref: child.ref, unquote: true }]) : child))
  );

  /*
   * css's media opener dispatch, then a name it cannot read: one an
   * interpolation opens (`(@{f}: @bp)`), read once as the name.
   */
  const MediaFeatureOpener = choice(
    g.mediaFeatureOpener,
    g.queryFeatureName
  );

  /*
   * css's compared-head dispatch, then a range name it cannot read: one an
   * interpolation opens (`400px <= @{d}`), read once as the name.
   */
  const QueryComparedHead = choice(
    g.queryComparedHead,
    g.queryRangeName
  );
  const QueryBareFeature = node(
    'QueryBareFeature',
    sequence(literal('('), g.QueryFeatureName, literal(')')),
    children => block(queryFeatureNameValue(children[1]))
  );
  const QueryComparisonFeature = node(
    'QueryComparisonFeature',
    sequence(
      literal('('), g.QueryFeatureName, g.QueryComparisonOperator, g.MathValue,
      optional(sequence(g.QueryComparisonOperator, g.MathValue)), literal(')')
    ),
    (children, _fields, _span, _rawChildren, _triviaLog, state) => {
      const values = children.slice(2).filter(isValueNode);
      const operators = lessQueryComparisonOperators(children);
      if (values.length < 1 || operators.length < 1) {
        throw new TypeError('Less query comparison lost a value or operator.');
      }
      let comparison = operation(operators[0]!, queryFeatureNameValue(children[1]), values[0]!, false,
        lessMathOutsideParens(state, operators[0]!));
      if (operators.length === 2) {
        if (values[1] === undefined) {
          throw new TypeError('Less chained query comparison lost its final value.');
        }
        comparison = operation(operators[1]!, comparison, values[1], false,
          lessMathOutsideParens(state, operators[1]!));
      }
      return block(comparison);
    }
  );
  const QueryRangeFeature = node(
    'QueryRangeFeature',
    sequence(
      literal('('), g.MathValue, g.QueryComparisonOperator, g.QueryFeatureName,
      optional(sequence(g.QueryComparisonOperator, g.MathValue)), literal(')')
    ),
    (children, _fields, _span, _rawChildren, _triviaLog, state) => {
      const values = children.filter(isValueNode).filter(value => value !== children[3]);
      const operators = lessQueryComparisonOperators(children);
      if (values.length < 1 || operators.length < 1) {
        throw new TypeError('Less query range lost a value or operator.');
      }
      let comparison = operation(operators[0]!, values[0]!, queryFeatureNameValue(children[3]), false,
        lessMathOutsideParens(state, operators[0]!));
      if (operators.length === 2) {
        if (values[1] === undefined) {
          throw new TypeError('Less chained query range lost its final value.');
        }
        comparison = operation(operators[1]!, comparison, values[1], false,
          lessMathOutsideParens(state, operators[1]!));
      }
      return block(comparison);
    }
  );
  // Container queries permit parenthesized boolean groups, for example
  // `((width < 500px) or (height < 500px))`. The individual features retain
  // their existing typed Block(paren, Operation) representation inside the group.
  const QueryLogicalGroup = node(
    'QueryLogicalGroup',
    sequence(literal('('), g.QueryFeature, oneOrMore(sequence(g.QueryAndOr, g.QueryFeature)), literal(')')),
    children => block(spaced(children.filter(child => isValueNode(child) ? true : isLessTerminalText(child, 'and') || isLessTerminalText(child, 'or')).map(keywordOrValue)))
  );
  // Container queries permit a nested negated condition, for example
  // `(not (height > 670px))`. It is a parenthesized structural query fact,
  // not an opaque at-rule header.
  const QueryNegatedFeature = node(
    'QueryNegatedFeature',
    sequence(literal('('), g.QueryNot, g.QueryFeature, literal(')')),
    children => block(spaced([keyword(requireToken(children[1]).value), requireValueNode(children[2])]))
  );
  const QueryFeature = node(
    'QueryFeature',
    choice(QueryBareFeature, g.QueryColonFeature, QueryComparisonFeature, QueryRangeFeature, QueryLogicalGroup, QueryNegatedFeature),
    children => requireValueNode(children[0])
  );
  const mediaTypeTermText = regex(/(?:[-_a-zA-Z0-9\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))+/);
  /*
   * `@media` reads the CSS base's media query list (`QueryPrelude`, with its
   * `<media-in-parens>` groups and `and`/`or` connectives). Less adds its own
   * terms at the one slot CSS names for them, ahead of the CSS term (a media
   * type, keyword or function, whose payload Less reads as `Enclosed` content,
   * `RoutedQueryFunction`): a `@{…}` interpolation, a bare `@name` (rejected by
   * name, ledger P7) and a namespace/map read. A read is a whole term only
   * through the tail-required chain: a term has no Color alternative, so the
   * merged hex arm would over-accept a bare `#fff`; the `attempt` localizes the
   * shared-head rollback to that arm. Name code points and `@{…}` glued to a
   * term continue it, so `scr@{s}` is one identifier.
   */
  const MediaTypeTerm = node(
    'MediaTypeTerm',
    noTrivia(sequence(
      choice(
        g.AtRuleInterpolation,
        g.BareVariableInterpolation,
        attempt(g.MixinReferenceChain),
        g.QueryIdentOrFunctionTerm
      ),
      many(choice(mediaTypeTermText, g.AtRuleInterpolation)),
      optional(sequence(peek(regex(/(?<=[-\w\u0080-\uffff])\(/)), g.AtRulePreludeGroup))
    )),
    children => children.length === 1 ? requireValueNode(children[0]) : gluedTerm(children)
  );

  // A style query is a real typed container-header function. Its argument is a
  // structural custom-property comparison rather than an opaque header slice.
  const styleFunctionOpener = token(noTrivia(sequence(word(
    'style',
    IDENT_BOUNDARY,
    { caseInsensitive: true }
  ), literal('('))));
  const scrollStateFunctionOpener = token(noTrivia(sequence(word(
    'scroll-state',
    IDENT_BOUNDARY,
    { caseInsensitive: true }
  ), literal('('))));
  const styleQueryDeclaration = sequence(
    g.CustomPropertyToken,
    parser({ trivia: customValueGapTrivia }, sequence(literal(':'), g.CustomValue))
  );
  const styleQuery = node(
    'ContainerStyleQuery',
    // A style() payload is a `<declaration-value>` (css-conditional-5), the same
    // permissive custom-property value a `--x:` declaration takes (ledger P2),
    // after the same whitespace-only gap: it is never computed, and a `//` that
    // opens it is value text.
    sequence(styleFunctionOpener, styleQueryDeclaration, literal(')')),
    (children, _fields, _span, _rawChildren, _triviaLog, state) =>
      funcCall(functionNameFromOpener(children[0]), [operation(':', keyword(requireToken(children[1]).value),
        requireValueNode(children[3]), false, lessMathOutsideParens(state, ':'))])
  );
  /*
   * A style query's `<style-feature>` (CSS's `StyleFeature` slot): the custom
   * property the style contents dispatch read, `:`, and Less's own
   * custom-property value — the same Operation a container style query builds.
   */
  const StyleFeature = node(
    'StyleFeature',
    sequence(routed(), optional(parser({ trivia: customValueGapTrivia }, sequence(literal(':'), g.CustomValue)))),
    (children, _fields, _span, _rawChildren, _triviaLog, state) => {
      const name = keyword(requireToken(children[0]).value);
      const value = children.find(isValueNode);
      return value === undefined
        ? name
        : operation(':', name, value, false, lessMathOutsideParens(state, ':'));
    }
  );
  /*
   * The media(), supports() and style() if-tests are the css base's: its
   * `MediaTest` / `SupportsTest` / `StyleTest` node over its body rule. They
   * are restated here ONLY as the routed shell, because Less's value dispatch
   * (`IdentifierOrFunction`) routes to them and parseman does not see a
   * `routed()` through a rule this grammar inherits by compose: routed to the
   * inherited node, the head is never handed over (`media(print)` fails with
   * expected `routed()` after `media(`). The bodies stay the base's.
   * TODO(jess#298): delete the three shells once parseman detects routed()
   * through a composed rule. `SupportsTest` also carries Less's bare-`@variable`
   * diagnostic; give that its own slot in the css body before deleting it.
   */
  const MediaTest = node(
    'Call',
    sequence(routed(), g.MediaTestBody),
    children => ifTestCall(children)
  );
  /*
   * As in an `@supports` prelude, a bare `@variable` is a diagnostic here: a
   * supports condition interpolates as `@{a}`. Contents that open with `@{`
   * are read as the general-enclosed content an `@supports (@{a}: b)` group
   * is read as, so the advised spelling parses here too (jess#319).
   */
  const SupportsTest = node(
    'Call',
    sequence(
      routed(),
      choice(
        g.BareVariableInterpolation,
        sequence(peek(literal('@{')), g.EnclosedContent, literal(')')),
        g.SupportsTestBody
      )
    ),
    children => ifTestCall(children)
  );
  const StyleTest = node(
    'Call',
    sequence(routed(), g.StyleTestBody),
    children => ifTestCall(children)
  );
  /*
   * The `<ident> : <declaration-value>` of a supports() if-test (CSS's
   * `SupportsDeclaration` slot), after the name the contents dispatch read. Its
   * grammar is css's: the name, then an optional `:` and one optional value run
   * (a colon with no value is `<general-enclosed>`; a comma after the run
   * belongs to the test's rest). Less restates it for its reducer: the `:`
   * Operation carries Less's `lessMathOutsideParens(state, ':')` flag, where
   * css's carries the css base flag.
   */
  const SupportsDeclaration = node(
    'SupportsDeclaration',
    sequence(routed(), optional(sequence(literal(':'), optional(g.ValueSequence)))),
    (children, _fields, _span, _rawChildren, _triviaLog, state) => {
      const property = keyword(requireToken(children[0]).value);
      const slot = children.find(isLessValueSlotValue);
      const value = slot === undefined || isValueNode(slot) ? slot : spaced(slot.map(requireValueNode));
      if (value !== undefined) {
        return operation(':', property, value, false, lessMathOutsideParens(state, ':'));
      }
      return children.length === 1 ? property : spaced([property, any(':')]);
    }
  );
  const ContainerScrollStateQuery = node(
    'ContainerScrollStateQuery',
    sequence(scrollStateFunctionOpener, g.Identifier, literal(':'), g.QueryValue, literal(')')),
    (children, _fields, _span, _rawChildren, _triviaLog, state) =>
      funcCall(functionNameFromOpener(children[0]), [operation(':', keyword(requireToken(children[1]).value),
        requireValueNode(children[3]), false, lessMathOutsideParens(state, ':'))])
  );

  /*
   * The container style-query leaf the css base names: Less reads `style()` and
   * `scroll-state()` as structured queries where css reads general-enclosed,
   * and any other function as the css base does, a function-form
   * `<general-enclosed>` (`size(min-width: 60ch)`, a glued `not(`), its opener
   * read once and its payload Less's `Enclosed` content.
   */
  const ContainerStyleQuery = choice(
    styleQuery,
    g.ContainerScrollStateQuery,
    dispatch(
      token(noTrivia(sequence(g.QueryFunctionName, literal('(')))),
      otherwise(g.RoutedQueryFunction)
    )
  );

  /*
   * A `<container-name>` is a `<custom-ident>` (css-conditional-5 §3.1), which
   * may start `--`, never the head of a function: `size(min-width: 60ch)` is one
   * `<general-enclosed>`, not a container named `size` before a query.
   */
  const ContainerName = node(
    'ContainerName',
    sequence(
      not(g.QueryFunctionOpen),
      not(word(
        'none',
        '-_a-zA-Z0-9\\u0080-\\uFFFF\\\\',
        { caseInsensitive: true }
      )),
      not(g.QueryNot),
      not(g.QueryAndOr),
      g.IdentToken
    ),
    children => keyword(requireToken(children.at(-1)).value)
  );

  /* As the css base's `ContainerQueryCondition`: a glued `and(` / `or(` after an atom is one more atom. */
  const ContainerCondition = node(
    'ContainerCondition',
    choice(
      sequence(
        g.QueryNot,
        g.ContainerQueryAtom
      ),
      sequence(
        g.ContainerQueryAtom,
        many(sequence(
          g.QueryConnective,
          g.ContainerQueryAtom
        ))
      )
    ),
    (children, _fields, _span, _rawChildren, triviaLog, state) => queryClauseReducer(children, triviaLog, state)
  );
  // A container condition is either a container-query, an optional leading
  // container name plus a query, or a name-only condition. The condition remains
  // container-query syntax, not a media-query prelude, so a second bare media
  // type cannot masquerade as a condition after the optional name.
  const ContainerConditionItem = node(
    'ContainerConditionItem',
    choice(
      g.BareVariableInterpolation,
      g.ContainerCondition,
      // An interpolated name, alone or before a condition, as a static name is.
      sequence(
        g.AtRuleInterpolation,
        optional(g.ContainerCondition)
      ),
      sequence(
        g.ContainerName,
        g.ContainerCondition
      ),
      g.ContainerName
    ),
    (children) => {
      const values = children.filter(isValueNode);
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );
  const ContainerQueryPrelude = node(
    'ContainerQueryPrelude',
    oneOrMoreSep(ContainerConditionItem, commaSeparator),
    (children, fields, _span, _rawChildren, triviaLog, state) =>
      commaListWithComments(children, fields, triviaLog, state, isValueNode)
  );
  // Media and container headers differ, but their child statement language is
  // one shared grammar production. Keep it shared so a valid nested Less
  // construct cannot become valid in one conditional at-rule but not the other.
  const MediaContainerBody = node(
    'MediaContainerBody',
    sequence(
      literal('{'),
      g.blockBody,
      literal('}')
    ),
    children => children
  );
  const MediaContainerBlock = node(
    'QueryAtRuleBlock',
    dispatch(
      token(noTrivia(g.MediaContainerAtKeyword)),
      caseOf(
        '@media',
        sequence(routed(), g.QueryPrelude, g.MediaContainerBody)
      ),
      caseOf(
        '@container',
        sequence(routed(), ContainerQueryPrelude, g.MediaContainerBody)
      )
    ),
    (children, _fields, span) => {
      const body = children.find(Array.isArray);
      if (body === undefined) {
        throw new TypeError('Less conditional at-rule lost its body facts.');
      }
      // The body's own children: `{`, then the body.
      const rules: Statement[] = [];
      const extensions = readBody(body, 1, rules);
      return withSourceSpan(
        atRuleBlock(requireToken(children[0]).value, requireValueNode(children[1]), rules, extensions),
        span
      );
    }
  );
  // Keyframes use the existing canonical AtRuleBlock + Ruleset shape. Keeping the
  // header and selector list structural avoids routing valid CSS keyframes
  // through the generic Less at-rule/ruleset combination, which cannot model
  // percentage selectors as selector facts.
  // Gating note: block entries overlap on ident-led declarations and
  // function-call statements. The shared prefix is the property/call name, but
  // the deciding delimiter is `:` versus `(` / `;`, so a cosmetic dispatch on
  // the identifier would commit too early.

  /*
   * A stop is the CSS `keyframeSelector`, or a variable interpolation naming one
   * (`@{step}`); the two arms part on the first character (`@` is no CSS stop).
   */
  const KeyframeBlock = node(
    'KeyframeBlock',
    sequence(
      oneOrMoreSep(
        choice(g.keyframeSelector, g.BareInterpolatedSelector),
        literal(',')
      ),
      literal('{'),
      many(choice(declarationItem, g.FunctionStatement, literal(';'))),
      literal('}')
    ),
    (children, _fields, span, rawChildren) => {
      return withSourceSpan(
        withBlockBody(rule(keyframeSelectorList(children), children.filter(isStatement)), rawChildren),
        span
      );
    }
  );
  const Keyframes = node(
    'Keyframes',
    sequence(
      g.KeyframesAtKeyword,
      field('prelude', choice(g.AtRuleInterpolation, g.BareVariableInterpolation, g.EscapedQuoted, g.LiteralQuoted, g.Keyword, g.CustomPropertyValue)),
      literal('{'),
      // Less permits a detached-ruleset call as a keyframes-body entry. Keep
      // that as the existing typed Reference fact so a parameterized keyframe
      // name and its body are both grammar-owned.
      many(choice(g.ReferenceCall, g.KeyframeBlock)),
      literal('}')
    ),
    (children, fields, span, rawChildren) => {
      // The keyframes body may itself contain Reference values. Select header
      // facts only from the grammar region before `{`, rather than filtering
      // every value-shaped child in the whole production.
      requireField(fields, 'prelude');
      const bodyStart = children.findIndex(child => isLessTerminalText(child, '{'));
      if (bodyStart < 0) {
        throw new TypeError('Less keyframes lost its body boundary.');
      }
      const preludeParts = children.slice(1, bodyStart).filter(isValueNode);
      if (preludeParts.length === 0) {
        throw new TypeError('Less keyframes lost their header fact.');
      }
      return withSourceSpan(withBlockBody(
        atRuleBlock(
          requireToken(children[0]).value,
          preludeParts.length === 1 ? preludeParts[0]! : spaced(preludeParts),
          children.filter(isStatement)
        ),
        rawChildren
      ), span);
    }
  );
  // A dotted layer name is one syntactic identifier, rather than a selector or
  // a post-parse string shape. Keep its spelling in the ordinary Keyword node.
  const DottedAtRuleKeyword = node(
    'DottedAtRuleKeyword',
    sequence(staticIdentifier, oneOrMore(sequence(noTrivia(literal('.')), noTrivia(staticIdentifier)))),
    children => keyword(children.map(requireTerminalText).join(''))
  );
  /** A custom-ident starting `--` in a typed prelude, already consumed by the dispatch. */
  const RoutedAtRulePreludeCustomProperty = node(
    'AtRulePreludeValueCustomProperty',
    routed(),
    children => keyword(requireToken(children[0]).value)
  );
  /*
   * A header identifier, read once with what is glued to it: a `(` (a function)
   * or a run of `<pseudo-page>`s. `@page Test:first` is one `<page-selector>`,
   * and no whitespace is allowed between its productions (css-page-3 §3), so
   * the glue is the token's own spelling, written as authored.
   */
  const atRulePreludeIdentOrFunction = token(noTrivia(sequence(
    choice(staticIdentifier, g.CustomPropertyToken),
    optional(choice(literal('('), g.PagePseudoRun))
  )));
  const AtRulePreludeKeyword = node(
    'Keyword',
    routed(),
    children => keyword(requireToken(children[0]).value)
  );

  /* A `<page-selector>` with its pseudo-pages (`Test:first`, `:left:blank`): one header atom, as the token spells it. */
  const RoutedPageSelector = node(
    'PageSelector',
    routed(),
    children => any(requireToken(children[0]).value)
  );
  const PageSelector = node(
    'PageSelector',
    token(g.PagePseudoRun),
    children => any(requireToken(children[0]).value)
  );
  /**
   * `url-prefix(` and `domain(` are the `@document` URL-matching functions
   * (css-conditional-3, 2012 WD, §7). Their argument is an address, written
   * quoted or unquoted as `url(`'s is (Gecko, their one implementation, reads
   * both forms), so it is read as `url(`'s argument is, and a `//` in it
   * (`url-prefix(http://example.com/)`) is part of the address, never a Less
   * line comment. `regexp(` takes only a `<string>`, so it needs no case.
   * An argument that is no address (`url-prefix(@{base}/a)`) is an ordinary
   * call's, as `url(`'s variable forms are.
   */
  const RoutedUrlMatchFunction = node(
    'Call',
    noTrivia(sequence(
      routed(),
      plainUrlArgument
    )),
    (children, fields, span, _rawChildren, _triviaLog, state) => {
      const address = plainUrlBodyFrom(fields);
      const call = funcCall(functionNameFromOpener(children[0]), address === undefined ? [] : [address]);
      return withSourceSpan(withFunctionScope(call, functionScopeOf(state)), span);
    }
  );
  const AtRulePreludeIdentOrFunction = dispatch(
    atRulePreludeIdentOrFunction,
    caseOf('url(', RoutedPlainUrl),
    caseOf('url-prefix(', choice(RoutedUrlMatchFunction, g.GenericFunction)),
    caseOf('domain(', choice(RoutedUrlMatchFunction, g.GenericFunction)),
    caseOf('calc(', g.CalcFunction),
    when(endsWith('('), g.GenericFunction),
    when(matches(/:/), RoutedPageSelector),
    when(startsWith('--'), RoutedAtRulePreludeCustomProperty),
    otherwise(AtRulePreludeKeyword)
  );
  /* A removed backtick JavaScript body in an at-rule prelude, reported where it stands. */
  const atPreludeJavaScript = withCtx(
    (state: LessParseState | undefined) => ({ ...state, context: 'at-rule-javascript' as const }),
    BacktickJavaScript
  );
  // `@layer`'s typed header. Every at-rule without a grammar of its own reads
  // `AtRulePrelude` instead.
  const AtRulePreludeValueAtom = node(
    'AtRulePreludeValueAtom',
    choice(
      g.EscapedQuoted,
      g.LiteralQuoted,
      atPreludeJavaScript,
      g.Color,
      g.Dimension,
      PageSelector,
      g.Paren,
      g.DottedAtRuleKeyword,
      AtRulePreludeIdentOrFunction
    ),
    children => requireValueNode(children[0])
  );
  const AtRulePreludeValueTerm = node(
    'AtRulePreludeValueTerm',
    oneOrMore(g.AtRulePreludeValueAtom),
    (children) => {
      const values = children.map(requireValueNode);
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );
  const AtRulePreludeValue = node(
    'AtRulePreludeValue',
    oneOrMoreSep(g.AtRulePreludeValueTerm, commaSeparator),
    (children, fields) => {
      const values = children.filter(isValueNode);
      if (values.length === 1) {
        return values[0]!;
      }
      const result = list(values, ',');
      const separators = fields?.separator === undefined
        ? []
        : requireFields(fields, 'separator').map(separator => requireTerminalText(separator.value));
      return separators.length === values.length - 1 ? withValueLayout(result, separators) : result;
    }
  );
  const atPreludeWhitespace = noTrivia(regex(/[ \t\n\r\f]+/));
  const atPreludeComma = noTrivia(literal(','));
  /*
   * A prelude's group, string and `url(…)` keep the CSS base's names; Less's delta is
   * the `@{…}` each may hold (ledger P2). Everything else in them is bytes, a call
   * included, so nothing is computed.
   */
  const atPreludeInterpolation = noTrivia(sequence(g.VariableInterpolation, optional(regex(/\/\/+/))));
  /** A prelude string: its bytes, and each `@{…}` in it. */
  const AtRulePreludeQuoted = node(
    'AtRulePreludeQuoted',
    noTrivia(choice(
      sequence(literal('"'), many(choice(g.VariableInterpolation, g.QuotedDoubleText, literal('@'), literal('$'))), literal('"')),
      sequence(literal('\''), many(choice(g.VariableInterpolation, g.QuotedSingleText, literal('@'), literal('$'))), literal('\''))
    )),
    preludePiecesFrom
  );
  /*
   * A bare `@name` in a group: an error (ledger P7), but the variable in the value of a
   * `(name: value)`, where `g.AtRulePreludeGroup` sets the context. Glued to a name, as
   * in `(http://a@b)`, it is text there. A typed at-keyword (`@media`) is text, as in a
   * custom property's value, and so is every `@name` inside a `{…}`.
   */
  const atPreludeGroupVariable = choice(
    g.CustomAtKeywordText,
    { gate: state => contextOf(state) !== 'at-rule-value' && contextOf(state) !== 'at-rule-braces', combinator: g.BareVariableInterpolation },
    {
      gate: state => contextOf(state) === 'at-rule-value',
      combinator: sequence(peek(regex(/(?<![-\w\u0080-\uffff\\@])@/)), choice(g.IndirectVariableReference, g.VariableReferenceChain))
    }
  );
  /*
   * A group's text, up to what another arm may read. A line comment is
   * `preludeLineComment` in core, so a `)` in it closes nothing; after it, a `/`, `u`
   * or `@` that opened nothing.
   */
  const atPreludeGroupContent = many(choice(
    g.AtRulePreludeGroup,
    g.AtRulePreludeQuoted,
    g.BlockCommentToken,
    atPreludeInterpolation,
    atPreludeGroupVariable,
    g.AtRulePreludeUrl,
    g.AtRulePreludeBraces,
    regex(/(?:\\[\s\S]|[^\\/@uU()[\]{}"'])+|(?<=[ \t\n\r\f,)\]"']|(?<![-\w\u0080-\uffff\\])[([])\/\/[^\n\r]*|\/(?!\*)|[uU@]/)
  ));
  /* The gap around a `(name: value)`'s name; a line comment is `preludeLineComment` in core. */
  const atPreludeGroupGap = many(choice(
    g.BlockCommentToken,
    regex(/[ \t\n\r\f]+|(?<=[ \t\n\r\f,)\]"']|(?<![-\w\u0080-\uffff\\])[([])\/\/[^\n\r]*/)
  ));
  /*
   * The closer of a group: the other one was read as text before it. Naming both leaves
   * an unclosed group to the source's delimiters, which say where it should have closed.
   */
  const atPreludeClose = choice(literal(')'), literal(']'));
  /**
   * A `url(…)` where a token starts, before the group its `(` would open, as
   * `preludeUrlToken` in core defines it. Past a quote it is a function's arguments
   * (css-syntax-3 §4.3.4); past anything else it is text, where no `(` stands
   * (§4.3.6). The opener commits, so an unclosed one is reported in it.
   */
  const AtRulePreludeUrl = node(
    'AtRulePreludeUrl',
    noTrivia(dispatch(
      regex(/(?<![-\w\u0080-\uffff\\])[uU][rR][lL]\([ \t\n\r\f]*/),
      otherwise(sequence(
        routed(),
        choice(
          sequence(g.AtRulePreludeQuoted, atPreludeGroupContent, many(sequence(regex(/[\]}]/), atPreludeGroupContent))),
          many(choice(g.VariableInterpolation, regex(/(?:\\[\s\S]|@(?!\{)|[^()"'@\\])+/)))
        ),
        atPreludeClose
      ))
    )),
    preludePiecesFrom
  );
  /** A `{…}` inside a prelude group. An `@name` in it opens an at-rule, as in any block, so it is text. */
  const AtRulePreludeBraces = node(
    'AtRulePreludeBraces',
    noTrivia(sequence(
      literal('{'),
      withCtx(
        (state: LessParseState | undefined) => ({ ...state, context: 'at-rule-braces' as const }),
        sequence(atPreludeGroupContent, many(sequence(regex(/[)\]]/), atPreludeGroupContent)))
      ),
      literal('}')
    )),
    preludePiecesFrom
  );
  /* The name of a `(name: value)`, which an `@{…}` may stand in. */
  const atPreludeGroupName = sequence(
    choice(g.IdentToken, sequence(optional(literal('-')), atPreludeInterpolation)),
    many(choice(atPreludeInterpolation, regex(/(?:\\[\s\S]|[-\w\u0080-\uffff])+/)))
  );
  /**
   * A `(…)` or `[…]` group in a prelude: its bytes, and each `@{…}` in it. The `:`
   * after a name makes the rest of a `(…)` a declaration value, where a bare `@name`
   * is a variable read (ledger P7). The other kinds of closer are tokens of the group
   * (css-syntax-3 §5.4.8). The opener commits, so an unclosed one is reported in it.
   */
  const AtRulePreludeGroup = node(
    'AtRulePreludeGroup',
    noTrivia(dispatch(
      choice(literal('('), literal('[')),
      when('(', sequence(
        routed(),
        atPreludeGroupGap,
        optional(choice(
          g.AtRulePreludeUrl,
          sequence(
            atPreludeGroupName,
            atPreludeGroupGap,
            optional(sequence(
              literal(':'),
              withCtx(
                (state: LessParseState | undefined) => state?.context === 'at-rule-braces' ? state : { ...state, context: 'at-rule-value' as const },
                atPreludeGroupContent
              )
            ))
          ),
          atPreludeJavaScript
        )),
        atPreludeGroupContent,
        many(sequence(regex(/[\]}]/), atPreludeGroupContent)),
        atPreludeClose
      )),
      when('[', sequence(routed(), atPreludeGroupContent, many(sequence(regex(/[)}]/), atPreludeGroupContent)), atPreludeClose))
    )),
    preludePiecesFrom
  );
  /* What a prelude may hold between its text tokens. */
  const atPreludePiece = choice(
    atPreludeWhitespace,
    atPreludeComma,
    g.AtRulePreludeUrl,
    g.AtRulePreludeGroup,
    g.AtRulePreludeQuoted,
    atPreludeInterpolation,
    g.BareVariableInterpolation
  );
  /* A run of names. It takes a glued `/`, so a `//` in it is not read as a comment. */
  const atPreludeName = noTrivia(regex(/(?:[-\w\u0080-\uffff:]|\/(?!\*))+/));
  /* Any other run of prelude tokens, and an `@` that opened nothing. */
  const atPreludeText = noTrivia(regex(/(?:\\[\s\S]|\/(?!\*)|[^\\/@ \t\n\r\f,;{}()[\]"'])+|@(?!\{)/));
  /*
   * An unknown at-rule's prelude is a permissive token run in which Less
   * evaluates only `@{…}` (ledger P2), so a `@{…}` makes the prelude an
   * interpolation over its bytes. A bare `@name` there is the bare-variable
   * diagnostic (ledger P7), whose advice is that `@{…}` form. A `//` where a token
   * could start is a Less line comment; glued to text or to a `@{…}`, as in `http://a`
   * and `@{scheme}//a`, it is text. A backtick that opens an at-rule's prelude, or
   * follows only names there, is the removed inline JavaScript; any other is text.
   */
  const AtRulePrelude = node(
    'AtRulePrelude',
    parser({ trivia: compoundSelectorTrivia }, sequence(
      many(choice(g.AtRulePreludeUrl, atPreludeComma, atPreludeWhitespace, atPreludeName)),
      optional(choice({ gate: state => contextOf(state) !== 'at-rule-rest', combinator: atPreludeJavaScript })),
      many(choice(atPreludePiece, atPreludeText))
    )),
    atRulePreludeFrom
  );
  /**
   * A prelude that opens with a pseudo-page (`@page :first`), the one colon a generic
   * prelude may open with. The same bytes as a variable declaration that lost its `;`
   * run on into a selector (`@name :value` and then `.b { … }`), so the text past the
   * colon takes no `.`, `#`, `[`, combinator or `&` a selector would, and no `@` after
   * a gap, where the next statement starts.
   */
  const AtRulePseudoPrelude = node(
    'AtRulePrelude',
    parser({ trivia: compoundSelectorTrivia }, sequence(
      token(g.PagePseudoRun),
      many(choice(
        atPreludeWhitespace,
        atPreludeComma,
        g.AtRulePreludeUrl,
        sequence(peek(literal('(')), g.AtRulePreludeGroup),
        g.AtRulePreludeQuoted,
        sequence(peek(regex(/(?<![ \t\n\r\f/])@/)), atPreludeInterpolation),
        noTrivia(regex(/(?:\\[\s\S]|[-\w\u0080-\uffff%:]|(?<=[\w\u0080-\uffff])\.|[+.]\.?\d)+|#[\da-fA-F]{3,8}(?![-\w])/))
      ))
    )),
    atRulePreludeFrom
  );
  // CSS-defined statement at-rules have grammar-owned interpolation forms that
  // the generic at-rule subset intentionally does not accept. Keep the
  // namespace prefix and URI as ordinary typed values; this preserves
  // `@namespace @{prefix} "…"` as typed values rather than the byte prelude a
  // generic at-rule such as `@custom foo@{name};` interpolates.
  // Gating note: `url(` overlaps the URI-only arm with an identifier-prefixed
  // namespace in the analyzer, but the glued `url(` delimiter belongs to
  // `PlainUrl`; dispatching on bare `url` would lose that distinction.
  const NamespacePrelude = node(
    'NamespacePrelude',
    choice(
      g.PlainUrl,
      g.Quoted,
      sequence(
        choice(g.AtRuleInterpolation, g.Keyword),
        choice(g.Quoted, g.PlainUrl)
      )
    ),
    (children) => {
      const values = children.filter(isValueNode);
      const uri = values.at(-1);
      if (uri === undefined) {
        throw new TypeError('Less namespace prelude lost its URI value.');
      }
      return children.length === 1
        ? uri
        : spaced([values[0]!, uri]);
    }
  );
  const atRuleBlockBody = sequence(
    literal('{'),
    g.blockBody,
    literal('}')
  );
  /*
   * The at-rule names Less routes to a TYPED production, in one place. Every
   * name here is defined by the leaf that also matches it positively -- Less's
   * own compiler namespace plus cssSyntax's shared CSS leaves -- so the
   * positive form (`CustomValueAtKeyword`) and the two negative forms below
   * cannot drift. This replaced three hand-spelled copies of the same set.
   *
   * The set is split in two because the statement name and the opaque-block
   * name exclude different halves of it. These three may never take the generic
   * STATEMENT spelling: Less's compiler namespace and `@import` own statement
   * productions of their own, and the conditional group at-keywords have no
   * statement spelling in CSS either (`@media screen;` is a reject in
   * css-parser). One declaration per name; `ReservedAtRuleName` below spells these
   * same leaves flat, because every at-statement pays for its gate.
   */
  const NonStatementAtKeyword = token(noTrivia(choice(
    lessOwnAtKeyword,
    g.ImportAtKeyword,
    g.ConditionalAtKeyword
  )));

  /*
   * `@keyframes` is the fourth typed route, and the only one whose production is
   * BLOCK-only. It therefore belongs in the opaque-block exclusion but NOT in
   * the statement exclusion: CSS pairs this very name with a statement arm
   * (`choice(g.RoutedAtRuleStatement, g.Keyframes)`), so `@keyframes a;` is a
   * plain at-rule statement there. Excluding it here was what made Less the one
   * dialect that refused it.
   */
  const CustomValueAtKeyword = token(noTrivia(choice(
    NonStatementAtKeyword,
    g.KeyframesAtKeyword
  )));
  /*
   * `@charset` is excluded HERE and not from `CustomValueAtKeyword`, because the
   * two negatives mean different things: `CharsetStatement` below is the only
   * STATEMENT route for the name, so the generic statement must not re-admit a
   * prelude that route refused (`@charset url(utf-8);` used to parse for exactly
   * that reason), while `@charset {…}` has no charset reading at all and stays
   * an ordinary opaque at-rule block via `AtRuleName`.
   *
   * A generic at-rule name is the full css-syntax-3 at-keyword, escapes
   * included, so `@media\61 x {…}` is the unknown at-rule `@media\61 x`, as css
   * reads it (P39, P40).
   */
  /** The at-rule names with a statement of their own, which never take the generic statement or call-head reading. */
  const ReservedAtRuleName = token(noTrivia(choice(lessOwnAtKeyword, charsetAtRuleName, g.ImportAtKeyword, g.ConditionalAtKeyword)));
  /* The generic at-rule names with a statement of their own: only a block reads a generic prelude after them. */
  const typedStatementAtRuleName = choice(charsetAtRuleName, namespaceAtRuleName);
  const AtRuleName = token(noTrivia(sequence(
    not(CustomValueAtKeyword),
    not(g.LayerAtKeyword),
    not(typedStatementAtRuleName),
    g.AtIdentifier
  )));
  const opaqueAtRuleBody = noTrivia(sequence(literal('{'), field('opaque', unknownAtRuleBody), literal('}')));
  const genericAtRuleTail = choice(atRuleBlockBody, opaqueAtRuleBody, literal(';'));
  /*
   * A generic at-rule's prelude. Only a pseudo-page may open it with a `:`, and only
   * before a block: any other `@name:` is a variable declaration (ledger P40) that lost
   * its `;`, which is reported at that colon.
   */
  const genericAtRulePrelude = optional(choice(
    sequence(AtRulePseudoPrelude, peek(literal('{'))),
    sequence(not(literal(':')), g.AtRulePrelude)
  ));
  /**
   * `@layer` with a block, and a block after `@charset` or `@namespace`, whose names
   * have a typed statement of their own in `AtRuleStatement`.
   */
  const AtRuleBlock = node(
    'AtRuleBlock',
    choice(
      sequence(
        layerAtRuleName,
        not(noTrivia(literal('('))),
        optional(choice(g.BareVariableInterpolation, g.InterpolatedValue, g.AtRulePreludeValue)),
        atRuleBlockBody
      ),
      sequence(typedStatementAtRuleName, genericAtRulePrelude, choice(atRuleBlockBody, opaqueAtRuleBody))
    ),
    genericAtRuleFrom
  );
  /**
   * Every at-rule with no grammar of its own: its name, its prelude, and the block,
   * opaque block or `;` that the token after the prelude opens. Its name is the last an
   * at-statement can have, so the dispatch commits and a missing `;` is reported there.
   */
  const GenericAtRule = node(
    'AtRuleBlock',
    dispatch(
      g.AtRuleName,
      otherwise(sequence(routed(), genericAtRulePrelude, genericAtRuleTail))
    ),
    genericAtRuleFrom
  );
  /** The block of an at-rule whose prelude opened as a call head (`ReferenceCallOrAtRule`). */
  const AtRuleBlockAfterCall = node(
    'AtRuleBlock',
    atRuleBlockBody,
    (children, _fields, _span, rawChildren) => atRuleBlockTailFrom(children, rawChildren)
  );
  /** The opaque body of the same at-rule, when its body is not a block. */
  const UnknownAtRuleBlockAfterCall = node(
    'UnknownAtRuleBlock',
    opaqueAtRuleBody,
    children => unknownAtRuleBlockTailFrom(children)
  );
  /**
   * `@name (…)`, and any lookups and further calls glued to it, read once as a
   * call head, and the token after it decides, with no second read (ledger P52).
   * `;`, `}` or the end of input leaves a call. An at-keyword leaves a call too:
   * a new statement starts there, so `@d()` then `@media (a) { … }` is two
   * statements. A `{` makes the head an at-rule's prelude. Anything else continues
   * that prelude, which ends at `;`, `{`, `}` or the end of input. A `!` ends the
   * head too, so `@d() !important;` stays the error it was. A name with a statement of
   * its own goes to `ReferenceCall` ahead of this rule, so `(…)` after it stays a call.
   *
   * Arguments a call cannot read, as in `@foo (a > b) { … }`, fail the head and
   * reach `AtRuleBlock` as they always did. The node keeps the `VarCall` label a
   * call has always had; lint reads an at-rule form from its children.
   */
  const ReferenceCallOrAtRule = node(
    'VarCall',
    sequence(
      referenceCallHead,
      optional(choice(
        literal(';'),
        sequence(
          not(regex(/@(?!\{)|[}!]|$/)),
          withCtx((state: LessParseState | undefined) => ({ ...state, context: 'at-rule-rest' as const }), g.AtRulePrelude),
          optional(choice(AtRuleBlockAfterCall, UnknownAtRuleBlockAfterCall, literal(';')))
        )
      ))
    ),
    (children, _fields, span, rawChildren, _triviaLog, state) => {
      const name = requireSupportedVariableName(children[1], span.start, span.start + variableNameText(children[1]).length + 1);
      return atRuleAfterReferenceCall(children, rawChildren, span, state)
        ?? withSourceSpan(referenceWithTails(variableReference(name, 'scoped'), `@${name}`, children.filter(isReferenceTailFact)), span);
    }
  );
  /**
   * `@custom-selector :--name …`: a CSS at-rule whose prelude opens with a colon
   * (css-extensions-1 §2), so with the colon apart from the name it is the at-rule.
   * A glued `@custom-selector: …` is a variable, and any other at-rule name that a
   * ` :` follows stays one too (`@name :value;`). Past the colon nothing here can
   * fail back to the variable reading, which would print nothing.
   */
  const CustomSelectorAtRule = node(
    'AtRuleStatement',
    sequence(
      noTrivia(sequence(word('@custom-selector', IDENT_BOUNDARY, { caseInsensitive: true }), not(literal(':')))),
      peek(literal(':')),
      g.AtRulePrelude,
      optional(genericAtRuleTail)
    ),
    genericAtRuleFrom
  );
  /*
   * CSS @charset is a single static token. Less 4 interpolated inside it, but
   * Less 5 deliberately rejects that legacy form. Recognize the authored form
   * here so the public diagnostic carries its exact grammar span instead of
   * falling through the root repetition as generic trailing input.
   *
   * This is the CSS base's `@charset` statement term for term — the
   * `<string>`-only prelude of css-syntax-3 §3.2, the `expect` that names what
   * was wanted on the same atom, the refused bytes consumed so the refusal is a
   * located error rather than a document-level one. It is spelled out rather
   * than inheriting `g.CharsetStatement` for ONE reason: an interpolated prelude
   * is rejected with the WHOLE STATEMENT's span (`parse/dynamic-charset` reports
   * at column 1), and only the rule that spans the statement can raise it.
   *
   * `peek(';')` leads the recovery choice because an ACCEPTED prelude ends at
   * the `;` and has nothing to recover: without it a well-formed `@charset`
   * carries an empty `AtRulePrelude` node through the CST.
   *
   * `g.InterpolatedValue` precedes the opaque prelude because a dynamic
   * prelude is a SETTLED case with an error of its own: recognized as the
   * interpolation it is, it reaches the reducer as one and routes
   * `@charset @{encoding};` to `parse/dynamic-charset` instead of the generic
   * refusal it used to get.
   */
  const CharsetStatement = node(
    'AtRuleStatement',
    sequence(
      charsetAtRuleName,
      expect(
        sequence(
          g.Quoted,
          peek(literal(';'))
        ),
        '@charset quoted string'
      ),
      choice(
        peek(literal(';')),
        g.InterpolatedValue,
        g.AtRulePrelude
      ),
      literal(';')
    ),
    (children, _fields, span) => {
      const prelude = children.find(isValueNode);
      if (prelude?.type === 'Interpolation' || (prelude?.type === 'Quoted' && prelude.interp !== null)) {
        throw new LessDynamicCharsetError(span.start, span.end);
      }
      return atRuleStatement(requireToken(children[0]).value, prelude ?? null);
    }
  );
  const AtRuleStatement: Combinator<AtRuleStatement> = choice(
    CharsetStatement,
    node(
      'AtRuleStatement',
      dispatch(
        token(noTrivia(choice(namespaceAtRuleName, layerAtRuleName, g.KeyframesAtKeyword))),
        caseOf('@namespace', sequence(routed(), g.NamespacePrelude, literal(';'))),
        caseOf(
          '@layer',
          sequence(
            routed(),
            not(noTrivia(literal('('))),
            optional(choice(g.BareVariableInterpolation, g.InterpolatedValue, g.AtRulePreludeValue)),
            literal(';')
          )
        ),
        otherwise(sequence(routed(), not(literal(':')), g.AtRulePrelude, literal(';')))
      ),
      (children) => {
        const routedChildren = children.flatMap(child => Array.isArray(child) ? child : [child]);
        return atRuleStatement(requireToken(routedChildren[0]).value, routedChildren.find(isValueNode) ?? null);
      }
    )
  );
  /*
   * Deliberate exception to composing the CSS base's `TypedNthPseudoArgument`:
   * the `<an+b>` is the CSS `AnPlusB` slot, but the `of S` list is Less's
   * pseudo-argument selector, where the CSS arm reads `g.SelectorList` — Less's
   * RULESET list — and a `//` comment is trivia here, where the CSS arm's
   * padding is CSS's.
   */
  const NthPseudoArgument = node(
    'NthChildArgument',
    sequence(
      g.AnPlusB,
      optional(sequence(g.NthOfKeyword, parser({ trivia: staticSelectorTrivia }, g.PseudoArgumentSelector)))
    ),
    children => nthArgument(children.find(isAnPlusB)!, children.find(isSelectorList) ?? null)
  );
  /* An `:nth-*()` pseudo keeps its `An+B` (and `of S` list) structured; core spells it, unspaced (ledger F2). */
  const NthPseudoSelector: Combinator<SimpleToken> = choice(
    node(
      'NthChildPseudo',
      parser({ trivia: staticSelectorTrivia }, sequence(
        token(noTrivia(sequence(pseudoDelimiter, g.NthChildPseudoSelectorName, literal('(')))),
        g.NthPseudoArgument,
        literal(')')
      )),
      children => requireStructuredPseudo(requireToken(children[0]).value, children[1])
    ),
    node(
      'NthTypePseudo',
      parser({ trivia: staticSelectorTrivia }, sequence(
        token(noTrivia(sequence(pseudoDelimiter, g.NthTypePseudoSelectorName, literal('(')))),
        g.AnPlusB,
        literal(')')
      )),
      children => requireStructuredPseudo(requireToken(children[0]).value, nthArgument(children.find(isAnPlusB)!))
    )
  );
  // Less permits a variable interpolation as an An+B argument (`:nth-child(@{n})`).
  // Keep the pseudo delimiter/name, variable reference, and closing delimiter as
  // typed interpolation segments; no raw selector recovery or second parse is
  // needed when the value is substituted during evaluation.
  const InterpolatedNthPseudo = node(
    'InterpolatedNthPseudo',
    parser({ trivia: staticSelectorTrivia }, sequence(
      token(noTrivia(sequence(pseudoDelimiter, choice(g.NthChildPseudoSelectorName, g.NthTypePseudoSelectorName), literal('(')))),
      g.VariableInterpolation,
      literal(')')
    )),
    (children) => {
      const open = requireTerminalText(children[0]);
      const interpolationFact = requireInterpolationFact(children[1]);
      return interpolatedSimpleSelector(interpolation([
        { lit: open },
        { ref: interpolationFact.ref, unquote: true },
        { lit: ')' }
      ]));
    }
  );
  const extendPseudoNameOpen = parser(
    { trivia: staticSelectorTrivia },
    token(noTrivia(sequence(lessCaseWord('extend'), literal('('))))
  );
  /*
   * A functional pseudo's ARGUMENT may be interpolated (`:lang(@{lang})`,
   * `:nth-child(@{n} of .a)`), which no static argument grammar can recognize
   * because the argument's bytes do not exist until evaluation. Keep it
   * structural: the whole atom becomes one Interpolation-backed SimpleSelector
   * holding typed literal/ref parts, exactly like the interpolated nth and name
   * pseudos. The parser never joins it into text and never re-scans the span.
   * At least one interpolation is required, so a fully static argument stays on
   * the PseudoSelector route it already had. Whitespace is part of the literal
   * chunks, as in its routed twin, so `@{n} of` keeps its space.
   */
  const InterpolatedArgumentPseudo = node(
    'InterpolatedArgumentPseudo',
    sequence(
      token(noTrivia(sequence(
        pseudoDelimiter,
        not(extendPseudoNameOpen),
        g.LessIdentifier,
        literal('(')
      ))),
      many(staticPseudoChunk),
      g.VariableInterpolation,
      many(choice(g.VariableInterpolation, staticPseudoChunk)),
      literal(')')
    ),
    (children) => {
      const open = requireTerminalText(children[0]);
      const parts = interpolationPartsFrom(children.slice(1, -1), true, open);
      parts.push({ lit: ')' });
      return interpolatedSimpleSelector(interpolation(parts));
    }
  );
  const pseudoArgumentInner = choice(g.PseudoArgumentGroup, g.LiteralQuoted, staticPseudoChunk);
  const PseudoArgumentGroup = node(
    'PseudoArgumentGroup',
    parser({ trivia: staticSelectorTrivia }, choice(
      sequence(literal('('), many(g.pseudoArgumentInner), literal(')')),
      sequence(literal('['), many(g.pseudoArgumentInner), literal(']'))
    )),
    (children, _fields, _span, _rawChildren, triviaLog) => staticTextWithTriviaGaps(children, triviaLog)
  );
  const PseudoArgumentText = node(
    'PseudoArgumentText',
    parser({ trivia: staticSelectorTrivia }, oneOrMore(g.pseudoArgumentInner)),
    (children, _fields, _span, _rawChildren, triviaLog) => staticTextWithTriviaGaps(children, triviaLog)
  );
  // A functional pseudo's static selector argument is the same recursive
  // selector grammar as a rule header. `rules()` names the cycle at macro
  // lowering (`pseudo argument -> selector -> compound -> pseudo`), so this
  // retains structural selector facts without a text scanner or a reparse.
  // Keep it local, like CSS's generic pseudo argument: it is an implementation
  // component of the public pseudo production, not a second parser API.
  // Retain the parsed `SelectorList` rather than collapsing it to text. A
  // whitelisted selector-function pseudo (`:not`/`:has`/…) keeps it as structured
  // `args`; `PseudoSelector` joins the opaque `:global`/`:local`
  // fallback via `selectorBranchCanonical`. The parser never bakes the inline
  // `:is(a, b)` spelling — core serialization owns that.
  const pseudoSelectorArgument = node(
    'PseudoSelectorArgument',
    parser({ trivia: staticSelectorTrivia }, g.PseudoArgumentSelector),
    children => requireSelectorList(children[0])
  );
  // This selector family is private to functional pseudo arguments.  A block
  // comment immediately between two simple selectors is lexical trivia, not a
  // descendant relation (`.a/*x*/.b` is one compound); actual whitespace still
  // belongs to the complex-tail descendant boundary.
  const PseudoArgumentCompound = node(
    'PseudoArgumentCompound',
    parser(
      { trivia: compoundSelectorTrivia },
      oneOrMore(choice(g.NamespaceTypeSelector, staticSimpleSelector, staticAmpersand, g.PseudoSelector, g.NthPseudoSelector, g.AttributeSelector))
    ),
    compoundFromChildren
  );
  // This selector family is private to functional pseudo arguments.  Its tail
  // admits Less selector trivia immediately before the next compound, so
  // `.a /* note */ > /* note */ .b` remains one structured complex selector.
  // The ordinary outer selector folds its combinator tail inline (there is no
  // `ComplexTail` node), and its no-trivia compound boundary is intentionally
  // unchanged.
  const PseudoArgumentComplex = node(
    'PseudoArgumentComplex',
    sequence(
      optional(relativeSelectorCombinator),
      g.PseudoArgumentCompound,
      many(sequence(
        not(whenGuardAhead),
        optional(staticCombinator),
        parser({ trivia: staticSelectorTrivia }, g.PseudoArgumentCompound)
      ))
    ),
    (children) => {
      const first = children[0];
      const leading = (isLessTerminalText(first, '>') || isLessTerminalText(first, '+') || isLessTerminalText(first, '~')) ? first : undefined;
      const branch = selectorBranchFrom(children, leading === undefined ? 0 : 1);
      return leading === undefined ? branch : relativeSelector(requireCombinator(leading), branchSegments(branch));
    }
  );
  const PseudoArgumentSelectorTail = node(
    'PseudoArgumentSelectorTail',
    sequence(literal(','), parser({ trivia: staticSelectorTrivia }, g.PseudoArgumentComplex)),
    children => requireSelectorBranch(children[1])
  );
  const PseudoArgumentSelector = node(
    'PseudoArgumentSelector',
    sequence(g.PseudoArgumentComplex, many(g.PseudoArgumentSelectorTail)),
    children => selist(...selectorBranchesFrom(children))
  );
  /*
   * `selector(<selector-list>)` in value position is a selector capture (owner
   * 2026-10-16, DESIGN-DECISIONS P49): `IdentifierOrFunction` routes the
   * `selector(` opener here, and its argument is the strict selector pseudos'
   * `pseudoSelectorArgument`, read as `pseudoSelectorRouted` reads it: the
   * padding before `)` is the argument's. It is a selector-valued Less value,
   * not a text capture: the selector grammar owns every branch boundary and the
   * AST keeps the canonical branches for selector interpolation.
   *
   * Where the list cannot start or cannot continue (`selector()`,
   * `selector(1px)`, `selector(@x)`), the rest of the argument is read to `)`
   * as `InvalidSelectorCaptureArgument` and reported, and the parse carries on
   * (P45).
   */
  const InvalidSelectorCaptureArgument = node(
    'InvalidSelectorCaptureArgument',
    selectorCaptureRest,
    children => scannedLeaf(children)
  );
  /*
   * A capture's routed opener and argument, which a selector pseudo inside the
   * capture reads too (`capturedPseudoRouted`): the selector list as far as it
   * goes, then any rest to `)`.
   */
  const capturedArgument = sequence(routed(), parser({ trivia: staticSelectorTrivia }, sequence(
    optional(pseudoSelectorArgument),
    optional(InvalidSelectorCaptureArgument),
    literal(')')
  )));
  /*
   * The capture's state is derived once on entry and read by its reducer, so
   * a selector pseudo in the argument can record what it could not read.
   */
  const SelectorCapture = withCtx(
    (state: LessParseState | undefined) => ({ ...state, selectorCapture: {} }),
    node(
      'SelectorCapture',
      capturedArgument,
      (children, _fields, span, _rawChildren, _triviaLog, state) => selectorCaptureFrom(children, span, state)
    )
  );
  const pseudoOpen = token(noTrivia(sequence(
    regex(/::?(?![ \t\n\r\f])/),
    not(extendPseudoNameOpen),
    not(g.NthPseudoSelectorName),
    // The CSS base's opener, so a name may start `--`: `:--heading` (css-extensions-1 `<custom-selector>`).
    g.identOrFunction
  )));
  /*
   * The padding before the `)` is the argument's (`:is( .b )`), not a
   * descendant combinator, so the close is read under the argument's trivia.
   */
  const pseudoSelectorRouted = node(
    'PseudoSelector',
    sequence(routed(), parser({ trivia: staticSelectorTrivia }, sequence(pseudoSelectorArgument, literal(')')))),
    children => staticSelectorPseudoFrom(
      requireToken(children[0]).value.slice(0, -1),
      children[1]
    )
  );
  /*
   * The CSS base's rest of a `:is()` / `:where()` item, reading Less's `@{…}`
   * there as a selector does, so it evaluates in a kept item.
   */
  const ForgivingSelectorRest = node(
    'ForgivingSelectorRest',
    sequence(
      not(choice(literal(','), literal(')'))),
      oneOrMore(choice(
        g.VariableInterpolation,
        sequence(
          not(choice(literal(','), literal(')'), literal('@{'))),
          scanTo(choice(literal(','), literal(')'), literal('@{')), { skip: [balanced('(', ')'), balanced('[', ']'), balanced('{', '}')] })
        )
      ))
    ),
    children => forgivingSelectorRest(children.map(child => isInterpolationFact(child) ? interpolation([{ ref: child.ref, unquote: true }]) : child))
  );
  /*
   * `:is()` / `:where()`: the CSS base's forgiving selector list, whose items
   * are Less selectors, interpolation and all; one that is not a selector is
   * kept as written, in a capture too.
   */
  const forgivingPseudoRouted = node(
    'PseudoSelector',
    sequence(routed(), parser({ trivia: staticSelectorTrivia }, sequence(g.ForgivingSelectorList, literal(')')))),
    children => staticSelectorPseudoFrom(
      requireToken(children[0]).value.slice(0, -1),
      children[1]
    )
  );
  /*
   * Inside a capture, a selector pseudo with a strict argument reads it as the
   * capture does, so a non-selector or interpolated argument
   * (`selector(.a:not(@{t}))`) is recovered where it stands and reported by
   * the capture (P45).
   */
  const capturedPseudoRouted = node(
    'PseudoSelector',
    capturedArgument,
    (children, _fields, span, _rawChildren, _triviaLog, state) => capturedPseudoFrom(children, span, state)
  );
  const interpolatedArgumentPseudoRouted = node(
    'InterpolatedArgumentPseudo',
    sequence(
      routed(),
      many(staticPseudoChunk),
      g.VariableInterpolation,
      many(choice(g.VariableInterpolation, staticPseudoChunk)),
      literal(')')
    ),
    (children) => {
      const open = requireToken(children[0]).value;
      const parts = interpolationPartsFrom(children.slice(1, -1), true, open);
      parts.push({ lit: ')' });
      return interpolatedSimpleSelector(interpolation(parts));
    }
  );
  const staticNonSelectorPseudoRouted = node(
    'GenericPseudo',
    sequence(routed(), g.PseudoArgumentText, literal(')')),
    children => staticNonSelectorPseudoFrom(
      requireToken(children[0]).value.slice(0, -1),
      requireString(children[1])
    )
  );
  /*
   * `:lang()` / `:dir()`: the CSS base's structured arguments, which own the
   * padding inside the parens. A bare interpolated argument (`:lang(@{lang})`)
   * is not one, and stays the interpolated pseudo.
   */
  const langPseudoRouted = node(
    'LangPseudo',
    sequence(routed(), g.LangPseudoArgument, literal(')')),
    children => requireStructuredPseudo(requireToken(children[0]).value, children[1])
  );

  /* `:dir( <ident> )`, the CSS base's argument. */
  const dirPseudoRouted = node(
    'DirPseudo',
    sequence(routed(), g.DirPseudoArgument, literal(')')),
    children => requireStructuredPseudo(requireToken(children[0]).value, children[1])
  );
  const staticBarePseudoRouted = node(
    'GenericPseudo',
    routed(),
    children => staticNonSelectorPseudoFrom(requireToken(children[0]).value, null)
  );
  const pseudo = dispatch(
    pseudoOpen,
    caseOf([':is(', '::is(', ':where(', '::where('], forgivingPseudoRouted),
    caseOf(
      [':not(', '::not(', ':has(', '::has(', ':matches(', '::matches(', ':host(', '::host(', ':host-context(', '::host-context(', ':slotted(', '::slotted(', ':global(', '::global(', ':local(', '::local('],
      choice(
        { gate: state => selectorCaptureOfState(state) !== undefined, combinator: capturedPseudoRouted },
        pseudoSelectorRouted,
        interpolatedArgumentPseudoRouted
      )
    ),
    caseOf(':lang(', choice(langPseudoRouted, interpolatedArgumentPseudoRouted)),
    caseOf(':dir(', choice(dirPseudoRouted, interpolatedArgumentPseudoRouted)),
    when(
      endsWith('('),
      choice(interpolatedArgumentPseudoRouted, staticNonSelectorPseudoRouted)
    ),
    otherwise(staticBarePseudoRouted)
  );
  // `:extend(...)` is an inline-extend production, not a pseudo. Like ordinary
  // function openers, every pseudo-function opener is glued, so
  // `:extend /*...*/ (` must not fall through as a generic pseudo or reparsed
  // selector surface.
  const staticPseudoDispatch = dispatch(
    pseudoOpen,
    caseOf([':is(', '::is(', ':where(', '::where('], forgivingPseudoRouted),
    caseOf(
      [':not(', '::not(', ':has(', '::has(', ':matches(', '::matches(', ':host(', '::host(', ':host-context(', '::host-context(', ':slotted(', '::slotted(', ':global(', '::global(', ':local(', '::local('],
      choice(
        { gate: state => selectorCaptureOfState(state) !== undefined, combinator: capturedPseudoRouted },
        pseudoSelectorRouted
      )
    ),
    caseOf(':lang(', langPseudoRouted),
    caseOf(':dir(', dirPseudoRouted),
    when(
      endsWith('('),
      staticNonSelectorPseudoRouted
    ),
    otherwise(staticBarePseudoRouted)
  );
  const PseudoSelector = node(
    'PseudoSelector',
    staticPseudoDispatch,
    children => children.find(isSimpleToken)!
  );
  // A Less pseudo name may itself be interpolated (`:@{pseudo}` / `::@{pseudo}`)
  // and remains one interpolation-backed selector atom. Keep the delimiter and
  // interpolation structural so evaluation can substitute the name without a
  // selector-string reparse.
  const InterpolatedPseudo = node(
    'InterpolatedPseudo',
    noTrivia(sequence(pseudoDelimiter, g.VariableInterpolation)),
    (children) => {
      const delimiter = requireTerminalText(children[0]);
      const interpolationFact = requireInterpolationFact(children[1]);
      return interpolatedSimpleSelector(interpolation([
        { lit: delimiter },
        { ref: interpolationFact.ref, unquote: true }
      ]));
    }
  );
  /*
   * The css `ns|E` type selector (selectors-4 §5.1) over css's own
   * `AttributeNamespace` prefix; Less adds one slot, a prefix written as an
   * interpolation (`@{ns}|a`), which stays one simple: an interpolation with
   * its `|E` as literal text.
   */
  const NamespaceTypeSelector = node(
    'NamespaceTypeSelector',
    sequence(
      choice(g.AttributeNamespace, noTrivia(sequence(g.VariableInterpolation, literal('|')))),
      choice(staticIdentifier, literal('*'))
    ),
    children => children.some(isInterpolationFact)
      ? interpolatedSimpleSelector(interpolation(interpolationPartsFrom(children, true)))
      : simpleSelector(children.map(requireTerminalText).join(''))
  );
  // Less's attribute name/value interpolation is one complete selector token.
  // Keep every literal delimiter and every interpolation reference (`@{…}` and
  // `${…}`) as an `Interpolation` part rather than recovering the bracket text
  // after parsing. Dynamic pseudos and extend headers remain separate, rejected forms.
  // Attribute name and value interpolation share one grammar body; the reducers
  // differ only by whether each reference part is unquoted (name) or kept quoted
  // (value, so `[data=@{value}]` retains its source spelling).
  const attributeInterpolationTokenBody = noTrivia(sequence(
    optional(choice(g.InterpolatedValueStart, g.InterpolatedValueDash)),
    g.Interpolation,
    many(g.interpolatedValueTail)
  ));
  const InterpolatedAttributeToken = node(
    'InterpolatedAttributeToken',
    attributeInterpolationTokenBody,
    children => interpolation(interpolationPartsFrom(children, true))
  );
  const InterpolatedAttributeValueToken = node(
    'InterpolatedAttributeValueToken',
    attributeInterpolationTokenBody,
    children => interpolation(interpolationPartsFrom(children, false))
  );
  const InterpolatedAttributeQuoted = node(
    'InterpolatedAttributeQuoted',
    choice(
      noTrivia(sequence(literal('"'), many(choice(g.VariableInterpolation, g.QuotedDoubleText, literal('@'), literal('$'))), literal('"'))),
      noTrivia(sequence(literal('\''), many(choice(g.VariableInterpolation, g.QuotedSingleText, literal('@'), literal('$'))), literal('\'')))
    ),
    children => interpolation(interpolationPartsFrom(children, true))
  );
  /*
   * Inside `[` … `]` whitespace is trivia, exactly as it is in the CSS base.
   * selectors-4 §6 puts optional whitespace on both sides of the matcher and
   * before the modifier, so `[data-x = y i]` is valid CSS and every superset
   * must accept it, as it accepts the tight `[a="x"i]`. The separation of the
   * unquoted value from the modifier is carried by ident tokenization —
   * `[a=yi]` is one greedy `staticIdentifier`, `[a=y i]` is two. The `[` is
   * the bracket block's first token, so the block reads trivia only AFTER it
   * (`[ ns|x]`, as in the CSS base); what precedes it is the ambient compound
   * trivia's, so a comment before it still joins one compound and `a [b]`
   * stays a descendant relation. The namespace prefix is the CSS base's own
   * `AttributeNamespace` terminal. This is the
   * CSS base's frame and reduction (`attributeSelectorFrom`, authored
   * whitespace kept — ledger O7) over Less's static slots: Less's `Identifier`
   * is a routed value-position rule, so the inherited frame cannot read it
   * here.
   */
  const AttributeSelector = node(
    'AttributeSelector',
    parser(
      { trivia: staticSelectorTrivia },
      sequence(
        literal('['),
        optional(g.AttributeNamespace),
        staticIdentifier,
        optional(sequence(
          g.AttributeOperator,
          choice(staticIdentifier, g.LiteralQuoted),
          optional(g.AttributeModifier)
        )),
        literal(']')
      )
    ),
    (children, _fields, _span, _rawChildren, triviaLog) => attributeSelectorFrom(children, triviaLog)
  );
  /*
   * The interpolated form reads its interior under the same trivia as the
   * static one, so it keeps the same authored whitespace and accepts the same
   * tight modifier (ledger O7).
   */
  const InterpolatedAttributeSelector = node(
    'InterpolatedAttributeSelector',
    parser(
      { trivia: staticSelectorTrivia },
      sequence(
        literal('['),
        choice(
          sequence(
            optional(g.AttributeNamespace),
            g.InterpolatedAttributeToken,
            optional(sequence(
              g.AttributeOperator,
              choice(g.InterpolatedAttributeValueToken, g.InterpolatedAttributeQuoted, g.LessIdentifier, g.LiteralQuoted),
              optional(g.AttributeModifier)
            ))
          ),
          sequence(
            optional(g.AttributeNamespace),
            staticIdentifier,
            g.AttributeOperator,
            choice(g.InterpolatedAttributeValueToken, g.InterpolatedAttributeQuoted),
            optional(g.AttributeModifier)
          )
        ),
        literal(']')
      )
    ),
    (children, _fields, _span, _rawChildren, triviaLog) => {
      const parts: Interpolation['parts'] = [];
      for (const child of withTriviaGaps(children, triviaLog)) {
        if (isInterp(child)) {
          for (const part of child.parts) {
            if ('lit' in part) {
              appendInterpolationLiteral(parts, part.lit);
            } else {
              parts.push(part);
            }
          }
        } else if (typeof child === 'string') {
          appendInterpolationLiteral(parts, child);
        } else {
          appendInterpolationLiteral(parts, requireToken(child).value);
        }
      }
      return interpolatedSimpleSelector(interpolation(parts));
    }
  );
  const BareInterpolatedSelector = node(
    'BareInterpolatedSelector',
    sequence(g.VariableInterpolation, bareInterpolatedSelectorEnd),
    (children) => {
      const fact = requireInterpolationFact(children[0]);
      return interpolatedSimpleSelector(interpolation([{ ref: fact.ref, unquote: true }]));
    }
  );
  // Adjacent selector interpolations are one compound simple, not two selector
  // branches. Keep this arm separate from literal suffixes so Parseman's
  // generated choice commits on the second `@{…}` without treating it as a
  // static selector-tail byte sequence.
  const AdjacentInterpolatedSelector = node(
    'AdjacentInterpolatedSelector',
    noTrivia(sequence(g.VariableInterpolation, oneOrMore(g.VariableInterpolation))),
    children => interpolatedSimpleSelector(interpolation(interpolationPartsFrom(children, true)))
  );
  // A bare interpolation may be followed by a glued selector simple, such as
  // `@{base}.bbb`. Keep that suffix as an interpolation literal segment rather
  // than recovering a completed selector string after parse.
  const BareInterpolatedSelectorWithSuffix = node(
    'BareInterpolatedSelectorWithSuffix',
    noTrivia(sequence(g.VariableInterpolation, oneOrMore(choice(interpolatedSelectorTail, staticSimpleSelector)))),
    children => interpolatedSimpleSelector(interpolation(interpolationPartsFrom(children, true)))
  );
  /** An interpolation and the name text and interpolations glued after it: a selector simple after its `.`, `#` or `&`. */
  const interpolatedSelectorRest = sequence(
    g.VariableInterpolation,
    many(choice(interpolatedSelectorTail, g.VariableInterpolation))
  );
  /**
   * A class or id simple selector, which Less may interpolate (`.b`,
   * `.b-@{n}`, `#@{id}`). The name is read once: a plain `.b` is the one token
   * the node collapses to, and a glued `@{` continues the same simple. A bare
   * `.` or `#` is a simple only with an interpolation after it.
   */
  const InterpolatedSimpleSelector = node(
    'InterpolatedSimpleSelector',
    noTrivia(choice(
      sequence(mixinName, optional(interpolatedSelectorRest)),
      sequence(choice(literal('.'), literal('#')), interpolatedSelectorRest)
    )),
    children => interpolatedSimpleSelector(interpolation(interpolationPartsFrom(children, true))),
    { collapse: true }
  );
  // `&` plus a glued Less interpolation is one parent-suffix selector token,
  // not a static parent selector followed by a second compound member. The
  // existing Interpolation-backed SimpleSelector is its complete canonical model.
  const InterpolatedParentSuffix = node(
    'InterpolatedParentSuffix',
    noTrivia(sequence(staticAmpersand, interpolatedSelectorRest)),
    children => interpolatedSimpleSelector(interpolation(interpolationPartsFrom(children, true)))
  );
  const compoundSimple = choice(
    g.InterpolatedParentSuffix,
    g.InterpolatedSimpleSelector,
    g.AdjacentInterpolatedSelector,
    g.BareInterpolatedSelectorWithSuffix,
    g.BareInterpolatedSelector,
    g.NamespaceTypeSelector,
    staticSimpleSelector,
    staticAmpersand,
    // Generic and selector pseudos (`:hover`, `::before`, `:not(...)`) dominate
    // real selectors; the two nth arms and the interpolated-name arm are rare.
    // PseudoSelector carries the generic/selector case and is name-set
    // disjoint from the other three — its NonSelectorPseudo `not(nth-name)` /
    // `not(selector-name)` guards and its SelectorPseudo name regex mean it can
    // never match an nth pseudo or an interpolated-name pseudo (`:@{n}`). So
    // trying it first lets the common pseudo commit on the first arm instead of
    // paying four failed `::?`+name re-scans through the nth/interp arms, while a
    // rare nth/interp pseudo still falls through to its arm with output and PEG
    // priority unchanged.
    pseudo,
    g.InterpolatedNthPseudo,
    g.NthPseudoSelector,
    g.InterpolatedArgumentPseudo,
    g.InterpolatedPseudo,
    g.AttributeSelector,
    g.InterpolatedAttributeSelector
  );
  /*
   * Statement-position class/id starts share their parsed selector prefix with
   * mixin paths. `(` and `;` later select the mixin tails; selector punctuation
   * continues from this same branch. The first simple is deliberately the
   * class/id-only mixin name, while the rest of the compound and complex path
   * retain the ordinary selector productions and their exact AST structure.
   */
  const ClassIdCompound = node(
    'CompoundSelector',
    parser({ trivia: compoundSelectorTrivia }, sequence(mixinName, many(compoundSimple))),
    compoundFromChildren
  );
  const ClassIdSelectorPrefix = node(
    'SelectorBranch',
    sequence(
      ClassIdCompound,
      many(sequence(not(whenGuardAhead), optional(staticCombinator), g.CompoundSelector))
    ),
    (children, _fields, span): SelectorBranchFact => ({
      fact: 'selectorBranch',
      selector: withSourceSpan(selectorBranchFrom(children, 0), span),
      extensions: NO_EXTENSIONS
    })
  );
  const CompoundSelector: Combinator<SelectorTerm> = node(
    'CompoundSelector',
    // Production's CompoundSelector is a run of adjacent simple selectors.
    // Keep that same structural distinction here: `.a#id` is one CompoundSelector with
    // two SimpleSelector children, not a recovered selector string. Static pseudos use
    // the same canonical SimpleSelector representation. The exact shared An+B terminal
    // is also direct; arbitrary pseudo arguments, attributes, and interpolation
    // remain outside this slice until their own typed payloads have reductions.
    // The functional form precedes its no-argument prefix so ordered choice does
    // not commit `:nth-child` before seeing the opening parenthesis.
    parser({ trivia: compoundSelectorTrivia }, oneOrMore(compoundSimple)),
    compoundFromChildren
  );
  const ComplexSelector = node(
    'ComplexSelector',
    sequence(
      g.CompoundSelector,
      many(sequence(not(whenGuardAhead), optional(staticCombinator), g.CompoundSelector))
    ),
    (children, _fields, span) => withSourceSpan(selectorBranchFrom(children, 0), span)
  );
  const RelativeSelector = node(
    'RelativeSelector',
    sequence(
      optional(relativeSelectorCombinator),
      g.ComplexSelector
    ),
    (children, _fields, span) => {
      // The leading combinator when one is written, then the branch.
      const branch = requireSelectorBranch(children[children.length - 1]);
      const leading = children.length === 1 ? undefined : children[0];
      return withSourceSpan(leading === undefined ? branch : relativeSelector(requireCombinator(leading), branchSegments(branch)), span);
    }
  );
  const SelectorList = node(
    'SelectorList',
    parser({ trivia: outerSelectorTrivia }, oneOrMoreSep(g.ComplexSelector, literal(','))),
    (children, _fields, span) => withSourceSpan(selist(...selectorBranchesFrom(children)), span)
  );
  const extendAllFlag = regex(/!?all(?![-_a-zA-Z0-9\u0080-\uffff\\])/i);

  /* The target's `all` flag next, ending it (before its `,` or `)`): a selector compound never takes it. */
  const extendAllFlagAhead = regex(/[ \t\n\r\f]*!?all(?=[ \t\n\r\f]*(?:,|\)))/i);
  const InlineExtendSubjectCompound = node(
    'InlineExtendSubjectCompound',
    parser(
      { trivia: compoundSelectorTrivia },
      oneOrMore(choice(g.NamespaceTypeSelector, staticSimpleSelector, staticAmpersand, pseudo, g.NthPseudoSelector, g.AttributeSelector))
    ),
    compoundFromChildren
  );
  const InlineExtendSubjectComplexTail = node(
    'InlineExtendSubjectComplexTail',
    sequence(optional(staticCombinator), InlineExtendSubjectCompound),
    combinatorTailReducer
  );
  const ExtendComplex = node(
    'ComplexSelector',
    sequence(
      InlineExtendSubjectCompound,
      many(sequence(not(extendAllFlagAhead), InlineExtendSubjectComplexTail))
    ),
    (children, _fields, span) => withSourceSpan(selectorBranchFrom(children, 0), span)
  );
  const ExtendTargetComplex = node(
    'ComplexSelector',
    sequence(
      // An extend target can carry a typed selector interpolation, unlike its
      // inline subject. Keep `.@{name}` in the AST rather than rescanning it.
      g.CompoundSelector,
      many(sequence(
        not(extendAllFlagAhead),
        optional(staticCombinator),
        g.CompoundSelector
      ))
    ),
    (children, _fields, span) => withSourceSpan(selectorBranchFrom(children, 0), span)
  );
  const ExtendTarget = node(
    'ExtendTarget',
    sequence(ExtendTargetComplex, optional(extendAllFlag)),
    (children): ExtendTargetListFact => {
      // The target, then its `all` flag when one is written.
      const flag = children[1];
      return {
        fact: 'extendTarget',
        target: selist(requireSelectorBranch(children[0])),
        partial: isLessKeyword(flag, 'all') || isLessKeyword(flag, '!all'),
        wholeList: isLessKeyword(flag, '!all')
      };
    }
  );

  /*
   * Owner 2026-10-09, verbatim: "`all` only applies to target right before,
   * `!all` is supposed to apply to the entire seletor list". So `!all` on any
   * target makes every target of this `:extend(…)` a partial match, and `all`
   * only its own.
   */
  const ExtendPseudo = node(
    'ExtendPseudo',
    sequence(
      noTrivia(sequence(literal(':'), literal('extend'), literal('('))),
      oneOrMoreSep(
        g.ExtendTarget,
        literal(',')
      ),
      literal(')')
    ),
    (children) => {
      const targets = children.filter(isExtendTargetListFact);
      const wholeList = targets.some(target => target.wholeList);
      return { fact: 'extendTargets', targets: targets.map(target => ({ target: target.target, partial: wholeList || target.partial })) };
    }
  );
  const selectorBranchBoundary = peek(choice(literal(','), whenGuardAhead, literal('{')));
  // A body-form `&:extend(...)` applies to the WHOLE carrying rule selector, so
  // its instructions carry no `subject` (see `ExtendInstruction`: absent subject
  // means whole-rule). That is the opposite of an inline `.a:extend(...)`, which
  // binds to its own branch. The two are indistinguishable as bare `{target,
  // partial}` arrays, so the body form reduces to its own fact instead; a ruleset
  // reducer that mixed them stamped the first branch onto every body extend and
  // silently dropped the rest of a comma list.
  const ExtendStatement = node(
    'ExtendStatement',
    sequence(literal('&'), ExtendPseudo, optional(literal(';'))),
    (children): BodyExtendFact => ({
      fact: 'bodyExtend',
      // `&`, then the `:extend(…)`.
      bodyExtensions: requireExtendTargetsFact(children[1]).targets
    })
  );
  /*
   * The static branch must end at a list boundary, which is what sends a branch
   * it cannot read whole to the dynamic one. The dynamic and relative branches
   * are the last arm, so the list or ruleset that holds them consumes the
   * delimiter after them, and they peek for nothing.
   */
  const selectorBranchContinuation = choice(
    sequence(ExtendPseudo, selectorBranchBoundary),
    selectorBranchBoundary
  );
  const SelectorBranch = node(
    'SelectorBranch',
    sequence(ExtendComplex, selectorBranchContinuation),
    selectorBranchFactFrom
  );
  /*
   * A branch the static extend subject cannot read — an interpolation, an
   * interpolated attribute or pseudo — is the full `ComplexSelector`, and an
   * inline `:extend(…)` after it extends from it the same way
   * (`@{s} .r:extend(.z)`).
   */
  const DynamicSelectorBranch = node(
    'SelectorBranch',
    sequence(g.ComplexSelector, optional(ExtendPseudo)),
    selectorBranchFactFrom
  );
  const selectorBranch = choice(SelectorBranch, DynamicSelectorBranch);
  const SelectorBranchTail = node(
    'SelectorBranch',
    sequence(literal(','), selectorBranch),
    // `,`, then the branch.
    children => requireSelectorBranchFact(children[1])
  );
  const selectorListWithExtends = node(
    'SelectorListWithExtends',
    parser(
      { trivia: outerSelectorTrivia },
      oneOrMoreSep(
        selectorBranch,
        literal(',')
      )
    ),
    (children, _fields, span) => selectorListWithExtendsFrom(children, span)
  );
  const relativeSelectorListWithExtends = node(
    'SelectorListWithExtends',
    parser(
      { trivia: outerSelectorTrivia },
      oneOrMoreSep(
        choice(SelectorBranch, node(
          'SelectorBranch',
          sequence(g.RelativeSelector, optional(ExtendPseudo)),
          selectorBranchFactFrom
        )),
        literal(',')
      )
    ),
    (children, _fields, span) => selectorListWithExtendsFrom(children, span)
  );
  /**
   * A statement-position rule. It is tried before the declaration (ledger P44),
   * and a glued `<ident>:` head reads as both up to a point no token decides
   * (`b:f(@c);` against `b:f(c) {}`). A committed failure in the selector list,
   * such as a pseudo `dispatch()` arm whose argument is not a pseudo argument
   * (`darken(@c`, `f()`), would stop the statement choice before the
   * declaration arm. The selector list's commitment is contained, so it fails
   * at the statement start and the declaration arm reads `color:darken(@c)`.
   * This rule contains nothing after its `{`; a nested rule in the body
   * contains its own selector list the same way.
   */
  const RulesetWithExtends = node(
    'Ruleset',
    sequence(
      attempt(selectorListWithExtends, { contain: true }),
      optional(g.MixinGuard),
      literal('{'),
      blockBody,
      literal('}'),
      optional(literal(';'))
    ),
    rulesetFromChildren
  );
  const NestedRulesetWithExtends = node(
    'Ruleset',
    // The nested twin of `RulesetWithExtends`, its selector list contained the same way.
    sequence(
      attempt(relativeSelectorListWithExtends, { contain: true }),
      optional(g.MixinGuard),
      literal('{'),
      blockBody,
      literal('}'),
      optional(literal(';'))
    ),
    rulesetFromChildren
  );
  /**
   * A parametric mixin definition after its `(` … interior: `)`, an optional guard, and
   * a ruleset body. The body is the ruleset's own (`blockBody`), so a body-form
   * `&:extend()` is as legal here as in the rule the mixin is called into; the
   * definition carries it to each call site (ledger X16).
   */
  const MixinDefinitionContinuation = node(
    'MixinDefinition',
    parser({ trivia: mixinSignatureTrivia }, sequence(
      literal(')'),
      choice(
        sequence(g.MixinGuard, optional(mixinSignatureGap), literal('{')),
        literal('{')
      ),
      blockBody,
      literal('}'),
      optional(literal(';'))
    )),
    (children, _fields, _span, rawChildren): MixinDefinitionFact => {
      // The `)`, then the guard when there is one, then `{` (after the guard, any
      // gap leaf before it); none of those is a statement, so the body read starts there.
      const guard = isMixinGuard(children[1]) ? children[1] : undefined;
      const rules: Statement[] = [];
      const extensions = readBody(children, guard === undefined ? 1 : 2, rules);
      return { fact: 'mixinDefinition', params: [], guard, rules, extensions, bodySpan: bodySpanFromRaw(rawChildren) };
    }
  );
  const MixinCallContinuation = node(
    'MixinCall',
    parser({ trivia: mixinSignatureTrivia }, sequence(
      literal(')'),
      not(whenGuardAhead),
      optional(literal('!important')),
      optional(literal(';'))
    )),
    (children): MixinCallFact => ({
      fact: 'mixinCall',
      args: [],
      important: children.some(child => isLessTerminalText(child, '!important'))
    })
  );
  const MixinStatementTail = node(
    'MixinStatement',
    sequence(g.MixinInterior, choice(attempt(MixinDefinitionContinuation), MixinCallContinuation)),
    (children): MixinStatementFact => {
      // The interior, then the continuation the `)` chose.
      const interior = requireMixinInteriorFact(children[0]);
      const tail = requireMixinStatementFact(children[1]);
      return tail.fact === 'mixinDefinition'
        ? {
            fact: 'mixinDefinition',
            params: mixinParamsFromInterior(interior),
            guard: tail.guard,
            rules: tail.rules,
            extensions: tail.extensions,
            bodySpan: tail.bodySpan
          }
        : { fact: 'mixinCall', args: mixinCallArgsFromInterior(interior), important: tail.important };
    }
  );
  const BareMixinCall = node(
    'MixinCall',
    sequence(optional(literal('!important')), literal(';')),
    (children): BareMixinCallFact => ({ fact: 'bareMixinCall', important: children.some(child => isLessTerminalText(child, '!important')) })
  );
  const RulesetTail = node(
    'Ruleset',
    sequence(
      selectorBranchContinuation,
      many(g.SelectorBranchTail),
      optional(g.MixinGuard),
      literal('{'),
      blockBody,
      literal('}'),
      optional(literal(';'))
    ),
    (children, _fields, _span, rawChildren): RulesetTailFact => {
      // In order: the first branch's inline `:extend()` targets when written, the
      // later branches, the guard when there is one, `{`, then the body.
      const head = children[0];
      const firstExtensions = isExtendTargetsFact(head) ? head.targets : NO_EXTEND_TARGETS;
      let at = isExtendTargetsFact(head) ? 1 : 0;
      const branches: SelectorBranchFact[] = [];
      for (let child = children[at]; isSelectorBranchFact(child); child = children[++at]) {
        branches.push(child);
      }
      const maybeGuard = children[at];
      const guard = isMixinGuard(maybeGuard) ? maybeGuard : undefined;
      const rules: Statement[] = [];
      const extensions = readBody(children, guard === undefined ? at + 1 : at + 2, rules);
      return {
        fact: 'rulesetTail',
        firstExtensions,
        branches,
        selectorEnd: requiredTokenStart(rawChildren, '{'),
        guard,
        rules,
        extensions,
        bodySpan: bodySpanFromRaw(rawChildren),
        terminated: hasRulesetTerminator(rawChildren)
      };
    }
  );
  const ClassIdStatement = node(
    'Statement',
    sequence(
      g.ClassIdSelectorPrefix,
      choice(
        MixinStatementTail,
        BareMixinCall,
        RulesetTail
      )
    ),
    (children, _fields, span) => {
      // The prefix, then the continuation the choice took.
      const prefix = children[0];
      if (!isSelectorBranchFact(prefix)) {
        throw new TypeError('Less class/id statement lost its selector prefix.');
      }
      const tail = requireClassIdTailFact(children[1]);
      if (tail.fact === 'mixinDefinition') {
        // `mixinDef` keeps the arrays it is given (V8 invariant 12 debt), so these
        // copies are the ones the definition keeps, as `rule()` makes its own.
        const node = mixinDef(
          mixinDefinitionNameFromSelectorBranch(prefix.selector),
          [...tail.params],
          [...tail.rules],
          tail.guard,
          tail.extensions
        );
        return withSourceSpan(
          tail.bodySpan === undefined ? node : withBodySpan(node, tail.bodySpan),
          span
        );
      }
      if (tail.fact === 'mixinCall') {
        return mixinCallFromSelectorBranch(prefix.selector, tail.args, tail.important, span);
      }
      if (tail.fact === 'bareMixinCall') {
        return mixinCallFromSelectorBranch(prefix.selector, [], tail.important, span);
      }
      const ruleset = tail;
      const prefixSpan = sourceSpanOf(prefix.selector);
      const guardSpan = ruleset.guard === undefined ? undefined : sourceSpanOf(ruleset.guard);
      const selector = prefixSpan === undefined
        ? selist(prefix.selector, ...ruleset.branches.map(branch => branch.selector))
        : withSourceSpan(
            selist(prefix.selector, ...ruleset.branches.map(branch => branch.selector)),
            { start: prefixSpan.start, end: guardSpan?.start ?? ruleset.selectorEnd }
          );
      const extensions = [
        ...ruleset.firstExtensions.map(target => ({
          target: target.target,
          partial: target.partial,
          subject: selist(prefix.selector)
        })),
        ...ruleset.branches.flatMap(branch => branch.extensions),
        ...ruleset.extensions
      ];
      const node = rule(
        selector,
        ruleset.rules,
        extensions.length === 0 ? undefined : extensions,
        ruleset.guard
      );
      const withBody = ruleset.bodySpan === undefined ? node : withBodySpan(node, ruleset.bodySpan);
      return ruleset.terminated ? withSourceSpan(withBody, span) : withBody;
    },
    { collapse: true }
  );
  const Stylesheet = node(
    'Stylesheet',
    many(choice(g.UseStatement, atStatement, mixinStatement, g.FunctionStatement, guardedRuleset, rootDeclarationItem, literal(';'))),
    children => stylesheet(children.filter(isStatement)),
    { trailingTrivia: true }
  );

  return {
    Stylesheet,
    Document: Stylesheet,
    VarDeclaration,
    ImportStatement,
    UseStatement,
    ComposeStatement,
    ComposeStatementNamespace,
    ComposeStatementConfig,
    ExposeStatement,
    PluginDirective,
    ValueBlockDeclaration,
    ValueBlock,
    IndirectVariableReference,
    VariableReferenceChain,
    VariableReference,
    PropertyReference,
    VariableInterpolation,
    PropertyInterpolation,
    Interpolation,
    AtRuleInterpolation,
    ReferenceTail,
    InterpolatedValue,
    InterpolatedProperty,
    Keyword,
    EscapeValue,
    DoubledQuoteArgument,
    FunctionArgument,
    FunctionScalarArgument,
    FunctionKeywordArgument,
    FunctionCondition,
    FunctionConditionOr,
    FunctionConditionAnd,
    FunctionConditionTerm,
    FunctionConditionOperand,
    FunctionConditionParen,
    Call,
    FormatFunction,
    CallArgumentValue,
    FunctionStatement,
    Dimension,
    Value,
    SelectorCapture,
    calcValueAtom,
    CalcProduct,
    CalcSum,
    MathUnary,
    MathSum,
    OperandRun,
    MathValue,
    EscapedParen,
    Paren,
    ValueRun,
    ValueSequence,
    ValueList,
    VariableValue,
    ValueListWithPriority,
    CustomPropertyName,
    CustomPart,
    CustomInnerPart,
    CustomGroup,
    CustomValue,
    CustomAtKeywordText,
    VarFallback,
    VarFunction,
    CustomPropertyValue,
    CustomDeclaration,
    Declaration,
    ClassIdStatement,
    MixinArguments,
    MixinInterior,
    ClassIdSelectorPrefix,
    SelectorBranchTail,
    FlatMixinCall,
    MixinCallArgument,
    NamespacedMixinCall,
    MixinCallValue,
    Color,
    MixinReference,
    MixinReferenceChain,
    ReferenceCall,
    CustomSelectorAtRule,
    ReferenceCallOrAtRule,
    ReservedAtRuleName,
    MixinGuard,
    MixinGuardTopOr,
    MixinGuardTopAnd,
    MixinGuardTopTerm,
    MixinGuardOr,
    MixinGuardAnd,
    MixinGuardTerm,
    MixinGuardOperand,
    EachName,
    BodyStatement,
    EachCallback,
    EachFunctionStatement,
    SupportsValue,
    SupportsFeature,
    EnclosedContent,
    EnclosedGroup,
    EnclosedQuoted,
    EnclosedFunctionName,
    Enclosed,
    SupportsBlock,
    QueryValue,
    QueryColonFeature,
    MediaTypeTerm,
    RoutedQueryFunction,
    QueryFeatureName,
    MediaFeatureOpener,
    QueryComparedHead,
    QueryFeature,
    ContainerStyleQuery,
    ContainerScrollStateQuery,
    ContainerName,
    ContainerCondition,
    MediaContainerBody,
    MediaContainerBlock,
    KeyframeBlock,
    Keyframes,
    DottedAtRuleKeyword,
    AtRulePreludeValueAtom,
    AtRulePreludeValueTerm,
    AtRulePreludeValue,
    AtRulePreludeGroup,
    AtRulePreludeQuoted,
    AtRulePreludeUrl,
    AtRulePreludeBraces,
    AtRulePrelude,
    NamespacePrelude,
    AtRuleBlock,
    AtRuleName,
    CustomValueAtKeyword,
    AtRuleStatement,
    GenericAtRule,
    PseudoSelector,
    InterpolatedPseudo,
    InterpolatedNthPseudo,
    InterpolatedArgumentPseudo,
    NthPseudoSelector,
    NthPseudoArgument,
    PseudoArgumentText,
    PseudoArgumentGroup,
    PseudoArgumentCompound,
    PseudoArgumentComplex,
    PseudoArgumentSelectorTail,
    PseudoArgumentSelector,
    NamespaceTypeSelector,
    AttributeSelector,
    InterpolatedAttributeToken,
    InterpolatedAttributeValueToken,
    InterpolatedAttributeQuoted,
    InterpolatedAttributeSelector,
    InterpolatedSimpleSelector,
    BareInterpolatedSelector,
    AdjacentInterpolatedSelector,
    BareInterpolatedSelectorWithSuffix,
    InterpolatedParentSuffix,
    CompoundSelector,
    ComplexSelector,
    SelectorList,
    ExtendTarget,
    ExtendStatement,
    RulesetWithExtends,
    RelativeSelector,
    ForgivingSelectorRest,
    NestedRulesetWithExtends,
    DeclarationPreludeBlock,
    Quoted,
    LiteralQuoted,
    EscapedQuoted,
    PlainUrl,
    UrlInterpolation,
    VariableUrl,
    ImportOption,
    ImportOptions,
    ImportTarget,
    ImportTail,
    ImportTailText,
    ImportTailGroup,
    ImportTailParen,
    blockBody,
    BareVariableInterpolation,
    terminalValuePiece,
    valuePiece,
    pseudoArgumentInner,
    queryLeaf,
    interpolatedValueTail,
    GenericFunction,
    CalcFunction,
    FunctionArguments,
    branchLead: functionArgument,
    functionArgument,
    functionArgumentGap,
    StyleTest,
    StyleFeature,
    MediaTest,
    SupportsTest,
    SupportsDeclaration,
    whitespace,
    rw: whitespace
  };
};

export const lessGrammar = compose([cssBaseRules, lessSyntax, cssPseudoSyntax, rules<LessRules>({ trivia: whitespace, scanSkip: [scanSkipDoubleString, scanSkipSingleString, blockComment] }, lessGrammarFactory)], { hostMode: 'ast' });

/** AST artifact with Parseman line/column tracking enabled. */
export const lessPositionsGrammar = compose([cssBaseRules, lessSyntax, cssPseudoSyntax, rules<LessRules>({ trivia: whitespace, scanSkip: [scanSkipDoubleString, scanSkipSingleString, blockComment], trackLines: true }, lessGrammarFactory)], { hostMode: 'ast' });

/** Public Less CST artifact: the same grammar factory compiled in CST mode. */
export const lessCstGrammar = compose([cssBaseRules, lessSyntax, cssPseudoSyntax, rules<LessRules>({ trivia: whitespace, scanSkip: [scanSkipDoubleString, scanSkipSingleString, blockComment] }, lessGrammarFactory)], { hostMode: 'cst' });

/** CST artifact with Parseman line/column tracking enabled. */
export const lessCstPositionsGrammar = compose([cssBaseRules, lessSyntax, cssPseudoSyntax, rules<LessRules>({ trivia: whitespace, scanSkip: [scanSkipDoubleString, scanSkipSingleString, blockComment], trackLines: true }, lessGrammarFactory)], { hostMode: 'cst' });
