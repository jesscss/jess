/**
 * Canonical SCSS host-mode grammar.
 *
 * CSS base: ../../../css/css-parser/src/grammar.ts
 *
 * SCSS extends CSS and adds or overrides only:
 * - Language-specific features: $variables, Sass interpolation, modules,
 *   mixins, functions, control rules, placeholder selectors, @extend, and
 *   Sass import/use/forward forms.
 * - Expanded CSS shapes: expression/map/list values, nested properties,
 *   interpolated selectors/properties/at-rule preludes, and selector forms
 *   where SCSS adds authored syntax inside otherwise CSS-owned structure.
 * Unchanged CSS productions remain CSS-owned; an override changes the smallest
 * child, value slot, or reference that SCSS syntax actually changes. SCSS must
 * not inherit Less routes or keep Less-only compatibility seams.
 *
 * The same factory builds the package AST route and the public positioned CST
 * route via Parseman's `hostMode`.
 */
import { balanced, classifiedTrivia, choice, compose, dispatch, endsWith, expect, field, keywords, label, literal, makeWhen, makeWord, many, matches, noTrivia, node, not, oneOrMore, oneOrMoreSep, optional, otherwise, parser, peek, regex, startsWith, routed, rules, scanTo, sequence, token, when, withCtx } from 'parseman' with { type: 'macro' };
import type { Combinator } from 'parseman';
import { cssSyntax } from '@jesscss/parser-shared/recognition';
import { cssPseudoSyntax } from '@jesscss/parser-shared/pseudo-consts';
import { unknownAtRuleRecognition } from '@jesscss/parser-shared/unknown-at-rule';
import { cssBaseRules } from '@jesscss/css-parser/grammar/base';
import { RulePreludeRest as PreludeRest, NO_SPAN, anonymousMixin, any, asScssAtRoot, generalEnclosedGroup, ifTestCall, styleFeature, forgivingSelectorRest, withGluedKeywordSpan, asDiagnostic, authoredSource, requireStructuredPseudo, atRuleBlock, atRuleStatement, block, callArg, collection, collectionEntry, comment, condition, selectorBranchOf, decl, dimension, expression, forNode, funcCall, ifNode, inParens, interpolation, interpolatedSimpleSelector, isToken, isValueSlotArray, keyword, keywordOrNull, list, mixinCall, mixinDef, moduleImport, nestedPropertyBlock, unknownAtRuleBlock, operation, cssBaseMathOutsideParens, declarationReference, lookupStep, parentSelectorReference, pseudoSelector, quoted, range, reference, relativeSelector, stylesheet, rule, selist, keyframeSelectorList, simpleSelector, spaced, styleImport, url, variableDeclaration, variableReference, whileNode, withBlockBody, withSourceSpan, withValueLayout, appendInterpolationLiteral, branchSegments, isAnonymousMixin, isExtendInstruction, isInterpolation, isParamArray, isQuoted, isSelectorBranch, isSelectorList, isSelectorTerm, isSimpleToken, selectorTermFromTokens, valueSlot, queryFeatureNameFrom, queryFeatureNameValue, enterSupportsGroup, isInSupportsGroup, referenceCall, guardCompare, guardLogical, guardNot, guardValue } from '@jesscss/core/ast';
import type { ForgivingSelectorRest as ForgivingRest, Token, AnonymousMixin, AtRuleBlock, AtRuleStatement, Block, Collection, CollectionEntry, Color, Comment, Declaration, Dimension, ExtendInstruction, For, ForBinding, FunctionCall, GuardNode, If, IfBranch, IfValue, Interpolation, Keyword, List, Lookup, MixinCall, MixinDefinition, ModuleImport, NthArgument, UnknownAtRuleBlock, Param, Quoted, Reference, SelectorBranch, SelectorTerm, Stylesheet, Ruleset, SelectorList, SimpleSelector, SimpleToken, Statement, StyleImport, Url, ValueNode, ValueSlot, VariableDeclaration, While } from '@jesscss/core/ast';
import { ruleFromPrelude, unreadablePseudo, writtenAt } from './grammar-rule-prelude.js';
import { functionalPseudoFrom, nthPseudoFrom, pseudoArgumentFrom } from './grammar-pseudo.js';
import { conditionWord, gluedTerm, emptyParenList, keepsGroup, parenValue, enterCalculation, leaveCalculation, controlBlockStatements, contentArgRaw, enterIfTest, isIfTest, leaveIfTest, leadingSeparatorValue, scssFoldOperation, mathOperatorFact, interpolationFromTemplateChildren, isCollection, isCollectionEntry, isScssDeclaration, isScriptModulePath, scssImportStatementFrom, isScssValuePair, isScssValue, isScssValueSlotValue, joinSourceText, joinTokenValue, mapKeyValue, scssOptionalValue, reduceScssCall, scssCallArgument, scssValueTail, gluedRun, requireForBinding, requireGuardNode, requireInterpolation, requireKeyword, requireScssCallArg, requireSelectorList, requireStatementList, requireString, requireToken, requireValue, requireValueSlot, scssCombinatorText, scssConditionSource, scssNegation, scssPseudoName, scssRelativeCombinator, scssTruth, statementChildren, statements, staticQuoted, appendCustomValueParts, customValueFromChildren, queryFunctionContents } from './grammar-helpers.js';
import { RETURN_DIRECTIVE, directivePrelude, lowerFunctionReturns } from './grammar-return.js';
import { scssSum } from './plus-chain.js';
import { foldLogicalOperation, scssSlashGroupedTerm, slashInComparison } from './grammar-logical.js';
import type { ComparisonSlashTail } from './grammar-logical.js';
import type { ComparisonWord, ConditionWord, MathOperatorFact, ScssArgumentGap, ScssSpreadMark, ScssArgumentPair, ScssCallArg, ScssImportListFact, ScssSegmentCombinator, ScssValuePair, ScssValueTail } from './grammar-helpers.js';

type ScssRules = {
  Stylesheet: Combinator<Stylesheet>;
  VariableDeclaration: Combinator<VariableDeclaration>;
  Comment: Combinator<Comment>;
  VariableReference: Combinator<Lookup>;
  SassInterpolation: Combinator<Interpolation>;
  Quoted: Combinator<Quoted>;
  InterpolatedQuoted: Combinator<Quoted>;
  LiteralQuoted: Combinator<Quoted>;
  CustomPropertyValue: Combinator<Keyword | Interpolation>;
  InterpolatedUrlValue: Combinator<Interpolation>;
  InterpolatedValue: Combinator<Interpolation>;
  Paren: Combinator<ValueNode>;
  MapEntry: Combinator<CollectionEntry>;
  Map: Combinator<Collection>;
  MapOrGroup: Combinator<ValueNode>;
  EmptyList: Combinator<Block>;
  ReturnRule: Combinator<AtRuleStatement>;
  SassBodyDirective: Combinator<[string, unknown]>;
  FunctionRule: Combinator<VariableDeclaration>;
  Square: Combinator<ValueNode>;
  ValueAtom: Combinator<ValueNode>;
  ArgumentGap: Combinator<ScssArgumentGap>;
  SpreadMark: Combinator<ScssSpreadMark>;
  MathUnary: Combinator<ValueNode>;
  MathProductOperator: Combinator<MathOperatorFact>;
  MathTopProductOperator: Combinator<MathOperatorFact>;
  MathSumOperator: Combinator<MathOperatorFact>;
  MathProduct: Combinator<ValueNode>;
  MathSum: Combinator<ValueNode>;
  MathTopProduct: Combinator<ValueNode>;
  MathTopSum: Combinator<ValueNode>;
  ComparisonOperator: Combinator<ComparisonWord>;
  ValueLogicalAnd: Combinator<ValueNode>;
  ValueLogicalOr: Combinator<ValueNode>;
  ValueTerm: Combinator<ValueSlot>;
  CallArgument: Combinator<ScssCallArg>;
  ValuePair: Combinator<ScssValuePair>;
  ArgumentPair: Combinator<ScssArgumentPair>;
  Value: Combinator<ValueSlot>;
  InterpolatedProperty: Combinator<Interpolation>;
  CustomPropertyToken: Combinator<unknown>;
  customPropertyNameRest: Combinator<unknown>;
  CustomPropertyName: Combinator<string | Interpolation>;
  CustomPart: Combinator<unknown>;
  CustomInnerPart: Combinator<unknown>;
  CustomGroup: Combinator<readonly unknown[]>;
  CustomValue: Combinator<ValueNode>;
  CustomDeclaration: Combinator<Declaration>;
  Declaration: Combinator<Declaration>;
  NestedPropertyMember: Combinator<CollectionEntry>;
  NestedPropertyDeclaration: Combinator<Declaration>;
  ImportStatement: Combinator<StyleImport | AtRuleStatement | ScssImportListFact>;
  UseNamespace: Combinator<string>;
  ModuleDirective: Combinator<[string, StyleImport | ModuleImport]>;
  ImportUrl: Combinator<Url>;
  ImportLayer: Combinator<ValueNode>;
  ImportDeclaration: Combinator<ValueNode>;
  ImportSupports: Combinator<FunctionCall>;
  ImportQualifier: Combinator<ValueNode>;
  ImportTail: Combinator<ValueNode>;
  MixinParameter: Combinator<Param>;
  MixinParameters: Combinator<Param[]>;
  MixinCallArgument: Combinator<ScssCallArg>;
  MixinContentBlock: Combinator<AnonymousMixin>;
  MixinCallRule: Combinator<MixinCall>;
  ContentRule: Combinator<Reference>;
  MixinDefinitionRule: Combinator<MixinDefinition>;
  EachVariableName: Combinator<string>;
  EachBinding: Combinator<ForBinding>;
  EachRule: Combinator<For>;
  ForRule: Combinator<For>;
  IfCondition: Combinator<GuardNode>;
  IfAnd: Combinator<GuardNode>;
  IfTerm: Combinator<GuardNode>;
  IfAtom: Combinator<GuardNode>;
  IfComparison: Combinator<GuardNode>;
  IfBody: Combinator<Statement[]>;
  IfRule: Combinator<If>;
  WhileRule: Combinator<While>;
  DiagnosticDirective: Combinator<AtRuleStatement>;
  QueryValue: Combinator<ValueNode>;
  QueryFeatureName: Combinator<string | Interpolation>;
  MediaFeatureOpener: Combinator<unknown>;
  MediaTypeTerm: Combinator<ValueNode>;
  QueryComparedHead: Combinator<unknown>;
  QueryFeature: Combinator<ValueNode>;
  QueryFunction: Combinator<FunctionCall>;
  RoutedQueryFunction: Combinator<FunctionCall>;
  GeneralDelim: Combinator<unknown>;
  MediaTest: Combinator<FunctionCall>;
  SupportsTest: Combinator<FunctionCall>;
  StyleTest: Combinator<FunctionCall>;
  StyleFeature: Combinator<ValueNode>;
  SupportsAtom: Combinator<ValueNode>;
  GeneralTemplate: Combinator<Interpolation>;
  GeneralTemplateGroup: Combinator<Interpolation>;
  GeneralTemplateQuoted: Combinator<Interpolation>;
  Enclosed: Combinator<FunctionCall | Block>;
  SupportsFeature: Combinator<ValueNode>;
  SupportsInParens: Combinator<ValueNode>;
  SupportsNotKeyword: Combinator<Keyword>;
  SupportsAndOrKeyword: Combinator<Keyword>;
  SupportsCondition: Combinator<ValueNode>;

  /** CSS-compatible generic header capture for known passthrough blocks. */
  AtRulePrelude: Combinator<ValueNode | null>;
  AtRulePreludeAtom: Combinator<Token>;
  AtRulePreludeGroup: Combinator<Token>;
  AtRulePreludeQuoted: Combinator<Token>;
  StatementAtRuleName: Combinator<string>;
  StatementPrelude: Combinator<ValueNode | null>;
  AtRootFilterPrelude: Combinator<ValueNode>;
  AtRootSelectorPrelude: Combinator<ValueNode>;
  SassDirective: Combinator<[string, unknown]>;
  SassNestedDirective: Combinator<[string, unknown]>;
  SassControlDirective: Combinator<[string, unknown]>;
  ScopeBlock: Combinator<AtRuleBlock>;
  NestedScopeBlock: Combinator<AtRuleBlock>;
  ConditionalBlock: Combinator<AtRuleBlock>;
  StartingStyleBlock: Combinator<AtRuleBlock>;
  LayerBlock: Combinator<AtRuleBlock>;

  /** CSS-compatible `@document` / `@-moz-document` with a frame-one stylesheet body. */
  DocumentBlock: Combinator<AtRuleBlock>;
  PageMarginBox: Combinator<AtRuleBlock>;
  PageBlock: Combinator<AtRuleBlock>;
  FontFeatureValueBlock: Combinator<AtRuleBlock>;
  FontFeatureValuesBlock: Combinator<AtRuleBlock>;
  FontFace: Combinator<AtRuleBlock>;
  CounterStyle: Combinator<AtRuleBlock>;
  PropertyName: Combinator<Keyword>;
  PropertyAtRule: Combinator<AtRuleBlock>;
  KeyframeBlock: Combinator<Ruleset>;
  Keyframes: Combinator<AtRuleBlock>;
  NestedConditionalBlock: Combinator<AtRuleBlock>;
  NestedStartingStyleBlock: Combinator<AtRuleBlock>;
  NestedLayerBlock: Combinator<AtRuleBlock>;
  InterpolatedSimple: Combinator<SimpleSelector>;
  NestingSelector: Combinator<SimpleSelector>;
  Placeholder: Combinator<SimpleSelector>;
  PseudoArgument: Combinator<string | Interpolation>;
  PseudoArgumentGroup: Combinator<string | Interpolation>;
  PseudoSelector: Combinator<SimpleToken>;
  CompoundSelector: Combinator<SelectorTerm>;
  ComplexSelector: Combinator<SelectorBranch>;
  RelativeSelector: Combinator<SelectorBranch>;
  ForgivingSelectorRest: Combinator<ForgivingRest>;
  NestedSelector: Combinator<SelectorList>;
  Extend: Combinator<ExtendInstruction>;
  ScssGenericAtRuleName: Combinator<string>;
  UnknownAtRuleBlock: Combinator<UnknownAtRuleBlock>;
  RulePreludeRest: Combinator<PreludeRest>;
  Ruleset: Combinator<Ruleset>;
  NestedRuleset: Combinator<Ruleset>;
  rw: Combinator<unknown>;
  whitespace: Combinator<unknown>;
  nestedBody: Combinator<unknown>;
  AtRootContinuation: Combinator<unknown>;
};

/*
 * Rules converged to the CSS base and inherited via compose. SCSS deletes its
 * own delta and references the css-parser rule through `g.`; each reducer
 * differed only in `requireToken().value` vs `tokenText()` over one token (or,
 * for `Important`, a dropped defensive throw), so the accepted language, node
 * name, and AST/CST are byte-identical (scss byte-identity oracle: identical).
 * These names are no longer in `ScssRules`, so declare their `g.`-facing types
 * here, mirroring less-parser's `SharedSyntax`.
 */
type ScssSharedSyntax = {
  /* Inherited from the CSS base: the media query list and the container prelude. */
  QueryPrelude: Combinator<ValueNode>;
  ContainerPrelude: Combinator<ValueNode>;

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

  /* Inherited from the CSS base: the contents of the `media()`, `supports()` and `style()` CSS `if()` tests. */
  MediaTestBody: Combinator<unknown>;
  SupportsTestBody: Combinator<unknown>;
  StyleTestBody: Combinator<unknown>;
  PunctuationValue: Combinator<unknown>;

  /*
   * Inherited from the CSS base: the typed `An+B` arguments of the `:nth-*()`
   * pseudos (their `of S` list reads this dialect's `SelectorList`) and
   * `:lang()` / `:dir()`'s structured arguments.
   */
  TypedNthPseudoArgument: Combinator<NthArgument>;
  TypedOfTypePseudoArgument: Combinator<NthArgument>;
  LangPseudoArgument: Combinator<List | Interpolation>;
  DirPseudoArgument: Combinator<Keyword>;

  /* Inherited from the CSS base: `:is()` / `:where()`'s forgiving selector list. */
  ForgivingSelectorList: Combinator<SelectorList>;

  /* Inherited from the CSS base: a pseudo's name opener. */
  identOrFunction: Combinator<string>;

  /*
   * Converged to the CSS base (inherited via compose): same token rule
   * token(noTrivia(sequence(<number>, '%'))), used only by keyframeSelector.
   */
  Percentage: Combinator<string>;

  /*
   * Inherited from the CSS base: one keyframe stop, a SimpleSelector. SCSS adds
   * its interpolated stop in `KeyframeBlock`, not here.
   */
  keyframeSelector: Combinator<SimpleSelector>;

  /*
   * Converged to the CSS base (inherited via compose): the same simple-selector
   * recognizer. SCSS spelled it `g.SimpleSelectorToken` (parser-shared
   * `recognition.ts`) and css spells it as a grammar-local regex so the choice
   * arm's first-set resolves; the two patterns differ only in the hex case of
   * their `\u0080-\uffff` escapes.
   */
  BasicSelector: Combinator<SimpleSelector>;

  /*
   * Converged to the CSS base (inherited via compose): byte-identical body
   * noTrivia(sequence(attributeNamespace, choice(g.Identifier, literal('*'))));
   * the reducer differed only scssSourceText vs tokenText, which agree on the
   * token children this rule produces.
   */
  NamespaceTypeSelector: Combinator<SimpleSelector>;

  /*
   * Inherited from the CSS base: the same frame SCSS spelled out, over SCSS's
   * own `Quoted` slot, so `[data="#{$state}"]` reduces to the
   * interpolation-backed SimpleSelector through the base reducer.
   */
  AttributeSelector: Combinator<SimpleSelector>;

  /*
   * Converged to the CSS base (inherited via compose): same recognizer
   * oneOrMoreSep(g.ComplexSelector, literal(',')) — `g.ComplexSelector` still
   * resolves to SCSS's override — and the same spanned `selist()` reducer;
   * SCSS's `children.filter(isSelectorBranch)` is css's
   * `selectorBranches(children)` with deeper shape checks over the same node
   * set.
   */
  SelectorList: Combinator<SelectorList>;

  /*
   * Converged to the CSS base (inherited via compose): same recognizer
   * (number + optional unit, `%` admitted as a unit) and same `dimension()`
   * reducer; differs only requireToken().value vs tokenText().
   */
  Dimension: Combinator<Dimension>;
  Color: Combinator<Color>;
  UnicodeRange: Combinator<ValueNode>;
  Keyword: Combinator<Keyword>;
  Important: Combinator<true>;

  /*
   * Converged to the CSS base (inherited via compose): CSS already spells
   * `<at-keyword> <statement prelude> ;`, and SCSS's delta is entirely in the
   * two children it overrides by name (`StatementAtRuleName`,
   * `StatementPrelude`). SCSS previously carried two forks of this rule — one
   * hard-coding `@charset|@namespace|@layer`, one for names with no typed block
   * — and between them no typed at-rule name could ever take its statement
   * spelling, which is why `@font-face;` parsed in CSS and not here.
   */
  AtRuleStatement: Combinator<AtRuleStatement>;

  /*
   * Inherited verbatim from the CSS base, with no local override at all.
   * css-syntax-3 §3.2 fixes the `@charset` prelude to a single `<string>` and
   * SCSS has no delta on that shape: the CSS rule reads the string through
   * `AtRulePreludeQuoted`, which SCSS already overrides, and that override
   * reserves `#{` — so `@charset "#{$x}";` stays refused here exactly as it was,
   * under the same rule that holds every dynamic header back.
   *
   * Before the two forks above were deleted, SCSS folded `@charset` into the
   * `@(?:charset|namespace|layer)` arm of its own `AtRuleStatement`, whose
   * prelude is arbitrary bytes — so `@charset url(utf-8);` parsed here and not
   * in a parser that implements the spec.
   */
  CharsetStatement: Combinator<AtRuleStatement>;
};

type ScssInputRules =
  ScssRules
  & ScssSharedSyntax
  & typeof cssSyntax
  & typeof cssPseudoSyntax
  & typeof unknownAtRuleRecognition
  & { QueryIdentOrFunctionTerm: Combinator<ValueNode> };

/*
 * Sass `//` comments are trivia, not CSS comments: they must be recognized
 * between host-mode AST facts but must never become a renderable `Comment` node,
 * because `//` is silent in Sass and is not valid CSS. Same shape as Less.
 * URL bodies and quoted strings run under `noTrivia`, so `url(//host/path)`
 * stays URL content and `"//u"` stays string content.
 */
const whitespaceRun = regex(/[ \t\n\r\f]+/);
const lineCommentRun = regex(/\/\/[^\n\r]*/);
const whitespace = classifiedTrivia({
  whitespace: whitespaceRun,
  comment: lineCommentRun
});

/*
 * These productions run under `noTrivia`: each operator owns the precise
 * whitespace that Sass uses to distinguish arithmetic from a space list.
 * A whitespace-before, no-whitespace-after minus (`1 -2`) remains a list whose
 * second item is the signed dimension, matching Dart Sass's current syntax.
 */
/*
 * A comment is trivia wherever whitespace is trivia (css-syntax-3 §4), so an
 * operator's padding is spelled `ws* (comment ws*)*` rather than a bare
 * whitespace run — the bare run is why `1px /* c *\/ * 2` was rejected outright.
 * A `//` is one as well, in SCSS: `1 + // c` + newline + `2`. The arms open on
 * disjoint characters, so the match stays linear. `sumPad` requires real whitespace, which a comment does not
 * supply, and is the shape Sass's list-vs-math discrimination is written in.
 */
const productPad = regex(/[ \t\n\r\f]*(?:(?:\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n\r]*)[ \t\n\r\f]*)*/);
const sumPad = regex(/(?:\/\*(?:[^*]|\*(?!\/))*\*\/)*[ \t\n\r\f]+(?:(?:\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n\r]*)[ \t\n\r\f]*)*/);

/*
 * Each pad is its own term rather than part of the operator regex, so the
 * operator token stays exactly the operator character: folding the pad in would
 * leave the reducer recovering the operator from bytes that can now contain a
 * comment's own `/` and `*`. With the pads as terms the operator no longer sits
 * a constant distance from its operand, so `scssFoldOperation` reads the shape.
 *
 * The three sum arms reproduce the coupled whitespace shape the single regex
 * carried, and that coupling is semantic, not cosmetic: a whitespace-before,
 * no-whitespace-after minus (`1 -2`) stays a space list whose second item is a
 * signed dimension, so no arm admits it.
 */
const productOperator = sequence(
  productPad,
  regex(/[*/%]/),
  productPad
);
const topProductOperator = sequence(
  productPad,
  regex(/[*%]/),
  productPad
);
const sumOperator = choice(
  noTrivia(sequence(
    productPad,
    regex(/\+/),
    productPad
  )),
  noTrivia(sequence(
    productPad,
    regex(/-/),
    sumPad
  )),
  noTrivia(sequence(
    regex(/[-+]/),
    productPad
  ))
);
const space = regex(/[ \t\n\r\f]+/);

/**
 * Whitespace and comments a value rule reads itself, where trivia is off: a run
 * between a call argument's parts, with `//` comments, which `.scss` allows in a value.
 */
const valueTrivia = regex(/(?:[ \t\n\r\f]+|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n\r]*)+/);

/**
 * A run of CSS delims (css-syntax-3 §4.3.1 delim-tokens) that SCSS gives no
 * meaning, glued or padded: `alpha(opacity=50)`, `x: a ~ b`. It is the css
 * `punctuationValueCharacter` run less the characters SCSS reads itself: `$`,
 * `#`, `%`, `&`, `!`, `@`, the math operators, the comparisons (`==`, `<`,
 * `>`), and `:` and `.` (see `gluedDelim` and `gluedDot`).
 */
const delimRun = regex(/(?:[~|^?]|=(?!=))+/);

/**
 * `:` joins a declaration value's run only glued on both sides, inside one
 * authored component (`progid:DXImageTransform…`). Elsewhere a `:` is a keyword
 * argument's or a map entry's, so it stays out of the space list every value
 * position reads.
 */
const gluedDelim = literal(':');

/** A signed or negated value: the operand is the last child (`MathUnary`). */
function mathUnary(children: readonly unknown[]): ValueNode {
  const sign = requireToken(children[0]).value;
  if (sign.toLowerCase() === 'not') {
    const operand = requireValue(children[children.length - 1]);

    /*
     * The `Expression` computation boundary is what makes the condition
     * EVALUATE rather than replay its own spelling: a bare `Condition` in a
     * value lane is an un-consumed one, and core emits those verbatim on
     * purpose. The boundary is the marker that says this position computes
     * (§4.5.2).
     */
    return expression(condition(
      scssNegation(operand, sign),
      `not ${scssConditionSource(operand)}`
    ));
  }
  const value = requireValue(children[children.length - 1]);
  return sign === '-'
    ? operation(
        '*',
        dimension(
          -1,
          '',
          '-1'
        ),
        value,
        false,
        cssBaseMathOutsideParens('*')
      )
    : value;
}

