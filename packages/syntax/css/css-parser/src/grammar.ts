/**
 * Canonical CSS grammar.
 *
 * CSS owns the shared stylesheet structure: rulesets, declarations, selectors,
 * values, standard at-rules, conditional query/supports/container preludes,
 * custom properties, pseudos, and opaque unknown CSS at-rules. Dialects should
 * reuse these rules unless they expand a specific value/selector/header shape
 * or add language-specific statements.
 *
 * Parseman reductions call core AST constructors directly in the default
 * artifact. The CST artifact is compiled from the same factory with
 * `hostMode: 'cst'` for language-service and dialect composition use.
 *
 * Dialect grammar dependents:
 * - Less: ../../../less/less-parser/src/grammar.ts
 * - SCSS: ../../../scss/scss-parser/src/grammar.ts
 * - Jess: ../../../jess/jess-parser/src/grammar.ts
 */
import { balanced, classifiedTrivia, choice, compose, composeLeaf, dispatch, endsWith, expect, field, keywords, literal, makeWhen, makeWord, many, matches, noTrivia, node, not, oneOrMore, oneOrMoreSep, optional, otherwise, parser, peek, regex, routed, rules, scanTo, sequence, startsWith, token, when } from 'parseman' with { type: 'macro' };
import type { Combinator } from 'parseman';
import { cssSyntax } from '@jesscss/parser-shared/recognition';
import { cssPseudoSyntax } from '@jesscss/parser-shared/pseudo-consts';
import {
  any,
  atRuleBlock,
  atRuleStatement,
  attributeSelectorFrom,
  authoredSource,
  authoredText,
  block,
  branchRest,
  commaListWithComments,
  fallbackCall,
  ifTestCall,
  blockStatements,
  branchSegments,
  charsetPreludeFrom,
  queryConditionChain,
  queryFeatureBlock,
  generalEnclosedGroup,
  queryFeatureContents,
  enclosedCall,
  enclosedContentText,
  queryFunctionCall, unicodeRangeText,
  styleFeature,
  supportsDeclaration,
  queryValueRatio,
  color,
  complexSegments,
  componentRun,
  cssRelativeCombinator,
  decl,
  dimension,
  documentStatements,
  firstValue,
  flattenSequences,
  foldOperation,
  funcCall,
  functionOpenName,
  importPrelude,
  interpolationFromTemplateChildren,
  isAtRuleBlock,
  isDeclaration,
  isImportTarget,
  isKeyword,
  isNodeType,
  isSelectorBranch,
  anPlusBFrom,
  directionKeyword,
  forgivingSelectorItem,
  forgivingSelectorList,
  forgivingSelectorRest,
  isAnPlusB,
  isNthArgument,
  isSelectorList,
  languageRangeList,
  nthArgument,
  isSimpleToken,
  isValue,
  isValueSlotValue,
  parenGroupContent,
  keyframeSelectorList,
  keyword,
  list,
  unknownAtRuleBlock,
  optionalValue,
  parenGroupBlock,
  quoted,
  relativeSelector,
  rule,
  RulePreludeRest as RulePreludeRestNode,
  rulesetStatements,
  selectorArgumentText,
  selectorBranches,
  selectorBranchOf,
  selectorTermFromTokens,
  selist,
  semanticTextWithTriviaGaps,
  semicolonGroupedCall,
  simpleSelector,
  sourceStartOf,
  sourceText,
  spaced,
  structuredPseudoFrom,
  stylesheet,
  tokenText,
  unreadableRulePrelude,
  url,
  valueChildren,
  valueSlot,
  valueSlotChildren,
  withAuthoredSeparators,
  withBlockBody,
  withSourceSpan
} from '@jesscss/core/ast';
import type {
  AtRuleBlock,
  Declaration,
  ValueNode
} from '@jesscss/core/ast';

type GrammarRuleName =
  | 'AtRulePrelude'
  | 'AtRulePreludeSegments'
  | 'AtRuleStatement'
  | 'AttributeModifier'
  | 'AttributeNamespace'
  | 'AttributeOperator'
  | 'AttributeSelector'
  | 'AttributeValue'
  | 'BasicSelector'
  | 'BlockCommentToken'
  | 'CalcCall'
  | 'CalcIdentOrFunction'
  | 'CalcParen'
  | 'CalcProduct'
  | 'CalcSequence'
  | 'CalcSum'
  | 'CalcValue'
  | 'MathFunction'
  | 'CharsetPrelude'
  | 'CharsetStatement'
  | 'Color'
  | 'ComplexSelector'
  | 'CompoundSelector'
  | 'ConditionalBlock'
  | 'ConditionalGroupAtRule'
  | 'ContainerPrelude'
  | 'ContainerQueryAtom'
  | 'ContainerStyleQuery'
  | 'ContainerQueryFunction'
  | 'ContainerQueryClause'
  | 'ContainerQueryCondition'
  | 'ContainerQueryInParens'
  | 'ContainerQueryPrelude'
  | 'ConditionalAtKeyword'
  | 'ContainerAtKeyword'
  | 'CustomPropertyName'
  | 'IdentToken'
  | 'DescriptorAtKeyword'
  | 'DocumentAtKeyword'
  | 'DoubleQuotedText'
  | 'FontFeatureValueAtKeyword'
  | 'FontFeatureValuesAtKeyword'
  | 'GenericAtRuleName'
  | 'ImportantToken'
  | 'KeyframesAtKeyword'
  | 'LayerAtKeyword'
  | 'MalformedPseudoSelectorNumericArgument'
  | 'MarginAtKeyword'
  | 'MediaAtKeyword'
  | 'NthExpression'
  | 'NthChildPseudoSelectorName'
  | 'NthPseudoSelectorName'
  | 'NthTypePseudoSelectorName'
  | 'NthOfKeyword'
  | 'PageAtKeyword'
  | 'PseudoSelectorCloseAhead'
  | 'QueryAndOr'
  | 'QueryComparisonOperator'
  | 'QueryFunctionOpen'
  | 'QueryGluedConnective'
  | 'QueryNot'
  | 'QueryOnly'
  | 'AtRuleKeyword'
  | 'ScopeAtKeyword'
  | 'SelectorArgumentPseudoSelectorName'
  | 'SingleQuotedText'
  | 'StartingStyleAtKeyword'
  | 'StatementAtRuleName'
  | 'SupportsAtKeyword'
  | 'UnicodeRangeToken'
  | 'UrlInner'
  | 'UrlOpen'
  | 'CustomProperty'
  | 'CustomValue'
  | 'Declaration'
  | 'DeclarationListAtRule'
  | 'PunctuationValue'
  | 'ParenValue'
  | 'SquareValue'
  | 'Identifier'
  | 'RawParenValue'
  | 'DescriptorBlock'
  | 'Dimension'
  | 'DocumentBlock'
  | 'FeatureValueBlock'
  | 'FontFeatureValuesBlock'
  | 'Enclosed'
  | 'EnclosedContent'
  | 'EnclosedGroup'
  | 'EnclosedQuoted'
  | 'ImportStatement'
  | 'ImportTarget'
  | 'ImportTail'
  | 'ImportTailBody'
  | 'ImportTailRaw'
  | 'ImportUrl'
  | 'ImportUrlUnquoted'
  | 'Important'
  | 'RoutedKeyword'
  | 'KeyframeBlock'
  | 'Keyframes'
  | 'Keyword'
  | 'LayerBlock'
  | 'LayerStatement'
  | 'LeadingDashRawPseudoArgument'
  | 'LangPseudoArgument'
  | 'MediaGeneralValue'
  | 'GeneralDelim'
  | 'DirPseudoArgument'
  | 'AnPlusB'
  | 'MarginAtRule'
  | 'NestedConditionalBlock'
  | 'NestedLayerBlock'
  | 'NestedStartingStyleBlock'
  | 'NamespaceTypeSelector'
  | 'NestingSelector'
  | 'OfTypePseudoArgument'
  | 'UnknownAtRuleBlock'
  | 'PageBlock'
  | 'Percentage'
  | 'Property'
  | 'PseudoArgument'
  | 'PseudoSelector'
  | 'RelativeSelector'
  | 'forgivingSelectorRestPart'
  | 'ForgivingSelectorRest'
  | 'ForgivingSelectorItem'
  | 'ForgivingSelectorList'
  | 'QueryClause'
  | 'QueryFeature'
  | 'RoutedQueryFunction'
  | 'QueryPrelude'
  | 'Quoted'
  | 'RulePreludeRest'
  | 'Ruleset'
  | 'ScopeBlock'
  | 'SelectorList'
  | 'StartingStyleBlock'
  | 'StylesheetAtRule'
  | 'StatementPrelude'
  | 'SupportsCondition'
  | 'SupportsFeature'
  | 'SupportsInParens'
  | 'SupportsIdentifier'
  | 'SupportsGroupCondition'
  | 'SupportsPrelude'
  | 'TopLevelRuleset'
  | 'TopLevelSelectorList'
  | 'TypedNthPseudoArgument'
  | 'TypedOfTypePseudoArgument'
  | 'UnicodeRange'
  | 'UnicodeRangeGroup'
  | 'Url'
  | 'Value'
  | 'ValueList'
  | 'ValueSequenceBeforeColon'
  | 'BranchRest'
  | 'BranchValues'
  | 'CurlyValue'
  | 'ValueSequence'
  | 'ValueTerm'
  | 'TypedValue'
  | 'VarCall'
  | 'VarFallback'
  | 'VarFallbackBrace'
  | 'VarFallbackBracket'
  | 'VarFallbackCall'
  | 'VarFallbackEmpty'
  | 'VarFallbackItem'
  | 'VarFallbackParen'
  | 'VarFallbackPunctuation'
  | 'VarFallbackTerm'

  /*
   * These seven were already rules-map keys but had never been declared here,
   * because nothing referenced them through `g.` — the map and this union are
   * different sets, and only a `g.` reference forces them to agree.
   */
  | 'AtRulePreludeWhitespace'
  | 'AtRulePreludeComma'
  | 'AtRulePreludeGroup'
  | 'AtRulePreludeQuoted'
  | 'AtRulePreludeText'
  | 'MediaInParens'
  | 'GluedConnectiveFunction'
  | 'QueryConnective'
  | 'MediaCondition'
  | 'MediaFeatureContents'
  | 'mediaGroupContents'
  | 'queryGroupRest'
  | 'styleGroupContents'
  | 'queryUrlBound'
  | 'queryMathBound'
  | 'queryVarBound'
  | 'queryUnicodeBound'
  | 'queryFunctionBound'
  | 'MediaTerm'
  | 'MediaTypeTerm'
  | 'QueryIdentOrFunctionTerm'
  | 'QueryFeatureContents'
  | 'keyframeSelector'
  | 'stylesheetBodyBlock'
  | 'declarationListBlock'
  | 'descriptorBodyBlock'
  | 'descriptorBodyItem'
  | 'declarationListItem'
  | 'declarationListDeclaration'
  | 'simpleSelectorAtom'
  | 'calcValueAtom'
  | 'valueAtom'
  | 'queryBoundTail'
  | 'SelectorOnlyPseudoArgument'
  | 'QueryFeatureName'
  | 'queryFeatureName'
  | 'MediaFeatureOpener'
  | 'mediaFeatureOpener'
  | 'QueryComparedHead'
  | 'queryComparedHead'
  | 'queryRangeName'
  | 'RoutedAtRuleStatement'
  | 'pseudoArgumentContent'
  | 'CustomPropertyValue'
  | 'QueryValue'
  | 'QueryTerm'
  | 'stylesheetBodyItem'
  | 'routedStylesheetBody'
  | 'routedDeclarationListBody'
  | 'calcFunctionArguments'
  | 'functionArgument'
  | 'functionArgumentGap'
  | 'branchLead'
  | 'varName'
  | 'VarFallbackOpener'
  | 'VarFallbackLead'
  | 'identOrFunction'
  | 'MediaTest'
  | 'MediaTestBody'
  | 'StyleTestBody'
  | 'StyleFeature'
  | 'StyleQueryContent'
  | 'StyleFeatureValue'
  | 'StyleInParens'
  | 'StyleCondition'
  | 'RoutedCustomPropertyValue'
  | 'SupportsTestBody'
  | 'SupportsTest'
  | 'StyleTest'
  | 'SupportsDeclaration';

/*
 * Rules that the shared recognition library defines keep its concrete
 * combinator type; the rest stay opaque. Flattening every rule to
 * `Combinator<unknown>` lost the value type of `token(...)`-backed rules such
 * as `AtRuleKeyword`, which `dispatch(...)` requires to be `Combinator<string>`.
 */
type GrammarSelf = {
  readonly [K in GrammarRuleName]: K extends keyof typeof cssSyntax
    ? (typeof cssSyntax)[K]
    : K extends 'identOrFunction'
      ? Combinator<string>
      : Combinator<unknown>
};

/*
 * The expected-set atom a refused `@charset` prelude reports, and the one public
 * spelling of it. `CharsetStatement` below is what emits it; the three
 * dialects' `expectedMessage` helpers recognize it by this exact string, the way
 * they already recognize `'")"'` — those helpers
 * deliberately hold no grammar import, and the parseman macro cannot read a
 * cross-module constant inside a combinator argument (it needs a literal), so
 * the less grammar spells the same string rather than importing this one. Each
 * of the three dialects asserts the resulting MESSAGE, so a change to this atom
 * that the other spellings do not follow fails those tests rather than silently
 * degrading to the generic message.
 */
export const CHARSET_PRELUDE_EXPECTED = '@charset quoted string';

const blockComment = regex(/\/\*(?:[^*]|\*(?!\/))*\*\//);

/*
 * Document trivia arms carry their category so root capture can retain just the
 * comment gaps the renderer replays, the way the other three dialects do.
 */
const whitespaceRun = regex(/[ \t\n\r\f]+/);
const whitespace = classifiedTrivia({
  whitespace: whitespaceRun,
  blockComment
});

/*
 * The gap between a custom property's `:` and its value: whitespace only, so a
 * comment there starts the value (ledger F12). The Less, SCSS and .jess gaps are
 * the same table: CSS has no `//` comment, so a `//` there starts the value too.
 */
const customValueGapTrivia = classifiedTrivia({ whitespace: whitespaceRun });

/*
 * Value-slot boundaries are authored trivia, not semantic leaves. Capture the
 * complete run so raw ValueSlot arrays can replay comments/newlines/indentation
 * without growing a public `separators` field.
 */
const cssValueTrivia = regex(/(?:[ \t\n\r\f]+|\/\*(?:[^*]|\*(?!\/))*\*\/)+/);

/*
 * Block comments are grammar trivia. noTrivia lexical leaves still cannot glue
 * `10/*x*\/px` into one Dimension.
 */
const interstitialTrivia = classifiedTrivia({
  whitespace: whitespaceRun,
  blockComment
});
const compoundTrivia = classifiedTrivia({ blockComment });
const commentTrivia = classifiedTrivia({ blockComment });

/*
 * The value ladder runs under `ValueSequence`'s `noTrivia`. Clearing trivia reaches
 * through a reference only to a target with no boundary of its own. A target that
 * is a multi-term `sequence`, a `many`, `oneOrMore` or `sepBy`, or a `choice` with
 * such an arm takes its ambient trivia back when it is entered from a cleared
 * region (parseman's `hasOwnTriviaBoundary`), and the ambient skip then reads the
 * padding before its own term can. A rule like that which needs its padding as
 * bytes clears trivia itself, as `CurlyValue`, `BranchValues` and the `var()`
 * fallback rules do; `ParenValue` and `SquareValue` don't, so the ambient skip can
 * read theirs first. Every interior
 * that admits authored padding has to spell it, and it must spell `cssValueTrivia`
 * rather than a bare whitespace run: css-syntax-3 §4 makes a comment trivia
 * wherever whitespace is trivia. The `[ \t\n\r\f]+` spellings these replaced are
 * why `calc(1px /* c *\/ + 2px)` was rejected outright while `var(--x, /* c *\/ e)`
 * silently mis-parsed the comment bytes into the value as punctuation.
 *
 * `*`, `/` and `%` take optional padding; `+` and `-` require real whitespace on
 * both sides (css-values-4 §10.1), which a comment does not supply — hence the
 * mandatory `[ \t\n\r\f]+` in the sum pad and its absence in the product one.
 * Both pads are spelled `ws* (comment ws*)*` so the comment and whitespace arms
 * have disjoint first characters and the match stays linear.
 *
 * The pad is its own term rather than part of the operator regex so the operator
 * token stays exactly the operator character. Folding it in would leave the
 * reducer re-deriving the operator from padded bytes that can contain `/` and `*`
 * of their own, which is the parser handing core a value it has to re-parse.
 */
const calcProductPad = regex(/[ \t\n\r\f]*(?:\/\*(?:[^*]|\*(?!\/))*\*\/[ \t\n\r\f]*)*/);
const calcSumPad = regex(/(?:\/\*(?:[^*]|\*(?!\/))*\*\/)*[ \t\n\r\f]+(?:\/\*(?:[^*]|\*(?!\/))*\*\/[ \t\n\r\f]*)*/);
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
const genericIdentifier = regex(/-?(?:[_a-zA-Z\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))(?:[-_a-zA-Z0-9\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))*/i);

/*
 * The css-values-4 §10 math functions, as glued function OPENERS — the token a
 * value dispatch routes on.
 *
 * CANONICAL TABLE: `CSS_MATH_FUNCTIONS` in `@jesscss/core/ast`
 * (`packages/core/src/ast/math-functions.ts`). Add or remove a name THERE
 * first; `test/math-function-table.test.ts` fails if this literal drifts from
 * it.
 *
 * It is spelled as a LITERAL here, and in each of the other three grammars,
 * because it must be macro-visible: parseman's plugin const-folds dispatch keys
 * at build time and cannot follow an imported binding. Importing the table —
 * from core, from `@jesscss/parser-shared`, or through a relative source path —
 * was measured and fails the build with `composeLeaf() must macro-fuse`. So the
 * repo gets one AUTHORITY plus a gate rather than one occurrence.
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
 * A `+`/`-` GLUED to the number that follows it. After a run separator inside a
 * math function this shape is never a run item: `calc(1px +2px)` is an
 * ASYMMETRIC additive operator, which css-values-4 §10.1 rejects because `+`
 * and `-` need real whitespace on BOTH sides. A bare `-` that starts an
 * identifier (`-webkit-foo`) is not this shape and stays a run item.
 */
const signedNumericStart = regex(/[-+](?=[.0-9])/);
const customEscape = regex(/\\[^\n\r\f]/);

/*
 * Only the Selectors An+B pseudo families give a leading numeric argument the
 * special An+B meaning. Every other functional pseudo retains its raw argument.
 * The two families diverge on the `of S` tail: `:nth-child`/`:nth-last-child`
 * accept it (Selectors-4 §6.6.2), `:nth-of-type`/`:nth-last-of-type` do not.
 * The `g`-free name recognitions live in the shared `cssPseudoSyntax`
 * artifact and are referenced as `g.NthChildPseudoSelectorName` /
 * `g.NthTypePseudoSelectorName`.
 * Public `anyValue` is intentionally permissive. The direct declaration
 * extension needs only its punctuation-run branch: identifier-shaped values
 * already lower through Keyword, and `#` stays reserved for the strict
 * color production. Literal combinators keep this recognition macro-owned.
 */
const punctuationValueCharacter = choice(
  customEscape,
  literal('+'),
  literal('-'),
  literal('*'),
  literal('/'),
  literal('='),
  literal('<'),
  literal('>'),
  literal('|'),
  literal('~'),
  literal('^'),
  literal('?'),
  literal('$'),
  literal('@'),
  literal('%'),
  literal('&'),
  literal(':'),
  literal('.')
);

/*
 * One value-term slash boundary, with its authored padding on either side.
 * Padding around the separator is optional on input (`16/9` and `16 / 9` are the
 * same value); the emitted form is the spaced one either way, per G33.
 *
 * The padding is `cssValueTrivia`, NOT a bare whitespace run, because a comment
 * is trivia wherever whitespace is (css-syntax-3 §4) — so `12px /* c *\/ / 1.5`
 * and `12px / /* c *\/ 1.5` are both regular CSS and both have to parse. The
 * first spelling of this const used `[ \t\n\r\f]*` and rejected exactly those
 * two, which NARROWED the base: they parse on the commit this rung landed on
 * top of, and less still accepts the second. The rule and this defect class are
 * already written down at `cssValueTrivia`'s docblock; this is the same shape
 * `authoredArgumentComma` uses.
 *
 * The `not(literal('*'))` guard survives, and its remaining job is narrow but
 * real: a TERMINATED comment is eaten by the padding above, so the guard can
 * only still fire on an UNTERMINATED `/*`. Without it, `p: 3px /*unclosed` reads
 * as `3px / *unclosed` — the leading `/` becomes a separator and `*unclosed`
 * becomes a punctuation run — where it is a parse error on the commit this rung
 * landed on top of. Keeping it means the only acceptance this branch changes is
 * the leading slash it set out to change.
 */
const valueSlashBoundary = noTrivia(sequence(
  optional(cssValueTrivia),
  literal('/'),
  not(literal('*')),
  optional(cssValueTrivia)
));

/*
 * punctuationValueCharacter minus `/`. Leading this (a concrete 16-char
 * first-set) instead of a `not('/*')` guard lets the compiler resolve
 * PunctuationValue's first-set and first-char-gate it. There is no longer a
 * slash arm to contrast with: `/` is a SEPARATOR and belongs to `ValueTerm`.
 * An at-keyword may not BEGIN a declaration-value component. `;` separates
 * declarations rather than terminating them (css-syntax-3 §5.4.7), so the last
 * declaration in a block ends at whatever follows it — and when that is a nested
 * at-rule, `a { color: red @media all { … } }`, the value run would otherwise
 * swallow `@` as permissive punctuation and strand the `{` with no statement to
 * open. A nested at-rule can only start where a value component could start, so
 * rejecting the at-keyword exactly there is the whole boundary: `@` keeps its
 * permissive reading everywhere it is not an at-keyword (`@`, `@1`, `@(`), and
 * mid-run `@` is untouched because no statement can begin inside a punctuation
 * run. The lookahead is css-syntax-3 §4.3.1 "would start an ident sequence",
 * the same spelling the at-rule name terminals use.
 * This const is the value-component START only; `punctuationValueCharacter` stays
 * unguarded because it also carries the `var()` fallback, where an at-keyword is
 * a legal `<declaration-value>` token (css-variables-1 §2.1).
 */
const nonSlashPunctuationValueStart = choice(
  customEscape,
  literal('+'),
  literal('-'),
  literal('*'),
  literal('='),
  literal('<'),
  literal('>'),
  literal('|'),
  literal('~'),
  literal('^'),
  literal('?'),
  literal('$'),
  regex(/@(?!-?(?:[-_a-zA-Z\u0080-\uffff]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f])))/),
  literal('%'),
  literal('&'),
  literal(':'),
  literal('.')
);

