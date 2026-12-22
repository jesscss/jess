/**
 * Canonical Jess host-mode grammar.
 *
 * CSS base: ../../../css/css-parser/src/grammar.ts
 *
 * Jess adds and overrides:
 * - Language-specific features: $variables, modules, apply/mixin constructs,
 *   guards, ranges, collections, boundary blocks, declaration lookups, and
 *   Jess interpolation forms.
 * - Expanded CSS shapes: expression-bearing values, selector captures, static
 *   CSS headers/descriptors that deliberately reject Jess runtime forms, and
 *   the narrow dynamic at-rule/header leaves Jess actually supports.
 * - Jess extends CSS: unchanged CSS structure stays CSS-owned and this grammar
 *   overrides only the smallest changed child, value slot, or reference.
 * - The one place that rule is knowingly broken is the `calc()` math family
 *   (`CalcValue`/`CalcParen`/`CalcProduct`/`CalcSum`/`CalcFunction`), which is
 *   PORTED from the CSS base rather than referenced, because parseman cannot
 *   share a mutually recursive, AST-reducing family across packages. See the
 *   comment on those consts. SCSS models the same ladder as
 *   `MathProduct`/`MathSum` and Less as one flat `MathSum` run; converging the
 *   four is an open decision.
 *   Shared preprocessor constructs belong in parser-shared only after they
 *   prove real reuse.
 *
 * The same factory builds the package AST route and the public positioned CST
 * route via Parseman's `hostMode`.
 */
import { attempt, balanced, choice, classifiedTrivia, compose, dispatch, endsWith, expect, field, keywords, literal, makeWhen, makeWord, many, noTrivia, node, not, oneOrMore, oneOrMoreSep, optional, otherwise, parser, peek, regex, routed, rules, scanTo, sequence, startsWith, token, when, withCtx, word } from 'parseman' with { type: 'macro' };
import type { Combinator } from 'parseman';
import { unknownAtRuleRecognition } from '@jesscss/parser-shared/unknown-at-rule';
import { cssPseudoSyntax } from '@jesscss/parser-shared/pseudo-consts';
import { cssBaseRules } from '@jesscss/css-parser/grammar/base';
import { RulePreludeRest as PreludeRest, unreadableRulePrelude, sourceStartOf, NO_SPAN, any, ifTestCall, forgivingSelectorRest, scannedLeaf, anonymousMixin, componentRun, withGluedKeywordSpan, apply, atRuleBlock, atRuleStatement, attributeSelectorFrom, block, callArg, color, selectorBranchOf, condition, decl, collectionEntry, collectionSpread, declarationReference, dimension, expression, forNode, funcCall, ifNode, inParens, interpolation, isToken, keyword, keywordOrNull, NULL_NODE, list, lookupStep, mixinCall, mixinDef, moduleImport, unknownAtRuleBlock, operation, cssBaseMathOutsideParens, parentSelectorReference, quoted, range, reference, relativeSelector, styleImport, stylesheet, rule, selist, simpleSelector, interpolatedSimpleSelector, interpolationFromTemplateChildren, spaced, variableReference, whileNode, withBlockBody, withSourceSpan, withValueLayout, branchSegments, isSelectorTerm, isSelectorBranch, isSelectorList, isKeyword, isList, isAnPlusB, isNthArgument, isSpannedToken, nthArgument, structuredPseudoFrom, isParam, isParamArray, isAnonymousMixin, valueSlot, isInterpolation, isQuoted, queryFeatureNameFrom, queryFeatureNameValue, enterSupportsGroup, isInSupportsGroup, referenceCall, guardCall, guardCompare, guardDefault, guardNot, guardValue, withMixinPath, mixinPathSegment } from '@jesscss/core/ast';
import type { ForgivingSelectorRest as ForgivingRest, Any, IfValue, SpannedToken, Token, AnPlusB, AnonymousMixin, List, NthArgument, Apply, AtRuleBlock, AtRuleStatement, Block, Color, Declaration, Collection, CollectionEntry, CollectionSpread, Dimension, ExtendInstruction, For, ForBinding, FunctionCall, If, IfBranch, InterpPart, Interpolation, Keyword, Null, MixinCall, MixinDefinition, ModuleImport, ModuleImportSpecifier, UnknownAtRuleBlock, Param, Quoted, Range, Reference, SelectorBranch, SelectorCapture, SelectorTerm, Stylesheet, Ruleset, SelectorList, SimpleSelector, SimpleToken, Statement, StyleImport, StyleImportConfig, Url, ValueNode, ValueSlot, VariableDeclaration, VariableExpose, Lookup, GuardNode, While } from '@jesscss/core/ast';
import {
  requireToken,
  requireFields,
  jessCombinator,
  jessRelativeCombinator,
  isExpressionFact,
  isJessAtRuleHeader,
  requireJessAtRuleHeader,
  isAtRuleNameToken,
  isJessReferenceTail,
  requireSelectorList,
  requireJessReferenceTail,
  requireString,
  requireInterpolation,
  requireKeyword,
  staticSelectorText,
  isMixinCallArray,
  isExtendInstructionArray,
  isValueNode,
  isJessValueSlotValue,
  requireValueSlot,
  isJessMixinCallArgument,
  isJessCallArgument,
  requireValueNode,
  requireGuardNode,
  isInterpolationLiteral,
  appendCustomValueParts,
  customValueFromChildren,
  requireExpressionFact,
  requireJessOperatorFact,
  foldExpression,
  lookupNameSource,
  expressionSource,
  foldLogicalExpression,
  referenceBaseSource,
  declarationMemberReferenceFromVariableBase,
  interpolationFromChildren,
  dollarBraceInterpolation,
  liveVariable,
  referenceArgSource,
  tokenSource,
  sourceFromState,
  quotedFromChildren,
  quotedExpressionFact,
  reduceColonFeature,
  jessFunctionOpenName,
  requireStatements,
  collectBlockStatements,
  collectBodyStatements,
  requireStatementList,
  isIfBranch,
  requireIfBranch,
  requireIfBranchArray,
  requireIfBranchTuple,
  requireForBinding,
  isUrl,
  urlFromChildren,
  requireLiteralQuoted,
  isJessDeclaration,
  requireExactToken,
  reduceGuardTruth,
  reduceIfCompare,
  reduceGuardCompare,
  reduceGuardAnd,
  reduceGuardOr,
  reduceVarDeclaration,
  reduceLambda,
  reduceCompound,
  reduceSelectorTail,
  reduceSelectorList,
  dollarValueFromChildren,
  foldCalcOperation,
  selectorCaptureFrom,
  leadingSeparatorValue,
  noteStar,
  commaList,
  callComponentFrom,
  isIfTest,
  enterIfTest,
  leaveIfTest,
  isTestValue,
  enterTestValue,
  genericCallFrom
} from './grammar-helpers.js';
import { bareDollarFrom, enterStyleQuery, isInStyleQuery } from './style-query.js';
import { collectionFrom, curlyListFrom, enterCssCall, leaveCssCall } from './curly-list.js';
import { exposeFrom } from './expose-statement.js';
import type {
  ExpressionFact,
  JessOperatorFact,
  JessReferenceTail,
  JessComplexTail,
  JessAtRuleHeader,
  JessMixinCallArgument,
  JessCallArgument
} from './grammar-helpers.js';

type JessRules = {
  Stylesheet: Combinator<Stylesheet>;
  VariableDeclaration: Combinator<VariableDeclaration>;
  ValueBlockDeclaration: Combinator<VariableDeclaration>;
  BlockLambda: Combinator<AnonymousMixin>;
  ExpressionLambda: Combinator<AnonymousMixin>;
  ValueBlock: Combinator<ValueNode>;
  VariableReference: Combinator<Lookup>;
  ExpressionScopedReference: Combinator<Lookup>;
  DeclarationReference: Combinator<Lookup>;
  ReferenceTail: Combinator<JessReferenceTail>;
  ReferenceCallTail: Combinator<JessReferenceTail>;
  DollarValue: Combinator<ValueNode>;
  DollarBrace: Combinator<Interpolation>;
  DollarBraceValue: Combinator<Interpolation>;
  ExpressionDollarBrace: Combinator<ExpressionFact>;
  DollarInterp: Combinator<Interpolation>;
  InterpolatedValue: Combinator<Interpolation>;
  ExpressionDollarInterp: Combinator<ExpressionFact>;
  Expression: Combinator<Interpolation>;
  ExpressionInterpolation: Combinator<ExpressionFact>;
  ExpressionQuoted: Combinator<ExpressionFact>;
  ExpressionDeclarationReference: Combinator<ExpressionFact>;
  ExpressionCallArgument: Combinator<JessMixinCallArgument>;
  ExpressionReferenceCallTail: Combinator<JessReferenceTail>;
  ExpressionAtom: Combinator<ExpressionFact>;
  ExpressionProduct: Combinator<ExpressionFact>;
  ExpressionSum: Combinator<ExpressionFact>;
  ExpressionCompare: Combinator<ExpressionFact>;
  ExpressionNot: Combinator<ExpressionFact>;
  ExpressionLogicalOperand: Combinator<ExpressionFact>;
  ExpressionAnd: Combinator<ExpressionFact>;
  ExpressionOr: Combinator<ExpressionFact>;
  ExpressionLogical: Combinator<ExpressionFact>;
  GuardValue: Combinator<GuardNode>;
  GuardCompare: Combinator<GuardNode>;
  GuardCall: Combinator<GuardNode>;
  GuardPrimary: Combinator<GuardNode>;
  GuardAnd: Combinator<GuardNode>;
  GuardOr: Combinator<GuardNode>;
  MixinGuard: Combinator<GuardNode>;
  Quoted: Combinator<Quoted>;
  LiteralQuoted: Combinator<Quoted>;
  Url: Combinator<Url>;
  PlainUrlInner: Combinator<string>;
  UnquotedUrlText: Combinator<string>;
  UrlInterpolatedValue: Combinator<Interpolation>;
  CallComponent: Combinator<ValueSlot>;
  CallArgument: Combinator<JessCallArgument>;
  KeywordValue: Combinator<Keyword | Null>;
  NullLiteral: Combinator<Null>;
  VarCall: Combinator<FunctionCall>;
  CalcValue: Combinator<ValueNode>;
  CalcParen: Combinator<ValueNode>;
  CalcProduct: Combinator<ValueNode>;
  CalcSum: Combinator<ValueNode>;
  MathDollarValue: Combinator<ValueNode>;
  CalcSequence: Combinator<ValueSlot>;
  calcFunctionArguments: Combinator<ValueSlot>;
  MathFunction: Combinator<FunctionCall>;
  IdentifierOrFunction: Combinator<[string, FunctionCall | Keyword | Null | Url | SelectorCapture | Any | Interpolation | IfValue]>;
  CollectionEntry: Combinator<CollectionEntry>;
  CollectionSpread: Combinator<CollectionSpread>;
  Collection: Combinator<Collection>;
  CurlyList: Combinator<Block>;
  ParenValue: Combinator<ValueNode>;
  SquareValue: Combinator<ValueNode>;
  ValueAtom: Combinator<ValueNode>;
  ValueSpaceGroup: Combinator<ValueSlot>;
  ValueTerm: Combinator<ValueSlot>;
  Value: Combinator<ValueSlot>;
  InterpolatedCustomPropertyName: Combinator<string | Interpolation>;
  CustomPart: Combinator<unknown>;
  CustomInnerPart: Combinator<unknown>;
  CustomGroup: Combinator<readonly unknown[]>;
  CustomValue: Combinator<ValueNode>;
  CustomDeclaration: Combinator<Declaration>;
  Declaration: Combinator<Declaration>;
  MixinParam: Combinator<Param>;
  MixinParams: Combinator<Param[]>;
  MixinCallArgument: Combinator<JessMixinCallArgument>;
  MixinContentBlock: Combinator<AnonymousMixin>;
  MixinCall: Combinator<MixinCall>;
  ReferenceCall: Combinator<Reference>;
  Apply: Combinator<Apply>;
  Extend: Combinator<ExtendInstruction[]>;
  MixinDefinition: Combinator<MixinDefinition>;
  Parent: Combinator<SimpleSelector>;
  InterpolatedSimple: Combinator<SimpleSelector>;
  InterpolatedParentSuffix: Combinator<SimpleSelector>;
  AttributeSelector: Combinator<SimpleSelector>;
  PseudoSelector: Combinator<SimpleToken>;
  GenericPseudoText: Combinator<string>;
  GenericPseudoComment: Combinator<string>;
  GenericPseudoEscape: Combinator<string>;
  GenericPseudoItem: Combinator<string>;
  GenericPseudoGroup: Combinator<string>;
  GenericPseudoArgument: Combinator<string>;
  CompoundSelector: Combinator<SelectorTerm>;
  PseudoSelectorCompound: Combinator<SelectorTerm>;
  PseudoSelectorComplex: Combinator<SelectorBranch>;
  PseudoSelectorTail: Combinator<SelectorBranch>;
  PseudoSelectorList: Combinator<SelectorList>;
  ForgivingSelectorRest: Combinator<ForgivingRest>;
  SelectorCapture: Combinator<SelectorCapture | Any>;
  ComplexSelector: Combinator<SelectorBranch>;
  NestedSelectorList: Combinator<SelectorList>;
  Ruleset: Combinator<Ruleset>;
  NestedRuleset: Combinator<Ruleset>;
  ForName: Combinator<string>;
  ForBinding: Combinator<ForBinding>;
  ForRangeBound: Combinator<ValueNode>;
  ForRange: Combinator<Range>;
  ForSource: Combinator<ValueNode>;
  For: Combinator<For>;
  IfCondition: Combinator<GuardNode>;
  IfGuardCompare: Combinator<GuardNode>;
  IfGuardPrimary: Combinator<GuardNode>;
  IfGuardAnd: Combinator<GuardNode>;
  IfGuardOr: Combinator<GuardNode>;
  IfGuard: Combinator<GuardNode>;
  IfBody: Combinator<Statement[]>;
  ElseIfBranch: Combinator<IfBranch>;
  ElseBranch: Combinator<IfBranch>;
  If: Combinator<If>;
  While: Combinator<While>;
  StyleImport: Combinator<StyleImport>;
  ExposeStatement: Combinator<VariableExpose | VariableDeclaration>;
  StyleImportConfig: Combinator<StyleImportConfig>;
  ModuleSpecifier: Combinator<ModuleImportSpecifier>;
  ModuleImport: Combinator<ModuleImport>;
  HeaderValueAtom: Combinator<ValueNode>;
  HeaderValue: Combinator<ValueSlot>;
  HeaderCallArgument: Combinator<ValueSlot>;
  QueryValue: Combinator<ValueNode>;
  MediaTest: Combinator<FunctionCall>;
  SupportsTest: Combinator<FunctionCall>;
  StyleTest: Combinator<FunctionCall>;
  StyleFeatureValue: Combinator<ValueNode>;
  StyleQueryContent: Combinator<Interpolation>;
  EnclosedContent: Combinator<Interpolation>;
  QueryFeatureName: Combinator<string | Interpolation>;
  MediaFeatureOpener: Combinator<unknown>;
  QueryComparedHead: Combinator<unknown>;
  QueryComparisonFeature: Combinator<ValueNode>;
  QueryNonOnlyKeyword: Combinator<Keyword>;
  QueryTerm: Combinator<ValueNode>;
  QueryFeature: Combinator<ValueNode>;
  QueryDashedIdentifier: Combinator<Keyword>;
  AtRulePreludeClause: Combinator<ValueNode>;
  MediaGeneralValue: Combinator<unknown>;
  GeneralDelim: Combinator<unknown>;
  DottedAtRuleKeyword: Combinator<Keyword>;
  AtRulePrelude: Combinator<ValueNode | null>;
  ContainerQueryInParens: Combinator<ValueNode>;
  ContainerQueryAtom: Combinator<ValueNode>;
  ContainerQueryClause: Combinator<ValueNode>;
  ContainerQueryPrelude: Combinator<ValueNode>;
  ContainerPrelude: Combinator<ValueNode>;
  MediaPrelude: Combinator<ValueNode | null>;
  AtRuleStatementHeader: Combinator<JessAtRuleHeader>;
  AtRuleHeader: Combinator<JessAtRuleHeader>;
  SupportsAtom: Combinator<ValueNode>;
  GeneralTemplate: Combinator<Interpolation>;
  GeneralTemplateGroup: Combinator<Interpolation>;
  GeneralTemplateQuoted: Combinator<Interpolation>;
  Enclosed: Combinator<FunctionCall | Block>;
  SupportsNot: Combinator<Keyword>;
  SupportsLogical: Combinator<Keyword>;
  SupportsFeature: Combinator<ValueNode>;
  SupportsInParens: Combinator<ValueNode>;
  SupportsCondition: Combinator<ValueNode>;
  Charset: Combinator<AtRuleStatement>;
  ImportStatement: Combinator<AtRuleStatement>;
  LayerStatement: Combinator<AtRuleStatement>;
  SupportsAtRuleBlock: Combinator<AtRuleBlock>;
  PropertyName: Combinator<Keyword>;
  PropertyDescriptor: Combinator<Declaration>;
  PropertyAtRule: Combinator<AtRuleBlock>;
  KeyframeBlock: Combinator<Ruleset>;
  Keyframes: Combinator<AtRuleBlock>;
  UnknownAtRuleBlock: Combinator<UnknownAtRuleBlock>;
  ScopeBlock: Combinator<AtRuleBlock>;
  AtRuleBlock: Combinator<AtRuleBlock>;
  AtRuleStatement: Combinator<AtRuleStatement>;
  rw: Combinator<unknown>;
  whitespace: Combinator<unknown>;
  typedAtRuleHeader: Combinator<unknown>;
};

type SharedSyntax = {
  /* Inherited from the CSS base: what is left of a rule's prelude when no selector reads the current token. */
  RulePreludeRest: Combinator<PreludeRest>;

  /* Inherited from the CSS base: the glued `ns|` / `*|` / `|` prefix terminal. */
  AttributeNamespace: Combinator<unknown>;

  /*
   * Inherited from the CSS base: the media query list `@media` reads, its
   * `and`/`or` connective read with the term it introduces.
   */
  QueryPrelude: Combinator<ValueNode>;

  /*
   * Inherited from the CSS base: a selector-only pseudo's argument (`:not()`,
   * `:has()`), a strict list of this grammar's `RelativeSelector`.
   */
  SelectorOnlyPseudoArgument: Combinator<SelectorList>;

  /*
   * Inherited from the CSS base: the media feature opener dispatch, and a
   * feature's name and what follows it; the compared-head dispatch after a
   * value-first bound, and the range name and what follows it.
   */
  mediaFeatureOpener: Combinator<unknown>;
  queryFeatureName: Combinator<unknown>;
  queryComparedHead: Combinator<unknown>;
  queryRangeName: Combinator<unknown>;

  /* Inherited from the CSS base: the comma list of supports conditions an `@supports` prelude reads. */
  SupportsPrelude: Combinator<ValueNode>;

  /* Inherited from the CSS base: the contents of the `media()`, `supports()` and `style()` CSS `if()` tests, and the value run they read. */
  ValueSequence: Combinator<unknown>;
  PunctuationValue: Combinator<unknown>;
  MediaTestBody: Combinator<unknown>;
  SupportsTestBody: Combinator<unknown>;
  StyleTestBody: Combinator<unknown>;

  /* Inherited from the CSS base: `:lang()` / `:dir()`'s structured arguments and the `<an+b>` fact. */
  LangPseudoArgument: Combinator<List | Interpolation>;
  DirPseudoArgument: Combinator<Keyword>;
  AnPlusB: Combinator<AnPlusB>;
  TypedOfTypePseudoArgument: Combinator<NthArgument>;

  /* Inherited from the CSS base: `:is()` / `:where()`'s forgiving selector list. */
  ForgivingSelectorList: Combinator<SelectorList>;

  /* Inherited from the CSS base: an optional leading combinator, then this grammar's `ComplexSelector`. */
  RelativeSelector: Combinator<SelectorBranch>;

  /*
   * Converged to the CSS base (inherited via compose): same token rule
   * token(noTrivia(sequence(<number>, '%'))), used only by keyframeSelector.
   */
  Percentage: Combinator<string>;

  /*
   * Converged to the CSS base (inherited via compose): same recognizer
   * (number + optional unit, `%` admitted as a unit) and same `dimension()`
   * reducer; differs only requireToken().value vs tokenText().
   */
  Dimension: Combinator<Dimension>;

  /*
   * Converged to the CSS base (inherited via compose): the same simple-selector
   * recognizer. Jess spelled it `g.SimpleSelectorToken` (parser-shared
   * `recognition.ts`) and css spells it as a grammar-local regex so the choice
   * arm's first-set resolves; the two patterns differ only in the hex case of
   * their `\u0080-\uffff` escapes.
   */
  BasicSelector: Combinator<SimpleSelector>;

  /*
   * Converged to the CSS base (inherited via compose): same recognizer
   * oneOrMoreSep(g.ComplexSelector, literal(',')) — `g.ComplexSelector` still
   * resolves to Jess's override — and the same spanned `selist()` reducer;
   * Jess's `reduceSelectorList` is css's `selectorBranches(children)` filter
   * with deeper shape checks over the same node set.
   */
  SelectorList: Combinator<SelectorList>;
  AttributeModifier: Combinator<string>;
  AttributeOperator: Combinator<string>;
  DoubleQuotedText: Combinator<string>;
  HexColor: Combinator<string>;
  ImportantToken: Combinator<string>;
  KeyframesAtKeyword: Combinator<string>;
  LayerAtKeyword: Combinator<string>;
  Identifier: Combinator<string>;
  NthExpression: Combinator<string>;
  NthOfKeyword: Combinator<string>;
  PseudoSelectorCloseAhead: Combinator<string>;
  NumberToken: Combinator<string>;
  InterpolatedPropertyStart: Combinator<string>;
  InterpolatedPropertyTail: Combinator<string>;
  CustomPropertyName: Combinator<string>;
  CustomOuterContent: Combinator<string>;
  CustomInnerContent: Combinator<string>;
  CustomSingleQuoted: Combinator<string>;
  CustomDoubleQuoted: Combinator<string>;
  QueryAndOr: Combinator<string>;
  QueryNot: Combinator<string>;
  QueryGluedConnective: Combinator<string>;
  QueryConnective: Combinator<unknown>;
  PagePseudoRun: Combinator<string>;
  QueryFunctionOpen: Combinator<unknown>;

  /* Inherited from the CSS base: a `style()` query, or a function-form `<general-enclosed>`. */
  ContainerQueryFunction: Combinator<ValueNode>;
  IdentToken: Combinator<string>;
  CustomPropertyToken: Combinator<string>;
  LogicalNot: Combinator<string>;
  LogicalAnd: Combinator<string>;
  LogicalOr: Combinator<string>;
  QueryOnly: Combinator<string>;
  QueryComparisonOperator: Combinator<string>;
  ContainerAtKeyword: Combinator<string>;
  SupportsAtKeyword: Combinator<string>;
  SingleQuotedText: Combinator<string>;
  DimensionUnit: Combinator<string>;
  UnicodeRangeToken: Combinator<string>;

  /* Inherited from the CSS base: a bracketed group of `EnclosedContent`. */
  EnclosedGroup: Combinator<Interpolation>;

  UrlOpen: Combinator<string>;
  UrlInner: Combinator<string>;
  GenericAtRuleName: Combinator<string>;
  PseudoSelectorColon: Combinator<string>;
  MediaAtKeyword: Combinator<string>;
  StatementAtRuleName: Combinator<string>;
  PreprocessorUnknownAtRulePreludeCapture: Combinator<string | null>;
  PreprocessorUnknownAtRuleBodyCapture: Combinator<string>;

  /*
   * Converged rules inherited from the CSS base via compose (byte-identical in
   * Jess: same accepted language, same emitted CSS, same/converged AST per P28).
   * They are declared here — the factory's input (`g`) surface — rather than in
   * the JessRules RETURN type, because the jess delta no longer defines them;
   * `g.<Rule>` still resolves to the composed base. Each differs from the base
   * only by reducer CONVENTION (requireToken().value vs tokenText()/sourceText()
   * over one matched token). Jess converges more of these than Less because its
   * interpolation is ${}-based, not identifier-widening, so these leaves keep the
   * plain shared shape. See docs/design/LESS-COMPOSE-REAUTHOR-PLAN.md (Jess sweep).
   */
  Keyword: Combinator<Keyword>;
  Color: Combinator<Color>;
  UnicodeRange: Combinator<ValueNode>;
  Important: Combinator<true>;
  CustomPropertyValue: Combinator<Keyword>;
  RoutedCustomPropertyValue: Combinator<Keyword>;
  VarFallbackEmpty: Combinator<ValueNode>;
  NamespaceTypeSelector: Combinator<SimpleSelector>;
  keyframeSelector: Combinator<SimpleSelector>;

  /*
   * Inherited from the CSS base: the glued `<ident-token>` / `<function-token>`
   * opener, a pseudo's name.
   */
  identOrFunction: Combinator<string>;
};

const rawWhitespace = regex(/[ \t\n\r\f]+/);

/*
 * calc() arithmetic, ported from the CSS base
 * (`../../../css/css-parser/src/grammar.ts`, `CalcValue`/`CalcProduct`/
 * `CalcSum`/`CalcParen`/`CalcFunction`). The operator spellings are CSS's and
 * are not a Jess divergence: the multiplicative operators bind tighter than
 * `+`/`-`, and the additive operators REQUIRE surrounding whitespace because
 * `+`/`-` are sign-ambiguous against a following number (css-values-4 §10.1).
 * The product class also admits `%`, which §10 does not define as a calc
 * operator; that over-acceptance is inherited from the CSS base verbatim
 * rather than introduced here, and narrowing it belongs in CSS, not Jess.
 *
 * These rules cannot be hoisted into `@jesscss/parser-shared`: that package's
 * artifacts are `g.`-free by contract (`rules(_g => ...)`) so a consuming
 * grammar can inline them at its own macro-fusion site, and the calc family is
 * mutually recursive through `g.` and carries AST reductions. `CalcValue` is
 * the only rule below that differs SEMANTICALLY from CSS — it admits Jess
 * operands. `CalcParen`/`CalcProduct`/`CalcSum`/`CalcFunction` are the CSS
 * bodies with Jess's typed reducers substituted; arm ORDER inside `CalcValue`
 * differs from CSS (first sets are disjoint, so the accept set is unchanged).
 */
/*
 * `valueTrivia` is the padding every value interior admits. The value ladder
 * runs under `noTrivia`, so an interior that admits authored padding has to
 * spell it, and it must spell THIS rather than a bare `rawWhitespace` run:
 * css-syntax-3 §4 makes a comment trivia wherever whitespace is trivia, so a
 * bare whitespace run is never the right spelling in a trivia slot. Both Jess
 * comment forms count, matching the document trivia table above.
 *
 * The operator pads keep the sum operator's whitespace REQUIREMENT
 * (css-values-4 §10.1: real whitespace on both sides of `+`/`-`, which a comment
 * does not supply), so the sum pad is `comment* ws+ (comment ws*)*` while the
 * product pad, which needs no whitespace, is `ws* (comment ws*)*`. Both keep
 * their comment and whitespace arms on disjoint first characters and no inner
 * group matches empty, so the match stays linear.
 *
 * Each pad is its OWN term rather than part of the operator regex, so the
 * operator token stays exactly the operator character. Folding the padding in
 * would leave `foldCalcOperation` recovering the operator from bytes that can
 * now contain a comment's own `/` and `*` — the parser handing core a value to
 * re-parse. With the pads as terms the operator no longer sits a constant
 * distance from its operand, so the fold reads the shape, not a fixed stride.
 */
const valueTrivia = regex(/(?:[ \t\n\r\f]+|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n\r]*)+/);

/*
 * The css-values-4 §10 math functions, as glued function OPENERS.
 *
 * CANONICAL TABLE: `CSS_MATH_FUNCTIONS` in `@jesscss/core/ast`
 * (`packages/core/src/ast/math-functions.ts`). Add or remove a name THERE
 * first; `test/math-function-table.test.ts` fails if this literal drifts.
 *
 * Spelled as a LITERAL because a dispatch key must be macro-visible: parseman's
 * plugin const-folds these at build time and cannot follow an imported binding
 * (measured — every import spelling fails the build with `composeLeaf() must
 * macro-fuse`).
 */
const CSS_MATH_FUNCTION_OPENERS = [
  'calc(',
  'min(', 'max(', 'clamp(',
  'round(', 'mod(', 'rem(',
  'sin(', 'cos(', 'tan(', 'asin(', 'acos(', 'atan(', 'atan2(',
  'pow(', 'sqrt(', 'hypot(', 'log(', 'exp(',
  'abs(', 'sign('
];