/**
 * `.` joins a space list glued on both sides wherever a value is read — a
 * declaration, a call or mixin argument, a map value (`document.body.width`,
 * `f(a.b)`). It has no other reading there, unlike `:`. A `.` that starts a
 * number (`a.5em`) is that number's (css-syntax-3 §4.3.1).
 */
const gluedDot = regex(/\.(?![0-9])/);

/*
 * Where every SCSS keyword ends. A keyword is an identifier, and css-syntax-3
 * §4.3.11 consumes a valid escape (§4.3.8) into the identifier it follows, so
 * `not\61` is the one identifier `nota`, not the keyword `not` followed by
 * `\61`: a backslash continues the word exactly as an identifier code point
 * does. (A backslash before a newline is not an escape; it still ends no
 * keyword here, and is a parse error in every position these keywords take.)
 * @see https://drafts.csswg.org/css-syntax-3/#consume-name
 */
const IDENT_BOUNDARY = '-_a-zA-Z0-9\\u0080-\\uFFFF\\\\';

/*
 * The css-values-4 §10 math functions, as glued function OPENERS — the token a
 * value dispatch routes on.
 *
 * CANONICAL TABLE: `CSS_MATH_FUNCTIONS` in `@jesscss/core/ast`
 * (`packages/core/src/ast/math-functions.ts`). It is spelled as a literal
 * because a dispatch key must be macro-visible;
 * `packages/core/src/ast/__tests__/math-function-table.test.ts` fails if it
 * drifts from the table.
 */
const CSS_MATH_FUNCTION_OPENERS = [
  'calc(',
  'min(', 'max(', 'clamp(',
  'round(', 'mod(', 'rem(',
  'sin(', 'cos(', 'tan(', 'asin(', 'acos(', 'atan(', 'atan2(',
  'pow(', 'sqrt(', 'hypot(', 'log(', 'exp(',
  'abs(', 'sign('
];

const caseInsensitiveWord = makeWord(IDENT_BOUNDARY, { caseInsensitive: true });

/*
 * Keep the static SCSS slice aligned with the shared CSS keyframe-selector
 * shape: signed percentages and a trailing decimal point are valid selectors.
 */

/*
 * The AST counterpart of the CST grammar's `InterpolatedSelector`: static
 * identifier chunks and structural `#{…}` atoms only. Attribute, pseudo, and
 * namespace interpolation each need a different AST shape and stay outside
 * this simple-token fact.
 */
const selectorTextRun = regex(/[-_a-zA-Z0-9\u0080-\uffff]+/);

/*
 * General-enclosed retains its body as an interpolation template. Delimiters
 * recurse below; this leaf owns every other byte without a source reparse.
 */