const importTailWhitespace = regex(/[ \t\n\r\f]+/);
const importTailText = regex(/[^()[\]"'\/; \t\n\r\f]+/);

/*
 * `|` is NOT a combinator: `svg|circle` is one namespaced type selector
 * (`NamespaceTypeSelector` below), not two compounds separated by `|`. Only the
 * child/sibling/column combinators separate compounds; the column combinator
 * `||` (selectors-4 §16.1) stays, and its leading `|` is disambiguated from a
 * namespace prefix by the `keywords` longest-match preferring `||`.
 */
const combinator = keywords(['||', '>', '+', '~']);

/*
 * A relative selector (a `:has()` argument) may open with a combinator. Only the
 * child/sibling combinators lead a relative selector; a leading `|`/`||` is
 * namespace syntax, not a relative combinator.
 */
const relativeSelectorCombinator = keywords(['>', '+', '~']);

/*
 * A pseudo selector always opens with `:`/`::`. Spelling this leading colon as a
 * grammar-local recognizer (identical to the shared PseudoSelectorColon) lets
 * the compiler resolve the pseudo arm's first-set to `:` and first-char-gate it in
 * the compound-selector choice, instead of treating a cross-composition reference
 * as an `any` first-set and speculatively entering the pseudo node at every simple
 * selector.
 * The colon and the pseudo name are ADJACENT tokens: selectors-4 §3.5 spells a
 * pseudo-class as `':' <ident-token>` / `':' <function-token>`, with no
 * <whitespace-token> between them. The pseudo arm runs under `interstitialTrivia`
 * so that its ARGUMENT may be spaced (`:not( .b )`) and so a comment may sit
 * where tokenization already removes one (`:/*c*\/hover` is still `:hover`), but
 * that same trivia was silently swallowing a whitespace token here and accepting
 * `a : hover` — and, worse, letting `color: red b` read as the compound
 * `color` + `:red` followed by ` b`, which is what made a declaration whose value
 * strands a `{` look like a valid nested rule. Rejecting only the whitespace
 * keeps the comment case and restores the token adjacency.
 */
const pseudoColon = regex(/::?(?![ \t\n\r\f])/);

/*
 * Grammar-local copy of SimpleSelectorToken. As the fallback arm of the compound
 * selector choice it must resolve a concrete first-set (`.`/`#`/`-`/letter/digit/
 * `*`) so the compiler first-char-gates the whole compound choice; a cross-
 * composition reference reads as `any`, entering the simple-selector node frame
 * at every compound-selector boundary (`{`, `,`, whitespace). A class or id name
 * may start `--`: `--b` is an ident (css-syntax-3 §4.3.9), so `.--b` is a class
 * selector and `#--b` an id selector (selectors-4 §3.2). A type selector may not,
 * so `--x:…` stays a custom property's.
 */
const simpleSelectorToken = regex(/(?:(?:[.#]?-?(?:[_a-zA-Z\u0080-\uFFFF]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))|[.#]--)(?:[-_a-zA-Z0-9\u0080-\uFFFF]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))*|\d+(?:\.\d+)?%|\*)/);

/*
 * A CSS-namespaces prefix: `<ident>|`, `*|`, or bare `|`, glued (no whitespace
 * around `|` \u2014 CSS Namespaces \u00A72, selectors-4 \u00A75.1). It prefixes a type/universal
 * selector (`svg|circle`, `*|a`, `|a`) and an attribute name (`[svg|attr]`), so
 * one recognizer serves both. `(?!=)` keeps the attribute operator `|=`
 * (selectors-4 \u00A76.3) on its own route \u2014 `[a|=b]` is `a` matched by `|=`, not the
 * `a|` namespace of a `b` attribute.
 */
const attributeNamespace = regex(/(?:-?(?:[_a-zA-Z\u0080-\uFFFF]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))(?:[-_a-zA-Z0-9\u0080-\uFFFF]|\\(?:[0-9a-fA-F]{1,6}[ \t\n\r\f]?|[^\n\r\f]))*|\*)?\|(?!=)/);

/*
 * Grammar-local copies of the leading hex-color and number recognizers (identical
 * to HexColor / NumberToken). Leading a component-value choice
 * arm with a cross-composition shared `g.*` reference leaves that arm's
 * first-set unresolved (`any`), so the compiler enters the Color / Dimension node
 * frame speculatively at every value atom. A local leading recognizer resolves the
 * arm's first-set (`#` / `[+-.0-9]`) so it is first-char-gated instead.
 */
const hexColor = regex(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/);
const numberValue = regex(/[+-]?(?:\d*\.\d+(?:[eE][+-]?\d+)?|\d+(?:[eE][+-]?\d+)?|\d+)/);
const dimensionUnit = regex(/-?[_a-zA-Z\u0080-\uFFFF](?:[_a-zA-Z0-9\u0080-\uFFFF]|-(?![0-9]))*|%/);
const customDoubleQuotedText = regex(/(?:[^"\\]|\\[\s\S])*/);
const customSingleQuotedText = regex(/(?:[^'\\]|\\[\s\S])*/);
const customDoubleQuoted = sequence(
  literal('"'),
  customDoubleQuotedText,
  literal('"')
);
const customSingleQuoted = sequence(
  literal('\''),
  customSingleQuotedText,
  literal('\'')
);

/*
 * A balanced interior stops at the first character of every skipper it is given,
 * so `blockComment` puts `/` in the interior's stop set: a `/` that does NOT open
 * a comment matches no interior arm and truncates the group early (the balanced
 * close is recovered, so the truncation is silent). `url(//host/a;b)` inside a
 * custom-property value is exactly that shape — the group ended at the first `/`
 * and the `;` inside it then terminated the declaration. This arm gives the lone
 * slash somewhere to go. It is ordered after `blockComment` at every skip site,
 * so a real `/*` still opens a comment.
 */
const customSlash = regex(/\/(?!\*)/);

/*
 * Balanced-group skips shared by the value, import-tail, calc var()-fallback,
 * and at-prelude scanners. One combinator per delimiter, reused at every skip
 * site instead of respelling the identical comment/escape/quote skip set.
 */
const balancedParens = balanced(
  '(',
  ')',
  { skip: [blockComment, customDoubleQuoted, customSingleQuoted, customSlash] }
);
const balancedBrackets = balanced(
  '[',
  ']',
  { skip: [blockComment, customDoubleQuoted, customSingleQuoted, customSlash] }
);
const balancedBraces = balanced(
  '{',
  '}',
  { skip: [blockComment, customDoubleQuoted, customSingleQuoted, customSlash] }
);

/*
 * An unknown at-rule's block is a simple block of component values
 * (css-syntax-3 §5.4.2 → §5.4.8): braces balanced, with strings, comments and
 * escapes inert. No spec defines a semantic reading for an unknown at-rule, so
 * the body is scanned to its closing `}` and kept as raw bytes — the tolerance
 * an unknown at-rule adds lives in the SCANNER, not in a forked copy of the
 * comment/string/group productions. The skip set reuses the canonical
 * `blockComment`, `customEscape`, `customDoubleQuoted` and `customSingleQuoted`
 * terminals verbatim; the balanced brace carries `customEscape` (not the
 * `customSlash` of `balancedBraces`) so a `\}` stays inert inside a nested
 * group, which is the one byte-language difference this tolerant scan requires.
 */
const unknownAtRuleBrace = balanced(
  '{',
  '}',
  { skip: [blockComment, customEscape, customDoubleQuoted, customSingleQuoted] }
);
const unknownAtRuleSkip = [blockComment, customEscape, customDoubleQuoted, customSingleQuoted, unknownAtRuleBrace];
const unknownAtRulePrelude = optional(scanTo(
  choice(
    literal('{'),
    literal(';')
  ),
  { skip: unknownAtRuleSkip }
));
const unknownAtRuleBody = noTrivia(scanTo(
  literal('}'),
  { skip: unknownAtRuleSkip }
));

/*
 * A general-enclosed payload is grammar-owned arbitrary CSS component text. This
 * raw-template chunk deliberately stops at every structural delimiter; quotes,
 * comments, and balanced groups below own those bytes instead. It is a Parseman
 * terminal, not a source scan or a post-parse text recovery step.
 */
const enclosedText = regex(/(?:\\[\s\S]|\/(?!\*)|[^\\/'"()[\]{}]+)+/);

/*
 * A custom property is a CSS `<declaration-value>`: its opaque bytes must be
 * captured as one value while its balanced groups, quoted strings, and comments
 * cannot terminate the declaration. This is a Parseman grammar combinator, not
 * a secondary scanner or a post-parse source slice.
 * css-syntax-3 §5.5.6 strips a trailing `!important` and sets the declaration's
 * priority flag *before* the custom-property original-text step, so the preserved
 * text excludes the marker. css-variables-1 §2.1 confirms the `<declaration-value>`
 * ban on a top-level `!` does not apply, because the removal happens first.
 * The marker is a scan sentinel rather than a post-parse text slice: the leading
 * `[ \t\n\r\f]*` makes the scan stop *before* the whitespace that precedes `!`, so
 * the captured value keeps no trailing space. Only a marker that is genuinely last
 * qualifies — the `(?=[;}])` tail is what leaves `--x: a !important b` untouched and
 * what makes `--x: a !important !important` strip only the final one.
 */
const customImportantTail = regex(/[ \t\n\r\f]*!(?:[ \t\n\r\f]|\/\*(?:[^*]|\*(?!\/))*\*\/)*important(?:[ \t\n\r\f]|\/\*(?:[^*]|\*(?!\/))*\*\/)*(?=[;}])/i);

/*
 * The value's trailing whitespace is not value text (css-syntax-3 §5.5.6 trims
 * a declaration value's edges), so the scan also stops before a whitespace run
 * that the declaration's end follows. A comment is not whitespace: one written
 * last stays in the value, in place. A backslash takes the code point after it
 * (§4.3.7), so the whitespace after a final `\` is kept: trimmed, the `\` would
 * escape the `;` written after the value.
 * Runs no sentinel or skip can start inside are skipped whole, the way the
 * dialects' content leaf takes them: a run of plain value characters, and a
 * whitespace run that a value character follows. Stepped one code point at a
 * time, each step re-runs every sentinel and skip, and in a whitespace run both
 * sentinels read to the end of the run, quadratic in its length.
 */
const customValue = scanTo(
  choice(
    regex(/[ \t\n\r\f]*(?=[;}])/),
    customImportantTail
  ),
  {
    skip: [
      regex(/[^ \t\n\r\f;}!\\()[\]{}'"/]+/),
      regex(/[ \t\n\r\f]+(?![ \t\n\r\f;}])/),
      regex(/\\[\s\S]/),
      balancedParens,
      balancedBrackets,
      balancedBraces
    ]
  }
);
const importTailGroup = sequence(
  literal('('),
  scanTo(
    literal(')'),
    {
      skip: [balancedParens]
    }
  ),
  expect(
    literal(')'),
    ')'
  )
);
const importTailSquareGroup = sequence(
  literal('['),
  scanTo(
    literal(']'),
    {
      skip: [balancedBrackets]
    }
  ),
  expect(
    literal(']'),
    ']'
  )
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
const cssFactory = (g: GrammarSelf) => {
  const identWord = makeWord(
    '-_a-zA-Z0-9\\u0080-\\uFFFF\\\\',
    { caseInsensitive: true }
  );
  const cssCase = makeWhen({ caseInsensitive: true });

  /*
   * CSS keywords, at-keywords, and function names are ASCII-case-insensitive.
   * Function openers are glued with noTrivia so `url (` / `calc (` / `var (`
   * remain an identifier plus a parenthesized value, not a function token.
   */
  const importAtKeyword = identWord('@import');
  const charsetAtKeyword = identWord('@charset');
  const urlOpen = noTrivia(sequence(
    identWord('url'),
    literal('(')
  ));
  const calcOpen = noTrivia(sequence(
    identWord('calc'),
    literal('(')
  ));
  const varOpen = token(noTrivia(sequence(
    identWord('var'),
    literal('(')
  )));

  const pseudoArgumentContent = scanTo(
    literal(')'),
    {
      skip: [
        balanced('(', ')'),
        balanced('[', ']')
      ]
    }
  );
  const authoredValueComma = field(
    'separator',
    noTrivia(sequence(
      literal(','),
      optional(cssValueTrivia)
    ))
  );

  /*
   * A `calc()` argument comma also admits padding BEFORE it, which the
   * value-list comma must not: at the top level `a , b` is a space-separated
   * run whose middle component is the punctuation `,`, and widening
   * `authoredValueComma` would re-cut every such value that parses today. (A
   * generic function's arguments own their padding instead; see
   * `functionArgumentGap`.)
   */
  const authoredArgumentComma = field(
    'separator',
    noTrivia(sequence(
      optional(cssValueTrivia),
      literal(','),
      optional(cssValueTrivia)
    ))
  );

  /*
   * An unknown function's contents are component values up to the matching `)`
   * (css-syntax-3 §5.4.9, "consume a function"), so its body is the value
   * ladder plus the two delimiters a function body can carry that a declaration
   * value cannot:
   *
   * - `;` groups arguments. css-values-5 §8.3 spells `if()` as
   *   `if( [ <if-branch> ; ]* <if-branch> ;? )`, so a group may be empty after
   *   the last `;`. Nested in a function, `;` is an ordinary token, not a
   *   declaration terminator.
   * - A `{}` block is a whole argument: css-values-5 §3.1.1 lets a free-form
   *   argument be wrapped in braces so it can hold commas
   *   (`random-item(--x, {a, b}, c)`, css-mixins-1 `--f({1px, 2px}, 3px)`).
   *
   * Any other argument is a whole space group whose items may be slash groups:
   * the modern colour syntaxes separate their alpha component with a slash
   * (`rgb(15 23 42 / .22)`, css-color-4 §5), and that slash is the same
   * separator rung a declaration value uses, so this points at `ValueSequence`
   * rather than re-spelling it here. `{` is the block's own first token, so the
   * two arms are decided there. A named slot: Less reads its own argument here
   * (a `{` is a detached ruleset in Less).
   */
  const functionArgument = choice(
    g.CurlyValue,
    g.ValueSequence
  );

  /*
   * TRIVIA OWNERSHIP. Each argument owns the padding after it, read once by
   * `functionArgumentGap`, and each delimiter — `,`, `;`, a branch `:`, the
   * closing `)` — starts at its own character and owns only the padding after
   * it. So the token after an argument is decided on one character, and no
   * delimiter re-reads the padding before it. The padding is still read twice
   * before the gap keeps it: the value ladder's slash boundary and the argument
   * run's own loop (`ValueSequence`, `ValueSequenceBeforeColon`, and a var()
   * fallback's `VarFallbackTerm`) each try it and give it back, because a run
   * does not own its trailing padding. None of
   * these is a field capture: the call's reducer
   * reads the terminals between two arguments (gap, delimiter, padding) as that
   * boundary's authored layout, and needs the `;` among its children to tell an
   * empty group from a full one.
   */
  /* A slot because Less has `//` comments too, and overrides it to read them. */
  const functionArgumentGap = optional(cssValueTrivia);
  const functionArgumentComma = noTrivia(sequence(
    literal(','),
    optional(cssValueTrivia)
  ));
  const functionArgumentSemicolon = noTrivia(sequence(
    literal(';'),
    optional(cssValueTrivia)
  ));

  /* The rest of a comma group once its first argument has been read. */
  const functionArgumentCommaRest = many(sequence(
    functionArgumentComma,
    g.functionArgument,
    g.functionArgumentGap
  ));

  /*
   * The comma-separated arguments between two `;`s. It may be empty: `if()`
   * allows a trailing `;`.
   */
  const functionArgumentGroup = optional(sequence(
    g.functionArgument,
    g.functionArgumentGap,
    functionArgumentCommaRest
  ));

  /*
   * Everything after a plain first argument: the rest of its comma group, then
   * any further `;` groups (`foo(a; b)`).
   */
  const plainArgumentsAfterFirst = sequence(
    functionArgumentCommaRest,
    many(sequence(
      functionArgumentSemicolon,
      functionArgumentGroup
    ))
  );

  /*
   * The body, LEFT-FACTORED on its first argument (ledger P38). css-values-5
   * §8.3 parses `if()` as `[ <if-args-branch> ; ]* <if-args-branch> ;?`,
   * `<if-args-branch> = <declaration-value> : <declaration-value>?`, the first
   * `<declaration-value>` excluding top-level colons. So the first argument is
   * read once, by `branchLead` (a value run that stops at a top-level `:`, or
   * a `{}`-wrapped argument), and the token after it decides: `:` makes
   * the body a branch list (`BranchRest`), anything else continues the plain
   * arguments. Every other opening is decided by its own first token: `;` an
   * empty first group (`foo(; a)`), `)` no arguments.
   */
  const genericFunctionArguments = optional(choice(
    sequence(
      g.branchLead,
      g.functionArgumentGap,
      choice(
        g.BranchRest,
        plainArgumentsAfterFirst
      )
    ),
    oneOrMore(sequence(
      functionArgumentSemicolon,
      functionArgumentGroup
    ))
  ));

  /*
   * css-values-5 §8.3's `<declaration-value>` with no top-level colon: a
   * branch's condition, and — since the body is left-factored on it — every
   * generic call's first argument. It is `ValueSequence` with one guard: a run
   * item after the first never begins on a `:` (in a declaration value a `:` is
   * punctuation and would be swallowed into the run). The guard is the one
   * character the parser is on. It keeps the `ValueSequence` node label and
   * reducer, so a plain first argument's tree is the one it always was.
   */
  const ValueSequenceBeforeColon = node(
    'ValueSequence',
    noTrivia(sequence(
      g.ValueTerm,
      many(choice(
        sequence(
          field('separator', cssValueTrivia),
          not(literal(':')),
          g.ValueTerm
        ),
        sequence(
          not(literal(':')),
          g.ValueTerm
        )
      ))
    )),
    children => componentRun(children)
  );
  const branchColon = noTrivia(sequence(
    literal(':'),
    optional(cssValueTrivia)
  ));

  /*
   * The argument that may lead a branch: a body's first argument, and the first
   * argument of each later `;` group. A css-values-5 §8.3 condition is a
   * `<declaration-value>` with no top-level colon, of which a `{}` block is a
   * component; the lead is the colon-free value run or, as a whole argument, a
   * `{}`-wrapped one, decided at the `{`. A named slot: Less leads with
   * its own argument (where a `{` is a detached ruleset).
   */
  const branchLead = choice(
    g.ValueSequenceBeforeColon,
    g.CurlyValue
  );

  /*
   * The rest of a branch list once its first condition has been read: the
   * colon, then `BranchValues`. The colon stands outside the node so a call
   * with no branch fails on the one character instead of entering a node.
   */
  const BranchRest = sequence(
    branchColon,
    g.BranchValues
  );

  /*
   * A later `;` group of a branch list, left-factored exactly like the first
   * argument: its first argument is read once, and a `:` after it makes the
   * group a branch whose value is the rest; otherwise the group is a plain
   * comma group. A malformed `if(a: 1; b)` is invalid at computed-value time,
   * not a parse error (css-values-5 §8.3), so a group with no colon parses.
   */
  const branchListGroup = optional(sequence(
    g.branchLead,
    g.functionArgumentGap,
    choice(
      sequence(
        branchColon,
        functionArgumentGroup
      ),
      functionArgumentCommaRest
    )
  ));

  /*
   * A branch list after its first colon: the first value, then `;` groups. The
   * `;`s and the spec's trailing `;` are preserved in every dialect (P38). The
   * call's reducer puts the first condition into the first branch.
   */
  const BranchValues = node(
    'BranchValues',
    noTrivia(sequence(
      functionArgumentGroup,
      many(sequence(
        functionArgumentSemicolon,
        branchListGroup
      ))
    )),
    children => branchRest(children)
  );
  const BasicSelector = node(
    'BasicSelector',
    simpleSelectorToken,
    children => simpleSelector(tokenText(children[0]))
  );

  /*
   * The namespace prefix as a rule, so a dialect composes this one terminal
   * instead of restating it (both of CSS's own uses read it through `g`).
   */
  const AttributeNamespace = attributeNamespace;

  /*
   * `ns|E` / `*|E` / `|E` is ONE type selector with a namespace prefix
   * (selectors-4 §5.1), not two compounds joined by a `|` combinator. It leads
   * the compound choice because its prefix shares a first char with a plain type
   * selector; `noTrivia` keeps the prefix glued so `svg | circle` is not a
   * namespaced selector. The reduced value is a plain `SimpleSelector` carrying
   * the whole `svg|circle` text, matching the other dialects (one representation
   * per construct).
   */
  const NamespaceTypeSelector = node(
    'NamespaceTypeSelector',
    noTrivia(sequence(
      g.AttributeNamespace,
      choice(g.Identifier, literal('*'))
    )),
    children => simpleSelector(children.map(tokenText).join(''))
  );

  /**
   * The value an attribute selector compares against: a `<string-token>` or
   * an `<ident-token>` (selectors-4 §6). A slot, so a dialect whose strings
   * differ in this position overrides the value alone, not the selector:
   * `.jess` reads a string that does not interpolate here, where its `Quoted`
   * does.
   */
  const AttributeValue = choice(
    g.Quoted,
    g.Identifier
  );
  const AttributeSelector = node(
    'AttributeSelector',
    sequence(
      literal('['),
      optional(g.AttributeNamespace),
      g.Identifier,
      optional(sequence(
        g.AttributeOperator,
        g.AttributeValue,
        optional(g.AttributeModifier)
      )),
      literal(']')
    ),
    (children, _fields, _span, _rawChildren, triviaLog) => attributeSelectorFrom(children, triviaLog)
  );

  /*
   * `<an+b>` (css-syntax-3 §6.1) as its AST fact, the one slot every dialect's
   * `:nth-*()` argument reads. The shared recognizer owns the whole shape, its
   * sign included (`-n+3`), and the optional whitespace around the `+`/`-`
   * (`2n + 1`), which is not part of the form (ledger F2).
   */
  const AnPlusB = node(
    'AnPlusB',
    g.NthExpression,
    children => anPlusBFrom(children[0])
  );
  const LeadingDashRawPseudoArgument = node(
    'LeadingDashRawPseudoArgument',

    /*
     * Preserve only dash-led raw forms that cannot begin a contiguous An+B
     * attempt. A `-` followed by `n`/digits belongs to the complete typed arm
     * below; if that arm cannot close, the public grammar rejects it rather
     * than accepting malformed An+B bytes as a generic pseudo argument.
     */
    choice(
      sequence(
        literal('-'),
        g.PseudoSelectorCloseAhead
      ),
      noTrivia(sequence(

        /* `- 2n` is malformed An+B, not a generic dash-led raw argument.
         * The shared gate owns the full prefix before this branch can consume
         * the dash and bypass the ordinary raw-argument guard below. */
        not(g.MalformedPseudoSelectorNumericArgument),
        literal('-'),
        regex(/[ \t\n\r\f]+/),
        g.pseudoArgumentContent
      )),
      noTrivia(sequence(
        literal('-'),
        literal('-'),
        g.pseudoArgumentContent
      ))
    ),
    children => children.map(sourceText).join('')
  );

  /*
   * An An+B argument (`2n+1`, `-n+3`, `n - 3`, `even`), with the `of S` tail of
   * the child-indexed pseudos. Selectors-4 defines the `<An+B>` microsyntax with
   * OPTIONAL whitespace around the `+`/`-` sign — `2n + 1` and `n - 3` are as
   * valid as `2n+1` (https://www.w3.org/TR/selectors-4/#anb-microsyntax; the
   * equivalent grammar note is https://www.w3.org/TR/css-syntax-3/#the-anb-type).
   * Recognize the complete typed form so a bare-`n`-led argument (`n+3`) is not
   * first claimed by the selector arm below as a lone type selector `n` and then
   * left unable to close; the trailing `(?=\))` keeps malformed forms (`2n +`,
   * `2n+1x`) on their existing rejecting path.
   *
   * The argument owns the padding inside the parens, comments included
   * (`( 2n+1 /* c *\/ )`): a dialect whose selector whitespace is significant
   * composes this rule and gets the same argument CSS reads. A sequence skips
   * no trivia before its first term and gives back trivia before a zero-width
   * last one, so both pads are spelled, as `CalcCall` spells its own.
   */
  const TypedNthPseudoArgument = node(
    'TypedNthPseudoArgument',
    noTrivia(sequence(
      optional(cssValueTrivia),
      parser(
        { trivia: whitespace },
        sequence(
          g.AnPlusB,
          optional(sequence(
            g.NthOfKeyword,
            g.SelectorList
          ))
        )
      ),
      optional(cssValueTrivia),
      g.PseudoSelectorCloseAhead
    )),
    children => nthArgument(children.find(isAnPlusB)!, children.find(isSelectorList) ?? null)
  );

  /*
   * `:nth-of-type`/`:nth-last-of-type` (and `:nth-col`/`:nth-last-col`) accept only a BARE `<An+B>` — Selectors-4
   * §6.6.2 does not define an `of S` tail for the type-index families. This arm
   * is the child arm above without the optional `of <selector>` clause, so a
   * `... of ...` argument no longer matches here and falls to the raw/reject
   * path (the CSS-aligned owner decision, §7.1).
   */
  const TypedOfTypePseudoArgument = node(
    'TypedOfTypePseudoArgument',
    noTrivia(sequence(
      optional(cssValueTrivia),
      g.AnPlusB,
      optional(cssValueTrivia),
      g.PseudoSelectorCloseAhead
    )),
    children => nthArgument(children.find(isAnPlusB)!)
  );
  const PseudoArgument = node(
    'PseudoArgument',
    choice(
      g.LeadingDashRawPseudoArgument,
      g.TypedNthPseudoArgument,
      parser(
        { trivia: interstitialTrivia },
        g.SelectorList
      ),
      sequence(
        not(g.MalformedPseudoSelectorNumericArgument),
        g.pseudoArgumentContent
      )
    ),
    children => isNthArgument(children[0]) ? children[0] : selectorArgumentText(children[0])
  );

  /*
   * The `:nth-of-type` family's argument: identical to `PseudoArgument`
   * except the An+B arm is the bare (no-`of`) variant. The bare An+B arm
   * rejects an `of` tail via its close-ahead, but the selector and raw fallbacks
   * would otherwise re-capture `<An+B> of …` as opaque text (the selector arm as a
   * compound selector, the raw arm as a scanned span). A negative lookahead for an
   * `<An+B>` immediately followed by `of` closes both leaks so the whole of-type
   * branch fails — Selectors-4 §6.6.2 defines `of S` only for nth-child/last-child
   * (§7.1). The guard fires ONLY on an An+B-prefixed `of` tail, so every argument
   * that does not use one (a plain selector or opaque raw arg) stays byte-identical.
   */
  const OfTypePseudoArgument = node(
    'OfTypePseudoArgument',
    choice(
      g.LeadingDashRawPseudoArgument,
      g.TypedOfTypePseudoArgument,
      sequence(
        not(parser(
          { trivia: whitespace },
          sequence(
            g.NthExpression,
            g.NthOfKeyword
          )
        )),
        choice(
          parser(
            { trivia: interstitialTrivia },
            g.SelectorList
          ),
          sequence(
            not(g.MalformedPseudoSelectorNumericArgument),
            g.pseudoArgumentContent
          )
        )
      )
    ),
    children => isNthArgument(children[0]) ? children[0] : selectorArgumentText(children[0])
  );

  /*
   * `:lang( <ident> | <string> # )` (Selectors-4 §7.2). The argument is
   * structured, never kept as text: a comma `List` of language ranges, each a
   * `Keyword` or the dialect's own `Quoted` (a string that interpolates leaves
   * the argument a template). Any other argument shape fails the pseudo, as a
   * malformed `An+B` does. The padding inside the parens is the argument's
   * own, as `TypedNthPseudoArgument` spells it. A dialect's escaped string
   * (`~"en"`, Less and .jess) is not a `<string>`: the `~` never opens a range.
   */
  const LangPseudoArgument = node(
    'LangPseudoArgument',
    noTrivia(sequence(
      optional(cssValueTrivia),
      parser(
        { trivia: whitespace },
        oneOrMoreSep(
          sequence(
            not(literal('~')),
            field(
              'range',
              choice(
                token(genericIdentifier),
                g.Quoted
              )
            )
          ),
          literal(',')
        )
      ),
      optional(cssValueTrivia)
    )),
    (_children, fields) => languageRangeList(fields)
  );

  /*
   * `:dir( <ident> )` (Selectors-4 §7.1): the direction as a `Keyword`, its
   * padding the argument's own.
   */
  const DirPseudoArgument = node(
    'DirPseudoArgument',
    noTrivia(sequence(
      optional(cssValueTrivia),
      field(
        'direction',
        token(genericIdentifier)
      ),
      optional(cssValueTrivia)
    )),
    (_children, fields) => directionKeyword(fields)
  );

  /*
   * An unknown functional pseudo has one structural `<any-value>` argument.
   * Selector-only pseudos route above to `SelectorOnlyPseudoArgument`; generic
   * pseudos do not speculate on a selector prefix because that is not their
   * grammar. The bounded capture owns its final delimiter so nested groups are
   * part of this complete production rather than a partial outer continuation.
   */
  const GenericPseudoArgument = node(
    'GenericPseudoArgument',
    sequence(
      g.pseudoArgumentContent,
      literal(')')
    ),
    children => selectorArgumentText(children[0])
  );

  /*
   * A `:has()` argument is a relative selector, so an individual branch may open
   * with a combinator (`:has(> .b)`). The outer selector grammar forbids a leading
   * combinator, so this pseudo-private branch admits an optional relative one and
   * emits a `RelativeSelector`. A leading `|` is namespace
   * syntax, not a relative combinator, so it is excluded (mirrors Less's
   * `relativeSelectorCombinator`).
   */
  const RelativeSelector = node(
    'RelativeSelector',
    sequence(
      optional(relativeSelectorCombinator),
      g.ComplexSelector
    ),
    (children) => {
      const branch = children.find(isSelectorBranch)!;
      if (children.length === 1) {
        return branch;
      }
      const lead = cssRelativeCombinator(children[0]);
      return relativeSelector(lead, branchSegments(branch));
    }
  );

  /*
   * The selector-argument pseudos (`:not`/`:has`/`:matches`, and the
   * shadow-tree `:host()`/`:host-context()`/`::slotted()`, whose argument is a
   * compound selector) take a selector-ONLY argument: a (relative) selector
   * list with no general-any text fallback, so `:not(2n+1)` fails the selector
   * and rejects the whole pseudo (`:is()` and `:where()` forgive instead,
   * `ForgivingSelectorList` below). The
   * non-relative shape reduces byte-identically to `SelectorList` (both assemble
   * `selist(...selectorBranches(children))`); the retained `SelectorList` becomes
   * structured `PseudoSelector.args` in `PseudoSelector`, never joined at parse.
   */
  const SelectorOnlyPseudoArgument = node(
    'SelectorOnlyPseudoArgument',
    oneOrMoreSep(
      g.RelativeSelector,
      literal(',')
    ),
    children => selist(...selectorBranches(children))
  );

  /*
   * One run of a forgiving item's rest: text up to the item's end, with nested
   * groups and blocks skipped whole. The leading `not()` keeps it from matching
   * nothing (`scanTo` succeeds empty when its sentinel is next). A dialect
   * overrides this slot with a choice of its interpolation and the same scan
   * stopped also at the interpolation opener.
   */
  const forgivingSelectorRestPart = sequence(
    not(choice(literal(','), literal(')'))),
    scanTo(
      choice(literal(','), literal(')')),
      {
        skip: [
          balanced('(', ')'),
          balanced('[', ']'),
          balanced('{', '}')
        ]
      }
    )
  );

  /*
   * `:is()` and `:where()` take a `<forgiving-selector-list>` (Selectors 4
   * §4.2, §4.4, §16.1): an item that is not a selector is dropped by a browser
   * and the others still match, so `.card:is(.active, 1px)` is
   * `.card:is(.active)` and `.a:is(1px)` / `.a:is()` are valid selectors that
   * match nothing. Each comma-separated item is read once, at the current
   * token: the dialect's `RelativeSelector` as far as it goes, then any rest of
   * the item up to its `,` or `)` — balanced, so a nested group or block is
   * part of it. The rest is one or more `forgivingSelectorRestPart`s, and a
   * dialect overrides that part to read its interpolation there. An item with
   * a rest, a relative item and an empty item beside another are kept as
   * written, their structure kept so their interpolations and `&` evaluate
   * (`forgivingSelectorItem`, which records them for the compiler's
   * `css/forgiving-selector-item` warning). Trivia is the caller's: each
   * dialect's pseudo reads this list under its own selector trivia.
   */
  const ForgivingSelectorRest = node(
    'ForgivingSelectorRest',
    oneOrMore(g.forgivingSelectorRestPart),
    children => forgivingSelectorRest(children)
  );
  const ForgivingSelectorItem = node(
    'ForgivingSelectorItem',
    sequence(
      optional(g.RelativeSelector),
      optional(g.ForgivingSelectorRest)
    ),
    (children, _fields, span, _rawChildren, triviaLog, state) => forgivingSelectorItem(children, span, triviaLog, state)
  );
  const ForgivingSelectorList = node(
    'ForgivingSelectorList',
    oneOrMoreSep(
      g.ForgivingSelectorItem,
      literal(',')
    ),
    (children, _fields, _span, _rawChildren, _triviaLog, state) => forgivingSelectorList(children, state)
  );

  /*
   * Pseudo selectors share one identifier/function opener after `:`/`::`.
   * Route that opener once, so known function pseudos commit to their structured
   * argument grammar while unknown glued functions keep the generic raw argument
   * path and bare pseudos stay bare keyword pseudos.
   *
   * Functional pseudos consume a CSS function-token opener: the name and `(` are
   * adjacent bytes. `:not (.a)` must not become `:not(.a)` through ambient
   * interstitial trivia, even though spacing inside the argument remains valid.
   *
   * The name is an `<ident-token>`, so it may start `--`: `:--heading` is a
   * custom selector's use (css-extensions-1 `<custom-selector>`), `--heading` an ident
   * (css-syntax-3 §4.3.9).
   */
  const PseudoSelector = node(
    'PseudoSelector',
    sequence(
      pseudoColon,
      dispatch(
        g.identOrFunction,
        cssCase(
          ['nth-child(', 'nth-last-child('],
          sequence(
            routed(),
            g.PseudoArgument,
            literal(')')
          )
        ),
        cssCase(
          ['nth-of-type(', 'nth-last-of-type(', 'nth-col(', 'nth-last-col('],
          sequence(
            routed(),
            g.OfTypePseudoArgument,
            literal(')')
          )
        ),
        cssCase(
          ['is(', 'where('],
          sequence(
            routed(),
            parser(
              { trivia: interstitialTrivia },
              g.ForgivingSelectorList
            ),
            literal(')')
          )
        ),
        cssCase(
          ['not(', 'has(', 'matches(', 'host(', 'host-context(', 'slotted('],
          sequence(
            routed(),
            parser(
              { trivia: interstitialTrivia },
              SelectorOnlyPseudoArgument
            ),
            literal(')')
          )
        ),
        cssCase(
          'lang(',
          sequence(
            routed(),
            g.LangPseudoArgument,
            literal(')')
          )
        ),
        cssCase(
          'dir(',
          sequence(
            routed(),
            g.DirPseudoArgument,
            literal(')')
          )
        ),
        when(
          endsWith('('),
          sequence(
            routed(),
            GenericPseudoArgument
          )
        ),
        otherwise(sequence(
          not(g.NthPseudoSelectorName),
          routed()
        ))
      )
    ),
    (children) => {
      const pseudoName = functionOpenName(children[1]);
      const head = `${tokenText(children[0])}${pseudoName}`;
      if (children.length === 2) {
        return simpleSelector(head);
      }

      /*
       * Parser = STRUCTURE + trivia only. A selector-function pseudo keeps its
       * parsed `args`, an `:nth-*()` its `An+B` (and `of S` list), a `:lang()` /
       * `:dir()` its ranges / direction, and none of them is joined: core
       * serialize owns their spelling (`pseudoCanonical`). Only an opaque or
       * malformed argument collapses to SimpleSelector text.
       */
      const arg = children[2];
      return structuredPseudoFrom(head, pseudoName, arg) ?? simpleSelector(`${head}(${selectorArgumentText(arg)})`);
    }
  );

  /*
   * `&` is a semantic selector token, not a post-parse text substitution. The
   * core selector model represents it as the canonical SimpleSelector text expected by
   * nested-rule serialization.
   */
  const NestingSelector = node(
    'SimpleSelector',
    literal('&'),
    () => simpleSelector('&')
  );

  /*
   * The simple-selector atom shared by the compound tower. `&`
   * (NestingSelector) is added as one more arm in `CompoundSelector`; this atom
   * is the non-`&` core. A superset widens this one leaf (interpolation,
   * placeholder, etc.) and inherits the whole selector tower via open-recursion
   * (COMPOSE-MIGRATION-SPEC.md §4.1).
   */
  const simpleSelectorAtom = choice(
    parser(
      { trivia: interstitialTrivia },
      g.AttributeSelector
    ),
    parser(
      { trivia: interstitialTrivia },
      g.PseudoSelector
    ),
    g.NamespaceTypeSelector,
    g.BasicSelector
  );
  const CompoundSelector = node(
    'CompoundSelector',
    noTrivia(parser(
      { trivia: compoundTrivia },
      oneOrMore(choice(
        g.NestingSelector,
        g.simpleSelectorAtom
      ))
    )),
    children => selectorTermFromTokens(children.filter(isSimpleToken))
  );
  const ComplexSelector = node(
    'ComplexSelector',
    sequence(
      g.CompoundSelector,

      /*
       * The separator between compound selectors may be an explicit combinator
       * (`>`, `+`, `~`, `||`) or just ambient trivia, which CSS treats as the
       * descendant combinator. `|` is not here: it is a namespace prefix bound
       * into a single type selector, not a compound separator. Do not collapse
       * this to oneOrMoreSep(): a nullable separator would be the wrong Parseman
       * shape.
       */
      many(sequence(
        optional(combinator),
        g.CompoundSelector
      ))
    ),
    children => selectorBranchOf(complexSegments(children))
  );

  /*
   * A ruleset's selector list carries the STATEMENT's start offset: the
   * renderer reads `sourceStartOf(node.selector)` for a `Ruleset`, because a
   * `Ruleset` itself has no span of its own. Without it the root trivia cursor
   * never advances past a rule, so a comment BETWEEN two top-level rules is
   * dropped even though it was captured. Less spans exactly these two
   * productions and leaves its pseudo-argument selector list unspanned;
   * `SelectorOnlyPseudoArgument` below is left alone for the same reason — it
   * is never a `Ruleset`'s selector, so a span there would move the tree for
   * nothing.
   */
  const SelectorList = node(
    'SelectorList',
    oneOrMoreSep(
      g.ComplexSelector,
      literal(',')
    ),
    (children, _fields, span) => withSourceSpan(selist(...selectorBranches(children)), span)
  );
  const TopLevelSelectorList = node(
    'TopLevelSelectorList',
    oneOrMoreSep(
      g.ComplexSelector,
      literal(',')
    ),
    (children, _fields, span) => withSourceSpan(selist(...selectorBranches(children)), span)
  );

  /*
   * A NESTED ruleset's selector list is relative-capable: CSS Nesting lets a
   * nested selector open with a combinator (`.parent { > .child { … } }`),
   * where `>` relates to the implicit parent (`.parent > .child`). This reuses
   * `RelativeSelector` — the same producer the `:has()`-style pseudos
   * use. Each item keeps its ORDINARY shape (`SimpleSelector`/`CompoundSelector`/
   * `ComplexSelector`, whatever it reduces to); the nesting context ADDS
   * `RelativeSelector` as one more admissible item, produced only when the item
   * opens with a leading combinator. Items MIX freely (`> .a, .b`). The node NAME
   * is the canonical `SelectorList`; only the rules-map KEY differs. The
   * TOP-LEVEL list (`TopLevelSelectorList`) admits no leading combinator, so a
   * stylesheet-root `> .a` — which has no parent to relate to — is still
   * rejected. Carries the ruleset statement's start offset like `SelectorList`.
   */
  const NestedSelectorList = node(
    'SelectorList',
    oneOrMoreSep(
      g.RelativeSelector,
      literal(',')
    ),
    (children, _fields, span) => withSourceSpan(selist(...selectorBranches(children)), span)
  );
  const Property = node(
    'Property',
    g.Identifier,
    children => tokenText(children[0])
  );
  const CustomProperty = node(
    'CustomProperty',
    g.CustomPropertyName,
    children => tokenText(children[0])
  );

  /* A custom-property value is one opaque token. Comments the balanced-group
   * scanner steps over inside it are value bytes the token already carries, so
   * this scope keeps them out of the root capture the renderer replays. Only a
   * comment is skipped whole: whitespace is scanned, so the scan can stop before
   * the whitespace that ends the value, after a final comment too. */
  const CustomValue = node(
    'CustomValue',
    parser({ trivia: commentTrivia, rootCapture: 'opaque' }, customValue),
    children => any(children.length === 0 ? '' : tokenText(children[0]))
  );
  const Keyword = node(
    'Keyword',
    g.Identifier,
    children => keyword(tokenText(children[0]))
  );

  /*
   * Dashed identifiers are not ordinary CSS keywords, but they are valid
   * component values (most visibly as `var(--name)` arguments). Keep the
   * authored dashed identifier as a structured keyword leaf rather than
   * collapsing the whole function or its enclosing calc to raw bytes.
   */
  const CustomPropertyValue = node(
    'CustomPropertyValue',
    g.CustomPropertyName,
    children => keyword(tokenText(children[0]))
  );

  /* The name a `var()` reads: CSS's `<custom-property-name>`, as its value leaf. */
  const varName = g.CustomPropertyValue;
  const Color = node(
    'Color',
    hexColor,
    children => color(tokenText(children[0]))
  );

  /*
   * A `<urange>` is one opaque CSS token, so it must be recognized before the
   * numeric/keyword atoms: `U+0-7F` split at the `+` leaves `+0`/`-7F` to be
   * re-read as signed numbers, which serializes valid CSS back out as `U +0 -7F`.
   */
  const UnicodeRange = node(
    'UnicodeRange',
    noTrivia(sequence(g.UnicodeRangeToken, optional(g.UnicodeRangeGroup))),
    children => unicodeRangeText(children)
  );

  /** The group glued to a `<urange>` (`U+26-g(x)`), as written; a slot for a dialect whose group holds a value. */
  const UnicodeRangeGroup = node(
    'UnicodeRangeGroup',
    noTrivia(sequence(literal('('), g.EnclosedContent, literal(')'))),
    children => interpolationFromTemplateChildren(children)
  );

  /* The same `<urange>` node, owning the token a dispatch read. */
  const RoutedUnicodeRange = node(
    'UnicodeRange',
    noTrivia(sequence(routed(), optional(g.UnicodeRangeGroup))),
    children => unicodeRangeText(children)
  );

  /*
   * `<percentage>` — css-values-4 §8.2: "a `<number>` immediately followed by a
   * percent sign `%`", i.e. `<percentage> = <number> %`. It is a NAMED CSS value
   * type, referenced by name from productions such as `<keyframe-selector> =
   * from | to | <percentage [0,100]>` (css-animations-1 §3 "Declaring
   * Keyframes"), so it is a rule here rather than a shape each consumer
   * re-spells.
   *
   * This does NOT add an AST node type: in value position a percentage is a
   * `Dimension` whose unit is `%` — `dimensionUnit` admits `%` exactly as the
   * shared recognizer does — which is why this is a token rule and not a
   * `node()`. `noTrivia` enforces the "immediately followed by" of the spec, so
   * `50 %` is not a percentage.
   */
  const Percentage = token(noTrivia(sequence(numberValue, literal('%'))));
  const Dimension = node(
    'Dimension',
    noTrivia(sequence(
      numberValue,
      optional(dimensionUnit)
    )),
    (children) => {
      const numberText = tokenText(children[0]);
      const unit = children.length > 1 ? tokenText(children[1]) : '';
      return dimension(
        Number(numberText),
        unit,
        `${numberText}${unit}`
      );
    }
  );

  /*
   * `<string>` (css-syntax-3 §4.3.5). An escaped string (`~"…"`) is Less syntax,
   * not CSS: the dialects that have one override this rule (hard rule 1).
   */
  const Quoted = node(
    'Quoted',
    choice(
      noTrivia(sequence(
        literal('"'),
        g.DoubleQuotedText,
        literal('"')
      )),
      noTrivia(sequence(
        literal('\''),
        g.SingleQuotedText,
        literal('\'')
      ))
    ),
    (children) => {
      const quote = tokenText(children[0]);
      const value = tokenText(children[1]);
      return quoted(`${quote}${value}${quote}`, value, quote, false);
    }
  );
  const UrlUnquoted = node(
    'UrlUnquoted',
    g.UrlInner,
    children => any(tokenText(children[0]!))
  );
  const Url = node(
    'Url',
    sequence(
      urlOpen,
      optional(regex(/[ \t\n\r\f]+/)),
      optional(choice(
        g.Quoted,
        UrlUnquoted
      )),
      optional(regex(/[ \t\n\r\f]+/)),
      expect(
        literal(')'),
        ')'
      )
    ),
    (children) => {
      const body = children.find(isValue);
      return url(body ?? any(''));
    }
  );

  /*
   * CSS arithmetic parentheses are structural only inside calc(), where they
   * preserve math precedence in the AST.
   */
  const CalcParen = node(
    'Block',
    noTrivia(sequence(
      literal('('),
      optional(cssValueTrivia),
      g.CalcSum,
      optional(cssValueTrivia),
      literal(')')
    )),
    children => block(firstValue(children))
  );

  /*
   * `var()` is a component-value substitution boundary even inside a strict
   * calc expression. Its fallback is its own component-value sequence, while
   * the surrounding calc still supplies the arithmetic reduction. This keeps
   * `var(--x, 1px + 2px)` and non-math component fallbacks lossless without
   * turning the function or outer calc into opaque raw bytes.
   */
  const VarFallbackPunctuation = node(
    'VarFallbackPunctuation',
    oneOrMore(punctuationValueCharacter),
    children => any(children.map(tokenText).join(''))
  );

  /*
   * The fallback's bracket/brace leaves retain their authored bytes, so their
   * bodies are captured with scanTo. These zero-width structural guards make
   * that lossless capture reject a closer reached before a nested, differently
   * shaped block has closed: `[a(b]` and `{a[b}` cannot be accepted merely
   * because the outer leaf sees its own closer first. The nested-group skips are
   * the shared `balancedBrackets`/`balancedBraces` combinators.
   */
  const varFallbackBracketCrossParen = sequence(
    literal('['),
    scanTo(
      literal('('),
      { skip: [balancedBrackets] }
    ),
    literal('('),
    scanTo(
      choice(
        literal(')'),
        literal(']')
      ),
      { skip: [balancedBrackets] }
    ),
    literal(']')
  );
  const varFallbackBracketCrossBrace = sequence(
    literal('['),
    scanTo(
      literal('{'),
      { skip: [balancedBrackets] }
    ),
    literal('{'),
    scanTo(
      choice(
        literal('}'),
        literal(']')
      ),
      { skip: [balancedBrackets] }
    ),
    literal(']')
  );
  const varFallbackBraceCrossParen = sequence(
    literal('{'),
    scanTo(
      literal('('),
      { skip: [balancedBraces] }
    ),
    literal('('),
    scanTo(
      choice(
        literal(')'),
        literal('}')
      ),
      { skip: [balancedBraces] }
    ),
    literal('}')
  );
  const varFallbackBraceCrossBracket = sequence(
    literal('{'),
    scanTo(
      literal('['),
      { skip: [balancedBraces] }
    ),
    literal('['),
    scanTo(
      choice(
        literal(']'),
        literal('}')
      ),
      { skip: [balancedBraces] }
    ),
    literal('}')
  );

  /*
   * A parenthesized fallback is structural, unlike the raw bracket/brace
   * leaves below. Give it the same ordered-delimiter guard: `([a])` and
   * `({a})` are valid adjacent nested groups, while `([a)]` and `({a)}` are
   * crossed closures rather than an opportunity to reassign a closer to an
   * enclosing var()/calc() production.
   */
  const varFallbackParenCrossBracket = sequence(
    literal('('),
    scanTo(
      literal('[')
    ),
    literal('['),
    scanTo(
      choice(
        literal(']'),
        literal(')')
      )
    ),
    literal(')')
  );
  const varFallbackParenCrossBrace = sequence(
    literal('('),
    scanTo(
      literal('{')
    ),
    literal('{'),
    scanTo(
      choice(
        literal('}'),
        literal(')')
      )
    ),
    literal(')')
  );

  /*
   * A parenthesized fallback group. A `<declaration-value>` forbids only a
   * TOP-LEVEL `;` (css-syntax-3 §5.4.7), so one nested in the group is an
   * ordinary token: `var(--x, (a; b))` is `(` a `;` List `)`, with the same
   * separator run the function body uses.
   */
  const VarFallbackParen = node(
    'VarFallbackParen',
    noTrivia(sequence(
      not(choice(
        varFallbackParenCrossBracket,
        varFallbackParenCrossBrace
      )),
      literal('('),
      optional(cssValueTrivia),
      optional(g.VarFallback),
      g.functionArgumentGap,
      many(sequence(
        functionArgumentSemicolon,

        /*
         * A part the author left empty before the `)` is the empty slot, like
         * every other empty part — not the `var(--x,)` empty FALLBACK, which is
         * what `VarFallback` reads at a `)`.
         */
        optional(sequence(
          not(literal(')')),
          g.VarFallback,
          g.functionArgumentGap
        ))
      )),
      literal(')')
    )),
    children => parenGroupBlock(children)
  );

  /*
   * Core has no bracket value node. Keep a bracket component as its existing
   * lossless Any leaf, but let Parseman recognize its balanced structure so a
   * nested group or quoted/string content can never terminate the fallback
   * early or make the enclosing var call opaque.
   */
  const VarFallbackBracket = node(
    'VarFallbackBracket',
    noTrivia(sequence(
      not(choice(
        varFallbackBracketCrossParen,
        varFallbackBracketCrossBrace
      )),
      literal('['),
      scanTo(
        literal(']'),
        {
          skip: [balancedBrackets]
        }
      ),
      literal(']')
    )),
    children => any(children.map(tokenText).join(''))
  );
  const VarFallbackBrace = node(
    'VarFallbackBrace',
    noTrivia(sequence(
      not(choice(
        varFallbackBraceCrossParen,
        varFallbackBraceCrossBracket
      )),
      literal('{'),
      scanTo(
        literal('}'),
        {
          skip: [balancedBraces]
        }
      ),
      literal('}')
    )),
    children => any(children.map(tokenText).join(''))
  );

  /*
   * A fallback component. A unicode range (`U+0-7F`) is its own token, read
   * before the identifier it starts like. An identifier-shaped component is read
   * once by `VarFallbackOpener` and routed by what it read; every other one is
   * decided by its own first character (a `TypedValue` atom, a group, a bracket
   * or brace leaf, punctuation).
   */
  const varFallbackComponent = choice(
    g.UnicodeRange,
    g.VarFallbackOpener,
    g.TypedValue,
    g.VarFallbackParen,
    g.VarFallbackBracket,
    g.VarFallbackBrace,
    g.VarFallbackPunctuation
  );

  const VarFallbackTerm = node(
    'VarFallbackTerm',
    noTrivia(sequence(
      varFallbackComponent,
      many(sequence(
        optional(cssValueTrivia),
        varFallbackComponent
      ))
    )),
    (children) => {
      const values = valueSlotChildren(children);
      return values.length === 1 ? values[0]! : values;
    }
  );

  /*
   * The first item of a group in a fallback's function: `VarFallbackTerm` with
   * one guard, as `ValueSequenceBeforeColon` is `ValueSequence` with one — a
   * component after the first never begins on a `:`, so a top-level `:` after
   * the item is left for the branch colon (ledger P38). The guard is the one
   * character the parser is on. It keeps the `VarFallbackTerm` label and
   * reducer.
   */
  const VarFallbackLead = node(
    'VarFallbackTerm',
    noTrivia(sequence(
      varFallbackComponent,
      many(sequence(
        optional(cssValueTrivia),
        not(literal(':')),
        varFallbackComponent
      ))
    )),
    (children) => {
      const values = valueSlotChildren(children);
      return values.length === 1 ? values[0]! : values;
    }
  );
  const VarFallbackEmpty = node(
    'VarFallbackEmpty',
    choice(
      peek(literal(',')),
      peek(literal(')'))
    ),
    () => any('')
  );
  const varFallbackComma = sequence(
    literal(','),
    optional(cssValueTrivia)
  );
  const VarFallbackItem = node(
    'VarFallbackItem',
    choice(
      g.VarFallbackTerm,
      g.VarFallbackEmpty
    ),
    { project: 0 }
  );
  const VarFallback = node(
    'VarFallback',
    noTrivia(oneOrMoreSep(
      g.VarFallbackItem,
      varFallbackComma
    )),
    (children) => {
      const values = valueSlotChildren(children);
      return values.length === 1
        ? values[0]!
        : list(
            values,
            ','
          );
    }
  );

  /*
   * A fallback's function body, read by the fallback's own permissive items
   * (ledger P2: fallback comma semantics — an empty item between commas is the
   * empty `Any` — and raw bracket and brace leaves). A `;` separates groups as
   * in any function body (`var(--x, foo(a; b))`, a branch list's `;`), so such
   * a body is read here, never refused and read again as a generic call; a
   * group left empty before a `;` is the empty slot. The padding is owned as a
   * generic body owns it: after the opener, then a gap after each item.
   */
  const fallbackItemCommaRest = many(sequence(
    varFallbackComma,
    optional(g.VarFallbackItem),
    g.functionArgumentGap
  ));

  /*
   * One `;` group of a fallback's function, left-factored on its first item as
   * a generic body's group is: the item is read once, and a `:` after it makes
   * the group a branch whose value is the comma items after the colon — the
   * same `Branch` a generic call builds. A group opening on a comma starts with
   * the empty item (`foo(,a)`).
   */
  const fallbackGroup = choice(
    sequence(
      g.VarFallbackLead,
      g.functionArgumentGap,
      choice(
        sequence(
          branchColon,
          optional(g.VarFallbackItem),
          g.functionArgumentGap,
          fallbackItemCommaRest
        ),
        fallbackItemCommaRest
      )
    ),
    sequence(
      g.VarFallbackEmpty,
      fallbackItemCommaRest
    )
  );
  const VarFallbackCall = node(
    'VarFallbackCall',
    noTrivia(sequence(
      routed(),
      optional(cssValueTrivia),
      optional(sequence(
        not(literal(')')),
        optional(fallbackGroup),
        many(sequence(
          functionArgumentSemicolon,

          /*
           * A group left empty after a `;` — before another `;` or the `)` —
           * is the empty slot, as in `VarFallbackParen`; the empty `Any` is the
           * comma's fallback semantics only.
           */
          optional(sequence(
            not(literal(')')),
            fallbackGroup
          ))
        ))
      )),
      literal(')')
    )),
    children => fallbackCall(children)
  );

  /*
   * Blast radius: `../../../jess/jess-parser/src/grammar.ts` PORTS this family
   * (`CalcValue`/`CalcParen`/`CalcProduct`/`CalcSum`/`CalcSequence`) rather
   * than referencing it — a mutually recursive, AST-reducing family cannot be
   * shared through `@jesscss/parser-shared`, whose artifacts are `g.`-free by
   * contract. A change to the shape or accept set here must be mirrored there.
   * SCSS expresses the same ladder as `MathProduct`/`MathSum`; Less as one
   * flat `MathSum` run its consumer folds.
   */
  /*
   * `UnicodeRange` is here so this rung is a SUPERSET of the ordinary typed
   * value atom rather than a narrower cousin of it. Before §6 the ladder was reachable only from `calc()`, so the gap did
   * not show; now that every css-values-4 §10 function routes here, anything
   * this choice lacks is a construct the base would start REJECTING. `min(U+0-7F)`
   * is the measured case — `UnicodeRange` is in `Value`/`TypedValue` and was
   * absent here.
   *
   * `PunctuationValue` is deliberately NOT admitted: it would let a bare `+`
   * match as an operand and collapse the operator ladder above. `ParenValue`
   * and `SquareValue` are not admitted either — measured: adding `ParenValue`
   * here makes the TOP-LEVEL `a { b: (c ,d) }` stop parsing, so the cycle it
   * creates through the value dispatch is not inert. `CalcParen` already covers
   * the arithmetic-grouping shape, which is the one css-values-4 §10 defines.
   */
  const calcValueAtom = choice(
    g.Dimension,
    g.Color,
    g.UnicodeRange,
    g.CalcIdentOrFunction,
    g.CalcParen,
    g.Quoted
  );
  const CalcValue = node(
    'CalcValue',
    g.calcValueAtom,
    { project: 0 }
  );
  const CalcProduct = node(
    'CalcProduct',
    noTrivia(sequence(
      g.CalcValue,
      many(sequence(
        calcProductOperator,
        g.CalcValue
      ))
    )),
    children => foldOperation(children)
  );
  const CalcSum = node(
    'CalcSum',
    noTrivia(sequence(
      g.CalcProduct,
      many(sequence(
        calcSumOperator,
        g.CalcProduct
      ))
    )),
    children => foldOperation(children)
  );

  /*
   * The SEQUENCE layer, and the reason routing a math function's arguments to
   * the ladder below is a widening rather than a narrowing.
   *
   * `CalcSum` has no space-separated-run derivation, because `calc()` never
   * needed one. Every other css-values-4 §10 function does: `min(1px 2px)`,
   * `clamp(1px 2px, 3px)` and `min(red blue)` are shapes the base accepts
   * today through the ordinary value sequence, and the parser accepts SHAPES,
   * not semantics — that `min(1px 2px)` is not valid CSS does not license
   * rejecting it. Without this rung, routing the §10 names to the ladder was
   * measured at 17 regressions in a 25-case battery.
   *
   * This is `ValueSequence`'s own shape with `CalcSum` in place of `ValueTerm`, so
   * a run whose items carry no operator reduces to exactly what the ordinary
   * sequence would have produced — with ONE deliberate difference: the
   * separator is REQUIRED between run items.
   *
   * That difference is the adjacency question (ledger G24), and it is the whole
   * reason this rung cannot be `ValueSequence` itself. `ValueSequence` admits
   * ADJACENT items with no trivia at all, because at top level `1rem+1vw` is
   * two component values. Inside a math function it is not: css-values-4 §10.1
   * requires real whitespace on both sides of `+`/`-`, so `calc(1rem+1vw)` must
   * be REJECTED, and it is rejected here by the absence of the bare arm rather
   * than by any production re-spelling what a separator looks like.
   */
  const CalcSequence = node(
    'CalcSequence',
    noTrivia(sequence(
      g.CalcSum,
      many(sequence(
        field(
          'separator',
          cssValueTrivia
        ),
        not(signedNumericStart),
        g.CalcSum
      ))
    )),
    (children, fields) => {
      const values = valueSlotChildren(children);
      if (values.length === 1) {
        return values[0]!;
      }
      return withAuthoredSeparators(
        values,
        fields,
        values.length - 1
      );
    }
  );

  /*
   * `<calc-sum>#` — the comma-separated argument list every §10 function takes.
   * `round()` additionally takes an optional leading `<rounding-strategy>`
   * keyword (`round(up, 1.2px, 1px)`), which needs no arm of its own: a bare
   * keyword is already a `CalcValue`, so the strategy arrives as the first
   * argument. The grammar is therefore NOT uniformly `<calc-sum>#`, and the
   * place that fact is enforced is the language service, not here.
   */
  const calcFunctionArguments = oneOrMoreSep(
    g.CalcSequence,
    authoredArgumentComma
  );
  const CalcCall = node(
    'CalcCall',
    noTrivia(sequence(
      calcOpen,
      optional(cssValueTrivia),
      g.CalcSum,
      optional(cssValueTrivia),
      literal(')')
    )),
    children => funcCall(
      functionOpenName(children[0]),
      [firstValue(children)]
    )
  );

  /*
   * The padding is spelled for the same reason `GenericFunction` spells it: this
   * interior runs with trivia cleared, so without these terms `( c )` — and every
   * comment form of it — was rejected as hard as `(/* c *\/ e)` was.
   *
   * A simple block's content is any run of component values (css-syntax-3
   * §5.4.8), so `()` and a comma closing the list, `(1,)`, are well-formed:
   * the empty slot and the list it ends (`parenGroupContent`). `ValueList`
   * forbids a trailing separator, so at `(1,)` it gives its last `,` back for
   * `authoredValueComma` to read: one separator, on that path only. Letting
   * `ValueList` keep it would admit a closing comma in every declaration value.
   */
  const ParenValue = node(
    'ParenValue',
    sequence(
      literal('('),
      optional(cssValueTrivia),
      optional(sequence(g.ValueList, optional(authoredValueComma))),
      optional(cssValueTrivia),
      literal(')')
    ),
    (children, fields) => block(parenGroupContent(children, fields))
  );

  /*
   * The square sibling of `ParenValue`, carrying its delimiter as a first-class
   * `Block` fact rather than opaque bytes. `[` had no value first-set at all, so
   * `grid: [a] 10px` and `grid-template-columns: [full-start] 1fr` died at the
   * bracket while Less and SCSS both accepted them — the base rejecting what its
   * own supersets accept.
   *
   * Named for the delimiter, not for `<line-names>`: the same bytes are Sass
   * bracketed lists, and naming a shared shape after one consumer is how a
   * grammar ends up claiming a construct it does not own.
   *
   * The interior is `ValueList`, exactly as the paren sibling spells it, so a
   * multi-name `[a b]` is one slot holding an ARRAY. A reducer that narrows that
   * with a single-node guard throws past the `SyntaxError` contract instead of
   * declining — the defect SCSS's own square arm shipped and fixed in e4c948a7d.
   *
   * `find`, not `valueSlotChildren`: `<line-names>` is `<custom-ident>*`, so `[]`
   * is legal and its interior is empty. `valueSlotChildren` THROWS on an empty
   * match rather than returning `[]`, so the `?? []` a caller writes after it
   * is unreachable — which is exactly why the paren sibling once crashed on
   * `a{color:()}`. Do not copy that call here.
   *
   * The empty interior is the EMPTY SLOT `[]`, not `any('')`. A contentless `Any`
   * is a content node minted where the source has no content: it erases the one
   * fact `[]` carries — that it is EMPTY — and every downstream emptiness test
   * (`.jess` truthiness, §4.4's fourth falsy row) then reads a non-empty group and
   * answers TRUTHY. Storing the emptiness losslessly here is what lets those
   * consumers derive it, instead of each sniffing an empty `src` for itself.
   */
  const SquareValue = node(
    'Block',
    sequence(
      literal('['),
      optional(cssValueTrivia),
      optional(g.ValueList),
      optional(cssValueTrivia),
      literal(']')
    ),
    children => block(
      children.find(isValueSlotValue) ?? [],
      'square'
    )
  );
  const RawParenValue = node(
    'RawParenValue',
    sequence(
      literal('('),
      scanTo(
        literal(')'),
        { skip: [balancedParens, balancedBrackets, balancedBraces] }
      ),
      literal(')')
    ),
    children => block(any(tokenText(children[1])))
  );

  /*
   * The spaced paren bridge (`foo (bar)`), reached through `IdentOrFunction`'s
   * routing so the identifier is scanned once. As a sibling of the identifier
   * atoms in `Value` it led with its own `genericIdentifier` and failed on every
   * ordinary keyword, re-scanning the identifier the next arm then scanned
   * again. Routing keeps the order rather than swapping it: a glued `(` is
   * claimed by the function cases, and `cssValueTrivia` cannot match empty, so
   * this bridge always requires trivia before its `(` and no input can reach
   * both.
   */
  const IdentBlock = node(
    'IdentBlock',
    sequence(
      routed(),
      field(
        'separator',
        cssValueTrivia
      ),
      g.RawParenValue
    ),
    (children, fields) => withAuthoredSeparators(
      spaced([
        keyword(tokenText(children[0])),
        firstValue(children)
      ]),
      fields,
      1
    )
  );

  /*
   * The opener is one css-syntax-3 §4.3.9 identifier token, which may start
   * with `--`; css-mixins-1 calls a dashed ident glued to `(` a
   * `<dashed-function>` (`--*( <declaration-value>#? )`). Both dispatches route
   * `--f(` to the generic call tail and a bare `--x` (by its `--` prefix) to its
   * `CustomPropertyValue` node. It is a rule key, read through `g` by every
   * value-position dispatch here and by a pseudo's name in every dialect, so a
   * dialect reads the same opener and an override of it reaches all of them.
   */
  const identOrFunction = token(noTrivia(
    sequence(
      g.IdentToken,
      optional(literal('('))
    )
  ));
  const PunctuationValue = node(
    'PunctuationValue',

    /*
     * `/` is NOT an arm here. A slash is a list separator, so it belongs to the
     * `ValueTerm` rung, not to the value ATOM — modelling it as an atom
     * was the category error that let a leading `/` parse as a value. The arm
     * that used to consume it (`literal('/')` + a comment guard + either a
     * boundary lookahead or a punctuation run) is deleted; `ValueTerm` now owns
     * every value slash, and a slash with no left operand fails there.
     *
     * The remaining arm leads with the 16 non-`/` punctuation literals, so it
     * still resolves a concrete first-set and the compiler first-char-gates it.
     * Dropping the `/` arm also shrinks that first-set by one character.
     */
    sequence(
      nonSlashPunctuationValueStart,
      many(punctuationValueCharacter)
    ),
    children => any(children.map(tokenText).join(''))
  );
  const GenericFunction = node(
    'Call',
    sequence(
      routed(),
      optional(cssValueTrivia),
      genericFunctionArguments,
      literal(')')
    ),
    children => semicolonGroupedCall(children)
  );
  const UrlFunction = node(
    'Url',
    sequence(
      routed(),
      optional(regex(/[ \t\n\r\f]+/)),
      optional(choice(
        g.Quoted,
        UrlUnquoted
      )),
      optional(regex(/[ \t\n\r\f]+/)),
      expect(
        literal(')'),
        ')'
      )
    ),
    (children) => {
      const body = children.find(isValue);
      return url(body ?? any(''));
    }
  );

  /*
   * The css-values-4 §10 math functions — `calc` and the other twenty — share
   * ONE tail. `calc()` computes nothing; it is a spelling the parser detects so
   * the operations inside it are not folded away, and every other §10 name has
   * exactly that same relationship to the grammar. The names come from
   * `CSS_MATH_FUNCTIONS` (`@jesscss/core/ast`), which is the single table all
   * four grammars and core share.
   *
   * The tail is the same `Call` reduction `GenericFunction` uses, so the AST a
   * math function produces differs from a generic call only in what its
   * ARGUMENTS parsed as. `calc()` keeps arriving as one argument.
   */
  const MathFunction = node(
    'Call',
    noTrivia(sequence(
      routed(),
      optional(cssValueTrivia),
      g.calcFunctionArguments,
      optional(cssValueTrivia),
      literal(')')
    )),
    (children, fields) => {
      const name = functionOpenName(children[0]);
      const args = children.slice(1).filter(isValueSlotValue);
      return funcCall(
        name,
        withAuthoredSeparators(
          args,
          fields,
          Math.max(
            0,
            args.length - 1
          )
        )
      );
    }
  );

  /*
   * `var( <custom-property-name> , <declaration-value>? )` (css-variables-1
   * §3), one rule for the key and every CSS dispatch: routed from a `var(`
   * arm it reuses the opener the dispatch already read, and entered directly
   * `routed(varOpen)` reads the opener itself. The name is the `varName` slot,
   * so a dialect that accepts more than a `<custom-property-name>` there
   * overrides only the name.
   *
   * CSS's own dispatches read this binding, not `g.VarCall`: `.jess` overrides
   * the key with a fallback in its value grammar, and through `g` that override
   * would reach the query values `.jess` inherits (`(var(--x, 1px + 2px) <
   * width)` stops parsing). Whether inherited CSS positions should take the
   * dialect's fallback is a semantics decision, not a slot change.
   */
  const VarCall = node(
    'VarCall',
    sequence(
      routed(varOpen),
      optional(cssValueTrivia),
      g.varName,
      optional(cssValueTrivia),
      optional(sequence(
        literal(','),
        optional(cssValueTrivia),
        choice(
          g.VarFallback,
          g.VarFallbackEmpty
        ),
        optional(cssValueTrivia)
      )),
      literal(')')
    ),
    children => funcCall(
      functionOpenName(children[0]),
      children.filter(isValueSlotValue)
    )
  );
  const RoutedKeyword = node(
    'Keyword',
    routed(),
    children => keyword(tokenText(children[0]))
  );
  const IdentBlockOrKeyword = choice(
    IdentBlock,
    g.RoutedKeyword
  );

  /*
   * The bare dashed ident routed by the identifier/function dispatch keeps its
   * own node, so a stray `--x` in a value is still the `CustomPropertyValue`
   * the language service flags as a missing `var()`.
   */
  const RoutedCustomPropertyValue = node(
    'CustomPropertyValue',
    routed(),
    children => keyword(tokenText(children[0]))
  );

  /*
   * Declaration identifiers and glued function openers share one lexical shape.
   * Parse it once, then route the complete opener to the dedicated URL, calc(),
   * var(), generic-call, or keyword tail. `foo (` remains a keyword followed by
   * a parenthesized value because the opener is parsed with noTrivia.
   */
  const IdentOrFunction = dispatch(
    g.identOrFunction,
    cssCase(
      'url(',
      UrlFunction
    ),

    /*
     * ONE multi-key arm, not twenty. parseman compiles `dispatch` to a linear
     * if/else chain with each tail fully INLINED, and this tail is emitted
     * once per artifact per arm: twenty separate `cssCase` arms were measured
     * at roughly 1.4 MB of generated code across css+jess against roughly
     * 70 KB for the multi-key form. The tail is a `g.`-rule reference for the
     * same reason.
     *
     * Every css dispatch table that routes a function opener (the value, typed
     * and query-feature ones) carries this arm. Changing only one would leave
     * them reaching different argument grammars for the same function name —
     * which is the divergence §6 exists to close.
     */
    cssCase(
      CSS_MATH_FUNCTION_OPENERS,
      g.MathFunction
    ),
    cssCase(
      'var(',
      VarCall
    ),
    cssCase(
      'media(',
      g.MediaTest
    ),
    cssCase(
      'supports(',
      g.SupportsTest
    ),
    cssCase(
      'style(',
      g.StyleTest
    ),

    /*
     * A trailing escaped paren is a value ident, not a function opener: `\(` and
     * `a\(` are escaped code points (css-syntax-3 4.3.7). This more-specific
     * suffix arm wins over the generic `(` arm, which cannot tell an escaped
     * paren from a real one. (`\\(` — an escaped backslash then a real paren —
     * is not valid CSS, so the parity blind spot has no reachable input.)
     */
    when(endsWith('\\('), IdentBlockOrKeyword),
    when(
      endsWith('('),
      GenericFunction
    ),
    when(startsWith('--'), RoutedCustomPropertyValue),
    otherwise(IdentBlockOrKeyword)
  );
  const typedIdentOrFunction = dispatch(
    g.identOrFunction,
    cssCase(
      'url(',
      UrlFunction
    ),

    /*
     * ONE multi-key arm, not twenty. parseman compiles `dispatch` to a linear
     * if/else chain with each tail fully INLINED, and this tail is emitted
     * once per artifact per arm: twenty separate `cssCase` arms were measured
     * at roughly 1.4 MB of generated code across css+jess against roughly
     * 70 KB for the multi-key form. The tail is a `g.`-rule reference for the
     * same reason.
     *
     * Every css dispatch table that routes a function opener (the value, typed
     * and query-feature ones) carries this arm. Changing only one would leave
     * them reaching different argument grammars for the same function name —
     * which is the divergence §6 exists to close.
     */
    cssCase(
      CSS_MATH_FUNCTION_OPENERS,
      g.MathFunction
    ),
    cssCase(
      'var(',
      VarCall
    ),

    /*
     * Escaped trailing paren -> a value keyword, not a call (see IdentOrFunction).
     * Both css ladders carry this arm so the typed and non-typed routes agree.
     */
    when(endsWith('\\('), g.RoutedKeyword),

    /*
     * An unknown function's contents are the same component values in a typed
     * position as in a declaration (css-syntax-3 §5.4.9): a `calc()` operand
     * reaches the same `GenericFunction` tail, so `calc(if(media(print): 1px;
     * else: 0px) + 1px)` and `calc(foo(1px / 2) + 1px)` parse their function
     * exactly as a declaration value does. (A `var()` fallback routes its own
     * openers through `VarFallbackOpener`.)
     */
    when(
      endsWith('('),
      GenericFunction
    ),
    when(startsWith('--'), RoutedCustomPropertyValue),
    otherwise(g.RoutedKeyword)
  );
  const CalcIdentOrFunction = typedIdentOrFunction;

  /*
   * The identifier-or-opener token of a var() fallback component, read once and
   * routed by its text, as a fallback has always routed it: a nested var()
   * keeps its own first separator and trailing fallback commas, as the outer var
   * does; `url(` and `calc(` keep their strict tails; a dashed function
   * (css-mixins-1) takes the generic call tail; any other function takes the
   * fallback's own permissive body (`VarFallbackCall`, ledger P2).
   */
  const VarFallbackOpener = dispatch(
    g.identOrFunction,
    cssCase(
      'url(',
      UrlFunction
    ),
    cssCase(
      'calc(',
      g.MathFunction
    ),
    cssCase(
      'var(',
      VarCall
    ),
    when(endsWith('\\('), g.RoutedKeyword),
    when(matches(/^--[\s\S]*\($/), GenericFunction),
    when(
      endsWith('('),
      g.VarFallbackCall
    ),
    when(startsWith('--'), RoutedCustomPropertyValue),
    otherwise(g.RoutedKeyword)
  );
  const TypedIdentOrFunction = typedIdentOrFunction;

  /*
   * Identifier-shaped atoms are routed by `IdentOrFunction`: known glued
   * functions keep their dedicated tails, other glued functions use the
   * generic call tail, and an identifier with no glued `(` is a dashed ident,
   * the spaced paren bridge (`foo (bar)`, which preserves its authored separator
   * as a value boundary) or a keyword. One route means the identifier is
   * scanned once. The final punctuation fallback needs no negative identifier
   * preflight: every identifier-shaped start has already been consumed by
   * this route.
   */
  const valueAtom = choice(
    g.Dimension,
    g.Color,
    g.UnicodeRange,
    IdentOrFunction,
    g.ParenValue,
    g.SquareValue,
    g.Quoted,
    g.PunctuationValue
  );
  const Value = node(
    'Value',
    g.valueAtom,
    { project: 0 }
  );

  /*
   * The slash level. `/` is a LIST SEPARATOR, not a value, and it groups only
   * its DIRECT neighbours (DESIGN-DECISIONS P33 as amended 2026-09-24, P35):
   * comma is loosest, then whitespace, then slash. `font: 12px/1.5 Arial` is
   * `[12px / 1.5, Arial]` and `border-radius: 1px 2px / 3px 4px` is
   * `[1px, 2px / 3px, 4px]` — properties are parsed individually, so grouping
   * a whole space-separated side would be a guess about the property grammar.
   *
   * A leading `/` fails for exactly the reason a leading `,` fails: a separator
   * has no left operand, and nothing below this rung can start on it. There is
   * deliberately NO first-position guard anywhere — the rejection is emergent.
   */
  const ValueTerm = node(
    'ValueTerm',
    noTrivia(sequence(
      g.Value,
      many(sequence(
        valueSlashBoundary,
        g.Value
      ))
    )),
    (children) => {
      const values = valueSlotChildren(children);
      return values.length === 1
        ? values[0]!
        : list(
            values,
            '/'
          );
    }
  );
  const ValueSequence = node(
    'ValueSequence',
    noTrivia(sequence(
      g.ValueTerm,
      many(choice(
        sequence(
          field(
            'separator',
            cssValueTrivia
          ),
          g.ValueTerm
        ),
        g.ValueTerm
      ))
    )),
    children => componentRun(children)
  );

  /*
   * A `{}`-wrapped free-form argument (css-values-5 §3.1.1): "the production
   * matches just the {} block that the '{' token opens". CSS Syntax calls it a
   * `{}-block`; the contents are one or more comma-separated values — the
   * `ValueList` a declaration value is — and the result is the same `Block`
   * fact the paren and square siblings produce, with the `curly` delimiter. The
   * interior runs with trivia cleared, as `ValueSequence` does, so the padding
   * in `{a , b}` is spelled by the list's own comma rather than skipped
   * ambiently.
   *
   * It is reachable only as a whole function argument or a branch value, never
   * as a declaration value atom: a top-level `{` in a declaration is where a
   * nested rule's body starts.
   */
  const CurlyValue = node(
    'Block',
    noTrivia(sequence(
      literal('{'),
      optional(cssValueTrivia),
      g.ValueList,
      optional(cssValueTrivia),
      literal('}')
    )),
    children => block(
      valueSlotChildren(children)[0]!,
      'curly'
    )
  );
  const ValueList = node(
    'ValueList',
    oneOrMoreSep(
      g.ValueSequence,
      authoredValueComma
    ),
    (children, fields) => {
      const terms = valueSlotChildren(children);
      if (terms.length === 1) {
        return terms[0]!;
      }
      return withAuthoredSeparators(
        list(
          terms,
          ','
        ),
        fields,
        terms.length - 1
      );
    }
  );
  const TypedValue = node(
    'TypedValue',
    choice(
      g.Dimension,
      g.Color,
      g.Quoted,
      g.UnicodeRange,
      TypedIdentOrFunction
    ),
    { project: 0 }
  );

  /*
   * Comments are CSS component-value trivia around a priority marker. They
   * cannot become declaration values or block the `!important` reduction.
   */
  const Important = node(
    'Important',

    /*
     * Lead with `!` (the cheap disambiguating signal) so this arm resolves a
     * concrete first-set and optional(Important) is first-char-gated instead of
     * entering the node frame at every declaration's value boundary.
     */
    sequence(literal('!'), g.ImportantToken),
    () => true
  );
  const Declaration = node(
    'Declaration',
    choice(
      sequence(
        g.CustomProperty,

        /*
         * Only whitespace is trivia between the colon and the value, so a
         * comment written before the value's first part starts the value and
         * stays in place (`--x: /* c *\/ red`, `--x: /* c *\/;`), as one written
         * after its last part does (ledger F12).
         */
        parser({ trivia: customValueGapTrivia }, sequence(literal(':'), g.CustomValue)),
        optional(g.Important)
      ),
      sequence(
        g.Property,
        literal(':'),

        /*
         * A declaration value is a component-value sequence. In particular, a
         * structured function is one component, not the entire value: `url(x)
         * / cover`, `var(--x) solid`, and `foo(bar) baz` all retain the
         * existing structured leaves inside a Sequence. Identifier-shaped
         * components route from one opener, so a malformed known function such
         * as `calc()` cannot degrade into a keyword plus punctuation.
         */
        g.ValueList,
        not(literal('{')),
        optional(g.Important)
      )
    ),

    /*
     * The span is what BOUNDS a declaration inside its owner's body. The
     * renderer replays body trivia by advancing a cursor to each statement's
     * END, so a declaration with no span leaves the cursor parked at the body
     * start: every comment authored in the body then falls out of the closing
     * flush in one clump at the `}` instead of at the position it was written.
     * Less has carried this span from the start (`StandardDeclaration`), which
     * is why Less alone renders these in place; css, scss and jess did not.
     *
     * The production deliberately does NOT include the statement `;` — Less's
     * does not either, and an end past the semicolon turns a following comment
     * into an INLINE trailing comment, which splices it before the `;`.
     *
     * The CUSTOM-PROPERTY arm is deliberately left unspanned, exactly as Less
     * leaves its own `CustomDeclaration` unspanned. A custom-property value is
     * retained as authored bytes, so a comment at either edge of it is already
     * part of the value (`a{--var:/* 1 *\/}` writes `--var: /* 1 *\/;`, ledger
     * F12); spanning the declaration would additionally claim the run that
     * FOLLOWS the statement.
     */
    (children, _fields, span) => {
      const name = tokenText(children[0]);
      if (name.startsWith('--')) {
        const value = children.find((child): child is ValueNode => isNodeType(
          child,
          'Any'
        ));
        if (value === undefined) {
          throw new Error('Declaration requires a captured custom-property value');
        }
        return decl(
          name,
          valueSlot(value),
          null,
          children.includes(true)
        );
      }
      const value = children.find(isValueSlotValue);
      if (value === undefined) {
        throw new Error('Declaration requires a structured value');
      }
      return withSourceSpan(decl(
        name,
        Array.isArray(value) ? value : valueSlot(value),
        null,
        children.includes(true)
      ), span);
    }
  );

  /*
   * This import-local URL target intentionally accepts the public grammar's
   * comment trivia around `url` / `(` / payload / `)`. It does not change the
   * ordinary declaration-value URL grammar, and comments after the closing `)`
   * remain owned by ImportTail as authored tail bytes.
   */
  const ImportUrlUnquoted = node(
    'ImportUrlUnquoted',
    g.UrlInner,
    children => any(tokenText(children[0]!))
  );
  const ImportUrl = node(
    'ImportUrl',
    sequence(
      urlOpen,
      optional(choice(
        g.Quoted,
        g.ImportUrlUnquoted
      )),
      expect(
        literal(')'),
        ')'
      )
    ),
    children => url(children.find(isValue) ?? any(''))
  );
  const ImportTailRaw = node(
    'ImportTailRaw',
    choice(
      importTailGroup,
      importTailSquareGroup,
      customDoubleQuoted,
      customSingleQuoted,
      importTailText,
      literal('/')
    ),
    children => any(children.map(tokenText).join(''))
  );
  const ImportTailBody = node(
    'ImportTailBody',
    parser(
      { trivia: commentTrivia },
      sequence(
        g.ImportTailRaw,
        many(choice(
          g.ImportTailRaw,
          importTailWhitespace
        ))
      )
    ),
    (children, _fields, _span, _rawChildren, triviaLog) => any(semanticTextWithTriviaGaps(children, triviaLog))
  );
  const ImportTail = node(
    'ImportTail',
    noTrivia(sequence(
      many(importTailWhitespace),
      g.ImportTailBody
    )),
    children => any(sourceText(children[children.length - 1]!))
  );

  /**
   * What `@import` names: a `<string>` or a `<url>` (css-cascade-5 §2). A
   * slot for another spelling of that one static target: the reducer takes
   * the first `Quoted` or `Url` node, so an override must still produce exactly
   * one of those. A target of another kind, or a list of targets, needs the
   * reducer changed with it.
   */
  const ImportTarget = choice(
    g.Quoted,
    g.ImportUrl
  );
  const ImportStatement = node(
    'ImportStatement',
    sequence(
      importAtKeyword,
      g.ImportTarget,
      optional(g.ImportTail),
      literal(';')
    ),
    (children, _fields, span) => {
      const target = children.find(isImportTarget);
      if (target === undefined) {
        throw new Error('ImportStatement requires a static quoted or url target');
      }
      const tail = children.find((child): child is ValueNode => isNodeType(
        child,
        'Any'
      )) ?? null;
      return withSourceSpan(atRuleStatement(
        tokenText(children[0]),
        importPrelude(
          target,
          tail
        )
      ), span);
    }
  );
  const AtRuleStatement = node(
    'AtRuleStatement',
    sequence(
      g.StatementAtRuleName,
      g.StatementPrelude,
      literal(';')
    ),
    (children, _fields, span) => {
      const name = tokenText(children[0]);
      return withSourceSpan(atRuleStatement(
        name,
        optionalValue(children[1])
      ), span);
    }
  );
  const RoutedAtRuleStatement = node(
    'AtRuleStatement',
    sequence(
      routed(),
      g.StatementPrelude,
      literal(';')
    ),
    (children, _fields, span) => {
      const name = tokenText(children[0]);
      return withSourceSpan(atRuleStatement(
        name,
        optionalValue(children[1])
      ), span);
    }
  );
  const AtRulePreludeWhitespace = node(
    'AtRulePreludeWhitespace',
    noTrivia(regex(/[ \t\n\r\f]+/)),
    children => authoredText(children)
  );
  const AtRulePreludeComma = node(
    'AtRulePreludeComma',
    noTrivia(literal(',')),
    children => authoredText(children)
  );
  const AtRulePreludeGroup = node(
    'AtRulePreludeGroup',
    noTrivia(choice(
      token(balancedParens),
      token(balancedBrackets)
    )),
    children => authoredText(children)
  );
  const AtRulePreludeQuoted = node(
    'AtRulePreludeQuoted',
    noTrivia(choice(
      customSingleQuoted,
      customDoubleQuoted
    )),
    children => authoredText(children)
  );
  const atPreludeTextSegment = regex(/(?:\\[\s\S]|\/(?!\*)|[^\\/ \t\n\r\f,;{}()[\]"'])+/);
  const AtRulePreludeText = node(
    'AtRulePreludeText',
    noTrivia(atPreludeTextSegment),
    children => authoredText(children)
  );
  const AtRulePreludeSegments = node(
    'AtRulePreludeSegments',
    parser(
      { trivia: commentTrivia },
      many(choice(
        g.AtRulePreludeWhitespace,
        g.AtRulePreludeComma,
        g.AtRulePreludeGroup,
        g.AtRulePreludeQuoted,
        g.AtRulePreludeText
      ))
    ),
    (children, _fields, _span, _rawChildren, triviaLog) => semanticTextWithTriviaGaps(children, triviaLog)
  );

  /*
   * `@charset` is the one at-rule whose prelude css-syntax-3 §3.2 fixes to a
   * single `<string>`: `@charset "utf-8";` and nothing else. The generic
   * `StatementPrelude` is arbitrary bytes, so reading the prelude through it is
   * what let `@charset url(utf-8);`, `@charset utf-8;` and `@charset;` parse.
   *
   * The narrowest thing that differs is this slot, so the slot is a rule of its
   * own and `CharsetStatement` below is otherwise unchanged — a superset
   * inherits the statement and, if its string differs, overrides only this.
   *
   * The `BlockCommentToken` runs are not redundant. A comment is TRIVIA in css
   * and less and a NODE in scss, so a bare quoted string is a rule that only
   * works in two of the three; spelling the comment positions makes ONE rule
   * correct in all of them, and it costs css nothing because trivia has already
   * consumed them by the time `many` runs. The reduced prelude is the `charset`
   * field alone, so a comment never reaches it.
   */
  const CharsetPrelude = node(
    'CharsetPrelude',
    sequence(
      many(g.BlockCommentToken),
      field(
        'charset',
        g.AtRulePreludeQuoted
      ),
      many(g.BlockCommentToken)
    ),
    (_children, fields) => charsetPreludeFrom(fields)
  );

  /*
   * `@charset` is the first thing a stylesheet may contain (css-syntax-3 §3.2),
   * and css-cascade-5 §3 then admits `@import` before any other rule. Without a
   * prologue arm of its own `@charset` is only reachable as an ordinary body
   * at-rule, and matching one there ends the prologue `many` — which is what
   * made the canonical `@charset` + `@import` pair unparseable while `@charset`
   * followed by a rule, a comment, `@media` or `@layer` all parsed. The
   * statement stays a plain `AtRuleStatement` fact so nothing downstream has a
   * new node shape to learn.
   *
   * `routed(charsetAtKeyword)` makes this ONE rule serve both positions it is
   * needed in: the `Stylesheet` prologue arm, where there is no dispatch above
   * it and the fallback recognizes `@charset` in place, and the `@charset` arm
   * of the two at-rule dispatches, where it reuses the routed token. The second
   * position is not optional — without it `@charset` fell through to
   * `unknownAtRuleOtherwise` and got the permissive `RoutedAtRuleStatement`
   * prelude straight back, so narrowing the prologue arm alone only makes that
   * arm DECLINE and lets the body arm re-accept the same bytes.
   *
   * The refusal is spelled with `expect` + the ordinary prelude rather than as a
   * plain failure because a plain failure cannot carry a diagnostic here: the
   * sibling opaque-block arm scans further before IT fails, and a `choice`
   * reports the arm that got furthest, so this rule's expectation is discarded
   * every time. `expect` records the expectation and recovers zero-width, the
   * refused bytes are then consumed by `StatementPrelude`, and the statement
   * MATCHES with a recorded error — which every caller already treats as a
   * rejection (`parse()` throws on `errors[0]`; the cross-dialect verdict
   * requires `errors.length === 0`). Nothing becomes permissive, and a tolerant
   * consumer gets the tree AND the squiggle on the prelude instead of one error
   * at offset 0.
   *
   * `peek(';')` is what keeps the string slot exact: the `<string>` must BE the
   * whole prelude, so `@charset "utf-8" junk;` takes the refusal path instead of
   * matching the string and letting `StatementPrelude` swallow the rest. It
   * leads the recovery term for the same reason — an accepted prelude ends AT
   * the `;` and has nothing to recover, so a well-formed `@charset` must not
   * carry an empty `StatementPrelude` node through the CST.
   *
   * `@charset {…}` is left alone by all of it: neither path reaches the `;`, the
   * statement declines, and the opaque block arm of the dispatch case takes it
   * exactly as `otherwise` did. A failed branch's recovery errors are rolled
   * back with it, so declining that way records nothing.
   */
  const CharsetStatement = node(
    'CharsetStatement',
    sequence(
      routed(charsetAtKeyword),
      expect(
        sequence(
          g.CharsetPrelude,
          peek(literal(';'))
        ),
        CHARSET_PRELUDE_EXPECTED
      ),
      choice(
        peek(literal(';')),
        g.StatementPrelude
      ),
      literal(';')
    ),
    children => atRuleStatement(
      tokenText(children[0]),
      children.find(isValue) ?? null
    )
  );
  const LayerStatement = node(
    'LayerStatement',
    sequence(
      g.LayerAtKeyword,
      g.StatementPrelude,
      literal(';')
    ),
    children => atRuleStatement(
      tokenText(children[0]),
      optionalValue(children[1])
    )
  );

  const AtRulePrelude = node(
    'AtRulePrelude',
    g.AtRulePreludeSegments,
    (children) => {
      const text = children.length === 0 ? '' : tokenText(children[0]).trim();
      return text === '' ? null : any(text);
    }
  );
  const StatementPrelude = node(
    'StatementPrelude',
    g.AtRulePreludeSegments,
    (children) => {
      const text = children.length === 0 ? '' : tokenText(children[0]).trim();
      return text === '' ? null : any(text);
    }
  );

  /*
   * An unknown at-rule's block is a simple block of component values
   * (css-syntax-3 §5.4.2 "consume an at-rule" → §5.4.8 "consume a simple
   * block"). That is the block's SYNTACTIC structure and the spec states it;
   * what the spec leaves to the defining at-rule is the SEMANTIC reading —
   * *"This specification places no limits on what an at-rule's block may
   * contain. Individual at-rules must define whether they accept a block, and
   * if so, how to parse it."* No spec defines one for an unknown at-rule, so
   * the prelude and body are scanned to their delimiters and kept as raw bytes
   * (`unknownAtRulePrelude`/`unknownAtRuleBody`), reusing the canonical comment,
   * escape and quoted-string terminals — a string is still the canonical
   * `String`, a comment still `Comment`; the unknown at-rule adds tolerance in
   * the scanner (an unpaired quote is walked past as an ordinary byte), not a
   * forked copy of those productions.
   *
   * The prelude and body scans are both optional/zero-width — an empty header or
   * body contributes no child slot — so the reducer anchors on the structural
   * `{` literal: the prelude is the one child before it, the body the one child
   * between it and the closing `}`.
   */
  const UnknownAtRuleBlock = node(
    'UnknownAtRuleBlock',
    sequence(
      routed(),
      noTrivia(sequence(
        unknownAtRulePrelude,
        literal('{'),
        unknownAtRuleBody,
        literal('}')
      ))
    ),
    (children) => {
      const openIdx = tokenText(children[1]) === '{' ? 1 : 2;
      const preludeText = openIdx === 2 ? tokenText(children[1]).trim() : '';
      const prelude = preludeText === '' ? null : preludeText;
      const rawBody = children.length - openIdx === 3 ? tokenText(children[openIdx + 1]) : '';
      return unknownAtRuleBlock(
        tokenText(children[0]!),
        prelude,
        rawBody
      );
    }
  );

  /*
   * A media/container feature value may be a `<ratio>` — media-queries-4 §2.1,
   * `<number> [ / <number> ]?` — as in `(aspect-ratio: 16/9)`. The component
   * value language has no top-level slash (only the permissive declaration
   * fallback carries one), so the query value takes the ratio's slash tail
   * explicitly and reduces it to the same typed Operation the prelude already
   * uses for `:` and the range comparisons. Left-factored on the atom: the
   * no-slash majority parses one value and takes an absent optional tail
   * instead of speculating a doomed ratio arm first.
   *
   * `<mf-value>` is ONE component value (media-queries-4 §4: `<number>`,
   * `<dimension>`, `<ident>` or `<ratio>`), so this takes TypedValue, not
   * the space/comma-list ValueList. A list-valued operand (`(foo: bar baz)`)
   * is `<general-enclosed>` per §3.1, and the whole-list production could not
   * represent one anyway: its multi-part slot is an array, which the enclosing
   * feature reducers cannot place in an Operation. Matching that shape here and
   * failing in the reduction is what let a raw `Error` escape `parse()`; the
   * shape now fails to MATCH, so the caller gets a positioned CssParseError,
   * and `@supports` falls through to its general-enclosed arm as intended.
   */
  const queryRatioTail = optional(sequence(
    literal('/'),
    g.TypedValue
  ));
  const QueryValue = node(
    'QueryValue',
    sequence(
      g.TypedValue,
      queryRatioTail
    ),
    children => queryValueRatio(children)
  );

  /*
   * After a feature name: nothing (a boolean feature), `: value`, or a
   * comparison with one or two values. Each part after its token is optional,
   * so the tail never gives a token back, and a colon or comparison with no
   * value leaves a shape the contents reducer builds as `<general-enclosed>`
   * (media-queries-4 §3.1), in every query that holds a feature.
   */
  const queryFeatureNameTail = optional(choice(
    sequence(
      literal(':'),
      optional(g.QueryValue)
    ),
    sequence(
      g.QueryComparisonOperator,
      optional(g.QueryValue),
      optional(sequence(
        g.QueryComparisonOperator,
        optional(g.QueryValue)
      ))
    )
  ));

  /*
   * The feature name the opener dispatch already read, kept a `Property` node
   * as it always was. It is a routed twin of `Property` rather than
   * `routed(g.Identifier)`, whose any-character first set would take first-set
   * gating from every rule that starts with `Property`.
   */
  const RoutedProperty = node(
    'Property',
    routed(),
    children => tokenText(children[0])
  );

  /*
   * A feature's name and what follows it. The name is the `QueryFeatureName`
   * slot, css's routed `Property`: a superset binds its own to read its
   * interpolation in the name (`(min-${d}: 1px)`, ledger P13 (a)), and the
   * contents reducer reads an `Interpolation` there as the name.
   */
  const QueryFeatureName = RoutedProperty;
  const queryFeatureName = sequence(
    g.QueryFeatureName,
    queryFeatureNameTail
  );

  /*
   * The component values of a `<general-enclosed>` or an if-test's contents
   * after its query part: comma-separated value runs, and the tokens a value
   * run cannot start with (`,`, `/`, `!`, `;`, a `{}` block), each read once.
   * A delim is css's value atom, so a css value run reads it; a superset's
   * value run may not start with one (`supports(: x)`, `media(a : : b)`), so
   * it is read here, after the run, through `GeneralDelim`: css's delim, which
   * a superset whose prelude gives a delim meaning (`.jess` `$`) narrows (P45).
   */
  const generalPunctuation = choice(
    literal(','),
    literal('/'),
    literal('!'),
    literal(';'),
    g.CurlyValue,
    g.GeneralDelim
  );
  const generalRest = many(choice(
    g.ValueSequence,
    generalPunctuation
  ));

  /*
   * The rest of a media or style group, or of an if-test, after its query part,
   * through its `)`: each of those reads this one rule.
   */
  const queryGroupRest = sequence(
    generalRest,
    literal(')')
  );

  /*
   * The component values after a value-first bound in a media feature or an
   * if-test (`queryBoundTail`): comma-separated value runs, a leading comma
   * included. The tokens a value run cannot start with stay out; the group's
   * general rest reads them.
   */
  const boundValues = oneOrMore(choice(
    literal(','),
    g.ValueSequence
  ));

  /*
   * A feature's head is a unicode range, or a CSS identifier or function
   * opener — not a dashed ident: `(--x: 1)` is no media feature, so it reaches
   * the value arm, and in `@supports` the strict range tail fails it softly to
   * the `Enclosed` fallback.
   */
  const queryFeatureHead = token(noTrivia(sequence(
    genericIdentifier,
    optional(literal('('))
  )));
  const queryFeatureOpenerHead = choice(
    g.UnicodeRangeToken,
    queryFeatureHead
  );

  /*
   * After a value first in a `@container` or `@supports` feature: a
   * comparison, the name, and an optional second comparison and value. The
   * name is a `Property`, which reads an identifier (the name part of `foo(`
   * too), so a feature that is not a range leaves its `)` unmatched and the
   * feature fails without committing: `@supports` and a nested `@container` group fall back to `Enclosed`; a
   * top-level `@container` feature has no fallback and fails the prelude
   * (jess#306 item 5).
   */
  const queryFeatureRangeTail = sequence(
    g.QueryComparisonOperator,
    g.Property,
    optional(sequence(
      g.QueryComparisonOperator,
      g.QueryValue
    ))
  );

  /*
   * The range name after a value-first bound's comparison, and an optional
   * second comparison. The name is the `QueryFeatureName` slot, owning the
   * identifier the dispatch below read.
   */
  const queryRangeName = sequence(
    g.QueryFeatureName,
    optional(sequence(
      g.QueryComparisonOperator,
      optional(g.QueryValue)
    ))
  );

  /*
   * The head after a value-first bound's comparison, read once with the
   * feature head and routed as `queryFeatureOpener` routes it: an identifier
   * is the range name, and a function or unicode range is another bound with
   * its own tail, so `1px < foo(x)` keeps `foo(x)` one function. Any other
   * value fails the head at its start and is read as the bound's values. Its
   * arms past the known cases are `queryFeatureOpener`'s plain string tests,
   * both spellings of `u+` included.
   */
  const queryComparedHead = dispatch(
    queryFeatureOpenerHead,
    cssCase(
      'url(',
      g.queryUrlBound
    ),
    cssCase(
      CSS_MATH_FUNCTION_OPENERS,
      g.queryMathBound
    ),
    cssCase(
      'var(',
      g.queryVarBound
    ),
    when(
      startsWith('u+'),
      g.queryUnicodeBound
    ),
    when(
      startsWith('U+'),
      g.queryUnicodeBound
    ),
    when(
      endsWith('\\('),
      queryRangeName
    ),
    when(
      endsWith('('),
      g.queryFunctionBound
    ),
    otherwise(queryRangeName)
  );

  /*
   * What a value-first bound's comparison is followed by: css's compared-head
   * dispatch. A named slot, as `MediaFeatureOpener` is: a superset whose range
   * name can open with its interpolation (`400px <= ${d}`), which the
   * dispatch's identifier head does not read, binds the dispatch then
   * `queryRangeName`, so the name is read once, as a name.
   */
  const QueryComparedHead = queryComparedHead;

  /*
   * What follows a value-first bound in a media feature or an if-test: a range
   * (`< width`, `< width < 2px`), or other component values, which make the
   * feature `<general-enclosed>` (media-queries-4 §3.1). The comparison is
   * read once before either the range's other side or the rest; the contents
   * reducer builds the range or the enclosed sequence from what was read. After
   * the comparison a function is routed and owned, so `1px < foo(x)` keeps
   * `foo(x)` one function, and a function whose arguments fail commits that
   * failure: a media group never falls back. `@container` and `@supports`
   * features read `queryFeatureBoundTail` instead.
   */
  const queryBoundTail = optional(choice(
    sequence(
      g.QueryComparisonOperator,
      optional(choice(
        g.QueryComparedHead,
        boundValues
      ))
    ),
    boundValues
  ));

  /*
   * A unicode-range first bound, owning the token the dispatch below read. It
   * keeps the `QueryValue > TypedValue > UnicodeRange` nodes a bound always had.
   */
  const RoutedUnicodeRangeQueryValue = node(
    'QueryValue',
    sequence(
      node(
        'TypedValue',
        RoutedUnicodeRange,
        { project: 0 }
      ),
      queryRatioTail
    ),
    children => queryValueRatio(children)
  );

  /*
   * A function first bound, owning the opener the dispatch below read, routed
   * to the same function nodes the typed value dispatch uses. Each keeps the
   * `QueryValue > TypedValue` nodes a bound always had.
   */
  const RoutedUrlQueryValue = node(
    'QueryValue',
    sequence(
      node('TypedValue', UrlFunction, { project: 0 }),
      queryRatioTail
    ),
    children => queryValueRatio(children)
  );
  const RoutedMathQueryValue = node(
    'QueryValue',
    sequence(
      node('TypedValue', g.MathFunction, { project: 0 }),
      queryRatioTail
    ),
    children => queryValueRatio(children)
  );
  const RoutedVarQueryValue = node(
    'QueryValue',
    sequence(
      node('TypedValue', VarCall, { project: 0 }),
      queryRatioTail
    ),
    children => queryValueRatio(children)
  );
  const RoutedFunctionQueryValue = node(
    'QueryValue',
    sequence(
      node('TypedValue', GenericFunction, { project: 0 }),
      queryRatioTail
    ),
    children => queryValueRatio(children)
  );

  /*
   * Each value-first bound with the media tail that follows it. Named so the
   * media feature dispatch, the compared head and the `style()` function
   * feature share them.
   */
  const queryUrlBound = sequence(
    RoutedUrlQueryValue,
    g.queryBoundTail
  );
  const queryMathBound = sequence(
    RoutedMathQueryValue,
    g.queryBoundTail
  );
  const queryVarBound = sequence(
    RoutedVarQueryValue,
    g.queryBoundTail
  );
  const queryUnicodeBound = sequence(
    RoutedUnicodeRangeQueryValue,
    g.queryBoundTail
  );
  const queryFunctionBound = sequence(
    RoutedFunctionQueryValue,
    g.queryBoundTail
  );

  /*
   * What follows a value-first bound in a `@container` or `@supports`
   * feature, as on dev: a range (`< width`, `< width < 2px`) or one value
   * list. The range name is a `Property` and the values a `ValueList`, which
   * starts with a value, so a feature that is neither (a comma, a function
   * split at its `(`) leaves its `)` unmatched and fails without committing:
   * `@supports` and a nested `@container` group fall back to `Enclosed`; a
   * top-level `@container` feature has no fallback and fails the prelude
   * (jess#306 item 5). A function inside the value list commits its own failure, as
   * it does on dev. The media tail, `queryBoundTail`, differs: it routes a
   * function after the comparison and reads a leading comma (see
   * `MediaFeatureContents`).
   */
  const queryFeatureBoundTail = optional(choice(
    sequence(
      g.QueryComparisonOperator,
      optional(choice(
        sequence(
          g.Property,
          optional(sequence(
            g.QueryComparisonOperator,
            optional(g.QueryValue)
          ))
        ),
        g.ValueList
      ))
    ),
    g.ValueList
  ));

  /* A unicode-range bound with that tail, the one bound both spellings of `u+` route to. */
  const queryFeatureUnicodeBound = sequence(
    RoutedUnicodeRangeQueryValue,
    queryFeatureBoundTail
  );

  /*
   * The first token of a `@container` or `@supports` feature's contents is
   * read once and routed: a unicode range or a function is a value-first
   * bound, owned by its arm through `routed()`; any other identifier is the
   * feature name (an escaped `\(` ends a name, not a function). A function arm
   * fails after its head only when the function's own arguments do, as a
   * function-valued bound always has.
   *
   * The arms past the known cases are plain string tests on the head — both
   * spellings of `u+`, then the escaped `\(`, then `(` — so a feature name, the
   * common head, is routed with no case fold and no regex. The same tests open
   * `queryComparedHead` and `mediaFeatureOpener`.
   */
  const queryFeatureOpener = dispatch(
    queryFeatureOpenerHead,
    cssCase(
      'url(',
      sequence(
        RoutedUrlQueryValue,
        queryFeatureBoundTail
      )
    ),
    cssCase(
      CSS_MATH_FUNCTION_OPENERS,
      sequence(
        RoutedMathQueryValue,
        queryFeatureBoundTail
      )
    ),
    cssCase(
      'var(',
      sequence(
        RoutedVarQueryValue,
        queryFeatureBoundTail
      )
    ),
    when(
      startsWith('u+'),
      queryFeatureUnicodeBound
    ),
    when(
      startsWith('U+'),
      queryFeatureUnicodeBound
    ),
    when(
      endsWith('\\('),
      queryFeatureName
    ),
    when(
      endsWith('('),
      sequence(
        RoutedFunctionQueryValue,
        queryFeatureBoundTail
      )
    ),
    otherwise(queryFeatureName)
  );

  /*
   * A query feature's CONTENTS, the part inside its parentheses
   * (media-queries-4 §3; the same feature a `@container` or `@supports`
   * condition holds). `QueryFeature` is `(` + contents + `)`. Left-factored
   * on the first token: an identifier, function or unicode range is routed by
   * `queryFeatureOpener`; any other value first (`100px < width`) is a range
   * with the name second. `@container` and `@supports` read it. A feature
   * that is not one of these fails without committing: `@supports` and a
   * nested `@container` group read it as `<general-enclosed>` text through
   * their `Enclosed` fallback; a top-level `@container` feature has none and
   * fails the prelude (jess#306 item 5).
   *
   * `<mf-value>` is one component value or a `<ratio>` (`QueryValue`).
   */
  const QueryFeatureContents = node(
    'QueryFeatureContents',
    choice(
      queryFeatureOpener,
      sequence(
        g.QueryValue,
        queryFeatureRangeTail
      )
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => queryFeatureContents(children, span, state)
  );

  const QueryFeature = node(
    'QueryFeature',
    sequence(
      literal('('),
      g.QueryFeatureContents,
      literal(')')
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => queryFeatureBlock(children, span, state)
  );

  /*
   * A media feature's contents, read by the media group and the `media()` test.
   * DELIBERATE EXCEPTION to one feature-contents rule: media reads
   * `<general-enclosed>` as structure, so its opener routes `not` to
   * `not <media-in-parens>` (otherwise the feature named `not`; a glued
   * `not(` is a function token, css-syntax-3 §4.3.4) and its bounds take
   * `queryBoundTail`. Both commit a failure, which is right for media, whose
   * group never falls back. An `@container` or `@supports` feature must fail
   * without committing, so `@supports` and a nested `@container` group reach
   * their `Enclosed` fallback, until those at-rules read `<general-enclosed>`
   * as structure too (jess#306 item 5); it keeps `queryFeatureOpener`, the
   * strict range tail and `queryFeatureBoundTail`. Its arms past the known
   * cases are `queryFeatureOpener`'s plain string tests, both spellings of
   * `u+` included.
   */
  const mediaFeatureOpener = dispatch(
    queryFeatureOpenerHead,
    cssCase(
      'not',
      sequence(
        RoutedProperty,
        choice(
          g.MediaInParens,
          queryFeatureNameTail
        )
      )
    ),
    cssCase(
      'url(',
      g.queryUrlBound
    ),
    cssCase(
      CSS_MATH_FUNCTION_OPENERS,
      g.queryMathBound
    ),
    cssCase(
      'var(',
      g.queryVarBound
    ),
    when(
      startsWith('u+'),
      g.queryUnicodeBound
    ),
    when(
      startsWith('U+'),
      g.queryUnicodeBound
    ),
    when(
      endsWith('\\('),
      queryFeatureName
    ),
    when(
      endsWith('('),
      g.queryFunctionBound
    ),
    otherwise(queryFeatureName)
  );

  /*
   * What a media feature's contents open with: css's opener dispatch. A
   * named slot: a superset whose feature name can open with its interpolation
   * (`(${f}: 1px)`), which the dispatch's identifier head does not read, binds
   * the dispatch then `queryFeatureName`, so the name is read once, as a name.
   */
  const MediaFeatureOpener = mediaFeatureOpener;
  const MediaFeatureContents = node(
    'QueryFeatureContents',
    choice(
      g.MediaFeatureOpener,
      sequence(
        g.QueryValue,
        g.queryBoundTail
      )
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => queryFeatureContents(children, span, state)
  );

  /*
   * A media group's `<general-enclosed>` component values: the general rest,
   * with its value runs read through `MediaGeneralValue`. In css that slot is
   * the value run every general rest reads; it is named so a superset whose
   * prelude is an identifier position — `.jess`, where a prelude takes `${…}`
   * only (ledger P13/P16) — reads it with its own header terms instead of its
   * value reader.
   */
  const mediaGeneralRest = many(choice(
    g.MediaGeneralValue,
    generalPunctuation
  ));

  /* What a media group or `media()` reads first: a condition or a media feature's contents. */
  const mediaQueryPart = optional(choice(
    g.MediaCondition,
    g.MediaFeatureContents
  ));

  /*
   * What `media()` holds after its opener: the query part, then the rest. The
   * media group reads the same query part, but its rest reads
   * `MediaGeneralValue` (a prelude position in `.jess`), where `media()` is a
   * value position, so the two rests stay apart.
   */
  const mediaGroupContents = sequence(
    mediaQueryPart,
    g.queryGroupRest
  );

  /*
   * A media query's `<media-in-parens>` (media-queries-4 §3): `( <media-condition> )`
   * or a `<media-feature>`. It opens its `(` once and decides on the next
   * token: an inner `(` starts a `MediaCondition`, anything else is a media
   * feature's contents, so a plain feature is the `QueryFeature >
   * QueryFeatureContents` it always was. Whatever follows the query inside
   * the parentheses is `<general-enclosed>` component values (`(a b)`,
   * `((a) and (b c))`), so the group never fails after its `(`.
   *
   * These are MEDIA rules, reached only from a media query's terms and the
   * `media()` if-test. `@container` and `@supports` read the shared
   * `QueryFeature` from their own conditions, whose `( <condition> )` is
   * owned by `ContainerQueryInParens` / `SupportsInParens`, so a nested group
   * there has one owner, as it always had.
   *
   * The `(` is read once by a dispatch and owned by the group through
   * `routed()`, so a group that fails after its `(` fails the parse: no
   * enclosing value run reads the same `(` again.
   */
  const RoutedMediaInParens = node(
    'QueryFeature',
    sequence(
      routed(),
      mediaQueryPart,
      mediaGeneralRest,
      literal(')')
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => queryFeatureBlock(children, span, state)
  );
  const MediaInParens = dispatch(
    literal('('),
    otherwise(RoutedMediaInParens)
  );

  /*
   * What joins two condition operands: the `and` / `or` connective, an
   * `<ident-token>`, or — peeked, so the operand reads it — a glued `and(` /
   * `or(`, which is no connective but one more `<general-enclosed>` operand
   * (css-syntax-3 §4.3.4). One slot for every condition chain that takes the
   * glued operand through its own operand rule.
   */
  const QueryConnective = choice(
    g.QueryAndOr,
    peek(g.QueryGluedConnective)
  );

  /*
   * A glued `and(` / `or(` after a condition operand is a `<function-token>`
   * (css-syntax-3 §4.3.4), so it is no connective but one more
   * `<media-in-parens>`: a `<general-enclosed>` function (media-queries-4 §3).
   * The glued keyword is the function's opener, read once and owned by the
   * media function it routes to, as a media type function's opener is.
   */
  const GluedConnectiveFunction = dispatch(
    token(g.QueryGluedConnective),
    otherwise(g.RoutedQueryFunction)
  );

  /*
   * `<media-in-parens> [ and | or <media-in-parens> ]*`, opening on a `(`. The
   * operand after `and`/`or` is optional, so the word is never given back: a
   * missing or non-parenthesized operand ends the condition, and what follows
   * is the enclosing group's `<general-enclosed>` rest. The connective is an
   * `<ident-token>` (`QueryAndOr`); a glued `and(` / `or(` is a
   * `<general-enclosed>` operand (`GluedConnectiveFunction`), never `and`
   * followed by a group (media-queries-4 §2.1, §3), so `((a) and(b))` is a
   * condition whose glued call is written as authored, with its warning.
   */
  const MediaCondition = node(
    'MediaCondition',
    sequence(
      g.MediaInParens,
      many(choice(
        sequence(
          g.QueryAndOr,
          optional(g.MediaInParens)
        ),
        g.GluedConnectiveFunction
      ))
    ),
    children => queryConditionChain(children)
  );

  const mediaTypeKeywordReserved = keywords(
    ['only', 'layer'],
    { caseInsensitive: true, boundary: '-_a-zA-Z0-9\\u0080-\\uFFFF' }
  );
  const containerNameReserved = keywords(
    ['none'],
    { caseInsensitive: true, boundary: '-_a-zA-Z0-9\\u0080-\\uFFFF' }
  );
  const QueryNonOnlyKeyword = node(
    'QueryNonOnlyKeyword',
    sequence(
      not(mediaTypeKeywordReserved),
      g.Keyword
    ),
    (children) => {
      const value = children.find(isKeyword);
      if (value === undefined) {
        throw new Error('CSS AST query keyword requires a keyword fact');
      }
      return value;
    }
  );
  const queryFunctionOpen = token(noTrivia(sequence(
    g.IdentToken,
    literal('(')
  )));
  const queryIdentOrFunction = token(noTrivia(sequence(
    not(sequence(
      mediaTypeKeywordReserved,
      not(literal('('))
    )),
    genericIdentifier,
    optional(literal('('))
  )));

  /*
   * A generic query function keeps its component payload as written. Every function
   * in a query prelude is read by a dispatch on its opener, which `routed()`
   * hands to this node. Its payload is the dialect's own `EnclosedContent`, so
   * the dialect's interpolation (`foo(bar @{x})`) works in it.
   */
  const RoutedQueryFunction = node(
    'QueryFunction',
    noTrivia(sequence(
      routed(),
      g.EnclosedContent,
      expect(
        literal(')'),
        ')'
      )
    )),
    (children, _fields, span, _rawChildren, _triviaLog, state) => queryFunctionCall(children, span, state)
  );

  /*
   * A `<declaration-value>` to the query's own `)`: text over balanced groups,
   * strings, escapes and comments, never computed, as a `--x:` declaration's
   * value is (ledger P2). A comment is value text (ledger F12). A dialect whose
   * custom-property value holds interpolation binds its own.
   */
  /** The value of a style query's `<style-feature>` (css-conditional-5 §3). */
  const StyleFeatureValue = node(
    'CustomValue',
    g.EnclosedContent,
    children => enclosedContentText(children[0])
  );

  /** A `style()` query that is not one feature, as written; a slot for a dialect whose `:` starts text here. */
  const StyleQueryContent = g.EnclosedContent;

  /*
   * A style query's name is read once and the token after it decides: `:` makes
   * the contents one `<style-feature>` (`StyleFeature`), and anything else (a
   * condition, a range, a name alone) is `<general-enclosed>` content, written
   * as authored. No comment is skipped here, so none is dropped: one before the
   * name or the `:` is general content.
   */
  /** The name, which is no function's: `url(` is content. */
  const styleFeatureName = regex(/(?:--|-?(?:[_a-zA-Z\u0080-\uffff]|\\[^\n\r\f]))(?:[-_a-zA-Z0-9\u0080-\uffff]|\\[^\n\r\f])*(?![-_a-zA-Z0-9\u0080-\uffff\\(])/);

  /** `style(` and its contents in a prelude, the opener owned through `routed()` (css-conditional-5 §3). */
  const RoutedStyleQuery = node(
    'QueryFunction',
    noTrivia(sequence(
      routed(),
      optional(whitespaceRun),
      optional(parser(
        { trivia: customValueGapTrivia },
        dispatch(
          styleFeatureName,
          otherwise(g.StyleFeature)
        )
      )),
      g.StyleQueryContent,
      literal(')')
    )),
    (children, _fields, span, _rawChildren, _triviaLog, state) => queryFunctionCall(children, span, state)
  );
  const RoutedQueryNonOnlyKeyword = node(
    'QueryNonOnlyKeyword',
    routed(),
    children => keyword(tokenText(children[0]))
  );
  const queryIdentOrFunctionTerm = dispatch(
    queryIdentOrFunction,
    cssCase('style(', RoutedStyleQuery),
    when(
      endsWith('('),
      g.RoutedQueryFunction
    ),
    otherwise(RoutedQueryNonOnlyKeyword)
  );

  /** A function a container query's operand opens on: a `style()` query, or a function-form `<general-enclosed>`. */
  const ContainerQueryFunction = dispatch(
    queryFunctionOpen,
    cssCase('style(', RoutedStyleQuery),
    otherwise(g.RoutedQueryFunction)
  );
  const QueryTerm = node(
    'QueryTerm',
    choice(
      g.QueryFeature,
      g.QueryIdentOrFunctionTerm
    ),
    { project: 0 }
  );

  /*
   * A media query's term outside parentheses: a media type, keyword or function.
   * A named slot: Less adds its `@{…}` and `@name` terms here (ledger P7), and
   * keeps this one as its last arm.
   */
  const MediaTypeTerm = g.QueryIdentOrFunctionTerm;

  /*
   * A media query's term: a `<media-in-parens>`, or a media type / keyword /
   * function. `and` / `or` are never a term: they join two of them
   * (`QueryClause`).
   */
  const MediaTerm = node(
    'QueryTerm',
    choice(
      g.MediaInParens,
      sequence(
        not(g.QueryAndOr),
        g.MediaTypeTerm
      )
    ),
    { project: 0 }
  );

  /*
   * `only <media-type> [ and <media-condition-without-or> ]`: after the type,
   * every term is introduced by a connective. A glued `and(` is no connective
   * but a `<general-enclosed>` term, so `only screen and(color)` reads it as
   * one, as `screen and(color)` does, and keeps it as written.
   */
  const QueryOnlyClause = node(
    'QueryOnlyClause',
    sequence(
      g.QueryOnly,
      QueryNonOnlyKeyword,
      many(sequence(
        g.QueryConnective,
        g.MediaTerm
      ))
    ),
    children => spaced(children.map(child => isValue(child) ? child : keyword(tokenText(child))))
  );

  /*
   * A clause is one `<media-query>`: whitespace-joined terms only. The comma
   * belongs to the enclosing `<media-query-list>` (mediaqueries-4 §2.1), so it
   * must not be an optional separator here — swallowing it collapsed
   * `screen, print` into a Sequence instead of the List the other three
   * dialects produce.
   *
   * `and` / `or` join two terms (`<media-and> = and <media-in-parens>`,
   * `[ and <media-condition-without-or> ]`), so each is read with the term it
   * introduces: a connective with nothing after it (`(a) and {`) ends the
   * clause before it and the prelude fails there, as it does in Less. It stays
   * a `Keyword` part of the clause's Sequence, as in `MediaCondition`.
   */
  const QueryClause = node(
    'QueryClause',
    choice(
      QueryOnlyClause,
      sequence(
        g.MediaTerm,
        many(sequence(
          optional(g.QueryAndOr),
          g.MediaTerm
        ))
      )
    ),
    children => queryConditionChain(children)
  );

  /**
   * A media query list. Its layout keeps the comments written either side of a
   * `,` (`@media screen /* a *\/, /* b *\/ print`). The list's own repetition
   * skips the comment before a `,`, so only this node's trivia log can hold it;
   * the reducer places it by the separator's span and leaves the raw children
   * unread, so that capture tier is not paid.
   */
  const QueryPrelude = node(
    'QueryPrelude',
    oneOrMoreSep(
      g.QueryClause,
      field('separator', regex(/,[ \t\n\r\f]*/))
    ),
    (children, fields, _span, _rawChildren, triviaLog, state) =>
      commaListWithComments(children, fields, triviaLog, state, isValue)
  );

  /* A `<container-name>` is a `<custom-ident>` (css-conditional-5 §3.1), which may start `--`. */
  const containerName = sequence(
    not(g.QueryFunctionOpen),
    not(containerNameReserved),
    node(
      'Keyword',
      g.IdentToken,
      children => keyword(tokenText(children[0]))
    )
  );

  const enclosedParens = noTrivia(sequence(
    literal('('),
    g.EnclosedContent,
    literal(')')
  ));

  /* Every function is `ContainerQueryFunction`'s. Named so a dialect can add its own query functions. */
  /** The container atom's leaf that is no condition group or size feature: a query function (css-contain-3 §6.1) or a `<general-enclosed>` in parens. */
  const ContainerStyleQuery = choice(
    g.ContainerQueryFunction,
    node(
      'Enclosed',
      enclosedParens,
      (children, _fields, span, _rawChildren, _triviaLog, state) => generalEnclosedGroup(enclosedCall(children), span, state)
    )
  );

  /*
   * A `<query-in-parens>` group: `( <container-query> )` (css-contain-3 §3,
   * media-queries-5 §3.1). It carries the parenthesised boolean form the size
   * and style features nest inside — `((width > 1px) and (height > 1px))` and
   * `(style(--x: 1))`. This is the container analogue of `SupportsInParens` /
   * `SupportsCondition` above, and is built on the SAME three atoms (a nested
   * group, a size feature, a function). The result wraps in the same `block(...)` a
   * size-feature paren produces, matching what SCSS's `QueryInParens` emits.
   * It is a deliberate sibling of `SupportsCondition`, not a factoring of it:
   * the two share the `not`/`and`/`or`-in-parens skeleton but their atom sets
   * differ (a supports atom is a declaration/selector; a container atom is a
   * size feature or style query), so collapsing them would gate one at-rule's
   * accept set on the other's.
   *
   * Tried FIRST in `ContainerQueryClause` below: its `( <condition> )` opens on
   * a paren whose interior is a nested group, a feature or an enclosed function,
   * none of which a bare `(width > 1px)` feature or a `style(...)` header matches,
   * so those fall straight through to `QueryFeature` / `ContainerQueryFunction`.
   * Leading with the group also keeps `QueryFeature`'s value arm from speculatively
   * reading a nested `fn(a: b)` as a component value and recording a stray error.
   */
  const ContainerQueryAtom = node(
    'ContainerQueryAtom',
    choice(
      g.ContainerQueryInParens,
      g.QueryFeature,
      g.ContainerStyleQuery
    ),
    children => firstValue(children)
  );

  /*
   * `not <atom>`, or atoms joined by `and`/`or`. A glued `and(` / `or(` after an
   * atom is no connective but one more atom, a `<general-enclosed>` function
   * (css-syntax-3 §4.3.4): the chain peeks it and the atom reads it once.
   */
  const ContainerQueryCondition = node(
    'ContainerQueryCondition',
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
    children => queryConditionChain(children)
  );
  const ContainerQueryInParens = node(
    'ContainerQueryInParens',
    sequence(
      literal('('),
      g.ContainerQueryCondition,
      literal(')')
    ),
    children => block(firstValue(children))
  );

  /*
   * The top-level `<container-query>` of a `@container` prelude (css-contain-3
   * §3): a first size feature, style query or grouped condition, then an
   * `and`/`or` chain. Each chain operand is a `QueryTerm` OR a
   * `ContainerQueryInParens`, so a grouped or negated operand — `(a) and (not
   * (b))`, `(a) or ((b) and (c))` — routes through the same `( <condition> )`
   * group the first atom uses instead of being rejected as a non-feature. A
   * plain `(feature)` operand still falls to `QueryTerm` because its interior is
   * not another condition, keeping existing single-feature chains byte-identical.
   */
  const ContainerQueryClause = node(
    'ContainerQueryClause',
    sequence(
      choice(
        g.ContainerQueryInParens,
        g.QueryFeature,
        g.ContainerQueryFunction
      ),
      many(choice(
        g.QueryTerm,
        g.ContainerQueryInParens
      ))
    ),
    (children) => {
      const values = valueChildren(children);
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );
  const ContainerQueryPrelude = node(
    'ContainerQueryPrelude',
    oneOrMoreSep(
      g.ContainerQueryClause,
      literal(',')
    ),
    (children) => {
      const values = valueChildren(children);
      return values.length === 1
        ? values[0]!
        : list(
            values,
            ','
          );
    }
  );
  const ContainerPrelude = node(
    'ContainerPrelude',
    choice(
      sequence(
        containerName,
        optional(g.ContainerQueryPrelude)
      ),
      g.ContainerQueryPrelude
    ),
    (children) => {
      const values = flattenSequences(valueChildren(children));
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );

  /*
   * A supports condition is deliberately distinct from the media/container
   * query prelude above. In particular no bare identifier is a condition:
   * `@supports color {}` parses to the identifier it is, never an opaque Any
   * prelude, and the compile reports it (`SupportsInParens`, owner
   * 2026-10-22).
   * General-enclosed carries its own raw-template content model: the payload is
   * one `Interpolation`, so the `FunctionCall` / `Block` it builds is never read
   * as structured call arguments or a parenthesized value expression.
   */
  const EnclosedRaw = node(
    'EnclosedRaw',
    noTrivia(choice(
      blockComment,
      enclosedText
    )),
    children => tokenText(children[0]!)
  );
  const EnclosedQuoted = node(
    'EnclosedQuoted',
    choice(
      noTrivia(sequence(
        literal('"'),
        customDoubleQuotedText,
        literal('"')
      )),
      noTrivia(sequence(
        literal('\''),
        customSingleQuotedText,
        literal('\'')
      ))
    ),
    children => children.map(tokenText).join('')
  );

  /** A bracketed group of `<general-enclosed>` content, a dialect's interpolation in it kept. */
  const EnclosedGroup = node(
    'EnclosedGroup',
    choice(
      noTrivia(sequence(
        literal('('),
        g.EnclosedContent,
        literal(')')
      )),
      noTrivia(sequence(
        literal('['),
        g.EnclosedContent,
        literal(']')
      )),
      noTrivia(sequence(
        literal('{'),
        g.EnclosedContent,
        literal('}')
      ))
    ),
    children => interpolationFromTemplateChildren(children)
  );
  const EnclosedContent = node(
    'EnclosedContent',
    noTrivia(many(choice(
      EnclosedRaw,
      g.EnclosedQuoted,
      g.EnclosedGroup
    ))),
    children => interpolationFromTemplateChildren(children)
  );
  const Enclosed = node(
    'Enclosed',
    choice(
      noTrivia(sequence(
        g.QueryFunctionOpen,
        g.EnclosedContent,
        literal(')')
      )),
      enclosedParens
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => generalEnclosedGroup(enclosedCall(children), span, state)
  );

  /*
   * The `@supports` feature leaf (`<supports-feature>`, css-conditional-3
   * §6.1). css binds the shared `QueryFeature`, as it always read here: a
   * `( name: )` or a comparison with no value is a structured
   * `<general-enclosed>`, and any other `( name: value )` that is not one
   * `<mf-value>` fails softly to `Enclosed`. It is named apart so a dialect
   * can bind its own `@supports` feature without changing `@media`.
   */
  const SupportsFeature = g.QueryFeature;

  const SupportsInParens = node(
    'SupportsInParens',
    choice(
      sequence(
        literal('('),
        g.SupportsGroupCondition,
        literal(')')
      ),
      g.SupportsFeature,
      g.Enclosed
    ),
    (children) => {
      const value = firstValue(children);
      return isValue(children[0]) ? value : block(value);
    }
  );

  /*
   * An identifier where a `<supports-in-parens>` belongs, with the group after
   * it: `selector (a)` is `selector` and a `(a)` group, never the `selector(`
   * function token (css-syntax-3 §4.3.4), and `color` is no condition at all.
   * Both are well-formed, so they parse (ledger P45), and the compile reports
   * `css/invalid-supports-condition` (owner 2026-10-22). Only the top of a
   * condition reads one; inside a group's parentheses what is no condition is
   * `<general-enclosed>` content (`(a and b)`), kept as written.
   */
  const SupportsIdentifier = node(
    'SupportsInParens',
    sequence(
      g.Keyword,
      optional(g.Enclosed)
    ),
    (children) => {
      const values = valueChildren(children);
      return values.length === 1 ? values[0]! : spaced(values);
    }
  );
  const supportsOperand = choice(
    g.SupportsInParens,
    g.SupportsIdentifier
  );

  /*
   * `not <supports-in-parens>`, or operands joined by `and`/`or`
   * (css-conditional-3 §6). A glued `not(` / `and(` / `or(` is a
   * `<function-token>`, so it is a `<general-enclosed>` operand, never the
   * keyword (css-syntax-3 §4.3.4): `@supports not(a: b)` and
   * `@supports (a: b) and(c: d)` match nothing and are kept as written.
   */
  const SupportsCondition = node(
    'SupportsCondition',
    sequence(
      choice(
        sequence(
          g.QueryNot,
          supportsOperand
        ),
        supportsOperand
      ),
      many(sequence(
        g.QueryConnective,
        supportsOperand
      ))
    ),
    children => queryConditionChain(children)
  );

  /*
   * The condition inside a `<supports-in-parens>` group's parentheses: the
   * same chain over `<supports-in-parens>` alone, with no identifier operand
   * (`SupportsIdentifier`), so a group that is no condition fails it and is
   * read as `<general-enclosed>`. DELIBERATE EXCEPTION to one condition rule:
   * a parse-state gate would say it once, and costs css's AST parse about 30%
   * (measured 2026-10-22, test-data-css), because css reads no other state.
   */
  const SupportsGroupCondition = node(
    'SupportsCondition',
    choice(
      sequence(
        g.QueryNot,
        g.SupportsInParens
      ),
      sequence(
        g.SupportsInParens,
        many(sequence(
          g.QueryConnective,
          g.SupportsInParens
        ))
      )
    ),
    children => queryConditionChain(children)
  );

  /*
   * An `<if-test>` (css-values-5 §8.3): `media( <media-feature> |
   * <media-condition> )`, `supports( [ <ident> : <declaration-value> ] |
   * <supports-condition> )`, `style( <style-query> )`. Their contents are CSS
   * QUERY syntax, not values — `>` in `media(width > 600px)` is a range
   * comparison, never math — so they are read with the query grammar
   * `@media`, `@supports` and `@container` use.
   *
   * Each is an arm of the value identifier/function dispatch: the opener
   * (`media(`, `supports(`, `style(`) is read once there and owned here
   * through `routed()`, so the call's `(` is already consumed and its contents
   * are the paren-less query contents the `@`-rule features hold inside their
   * own parentheses. A value runs with trivia cleared, so the contents run
   * under the padding a query prelude takes.
   *
   * An `if()` condition is `<declaration-value>` when it is parsed and is
   * only read as an `<if-condition>` at substitution (css-values-5 §8.3,
   * `<if-args-branch> = <declaration-value> : <declaration-value>?`), so a test
   * whose contents are no query is still valid: `media(a, b)`, `media(1px)`,
   * `supports()`. Each body reads an optional query part, decided on its first
   * token, and then its general rest of component values. The
   * call's argument is the same structured `<general-enclosed>` sequence a
   * query feature builds (a comma makes it a comma `List`).
   */

  /*
   * `media()` holds what a media query's `<media-in-parens>` holds inside its
   * parentheses, the same contents rule, under a query's padding.
   */
  const MediaTestBody = parser(
    { trivia: interstitialTrivia },
    g.mediaGroupContents
  );

  /* `media(` and its body, the opener owned through `routed()`. */
  const MediaTest = node(
    'Call',
    sequence(
      routed(),
      g.MediaTestBody
    ),
    children => ifTestCall(children)
  );

  /* A `<style-feature>`: a custom property, alone or with `:` and its value. */
  const StyleFeature = node(
    'StyleFeature',
    sequence(
      g.RoutedCustomPropertyValue,
      optional(parser(
        { trivia: customValueGapTrivia },
        sequence(
          literal(':'),
          g.StyleFeatureValue
        )
      ))
    ),
    children => styleFeature(children)
  );

  /* A feature name a style query's dispatch read, as any feature's contents. */
  const styleNamedFeature = node(
    'QueryFeatureContents',
    queryFeatureName,
    (children, _fields, span, _rawChildren, _triviaLog, state) => queryFeatureContents(children, span, state)
  );

  /* A function a style query's dispatch read: a value-first bound, as in any feature. */
  const styleFunctionFeature = node(
    'QueryFeatureContents',
    g.queryFunctionBound,
    (children, _fields, span, _rawChildren, _triviaLog, state) => queryFeatureContents(children, span, state)
  );

  /*
   * The first token of a `style()` or `supports()` test's contents, and of a
   * `supports()` operand: a unicode range (`U+0-7F`, one `<urange>` token, never
   * `U` then `+0-7F`) or an identifier or function opener.
   */
  const ifTestHead = choice(
    g.UnicodeRangeToken,
    g.identOrFunction
  );

  /*
   * A `style()` query's contents (css-conditional-5 §3): a `(` opens a
   * `<style-condition>`; otherwise the first identifier or opener is read once
   * and routed — a function is a value-first bound, a custom property a
   * `<style-feature>`, `not` negates the `<style-in-parens>` after it, and any
   * other identifier is a feature name. Anything else is the general rest that
   * follows it.
   */
  const styleQueryContents = choice(
    dispatch(
      ifTestHead,
      cssCase(
        'not',
        sequence(
          g.RoutedKeyword,
          optional(g.StyleInParens)
        )
      ),
      when(
        startsWith('u+'),
        RoutedUnicodeRange,
        { caseInsensitive: true }
      ),
      when(
        endsWith('\\('),
        styleNamedFeature
      ),
      when(
        endsWith('('),
        styleFunctionFeature
      ),
      when(
        startsWith('--'),
        g.StyleFeature
      ),
      otherwise(styleNamedFeature)
    ),
    g.StyleCondition
  );

  /*
   * What a style group holds between its parentheses, and what `style()` holds
   * after its opener: a style query, then the rest.
   */
  const styleGroupContents = sequence(
    optional(styleQueryContents),
    g.queryGroupRest
  );

  /*
   * `( <style-query> )`, or a parenthesized `<general-enclosed>`; its `(` is
   * read once and owned through `routed()`, as `MediaInParens`'s is.
   */
  const RoutedStyleInParens = node(
    'StyleInParens',
    sequence(
      routed(),
      g.styleGroupContents
    ),
    (children, _fields, span, _rawChildren, _triviaLog, state) => queryFeatureBlock(children, span, state)
  );
  const StyleInParens = dispatch(
    literal('('),
    otherwise(RoutedStyleInParens)
  );

  /* `<style-in-parens> [ and | or <style-in-parens> ]*`, as `MediaCondition`. */
  const StyleCondition = node(
    'StyleCondition',
    sequence(
      g.StyleInParens,
      many(sequence(
        g.QueryAndOr,
        optional(g.StyleInParens)
      ))
    ),
    children => queryConditionChain(children)
  );

  /* The body of `style()`: a style group's contents, under a query's padding. */
  const StyleTestBody = parser(
    { trivia: interstitialTrivia },
    g.styleGroupContents
  );

  /* `style(` and its body, the opener owned through `routed()`. */
  const StyleTest = node(
    'Call',
    sequence(
      routed(),
      g.StyleTestBody
    ),
    children => ifTestCall(children)
  );

  /*
   * The `<ident> : <declaration-value>` of `supports()`, after the name the
   * contents dispatch read: the name alone, or `:` and the declaration's value
   * run — the Operation Less's supports declaration builds; a comma after it
   * belongs to the test's rest. A dialect binds its own.
   */
  const SupportsDeclaration = node(
    'SupportsDeclaration',
    sequence(
      RoutedProperty,
      optional(sequence(
        literal(':'),
        optional(g.ValueSequence)
      ))
    ),
    children => supportsDeclaration(children)
  );

  /* A function-form `<general-enclosed>`, owning the opener the dispatch read. */
  const RoutedEnclosed = node(
    'Enclosed',
    noTrivia(sequence(
      routed(),
      g.EnclosedContent,
      literal(')')
    )),
    (children, _fields, span, _rawChildren, _triviaLog, state) => generalEnclosedGroup(enclosedCall(children), span, state)
  );

  /*
   * An operand after `not`, `and` or `or` in `supports()`: a function is a
   * `<general-enclosed>` call, an identifier a keyword, and a `(` a
   * `<supports-in-parens>` — decided at the first token, so the `and` is never
   * given back. Anything else ends the condition and is the test's rest.
   */
  const supportsTestOperand = choice(
    dispatch(
      ifTestHead,
      when(
        startsWith('u+'),
        RoutedUnicodeRange,
        { caseInsensitive: true }
      ),
      when(
        endsWith('\\('),
        g.RoutedKeyword
      ),
      when(
        endsWith('('),
        RoutedEnclosed
      ),
      otherwise(g.RoutedKeyword)
    ),
    g.SupportsInParens
  );
  const supportsTestChain = many(sequence(
    g.QueryAndOr,
    optional(supportsTestOperand)
  ));

  /*
   * `supports()` contents: the first identifier or opener is read once and
   * routed — `not` negates the operand after it, a function is a
   * `<general-enclosed>` that may start an `and`/`or` chain, and any other
   * identifier is the declaration's name. A `(` opens a `<supports-in-parens>`
   * chain, and anything else is the general rest that follows.
   */
  const supportsTestContents = choice(
    dispatch(
      ifTestHead,
      cssCase(
        'not',
        sequence(
          g.RoutedKeyword,
          optional(supportsTestOperand)
        )
      ),
      when(
        startsWith('u+'),
        RoutedUnicodeRange,
        { caseInsensitive: true }
      ),
      when(
        endsWith('\\('),
        g.SupportsDeclaration
      ),
      when(
        endsWith('('),
        sequence(
          RoutedEnclosed,
          supportsTestChain
        )
      ),
      otherwise(g.SupportsDeclaration)
    ),
    sequence(
      g.SupportsInParens,
      supportsTestChain
    )
  );

  /* The body of `supports()`: its contents, then the rest of its component values. */
  const SupportsTestBody = parser(
    { trivia: interstitialTrivia },
    sequence(
      optional(supportsTestContents),
      g.queryGroupRest
    )
  );

  /* `supports(` and its body, the opener owned through `routed()`. */
  const SupportsTest = node(
    'Call',
    sequence(
      routed(),
      g.SupportsTestBody
    ),
    children => ifTestCall(children)
  );

  /*
   * An `@supports` prelude: a supports condition, or a comma list of them. A
   * condition has no comma list (css-conditional-3 §6), but the list is
   * well-formed, so it parses (ledger P45) and the compile reports its `,`
   * (`css/invalid-supports-condition`, owner 2026-10-22). Less, SCSS and
   * `.jess` read this one prelude.
   */
  const SupportsPrelude = node(
    'SupportsPrelude',
    oneOrMoreSep(
      g.SupportsCondition,
      literal(',')
    ),
    (children) => {
      const values = valueChildren(children);
      return values.length === 1
        ? values[0]!
        : list(
            values,
            ','
          );
    }
  );
  const declarationListDeclaration = sequence(
    g.Declaration,
    choice(
      literal(';'),
      peek(literal('}'))
    )
  );
  const declarationListItem = choice(g.declarationListDeclaration, g.NestedConditionalBlock, g.DeclarationListAtRule, g.Ruleset, literal(';'));

  /*
   * An item of a declarations-only block (descriptor at-rules, page-margin
   * boxes, keyframes, font-feature values). A rule key read through `g`, so a
   * dialect that adds an item there overrides this one choice rather than
   * restating the block.
   */
  const descriptorBodyItem = choice(g.declarationListDeclaration, literal(';'));
  const conditionalGroupBodyItem = choice(g.ConditionalBlock, g.ConditionalGroupAtRule, g.TopLevelRuleset);
  const stylesheetBodyItem = choice(g.ConditionalBlock, g.StylesheetAtRule, g.TopLevelRuleset);
  const descriptorBodyBlock = sequence(literal('{'), many(g.descriptorBodyItem), literal('}'));
  const declarationListBlock = sequence(literal('{'), many(g.declarationListItem), literal('}'));
  const conditionalGroupBodyBlock = sequence(literal('{'), many(conditionalGroupBodyItem), literal('}'));
  const stylesheetBodyBlock = sequence(literal('{'), many(g.stylesheetBodyItem), literal('}'));
  const pageBodyItem = choice(g.declarationListDeclaration, g.MarginAtRule, literal(';'));
  const pageBodyBlock = sequence(literal('{'), many(pageBodyItem), literal('}'));
  const keyframesBodyBlock = sequence(literal('{'), many(g.KeyframeBlock), literal('}'));
  const fontFeatureValuesBodyBlock = sequence(literal('{'), many(g.FeatureValueBlock), literal('}'));

  /*
   * Routed at-rule bodies: the routed keyword, its prelude, and a body block.
   * The nested (declaration-list) and top-level (stylesheet) body shapes are each
   * spelled once here and referenced by every routed block node that carries them,
   * so the shape cannot drift between the at-rules that share it. Each `node()`
   * keeps its own name and reducer; only the recognition shape is shared.
   */
  const routedDeclarationListBody = sequence(routed(), g.AtRulePrelude, g.declarationListBlock);
  const routedStylesheetBody = sequence(routed(), g.AtRulePrelude, g.stylesheetBodyBlock);
  const LayerBlock = node(
    'LayerBlock',
    g.routedStylesheetBody,
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      tokenText(children[0]!),
      optionalValue(children[1]),
      blockStatements(children)
    ), rawChildren), span)
  );
  const NestedLayerBlock = node(
    'NestedLayerBlock',
    g.routedDeclarationListBody,
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      tokenText(children[0]!),
      optionalValue(children[1]),
      rulesetStatements(children)
    ), rawChildren), span)
  );
  const DescriptorBlock = node(
    'DescriptorBlock',
    sequence(
      routed(),
      g.AtRulePrelude,
      g.descriptorBodyBlock
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      tokenText(children[0]),
      children.find(isValue) ?? null,
      children.filter(isDeclaration)
    ), rawChildren), span)
  );
  const PageBlock = node(
    'PageBlock',
    sequence(
      routed(),
      g.AtRulePrelude,
      pageBodyBlock
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      tokenText(children[0]!),
      children.find(isValue) ?? null,
      children.filter((value): value is Declaration | AtRuleBlock => isDeclaration(value) || isAtRuleBlock(value))
    ), rawChildren), span)
  );
  const Keyframes = node(
    'Keyframes',
    sequence(
      routed(),
      g.AtRulePrelude,
      keyframesBodyBlock
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      tokenText(children[0]),
      optionalValue(children[1]),
      blockStatements(children)
    ), rawChildren), span)
  );
  const FontFeatureValuesBlock = node(
    'FontFeatureValuesBlock',
    sequence(
      routed(),
      g.AtRulePrelude,
      fontFeatureValuesBodyBlock
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      tokenText(children[0]!),
      children.find(isValue) ?? null,
      children.filter(isAtRuleBlock)
    ), rawChildren), span)
  );

  /*
   * `@scope` has the public declaration-list body model, so a nested scope
   * retains the canonical AtRuleBlock reduction rather than being rejected or
   * routed through an opaque body.
   */
  const ScopeBlock = node(
    'ScopeBlock',
    g.routedDeclarationListBody,
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      tokenText(children[0]!),
      optionalValue(children[1]),
      rulesetStatements(children)
    ), rawChildren), span)
  );
  const StartingStyleBlock = node(
    'StartingStyleBlock',
    g.routedStylesheetBody,
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      tokenText(children[0]),
      optionalValue(children[1]),
      blockStatements(children)
    ), rawChildren), span)
  );
  const NestedStartingStyleBlock = node(
    'NestedStartingStyleBlock',
    g.routedDeclarationListBody,
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      tokenText(children[0]),
      optionalValue(children[1]),
      rulesetStatements(children)
    ), rawChildren), span)
  );
  const DocumentBlock = node(
    'DocumentBlock',
    g.routedStylesheetBody,
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      tokenText(children[0]!),
      children.find(isValue) ?? null,
      blockStatements(children)
    ), rawChildren), span)
  );
  const keyframesAtRuleNames = [
    '@keyframes',
    '@-webkit-keyframes',
    '@-moz-keyframes',
    '@-o-keyframes',
    '@-ms-keyframes'
  ];

  /*
   * At-rules whose recognition is identical whether they appear at the top level
   * of a stylesheet or inside a declaration list. Only `@layer` and
   * `@starting-style` differ between the two positions (nested variants carry a
   * declaration-list body); every other at-rule below is position-independent, so
   * its case arm is spelled once here and referenced by both dispatches. Each
   * dispatch keeps its own name and its own position-specific arms.
   */
  const scopeAtRuleCase = cssCase(
    '@scope',
    choice(
      g.RoutedAtRuleStatement,
      g.ScopeBlock
    )
  );
  const descriptorAtRuleCase = cssCase(
    [
      '@font-face',
      '@counter-style',
      '@property',
      '@color-profile',
      '@font-palette-values',
      '@position-try',
      '@view-transition'
    ],
    choice(
      g.RoutedAtRuleStatement,
      g.DescriptorBlock
    )
  );
  const pageAtRuleCase = cssCase(
    '@page',
    choice(
      g.RoutedAtRuleStatement,
      g.PageBlock
    )
  );
  const keyframesAtRuleCase = cssCase(
    keyframesAtRuleNames,
    choice(
      g.RoutedAtRuleStatement,
      g.Keyframes
    )
  );
  const fontFeatureValuesAtRuleCase = cssCase(
    '@font-feature-values',
    choice(
      g.RoutedAtRuleStatement,
      g.FontFeatureValuesBlock
    )
  );
  const documentAtRuleCase = cssCase(
    ['@document', '@-moz-document'],
    choice(
      g.RoutedAtRuleStatement,
      g.DocumentBlock
    )
  );

  /*
   * `@charset` is position-independent in the same sense as the cases above, and
   * it needs a case of its own for the SAME reason `@scope` and `@page` do: its
   * statement spelling is typed, so the generic `RoutedAtRuleStatement` in
   * `unknownAtRuleOtherwise` must not be allowed to re-accept a prelude
   * `CharsetStatement` refused. The block arm is retained because `@charset {…}`
   * has no charset reading at all and stays ordinary opaque CSS, exactly as the
   * `otherwise` arm treated it.
   */
  const charsetAtRuleCase = cssCase(
    '@charset',
    choice(
      g.CharsetStatement,
      g.UnknownAtRuleBlock
    )
  );
  const unknownAtRuleOtherwise = otherwise(choice(
    g.RoutedAtRuleStatement,
    g.UnknownAtRuleBlock
  ));
  const StylesheetAtRule = dispatch(
    g.AtRuleKeyword,
    cssCase(
      '@layer',
      choice(
        g.RoutedAtRuleStatement,
        g.LayerBlock
      )
    ),
    cssCase(
      '@starting-style',
      choice(
        g.RoutedAtRuleStatement,
        g.StartingStyleBlock
      )
    ),
    scopeAtRuleCase,
    descriptorAtRuleCase,
    pageAtRuleCase,
    keyframesAtRuleCase,
    fontFeatureValuesAtRuleCase,
    documentAtRuleCase,
    charsetAtRuleCase,
    unknownAtRuleOtherwise
  );
  const DeclarationListAtRule = dispatch(
    g.AtRuleKeyword,
    cssCase(
      '@layer',
      choice(
        g.RoutedAtRuleStatement,
        g.NestedLayerBlock
      )
    ),
    cssCase(
      '@starting-style',
      choice(
        g.RoutedAtRuleStatement,
        g.NestedStartingStyleBlock
      )
    ),
    scopeAtRuleCase,
    descriptorAtRuleCase,
    pageAtRuleCase,
    keyframesAtRuleCase,
    fontFeatureValuesAtRuleCase,
    documentAtRuleCase,
    charsetAtRuleCase,
    unknownAtRuleOtherwise
  );
  const ConditionalGroupAtRule = dispatch(
    g.AtRuleKeyword,
    cssCase(
      '@layer',
      g.LayerBlock
    ),
    cssCase(
      '@starting-style',
      g.StartingStyleBlock
    ),
    cssCase(
      '@scope',
      g.ScopeBlock
    ),
    cssCase(
      [
        '@font-face',
        '@counter-style',
        '@property',
        '@color-profile',
        '@font-palette-values',
        '@position-try',
        '@view-transition'
      ],
      g.DescriptorBlock
    ),
    cssCase(
      '@page',
      g.PageBlock
    ),
    cssCase(
      keyframesAtRuleNames,
      g.Keyframes
    ),
    cssCase(
      '@font-feature-values',
      g.FontFeatureValuesBlock
    ),
    cssCase(
      ['@document', '@-moz-document'],
      g.DocumentBlock
    ),
    otherwise(g.UnknownAtRuleBlock)
  );

  /*
   * `@page` accepts only declarations, empty statements, and its sixteen
   * margin-box at-rules. Each margin box is declarations-only as well. The
   * generic grammar-owned header capture retains a page selector until that
   * selector syntax receives a dedicated AST node family.
   */
  const MarginAtRule = node(
    'MarginAtRule',
    sequence(
      g.MarginAtKeyword,
      g.descriptorBodyBlock
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      tokenText(children[0]!),
      null,
      children.filter(isDeclaration)
    ), rawChildren), span)
  );

  /*
   * One keyframe stop. css-animations-1 §3 "Declaring Keyframes" gives
   * `<keyframe-selector> = from | to | <percentage [0,100]>`, and Scroll-driven
   * Animations 1 (Appendix A, "Named Timeline Range Keyframe Selectors",
   * https://drafts.csswg.org/scroll-animations-1/#named-range-keyframes) adds
   * `<timeline-range-name> <percentage>` (`entry 10%`). Accepted: a percentage,
   * or an identifier optionally followed by a percentage. The identifier is any
   * ident that does not start `--` (`foo` is well-formed; what it means is a
   * diagnostics question, not a parse failure). The stop's text is the
   * author's own bytes, from its first token to its last.
   *
   * `genericIdentifier`, not the `Identifier` slot: Less overrides `Identifier`
   * as a value node (a Keyword or an Interpolation), which is no stop name.
   */
  const keyframeSelector = node(
    'SimpleSelector',
    choice(
      g.Percentage,
      sequence(genericIdentifier, optional(g.Percentage))
    ),
    (_children, _fields, span, _rawChildren, _triviaLog, state) => simpleSelector(authoredSource(span, state, 'A keyframe stop'))
  );
  const KeyframeBlock = node(
    'KeyframeBlock',
    sequence(
      oneOrMoreSep(
        g.keyframeSelector,
        literal(',')
      ),

      /*
       * This is the public descriptorBody shape: empty declaration statements
       * are syntactically valid and deliberately have no AST statement node.
       */
      g.descriptorBodyBlock
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(rule(
      keyframeSelectorList(children),
      children.filter(isDeclaration)
    ), rawChildren), span)
  );

  /**
   * What is left of a rule's prelude when no selector reads the current token:
   * `a: selector(1px) { … }`, `a:b f(1px), .c { … }`. In a block, a statement that
   * is not a declaration and runs into `{…}` is a rule (css-syntax-3 §5.5.5,
   * §5.5.6; css-nesting-1 §3.1), so it parses and the error sits on the prelude (ledger P45).
   * It reads component values up to the `{` from the CSS terminals, and a `;` or
   * `}` ends it short of a rule. It is only reached after a selector list or a
   * declaration stops before `{`, so an `@` here, first or later, is part of the
   * prelude, never an at-rule.
   */
  const RulePreludeRest = node(
    'RulePreludeRest',
    oneOrMore(choice(
      balancedParens,
      balancedBrackets,
      blockComment,
      customDoubleQuoted,
      customSingleQuoted,
      customSlash,
      customEscape,
      regex(/[-!#$%&*+,.:<=>?@^_`|~0-9A-Za-z\s\u0080-\uFFFF]+/)
    )),
    (_children, _fields, span, _rawChildren, _triviaLog, state) => new RulePreludeRestNode(span.start, span.end, state)
  );

  /**
   * A rule in a block: a selector list, then its block, or — when the list stops
   * on a token no selector reads — the prelude's rest ({@link RulePreludeRest})
   * and the block, with the error at the whole prelude. The `{` is tried first, so
   * a rule whose selector reads to its block never enters the rest.
   */
  const Ruleset = node(
    'Ruleset',
    sequence(
      parser(
        { trivia: interstitialTrivia },
        NestedSelectorList
      ),

      parser(
        { trivia: interstitialTrivia },
        choice(literal('{'), sequence(g.RulePreludeRest, literal('{')))
      ),
      many(g.declarationListItem),
      expect(literal('}'), '}')
    ),
    (children, _fields, _span, rawChildren) => {
      const selector = children.find(isSelectorList)!;
      const rest = children[1];
      return withBlockBody(rule(
        rest instanceof RulePreludeRestNode ? unreadableRulePrelude(rest, sourceStartOf(selector)) : selector,
        rulesetStatements(children)
      ), rawChildren);
    }
  );
  const TopLevelRuleset = node(
    'TopLevelRuleset',
    sequence(
      parser(
        { trivia: interstitialTrivia },
        g.TopLevelSelectorList
      ),
      parser(
        { trivia: interstitialTrivia },
        literal('{')
      ),
      many(g.declarationListItem),
      expect(literal('}'), '}')
    ),
    (children, _fields, _span, rawChildren) => {
      const selector = children.find(isSelectorList)!;
      return withBlockBody(rule(
        selector,
        rulesetStatements(children)
      ), rawChildren);
    }
  );
  const ConditionalBlock = node(
    'ConditionalBlock',
    choice(
      sequence(
        g.SupportsAtKeyword,
        parser(
          { trivia: interstitialTrivia },
          g.SupportsPrelude
        ),
        conditionalGroupBodyBlock
      ),
      sequence(
        g.MediaAtKeyword,
        g.QueryPrelude,
        conditionalGroupBodyBlock
      ),
      sequence(
        g.ContainerAtKeyword,
        g.ContainerPrelude,
        conditionalGroupBodyBlock
      )
    ),
    (children, _fields, span, rawChildren) => {
      return withSourceSpan(withBlockBody(atRuleBlock(
        tokenText(children[0]!),
        children.find(isValue)!,
        blockStatements(children)
      ), rawChildren), span);
    }
  );
  const NestedConditionalBlock = node(
    'NestedConditionalBlock',
    choice(
      sequence(
        g.SupportsAtKeyword,
        parser(
          { trivia: interstitialTrivia },
          g.SupportsPrelude
        ),
        g.declarationListBlock
      ),
      sequence(
        g.MediaAtKeyword,
        g.QueryPrelude,
        g.declarationListBlock
      ),
      sequence(
        g.ContainerAtKeyword,
        g.ContainerPrelude,
        g.declarationListBlock
      )
    ),
    (children, _fields, span, rawChildren) => {
      return withSourceSpan(withBlockBody(atRuleBlock(
        tokenText(children[0]!),
        children.find(isValue)!,
        rulesetStatements(children)
      ), rawChildren), span);
    }
  );

  /*
   * `@font-feature-values` admits exactly seven named feature blocks, each
   * containing declarations only. Preserve that public grammar shape rather
   * than lowering either level to an ordinary CSS ruleset.
   */
  const FeatureValueBlock = node(
    'FeatureValueBlock',
    sequence(
      g.FontFeatureValueAtKeyword,
      g.descriptorBodyBlock
    ),
    (children, _fields, span, rawChildren) => withSourceSpan(withBlockBody(atRuleBlock(
      tokenText(children[0]!),
      null,
      children.filter(isDeclaration)
    ), rawChildren), span)
  );
  const Stylesheet = node(
    'Stylesheet',
    sequence(
      optional(g.CharsetStatement),
      many(choice(g.ImportStatement, g.LayerStatement)),
      many(g.stylesheetBodyItem)
    ),
    children => stylesheet(documentStatements(children)),
    { trailingTrivia: true }
  );
  return {
    Stylesheet,
    SelectorList,
    TopLevelSelectorList,
    ComplexSelector,
    CompoundSelector,
    simpleSelectorAtom,
    BasicSelector,
    AttributeNamespace,
    NamespaceTypeSelector,
    AttributeValue,
    AttributeSelector,
    PseudoSelector,
    RelativeSelector,
    forgivingSelectorRestPart,
    ForgivingSelectorRest,
    ForgivingSelectorItem,
    ForgivingSelectorList,
    SelectorOnlyPseudoArgument,
    PseudoArgument,
    OfTypePseudoArgument,
    AnPlusB,
    TypedNthPseudoArgument,
    TypedOfTypePseudoArgument,
    LeadingDashRawPseudoArgument,
    LangPseudoArgument,
    DirPseudoArgument,
    NestingSelector,
    Property,
    CustomProperty,
    CustomValue,
    Keyword,
    RoutedKeyword,
    Color,
    UnicodeRange,
    UnicodeRangeGroup,
    Percentage,
    Dimension,
    Quoted,
    Url,
    CalcCall,
    VarFallbackPunctuation,
    VarFallbackParen,
    VarFallbackBracket,
    VarFallbackBrace,
    VarFallbackCall,
    VarFallbackTerm,
    VarFallbackEmpty,
    VarFallbackItem,
    VarFallback,
    VarCall,
    varName,
    CalcIdentOrFunction,
    CalcParen,
    ParenValue,
    SquareValue,
    RawParenValue,
    PunctuationValue,
    ValueSequence,
    ValueTerm,
    CurlyValue,
    ValueList,
    ValueSequenceBeforeColon,
    BranchRest,
    BranchValues,
    calcValueAtom,
    CalcValue,
    CalcProduct,
    CalcSum,
    CalcSequence,
    calcFunctionArguments,
    MathFunction,
    valueAtom,
    Value,
    TypedValue,
    Important,
    Declaration,
    ImportStatement,
    ImportTarget,
    ImportUrl,
    ImportUrlUnquoted,
    ImportTailRaw,
    ImportTailBody,
    ImportTail,
    AtRuleStatement,
    AtRulePreludeWhitespace,
    AtRulePreludeComma,
    AtRulePreludeGroup,
    AtRulePreludeQuoted,
    AtRulePreludeText,
    AtRulePreludeSegments,
    CharsetPrelude,
    CharsetStatement,
    LayerStatement,
    AtRulePrelude,
    StatementPrelude,
    UnknownAtRuleBlock,
    LayerBlock,
    NestedLayerBlock,
    DescriptorBlock,
    PageBlock,
    Keyframes,
    FontFeatureValuesBlock,
    ScopeBlock,
    StartingStyleBlock,
    NestedStartingStyleBlock,
    DocumentBlock,
    StylesheetAtRule,
    DeclarationListAtRule,
    ConditionalGroupAtRule,
    MediaInParens,
    GluedConnectiveFunction,
    QueryConnective,
    MediaCondition,
    MediaFeatureOpener,
    mediaFeatureOpener,
    QueryComparedHead,
    queryComparedHead,
    queryRangeName,
    QueryFeatureName,
    queryFeatureName,
    MediaFeatureContents,
    MediaGeneralValue: g.ValueSequence,
    GeneralDelim: g.PunctuationValue,
    mediaGroupContents,
    queryGroupRest,
    styleGroupContents,
    queryUrlBound,
    queryMathBound,
    queryVarBound,
    queryUnicodeBound,
    queryFunctionBound,
    MediaTerm,
    MediaTypeTerm,
    RoutedQueryFunction,
    QueryIdentOrFunctionTerm: queryIdentOrFunctionTerm,
    QueryFeatureContents,
    queryBoundTail,
    QueryFeature,
    QueryClause,
    QueryPrelude,
    ContainerQueryClause,
    ContainerQueryAtom,
    ContainerStyleQuery,
    ContainerQueryFunction,
    ContainerQueryCondition,
    ContainerQueryInParens,
    ContainerQueryPrelude,
    ContainerPrelude,
    Enclosed,
    EnclosedContent,
    EnclosedGroup,
    EnclosedQuoted,
    SupportsFeature,
    SupportsInParens,
    SupportsIdentifier,
    SupportsGroupCondition,
    SupportsCondition,
    SupportsPrelude,
    ConditionalBlock,
    NestedConditionalBlock,
    FeatureValueBlock,
    MarginAtRule,
    keyframeSelector,
    KeyframeBlock,
    RulePreludeRest,
    Ruleset,
    TopLevelRuleset,
    stylesheetBodyBlock,
    declarationListBlock,
    descriptorBodyBlock,
    descriptorBodyItem,
    declarationListItem,
    declarationListDeclaration,
    RoutedAtRuleStatement,
    pseudoArgumentContent,
    CustomPropertyValue,
    QueryValue,
    QueryTerm,
    stylesheetBodyItem,
    routedStylesheetBody,
    routedDeclarationListBody,
    MediaTest,
    MediaTestBody,
    StyleTestBody,
    StyleFeature,
    StyleQueryContent,
    StyleFeatureValue,
    StyleInParens,
    StyleCondition,
    RoutedCustomPropertyValue,
    SupportsTest,
    SupportsTestBody,
    StyleTest,
    SupportsDeclaration,
    functionArgument,
    functionArgumentGap,
    branchLead,
    VarFallbackOpener,
    VarFallbackLead,
    identOrFunction,
    whitespace,
    rw: whitespace
  };
};

export const cssGrammar = composeLeaf([cssSyntax, cssPseudoSyntax, rules(
  { trivia: whitespace, scanSkip: [blockComment, customEscape, customDoubleQuoted, customSingleQuoted] },
  cssFactory
)]);

/** AST artifact with Parseman line/column tracking enabled. */
export const cssPositionsGrammar = composeLeaf([cssSyntax, cssPseudoSyntax, rules(
  { trivia: whitespace, scanSkip: [blockComment, customEscape, customDoubleQuoted, customSingleQuoted], trackLines: true },
  cssFactory
)]);

export const cssCstGrammar = composeLeaf([cssSyntax, cssPseudoSyntax, rules(
  { trivia: whitespace, scanSkip: [blockComment, customEscape, customDoubleQuoted, customSingleQuoted], hostMode: 'cst' },
  cssFactory
)]);

/** CST artifact with Parseman line/column tracking enabled. */
export const cssCstPositionsGrammar = composeLeaf([cssSyntax, cssPseudoSyntax, rules(
  { trivia: whitespace, scanSkip: [blockComment, customEscape, customDoubleQuoted, customSingleQuoted], hostMode: 'cst', trackLines: true },
  cssFactory
)]);

/**
 * CSS's WHOLE grammar as one hole-free composable base, for a dialect to
 * `compose([cssBaseRules, rules(dialectDelta)])` onto and override by name.
 * The recognition pieces (`cssSyntax`, pseudo) travel with it so
 * a dialect delta need only add its own scan-skips. Every reducer this base
 * carries references only importable bindings (canonical AST constructors and
 * the hoisted `@jesscss/core/ast` grammar helpers), so the lifted compose
 * analyzer can carry its `buildImports` provenance and the base macro-fuses.
 */
export const cssBaseRules = compose([cssSyntax, cssPseudoSyntax, rules(
  { trivia: whitespace, scanSkip: [blockComment, customEscape, customDoubleQuoted, customSingleQuoted] },
  cssFactory
)], { hostMode: 'ast' });