/*
 * A `+`/`-` GLUED to the number after it. Following a run separator inside a
 * math function this is never a run item — `calc(1px +2px)` is an ASYMMETRIC
 * additive operator, which css-values-4 §10.1 rejects. A leading `-` that
 * starts an identifier (`-webkit-foo`) is not this shape.
 */
const signedNumericStart = regex(/[-+](?=[.0-9])/);
const calcProductPad = regex(/[ \t\n\r\f]*(?:(?:\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n\r]*)[ \t\n\r\f]*)*/);
const calcSumPad = regex(/(?:\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n\r]*)*[ \t\n\r\f]+(?:(?:\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n\r]*)[ \t\n\r\f]*)*/);
const calcProductOperator = sequence(
  calcProductPad,
  regex(/[*/%]/),
  calcProductPad
);
const calcSumOperator = sequence(
  calcSumPad,
  regex(/[-+]/),
  calcSumPad
);

const blockComment = regex(/\/\*(?:[^*]|\*(?!\/))*\*\//);
const commentTrivia = regex(/\/(?:\*(?:[^*]|\*(?!\/))*\*\/|\/[^\n\r]*)/);

/*
 * Inside a compound selector a block comment is trivia, never a separator:
 * `.e/*y*\/.f` is the compound `.e.f`, not the descendant `.e .f`
 * (DESIGN-DECISIONS.md G26; css-syntax-3 §4 removes comments at tokenisation,
 * so nothing separates the parts by the time selector structure is decided).
 * Whitespace is deliberately absent from this table — real whitespace between
 * simple selectors IS the descendant combinator, and it is resolved one level
 * up in `ComplexSelector` under the document's ambient trivia. Mirrors the css
 * base's `compoundTrivia`.
 */
const compoundTrivia = classifiedTrivia({ comment: blockComment });

/* Keep custom-value comments visible as source trivia without making them
 * semantic custom-value parts. Jess names every comment `comment` in its
 * document trivia, and root capture is selected against that one table, so the
 * custom-value arm carries the same category name. */
const customValueBlockCommentRun = regex(/\/\*(?:[^*]|\*(?!\/))*\*\//);
const customValueCommentTrivia = classifiedTrivia({ comment: customValueBlockCommentRun });

/*
 * The gap between a custom property's `:` and its value: whitespace only, as in
 * the css base. The value is CSS `<declaration-value>`, which has no `//`
 * comment, so a `//` or a block comment there starts the value (ledger F12).
 */
const customValueGapTrivia = classifiedTrivia({ whitespace: rawWhitespace });

/*
 * Comments are Jess trivia. Block comments can still survive through the AST
 * trivia map for rendering/source consumers; line comments are lexical-only and
 * never reach CSS output. URL bodies disable trivia below, so
 * `url(//host/path)` stays URL content.
 */
const whitespace = classifiedTrivia({
  whitespace: rawWhitespace,
  comment: commentTrivia
});
const plainDoubleQuotedText = regex(/(?:[^"\\$]|\\[\s\S]|\$(?![\[({]))*/);
const plainSingleQuotedText = regex(/(?:[^'\\$]|\\[\s\S]|\$(?![\[({]))*/);
const interpolatedDoubleQuotedText = regex(/(?:[^"\\$]|\\[\s\S]|\$(?![\[({]))+/);
const interpolatedSingleQuotedText = regex(/(?:[^'\\$]|\\[\s\S]|\$(?![\[({]))+/);

/*
 * Verbatim Jess spans must not terminate inside a static quoted string. These
 * skippers reject `$` forms that the dialect treats as structural, so raw
 * scanner consumers still leave interpolation to their typed grammar.
 */
const scanSkipDoubleQuoted = sequence(
  literal('"'),
  plainDoubleQuotedText,
  literal('"')
);
const scanSkipSingleQuoted = sequence(
  literal('\''),
  plainSingleQuotedText,
  literal('\'')
);

/*
 * The raw interior of a plain `( … )` value block (css-syntax-3 §5.4.7 simple
 * block). The structured `ParenValue` arm parses the interior as an ordinary
 * Jess `Value` and wins for every component-value form Jess models; this scan
 * is the fallback for the one residual Jess's value model deliberately omits —
 * a bare infix arithmetic operator between numeric operands (`(1 + 2)`), which
 * P17 keeps out of top-level values but which is still valid CSS inside a block.
 * The parens make it an inert component-value block, NOT the `$( … )` math
 * boundary, so the bytes are kept verbatim rather than evaluated. Nested groups,
 * strings and comments are inert exactly as they are for the base's own raw
 * paren scan, so an inner `)` cannot close the block early.
 */
const balancedParens = balanced(
  '(',
  ')',
  { skip: [blockComment, scanSkipDoubleQuoted, scanSkipSingleQuoted] }
);
const balancedBrackets = balanced(
  '[',
  ']',
  { skip: [blockComment, scanSkipDoubleQuoted, scanSkipSingleQuoted] }
);
const balancedBraces = balanced(
  '{',
  '}',
  { skip: [blockComment, scanSkipDoubleQuoted, scanSkipSingleQuoted] }
);
const rawParenInner = scanTo(
  literal(')'),
  { skip: [blockComment, scanSkipDoubleQuoted, scanSkipSingleQuoted, balancedParens, balancedBrackets, balancedBraces] }
);

/* Any text after an `@-expose`'s names, read whole so a malformed one is reported (P45); it never fails. */
const exposeRest = scanTo(
  choice(
    literal(';'),
    literal('{'),
    literal('}')
  ),
  { skip: [blockComment, scanSkipDoubleQuoted, scanSkipSingleQuoted, regex(/\\[^\n\r\f]/), balancedParens, balancedBrackets], orEOF: true }
);

/*
 * Jess's live `$` grammar does not permit CSS escapes in names. Keep that
 * dialect-local fact explicit while the value keyword leaf remains shared.
 */
const dollarName = regex(/-?[_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*/);

/*
 * An operator boundary inside a Jess expression is whitespace, and a block
 * comment is ordinary whitespace there (`$(2px /* nudge *\/ * 2)`). Recognizing
 * the comment as part of the boundary keeps the operator symbol a separate
 * grammar fact, so no reduction has to strip comment bytes back out of a token.
 */
const expressionBoundary = regex(/(?:[ \t\n\r\f]|\/\*(?:[^*]|\*(?!\/))*\*\/)+/);
const expressionProductSymbol = regex(/[*/%]/);
const expressionSumSymbol = regex(/[-+]/);
const expressionCompareSymbol = regex(/>=|<=|==|>|<|=/);

/*
 * `$if` conditions retain the CST's comparison spelling, which permits both
 * adjacent (`$a>5`) and spaced (`$a > 5`) operators. This is distinct from
 * expression interpolation, whose arithmetic/comparison grammar requires
 * spaces to avoid value-position ambiguity.
 */
const ifGuardCompareOperator = regex(/[ \t\n\r\f]*(?:>=|<=|==|>|<|=)[ \t\n\r\f]*/);

/*
 * Where every Jess keyword ends. A keyword is an identifier, and css-syntax-3
 * §4.3.11 consumes a valid escape (§4.3.8) into the identifier it follows, so
 * `and\61` is the one identifier `anda`, not the keyword `and` followed by
 * `\61`: a backslash continues the word exactly as an identifier code point
 * does. (A backslash before a newline is not an escape; it still ends no
 * keyword here, and is a parse error in every position these keywords take.)
 * @see https://drafts.csswg.org/css-syntax-3/#consume-name
 */
const IDENT_BOUNDARY = '-_a-zA-Z0-9\\u0080-\\uFFFF\\\\';

/*
 * This is intentionally the type-predicate namespace, not general function
 * syntax in a guard. The existing GuardNode evaluator accepts these names;
 * recognition retains a typed argument list and never routes through source.
 */
const guardUnaryTypePredicate = keywords(
  ['$type.iscolor', '$type.isnumber', '$type.isstring', '$type.iskeyword', '$type.ispixel', '$type.ispercentage', '$type.isem'],
  { boundary: IDENT_BOUNDARY }
);
const guardIsUnitPredicate = word('$type.isunit', IDENT_BOUNDARY);

/*
 * The reserved guard-predicate namespace. An expression atom uses this as a
 * negative lookahead so `$type.*` can never take a generic call tail and bypass
 * the closed, arity-checked predicate grammar above.
 */
const typeNamespace = regex(/\$type\./);

/*
 * `${…}` — the interpolation form for every NAME, SELECTOR, and STRING position.
 * Its body follows the one rule `[…]` already follows everywhere else in the
 * language, so this is not new vocabulary:
 *
 * `${foo}`      a bare NAME — the VARIABLE `$foo`. Less-style, and the default.
 * `${[foo]}`    bracketed — a LOOKUP, which in a name position is the PROPERTY
 * `foo` declared in scope.
 *
 * BARE-vs-BRACKETED is what carries the namespace, exactly as `[…]` does
 * everywhere else in the language. Quoting carries nothing: `[foo]` and
 * `["foo"]` are the same plain string (ledger P14), so quotes appear only when
 * the string is not a valid identifier — `${["foo bar"]}`.
 *
 * The bare form is the default because an interpolation position is a splice
 * point, not a place to compute; the bracketed form is the explicit opt-in for
 * the cases a bare name cannot reach. `${[$m[key]]}` is three bracket levels and
 * is deliberately left that way — the spelling is committed to, rather than
 * sugared around.
 *
 * Bare interpolation (no braces) is impossible because `-` is an identifier byte,
 * so `--$name-color` has no unambiguous name boundary.
 *
 * Consume `${` once, then branch on `[` versus a bare name; the bracket body
 * branches again on `$`, a name, or a quote. Those are disjoint continuation
 * sets, so this is structural factoring rather than five competing `${...}`
 * alternatives.
 *
 * Trivia inside the braces is padding, as anywhere `.jess` reads trivia
 * (`${ size }`, `${ /* lg *\/ size }` are `${size}`): the braces read the
 * document's trivia, and the bracket key is `noTrivia`, so `${[ x ]}`,
 * `${[$ x]}` and a quoted key's bytes stay exact. `$ {` is no opener.
 */
const dollarBraceStructure = parser(
  { trivia: whitespace },
  sequence(
    literal('${'),
    choice(
      noTrivia(sequence(
        literal('['),
        choice(
          sequence(
            literal('$'),
            dollarName
          ),
          dollarName,
          sequence(
            literal('\''),
            regex(/(?:[^'\\]|\\[\s\S])*/),
            literal('\'')
          ),
          sequence(
            literal('"'),
            regex(/(?:[^"\\]|\\[\s\S])*/),
            literal('"')
          )
        ),
        literal(']')
      )),
      dollarName
    ),
    literal('}')
  )
);

/*
 * Direct `$[...]` lookup is value/expression-only. Unlike `${...}`, it never
 * appears in a selector/name interpolation position.
 */
const dollarInterpolationStructure = noTrivia(sequence(
  literal('$['),
  choice(
    sequence(
      literal('$'),
      dollarName,
      literal(']')
    ),
    sequence(
      dollarName,
      literal(']')
    ),
    sequence(
      literal('\''),
      regex(/(?:[^'\\]|\\[\s\S])*/),
      literal('\''),
      literal(']')
    ),
    sequence(
      literal('"'),
      regex(/(?:[^"\\]|\\[\s\S])*/),
      literal('"'),
      literal(']')
    )
  )
));
const customPropertyChunk = regex(/(?:[-_a-zA-Z0-9\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))+/);
const selectorTextRun = regex(/[-_a-zA-Z0-9\u0080-\uffff]+/);

/*
 * The parent selector. `&` alone is a selector reference; `&` fused with an
 * identifier is the parent-NAME concatenation extension (`&__el`, `&--mod`,
 * `&-suffix`). `SimpleSelector.text` retaining `&` is already the canonical AST:
 * core's selector path identifies parent references from that text and performs
 * both the spec substitution and the name concatenation.
 *
 * Unlike Less's `staticAmpersand`, which fuses any `[-_a-zA-Z0-9\u0080-\uffff]*`
 * run, the fused tail here must be a valid CSS identifier. `&-1` is therefore a
 * positioned parse error in `.jess` \u2014 `-1` is not an identifier \u2014 and `&(-1)` is
 * its explicit spelling.
 */
const ampersand = regex(/&(?:--(?:[-_a-zA-Z0-9\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))*|-?(?:[_a-zA-Z\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))(?:[-_a-zA-Z0-9\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))*)?/);

/*
 * `&(X)` is the explicit spelling of the fused append: `&(-1)` appends `-1` to
 * the parent name exactly as Less's `&-1` does. It is the escape hatch for the
 * suffixes the fused form rejects, so its payload is Less's fused tail run.
 *
 * `&('')` (at-root output placement) and `&(nil)` are NOT append payloads and
 * stay out: `''` is an output-placement instruction with no AST v2 carrier, and
 * `nil` is not a Jess keyword. Neither may degrade into "append nothing", so the
 * payload is non-empty and excludes a bare `nil`.
 */
const ampersandAppendPayload = regex(/(?!nil\))[-_a-zA-Z0-9\u0080-\uffff]+/);

/*
 * The literal tail an authored value-position interpolation may carry: a unit
 * (`$(20)px`), a percent sign, or an identifier suffix (`$[name]-suffix`).
 */
const interpolatedValueTail = regex(/[-_a-zA-Z0-9\u0080-\uffff%]+/);

/*
 * One value-term slash boundary, with its authored whitespace on either side.
 * The negative lookahead keeps a comment opener (`/*`) out of the boundary so a
 * commented value still fails exactly where it did before.
 */
const valueSlashBoundary = regex(/[ \t\n\r\f]*\/(?!\*)[ \t\n\r\f]*/);

/**
 * A run of CSS delims (css-syntax-3 §4.3.1 delim-tokens) that `.jess` gives no
 * meaning outside `$( … )`: `alpha(opacity=50)`, `x: a~b`, `foo(a==b)`. It is
 * the css `punctuationValueCharacter` run less the characters `.jess` reads
 * itself: `$` (its execution forms), `@`, `&`, `%`, the `+ - * /` separators
 * and signs (a `*` is its own delim, `starDelim`), and `:` and `.` (see
 * `gluedDelim`). It may also open a call component (`<length>`).
 */
const delimRun = regex(/[=<>|~^?]+/);

/**
 * The same run after whitespace, where it may not start with `>` or `~`: there
 * a `.jess` block reads a selector's leading combinator, and `x: y > b { … }`
 * stays a declaration and a nested rule (`x: y` + `> b { … }`).
 */
const paddedDelimRun = regex(/[=<|^?][=<>|~^?]*/);

/**
 * The same run after whitespace inside a paren group, where no nested rule,
 * collection entry or named argument can start, so a `>`, `~` or `:` there is
 * a delim like the rest (`(a ~ b)`, `(3px > 2px)`, `(a : b)`).
 */
const groupPaddedDelimRun = regex(/[=<>|~^?:][=<>|~^?]*/);

/**
 * `:` and `.` join a run only glued on both sides, inside one authored
 * component (`progid:DXImageTransform.Microsoft.gradient(…)`). After
 * whitespace they open `.jess` structure instead: `name: value` (a collection
 * entry or a named argument) and a nested rule's `.class` selector. A `.` that
 * starts a number (`a.5em`) is that number's (css-syntax-3 §4.3.1).
 */
const gluedDelim = regex(/:|\.(?![0-9])/);

/** A `$` that opens a `$name`, a `$(`, a `$[` or, where no `${…}` was read, a `${`. */
const bareDollar = regex(/\$(?=[-_a-zA-Z\u0080-\uffff\\([{])/);

/**
 * `<general-enclosed>` text, an unquoted `url(…)` with no `${` in it included.
 * A `$` is text in that url, after a name (`a$b`), and where it opens no
 * `${`, `$(`, `$[` or `$name` (`$=`).
 */
const generalTemplateText = regex(/(?:[uU][rR][lL]\((?:[^"'()\\$]|\\[\s\S]|\$(?!\{))*\)|[^$:()\[\]{}'"\\/]|\\[\s\S]|\$(?![-_a-zA-Z\u0080-\uffff\\([{])|(?<=[-_a-zA-Z0-9\u0080-\uffff])\$(?![([{]))+/);

/* CSS at-rule URL bodies stay closed to Jess value syntax. */
const plainUrlInner = regex(/(?:[^"'()\\$ \t\n\r\f\x00-\x08\x0B\x0E-\x1F\x7F]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))+/);

/*
 * An unquoted declaration-value URL recognizes `${...}` as its sole dynamic
 * segment. Every other `$` remains CSS URL-token text, so `$foo` and
 * `$[key]` do not become Jess value lookups. Whitespace, quotes, and
 * parentheses stay outside this closed URL slice.
 *
 * `\\` is excluded from the plain-character class so a backslash can only start
 * the css-syntax-3 §4.3.6 escape alternative, exactly as `plainUrlInner` and the
 * shared css `urlInner` do. Otherwise `url(a\ b.png)` / `url(a\)b.png)` would
 * read the backslash as literal text and stop at the following escaped space or
 * paren — valid CSS the base dialects accept.
 */
const unquotedUrlText = regex(/(?:[^"'()\\$ \t\n\r\f\x00-\x08\x0B\x0E-\x1F\x7F]|\$(?!\{)|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))+/);

/*
 * Jess's compiler namespace: the `@-\u2026` names a module directive lowers to. They
 * are not CSS output, so they must never be claimed by the generic at-rule arms
 * or captured as opaque bytes \u2014 their own typed productions own them, and a
 * malformed one must report its own error rather than silently degrade.
 */
const compilerAtRuleName = keywords(
  ['@-use', '@-compose', '@-export', '@-import', '@-from', '@-expose'],
  { boundary: IDENT_BOUNDARY, caseInsensitive: true }
);

const charsetAtRuleName = word('@charset', IDENT_BOUNDARY, { caseInsensitive: true });
const exposeAtRuleName = word('@-expose', IDENT_BOUNDARY, { caseInsensitive: true });
const importAtRuleName = word('@import', IDENT_BOUNDARY, { caseInsensitive: true });
const propertyAtRuleName = word('@property', IDENT_BOUNDARY, { caseInsensitive: true });
const scopeAtRuleName = word('@scope', IDENT_BOUNDARY, { caseInsensitive: true });

/** The `null` LITERAL's word (§4.3). Boundary-guarded, so `nullish` stays an ordinary identifier. */
const nullWord = word('null', IDENT_BOUNDARY);

/*
 * NOT exported, and must never be. The body is written entirely in parseman's
 * macro vocabulary (`makeWord`, `sequence`, `node`, ...), which exists only at
 * build time -- the macro plugin lowers each call site into inline JS and the
 * package emits no runtime `parseman` combinator import. Exporting the factory
 * makes the plugin emit a live runtime binding for it whose body still names
 * the macro-only identifiers, so the export throws
 * `ReferenceError: makeWord is not defined` the first time anyone calls it.
 * That artifact shipped until 205eba3c4 split each compiled grammar into its
 * own entry and tree-shook the factory out. `scripts/check-macro-buildable.mjs`
 * now fails the build if any built module references an undefined identifier.
 */
const jessFactory = (g: JessRules & SharedSyntax) => {
  const caseInsensitiveWhen = makeWhen({ caseInsensitive: true });
  const syntaxWord = makeWord(IDENT_BOUNDARY);

  /*
   * Names another typed production owns in EVERY position, statement included:
   * `@charset` and `@import` have their own statement productions, `@supports`
   * is a conditional group whose statement spelling CSS rejects outright, and
   * the compiler namespace is not CSS output at all. A generic header must not
   * steal any of them.
   */
  const typedAtRuleStatementNames = [
    '@charset', '@import', '@supports',
    '@-use', '@-compose', '@-export', '@-import', '@-from', '@-expose'
  ];

  const VariableReference = node<Lookup>(
    'VariableReference',
    choice(
      noTrivia(sequence(
        literal('$^'),
        dollarName
      )),
      noTrivia(sequence(
        literal('$'),
        dollarName
      ))
    ),
    (children, _fields, span) => withSourceSpan(
      variableReference(
        requireToken(children.at(-1)).value,
        requireToken(children[0]).value === '$^' ? 'scoped' : 'live',
        tokenSource(children)
      ),
      span
    )
  );
  const ExpressionScopedReference = node<Lookup>(
    'VariableReference',
    noTrivia(sequence(
      literal('^'),
      dollarName
    )),
    (children, _fields, span) => withSourceSpan(
      variableReference(
        requireToken(children[1]).value,
        'scoped',
        tokenSource(children)
      ),
      span
    )
  );
  const DeclarationReference = node<Lookup>(
    'DeclarationReference',
    noTrivia(literal('$')),
    (_children, _fields, span) => withSourceSpan(declarationReference('$'), span)
  );
  const DollarBrace = node<Interpolation>(
    'DollarBrace',
    dollarBraceStructure,
    (children, _fields, span) => dollarBraceInterpolation(
      children,
      span
    )
  );
  const DollarInterp = node<Interpolation>(
    'DollarInterp',
    dollarInterpolationStructure,
    (children, _fields, span) => interpolationFromChildren(
      children,
      span
    )
  );

  /*
   * The expression-context spelling of `${…}`, for the quoted-string family that
   * reduces to an `ExpressionFact` rather than a bare `Interpolation`.
   */
  const ExpressionDollarBrace = node<ExpressionFact>(
    'ExpressionDollarBrace',
    dollarBraceStructure,
    (children, _fields, span) => {
      return { value: dollarBraceInterpolation(
        children,
        span
      ), src: tokenSource(children) };
    }
  );
  const ExpressionDollarInterp = node<ExpressionFact>(
    'ExpressionDollarInterp',
    dollarInterpolationStructure,
    (children, _fields, span) => ({ value: interpolationFromChildren(
      children,
      span
    ), src: tokenSource(children) })
  );
  const ExpressionProductOperator = node<JessOperatorFact>(
    'ExpressionProductOperator',
    noTrivia(sequence(
      expressionBoundary,
      expressionProductSymbol,
      expressionBoundary
    )),
    (children, _fields, span) => ({ value: requireToken(children[1]).value, src: tokenSource(children), start: span.start })
  );
  const ExpressionSumOperator = node<JessOperatorFact>(
    'ExpressionSumOperator',
    noTrivia(sequence(
      expressionBoundary,
      expressionSumSymbol,
      expressionBoundary
    )),
    (children, _fields, span) => ({ value: requireToken(children[1]).value, src: tokenSource(children), start: span.start })
  );
  const ExpressionCompareOperator = node<JessOperatorFact>(
    'ExpressionCompareOperator',
    noTrivia(sequence(
      expressionBoundary,
      expressionCompareSymbol,
      expressionBoundary
    )),
    (children, _fields, span) => ({ value: requireToken(children[1]).value, src: tokenSource(children), start: span.start })
  );
  const ExpressionDeclarationReference = node<ExpressionFact>(
    'ExpressionDeclarationReference',

    /*
     * The optional `$` is only the explicit declaration-root spelling. A
     * leading `.` remains expression-only because this production is reachable
     * only from ExpressionAtom, while `.1` stays on the Dimension path.
     */
    noTrivia(sequence(
      optional(g.DeclarationReference),
      literal('.'),
      dollarName,
      many(choice(
        g.ExpressionReferenceCallTail,
        g.ReferenceTail
      ))
    )),
    (children, _fields, span) => {
      const rooted = children.some(child => isValueNode(child) && child.type === 'Lookup' && child.kind === 'entry');
      const name = requireToken(children.find((child): child is Token => isToken(child) && child.value !== '.')).value;
      const sourceRoot = rooted ? '$' : '';
      const base = withSourceSpan(declarationReference('$'), span);
      const tails = children.filter(isJessReferenceTail);
      const raw = `${sourceRoot}.${name}${tails.map(tail => tail.src).join('')}`;
      return { value: withSourceSpan(reference(
        base,
        [
          lookupStep('member', name),
          ...tails.map(tail => tail.step)
        ],
        raw
      ), span), src: raw };
    }
  );

  /**
   * `&` in a value or an expression is the parent selector, the selector of the
   * rule it is evaluated in, or `null` outside a rule, as in SCSS (owner
   * 2026-10-19: "& should also be accepted as a value in .jess IMO").
   */
  const ParentSelector = node<Lookup>(
    'ParentSelector',
    literal('&'),
    (_children, _fields, span) => withSourceSpan(parentSelectorReference(), span)
  );
  const ExpressionCallArgument = node<JessMixinCallArgument>(
    'ExpressionCallArgument',
    choice(
      sequence(
        literal('$'),
        dollarName,
        literal(':'),
        g.ExpressionLogical
      ),
      g.ExpressionLogical
    ),
    (children) => {
      const fact = children.find(isExpressionFact);
      if (fact === undefined) {
        throw new TypeError('Jess expression call argument lost its value.');
      }
      const named = children.some(child => isToken(child) && child.value === ':');
      const name = named
        ? children.find((child): child is Token => isToken(child) && child.value !== '$' && child.value !== ':')
        : undefined;
      return callArg(fact.value, name?.value, false, name === undefined ? undefined : '$');
    }
  );
  const ExpressionReferenceCallTail = node<JessReferenceTail>(
    'ExpressionReferenceCallTail',
    noTrivia(sequence(
      literal('('),
      parser(
        { trivia: whitespace },
        optional(oneOrMoreSep(
          g.ExpressionCallArgument,
          literal(',')
        ))
      ),
      optional(rawWhitespace),
      literal(')')
    )),
    (children) => {
      const args = children.filter(isJessMixinCallArgument);
      return {
        step: referenceCall(args),
        src: `(${args.map(arg => (arg.name === undefined ? '' : `$${arg.name}: `) + referenceArgSource(arg.value)).join(', ')})`
      };
    }
  );
  const ExpressionAtom = node<ExpressionFact>(
    'ExpressionAtom',

    /*
     * `$name` references dominate expression atoms; try VarReference before the
     * `$[` lookup form (disjoint on the char after `$`) so a plain
     * reference does not first enter and roll back the DollarInterp node frame.
     * The reference keeps its accessor AND call tails here so a member read and
     * a call are the SAME grammar facts in arithmetic position that they already
     * are in value position — that is what lets `$(…)` nest calls to any depth
     * (`$($double($double($n)))`), since each argument is itself an ordinary
     * value. A parenthesized sub-group is the explicit precedence boundary.
     *
     * The `$type.` namespace is the one exception, and it gets the second arm:
     * this atom is shared with `$if`/`when`, where `$type.isnumber($x)` must
     * keep reducing through the arity-checked `GuardCall` predicate
     * syntax. Letting it take a generic call tail would silently admit
     * `$type.unknown($x)` and every wrong-arity spelling the guard grammar
     * exists to reject. Bare-name calls stay out of the atom entirely for the
     * same reason — `default()` is mixin-only syntax.
     */
    choice(
      noTrivia(sequence(
        not(typeNamespace),
        g.VariableReference,
        many(choice(
          g.ExpressionReferenceCallTail,
          g.ReferenceTail
        ))
      )),
      noTrivia(sequence(
        g.ExpressionScopedReference,
        many(choice(
          g.ExpressionReferenceCallTail,
          g.ReferenceTail
        ))
      )),
      noTrivia(sequence(
        g.VariableReference,
        many(g.ReferenceTail)
      )),
      g.ExpressionDeclarationReference,
      g.ExpressionDollarInterp,
      ParentSelector,
      g.Dimension,
      g.Color,
      g.ExpressionQuoted,

      /*
       * A paren group, or a comma list in one: the `Block` of a `List` a value
       * position builds for `(1, 2)`. Well-formed input parses (ledger P45);
       * math on the list is an evaluation error (V36).
       */
      sequence(
        literal('('),
        oneOrMoreSep(g.ExpressionLogical, literal(',')),
        literal(')')
      ),

      /*
       * NOTE: a BARE-name call (`max(1, 2)`) is deliberately NOT an atom here.
       * This atom is shared with `$if`/`when` conditions, which must keep
       * rejecting the mixin-only `default()` form; admitting bare calls would
       * make `default()` a legal condition. Dispatch reaches an expression only
       * through the `$fn(…)` reference tail above, which cannot spell `default()`.
       */
      /*
       * `null` is the LITERAL (§4.3), tried before the generic identifier so an
       * expression operand carries the absent VALUE rather than an identifier
       * that spells one — that is what makes `$(1 + null)` be `1` and
       * `$if (null)` take the false branch. The word boundary keeps `nullish`
       * an ordinary keyword.
       */
      g.NullLiteral,
      g.Keyword
    ),
    (children, _fields, span) => {
      if (isToken(children[0]) && requireToken(children[0]).value === '(') {
        const items = children.filter(isExpressionFact);
        const value = items.length === 1 ? items[0]!.value : list(items.map(item => item.value), ',');
        return { value: block(value), src: `(${items.map(item => item.src).join(', ')})` };
      }
      if (isJessReferenceTail(children[1])) {
        const base = requireValueNode(children[0]);
        if (base.type !== 'Lookup' || (base.kind !== 'var' && base.kind !== 'entry')) {
          throw new TypeError('Jess expression reference base must be a variable or declaration reference.');
        }
        const tails = children.slice(1).map(requireJessReferenceTail);
        const memberReference = base.kind === 'var' ? declarationMemberReferenceFromVariableBase(base, tails) : null;
        const raw = memberReference?.raw ?? `${referenceBaseSource(base)}${tails.map(tail => tail.src).join('')}`;
        return { value: withSourceSpan(memberReference ?? reference(
          base,
          tails.map(tail => tail.step),
          raw
        ), span), src: raw };
      }
      if (isExpressionFact(children[0])) {
        return requireExpressionFact(children[0]);
      }
      const value = requireValueNode(children[0]);
      return { value, src: expressionSource(value) };
    }
  );
  const ExpressionProduct = node<ExpressionFact>(
    'ExpressionProduct',
    noTrivia(sequence(
      g.ExpressionAtom,
      many(sequence(
        ExpressionProductOperator,
        g.ExpressionAtom
      ))
    )),
    (children, _fields, span) => foldExpression(children, span)
  );
  const ExpressionSum = node<ExpressionFact>(
    'ExpressionSum',
    noTrivia(sequence(
      g.ExpressionProduct,
      many(sequence(
        ExpressionSumOperator,
        g.ExpressionProduct
      ))
    )),
    (children, _fields, span) => foldExpression(children, span)
  );
  const ExpressionCompare = node<ExpressionFact>(
    'ExpressionCompare',
    noTrivia(sequence(
      g.ExpressionSum,
      optional(sequence(
        ExpressionCompareOperator,
        g.ExpressionSum
      ))
    )),
    (children, _fields, span) => {
      if (children.length === 1) {
        return requireExpressionFact(children[0]);
      }
      const left = requireExpressionFact(children[0]);
      const operator = requireJessOperatorFact(children[1]);
      const right = requireExpressionFact(children[2]);
      const src = `${left.src}${operator.src}${right.src}`;
      return { value: withSourceSpan(condition(
        guardCompare('cmp', operator.value, left.value, right.value, false),
        src
      ), span), src };
    }
  );

  /*
   * `not` / `and` / `or` in EXPRESSION VALUE position (§4.5.5). They are
   * operators in their own right, never calls: `and` / `or` return an OPERAND
   * and short-circuit (`$a or $default` is `$a` when truthy), and `not` returns
   * a `Bool`. Conditions truthiness-test the result (§4.4), which is what makes
   * `truthy($a and $b)` exactly `truthy($a) and truthy($b)` and lets ONE
   * semantics serve both this ladder and the guard ladder.
   *
   * This ladder and `IfGuardAnd`/`IfGuardOr` stay DISTINCT productions even
   * though they agree observationally in condition position (§4.5.5): one folds
   * VALUES, the other folds guard nodes.
   *
   * §4.5.4's two constraints are structural here, not checks bolted on:
   *   - `not` ALWAYS takes parens, because `literal('(')` follows the keyword
   *     with nothing optional between them — `not true` never matches.
   *   - a bare comparison is not an `and`/`or` operand, because the operand is
   *     `ExpressionSum`; `($x = 1px or $x = 2px)` therefore stays a parse error
   *     while `(($x = 1px) or ($x = 2px))` reaches the same operand through the
   *     atom's parenthesized arm.
   */
  const ExpressionNot = node<ExpressionFact>(
    'ExpressionNot',
    sequence(
      g.LogicalNot,
      literal('('),
      g.ExpressionLogical,
      literal(')')
    ),
    (children) => {
      const inner = requireExpressionFact(children[2]);
      const src = `not(${inner.src})`;
      return { value: condition(guardNot(guardValue('truth', inner.value, 1), requireToken(children[0]).value, NO_SPAN, 0), src), src };
    }
  );
  const ExpressionLogicalOperand = node<ExpressionFact>(
    'ExpressionLogicalOperand',
    choice(
      g.ExpressionNot,
      g.ExpressionSum
    ),
    children => requireExpressionFact(children[0])
  );
  const ExpressionAnd = node<ExpressionFact>(
    'ExpressionAnd',
    sequence(
      g.ExpressionLogicalOperand,
      oneOrMore(sequence(
        g.LogicalAnd,
        g.ExpressionLogicalOperand
      ))
    ),
    children => foldLogicalExpression('and', children)
  );
  const ExpressionOr = node<ExpressionFact>(
    'ExpressionOr',
    sequence(
      g.ExpressionLogicalOperand,
      oneOrMore(sequence(
        g.LogicalOr,
        g.ExpressionLogicalOperand
      ))
    ),
    children => foldLogicalExpression('or', children)
  );
  const ExpressionLogical = node<ExpressionFact>(
    'ExpressionLogical',

    /*
     * Both chained arms share their first operand with the shorter forms, so
     * they are transactional for the same reason `IfGuard` makes its comparison
     * arm transactional: a missing `and` must return recognition to `or`, and a
     * missing operator to the bare comparison, rather than committing the head.
     * Mixed chains group explicitly, exactly as the guard ladder requires.
     */
    choice(
      attempt(g.ExpressionAnd),
      attempt(g.ExpressionOr),
      g.ExpressionNot,
      g.ExpressionCompare
    ),
    children => requireExpressionFact(children[0])
  );

  /*
   * Mixin guards use the same structural GuardNode model as $if. Keep the
   * documented Jess condition rule strict: a comparison participating in an
   * and/or chain must be parenthesized; mixed chains must group explicitly.
   * No source string is retained or reparsed after recognition.
   */
  const GuardValue = node<GuardNode>(
    'GuardValue',
    g.ExpressionSum,
    reduceGuardTruth
  );
  const GuardCompare = node<GuardNode>(
    'GuardCompare',
    sequence(
      g.ExpressionSum,
      regex(/>=|<=|==|>|<|=/),
      g.ExpressionSum
    ),
    reduceGuardCompare
  );
  const GuardCall = node<GuardNode>(
    'GuardCall',
    choice(
      sequence(
        guardUnaryTypePredicate,
        literal('('),
        g.ValueSpaceGroup,
        literal(')')
      ),
      sequence(
        guardIsUnitPredicate,
        literal('('),
        g.ValueSpaceGroup,
        optional(sequence(
          literal(','),
          g.ValueSpaceGroup
        )),
        literal(')')
      )
    ),
    children => guardCall(requireToken(children[0]).value.slice('$type.'.length), children.filter(isValueNode), 0)
  );
  const GuardPrimary = node<GuardNode>(
    'GuardPrimary',
    choice(
      sequence(
        g.LogicalNot,
        literal('('),
        g.MixinGuard,
        literal(')')
      ),
      sequence(
        literal('('),
        g.MixinGuard,
        literal(')')
      ),
      sequence(
        syntaxWord('default'),
        literal('('),
        literal(')')
      ),
      g.GuardCall,
      g.GuardValue
    ),
    (children) => {
      if (children.length === 1) {
        return requireGuardNode(children[0]);
      }
      if (requireToken(children[0]).value.toLowerCase() === 'not') {
        return guardNot(inParens(requireGuardNode(children[2])), requireToken(children[0]).value, NO_SPAN, 0);
      }
      if (requireToken(children[0]).value === '(') {
        return inParens(requireGuardNode(children[1]));
      }
      return guardDefault(0);
    }
  );
  const GuardAnd = node<GuardNode>(
    'GuardAnd',
    sequence(
      g.GuardPrimary,
      oneOrMore(sequence(
        g.LogicalAnd,
        g.GuardPrimary
      ))
    ),
    reduceGuardAnd
  );
  const GuardOr = node<GuardNode>(
    'GuardOr',
    sequence(
      g.GuardPrimary,
      oneOrMore(sequence(
        g.LogicalOr,
        g.GuardPrimary
      ))
    ),
    reduceGuardOr
  );
  const MixinGuard = node<GuardNode>(
    'MixinGuard',
    choice(
      g.GuardAnd,
      g.GuardOr,
      g.GuardCompare,
      g.GuardPrimary
    ),
    children => requireGuardNode(children[0])
  );
  const Expression = node<Interpolation>(
    'Expression',
    sequence(
      literal('$('),
      g.ExpressionLogical,
      literal(')')
    ),

    /*
     * `$()` is the explicit arithmetic boundary. Preserve that execution fact
     * in the canonical value graph so division operates under parens-division.
     * An `Expression` is a COMPUTATION BOUNDARY, not an authored group: the
     * parens are the `$(` and `)` of this very spelling, so they open the math
     * context without ever reaching output — otherwise `$(foo)` would emit a
     * paren pair nobody wrote.
     */
    children => interpolation([{ ref: expression(requireExpressionFact(children.find(isExpressionFact)).value), unquote: true }])
  );
  const ExpressionInterpolation = node<ExpressionFact>(
    'ExpressionInterpolation',
    sequence(
      literal('$('),
      g.ExpressionLogical,
      literal(')')
    ),
    (children) => {
      const body = requireExpressionFact(children.find(isExpressionFact));

      /*
       * Quoted/template positions retain the same explicit `$()` evaluation
       * boundary as a standalone expression. Otherwise the AST silently loses
       * parens-division semantics depending on where the expression appears.
       */
      return {
        value: interpolation([{ ref: expression(body.value), unquote: true }]),
        src: children.map(child => isExpressionFact(child) ? body.src : requireToken(child).value).join('')
      };
    }
  );

  /*
   * Every quoted arm is `noTrivia`: string contents are literal bytes, so the
   * ambient trivia must not reach inside a string and silently drop a leading
   * space or swallow a `//` run as a line comment.
   *
   * An interpolated `$( … )` inside a string must NOT inherit that `noTrivia`:
   * the expression rule is SHARED, so a single no-trivia call site strips trivia
   * from every `$( … )` in the document and `$( 1px + 1px )` stops parsing.
   * These two re-enter the ambient trivia for the nested expression only.
   */
  const quotedExpressionInterpolationParser = parser(
    { trivia: whitespace },
    g.ExpressionInterpolation
  );

  /*
   * An interpolating string's content: text and `${…}` / `$( … )` holes, each
   * hole reduced to a fact carrying its source spelling. Shared by the value
   * and expression quoted families, which differ only in the escape they allow.
   */
  const interpolatedDoubleQuotedContent = many(choice(
    g.ExpressionDollarBrace,
    quotedExpressionInterpolationParser,
    interpolatedDoubleQuotedText
  ));
  const interpolatedSingleQuotedContent = many(choice(
    g.ExpressionDollarBrace,
    quotedExpressionInterpolationParser,
    interpolatedSingleQuotedText
  ));

  /*
   * The escape is an OPTIONAL PREFIX on the quoted body, not a second spelling
   * of it. `~` used to lead its own full copy of each arm, so the body was
   * written twice per quote character and the two copies were free to drift —
   * the same one-fact-several-copies shape that let SCSS module paths lose
   * their escape arm. `optional` emits no child when absent, so the reducers'
   * positional indices are the ones they always were: `~` at 0 when written,
   * the opening quote at 0 otherwise.
   * Shared across the value, static, and expression quoted families; only the
   * interp-bearing arms and the reducer differ.
   */
  const staticDoubleQuoted = noTrivia(sequence(
    optional(literal('~')),
    literal('"'),
    plainDoubleQuotedText,
    literal('"')
  ));
  const staticSingleQuoted = noTrivia(sequence(
    optional(literal('~')),
    literal('\''),
    plainSingleQuotedText,
    literal('\'')
  ));
  const Quoted = node<Quoted>(
    'Quoted',
    choice(
      staticDoubleQuoted,
      staticSingleQuoted,

      /*
       * The same optional `~` leads the interp-bearing arms, so the escape is
       * written once per quote character rather than once per arm. A string
       * reduces to one `Quoted` whether or not it interpolates or is escaped
       * (`~"a$(b)"` carries its content template in `interp`), so what the
       * escape means stays an eval-time decision over the same node as `~"a"`.
       */
      noTrivia(sequence(
        optional(literal('~')),
        literal('"'),
        interpolatedDoubleQuotedContent,
        literal('"')
      )),
      noTrivia(sequence(
        optional(literal('~')),
        literal('\''),
        interpolatedSingleQuotedContent,
        literal('\'')
      ))
    ),
    quotedFromChildren
  );

  /*
   * CSS statement/header strings are deliberately static facts. Keeping this
   * separate from the general Jess quoted form makes `$[…]`/`$(…)` fail as
   * grammar recognition, rather than reaching a reducer that could throw a
   * non-SyntaxError from the public parse path.
   */
  const LiteralQuoted = node<Quoted>(
    'Quoted',
    choice(
      staticDoubleQuoted,
      staticSingleQuoted
    ),
    (children) => {
      if (requireToken(children[0]).value === '~') {
        const quote = requireToken(children[1]).value;
        const content = requireToken(children[2]).value;
        return quoted(
          `~${quote}${content}${quote}`,
          content,
          quote,
          true
        );
      }
      const open = requireToken(children[0]).value;
      const content = requireToken(children[1]).value;
      return quoted(
        `${open}${content}${open}`,
        content,
        open,
        false
      );
    }
  );

  /*
   * These are source facts, not resolution instructions. The parser owns only
   * the static authored path/binding structure; Context-dispatched plugins own
   * loading, target classification, and execution.
   */
  const moduleBindingName = regex(/-?[_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*/);
  const moduleAsClause = sequence(
    syntaxWord('as'),
    moduleBindingName
  );
  const styleImportAsClause = sequence(
    syntaxWord('as'),
    choice(
      literal('*'),
      moduleBindingName
    )
  );

  /*
   * Module configuration block (spec R6 Part E). `.jess` spells it as a rule-style
   * `{ … }` of ordinary `$x:` assignments after `with`/`set`, not a `with (map)`
   * paren form. `with` configures this import edge only; `set` persists onward.
   */
  const StyleImportConfig = node<StyleImportConfig>(
    'StyleImportConfig',
    sequence(
      choice(syntaxWord('with'), syntaxWord('set')),
      literal('{'),
      many(g.VariableDeclaration),
      literal('}')
    ),
    (children) => {
      const kind = requireToken(children[0]).value === 'set' ? 'set' : 'with';
      const bindings = children.filter(
        (child): child is VariableDeclaration =>
          typeof child === 'object' && child !== null && 'type' in child && child.type === 'VariableDeclaration'
      );
      return { kind, bindings };
    }
  );
  const styleImportDirective = keywords(['@-compose', '@-export', '@-import'], {
    boundary: IDENT_BOUNDARY
  });
  const StyleImport = node<StyleImport>(
    'StyleImport',
    dispatch(
      styleImportDirective,
      when(
        '@-compose',
        sequence(
          routed(),
          g.Quoted,
          optional(styleImportAsClause),
          optional(g.StyleImportConfig),
          optional(literal(';'))
        )
      ),
      when(
        '@-export',
        sequence(
          routed(),
          g.Quoted,
          optional(literal(';'))
        )
      ),
      when(
        '@-import',
        sequence(
          routed(),
          g.Quoted,
          optional(literal(';'))
        )
      )
    ),
    (children, _fields, span) => {
      const source = requireToken(children[0]).value;
      const path = requireLiteralQuoted(children[1]);
      const names = children.slice(2).filter(isToken)
        .map(requireToken).map(token => token.value);
      if (source === '@-compose') {
        const config = children.find(
          (child): child is StyleImportConfig =>
            typeof child === 'object' && child !== null && !('type' in child) && 'kind' in child && 'bindings' in child
        ) ?? null;
        return withSourceSpan(styleImport('@-compose', path, {
          mode: 'compose',
          namespace: names.find(name => name !== 'as' && name !== ';') ?? null,
          config
        }), span);
      }
      if (source === '@-export') {
        return withSourceSpan(styleImport('@-export', path, { mode: 'compose', forward: true }), span);
      }
      if (source === '@-import') {
        return withSourceSpan(styleImport('@-import', path, { mode: 'import' }), span);
      }
      throw new TypeError('Jess grammar produced an unknown style import form.');
    }
  );

  /** `@-expose brand, gap;` exposes variables by bare name (ledger A1, A20); any other shape is reported (P45). */
  const ExposeStatement = node<VariableExpose | VariableDeclaration>(
    'ExposeStatement',
    sequence(
      exposeAtRuleName,
      choice(
        field('declaration', g.VariableDeclaration),
        sequence(
          optional(oneOrMoreSep(field('name', dollarName), literal(','))),
          field('rest', exposeRest),
          optional(choice(
            field('block', balancedBraces),
            literal(';')
          ))
        )
      )
    ),
    (_children, fields, span, _rawChildren, _triviaLog, state) => exposeFrom(fields, span, state)
  );
  const ModuleSpecifier = node<ModuleImportSpecifier>(
    'ModuleSpecifier',
    sequence(
      moduleBindingName,
      optional(moduleAsClause)
    ),
    children => ({
      name: requireToken(children[0]).value,
      alias: children.length === 3 ? requireToken(children[2]).value : null
    })
  );
  const moduleSpecifierList = oneOrMoreSep(
    g.ModuleSpecifier,
    literal(',')
  );
  const moduleImportDirective = keywords(['@-use', '@-from'], {
    boundary: IDENT_BOUNDARY
  });
  const ModuleImport = node<ModuleImport>(
    'ModuleImport',
    dispatch(
      moduleImportDirective,
      when(
        '@-use',
        sequence(
          routed(),
          g.Quoted,
          optional(styleImportAsClause),
          optional(literal(';'))
        )
      ),
      when(
        '@-from',
        sequence(
          routed(),
          g.Quoted,
          syntaxWord('import'),

          /*
           * Left-factored on the specifier: as two arms, every plain
           * `import a;` parsed it, failed the `,`, and parsed it again. The
           * three arms now start on `*`, `(` and an identifier — disjoint, so
           * nothing backtracks and arm order is inert.
           */
          choice(
            sequence(
              literal('*'),
              moduleAsClause
            ),
            sequence(
              literal('('),
              moduleSpecifierList,
              literal(')')
            ),
            sequence(
              g.ModuleSpecifier,
              optional(sequence(
                literal(','),
                literal('('),
                moduleSpecifierList,
                literal(')')
              ))
            )
          ),
          optional(literal(';'))
        )
      )
    ),
    (children, _fields, span) => {
      const source = requireToken(children[0]).value;
      const path = requireLiteralQuoted(children[1]);
      if (source === '@-use') {
        const names = children.slice(2).filter(isToken)
          .map(requireToken).map(token => token.value);
        return withSourceSpan(moduleImport(
          path,
          'use',
          names.find(name => name !== 'as' && name !== ';') ?? null
        ), span);
      }
      if (source !== '@-from') {
        throw new TypeError('Jess grammar produced an unknown module import form.');
      }
      const star = children.find((child): child is Token => isToken(child) && child.value === '*');
      if (star !== undefined) {
        const tokens = children.filter(isToken)
          .map(requireToken).map(token => token.value);
        const asIndex = tokens.indexOf('as');
        return withSourceSpan(moduleImport(
          path,
          'from',
          asIndex >= 0 ? tokens[asIndex + 1] ?? null : null
        ), span);
      }
      const imports = children.filter((child): child is ModuleImportSpecifier => typeof child === 'object' && child !== null && 'name' in child && 'alias' in child);
      const hasNamedGroup = children.some(child => isToken(child) && child.value === '(');
      if (!hasNamedGroup) {
        if (imports.length !== 1) {
          throw new TypeError('Jess grammar produced invalid default module import bindings.');
        }
        return withSourceSpan(moduleImport(
          path,
          'from',
          null,
          [],
          imports[0]!.name
        ), span);
      }
      const commaBeforeNamedGroup = children.some((child, index) => index > 0 && isToken(child) && child.value === ',' && children.slice(index + 1).some(next => isToken(next) && next.value === '('));
      return withSourceSpan(commaBeforeNamedGroup
        ? moduleImport(
            path,
            'from',
            null,
            imports.slice(1),
            imports[0]!.name
          )
        : moduleImport(
            path,
            'from',
            null,
            imports
          ), span);
    }
  );
  const ExpressionQuoted = node<ExpressionFact>(
    'ExpressionQuoted',
    choice(
      staticDoubleQuoted,
      staticSingleQuoted,
      noTrivia(sequence(
        literal('"'),
        interpolatedDoubleQuotedContent,
        literal('"')
      )),
      noTrivia(sequence(
        literal('\''),
        interpolatedSingleQuotedContent,
        literal('\'')
      ))
    ),
    quotedExpressionFact
  );

  /*
   * The `null` LITERAL (§4.3) — a rule of its own, so the identifier positions
   * that must keep reading `null` as a plain name (a lookup key, a media/container
   * name, a @keyframes name) are untouched: only the positions that reference this
   * rule admit the literal.
   */
  const NullLiteral = node<Null>(
    'Null',
    nullWord,
    () => NULL_NODE
  );

  const UrlInterpolatedValue = node<Interpolation>(
    'UrlInterpolatedValue',
    noTrivia(sequence(
      optional(unquotedUrlText),
      g.DollarBrace,
      many(choice(
        unquotedUrlText,
        g.DollarBrace
      ))
    )),
    (children) => {
      const parts: Interpolation['parts'] = [];
      for (const child of children) {
        if (isInterpolation(child)) {
          parts.push(...child.parts);
        } else {
          parts.push({ lit: requireToken(child).value });
        }
      }
      return interpolation(parts);
    }
  );

  /*
   * Static CSS at-rule headers use this closed URL production. Value-position
   * URLs route through IdentifierOrFunction below, where dynamic Jess segments
   * are a deliberate override of this static CSS leaf.
   *
   * The one dynamic admission is the same `${…}` body the value-position
   * `UrlFunction` already accepts, so an `@import url(${path})` prelude carries
   * a real interpolation to resolve instead of choking on the `{`. `PlainUrlInner`
   * excludes `$`, so it never competes for that opener.
   */
  const Url = node<Url>(
    'Url',
    sequence(
      g.UrlOpen,
      noTrivia(sequence(
        optional(choice(
          g.LiteralQuoted,
          g.UrlInterpolatedValue,
          g.PlainUrlInner
        )),
        literal(')')
      ))
    ),
    urlFromChildren
  );

  /*
   * The fused form and its explicit `&(X)` spelling reduce to one canonical
   * `SimpleSelector.text`, so `&(-1)` and Less's `&-1` hand core identical input.
   * The parenthesized arm leads: the fused terminal would otherwise commit the
   * bare `&` of `&(-1)` and strand its payload.
   */
  const Parent = node<SimpleSelector>(
    'SimpleSelector',
    choice(
      sequence(
        literal('&('),
        ampersandAppendPayload,
        literal(')')
      ),
      ampersand
    ),
    (children) => {
      const head = requireToken(children[0]).value;
      return simpleSelector(head === '&(' ? `&${requireToken(children[1]).value}` : head);
    }
  );

  /*
   * Cheap `${…}` lookahead so an ordinary `.card` simple selector does not
   * consume its `[.#]`+text run, fail the required interpolation, and backtrack a
   * re-parse through BasicSelector. The predicate mirrors this arm's own
   * leading shape (optional class/id sigil + selector-text run) and requires an
   * interpolation opener immediately after it, so the opener is bound to THIS
   * simple selector and a sibling selector's interpolation never falsely admits
   * a plain one.
   */
  const interpolatedSimpleAhead = peek(regex(/[.#]?[-_a-zA-Z0-9\u0080-\uffff]*\$\{/));
  const InterpolatedSimple = node<SimpleSelector>(
    'InterpolatedSimple',
    noTrivia(sequence(
      interpolatedSimpleAhead,
      optional(regex(/[.#]/)),
      many(selectorTextRun),
      g.DollarBrace,
      many(choice(
        g.DollarBrace,
        selectorTextRun
      ))
    )),
    (children) => {
      const parts: Interpolation['parts'] = [];
      const append = (part: Interpolation['parts'][number]): void => {
        const previous = parts[parts.length - 1];
        if (isInterpolationLiteral(part) && previous !== undefined && isInterpolationLiteral(previous)) {
          parts[parts.length - 1] = { lit: previous.lit + part.lit };
        } else {
          parts.push(part);
        }
      };
      for (const child of children) {
        if (isInterpolation(child)) {
          child.parts.forEach(append);
        } else {
          /*
           * The superset lookahead emits a throwaway match token (`…${`). Real
           * selector-text chunks never contain `$`, so this content check drops
           * only that throwaway, independent of its position.
           */
          const text = requireToken(child).value;
          if (text.includes('$')) {
            continue;
          }
          append({ lit: text });
        }
      }
      return interpolatedSimpleSelector(interpolation(parts));
    }
  );

  /*
   * `&` glued to a `${...}` template is ONE parent-suffix selector atom, not a
   * parent reference followed by a second compound member. Only the fused shape
   * distributes the concatenation per parent; a split one would resolve the bare
   * `&` to `:is(parents)` first and then append to that.
   *
   * The literal run between `&` and the template is a template fragment, not a
   * completed identifier, so the fused terminal's identifier rule does not apply
   * to it: `&-${tone}` is the authored spelling of `&-primary`. The required
   * `DollarBrace` is the decisive continuation, so this production owns that
   * decision directly rather than pre-scanning it with `peek(...)`.
   */
  const InterpolatedParentSuffix = node<SimpleSelector>(
    'InterpolatedParentSuffix',
    noTrivia(sequence(
      literal('&'),
      many(selectorTextRun),
      g.DollarBrace,
      many(choice(
        g.DollarBrace,
        selectorTextRun
      ))
    )),
    children => interpolatedSimpleSelector(interpolationFromTemplateChildren(children))
  );

  /*
   * `ns|E` / `*|E` / `|E` is ONE type selector with a namespace prefix
   * (selectors-4 §5.1), not two compounds joined by a `|` combinator — Jess's
   * combinator set already excludes `|`, so before this arm the whole selector
   * was rejected. It leads the compound choice because its prefix shares a first
   * char with a plain type selector; `noTrivia` keeps the prefix glued. The
   * reduced value is a plain `SimpleSelector` carrying the whole `svg|circle`
   * text, matching the CSS base and the other dialects (one representation per
   * construct).
   */
  /*
   * CSS owns the attribute frame and its reduction (`attributeSelectorFrom`,
   * authored whitespace kept — ledger O7). Its quoted value is static selector
   * syntax, so Jess restates the frame only to put the restricted
   * LiteralQuoted slot where CSS reads `g.Quoted`; Jess's own `Quoted`
   * interpolates. A namespaced attribute name (`[svg|attr]`, `[*|attr]`,
   * `[|attr]`) takes the CSS base's own glued `AttributeNamespace` prefix.
   */
  const AttributeSelector = node<SimpleSelector>(
    'AttributeSelector',
    sequence(
      literal('['),
      optional(g.AttributeNamespace),
      g.Identifier,
      optional(sequence(
        g.AttributeOperator,
        choice(
          g.LiteralQuoted,
          g.Identifier
        ),
        optional(g.AttributeModifier)
      )),
      literal(']')
    ),
    (children, _fields, _span, _rawChildren, triviaLog) => attributeSelectorFrom(children, triviaLog)
  );

  /*
   * A relative-selector combinator (`>`/`+`/`~`, never the column `||` or
   * namespace `|`): selectors-4 §4.2 lets a `:has()` argument branch open with
   * one. Folded into `PseudoSelectorComplex` (below), guarded out of the nth
   * bare-selector fallback, and reused by the CSS Nesting `RelativeSelector`.
   */
  const relativeSelectorCombinator = choice(
    literal('>'),
    literal('+'),
    literal('~')
  );

  /*
   * `:nth-child`/`:nth-last-child` argument: a bare `<An+B>` OR `<An+B> of S`
   * (Selectors-4 §6.6.2, https://www.w3.org/TR/selectors-4/#the-nth-child-pseudo).
   * The shared `g.NthExpression`/`g.NthOfKeyword`/`g.PseudoSelectorCloseAhead`
   * recognitions replace the inlined `<An+B> of` regex; `of` keeps its authored
   * surrounding whitespace (explicit `rawWhitespace`, not trivia) so `2n+1of .a`
   * cannot be silently normalized into the distinct `2n+1 of .a` syntax. The
   * selector fallback keeps a previously-opaque selector arg (`:nth-child(.a)`)
   * accepted as before; typed An+B is tried first so `-n+2` is not claimed as a
   * static `-n` selector.
   *
   * Deliberate exception to composing the CSS base's `TypedNthPseudoArgument`
   * (its `<an+b>` is the CSS `AnPlusB` slot): the `of S` list is Jess's
   * pseudo-argument selector list, where the CSS arm reads `g.SelectorList`,
   * and a glued `2n+1of` is rejected here, where the CSS arm accepts it.
   */
  const NthChildArgument = node<SelectorList | NthArgument>(
    'NthChildArgument',
    sequence(
      not(noTrivia(sequence(
        g.NthExpression,
        g.NthOfKeyword
      ))),
      parser(
        { trivia: whitespace },
        choice(
          sequence(
            g.AnPlusB,
            optional(sequence(
              g.NthOfKeyword,
              g.PseudoSelectorList
            )),
            g.PseudoSelectorCloseAhead
          ),

          /*
           * The bare selector fallback (`:nth-child(.a)`) is not a relative
           * selector: a leading combinator makes it an invalid `<An+B>`
           * (`:nth-child(+ n)`), so reject rather than re-capturing `+ n` now
           * that `PseudoSelectorComplex` admits a leading combinator.
           */
          sequence(not(relativeSelectorCombinator), g.PseudoSelectorList)
        )
      )
    ),
    (children) => {
      const selector = children.find(isSelectorList);
      const nth = children.find(isAnPlusB);
      if (nth === undefined) {
        if (selector === undefined) {
          throw new TypeError('Jess nth-child pseudo argument lost its selector.');
        }
        return selector;
      }
      return nthArgument(nth, selector ?? null);
    }
  );

  /*
   * `:nth-of-type`/`:nth-last-of-type` (and `:nth-col`/`:nth-last-col`) argument: a BARE `<An+B>` only — Selectors-4
   * §6.6.2 defines no `of S` tail for the type-index families. That arm is the
   * CSS base's, whose close-ahead rejects a trailing `of …`; the selector
   * fallback (which keeps a previously-opaque `:nth-of-type(.a)` accepted) is
   * guarded by a negative lookahead for an `<An+B>` immediately followed by `of`
   * so `2n of .a`, `n of .a`, `-n+3 of .a` fail rather than being re-captured as
   * a descendant selector — the CSS-aligned owner decision
   * (PSEUDO-ARGUMENT-CONSOLIDATION §7.1).
   */
  const NthTypeArgument = node<SelectorList | NthArgument>(
    'NthTypeArgument',
    choice(
      g.TypedOfTypePseudoArgument,
      parser(
        { trivia: whitespace },
        sequence(
          not(parser(
            { trivia: whitespace },
            sequence(
              g.NthExpression,
              g.NthOfKeyword
            )
          )),

          /*
           * Same guard as `:nth-child`: the bare selector fallback is not a
           * relative selector, so a leading combinator (`:nth-of-type(+ n)`)
           * rejects rather than parsing as `+ n`.
           */
          not(relativeSelectorCombinator),
          g.PseudoSelectorList
        )
      )
    ),
    (children) => {
      const nth = children.find(isNthArgument);
      if (nth !== undefined) {
        return nth;
      }
      const selector = children.find(isSelectorList);
      if (selector === undefined) {
        throw new TypeError('Jess nth-of-type pseudo argument lost its selector.');
      }
      return selector;
    }
  );

  /*
   * The CSS base's rest of a `:is()` / `:where()` item, reading `.jess`'s
   * `${…}` there as a selector does, so it evaluates in a kept item.
   */
  const ForgivingSelectorRest = node(
    'ForgivingSelectorRest',
    sequence(
      not(choice(literal(','), literal(')'))),
      oneOrMore(choice(
        g.DollarBrace,
        sequence(
          not(choice(literal(','), literal(')'), literal('${'))),
          scanTo(choice(literal(','), literal(')'), literal('${')), { skip: [balanced('(', ')'), balanced('[', ']'), balanced('{', '}')] })
        )
      ))
    ),
    children => forgivingSelectorRest(children)
  );
  const PseudoSelector = node<SimpleToken>(
    'PseudoSelector',

    /*
     * Insignificant whitespace may surround a functional pseudo's argument inside
     * its parens (`:not( .b )`, `:nth-child( 2n+1 )`). Consume it here so valid
     * CSS is accepted in the .jess dialect exactly as the canonical CSS grammar
     * accepts it; it is trivia, so the serialized argument stays normalized. The
     * CSS base's `:lang()` / `:dir()` arguments own their padding themselves.
     * The one glued name/function opener routes nth and selector-only names to
     * their own argument grammars, so `of S` stays child-index-only and
     * `:not(2n+1)` cannot fall through to general-any text; `:is()` and
     * `:where()` read the CSS base's forgiving selector list. A bare nth or
     * selector-only name rejects rather than becoming a keyword pseudo.
     */
    sequence(
      g.PseudoSelectorColon,
      dispatch(
        g.identOrFunction,
        caseInsensitiveWhen(
          ['nth-child(', 'nth-last-child('],
          sequence(
            routed(),
            optional(rawWhitespace),
            NthChildArgument,
            optional(rawWhitespace),
            literal(')')
          )
        ),
        caseInsensitiveWhen(
          ['nth-of-type(', 'nth-last-of-type(', 'nth-col(', 'nth-last-col('],
          sequence(
            routed(),
            optional(rawWhitespace),
            NthTypeArgument,
            optional(rawWhitespace),
            literal(')')
          )
        ),
        caseInsensitiveWhen(
          ['is(', 'where('],
          sequence(
            routed(),
            parser(
              { trivia: whitespace },
              sequence(
                g.ForgivingSelectorList,
                literal(')')
              )
            )
          )
        ),
        caseInsensitiveWhen(
          ['not(', 'has(', 'matches(', 'host(', 'host-context(', 'slotted('],
          sequence(
            routed(),
            parser(
              { trivia: whitespace },
              sequence(
                g.SelectorOnlyPseudoArgument,
                literal(')')
              )
            )
          )
        ),
        caseInsensitiveWhen(
          ['lang('],
          sequence(
            routed(),
            g.LangPseudoArgument,
            literal(')')
          )
        ),
        caseInsensitiveWhen(
          ['dir('],
          sequence(
            routed(),
            g.DirPseudoArgument,
            literal(')')
          )
        ),
        caseInsensitiveWhen(
          [
            'nth-child', 'nth-last-child', 'nth-of-type', 'nth-last-of-type', 'nth-col', 'nth-last-col',
            'is', 'where', 'not', 'has', 'matches'
          ],
          not(routed())
        ),
        when(
          endsWith('('),
          noTrivia(sequence(
            routed(),
            g.GenericPseudoArgument
          ))
        ),
        otherwise(routed())
      )
    ),
    (children) => {
      const pseudoName = jessFunctionOpenName(children[1]);
      const head = `${requireToken(children[0]).value}${pseudoName}`;
      const arg = children.find(child => isSelectorList(child) || typeof child === 'string' || isNthArgument(child) || isList(child) || isKeyword(child) || isInterpolation(child));
      if (arg === undefined) {
        return simpleSelector(head);
      }

      /*
       * Parser = STRUCTURE + trivia only. A selector-function pseudo keeps its
       * parsed `args`, an `:nth-*()` its `An+B` (and `of S` list), a `:lang()` /
       * `:dir()` its ranges / direction, and none of them is joined: core
       * serialize owns their spelling (`pseudoCanonical`). Only an opaque
       * argument collapses to canonical SimpleSelector text.
       */
      const structured = structuredPseudoFrom(head, pseudoName, arg);
      if (structured !== null) {
        return structured;
      }
      const argText = isSelectorList(arg) ? staticSelectorText(arg) : requireString(arg);
      return simpleSelector(`${head}(${argText})`);
    }
  );
  const PseudoSelectorCompound = node<SelectorTerm>(
    'PseudoSelectorCompound',
    noTrivia(parser(
      { trivia: compoundTrivia },
      oneOrMore(choice(
        parser(
          { trivia: whitespace },
          g.AttributeSelector
        ),
        g.PseudoSelector,
        g.Parent,
        g.NamespaceTypeSelector,
        g.BasicSelector
      ))
    )),
    reduceCompound
  );
  const selectorCombinator = choice(
    literal('||'),
    literal('>'),
    literal('+'),
    literal('~')
  );

  /*
   * A functional-pseudo argument branch may open with a relative combinator
   * (`:has(> .b)`, selectors-4 §4.2). css/less/scss all admit it; jess matches by
   * folding an optional leading combinator into this complex, emitting a
   * `RelativeSelector` when present and a bare branch otherwise — the same shape
   * as less's `PseudoArgumentComplex`. This complex is also the nth argument's
   * selector fallback, so the two callers there guard the leading combinator out:
   * `:nth-child(+ n)` is an invalid `<An+B>`, not a relative selector.
   */
  const PseudoSelectorComplex = node<SelectorBranch>(
    'PseudoSelectorComplex',
    sequence(
      optional(relativeSelectorCombinator),
      g.PseudoSelectorCompound,
      many(sequence(
        optional(selectorCombinator),
        g.PseudoSelectorCompound
      ))
    ),
    (children) => {
      /*
       * Position 0 is the optional leading combinator token, or the first
       * compound (a `SelectorTerm`, never a token) when absent — so `isToken`
       * alone identifies a relative branch without restating the combinator set.
       */
      const first = children[0];
      const lead = isToken(first) ? first : undefined;
      const segments: Array<{ combinator?: JessComplexTail['combinator']; term: SelectorTerm }> = [];
      let combinator: JessComplexTail['combinator'] = ' ';
      for (const child of children) {
        if (isSelectorTerm(child)) {
          segments.push(segments.length === 0 ? { term: child } : { combinator, term: child });
          combinator = ' ';
          continue;
        }
        if (isToken(child)) {
          combinator = jessCombinator(child);
        }
      }
      const branch = selectorBranchOf([segments[0]!, ...segments.slice(1)]);
      return lead === undefined ? branch : relativeSelector(jessRelativeCombinator(lead), branchSegments(branch));
    }
  );
  const PseudoSelectorTail = node<SelectorBranch>(
    'PseudoSelectorTail',
    parser(
      { trivia: whitespace },
      sequence(
        literal(','),
        g.PseudoSelectorComplex
      )
    ),
    reduceSelectorTail
  );
  const PseudoSelectorList = node<SelectorList>(
    'PseudoSelectorList',
    parser(
      { trivia: whitespace },
      sequence(
        g.PseudoSelectorComplex,
        many(g.PseudoSelectorTail)
      )
    ),
    reduceSelectorList
  );

  /*
   * A functional pseudo this grammar has no typed argument for is still
   * well-formed CSS: Selectors-4 §3.5 gives an unknown functional pseudo-class an
   * `<any-value>` argument, and WHETHER a pseudo exists is a language-service
   * fact, not a parse decision — `a:totally-made-up(1)` and `:lang("en-US")` keep
   * the whole stylesheet parseable. This is its own structural `<any-value>`
   * production, not a speculative selector parse: only the explicitly routed
   * selector pseudo names accept `SelectorOnlyPseudoArgument`. A top-level `$` ends
   * this structured argument, so the required `)` then fails and a Jess
   * interpolation cannot become a generic pseudo-argument byte sequence.
   */
  const GenericPseudoText = node<string>(
    'GenericPseudoText',
    regex(/(?:[^$()[\]{}'"\\/]|\/(?!\*))+/),
    children => requireToken(children[0]).value
  );

  /*
   * The entry points scan opaque runs with `scanSkip: [blockComment, quoted…]`,
   * so a `)` inside a comment or a string is argument content everywhere the
   * scanner owns the run. This structured `<any-value>` argument replaces that
   * scanner (a top-level `$` has to end it), so it owns the same three skips:
   * quoted text below, groups below, and a block comment here. The comment is
   * not semantic payload — it is a non-terminating byte of an opaque capture,
   * retained because the capture is byte-preserving.
   */
  const GenericPseudoComment = node<string>(
    'GenericPseudoComment',
    regex(/\/\*(?:[^*]|\*(?!\/))*\*\//),
    children => requireToken(children[0]).value
  );
  const GenericPseudoEscape = node<string>(
    'GenericPseudoEscape',
    regex(/\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f])/),
    children => requireToken(children[0]).value
  );
  const GenericPseudoItem = node<string>(
    'GenericPseudoItem',
    noTrivia(choice(
      g.GenericPseudoText,
      g.GenericPseudoComment,
      g.GenericPseudoEscape,
      g.LiteralQuoted,
      g.GenericPseudoGroup
    )),
    (children) => {
      const child = children[0];
      return isQuoted(child) ? child.src : requireString(child);
    }
  );
  const GenericPseudoGroup = node<string>(
    'GenericPseudoGroup',
    choice(
      sequence(literal('('), many(g.GenericPseudoItem), literal(')')),
      sequence(literal('['), many(g.GenericPseudoItem), literal(']')),
      sequence(literal('{'), many(g.GenericPseudoItem), literal('}'))
    ),
    children => children.map(child => typeof child === 'string' ? child : requireToken(child).value).join('')
  );
  const GenericPseudoArgument = node<string>(
    'GenericPseudoArgument',
    noTrivia(sequence(
      many(g.GenericPseudoItem),
      literal(')')
    )),
    (children, _fields, span, _rawChildren, _triviaLog, state) => {
      const source = sourceFromState(state);
      if (source !== undefined && span.end > span.start) {
        return source.slice(span.start, span.end - 1);
      }
      return children.filter((child): child is string => typeof child === 'string').join('');
    }
  );

  /*
   * `selector(<selector-list>)` in value position is a selector capture (owner
   * 2026-10-16, DESIGN-DECISIONS P49): `IdentifierOrFunction` routes the
   * `selector(` opener here, and its argument is the static selector list the
   * strict selector pseudos (`:not()`, `:has()`) take, padded the same way. Where the list cannot start or
   * cannot continue (`selector()`, `selector(1px)`, `selector($x)`), the rest
   * of the argument is read to `)` as `InvalidSelectorCaptureArgument` and
   * reported, and the parse carries on (P45). Its leading `not(')')` keeps it
   * from matching empty (`scanTo` matches nothing when its sentinel is next);
   * an empty argument is the reducer's to report.
   */
  const InvalidSelectorCaptureArgument = node<SpannedToken & Token>(
    'InvalidSelectorCaptureArgument',
    noTrivia(sequence(not(literal(')')), rawParenInner)),
    children => scannedLeaf(children)
  );
  const SelectorCapture = node<SelectorCapture | Any>(
    'SelectorCapture',
    sequence(
      routed(),
      optional(rawWhitespace),
      optional(g.PseudoSelectorList),
      optional(rawWhitespace),
      optional(InvalidSelectorCaptureArgument),
      literal(')')
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => selectorCaptureFrom(children, span, state)
  );

  /**
   * A delim `.jess` gives no meaning, as the component css builds for it: the
   * `Any` its `PunctuationValue` reduces to (ledger N18). Private: a dialect
   * override of `PunctuationValue` itself would narrow every css rule that
   * reaches the css value atom.
   */
  const punctuationDelim = node<ValueNode>(
    'PunctuationValue',
    delimRun,
    children => any(requireToken(children[0]).value)
  );

  /*
   * A call component is one space group; a modern CSS component's slash
   * (`rgb(15 23 42 / .22)`) is the same direct-neighbour slash group a value
   * uses (P33): `[15, 23, 42 / .22]`. `/` stays unavailable as unwrapped Jess
   * arithmetic, and a dangling separator still has no right operand. A delim
   * run (`alpha(opacity=50)`, `foo(a==b)`) is the group's own: comparison stays
   * inside `$( … )`. A delim may open a component, as css reads one
   * (`type(<length>)`, the `attr()` type), except a `*`, which has no left
   * operand there.
   */
  const CallComponent = node<ValueSlot>(
    'CallComponent',
    choice(
      g.ValueSpaceGroup,
      noTrivia(sequence(
        punctuationDelim,
        g.ValueSpaceGroup
      ))
    ),
    callComponentFrom
  );

  /*
   * An argument comma admits padding on BOTH sides. Unlike a value-list comma
   * there is no competing punctuation reading inside an argument list, so
   * `f(c , d)` and `f(c /* z *\/, d)` are plain padded separators. The padded
   * comma is the argument's authored separator, which a call written out as-is
   * replays (ledger F11), as the other three dialects record it.
   */
  const CallArgument = node<JessCallArgument>(
    'CallArgument',
    sequence(
      noTrivia(sequence(
        optional(valueTrivia),
        literal(','),
        optional(valueTrivia)
      )),
      withCtx(state => leaveIfTest(state), g.CallComponent)
    ),
    (children) => {
      let separator = '';
      let comma = false;
      for (let index = 0; index < children.length - 1; index++) {
        const token = requireToken(children[index]);
        separator += token.value;
        comma ||= token.value === ',';
      }
      if (!comma) {
        throw new TypeError('Jess call argument lost its comma.');
      }
      const value = children.at(-1);
      return { separator, value: Array.isArray(value) ? value : requireValueNode(value) };
    }
  );

  /*
   * CSS keeps custom-property values as their own atom; ordinary identifiers
   * and glued function openers are the routed family. Route that consumed
   * spelling exactly once: `url(` keeps its dedicated body, `var(` retains its
   * comma rule, generic functions own Call, and a bare identifier remains a
   * Keyword. This prevents a malformed known URL from falling through to
   * GenericCall after its URL production rejects.
   */
  const KeywordValue = node<Keyword | Null>(
    'Keyword',
    routed(),
    children => keywordOrNull(requireToken(children[0]).value)
  );
  const VarCall = node<FunctionCall>(
    'VarCall',
    sequence(
      routed(),
      optional(valueTrivia),
      g.CustomPropertyValue,
      optional(valueTrivia),
      optional(sequence(
        literal(','),
        optional(valueTrivia),

        /*
         * An empty fallback is css's empty `Any`, never a missing fallback. The
         * fallback is a CSS call's argument, where `{ … }` keeps CSS's braces.
         */
        withCtx(state => enterCssCall(state), choice(g.Value, g.VarFallbackEmpty)),
        optional(valueTrivia)
      )),
      literal(')')
    ),
    children => funcCall(
      jessFunctionOpenName(children[0]),
      children.filter(isJessValueSlotValue)
    )
  );

  /**
   * A call's arguments are `;` groups of comma arguments (css-values-5 §8.3;
   * inside a function a `;` is an ordinary token). A group's first component
   * followed by a `:` is a branch, `condition: value` (ledger P38), as css
   * reads one: a `:` glued on both sides is the delim run's own (`foo(a:b)`,
   * ledger N18), so the branch colon is one the run stopped at. `$name:` is a
   * named argument (`genericCallFrom`). The branch value is not a condition.
   * Not css's `BranchRest` composed: a `.jess` argument is a `CallComponent`
   * run, whose glued `:` css's `branchLead` would stop at.
   */
  const branchValue = sequence(
    noTrivia(sequence(
      optional(valueTrivia),
      literal(':'),
      optional(valueTrivia)
    )),
    optional(withCtx(state => leaveIfTest(state), g.CallComponent))
  );
  const argumentSemicolon = noTrivia(sequence(
    literal(';'),
    optional(valueTrivia)
  ));

  /* A CSS call's arguments, where a `{ … }` keeps CSS's braces (`CurlyList`); a `$` call's reset it (`ReferenceCallTail`). */
  const callArgumentGroup = withCtx(state => enterCssCall(state), sequence(
    g.CallComponent,
    optional(branchValue),
    many(g.CallArgument)
  ));

  /**
   * A direct call owns its argument boundaries and recursive call shape. Its
   * components retain the existing Jess value-term contract, including
   * variable-led expressions (documented function arguments); the new slash
   * separator does not make `/` available as bare Jess arithmetic. Dynamic
   * `$[...]` lookup remains outside this slice until it has a typed reduction;
   * a named argument now has one — `FunctionCall.args` is a `CallArg[]`, the
   * same node a mixin-call argument is. `var()` is the one CSS-defined exception that
   * permits the comma without a following value, so it routes before the
   * generic continuation instead of relaxing every function call.
   */
  const GenericCall = node<FunctionCall | IfValue>(
    'Call',
    sequence(
      routed(),
      optional(valueTrivia),
      optional(callArgumentGroup),
      optional(valueTrivia),
      many(sequence(
        argumentSemicolon,
        optional(sequence(
          callArgumentGroup,
          optional(valueTrivia)
        ))
      )),
      literal(')')
    ),
    children => genericCallFrom(children)
  );

  /**
   * A CSS `if()` test (css-values-5 §8.3): `media()`, `supports()` or
   * `style()` in an `if()` condition. Its argument is css's (`MediaTestBody`,
   * `SupportsTestBody`, `StyleTestBody`): a media query, a supports condition
   * or a style query, read and written as `.css` reads and writes it, whose
   * values are `.jess` values, so a `$name` and a `${name}` in a `media()` or
   * `supports()` test substitute (owner 2026-10-20: "it's in a 'value
   * position' in the at-rule prelude, so intuitively it can be $bp or
   * ${bp}"). Outside an `if()` condition the same names are function calls.
   *
   * Restated ONLY as the routed shell, as Less restates them: a dialect
   * dispatch routed to the inherited node never hands over its head. A `.jess`
   * value runs with trivia cleared, so the shell skips the gap after the
   * opener (`media( print )`) as css's value run does.
   * TODO(jess#298): delete the three shells once parseman detects routed()
   * through a composed rule.
   */
  const MediaTest = node<FunctionCall>(
    'Call',
    parser(
      { trivia: whitespace },
      sequence(
        routed(),
        withCtx(state => enterTestValue(state), g.MediaTestBody)
      )
    ),
    children => ifTestCall(children)
  );
  const SupportsTest = node<FunctionCall>(
    'Call',
    parser(
      { trivia: whitespace },
      sequence(
        routed(),
        withCtx(state => enterTestValue(state), g.SupportsTestBody)
      )
    ),
    children => ifTestCall(children)
  );
  const StyleTest = node<FunctionCall>(
    'Call',
    parser(
      { trivia: whitespace },
      sequence(
        routed(),
        g.StyleTestBody
      )
    ),
    children => ifTestCall(children)
  );

  /*
   * It is a custom property's value (owner 2026-10-20, on `style(--theme: ${t})`:
   * "yep, that is correct, it's a custom prop declaration"), so only `${…}`
   * substitutes and a `$name` is text.
   */
  /** The value of a style query's `<style-feature>` (css's `StyleFeatureValue` slot). */
  const StyleFeatureValue = parser(
    { trivia: customValueCommentTrivia },
    node<ValueNode>(
      'CustomValue',
      many(g.CustomInnerPart),
      (children, _fields, span) => withSourceSpan(customValueFromChildren(children), span),
      { trailingTrivia: true }
    )
  );
  const mediaTestOrCall = choice(
    {
      gate: state => isIfTest(state),
      combinator: MediaTest
    },
    GenericCall
  );
  const supportsTestOrCall = choice(
    {
      gate: state => isIfTest(state),
      combinator: SupportsTest
    },
    GenericCall
  );
  const styleTestOrCall = choice(
    {
      gate: state => isIfTest(state),
      combinator: StyleTest
    },
    GenericCall
  );
  const UrlFunction = node<Url>(
    'Url',
    sequence(
      routed(),
      noTrivia(sequence(
        optional(choice(
          g.Quoted,
          g.UrlInterpolatedValue,
          g.UnquotedUrlText
        )),
        literal(')')
      ))
    ),
    urlFromChildren
  );

  /*
   * The single Jess divergence from the CSS calc family: an operand may be any
   * Jess value form ($var, `$.`-lookup, and the three interpolation spellings).
   * They resolve to an operand — Jess does not REDUCE the arithmetic here, it
   * only records the structure, exactly as CSS does for `var()`.
   */
  const CalcValue = node<ValueNode>(
    'CalcValue',
    choice(
      g.Dimension,
      g.Color,
      g.UnicodeRange,
      g.MathDollarValue,
      g.InterpolatedValue,
      g.CalcParen,
      g.IdentifierOrFunction,
      g.Quoted
    ),
    { project: 0 }
  );

  /*
   * CSS arithmetic parentheses are structural only inside calc(), where they
   * preserve math precedence in the AST.
   */
  const CalcParen = node<ValueNode>(
    'CalcParen',
    noTrivia(sequence(
      literal('('),
      optional(valueTrivia),
      g.CalcSum,
      optional(valueTrivia),
      literal(')')
    )),
    children => block(requireValueNode(children.find(isValueNode)))
  );

  const CalcProduct = node<ValueNode>(
    'CalcProduct',
    noTrivia(sequence(
      g.CalcValue,
      many(sequence(
        calcProductOperator,
        g.CalcValue
      ))
    )),
    foldCalcOperation
  );
  const CalcSum = node<ValueNode>(
    'CalcSum',
    noTrivia(sequence(
      g.CalcProduct,
      many(sequence(
        calcSumOperator,
        g.CalcProduct
      ))
    )),
    foldCalcOperation
  );

  /*
   * The SEQUENCE rung, and the reason routing every §10 name to the ladder is a
   * widening rather than a narrowing. `CalcSum` has no space-separated-run
   * derivation because `calc()` never needed one, but `min(1px 2px)`,
   * `clamp(1px 2px, 3px)` and `min(red blue)` are shapes the grammar accepts
   * today — the parser accepts SHAPES, not semantics, so narrowing them would
   * be a regression.
   *
   * The separator is REQUIRED between run items, which is the adjacency
   * question (ledger G24) and the one deliberate difference from an ordinary
   * value run: at top level `1rem+1vw` is two adjacent component values, but
   * inside a math function css-values-4 §10.1 requires real whitespace on both
   * sides of `+`/`-`, so `calc(1rem+1vw)` must be REJECTED. It is rejected by
   * the absence of an adjacent-items arm, not by any production re-spelling
   * what a separator looks like.
   */
  const CalcSequence = node<ValueSlot>(
    'CalcSequence',
    noTrivia(sequence(
      g.CalcSum,
      many(sequence(
        field(
          'separator',
          regex(/[ \t\n\r\f]+/)
        ),
        not(signedNumericStart),
        g.CalcSum
      ))
    )),
    (children, fields) => {
      const values = children.filter(isJessValueSlotValue);
      if (values.length === 1) {
        return values[0]!;
      }
      const separators = fields?.separator === undefined
        ? []
        : requireFields(
            fields,
            'separator'
          ).map(separator => typeof separator.value === 'string'
            ? separator.value
            : requireToken(separator.value).value);
      return withValueLayout(
        values,
        separators
      );
    }
  );
  const mathArgumentComma = noTrivia(sequence(
    optional(valueTrivia),
    literal(','),
    optional(valueTrivia)
  ));

  /*
   * `<calc-sum>#`. `round()` additionally takes an optional leading
   * `<rounding-strategy>` keyword (`round(up, 1.2px, 1px)`), which needs no arm
   * of its own — a bare keyword is already a `CalcValue`, so the strategy
   * arrives as the first argument. The grammar is therefore NOT uniformly
   * `<calc-sum>#`, and enforcing which name takes what is the language
   * service's job, not the parser's.
   */
  const calcFunctionArguments = oneOrMoreSep(
    g.CalcSequence,
    mathArgumentComma
  );

  /*
   * The css-values-4 §10 math functions — `calc` and the other twenty — share
   * ONE tail. `calc()` computes nothing; it is a spelling the parser detects so
   * the operations inside it keep their authorship, and every other §10 name
   * has exactly that relationship to the grammar.
   */
  const MathFunction = node<FunctionCall>(
    'Call',
    noTrivia(sequence(
      routed(),
      optional(valueTrivia),
      g.calcFunctionArguments,
      optional(valueTrivia),
      literal(')')
    )),
    children => funcCall(
      jessFunctionOpenName(children[0]),
      children.slice(1).filter(isJessValueSlotValue)
    )
  );

  /*
   * A value-position identifier or dashed ident, or the same name glued to `(` as
   * a function opener (`--f(` is css-mixins-1's `<dashed-function>`).
   */
  const identifierOrFunction = token(noTrivia(sequence(
    choice(g.Identifier, g.CustomPropertyToken),
    optional(literal('('))
  )));
  const IdentifierOrFunction = dispatch(
    identifierOrFunction,
    caseInsensitiveWhen(
      'url(',
      UrlFunction
    ),
    caseInsensitiveWhen(
      'var(',
      g.VarCall
    ),
    caseInsensitiveWhen(
      'selector(',
      g.SelectorCapture
    ),

    /*
     * An `if()` call's conditions are CSS `if()` conditions, where these three
     * names are CSS tests; a comma argument and a branch's value are not
     * conditions (`CallArgument`, `branchValue`).
     */
    caseInsensitiveWhen(
      'if(',
      withCtx(state => enterIfTest(state), GenericCall)
    ),
    caseInsensitiveWhen(
      'media(',
      mediaTestOrCall
    ),
    caseInsensitiveWhen(
      'supports(',
      supportsTestOrCall
    ),
    caseInsensitiveWhen(
      'style(',
      styleTestOrCall
    ),

    /*
     * ONE multi-key arm, not twenty. parseman compiles `dispatch` to a linear
     * if/else chain with each tail fully INLINED, so twenty arms would inline
     * twenty copies of this tail — measured at roughly 1.4 MB of generated code
     * across css+jess against roughly 70 KB for the multi-key form. The tail is
     * a `g.`-rule reference for the same reason.
     */
    caseInsensitiveWhen(
      CSS_MATH_FUNCTION_OPENERS,
      g.MathFunction
    ),

    /*
     * A trailing escaped paren is a value keyword, not a call: `\(` and `a\(` are
     * escaped code points (css-syntax-3 4.3.7). This more-specific suffix arm
     * wins over the generic `(` arm, which cannot tell an escaped paren from a
     * real one. (`\\(` — an escaped backslash then a real paren — is not valid
     * CSS, so the parity blind spot has no reachable input.)
     */
    when(endsWith('\\('), g.KeywordValue),
    when(
      endsWith('('),
      GenericCall
    ),
    when(startsWith('--'), g.RoutedCustomPropertyValue),
    otherwise(g.KeywordValue)
  );

  /*
   * Jess collections are ordered value-keyed maps. An entry chooses either a
   * bare Identifier key or a bracketed computed Value key, then shares one
   * `: value ;?` tail. The surrounding Collection interleaves these entries
   * with CollectionSpread items in authored order.
   */
  const CollectionEntry = node<CollectionEntry>(
    'CollectionEntry',
    sequence(
      choice(
        g.Identifier,
        sequence(
          literal('['),
          parser(
            { trivia: whitespace },
            g.Value
          ),
          optional(rawWhitespace),
          literal(']')
        )
      ),
      literal(':'),
      parser(
        { trivia: whitespace },
        choice(
          g.BlockLambda,
          g.Value
        )
      ),
      optional(literal(';'))
    ),
    (children) => {
      const computed = requireToken(children[0]).value === '[';
      let firstValue: ValueSlot | undefined;
      let secondValue: ValueSlot | undefined;
      for (const child of children) {
        if (!isJessValueSlotValue(child)) {
          continue;
        }
        if (firstValue === undefined) {
          firstValue = child;
        } else {
          secondValue = child;
          break;
        }
      }

      /*
       * Bare names are Keywords. Brackets opt into a full value expression;
       * they do not retag identifiers, so `red:` and `[red]:` are the same
       * Keyword key while `[#c6538c]:` is a Color key.
       */
      const key = computed
        ? requireValueSlot(firstValue)
        : keyword(requireToken(children[0]).value);
      return collectionEntry(
        key,
        requireValueSlot(computed ? secondValue : firstValue)
      );
    }
  );

  /*
   * The semicolon is the spread item's boundary: a spread accepts the complete
   * data-value grammar, so `...value` cannot safely infer where the following
   * collection item begins. A block lambda may be stored as an entry value, but
   * is not itself a spread operand. Evaluation folds spreads and entries
   * left-to-right; an equal later key replaces the earlier value.
   */
  const CollectionSpread = node<CollectionSpread>(
    'CollectionSpread',
    sequence(
      literal('...'),
      parser(
        { trivia: whitespace },
        g.Value
      ),
      literal(';')
    ),
    children => collectionSpread(requireValueSlot(children[1]))
  );

  /*
   * A map is `#{ … }` (ledger P31, owner 2026-09-22: *"data blocks / maps need
   * `#{}`"*), so a bare `{ … }` value is the curly list (`CurlyList`; owner
   * 2026-10-23: *"those need to be separate for Jess syntax (#{} vs {})"*). A
   * bare `{` that opens an entry is still read as the map, an error at the
   * block (`collectionFrom`), and the parse carries on (P45). Its entries read
   * their values outside any CSS call's arguments.
   */
  const collectionItem = choice(
    g.CollectionSpread,
    g.CollectionEntry
  );
  const Collection = node<Collection>(
    'Collection',
    sequence(
      choice(
        sequence(
          literal('#{'),
          parser({ trivia: whitespace }, withCtx(state => leaveCssCall(state), many(collectionItem)))
        ),
        sequence(
          literal('{'),
          parser({ trivia: whitespace }, withCtx(state => leaveCssCall(state), sequence(collectionItem, many(collectionItem))))
        )
      ),
      optional(rawWhitespace),
      literal('}')
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => collectionFrom(children, span, state)
  );

  /*
   * A chained reference is a value-only Jess form. It requires a tail so a
   * plain `$name` retains the existing VariableReference reduction, while the
   * authored chain stays one typed Reference without a post-parse walk.
   */
  const ReferenceTail = choice(
    node<JessReferenceTail>(
      'ReferenceDotTail',
      noTrivia(sequence(
        literal('.'),
        dollarName
      )),
      (children) => {
        const name = requireToken(children[1]).value;
        return { step: lookupStep('member', name), src: `.${name}` };
      }
    ),
    node<JessReferenceTail>(
      'ReferenceBracketTail',
      noTrivia(sequence(
        literal('['),
        choice(
          g.VariableReference,
          g.Quoted,
          regex(/[+-]?\d+(?:\.\d+)?/),
          g.Keyword
        ),
        literal(']')
      )),
      (children) => {
        const key = children[1];
        if (isValueNode(key) && key.type === 'Lookup' && key.kind === 'var') {
          return { step: lookupStep('var', key, 0), src: `[${key.scope === 'scoped' ? '$^' : '$'}${lookupNameSource(key.name)}]` };
        }
        if (isValueNode(key) && key.type === 'Quoted') {
          return { step: lookupStep('member', key), src: `[${key.src}]` };
        }
        if (isToken(key)) {
          return { step: lookupStep('index', Number(key.value), 0), src: `[${key.value}]` };
        }
        if (isValueNode(key) && key.type === 'Keyword') {
          return { step: lookupStep('member', key), src: `[${key.src}]` };
        }
        throw new TypeError('Jess reference bracket key must be a typed value.');
      }
    )
  );

  /*
   * `(args)` — a CALL step on a variable-held value: `$f(1, 2)`, `$f($b: 2)`.
   * It reuses the mixin argument production verbatim, so a lambda call binds
   * positionally, by name, and against defaults through the ONE binder a named
   * mixin call already uses. It is deliberately NOT folded INTO the shared
   * `ReferenceTail`, which stays access-only: `$type.*()` must keep
   * reducing through the dedicated `GuardCall` mixin-guard syntax
   * instead of collapsing into an ordinary member-call chain. Expression and
   * condition positions opt in to dispatch by listing this tail alongside the
   * access tail (see `ExpressionAtom`, `DollarValue`).
   */
  const ReferenceCallTail = node<JessReferenceTail>(
    'ReferenceCallTail',
    noTrivia(sequence(
      literal('('),
      parser(
        { trivia: whitespace },
        optional(withCtx(state => leaveCssCall(state), oneOrMoreSep(
          g.MixinCallArgument,
          literal(',')
        )))
      ),
      optional(rawWhitespace),
      literal(')')
    )),
    (children) => {
      const args = children.filter(isJessMixinCallArgument);
      return {
        step: referenceCall(args),
        src: `(${args.map(arg => (arg.name === undefined ? '' : `$${arg.name}: `) + referenceArgSource(arg.value)).join(', ')})`
      };
    }
  );

  /*
   * The first dollar-family characters determine the base unambiguously:
   * `$.` starts declaration access, `$^name` starts a scoped variable, and
   * `$name` starts a live variable. Consume that complete normal-value opener
   * once and route the selected semantic tail; a speculative declaration arm
   * would otherwise consume `$` and reparse every ordinary variable value.
   * `$(` and `$[` deliberately do not match this opener, so Expression and
   * DollarInterp retain their distinct value-position syntax.
   *
   * Arithmetic and comparison stay in the explicit `$(...)` expression grammar
   * so normal value position cannot admit expression-only forms like leading-dot
   * declaration lookup.
   */
  const dollarValueHead = token(noTrivia(choice(
    literal('$.'),
    sequence(literal('$^'), dollarName),
    sequence(literal('$'), dollarName)
  )));
  const RoutedDeclarationReference = node<Lookup>(
    'DeclarationReference',
    routed(),
    (_children, _fields, span) => withSourceSpan(declarationReference('$'), span)
  );
  const RoutedVariableReference = node<Lookup>(
    'VariableReference',
    routed(),
    (children, _fields, span) => {
      /* The discriminator carries the full `$name` or `$^name` opener. */
      const raw = requireToken(children[0]).value;
      const scoped = raw.startsWith('$^');
      return withSourceSpan(
        variableReference(raw.slice(scoped ? 2 : 1), scoped ? 'scoped' : 'live', raw),
        span
      );
    }
  );

  /*
   * The same tail WITHOUT the slash-list arm, for use inside a css-values-4 §10
   * math function.
   *
   * In ordinary value position a `/` after a variable is an authored value
   * boundary, not division — that is a deliberate `.jess` rule and `$( $w / 2 )`
   * is the arithmetic spelling. Inside a math function the same bytes ARE
   * division: `calc($val / 2)` must come back as `calc(8px / 2)`, one preserved
   * operation, and the slash-list arm was swallowing the `/` before the math
   * ladder could see it — which is why that row emitted `8px / 2` with the
   * wrapper dropped.
   */
  const mathVariableDollarValueTail = sequence(
    RoutedVariableReference,
    optional(oneOrMore(choice(
      g.ReferenceCallTail,
      g.ReferenceTail
    )))
  );
  const variableDollarValueTail = sequence(
    RoutedVariableReference,
    optional(choice(

      /*
       * Slash list: `/` is intentionally not an unwrapped Operation. Preserve
       * the authored value boundary as an explicit slash List; `$( $w / 2 )`
       * is the arithmetic spelling.
       */
      sequence(
        optional(rawWhitespace),
        literal('/'),
        optional(rawWhitespace),
        g.ValueAtom
      ),

      /* Accessor-tail chain (`.name`, `[key]`). */
      oneOrMore(choice(
        g.ReferenceCallTail,
        g.ReferenceTail
      ))
    ))
  );
  const DollarValue = node<ValueNode>(
    'DollarValue',
    noTrivia(dispatch(
      dollarValueHead,
      when(
        '$.',
        sequence(
          RoutedDeclarationReference,
          dollarName,
          many(choice(
            g.ReferenceCallTail,
            g.ReferenceTail
          ))
        )
      ),
      otherwise(variableDollarValueTail)
    )),
    dollarValueFromChildren
  );

  /*
   * `DollarValue` for math positions: same reduction, slash-free tail. Sharing
   * ONE reducer keeps the two spellings from drifting — the difference between
   * them is exactly which continuations the tail admits.
   */
  const MathDollarValue = node<ValueNode>(
    'DollarValue',
    noTrivia(dispatch(
      dollarValueHead,
      when(
        '$.',
        sequence(
          RoutedDeclarationReference,
          dollarName,
          many(choice(
            g.ReferenceCallTail,
            g.ReferenceTail
          ))
        )
      ),
      otherwise(mathVariableDollarValueTail)
    )),
    dollarValueFromChildren
  );

  /*
   * A value-position interpolation may carry an authored literal tail — the unit
   * in `$(20)px`, a suffix in `$[name]-suffix`. That tail is grammar structure
   * (one more Interpolation part), never a re-scan of the interpolation's bytes.
   * Recognizing the `$(`/`$[` head ONCE and folding the optional tail here keeps
   * the plain (tail-free) form a single parse with its existing Interpolation.
   */
  const InterpolatedValue = node<Interpolation>(
    'InterpolatedValue',
    noTrivia(sequence(
      choice(
        g.Expression,
        g.DollarInterp
      ),
      many(choice(
        interpolatedValueTail,
        g.Expression,
        g.DollarInterp
      ))
    )),
    (children) => {
      if (children.length === 1) {
        return requireInterpolation(children[0]);
      }
      const parts: InterpPart[] = [];
      for (const child of children) {
        if (isInterpolation(child)) {
          parts.push(...child.parts);
        } else {
          parts.push({ lit: requireToken(child).value });
        }
      }
      return interpolation(parts);
    }
  );

  /*
   * `[a]` in value position — CSS `<line-names>`, and the same bytes Sass spells
   * as a bracketed list. Mirrors the CSS base's `SquareValue` so `.jess` stays a
   * superset; named for the delimiter rather than for grid, because the shape has
   * more than one consumer.
   *
   * It belongs in the continuation set, unlike `Collection`: `]` terminates it, so
   * a following atom has an unambiguous start. `$[ … ]` lookup is unaffected — that
   * form is claimed by `DollarValue`, whose `$` head this arm never sees.
   *
   * The empty interior is the EMPTY SLOT `[]`, exactly as the CSS base spells it —
   * not `any('')`. A contentless `Any` erases the only fact `[]` carries, so
   * `isTruthy` read a non-empty group and answered TRUTHY for the empty list
   * (§4.4's fourth falsy row is EMPTINESS). The emptiness is stored here, losslessly,
   * rather than re-derived downstream from an empty `src`.
   */
  const SquareValue = node<ValueNode>(
    'SquareValue',
    noTrivia(sequence(
      literal('['),
      optional(valueTrivia),
      optional(g.Value),
      optional(valueTrivia),
      literal(']')
    )),
    children => block(
      children.find(isJessValueSlotValue) ?? [],
      'square'
    )
  );

  /*
   * `{ … }` in value position: the curly list, a list passed as one value
   * (owner 2026-10-09: *"We should interpret Sass / Less value lists as a
   * curly list. So ~(1px, 2px) would be parsed as `{1px, 2px}`"*, and
   * *"`~()` would no longer be valid in .jess"*), the css-values-5 §3.1.1
   * `{}`-wrapped argument. A map is `#{ … }` and a detached ruleset `@{ … }`, so
   * a bare `{` here is free (owner 2026-10-23: *"those need to be separate for
   * Jess syntax (#{} vs {})"*). The interior is optional, as `SquareValue`'s is:
   * `{}` is the empty list; a trailing comma makes a comma list of what it
   * holds, so `{1,}` is the one-item comma list Sass writes `(1,)`. Like
   * `Collection`, it may only be a value's first atom (see `nonBlockValueAtom`).
   */
  const CurlyList = node<Block>(
    'CurlyList',
    noTrivia(sequence(
      literal('{'),
      optional(valueTrivia),
      optional(sequence(
        g.Value,
        optional(valueTrivia),
        optional(literal(','))
      )),
      optional(valueTrivia),
      literal('}')
    )),
    (children, _fields, span, _rawChildren, _triviaLog, state) => curlyListFrom(children, span, state)
  );

  /*
   * The three `$`-headed arms (DollarValue `$name`, the `$(` expression / `$[` lookup
   * family, and the `$[` accessor inside it) are mutually exclusive on the
   * character after `$`, so their relative order is behaviour-neutral. Plain
   * `$name` references dominate real values, so DollarValue leads the `$` group.
   * Its complete `$name` / `$^name` head rejects `$(`/`$[` before dispatch, so
   * those forms enter only their own node families rather than a failed variable
   * route.
   * Every value atom EXCEPT a brace-delimited block. A block is self-terminating,
   * which is exactly why it may only ever be a value's FIRST atom: once a value
   * has started, a following `{ … }` would have no unambiguous end for the value
   * that precedes it. Keeping the block out of the continuation set is what makes
   * `$foo: bar { … }` a positioned parse error instead of a silent two-value read.
   */
  const nonBlockValueAtom = choice(
    g.ParenValue,
    g.SquareValue,
    g.DollarValue,
    g.ExpressionLambda,
    g.InterpolatedValue,
    g.UnicodeRange,

    /*
     * A node so this arm always publishes one: a dispatch can't show that, and
     * the rung directly above opens its frame late only when its corner does.
     */
    node<ValueNode>('ValueAtom', g.IdentifierOrFunction, children => requireValueNode(children[0])),
    g.Quoted,
    g.Color,
    g.Dimension,
    ParentSelector,

    /*
     * A `media()` or `supports()` test's value takes `${name}` as well as
     * `$name` (owner 2026-10-20: "it's in a 'value position' in the at-rule
     * prelude, so intuitively it can be $bp or ${bp}"); any other value
     * position takes `$name` alone (ledger P13). Last, so no other value pays
     * for the gate.
     */
    {
      gate: state => isTestValue(state),
      combinator: g.DollarBraceValue
    }
  );
  const ValueAtom = choice(
    g.Collection,
    g.CurlyList,
    nonBlockValueAtom
  );

  /*
   * The slash level. `/` is a structural component boundary in plain CSS
   * (`grid-area: 1 / 2`, `font: 12px/1.5 sans-serif`), and it groups only its
   * DIRECT neighbours (DESIGN-DECISIONS P33 as amended 2026-09-24, P35): comma
   * is loosest, then whitespace, then slash, so `font: 12px/1.5 sans-serif` is
   * `[12px / 1.5, sans-serif]`. `/` still never becomes unwrapped arithmetic.
   */
  const ValueTerm = noTrivia(node<ValueSlot, 'ValueTerm'>(
    'ValueTerm',
    sequence(
      g.ValueAtom,
      many(sequence(
        valueSlashBoundary,
        nonBlockValueAtom
      ))
    ),
    (children) => {
      const values = children.filter(isJessValueSlotValue);
      return values.length === 1
        ? values[0]!
        : list(
            values,
            '/'
          );
    },
    { collapse: true }
  ));

  /**
   * A `*`, a delim outside `$( … )` like the others (`a * b`, `2*[3]`), but its
   * own component and located: between two numbers or variables at a
   * statement value's top level it is arithmetic `.jess` writes only inside
   * `$( … )` (ledger P17), an error at the `*` (P45).
   */
  const starDelim = node<ValueNode>(
    'PunctuationValue',
    literal('*'),
    (_children, _fields, span, _rawChildren, _triviaLog, state) => noteStar(span, state)
  );
  const paddedPunctuationDelim = node<ValueNode>(
    'PunctuationValue',
    paddedDelimRun,
    children => any(requireToken(children[0]).value)
  );

  /** A padded delim inside a paren group (see `groupPaddedDelimRun`). */
  const groupPaddedPunctuationDelim = node<ValueNode>(
    'PunctuationValue',
    groupPaddedDelimRun,
    children => any(requireToken(children[0]).value)
  );
  const gluedPunctuationDelim = node<ValueNode>(
    'PunctuationValue',
    gluedDelim,
    children => any(requireToken(children[0]).value)
  );

  /** What follows a delim: its padding, then the next slash group. */
  const delimTail = sequence(
    optional(valueTrivia),
    not(literal('{')),
    g.ValueTerm
  );

  /**
   * A delim glued to the group before it and what follows it (`a=b`, `a~ b`),
   * or, where the run ends there (`)`, `,`, `;`, `}`), nothing: the closing
   * `>` of `<length>`; or a glued `:`/`.` (see `gluedDelim`).
   */
  const gluedRunItem = choice(
    sequence(
      choice(
        punctuationDelim,
        starDelim
      ),
      choice(
        delimTail,
        peek(regex(/[),;}]/))
      )
    ),
    sequence(
      gluedPunctuationDelim,
      not(literal('{')),
      g.ValueTerm
    )
  );

  /*
   * The authored space-adjacency run of slash groups: whitespace then a group
   * or a padded delim (`a = b`, `foo(a /* c *\/ = b)`), or a glued item (see
   * `gluedRunItem`). The whitespace is read once, then the next component
   * decides; only a comment reaches the padded delim's leading padding. A
   * brace block may only be a value's FIRST atom (see `nonBlockValueAtom`), so
   * a continuation term may not open one.
   */
  const ValueSpaceGroup = noTrivia(node<ValueSlot, 'ValueSpaceGroup'>(
    'ValueSpaceGroup',
    sequence(
      g.ValueTerm,
      many(choice(
        sequence(
          field(
            'separator',
            regex(/[ \t\n\r\f]+/)
          ),
          choice(
            sequence(
              not(literal('{')),
              g.ValueTerm
            ),
            sequence(
              optional(valueTrivia),
              paddedPunctuationDelim,
              delimTail
            ),

            /*
             * A padded `*` and its operand, unless a block follows: then the
             * `*` opens a nested rule after a declaration with no `;`
             * (`color: red` then `* b { … }`), as a `>` or `~` does.
             */
            sequence(
              optional(valueTrivia),
              starDelim,
              delimTail,
              not(sequence(
                optional(valueTrivia),
                literal('{')
              ))
            )
          )
        ),
        gluedRunItem
      ))
    ),
    children => componentRun(children, isJessValueSlotValue),
    { collapse: true }
  ));

  /**
   * The same run inside a paren group, where a padded `>`, `~` or `:` is a
   * delim (see `groupPaddedDelimRun`): a run css builds is a run here too, so
   * its delims are read as css's are (ledger P48).
   */
  const groupSpaceGroup = noTrivia(node<ValueSlot, 'ValueSpaceGroup'>(
    'ValueSpaceGroup',
    sequence(
      g.ValueTerm,
      many(choice(
        sequence(
          field(
            'separator',
            regex(/[ \t\n\r\f]+/)
          ),
          choice(
            sequence(
              not(literal('{')),
              g.ValueTerm
            ),
            sequence(
              optional(valueTrivia),
              choice(
                groupPaddedPunctuationDelim,
                starDelim
              ),
              delimTail
            )
          )
        ),
        gluedRunItem
      ))
    ),
    children => componentRun(children, isJessValueSlotValue),
    { collapse: true }
  ));

  /**
   * A `/` or `*` with nothing on its left: a punctuation-led value (ledger
   * P33), as in Less. It is recognized so the error sits on the value it
   * leads; the rest is read as custom-property parts and kept as written, and
   * the parse carries on (P45). A comment opener never matches. The rest stops
   * at a `{`: a block there belongs to a nested rule (`a:hover, * { … }`), so
   * the declaration reading fails at it as before.
   */
  const LeadingSeparatorValue = node<ValueSlot>(
    'LeadingSeparatorValue',
    sequence(
      regex(/\/(?![*/])|\*/),
      parser(
        { trivia: customValueCommentTrivia },
        many(sequence(
          not(literal('{')),
          g.CustomPart
        ))
      )
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => leadingSeparatorValue(children, span, state)
  );

  /** A comma list of runs. */
  const Value = node<ValueSlot>(
    'Value',
    sequence(
      g.ValueSpaceGroup,
      many(sequence(
        literal(','),
        optional(rawWhitespace),
        g.ValueSpaceGroup
      ))
    ),
    commaList
  );

  /**
   * A declaration's or a variable's value: `Value`, where any item may be a
   * punctuation-led value (ledger P33), first or after a comma (`x: a, *[b]`).
   * A deliberate copy of `Value`: only a statement's value reads one, since a
   * `var()` fallback's leading `/` is css's to accept (css-variables-1 §2).
   * Valid input never reaches the separator arms.
   */
  const statementValue = node<ValueSlot>(
    'Value',
    sequence(
      choice(
        g.ValueSpaceGroup,
        LeadingSeparatorValue
      ),
      many(sequence(
        literal(','),
        optional(rawWhitespace),
        choice(
          g.ValueSpaceGroup,
          LeadingSeparatorValue
        )
      ))
    ),
    commaList
  );

  /** A paren group's comma list of `groupSpaceGroup` runs. */
  const groupValue = node<ValueSlot>(
    'Value',
    sequence(
      groupSpaceGroup,
      many(sequence(
        literal(','),
        optional(regex(/[ \t\n\r\f]+/)),
        groupSpaceGroup
      ))
    ),
    commaList
  );

  /*
   * `( … )` in value position — an ordinary css-syntax-3 §5.4.7 simple block, and
   * CSS, Less and SCSS all accept it (`b: (c)`, `b: (1 + 2)`). Jess accepts it too
   * (P18(a)): the parens make a plain component-value block, NOT the `$( … )` math
   * boundary — it is inert and never evaluated. The structured arm parses the
   * interior as a Jess value (`groupValue`, where a padded `>`, `~` or `:` is a
   * delim, as in css), so `(c)` yields `block(Keyword c)` and `(a ~ b)` the run
   * css builds; the raw arm is the §5.4.7 fallback for the one residual Jess's
   * value model omits — a bare infix `+` or `-` between numbers (`(1 + 2)`),
   * which P17 keeps out of TOP-LEVEL values (`b: 1 + 2` still rejects) but which
   * is valid CSS inside a block. The empty `()` / `( )` block is well-formed too
   * (ledger P45): the structured arm reads it as the EMPTY SLOT `[]`, as the css
   * base does, never a contentless `Any`, so the raw arm (its `raw` field) always
   * holds text.
   */
  const ParenValue = node<ValueNode>(
    'ParenValue',
    choice(
      noTrivia(sequence(
        literal('('),
        optional(valueTrivia),
        optional(groupValue),
        optional(valueTrivia),
        literal(')')
      )),
      noTrivia(sequence(
        literal('('),
        field('raw', rawParenInner),
        literal(')')
      ))
    ),
    (children, fields) => block(
      fields?.raw === undefined
        ? children.find(isJessValueSlotValue) ?? []
        : any(requireToken(children[1]).value),
      'paren'
    )
  );

  /*
   * The plain CSS component value: the leaves an authored CSS position admits
   * once every Jess execution form (`$…`, `$[…]`, `$(…)`, arithmetic, lambdas,
   * collections) is excluded. Both constrained positions — a conditional at-rule
   * header and an `@property` descriptor — take exactly this set, so they share
   * one production instead of drifting two copies apart.
   *
   * A CSS at-rule header must stay structural: a header form Jess does not model
   * is rejected rather than hidden in an Any/raw prelude. Extend this with
   * another typed form when Jess gives that form semantics.
   */
  const HeaderValue = node<ValueSlot>(
    'Value',
    noTrivia(sequence(
      g.HeaderValueAtom,
      many(sequence(
        regex(/[ \t\n\r\f]+/),
        g.HeaderValueAtom
      ))
    )),
    (children) => {
      const values = children.filter(isValueNode);
      return values.length === 1 ? values[0]! : values;
    }
  );
  const HeaderCallArgument = node<ValueSlot>(
    'CallArgument',
    sequence(
      literal(','),
      optional(regex(/[ \t\n\r\f]+/)),
      g.HeaderValue
    ),
    (children) => {
      const value = children.at(-1);
      return Array.isArray(value) ? value : requireValueSlot(value);
    }
  );

  /*
   * css-syntax-3 §4.3.4: an ident is a function token only when `(` follows it
   * with nothing between, so the name and its opener are one glued shape. That
   * glue is the whole disambiguation this production needs — `screen and (hover)`
   * stays three prelude atoms because the `(` is detached.
   *
   * No function NAME is excluded. Which functions carry meaning in a media
   * feature or an `@property` descriptor is a language-service fact; a parser
   * that rejects `var()` here turns a diagnosable squiggle into a lost file.
   * The shared identifier/function opener is routed below, so the static URL
   * leaf, generic call, and bare keyword never reread one another's prefix.
   */
  const HeaderCall = node<FunctionCall>(
    'Call',
    sequence(
      routed(),
      optional(sequence(
        g.HeaderValue,
        many(g.HeaderCallArgument)
      )),
      literal(')')
    ),
    (children) => {
      if (children.length < 2 || requireToken(children.at(-1)).value !== ')') {
        throw new TypeError('Jess plain function call lost its call boundaries.');
      }
      return funcCall(
        jessFunctionOpenName(children[0]),
        children.slice(1, -1).filter(isJessValueSlotValue)
      );
    }
  );

  /*
   * Header URLs deliberately retain the CSS-only URL payload. The normal Jess
   * value route replaces this child with its dynamic URL override, but media,
   * supports, and descriptor headers keep CSS's URL. Routing after the
   * shared glued opener keeps that narrow override local without a competing
   * `Url` / `Call` / `Keyword` choice.
   */
  const HeaderUrl = node<Url>(
    'Url',
    sequence(
      routed(),
      optional(choice(
        g.LiteralQuoted,
        g.PlainUrlInner
      )),
      literal(')')
    ),
    urlFromChildren
  );
  const HeaderIdentifierOrFunction = dispatch(
    identifierOrFunction,
    caseInsensitiveWhen('url(', HeaderUrl),
    when(endsWith('('), HeaderCall),
    when(startsWith('--'), g.RoutedCustomPropertyValue),
    otherwise(g.KeywordValue)
  );
  const HeaderValueAtom = node<ValueNode>(
    'ValueAtom',
    choice(
      g.LiteralQuoted,
      g.Color,
      g.Dimension,
      g.UnicodeRange,
      HeaderIdentifierOrFunction
    ),
    children => requireValueNode(children[0])
  );

  /*
   * `${name}` as a value, glued to the text after it as one interpolation
   * (`${bp}px` with `$bp: 600` is `600px`), as Less's `@{bp}px` and SCSS's
   * `#{$bp}px` splice.
   */
  const DollarBraceValue = node<Interpolation>(
    'DollarBraceValue',
    noTrivia(sequence(
      g.DollarBrace,
      many(choice(
        interpolatedValueTail,
        g.DollarBrace
      ))
    )),
    children => children.length === 1
      ? requireInterpolation(children[0])
      : interpolationFromTemplateChildren(children)
  );

  /*
   * A query feature's value is a value position, in an at-rule prelude and in
   * a `media()` or `supports()` test alike (owner 2026-10-20: "we resolved in
   * Less v5 that it's in a 'value position' in the at-rule prelude, so
   * intuitively it can be $bp or ${bp}"), so it may be a variable, `$name` or
   * `${name}`. A name in the prelude takes `${…}` only (ledger P13).
   */
  const queryValueAtom = choice(
    g.MathDollarValue,
    g.DollarBraceValue,
    g.HeaderValueAtom
  );

  /*
   * A media/container feature value may be a `<ratio>` — media-queries-4 §2.1,
   * `<number> [ / <number> ]?` — as in `(aspect-ratio: 16/9)`. The constrained header
   * atoms carry no slash of their own, so the query value takes the ratio tail
   * explicitly and reduces to the same typed Operation the prelude already uses
   * for `:` and the range comparisons. Left-factored on the atom: the no-slash
   * majority takes an absent optional tail instead of a doomed ratio arm.
   */
  const QueryValue = node<ValueNode>(
    'QueryValue',
    sequence(
      queryValueAtom,
      optional(sequence(
        optional(rawWhitespace),
        literal('/'),
        optional(rawWhitespace),
        queryValueAtom
      ))
    ),
    (children) => {
      const values = children.filter(isValueNode);
      const numerator = requireValueNode(values[0]);
      const denominator = values[1];
      return denominator === undefined
        ? numerator
        : operation(
            '/',
            numerator,
            denominator,
            false,
            cssBaseMathOutsideParens('/')
          );
    }
  );

  /*
   * A query feature's name, which may be interpolated (`(${f}: 1px)`,
   * `(min-${f}: 1px)`): a prelude name takes `${…}` (ledger P13 (a)). css's
   * `QueryFeatureName` slot: in css's media opener dispatch it owns the
   * identifier the dispatch read (`routed`), and anywhere else, as in the
   * `@container` and `@supports` features below and a media feature an
   * interpolation opens (`MediaFeatureOpener`), it reads it.
   */
  const QueryFeatureName = node<string | Interpolation>(
    'Property',
    noTrivia(sequence(
      routed(choice(
        g.Identifier,
        g.DollarBraceValue
      )),
      optional(g.DollarBraceValue)
    )),
    children => queryFeatureNameFrom(children)
  );

  /*
   * css's media opener dispatch, then a name it cannot read: one an
   * interpolation opens (`(${f}: $bp)`), read once as the name.
   */
  const MediaFeatureOpener = choice(
    g.mediaFeatureOpener,
    g.queryFeatureName
  );

  /*
   * css's compared-head dispatch, then a range name it cannot read: one an
   * interpolation opens (`400px <= ${d}`), read once as the name.
   */
  const QueryComparedHead = choice(
    g.queryComparedHead,
    g.queryRangeName
  );
  const QueryComparisonFeature = node<ValueNode>(
    'QueryComparisonFeature',
    choice(
      sequence(
        literal('('),
        optional(rawWhitespace),
        g.QueryFeatureName,
        optional(rawWhitespace),
        field(
          'comparison',
          g.QueryComparisonOperator
        ),
        optional(rawWhitespace),
        g.QueryValue,
        optional(rawWhitespace),
        literal(')')
      ),
      sequence(
        literal('('),
        optional(rawWhitespace),
        g.QueryValue,
        optional(rawWhitespace),
        field(
          'comparison',
          g.QueryComparisonOperator
        ),
        optional(rawWhitespace),
        g.QueryFeatureName,
        optional(sequence(
          optional(rawWhitespace),
          field(
            'comparison',
            g.QueryComparisonOperator
          ),
          optional(rawWhitespace),
          g.QueryValue
        )),
        optional(rawWhitespace),
        literal(')')
      )
    ),
    (children, fields) => {
      /*
       * Read the operators back from the shared terminal's captures. Restating the
       * operator set as a runtime filter would be a second, drift-prone copy of a
       * spelling `parser-shared` already owns — and PEG `choice` is ordered, so
       * every hand-maintained copy is a fresh chance to put `<` before `<=` and
       * mis-parse a range without erroring.
       */
      const operators = fields?.comparison === undefined
        ? []
        : requireFields(
            fields,
            'comparison'
          ).map(capture => typeof capture.value === 'string' ? capture.value : requireToken(capture.value).value);

      /*
       * The name (`QueryFeatureName`: an identifier's text or an
       * `Interpolation`) and the values, in written order: `name op value`,
       * or `value op name [op value]`, each compared as written.
       */
      const operands = children.flatMap(child => isValueNode(child)
        ? [child]
        : typeof child === 'string' && !operators.includes(child) ? [queryFeatureNameValue(child)] : []);
      const first = operands[0];
      const second = operands[1];
      const trailing = operands[2];
      if (first === undefined || second === undefined || operators.length === 0) {
        throw new TypeError('Jess query comparison lost an operand.');
      }
      let result = operation(
        operators[0]!,
        first,
        second,
        false,
        cssBaseMathOutsideParens(operators[0]!)
      );
      if (operators.length === 2) {
        if (trailing === undefined) {
          throw new TypeError('Jess query comparison lost its range end.');
        }
        result = operation(
          operators[1]!,
          result,
          trailing,
          false,
          cssBaseMathOutsideParens(operators[1]!)
        );
      }
      return block(result);
    }
  );
  const QueryFeature = node<ValueNode>(
    'QueryFeature',
    noTrivia(choice(
      g.QueryComparisonFeature,
      sequence(
        literal('('),
        optional(rawWhitespace),
        g.QueryFeatureName,
        optional(rawWhitespace),
        literal(':'),
        optional(rawWhitespace),
        g.QueryValue,
        optional(rawWhitespace),
        literal(')')
      ),
      sequence(
        literal('('),
        optional(rawWhitespace),
        g.QueryFeatureName,
        optional(rawWhitespace),
        literal(')')
      )
    )),
    (children) => {
      if (children.length === 1 && isValueNode(children[0])) {
        return requireValueNode(children[0]);
      }
      return reduceColonFeature(
        children,
        'Jess CSS at-rule query lost its property name.'
      );
    }
  );

  /*
   * `only` belongs to the media-type form (`only screen and (...)`), not the
   * parenthesized-condition form. The generic at-rule prelude still shares
   * the same term combinator, but this branch keeps that syntactic boundary.
   */
  const QueryNonOnlyKeyword = node<Keyword>(
    'QueryNonOnlyKeyword',
    sequence(
      not(g.QueryOnly),
      g.Keyword
    ),
    children => requireKeyword(children.at(-1))
  );

  /*
   * A `<dashed-ident>` header name (`@position-try --foo`, css-anchor-position-1
   * §5.1). The CSS ident leaf admits ONE leading dash, so `-foo` already parsed
   * and only the two-dash spelling was rejected — losing the whole stylesheet
   * over valid CSS. It is the same production as a custom-property name, so it
   * reuses that shared leaf rather than restating the character class; the
   * reduction is the plain `Keyword` less produces for the same header.
   */
  const QueryDashedIdentifier = node<Keyword>(
    'QueryDashedIdentifier',
    g.CustomPropertyName,
    children => keyword(requireToken(children[0]).value)
  );
  const QueryTerm = node<ValueNode>(
    'QueryTerm',
    choice(
      g.QueryFeature,
      g.QueryDashedIdentifier,
      sequence(
        not(g.QueryOnly),
        g.HeaderValueAtom
      )
    ),
    children => requireValueNode(children.at(-1))
  );

  /*
   * A media `<general-enclosed>` group's component values, read as header
   * terms rather than values: an at-rule prelude is an identifier position at
   * every depth (ledger P13/P16), where `${…}` is the only `$` form, so a bare
   * `$name` there is rejected; only a feature's value takes it. A group
   * inside a CSS `if()` `media()` test is a value position (owner 2026-10-20),
   * so there it reads values, as css's slot does (`media((width >= $bp))`).
   */
  /*
   * css's `GeneralDelim`: a delim in a `<general-enclosed>` group's rest. An
   * at-rule prelude gives `$` its meaning (ledger P13), so there a delim stops
   * the group, except a `:` and a `%`, which a prelude gives none: a `:` follows
   * an interpolated feature name (`(${f}: 1px)`, a name that takes `${…}`). A
   * `media()` or `supports()` test reads css's delim (`supports(: x)`).
   */
  const GeneralDelim = choice(
    {
      gate: state => isTestValue(state),
      combinator: g.PunctuationValue
    },
    node<ValueNode>(
      'PunctuationValue',
      regex(/[:%]/),
      children => any(requireToken(children[0]).value)
    )
  );
  const MediaGeneralValue = choice(
    {
      gate: state => isTestValue(state),
      combinator: g.ValueSequence
    },
    node<ValueNode>(
      'MediaGeneralValue',
      g.QueryTerm,
      children => requireValueNode(children[0])
    )
  );

  /*
   * One clause of a generic at-rule header: whitespace-joined header terms,
   * optionally led by `only <keyword>`. It is NOT the media query clause:
   * `@media` reads the CSS base's media query list (`QueryPrelude`), whose
   * `and`/`or` connective is read with the term it introduces. A generic
   * header has no connectives to read, so this clause keeps its own name.
   */
  const queryClause = noTrivia(sequence(choice(
    sequence(
      g.QueryOnly,
      regex(/[ \t\n\r\f]+/),
      g.QueryNonOnlyKeyword,
      many(sequence(
        regex(/[ \t\n\r\f]+/),
        g.QueryTerm
      ))
    ),
    sequence(
      g.QueryTerm,
      many(sequence(
        regex(/[ \t\n\r\f]+/),
        g.QueryTerm
      ))
    )
  )));
  const AtRulePreludeClause = node<ValueNode>(
    'AtRulePreludeClause',
    queryClause,
    (children) => {
      const values = children.filter(isValueNode);
      const startsWithOnly = children.some(child => isToken(child) && requireToken(child).value.toLowerCase() === 'only');
      return startsWithOnly ? spaced([keyword('only'), ...values]) : values.length === 1 ? values[0]! : spaced(values);
    }
  );

  /*
   * A `<layer-name>` is `<ident> ['.' <ident>]*` (css-cascade-5 §6.1): the dotted
   * sub-layer spelling is ONE identifier, not a class selector or a post-parse
   * string. It is glued — `b.c`, never `b . c` — so the dots and idents parse
   * under `noTrivia`, and it reduces to the same plain `Keyword` every other
   * generic prelude name takes, as Less does for the same header.
   */
  const DottedAtRuleKeyword = node<Keyword>(
    'DottedAtRuleKeyword',
    sequence(
      g.Identifier,
      oneOrMore(sequence(
        noTrivia(literal('.')),
        noTrivia(g.Identifier)
      ))
    ),
    children => keyword(children.map(child => requireToken(child).value).join(''))
  );

  /*
   * A generic at-rule prelude is a comma-separated list of header clauses that
   * may also be absent. Each clause first admits a dotted `<layer-name>`
   * (`@layer a, b.c`), which `AtRulePreludeClause` alone reads as a bare `b`
   * and abandons at the `.`.
   */
  /*
   * A `@page` header: `<page-selector>`s holding at least one `<pseudo-page>`
   * — `:first`, `:left`, `:right`, `:blank` (css-page-3 §3). No whitespace is
   * allowed between the productions of a `<page-selector>`, so a page name and
   * the pseudo-pages glued to it are one token, written as the token spells it
   * (`wide:left`, `:left:blank`); a pseudo-page written apart is its own
   * selector and keeps its space (`wide :left` matches no page, and is written
   * as authored). The pseudo-page run is the shared `PagePseudoRun` terminal
   * the Less header reads. A bare page name (`@page wide`) is no header here:
   * it falls through to the query clause, as a generic header does.
   *
   * The header is also every generic at-rule's first clause, and a word whose
   * colon the author spaced from what follows (`@foo bar: baz;`) is no
   * pseudo-page but must still parse (ledger P45): it is the same glued item,
   * as the token spells it, so it is written as authored.
   */
  const PageSelector = node<ValueNode>(
    'PageSelector',
    token(noTrivia(sequence(
      optional(g.IdentToken),
      choice(
        g.PagePseudoRun,
        sequence(literal(':'), rawWhitespace, g.Identifier)
      )
    ))),
    children => any(requireToken(children[0]).value)
  );
  const pageHeader = node<ValueNode>(
    'PageHeader',
    choice(
      sequence(PageSelector, many(PageSelector)),
      sequence(g.Keyword, oneOrMore(PageSelector))
    ),
    (children) => {
      const values = children.filter(isValueNode);
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );
  const atRulePreludeClause = choice(g.DottedAtRuleKeyword, pageHeader, g.AtRulePreludeClause);
  const AtRulePrelude = node<ValueNode | null>(
    'AtRulePrelude',
    sequence(
      optional(atRulePreludeClause),
      many(sequence(
        literal(','),
        atRulePreludeClause
      ))
    ),
    (children) => {
      const values = children.filter(isValueNode);
      return values.length === 0
        ? null
        : values.length === 1
          ? values[0]!
          : list(
              values,
              ','
            );
    }
  );

  const containerNameReserved = keywords(
    ['none'],
    { boundary: IDENT_BOUNDARY, caseInsensitive: true }
  );

  /*
   * A bare container name is one `<custom-ident>`, which may start `--`, never
   * the head of a query function: `style(--x: 1)` is a `<style-query>`, not a container named
   * `style` followed by a stray group. The guard is the css base's own opener,
   * `g.QueryFunctionOpen`, as in `.css`, `.less` and `.scss`.
   */
  const containerName = sequence(
    not(g.QueryFunctionOpen),
    not(containerNameReserved),
    choice(g.Keyword, g.CustomPropertyValue)
  );

  /*
   * A `<query-in-parens>` group: `( <container-query> )` (css-contain-3 §3,
   * media-queries-5 §3.1). Carries the parenthesised boolean form the features
   * nest inside — `((width > 1px) and (height > 1px))`, `(style(--x: 1))` — and
   * recurses through the clause so an inner `and`/`or` chain or a style query
   * stays one grouped condition wrapped in `block(...)`, as css/less/scss emit.
   */
  const ContainerQueryInParens = node<ValueNode>(
    'ContainerQueryInParens',
    sequence(
      literal('('),
      g.ContainerQueryClause,
      literal(')')
    ),
    children => block(requireValueNode(children[1]))
  );

  /*
   * One `<container-query>` operand: a nested parenthesised group, a size
   * feature, or css's function leaf (`ContainerQueryFunction`). The group is
   * tried FIRST: a bare `(width > 1px)` feature or `style(...)` header has no
   * leading `(`-then-`(`/`(`-then-fn, so it falls straight through to QueryFeature / ContainerQueryFunction, while leading
   * with the group keeps QueryFeature's value-first range arm from speculatively
   * reading a nested `style(--x: 1)` as a component value and recording a stray
   * error (the same ordering the css base uses for its query-in-parens group).
   */
  const ContainerQueryAtom = node<ValueNode>(
    'ContainerQueryAtom',
    choice(
      g.ContainerQueryInParens,
      g.QueryFeature,
      g.ContainerQueryFunction
    ),
    children => requireValueNode(children[0])
  );

  /*
   * One `<container-query>` (css-contain-3 §3): `not <query-in-parens>` or an
   * atom followed by an `and`/`or` chain. The leading-`not` arm is tried first
   * so a `( not (width > 1px) )` group negates its inner condition — the same
   * shape css's `ContainerQueryCondition` produces, `Sequence[not, Block(…)]`.
   * The reducer already lowers the `not`/`and`/`or` tokens to keywords, so both
   * arms share it.
   */
  const ContainerQueryClause = node<ValueNode>(
    'ContainerQueryClause',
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
    (children) => {
      const values = children
        .filter((child): child is Token | ValueNode => isToken(child) || isValueNode(child))
        .map(child => isToken(child) ? keyword(child.value) : child);
      return values.length === 1
        ? values[0]!
        : spaced(values);
    }
  );
  const ContainerQueryPrelude = node<ValueNode>(
    'ContainerQueryPrelude',
    oneOrMoreSep(g.ContainerQueryClause, literal(',')),
    (children) => {
      const values = children.filter(isValueNode);
      return values.length === 1
        ? values[0]!
        : list(
            values,
            ','
          );
    }
  );
  const ContainerPrelude = node<ValueNode>(
    'ContainerPrelude',
    choice(
      sequence(
        containerName,
        optional(g.ContainerQueryPrelude)
      ),
      g.ContainerQueryPrelude
    ),
    (children) => {
      const values = children.filter(isValueNode);
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );

  /*
   * An at-rule prelude is an IDENTIFIER position, so its dynamic form is the
   * same `${…}` every other name position takes — no prelude-local spelling.
   * `$(…)` is a value-position expression and is deliberately not admitted here:
   * its bare-identifier semantics differ from a name splice, which is exactly
   * the confusion one form per position removes.
   */
  const MediaPrelude = node<ValueNode | null>(
    'MediaPrelude',
    choice(
      g.DollarBrace,
      g.QueryPrelude
    ),
    children => children[0] === null ? null : requireValueNode(children[0])
  );

  /*
   * CSS owns the broad statement at-keyword token. Jess routes it once here
   * because the consumed spelling decides the media/container/generic header
   * family. The blocked spellings have dedicated typed productions elsewhere;
   * reject them here instead of letting a generic header steal their input.
   */
  const atRuleHeaderKeyword = token(noTrivia(g.StatementAtRuleName));
  const typedAtRuleHeader = not(routed());

  /*
   * The compiler route rejects this slot normally. The public CST route is
   * tolerant, so retain the same rejection as a positioned diagnostic instead
   * of silently dropping an invalid at-rule list item after the committed
   * routed header.
   */
  const requiredContainerPrelude = expect(g.ContainerPrelude, 'container prelude');

  /*
   * `@scope`'s prelude is a pair of parenthesised SELECTOR lists (css-cascade-6
   * §3), which the typed `AtRulePrelude` cannot represent — the same reason
   * `ScopeBlock` below reads it through the shared static capture instead. The
   * statement spelling needs the identical prelude: CSS carries both in ONE
   * dispatch case (`cssCase('@scope', choice(g.RoutedAtRuleStatement,
   * g.ScopeBlock))`), and this is that case's statement arm over the same
   * capture, which also keeps `@scope ($sel);` rejected rather than hidden in
   * raw bytes. `@custom-selector :--name a, b;` is a selector list too.
   */
  const ScopeStatementPrelude = node<ValueNode | null>(
    'ScopeStatementPrelude',
    g.PreprocessorUnknownAtRulePreludeCapture,
    (children) => {
      const text = children.length === 0 ? '' : requireToken(children[0]).value.trim();
      return text === '' ? null : any(text);
    }
  );

  /*
   * Statement headers remain interpolation-free. The documented deferred media form
   * is a block-only construct, so it cannot silently become `@media $(x);`.
   * The one consumed at-keyword routes `@media` to its stricter statement
   * form, rejects names owned by another typed production, and gives every
   * remaining CSS name the generic prelude. This is a routed token family, not
   * a late-delimiter choice.
   */
  const AtRuleStatementHeader = node<JessAtRuleHeader>(
    'AtRuleStatementHeader',
    dispatch(
      atRuleHeaderKeyword,
      caseInsensitiveWhen(
        ['@scope', '@custom-selector'],
        sequence(
          routed(),
          ScopeStatementPrelude
        )
      ),
      caseInsensitiveWhen(
        '@media',
        sequence(
          routed(),
          not(choice(
            literal('{'),
            literal(';')
          )),
          g.AtRulePrelude
        )
      ),
      caseInsensitiveWhen(typedAtRuleStatementNames, g.typedAtRuleHeader),
      otherwise(sequence(
        routed(),
        g.AtRulePrelude
      ))
    ),
    (children) => {
      const name = requireToken(children.find(isToken)!).value;
      const prelude = children.find(isValueNode) ?? null;
      return { name, prelude };
    }
  );

  /*
   * The generic block-header branch has already consumed its at-keyword in
   * `AtRuleHeader`. It retains the semantic statement-header CST owner rather
   * than inventing a routed/provenance node name for the same concept.
   */
  const RoutedAtRuleStatementHeader = node<JessAtRuleHeader>(
    'AtRuleStatementHeader',
    sequence(
      routed(),
      g.AtRulePrelude
    ),
    (children) => {
      const name = requireToken(children.find(isToken)!).value;
      const prelude = children.find(isValueNode) ?? null;
      return { name, prelude };
    }
  );

  /*
   * Keep the dynamic extension scoped to documented block `@media $(…)`.
   * The routed keyword itself decides media/container/generic ownership; each
   * selected branch then owns its distinct prelude. Mixing the deferred media
   * form with query terms remains rejected by `MediaPrelude`.
   */
  const AtRuleHeader = node<JessAtRuleHeader>(
    'AtRuleHeader',
    dispatch(
      atRuleHeaderKeyword,
      caseInsensitiveWhen(
        '@media',
        sequence(
          routed(),
          not(literal('{')),
          g.MediaPrelude
        )
      ),
      caseInsensitiveWhen(
        '@container',
        sequence(
          routed(),
          requiredContainerPrelude
        )
      ),
      caseInsensitiveWhen(typedAtRuleStatementNames, g.typedAtRuleHeader),
      otherwise(RoutedAtRuleStatementHeader)
    ),
    (children) => {
      const statementHeader = children.find(isJessAtRuleHeader);
      if (statementHeader !== undefined) {
        return statementHeader;
      }
      const name = requireToken(children.find(isAtRuleNameToken)!).value;
      const prelude = children.find(isValueNode) ?? null;
      return { name, prelude };
    }
  );

  /*
   * `@supports` is not a generic CSS header: its condition grammar owns every
   * parenthesis and logical connective. Do not hide the arguments of
   * general-enclosed forms such as `selector(...)` in Any/raw header bytes.
   * A supported declaration's value is the same plain CSS component value a
   * media feature takes — `@supports (width: min(1px, 2px))` and
   * `@supports (background: url(a.png))` are ordinary CSS. A third private copy
   * of the leaf set is what let those degrade to opaque general-enclosed text.
   * It is the same value position, so it takes `$name` and `${name}` as a
   * media feature's value does.
   */
  const SupportsAtom = node<ValueNode>(
    'SupportsAtom',
    queryValueAtom,
    children => requireValueNode(children[0])
  );

  /*
   * ── `@supports` general-enclosed template ──────────────────────────────────
   * The general-enclosed body is an INTERPOLATED position, and every interpolated
   * position takes `${…}` only — `$(…)` is a value-position EXPRESSION, not
   * interpolation, so it is rejected here, at every depth of `(…)`, `[…]` and
   * `{…}` (ledger P16; general-enclosed content admits literal structured bytes
   * plus the dialect's explicit interpolation syntax). A QUOTED sub-template is
   * an ordinary Jess string, which takes `${…}` and `$(…)` exactly as `Quoted`
   * does everywhere else in the language (P13 (b)): its body is string text, so
   * a bracket or parenthesis inside it is text (`selector([data-state=")"])`).
   */
  const GeneralTemplateGroup = node<Interpolation>(
    'GeneralTemplateGroup',
    noTrivia(choice(
      sequence(literal('('), g.GeneralTemplate, literal(')')),
      sequence(literal('['), g.GeneralTemplate, literal(']')),
      sequence(literal('{'), g.GeneralTemplate, literal('}'))
    )),
    children => interpolationFromTemplateChildren(children)
  );

  /*
   * A template keeps every byte (`noTrivia`), so `a ${x} b` keeps both spaces;
   * a `$( … )` hole reads the document's trivia inside its parentheses
   * (`$( 1 + 1 )`).
   */
  const templateExpression = parser({ trivia: whitespace }, g.Expression);
  const GeneralTemplateQuoted = node<Interpolation>(
    'GeneralTemplateQuoted',
    noTrivia(choice(
      sequence(
        literal('"'),
        many(choice(
          g.DollarBrace,
          templateExpression,
          interpolatedDoubleQuotedText
        )),
        literal('"')
      ),
      sequence(
        literal('\''),
        many(choice(
          g.DollarBrace,
          templateExpression,
          interpolatedSingleQuotedText
        )),
        literal('\'')
      )
    )),
    children => interpolationFromTemplateChildren(children)
  );
  const GeneralTemplate = node<Interpolation>(
    'GeneralTemplate',
    noTrivia(many(choice(
      g.DollarBrace,
      g.GeneralTemplateGroup,
      g.GeneralTemplateQuoted,
      customValueBlockCommentRun,
      literal('/'),
      literal(':'),
      generalTemplateText
    ))),
    children => interpolationFromTemplateChildren(children)
  );

  /*
   * The template above, where a `$` that opens no `${…}` is an error at that
   * `$` and the parse carries on (ledger P16, P45), except after the `:` of a
   * `style()` query's feature, whose value is text at every depth, as a custom
   * property's is: `style((--a: $x) and (--b: 1))` (ledger P38).
   */
  /** What a `<general-enclosed>` function in a `@media` or `@container` prelude holds, a `style()` query that is not one feature included (css's slot). */
  const EnclosedContent = node<Interpolation>(
    'EnclosedContent',
    noTrivia(many(choice(
      g.DollarBrace,
      {
        gate: state => isInStyleQuery(state),
        combinator: sequence(literal(':'), withCtx(state => enterStyleQuery(state, true), g.EnclosedContent))
      },
      literal(':'),
      node('BareDollar', bareDollar, (_children, _fields, span, _rawChildren, _triviaLog, state) => bareDollarFrom(span, state)),
      g.EnclosedGroup,
      g.GeneralTemplateQuoted,
      customValueBlockCommentRun,
      literal('/'),
      generalTemplateText
    ))),
    children => interpolationFromTemplateChildren(children)
  );

  /** css's slot, whose feature values are text at every depth ({@link enterStyleQuery}). */
  const StyleQueryContent = withCtx(state => enterStyleQuery(state, false), g.EnclosedContent);
  const Enclosed = node<FunctionCall | Block>(
    'Enclosed',
    choice(
      noTrivia(sequence(
        g.Identifier,
        literal('('),
        g.GeneralTemplate,
        literal(')')
      )),
      noTrivia(sequence(
        literal('('),
        g.GeneralTemplate,
        literal(')')
      ))
    ),
    (children, _fields, span) => children.length === 4
      ? withGluedKeywordSpan(funcCall(
          requireToken(children[0]).value,
          [requireInterpolation(children[2])]
        ), span)
      : block(requireInterpolation(children[1]))
  );
  const SupportsNot = node<Keyword>(
    'SupportsNot',
    g.QueryNot,
    children => keyword(requireToken(children[0]).value)
  );
  const SupportsLogical = node<Keyword>(
    'SupportsLogical',
    g.QueryAndOr,
    children => keyword(requireToken(children[0]).value)
  );
  const SupportsFeature = node<ValueNode>(
    'SupportsFeature',
    noTrivia(choice(
      sequence(
        literal('('),
        optional(rawWhitespace),
        g.QueryFeatureName,
        optional(rawWhitespace),
        literal(':'),
        optional(rawWhitespace),
        g.SupportsAtom,
        optional(rawWhitespace),
        literal(')')
      ),
      sequence(
        literal('('),
        optional(rawWhitespace),
        g.QueryFeatureName,
        optional(rawWhitespace),
        literal(')')
      )
    )),
    children => reduceColonFeature(
      children,
      'Jess supports feature lost its property name.'
    )
  );

  /*
   * css's `<supports-in-parens>` arms, then an identifier where one is
   * expected, with the group after it: `selector (a)` is `selector` and a
   * `(a)` group, never the glued `selector(` (css-syntax-3 §4.3.4), and
   * `color` is no condition. They parse (ledger P45), and the compile reports
   * `css/invalid-supports-condition` (owner 2026-10-22). Only outside a
   * condition's parentheses: inside them, `(a and b)` stays general-enclosed.
   */
  const SupportsInParens = node<ValueNode>(
    'SupportsInParens',
    choice(
      sequence(
        literal('('),
        withCtx(state => enterSupportsGroup(state), g.SupportsCondition),
        literal(')')
      ),
      g.SupportsFeature,
      g.Enclosed,
      {
        gate: state => !isInSupportsGroup(state),
        combinator: sequence(
          g.Keyword,
          optional(g.Enclosed)
        )
      }
    ),
    (children) => {
      const values = children.filter(isValueNode);
      if (values.length === 0) {
        throw new TypeError('Jess supports parenthesis lost its typed condition.');
      }
      if (!isValueNode(children[0])) {
        return block(values[0]!);
      }
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );

  /*
   * At the top of a condition, `not` takes the chain after its operand too:
   * `not (a) and (b)` is no condition (css-conditional-3 §6 needs
   * `(not (a)) and (b)`), but it is well-formed, so it parses (ledger P45) and
   * the compile reports it (owner 2026-10-22). Inside a group's parentheses
   * the chain is gated off, so the group stays `<general-enclosed>`.
   */
  const SupportsCondition = node<ValueNode>(
    'SupportsCondition',
    choice(
      sequence(
        g.SupportsNot,
        g.SupportsInParens,
        many(choice({
          gate: state => !isInSupportsGroup(state),
          combinator: sequence(
            choice(
              g.SupportsLogical,
              peek(g.QueryGluedConnective)
            ),
            g.SupportsInParens
          )
        }))
      ),
      sequence(
        g.SupportsInParens,
        many(sequence(
          choice(
            g.SupportsLogical,
            peek(g.QueryGluedConnective)
          ),
          g.SupportsInParens
        ))
      )
    ),
    (children) => {
      const values = children.filter(isValueNode);
      if (values.length === 0) {
        throw new TypeError('Jess supports condition lost every typed part.');
      }
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );
  const Charset = node<AtRuleStatement>(
    'Charset',
    sequence(
      charsetAtRuleName,
      g.LiteralQuoted,
      literal(';')
    ),
    children => atRuleStatement(
      requireToken(children[0]).value,
      requireLiteralQuoted(children[1])
    )
  );

  /*
   * A bare Jess `@import` is CSS only. The target is the existing static CSS
   * quoted/URL family and its tail is the existing CSS-shaped opaque prelude.
   * Top-level `$` remains a sentinel, so compiler values cannot be flattened
   * into an authored import. Compiler loading is explicitly `@-import`.
   */
  const ImportStatement = node<AtRuleStatement>(
    'ImportStatement',
    sequence(
      importAtRuleName,
      choice(
        g.LiteralQuoted,
        g.Url
      ),
      g.PreprocessorUnknownAtRulePreludeCapture,
      literal(';')
    ),
    (children) => {
      const target = children[1];
      if (!isQuoted(target) && !isUrl(target)) {
        throw new TypeError('Jess CSS import lost its static target.');
      }

      /* The optional prelude capture emits no child when the tail is empty, so a
       * three-child sequence is `[name, target, ';']`. */
      const tailText = children.length === 4 ? requireToken(children[2]).value.trim() : '';
      const tail = tailText === '' ? null : tailText;

      /* A `url(${…})` target carries a real interpolation. Keep it structural so
       * resolve walks the `$name` ref (name-not-found at the `$`) instead of the
       * `expressionSource` string flattening it away. The prelude stays a flat
       * value node — jess `@import` is CSS-only — but an Interpolation, not `Any`,
       * so cssImportTarget leaves it on the plain resolve-and-emit path.
       * ponytail: tail-bearing dynamic urls fall through to the string path
       * (untested, no typed segment model); wire a spaced prelude if one surfaces. */
      if (isUrl(target) && isInterpolation(target.value) && tail === null) {
        return atRuleStatement(
          requireToken(children[0]).value,
          interpolation([{ lit: 'url(' }, ...target.value.parts, { lit: ')' }])
        );
      }
      const targetText = target.type === 'Quoted'
        ? target.src
        : `url(${expressionSource(target.value)})`;
      return atRuleStatement(
        requireToken(children[0]).value,
        any(tail === null ? targetText : `${targetText} ${tail}`)
      );
    }
  );

  /*
   * css-cascade-5 §3 admits a layer STATEMENT in the document prologue, before
   * `@import`. This is the CSS base's own prologue rule and keeps its name; the
   * delta is the prelude only, because Jess at-rule preludes are typed values
   * rather than CSS's raw `StatementPrelude` text and `@layer a, b.c;` must not
   * reduce to an opaque `Any` here while the identical body-position statement
   * reduces to a `List` of `Keyword`s.
   */
  const LayerStatement = node<AtRuleStatement>(
    'LayerStatement',
    sequence(
      g.LayerAtKeyword,
      g.AtRulePrelude,
      literal(';')
    ),
    children => atRuleStatement(
      requireToken(children[0]).value,
      children.find(isValueNode) ?? null
    )
  );

  /*
   * Shared block-body statement set for the at-rule-bearing blocks (`@supports`,
   * generic at-rules): one choice of statement rules plus a bare `;` arm. Keep this
   * as one local const so the macro fuses a single shared choice instead of
   * re-emitting it per block.
   *
   * The `@`-headed cluster is placed AFTER Ruleset: a ruleset requires a
   * selector (never `@`) and every at-rule requires `@`, so the two are disjoint
   * and this ordering is behaviour-neutral. Because rules dominate block bodies,
   * trying Ruleset first means a non-`@` statement never enters (and rolls back) the
   * at-rule recognizers — only genuine `@` statements reach the cluster.
    */
  const atBlockStatement = choice(
    g.MixinCall,
    g.ValueBlockDeclaration,
    g.VariableDeclaration,
    g.Declaration,
    g.MixinDefinition,
    g.ReferenceCall,
    g.Apply,
    g.Extend,
    g.For,
    g.If,
    g.While,
    g.NestedRuleset,
    g.SupportsAtRuleBlock,
    g.Keyframes,
    g.ExposeStatement,
    g.UnknownAtRuleBlock,
    g.ScopeBlock,
    g.AtRuleBlock,
    g.AtRuleStatement,
    literal(';')
  );

  /*
   * Shared nested-scope statement set for `$mixin`/`$for`/`$if` bodies: one
   * choice of statement rules plus a bare `;` arm, with no `$extend` arm.
    */
  const nestedBodyStatement = choice(
    literal(';'),
    g.MixinCall,
    g.ValueBlockDeclaration,
    g.VariableDeclaration,
    g.Declaration,
    g.MixinDefinition,
    g.For,
    g.If,
    g.While,
    g.ReferenceCall,
    g.Apply,
    g.NestedRuleset,
    g.SupportsAtRuleBlock,
    g.Keyframes,
    g.ExposeStatement,
    g.UnknownAtRuleBlock,
    g.ScopeBlock,
    g.AtRuleBlock,
    g.AtRuleStatement
  );
  const SupportsAtRuleBlock = node<AtRuleBlock>(
    'SupportsAtRuleBlock',
    sequence(
      g.SupportsAtKeyword,
      g.SupportsPrelude,
      literal('{'),
      many(atBlockStatement),
      literal('}')
    ),
    (children, _fields, span) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      requireValueNode(children[1]),
      collectBlockStatements(
        children,
        3
      )
    ), children), span)
  );

  /*
   * `@property` headers name a CSS custom property, not an ordinary at-rule
   * prelude. Retaining the contiguous `--` prefix as grammar structure blocks
   * a dynamic or malformed header from falling through the generic at-rule arm.
   */
  const PropertyName = node<Keyword>(
    'PropertyName',
    noTrivia(sequence(
      literal('--'),
      g.Identifier
    )),
    children => keyword(`${requireToken(children[0]).value}${requireToken(children[1]).value}`)
  );

  /*
   * Registered-property descriptors are authored CSS component values, but they
   * are not Jess value positions: they take the shared plain component value
   * above, never Value (which admits variable references,
   * interpolation, arithmetic, and collections) and never Any/raw source.
   */
  const PropertyDescriptor = node<Declaration>(
    'PropertyDescriptor',
    sequence(

      /* Statement span, terminator excluded — see `Declaration`. */
      field('statement', sequence(
        g.Identifier,
        literal(':'),
        g.HeaderValue
      )),

      /*
       * `;` SEPARATES descriptors; it never TERMINATES the last one. The final
       * descriptor before `}` may omit it, exactly as css/less/scss spell every
       * declaration-list body — the shared `declarationListDeclaration` separator
       * `choice(literal(';'), peek(literal('}')))`. See DESIGN-DECISIONS P11.
       */
      choice(
        literal(';'),
        peek(literal('}'))
      )
    ),
    (children, fields) => {
      const value = children[2];
      const node = decl(
        requireToken(children[0]).value,
        Array.isArray(value) ? value : valueSlot(requireValueNode(value))
      );
      const statement = fields?.statement;
      return statement === undefined || Array.isArray(statement)
        ? node
        : withSourceSpan(node, statement.span);
    }
  );
  const PropertyAtRule = node<AtRuleBlock>(
    'PropertyAtRule',
    sequence(
      propertyAtRuleName,
      g.PropertyName,
      literal('{'),
      many(g.PropertyDescriptor),
      literal('}')
    ),
    (children, _fields, span) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      requireKeyword(children[1]),
      requireStatements(children.slice(
        3,
        -1
      ))
    ), children), span)
  );

  /*
   * Keyframes already fit the canonical AtRuleBlock + Ruleset model.  Keep the
   * header and selector boundary static until Jess has typed interpolation for
   * those positions; never turn either into a source-text prelude.
   */
  const KeyframeBlock = node<Ruleset>(
    'KeyframeBlock',
    sequence(
      g.keyframeSelector,
      many(sequence(
        literal(','),
        g.keyframeSelector
      )),
      literal('{'),
      many(choice(
        g.Declaration,
        literal(';')
      )),
      literal('}')
    ),
    (children) => {
      const selectors = children.filter((child): child is SimpleSelector => typeof child === 'object' && child !== null && 'type' in child && child.type === 'SimpleSelector')
        .map(selector => selector);
      const bodyOpen = children.findIndex(child => isToken(child) && child.value === '{');
      if (bodyOpen < 0) {
        throw new TypeError('Jess keyframe block lost its body boundary.');
      }
      return withBlockBody(rule(
        selist(...selectors),
        requireStatements(children.slice(
          bodyOpen + 1,
          -1
        ).filter(isJessDeclaration))
      ), children);
    }
  );
  const Keyframes = node<AtRuleBlock>(
    'Keyframes',
    sequence(
      g.KeyframesAtKeyword,
      choice(
        g.Keyword,
        g.CustomPropertyValue,
        g.LiteralQuoted
      ),
      literal('{'),
      many(g.KeyframeBlock),
      literal('}')
    ),
    (children, _fields, span) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      requireValueNode(children[1]),
      requireStatements(children.slice(
        3,
        -1
      ))
    ), children), span)
  );

  /*
   * The `$name` + assignment-operator head shared by the ordinary and the
   * block-valued variable declaration. Both reduce with `reduceVarDeclaration`,
   * which reads the operator by position, so the head must stay one shape.
   *
   * The separable operators are ordered LONGEST-FIRST (`::=` before `:=` before
   * `:`) so each tokenizes whole: `::=` optional-shadow (reassign nearest existing,
   * else declare a block-local shadow), `:=` reassign (error if unbound), `:`
   * declare (always local). `?:` (if-absent) is its own leading arm. Every operator
   * exists for both `$name` (live) and `$^name` (scoped).
   */
  /*
   * A small set of `$`-names is RESERVED: they are the control-flow keywords and
   * the `@content` protocol name, so a user may not DECLARE them as variables
   * (`$content:`, `$for:`, … are parse errors). This is what lets `content` etc.
   * be true keywords rather than user variables — the fact R16's block-less
   * `@content` behavior relies on. `return` is deliberately NOT reserved: Jess's
   * return mechanism is `result:` (a bare declaration, no sigil), so `$return`
   * stays a legal user variable (the standard Sass return-accumulator). Names are
   * case-SENSITIVE (Jess `$` variables are), so only these exact lowercase
   * spellings collide; `$Content`/`$contents` remain ordinary names. The boundary
   * matches `containerNameReserved` above so `keywords` rejects only a whole-name
   * match, never a prefix.
   */
  const reservedVarName = keywords(
    ['content', 'for', 'if', 'else', 'each', 'while'],
    { boundary: IDENT_BOUNDARY }
  );

  /*
   * The reserved guard sits at the NAME position (after the `$` sigil and the
   * optional `^` scope marker) so it fires for both `$name` and `$^name` heads
   * and for every assignment operator — the guard is `not(...)`, a zero-width
   * lookahead, so it emits no child and `reduceVarDeclaration`'s positions are
   * unchanged. A reserved word elsewhere (a `$content()` call, a `@content`
   * invocation, a loop/guard head) never reaches this head, so it is unaffected.
   */
  const reservedVarHead = noTrivia(sequence(
    literal('$'),
    optional(literal('^')),
    reservedVarName
  ));

  const assignHead = sequence(
    not(reservedVarHead),
    choice(
      noTrivia(sequence(
        literal('$'),
        literal('^'),
        dollarName,
        literal('?:')
      )),
      noTrivia(sequence(
        literal('$'),
        dollarName,
        literal('?:')
      )),
      sequence(
        noTrivia(sequence(
          literal('$'),
          literal('^'),
          dollarName
        )),
        choice(
          literal('::='),
          literal(':='),
          literal(':')
        )
      ),
      sequence(
        noTrivia(sequence(
          literal('$'),
          dollarName
        )),
        choice(
          literal('::='),
          literal(':='),
          literal(':')
        )
      )
    )
  );

  /*
   * A variable assignment IS a declaration, so `;` separates it from the next
   * declaration rather than terminating it (css-syntax-3 §5.4.7) — exactly the
   * rule `Declaration` already follows. The last declaration in a list
   * needs no `;`, so the terminator is optional here too; there is no separate
   * "variable assignment" termination category.
   */
  const VariableDeclaration = node<VariableDeclaration>(
    'VariableDeclaration',
    sequence(
      assignHead,
      statementValue,
      optional(literal(';'))
    ),
    reduceVarDeclaration
  );

  /*
   * A block-valued assignment AUTO-TERMINATES at its closing brace: the block is
   * its own unambiguous end, so `$foo: #{ … }`, `$foo: @{ … }`, and
   * `$foo: @() > { … }` need no `;` and whatever follows the brace begins a new
   * statement. Less has the same rule for a detached ruleset bound to a variable.
   * The block must be the WHOLE value — a value can never precede it (there is no
   * `ValueBlock` arm in the space-group continuation), because that is
   * exactly the case where the value's end would be ambiguous. Compose instead:
   * bind the block first (`$foo: #{}`), then use it (`$bar: $foo bar;`).
   */
  const ValueBlockDeclaration = node<VariableDeclaration>(
    'ValueBlockDeclaration',
    sequence(
      assignHead,
      g.ValueBlock,
      optional(literal(';'))
    ),
    reduceVarDeclaration
  );

  /*
   * Priority is a Declaration field in the canonical AST, so this is ordinary
   * host-mode grammar construction rather than a Jess-specific compatibility path.
   * Comments around the marker/name are ambient trivia, not value children.
   */

  /*
   * A property interpolation is an existing Declaration.name Interpolation, never a
   * raw name string. Static identifier segments come from shared CSS syntax;
   * Jess owns only its `${...}` segment grammar and AST reduction.
   * Cheap superset lookahead so an ordinary `color: …` declaration does not
   * enter the interpolated-property arm, consume the whole property name via
   * the optional literal start, fail the required interpolation, and backtrack a
   * property re-parse through Identifier. Skip this arm unless a
   * `${` actually precedes the next `:`/`;`/brace. A property name never
   * contains `:`, `;`, `{`, or `}`, so the predicate is a strict superset: a
   * real interpolated property is never skipped.
   */
  const interpolatedPropertyAhead = peek(regex(/[^{};:]*\$\{/));
  const InterpolatedProperty = node<Interpolation>(
    'InterpolatedProperty',
    noTrivia(sequence(
      interpolatedPropertyAhead,
      optional(g.InterpolatedPropertyStart),
      g.DollarBrace,
      many(choice(
        g.InterpolatedPropertyTail,
        g.DollarBrace
      ))
    )),
    (children) => {
      const parts: Interpolation['parts'] = [];
      for (const child of children) {
        if (isInterpolation(child)) {
          parts.push(...child.parts);
        } else {
          /*
           * The superset lookahead emits a throwaway match token (`…${`). Real
           * property-name chunks never contain `$`, so this content check drops
           * only that throwaway, independent of its position.
           */
          const text = requireToken(child).value;
          if (text.includes('$')) {
            continue;
          }
          parts.push({ lit: text });
        }
      }
      return interpolation(parts);
    }
  );

  /*
   * A custom property is plain CSS in every dialect, so Jess composes the same
   * recognition the CSS base does rather than routing `--x` through the ordinary
   * property terminal (a CSS ident, which cannot start with `--`). The name is
   * the custom-property leaf, or that leaf's `--` prefix followed by `${...}`
   * segments.
   */
  const InterpolatedCustomPropertyName = node<string | Interpolation>(
    'InterpolatedCustomPropertyName',
    choice(
      noTrivia(sequence(
        literal('--'),
        many(customPropertyChunk),
        g.DollarBrace,
        many(choice(
          customPropertyChunk,
          g.DollarBrace
        ))
      )),
      g.CustomPropertyName
    ),
    (children) => {
      if (!children.some(isInterpolation)) {
        return requireToken(children[0]).value;
      }
      const parts: Interpolation['parts'] = [];
      appendCustomValueParts(
        children,
        parts,
        { interpolated: false }
      );
      return interpolation(parts);
    }
  );

  /*
   * The value is a CSS `<declaration-value>`: an almost-arbitrary token stream
   * whose only structure is balanced groups, strings, comments — and, in Jess,
   * `$[…]`. A custom-property value is never evaluated, so every other byte
   * stays literal text: a bare `$name` is authored CSS here, not a variable
   * reference. Delimiters recurse as grammar children rather than being captured
   * as one opaque span, so an inner `;` or `}` cannot end the declaration.
   */
  const CustomGroup = node<readonly unknown[]>(
    'CustomGroup',
    parser({ trivia: customValueCommentTrivia },
      choice(
        sequence(literal('('), many(g.CustomInnerPart), literal(')')),
        sequence(literal('['), many(g.CustomInnerPart), literal(']')),
        sequence(literal('{'), many(g.CustomInnerPart), literal('}'))
      )
    ),
    children => children.slice()
  );

  /*
   * What a custom property's value holds between brackets. The last arm is a
   * `#` or `$` the content run leaves because a bracket follows it: this
   * dialect's interpolation is `${…}` around an identifier, so any other
   * (`#{a}`, `$(x)`, `${1}`) is a delim before a bracketed group.
   */
  const CustomInnerPart: Combinator<unknown> = choice(
    g.DollarBrace,
    g.CustomInnerContent,
    g.CustomSingleQuoted,
    g.CustomDoubleQuoted,
    g.CustomGroup,
    regex(/[#$]/)
  );
  const CustomPart: Combinator<unknown> = choice(
    g.DollarBrace,
    g.CustomOuterContent,
    g.CustomSingleQuoted,
    g.CustomDoubleQuoted,
    g.CustomGroup
  );

  /*
   * The value runs under comment-only trivia, so a comment written before its
   * first part is inside its span. One written after its last part
   * (`--x: red /* c *\/;`) is the comment run its span ends at; the writer
   * keeps both in place (ledger F12).
   */
  const CustomValue = node<ValueNode>(
    'CustomValue',
    parser({ trivia: customValueCommentTrivia }, many(g.CustomPart)),
    (children, _fields, span) => withSourceSpan(customValueFromChildren(children), span)
  );
  const CustomDeclaration = node<Declaration>(
    'CustomDeclaration',

    /*
     * A trailing `!important` is declaration priority, not value text: css-syntax-3
     * §5.5.6 strips it before the custom-property original-text step. The shared
     * value leaf already stops before the marker (and before the whitespace
     * preceding it), so this tail simply claims it, exactly like the ordinary
     * declaration tail below.
     */
    sequence(
      g.InterpolatedCustomPropertyName,

      /*
       * Only whitespace is trivia between the colon and the value, so a block
       * comment written before the value's first part starts the value and
       * stays in place (ledger F12), and a `//` there is value text, as in css,
       * Less and SCSS.
       */
      parser({ trivia: customValueGapTrivia }, sequence(literal(':'), g.CustomValue)),
      optional(g.Important),
      optional(literal(';'))
    ),
    (children) => {
      const name = children[0];
      if (typeof name !== 'string' && !isInterpolation(name)) {
        throw new TypeError('Jess grammar produced a custom declaration without a name.');
      }

      /*
       * An interpolated custom-property name is itself a ValueNode, so read the
       * value from its fixed position after the colon rather than by shape.
       */
      const value = children[2];
      if (!isValueNode(value)) {
        throw new TypeError('Jess grammar produced an incomplete custom declaration.');
      }
      return decl(
        name,
        valueSlot(value),
        null,
        children.includes(true)
      );
    }
  );
  const Declaration = node<Declaration>(
    'Declaration',
    choice(
      g.CustomDeclaration,
      sequence(

        /*
         * The statement `;` is OUTSIDE this field on purpose. The field span is
         * the declaration's source span, and it has to end at the end of the
         * VALUE: the renderer treats a comment run beginning exactly at that
         * offset as the declaration's INLINE trailing comment, and a span that
         * reached past the semicolon would both mis-claim that run and swallow
         * any comment authored between the value and the `;`. Less gets the
         * same end for free — its declaration production never contained the
         * terminator.
         */
        field('statement', sequence(
          choice(
            InterpolatedProperty,
            g.Identifier
          ),
          literal(':'),
          statementValue,

          /*
           * The CSS base's declaration-vs-nested-rule decision, unchanged:
           * `css-parser/src/grammar.ts` puts `not(literal('{'))` in exactly this
           * position so an ident-colon construct followed by a block falls
           * through to `Ruleset` instead of matching as a declaration.
           */
          not(literal('{')),
          optional(g.Important)
        )),

        /*
         * A declaration may not strand a selector comma — see the same guard in
         * `scss-parser/src/grammar.ts`. Without it `div:hover, .b { … }` matches
         * as `div: hover` and strands `, .b { … }`.
         */
        choice(
          literal(';'),
          not(literal(','))
        )
      )
    ),
    (children, fields) => {
      /*
       * The custom-property arm is a single completed Declaration child; pass it
       * through so every body that admits a declaration admits a custom property
       * without respelling the arm at each site.
       */
      const custom = children[0];
      if (children.length === 1 && isJessDeclaration(custom)) {
        return custom;
      }
      const node = decl(
        isToken(children[0]) ? requireToken(children[0]).value : requireInterpolation(children[0]),
        requireValueSlot(children[2]),
        null,
        children.includes(true)
      );
      const statement = fields?.statement;
      return statement === undefined || Array.isArray(statement)
        ? node
        : withSourceSpan(node, statement.span);
    }
  );

  /*
   * `@scope (<scope-start>) [to (<scope-end>)]` — css-cascade-6 §3. Its prelude is
   * a pair of SELECTOR lists in parens, not a media-style feature query, so the
   * generic static header (whose parenthesized form is `(<ident>)`/`(<ident>:
   * <value>)`) cannot recognize it and the whole stylesheet was lost. css and
   * scss both carry this prelude as one verbatim `Any` and keep the ordinary
   * declaration-list body; Jess reduces to the byte-identical shape by reusing
   * the shared static prelude capture — which stops at a top-level `$`, so a
   * dynamic `@scope ($sel)` still rejects instead of being hidden in raw bytes.
   * Ordered ahead of `AtRuleBlock`, whose generic name also admits
   * `@scope`; the statement form (`@scope;`) has no `{` and still falls through.
   */
  const ScopeBlock = node<AtRuleBlock>(
    'ScopeBlock',
    sequence(
      scopeAtRuleName,
      noTrivia(sequence(
        g.PreprocessorUnknownAtRulePreludeCapture,
        literal('{')
      )),
      many(atBlockStatement),
      literal('}')
    ),
    (children, _fields, span) => {
      /* The optional prelude capture emits no child when empty, so anchor on the
       * `{` literal; `collectBlockStatements` skips tokens, so its start index is
       * unchanged whether or not a prelude child is present. */
      const preludeText = requireToken(children[1]).value === '{' ? '' : requireToken(children[1]).value.trim();
      const prelude = preludeText === '' ? null : preludeText;
      return withSourceSpan(withBlockBody(atRuleBlock(
        requireToken(children[0]).value,
        prelude === null ? null : any(prelude),
        collectBlockStatements(
          children,
          2
        )
      ), children), span);
    }
  );

  /*
   * `@keyframes`/`@-x-keyframes`/`@property` have block-only typed productions
   * above, and the generic block must not steal their input. That exclusion is
   * a DECLINING `not()` on this sequence rather than a rejecting case inside
   * `AtRuleHeader`'s dispatch, because a dispatch branch failure is COMMITTED
   * (parseman `dispatch.ts`: a failed selected branch returns
   * `committed: true`) and therefore aborts the enclosing statement list. That
   * commit is what stopped `@keyframes a;` and `@property --x;` from ever
   * reaching `AtRuleStatement`, which is the last arm of every statement list —
   * CSS accepts both through the statement arm its own dispatch pairs with each
   * typed block. Declining here leaves the name to that arm and still keeps a
   * malformed typed block out of the generic route.
   */
  const AtRuleBlock = node<AtRuleBlock>(
    'AtRuleBlock',
    sequence(
      not(token(noTrivia(choice(
        g.KeyframesAtKeyword,
        propertyAtRuleName
      )))),
      g.AtRuleHeader,
      literal('{'),
      many(atBlockStatement),
      literal('}')
    ),
    (children, _fields, span) => withSourceSpan(withBlockBody(atRuleBlock(
      requireJessAtRuleHeader(children[0]).name,
      requireJessAtRuleHeader(children[0]).prelude,
      collectBlockStatements(
        children,
        2
      )
    ), children), span)
  );
  const AtRuleStatement = node<AtRuleStatement>(
    'AtRuleStatement',
    sequence(
      g.AtRuleStatementHeader,
      literal(';')
    ),
    (children) => {
      const header = requireJessAtRuleHeader(children[0]);
      return atRuleStatement(
        header.name,
        header.prelude
      );
    }
  );

  /*
   * An unknown CSS block is terminal authored syntax. The shared recognition
   * artifact owns every balanced/string/comment boundary; this reduction only
   * records raw facts (reusing the canonical prelude/body captures directly, not
   * a renamed `UnknownAtPrelude`/`UnknownBody` copy) and keeps `$` out of an
   * unquoted dynamic header.
   *
   * The optional prelude capture emits NO child when the prelude is empty, so the
   * reducer anchors on the structural `{` literal: the prelude is the one child
   * before it, the body the one child between it and the closing `}`.
   */
  const UnknownAtRuleBlock = node<UnknownAtRuleBlock>(
    'UnknownAtRuleBlock',
    sequence(
      not(compilerAtRuleName),
      g.GenericAtRuleName,
      noTrivia(sequence(
        g.PreprocessorUnknownAtRulePreludeCapture,
        literal('{'),
        g.PreprocessorUnknownAtRuleBodyCapture,
        literal('}')
      ))
    ),
    (children) => {
      const openIdx = requireToken(children[1]).value === '{' ? 1 : 2;
      const preludeText = openIdx === 2 ? requireToken(children[1]).value.trim() : '';
      const prelude = preludeText === '' ? null : preludeText;
      const rawBody = children.length - openIdx === 3 ? requireToken(children[openIdx + 1]).value : '';
      return unknownAtRuleBlock(
        requireToken(children[0]).value,
        prelude,
        rawBody
      );
    }
  );

  /*
   * Jess shares the core MixinDefinition/MixinCall model with the other dialects, but
   * owns its `$ >` invocation spelling and Less/Sass-style names here. Guards
   * and selector interpolation remain separate typed families; named arguments
   * already have the canonical CallArg fact and reduce directly to it.
   */
  const mixinNameToken = regex(/[.#]?-?[_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*/);
  const MixinParam = node<Param>(
    'MixinParam',
    sequence(
      literal('$'),
      dollarName,
      optional(sequence(
        literal(':'),
        g.ValueSpaceGroup
      ))
    ),
    (children) => {
      const defaultValue = children.find(isValueNode);
      return defaultValue === undefined
        ? { name: requireToken(children[1]).value }
        : { name: requireToken(children[1]).value, default: defaultValue };
    }
  );
  const MixinParams = node<Param[]>(
    'MixinParams',
    sequence(
      literal('('),
      optional(oneOrMoreSep(
        g.MixinParam,
        literal(',')
      )),
      literal(')')
    ),
    children => children.filter(isParam)
  );
  const MixinCallArgument = node<JessMixinCallArgument>(
    'MixinCallArgument',
    choice(
      sequence(
        literal('$'),
        dollarName,
        literal(':'),
        g.ValueSpaceGroup
      ),
      g.ValueSpaceGroup
    ),
    (children) => {
      const value = children.find(isJessValueSlotValue);
      if (value === undefined) {
        throw new TypeError('Jess grammar produced a mixin argument without a value.');
      }
      const named = children.some(child => isToken(child) && child.value === ':');
      const name = named
        ? children.find((child): child is Token => isToken(child) && child.value !== '$' && child.value !== ':')
        : undefined;
      return callArg(value, name?.value, false, name === undefined ? undefined : '$');
    }
  );

  /*
   * The `:`-introduced block trailing a call is its CONTENT block — the owner's
   * `.jess` spelling of what Sass writes `@include m { … }`. It is the same
   * `AnonymousMixin` the SCSS `MixinContentBlock` builds and the lambda family
   * reduces (`reduceLambda`): the optional `(params)` is the `using (…)`
   * equivalent and reuses `MixinParams`; the body reuses `nestedBodyStatement`.
   * The `@` a value-position lambda carries is elided here — after a complete
   * call, a leading `:` can only be the content signifier (a value-position
   * mixin call, the only other `:` case, is not a Jess surface), so no marker is
   * needed to disambiguate. `params` stays OMITTED for the bare block so that
   * shape matches the SCSS content block byte-for-byte.
   */
  const MixinContentBlock = node<AnonymousMixin>(
    'MixinContentBlock',
    sequence(
      literal(':'),
      optional(g.MixinParams),
      literal('{'),
      many(nestedBodyStatement),
      literal('}')
    ),
    reduceLambda
  );
  const MixinCall = node<MixinCall>(
    'MixinCall',
    sequence(
      literal('$'),
      literal('>'),
      mixinNameToken,
      many(sequence(
        literal('>'),
        mixinNameToken
      )),
      literal('('),
      optional(oneOrMoreSep(
        g.MixinCallArgument,
        literal(',')
      )),
      literal(')'),
      optional(g.MixinContentBlock),
      optional(literal(';'))
    ),
    (children) => {
      const names = children.filter(isToken)
        .map(token => token.value)
        .filter(value => value !== '$' && value !== '>' && value !== '(' && value !== ')' && value !== ',' && value !== ';');
      const args = children.filter(isJessMixinCallArgument);
      const content = children.find(isAnonymousMixin) ?? null;
      const name = names.at(-1);
      if (name === undefined) {
        throw new TypeError('Jess grammar produced a mixin call without a name.');
      }
      const call = mixinCall(
        name,
        args,
        content
      );
      return names.length === 1
        ? call
        : withMixinPath(call, names.slice(0, -1).map(selector => mixinPathSegment('>', selector)));
    }
  );

  /*
   * A variable-held callable has an explicit target and empty argument array.
   * Argument-bearing syntax remains intentionally closed in the Jess grammar.
   */
  const ReferenceCall = node<Reference>(
    'ReferenceCall',
    sequence(
      literal('$'),
      dollarName,
      literal('('),
      literal(')'),
      optional(literal(';'))
    ),
    (children, _fields, span, rawChildren) => {
      const name = requireToken(children[1]).value;
      const nameToken = rawChildren[1];
      if (!isSpannedToken(nameToken)) {
        throw new TypeError('Jess reference call lost its name span.');
      }
      return withSourceSpan(reference(
        liveVariable(name, { start: span.start, end: nameToken.span.end }),
        [referenceCall([])],
        `$${name}()`
      ), span);
    }
  );
  const MixinDefinition = node<MixinDefinition>(
    'MixinDefinition',
    sequence(
      mixinNameToken,
      g.MixinParams,
      optional(sequence(
        syntaxWord('when'),
        literal('('),
        g.MixinGuard,
        literal(')')
      )),
      literal('{'),
      many(nestedBodyStatement),
      literal('}')
    ),
    (children) => {
      const bodyOpen = children.findIndex(child =>
        isToken(child) && child.value === '{');
      if (bodyOpen < 0) {
        throw new TypeError('Jess grammar produced a mixin definition without a body.');
      }
      return withBlockBody(mixinDef(
        requireToken(children[0]).value,
        children.find(isParamArray) ?? [],
        collectBodyStatements(
          children,
          bodyOpen + 1
        ),
        children.find((child): child is GuardNode => typeof child === 'object' && child !== null && 'g' in child)
      ), children);
    }
  );

  /*
   * The lambda parameter list is the SAME production a named mixin declares, but
   * a lambda literal is reachable from a `noTrivia` value term while a mixin
   * definition is not. Re-establish the ordinary trivia scope at the reference so
   * the one shared rule keeps one recognition mode in both positions.
   */
  const lambdaParamsParser = parser(
    { trivia: whitespace },
    g.MixinParams
  );

  /*
   * A value-position lambda literal. `@(params)` is the same parameter list a
   * named mixin declares, and `>` is the same "yield one value" marker the mixin
   * CALL spelling (`$ > name()`) uses: `@(params) > { … }` is a FUNCTION whose
   * block body yields its `result:` entry, `@(params) { … }` / `@{ … }` is a
   * plain anonymous mixin whose body is spliced. There is no `$function` node —
   * this is the same `AnonymousMixin` (with the same `params` shape a `MixinDefinition`
   * uses) that an SCSS user `@function` already lowers to, so one core binder and
   * one `result:` convention serve both dialects.
   *
   * Left-factored on the leading `@` and then on `(`, so a `@`-headed value costs
   * one parameter-list parse rather than one per shape. The block-bodied family
   * is a SEPARATE rule from the expression-bodied one because only a block
   * auto-terminates its assignment: `$f: @() > { }` needs no `;`, while
   * `$f: @() > expr;` does.
   */
  const BlockLambda = node<AnonymousMixin>(
    'BlockLambda',
    sequence(
      literal('@'),
      choice(
        sequence(
          lambdaParamsParser,
          optional(literal('>')),
          literal('{'),
          many(nestedBodyStatement),
          literal('}')
        ),
        sequence(
          literal('{'),
          many(nestedBodyStatement),
          literal('}')
        )
      )
    ),
    reduceLambda
  );

  /*
   * `@(params) > <expr>` — the single-expression body, sugar for a block whose
   * only statement is `result: <expr>`. Normalizing it here keeps a function
   * uniformly "an anonymous mixin that assigns `result`", so evaluation never
   * has to know which spelling produced it.
   */
  const ExpressionLambda = node<AnonymousMixin>(
    'ExpressionLambda',
    parser(
      { trivia: whitespace },
      sequence(
        literal('@'),
        g.MixinParams,
        literal('>'),
        not(literal('{')),
        g.Value
      )
    ),
    (children) => {
      const params = children.find(isParamArray) ?? [];
      const value = children.at(-1);
      return anonymousMixin(
        [decl(
          'result',
          requireValueSlot(value)
        )],
        params.length > 0 ? params : undefined
      );
    }
  );

  /*
   * The value-position `{ … }` block family. A block is the ONLY value that can
   * terminate an assignment without a `;`, so it has its own rule: everything
   * that reaches this rule is brace-delimited and self-terminating.
   */
  const ValueBlock = node<ValueNode>(
    'ValueBlock',
    choice(
      g.BlockLambda,
      g.Collection
    ),
    children => requireValueNode(children[0])
  );
  const ForName = node<string>(
    'ForName',
    sequence(
      literal('$'),
      dollarName
    ),
    children => requireToken(children[1]).value
  );
  const ForBinding = node<ForBinding>(
    'ForBinding',
    choice(
      sequence(
        literal('['),
        g.ForName,
        literal(','),
        g.ForName,
        literal(']')
      ),
      sequence(
        g.ForName,
        optional(sequence(
          literal(','),
          g.ForName,
          optional(sequence(
            literal(','),
            g.ForName
          ))
        ))
      )
    ),
    (children) => {
      if (typeof children[0] !== 'string') {
        requireExactToken(
          children[0],
          '['
        );
        return { kind: 'bracket', names: [requireString(children[1]), requireString(children[3])] };
      }
      const names = children.filter((child): child is string => typeof child === 'string');
      if (names.length === 1) {
        return { kind: 'single', name: names[0]! };
      }
      if (names.length === 2 || names.length === 3) {
        return { kind: 'comma', names: [names[0]!, names[1]!, names[2]] };
      }
      throw new TypeError('Jess grammar produced an invalid $for binding.');
    }
  );

  /*
   * The public Jess grammar permits a range bound to be either a reference or
   * a numeric/dimension literal. Both already have direct typed reductions;
   * retain that exact public set rather than widening ranges to every value.
   */
  const ForRangeBound = node<ValueNode>(
    'ForRangeBound',
    choice(
      g.VariableReference,
      g.Dimension
    ),
    children => requireValueNode(children[0])
  );
  const ForRange = node<Range>(
    'ForRange',
    sequence(
      optional(literal('>')),
      g.ForRangeBound,
      syntaxWord('to'),
      optional(literal('<')),
      g.ForRangeBound,
      optional(sequence(
        syntaxWord('step'),
        g.ForRangeBound
      ))
    ),
    (children) => {
      const bounds = children.filter(isValueNode);
      if (bounds.length < 2 || bounds.length > 3) {
        throw new TypeError('Jess grammar produced an invalid $for range.');
      }
      const tokens = children.filter(isToken);
      return range(
        bounds[0]!,
        bounds[1]!,
        bounds[2] ?? null,
        !tokens.some(token => token.value === '>'),
        !tokens.some(token => token.value === '<')
      );
    }
  );

  /*
   * `$for (\u2026 of \u2026)` iterates ONE typed source: a range, a reference, a call, a
   * collection, or an authored comma list. It deliberately does NOT admit a
   * space-adjacency run, which has no iteration semantics and cannot reduce to
   * a single iterable value \u2014 `$for ($i of 1 through 3)` (the Sass `@for`
   * spelling; Jess ranges are `1 to 3` / `1 to <3`) must fail as a positioned
   * parse error at `through`, not as an internal reduction throw.
   */
  const ForSource = node<ValueNode>(
    'ForSource',
    sequence(
      g.ValueAtom,
      many(sequence(
        literal(','),
        optional(rawWhitespace),
        g.ValueAtom
      ))
    ),
    (children) => {
      const values = children.filter(isValueNode);
      return values.length === 1
        ? values[0]!
        : list(
            values,
            ','
          );
    }
  );
  const For = node<For>(
    'For',
    sequence(
      syntaxWord('$for'),
      literal('('),
      g.ForBinding,
      syntaxWord('of'),
      choice(
        g.ForRange,
        g.ForSource
      ),
      literal(')'),
      literal('{'),
      many(nestedBodyStatement),
      literal('}')
    ),
    children => forNode(
      requireValueNode(children[4]),
      collectBodyStatements(
        children,
        7
      ),
      requireForBinding(children[2])
    )
  );

  /*
   * `$if` conditions deliberately do *not* reuse the broader mixin-guard
   * grammar. Jess control conditions are the strict historical language: bare
   * truth values, comparisons, grouped conditions, and `not` / pure `and` /
   * pure `or` trees. In particular, `default()` and `$type.*()` are mixin
   * dispatch syntax, not `$if` syntax. A comparison in an `and`/`or` chain
   * must be parenthesized and mixed chains must group explicitly.
   *
   * The divergence is in the LADDER, not every rung: a bare truth value is
   * `GuardValue` in both, so `$if` shares that rung rather than mirroring it.
   */
  const IfGuardCompare = node<GuardNode>(
    'IfGuardCompare',
    noTrivia(sequence(
      g.ExpressionSum,
      ifGuardCompareOperator,
      g.ExpressionSum
    )),
    reduceIfCompare
  );
  const IfGuardPrimary = node<GuardNode>(
    'IfGuardPrimary',
    choice(
      sequence(
        g.LogicalNot,
        literal('('),
        g.IfGuard,
        literal(')')
      ),
      sequence(
        literal('('),
        g.IfGuard,
        literal(')')
      ),
      g.GuardValue
    ),
    (children) => {
      if (children.length === 1) {
        return requireGuardNode(children[0]);
      }
      return requireToken(children[0]).value.toLowerCase() === 'not'
        ? guardNot(inParens(requireGuardNode(children[2])), requireToken(children[0]).value, NO_SPAN, 0)
        : inParens(requireGuardNode(children[1]));
    }
  );
  const IfGuardAnd = node<GuardNode>(
    'IfGuardAnd',
    sequence(
      g.IfGuardPrimary,
      oneOrMore(sequence(
        g.LogicalAnd,
        g.IfGuardPrimary
      ))
    ),
    reduceGuardAnd
  );
  const IfGuardOr = node<GuardNode>(
    'IfGuardOr',
    sequence(
      g.IfGuardPrimary,
      oneOrMore(sequence(
        g.LogicalOr,
        g.IfGuardPrimary
      ))
    ),
    reduceGuardOr
  );
  const IfGuard = node<GuardNode>(
    'IfGuard',

    /*
     * A comparison shares its left operand with the documented bare-truth
     * form (`$if (true)`). Make the longer arm transactional so a missing
     * comparison operator returns recognition to the primary truth reduction.
     */
    choice(
      attempt(g.IfGuardCompare),
      g.IfGuardAnd,
      g.IfGuardOr,
      g.IfGuardPrimary
    ),
    children => requireGuardNode(children[0])
  );
  const IfCondition = node<GuardNode>(
    'IfCondition',
    sequence(
      literal('('),
      g.IfGuard,
      literal(')')
    ),
    children => requireGuardNode(children[1])
  );
  const IfBody = node<Statement[]>(
    'IfBody',
    sequence(
      literal('{'),

      /*
       * Selected branches publish declarations and definitions into their
       * containing frame in source order. Existing statement evaluators already
       * execute calls and loops here; imports and placement-sensitive extends
       * remain held until their respective models are available.
       */
      many(nestedBodyStatement),
      literal('}')
    ),
    children => collectBodyStatements(
      children,
      1
    )
  );
  const ElseIfBranch = node<IfBranch>(
    'ElseIfBranch',
    sequence(
      syntaxWord('$else'),
      syntaxWord('if'),
      g.IfCondition,
      g.IfBody
    ),
    children => ({ guard: requireGuardNode(children[2]), rules: requireStatementList(children[3]) })
  );
  const ElseBranch = node<IfBranch>(
    'ElseBranch',
    sequence(
      syntaxWord('$else'),
      g.IfBody
    ),
    children => ({ guard: null, rules: requireStatementList(children[1]) })
  );
  const If = node<If>(
    'If',
    sequence(
      syntaxWord('$if'),
      g.IfCondition,
      g.IfBody,
      many(g.ElseIfBranch),
      optional(g.ElseBranch)
    ),
    (children) => {
      const branches: IfBranch[] = [{ guard: requireGuardNode(children[1]), rules: requireStatementList(children[2]) }];
      for (const child of children.slice(3)) {
        if (Array.isArray(child)) {
          branches.push(...requireIfBranchArray(child));
        } else if (isIfBranch(child)) {
          branches.push(requireIfBranch(child));
        }
      }
      return ifNode(requireIfBranchTuple(branches));
    }
  );

  /*
   * `$while (…) { … }` — the third control statement, built from the SAME
   * `IfCondition` and `IfBody` rungs `$if` uses. It is a node of its own and not
   * a `$for` because the condition is re-read BETWEEN iterations: `$for`
   * iterates an iterable decided once, and no `$for` spelling reproduces that.
   *
   * Like `$if`, a control block is not a scope, so the body's declarations
   * publish into the containing frame — which is what lets the next condition
   * observe the counter the last iteration wrote.
   */
  const While = node<While>(
    'While',
    sequence(
      syntaxWord('$while'),
      g.IfCondition,
      g.IfBody
    ),
    children => whileNode(
      requireGuardNode(children[1]),
      requireStatementList(children[2])
    )
  );

  /** One simple selector, or a piece that joins one, in a `CompoundSelector`. */
  const compoundItem = choice(
    parser(
      { trivia: whitespace },
      g.AttributeSelector
    ),
    g.PseudoSelector,
    g.InterpolatedParentSuffix,
    g.InterpolatedSimple,
    g.Parent,
    g.NamespaceTypeSelector,
    g.BasicSelector
  );
  const CompoundSelector = parser(
    { trivia: compoundTrivia },
    node<SelectorTerm, 'CompoundSelector'>(
      'CompoundSelector',
      sequence(compoundItem, many(compoundItem)),
      reduceCompound,
      { collapse: true }
    )
  );

  /*
   * The separator between compound selectors may be an explicit combinator
   * (`>`, `+`, `~`, `||`) or just ambient trivia, which is treated as the
   * descendant combinator. Combinators are folded inline exactly as the CSS
   * base does — there is no `ComplexTail` wrapper node, so the concrete tree
   * converges to CSS's `ComplexSelector` shape.
   */
  const ComplexSelector = node<SelectorBranch>(
    'ComplexSelector',
    sequence(
      g.CompoundSelector,
      many(sequence(
        optional(selectorCombinator),
        g.CompoundSelector
      ))
    ),
    (children) => {
      const segments: Array<{ combinator?: JessComplexTail['combinator']; term: SelectorTerm }> = [];
      let combinator: JessComplexTail['combinator'] = ' ';
      for (const child of children) {
        if (isSelectorTerm(child)) {
          segments.push(segments.length === 0 ? { term: child } : { combinator, term: child });
          combinator = ' ';
          continue;
        }
        if (isToken(child)) {
          combinator = jessCombinator(child);
        }
      }
      return selectorBranchOf([segments[0]!, ...segments.slice(1)]);
    }
  );

  /*
   * The NESTED ruleset's selector list carries the ORDINARY selector item shapes
   * (`SimpleSelector`/`CompoundSelector`/`ComplexSelector`, whatever each item
   * reduces to) and, because this is a nesting context, ADDS `RelativeSelector`
   * as one more admissible item — produced only when an item opens with a
   * leading combinator. Items MIX freely (`> .a, .b`). The node NAME is the
   * canonical `SelectorList` (only the rules-map KEY differs); the TOP-LEVEL
   * `SelectorList` admits no leading combinator, so a stylesheet-root `> .a` —
   * with no parent to relate to — is still rejected. The item is the CSS
   * base's `RelativeSelector` over this grammar's `ComplexSelector`.
   */
  const NestedSelectorList = node<SelectorList>(
    'SelectorList',
    oneOrMoreSep(
      g.RelativeSelector,
      literal(',')
    ),
    (children, _fields, span) => withSourceSpan(reduceSelectorList(children), span)
  );
  const Apply = node<Apply>(
    'Apply',
    sequence(
      syntaxWord('$apply'),
      g.PseudoSelectorCompound,
      many(sequence(
        literal(','),
        g.PseudoSelectorCompound
      )),
      optional(literal(';'))
    ),
    children => apply(children.filter(isSelectorTerm))
  );
  const Extend = node<ExtendInstruction[]>(
    'Extend',
    sequence(
      syntaxWord('$extend'),
      g.PseudoSelectorComplex,
      many(sequence(
        literal(','),
        g.PseudoSelectorComplex
      )),
      optional(syntaxWord('!exact')),
      optional(literal(';'))
    ),
    children => children.filter(isSelectorBranch)
      .map(target => ({ target: selist(target), partial: !children.some(child => isToken(child) && child.value === '!exact') }))
  );

  /*
   * A ruleset body nests via `g.NestedRuleset` (relative-capable) regardless of
   * whether the CARRYING ruleset is top-level or nested — once inside a block, a
   * child rule always has a parent to relate to. Shared by both `Ruleset` and
   * `NestedRuleset` so the two differ ONLY in their selector-list rule.
   */
  const rulesetBodyItem = choice(
    literal(';'),
    g.MixinCall,
    g.ValueBlockDeclaration,
    g.VariableDeclaration,
    g.Declaration,
    g.MixinDefinition,
    g.For,
    g.If,
    g.While,
    g.ReferenceCall,
    g.Apply,
    g.Extend,
    g.NestedRuleset,
    g.SupportsAtRuleBlock,
    g.ExposeStatement,
    g.UnknownAtRuleBlock,
    g.ScopeBlock,
    g.AtRuleBlock,
    g.AtRuleStatement
  );
  const Ruleset = node<Ruleset>(
    'Ruleset',
    sequence(
      g.SelectorList,
      literal('{'),
      many(rulesetBodyItem),
      literal('}')
    ),
    (children) => {
      requireExactToken(
        children[1],
        '{'
      );
      requireExactToken(
        children.at(-1),
        '}'
      );
      const extensions = children.filter(isExtendInstructionArray).flat();
      return withBlockBody(rule(
        requireSelectorList(children[0]),
        collectBlockStatements(
          children,
          2
        ),
        extensions.length ? extensions : undefined
      ), children);
    }
  );

  /**
   * A rule in a block: a nested selector list, then its block, or the rest of a
   * prelude no selector reads (inherited from the CSS base) and the block, with
   * the error at the prelude (ledger P45). The `{` is tried first.
   */
  const NestedRuleset = node<Ruleset>(
    'NestedRuleset',
    sequence(
      g.NestedSelectorList,
      choice(literal('{'), sequence(g.RulePreludeRest, literal('{'))),
      many(rulesetBodyItem),
      literal('}')
    ),
    (children) => {
      const rest = children[1];
      const open = rest instanceof PreludeRest ? 2 : 1;
      requireExactToken(
        children[open],
        '{'
      );
      requireExactToken(
        children.at(-1),
        '}'
      );
      const selector = requireSelectorList(children[0]);
      const extensions = children.filter(isExtendInstructionArray).flat();
      return withBlockBody(rule(
        rest instanceof PreludeRest ? unreadableRulePrelude(rest, sourceStartOf(selector)) : selector,
        collectBlockStatements(
          children,
          open + 1
        ),
        extensions.length ? extensions : undefined
      ), children);
    }
  );
  const Stylesheet = node<Stylesheet>(
    'Stylesheet',
    sequence(
      optional(g.Charset),

      /*
       * Compiler directives and variable declarations may precede a CSS import:
       * a `$[...]` import target is a live read and therefore needs its binding
       * activated in source order. CSS imports still cannot appear after a rule.
       *
       * `LayerStatement` is the CSS base's own prologue rule, overridden by name
       * for its prelude only: css-cascade-5 §3 admits a layer statement before
       * `@import`, and without this arm `@layer base;` matched as an ordinary
       * body item, which ends the prologue and makes the following `@import`
       * unparseable.
       */
      many(choice(
        g.StyleImport,
        g.ModuleImport,
        g.ExposeStatement,
        g.ValueBlockDeclaration,
        g.VariableDeclaration,
        g.ImportStatement,
        g.LayerStatement
      )),
      many(choice(
        g.MixinCall,
        g.StyleImport,
        g.ModuleImport,
        g.ValueBlockDeclaration,
        g.VariableDeclaration,
        g.MixinDefinition,
        g.For,
        g.If,
        g.While,
        g.ReferenceCall,
        g.Apply,
        g.Ruleset,
        g.SupportsAtRuleBlock,
        g.PropertyAtRule,
        g.Keyframes,
        g.ExposeStatement,
        g.UnknownAtRuleBlock,
        g.ScopeBlock,
        g.AtRuleBlock,
        g.AtRuleStatement
      ))
    ),
    children => stylesheet(requireStatements(children.flatMap(child => isMixinCallArray(child) ? child : Array.isArray(child) ? [] : [child])))
  );

  return {
    Stylesheet,
    VariableDeclaration,
    ValueBlockDeclaration,
    BlockLambda,
    ExpressionLambda,
    ValueBlock,
    VariableReference,
    ExpressionScopedReference,
    DeclarationReference,
    ReferenceTail,
    ReferenceCallTail,
    DollarValue,
    DollarBrace,
    DollarBraceValue,
    ExpressionDollarBrace,
    DollarInterp,
    ExpressionDollarInterp,
    Expression,
    ExpressionInterpolation,
    ExpressionQuoted,
    ExpressionDeclarationReference,
    ExpressionCallArgument,
    ExpressionReferenceCallTail,
    ExpressionAtom,
    ExpressionProduct,
    ExpressionSum,
    ExpressionCompare,
    ExpressionNot,
    ExpressionLogicalOperand,
    ExpressionAnd,
    ExpressionOr,
    ExpressionLogical,
    GuardValue,
    GuardCompare,
    GuardCall,
    GuardPrimary,
    GuardAnd,
    GuardOr,
    MixinGuard,
    Quoted,
    LiteralQuoted,
    StyleImport,
    ExposeStatement,
    StyleImportConfig,
    ModuleSpecifier,
    ModuleImport,
    HeaderValueAtom,
    HeaderValue,
    HeaderCallArgument,
    QueryValue,
    MediaTest,
    SupportsTest,
    StyleTest,
    StyleFeatureValue,
    StyleQueryContent,
    EnclosedContent,
    QueryFeatureName,
    MediaFeatureOpener,
    QueryComparedHead,
    QueryComparisonFeature,
    QueryNonOnlyKeyword,
    QueryTerm,
    QueryFeature,
    QueryDashedIdentifier,
    AtRulePreludeClause,
    MediaGeneralValue,
    GeneralDelim,
    DottedAtRuleKeyword,
    AtRulePrelude,
    ContainerQueryInParens,
    ContainerQueryAtom,
    ContainerQueryClause,
    ContainerQueryPrelude,
    ContainerPrelude,
    MediaPrelude,
    AtRuleStatementHeader,
    AtRuleHeader,
    SupportsAtom,
    GeneralTemplate,
    GeneralTemplateGroup,
    GeneralTemplateQuoted,
    Enclosed,
    SupportsNot,
    SupportsLogical,
    SupportsFeature,
    SupportsInParens,
    SupportsCondition,
    UrlInterpolatedValue,
    PlainUrlInner: plainUrlInner,
    UnquotedUrlText: unquotedUrlText,
    Charset,
    ImportStatement,
    LayerStatement,
    SupportsAtRuleBlock,
    PropertyName,
    PropertyDescriptor,
    PropertyAtRule,
    KeyframeBlock,
    Keyframes,
    UnknownAtRuleBlock,
    ScopeBlock,
    AtRuleBlock,
    AtRuleStatement,
    Url,
    CallComponent,
    CallArgument,
    KeywordValue,
    NullLiteral,
    VarCall,
    CalcValue,
    CalcParen,
    CalcProduct,
    CalcSum,
    MathDollarValue,
    CalcSequence,
    calcFunctionArguments,
    MathFunction,
    IdentifierOrFunction,
    CollectionEntry,
    CollectionSpread,
    Collection,
    CurlyList,
    ParenValue,
    SquareValue,
    InterpolatedValue,
    ValueAtom,
    ValueSpaceGroup,
    ValueTerm,
    Value,
    InterpolatedCustomPropertyName,
    CustomPart,
    CustomInnerPart,
    CustomGroup,
    CustomValue,
    CustomDeclaration,
    Declaration,
    MixinParam,
    MixinParams,
    MixinCallArgument,
    MixinContentBlock,
    MixinCall,
    ReferenceCall,
    Apply,
    Extend,
    MixinDefinition,
    Parent,
    InterpolatedSimple,
    InterpolatedParentSuffix,
    AttributeSelector,
    PseudoSelector,
    GenericPseudoText,
    GenericPseudoComment,
    GenericPseudoEscape,
    GenericPseudoItem,
    GenericPseudoGroup,
    GenericPseudoArgument,
    CompoundSelector,
    PseudoSelectorCompound,
    PseudoSelectorComplex,
    PseudoSelectorTail,
    PseudoSelectorList,
    ForgivingSelectorRest,
    SelectorCapture,
    ComplexSelector,
    NestedSelectorList,
    Ruleset,
    NestedRuleset,
    ForName,
    ForBinding,
    ForRangeBound,
    ForRange,
    ForSource,
    For,
    IfGuardCompare,
    IfGuardPrimary,
    IfGuardAnd,
    IfGuardOr,
    IfGuard,
    IfCondition,
    IfBody,
    ElseIfBranch,
    ElseBranch,
    If,
    While,
    rw: whitespace,
    whitespace,
    typedAtRuleHeader
  };
};

export const jessGrammar = compose([cssBaseRules, unknownAtRuleRecognition, cssPseudoSyntax, rules<JessRules>(
  { trivia: whitespace, scanSkip: [blockComment, scanSkipDoubleQuoted, scanSkipSingleQuoted] },
  jessFactory
)], { hostMode: 'ast' });

/** AST artifact with Parseman line/column tracking enabled. */
export const jessPositionsGrammar = compose([cssBaseRules, unknownAtRuleRecognition, cssPseudoSyntax, rules<JessRules>(
  { trivia: whitespace, scanSkip: [blockComment, scanSkipDoubleQuoted, scanSkipSingleQuoted], trackLines: true },
  jessFactory
)], { hostMode: 'ast' });

export const jessCstGrammar = compose([cssBaseRules, unknownAtRuleRecognition, cssPseudoSyntax, rules<JessRules>(
  { trivia: whitespace, scanSkip: [blockComment, scanSkipDoubleQuoted, scanSkipSingleQuoted] },
  jessFactory
)], { hostMode: 'cst' });

/** CST artifact with Parseman line/column tracking enabled. */
export const jessCstPositionsGrammar = compose([cssBaseRules, unknownAtRuleRecognition, cssPseudoSyntax, rules<JessRules>(
  { trivia: whitespace, scanSkip: [blockComment, scanSkipDoubleQuoted, scanSkipSingleQuoted], trackLines: true },
  jessFactory
)], { hostMode: 'cst' });