const generalTemplateText = regex(/(?:[^#()\[\]{}'"\\/]|\\[\s\S]|#(?!\{)|\/(?!\*))+/);

/*
 * Grammar-local copy of the leading pseudo-colon recognizer (byte-identical
 * to the shared PseudoSelectorColon). Leading a choice arm with a
 * cross-composition shared `g.*` reference leaves that arm's first-set
 * unresolved (`any`) across the compose artifact boundary, so the compiler
 * enters the PseudoSelector node frame SPECULATIVELY at every simple
 * selector. A grammar-local leading recognizer lets the compiler resolve the
 * arm's first-set (`:`) and first-char-gate it, skipping the doomed frame.
 */
const pseudoColon = regex(/::?(?![ \t\n\r\f])/);

/*
 * Grammar-local block/line comment recognizers (byte-identical to the shared
 * BlockCommentToken / LineComment). Both open on `/`, so a
 * local copy lets the statement-comment arm resolve its first-set to `/` and be
 * first-char-gated in the body-prefix choice instead of entering the comment
 * node frame speculatively at every rule/at-statement position.
 */
const blockComment = regex(/\/\*(?:[^*]|\*(?!\/))*\*\//);
const lineComment = regex(/\/\/[^\n\r]*/);

/*
 * The trivia of a selector pseudo's argument: whitespace and both comment
 * forms. It reaches what the argument's own rules leave: a comment before the
 * `)`, or between `:is()` items. Inside a selector, and before `:not()`'s `,`,
 * those rules read whitespace only, so `:not(.a /*c*\/, .e)` stops.
 */
const forgivingListTrivia = classifiedTrivia({
  whitespace: whitespaceRun,
  comment: regex(/\/\/[^\n\r]*|\/\*(?:[^*]|\*(?!\/))*\*\//)
});

/* Keep custom-value comments visible as source trivia without making them
 * semantic custom-value parts. Root capture is selected against the one
 * document trivia table, which names every SCSS comment `comment`, so the
 * custom-value arm carries the same category name. */
const customValueBlockCommentRun = regex(/\/\*(?:[^*]|\*(?!\/))*\*\//);
const customValueCommentTrivia = classifiedTrivia({ comment: customValueBlockCommentRun });

/*
 * The gap between a custom property's `:` and its value: whitespace only, as in
 * the css base. The value is CSS `<declaration-value>`, and dart-sass reads a
 * `//` there as value text, so it starts the value like a block comment does.
 */
const customValueGapTrivia = classifiedTrivia({ whitespace: whitespaceRun });

/*
 * Quoted-string skippers for the grammar-level ambient `scanSkip`: every
 * non-raw scan sees these before any local structural skip, so a sentinel hidden
 * inside a string (an arg terminator, `with(`, etc.) is never matched. Consumes
 * quote-to-quote including escapes; used only as a scan hole (builds nothing).
 */
const scssScanSkipDoubleString = noTrivia(sequence(
  literal('"'),
  regex(/(?:[^"\\]|\\[\s\S])*/),
  literal('"')
));
const scssScanSkipSingleString = noTrivia(sequence(
  literal('\''),
  regex(/(?:[^'\\]|\\[\s\S])*/),
  literal('\'')
));

/*
 * An at-rule this grammar has no typed production for is still well-formed CSS:
 * which at-rules exist is a language-service fact, not a parse decision, so an
 * unknown block (`@view-transition`, `@position-try`, anything newer than this
 * grammar) is captured opaquely instead of failing the whole stylesheet. The
 * exclusion list is dispatch, not vocabulary: every name here HAS a typed
 * production above, and a malformed one must report its own error rather than
 * silently degrade to opaque bytes. Sass's evaluated directives are excluded for
 * the same reason — `@debug`/`@warn`/`@error`/`@else`/`@while`/`@at-root`/
 * `@content` are not CSS output and must never be emitted verbatim. The `@-…`
 * compiler namespace (`@-use`/`@-compose`/`@-export`/`@-import`/`@-from`, what
 * SCSS module directives LOWER to) is excluded for the same reason, while a
 * vendor prefix (`@-webkit-anything`) stays ordinary unknown CSS.
 */
/*
 * The Sass-evaluated directive names, declared ONCE. The CSS at-rule names are
 * NOT re-spelled here: `ScssGenericAtRuleName` below excludes them by composing
 * `not()` over cssSyntax's own `TypedAtKeyword`/`ConditionalAtKeyword`/
 * `ImportAtKeyword` leaves, so this list cannot drift from the CSS set the way
 * a hand-copied one did (it was missing @color-profile, @font-palette-values,
 * @position-try and @view-transition).
 */
const sassDirectiveAtKeyword = keywords(
  [
    '@use', '@forward', '@mixin', '@include', '@function', '@return',
    '@if', '@else', '@each', '@for', '@while', '@extend', '@at-root',
    '@content', '@debug', '@warn', '@error',
    '@-use', '@-compose', '@-export', '@-import', '@-from'
  ],
  { caseInsensitive: true, boundary: IDENT_BOUNDARY }
);

/*
 * `@charset` and `@namespace` are CSS names, not SCSS-only ones: they reach the
 * inherited `AtRuleStatement` and must NOT be excluded from it, but they have no
 * block spelling and so must stay out of the opaque-block branch. Split out for
 * exactly the reason `descriptorAtKeywordTyped`/`descriptorAtKeywordCssOnly` are
 * split in the shared recognition artifact -- one declaration per name, the
 * union below unchanged, and each negative form excludes only what it means to.
 */
const statementOnlyAtKeyword = keywords(
  ['@charset', '@namespace'],
  { caseInsensitive: true, boundary: IDENT_BOUNDARY }
);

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
const scssFactory = (g: ScssInputRules) => {
  const caseInsensitive = makeWhen({ caseInsensitive: true });

  /*
   * CSS owns the ordinary property identifier. SCSS adds only the legacy `*`
   * declaration hack, so this is a disjoint two-arm extension rather than a
   * copied identifier regex. Keep the starred arm trivia-free: `* color` is
   * not one property name. `token(...)` collapses `*` + ident into ONE token so
   * `*color` is the whole property name (`Declaration{name:'*color'}`), matching
   * Less's `DeclarationPropertyToken`; without it the reducer reads only the `*`
   * child and silently drops the ident.
   */
  const propertyIdentifier = choice(
    token(noTrivia(sequence(literal('*'), g.Identifier))),
    g.Identifier
  );

  /*
   * SCSS owns the token after its `$` sigil. The shared CSS keyword leaf is
   * valid for closed value facts, but admits CSS escapes that SCSS variables do
   * not: `scssVar` in the production grammar is deliberately unescaped.
   * A closed static value must not split an unsupported escaped `$` reference
   * into a valid short reference plus a following keyword in a space sequence.
   * The legacy scanner accepts no backslash in this token either; the boundary
   * makes that rejection atomic in this host-mode grammar.
   */
  const scssVarName = regex(/-?[_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*(?![-_a-zA-Z0-9\u0080-\uffff\\])/);

  /*
   * The `$name` sigil + identifier pair. As a nested sequence it flattens its
   * two tokens (`$`, name) into the enclosing sequence's children, so every
   * reducer that reads the name at `children[1]` is unaffected.
   */
  const scssVarSigilName = sequence(
    literal('$'),
    scssVarName
  );

  /*
   * A small set of `$`-names is RESERVED: the control-flow keywords and the
   * `@content` protocol name may not be DECLARED as variables (`$content:`,
   * `$for:`, … are parse errors), so `content` etc. are true keywords rather
   * than user variables. The guard is applied ONLY at the declaration head
   * below — `scssVarSigilName` stays shared, so a `$content` reference, a
   * `$content` mixin/each binding, and a `module.$content` access are all
   * unaffected. `return` is deliberately NOT reserved — Jess's return mechanism
   * is `result:` (a bare declaration), so `$return` stays a legal user variable
   * (the standard Sass return-accumulator that Bootstrap/Foundation use). Names
   * are case-SENSITIVE (SCSS `$` variables are); the boundary matches
   * `scssOwnAtKeyword` so only a whole-name match is reserved.
   */
  const reservedVarName = keywords(
    ['content', 'for', 'if', 'else', 'each', 'while'],
    { boundary: IDENT_BOUNDARY }
  );
  const reservedVarHead = noTrivia(sequence(
    literal('$'),
    reservedVarName
  ));

  /*
   * Static chunks stop at a real `#{` opener; the structural interpolation
   * production below owns that form. Ordinary `#foo` stays literal text and
   * escapes remain grammar-recognized.
   */
  const doubleQuotedText = regex(/(?:[^"\\#]|\\[\s\S]|#(?!\{))*/);
  const singleQuotedText = regex(/(?:[^'\\#]|\\[\s\S]|#(?!\{))*/);
  const VariableReference = node<Lookup>(
    'VariableReference',
    scssVarSigilName,
    children => variableReference(
      requireToken(children[1]).value,
      'live',
      `$${requireToken(children[1]).value}`
    )
  );

  /** `#{…}`: a whole value, padded or not (`#{ $a }`, `#{a b}`), wherever it stands. */
  const SassInterpolation = node<Interpolation>(
    'Interpolation',
    parser({ trivia: whitespace }, sequence(
      literal('#{'),
      g.Value,
      literal('}')
    )),
    (children) => {
      const value = requireValueSlot(children[1]);
      return interpolation([{ ref: isValueSlotArray(value) ? spaced(value.filter(isScssValue)) : value, unquote: true }]);
    }
  );

  /*
   * The *static-only* quoted string: a string with no `#{…}`. It stands alone
   * so that a real `#{` opener is left unconsumed and the caller can fall
   * through to an arm that owns the dynamic form — `SupportsAtom` to
   * `Enclosed`'s template, and `PseudoArgument` to the structured interpolated
   * pseudo-argument. `noTrivia`: these are literal bytes, not a place the
   * ambient `//` trivia arm may reach.
   */
  const LiteralQuoted = node<Quoted>(
    'Quoted',
    choice(
      noTrivia(sequence(
        literal('"'),
        doubleQuotedText,
        literal('"')
      )),
      noTrivia(sequence(
        literal('\''),
        singleQuotedText,
        literal('\'')
      ))
    ),
    staticQuoted
  );

  /*
   * A string with `#{…}` holes is the same `Quoted` as a static one (ledger
   * C2): `interp` carries its content template, the quotes left on the node,
   * and `src` is the authored bytes the span covers — a hole holds a full
   * value with no spelling of its own, so the parse input is the only honest
   * source of it. Tried after `LiteralQuoted`, so only an interpolating
   * string pays for the parse-state read.
   */
  const InterpolatedQuoted = node<Quoted>(
    'Quoted',
    choice(
      noTrivia(sequence(
        literal('"'),
        many(choice(
          g.SassInterpolation,
          regex(/(?:[^"\\#]|\\[\s\S]|#(?!\{))+/)
        )),
        literal('"')
      )),
      noTrivia(sequence(
        literal('\''),
        many(choice(
          g.SassInterpolation,
          regex(/(?:[^'\\#]|\\[\s\S]|#(?!\{))+/)
        )),
        literal('\'')
      ))
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => {
      const src = authoredSource(span, state, 'An interpolated SCSS string');
      const parts: Interpolation['parts'] = [];
      for (const child of children.slice(
        1,
        -1
      )) {
        if (isInterpolation(child)) {
          parts.push(...child.parts);
        } else {
          appendInterpolationLiteral(
            parts,
            requireToken(child).value
          );
        }
      }
      return quoted(
        src,
        src.slice(1, -1),
        requireToken(children[0]).value,
        false,
        parts.some(part => 'ref' in part) ? interpolation(parts) : null
      );
    }
  );
  const Quoted = choice(
    g.LiteralQuoted,
    g.InterpolatedQuoted
  );

  /*
   * Only a block comment is CSS output. A `//` line comment is lexical trivia
   * (see `whitespace`) and is dropped, matching Sass and Less.
   */
  const Comment = node<Comment>(
    'Comment',
    blockComment,
    (children, _fields, span) => withSourceSpan(
      comment(requireToken(children[0]).value),
      span
    )
  );

  /*
   * A custom-property name in a `@supports` value, `#{…}` holes included. A hole
   * makes the whole name one interpolation: only the reducer differs from css,
   * which has no interpolation to keep.
   */
  const CustomPropertyValue = node<Keyword | Interpolation>(
    'CustomPropertyValue',
    g.CustomPropertyName,
    (children) => {
      const name = children[0];
      return typeof name === 'string' ? keyword(name) : requireInterpolation(name);
    }
  );

  /*
   * Plain URL text reserves `#{` for the typed interpolation production while
   * retaining CSS URL escaping and ordinary `#` bytes. Both literal and
   * interpolation-bearing URLs use this same chunk grammar.
   */
  const plainUrlChunk = regex(/(?:[^\"'()\\ \t\n\f\r\x00-\x08\x0B\x0E-\x1F\x7F#]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f])|#(?!\{))+/);

  const InterpolatedUrlValue = node<Interpolation>(
    'InterpolatedUrlValue',
    sequence(
      optional(plainUrlChunk),
      g.SassInterpolation,
      many(choice(
        plainUrlChunk,
        g.SassInterpolation
      ))
    ),
    children => interpolation(children.flatMap(child => isInterpolation(child)
      ? child.parts
      : [{ lit: requireToken(child).value }]))
  );

  /*
   * Interpolation-LED value leaf: an interpolation at the value start, then any
   * mix of identifier chunks and further interpolations (`#{$x}foo#{$y}`). The
   * identifier-LED spelling (`foo#{$x}bar`) and the plain keyword are both owned
   * by the merged `KeywordOrInterpolatedValue` terminal below, so this
   * production never speculatively scans a leading identifier for an ordinary
   * keyword value and then backtracks. Because it requires `#{` first, it also
   * cannot capture a `--name#{...}` token, which the old leading-identifier arm
   * had to exclude with a dedicated `not(--\u2026#{)` guard. `noTrivia`: only
   * glued chunks continue it, so a space ends it (`#{$w} solid` is two values);
   * each interpolation's own braces read the document's trivia (`#{ $w }`).
   */
  const InterpolatedValue = node<Interpolation>(
    'InterpolatedValue',
    noTrivia(sequence(
      g.SassInterpolation,
      many(choice(
        regex(/[-_a-zA-Z0-9\u0080-\uffff]+/),
        g.SassInterpolation
      ))
    )),
    children => interpolation(children.flatMap(child => isInterpolation(child)
      ? child.parts
      : [{ lit: requireToken(child).value }]))
  );

  /*
   * A parenthesized SCSS value can either enforce arithmetic precedence or hold
   * an ordinary list. A group with no `/` after its first operand is read by
   * `MapOrGroup` before this rule is tried; here the fully structured arithmetic
   * form comes first, so `(a/b)` divides, and the list branch is deliberately
   * separate so `(1 2)` is a list rather than being invented as math. Parens around a list are list syntax, as Dart Sass reads
   * them, so the list branch builds the curly list (`parenValue`), and it
   * takes a trailing comma: `(1,)` is a one-item comma list.
   *
   * The interior padding is spelled for the same reason `Map` below spells it:
   * this ladder runs with trivia cleared, so an interior that admits authored
   * padding has to write it, and it has to write the comment-bearing
   * `valueTrivia` — the document trivia table names only whitespace and `//`,
   * so a block comment is never ambient here. Without these terms `( c )` was
   * rejected exactly as hard as `(/* c *\/ c)` was.
   */
  /* A list's trailing comma, before its closing `)`: `(1,)`, `(a: 1,)`. */
  const listTrailingComma = optional(noTrivia(sequence(
    optional(valueTrivia),
    literal(',')
  )));
  const Paren = node<ValueNode>(
    'Block',
    choice(
      noTrivia(sequence(
        literal('('),
        optional(valueTrivia),
        g.MathSum,
        optional(valueTrivia),
        literal(')')
      )),
      noTrivia(sequence(
        literal('('),
        optional(valueTrivia),
        parser({ trivia: whitespace }, g.Value),
        listTrailingComma,
        optional(valueTrivia),
        literal(')')
      ))
    ),
    (children, _fields, _span, _rawChildren, _triviaLog, state) => parenValue(children, keepsGroup(state))
  );

  /*
   * Sass bracketed lists carry the square delimiter as a first-class Block fact;
   * the inner value uses the same separator-aware list grammar as ordinary values.
   *
   * `requireValueSlot`/`isScssValueSlotValue`, not `requireValue`/`isScssValue`:
   * `g.Value` yields a ValueSlot, and a space-separated interior (`[c d]`) makes
   * that slot an ARRAY, which `isScssValue` does not admit. Narrowing to a single
   * node threw a bare `TypeError` out of the reducer — a crash, not a parse
   * failure, past the dialect error type every caller catches. Found by
   * IDENTITY: the trivia slots either side are variable-width, so no fixed
   * index reaches the interior. The paren sibling reads it the same way.
   *
   * The interior is OPTIONAL, and an absent one is the EMPTY SLOT `[]` — the CSS
   * base's spelling, which this arm diverged from by requiring `g.Value`. `[]` is
   * valid CSS (`<line-names>` is `<custom-ident>*`) and a valid Sass empty
   * bracketed list, so requiring content rejected input the base accepts, and it
   * left `.scss` with no way to spell the empty list §4.4.6 makes FALSY.
   */
  const Square = node<ValueNode>(
    'Block',
    noTrivia(sequence(
      literal('['),
      optional(valueTrivia),
      optional(parser({ trivia: whitespace }, g.Value)),
      optional(valueTrivia),
      literal(']')
    )),
    children => block(
      children.find(isScssValueSlotValue) ?? [],
      'square'
    )
  );

  /* A map entry's `:` and its value, after the key. */
  const mapEntryValue = sequence(
    optional(valueTrivia),
    literal(':'),
    optional(valueTrivia),
    g.ValueTerm
  );

  /*
   * A Sass map entry `key: value`. The key is a single arithmetic term (an
   * identifier, string, number, or `#{…}`); the value is an ordinary value term
   * (a space/slash list, never a comma list — commas separate entries). It lowers
   * to a typed Collection entry, preserving the authored key value node.
   */
  const MapEntry = node<CollectionEntry>(
    'CollectionEntry',
    noTrivia(sequence(
      g.MathTopSum,
      mapEntryValue
    )),
    children => collectionEntry(
      mapKeyValue(requireValue(children[0])),
      requireValueSlot(children[children.length - 1])
    )
  );

  /* A map's entries after its first, and its close. */
  const mapRest = sequence(
    many(noTrivia(sequence(
      optional(valueTrivia),
      literal(','),
      optional(valueTrivia),
      g.MapEntry
    ))),
    listTrailingComma,
    optional(valueTrivia),
    literal(')')
  );

  /*
   * A Sass map literal `(a: 1, b: 2)` lowers to the data-only shared
   * `Collection` (`.jess` `#{a: 1; b: 2}`); SCSS nested properties use
   * `NestedPropertyBlock` instead. Maps are disambiguated from a paren
   * value-list `(1 2 3)` by the `key: value` entry shape, so a single `(a: 1)`
   * is a map and `()` is not (`EmptyList`). A value reads a map through
   * `MapOrGroup`; this rule is the `@use … with (…)` configuration, which takes
   * only a map.
   */
  const Map = node<Collection>(
    'Collection',
    noTrivia(sequence(
      literal('('),
      optional(valueTrivia),
      g.MapEntry,
      mapRest
    )),
    children => collection(children.filter(isCollectionEntry))
  );

  /*
   * A value `(` that opens a map or an arithmetic group reads its first operand
   * once and decides on what follows it: a `:` makes a map (`(a: 1, b: 2)`), a
   * `)` a group (`($x * 2)`, `(6px)`). The operand is a map key's `MathTopSum`.
   * Followed by `)` it is also the group's `MathSum`, which differs from it only
   * by reading a `/` as division, and no `/` follows it.
   *
   * The rest is `Paren`'s, after this rule fails: a `/` after the operand, where
   * `(a/b)` divides but `(a/b c)` is a slash list, which only the input further
   * on decides, and a list (`(1 2)`, `(1, 2)`), whose items `Paren` reads as a
   * `Value`.
   */
  const MapOrGroup = node<ValueNode>(
    'MapOrGroup',
    noTrivia(sequence(
      literal('('),
      optional(valueTrivia),
      g.MathTopSum,
      choice(
        sequence(
          mapEntryValue,
          mapRest
        ),
        sequence(
          optional(valueTrivia),

          /*
           * Whether the group keeps its parens is read here, by a gate, so the
           * reducer reads it as a field rather than the parse state, which would
           * make every map capture its raw children and trivia log as well.
           */
          choice(
            {
              gate: state => keepsGroup(state),
              combinator: field('keepsParens', literal(')'))
            },
            literal(')')
          )
        )
      )
    )),
    (children, fields) => {
      const colon = children.findIndex(child => isToken(child) && child.value === ':');
      if (colon === -1) {
        return parenValue(children, fields?.keepsParens !== undefined);
      }
      return collection([
        collectionEntry(
          mapKeyValue(requireValue(children.find(isScssValue))),
          requireValueSlot(children.find((child, index) => index > colon && isScssValueSlotValue(child)))
        ),
        ...children.filter(isCollectionEntry)
      ]);
    }
  );

  /*
   * Sass's empty `()` is the empty list (Dart Sass: `list.separator(())` is
   * `space`), which a map function also takes as the empty map. It is the empty
   * curly list `.jess` spells `{}`, its span recording the authored `()`
   * (owner 2026-10-23: *"a Sass empty `()` would be `{}` (whilst storing the
   * raw, so that Sass functions still work"*).
   */
  const EmptyList = node<Block>(
    'EmptyList',
    noTrivia(sequence(
      literal('('),
      optional(valueTrivia),
      literal(')')
    )),
    (_children, _fields, span) => withSourceSpan(emptyParenList(), span)
  );

  /*
     * Identifier/function values share the same glued opener. Parse it once, then
     * route the owned token to the dedicated URL, generic function, or keyword /
     * identifier-led interpolation branch without reparsing the identifier.
     *
     * SCSS adds the `@use` namespace qualifier to the SAME opener rather than a
     * sibling arm that would restart from `Identifier`: `ns.fn(` and `ns.$var`
     * are glued (`ns . fn(` is not one member), so the qualifier is part of the
     * routed token and the branch is still decided by the token's own suffix.
     * A bare `ns.name` with neither `(` nor `$` is deliberately NOT admitted:
     * it is not a Sass member form, and admitting it would silently reinterpret
     * plain identifier-dot-identifier value text as a namespace read.
     * `token(...)` collapses every arm to one string, so the unequal arm widths
     * here are never indexed positionally.
     */
  const identOrFunction = token(noTrivia(choice(
    sequence(g.Identifier, literal('.'), literal('$'), scssVarName),
    sequence(g.Identifier, literal('.'), g.Identifier, literal('(')),
    sequence(g.Identifier, optional(literal('('))),
    sequence(g.CustomPropertyToken, optional(literal('(')))
  )));
  const UrlFunction = node<ValueNode>(
    'Url',
    sequence(
      routed(),
      noTrivia(sequence(
        optional(choice(
          g.Quoted,
          g.InterpolatedUrlValue,
          plainUrlChunk
        )),
        literal(')')
      ))
    ),
    (children) => {
      if (children.length === 2) {
        if (requireToken(children[0]).value.toLowerCase() !== 'url(' || requireToken(children[1]).value !== ')') {
          throw new TypeError('SCSS URL produced unexpected children.');
        }
        return url(any(''));
      }
      if (children.length !== 3 || requireToken(children[0]).value.toLowerCase() !== 'url(' || requireToken(children[2]).value !== ')') {
        throw new TypeError('SCSS URL produced unexpected children.');
      }
      const body = children[1];
      return url(isScssValue(body) ? body : any(requireToken(body).value));
    }
  );

  /**
   * A call's arguments are `;` groups of comma-separated arguments: a group may
   * be a branch, `condition: value` (ledger P38), and CSS `if()` is a list of
   * them (css-values-5 §8.3). Inside a function a `;` is an ordinary token, not
   * a declaration terminator. A group may be empty (`if()` allows a trailing
   * `;`). The call's reducer reads the `;` among its children.
   *
   * Not css's `BranchRest`/`branchLead` composed, as Less composes them: an
   * SCSS argument's `:` is read once by `CallArgument` for a `$name:` keyword
   * argument and a branch alike, and a comparison shares that operand, so the
   * branch is that argument's reduction (`scssCallArgument`), not a slot css
   * could own. Folding the keyword lane into css's branch slot is the step that
   * would let SCSS compose it.
   */
  const argumentGroup = sequence(
    g.CallArgument,
    many(g.ArgumentPair)
  );
  const argumentSemicolon = noTrivia(sequence(
    literal(';'),
    optional(valueTrivia)
  ));
  const Call = node<FunctionCall | Reference | IfValue>(
    'Call',
    sequence(
      routed(),
      optional(valueTrivia),
      optional(argumentGroup),
      optional(valueTrivia),
      many(sequence(
        argumentSemicolon,
        optional(sequence(
          argumentGroup,
          optional(valueTrivia)
        ))
      )),
      literal(')')
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => reduceScssCall(requireToken(children[0]).value.slice(0, -1), children, 0, span, state)
  );

  /**
   * A CSS `if()` test (css-values-5 §8.3): `media()`, `supports()` or
   * `style()` in an `if()` condition. Its argument is css's (`MediaTestBody`,
   * `SupportsTestBody`, `StyleTestBody`): a media query, a supports condition
   * or a style query, read and written as `.css` reads and writes it, whose
   * values are SCSS values, so a `$name` and a `#{…}` in a `media()` or
   * `supports()` test substitute (owner 2026-10-20: "it's in a 'value
   * position' in the at-rule prelude, so intuitively it can be $bp or ${bp}").
   * Outside an `if()` condition the same names are function calls
   * (`IdentifierOrFunction`).
   *
   * Restated ONLY as the routed shell, as Less restates them: a dialect
   * dispatch routed to the inherited node never hands over its head. An SCSS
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
        g.MediaTestBody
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
        g.SupportsTestBody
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

  /**
   * A style query's `<style-feature>` (css's `StyleFeature` slot): the custom
   * property css's style contents dispatch read, `:`, and its value, a custom
   * property's (owner 2026-10-20, on `style(--theme: ${t})`: "yep, that is
   * correct, it's a custom prop declaration"), so only `#{…}` substitutes and
   * a `$name` is text, as Dart Sass reads it.
   */
  const StyleFeature = node<ValueNode>(
    'StyleFeature',
    sequence(
      routed(),
      optional(sequence(
        literal(':'),
        parser({ trivia: customValueCommentTrivia }, many(g.CustomInnerPart))
      ))
    ),

    /* The name the dispatch read; after it, the `:` and the value's parts, when written. */
    children => styleFeature([
      keyword(requireToken(children[0]).value),
      ...(children.length > 1 ? [customValueFromChildren(children.slice(2))] : [])
    ])
  );

  /**
   * `if()`: `Call` whose `;` groups each lead with a condition (css-values-5
   * §8.3). Only that first argument is read with the parse-state flag that
   * makes `media(`, `supports(` and `style(` CSS tests; a comma argument after
   * it and a branch's value (`CallArgument`) are not conditions. It repeats
   * `Call`'s frame so that no other call pays for the flag: clearing it for
   * every comma argument instead measured +0.6% marginal instructions on
   * sass-spec.
   */
  const ifArgumentGroup = sequence(
    withCtx(state => enterIfTest(state), g.CallArgument),
    many(g.ArgumentPair)
  );
  const IfCall = node<FunctionCall | Reference | IfValue>(
    'Call',
    sequence(
      routed(),
      optional(valueTrivia),
      optional(ifArgumentGroup),
      optional(valueTrivia),
      many(sequence(
        argumentSemicolon,
        optional(sequence(
          ifArgumentGroup,
          optional(valueTrivia)
        ))
      )),
      literal(')')
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => reduceScssCall(requireToken(children[0]).value.slice(0, -1), children, 0, span, state)
  );

  /*
   * css's `GeneralDelim`: a delim in a `<general-enclosed>` group's rest. In
   * an at-rule prelude SCSS reads its own values there (`--#{$name}` is no
   * delim), and a `:`, which follows an interpolated feature name
   * (`(#{$f}: 1px)`); a CSS `if()` test reads css's delim (`supports(: x)`).
   */
  const GeneralDelim = choice(
    {
      gate: state => isIfTest(state),
      combinator: g.PunctuationValue
    },
    node<ValueNode>(
      'PunctuationValue',
      literal(':'),
      () => any(':')
    )
  );
  const mediaTestOrCall = choice(
    {
      gate: state => isIfTest(state),
      combinator: MediaTest
    },
    Call
  );
  const supportsTestOrCall = choice(
    {
      gate: state => isIfTest(state),
      combinator: SupportsTest
    },
    Call
  );
  const styleTestOrCall = choice(
    {
      gate: state => isIfTest(state),
      combinator: StyleTest
    },
    Call
  );
  const KeywordOrInterpolatedValue = node<ValueNode>(
    'KeywordOrInterpolatedValue',
    sequence(
      routed(),
      many(choice(
        regex(/[-_a-zA-Z0-9\u0080-\uffff]+/),
        g.SassInterpolation
      ))
    ),
    (children) => {
      if (children.some(isInterpolation)) {
        return interpolation(children.flatMap(child => isInterpolation(child)
          ? child.parts
          : [{ lit: requireToken(child).value }]));
      }
      return keywordOrNull(children.map(child => requireToken(child).value).join(''));
    }
  );

  /*
   * `ns.$var` reads the variable `var` of the module `@use` bound to `ns`: the
   * member lookup `.jess` writes `$ns.var`, built as the same declaration-surface
   * chain `.ns.var` (ledger R7). It is not `map-get(ns, $var)`, which would look
   * up the key the variable `$var` holds. The `$` head carries the namespace's
   * span, where a failed read is reported; `raw` keeps the authored bytes.
   */
  const NamespacedVariable = node<Reference>(
    'NamespacedVariable',
    routed(),
    (children, _fields, span) => {
      const raw = requireToken(children[0]).value;
      const dot = raw.indexOf('.');
      return withSourceSpan(reference(
        withSourceSpan(declarationReference('$'), { start: span.start, end: span.start + dot }),
        [lookupStep('member', raw.slice(0, dot)), lookupStep('member', raw.slice(dot + 2))],
        raw
      ), span);
    }
  );

  /*
   * `var(--x,)` — a trailing comma with nothing after it — is `var()` with an
   * EMPTY fallback: css-variables-1 §3 spells the fallback `<declaration-value>?`,
   * so the empty value is well-formed and means "the empty value". Every other
   * dialect accepts it; the generic `Call` argument list has no empty-argument
   * slot, so `var(` alone is routed to a var-specific tail that permits it. The
   * empty fallback lowers to `any('')`, the same node css records for it, so the
   * built call is `var(--x, «empty»)`.
   */
  const VarEmptyFallback = node<ScssArgumentPair>(
    'VarEmptyFallback',
    noTrivia(sequence(
      optional(valueTrivia),
      literal(','),
      optional(valueTrivia)
    )),
    (children) => {
      const separator = children.map(child => requireToken(child).value).join('');
      if (!separator.includes(',')) {
        throw new TypeError('VarEmptyFallback lost its comma.');
      }
      return { separator, value: callArg(any('')) };
    }
  );

  /*
   * A var-specific tail: the SAME argument grammar and reducer as `Call`, plus a
   * single optional trailing empty fallback. Absent that trailing comma the
   * sequence is byte-for-byte `Call`, so `var(--x)` / `var(--x, red)` /
   * `var(--x, var(--y, red))` build the identical `FunctionCall` they always
   * have. The trailing arm is reachable ONLY from the `var(` dispatch key, so a
   * generic `foo(a,)` stays the parse error css also rejects. A fallback is a
   * value, not a keyword argument, so a `:` glued into one is css's delim
   * (`var(--x, a:b)`, the run css builds), which the compile then reports as
   * invalid value punctuation (ledger P48).
   */
  const VarCall = node<FunctionCall | Reference | IfValue>(
    'Call',
    sequence(
      routed(),
      optional(valueTrivia),
      optional(sequence(
        g.CallArgument,
        many(g.ArgumentPair)
      )),
      optional(VarEmptyFallback),
      optional(valueTrivia),
      literal(')')
    ),
    children => reduceScssCall(requireToken(children[0]).value.slice(0, -1), children, 0)
  );

  /**
   * The bare dashed ident a dispatch routed keeps css's `CustomPropertyValue`
   * node, and SCSS adds glued chunks and `#{…}` to it: a hole makes the whole name
   * one interpolation, so `var(--#{$prefix}color)` reads one identifier, as Sass
   * reads it, not `--` and a value after it.
   */
  const RoutedCustomPropertyValue = node<ValueNode>(
    'CustomPropertyValue',
    sequence(
      routed(),
      g.customPropertyNameRest
    ),
    (children) => {
      if (!children.some(isInterpolation)) {
        return keyword(requireToken(children[0]).value);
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
   * A namespaced CALL keeps its authored callee path in the `FunctionCall` name
   * (`color.mix`). That is the lossless store: the parser cannot know whether a
   * qualifier names a built-in `sass:` module or a `@use`d file, and splitting
   * it into a typed namespace base would both invent that fact and require the
   * arguments to be re-serialized into a Reference `raw`. Resolution derives the
   * split; the grammar records the bytes.
   */
  const IdentifierOrFunction = dispatch(
    identOrFunction,
    caseInsensitive('url(', UrlFunction),

    /*
     * A call that is not a math function, `var()` included, and an
     * interpolation, read their arguments as plain values again: a group in
     * them drops its parens inside a calculation too (`calc(1px + foo((10px)))`
     * is `foo(10px)`, as Dart Sass writes it).
     */
    caseInsensitive('var(', withCtx(state => leaveCalculation(state), VarCall)),

    /* An `if()` call's conditions are CSS `if()` conditions, where these three names are CSS tests. */
    caseInsensitive('if(', IfCall),

    /* `sass(…)` holds a Sass expression, not a condition (Dart Sass reads it so); its calls are calls. */
    when('sass(', withCtx(state => leaveIfTest(state), Call)),

    /*
     * A math function's arguments are a Sass calculation, where a group around
     * one value keeps its parens as Dart Sass writes it (`parenValue`).
     */
    caseInsensitive(CSS_MATH_FUNCTION_OPENERS, withCtx(state => enterCalculation(state), Call)),
    caseInsensitive('media(', mediaTestOrCall),
    caseInsensitive('supports(', supportsTestOrCall),
    caseInsensitive('style(', styleTestOrCall),

    /*
     * A trailing escaped paren is a value keyword, not a call: `\(` and `a\(` are
     * escaped code points (css-syntax-3 4.3.7). This more-specific suffix arm
     * wins over the generic `(` arm, which cannot tell an escaped paren from a
     * real one. (`\\(` — an escaped backslash then a real paren — is not valid
     * CSS, so the parity blind spot has no reachable input.)
     */
    when(endsWith('\\('), KeywordOrInterpolatedValue),
    when(endsWith('('), withCtx(state => leaveCalculation(state), Call)),
    when(startsWith('--'), RoutedCustomPropertyValue),
    when(matches(/\.\$/), NamespacedVariable),
    otherwise(KeywordOrInterpolatedValue)
  );

  /**
   * `&` in a value is Sass's parent selector, the selector of the rule it is in
   * (a SassScript primary expression, as in `selector-append(&, "-b")`): the
   * lookup the evaluator answers with that selector, or `null` outside a rule.
   */
  const ParentSelector = node<Lookup>(
    'ParentSelector',
    literal('&'),
    (_children, _fields, span) => withSourceSpan(parentSelectorReference(), span)
  );

  /*
   * A bare `#{…}` is already owned by `InterpolatedValue`: its
   * trailing `many` matches zero chunks, so an interpolation with no following
   * identifier reduces to the identical `Interpolation` value. A standalone
   * `SassInterpolation` arm after it is therefore unreachable.
   */
  const ValueAtom = choice(
    g.Quoted,
    withCtx(state => leaveCalculation(state), g.InterpolatedValue),
    g.VariableReference,
    g.Color,
    g.Dimension,
    g.UnicodeRange,

    /*
     * A node so this arm always publishes one: a dispatch can't show that, and
     * the rung directly above opens its frame late only when its corner does.
     */
    node<ValueNode>('ValueAtom', IdentifierOrFunction, children => requireValue(children[0])),
    g.MapOrGroup,
    g.EmptyList,
    g.Paren,
    g.Square,
    ParentSelector
  ) as Combinator<ValueNode>;

  /*
   * Signed numerics are one Dimension leaf. Unary signs only own a variable or
   * paren operand here, so `-2px` does not acquire an unnecessary Operation.
   * The sign may have trailing whitespace (`- $x`, `+ ($x)`), but it must be
   * at the current expression start: `1 -2` is still a space-list boundary.
   */
  const MathUnary = choice(

    /*
     * `not` is a PREFIX UNARY OPERATOR, and this arm goes FIRST so `not(0)`
     * never reaches `IdentifierOrFunction`: there is no `not()` function to
     * reach, which is why dart-sass answers `not(0)` and `not (0)` alike —
     * the parens are the operand's GROUPING, not a call's argument list.
     *
     * It sits at the unary rung because that is where dart-sass binds it:
     * `not 1px + 1px` is `(not 1px) + 1px` (measured: `false1px`), so `not`
     * takes an operand tighter than a sum, and the recursion is what carries
     * `not not 0`.
     */
    node<ValueNode>(
      'MathUnary',
      noTrivia(sequence(g.LogicalNot, optional(valueTrivia), g.MathUnary)),
      mathUnary
    ),
    node<ValueNode>(
      'MathUnary',
      noTrivia(sequence(regex(/-(?=[ \t\n\r\f]*[\$(])/), optional(space), g.ValueAtom)),
      mathUnary
    ),
    node<ValueNode>(
      'MathUnary',
      noTrivia(sequence(regex(/\+(?=[ \t\n\r\f]*[\$(])/), optional(space), g.ValueAtom)),
      mathUnary
    ),
    g.ValueAtom
  ) as Combinator<ValueNode>;

  /*
   * Parenthesized SCSS arithmetic has the normal product-before-sum precedence,
   * including slash division. At top level slash remains a Sass slash-list
   * separator, so the top-level product intentionally excludes it below.
   */
  /*
   * An operator with its padding is a fact that carries where it is written, so
   * the fold can place each operation, and an error in it, at its operator.
   */
  const MathProductOperator = node<MathOperatorFact>('MathProductOperator', noTrivia(productOperator), mathOperatorFact);
  const MathTopProductOperator = node<MathOperatorFact>('MathTopProductOperator', noTrivia(topProductOperator), mathOperatorFact);
  const MathSumOperator = node<MathOperatorFact>('MathSumOperator', sumOperator, mathOperatorFact);
  const MathProduct = noTrivia(node<ValueNode>(
    'MathProduct',
    sequence(
      g.MathUnary,
      many(sequence(
        g.MathProductOperator,
        g.MathUnary
      ))
    ),
    scssFoldOperation,
    { collapse: true }
  ));
  const MathSum = noTrivia(node<ValueNode>(
    'MathSum',
    sequence(
      g.MathProduct,
      many(sequence(
        g.MathSumOperator,
        g.MathProduct
      ))
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => scssSum(children, span, state),
    { collapse: true }
  ));
  const MathTopProduct = noTrivia(node<ValueNode>(
    'MathTopProduct',
    sequence(
      g.MathUnary,
      many(sequence(
        g.MathTopProductOperator,
        g.MathUnary
      ))
    ),
    scssFoldOperation,
    { collapse: true }
  ));
  const MathTopSum = noTrivia(node<ValueNode>(
    'MathTopSum',
    sequence(
      g.MathTopProduct,
      many(sequence(
        g.MathSumOperator,
        g.MathTopProduct
      ))
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => scssSum(children, span, state),
    { collapse: true }
  ));

  /*
   * `and` / `or` in VALUE position (§4.5.5). They are NATIVE operators that
   * return an OPERAND and short-circuit — `0 and 1` is `1`, `false or 2` is `2`
   * — never a `Bool` and never a function call, since an argument list would be
   * evaluated before dispatch and `false and (1px + 1em)` must not raise.
   *
   * The rung is chosen by measurement, not convention. `1 2 and 3 4` renders
   * `1 3 4` in dart-sass, so the operands are single terms and the RESULT is one
   * item of the surrounding space list — the logical rungs therefore sit between
   * `MathTopSum` and the list built by `ValueTerm`, not above the list.
   * Precedence within them is conventional (§3.4): `not` > `and` > `or`, matching
   * `1 or 2 and 3` -> `1` and `2 and 3 * 4` -> `12`.
   */
  /*
   * In a CSS `if()` condition `and` / `or` are the condition's own keywords
   * (css-values-5 §8.3), any case, and written as authored (ledger P38, J20):
   * there the keyword reduces to the authored word ({@link conditionWord}),
   * which {@link foldLogicalOperation} keeps. Anywhere else it is Sass's
   * operator. Gated on the parse state, so no other value reads its spelling.
   */
  const ConditionAnd = node<ConditionWord>(
    'ConditionAnd',
    g.LogicalAnd,
    children => conditionWord(children)
  );
  const ConditionOr = node<ConditionWord>(
    'ConditionOr',
    g.LogicalOr,
    children => conditionWord(children)
  );

  /*
   * `==`, `!=` and the relational operators read as this rung's operators, so an
   * ordinary value pays one failed match and no frame. The reducer gives them the
   * precedence Sass does: tighter than `and`, with `==` and `!=` looser than `<`
   * (https://sass-lang.com/documentation/operators/#order-of-operations).
   */
  const comparisonOperator = regex(/==|!=|[<>]=?/);

  /** A comparison's operator with its span, the error's site: only a comparison reduces this. */
  const ComparisonOperator = node<ComparisonWord>(
    'ComparisonOperator',
    comparisonOperator,
    (children, _fields, span) => ({ conditionWord: requireToken(children[0]).value, at: span })
  );
  const ValueLogicalAnd = noTrivia(node<ValueNode>(
    'ValueLogicalAnd',
    sequence(
      g.MathTopSum,
      many(sequence(
        productPad,
        choice(
          {
            gate: state => isIfTest(state),
            combinator: ConditionAnd
          },
          g.LogicalAnd,
          g.ComparisonOperator
        ),
        productPad,
        g.MathTopSum
      ))
    ),
    children => foldLogicalOperation(children),
    { collapse: true }
  ));
  const ValueLogicalOr = noTrivia(node<ValueNode>(
    'ValueLogicalOr',
    sequence(
      g.ValueLogicalAnd,
      many(sequence(
        valueTrivia,
        choice(
          {
            gate: state => isIfTest(state),
            combinator: ConditionOr
          },
          g.LogicalOr
        ),
        valueTrivia,
        g.ValueLogicalAnd
      ))
    ),
    children => foldLogicalOperation(children),
    { collapse: true }
  ));

  /**
   * A delim SCSS gives no meaning, as the component css builds for it: the
   * `Any` its `PunctuationValue` reduces to (ledger N18). Private: a dialect
   * override of `PunctuationValue` itself would narrow every css rule that
   * reaches the css value atom.
   */
  const punctuationDelim = node<ValueNode>(
    'PunctuationValue',
    delimRun,
    children => any(requireToken(children[0]).value)
  );

  const gluedPunctuationDelim = node<ValueNode>(
    'PunctuationValue',
    gluedDelim,
    children => any(requireToken(children[0]).value)
  );

  /** A delim component and the operand glued after it (`a=b`'s `=b`). */
  const delimValue = sequence(
    punctuationDelim,
    optional(g.ValueLogicalOr)
  );

  /** A `.` glued on both sides, and the operand after it (`a.b`'s `.b`). */
  const dotDelim = node<ValueNode>(
    'PunctuationValue',
    gluedDot,
    children => any(requireToken(children[0]).value)
  );
  const dotValue = sequence(
    dotDelim,
    g.ValueLogicalOr
  );

  /*
   * One boundary of a space list: padding then an operand or a delim, a slash
   * group, or a delim glued to what precedes it (a `.` only glued on both
   * sides). A delim is a component of the list like any other (`x: a=b c`,
   * `foo(a = b)`, `f(a.b)`), so its padding is the list's own and the tree is
   * css's flat run.
   */
  const ValueTail = node<ScssValueTail>(
    'ValueTail',
    choice(
      sequence(
        valueTrivia,
        choice(
          g.ValueLogicalOr,
          delimValue
        )
      ),
      sequence(
        optional(space),
        literal('/'),
        optional(space),
        g.ValueLogicalOr
      ),
      delimValue,
      dotValue
    ),
    children => scssValueTail(children)
  );
  const ValueTerm = noTrivia(node<ValueSlot>(
    'ValueTerm',
    sequence(g.ValueLogicalOr, many(ValueTail)),
    scssSlashGroupedTerm,
    { collapse: true }
  ));

  /*
   * What may open an argument and is no value: a comparison with nothing before it
   * (`type(<length>)`), or the opener of a selector (`.a`, `:b`, `::c`, `*`, `%d`,
   * `#foo`, `> e`). The bytes after a glued `li:` read as a value before they read as
   * a selector (`li:not(.a) { … }`), and a call that cannot hold them commits the
   * parse. Dart Sass stops on these in a value that is one; here it parses and the
   * compile reports the punctuation (ledger P48).
   */
  const argumentDelim = regex(/[<>+~]=?|::?|\.(?![0-9])|\*|%|#[-_a-zA-Z0-9]*[g-zG-Z_-][-_a-zA-Z0-9]*/);

  /** A spread argument's `...`: its span is the one a call that cannot read the argument reports. */
  const SpreadMark = node<ScssSpreadMark>(
    'SpreadMark',
    literal('...'),
    (_children, _fields, span) => ({ spreadAt: span })
  );

  /** The padding between a call argument's parts: labelled, so a run can tell it from a delim. */
  const ArgumentGap = node<ScssArgumentGap>(
    'ArgumentGap',
    valueTrivia,
    children => ({ gap: requireToken(children[0]).value })
  );

  /**
   * A call argument: an operand, then a comparison or a keyword argument's
   * `:` and the operand after it. A comparison operator with no operand on
   * one side compares nothing — glued before the first operand, or last
   * before the `)` or `,` that ends the argument: it is the CSS delim it is,
   * so `type(<length>)` (the `attr()` type) is the run css builds, `<`,
   * `length`, `>` (ledger P45). Both are terminals: a choice whose arms are
   * the value rules costs the interpreter build an exponential analysis.
   *
   * `!important` is an argument as well (`if($e, !important, null)`), the one place
   * it is a value: elsewhere it is the declaration's marker.
   */
  const CallArgument = node<ScssCallArg>(
    'CallArgument',
    choice(g.Important, noTrivia(sequence(
      choice(
        g.ValueTerm,
        sequence(
          argumentDelim,
          optional(g.ArgumentGap),
          optional(g.ValueTerm)
        )
      ),
      optional(regex(/[<>]=?(?=[ \t\n\r\f]*[),])/)),
      optional(sequence(
        optional(g.ArgumentGap),
        choice(
          g.SpreadMark,
          sequence(
            choice(
              comparisonOperator,
              literal(':')
            ),
            optional(g.ArgumentGap),

            /*
             * A branch's value may be empty (`if(else:)`, css-values-5 §8.3
             * `<declaration-value>?`); a comparison with nothing after it is the
             * delim run it is (`scssCallArgument`).
             */
            optional(withCtx(state => leaveIfTest(state), g.ValueTerm))
          )
        )
      ))
    ))),
    children => scssCallArgument(children)
  );

  /**
   * A declaration value's comma item: its space list, then a `:` glued on both
   * sides and the next list (`filter: progid:DX.Microsoft.f()`), the css run of
   * component values (ledger N18). Labelled as the css rung it is; a lone space
   * list is that list, with no node of its own.
   */
  const valueSequence = noTrivia(node<ValueSlot>(
    'ValueSequence',
    sequence(
      g.ValueTerm,
      many(sequence(
        gluedPunctuationDelim,
        g.ValueTerm
      ))
    ),
    children => gluedRun(children),
    { collapse: true }
  ));

  /**
   * A `/` or `*` with nothing on its left: a punctuation-led value (ledger
   * P33), as in Less. It is recognized so the error sits on the value it
   * leads; the rest is read as custom-property parts and kept as written, and
   * the parse carries on (P45). A comment opener never matches. The rest stops
   * at a `{`: a block there belongs to a nested rule (`a:hover, * { … }`).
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

  /*
   * A comma and the list item after it. A block comment before the comma is
   * trivia (`( $a /* c *\/ , $b )`), as css reads it there: the document
   * trivia names only whitespace and `//`, so the pair spells it, and the
   * separator starts at the comma.
   */
  const ValuePair = node<ScssValuePair>(
    'ValuePair',
    noTrivia(sequence(
      optional(valueTrivia),
      literal(','),
      optional(valueTrivia),
      choice(
        valueSequence,
        LeadingSeparatorValue
      )
    )),
    (children) => {
      const separator = children.slice(0, -1).map(child => requireToken(child).value);
      const comma = separator.indexOf(',');
      if (comma === -1) {
        throw new TypeError('ValuePair lost its comma.');
      }
      return { separator: separator.slice(comma).join(''), value: requireValueSlot(children[children.length - 1]) };
    }
  );

  /*
   * An argument comma admits padding BEFORE it, so `f(c , d)` and
   * `f(c /* z *\/, d)` are plain padded separators. Unlike `ValuePair`'s, the
   * separator keeps the authored bytes in authored order, so an argument list
   * that carried no leading pad records exactly what it recorded before.
   */
  const ArgumentPair = node<ScssArgumentPair>(
    'ArgumentPair',
    noTrivia(sequence(
      optional(valueTrivia),
      literal(','),
      optional(valueTrivia),
      g.CallArgument
    )),
    (children) => {
      const value = children[children.length - 1];
      const separator = children.slice(0, -1).map(child => requireToken(child).value).join('');
      if (!separator.includes(',')) {
        throw new TypeError('ArgumentPair lost its comma.');
      }
      return { separator, value: requireScssCallArg(value) };
    }
  );
  const Value = node<ValueSlot>(
    'Value',
    sequence(
      valueSequence,
      many(g.ValuePair)
    ),
    (children) => {
      const first = requireValueSlot(children[0]);
      if (children.length === 1) {
        return first;
      }
      const pairs: ScssValuePair[] = [];
      for (let index = 1; index < children.length; index += 1) {
        const child = children[index];
        if (!isScssValuePair(child)) {
          throw new TypeError('SCSS value produced a non-list child.');
        }
        pairs.push(child);
      }
      const result = list(
        [first, ...pairs.map(pair => pair.value)],
        ','
      );
      return withValueLayout(
        result,
        pairs.map(pair => pair.separator)
      );
    }
  );

  /**
   * A declaration's or a variable's value, which may be a punctuation-led value
   * (ledger P33); after a comma `ValuePair` reads one in any value (a Sass
   * list, `#{…}`). A `var()` fallback is not a `Value`, so its leading `/`
   * stays css's (css-variables-1 §2). Valid input never reaches the arm.
   */
  const statementValue = choice(
    g.Value,
    LeadingSeparatorValue
  );
  const VariableDeclaration = node<VariableDeclaration>(
    'VariableDeclaration',
    sequence(
      not(reservedVarHead),
      scssVarSigilName,
      literal(':'),
      statementValue,
      optional(choice(
        literal('!default'),
        literal('!global')
      )),
      optional(literal(';'))
    ),
    (children) => {
      /* The modifier is the slot after the value (absent: `null`, or `undefined` at
       * the end of input); a quoted `"!global"` is the value. */
      const modifier = children[4] === null || children[4] === undefined ? null : requireToken(children[4]).value;

      /* `!default` tests the live binding as of its own line (`$foo?:`), so a
       * later assignment does not make it a no-op (R6 §D.4a). `!global` is `:=` on
       * the reference as written (ledger R6), so it reassigns the live binding the
       * SCSS `$a` reads see. */
      const write = modifier === '!default'
        ? { mode: 'if-absent' as const, scope: 'live' as const }
        : modifier === '!global'
          ? { mode: 'reassign' as const, scope: 'live' as const }
          : { mode: 'declare' as const };
      return variableDeclaration(
        requireToken(children[1]).value,
        requireValueSlot(children[3]),
        write
      );
    }
  );

  /*
   * Declaration names are one of the few canonical AST fields that already
   * carries typed interpolation (`string | Interpolation`). Keep the `#{…}` segments
   * structural here instead of accepting the whole name as an opaque token.
   * The production requires an interpolation atom, so ordinary CSS properties
   * remain on the compact shared CSS terminal below.
   */
  const propertyNameChunk = regex(/(?:[-_a-zA-Z0-9\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))+/);

  /**
   * The custom-property token, overridden for `#{…}`: a bare `--` is a name only
   * when a hole is written straight after it (`--#{$prefix}x`), because a hole can
   * supply the name the token otherwise has to spell. css-variables-1 §2 reserves
   * `--` on its own, so `--;` stays unmatched.
   */
  const CustomPropertyToken = regex(/--(?:(?:[-_a-zA-Z0-9\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))+|(?=#\{))/);
  const InterpolatedProperty = node<Interpolation>(
    'InterpolatedProperty',
    sequence(
      optional(literal('*')),
      many(propertyNameChunk),
      g.SassInterpolation,
      many(choice(
        propertyNameChunk,
        g.SassInterpolation
      ))
    ),
    (children) => {
      const parts: Interpolation['parts'] = [];
      for (const child of children) {
        if (isInterpolation(child)) {
          parts.push(...child.parts);
        } else {
          appendInterpolationLiteral(
            parts,
            requireToken(child).value
          );
        }
      }
      return interpolation(parts);
    }
  );

  /*
   * A custom property is plain CSS in every dialect, so SCSS composes the same
   * recognition the CSS base does rather than routing `--x` through the ordinary
   * property terminal (which is a CSS ident and cannot start with `--`). The name
   * opens on the custom-property token, then takes any glued chunks and `#{…}`:
   * `--x-#{$a}b`, `--#{$a}#{$b}`. A gap ends the name, so the repetition clears the
   * trivia a rule reference restores.
   */
  const customPropertyNameRest = noTrivia(many(choice(
    propertyNameChunk,
    g.SassInterpolation
  )));

  /**
   * A custom property's name in a declaration, `--a` or `--#{$prefix}a`: a plain
   * string, or one interpolation when a hole stands in it.
   */
  const CustomPropertyName = node<string | Interpolation>(
    'CustomPropertyName',
    noTrivia(sequence(
      g.CustomPropertyToken,
      g.customPropertyNameRest
    )),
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
   * whose only structure is balanced groups, strings, comments — and, in SCSS,
   * `#{…}`. Sass does not evaluate a custom-property value, so every other byte
   * stays literal text. Delimiters recurse as grammar children rather than being
   * captured as one opaque span, so an inner `;` or `}` cannot end the
   * declaration and an inner `#{…}` still reduces to a typed segment.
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
  const CustomInnerPart: Combinator<unknown> = choice(
    g.SassInterpolation,
    g.CustomInnerContent,
    g.CustomSingleQuoted,
    g.CustomDoubleQuoted,
    g.CustomGroup
  );
  const CustomPart: Combinator<unknown> = choice(
    g.SassInterpolation,
    g.CustomOuterContent,
    g.CustomSingleQuoted,
    g.CustomDoubleQuoted,
    g.CustomGroup
  );

  /*
   * The value runs under comment-only trivia, and its node takes the comments
   * written after its last part as trailing trivia: a comment written last
   * (`--x: red /* c *\/;`, `--x: /* c *\/;`) is inside the value's span and is
   * replayed in place (ledger F12), as a comment written first is. SCSS block
   * comments are not ambient trivia, so the value claims them itself.
   */
  const CustomValue = parser(
    { trivia: customValueCommentTrivia },
    node<ValueNode>(
      'CustomValue',
      many(g.CustomPart),
      (children, _fields, span) => withSourceSpan(customValueFromChildren(children), span),
      { trailingTrivia: true }
    )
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
      g.CustomPropertyName,
      parser({ trivia: customValueGapTrivia }, sequence(literal(':'), g.CustomValue)),
      optional(g.Important),
      optional(literal(';'))
    ),
    (children) => {
      const name = children[0];
      if (typeof name !== 'string' && !isInterpolation(name)) {
        throw new TypeError('SCSS grammar produced a custom declaration without a name.');
      }

      /*
       * An interpolated custom-property name is itself a ValueNode, so read the
       * value from its fixed position after the colon rather than by shape.
       */
      const value = children[2];
      if (!isScssValue(value)) {
        throw new TypeError('SCSS grammar produced an incomplete custom declaration.');
      }
      return decl(
        name,
        valueSlot(value),
        null,
        children.includes(true)
      );
    }
  );

  /** A declaration's value and its `!important`, the part both colon arms of `Declaration` share. */
  const declarationTail = sequence(
    statementValue,
    optional(g.Important)
  );

  /**
   * `name: value`, with an optional priority, or a custom property. The colon decides
   * what may stand after the value. A colon before the start of a pseudo's name
   * (`x:f() .b { … }`) may open a selector, so a value followed by a combinator or the
   * start of a simple selector leaves this rule and the statement reads as a rule, as
   * Sass reads it; any other colon only gives way to a block or a comma (ledger P54).
   */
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
         *
         * The declaration-vs-nested-rule decision is the zero-width guard that
         * closes each arm, and the colon picks the arm.
         *
         * CSS reaches the decision with two facts: `not(literal('{'))` inside
         * `Declaration` and a required terminator in `declarationListDeclaration`
         * (`choice(literal(';'), peek(literal('}')))`). SCSS cannot take the
         * terminator wholesale — it deliberately ADMITS unterminated declarations
         * (before a nested at-rule, and with a comment between value and `;`).
         * An unterminated one may not be followed by:
         *   `{` — that block makes this a nested rule (`color:red { … }`), and
         *   `,` — the value stopped part-way through a selector list, the reading
         *         that made `div:hover, .b { … }` match as `div: hover` and
         *         strand `, .b { … }`.
         *
         * A colon before the start of a pseudo's name can also open a selector, so
         * its value may be the first compound of one: past the same two, a
         * combinator or the opener of a simple selector ends the declaration
         * reading too (`li:is(.a) > .b { … }`). Any other colon can never be a
         * pseudo (`x: a~b`, `x:1px`, `x:-1px`), so its declaration stands and the rule
         * after it stays a rule (`.k { x: a~b .n { y: 1 } }`). The two colons
         * are disjoint: a failed arm never reads the value a second time.
         */
        field('statement', sequence(
          choice(
            g.InterpolatedProperty,
            propertyIdentifier
          ),
          choice(
            sequence(
              regex(/:(?!-?[_a-zA-Z\\\u0080-\uffff]|-?#\{|:)/),
              declarationTail,
              not(regex(/[{,]/))
            ),
            sequence(
              regex(/:(?=-?[_a-zA-Z\\\u0080-\uffff]|-?#\{|:)/),
              declarationTail,
              not(regex(/[{,>+~.#:[&*%]/))
            )
          )
        )),
        optional(literal(';'))
      )
    ),
    (children, fields) => {
      /*
       * The custom-property arm is a single completed Declaration child; pass it
       * through so every body that admits a declaration admits a custom property
       * without respelling the arm at each site.
       */
      const custom = children[0];
      if (children.length === 1 && isScssDeclaration(custom)) {
        return custom;
      }
      if (children.length < 3 || children.length > 6) {
        throw new TypeError('SCSS declaration produced unexpected children.');
      }
      const isImportant = children.includes(true);

      /*
       * An interpolated declaration name is itself a ValueNode. The declaration
       * value is the grammar child immediately after its owned colon, rather
       * than the first value-shaped child in the reduction.
       */
      const colon = children.findIndex(child => isToken(child) && child.value === ':');
      const value = colon < 0 ? undefined : children[colon + 1];
      if (value === undefined) {
        throw new TypeError('SCSS declaration requires a value.');
      }
      const name = isInterpolation(children[0]) ? children[0] : requireToken(children[0]).value;
      const node = decl(
        name,
        requireValueSlot(value),
        null,
        isImportant
      );
      const statement = fields?.statement;
      return statement === undefined || Array.isArray(statement)
        ? node
        : withSourceSpan(node, statement.span);
    }
  );

  /*
   * The nested-property form is compile-time property-prefix syntax, not a
   * runtime container. This direct slice admits static or interpolated property
   * names and declaration-only bodies, then lowers the prefix during grammar reduction to
   * the existing ordered Declaration facts the serializer already owns.
   * The legacy CST also accepts variable and namespaced-variable assignments,
   * @if/@each/@for/@while, and comments in
   * this block.
   * Those are deliberately held here: lowering them needs a typed delayed
   * property-prefix placement fact, not a synthetic container. Recursive
   * nested properties and @extend are not legacy body forms, so this
   * grammar does not create extensions for them either.
   */
  const NestedPropertyMember = node<CollectionEntry>(
    'NestedPropertyMember',
    sequence(
      choice(
        g.InterpolatedProperty,
        propertyIdentifier
      ),
      literal(':'),
      g.Value,
      optional(literal(';'))
    ),
    children => collectionEntry(
      isInterpolation(children[0]) ? children[0] : keyword(requireToken(children[0]).value),
      requireValueSlot(children[2]),
      null,
      false
    )
  );

  /*
   * Cheap zero-width gate so an ordinary declaration (`color: red;`) does not
   * speculatively parse its full value as a nested-property own-value, fail the
   * required block `{`, and backtrack a whole value re-parse before
   * `Declaration` re-parses it. A nested property always opens a block
   * `{` before the statement terminates; this single `not` fails (skipping the
   * arm) only when a `;`/`}` is reachable through non-brace bytes first, i.e.
   * the statement ends before any `{`. `[^{};]` halts at an interpolation's `{`
   * too, so a `#{…}`-bearing declaration still enters (unchanged), and a real
   * nested property is never skipped (its block or own-value `#{` `{` always
   * precedes any terminator). Single `not` is a predicate — it emits no child,
   * so the positional reducer below is unaffected.
   */
  /*
   * NECESSARY but not SUFFICIENT fast reject. Every nested property opens a `{`
   * before its statement terminates, so this single zero-width `not` skips the
   * arm whenever a `;`/`}` is reachable through non-brace bytes first. Every
   * nested RULE satisfies it too, which is why it cannot decide the arm alone —
   * `nestedPropertyColon` supplies the sufficient half.
   *
   * It is the FAST REJECT that keeps this arm off the ordinary-declaration hot
   * path. Deleting it costs ~70% on a declaration-only corpus, because every
   * `color: red;` then speculatively parses its whole value before failing on
   * the absent `{` and handing the same bytes to `Declaration` to re-parse.
   */
  const directNestedPropertyAhead = not(regex(/[^{};]*[;}]/));

  /*
   * The SUFFICIENT half, and the reason this arm no longer pre-empts the CSS
   * declaration-vs-rule decision. A pseudo-class colon is ADJACENT to its name
   * (`div:hover`), so a colon followed by whitespace — or by the block itself
   * (`font: { … }`) — cannot begin a pseudo-class and is unambiguously a nested
   * property. A colon with no space is a pseudo-class candidate and is left to
   * the CSS path, which yields the Ruleset it should.
   */
  const nestedPropertyColon = regex(/:(?=[ \t\n\r\f]|\{)/);

  /*
   * A nested property is an ADDITION layered after the CSS declaration-vs-rule
   * decision, never an override of it. CSS already decides this correctly:
   * `Declaration` carries `not(literal('{'))`, so an ident-colon construct that
   * is followed by a block falls through to `Ruleset`. SCSS only has to say
   * which of those blocks is a nested property instead.
   *
   * The discriminator is the SPACE after the colon. A pseudo-class colon is
   * adjacent to its name (`div:hover`), so a colon followed by whitespace — or
   * by the block itself (`font: { … }`) — cannot begin a pseudo-class and is
   * unambiguously a nested property. `div:hover, span { … }` has no space and
   * is therefore left to the CSS path, which yields the Ruleset it should.
   *
   * This replaces a `not(regex(/[^{};]*[;}]/))` lookahead that ran BEFORE the
   * declaration arm and pre-empted it. That gate asked only "is there a `{`
   * before any `;`/`}`", which is true of every nested rule as well, so SCSS
   * silently turned `div:hover, span { … }` into a Declaration named `div` that
   * swallowed the block.
   */
  const NestedPropertyDeclaration = node<Declaration>(
    'NestedPropertyDeclaration',
    sequence(
      directNestedPropertyAhead,

      /* Statement span, terminator excluded — see `Declaration`. */
      field('statement', sequence(
        choice(
          g.InterpolatedProperty,
          propertyIdentifier
        ),
        nestedPropertyColon,
        optional(g.Value),
        literal('{'),
        many(g.NestedPropertyMember),
        literal('}'),
        optional(g.Important)
      )),
      optional(literal(';'))
    ),
    (children, fields) => {
      const prefix = isInterpolation(children[0]) ? children[0] : requireToken(children[0]).value;
      const open = children.findIndex(child => isToken(child) && child.value === '{');
      const close = children.findIndex((child, index) => index > open && isToken(child) && child.value === '}');
      if (open < 0 || close < 0) {
        throw new TypeError('SCSS nested property lost its block delimiters.');
      }
      const ownValue = open > 2 && isScssValueSlotValue(children[2]) ? children[2] : null;
      const ownImportant = children.includes(true);
      if (ownImportant && ownValue === null) {
        throw new TypeError('SCSS nested property cannot apply !important without an own declaration value.');
      }

      /*
       * The leaf entries stay LEAF-ONLY-keyed CollectionEntries inside a
       * structural NestedPropertyBlock. Hyphenation and own-value placement
       * move to the serializer; the block's own value (when present) rides on
       * `base`.
       */
      const entries: CollectionEntry[] = [];
      for (let index = open + 1; index < close; index++) {
        const child = children[index];
        if (isCollectionEntry(child)) {
          entries.push(child);
        } else {
          throw new TypeError('SCSS nested property produced a non-entry child.');
        }
      }
      const node = decl(
        prefix,
        nestedPropertyBlock(entries, ownValue ?? undefined),
        null,
        ownValue === null ? false : ownImportant
      );
      const statement = fields?.statement;
      return statement === undefined || Array.isArray(statement)
        ? node
        : withSourceSpan(node, statement.span);
    }
  );
  const ImportUrl = node<Url>(
    'ImportUrl',

    /*
     * SCSS accepts an empty CSS URL target. Keep that fact explicit
     * rather than treating it as a generic call or a text fallback. The only
     * newly admitted shape here is `url()`; quoted, static unquoted, and
     * interpolation-bearing targets remain their existing structural arms.
     */
    sequence(
      g.UrlOpen,
      optional(choice(
        g.Quoted,
        plainUrlChunk
      )),
      literal(')')
    ),
    (children) => {
      /*
       * Parseman omits an unmatched optional from `children`, leaving the
       * closing delimiter at index 1 for exactly `url()`.
       */
      if (children.length === 2) {
        return url(any(''));
      }
      const body = children[1];
      return url(isQuoted(body) || isInterpolation(body) ? body : any(requireToken(body).value));
    }
  );

  /*
   * This remains a deliberately bounded CSS-import tail. Every admitted part
   * has an existing lossless ValueNode representation: `layer`/`layer(name)`,
   * the structural `supports(<supports-condition>)` form, and one media type.
   * Media-query structure, general-enclosed supports, dynamic terms, and
   * multi-item imports still need their own typed reductions rather than a
   * generic value or authored-text fallback.
   */
  const ImportLayer = node<ValueNode>(
    'ImportLayer',
    choice(
      noTrivia(sequence(
        caseInsensitiveWord('layer'),
        literal('('),
        g.Keyword,
        literal(')')
      )),
      noTrivia(sequence(
        caseInsensitiveWord('layer'),
        not(literal('('))
      ))
    ),
    children => children.length === 1
      ? keyword(requireToken(children[0]).value)
      : funcCall(
          requireToken(children[0]).value,
          [requireValue(children[2])]
        )
  );

  /*
   * In an import condition, CSS permits a single declaration without the
   * parentheses required by a general <supports-condition>
   * (`supports(display: grid)`), and it is written without them, as `.css`
   * writes it (ledger P38: CSS comes out as `.css` writes it). Its name is the
   * one an `@supports` feature reads (`QueryFeatureName`), so it takes `#{…}`
   * (`supports(#{$p}: grid)`); a starred name (`*zoom`) is the property
   * identifier's, as it always was.
   */
  const ImportDeclaration = node<ValueNode>(
    'ImportDeclaration',
    sequence(
      choice(
        g.QueryFeatureName,
        propertyIdentifier
      ),
      literal(':'),
      g.SupportsAtom
    ),
    children => operation(
      ':',
      isToken(children[0]) ? keyword(children[0].value) : queryFeatureNameValue(children[0]),
      requireValue(children[2]),
      false,
      cssBaseMathOutsideParens(':')
    )
  );
  const ImportSupports = node<FunctionCall>(
    'ImportSupports',
    sequence(
      noTrivia(sequence(
        caseInsensitiveWord('supports'),
        literal('(')
      )),

      /*
       * The condition is read as the top of an `@supports` prelude reads it,
       * with no group state, so an identifier operand (`supports(color)`) and
       * a `not` chain (`supports(not (a: b) and (c: d))`) parse (ledger P45)
       * and the compile reports `css/invalid-supports-condition` (owner
       * 2026-10-22). That condition would read `display` in
       * `supports(display: grid)` as an identifier, so the declaration form
       * goes first: its name and `:` decide it, and a name with no `:` after
       * it is the condition's.
       */
      choice(
        g.ImportDeclaration,
        g.SupportsCondition
      ),
      literal(')')
    ),
    children => funcCall(
      requireToken(children[0]).value,
      [requireValue(children[2])]
    )
  );

  /*
   * css-cascade-5 §3.1 spells the import tail as
   * `[ layer | layer(<layer-name>) ]? [ supports(...) ]? <media-query-list>?`,
   * and `<media-query-list>` is the SAME media-queries-4 production a
   * conditional group rule uses. It is one grammar, so it is one family here:
   * the tail's media part is `QueryPrelude`, not a second spelling of it.
   *
   * The seven rules this used to carry (`ImportMediaFeature` through
   * `ImportMediaPrelude`) were a copy of `Query*` taken to omit one arm — the
   * `QueryFunction` recovery branch, which lowers an arbitrary payload to
   * `FunctionCall(Any)`. The copy then drifted away from the thing it was
   * copied from in three ways nobody intended, each NARROWING `@import` below
   * plain CSS: the feature value was `SupportsAtom` (no `<ratio>`, so
   * `@import "a" (aspect-ratio: 16/9)` was rejected while `@media` accepted
   * it), the value-first `<mf-range>` arm was missing (`(100px < width)`), and
   * the comma list was hand-rolled instead of `oneOrMoreSep`. That is the
   * standing brief's case exactly: one differing arm does not license a
   * parallel copy of the frame around it.
   */
  const ImportQualifier = node<ValueNode>(
    'ImportQualifier',
    choice(
      sequence(g.ImportLayer, optional(g.ImportSupports)),
      g.ImportSupports
    ),
    (children) => {
      const values = children.filter(isScssValue);
      if (values.length === 0) {
        throw new TypeError('Import qualifier requires typed facts.');
      }
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );

  /*
   * The ONE thing the import tail does not share with a conditional group's
   * prelude, and the only survivor of the deleted `ImportMedia*` copy.
   *
   * `QueryFunction` is `<general-enclosed>` — media-queries-4 §3.4, any
   * function token plus `<any-value>` — so it matches `supports(anything)`.
   * css-cascade-5 §3.1 puts the `supports()` slot BEFORE `<media-query-list>`
   * positionally, which means a media-query-list in an import tail can never
   * legally begin with `supports(`. Without this boundary a `supports()` whose
   * contents `ImportSupports` rejects does not fail: it falls through to the
   * general-enclosed arm and is silently recovered as `FunctionCall(Any)`.
   * sass-spec `css/plain/import/conditions.hrx`, section
   * `error/supports/declaration/custom_prop/empty` (`@import url("a.css")
   * supports(--a:);`) is exactly that case, and dart-sass rejects it.
   *
   * It is one glued nine-character opener at one call site, not a lookahead
   * over the tail: `noTrivia` keeps `supports (` — which no import route
   * accepts either — out of scope, and every other general-enclosed spelling
   * (`b()`, `b(a !&$…)`, `b(#{$a})`, all accepted by dart-sass) still reaches
   * the shared query family. The opener text is spelled out rather than
   * hoisted because `ImportSupports` needs the same bytes and the macro
   * constraint (GRAMMAR-REVIEW-STANDARD §3) requires literal duplication at
   * each call site.
   */
  const importSupportsOpen = noTrivia(sequence(
    caseInsensitiveWord('supports'),
    literal('(')
  ));

  /*
   * The same positional fact for `layer(`: css-cascade-5 §3.1 puts the
   * `layer()` slot before `<media-query-list>` too, so a `layer(` whose name
   * `ImportLayer` rejects (`layer(#{$name})`, `layer(a b)`) fails rather than
   * being recovered as a `<general-enclosed>` media query term.
   */
  const importLayerOpen = noTrivia(sequence(
    caseInsensitiveWord('layer'),
    literal('(')
  ));
  const ImportTail = node<ValueNode>(
    'ImportTail',
    choice(
      sequence(g.ImportQualifier, optional(g.QueryPrelude)),
      sequence(not(importSupportsOpen), not(importLayerOpen), g.QueryPrelude)
    ),
    (children) => {
      const values = children.filter(isScssValue).flatMap(value =>
        typeof value === 'object' && value !== null && 'type' in value && value.type === 'Sequence'
          ? value.parts
          : [value]);
      if (values.length === 0) {
        throw new TypeError('Import tail requires a typed value.');
      }
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );

  /*
   * There are TWO import nodes and this reducer picks between them, per
   * argument. A plain CSS `@import` — a `.css` file or a URL — is an ordinary
   * `AtRuleStatement`; a Sass partial import is a compile-time `StyleImport`.
   * `importIsCompileTime` is the ONE definition of that split, shared with every
   * other dialect; Sass adds only its own URL rule (`sassImportUrlIsPlainCss`:
   * a protocol-relative or `http(s)://` URL is plain CSS, quoted or in `url()`),
   * which Less does not have. Every input is authored syntax, so nothing about
   * the shape defers to eval.
   *
   * Sass takes a comma-separated list of arguments, each its own import. A
   * postlude can only follow the LAST one — the media query list after it would
   * read any further comma as its own — so it belongs to that argument alone.
   * On the COMPILE-TIME branch it is rejected here rather than carried: a
   * media/layer/supports query describes a linked CSS resource, and a partial's
   * rules are spliced into this document instead.
   */
  const ImportStatement = node<StyleImport | AtRuleStatement | ScssImportListFact>(
    'ImportStatement',
    sequence(
      caseInsensitiveWord('@import'),
      oneOrMoreSep(
        choice(
          g.Quoted,
          g.ImportUrl
        ),
        literal(',')
      ),
      optional(g.ImportTail),
      literal(';')
    ),
    (children, _fields, span) => scssImportStatementFrom(children, span)
  );
  const moduleNamespaceName = regex(/-?[_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*/);
  const UseNamespace = node<string>(
    'UseNamespace',
    sequence(
      caseInsensitiveWord('as'),
      choice(
        literal('*'),
        moduleNamespaceName
      )
    ),
    children => requireToken(children[1]).value
  );

  /*
   * `UseRule ::= '@use' QuotedString AsClause? WithClause?` (Sass spec,
   * `spec/at-rules/use.md`) — the same `QuotedString` terminal `@import` takes
   * (`ImportUrl ::= QuotedString | InterpolatedUrl`, `spec/at-rules/import.md`),
   * i.e. a CSS `<string-token>`, in which `\` always starts an escape
   * (CSS Syntax 3 §4.3.1, consume-a-string-token). A module path therefore has
   * no lexical rules of its own and must reference `g.Quoted` like every other
   * quoted string. What the spec does restrict is the *value*: `QuotedString`,
   * not an interpolated string. That is a semantic restriction, so the reducer
   * below rejects a non-static path — the grammar must still recognize the
   * shape, or an escape-bearing path fails to parse at all.
   */

  /*
   * `UseRule ::= … WithClause?`, `WithClause ::= 'with' '(' … ')'` (Sass spec,
   * `spec/at-rules/use.md`). The configuration is a `key: value` clause with the
   * exact shape of a Sass map literal, so it IS `g.Map` — a second spelling of
   * the map production would be the copy the standing brief forbids. It lands in
   * the shared, generic `options` carrier that `@import (inline)` also uses; a
   * per-dialect `with` field would be one boolean per quirk, one level down.
   * `()` is the empty list (`EmptyList`), not a map.
   */
  const WithClause = node<Collection>(
    'WithClause',
    sequence(
      caseInsensitiveWord('with'),
      choice(
        g.Map,
        g.EmptyList
      )
    ),

    /* An empty `with ()` configures nothing (Dart Sass rejects it; the parse continues, P45). */
    children => isCollection(children[1]) ? children[1] : collection([])
  );
  const UseRule = node<StyleImport | ModuleImport>(
    'UseRule',
    sequence(
      routed(),
      g.Quoted,
      optional(g.UseNamespace),
      optional(WithClause),
      literal(';')
    ),
    (children, _fields, span) => {
      const path = children[1];
      if (!isQuoted(path) || path.interp !== null) {
        throw new TypeError('SCSS @use requires a quoted module path.');
      }
      const namespace = children.find((child): child is string => typeof child === 'string') ?? null;
      const configMap = children.find(isCollection) ?? null;
      const configBindings: VariableDeclaration[] = [];
      if (configMap !== null) {
        for (const entry of configMap.entries) {
          if (entry.type !== 'CollectionEntry') {
            throw new TypeError('SCSS @use with-clause admits only $variable: value entries.');
          }
          const key = entry.key;
          if (isValueSlotArray(key) || key.type !== 'Lookup' || key.kind !== 'var' || typeof key.name !== 'string') {
            throw new TypeError('SCSS @use with-clause requires $variable keys.');
          }
          configBindings.push(variableDeclaration(key.name, entry.value, { mode: 'declare' }));
        }
      }
      if (path.value.startsWith('sass:')) {
        const rewritten = `#sass/${path.value.slice('sass:'.length)}`;
        return withSourceSpan(moduleImport(
          quoted(
            `${path.quote}${rewritten}${path.quote}`,
            rewritten,
            path.quote,
            false
          ),
          'use',
          namespace
        ), span);
      }
      return withSourceSpan(isScriptModulePath(path.value)
        ? moduleImport(
            path,
            'use',
            namespace
          )
        : styleImport('@-compose', path, {
            namespace,
            mode: 'compose',

            /*
             * `@use … with (…)` configures the module as a SHARED singleton (Sass:
             * a module is loaded once and configured at most once), so it lowers to
             * the shared `set` config-kind rather than the per-edge `with` kind that
             * jess/.less `with { … }` uses. This keeps one core eval path keyed on
             * shared-vs-per-edge instead of scattering dialect checks through eval.
             */
            config: configBindings.length > 0 ? { kind: 'set', bindings: configBindings } : null
          }), span);
    }
  );

  /*
   * `ForwardRule ::= '@forward' QuotedString …` (`spec/at-rules/forward.md`):
   * the same `QuotedString` terminal as `@use`, so the same `g.Quoted`.
   */
  const ForwardRule = node<StyleImport>(
    'ForwardRule',
    sequence(
      routed(),
      g.Quoted,
      literal(';')
    ),
    (children, _fields, span) => {
      if (!isQuoted(children[1]) || children[1].interp !== null) {
        throw new TypeError('SCSS @forward requires a quoted module path.');
      }
      return withSourceSpan(styleImport('@-export', children[1], { mode: 'compose', forward: true }), span);
    }
  );

  /*
   * The document prefix admits only the two Sass module directives. Parse their
   * shared at-keyword once, then route to the existing semantic CST/AST tails.
   * `@import` is deliberately absent: it belongs to the ordinary stylesheet
   * sequence below, not this prefix-only module family.
   */
  const ModuleDirective = dispatch(
    g.AtRuleKeyword,
    caseInsensitive('@use', UseRule),
    caseInsensitive('@forward', ForwardRule)
  );

  /*
   * The core canonical tree already owns MixinDefinition/MixinCall and its ordinary
   * parameter/argument binding semantics. This direct SCSS family therefore
   * covers static mixin names, positional/named/default/rest arguments, and
   * bodies made from the statements already available below. `@content`,
   * module-qualified calls, and interpolated names remain separate families.
   */
  const mixinNameToken = regex(/-?[_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*/);
  const mixinParamSigilName = scssVarSigilName;
  const MixinParameter = node<Param>(
    'MixinParameter',
    choice(
      sequence(
        literal('...'),
        mixinParamSigilName
      ),
      sequence(
        mixinParamSigilName,
        optional(sequence(
          literal(':'),
          g.ValueTerm
        )),
        optional(literal('...'))
      )
    ),
    (children) => {
      const name = requireToken(children.find(child => typeof child === 'object' && child !== null && 'value' in child && typeof child.value === 'string' && child.value !== '$' && child.value !== '...' && child.value !== ':')!).value;
      if (children.some(child => typeof child === 'object' && child !== null && 'value' in child && child.value === '...')) {
        return { name, rest: true };
      }
      const defaultValue = children.find(isScssValueSlotValue);
      return defaultValue === undefined ? { name } : { name, default: defaultValue };
    }
  );
  const MixinParameters = node<Param[]>(
    'MixinParameters',
    sequence(
      literal('('),
      optional(sequence(
        g.MixinParameter,
        many(sequence(
          literal(','),
          g.MixinParameter
        )),
        optional(literal(','))
      )),
      literal(')')
    ),
    children => children.filter((child): child is Param => typeof child === 'object' && child !== null && !('type' in child) && ('name' in child || 'rest' in child))
  );
  const MixinCallArgument = node<ScssCallArg>(
    'MixinCallArgument',
    choice(
      sequence(
        mixinParamSigilName,
        literal(':'),
        g.ValueTerm
      ),
      sequence(
        g.ValueTerm,
        literal('...')
      ),
      g.ValueTerm
    ),
    (children) => {
      const value = children.find(isScssValueSlotValue);
      if (value === undefined) {
        throw new TypeError('MixinCallArgument requires a value.');
      }
      const nameToken = children.find((child): child is Token => typeof child === 'object' && child !== null && 'value' in child && typeof child.value === 'string' && child.value !== '$' && child.value !== ':' && child.value !== '...');
      const named = nameToken !== undefined
        && children.some(child => typeof child === 'object' && child !== null && 'value' in child && child.value === ':');

      /* ONE shape for all three arms. The conditional-return spelling this
       * replaced ({name,value} / {value,spread} / {value}) realized three hidden
       * classes on the mixin-call argument array. */
      return callArg(
        value,
        named ? nameToken.value : undefined,
        children.some(child => typeof child === 'object' && child !== null && 'value' in child && child.value === '...'),
        named ? '$' : undefined
      );
    }
  );

  /*
   * The block trailing an `@include` is the mixin's CONTENT block. It lowers to
   * the `.jess` `$ > m(): @{ … }` — an anonymous mixin ASSIGNED to the call —
   * and Sass's `using ($a, $b)` names that block's parameters, which is the same
   * `@($a, $b) { … }` param list `AnonymousMixin.params` already carries for a
   * lowered `@function`. Nothing new: the body reuses `nestedBody`, the params
   * reuse `MixinParameters`, and the result is the existing `AnonymousMixin`.
   * `params` stays OMITTED for the bare block so that shape remains monomorphic.
   */
  const MixinContentBlock = node<AnonymousMixin>(
    'MixinContentBlock',
    sequence(
      optional(sequence(
        caseInsensitiveWord('using'),
        g.MixinParameters
      )),
      literal('{'),
      g.nestedBody,
      literal('}')
    ),
    (children) => {
      const params = children.find(isParamArray);
      return anonymousMixin(
        statementChildren(
          children,
          true
        ),
        params !== undefined && params.length > 0 ? params : undefined
      );
    }
  );
  const MixinCallRule = node<MixinCall>(
    'MixinCall',
    sequence(
      routed(),
      mixinNameToken,
      optional(sequence(
        literal('('),
        optional(sequence(
          g.MixinCallArgument,
          many(sequence(
            literal(','),
            g.MixinCallArgument
          )),
          optional(literal(','))
        )),
        literal(')')
      )),
      optional(g.MixinContentBlock),
      optional(literal(';'))
    ),
    children => mixinCall(
      requireToken(children[1]).value,
      children.filter((child): child is ScssCallArg => typeof child === 'object' && child !== null && 'value' in child && isScssValueSlotValue(child.value)),
      children.find(isAnonymousMixin) ?? null
    )
  );

  /*
   * `@content` renders the block the caller assigned to this `@include`. Owner
   * ruling: it is ALREADY the documented built-in `$content()` mixin, and
   * `$content()` has no node of its own — it is what calling any variable-bound
   * anonymous mixin is in `.jess`: a `Reference` whose base is a live `content`
   * lookup and whose one step is a `Call`. `@content(a, b)` passes arguments to
   * that block's `using (…)` params and is the same node with a non-empty step.
   * `raw` is the lowered `.jess` spelling, so an unresolved chain re-emits the
   * construct it means rather than the `@content` bytes, which are never CSS.
   */
  const ContentRule = node<Reference>(
    'ContentRule',
    sequence(
      routed(),
      optional(sequence(
        literal('('),
        optional(sequence(
          g.MixinCallArgument,
          many(sequence(
            literal(','),
            g.MixinCallArgument
          )),
          optional(literal(','))
        )),
        literal(')')
      )),
      optional(literal(';'))
    ),
    (children) => {
      const args = children.filter((child): child is ScssCallArg => typeof child === 'object' && child !== null && 'value' in child && isScssValueSlotValue(child.value));
      return reference(
        variableReference(
          'content',
          'live',
          '$content'
        ),
        [referenceCall(args)],
        `$content(${args.map(arg => contentArgRaw(arg)).join(', ')})`
      );
    }
  );

  /*
   * Shared block-body statement dispatch. The nested-declaration-capable body
   * contexts (mixin definitions, `@each`/`@for` loops, nested bubbling at-rule
   * blocks, and the ruleset body via the extend-augmented reuse below) all list
   * the same ordered arm set. Factoring each distinct signature into one named
   * combinator keeps arm-win precedence identical across every context instead
   * of hand-copying the arms per production. Grouping the contiguous `@`-led
   * arms into one nested choice is byte-identical (a bare `choice` passes its
   * winning arm's value through unchanged and firstMatch order is preserved),
   * and lets parseman first-set-gate the whole cluster behind a single `@`
   * check. The `@import` arm stays ahead of the cluster because its authored
   * order there predates the cluster; keeping it out preserves precedence.
   * The Sass-owned directive cluster consumes one shared at-keyword and routes
   * it to a selected continuation; CSS block families remain individual body
   * constructs because their structural body policy differs by caller context.
   * `@include` (mixin call) is the common Sass directive, followed by the
   * control-flow forms, and routing keeps every one from re-parsing its keyword
   * before the CSS bubbling-block arms are considered.
   * The opaque arm is last in every cluster: its name recognizer already excludes
   * every name the typed arms own, so it can only win where nothing else could.
   */
  const nestedAtStatement = choice(
    g.SassBodyDirective,
    g.NestedConditionalBlock,
    g.NestedStartingStyleBlock,
    g.NestedLayerBlock,
    g.NestedScopeBlock,
    g.DocumentBlock,
    g.PageBlock,
    g.FontFeatureValuesBlock,
    g.FontFace,
    g.CounterStyle,
    g.PropertyAtRule,
    g.Keyframes,
    g.UnknownAtRuleBlock,
    g.AtRuleStatement
  );

  /*
   * The `@`-led cluster is tried LAST in every body, after `Ruleset`. Every cluster
   * arm opens with a literal `@` at-keyword, so it is disjoint from `Ruleset` (a
   * selector never opens with `@`), from `@keyframes`/`@extend` (distinct
   * at-keywords with no cluster arm), and from every prefix arm (`Declaration`,
   * `NestedPropertyDeclaration`, `VarDeclaration`, `Comment` never open with `@`, and
   * `Import`'s `@use`/`@forward`/`@import` are distinct at-keywords). Because no
   * input can match both the cluster and any arm ahead of it, moving it last is
   * firstMatch-order-preserving (byte-identical) while letting the common
   * non-`@` statements — ordinary rules and `&`-selectors, the bulk of a
   * stylesheet — reach `Ruleset` without first walking all thirteen at-rule
   * recognizers on a doomed speculation.
   * Declarations (`prop: value`) and nested-property blocks (`prop: { … }`) are
   * by far the most common body statements, so they lead the prefix. Both open
   * on a property token (an identifier, `--custom`, or `#{…}`) that is first-char
   * disjoint from `Comment` (`/`), `Import` (`@`) and `VarDeclaration` (`$`), so
   * no input matches both a leading arm and a following one — the reorder is
   * firstMatch-order-preserving (byte-identical). `NestedPropertyDeclaration` keeps
   * its own cheap `not([^{};]*[;}])` block-ahead gate and stays ahead of
   * `Declaration` (the two share the `prop:` prefix). Leading with them means an
   * ordinary declaration no longer enters and rolls back the Comment/Import/
   * VarDeclaration node frames before matching.
   * `;` SEPARATES declarations rather than terminating them (css-syntax-3 §5.4.7
   * "consume a list of declarations": a declaration ends at `;` OR at the end of
   * the block, and an empty declaration between two separators is discarded, not
   * an error). The declaration productions already make their own `;` optional,
   * so what was missing is the empty declaration — `a { ; }`, `a { color: red;; }`
   * and a leading `;`. A skipped bare `;` arm IS that discard: `statementChildren`
   * drops the token, so the arm contributes no node. It goes last because `;` is
   * first-char disjoint from every arm ahead of it (property tokens, `/`, `@`,
   * `$`), so no input matches both and the placement is firstMatch-order-
   * preserving — while an empty declaration stays rare enough not to belong in
   * front of the two arms this prefix deliberately leads with.
   */
  const nestedBodyPrefix = choice(
    g.NestedPropertyDeclaration,
    g.Declaration,
    g.Comment,
    g.ImportStatement,
    g.VariableDeclaration,
    literal(';')
  );

  /* Nested body ending in `Ruleset` (mixin, control and nested at-rule bodies). */
  const nestedBody = many(choice(
    nestedBodyPrefix,
    g.NestedRuleset,
    nestedAtStatement
  ));

  /*
   * The ruleset body adds one extra arm (`Extend`) before `Ruleset`. A mixin's body
   * is the same list (`MixinDefinitionRule`): each call applies its extends to the
   * rule the call lands in (Foundation `components/_reveal.scss`).
   *
   * `@extend` stays out of `nestedBody` (`@each`, `@for`, at-rules) and `IfBody`:
   * nothing carries an extend on those nodes, so the arm would make the file parse
   * and then silently discard the extend, which is worse than the parse error.
   */
  const ruleBody = many(choice(
    nestedBodyPrefix,
    g.Extend,
    g.NestedRuleset,
    nestedAtStatement
  ));

  /*
   * Statement-level bubbling at-rule bodies (media/supports/container and the
   * starting-style/layer variant) each list a fixed ordered arm set shared
   * across their own arms; hoist each distinct signature to one combinator.
   */
  const conditionalBlockBody = many(choice(
    g.Comment,
    g.ImportStatement,
    g.VariableDeclaration,
    g.SassNestedDirective,
    g.ConditionalBlock,
    g.StartingStyleBlock,
    g.LayerBlock,
    g.ScopeBlock,
    g.DocumentBlock,
    g.PageBlock,
    g.FontFeatureValuesBlock,
    g.FontFace,
    g.CounterStyle,
    g.PropertyAtRule,
    g.Keyframes,
    g.UnknownAtRuleBlock,
    g.AtRuleStatement,
    g.NestedRuleset
  ));

  /** The body of a root `@starting-style` or `@layer`: rules and at-rules, no declarations. */
  const startingLayerBlockBody = many(choice(
    g.Comment,
    g.ImportStatement,
    g.VariableDeclaration,
    g.SassNestedDirective,
    g.ConditionalBlock,
    g.StartingStyleBlock,
    g.LayerBlock,
    g.DocumentBlock,
    g.PageBlock,
    g.FontFeatureValuesBlock,
    g.FontFace,
    g.CounterStyle,
    g.PropertyAtRule,
    g.Keyframes,
    g.UnknownAtRuleBlock,
    g.AtRuleStatement,
    g.NestedRuleset
  ));

  /** `@mixin name($params) { … }`, whose body is a rule's: declarations, nested rules, directives. */
  const MixinDefinitionRule = node<MixinDefinition>(
    'MixinDefinition',
    sequence(
      routed(),
      mixinNameToken,
      optional(g.MixinParameters),
      literal('{'),
      ruleBody,
      literal('}')
    ),
    (children, _fields, _span, rawChildren) => {
      const extendInstructions = children.filter(isExtendInstruction);
      return withBlockBody(mixinDef(
        requireToken(children[1]).value,
        isParamArray(children[2]) ? children[2] : [],
        statementChildren(
          children.filter(child => !isExtendInstruction(child)),
          true
        ),
        undefined,
        extendInstructions
      ), rawChildren);
    }
  );

  /*
   * `@return v` yields the value of the `@function` it sits in. It parses wherever
   * a statement does; `FunctionRule` lowers the ones it can read to `result: v`,
   * and any other is a marked statement that fails the compile where it is reached
   * (`parse/return-placement`), never a `result` property in the CSS.
   */
  const ReturnRule = node<AtRuleStatement>(
    'ReturnRule',
    sequence(

      /* Statement span, terminator excluded — see `Declaration`. */
      field('statement', sequence(
        routed(),
        g.Value
      )),
      optional(literal(';'))
    ),
    (children, fields) => {
      const node = asDiagnostic(atRuleStatement(
        RETURN_DIRECTIVE,
        directivePrelude(children[1])
      ));
      const statement = fields?.statement;
      return statement === undefined || Array.isArray(statement)
        ? node
        : withSourceSpan(node, statement.span);
    }
  );

  /*
   * A user `@function f($n) { @return v }` lowers to a value-returning anonymous
   * mixin (lambda) bound to a `$var`: `$f: @($n) > { result: v }`. There is NO
   * first-class `$function` node — this reuses `variableDeclaration` +
   * `AnonymousMixin` (with the same `params` shape a MixinDefinition uses), and `@return`
   * reuses `result:`. The parameter list threads into `AnonymousMixin.params`; an
   * empty/absent list is omitted so the plain-block shape stays monomorphic, unless
   * a body may hold an unlowered `@return`: an empty list keeps the call a call, so
   * the body runs and that `@return` fails the compile.
   */
  const FunctionRule = node<VariableDeclaration>(
    'FunctionRule',
    sequence(
      routed(),
      mixinNameToken,
      optional(g.MixinParameters),
      literal('{'),
      many(choice(
        g.Comment,
        g.VariableDeclaration,
        g.SassControlDirective
      )),
      literal('}')
    ),
    (children) => {
      const params = isParamArray(children[2]) ? children[2] : [];
      const body = statementChildren(
        children,
        true
      );
      const opaque = lowerFunctionReturns(body);
      return variableDeclaration(
        requireToken(children[1]).value,
        anonymousMixin(
          body,
          params.length > 0 || opaque ? params : undefined
        ),
        { mode: 'declare' }
      );
    }
  );
  const EachVariableName = node<string>(
    'EachVariableName',
    scssVarSigilName,
    children => requireToken(children[1]).value
  );
  const EachBinding = node<ForBinding>(
    'EachBinding',
    sequence(
      g.EachVariableName,
      many(sequence(
        literal(','),
        g.EachVariableName
      ))
    ),
    (children) => {
      const names = children.filter((child): child is string => typeof child === 'string');
      if (names.length === 1) {
        return { kind: 'single', name: names[0]! };
      }
      if (names.length < 2) {
        throw new TypeError('SCSS grammar produced an invalid @each binding.');
      }
      return { kind: 'tuple', names: [names[0]!, names[1]!, ...names.slice(2)] };
    }
  );

  /*
   * SCSS comma bindings destructure each iterable value. This is distinct from
   * Jess bracket key/value bindings and Less callback key/index bindings, so it
   * owns the canonical `tuple` pattern rather than borrowing either meaning.
   */
  const EachRule = node<For>(
    'EachRule',
    sequence(
      routed(),
      g.EachBinding,
      regex(/\bin\b/),
      g.Value,
      literal('{'),
      g.nestedBody,
      literal('}')
    ),
    (children) => {
      const iterable = children.find(isScssValueSlotValue);
      if (iterable === undefined) {
        throw new TypeError('EachRule requires an iterable.');
      }
      return forNode(
        iterable,
        controlBlockStatements(statementChildren(
          children,
          true
        )),
        requireForBinding(children[1])
      );
    }
  );

  /*
   * SCSS `@for` has an authored inclusive (`through`) or exclusive (`to`) end.
   * Preserve that fact in the canonical typed Range rather than lowering the
   * range into a text list or borrowing Less's `range()` call spelling.
   */
  const ForRule = node<For>(
    'ForRule',
    sequence(
      routed(),
      g.EachVariableName,

      /*
       * SCSS range bounds use the same top-level arithmetic grammar as the
       * legacy CST (`topSum`). Keep them as ValueNode facts for Range; the
       * evaluator already evaluates both bounds before iterating.
       */
      caseInsensitiveWord('from'),
      g.MathTopSum,
      choice(
        caseInsensitiveWord('through'),
        caseInsensitiveWord('to')
      ),
      g.MathTopSum,
      literal('{'),
      g.nestedBody,
      literal('}')
    ),
    children => forNode(
      range(
        requireValue(children[3]),
        requireValue(children[5]),
        null,
        true,
        requireToken(children[4]).value.toLowerCase() === 'through'
      ),
      controlBlockStatements(statementChildren(
        children.slice(
          7,
          -1
        ),
        true
      )),
      { kind: 'single', name: requireString(children[1]) }
    )
  );

  /*
   * SCSS conditionals use the canonical If/GuardNode, and BARE truthiness is
   * admitted through the §4.4.2 lowering below — the hold lifted with the
   * semantics, never before it, because widening the grammar alone would not
   * fail, it would silently take the wrong branch.
   */
  const scssTrueKeyword = caseInsensitiveWord('true');
  const scssFalseKeyword = caseInsensitiveWord('false');

  /*
   * An `@if` comparison operand: a sum, or sums joined by a `.` glued on both
   * sides (`@if $v == a.b`), the run a value reads (P45). The `.` is no Sass
   * operator, so it is the delim component a value builds; a guard operand is
   * one node, so a run is its `Sequence`, which keeps the glued layout.
   */
  const comparisonOperand = node<ValueNode>(
    'ValueSequence',
    noTrivia(sequence(
      g.MathTopSum,
      many(sequence(
        dotDelim,
        g.MathTopSum
      ))
    )),
    children => children.length === 1
      ? requireValue(children[0])
      : withValueLayout(spaced(children.filter(isScssValue)), children.slice(1).map(() => '')),
    { collapse: true }
  );

  /** A `/` and what follows it in an `@if` comparison's operand; `comparisonSide` gives it no reading. */
  const ComparisonSlash = node<ComparisonSlashTail>(
    'ComparisonSlash',
    sequence(
      literal('/'),
      comparisonOperand
    ),
    (children, _fields, span) => ({ divisor: requireValue(children[1]), at: span })
  );

  /** One side of an `@if` comparison: an operand, or one with a `/`, which raises where it is read. */
  const comparisonSide = node<ValueNode>(
    'ValueSequence',
    sequence(
      comparisonOperand,
      optional(ComparisonSlash)
    ),
    children => children.length === 1 ? requireValue(children[0]) : slashInComparison(requireValue(children[0]), children[1]),
    { collapse: true }
  );
  const IfComparison = node<GuardNode>(
    'IfComparison',
    sequence(
      comparisonSide,
      choice(
        literal('=='),
        literal('!='),
        literal('>='),
        literal('<='),
        literal('>'),
        literal('<')
      ),
      comparisonSide
    ),
    (children) => {
      const left = requireValue(children[0]);
      const operator = requireToken(children[1]).value;
      const right = requireValue(children[2]);

      /*
       * Sass `==` lowers to the named PRIMITIVE `sass-equal`, NOT to an
       * operator (§5.1). Sass equality is unit-strict on numbers (`1 == 1px` is
       * false) and quote-insensitive on text (`a == "a"` is true), so neither
       * `=` nor `==` reproduces it alone — and for `$a == $b` the operand types
       * are unknown here, so this front end cannot pick one. It names the
       * comparison instead, and the primitive dispatches on operand type at
       * eval. `!=` is that same comparison under `not`.
       */
      const comparison = guardCompare('cmp', operator === '==' || operator === '!=' ? 'sass-equal' : operator, left, right, false);
      return operator === '!=' ? guardNot(comparison, 'not', NO_SPAN, 0) : comparison;
    }
  );
  const IfAtom = node<GuardNode>(
    'IfAtom',
    choice(

      /*
       * The comparison arm goes FIRST now that a bare value is an atom.
       * `(1 + 2) * 3 == 9` opens with a paren, and with a bare operand admitted
       * the grouped arm would otherwise match `(1 + 2)` as a whole condition,
       * commit, and leave `* 3 == 9` unconsumed. Trying the comparison first
       * keeps the grouped arm for what it is actually for — `(a) and (b)`,
       * where the head is not a comparison operand.
       */
      g.IfComparison,
      sequence(
        literal('('),
        g.IfCondition,
        literal(')')
      ),
      scssTrueKeyword,
      scssFalseKeyword,
      g.MathTopSum
    ),
    (children) => {
      const nested = children.find((child): child is GuardNode => typeof child === 'object' && child !== null && 'g' in child);
      if (nested !== undefined) {
        return children.some(child => isToken(child) && child.value === '(') ? inParens(nested) : nested;
      }
      const value = children.find(isScssValue);
      return value === undefined
        ? guardValue('truth', keyword(requireToken(children[0]).value.toLowerCase()), 0)
        : scssTruth(value);
    }
  );
  const IfTerm = node<GuardNode>(
    'IfTerm',
    sequence(
      optional(g.LogicalNot),
      g.IfAtom
    ),
    (children) => {
      const atom = children.find((child): child is GuardNode => typeof child === 'object' && child !== null && 'g' in child);
      if (atom === undefined) {
        throw new TypeError('SCSS @if term lost its guard.');
      }
      const not = children.find(child => isToken(child) && child.value.toLowerCase() === 'not');
      return not === undefined ? atom : guardNot(atom, requireToken(not).value, NO_SPAN, 0);
    }
  );
  const IfAnd = node<GuardNode>(
    'IfAnd',
    sequence(
      g.IfTerm,
      many(sequence(
        g.LogicalAnd,
        g.IfTerm
      ))
    ),
    (children) => {
      let guard = requireGuardNode(children[0]);
      for (let index = 2; index < children.length; index += 2) {
        guard = guardLogical('and', guard, requireGuardNode(children[index]), requireToken(children[index - 1]).value, NO_SPAN);
      }
      return guard;
    }
  );
  const IfCondition = node<GuardNode>(
    'IfCondition',
    sequence(
      g.IfAnd,
      many(sequence(
        g.LogicalOr,
        g.IfAnd
      ))
    ),
    (children) => {
      let guard = requireGuardNode(children[0]);
      for (let index = 2; index < children.length; index += 2) {
        guard = guardLogical('or', guard, requireGuardNode(children[index]), requireToken(children[index - 1]).value, NO_SPAN);
      }
      return guard;
    }
  );

  /*
   * A control block's body is the body any nested block has, so what a block
   * holds does not depend on which block it is: `@if $a { > .b { … } }`,
   * `@if $a { @keyframes k { … } }`. `@return` is one of its statements (the
   * ordinary way a Sass function is written): `FunctionRule` lowers it when the
   * block sits in a function, and otherwise it fails the compile where it is reached.
   */
  const IfBody = node<Statement[]>(
    'IfBody',
    sequence(
      literal('{'),
      g.nestedBody,
      literal('}')
    ),
    children => statementChildren(
      children.slice(
        1,
        -1
      ),
      true
    )
  );
  const IfRule = node<If>(
    'IfRule',
    sequence(
      routed(),
      g.IfCondition,
      g.IfBody,
      many(sequence(
        caseInsensitiveWord('@else'),
        choice(
          sequence(
            caseInsensitiveWord('if'),
            g.IfCondition,
            g.IfBody
          ),
          g.IfBody
        )
      ))
    ),
    (children) => {
      const branches: IfBranch[] = [{ guard: requireGuardNode(children[1]), rules: controlBlockStatements(requireStatementList(children[2])) }];
      for (let index = 3; index < children.length;) {
        /*
         * Every tail begins with @else. An else-if has its literal `if`, guard,
         * and body; a bare else contributes just its body.
         */
        index += 1;
        const child = children[index];
        if (isToken(child) && child.value.toLowerCase() === 'if') {
          branches.push({ guard: requireGuardNode(children[index + 1]), rules: controlBlockStatements(requireStatementList(children[index + 2])) });
          index += 3;
        } else {
          branches.push({ guard: null, rules: controlBlockStatements(requireStatementList(children[index])) });
          index += 1;
        }
      }
      const first = branches[0];
      if (first === undefined) {
        throw new TypeError('SCSS @if reduction produced no branches.');
      }
      return ifNode([first, ...branches.slice(1)]);
    }
  );

  /*
   * `@while <condition> { … }` lowers to the canonical `While` — jess's `$while`,
   * the third control statement alongside `$if` and `$for`. It is built from the
   * SAME `IfCondition` and `IfBody` as `@if`, which is the whole reason it is a
   * node and not a `$for` in disguise: the condition is re-read between
   * iterations, and no `$for` spelling does that.
   *
   * Sass writes the condition unparenthesized (`@while $running {`), exactly as
   * `@if` does, so no separate condition rung is owed one.
   */
  const WhileRule = node<While>(
    'WhileRule',
    sequence(
      routed(),
      g.IfCondition,
      g.IfBody
    ),
    children => whileNode(
      requireGuardNode(children[1]),
      controlBlockStatements(requireStatementList(children[2]))
    )
  );

  /*
   * `@debug` / `@warn` / `@error` — Sass's compile-time diagnostics.
   *
   * ONE production serves all three because all three carry the same shape: an
   * at-keyword and a message value. They add NO new AST kind — the reduction
   * REUSES the generic `AtRuleStatement` (name + prelude), the same node
   * `@charset`/`@namespace`/`@layer` build — so `AST_NODE_TYPES` is unchanged
   * (owner ruling 2026-09-05: "supported as-is without adding to the AST").
   * A diagnostic is not CSS output, so eval NEVER emits it verbatim: the
   * serializer routes these three names to the diagnostic channel instead
   * (`@debug`/`@warn` report and continue, `@error` halts). Keeping the message
   * on the node is what lets that fire at EVAL — where a value reference, a
   * loop, or a taken `@if` branch is resolved — rather than at parse.
   *
   * The message is recognized as an ordinary `Value` because that is what Sass
   * spells there — `@error 'need #{$fns}.'` is an interpolated string, and the
   * at-rule prelude scanners deliberately stop at `#{`, reserving interpolation
   * for the typed productions. That is the difference between the whole
   * directive parsing and it failing at the first `#{`.
   */
  const DiagnosticDirective = node<AtRuleStatement>(
    'DiagnosticDirective',
    sequence(
      routed(),
      g.Value,
      literal(';')
    ),
    children => asDiagnostic(atRuleStatement(
      requireToken(children[0]).value,
      directivePrelude(children[1])
    ))
  );

  /*
   * Non-interpolated conditional-group preludes are structured in the grammar. The public
   * SCSS CST also accepts `#{...}` query preludes for language-service recovery,
   * but public `parse() -> Stylesheet` intentionally rejects that CST-only form
   * until the AST owns typed query-prelude interpolation. Never lower it to raw
   * prelude text merely to erase that deliberate acceptance mismatch.
   *
   * A media/container feature value is a single CSS component value, not one of
   * SCSS's comma/space/slash lists, and it may be a `<ratio>` — media-queries-4
   * §2.1, `<number> [ / <number> ]?` — as in `(aspect-ratio: 16/9)`. Building it
   * on the pre-list math term keeps the feature's `/` a ratio operator (the same
   * typed Operation the prelude uses for `:` and the comparisons) instead of
   * SCSS's value-position slash list, so every dialect carries one ratio shape.
   */
  const QueryValue = node<ValueNode>(
    'QueryValue',
    noTrivia(sequence(
      g.MathTopSum,
      optional(sequence(
        optional(space),
        literal('/'),
        optional(space),
        g.MathTopSum
      ))
    )),
    (children) => {
      const values = children.filter(isScssValue);
      const numerator = requireValue(values[0]);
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
  const queryComparisonOperator = g.QueryComparisonOperator;

  /*
   * media-queries-4 §2.4.3 lets `<mf-range>` lead with the value rather than the
   * feature name — `(100px < width)` and the two-sided `(100px < width < 200px)`
   * — so a name-first comparison is only half of the production. This is plain
   * CSS, and plain CSS parses in every dialect, so SCSS carries the same arm and
   * the same typed shape as the css/less/jess grammars: the outer comparison
   * wraps the inner one, giving Block(paren, Operation('<', Operation('<', …))).
   * Building it on g.QueryValue is what gives the range form `<ratio>`
   * bounds (`(16/9 < aspect-ratio < 2/1)`) without restating the ratio grammar.
   */
  /*
   * A query feature's name, which may be interpolated (`(min-#{$d}: 1px)`,
   * `(#{$f}: 1px)`). css's `QueryFeatureName` slot: in css's media opener
   * dispatch it owns the identifier the dispatch read (`routed`), and anywhere
   * else, as in the `@container` and `@supports` features here and a media
   * feature an interpolation opens (`MediaFeatureOpener`), it reads it. Its
   * chunks are glued; each interpolation's braces read the document's trivia
   * (`#{ $d }`).
   */
  const QueryFeatureName = node<string | Interpolation>(
    'Property',
    noTrivia(sequence(
      routed(choice(
        g.Identifier,
        g.SassInterpolation
      )),
      many(choice(
        g.SassInterpolation,
        regex(/[-_a-zA-Z0-9\u0080-\uffff]+/)
      ))
    )),
    children => queryFeatureNameFrom(children)
  );

  /*
   * css's media opener dispatch, then a name it cannot read: one an
   * interpolation opens (`(#{$f}: $bp)`), read once as the name.
   */
  const MediaFeatureOpener = choice(
    g.mediaFeatureOpener,
    g.queryFeatureName
  );

  /**
   * A `#{…}` is a media term as well (Foundation `util/_breakpoint.scss`,
   * `@media print, screen and #{$str}`), and may be the whole query. What is glued
   * to one is the same term (`scr#{$s}`, `#{$a}-only`). css's term stays the first
   * thing a term that opens with no hole reads.
   */
  const MediaTypeTerm = node<ValueNode>(
    'MediaTypeTerm',
    noTrivia(sequence(
      choice(
        g.InterpolatedValue,
        g.QueryIdentOrFunctionTerm
      ),
      many(choice(
        regex(/[-_a-zA-Z0-9\u0080-\uffff]+/),
        g.SassInterpolation
      ))
    )),
    children => children.length === 1 ? requireValue(children[0]) : gluedTerm(children)
  );

  /*
   * css's compared-head dispatch, then a range name it cannot read: one an
   * interpolation opens (`400px <= #{$d}`), read once as the name.
   */
  const QueryComparedHead = choice(
    g.queryComparedHead,
    g.queryRangeName
  );
  const QueryFeature = node<ValueNode>(
    'QueryFeature',
    choice(
      sequence(
        literal('('),
        g.QueryFeatureName,
        literal(')')
      ),
      sequence(
        literal('('),
        g.QueryFeatureName,
        literal(':'),
        g.QueryValue,
        literal(')')
      ),
      sequence(
        literal('('),
        g.QueryFeatureName,
        queryComparisonOperator,
        g.QueryValue,
        literal(')')
      ),
      sequence(
        literal('('),
        g.QueryValue,
        queryComparisonOperator,
        g.QueryFeatureName,
        optional(sequence(
          queryComparisonOperator,
          g.QueryValue
        )),
        literal(')')
      )
    ),
    (children) => {
      /*
       * The name (`QueryFeatureName`: an identifier's text or an
       * `Interpolation`) and the values, joined by `:` or the comparisons in
       * written order: `name`, `name : value`, `name op value`, or
       * `value op name [op value]`.
       */
      const operands = children.flatMap(child => isScssValue(child) ? [child] : typeof child === 'string' ? [keyword(child)] : []);
      const operators = children.filter(child => isToken(child) && !isScssValue(child)).map(child => requireToken(child).value).filter(text => text !== '(' && text !== ')');
      let result = requireValue(operands[0]);
      for (let index = 0; index < operators.length; index++) {
        result = operation(
          operators[index]!,
          result,
          requireValue(operands[index + 1]),
          false,
          cssBaseMathOutsideParens(operators[index]!)
        );
      }
      return block(result);
    }
  );

  /*
   * A query's function (`style(--theme: #{$t})`, `foo(bar)`): its contents
   * are the `<general-enclosed>` template, so `#{…}` substitutes and a
   * `$name` is text (ledger P13); a `style()` query's value is a
   * custom property's (ledger P38). Without `#{…}` it is the authored text it
   * always was. The routed one is css's slot for a function the media and
   * container terms' dispatch read, as Less binds it.
   */
  const QueryFunction = node<FunctionCall>(
    'QueryFunction',
    noTrivia(sequence(
      g.QueryFunctionName,
      literal('('),
      g.GeneralTemplate,
      expect(
        literal(')'),
        ')'
      )
    )),
    (children, _fields, span) => withGluedKeywordSpan(funcCall(
      requireToken(children[0]).value,
      [queryFunctionContents(children[2])]
    ), span)
  );

  /* The same function, its opener read by css's media and container term dispatch. */
  const RoutedQueryFunction = node<FunctionCall>(
    'QueryFunction',
    noTrivia(sequence(
      routed(),
      g.GeneralTemplate,
      expect(
        literal(')'),
        ')'
      )
    )),
    (children, _fields, span, _rawChildren, _triviaLog, state) => generalEnclosedGroup(
      funcCall(
        requireToken(children[0]).value.slice(0, -1),
        [queryFunctionContents(children[1])]
      ),
      span,
      state
    )
  );

  /*
   * `@media` and `@container` read the CSS base's preludes: its media query
   * list (`QueryPrelude`: the `and`/`or` connective read with the term it
   * introduces, a glued `and(` a `<general-enclosed>` term) and its container
   * prelude. SCSS overrides only their leaves (`QueryValue`, `QueryFeature`,
   * `QueryFunction`), so a dangling connective (`screen and {`, `and (a)`) is
   * the same parse error it is in CSS.
   */

  /*
   * `@supports` is not the media/container query grammar: a general-enclosed
   * function would otherwise reach QueryFunction and be lowered to
   * FunctionCall(Any). Keep this public parse route to facts the canonical
   * AST actually owns; dynamic SCSS values require their own semantic model.
   * A declaration's value is a value position, so `$name` is the variable
   * (owner 2026-10-20, ledger P13/P38).
   */
  const SupportsAtom = node<ValueNode>(
    'SupportsAtom',
    choice(
      g.VariableReference,
      g.LiteralQuoted,
      g.Color,
      g.Dimension,
      g.CustomPropertyValue,
      g.Keyword
    ),
    children => requireValue(children[0])
  );

  /*
   * Supports general-enclosed content needs interpolation, but delimiter
   * provenance is not semantic. The group and quoted alternatives have
   * disjoint first sets and recurse through the same template policy.
   */
  const GeneralTemplateGroup = node<Interpolation>(
    'GeneralTemplateGroup',
    noTrivia(choice(
      sequence(literal('('), g.GeneralTemplate, literal(')')),
      sequence(literal('['), g.GeneralTemplate, literal(']')),
      sequence(literal('{'), g.GeneralTemplate, literal('}'))
    )),
    interpolationFromTemplateChildren
  );

  /* A string's body is its own text, any `(` or `)` included (`selector([data-state=")"])`), and its `#{…}`. */
  const GeneralTemplateQuoted = node<Interpolation>(
    'GeneralTemplateQuoted',
    noTrivia(choice(
      sequence(
        literal('"'),
        many(choice(
          g.SassInterpolation,
          regex(/(?:[^"\\#]|\\[\s\S]|#(?!\{))+/)
        )),
        literal('"')
      ),
      sequence(
        literal('\''),
        many(choice(
          g.SassInterpolation,
          regex(/(?:[^'\\#]|\\[\s\S]|#(?!\{))+/)
        )),
        literal('\'')
      )
    )),
    interpolationFromTemplateChildren
  );

  /*
   * `<general-enclosed>` contents as authored: text, a block comment, groups,
   * strings and `#{…}`, every byte kept (`noTrivia`), so `foo(a (b) c)` is
   * written as it stands.
   */
  const GeneralTemplate = node<Interpolation>(
    'GeneralTemplate',
    noTrivia(many(choice(
      g.SassInterpolation,
      g.GeneralTemplateGroup,
      g.GeneralTemplateQuoted,
      customValueBlockCommentRun,
      generalTemplateText
    ))),
    interpolationFromTemplateChildren
  );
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
  const SupportsFeature = node<ValueNode>(
    'SupportsFeature',
    choice(
      sequence(
        literal('('),
        g.QueryFeatureName,
        literal(')')
      ),
      sequence(
        literal('('),
        g.QueryFeatureName,
        literal(':'),
        g.SupportsAtom,
        literal(')')
      )
    ),
    (children) => {
      const property = queryFeatureNameValue(children[1]);
      const last = children.findLast(isScssValue);
      const value = last === property ? undefined : last;
      return value === undefined
        ? block(property)
        : block(operation(
            ':',
            property,
            value,
            false,
            cssBaseMathOutsideParens(':')
          ));
    }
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
      const values = children.filter(isScssValue);
      if (values.length === 0) {
        throw new TypeError('SCSS supports parenthesis lost its typed condition.');
      }
      if (!isScssValue(children[0])) {
        return block(values[0]!);
      }
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );
  const SupportsNotKeyword = node<Keyword>(
    'SupportsNotKeyword',
    g.QueryNot,
    children => keyword(requireToken(children[0]).value)
  );
  const SupportsAndOrKeyword = node<Keyword>(
    'SupportsAndOrKeyword',
    g.QueryAndOr,
    children => keyword(requireToken(children[0]).value)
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
        g.SupportsNotKeyword,
        g.SupportsInParens,
        many(choice({
          gate: state => !isInSupportsGroup(state),
          combinator: sequence(
            choice(
              g.SupportsAndOrKeyword,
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
            g.SupportsAndOrKeyword,
            peek(g.QueryGluedConnective)
          ),
          g.SupportsInParens
        ))
      )
    ),
    (children) => {
      const values = children.filter(isScssValue);
      if (values.length === 0) {
        throw new TypeError('SCSS supports condition lost every typed part.');
      }
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );

  /*
   * CSS's host-mode grammar retains a known block at-rule header as a
   * grammar-owned `Any` when no more specific value model applies. SCSS needs
   * the same lossless fact for `@layer` and `@starting-style`, but must not
   * flatten its `#{…}` form: every atom below reserves that opener, including
   * inside quotes and nested paren/square groups. Dynamic headers remain held
   * until they have an interpolation-bearing prelude model.
   */
  const atRulePreludeText = regex(/(?:[^#()\[\]{}'"\\/]|\\[\s\S]|#(?!\{)|\/(?!\*))+/);

  /*
   * SCSS keeps CSS's semantic at-rule-prelude group/quoted names. Its only
   * local behavior is the template/trivia policy; delimiters are disjoint
   * spellings of the same authored header fragment.
   */
  const AtRulePreludeGroup = node<Token>(
    'AtRulePreludeGroup',
    choice(
      sequence(literal('('), many(g.AtRulePreludeAtom), literal(')')),
      sequence(literal('['), many(g.AtRulePreludeAtom), literal(']'))
    ),
    joinTokenValue
  );
  const AtRulePreludeQuoted = node<Token>(
    'AtRulePreludeQuoted',
    choice(
      sequence(literal('"'), doubleQuotedText, literal('"')),
      sequence(literal('\''), singleQuotedText, literal('\''))
    ),
    joinTokenValue
  );
  const AtRulePreludeAtom = node<Token>(
    'AtRulePreludeAtom',
    choice(
      g.AtRulePreludeGroup,
      g.AtRulePreludeQuoted,
      g.BlockCommentToken,
      g.LineComment,
      atRulePreludeText
    ),
    children => ({ value: requireToken(children[0]).value })
  );
  const AtRulePrelude = node<ValueNode | null>(
    'AtRulePrelude',
    noTrivia(many(g.AtRulePreludeAtom)),
    (children) => {
      const text = children.map(requireToken).map(token => token.value).join('').trim();
      return text.length === 0 ? null : any(text);
    }
  );

  /*
   * Statement headers need the same nested syntax as block headers but
   * must leave their top-level semicolon to the statement production.
   *
   * A top-level `$` is a sentinel, exactly as it is in the opaque at-rule
   * prelude capture: a dynamic header cannot truthfully lower to verbatim CSS
   * output, so `@view-transition $x;` must be rejected rather than emitted. `$`
   * inside a quoted string or a balanced group belongs to the arm that owns
   * those bytes and is unaffected.
   */
  const statementPreludeText = regex(/(?:[^#$;()\[\]{}'"\\/]|\\[\s\S]|#(?!\{)|\/(?![/*]))+/);
  const StatementPrelude = node<ValueNode | null>(
    'StatementPrelude',
    noTrivia(many(choice(
      g.AtRulePreludeGroup,
      g.AtRulePreludeQuoted,
      g.BlockCommentToken,
      g.LineComment,
      statementPreludeText
    ))),
    (children) => {
      /*
       * Sass line comments are non-emitting trivia. Keeping their bytes here
       * would comment out the serializer's terminal semicolon.
       */
      const text = children.map(requireToken).filter(token => !token.value.startsWith('//')).map(token => token.value).join('').trim();
      return text.length === 0 ? null : any(text);
    }
  );

  /*
   * SCSS supports only a parenthesized `with` / `without` filter here. The
   * bare form has no prelude at all, so do not scan arbitrary bytes toward its
   * block opener. `balanced` owns the actual filter delimiters and inherits the
   * grammar-level quote/comment skipping policy for nested selector syntax.
   */
  const AtRootFilterPrelude = node<ValueNode>(
    'AtRootFilterPrelude',
    noTrivia(token(balanced('(', ')'))),
    children => any(joinSourceText(children).trim())
  );

  /**
   * `@at-root .x .y { … }` parses (ledger P45) and has no output carrier (P10):
   * the compile reports `parse/at-root-placement` at the at-rule before anything
   * reads this prelude, so its text is all it keeps. The rule prelude's rest reads
   * whatever no selector does, here as there, for the same one error.
   */
  const AtRootSelectorPrelude = node<ValueNode>(
    'AtRootSelectorPrelude',
    choice(
      sequence(g.SelectorList, optional(g.RulePreludeRest)),
      g.RulePreludeRest
    ),
    (_children, _fields, span, _rawChildren, _triviaLog, state) => any(writtenAt(span, state, 'An @at-root prelude').trim())
  );

  /**
   * `@at-root { … }` or `@at-root .x { … }`. It parses in every form, and the compile
   * reports `parse/at-root-placement` at it (ledger P10; the carrier is jess#593).
   */
  const AtRootBlock = node<AtRuleBlock>(
    'AtRootBlock',
    sequence(
      routed(),
      optional(g.AtRootSelectorPrelude),
      literal('{'),
      g.nestedBody,
      literal('}')
    ),
    (children, _fields, span, rawChildren) => {
      const prelude = isScssValue(children[1]) ? children[1] : null;
      return withSourceSpan(withBlockBody(asScssAtRoot(atRuleBlock(
        requireToken(children[0]).value,
        prelude,
        statementChildren(
          children.slice(
            prelude === null ? 2 : 3,
            -1
          ),
          true
        )
      )), rawChildren), span);
    }
  );

  /** `@at-root (with: media) { … }` and `(without: …)`, read and reported as {@link AtRootBlock} is. */
  const AtRootFilter = node<AtRuleBlock>(
    'AtRootFilter',
    sequence(
      routed(),
      g.AtRootFilterPrelude,
      literal('{'),
      g.nestedBody,
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(asScssAtRoot(atRuleBlock(
      requireToken(children[0]).value,
      scssOptionalValue(children[1]),
      statementChildren(
        children.slice(
          3,
          -1
        ),
        true
      )
    )), rawChildren), span)
  );

  /*
   * SCSS owns the evaluated `@at-root` directive. Its shared at-keyword is a
   * routed family opener; only after it is consumed does the `(`-led filter
   * tail differ from the ordinary prelude/block tail. Keep that later decision
   * as a choice, and keep the existing semantic `AtRootFilter`/`AtRootBlock`
   * CST nodes as the selected continuations.
   */
  const AtRootContinuation = choice(
    AtRootFilter,
    AtRootBlock
  );

  /*
   * Sass directive contexts differ by the directives they allow, not by the
   * spelling or AST/CST shape of a directive. Each dispatcher consumes the
   * shared at-keyword once and routes to the existing `routed()` tail, and each
   * arm below is defined once and listed by every context that allows it. The
   * root and nested contexts differ only by `@function`; a body that may return
   * adds `@return`; a function body accepts control directives and `@return` but
   * not a nested function or mixin.
   *
   * `@return` is an arm, never a choice arm of its own: `ReturnRule` opens with a
   * field and ends in an optional `;`, which parseman reads as able to match
   * nothing, so a bare arm can't be gated by its first set and would run at
   * every `}` that closes a body. As a separate dispatch it would also read the
   * at-keyword a second time after a sibling dispatch missed.
   */
  const includeArm = caseInsensitive('@include', g.MixinCallRule);
  const mixinArm = caseInsensitive('@mixin', g.MixinDefinitionRule);
  const functionArm = caseInsensitive('@function', g.FunctionRule);
  const ifArm = caseInsensitive('@if', g.IfRule);
  const eachArm = caseInsensitive('@each', g.EachRule);
  const forArm = caseInsensitive('@for', g.ForRule);
  const contentArm = caseInsensitive('@content', g.ContentRule);
  const whileArm = caseInsensitive('@while', g.WhileRule);
  const debugArm = caseInsensitive('@debug', g.DiagnosticDirective);
  const warnArm = caseInsensitive('@warn', g.DiagnosticDirective);
  const errorArm = caseInsensitive('@error', g.DiagnosticDirective);
  const atRootArm = caseInsensitive('@at-root', g.AtRootContinuation);
  const returnArm = caseInsensitive('@return', g.ReturnRule);
  const SassDirective = dispatch(
    g.AtRuleKeyword,
    includeArm, mixinArm, functionArm, ifArm, eachArm, forArm, contentArm, whileArm,
    debugArm, warnArm, errorArm, atRootArm
  );

  /** The Sass directives a rule or block body reads: `SassDirective`'s, plus `@return`. */
  const SassBodyDirective = dispatch(
    g.AtRuleKeyword,
    includeArm, mixinArm, functionArm, ifArm, eachArm, forArm, contentArm, whileArm,
    debugArm, warnArm, errorArm, atRootArm, returnArm
  );
  const SassNestedDirective = dispatch(
    g.AtRuleKeyword,
    includeArm, mixinArm, ifArm, eachArm, forArm, contentArm, whileArm,
    debugArm, warnArm, errorArm, atRootArm
  );
  const SassControlDirective = dispatch(
    g.AtRuleKeyword,
    ifArm, eachArm, forArm, whileArm, debugArm, warnArm, errorArm, returnArm
  );

  /*
   * `@scope` is an existing CSS at-rule fact: its static header remains a
   * grammar-owned prelude and its SCSS body remains typed statements. Dynamic
   * interpolation is intentionally outside AtRulePrelude.
   */
  const ScopeBlock = node<AtRuleBlock>(
    'ScopeBlock',
    sequence(
      g.ScopeAtKeyword,
      g.AtRulePrelude,
      literal('{'),
      many(choice(
        g.Comment,
        g.ImportStatement,
        g.VariableDeclaration,
        g.SassNestedDirective,
        g.ConditionalBlock,
        g.StartingStyleBlock,
        g.LayerBlock,
        g.ScopeBlock,
        g.DocumentBlock,
        g.PageBlock,
        g.FontFeatureValuesBlock,
        g.Keyframes,
        g.Ruleset
      )),
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      scssOptionalValue(children[1]),
      statements(
        children.slice(
          3,
          -1
        ),
        true
      )
    ), rawChildren), span)
  );

  /*
   * A scope placed in an SCSS nested rule has the same header fact but the
   * nested declaration-capable body used by the other bubbling at-rules.
   */
  const NestedScopeBlock = node<AtRuleBlock>(
    'NestedScopeBlock',
    sequence(
      g.ScopeAtKeyword,
      g.AtRulePrelude,
      literal('{'),
      g.nestedBody,
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      scssOptionalValue(children[1]),
      statements(
        children.slice(
          3,
          -1
        ),
        true
      )
    ), rawChildren), span)
  );
  const ConditionalBlock = node<AtRuleBlock>(
    'ConditionalBlock',
    choice(
      sequence(
        g.SupportsAtKeyword,
        g.SupportsPrelude,
        literal('{'),
        conditionalBlockBody,
        literal('}')
      ),
      sequence(
        g.MediaAtKeyword,
        g.QueryPrelude,
        literal('{'),
        conditionalBlockBody,
        literal('}')
      ),
      sequence(
        g.ContainerAtKeyword,
        g.ContainerPrelude,
        literal('{'),
        conditionalBlockBody,
        literal('}')
      )
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      requireValue(children[1]),
      statements(children.slice(
        3,
        -1
      ))
    ), rawChildren), span)
  );
  const StartingStyleBlock = node<AtRuleBlock>(
    'StartingStyleBlock',
    sequence(
      g.StartingStyleAtKeyword,
      g.AtRulePrelude,
      literal('{'),
      startingLayerBlockBody,
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      scssOptionalValue(children[1]),
      statements(children.slice(
        3,
        -1
      ))
    ), rawChildren), span)
  );
  const LayerBlock = node<AtRuleBlock>(
    'LayerBlock',
    sequence(
      g.LayerAtKeyword,
      g.AtRulePrelude,
      literal('{'),
      startingLayerBlockBody,
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      scssOptionalValue(children[1]),
      statements(children.slice(
        3,
        -1
      ))
    ), rawChildren), span)
  );

  /*
   * Deprecated CSS document blocks still have a precise structural shape: a
   * static grammar-owned header and a frame-one stylesheet body. The existing
   * `Any` prelude retains static url-match functions and separators without
   * claiming an interpolation segment model; `#{...}` is rejected by the
   * shared static-header grammar before a node exists.
   */
  const DocumentBlock = node<AtRuleBlock>(
    'DocumentBlock',
    sequence(
      g.DocumentAtKeyword,
      g.AtRulePrelude,
      literal('{'),
      many(choice(
        g.Comment,
        g.SassNestedDirective,
        g.ConditionalBlock,
        g.StartingStyleBlock,
        g.LayerBlock,
        g.DocumentBlock,
        g.PageBlock,
        g.FontFeatureValuesBlock,
        g.FontFace,
        g.CounterStyle,
        g.PropertyAtRule,
        g.Keyframes,
        g.Ruleset
      )),
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      scssOptionalValue(children[1]),
      statements(children.slice(
        3,
        -1
      ))
    ), rawChildren), span)
  );

  /*
   * Page-margin boxes are a finite CSS family, not generic nested at-rules.
   * Keep the header/body policy local to this grammar: every named box has no
   * prelude and contains declarations/comments only. Header comments are trivia,
   * not a body comment.
   */
  const PageMarginBox = node<AtRuleBlock>(
    'PageMarginBox',
    sequence(
      g.MarginAtKeyword,
      many(g.BlockCommentToken),
      literal('{'),
      many(choice(
        g.Comment,
        g.Declaration,
        literal(';')
      )),
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      null,
      statementChildren(
        children,
        true
      )
    ), rawChildren), span)
  );

  /*
   * The shared AST deliberately retains a static page selector as an existing
   * grammar-owned Any, just as the CSS route does. `#{...}` remains
   * excluded by AtRulePrelude rather than being flattened.
   */
  const PageBlock = node<AtRuleBlock>(
    'PageBlock',
    sequence(
      g.PageAtKeyword,
      g.AtRulePrelude,
      literal('{'),
      many(choice(
        g.Comment,
        g.Declaration,
        g.PageMarginBox,
        literal(';')
      )),
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      scssOptionalValue(children[1]),
      statementChildren(
        children.slice(
          3,
          -1
        ),
        true
      )
    ), rawChildren), span)
  );

  /*
   * The inner names are a finite CSS family.  Keep each descriptor block
   * declaration/comment-only and retain the outer static font list as the
   * existing grammar-owned Any fact; dynamic SCSS headers are not flattened.
   */
  const FontFeatureValueBlock = node<AtRuleBlock>(
    'FontFeatureValueBlock',
    sequence(
      g.FontFeatureValueAtKeyword,
      many(g.BlockCommentToken),
      literal('{'),
      many(choice(
        g.Comment,
        g.Declaration,
        literal(';')
      )),
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      null,
      statementChildren(
        children,
        true
      )
    ), rawChildren), span)
  );
  const FontFeatureValuesBlock = node<AtRuleBlock>(
    'FontFeatureValuesBlock',
    sequence(
      g.FontFeatureValuesAtKeyword,
      g.AtRulePrelude,
      literal('{'),
      many(choice(
        g.Comment,
        g.FontFeatureValueBlock
      )),
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      scssOptionalValue(children[1]),
      statementChildren(children.slice(
        3,
        -1
      ))
    ), rawChildren), span)
  );

  /**
   * `@supports`, `@media` or `@container` in a rule: each its root form's header, with a
   * body that also holds declarations.
   */
  const NestedConditionalBlock = node<AtRuleBlock>(
    'NestedConditionalBlock',
    choice(
      sequence(
        g.SupportsAtKeyword,
        g.SupportsPrelude,
        literal('{'),
        g.nestedBody,
        literal('}')
      ),
      sequence(
        g.MediaAtKeyword,
        g.QueryPrelude,
        literal('{'),
        g.nestedBody,
        literal('}')
      ),
      sequence(
        g.ContainerAtKeyword,
        g.ContainerPrelude,
        literal('{'),
        g.nestedBody,
        literal('}')
      )
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      requireValue(children[1]),
      statements(
        children.slice(
          3,
          -1
        ),
        true
      )
    ), rawChildren), span)
  );

  /** `@starting-style` in a rule: the root header, with a body that also holds declarations. */
  const NestedStartingStyleBlock = node<AtRuleBlock>(
    'NestedStartingStyleBlock',
    sequence(
      g.StartingStyleAtKeyword,
      g.AtRulePrelude,
      literal('{'),
      g.nestedBody,
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      scssOptionalValue(children[1]),
      statements(
        children.slice(
          3,
          -1
        ),
        true
      )
    ), rawChildren), span)
  );

  /** `@layer` in a rule: the root header, with a body that also holds declarations. */
  const NestedLayerBlock = node<AtRuleBlock>(
    'NestedLayerBlock',
    sequence(
      g.LayerAtKeyword,
      g.AtRulePrelude,
      literal('{'),
      g.nestedBody,
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      scssOptionalValue(children[1]),
      statements(
        children.slice(
          3,
          -1
        ),
        true
      )
    ), rawChildren), span)
  );
  const FontFace = node<AtRuleBlock>(
    'FontFace',
    sequence(
      caseInsensitiveWord('@font-face'),
      literal('{'),
      many(choice(
        g.Comment,
        g.Declaration
      )),
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      '@font-face',
      null,
      statements(
        children.slice(
          2,
          -1
        ),
        true
      )
    ), rawChildren), span)
  );
  const CounterStyle = node<AtRuleBlock>(
    'CounterStyle',
    sequence(
      caseInsensitiveWord('@counter-style'),
      g.Keyword,
      literal('{'),
      many(choice(
        g.Comment,
        g.Declaration
      )),
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      '@counter-style',
      requireKeyword(children[1]),
      statements(
        children.slice(
          3,
          -1
        ),
        true
      )
    ), rawChildren), span)
  );

  /*
   * `@property` names are custom-property names, not ordinary CSS keywords:
   * the mandatory `--` prefix must be retained in the typed prelude. Keeping
   * the prefix and identifier as grammar leaves also means interpolation cannot
   * slip through as a flattened string.
   */
  const PropertyName = node<Keyword>(
    'PropertyName',
    noTrivia(sequence(
      literal('--'),
      g.Identifier
    )),
    children => keyword(`${requireToken(children[0]).value}${requireToken(children[1]).value}`)
  );
  const PropertyAtRule = node<AtRuleBlock>(
    'PropertyAtRule',
    sequence(
      caseInsensitiveWord('@property'),
      g.PropertyName,
      literal('{'),
      many(choice(
        g.Comment,
        g.Declaration
      )),
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      '@property',
      requireKeyword(children[1]),
      statements(
        children.slice(
          3,
          -1
        ),
        true
      )
    ), rawChildren), span)
  );

  /*
   * A keyframe stop: the CSS `keyframeSelector`, or an interpolated simple
   * selector naming one (`#{$step}`), the same typed interpolation a selector
   * compound reads. The CSS arm leads, and `#{` cannot start a CSS stop, so a
   * stop that opens with an interpolation reaches the second arm.
   *
   * Known gap: a stop whose identifier comes BEFORE an interpolation
   * (`foo#{$s}`, `foo-#{$s}`) does not parse. The CSS arm commits on `foo`, and
   * the `#{` after it then fails the keyframe block.
   */
  const keyframeStop = choice(g.keyframeSelector, g.InterpolatedSimple);

  /*
   * Keyframes already fit the canonical AtRuleBlock + Ruleset model: the at-rule
   * name/prelude and every descriptor block remain structured.  The header stays
   * static; an interpolated header needs typed interpolation rather than raw
   * text capture.
   */
  const KeyframeBlock = node<Ruleset>(
    'KeyframeBlock',
    sequence(
      keyframeStop,

      /*
       * Comments are valid selector-list delimiters.  Keep them as grammar
       * facts (and statement comments only when they are actual body items),
       * matching the CSS keyframe list without source recovery.
       */
      many(sequence(
        many(g.Comment),
        literal(','),
        many(g.Comment),
        keyframeStop
      )),
      many(g.Comment),
      literal('{'),
      many(choice(
        g.Comment,
        g.Declaration,
        literal(';')
      )),
      literal('}')
    ),
    (children, _fields, _span, rawChildren) => withBlockBody(rule(
      keyframeSelectorList(children),
      statementChildren(
        children.slice(
          2,
          -1
        ),
        true
      )
    ), rawChildren)
  );

  /*
   * A keyframe name is a static quoted value: `g.LiteralQuoted` leaves a real
   * `#{` opener unconsumed so the dynamic form is rejected here rather than
   * flattened into a static `Quoted` node.
   */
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
      many(choice(
        g.Comment,
        g.KeyframeBlock
      )),
      literal('}')
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      requireToken(children[0]).value,
      requireValue(children[1]),
      statementChildren(children.slice(
        3,
        -1
      ))
    ), rawChildren), span)
  );

  /*
   * Static selector structure is grammar-owned too: selector lists and compact
   * compounds do not pass through a text bridge. SCSS-specific interpolation,
   * attribute selectors and pseudo arguments remain explicit
   * follow-up families rather than being flattened into a string fallback.
   */

  /** An interpolation and the name text and interpolations glued after it: a selector simple after its sigil or `&`. */
  const interpolatedSimpleRest = sequence(
    g.SassInterpolation,
    many(choice(g.SassInterpolation, selectorTextRun))
  );

  /*
   * The leading `.`/`#` is a class/id sigil, and it must not claim the `#` that
   * OPENS an interpolation. Without the boundary the optional prefix consumed
   * the `#` of `#{`, the interpolation then found `{` instead of `#{`, and the
   * whole production failed — which is why `.#{$x}` and `a#{$x}` parsed while
   * `#{$x}` did not. Interpolation BODIES vary by dialect; interpolation
   * POSITIONS do not, so an interpolation that can continue a compound can also
   * start one. The boundary is stated on the sigil rather than by reordering
   * arms because `optional(...)` here commits: nothing backtracks into it.
   */
  const InterpolatedSimple = node<SimpleSelector>(
    'InterpolatedSimple',
    noTrivia(sequence(
      optional(regex(/[.#](?!\{)|::?/)),
      many(selectorTextRun),
      interpolatedSimpleRest
    )),
    children => interpolatedSimpleSelector(interpolationFromTemplateChildren(children))
  );

  /**
   * `&` with the suffix glued after it, as one token (Sass "Adding Suffixes": `&--b`
   * in `.a` is `.a--b`), the way Less and `.jess` read it. A glued `#{` continues the
   * same token (`&-#{$x}`), so every suffix reaches core in one shape. A percentage
   * (`&1%`) is the one other form, as CSS reads it in a compound.
   */
  const NestingSelector = node<SimpleSelector>(
    'SimpleSelector',
    noTrivia(sequence(
      regex(/&(?:\d+(?:\.\d+)?%|(?:[-_a-zA-Z0-9\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))*)/),
      optional(interpolatedSimpleRest)
    )),
    children => (children.length === 1
      ? simpleSelector(requireToken(children[0]).value)
      : interpolatedSimpleSelector(interpolationFromTemplateChildren(children)))
  );

  /*
   * SCSS placeholder selectors are selector syntax, not declarations or a
   * runtime-only marker, and they are an ordinary `SimpleSelector` -- a
   * placeholder needs no node kind of its own because its SPELLING is what
   * makes it one.
   *
   * The `%` sigil is LOWERED to the canonical `\\` spelling here, so `%name` and
   * the `.jess` `\\name` reduce to the same node and extend across dialects.
   * `.jess` cannot spell it `%name` (`%` is modulo there), and it needs no
   * grammar arm of its own: `\\name` already parses as a plain `SimpleSelector`
   * through the shared escape-aware identifier terminal
   * (`@jesscss/parser-shared` `recognition.ts` `simpleSelector`), and its text
   * is already `\\name`. Adding a dedicated `\\`-arm ahead of `Simple` would
   * instead STEAL every genuine CSS escape (`\3A hover`, `\@media`), so the
   * spelling is deliberately left to that terminal and recognized by predicate.
   *
   * Why two backslashes and not one: in CSS a `\` begins an escape, so the
   * source `\\name` is the escape sequence for a literal `\` followed by `name`
   * -- a well-formed identifier (css-syntax-3 section 4.3.7 "consume an escaped code
   * point") whose value is `\name`. As a type selector that can only match an
   * element named `\name`, and no such element type exists in HTML, SVG or MathML
   * (selectors-4 section 5.1). A placeholder is therefore INERT BY CONSTRUCTION rather
   * than by a suppression rule the engine has to remember -- suppression exists
   * to match dart-sass's output, not to make the selector safe. A single `\`
   * would instead escape the first letter (`\name` == the type selector `name`),
   * which is a real element-matching selector and the opposite of inert.
   *
   * Interpolated placeholder names need a typed interpolation model and are
   * deliberately excluded.
   */
  const Placeholder = node<SimpleSelector>(
    'SimpleSelector',
    regex(/%-?[_a-zA-Z\u0080-\uffff][-_a-zA-Z0-9\u0080-\uffff]*/),
    children => simpleSelector(`\\\\${requireToken(children[0]).value.slice(1)}`)
  );

  /**
   * The shared gate on a broken An+B, where SCSS's `#{` does not break one: the `#`
   * of `:nth-child(-n + #{$num})` (Foundation `util/_mixins.scss`) opens the offset.
   * One character class differs from `parser-shared`'s rule, and nothing else.
   * TODO(jess#603): share the rule; until then a change to it is made in both.
   */
  const MalformedPseudoSelectorNumericArgument = regex(/(?:[-+]?\d*\.\d|[-+]?\d*n(?:[ \t\n\r\f]*[+-][ \t\n\r\f]*(?:\)|[^0-9 \t\n\r\f#]|#(?!\{)|\d+[_a-zA-Z\u0080-\uffff\\]))|[+-][ \t\n\r\f]+(?:\d*n|n)|[-+]?\d+[ \t\n\r\f]+n|[-+]?\d+[ \t\n\r\f]*[+-][ \t\n\r\f]*n)/i);

  /*
   * A static functional pseudo is still a canonical SimpleSelector leaf. Its
   * argument is grammar-recognized (including balanced groups, brackets,
   * strings, and comments) rather than post-parse text recovery. Every chunk
   * excludes a real SCSS `#{` opener, so an interpolation stays a typed part of
   * the argument (`pseudoArgumentFrom`) and is never flattened into this static
   * spelling, while selector-valued arguments retain their existing canonical
   * spelling inside the containing SimpleSelector.
  */
  const staticPseudoChunk = regex(/(?:[^()\[\]'"#\/]|#(?!\{)|\/(?!\*))+/);

  /* Parenthesis and bracket nesting are the same opaque pseudo-argument fact. */
  const PseudoArgumentGroup = node<string | Interpolation>(
    'PseudoArgumentGroup',
    noTrivia(choice(
      sequence(literal('('), many(choice(g.PseudoArgumentGroup, g.LiteralQuoted, g.BlockCommentToken, g.SassInterpolation, staticPseudoChunk)), literal(')')),
      sequence(literal('['), many(choice(g.PseudoArgumentGroup, g.LiteralQuoted, g.BlockCommentToken, g.SassInterpolation, staticPseudoChunk)), literal(']'))
    )),
    pseudoArgumentFrom
  );

  /**
   * A functional pseudo's argument, as opaque text: groups, strings, comments and holes
   * are read so they can hold a `)`. A string when it holds no hole, else one interpolation.
   */
  const PseudoArgument = node<string | Interpolation>(
    'PseudoArgument',
    noTrivia(oneOrMore(choice(
      g.PseudoArgumentGroup,
      g.LiteralQuoted,
      g.BlockCommentToken,
      g.SassInterpolation,
      staticPseudoChunk
    ))),
    pseudoArgumentFrom
  );

  /*
   * Pseudos share a glued `:name` / `:name(` opener. Route it once, then let the
   * selected branch own that opener through `routed()` so the public
   * semantic pseudo CST labels keep their source span. The name is the CSS
   * base's opener, so it may start `--` (`:--heading`, css-extensions-1
   * `<custom-selector>`); the local `identOrFunction` is the value position's.
   */
  const pseudoIdentOrFunction = token(noTrivia(sequence(
    pseudoColon,
    g.identOrFunction
  )));

  /*
   * A relative selector (a `:has()` argument) may open with a child/sibling
   * combinator (`:has(> .b)`). The outer selector grammar forbids a leading
   * combinator, so this pseudo-private branch admits an optional relative one and
   * emits a `RelativeSelector`. A leading `||`/`|` is
   * namespace syntax, not a relative combinator, so it is excluded (mirrors the
   * css/less landings).
   */
  const scssRelativeSelectorCombinator = choice(
    literal('>'),
    literal('+'),
    literal('~')
  );
  const RelativeSelector = node<SelectorBranch>(
    'RelativeSelector',
    parser(
      { trivia: whitespace },
      sequence(
        optional(scssRelativeSelectorCombinator),
        g.ComplexSelector
      )
    ),
    (children) => {
      const branch = children.find(isSelectorBranch)!;
      if (children.length === 1) {
        return branch;
      }
      const lead = scssRelativeCombinator(children[0]);
      return relativeSelector(lead, branchSegments(branch));
    }
  );

  /*
   * The strict selector-argument pseudos (`:not`/`:has`/`:matches`) take a
   * selector-ONLY argument: a (relative) selector list with no general-any text
   * fallback, so `:not(2n+1)` fails the selector and rejects the whole pseudo. The
   * non-relative shape reduces identically to `g.SelectorList`; the retained
   * `SelectorList` becomes structured `PseudoSelector.args`, never joined at parse.
   */
  /*
   * An interpolated member (`:not(a#{$x})`) is an ordinary interpolated simple
   * INSIDE the retained `SelectorList`: interpolation POSITIONS are dialect
   * invariant, so the argument of a selector-valued pseudo admits interpolation
   * exactly where a top-level selector does. Core resolves those members per
   * frame (`resolveSimpleText` recurses through `PseudoSelector.args`); the
   * static `pseudoCanonical` join is reserved for an interpolation-free
   * argument. This production was briefly narrowed to reject interpolation
   * outright while the serializer dropped it — see ledger row **P21**.
   */
  const SelectorOnlyPseudoArgument = node<SelectorList>(
    'SelectorOnlyPseudoArgument',
    parser(
      { trivia: whitespace },
      sequence(
        g.RelativeSelector,
        many(sequence(
          literal(','),
          g.RelativeSelector
        ))
      )
    ),
    children => selist(...children.filter(isSelectorBranch))
  );
  const NthPseudo = node<SimpleToken>(
    'NthPseudo',

    /*
       * `:nth-child`/`:nth-last-child`: a bare `<An+B>` OR `<An+B> of <selector>`
       * (Selectors-4 §6.6.2). Dispatched by the shared `g.NthChildPseudoSelectorName`
       * so `of S` is admitted only on the child index. An+B input cannot first try
       * the selector-valued arm: `-n+2` has a valid selector prefix (`-n`) but is
       * not a complete selector argument. Its complete static grammar owns the
       * whole argument, and the numeric malformed-prefix gate prevents a broken
       * An+B form from falling through to ordinary raw pseudo content.
       */
    sequence(
      routed(),
      choice(
        g.TypedNthPseudoArgument,
        sequence(
          not(g.MalformedPseudoSelectorNumericArgument),
          g.PseudoArgument
        )
      ),
      literal(')')
    ),

    /*
       * The CSS base's typed An+B arm (`TypedNthPseudoArgument`) reads a
       * well-formed argument with its padding, its `of S` list through this
       * dialect's `SelectorList`, so the pseudo keeps it structured (`arg` /
       * `args`) and core spells it, unspaced (ledger F2). Any other argument
       * is the opaque raw text it always was.
       */
    children => nthPseudoFrom(requireToken(children[0]).value, children[1])
  );
  const NthTypePseudo = node<SimpleToken>(
    'NthTypePseudo',

    /*
       * `:nth-of-type`/`:nth-last-of-type` (and `:nth-col`/`:nth-last-col`): a BARE `<An+B>` only — Selectors-4
       * §6.6.2 defines no `of S` tail for the type-index families. The
       * `not(sequence(g.NthExpression, g.NthOfKeyword))` guard rejects
       * an `<An+B> of …` argument so `:nth-of-type(2n of .a)` fails rather than
       * being captured as opaque text (the CSS-aligned owner decision), matching
       * the css/jess landings.
       */
    sequence(
      routed(),
      choice(
        g.TypedOfTypePseudoArgument,
        sequence(
          not(g.MalformedPseudoSelectorNumericArgument),
          not(parser(
            { trivia: whitespace },
            sequence(
              g.NthExpression,
              g.NthOfKeyword
            )
          )),
          g.PseudoArgument
        )
      ),
      literal(')')
    ),
    children => nthPseudoFrom(requireToken(children[0]).value, children[1])
  );

  /*
   * `:lang()` / `:dir()`: the CSS base's structured arguments (a language
   * range `List`, a direction `Keyword`), never kept as text. Each owns the
   * padding inside its parens.
   */
  const LangPseudo = node<SimpleToken>(
    'LangPseudo',
    sequence(
      routed(),
      g.LangPseudoArgument,
      literal(')')
    ),
    children => requireStructuredPseudo(requireToken(children[0]).value, children[1])
  );

  /* `:dir( <ident> )`, the CSS base's argument. */
  const DirPseudo = node<SimpleToken>(
    'DirPseudo',
    sequence(
      routed(),
      g.DirPseudoArgument,
      literal(')')
    ),
    children => requireStructuredPseudo(requireToken(children[0]).value, children[1])
  );
  const StructuredPseudo = node<SimpleToken>(
    'StructuredPseudo',

    /*
       * Parser = STRUCTURE + trivia only: keep the parsed `SelectorList` as `args`
       * and DO NOT join — core serialization owns the inline `:not(a, b)` rule
       * (`pseudoCanonical`). `SelectorOnlyPseudoArgument` is the one parse of
       * the static argument; an interpolated argument fails there and, with no
       * text fallback for these names, rejects exactly as before.
       * Whitespace around the argument and a comment before the `)` are trivia
       * here, so the structured arg normalizes them away (`:not( .b )` is
       * `:not(.b)`) via `pseudoCanonical`, matching the other dialects
       * (Selectors-4; the residual SCSS surrounding-whitespace divergence). A
       * comment before the argument is not: `:not( /*x*\/ .a)` is `InvalidPseudo`.
       */
    sequence(
      routed(),
      parser(
        { trivia: forgivingListTrivia },
        sequence(
          SelectorOnlyPseudoArgument,
          literal(')')
        )
      )
    ),
    children => pseudoSelector(
      scssPseudoName(requireToken(children[0]).value),
      requireSelectorList(children.find(isSelectorList))
    )
  );

  /*
   * The CSS base's rest of a `:is()` / `:where()` item, reading SCSS's `#{…}`
   * there as a selector does, so it evaluates in a kept item.
   */
  const ForgivingSelectorRest = node(
    'ForgivingSelectorRest',
    sequence(
      not(choice(literal(','), literal(')'))),
      oneOrMore(choice(
        g.SassInterpolation,
        sequence(
          not(choice(literal(','), literal(')'), literal('#{'))),
          scanTo(choice(literal(','), literal(')'), literal('#{')), { skip: [balanced('(', ')'), balanced('[', ']'), balanced('{', '}')] })
        )
      ))
    ),
    children => forgivingSelectorRest(children)
  );

  /* `:is()` / `:where()`: the CSS base's forgiving selector list, over SCSS's own `RelativeSelector`. */
  const ForgivingPseudo = node<SimpleToken>(
    'StructuredPseudo',
    sequence(
      routed(),
      parser(
        { trivia: forgivingListTrivia },
        sequence(
          g.ForgivingSelectorList,
          literal(')')
        )
      )
    ),
    children => pseudoSelector(
      scssPseudoName(requireToken(children[0]).value),
      requireSelectorList(children.find(isSelectorList))
    )
  );

  /** `:global(…)` and `:local(…)`, whose argument stays text in one simple selector. */
  const GlobalLocalPseudo = node<SimpleSelector>(
    'GlobalLocalPseudo',

    /*
       * `:global(…)`/`:local(…)` retain the opaque, comma-normalized selector text
       * inside the containing SimpleSelector — they are sealed and never structured.
        */
    sequence(
      routed(),
      g.PseudoArgument,
      literal(')')
    ),
    children => functionalPseudoFrom(requireToken(children[0]).value, children[1])
  );

  /** Any other `:name(…)`, whose argument, which may be empty, stays text in one simple selector. */
  const GenericFunctionPseudo = node<SimpleSelector>(
    'GenericPseudo',

    /*
       * Generic glued functions remain the general-any class. Known selector and
       * nth families are routed before this branch, so malformed arguments stay
       * committed to the known branch and cannot fall through here. An empty
       * argument is one (`x:f() .b`).
       */
    sequence(
      routed(),
      optional(g.PseudoArgument),
      literal(')')
    ),
    children => functionalPseudoFrom(requireToken(children[0]).value, children.length === 3 ? children[1] : '')
  );
  const GenericBarePseudo = node<SimpleSelector>(
    'GenericPseudo',
    routed(),
    children => simpleSelector(requireToken(children[0]).value)
  );

  /**
   * A known pseudo its argument rule cannot read (`x:not(1)`, `:has()`, `:nth-child(2n+)`).
   * Its block makes this a rule, and a routed arm has no way back to the prelude
   * reading, so it parses here and the error sits on the pseudo (ledger P45).
   */
  const InvalidPseudo = node<SimpleSelector>(
    'InvalidPseudo',
    sequence(
      routed(),
      optional(g.RulePreludeRest),
      literal(')')
    ),
    (_children, _fields, span, _rawChildren, _triviaLog, state) => unreadablePseudo(span, state)
  );
  const PseudoSelectorDispatch = dispatch(
    pseudoIdentOrFunction,
    caseInsensitive([':nth-child(', ':nth-last-child('], choice(NthPseudo, InvalidPseudo)),
    caseInsensitive([':nth-of-type(', ':nth-last-of-type(', ':nth-col(', ':nth-last-col('], choice(NthTypePseudo, InvalidPseudo)),
    caseInsensitive([':is(', ':where('], choice(ForgivingPseudo, InvalidPseudo)),
    caseInsensitive([':not(', ':has(', ':matches(', ':host(', ':host-context(', '::slotted('], choice(StructuredPseudo, InvalidPseudo)),
    caseInsensitive([':global(', ':local('], choice(GlobalLocalPseudo, InvalidPseudo)),
    caseInsensitive(':lang(', choice(LangPseudo, InvalidPseudo)),
    caseInsensitive(':dir(', choice(DirPseudo, InvalidPseudo)),
    caseInsensitive([
      ':nth-child',
      ':nth-last-child',
      ':nth-of-type',
      ':nth-last-of-type',
      ':nth-col',
      ':nth-last-col',
      ':is',
      ':where',
      ':not',
      ':has',
      ':matches'
    ], not(routed())),
    when(endsWith('('), GenericFunctionPseudo),
    otherwise(GenericBarePseudo)
  );
  const PseudoSelector = node<SimpleToken>(
    'PseudoSelector',
    PseudoSelectorDispatch,
    children => children.find(isSimpleToken)!
  );
  const CompoundSelector = node<SelectorTerm>(
    'CompoundSelector',
    noTrivia(sequence(
      oneOrMore(choice(
        g.NestingSelector,
        parser(
          { trivia: whitespace },
          g.AttributeSelector
        ),
        g.PseudoSelector,
        g.Placeholder,
        g.InterpolatedSimple,
        g.NamespaceTypeSelector,
        g.BasicSelector
      )),
      not(pseudoColon)
    )),
    children => selectorTermFromTokens(children.filter(isSimpleToken))
  );
  const scssCombinator = choice(
    literal('||'),
    literal('>'),
    literal('+'),
    literal('~')
  );

  /*
   * The separator between compound selectors may be an explicit combinator
   * (`>`, `+`, `~`, `||`) or just ambient trivia, which SCSS treats as the
   * descendant combinator. Combinators are folded inline exactly as the CSS
   * base does — there is no `ComplexTail` wrapper node, so the concrete tree
   * converges to CSS's `ComplexSelector` shape. `|` is not a combinator here:
   * it is a namespace prefix bound into a single type selector.
   */
  const ComplexSelector = node<SelectorBranch>(
    'ComplexSelector',
    sequence(
      g.CompoundSelector,
      many(sequence(
        optional(scssCombinator),
        g.CompoundSelector
      ))
    ),
    (children) => {
      const segments: Array<{ combinator?: ScssSegmentCombinator; term: SelectorTerm }> = [];
      let combinator: ScssSegmentCombinator = ' ';
      for (const child of children) {
        if (isSelectorTerm(child)) {
          segments.push(segments.length === 0 ? { term: child } : { combinator, term: child });
          combinator = ' ';
          continue;
        }
        combinator = scssCombinatorText(child);
      }
      return selectorBranchOf([segments[0]!, ...segments.slice(1)]);
    }
  );

  /*
   * A ruleset's selector list carries the STATEMENT's start offset: the
   * renderer reads `sourceStartOf(node.selector)` for a `Ruleset`, because a
   * `Ruleset` itself has no span of its own. Without it the root trivia cursor
   * never advances past a rule. Less spans exactly its two ruleset selector
   * productions and leaves its pseudo-argument selector list unspanned; the
   * pseudo-argument list here is left alone for the same reason — it is never a
   * `Ruleset`'s selector, so a span there would move the tree for nothing.
   */

  /*
   * The NESTED ruleset's selector list carries the ORDINARY selector item shapes
   * (`BasicSelector`/`CompoundSelector`/`ComplexSelector`, whatever each item
   * reduces to) and, because this is a nesting context, ADDS `RelativeSelector`
   * as one more admissible item — produced only when an item opens with a
   * leading combinator (`> .a`). Items MIX freely (`> .a, .b`). Its node NAME is
   * the canonical `SelectorList` — the same as the top-level list — so all four
   * dialects converge on one nested-selector-list node name (P29 / COMPOSE §9);
   * only the rules-map KEY (`NestedSelector`) stays distinct.
   */
  const NestedSelector = node<SelectorList>(
    'SelectorList',
    oneOrMoreSep(
      g.RelativeSelector,
      literal(',')
    ),
    (children, _fields, span) => withSourceSpan(selist(...children.filter(isSelectorBranch)), span)
  );

  /*
   * SCSS `@extend` is a rule-body instruction, not a synthetic statement node.
   * Its target stays a typed selector list and is hoisted onto the carrying
   * Ruleset through the existing canonical extendInstructions field.
   *
   * `!optional` is PARSED and recorded losslessly on the instruction. It selects
   * missing-target diagnostics the engine does not model yet: today a miss is
   * silently ignored for BOTH spellings, so `!optional` is already behaviourally
   * correct and it is the UNMARKED form that is too permissive (dart-sass errors
   * with "The target selector was not found"). Recording the authored flag now
   * means that diagnostic lands as an engine change alone rather than needing a
   * re-parse; dropping it would leave the two spellings indistinguishable in the
   * tree.
   */
  const Extend = node<ExtendInstruction>(
    'Extend',
    sequence(
      caseInsensitiveWord('@extend'),
      g.SelectorList,
      optional(caseInsensitiveWord('!optional')),
      optional(literal(';'))
    ),
    children => ({
      target: requireSelectorList(children[1]),

      /*
       * `partial: true` is Less's `all` semantics. Sass has no exact/all
       * distinction: `@extend` ALWAYS substitutes the target wherever it
       * appears, including as one segment of a complex selector, so
       * `%ph .c { ... }` plus `.a { @extend %ph; }` must reach `.a .c`.
       * Exact-only matching silently dropped every such extend.
       */
      partial: true,
      optional: children.some(child => isToken(child) && child.value.toLowerCase() === '!optional')
    })
  );

  /*
   * CSS's statement at-rule name, narrowed by the two things SCSS adds: its own
   * evaluated directives, which are never verbatim CSS output, and the
   * conditional group at-keywords, whose statement spelling CSS itself rejects.
   * Everything else CSS admits here stays admitted -- including every name with
   * a typed BLOCK production, because a block production never matches a
   * statement and CSS's own dispatch pairs each typed block with exactly this
   * statement arm (`choice(RoutedAtRuleStatement, <block>)`).
   */
  const StatementAtRuleName = token(noTrivia(sequence(
    not(sassDirectiveAtKeyword),
    not(g.ConditionalAtKeyword),
    not(g.ImportAtKeyword),
    g.AtIdentifier
  )));

  /*
   * The opaque BLOCK's name. It is the statement name minus the names that have
   * a typed block production, so the two polarities cannot drift: a name with a
   * typed header/body must report that production's own error rather than
   * silently degrading to opaque bytes, and `@charset`/`@namespace` have no
   * block spelling at all.
   *
   * `TypedAtKeywordSharedRoutes`, not `TypedAtKeyword`: SCSS has typed routes
   * for `@font-face`, `@counter-style` and `@property` but NOT for
   * `@color-profile`, `@font-palette-values`, `@position-try` or
   * `@view-transition`. Excluding a name this grammar cannot otherwise parse
   * would make that at-rule unparseable rather than better-diagnosed -- those
   * four must reach the opaque branch below.
   */
  const ScssGenericAtRuleName = token(noTrivia(sequence(
    not(statementOnlyAtKeyword),
    not(g.TypedAtKeywordSharedRoutes),
    g.StatementAtRuleName
  )));
  const UnknownAtRuleBlock = node<UnknownAtRuleBlock>(
    'UnknownAtRuleBlock',
    sequence(
      g.ScssGenericAtRuleName,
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

  /**
   * What is left of a rule's prelude when no selector reads the current token:
   * `font:bold 12px serif .title { … }`, `50% { … }`. The block makes this a rule, so
   * it parses, and the error sits on the prelude (ledger P45). It reads component
   * values up to the `{`, and a `;` or `}` ends it short of a rule. Its lead is a
   * closed character set without `@`, so a body's choice still dispatches on the first
   * character and an at-rule never enters here.
   */
  const RulePreludeRest = node<PreludeRest>(
    'RulePreludeRest',
    oneOrMore(choice(
      g.SassInterpolation,
      balanced('(', ')'),
      balanced('[', ']'),
      regex(/(?:[!$%&*+,\-.:<=>?^_`|~0-9A-Za-z\s\u0080-\uffff]|#(?!\{)|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n\r]*|\/(?![/*])|\\[\s\S]|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*')+/)
    )),
    (_children, _fields, span, _rawChildren, _triviaLog, state) => new PreludeRest(span.start, span.end, state)
  );

  /**
   * A root rule: a selector list, what no selector read of its prelude
   * ({@link RulePreludeRest}), or both, then a block.
   */
  const Ruleset = node<Ruleset>(
    'Ruleset',
    sequence(
      choice(
        sequence(g.SelectorList, choice(literal('{'), sequence(g.RulePreludeRest, literal('{')))),
        sequence(g.RulePreludeRest, literal('{'))
      ),
      ruleBody,
      literal('}')
    ),
    (children, _fields, _span, rawChildren) => ruleFromPrelude(children, rawChildren)
  );

  /** A rule in a block, as {@link Ruleset} is, with a selector that may lead with a combinator or `&`. */
  const NestedRuleset = node<Ruleset>(
    'NestedRuleset',
    sequence(
      choice(
        sequence(g.NestedSelector, choice(literal('{'), sequence(g.RulePreludeRest, literal('{')))),
        sequence(g.RulePreludeRest, literal('{'))
      ),
      ruleBody,
      literal('}')
    ),
    (children, _fields, _span, rawChildren) => ruleFromPrelude(children, rawChildren)
  );
  const Stylesheet = node<Stylesheet>(
    'Stylesheet',

    /*
     * Sass module directives are document-prefix syntax. Variables and comments
     * may surround them there, and @use/@forward may remain interleaved, but an
     * ordinary stylesheet item closes that prefix permanently. This is grammar
     * shape, not a reducer-time placement check.
     */
    sequence(
      many(choice(
        g.Comment,
        g.VariableDeclaration,
        g.ModuleDirective
      )),
      many(choice(
        g.Comment,
        g.ImportStatement,
        g.CharsetStatement,
        g.AtRuleStatement,
        g.VariableDeclaration,
        g.SassDirective,
        g.ConditionalBlock,
        g.StartingStyleBlock,
        g.LayerBlock,
        g.ScopeBlock,
        g.DocumentBlock,
        g.PageBlock,
        g.FontFeatureValuesBlock,
        g.FontFace,
        g.CounterStyle,
        g.PropertyAtRule,
        g.Keyframes,
        g.UnknownAtRuleBlock,
        g.Ruleset
      ))
    ),
    children => stylesheet(statements(children.flatMap(child => Array.isArray(child) ? child : [child])))
  );

  return {
    Stylesheet,
    VariableDeclaration,
    Comment,
    VariableReference,
    SassInterpolation,
    Quoted,
    LiteralQuoted,
    InterpolatedQuoted,
    CustomPropertyValue,
    InterpolatedUrlValue,
    InterpolatedValue,
    Paren,
    MapEntry,
    Map,
    MapOrGroup,
    EmptyList,
    ReturnRule,
    SassBodyDirective,
    FunctionRule,
    Square,
    ValueAtom,
    ArgumentGap,
    SpreadMark,
    MathUnary,
    MathProductOperator,
    MathTopProductOperator,
    MathSumOperator,
    MathProduct,
    MathSum,
    MathTopProduct,
    MathTopSum,
    ComparisonOperator,
    ValueLogicalAnd,
    ValueLogicalOr,
    ValueTerm,
    CallArgument,
    ValuePair,
    ArgumentPair,
    Value,
    InterpolatedProperty,
    CustomPropertyToken,
    customPropertyNameRest,
    CustomPropertyName,
    CustomPart,
    CustomInnerPart,
    CustomGroup,
    CustomValue,
    CustomDeclaration,
    Declaration,
    NestedPropertyMember,
    NestedPropertyDeclaration,
    ImportStatement,
    UseNamespace,
    ModuleDirective,
    ImportUrl,
    ImportLayer,
    ImportDeclaration,
    ImportSupports,
    ImportQualifier,
    ImportTail,
    MixinParameter,
    MixinParameters,
    MixinCallArgument,
    MixinContentBlock,
    MixinCallRule,
    ContentRule,
    MixinDefinitionRule,
    EachVariableName,
    EachBinding,
    EachRule,
    ForRule,
    IfCondition,
    IfAnd,
    IfTerm,
    IfAtom,
    IfComparison,
    IfBody,
    IfRule,
    WhileRule,
    DiagnosticDirective,
    QueryValue,
    QueryFeatureName,
    MediaFeatureOpener,
    MediaTypeTerm,
    QueryComparedHead,
    QueryFeature,
    QueryFunction,
    RoutedQueryFunction,
    GeneralDelim,
    MediaTest,
    SupportsTest,
    StyleTest,
    StyleFeature,
    SupportsAtom,
    GeneralTemplate,
    GeneralTemplateGroup,
    GeneralTemplateQuoted,
    Enclosed,
    SupportsFeature,
    SupportsInParens,
    SupportsNotKeyword,
    SupportsAndOrKeyword,
    SupportsCondition,
    AtRulePrelude,
    AtRulePreludeAtom,
    AtRulePreludeGroup,
    AtRulePreludeQuoted,
    StatementAtRuleName,
    StatementPrelude,
    AtRootFilterPrelude,
    AtRootSelectorPrelude,
    SassDirective,
    SassNestedDirective,
    SassControlDirective,
    ScopeBlock,
    NestedScopeBlock,
    ConditionalBlock,
    StartingStyleBlock,
    LayerBlock,
    DocumentBlock,
    PageMarginBox,
    PageBlock,
    FontFeatureValueBlock,
    FontFeatureValuesBlock,
    NestedConditionalBlock,
    NestedStartingStyleBlock,
    NestedLayerBlock,
    FontFace,
    CounterStyle,
    PropertyName,
    PropertyAtRule,
    KeyframeBlock,
    Keyframes,
    ScssGenericAtRuleName,
    UnknownAtRuleBlock,
    InterpolatedSimple,
    NestingSelector,
    Placeholder,
    MalformedPseudoSelectorNumericArgument,
    PseudoArgument,
    PseudoArgumentGroup,
    PseudoSelector,
    CompoundSelector,
    ComplexSelector,
    RelativeSelector,
    ForgivingSelectorRest,
    NestedSelector,
    Extend,
    RulePreludeRest,
    Ruleset,
    NestedRuleset,
    rw: whitespace,
    whitespace,
    nestedBody,
    AtRootContinuation
  };
};

export const scssGrammar = compose([cssBaseRules, unknownAtRuleRecognition, cssPseudoSyntax, rules<ScssRules>(
  { trivia: whitespace, scanSkip: [blockComment, lineComment, scssScanSkipDoubleString, scssScanSkipSingleString] },
  scssFactory
)], { hostMode: 'ast' });

/** AST artifact with Parseman line/column tracking enabled. */
export const scssPositionsGrammar = compose([cssBaseRules, unknownAtRuleRecognition, cssPseudoSyntax, rules<ScssRules>(
  { trivia: whitespace, scanSkip: [blockComment, lineComment, scssScanSkipDoubleString, scssScanSkipSingleString], trackLines: true },
  scssFactory
)], { hostMode: 'ast' });

export const scssCstGrammar = compose([cssBaseRules, unknownAtRuleRecognition, cssPseudoSyntax, rules<ScssRules>(
  { trivia: whitespace, scanSkip: [blockComment, lineComment, scssScanSkipDoubleString, scssScanSkipSingleString] },
  scssFactory
)], { hostMode: 'cst' });

/** CST artifact with Parseman line/column tracking enabled. */
export const scssCstPositionsGrammar = compose([cssBaseRules, unknownAtRuleRecognition, cssPseudoSyntax, rules<ScssRules>(
  { trivia: whitespace, scanSkip: [blockComment, lineComment, scssScanSkipDoubleString, scssScanSkipSingleString], trackLines: true },
  scssFactory
)], { hostMode: 'cst' });
