/**
 * Clean-room tree2 eval + byte-faithful serializer.
 *
 * This is the decisive rung: tree2 does NOT pre-compose a tree and then print
 * it — it PRODUCES the compositions during a single eval+emit walk. The design
 * is departure #4 (canonical-body + placement-overlay):
 *
 *   - A mixin DEFINITION's body is stored ONCE.
 *   - A mixin CALL is a cheap OVERLAY: a binding frame (param -> arg value node)
 *     plus the current parent-selector context. The call expands by WALKING the
 *     shared body in place — no node is cloned, there is no `cloneForPlacement`
 *     / `inherit` analog. Selector composition happens via the interned-string
 *     primitive; declaration values resolve param refs through the frame.
 *
 * So the eval path stays O(placements) with a tiny constant: each placed nested
 * selector costs one interned-string build, each declaration one frame lookup.
 *
 * Scope is intentionally minimal (mixin defs + positional param bindings +
 * static/spaced values + `@param` substitution). Operations, guards, extend,
 * @media, imports, real variable scoping beyond params are deferred rungs.
 *
 * Entry points:
 *   - `serialize(root)`                     — fast path, no position tracking.
 *   - `serialize(root, { trackPositions })` — + node->offset sourcemap map.
 */

import { DECLMAP_MEMO_ENABLED } from '../env-value.js';
import { renderCombinator, type Combinator, type Node, type NodeType } from './node.js';
import serializerNodes, {
  any,
  callArg,
  isNamedArg,
  collection,
  collectionEntry,
  dimension,
  funcCall,
  importOptionWords,
  importTargetIsCss,
  interpolation,
  mixinCall,
  mixinPathSegment,
  withMixinPath,
  mixinDef,
  operation,
  keyword,
  list,
  NULL_NODE,
  stylesheet,
  spaced,
  variableDeclaration,
  variableReference,
  anonymousMixin,
  isLiteralNode,
  isTypedLiteral,
  isStaticQuoted,
  quoted,
  isValueBlock,
  valueBlockBody,
  compoundCanonical,
  compoundHasInterp,
  complexCanonical,
  complexHasInterp,
  complexHasAmpersand,
  isLanguageRange,
  pseudoCanonical,
  pseudoHasAmpersand,
  pseudoHasInterp,
  pseudoJoin,
  relativeSelector,
  selectorBranchCanonical,
  selectorBranchHasAmpersand,
  selectorBranchHasInterp,
  selectorBranchOf,
  selectorTermCanonical,
  selectorTermHasAmpersand,
  selectorTermHasInterp,
  selectorTermOf,
  selist,
  simpleSelector,
  simpleTokenHasInterp,
  textHoldsParentRef,
  isCssColorCall,
  isCssColorFunction,
  isConditionOperand,
  colorAlphaSlash,
  copyNode,
  withFields,
  writtenSelectorList
} from './nodes.js';
import {
  type CompoundIn,
  type SelectorPlace,
  type SelectorText,
  type SelectorUnits,
  appendText,
  crossTexts,
  hasTopLevelComma,
  interleave,
  isOneText,
  isSelectorItem,
  isSelectorValue,
  isUnit,
  oneText,
  placeSelectorList,
  PLACE_WHOLE,
  selectorPlace,
  selectorListValue,
  selectorValue,
  textBranches
} from './selector-text.js';
import { isNameCode, trailingWhitespace } from './css-syntax.js';
import type {
  Any,
  Apply,
  AuthoredCallSlot,
  Block,
  Collection,
  Color,
  Comment,
  ComplexSelector,
  CompoundSelector,
  Condition,
  Declaration,
  AnonymousMixin,
  ValueBlock,
  Dimension,
  ExtendInstruction,
  For,
  If,
  While,
  IfValue,
  FunctionCall,
  Interpolation,
  Keyword,
  Reference,
  ReferenceCall,
  MixinCall,
  MixinDefinition,
  ModuleImport,
  Operation,
  PseudoArgument,
  PseudoSelector,
  Quoted,
  Range,
  RelativeSelector,
  Stylesheet,
  Ruleset,
  Sequence,
  SelectorBranch,
  SimpleSelector,
  SimpleToken,
  SelectorTerm,
  SelectorList,
  InterpPart,
  List,
  Statement,
  StyleImport,
  StyleImportConfig,
  ValueNode,
  ValueSlot,
  VariableDeclaration,
  VariableExpose,
  VariableLookup,
  Lookup,
  Url
} from './nodes.js';

// [atrule] block + statement at-rule node types
import { atRuleStatement, isCharset, isDiagnosticStatement, type AtRuleBlock, type AtRuleStatement, type UnknownAtRuleBlock, type Plugin } from './at-rule.js';

// typed synchronous value evaluator seam + boundary-clean value domain.
import {
  DEFAULT_MODES,
  DivisionByZeroError,
  EmptyOperandError,
  IncomparableOperandsError,
  InvalidOperandError,
  UnitArithmeticError,
  UnoperableOperandError,
  EmptyListValueError,
  emitValue,
  readText,
  delimiterClose,
  delimiterOpen,
  isValueGroup,
  isValueGroupArray,
  authoredSpace,
  isElided,
  isLiteral,
  itemBoundary,
  joinGroup,
  literal,
  runReplays,
  sepGlue,
  writtenArgument,
  spreadArguments,
  type EvalModes,
  type FnScope,
  type PluginCallCtx,
  type PluginHost,
  type PluginRawArgument,
  type PluginVariableHit,
  type Collection as ValueCollection,
  type CollectionEntry as ValueCollectionEntry,
  type EvalValue,
  type ValueEvaluator,
  type ValueGroup,
  type Value,
  type Any as TextValue,
  type Keyword as KeywordValue,
  type FunctionCall as ValueFunctionCall,
  type List as EvalList
} from './value-eval.js';
import type { Fn, FnCtx, FnIo, FnOrigin } from './functions/types.js'; // [plugin/P1] scoped-fn registry; [io] file-read seam
import { asAuthored, defineFunction, FunctionDeclined, orderKeywordArgs } from './value-dispatch.js';
import { type MaybePromise, afterSettled, combineAll, isThenable, mapMaybe, observed, serialForEach } from '@jesscss/awaitable-pipe';
import { coerceNumberWord, colorFromSrc, dimensionFromFields, quotedFromFields, sniffLiteral } from './literal-tag.js'; // [value node model]
import { namedColor } from './color-names.js';
import { isMathFunctionName, isPrefixedCalc } from './math-functions.js';
import { channelFunction, channelMath, channelOf, formChannels, isComputedColorCall, rejectChannelMath, resolveColorCall, type ChannelBinder, type ColorChannels, type FormChannels } from './css-color.js';
import { choose, combine, computesOver, customChecks, dependentRead, depends, inAtRuleBody, isForm, read, respell, structural, TEXT, TEXT_URL, UNCHECKED, UNRUNNABLE, unread, written, type ExposedState } from './exposed.js';
import { argumentStatementKind, compileHoldingMixed, declareExpose, excluding, exportFinals, exposedName, exposedState, forEachExpose, holdExports, runtimeData, settle, structuralHit, writeCell, writeReassign, type ExportHold, type ExportRuntimeData } from './exposed-declare.js';
import { inOneUnit } from './exposed-units.js';
import { holdsNames, sameModuleConfig } from './import-identity.js';
import { CssImportOrder, cssImportTarget, importPostlude, importedLayer, type CssImportPlan } from './css-import-order.js';
import { type BindingHit, type BindingOrderState, excludedRead, hideSince, inBindingOrder, inRender, leaksToCaller, liveCellPredecessor, lookupLiveCell, nextBindingOrder, readCycle, readsCaller, restoreHidden, skipped } from './binding-order.js';
import { isLoneAmpersandList, parentlessBranch, transparentRoot } from './parentless-ampersand.js';
import { markImportant, nextReadId, readBinding, scopedRead, type FirstRead } from './first-read.js';
import { holdsFor, leakedWrite, scopedHeadsMayStart, scopedWrite, watchScopedRead, type PathHeads, type ResolvedPathHeads } from './path-heads.js';
import { assertValidValueSyntax, checkedAtRuleName, checkedSupportsPrelude, checkedImportTarget, bindingArgument, boundArgument, keepArgument, keepArgumentSyntax, reachedEvaluated, reachedValueSyntax, reportReached, type InvalidValueSyntax, type ValueCheckLane } from './invalid-value-syntax.js';
import { collectNestedProperty, isNestedPropertyValue } from './nested-property.js';
import { callSiteLocation, laneSiteLocation } from './call-site-location.js';
import { activationDepth, queueTrailing, rejectedAt, runawayMixinError, runTrailing, type RecursiveCall, type Trailing } from './mixin-recursion.js';
import { compressDimensionBytes, compressSelectorHeader, emitCompressed, shortestColorFromHex } from './compress.js';
import { carryKeptClash, writtenCalcInner, findFinalValue, groupAsWritten, groupText, inParens, isKeptOperation, isUnexpressible, keepAsWritten, keptInString, keptMathOf, mathText, operandAsWritten, preservedUnitClashes, checkedOperation, quotedBytes, quotedText, quotedFromLead, validateFinalUnits, writtenCalc } from './value-operate.js'; // [calc/unit validation]
import { makeAny, makeBlock, makeCalc, makeCollection, makeDimension, makeKeyword, makeBool, makeList, makeNull, makeQuoted, makeSpelledDimension, makeUrlValue, NULL } from './value-factory.js'; // [calc]
import { CollectionOverlay, isCollection } from './value-collection.js';
import { lambdaResultValue } from './value-lambda.js';
import { cssFilterCall, mayBeFilter } from './filter-position.js';
import { alreadyLoadedUnconfigured, ambiguousMember, chainNotFound, composedVariableMembers, composeNotTopLevel, withoutCompose, deriveModuleNamespace, hasVariableMember, isNamespaceCall, isOwnMember, memberNotFound, moduleCallNode, moduleConfigRejected, moduleFormCall, namespaceMemberCall, readsNamespaceMember, receiverMissed, recordNamespace, rejectComposedMemberCall, rejectModuleCall, rejectUnreadCall, stepMissed, type ModuleMemberCall, type NamespaceImport, type StepMiss } from './namespace-member.js';
import { ASKED, asksType, bindsByReference, calledAt, isMixinReference, readMixinReference, whileReached, writtenVariable } from './value-read.js';
import { carriedMap, snapshotOf } from './snapshot-binding.js';
import { exclude, heldLater, holds, noExclusions, release, unheld, type Exclusion } from './exclusion.js';
import { heldInCalc, isGluedCall, isSupportsCall, mathOperand, negatedCall, slashOperated, testedCall, writtenMath, writtenPercent } from './math-operand.js';
import { groupItems } from './value-list.js';
import { bindModuleFunction, isModuleCallable, moduleAstValue, moduleMemberName, moduleMembers, requireModuleMember, type ModuleCallable } from './module-values.js';
import { DefaultGuardAmbiguityError, bindArgs, closureParams, isTypedCallValue, recordDefaultFrame, type DefaultFrames, isValueSlot, selectDefinitions, type Selection as DispatchSelection, type DefaultResolver, type BoundSourceResolver, type BoundSourceResolvers, type RestBoundSourceResolver, type BoundSourceTracker, type CallArg, type CallValue, holdArgumentFrame, isHeldCall } from './mixin-dispatch.js'; // [guards]
import { evalGuard, guardUsesDefault, isCssIf, isIfTestCall, partialGuard, pickCssIfBranches, writtenBranch, type GuardEvalDeps, type GuardNode, type ValueResolver, type TypedResolver } from './guard.js'; // [guards]
import { guardValue } from './guard-node.js';
import { isTruthy } from './value-truth.js'; // [§4.4] the one typed truthiness predicate
import { computeExtends, type ExtendPlacementResults, type ExtendResults, type NestedRulePlan } from './extend.js'; // [extend]
import { atRuleScope, recordAstExtendProfile, type AtRuleScopes, type ExtendBoundary, type PlanBubble, type PlanInstruction, type PlanOverlay, type PlanReferenceAtRule, type PlanSubject } from './extend/plan.js';
import {
  arraysEqualText,
  CHILD_RULE,
  closeDynamicPath,
  CUSTOM_PROPERTY,
  DECLARATION,
  dynamicPathAt,
  isUnmatched,
  mayBeTarget,
  mayRevealPlaceholder,
  nestedSlotHeader,
  ownSharesAtom,
  nestedSubjectParent,
  noteUnmatched,
  blocksToClose,
  closeAtRule,
  closedAbove,
  extentOf,
  extentsAt,
  openAtRule,
  openDynamicPath,
  PATH_ROOT_GUARD,
  placementProjection,
  recordDynamicExtendFacts,
  setWalkTarget,
  recordDynamicInstruction,
  recordLeaf,
  recordRisen,
  resolveDynamicExtends,
  restructureNestedSlots,
  splitsOff,
  blankUnrevealed,
  LEAF_OF_RULE,
  noteShown,
  visibleHeaderCore,
  writesOwn
} from './extend/dynamic.js';
import type { DynamicExtendState, DynExtendSlot } from './extend/dynamic.js'; // [extend/selector-interp]
import type { BlockExtent, NestedWriter } from './extend/rebuild.js';
import { ANY_ATOM, type Branch, type Level, branchSharesAtom, collectBranchAtoms, descendantBranch, selectorLevel, textSimple } from './extend/ir.js';
import { bodyHasInterpRule, bodyMayPlanExtend, collectInstructionAtoms, documentExtendClass, documentWalkFacts, dropRulePlacements, EXTEND_TARGET, hasInterpTarget, heldAnonymousMixin, placingBody, walkAppliedExtends, withRules, type ExtendClass } from './extend/document.js';
import { leadsWithElement } from './extend/conflict.js';
import { isPseudoElementName, isUserActionToken, keepsPseudoElementLast, namesText, nestingGroupKey, partitionGroups, tokenPseudoElement } from './is-grouping.js'; // [nesting] the shared `:is()` grouping
import type { Context, ResolvedOptions, SourceContext } from '../context.js';
import type { CssImport } from '../import-targets.js';
import { DocumentContext, documentTriviaOf } from '../document-context.js';
import type { ModuleConfigRejection } from '../plugin.js';
import { rerouteForPlacedPlugins } from '../plugin-reroute.js';
import { Deprecation } from '../deprecation.js';
import { ERR, WARN } from '../error/diagnostics.js';
import { reachingOwner, unresolvedWatch } from './unresolved-builtin.js';
import { writtenListValue, writtenResult } from './empty-list.js';
import { JessError } from '../error/jess-error.js';
import { lineColAt } from '../error/code-frame.js';
import { NO_SPAN, bodyEndOf, bodySpanOf, bodyStartOf, copyValueLayout, generalEnclosedSourceOf, hasAmbientFunctions, isAuthoredGroupExpression, isGeneralEnclosedTemplate, isGluedConditionKeyword, sourceEndOf, sourceSpanOf, sourceStartOf, triviaMapOf, valueBoundaryTriviaOf, valueLayoutOf, withSourceSpan, withValueLayout, type AstSourceSpan, wrappedImport } from './provenance.js';
import type { Trivia, TriviaMap } from '../types/index.js';

/* The serializer-only node constructors: nodes.ts's default export, kept out of the public `@jesscss/core/ast` entry. */
const { rulesetMixin, syntheticCall, withArgs, withSpan } = serializerNodes;

/* ---------------------------------------------------- MaybePromise glue */

/**
 * Narrow the recursive readonly-array arm shared by authored values and mixin
 * call arguments. `Array.isArray` narrows only mutable arrays in TypeScript, so
 * it leaves the public `readonly ValueSlot[]` arm in the scalar branch.
 */
function isValueSlotArray(value: ValueSlot | MixinCall): value is readonly ValueSlot[] {
  return !('type' in value);
}

/** A callable binding is the one scalar arm that is not an ordinary value. */
export function isMixinCallValue(value: ValueSlot | MixinCall): value is MixinCall {
  return !isValueSlotArray(value) && value.type === 'MixinCall';
}

export interface Position {
  node: Node;
  type: NodeType;
  start: number;
  end: number;

  /**
   * The source file active when this chunk was emitted. Populated only when
   * `trackPositions` is on, from `context.sourceContext.file` — which
   * `withSourceOwner`/`withDocument` re-scope while emitting imported documents,
   * so a position from an imported file carries THAT file's identity (its
   * `_s`/`_e` offsets index into `source`), not the entry file's. This is what
   * lets a multi-file source map attribute each mapping to the right file.
   */
  source?: SourceContext['file'];

  /** The authored offset in `source`, when the chunk has no node of its own (inlined text). */
  sourceStart?: number;
}

export interface SerializeOptions {
  trackPositions?: boolean;

  /**
   * Injected TYPED synchronous value evaluator (the boundary-safe seam).
   * When present, tree2's `Operation` / `FunctionCall` value nodes are COMPUTED
   * through it over materialized typed value objects; when absent they fall back
   * to un-evaluated source assembly (tree2 does no math itself). tree2 depends
   * only on the `ValueEvaluator` interface.
   */
  evaluator?: ValueEvaluator;

  /** Active canonical execution session. Public rendering uses this Context directly. */
  context?: Context;

  /** Parser-owned source trivia for comments/spacing that are not AST children. */
  trivia?: TriviaMap;

  /** Explicit modes for context-free AST consumers (defaults to Context, then `DEFAULT_MODES`). */
  modes?: EvalModes;

  /**
   * [nested/R0] Selector collapse policy (arch E1). `true` (default, 4.x /
   * `collapseNesting:true`) flattens the authored block structure into composed
   * selector strings. `false` (the Less v5 DEFAULT) preserves the authored block
   * structure: a parent rule contains its nested child rules verbatim (each child
   * emits its OWN local selector — `&`/`> .x`/`.b, .c` stay literal), placed
   * mixin bodies splice inline under the call site, and `@media` bodies keep
   * their inner rules nested. Same single walk, second emit form.
   *
   * When flattening, the STYLE is `'native'` (default) — parent `:is()`, and
   * child branches of equal specificity fold into one `:is(…)` (native
   * specificity and matching, not the byte-exact CSS Nesting desugaring) — or
   * `'compact'`, which folds every descendant child branch into a single `:is(…)`
   * (group-max specificity). Extend's own `:is()` groups are guarded like
   * `'native'` in every mode.
   */
  collapseNesting?: false | 'native' | 'compact';

  /**
   * [compress] Minified output (`output.compress`). `true` removes all
   * non-significant whitespace and comments (except `/*! … *&#47;` bang comments)
   * and re-spells each value in its shortest still-valid form — driven by the
   * value's CLASSIFICATION, never by re-scanning serialized bytes. Default (unset)
   * is pretty output, byte-identical to before this option existed. See
   * docs/less/advanced/compressed-output.md.
   */
  compress?: boolean;

  /**
   * [resolver] OPTIONAL resolution mode. Default (unset) is STRICT: a
   * value-position variable/lookup that resolves to nothing is a hard eval error
   * (`ReferenceError`). When `true`, a miss instead passes the sigil through as a
   * literal sentinel (no throw) — for opt-in callers that inspect STRUCTURE with
   * intentionally-unbound refs (e.g. serializing a mixin-def body or an interp
   * shape in isolation), and the `isdefined` family.
   */
  optional?: boolean;

  /**
   * [io] OPTIONAL per-render file-read capability handed to the IO built-ins
   * (`data-uri`/`image-size`/`image-width`/`image-height`) via {@link FnCtx.io}.
   * Callers bind it to the relevant source-file directory. Absent → those fns
   * degrade gracefully (a `url()` / verbatim fallback), never throw.
   */
  io?: FnIo;

  /**
   * [plugin/P2] OPTIONAL driver-injected plugin runtime. When present, a
   * `@plugin "specifier"` directive registers the module's functions into its
   * enclosing block's frame, and `host.globalFns` seeds the root frame with
   * config-injected `install`-plugin functions. Absent (the idle path) ⇒ no
   * scoped functions anywhere ⇒ byte- and cost-identical to a plain render.
   */
  pluginHost?: PluginHost;

  /**
   * Optional document-loading capability supplied by the public driver. Core
   * only evaluates the typed import fact and asks for a canonical document; it
   * never resolves paths or selects a parser. `undefined` keeps the import as
   * a CSS terminal, while `{ document: null }` is an intentionally empty
   * import (for example an optional missing Less file).
   */
  importDocument?: (request: ImportDocumentRequest) => MaybePromise<ImportDocument | undefined>;

  /** Compile-prepared static imports, consumed by render without loading them again. */
  preparedImports?: PreparedImports;
}

export interface ImportDocumentRequest {
  node: StyleImport;

  /** Evaluated, unquoted specifier supplied to the Context/plugin dispatcher. */
  specifier: string;

  /** Evaluated parenthesized option bytes, without the enclosing parentheses. */
  options: string | null;
}

export interface ImportDocumentTree {
  document: Stylesheet | null;

  /** Driver-owned canonical identity used only for Less's default import-once rule. */
  key?: string;

  /**
   * Optional driver-owned source scope for a loaded document. Core invokes the
   * child body inside it, so a recursive import resolves relative to that child
   * without giving core a Context, resolver, or parser dependency.
   */
  withinDocument?: (emit: () => MaybePromise<void>) => MaybePromise<void>;
}

/**
 * A Context-read `(inline)` import: raw source is deliberately never parsed.
 *
 * The bytes are spliced at this StyleImport's lexical position. A media query on
 * a legacy `@import (inline)` is not carried here: the less grammar desugars it
 * into a `@media` `AtRuleBlock` that wraps the StyleImport, so the bytes splice
 * INSIDE that media block. A `supports(...)`/`layer` tail is still a parse error.
 */
export interface ImportDocumentInline {
  readonly inline: string;

  /** The inlined file, so source maps can point each spliced line back into it. */
  readonly file?: SourceContext['file'];
}

export type ImportDocument = ImportDocumentTree | ImportDocumentInline;

interface PlannedImportDocument {
  request: ImportDocumentRequest;
  loaded: ImportDocument | undefined;
}

type PreparedModule = Readonly<Record<string, unknown>>;

interface PreparedImportState {
  documents: WeakMap<StyleImport, PlannedImportDocument>;
  modules: Map<ModuleImport, PreparedModule>;
}

declare const PREPARED_IMPORTS_BRAND: unique symbol;

/** Opaque compile-time import plan. Its mutable document records are internal
 * render machinery, not a public graph for callers to inspect or modify. */
export interface PreparedImports {
  readonly [PREPARED_IMPORTS_BRAND]: true;
}

type PreparedImportsReader = () => PreparedImportState;

function makePreparedImports(
  documents: WeakMap<StyleImport, PlannedImportDocument>,
  modules: Map<ModuleImport, PreparedModule>
): PreparedImports {
  const state: PreparedImportState = { documents, modules };
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- the callable is the private runtime carrier for this nominal token.
  return (() => state) as PreparedImportsReader & PreparedImports;
}

function preparedImportDocuments(prepared: PreparedImports): WeakMap<StyleImport, PlannedImportDocument> {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- only makePreparedImports constructs this nominal token.
  return (prepared as unknown as PreparedImportsReader)().documents;
}

function preparedModules(prepared: PreparedImports): Map<ModuleImport, PreparedModule> {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- only makePreparedImports constructs this nominal token.
  return (prepared as unknown as PreparedImportsReader)().modules;
}

/**
 * The driver-facing option string: the authored option WORDS, comma-joined.
 * A structured option fact — SCSS `@use "x" with (…)` — is a typed configuration
 * carried on the node, not bytes, and deliberately stays out of this string.
 */
function importRequestOptions(options: List | null): string | null {
  const words = importOptionWords(options);
  return words.length === 0 ? null : words.join(', ');
}

function importHasOption(options: string | null, option: string): boolean {
  return options !== null && options.toLowerCase().split(',').some(word => word.trim() === option);
}

/**
 * Import-once covers a `(reference)` re-import (ledger J14, X18): a `(reference)` import of
 * a document any `@import` already placed in its scope — plain, `(multiple)` or
 * `(reference)` — is dropped, so the sheet is placed once there and stays as visible as it
 * was. A plain import after a `(reference)` one is not a re-import: it renders the sheet the
 * author asked to see. A `(multiple)` import, or one inside a `(multiple)` sheet, places its
 * own copy and is never dropped.
 */
function isReferenceReimport(node: StyleImport, options: string | null, inMultiple: boolean, placed: boolean): boolean {
  return placed && !inMultiple && node.mode !== 'compose'
    && importHasOption(options, 'reference') && !importHasOption(options, 'multiple');
}

/** The frame keying `frame`'s import-once scope in the render walk ({@link Frame.importScope}). */
function importScopeOf(frame: Frame): Frame {
  return frame.importScope ?? frame;
}

/**
 * The output context an import in `scope` ({@link importScopeOf}) places its sheet in, for
 * import-once ({@link importIsNoOp}): the chain of rule selectors and at-rule preludes from
 * the root, `''`, to `scope`, so `.a { @import "t"; } .a { @import "t"; }` places one copy
 * (owner 2026-10-09: once counts per scope, if the output would be different). Each part
 * is written as the walk writes it — a rule's selector list, an at-rule's resolved
 * prelude, read once per scope and cached on it. A scope whose output context the walk
 * does not write from these parts (a composed module's root, a rule whose selector is
 * interpolated) is its own context: the frame itself.
 *
 * ponytail: an interpolated selector is its own context rather than its resolved text;
 * resolving it here is the upgrade if two such rules ever need one copy.
 */
function importContextKey(scope: Frame): object | string {
  if (scope.importContext !== undefined) {
    return scope.importContext;
  }
  const of = scope.outputOf;
  if (of === undefined || scope.parent === null) {
    return scope;
  }
  const outer = importContextKey(importScopeOf(scope.parent));
  if (typeof outer !== 'string') {
    return scope;
  }
  let part: string;
  if (of.type === 'AtRuleBlock') {
    part = of.name + ' ' + scope.outputPrelude!;
  } else {
    part = '';
    for (const branch of of.selector.selectors) {
      if (selectorBranchHasInterp(branch)) {
        return scope;
      }
      part += (part === '' ? '' : ', ') + selectorBranchCanonical(branch);
    }
  }
  return scope.importContext = outer + '\n' + part;
}

/**
 * `&` in a value ({@link Lookup} kind `parent`): the composed branches of the style rule
 * the value is evaluated in, or null outside any rule (owner 2026-10-19: "in .scss, in
 * these cases, i think do what sass does"); {@link selectorListValue} is the value. The
 * rule is the one the output lands in, the chain {@link importContextKey} walks: a mixin
 * call, a content block and a loop iteration are in the rule they are placed in, a
 * bare-`&` rule is its parent.
 */
function parentSelectorBranches(frame: Frame | null, e: Lane): MaybePromise<string[] | null> {
  if (frame === null) {
    return null;
  }

  /* A function's body runs for its caller, so its `&` is the caller's. */
  const scope = importScopeOf(frame.importScope === undefined && frame.callerFallback === true && frame.fallback ? frame.fallback : frame);
  const outer = scope.parent;
  if (outer === null) {
    return null;
  }
  const parents = parentSelectorBranches(outer, e);
  const of = scope.outputOf;
  if (of?.type !== 'Ruleset') {
    return parents;
  }
  return mapMaybe(parents, parents => parents === null || parents.length === 0

    /* A lone parentless `&` stands for nothing at the root, as {@link flattenResolved} reads it. */
    ? mapMaybe(rootStrings(of.selector, outer, e), own => own.filter(branch => !transparentRoot(of.selector)(branch)))

    /*
     * Each branch as Sass resolves it, never as the writer compacts it (`:is()`, a
     * pseudo-element's hold): every `&` stands for each parent in turn
     * ({@link joinAmpersand}), a branch with none follows each parent, and the
     * branches' lists interleave parent by parent.
     */
    : combineAll(of.selector.selectors.map(branch => mapMaybe(resolveSelectorBranch(branch, outer, e), texts =>
        textBranches(texts).map(text => selectorBranchHasAmpersand(branch) ? joinAmpersand(text, parents) : parents.map(parent => `${parent} ${text}`)))), lists => interleave(lists.flat())));
}

/**
 * Import-once, per output context (ledgers J14, X18): whether `@import` `node` of the sheet
 * `key` is a no-op in `scope` — a `once` import ({@link importsOnce}) of a sheet a `once`
 * import already placed in the same output context, or a `(reference)` re-import
 * ({@link isReferenceReimport}) — else records the placement. The output context is the
 * chain of rule selectors and at-rule preludes the copy would render into
 * ({@link importContextKey}); a mixin call or loop iteration places in the context it runs
 * in ({@link importScopeOf}), a bare-`&` rule in its parent's, and an imported sheet's own
 * root in its importer's. A copy placed in another context never makes an import a no-op:
 * `@media print { @import "t"; } @import "t";` renders the root copy, while
 * `.a { @import "t"; } .a { @import "t"; }` renders one (owner 2026-10-09: once counts per
 * scope, if the output would be different). A sheet an enclosing
 * import is still placing (`expanding`) counts as placed in every scope, so a sheet that
 * imports itself, directly or through others, ends. `placed` maps a context's sheets to
 * whether a `once` import placed them. The import planner (which walks the root and its
 * at-rule blocks) and the render walk both ask this in document order, an import inside a
 * ruleset included, so they agree on which imports place a sheet. A `(multiple)` import
 * of a sheet still being placed is an import cycle, which they raise before asking
 * ({@link importCycles}); any other import of one is a no-op, one inside a `(multiple)`
 * sheet included.
 */
function importIsNoOp(
  placed: Map<object | string, Map<string, boolean>>,
  expanding: ReadonlySet<string>,
  scope: object | string,
  key: string,
  node: StyleImport,
  options: string | null,
  inMultiple: boolean
): boolean {
  if (expanding.has(key)) {
    return true;
  }
  let here = placed.get(scope);
  const prior = here?.get(key);
  const once = !inMultiple && importsOnce(options);
  if (once ? prior === true : isReferenceReimport(node, options, inMultiple, prior !== undefined)) {
    return true;
  }
  if (here === undefined) {
    placed.set(scope, here = new Map());
  }
  if (once || prior === undefined) {
    here.set(key, once);
  }
  return false;
}

/**
 * Whether `@import` of the sheet `key` with `options` asks for a `(multiple)` copy of a
 * sheet an enclosing import is still placing: each copy would import another without end
 * (`ms.less` = `.s { a: 1 } @import (multiple) "ms.less";`), so it is an import cycle,
 * raised where the import is written (orchestrator judgment under owner delegation
 * 2026-10-07). Any other import of such a sheet is a no-op ({@link importIsNoOp}).
 */
const importCycles = (expanding: ReadonlySet<string>, key: string, options: string | null): boolean =>
  importHasOption(options, 'multiple') && expanding.has(key);

/**
 * Whether an import takes part in import-once: every `@import` but a `(multiple)` one, which
 * places its own copy, and a `(reference)` one, which {@link isReferenceReimport} decides.
 * `(once)` is the default spelled out; `(optional)` and `(less)` change only how the sheet
 * loads. A `(multiple)` copy stays outside the bookkeeping, so a later plain import of the
 * sheet is its first `once` import and renders it, wherever the `(multiple)` copy landed
 * (ledger X18: a sheet the author asked to see is never hidden; orchestrator judgment
 * under owner delegation 2026-10-07).
 */
function importsOnce(options: string | null): boolean {
  return options === null || (!importHasOption(options, 'multiple') && !importHasOption(options, 'reference'));
}

/**
 * The public path deliberately calls Context itself: there is no Jess-side
 * resolver callback, secondary cache, or AST import bridge. The optional
 * `importDocument` option remains a narrow context-free test seam.
 */
function importThroughContext(context: Context): NonNullable<SerializeOptions['importDocument']> {
  const importFailed = ({ node, specifier, options }: ImportDocumentRequest, error: unknown): ImportDocument => {
    /*
     * `(optional)` suppresses ONLY the missing-file diagnostic, and the import
     * then contributes nothing at all — no rules, no text and no CSS terminal. A
     * file that exists but fails to parse still raises: `optional` means "may be
     * absent", not "may be broken".
     */
    if (importHasOption(options, 'optional') && error instanceof JessError && error.code === 'import/not-found') {
      return { document: null };
    }
    if (error instanceof JessError && error.code !== 'import/not-found') {
      throw error;
    }
    const location = callSiteLocation(node, { context });
    if (error instanceof JessError) {
      throw ERR.importNotFound({
        node,
        ...location,
        meta: {
          specifier,
          from: location.ctx.file?.path ?? process.cwd()
        }
      });
    }
    throw ERR.importLoadFailed({
      node,
      ...location,
      meta: {
        specifier,
        reason: error instanceof Error ? error.message : String(error)
      }
    });
  };
  return async ({ node, specifier, options }) => {
    const request = { node, specifier, options };
    if (importHasOption(options, 'inline')) {
      try {
        const file = await context.readInlineImport(specifier);
        return { inline: file.source, file };
      } catch (error) {
        return importFailed(request, error);
      }
    }

    /*
     * Parse-mode selection remains Context/plugin-owned; core never chooses or
     * invokes a parser itself. It asks the dispatcher for its `less` plugin in
     * one case: a Less import of a `.css` target, which is `(less)` on any
     * target or `@-import` of a `.css` one. Every other import is parsed by its
     * own file's extension (ledger A21). An import with no CSS meaning —
     * `(less)`, `@-import`, `(reference)`, `@compose` — must load, so a plugin
     * refuses rather than leaves it a CSS terminal.
     */
    const dashImport = node.name.toLowerCase() === '@-import';
    const less = importOptionWords(node.options).includes('less') || (dashImport && importTargetIsCss(specifier));
    let loaded: Awaited<ReturnType<Context['loadImport']>>;
    try {
      loaded = await context.loadImport(specifier, less
        ? { type: 'less', mustLoad: true }
        : { mustLoad: dashImport || importOptionWords(node.options).includes('reference') || node.mode === 'compose' });
    } catch (error) {
      return importFailed(request, error);
    }

    /*
     * An unclaimed external specifier (`//host/x.css`, `https:…`) is a CSS
     * terminal, not a failed load, so `(optional)` stays moot on it.
     */
    const document = loaded?.node?.type === 'Stylesheet' ? loaded.node : null;
    context.importTargets?.record(node, loaded?.resolvedPath ?? specifier, document);
    if (loaded === undefined || document === null) {
      return undefined;
    }
    return {
      document,
      key: loaded.resolvedPath,
      withinDocument: emit => context.withDocument(document, emit)
    };
  };
}

export interface SerializeResult {
  css: string;

  /** Present only when `trackPositions` is set. */
  positions?: Position[];

  /** [A4] What the browser runtime is generated from; present only when the document exports a variable. */
  runtime?: ExportRuntimeData;
}

/**
 * `serialize` stays SYNCHRONOUS for all-sync value graphs and lifts to
 * `Promise<SerializeResult>` ONLY when a genuinely async built-in (a color-format
 * fn / file-IO fn) forces a leaf onto the async branch — the `isThenable` fork,
 * NOT a global record pre-pass.
 */
export type SerializeReturn = MaybePromise<SerializeResult>;

const INDENT = '  ';

/* ------------------------------------------------------------------- scope */

/**
 * A binding frame (the placement overlay). `mixins` holds definitions visible
 * at this level; `vars` holds param bindings for a mixin call. Frames chain to
 * their lexical parent for lookup.
 */
/**
 * A value bound to a `@name`. Usually a {@link ValueNode}; a `@p: .mk-map()`
 * binding carries a {@link MixinCall} whose OUTPUT the name accesses (`@p[text]`),
 * dispatched lazily on read (see {@link resolveBaseDeclMap}).
 */
type Binding = CallValue;

/* Typed collection entries have no authored AST value node. Their mandatory
 * `evaluated` slot carries the value; this inert singleton only satisfies the
 * existing binding/declaration shape without allocating one wrapper per item. */
const EVALUATED_BINDING: ValueNode = any('');

/**
 * The source-fold position of one fact inside a frame's body: the path of
 * statement indexes that reaches it. An authored top-level statement is `[i]`; a
 * statement inside a selected `$if` arm is `[i, j]`; a fact published by the
 * `@import` at `[i]` is `[i, j]` where `j` is its index in the imported
 * document, so an imported fact sorts AT its import's lexical position — Less
 * folds an `@import`'s statements in where the `@import` is written, so a local
 * fact after it overrides the imported one and a local fact before it does not.
 *
 * **An AUTHORED statement's rank is always SINGLE-ELEMENT**, and the whole
 * byte-unchanged argument rests on it: against `[i]` the comparator decides on
 * the first element alone unless the first elements are equal, and they are equal
 * only for the facts of the `@import` that IS statement `i`. So no ordering
 * between two authored statements, and none between an authored statement and the
 * facts of a different `@import`, can change. Multi-element ranks belong to published
 * facts and to `$if`-arm definitions, which carry their own rank.
 */
type SourceRank = readonly number[];

/**
 * The site of a fact whose `@import` this frame never learned the place of (one a
 * control block holds): before authored statement `0`, which keeps the position
 * publication order gave it.
 */
const UNRANKED_SITE = -1;

interface OrderedMixinCandidate {
  readonly definition: MixinDefinition;
  readonly rank: SourceRank;
}

interface OrderedMixinIndex {
  readonly byName: Map<string, OrderedMixinCandidate[]>;
}

/** A control statement and its place in the frame it runs in. */
interface RankedControlFlow {
  readonly node: If | While;
  readonly rank: SourceRank;
}

interface SelectedMixinPath {
  readonly node: If;
  readonly rules: Statement[];
}

interface MixinDefinitionMeta {
  readonly rank: SourceRank;
  readonly selectedPath: readonly SelectedMixinPath[];
}

/** Shared, source-order declaration facts for one lexical body. Never mutated. */
interface DeclIndex {
  readonly byName: Map<string, VariableDeclaration[]>;

  /**
   * Whether the body holds a `$if`/`if()`/`$while`, whose selected body
   * {@link selectDeclIndex} splices into the stacks by position. Read
   * off the statements the index is built from, so no frame re-scans its body.
   */
  readonly controlFlow: boolean;
}

/**
 * One write of a name in one activation, plus the same-activation bindings it
 * SHADOWED, newest first.
 *
 * `prev` is what makes the live store obey the same rule the scoped store gets
 * from {@link DeclIndex}: a read resolves against declarations `1..N-1` with the
 * declaration being evaluated (`N`) excluded. `declIndex` keeps every same-name
 * declaration in a source-order stack, so `lookupScopedBinding` can skip the
 * excluded one and land on the previous; `prev` keeps the same history for the
 * live store, so `$i: 3; $i: $i - 1` reads the `$i` before it.
 *
 * Every write chains onto the cell it replaces (`liveCellPredecessor`), except
 * one that writes the very value node the current cell holds (a declaration
 * re-run in a shared frame), which replaces it: the chain grows with the
 * distinct values written, which an accumulator (`$x: $x + 1` in a loop, whose
 * write copies its value) makes one per iteration.
 *
 * `evaluated` is a value the cell was bound to already evaluated (a loop item,
 * a collection entry), read as it is wherever the cell is read. `read` is the
 * value the cell's first read computed (owner 2026-12-02: a variable is computed
 * once, on its first read, and reused within that activation;
 * {@link readBinding}), kept with the context of that read. The cell is the
 * activation's binding, so a mixin called twice computes its variables twice.
 */
export interface BindingCell {
  declaration: VariableDeclaration;
  value: Binding;
  valueFrame: Frame | null;
  evaluated: ValueGroup | null;
  prev: BindingCell | null;

  /** Where this binding stands in binding order ({@link nextBindingOrder}). */
  at: number;

  /** The frame whose `cells` hold this cell, or `null` for a parameter cell built before its frame. */
  owner: Frame | null;

  read: FirstRead | null;

  /** Whether the declaration's value reads its own name wherever it is evaluated, once a read has asked (`first-read.ts`), else `null`. */
  readsSelf: boolean | null;
}

/** A variable a mixin call leaked into its caller: the declared value and the call's frame, where it is evaluated when read. */
interface LeakedBinding {
  readonly value: Binding;
  readonly frame: Frame;
}

/** Render-local closure/source facts for one detached-ruleset binding. */
interface DetachedBinding {
  readonly lexicalFrame: Frame;
  readonly sourceOwner: object | null;
}

/** A declaration as it actually became visible in one rendered ruleset scope.
 * Unlike `statements`, this contains selected control bodies and mixin output in
 * the order the evaluator spliced them. `frame` is deliberately retained: a
 * declaration produced by a mixin evaluates its value in that call frame, while
 * being visible to the caller's property-accessor scope. */
interface PropertyDeclarationFact {
  readonly node: Declaration;
  readonly frame: Frame;
}

/**
 * The authored selector path that led to one nested call site.  This is
 * render-local placement data, not a rewritten selector or an AST overlay:
 * each link keeps the selector node and the exact frame that resolves it.
 */
interface NestedHeaderSource {
  readonly parent: NestedHeaderSource | null;
  readonly selector: SelectorList;
  readonly frame: Frame;

  /** A lone `&` with no selector above it (ledger O9): the rules in it are written as root rules. */
  readonly transparent: boolean;
}

/** A canonical ruleset body placed by an already-executed explicit mixin call.
 *
 * This is deliberately a render-frame fact, rather than an AST copy or a
 * `Ruleset` mutation: a later namespaced call must enter the activation that
 * actually evaluated the rule (and therefore owns its live bindings/imports).
 */
interface PublishedRulesetPlacement {
  readonly rule: Ruleset;
  readonly frame: Frame;
}

/**
 * One body's render-local scope. Every frame is built by {@link makeFrame}, which
 * sets every field below in this order, so all frames share one hidden class.
 * The fields here are the ones a frame commonly uses. The rest are cold, so they
 * live in {@link FrameActivation}, which stays `null` until the frame first writes
 * one: a write goes through {@link activationOf}, a read is
 * `frame.activation?.field`, so reading allocates nothing.
 */
export interface Frame {
  parent: Frame | null;

  /**
   * [R5 binding order] Where in binding order the frame was made. A deferred
   * value hides only the bindings of frames that already stood at its
   * position: a frame made later (an activation a read built and kept) holds
   * no binding the value could have seen before (`binding-order.ts`).
   */
  bornAt: number;

  /**
   * [recursion-backstop] How many calls deep this frame's activation is: a frame
   * built in another has its depth, and a call's body is one deeper than the
   * frame the call is evaluated in ({@link activationDepth}).
   */
  callDepth: number;

  /*
   * secondary scope consulted after the `parent` chain is exhausted (the
   * detached-ruleset definition closure — caller-first, definition-fallback).
   */
  fallback: Frame | null | undefined;

  /*
   * [R16] This frame's `fallback` is the ambient CALL SITE (a mixin body,
   * detached ruleset, value-lambda, or dispatch overlay — not a detached-closure
   * member scope). Plain VARIABLE reads treat it as invisible unless
   * `allowCallerScope` is on; `parentExcludes`, path/namespace lookups, and
   * mixin-visibility publishing traverse `fallback` regardless, so recursion,
   * member access, and caller-published mixins keep working.
   */
  callerFallback: boolean | undefined;

  // the statements this frame was built from (for lazy rulesets / decl-map).
  statements: Statement[] | null | undefined;

  /** Opaque Context source identity that authored this activation's body. */
  sourceOwner: object | null | undefined;

  /**
   * Set on a mixin call's, detached-ruleset call's or loop iteration's body frame, and a
   * bare-`&` rule's: the frame whose import-once scope its imports count in
   * ({@link importScopeOf}), since its output lands in the scope it runs in.
   */
  importScope: Frame | undefined;

  /**
   * Identity of one executed `$for`/`each()`/`$while` iteration or mixin call when this frame
   * descends from it (a `$while` runs in this frame, so it holds each iteration's in turn), issued while walk-time extend recording is armed. This is
   * render-local placement state, never a property of the canonical `For` or
   * `Ruleset` AST: the same rule body may execute repeatedly with distinct bindings
   * and selectors and therefore needs distinct extend-plan facts.
   */
  extendPlacement: object | undefined;

  /**
   * [extend/splice] Set on a mixin-call body frame. A ruleset called as a mixin
   * (`.b { .z(); }`) splices the ruleset's OWN nested `Ruleset` nodes by identity,
   * so those nodes are in the static extend plan (`flatByRule`) under their
   * DEFINITION selector (`.z .c`). At this call-site placement their header is the
   * composed call-site selector (`.b .c`), not the static plan's — the `.z`-targeted
   * extend must not leak onto the splice. Emit uses `headerComposed` for a static
   * extend-target rule reached through such a placement (see `flattenWithHeader`).
   */
  mixinSplice: boolean | undefined;

  // [guards] a name maps to ALL same-name defs (overloads), in definition order.
  mixins: Map<string, MixinDefinition[]> | null;

  /** Immutable, shared declaration stacks. Scoped reads use this only. */
  declIndex: DeclIndex | null;

  /** Per-activation current values. Live reads use this only. */
  cells: Map<string, BindingCell> | null;

  /** Per-activation scoped writes (`:=` and activated scoped conditionals). */
  reassign: Map<string, VariableDeclaration> | null;

  /*
   * [plugin/P1] nearest frame at-or-above this one that owns any local function
   * registrations. This is only an accelerator for candidate frames: lookup is
   * still nearest-frame-with-the-requested-entry, so a frame with unrelated
   * functions does not stop a requested name from falling through to an outer
   * scoped function or, after scoped lookup misses, the built-in registry.
   * `fns` stays local, so scoped functions never share storage with
   * variables/declarations and ordinary empty frames allocate no function map.
   */
  fnScope: Frame | null | undefined;

  /** Version of the render-local scoped-function graph that populated `fnScope`. */
  fnScopeVersion: number | undefined;

  /**
   * The ruleset or at-rule block whose body this frame is, and an at-rule's written
   * prelude: what {@link importContextKey} reads for the output context its imports land
   * in. `importContext` caches that key; the walk's root frame is `''`.
   */
  outputOf: Ruleset | AtRuleBlock | undefined;

  outputPrelude: string | undefined;

  importContext: string | undefined;

  /** Evaluated declaration visibility for Less `$property` accessors. */
  propertyTimeline: PropertyDeclarationFact[] | null | undefined;

  /**
   * Render-local placement frames for rules evaluated in this lexical frame.
   * A nested import executes in the Ruleset's child frame; namespace descent must
   * therefore retain that frame's imported prefix instead of reconstructing a
   * scope from authored `Ruleset.rules` alone. This belongs to the render frame,
   * never to the immutable AST Ruleset.
   */
  rulePlacements: Map<Ruleset, Frame> | undefined;

  /*
   * [dedup] source-ordered dispatch candidates keyed by name: parametric MixinDefs
   * AND paren-less ruleset-mixins INTERLEAVED in authored order (unlike `mixins`,
   * which groups all parametric defs). Lazily built once from `statements` and
   * cached; published (unlocked) defs are merged in at lookup from `mixins`.
   */
  orderedMixins: OrderedMixinIndex | null | undefined;

  /*
   * [mixin-match] The heads a namespaced path can start with in this frame
   * ({@link findPathCandidates}), built at its first path lookup past 8 heads and
   * then kept current as imports and mixin calls publish into it
   * ({@link addPathHeads}): the first atoms of its own, imported and published
   * plain ruleset and mixin heads, and each interpolated head with the frame it
   * resolves in. An interpolated head that reads only scoped variables (Less
   * `@{x}`) is in `scoped`, and its first atom in `resolved` while each variable
   * it reads is bound to a plain value and no scoped store its name walk visited
   * has been written since ({@link scopedHeadsMayStart}, {@link scopedWrite}).
   * One that reads a live binding (`.jess` `${n}`) or
   * computes is in `live`: a frame that has one is scanned at every lookup its
   * plain `atoms` miss.
   */
  pathHeads: PathHeads | undefined;

  /** [mixin-match] The resolutions of path heads that read this frame's scoped stores, by heads (`path-heads.ts`); `null` until one does. */
  headWatchers: Map<PathHeads, ResolvedPathHeads> | null;

  /** The frame's cold fields; `null` until it first writes one ({@link activationOf}). */
  activation: FrameActivation | null;
}

/**
 * The cold fields of one {@link Frame}: facts its activation collects as the body
 * runs, facts an `@import` or a call publishes into it, and lookup indexes most
 * frames never build. Built only by {@link activationOf}.
 */
export interface FrameActivation {
  /*
   * [scope-leak] variables UNLOCKED into this frame by a mixin call in its body
   * (`leakVar`). v5 "outer-binding-wins": the mixin-injected variable is NOT
   * hoisted into the ordinary `vars` scope — it is consulted ONLY after the whole
   * lexical chain (`vars` up every `parent`, plus `fallback`) misses. So a name
   * that ANY enclosing scope already binds resolves to that lexical binding
   * (`.tiny-scope`'s `@mix` → root `blue`), while a name bound NOWHERE else falls
   * through to the leaked value (`.heightIsSet`'s `@height` → the leaked `1024px`).
   * This drops the 4.x mixin-injected-variable hoist (which put the leak in `vars`
   * and let it shadow the outer binding → `#989`). See DESIGN-DECISIONS R2.
   */
  leaked: Map<string, LeakedBinding[]> | null | undefined;

  /** The variables a called mixin passes on, left to it by its body's own calls: read only where nothing in the whole chain has the name, not even a direct `leaked` one (R9). */
  passedOn: Map<string, LeakedBinding[]> | null | undefined;

  /**
   * Source-ordered direct ruleset placements unlocked by executed explicit
   * mixins. They are visible only to later lookup in this caller frame.
   */
  publishedRules: PublishedRulesetPlacement[] | null | undefined;

  /*
   * [closure/publish] a mixin def UNLOCKED into this frame by a body expansion
   * (`publishMixins`) carries its CLOSURE — the callee frame it was authored in,
   * where its params/locals are bound. A later call to that def resolves its free
   * variables + guard in this home, not the frame it was published into
   * (`.lock-mixin(1)` publishes `.inner-locked-mixin` whose `when (@a = 1)` reads
   * the `@a` bound during that expansion), and a member a `@compose … as *` publishes
   * is homed in its module's activation. Absent an entry a def's home is the
   * frame it is found in (the ordinary lexical case).
   */
  mixinHomes: Map<Statement, Frame> | null | undefined;

  /** Per-activation lexical owners for values carried by parameter declarations. */
  bindingValueFrames: Map<Binding, Frame> | undefined;

  /** Typed URL-bearing values for eager byte snapshots owned by this activation. */
  mixinUrlBindings: Map<Binding, ValueGroup> | undefined;

  /** Non-URL structural values for function/plugin snapshots owned by this activation. */
  mixinValueBindings: Map<Binding, ValueGroup> | undefined;

  /** Value-block (anonymous-mixin / collection) closure facts for this activation;
   * never stored on AST nodes. */
  detachedBindings: Map<ValueBlock, DetachedBinding> | undefined;

  /*
   * [plugin/P1] functions registered by a `@plugin` (or, later, `@use`) directive
   * textually inside THIS frame's block, keyed lower-case like the global registry.
   * `null`/absent on EVERY frame unless this exact block loaded a scoped function
   * Resolution
   * walks `fns` up the `parent` chain (nearest-first), so a scoped fn is visible in
   * its subtree and shadows a same-name built-in; the chain IS the `parent` chain —
   * no parallel scope structure.
   */
  fns: Map<string, Fn> | null | undefined;

  /** Functions imported by `@-use` / `@-from`, keyed by their explicit
   * reference path. They are deliberately separate from `fns`: importing a
   * module must never change the meaning of a CSS-shaped `name(...)` call. */
  moduleFns: Map<string, Fn> | undefined;

  /** Branches selected by this activation; absent until a Jess `$if` executes. */
  selectedIfBodies: Map<If, Statement[]> | undefined;

  /**
   * The direct `if()`/`$if` statements {@link preselectControlFlow} decided for
   * this activation, each with its arm or `null` for none. Execution reuses a
   * decision instead of evaluating the condition again. Absent until the frame's
   * control flow is first selected.
   */
  preselectedIfs: ReadonlyMap<If, Statement[] | null> | undefined;

  /**
   * Source-ordered direct + selected-branch declaration index for this
   * activation. `undefined` until the frame's control flow is first selected
   * ({@link preselectControlFlow}), and again after an imported fact joins the
   * frame, until the next scoped read rebuilds it ({@link selectControlFlow}).
   */
  selectedDeclIndex: DeclIndex | null | undefined;

  /**
   * Root rulesets published from the static import graph, kept SITE-ASCENDING by
   * {@link insertRankedFact} so the source-fold merge can two-cursor them.
   */
  importedRules: Ruleset[] | null | undefined;

  /**
   * [import-fold] The source-fold SITE of `importedRules[i]` — the statement index
   * of the `@import` that folded it in, or `-1` for a fact whose site is unknown
   * ({@link UNRANKED_SITE}). A parallel INT array, not a rank per entry and not a
   * node-keyed map: the merges need only this first element (`site < index` IS the
   * whole comparison), so the one reader on a
   * lookup path compares integers and touches nothing else.
   */
  importedRuleSites: number[] | null | undefined;

  /**
   * Imported callable statements, kept SITE-ASCENDING by
   * {@link insertRankedFact} (which for ordinary ascending publication is one
   * integer comparison and a push). Static planning makes document-root import facts
   * visible before output evaluation; namespaced descent must see imported
   * definitions as well as rulesets, and two-cursors this list against
   * {@link statements} with no merged array to cache or invalidate.
   */
  importedCallables: Array<MixinDefinition | Ruleset> | null | undefined;

  /** [import-fold] Source-fold site of `importedCallables[i]`; see
   *  {@link importedRuleSites}. */
  importedCallableSites: number[] | null | undefined;

  /**
   * [import-fold] {@link SourceRank} of each published import DECLARATION — the
   * `@import`'s own position extended by the declaration's index in the imported
   * document. Declarations only, because the ordered declaration stack is the only
   * consumer that must compare a published fact to another fact or to a statement
   * position (the `$if`/`$while` splice in `selectDeclIndex`); the ordered
   * merges carry a site int per entry instead, and dispatch candidates carry their
   * rank on the candidate. Authored statements are deliberately absent: their rank
   * IS their index in {@link statements}. Written at PUBLICATION time and read
   * there or when a control-block selection rebuilds the index — no lookup path
   * reaches it.
   */
  factRanks: Map<VariableDeclaration, SourceRank> | undefined;

  /**
   * Rank-bearing definitions PUBLISHED into this frame rather than authored
   * directly in its body: definitions reached while walking selected `$if` arms
   * in this activation, and definitions an `@import` folded in.
   * {@link frameCandidatesInOrder} merges them into the authored candidate list
   * BY RANK, so a published definition dispatches at its source position instead
   * of after every authored one.
   */
  publishedMixinEvents: Map<string, OrderedMixinCandidate[]> | undefined;

  /** The `if()`/`$if`/`$while` statements an `@import` folded into this frame ({@link controlFlowOf}). */
  importedControlFlow: RankedControlFlow[] | undefined;

  /** Lexical rank/path facts; indexing does not publish any selected-arm definition. */
  mixinDefinitionMeta: Map<MixinDefinition, MixinDefinitionMeta> | undefined;

  /*
   * rulesets visible at this level, keyed by their own-local selector
   * string (namespace path descent). Lazily built only when a namespaced call or
   * map/namespace accessor needs it, and dropped by the next import publication —
   * so this is memoized PER PUBLICATION EPOCH, not once per frame, and publication
   * interleaves with emission. That is why its builder must stay linear.
   */
  rulesets: Map<string, Ruleset[]> | null | undefined;

  /**
   * [import-fold] Authored position of each top-level statement, built ONCE and
   * only on the paths that must resolve a position from the statement itself
   * rather than from a loop cursor: a published declaration colliding with an
   * existing stack entry, an import that reaches publication without its index in
   * hand, and a control-block body spliced into the declaration stacks. Integer
   * values — never a tuple per statement.
   */
  statementIndex: Map<Statement, number> | undefined;

  /*
   * [lookup-memo] Render-scoped memo of member-lookup `DeclMap`s built for a PURE
   * base resolved in THIS frame, keyed by the base value node identity. A repeated
   * `BASE[member]` on the same binding rebuilt the index (or re-dispatched) per
   * access; caching it on the resolving frame makes repeated reads O(1). Plain
   * `Map` (not a WeakMap): the frame owns the lifetime and disposes it with the
   * render; a node-keyed WeakMap would pin DeclMaps for the AST's whole cross-render
   * lifetime. Assigned lazily only on a frame that performs a lookup, and populated
   * ONLY for the pure builders (collection / namespace-selector / detached-ruleset
   * body) — never a mixin-call dispatch (which mutates the caller frame) nor while
   * anything but the base being read is excluded (`e.excluded`). See
   * `docs/design/MIXIN-SCOPING-AND-LOOKUP-MEMO.md` §4.
   */
  declMapMemo: Map<object, DeclMap> | null | undefined;

  /**
   * The frame each body a map read reads in this activation evaluates its
   * members in, by body ({@link mapBodyFrame}): one per body and activation,
   * whatever is excluded, so a member is one binding in one frame however many
   * reads build the map.
   */
  mapBodyFrames: Map<object, Frame> | undefined;
}

/**
 * Builds a frame. Every frame comes from here, so every frame has the same
 * fields in the same order. A caller sets any other field on the result; that
 * is a store to a field the frame already has, not a new shape.
 */
export function makeFrame(
  parent: Frame | null,
  statements: Statement[] | null | undefined,
  mixins: Map<string, MixinDefinition[]> | null,
  declIndex: DeclIndex | null,
  cells: Map<string, BindingCell> | null
): Frame {
  return {
    parent,
    bornAt: nextBindingOrder(),
    callDepth: parent === null ? 0 : parent.callDepth,
    fallback: undefined,
    callerFallback: undefined,
    statements,
    sourceOwner: undefined,
    importScope: undefined,
    extendPlacement: undefined,
    mixinSplice: undefined,
    mixins,
    declIndex,
    cells,
    reassign: null,
    fnScope: undefined,
    fnScopeVersion: undefined,
    outputOf: undefined,
    outputPrelude: undefined,
    importContext: undefined,
    propertyTimeline: undefined,
    rulePlacements: undefined,
    orderedMixins: undefined,
    pathHeads: undefined,
    headWatchers: null,
    activation: null
  };
}

/**
 * Makes `frame`, the body of a call evaluated in `caller`, `depth` calls deep,
 * with `caller` as its fallback when it is not already its parent. Returns `frame`.
 */
function calledFrom(frame: Frame, caller: Frame | null, depth: number): Frame {
  frame.callDepth = depth;
  if (caller !== null && frame.parent !== caller) {
    frame.fallback = caller;
    frame.callerFallback = true;
  }
  return frame;
}

/** The frame's {@link FrameActivation}, built on first use. */
export function activationOf(frame: Frame): FrameActivation {
  return frame.activation ??= {
    leaked: undefined,
    passedOn: undefined,
    publishedRules: undefined,
    mixinHomes: undefined,
    bindingValueFrames: undefined,
    mixinUrlBindings: undefined,
    mixinValueBindings: undefined,
    detachedBindings: undefined,
    fns: undefined,
    moduleFns: undefined,
    selectedIfBodies: undefined,
    preselectedIfs: undefined,
    selectedDeclIndex: undefined,
    importedRules: undefined,
    importedRuleSites: undefined,
    importedCallables: undefined,
    importedCallableSites: undefined,
    factRanks: undefined,
    publishedMixinEvents: undefined,
    importedControlFlow: undefined,
    mixinDefinitionMeta: undefined,
    rulesets: undefined,
    statementIndex: undefined,
    declMapMemo: undefined,
    mapBodyFrames: undefined
  };
}

function sourceOwnerForBody(rules: object, frame: Frame, e: Lane): object | null {
  return e.s.context?.sourceOwnerForBody?.(rules) ?? frame.sourceOwner ?? null;
}

/**
 * The document a definition is written in, for a body that runs later, from
 * wherever it is called: the document that recorded it (a root definition),
 * else the one whose scope `home` (the frame it was found in) belongs to. Its
 * math then answers its own document's policy (DESIGN-DECISIONS C19), whichever
 * document calls it.
 */
function definitionOwner(rules: object, home: Frame, e: Lane): object | null {
  return e.s.context?.bodyOwner(rules) ?? frameOwner(home, e);
}

/**
 * The document a frame's scope belongs to: the nearest frame up the chain whose
 * body a document recorded, or that recorded its owner when it was built; else
 * the active document.
 */
function frameOwner(home: Frame | null, e: Lane): object | null {
  const context = e.s.context;
  for (let f: Frame | null = home; f; f = f.parent) {
    const owner = f.statements ? context?.bodyOwner(f.statements) ?? f.sourceOwner : f.sourceOwner;
    if (owner) {
      return owner;
    }
  }
  return context?.currentSourceOwner() ?? null;
}

function withSourceOwner<T>(e: Lane, owner: object | null | undefined, run: () => T): T;
function withSourceOwner<T>(e: Lane, owner: object | null | undefined, run: () => Promise<T>): Promise<T>;
function withSourceOwner<T>(e: Lane, owner: object | null | undefined, run: () => T | Promise<T>): T | Promise<T>;
function withSourceOwner<T>(e: Lane, owner: object | null | undefined, run: () => T | Promise<T>): T | Promise<T> {
  const context = e.s.context;
  if (!context?.withSourceOwner) {
    return run();
  }

  /* The overwhelmingly common case needs no Context option recomputation. */
  if (owner === context.documentContext) {
    return run();
  }

  /* Context owns resolver/plugin identity; the same document identity now
   * restores its parser-owned trivia for output deferred beyond expansion. */
  if (!(owner instanceof DocumentContext)) {
    return context.withSourceOwner(owner, run);
  }
  const scoped = changesPolicy(e, owner) ? () => withPolicy(e, owner, run) : run;
  const trivia = documentTriviaOf(owner);
  if (trivia === e.s.trivia) {
    return context.withSourceOwner(owner, scoped);
  }
  return withTrivia(e, trivia, () => context.withSourceOwner(owner, scoped));
}

/** Whether `owner` is a document other than the active one, so output it authored must re-enter it. */
function ownerDiffers(owner: object | null | undefined, e: Lane): boolean {
  const context = e.s.context;
  return owner !== null && owner !== undefined && context !== undefined && owner !== context.documentContext;
}

/** Each resolved policy's `modes`, pretty and compressed, so a document switch allocates once. */
const policyModes = new WeakMap<Readonly<ResolvedOptions>, readonly [EvalModes, EvalModes]>();

function modesOf(policy: Readonly<ResolvedOptions>, compress: boolean): EvalModes {
  let modes = policyModes.get(policy);
  if (modes === undefined) {
    modes = [{ ...policy, compress: false }, { ...policy, compress: true }];
    policyModes.set(policy, modes);
  }
  return modes[compress ? 1 : 0];
}

/**
 * Whether entering `owner` changes how `e` evaluates: its policy or its
 * evaluator (its own plugin's, when it has one) differs. Documents that resolve
 * to the same values share one policy object, so this is two pointer compares,
 * false in a single-policy render.
 */
function changesPolicy(e: Lane, owner: DocumentContext): boolean {
  return e.policy !== undefined && (owner.options !== e.policy || (owner.plugin?.valueEvaluator ?? e.ev) !== e.ev);
}

/**
 * Evaluate `run` under one document's policy (DESIGN-DECISIONS C19): math
 * written in a file answers that file's own settings and calls its language's
 * functions, so `modes`, `allowCallerScope` and the evaluator follow the
 * source owner into an imported document, a definition written in another
 * file, or a variable's value.
 */
function withPolicy<T>(e: Lane, owner: DocumentContext, run: () => T): T;
function withPolicy<T>(e: Lane, owner: DocumentContext, run: () => T | Promise<T>): T | Promise<T> {
  const previous = e.policy;
  const modes = e.modes;
  const allowCallerScope = e.allowCallerScope;
  const ev = e.ev;
  enterPolicy(e, owner);
  const restore = (): void => {
    e.policy = previous;
    e.modes = modes;
    e.allowCallerScope = allowCallerScope;
    e.ev = ev;
  };
  try {
    const result = run();
    if (isThenable(result)) {
      return result.finally(restore);
    }
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

/** Point `e` at `owner`'s policy and evaluator ({@link withPolicy}). */
function enterPolicy(e: Lane, owner: DocumentContext): void {
  const policy = owner.options;
  e.ev = owner.plugin?.valueEvaluator ?? e.ev;
  e.policy = policy;
  e.modes = modesOf(policy, e.modes.compress === true);
  e.allowCallerScope = policy.allowCallerScope;
}

/** Enter a loaded document through its driver scope, `e`'s policy following the Context into it. */
function inDocument(
  e: Lane,
  within: ImportDocumentTree['withinDocument'],
  emit: () => MaybePromise<void>
): MaybePromise<void> {
  if (within === undefined) {
    return emit();
  }
  return within(() => {
    const owner = e.s.context?.documentContext;
    return owner instanceof DocumentContext && changesPolicy(e, owner) ? withPolicy(e, owner, emit) : emit();
  });
}

function bindDetached(frame: Frame, value: Binding, lexicalFrame: Frame, sourceOwner: object | null): void {
  if (!isValueBlockBinding(value)) {
    return;
  }
  (activationOf(frame).detachedBindings ??= new Map()).set(value, { lexicalFrame, sourceOwner });
}

function isValueBlockBinding(value: Binding): value is ValueBlock {
  return 'type' in value && isValueBlock(value);
}

function detachedBinding(frame: Frame | null, value: Binding): DetachedBinding | undefined {
  if (!isValueBlockBinding(value)) {
    return undefined;
  }
  let fallback: Frame | null | undefined;
  for (let current = frame; current; current = current.parent) {
    const hit = current.activation?.detachedBindings?.get(value);
    if (hit) {
      return hit;
    }
    if (current.fallback && !fallback) {
      fallback = current.fallback;
    }
  }
  return fallback ? detachedBinding(fallback, value) : undefined;
}

/** Add already-resolved functions to one lexical frame. */
function addScopedFns(frame: Frame, fns: readonly Fn[], e: Lane): void {
  if (fns.length === 0) {
    return;
  }
  e.s.fnScopeVersion = (e.s.fnScopeVersion ?? 0) + 1;
  const map = activationOf(frame).fns ??= new Map();
  const names = e.s.scopedFunctionNames ??= new Set();
  for (const fn of fns) {
    const name = fn.name.toLowerCase();
    map.set(name, fn);
    names.add(name);
  }
  frame.fnScope = frame;
  frame.fnScopeVersion = e.s.fnScopeVersion;
}

/** Root-only configured functions; typed `Plugin` facts are prepared per body below. */
function globalScopedFns(host: PluginHost | undefined): Map<string, Fn> | null {
  if (!host?.globalFns?.length) {
    return null;
  }
  const fns = new Map<string, Fn>();
  for (const fn of host.globalFns) {
    fns.set(fn.name.toLowerCase(), fn);
  }
  return fns;
}

/** The render-local name gate: only these calls can require a lexical lookup. */
function scopedFunctionNames(fns: ReadonlyMap<string, Fn> | null): Set<string> | undefined {
  return fns === null ? undefined : new Set(fns.keys());
}

function addModuleFunction(frame: Frame, fn: Fn, e: Lane): void {
  (activationOf(frame).moduleFns ??= new Map()).set(fn.name.toLowerCase(), fn);
  if (e.s.context?.sourceContext?.plugin?.sassModuleMembers === true) {
    addScopedFns(frame, [fn], e);
    (e.s.moduleFns ??= new Set()).add(fn);
  }
}

function lookupModuleFunction(frame: Frame | null, lowerName: string): Fn | undefined {
  for (let current = frame; current; current = current.parent) {
    const fn = current.activation?.moduleFns?.get(lowerName);
    if (fn !== undefined) {
      return fn;
    }
  }
  return undefined;
}

function bindModuleValue(frame: Frame, name: string, value: unknown, e: Lane): ValueSlot {
  const binding = moduleAstValue(value, name);
  const declaration = variableDeclaration(name, binding, { mode: 'declare' });
  publishImportedVariableDeclaration(frame, declaration);
  activateVariableDeclaration(declaration, frame, e);
  return binding;
}

function bindModuleCallable(
  frame: Frame,
  name: string,
  value: ModuleCallable | Fn,
  e: Lane,
  origin: FnOrigin
): void {
  const fn = bindModuleFunction(value, name, origin);
  addModuleFunction(frame, fn, e);

  /*
   * A callable import is also a real lexical `$name` binding, so ordinary
   * shadowing decides whether `$name(...)` still reaches this function. The
   * value is an inert marker whose identity is meaningful only to the sparse
   * render-local module-reference map.
   */
  const marker = keyword(`$${name}`);
  const declaration = variableDeclaration(name, marker, { mode: 'declare' });
  publishImportedVariableDeclaration(frame, declaration);
  activateVariableDeclaration(declaration, frame, e);
  (e.s.moduleReferenceValues ??= new Map()).set(marker, name.toLowerCase());
}

function bindModuleNamespace(
  node: ModuleImport,
  module: Readonly<Record<string, unknown>>,
  namespace: string,
  frame: Frame,
  e: Lane
): void {
  const values: Record<string, unknown> = {};
  for (const [name, value] of moduleMembers(module)) {
    if (isModuleCallable(value)) {
      addModuleFunction(frame, bindModuleFunction(value, `${namespace}.${moduleMemberName(name, value)}`, { module: node.path.value, name }), e);
    } else {
      values[name] = value;
    }
  }
  const binding = bindModuleValue(frame, namespace, values, e);
  if (!isValueSlotArray(binding)) {
    (e.s.moduleReferenceValues ??= new Map()).set(binding, null);
    recordNamespace(e.s, binding, node, module);
  }
}

function bindModuleImport(
  node: ModuleImport,
  module: Readonly<Record<string, unknown>>,
  frame: Frame,
  e: Lane
): void {
  if (node.mode === 'use') {
    const namespace = node.namespace ?? deriveModuleNamespace(node.path.value);
    if (namespace === null) {
      throw new TypeError(`@-use "${node.path.value}" cannot derive a namespace; add an explicit "as <name>".`);
    }
    if (namespace === '*') {
      for (const [name, value] of moduleMembers(module)) {
        if (isModuleCallable(value)) {
          bindModuleCallable(frame, name, value, e, { module: node.path.value, name });
        } else {
          bindModuleValue(frame, name, value, e);
        }
      }
      return;
    }
    bindModuleNamespace(node, module, namespace, frame, e);
    return;
  }

  if (node.namespace !== null) {
    bindModuleNamespace(node, module, node.namespace, frame, e);
  }
  if (node.defaultImport !== null) {
    const value = requireModuleMember(module, 'default');
    if (isModuleCallable(value)) {
      bindModuleCallable(frame, node.defaultImport, value, e, { module: node.path.value, name: 'default' });
    } else {
      bindModuleValue(frame, node.defaultImport, value, e);
    }
  }
  for (const specifier of node.imports) {
    const value = requireModuleMember(module, specifier.name);
    const localName = specifier.alias ?? specifier.name;
    if (isModuleCallable(value)) {
      bindModuleCallable(frame, localName, value, e, { module: node.path.value, name: specifier.name });
    } else {
      bindModuleValue(frame, localName, value, e);
    }
  }
}

/**
 * Activate module bindings and plugin dependencies in one scan of exactly one lexical
 * body before evaluating it. This deliberately scans only direct statements
 * (historic Less evaluates dependencies before the rest of that same Ruleset),
 * never descends, and never recovers source syntax.
 */
function activateBodyDependencies(
  statements: readonly Statement[],
  frame: Frame,
  e: Lane,
  bindModules = true
): MaybePromise<void> {
  const context = e.s.context;
  const load = e.pluginHost?.loadPlugin;
  const plannedModules = bindModules ? e.s.plannedModuleImports : null;
  const hasPendingPlannedModule = bindModules
    && e.s.pendingPlannedModuleImports !== undefined
    && e.s.pendingPlannedModuleImports > 0;
  const mayLoadUnplannedModule = bindModules
    && !e.s.preparedImportsOwnedByCaller
    && context !== undefined;
  if (!hasPendingPlannedModule && !mayLoadUnplannedModule && !load) {
    return;
  }
  const run = (start: number): MaybePromise<void> => {
    for (let index = start; index < statements.length; index++) {
      const statement = statements[index]!;
      if (statement.type === 'ModuleImport') {
        if (!bindModules) {
          continue;
        }
        const prepared = plannedModules?.get(statement);
        if (prepared !== undefined) {
          bindModuleImport(statement, prepared, frame, e);
          if (e.s.preparedImportsOwnedByCaller) {
            e.s.pendingPlannedModuleImports!--;
          }
          continue;
        }
        if (!mayLoadUnplannedModule) {
          continue;
        }
        return context.getModule(statement.path.value).catch(moduleLoadFailed(statement, e)).then(({ module }) => {
          plannedModules?.set(statement, module);
          bindModuleImport(statement, module, frame, e);
          return run(index + 1);
        });
      }
      if (statement.type !== 'Plugin' || !load) {
        continue;
      }
      const targetString = statement.target.type === 'Url' ? statement.target.value : statement.target;
      const specifier = targetString.type === 'Quoted'
        ? quotedContentSync(targetString, frame, e)
        : evalBytesSync(statement.target, frame, e);
      const options = statement.options === null ? null : evalBytesSync(statement.options, frame, e);
      const deprecation = Deprecation.fromId('less-plugin') ?? Deprecation.userAuthored;
      e.s.context?.warnAtNode(
        'eval/deprecated',
        'eval',
        statement,
        {
          what: 'Less @plugin',
          use: '@use or @-use',
          deprecation
        },
        { code: `deprecation/${deprecation.id}` }
      );

      /*
       * A `@plugin` that cannot be resolved, or whose script throws while
       * installing, is a hard failure attributed to the `@plugin` statement —
       * never a silently skipped registration.
       */
      const failed = (error: unknown): never => {
        throw error instanceof JessError
          ? error.attributeTo(callSiteLocation(statement, e.s))
          : ERR.pluginLoadFailed({
              node: statement,
              ...callSiteLocation(statement, e.s),
              meta: {
                specifier,
                reason: error instanceof JessError
                  ? error.message
                  : error instanceof Error
                    ? error.message
                    : String(error)
              }
            });
      };
      let loaded: MaybePromise<readonly Fn[]>;
      try {
        loaded = load({ specifier, options });
      } catch (error) {
        return failed(error);
      }
      if (isThenable(loaded)) {
        return loaded.then((fns) => {
          addScopedFns(frame, fns, e);
          return run(index + 1);
        }, failed);
      }
      addScopedFns(frame, loaded, e);
    }
  };
  return run(0);
}

export interface FnScopeCacheState {
  fnScopeVersion?: number;
}

function nearestFnScope(frame: Frame | null, state?: FnScopeCacheState): Frame | null {
  if (!frame) {
    return null;
  }
  const version = state?.fnScopeVersion ?? 0;
  if (frame.fnScopeVersion === version) {
    return frame.fnScope ?? null;
  }
  for (let current: Frame | null = frame; current; current = current.parent) {
    if (current.activation?.fns?.size) {
      frame.fnScope = current;
      frame.fnScopeVersion = version;
      return current;
    }
    if (current.fnScopeVersion === version) {
      frame.fnScope = current.fnScope ?? null;
      frame.fnScopeVersion = version;
      return frame.fnScope ?? null;
    }
  }
  frame.fnScope = null;
  frame.fnScopeVersion = version;
  return null;
}

/**
 * Resolve one lower-cased name through frames that actually own function
 * registrations. A candidate frame that has functions but not this name is
 * skipped; only the nearest matching entry wins.
 */
export function lookupScopedFn(frame: Frame | null, lowerName: string, state?: FnScopeCacheState): Fn | undefined {
  for (let f = nearestFnScope(frame, state); f; f = nearestFnScope(f.parent, state)) {
    const hit = f.activation!.fns!.get(lowerName);
    if (hit) {
      return hit;
    }
  }
  return undefined;
}

/**
 * [plugin/P1] Build the legacy {@link FnScope} lazy view a direct consumer can
 * consult. The serializer resolves a name directly through {@link lookupScopedFn}
 * and does not allocate this view on its hot path.
 */
export function makeFnScope(frame: Frame | null, state?: FnScopeCacheState): FnScope {
  return {
    lookup: (name: string): Fn | undefined => lookupScopedFn(frame, name.toLowerCase(), state)
  };
}

// [guards] collect ALL definitions per name (overloaded dispatch), not last-wins.
function collectMixins(statements: Statement[]): Map<string, MixinDefinition[]> | null {
  let map: Map<string, MixinDefinition[]> | null = null;
  for (const s of statements) {
    if (s.type === 'MixinDefinition') {
      const list = (map ??= new Map()).get(s.name);
      if (list) {
        list.push(s);
      } else {
        map.set(s.name, [s]);
      }
    }
  }
  return map;
}

/**
 * Collect immutable, source-ordered declaration facts. Scoped reads walk the
 * resulting stacks lazily and backward; live reads never consult this index.
 */
function collectDeclIndex(
  statements: Statement[],
  params: Map<string, Binding> | null = null,
  cells: ReadonlyMap<string, BindingCell> | null = null
): DeclIndex | null {
  const byName = new Map<string, VariableDeclaration[]>();
  if (params) {
    for (const [name, value] of params) {
      const stack = byName.get(name);
      const declaration = cells?.get(name)?.declaration
        ?? variableDeclaration(name, value, { mode: 'declare' });
      if (stack) {
        stack.push(declaration);
      } else {
        byName.set(name, [declaration]);
      }
    }
  }
  let controlFlow = false;
  for (const s of statements) {
    if (s.type === 'VariableDeclaration') {
      const stack = byName.get(s.name);
      if (stack) {
        stack.push(s);
      } else {
        byName.set(s.name, [s]);
      }
    } else if (s.type === 'If' || s.type === 'While') {
      controlFlow = true;
    }
  }
  return byName.size === 0 && !controlFlow ? null : { byName, controlFlow };
}

/**
 * Augment this frame's ordinary declaration index with the control-flow bodies
 * selected by this activation. The ordinary stacks are already in source-fold
 * order — parameter cells first, then authored declarations with each imported
 * fact spliced at its `@import` (N10) — so a body's declarations are spliced into
 * that order at the position of the `$if`/`$while` that holds them, never
 * appended after a prefix of everything that is not a direct statement. The
 * result becomes the frame's selected index, a scoped write ({@link scopedWrite}).
 */
function selectDeclIndex(frame: Frame, selected: ReadonlyMap<If, Statement[]>): void {
  const byName = new Map<string, VariableDeclaration[]>();
  if (frame.declIndex) {
    for (const [name, stack] of frame.declIndex.byName) {
      byName.set(name, stack.slice());
    }
  }

  /*
   * The position of an entry already in a stack, or `undefined` when it has
   * none to compare: a parameter cell, an unranked import, or a declaration this
   * pass spliced in from an EARLIER control block. Each of those sits at or
   * before the block being placed, so it stops the backward walk.
   */
  const positionOf = (declaration: VariableDeclaration): SourceRank | null =>
    frame.activation?.factRanks?.get(declaration) ?? importSiteRank(frame, declaration);
  const place = (declaration: VariableDeclaration, at: SourceRank): void => {
    const stack = byName.get(declaration.name);
    if (!stack) {
      byName.set(declaration.name, [declaration]);
      return;
    }
    let slot = stack.length;
    while (slot > 0) {
      const previous = positionOf(stack[slot - 1]!);
      if (previous === null || compareSourceRanks(previous, at) <= 0) {
        break;
      }
      slot--;
    }
    stack.splice(slot, 0, declaration);
  };
  const visit = (rules: readonly Statement[], at: SourceRank): void => {
    for (const statement of rules) {
      if (statement.type === 'VariableDeclaration') {
        place(statement, at);
      } else if (statement.type === 'If') {
        const branch = selected.get(statement);
        if (branch) {
          visit(branch, at);
        }
      } else if (statement.type === 'While') {
        /*
         * Unconditional, unlike an `$if` arm: a `$while` has exactly one body and
         * no alternative to select, so its declarations belong to this index the
         * moment the loop is reachable. This is what makes `$i: $i - 1` inside the
         * body a REASSIGNMENT of the containing `$i` rather than a self-reference
         * — without it the body's own declaration is invisible here and the
         * recursion guard fires on the first iteration.
         */
        visit(statement.rules, at);
      }
    }
  };
  for (const { node, rank } of controlFlowOf(frame)) {
    visit([node], rank);
  }
  scopedWrite(frame);
  activationOf(frame).selectedDeclIndex = byName.size === 0 ? null : { byName, controlFlow: true };
}

/** Seed one activation's live cells from mixin/function parameters.
 * A call-valued argument keeps its caller on the existing `valueFrame` slot;
 * constructing the complete cell here avoids a later hidden-class transition. */
function cellsForParams(
  params: Map<string, Binding> | null,
  valueFrames?: ReadonlyMap<string, Frame>,
  mixinCallFrame?: Frame,
  forBinding?: For['binding'],
  collectionEntry?: ValueCollectionEntry,
  destructured: readonly ValueGroup[] | null = null,
  evaluatedItem: ValueGroup | null = null
): Map<string, BindingCell> | null {
  if (!params) {
    return null;
  }
  const cells = new Map<string, BindingCell>();
  let parameterIndex = 0;
  for (const [name, value] of params) {
    const declaration = variableDeclaration(name, value, { mode: 'declare' });
    const valueFrame = valueFrames?.get(name)
      ?? (!isValueSlotArray(value) && (value.type === 'MixinCall' || isValueBlock(value)) ? mixinCallFrame : undefined);
    if (valueFrame !== undefined && !isValueSlotArray(value) && value.type === 'MixinCall') {
      holdArgumentFrame(params.get('arguments'), value, valueFrame);
    }
    let evaluated: ValueGroup | null = null;
    if (forBinding !== undefined && (collectionEntry !== undefined || evaluatedItem !== null)) {
      if (forBinding.kind === 'single') {
        evaluated = collectionEntry?.value ?? evaluatedItem;
      } else if (forBinding.kind === 'comma') {
        evaluated = parameterIndex === 0
          ? collectionEntry?.value ?? evaluatedItem
          : parameterIndex === 1 ? collectionEntry?.key ?? null : null;
      } else if (forBinding.kind === 'bracket') {
        evaluated = parameterIndex === 0
          ? collectionEntry?.key ?? null
          : collectionEntry?.value ?? evaluatedItem;
      } else {
        evaluated = destructured?.[parameterIndex] ?? null;
      }
    }
    cells.set(name, {
      declaration,
      value,
      valueFrame: valueFrame ?? null,
      evaluated,
      prev: null,
      at: nextBindingOrder(),
      owner: null,
      read: null,
      readsSelf: null
    });
    parameterIndex += 1;
  }
  return cells;
}

/*
 * collect the rulesets defined directly in a scope, keyed by own-local
 * selector string (namespace-path descent). Built lazily on first path lookup.
 */
function collectRulesets(statements: readonly Statement[]): Map<string, Ruleset[]> | null {
  let map: Map<string, Ruleset[]> | null = null;
  const add = (key: string, s: Ruleset): void => {
    const list = (map ??= new Map()).get(key);
    if (list) {
      if (!list.includes(s)) {
        list.push(s);
      }
    } else {
      map.set(key, [s]);
    }
  };
  for (const s of statements) {
    if (s.type === 'Ruleset') {
      for (const c of s.selector.selectors) {
        const key = selectorBranchCanonical(c);
        add(key, s);

        /*
         * A leading combinator (`#theme { > .mixin {} }` → key `> .mixin`) is a
         * child-descent placement; a namespace-accessor call (`#theme > .mixin()`)
         * dispatches by the bare own-local selector, so also key the stripped form.
         */
        const stripped = key.replace(/^[>+~]\s*/u, '');
        if (stripped !== key) {
          add(stripped, s);
        }
      }
    }
  }
  return map;
}

/**
 * [import-fold] One frame's published import facts merged with its authored
 * statements in source-fold order, for the one reader that needs an ARRAY
 * ({@link collectRulesets} consumes a statement list, and did already before ranks
 * existed). `published` is kept site-ascending by {@link insertRankedFact} and
 * `statements` is index-ordered, so two cursors merge them in
 * O(published + statements) INTEGER comparisons — no sort, no comparator closure,
 * and no Map on the path. Its only caller memoizes it in {@link FrameActivation.rulesets},
 * which the next publication drops: it runs once per publication EPOCH, not once,
 * so linear is the requirement, not a nicety.
 */
function factsInSourceOrder(
  published: readonly Statement[] | null | undefined,
  sites: readonly number[] | null | undefined,
  statements: readonly Statement[]
): readonly Statement[] {
  if (!published?.length || !sites) {
    return statements;
  }
  const merged: Statement[] = [];
  let next = 0;
  for (const [index, statement] of statements.entries()) {
    while (next < published.length && sites[next]! < index) {
      merged.push(published[next++]!);
    }
    merged.push(statement);
  }
  merged.push(...published.slice(next));
  return merged;
}

function frameRulesets(frame: Frame): Map<string, Ruleset[]> | null {
  const memo = frame.activation?.rulesets;
  if (memo !== undefined) {
    return memo;
  }
  const built = collectRulesets(
    factsInSourceOrder(frame.activation?.importedRules, frame.activation?.importedRuleSites, frame.statements ?? [])
  );
  activationOf(frame).rulesets = built;
  return built;
}

/**
 * [guards] Source-ordered candidate set for `name` within ONE frame: explicit
 * parametric `MixinDefinition`s AND paren-less rulesets callable as zero-arg mixins,
 * INTERLEAVED in authored order. Less expands every matching body in definition
 * order, and a braceless `.m {…}` sits at its source position AMONG the `.m(…)`
 * overloads — not lumped after all of them (the bug the old `[...defs, ...rules]`
 * concat produced). A frame with no `statements` list (e.g. a decl-map closure)
 * has no rule-mixins and falls back to its explicit-def map.
 */
/**
 * [dedup] Build (once, cached) a frame's source-ordered candidate map: for every
 * name, its parametric `MixinDefinition`s and paren-less ruleset-mixins in the order they
 * were authored. One O(statements) pass — the same cost class as
 * {@link collectMixins} / {@link collectRulesets} — so per-call lookup stays O(1)
 * (a map `get`), not a per-call statement walk.
 */
function orderedMixinsForStatements(
  statements: Statement[],
  f: Frame,
  e: Lane
): MaybePromise<OrderedMixinIndex | null> {
  const byName = new Map<string, OrderedMixinCandidate[]>();
  const add = (name: string, definition: MixinDefinition, rank: SourceRank): void => {
    const list = byName.get(name);
    const candidate = { definition, rank };
    if (list) {
      list.push(candidate);
    } else {
      byName.set(name, [candidate]);
    }
  };

  /*
   * Reused across statements: the key buffer never escapes `addRuleKeys`, so the
   * all-static index build allocates nothing per rule.
   */
  const scratchKeys: string[] = [];

  /*
   * The names this rule answers to as a zero-arg mixin: each selector's canonical
   * form plus its leading-combinator-stripped form (mirrors the keys
   * `collectRulesets` builds). Collect UNIQUE keys first so a rule with two
   * selectors that canonicalize alike adds ONE candidate, not two.
   * [mixin-interp] an INTERPOLATED selector (`.@{name}`) keys under its RESOLVED
   * name in this frame (`.@{a1}` with `@a1: foo` answers to `.foo()`), so a call
   * dispatches on the concrete name the parser could not know statically.
   */
  const addRuleKeys = (rule: Ruleset, index: number, resolvedKeys: readonly string[]): void => {
    let keys: Set<string> | null = null;
    for (const key of resolvedKeys) {
      (keys ??= new Set<string>()).add(key);
      const stripped = key.replace(/^[>+~]\s*/u, '');
      if (stripped !== key) {
        keys.add(stripped);
      }
    }
    if (!keys) {
      return;
    }
    for (const key of keys) {
      /*
       * one synthesized candidate per name, interleaved at the rule's source position.
       * [guards] a guarded ruleset called as a zero-arg mixin filters on its guard.
       */
      add(key, rulesetMixin(rule, key), [index]);
    }
  };

  /**
   * Statements are folded in SOURCE ORDER. That order is load-bearing: `add`
   * appends, and `frameCandidatesInOrder` consumes each list assuming it is
   * rank-sorted. A rule whose interpolated key must be awaited therefore
   * SUSPENDS the fold rather than deferring its own `add` past later statements,
   * which would silently invert dispatch order.
   */
  const run = (index: number): MaybePromise<void> => {
    for (; index < statements.length; index++) {
      const s = statements[index]!;
      if (s.type === 'MixinDefinition') {
        add(s.name, s, [index]);
        continue;
      }
      if (s.type !== 'Ruleset') {
        continue;
      }
      let interpolated = false;
      for (const c of s.selector.selectors) {
        if (selectorBranchHasInterp(c)) {
          interpolated = true;
          break;
        }
      }
      if (!interpolated) {
        scratchKeys.length = 0;
        for (const c of s.selector.selectors) {
          scratchKeys.push(selectorBranchCanonical(c));
        }
        addRuleKeys(s, index, scratchKeys);
        continue;
      }

      /*
       * Only an interpolated selector can await, and only then does this rule
       * allocate: resolve its keys, then continue the fold from the next statement.
       */
      const parts = s.selector.selectors.map(c =>
        (selectorBranchHasInterp(c) ? mapMaybe(resolveSelectorBranch(c, f, e), oneText) : selectorBranchCanonical(c)));
      let pending = false;
      for (const part of parts) {
        if (isThenable(part)) {
          pending = true;
          break;
        }
      }
      if (pending) {
        const rule = s;
        const at = index;
        return Promise.all(parts).then((resolvedKeys) => {
          addRuleKeys(rule, at, resolvedKeys);
          return run(at + 1);
        });
      }
      scratchKeys.length = 0;
      for (const part of parts) {
        if (!isThenable(part)) {
          scratchKeys.push(part);
        }
      }
      addRuleKeys(s, index, scratchKeys);
    }
    return undefined;
  };

  return mapMaybe(run(0), () => (byName.size === 0 ? null : { byName }));
}

/**
 * The memoized per-frame index. `f.orderedMixins` only ever holds a SETTLED
 * index (or `null`) — never a promise — so the frame shape stays monomorphic and
 * every reader below keeps its existing synchronous contract.
 *
 * Building it can await only when a rule's selector key is interpolated from an
 * awaitable value. {@link ensureOrderedMixins} pre-warms the chain on the
 * awaitable lane before a lookup walk begins; reaching this function with an
 * unbuilt, awaitable index means the pre-warm did not cover this frame, which is
 * reported rather than guessed at.
 */
function frameOrderedMixins(f: Frame, e: Lane): OrderedMixinIndex | null {
  const memo = f.orderedMixins;
  if (memo !== undefined) {
    return memo;
  }
  const st = f.statements;
  if (!st) {
    return (f.orderedMixins = null);
  }
  const built = orderedMixinsForStatements(st, f, e);
  if (isThenable(built)) {
    void observed(built);
    throw ERR.asyncInSyncPosition({
      node: f.statements?.[0] ?? {},
      meta: { where: 'mixin-index build (an interpolated selector used as a mixin key)' }
    });
  }
  return (f.orderedMixins = built);
}

/**
 * Ensure a frame's index is built, on the awaitable lane. Folded INTO the lookup
 * walk (see {@link frameCandidatesInOrder}) rather than run as a separate
 * pre-pass: a separate pass duplicated the walk `lookupCandidates` performs
 * immediately afterwards, visited every frame's fallback where the lookup takes
 * only the nearest, and still covered nothing for the path-descent lane.
 *
 * After a frame's first build this is a single `!== undefined` check.
 */
function ensureFrameIndex(f: Frame, e: Lane): MaybePromise<void> {
  if (f.orderedMixins !== undefined) {
    return undefined;
  }
  const st = f.statements;
  if (!st) {
    f.orderedMixins = null;
    return undefined;
  }
  const built = orderedMixinsForStatements(st, f, e);
  if (isThenable(built)) {
    return built.then((index) => {
      f.orderedMixins = index;
    });
  }
  f.orderedMixins = built;
  return undefined;
}

function compareSourceRanks(a: SourceRank, b: SourceRank): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    if (a[i] !== b[i]) {
      return a[i]! - b[i]!;
    }
  }
  return a.length - b.length;
}

function frameMixinDefinitionMeta(frame: Frame): Map<MixinDefinition, MixinDefinitionMeta> {
  const existing = frame.activation?.mixinDefinitionMeta;
  if (existing) {
    return existing;
  }
  const meta = new Map<MixinDefinition, MixinDefinitionMeta>();
  const visit = (statement: Statement, at: SourceRank, selectedPath: readonly SelectedMixinPath[]): void => {
    if (statement.type === 'MixinDefinition') {
      meta.set(statement, { rank: at, selectedPath });
    } else if (statement.type === 'If') {
      for (const { rules } of statement.branches) {
        rules.forEach((child, index) => visit(child, [...at, index], [...selectedPath, { node: statement, rules }]));
      }
    }
  };
  frame.statements?.forEach((statement, index) => visit(statement, [index], []));
  for (const { node, rank } of frame.activation?.importedControlFlow ?? []) {
    visit(node, rank, []);
  }
  activationOf(frame).mixinDefinitionMeta = meta;
  return meta;
}

/**
 * This frame's direct `if()`/`$if`/`$while` statements in source-fold order: its own,
 * and those an `@import` folded in at that import's position.
 */
function controlFlowOf(frame: Frame): readonly RankedControlFlow[] {
  const all: RankedControlFlow[] = [...frame.activation?.importedControlFlow ?? []];
  frame.statements?.forEach((node, index) => {
    if (node.type === 'If' || node.type === 'While') {
      all.push({ node, rank: [index] });
    }
  });
  return all.sort((a, b) => compareSourceRanks(a.rank, b.rank));
}

/** Publish one definition only when execution reaches it through an active `$if` arm. */
function publishSelectedMixinDefinition(within: Frame, definition: MixinDefinition): void {
  const frame = importingFrame(within);
  const selected = frame.activation?.selectedIfBodies; // no selected arm: skip building the meta index
  if (!selected) {
    return;
  }
  const meta = frameMixinDefinitionMeta(frame).get(definition);
  if (!meta || meta.selectedPath.length === 0 || !meta.selectedPath.every(path => selected.get(path.node) === path.rules)) {
    return;
  }
  if (frame.activation?.publishedMixinEvents?.get(definition.name)?.some(c => c.definition === definition)) {
    return;
  }
  publishRankedMixinEvent(frame, definition, meta.rank);
}

/** File one published definition in this frame's rank-ordered event list. */
function publishRankedMixinEvent(frame: Frame, definition: MixinDefinition, rank: SourceRank): void {
  const events = activationOf(frame).publishedMixinEvents ??= new Map<string, OrderedMixinCandidate[]>();
  const candidate = { definition, rank };
  const list = events.get(definition.name);
  if (!list) {
    events.set(definition.name, [candidate]);
    return;
  }
  let index = list.length;
  while (index > 0 && compareSourceRanks(candidate.rank, list[index - 1]!.rank) < 0) {
    index--;
  }
  list.splice(index, 0, candidate);
}

/**
 * [import-fold] Authored position of each top-level statement. Built ONCE per
 * frame and ONLY for the callers that hold a statement but no cursor for it;
 * every ordered merge steps a cursor and never comes here.
 */
function frameStatementIndex(frame: Frame): Map<Statement, number> {
  const existing = frame.activation?.statementIndex;
  if (existing) {
    return existing;
  }
  const positions = new Map<Statement, number>();
  const statements = frame.statements;
  if (statements) {
    for (let index = 0; index < statements.length; index++) {
      const statement = statements[index]!;
      positions.set(statement, index);
      const wrapped = wrappedImport(statement);
      if (wrapped !== null) {
        positions.set(wrapped, index);
      }
    }
  }
  return (activationOf(frame).statementIndex = positions);
}

/**
 * [import-fold] The source-fold position of one `@import` that reached publication
 * WITHOUT its statement index in hand — the render-time path, which is entered
 * only for an import static planning did not already publish. Resolved from
 * {@link frameStatementIndex}, so repeated imports in one frame share a single
 * O(statements) pass instead of each scanning the body.
 *
 * An import with a media query sits where its wrapper does ({@link wrappedImport}).
 * `null` when the statement is not a direct member of this frame's body, as in a
 * control block; those facts keep publication order.
 */
function importSiteRank(frame: Frame, node: Statement): SourceRank | null {
  const at = frameStatementIndex(frame).get(node);
  return at === undefined ? null : [at];
}

/** [import-fold] The rank one imported fact takes in the importing frame: the
 *  `@import`'s own position extended by the fact's index in the imported
 *  document. `null` when the import site is unknown, which keeps the fact's
 *  historical publication order. Pure — the callers that must remember a rank
 *  store it themselves. */
function importedFactRank(site: SourceRank | null, index: number): SourceRank | null {
  return site === null ? null : [...site, index];
}

/**
 * [import-fold] Add one published fact to a SITE-ASCENDING list and record its
 * site in the parallel int array, so both ordered merges can two-cursor integers
 * instead of sorting or consulting a map. Publication normally runs in ascending
 * order (imports execute in source order, and one import's facts publish in
 * document order), which costs one integer comparison and a push; the backward walk
 * exists for the out-of-order cases — a deferred import retried after the body
 * walk, and an unranked fact, which belongs in the leading publication-order
 * prefix. Facts sharing a site keep publication order, which is their order in the
 * imported document. Publication-time work: no lookup reaches this.
 */
function insertRankedFact<T extends Statement>(list: T[], sites: number[], fact: T, site: number): void {
  let at = list.length;
  while (at > 0 && site < sites[at - 1]!) {
    at--;
  }
  if (at === list.length) {
    list.push(fact);
    sites.push(site);
    return;
  }
  list.splice(at, 0, fact);
  sites.splice(at, 0, site);
}

/** Publish an imported definition into the importing frame's existing lookup
 * map. Static planning exposes document-root facts before output evaluation;
 * lexical import execution still owns the imported document's body and CSS.
 * `rank` files it at its `@import`'s source position for dispatch ordering. */
function publishImportedMixinDefinition(
  frame: Frame,
  definition: MixinDefinition,
  recordCallable = true,
  rank: SourceRank | null = null
): void {
  const mixins = frame.mixins ??= new Map();
  const candidates = mixins.get(definition.name);
  if (candidates) {
    candidates.push(definition);
  } else {
    mixins.set(definition.name, [definition]);
  }
  if (recordCallable) {
    const facts = activationOf(frame);
    insertRankedFact(
      facts.importedCallables ??= [],
      facts.importedCallableSites ??= [],
      definition,
      rank?.[0] ?? UNRANKED_SITE
    );
    addPathHeads(frame.pathHeads, definition, frame);
  }

  /*
   * `frameCandidatesInOrder` merges ranked events into the authored candidate
   * list and then appends only the `mixins` entries it has not already placed,
   * so this is a POSITION for the same definition, never a second candidate.
   */
  if (rank !== null && !frame.activation?.publishedMixinEvents?.get(definition.name)?.some(c => c.definition === definition)) {
    publishRankedMixinEvent(frame, definition, rank);
  }
}

/** Publish an imported declaration into the current frame's existing scoped
 * index. `rank` splices it at its `@import`'s source position, so a later local
 * declaration of the same name still wins the backward scoped read.
 *
 * KNOWN LIMIT, `(multiple)` only: {@link FrameActivation.factRanks} is keyed by the
 * declaration NODE, so importing one document `(multiple)` times into the same
 * frame leaves every occurrence remembered at the LAST site. Each occurrence is
 * still spliced at its own correct position when it is published, and occurrences
 * of one document keep their relative order, so this is observable only when a
 * `(multiple)`-imported NAME collides with a local declaration written BETWEEN two
 * of those imports. Both directions were already wrong before ranks existed. A
 * per-occurrence fix needs a rank slot per stack entry (the site-array shape the
 * ordered merges use), which is a wider change than this one. */
function publishImportedVariableDeclaration(
  frame: Frame,
  declaration: VariableDeclaration,
  rank: SourceRank | null = null
): void {
  scopedWrite(frame);
  const index = frame.declIndex ??= { byName: new Map(), controlFlow: false };
  const declarations = index.byName.get(declaration.name);

  /* A stack's first entry needs a rank only to be placed against a `$if`/`$while` body. */
  if (rank !== null && (declarations !== undefined || index.controlFlow)) {
    (activationOf(frame).factRanks ??= new Map()).set(declaration, rank);
  }
  if (!declarations) {
    index.byName.set(declaration.name, [declaration]);
  } else if (rank === null) {
    declarations.push(declaration);
  } else {
    /*
     * The stack is already rank-sorted (authored declarations in source order,
     * earlier imports spliced at their own positions), so one backward walk finds
     * the slot. An entry with no position at all is a parameter cell, which stops
     * the walk: it belongs ahead of every body fact.
     */
    let at = declarations.length;
    while (at > 0) {
      const previous = declarations[at - 1]!;
      const publishedRank = frame.activation?.factRanks?.get(previous);
      if (publishedRank !== undefined) {
        if (compareSourceRanks(rank, publishedRank) >= 0) {
          break;
        }
      } else {
        const authoredAt = frameStatementIndex(frame).get(previous);
        if (authoredAt === undefined || compareSourceRanks(rank, [authoredAt]) >= 0) {
          break;
        }
      }
      at--;
    }
    declarations.splice(at, 0, declaration);
  }

  /*
   * A frame that has already selected its control-flow bodies reads the stacks
   * rebuilt around them, so the new fact must join those too. They are rebuilt
   * once, at the next scoped read ({@link selectControlFlow}), never once per
   * published fact: an `@import` publishes a whole document. Only a frame with
   * a direct `$if`/`if()`/`$while` ever has a selection.
   */
  if (frame.activation?.selectedDeclIndex !== undefined) {
    frame.activation.selectedDeclIndex = undefined;
  }
}

/** Publish an imported root ruleset for namespace-path descent. `rank` places it
 * among the importing document's own facts: its SITE is recorded per list entry, so
 * one document imported `(multiple)` times contributes one correctly-placed entry
 * per occurrence. */
function publishImportedRuleset(frame: Frame, rule: Ruleset, rank: SourceRank | null = null): void {
  const site = rank?.[0] ?? UNRANKED_SITE;
  const facts = activationOf(frame);
  insertRankedFact(facts.importedRules ??= [], facts.importedRuleSites ??= [], rule, site);
  insertRankedFact(facts.importedCallables ??= [], facts.importedCallableSites ??= [], rule, site);
  addPathHeads(frame.pathHeads, rule, frame);

  /*
   * It may have been materialized before this import; rebuild lazily with the
   * newly published fact in source-fold position on the next namespace lookup.
   * Namespace descent needs no such invalidation: it two-cursors the published
   * list live.
   */
  if (frame.activation !== null) {
    frame.activation.rulesets = undefined;
  }
}

/**
 * Fold an imported sheet's top-level `if()`/`$if`/`$while` into the importing frame, so
 * what it declares is declared there, as its own would be ({@link preselectControlFlow}).
 */
function publishImportedControlFlow(frame: Frame, node: If | While, rank: SourceRank): void {
  scopedWrite(frame);
  frame.declIndex = frame.declIndex ? { byName: frame.declIndex.byName, controlFlow: true } : collectDeclIndex([node]);
  const facts = activationOf(frame);
  (facts.importedControlFlow ??= []).push({ node, rank });
  facts.mixinDefinitionMeta = undefined;
  facts.selectedDeclIndex = undefined;
}

/** Claim one render-local import fact. Canonical statement identity makes repeated
 * `(multiple)` document occurrences publish definitions once while their bodies
 * and CSS still execute at every authored splice. */
function claimPrepublishedImportFact(e: Emit, statement: Statement): boolean {
  const facts = e.prepublishedImportFacts ??= new Set();
  return !facts.has(statement) && facts.add(statement) === facts;
}

/** Claim one `@import` whose facts the planner publishes into a `@compose` module's activation. */
function claimModulePrepublishedImport(e: Emit, activation: Frame, statement: StyleImport): boolean {
  const byFrame = e.prepublishedModuleImports ??= new Map();
  const claimed = byFrame.get(activation);
  if (claimed === undefined) {
    byFrame.set(activation, new Set([statement]));
    return true;
  }
  if (claimed.has(statement)) {
    return false;
  }
  claimed.add(statement);
  return true;
}

/** Publish one imported document's direct lookup facts without executing or
 * copying its body. Static planning and lexical emission share this owner so a
 * definition is never classified through two different paths.
 *
 * `site` is the `@import`'s own {@link SourceRank} in `frame`. Every fact is
 * filed at `site` + its index in the imported document, which is what makes
 * `@import` a SOURCE FOLD rather than an append: a local fact written after the
 * `@import` outranks the imported one, and one written before it does not. */
function publishImportedDocumentFacts(
  statements: readonly Statement[],
  frame: Frame,
  e: Emit,
  prepublish = false,
  site: SourceRank | null = null,
  from = 0
): MaybePromise<void> {
  for (let index = from; index < statements.length; index++) {
    const child = statements[index]!;
    if (child.type === 'MixinDefinition') {
      if (prepublish && !claimPrepublishedImportFact(e, child)) {
        continue;
      }
      publishImportedMixinDefinition(frame, child, true, importedFactRank(site, index));
      continue;
    }
    if (child.type === 'VariableDeclaration') {
      if (prepublish && !claimPrepublishedImportFact(e, child)) {
        continue;
      }
      publishImportedVariableDeclaration(frame, child, importedFactRank(site, index));
      continue;
    }
    e.s.importsPlugin ||= child.type === 'Plugin';
    if (child.type === 'If' || child.type === 'While') {
      if (!prepublish || claimPrepublishedImportFact(e, child)) {
        publishImportedControlFlow(frame, child, importedFactRank(site, index) ?? [UNRANKED_SITE, index]);
      }
      continue;
    }
    if (child.type !== 'Ruleset' || (prepublish && !claimPrepublishedImportFact(e, child))) {
      continue;
    }
    const rank = importedFactRank(site, index);
    publishImportedRuleset(frame, child, rank);

    /* A plain imported ruleset is also a zero-argument Less mixin. Its
     * canonical Ruleset remains the namespace fact; publish only its
     * synthesized callable fact for bare `.name()` lookup. */
    const built = orderedMixinsForStatements([child], frame, e);
    if (isThenable(built)) {
      const next = index + 1;
      return built.then((mixins) => {
        publishImportedRuleMixins(frame, mixins, rank);
        return publishImportedDocumentFacts(statements, frame, e, prepublish, site, next);
      });
    }
    publishImportedRuleMixins(frame, built, rank);
  }
}

/** The zero-argument callables synthesized for ONE imported ruleset, published at
 *  that ruleset's own source-fold position. The Ruleset itself is already the
 *  namespace fact, so these are not recorded as callables a second time. */
function publishImportedRuleMixins(frame: Frame, index: OrderedMixinIndex | null, rank: SourceRank | null): void {
  if (!index) {
    return;
  }
  for (const candidates of index.byName.values()) {
    for (const candidate of candidates) {
      publishImportedMixinDefinition(frame, candidate.definition, false, rank);
    }
  }
}

/**
 * [dedup] A frame's source-ordered candidate list for `name`: the cached
 * interleaved parametric-def/ruleset-mixin list, merged BY RANK with the defs
 * published into this frame (`$if`-selected arms, `@import` folds), then any
 * remaining `mixins` entry that carries no rank (detached-ruleset scope unlocking
 * via `@rs()`, which pushes into `mixins` without touching `statements`)
 * appended. The merge is why a rank is assigned at PUBLICATION time: this runs on
 * every dispatch and may not compute one.
 */
function frameCandidatesInOrder(f: Frame, name: string, e: Lane): MixinDefinition[] {
  const mapDefs = f.mixins?.get(name);
  if (!f.statements) {
    return mapDefs?.slice() ?? [];
  }
  const base = frameOrderedMixins(f, e)?.byName.get(name) ?? [];
  const events = f.activation?.publishedMixinEvents?.get(name) ?? [];
  const out: MixinDefinition[] = [];
  let baseIndex = 0;
  let eventIndex = 0;
  while (baseIndex < base.length || eventIndex < events.length) {
    const direct = base[baseIndex];
    const selected = events[eventIndex];
    if (!selected || (direct !== undefined && compareSourceRanks(direct.rank, selected.rank) <= 0)) {
      out.push(direct!.definition);
      baseIndex++;
    } else {
      out.push(selected.definition);
      eventIndex++;
    }
  }
  if (!mapDefs) {
    return out;
  }

  /* Append the rest: a def in `mixins` that neither `statements` authored nor a
   * ranked event placed. An imported def is already positioned above. */
  for (const d of mapDefs) {
    if (!out.includes(d)) {
      out.push(d);
    }
  }
  return out;
}

/**
 * [guards] All source-ordered candidates for a bare `.m()` call up ONE scope chain
 * (nearest frame first). [R20] A caller chain is a separate set: the caller
 * dispatches it only when this one selects nothing ({@link callerPass}). The
 * interleaving replacement for the old `[...lookupMixinCandidates, ...lookupRuleMixins]`
 * concat, which dispatched every rule-mixin after every parametric def and so
 * mis-ordered overloaded output (`A B C border` instead of `A B border C`).
 */
function lookupCandidates(
  frame: Frame | null,
  name: string,
  e: Lane,
  homes?: Map<MixinDefinition, Frame>, // [closure] def → the frame it was DEFINED in
  pass?: CallerPass // [R20] a caller pass: skip the frames earlier passes walked
): MaybePromise<MixinDefinition[]> {
  const out: MixinDefinition[] = [];

  /*
   * Walk the chain, building each frame's index as it is reached. It stays fully
   * synchronous unless an index genuinely needs awaiting, and then resumes at the
   * frame it waited for.
   */
  const walk = (from: Frame | null): MaybePromise<MixinDefinition[]> => {
    for (let f = chainFrame(from, pass, out, e); f; f = chainFrame(f.parent, pass, out, e)) {
      const ready = ensureFrameIndex(f, e);
      if (isThenable(ready)) {
        return ready.then(() => walk(f)); // `f` is this iteration's own binding
      }
      for (const d of frameCandidatesInOrder(f, name, e)) {
        /*
         * [closure/publish] a def UNLOCKED into `f` keeps its authored closure home
         * (`f.mixinHomes`); an ordinarily-declared def is homed at `f`.
         */
        if (homes && !homes.has(d)) {
          homes.set(d, f.activation?.mixinHomes?.get(d) ?? f);
        }
        out.push(d);
      }
    }
    return out;
  };
  return walk(frame);
}

/** [R20] One caller pass of a mixin call ({@link callerPass}). */
interface CallerPass {
  from: Frame; // the chain this pass walks; stepped on in place ({@link callerPass})
  readonly walked: Set<Frame>; // the frames earlier passes of this call walked
  readonly elements: string[] | null; // a namespaced call's atoms, computed once per call
}

/**
 * [R20] The next pass of a mixin call whose pass `pass` selected nothing: the
 * caller chain of the first `fallback` up `pass`'s chain that the caller-scope
 * gate lets a read reach ({@link readsCaller}), else `null`. A pass walks only
 * frames no earlier pass of this call walked, so a definition seen once is never
 * dispatched again; the set of walked frames and the one pass record are built
 * on the first miss, so a call its definition chain answers pays nothing. A
 * later pass steps the same record on in place: the lookups step past a caller
 * chain that adds no candidate without returning, so only a pass with something
 * new to dispatch reaches {@link selectInChain}.
 */
function callerPass(pass: Frame | CallerPass, elements: string[] | null, e: Lane): CallerPass | null {
  const caller = 'walked' in pass ? pass : { from: pass, walked: new Set<Frame>(), elements };
  let next: Frame | null = null;
  for (let f: Frame | null = caller.from; f; caller.walked.add(f), f = f.parent) {
    next ??= f.fallback && readsCaller(f, e) ? f.fallback : null;
  }
  return next === null || caller.walked.has(next) ? null : (caller.from = next, caller);
}

/**
 * [R20] The frame a mixin lookup visits at `f`: `f` itself while it is a frame of
 * the chain being walked; at the end of a caller pass's chain (`f` is `null` or
 * walked) that added nothing to `out`, the start of the next caller chain
 * ({@link callerPass}), so a chain that adds no candidate costs no pass of its own;
 * else `null`, and the lookup is over.
 */
function chainFrame(f: Frame | null, pass: CallerPass | undefined, out: readonly MixinDefinition[], e: Lane): Frame | null {
  return f && !pass?.walked.has(f) ? f : pass && out.length === 0 && callerPass(pass, pass.elements, e) ? pass.from : null;
}

/**
 * [mixin-match] Split ONE PARSER LEAF spelling into mixin-match ATOMS (`.foo` /
 * `#bar`), dropping combinators and the parent-ref `&` — Less resolves a mixin
 * call/definition on element VALUES only (`Selector.mixinElements`), so
 * combinator (` ` vs `>` vs compound-`.`) is irrelevant to the match and `&`
 * contributes nothing. `&.support` → [`.support`].
 *
 * [C2] The argument must be a string the PARSER produced as bytes — a mixin
 * call/definition name, a namespace path segment, an opaque (`args: null`)
 * pseudo/simple `text`, or an interpolation RESULT. It is NEVER a re-serialized
 * structured node: a parsed selector reaches its atoms through
 * `pushBranchAtoms`, which walks the terms and tokens the parser already built.
 */
function pushLeafAtoms(text: string, out: string[]): string[] {
  /*
   * A parsed leaf is almost always ONE whole atom — `.foo`, `#bar`, `div`,
   * `&`, `&-foo` — so scan it and push the string itself: no regex machinery
   * and no match array. Only a leaf carrying non-atom bytes (an attribute
   * selector, a functional pseudo, an escape) needs the general split.
   */
  const len = text.length;
  if (len === 0) {
    return out;
  }
  const first = text.charCodeAt(0);
  if (first === 0x26 /* & */) {
    /* a bare `&` contributes nothing; a fused `&-foo` needs the general split */
    if (len > 1) {
      pushSplitLeafAtoms(text, out);
    }
    return out;
  }
  const start = first === 0x2E /* . */ || first === 0x23 /* # */ ? 1 : 0;
  if (start === len) {
    /* a lone `.`/`#` carries no atom bytes */
    return out;
  }
  for (let i = start; i < len; i++) {
    if (!isAtomByte(text.charCodeAt(i))) {
      pushSplitLeafAtoms(text, out);
      return out;
    }
  }
  out.push(text);
  return out;
}

/** `\w` plus `-`: the bytes an element-value atom is made of. */
function isAtomByte(code: number): boolean {
  return (code >= 0x61 && code <= 0x7A) /* a-z */
    || (code >= 0x41 && code <= 0x5A) /* A-Z */
    || (code >= 0x30 && code <= 0x39) /* 0-9 */
    || code === 0x5F /* _ */
    || code === 0x2D; /* - */
}

/** The general split, for a leaf that is not a single atom. */
function pushSplitLeafAtoms(text: string, out: string[]): void {
  const m = text.match(/[#.][\w-]+|&[\w-]*|[\w-]+/gu);
  if (!m) {
    return;
  }
  for (const a of m) {
    if (a === '&') {
      continue;
    }
    out.push(a.charAt(0) === '&' ? a.slice(1) : a);
  }
}

/**
 * [mixin-match] File statement `s`'s heads in a frame's path heads
 * ({@link Frame.pathHeads}), returned: a plain head's first atom, and an
 * interpolated head with `resolveIn`, the frame its interpolation resolves in,
 * and whether it reads only scoped variables (it then resolves once).
 */
function addPathHeads(heads: Frame['pathHeads'], s: Statement, resolveIn: Frame): Frame['pathHeads'] {
  if (heads && s.type === 'MixinDefinition') {
    heads.atoms.add(pushLeafAtoms(s.name, [])[0] ?? '');
  } else if (heads && s.type === 'Ruleset') {
    for (const c of s.selector.selectors) {
      if (!selectorBranchHasInterp(c)) {
        heads.atoms.add(selectorBranchAtoms(c)[0] ?? '');
      } else {
        /* an interpolated head by the store it reads ({@link Frame.pathHeads}) */
        const head = { branch: c, frame: resolveIn, reads: [] as string[] };
        (selectorBranchTerms(c).every(t => termTokens(t).every(sim => (sim.type === 'PseudoSelector'
          ? !pseudoHasInterp(sim)
          : sim.interp?.parts.every(part => 'lit' in part || (part.ref.type === 'Lookup' && part.ref.scope === 'scoped' && part.ref.kind === 'var'
            && typeof part.ref.name === 'string' && head.reads.push(part.ref.name) > 0)) ?? true)))
          ? heads.scoped
          : heads.live).push(head);
      }
    }
  }
  return heads;
}

function complexTerms(c: ComplexSelector): SelectorTerm[] {
  const out: SelectorTerm[] = [];
  for (const part of c.value) {
    if (typeof part !== 'string') {
      out.push(part);
    }
  }
  return out;
}

function relativeTerms(c: RelativeSelector): SelectorTerm[] {
  const out: SelectorTerm[] = [];
  for (let index = 1; index < c.value.length; index++) {
    const part = c.value[index]!;
    if (typeof part !== 'string') {
      out.push(part);
    }
  }
  return out;
}

function selectorBranchTerms(branch: SelectorBranch): SelectorTerm[] {
  if (branch.type === 'ComplexSelector') {
    return complexTerms(branch);
  }
  if (branch.type === 'RelativeSelector') {
    return relativeTerms(branch);
  }
  return [branch];
}

function complexCombinators(c: ComplexSelector): Combinator[] {
  const out: Combinator[] = [];
  for (const part of c.value) {
    if (typeof part === 'string') {
      out.push(part);
    }
  }
  return out;
}

function relativeCombinators(c: RelativeSelector): Combinator[] {
  const out: Combinator[] = [];
  for (const part of c.value) {
    if (typeof part === 'string') {
      out.push(part);
    }
  }
  return out;
}

function selectorBranchCombinators(branch: SelectorBranch): Combinator[] {
  if (branch.type === 'ComplexSelector') {
    return complexCombinators(branch);
  }
  if (branch.type === 'RelativeSelector') {
    return relativeCombinators(branch);
  }
  return [];
}

function termTokens(term: SelectorTerm): readonly SimpleToken[] {
  return term.type === 'CompoundSelector' ? term.value : [term];
}

function termIsBareAmp(term: SelectorTerm): boolean {
  const tokens = termTokens(term);
  if (tokens.length !== 1) {
    return false;
  }
  const only = tokens[0]!;
  return only.type === 'SimpleSelector' && only.interp === null && only.text === '&';
}

/**
 * [mixin-match] [C2] The atoms of ONE parsed token, read off the STRUCTURE the
 * parser built — never off a canonical join. A structured pseudo contributes its
 * bare name (`:is` → `is`), then its non-selector argument's leaves (an `An+B`,
 * each `:lang()` range, a `:dir()` direction), then the atoms of each argument
 * branch, which is what its inline spelling used to yield; an opaque token
 * contributes its retained leaf `text`. An interp-only token (`text: null`)
 * contributes nothing, matching `simpleTokenText`'s `''`.
 */
function pushTokenAtoms(sim: SimpleToken, out: string[]): void {
  if (sim.type === 'PseudoSelector' && (sim.args !== null || sim.arg !== null)) {
    pushLeafAtoms(sim.name, out);
    if (sim.arg !== null) {
      pushArgumentAtoms(sim.arg, out);
    }
    if (sim.args !== null) {
      for (const branch of sim.args.selectors) {
        pushBranchAtoms(branch, out);
      }
    }
    return;
  }
  if (sim.text !== null) {
    pushLeafAtoms(sim.text, out);
  }
}

/** [mixin-match] [C2] A non-selector pseudo argument's atoms, from its parsed leaves. */
function pushArgumentAtoms(arg: PseudoArgument, out: string[]): void {
  if (arg.type !== 'List') {
    pushLeafAtoms(arg.raw, out);
    return;
  }
  for (const range of arg.value) {
    if (isLanguageRange(range)) {
      pushLeafAtoms(range.raw, out);
    }
  }
}

/** [mixin-match] Walk a parsed branch term-by-term, token-by-token. Combinators
 * are skipped: they can contribute no atom. */
function pushBranchAtoms(c: SelectorBranch, out: string[]): void {
  for (const term of selectorBranchTerms(c)) {
    for (const sim of termTokens(term)) {
      pushTokenAtoms(sim, out);
    }
  }
}

/** [mixin-match] The element-value atom list of a selector branch, used to match
 * a namespaced/compound mixin call. */
function selectorBranchAtoms(c: SelectorBranch): string[] {
  const out: string[] = [];
  pushBranchAtoms(c, out);
  return out;
}

/**
 * [mixin-match] [C2] The atom list of an INTERPOLATED branch. Resolution turns a
 * token's `@{…}` template into bytes, so the resolved LEAF is tokenized — but the
 * branch/term/token structure still comes from the parser, so no joined selector
 * is ever rebuilt and re-split.
 *
 * [mixin-interp-fuse] A compound term's adjacent plain tokens are ONE element
 * leaf whose boundary interpolation moves: `.generated-@{name}` parses as a
 * literal token `.generated-` FUSED with an interp token `@{name}`, and the
 * resolved element is the single atom `.generated-first` — not `.generated-`
 * followed by `first`. So the plain (non-pseudo) tokens of a term are joined
 * into one string and atomized ONCE; `pushLeafAtoms`' own split still re-derives
 * the internal atom boundaries of a genuine multi-class compound (`.a.b`). A
 * structured pseudo is its own atom boundary: it flushes the pending leaf, then
 * contributes its name + argument atoms.
 */
function resolvedBranchAtoms(c: SelectorBranch, frame: Frame | null, e: Lane): string[] {
  const out: string[] = [];
  for (const term of selectorBranchTerms(c)) {
    let pending = '';
    for (const sim of termTokens(term)) {
      if (sim.type === 'PseudoSelector') {
        if (pending !== '') {
          pushLeafAtoms(pending, out);
          pending = '';
        }
        pushResolvedTokenAtoms(sim, frame, e, out);
        continue;
      }
      if (sim.interp !== null) {
        pending += resolveSimpleTextSync(sim, frame, e);
      } else if (sim.text !== null) {
        pending += sim.text;
      }
    }
    if (pending !== '') {
      pushLeafAtoms(pending, out);
    }
  }
  return out;
}

/**
 * [mixin-match] One token's atoms with its `@{…}` templates resolved. A
 * structured pseudo recurses into `args` so an interpolated MEMBER
 * (`.a:not(.@{x})`) contributes its resolved leaf; the static `pushTokenAtoms`
 * would drop it (`text: null` contributes nothing), which is the same content
 * loss the emit path had.
 */
function pushResolvedTokenAtoms(sim: SimpleToken, frame: Frame | null, e: Lane, out: string[]): void {
  if (sim.type === 'PseudoSelector' && sim.args !== null) {
    pushLeafAtoms(sim.name, out);
    if (sim.arg !== null) {
      pushArgumentAtoms(sim.arg, out);
    }
    for (const branch of sim.args.selectors) {
      for (const term of selectorBranchTerms(branch)) {
        for (const inner of termTokens(term)) {
          pushResolvedTokenAtoms(inner, frame, e, out);
        }
      }
    }
    return;
  }
  if (sim.interp !== null) {
    pushLeafAtoms(resolveSimpleTextSync(sim, frame, e), out);
    return;
  }
  pushTokenAtoms(sim, out);
}

/** True iff `pref` is a prefix of `full` (element-value equality). */
function atomsArePrefix(pref: string[], full: string[]): boolean {
  if (pref.length > full.length) {
    return false;
  }
  for (let i = 0; i < pref.length; i++) {
    if (pref[i] !== full[i]) {
      return false;
    }
  }
  return true;
}

/**
 * [mixin-match] Recursively collect the mixin candidates a namespaced/compound
 * call resolves to WITHIN one scope's own rulesets (Less `Ruleset.find`): a
 * ruleset whose element atoms are a prefix of `remaining` either terminates the
 * match (its whole element run is consumed → its body is a zero-arg mixin) or
 * descends (a proper prefix → recurse into its body with the tail). A parametric
 * `MixinDefinition` terminates when its name atoms equal `remaining` exactly. Each
 * pushed candidate records its DEFINITION scope in `homes` (closure/guard scope).
 */
function findPathInScope(
  scope: Frame,
  remaining: string[],
  homes: Map<MixinDefinition, Frame>,
  out: MixinDefinition[],
  e: Lane
): void {
  const st = scope.statements;
  const visit = (s: Statement, placement?: Frame, home = scope.activation?.mixinHomes?.get(s) ?? scope): void => {
    if (s.type === 'MixinDefinition') {
      const nEl = pushLeafAtoms(s.name, []);
      if (nEl.length === 0 || !atomsArePrefix(nEl, remaining)) {
        return;
      }
      if (nEl.length === remaining.length) {
        out.push(s);
        if (!homes.has(s)) {
          homes.set(s, home);
        }
      } else {
        /*
         * [namespace-descent] An intermediate mixin namespace receives the implicit
         * zero-argument call.  Reuse normal dispatch so required parameters and guards
         * participate before entering its body; only the terminal segment receives the
         * authored arguments.
         */
        const namespaceCall = mixinCall(s.name);
        const selected = settled(dispatch([s], namespaceCall, home, e), SYNC_DISPATCH, namespaceCall, e);
        if (selected.length === 0) {
          return;
        }
        for (const selection of selected) {
          /*
           * Namespace descent uses dispatch only as an admission test; it does
           * not execute the selected activation. Release any typed snapshots
           * that dispatch transferred for that otherwise-unowned binding map.
           */
          discardSelectedBoundSources(selection.boundSourceKeys, e);
        }
        const child = makeFrame(home, s.rules, collectMixins(s.rules), collectDeclIndex(s.rules), null);
        findPathInScope(child, remaining.slice(nEl.length), homes, out, e);
      }
    } else if (s.type === 'Ruleset') {
      for (const c of s.selector.selectors) {
        /*
         * [mixin-interp] an interpolated selector resolves in THIS scope before its
         * element atoms are taken, so a compound/namespaced call matches on the
         * concrete name (`#@{c1}-foo > .@{c2}()` answers `#foo-foo > .bar()`).
         * A published rule retains its evaluated child placement; selector
         * interpolation itself resolves one frame outside that child, in the
         * explicit mixin activation which supplied its parameters.
         */
        const selectorFrame = placement?.parent ?? home;
        const el = selectorBranchHasInterp(c) ? resolvedBranchAtoms(c, selectorFrame, e) : selectorBranchAtoms(c);
        if (el.length === 0 || !atomsArePrefix(el, remaining)) {
          continue;
        }
        if (el.length === remaining.length) {
          const rm = rulesetMixin(s, selectorBranchHasInterp(c) ? resolveSelectorBranchSync(c, selectorFrame, e) : selectorBranchCanonical(c));
          out.push(rm);
          homes.set(rm, placement ?? home);
        } else {
          /*
           * Rulesets are namespace containers too, so a false Less `when` guard
           * prevents descent just as it prevents ordinary rule emission.
           */
          if (!settled(ruleGuardPasses(s, home, e), 'namespace-path index build', s.selector, e)) {
            continue;
          }

          /*
           * This Ruleset may have executed imports in its render-local placement.
           * Preserve that imported prefix for recursive namespace descent rather
           * than rebuilding a scope from the authored body alone.
           */
          const activePlacement = placement ?? home.rulePlacements?.get(s);
          const child = activePlacement ?? makeFrame(home, s.rules, collectMixins(s.rules), collectDeclIndex(s.rules), null);
          findPathInScope(child, remaining.slice(el.length), homes, out, e);
        }
        break; // one selector of a rule matches the prefix at most once
      }
    }
  };

  /*
   * Imported root rules are lexical splices in this scope. They must take part in
   * element-value namespace descent just like authored rules, AT the position of
   * the `@import` that folded them in — an imported `#ns` precedes a local `#ns`
   * only when its `@import` was written first.
   *
   * This is a LOOKUP path, so it allocates nothing, caches nothing, and reads no
   * map: both inputs are already ordered (`importedCallables` site-ascending by
   * construction, `statements` by index), so two cursors visit them in source-fold
   * order in O(published + statements) INTEGER comparisons. An import-free scope
   * takes the same single `for` loop over `statements` it always did. A cache here
   * would be worse than useless — every import publication invalidates it, so it
   * would re-merge once per publication epoch while this pays the same linear walk
   * it already owed for visiting the facts.
   */
  const activation = scope.activation;
  const published = activation?.importedCallables ?? activation?.importedRules;
  const sites = activation?.importedCallables ? activation.importedCallableSites : activation?.importedRuleSites;
  const total = st?.length ?? 0;
  let next = 0;
  for (let index = 0; index <= total; index++) {
    while (published && sites && next < published.length && (index === total || sites[next]! < index)) {
      visit(published[next++]!);
    }
    if (index < total) {
      visit(st![index]!);
    }
  }

  /*
   * Explicit mixin expansion can publish canonical rulesets at the call site.
   * Keep each activation frame beside its source Ruleset: a shared Ruleset node can
   * be placed more than once with different live values, so `Map<Ruleset, Frame>`
   * alone is not a truthful representation here.
   */
  for (const published of scope.activation?.publishedRules ?? []) {
    visit(published.rule, published.frame);
  }
}

/**
 * [mixin-match] Source-ordered candidates for a namespaced/compound call, found
 * by element-value descent. Walk the scope chain from the call site; the FIRST
 * frame whose own rulesets yield a match wins (Less iterates `context.frames`
 * and uses the first that `find`s the selector). A one-key-per-segment descent
 * could not match a compound def (`.jo.ki()`), an `&`-nested step (`.amp.support()`), or a
 * call whose compound run spans a descendant-nested definition
 * (`.do.re.mi.fa.sol.la.si()`). */
function findPathCandidates(frame: Frame | null, elements: string[], e: Lane, homes: Map<MixinDefinition, Frame>, pass?: CallerPass): MixinDefinition[] {
  const first = elements[0];
  const out: MixinDefinition[] = [];
  for (let f = chainFrame(frame, pass, out, e); f && first !== undefined && out.length === 0; f = chainFrame(f.parent, pass, out, e)) {
    /*
     * Skip a frame none of whose heads can start the path, so a path that
     * resolves only further on costs O(1) per frame, not a scan of its
     * statements. The heads are built once, at the first lookup past 8 heads;
     * imports and mixin calls then add theirs as they publish ({@link addPathHeads}).
     * ponytail: a frame of 8 heads or fewer is scanned directly, as building its
     * heads costs about one scan.
     */
    const heads = f.pathHeads ??= (f.statements?.length ?? 0) + ((f.activation?.importedCallables ?? f.activation?.importedRules)?.length ?? 0) + (f.activation?.publishedRules?.length ?? 0) > 8
      ? (f.activation?.publishedRules ?? []).reduce<Frame['pathHeads']>((built, placed) => addPathHeads(built, placed.rule, placed.frame.parent ?? f),
          [...f.statements ?? [], ...f.activation?.importedCallables ?? f.activation?.importedRules ?? []].reduce<Frame['pathHeads']>((built, s) => addPathHeads(built, s, f), { frame: f, atoms: new Set<string>(), scoped: [], live: [], resolved: undefined }))
      : undefined;

    /* a frame with a live interpolated head is scanned, which resolves each head once */
    if (!heads || heads.atoms.has(first) || heads.live.length > 0 || (heads.scoped.length > 0 && scopedHeadsMayStart(heads, first, e, resolvedBranchAtoms, lookupScopedBinding))) {
      findPathInScope(f, elements, homes, out, e);
    }
  }
  return out;
}

/**
 * [parent-exclusion] Is `body` (a ruleset-mixin's source Ruleset body array) held by
 * an ENCLOSING frame on the active expansion stack — i.e. is this candidate the
 * mixin/ruleset we are already inside?
 *
 * This is the mixin half of the ONE exclusion principle this file uses to break
 * self-reference: a self-reference that cannot make PROGRESS is EXCLUDED from
 * candidacy, so resolution falls through to a real (progressing) binding rather
 * than re-entering itself.
 *   - Variable half — `resolveVarStack` / `resolvePropRef` `continue` past any
 *     value node in `e.excluded` (the declaration whose value is currently being
 *     evaluated), so `@a: @a + 1` skips its own node and binds an earlier `@a`.
 *     Skipping only works where the store still HOLDS the earlier binding, which
 *     is why both stores keep per-name history: `declIndex` for scoped reads, and
 *     `BindingCell.prev` for live ones.
 *   - Mixin half (here) — a NON-PARAMETRIC ruleset self-call excludes its own
 *     enclosing frame from the candidate set, so `.recursion { .recursion(); }`
 *     re-binds to a same-name parametric def (or no-ops) instead of re-entering
 *     its own body. A non-parametric re-entry can carry no new args and so makes
 *     no progress; skipping it is exactly right. This is NOT "recursion
 *     detection" — it is the enclosing frame declining to be its own candidate.
 *     Parametric recursion (`.loop(@n - 1)`) DOES progress (new args) and is
 *     never excluded here; guards terminate it, and the depth backstop in
 *     `expandCall` catches a non-terminating (bad-guard) runaway.
 *
 * The frame chain (`parent`, then the detached-ruleset `fallback` closure)
 * reflects the dynamic nesting — a Ruleset placement (`flatten`) and a mixin
 * expansion (`expandCall`) both seed the child frame's `statements` with the body
 * being walked — so an identity hit means we are inside that very ruleset. Mirrors
 * less@4's `mixin === context.frames[f]` check, scoped to ruleset-mixins.
 */
function parentExcludes(frame: Frame | null, rules: Statement[]): boolean {
  for (let f = frame; f; f = f.parent) {
    if (f.statements === rules) {
      return true;
    }
    if (f.fallback && parentExcludes(f.fallback, rules)) {
      return true;
    }
  }
  return false;
}

/** The variable a mixin call left: one a call left directly anywhere in the chain, else one it passed on ({@link FrameActivation.passedOn}). */
function lookupLeakedBinding(frame: Frame | null, name: string, e?: Lane, kind: 'leaked' | 'passedOn' = 'leaked'): BindingHit | undefined {
  scopedRead();
  let fb: Frame | null = null;
  for (let f = frame; f;) {
    const stack = f.activation?.[kind]?.get(name);
    if (stack) {
      for (let i = stack.length - 1; i >= 0; i--) {
        const leak = stack[i]!;
        if (e === undefined || !excludedRead(e.s, e.excluded.get(leak.value), leak.value, leak.frame)) {
          return { value: leak.value, frame: leak.frame, evaluated: null, at: 0, cell: null };
        }
      }
    }
    if (f.fallback && !fb && readsCaller(f, e)) {
      fb = f.fallback;
    }
    const next: Frame | null = f.parent ?? fb;
    fb = f.parent && fb;
    f = next;
  }
  return kind === 'leaked' ? lookupLeakedBinding(frame, name, e, 'passedOn') : undefined;
}

/** `watch`, when given, watches every frame the read visits ({@link watchScopedRead}) and learns of any binding an exclusion skips ({@link holdsFor}). */
function lookupScopedBinding(frame: Frame | null, name: string, e?: Lane, watch?: ResolvedPathHeads): BindingHit | undefined {
  scopedRead();
  let fb: Frame | null | undefined;
  for (let f = frame; f; f = f.parent) {
    if (watch) {
      watchScopedRead(f, watch);
    }
    const replacement = f.reassign?.get(name);
    if (replacement) {
      const at = f.activation?.bindingValueFrames?.get(replacement.value) ?? f;
      if (e === undefined || !holdsFor(watch, e.excluded.get(replacement.value), at) || !skipped(e.s, replacement.value, at)) {
        return { value: replacement.value, frame: at, evaluated: null, at: 0, cell: null };
      }
    }
    if (f.activation?.selectedDeclIndex === undefined && f.declIndex?.controlFlow === true) {
      selectControlFlow(f, e);
    }
    const stack = (f.activation?.selectedDeclIndex ?? f.declIndex)?.byName.get(name);
    if (stack) {
      for (let i = stack.length - 1; i >= 0; i--) {
        const declaration = stack[i]!;

        /*
         * Non-declare writes live only in the activation overlay. Their source
         * facts stay indexed for provenance, but must not become final bindings
         * before the source-order write executes. An if-absent write that bound
         * is a declaration from then on, in its source place: its hit comes from
         * the cell it wrote (`at` > 0); one that did not bind has no cell.
         */
        const hit = 'scope' in declaration.write && declaration.write.mode !== 'if-absent'
          ? undefined
          : declarationHit(f, name, declaration);
        if (hit === undefined || (hit.at === 0 && 'scope' in declaration.write)) {
          continue;
        }
        if (e === undefined || !holdsFor(watch, e.excluded.get(declaration.value), hit.frame) || !skipped(e.s, declaration.value, hit.frame)) {
          return hit;
        }
      }
    }
    if (f.fallback && !fb && readsCaller(f, e)) {
      fb = f.fallback;
    }
  }
  return fb ? lookupScopedBinding(fb, name, e, watch) : undefined;
}

/**
 * The binding a scoped lookup reaches through `declaration` in `f`.
 *
 * A self-reading redeclaration can sit ahead of the synthetic parameter cell.
 * This rare branch is bounded by distinct same-name declarations, never by
 * render iteration count. Parameter cells also own typed collection values
 * that have no AST representation.
 *
 * Older activation sites still synthesize their parameter declaration
 * separately from the cell. Preserve the call-valued argument's caller closure
 * there by matching its unique MixinCall value, while typed collection cells
 * use declaration identity (their shared inert value cannot safely identify one
 * parameter).
 */
function declarationHit(f: Frame, name: string, declaration: VariableDeclaration): BindingHit {
  for (let cell: BindingCell | null | undefined = f.cells?.get(name); cell; cell = cell.prev) {
    if (cell.declaration === declaration
      || (isMixinCallValue(declaration.value) && cell.value === declaration.value)) {
      return { value: cell.value, frame: cell.valueFrame ?? f, evaluated: cell.evaluated, at: cell.at, cell };
    }
  }
  return {
    value: declaration.value,
    frame: f.activation?.bindingValueFrames?.get(declaration.value) ?? f,
    evaluated: null,
    at: 0,
    cell: null
  };
}

/** A variable's binding with its OWNING frame, for chain walks that must keep
 *  resolving in the scope each link came from rather than the scope they started in. */
/*
 * [R16] Pass `e` ONLY when this resolves a BODY's free reference (a member-access
 * base `@p[k]`, a chain-follow `@a: @b`, an `isdefined`/`isruleset` probe): it
 * threads the hermetic caller-read gate into the three lookup fns, so a
 * `callerFallback` frame's `fallback` is skipped unless `allowCallerScope`. Leave
 * `e` OFF for shape/candidate/arg probes (empty-variadic drop, closure-arg
 * substitution) where the caller fallback IS the intended scope (R15).
 */
function lookupVarIn(frame: Frame | null, name: string, e?: Lane): BindingHit | undefined {
  return lookupScopedBinding(frame, name, e)
    ?? lookupLiveCell(frame, name, e)
    ?? lookupLeakedBinding(frame, name, e);
}

/**
 * [resolver] Resolve a regular `@name`/`$name` read to its winning declaration
 * value node PLUS the frame that owns it, honoring the active EXCLUSION set. The
 * backward `for` walk over each frame's per-name stack `continue`s past any value
 * node currently being evaluated (in `e.excluded`); the first survivor wins, else
 * it ascends to `parent` (then the detached-ruleset `fallback` closure). This is
 * the cycle guard: `@a: @a + 1` excludes its own node → skips it → falls back to
 * an earlier `@a` (or misses); `@a: @b; @b: @a` accumulates both exclusions and
 * terminates at any depth. There is NO depth cap. The value is returned with its
 * OWNING frame so it evaluates in its declaration scope. A binding that is an
 * eager snapshot of a map reads as that map ({@link carriedMap}), so every
 * reader — `@each`, a member read, a function argument — gets the same value.
 *
 * Both stores must therefore keep the EARLIER same-name bindings, or the skip has
 * nothing to land on. `scoped` reads get that from `declIndex`, a source-order
 * stack per name. `live` reads get it from `BindingCell.prev`; until that existed
 * a live cell was a single slot, so write `N` destroyed `N-1` and `$i: 3;
 * $i: $i - 1` reported a false `Recursive reference` — the read correctly skipped
 * its own node and then found nothing behind it.
 *
 * [A4] What the reader takes is the binding, so an exposed variable is an error
 * ({@link structuralHit}), which says `where`; `reader` is the node that reads it, for its location. */
function resolveVarRef(frame: Frame | null, name: string, lookup: 'live' | 'scoped', e: Lane, reader?: object): BindingHit | undefined {
  return structuralHit(varHit(frame, name, lookup, e), `${lookup === 'live' ? '$' : '@'}${name}`, e, reader);
}

/** {@link resolveVarRef} for a reader that evaluates the value as a read of the variable (`read`), or evaluates nothing. */
function varHit(frame: Frame | null, name: string, lookup: 'live' | 'scoped', e: Lane): BindingHit | undefined {
  const hit = carriedMap(e.s, lookup === 'live'
    ? lookupLiveCell(frame, name, e)
    : lookupScopedBinding(frame, name, e) ?? lookupLeakedBinding(frame, name, e));
  if (e.s.exports.runtime !== undefined && e.s.exports.pendingNames.has(name)) {
    settle(e.s.exports);
  }
  return hit;
}

/**
 * Whether any {@link Lookup} in a value satisfies `test` (called with `context`,
 * so a caller passes a static predicate and allocates no closure). An indirect
 * `@@x` also recurses into the node that NAMES its target.
 */
function callValueHasLookup<C>(value: CallValue, test: (node: Lookup, context: C) => boolean, context: C): boolean {
  if (isValueSlotArray(value)) {
    return value.some(item => callValueHasLookup(item, test, context));
  }
  if (value.type === 'MixinCall') {
    return value.args.some(arg => callValueHasLookup(arg.value, test, context));
  }
  switch (value.type) {
    case 'Lookup':
      return test(value, context) || (typeof value.name !== 'string' && callValueHasLookup(value.name, test, context));
    case 'Url':
      return callValueHasLookup(value.value, test, context);
    case 'Sequence':
      return value.parts.some(part => callValueHasLookup(part, test, context));
    case 'List':
      return value.value.some(part => callValueHasLookup(part, test, context));
    case 'Branch':
      return callValueHasLookup(value.condition, test, context)
        || callValueHasLookup(value.value, test, context);
    case 'Important':
      return callValueHasLookup(value.value, test, context);
    case 'Operation':
      return callValueHasLookup(value.left, test, context)
        || callValueHasLookup(value.right, test, context);
    case 'FunctionCall':
      return value.args.some(arg => callValueHasLookup(arg.value, test, context));
    case 'Block':
      return callValueHasLookup(value.value, test, context);
    case 'Interpolation':
      return value.parts.some(part => 'ref' in part && callValueHasLookup(part.ref, test, context));
    case 'Quoted':
      return value.interp !== null && callValueHasLookup(value.interp, test, context);
    case 'Reference':
      return callValueHasLookup(value.base, test, context)
        || value.steps.some((step) => {
          if (step.type === 'Call') {
            return step.args.some(arg => callValueHasLookup(arg.value, test, context));
          }
          return step.type === 'LookupStep' && typeof step.name !== 'string'
            && typeof step.name !== 'number'
            && callValueHasLookup(step.name, test, context);
        });
    case 'Range':
      return callValueHasLookup(value.start, test, context)
        || callValueHasLookup(value.end, test, context)
        || (value.step !== null && callValueHasLookup(value.step, test, context));
    case 'IfValue':
      /* Arm VALUES only, the same reach a `Condition` gets here: a guard tree is
       * not a value slot, so a self-reference inside one is out of this walk's
       * domain in both nodes alike. */
      return value.branches.some(branch => callValueHasLookup(branch.value, test, context));
    default:
      return false;
  }
}

/**
 * A read whose answer depends on how far execution has got: a live binding,
 * which exists once the write before it has run, or a property accessor, which
 * reads the declarations emitted so far.
 */
const readsInOrder = (node: Lookup): boolean =>
  node.kind === 'prop' || (node.kind === 'var' && node.scope === 'live');

/** Whether a condition reads any binding {@link readsInOrder}. */
function guardReadsInOrder(guard: GuardNode): boolean {
  switch (guard.g) {
    case 'and':
    case 'or':
      return guardReadsInOrder(guard.left) || guardReadsInOrder(guard.right);
    case 'not':
      return guardReadsInOrder(guard.inner);
    case 'cmp':
    case 'match':
      return callValueHasLookup(guard.left, readsInOrder, undefined) || callValueHasLookup(guard.right, readsInOrder, undefined);
    case 'truth':
    case 'css':
      return callValueHasLookup(guard.value, readsInOrder, undefined);
    case 'call':
      return guard.args.some(arg => callValueHasLookup(arg, readsInOrder, undefined));
    case 'default':
      return false;
  }
}

/** {@link guardReadsInOrder} per `if()`/`$if`, a fact of its source decided once. */
const ifReadsInOrderCache = new WeakMap<If, boolean>();

function ifReadsInOrder(node: If): boolean {
  let reads = ifReadsInOrderCache.get(node);
  if (reads === undefined) {
    reads = node.branches.some(branch => branch.guard !== null && guardReadsInOrder(branch.guard));
    ifReadsInOrderCache.set(node, reads);
  }
  return reads;
}

/**
 * The frame whose live cells currently OWN `name` — the target of a live `:=`
 * (SCSS `!global`) or optional-shadow write. Unlike {@link lookupLiveCell}, this
 * returns the frame that HOLDS the binding, never a cell's value frame, so a
 * re-executed loop write always lands in the same store and the shadow chain
 * accumulates there. Like {@link lookupLiveCell}, it reaches a caller's frames
 * only with `allowCallerScope` ({@link readsCaller}): the nearest binding of R6 is
 * lexical.
 */
function liveCellOwnerFrame(frame: Frame | null, name: string, e: Lane): Frame | null {
  let fb: Frame | null | undefined;
  for (let f = frame; f; f = f.parent) {
    for (let hit: BindingCell | null | undefined = f.cells?.get(name); hit; hit = hit.prev) {
      if (!holds(e.excluded.get(hit.value), hit.valueFrame ?? f)) {
        return f;
      }
    }
    if (f.fallback && !fb && readsCaller(f, e)) {
      fb = f.fallback;
    }
  }
  return fb ? liveCellOwnerFrame(fb, name, e) : null;
}

function activateVariableDeclaration(node: VariableDeclaration | VariableExpose, within: Frame, e: Lane, own?: readonly Statement[]): void {
  const frame = importingFrame(within);

  /*
   * [A20] An `@expose` binds each name to what a read beside it resolves to. A
   * document's top level is a frame with no parent: the rendered root, which a
   * top-level `@import` splices into, or a `@compose`d module's own. A ruleset,
   * at-rule, mixin, detached-ruleset or loop body always has one. `own` is the
   * `@expose`'s file's top level, where the caller knows it.
   */
  if (node.type === 'VariableExpose') {
    return declareExpose(node, frame.parent !== null, frame, { resolve: name => varHit(frame, name, 'scoped', e), own }, e);
  }

  bindDetached(frame, node.value, frame, sourceOwnerForBody(
    'type' in node.value && isValueBlock(node.value) ? valueBlockBody(node.value) : node,
    frame,
    e
  ));

  /*
   * [lambda-fn] A var bound to a CALLABLE lambda — one carrying `params` or
   * yielding a `result:` — is what the SCSS grammar lowers `@function f` to, and
   * it makes a bare `f(…)` call site mean "invoke this binding" rather than
   * "dispatch a builtin". Recording the name here is the whole recognition step:
   * an ordinary detached ruleset has neither params nor `result:`, so a Less
   * `@dr: { … }` never registers and its call path is untouched.
   */
  if (!isValueSlotArray(node.value) && node.value.type === 'AnonymousMixin'
    && (node.value.params !== undefined || lambdaResultValue(node.value.rules) !== undefined)) {
    (e.s.lambdaFunctionNames ??= new Set()).add(node.name);
  }
  if (node.write.mode === 'if-absent') {
    const found = node.write.scope === 'live'
      ? lookupLiveCell(frame, node.name, e)
      : lookupScopedBinding(frame, node.name, e);
    if (found) {
      return;
    }

    /*
     * [R5] A `?:` that binds is a declaration: its cell is the live binding and,
     * once written, its place in the frame's declarations is the scoped one
     * ({@link lookupScopedBinding}), so a later `$x:` still wins `$^x`.
     */
    const cells = frame.cells ??= new Map();
    writeCell(e, cells, {
      declaration: node, value: node.value, valueFrame: null, evaluated: null,
      prev: liveCellPredecessor(cells, node),
      at: nextBindingOrder(),
      owner: frame,
      read: null,
      readsSelf: null
    }, frame);
    return;
  }
  if (node.write.mode === 'reassign' || node.write.mode === 'reassign-or-declare') {
    if (node.write.scope === 'live') {
      /*
       * `:=` reassigns the nearest existing binding and errors when there is none
       * (ledger R6); the optional shadow (jess `::=`; SCSS `$x:` inside a
       * control-flow block) declares a block-local one in the CURRENT frame
       * instead. The target is the cell's OWNER frame, not the frame its value
       * evaluates in: a module configuration seeds a cell whose value belongs to
       * the importer.
       */
      const owner = liveCellOwnerFrame(frame, node.name, e) ?? (node.write.mode === 'reassign' ? unresolvedSymbol(node, `$${node.name}`, e) : frame);
      const cells = owner.cells ??= new Map();

      /*
       * The value evaluates in the frame the write is written in, so it reads
       * that body's parameters, locals and loop variables wherever the owner is.
       * A loop re-executes the SAME declaration node each iteration, so an
       * accumulator (`$i: $i + $x`) must write a value with a FRESH identity:
       * fresh identity makes each write chain onto the previous one (see
       * liveCellPredecessor) and lets the exclusion set — keyed on node identity —
       * walk the chain rather than collapse it. A space list (`$a: $a $i`) is an
       * array, and the copy keeps its value-layout side-table entry
       * ({@link copyValueLayout}). A detached ruleset or mixin call keeps its
       * identity: {@link bindDetached} keys the binding on it. Reading the
       * newest write computes the chain oldest first, one evaluation per write
       * (`first-read.ts` `warmChain`).
       */
      const value = node.value;
      writeCell(e, cells, {
        declaration: node,
        value: isValueSlotArray(value)
          ? copyValueLayout(value, [...value])
          : isValueBlock(value) || value.type === 'MixinCall' ? value : copyNode(value),
        valueFrame: frame,
        evaluated: null,
        prev: liveCellPredecessor(cells, node),
        at: nextBindingOrder(),
        owner,
        read: null,
        readsSelf: null
      }, owner);
      return;
    }
    const found = lookupScopedBinding(frame, node.name, e) ?? (node.write.mode === 'reassign' ? unresolvedSymbol(node, `$${node.name}`, e) : undefined);
    writeReassign(e, found?.frame ?? frame, node);
    return;
  }
  const cells = frame.cells ??= new Map();
  writeCell(e, cells, {
    declaration: node, value: node.value, valueFrame: null, evaluated: null,
    prev: liveCellPredecessor(cells, node),
    at: nextBindingOrder(),
    owner: frame,
    read: null,
    readsSelf: null
  }, frame);
}

/**
 * [property-accessor] Resolve a `$name` property accessor to the winning
 * declaration of CSS property `name` in scope. Less "property accessors" read the
 * LAST declaration of the property in the enclosing ruleset (last-wins, lazy) and
 * cascade up the ruleset chain (`$color` in a nested rule reads the parent
 * ruleset's final `color`). The lookup carries the source declaration's
 * `!important` flag to the caller's existing declaration/merge importance sink;
 * it never encodes importance into value bytes.
 * The lookup reads the frame's evaluated declaration timeline, rather than its
 * authored `statements`: a mixin call and a selected control arm make their
 * declarations visible only once their body is actually spliced, and those
 * declarations evaluate in their call frame. The backward walk skips any
 * declaration whose value is currently on the exclusion set, which breaks the
 * self-reference `color: $color` (its own value node is excluded during
 * evaluation, so the accessor falls back to an earlier / ancestor `color`). */
function recordPropertyDeclaration(scope: Frame, node: Declaration, frame: Frame): PropertyDeclarationFact {
  const timeline = scope.propertyTimeline ??= [];
  const fact = { node, frame };
  timeline.push(fact);
  return fact;
}

/**
 * A `$name` property accessor resolves the winning declaration. Its
 * declaration-level `!important` is carried through the caller's existing
 * importance sink, so `$color` of `color: red !important` yields
 * `red !important` only at a declaration emission site. A miss is a Less
 * semantic error. `functionMode` applies only after a registered function has
 * actually been invoked and failed.
 */
function resolvePropAccessor(node: Lookup, frame: Frame | null, e: Lane): NonNullable<ReturnType<typeof resolvePropRef>> {
  /* A property read reads the declarations written so far, so a variable's value that makes one is not kept ({@link readBinding}). */
  e.s.reading.skips++;
  const propName = typeof node.name === 'string' ? node.name : '';
  const hit = resolvePropRef(frame, propName, e);
  if (!hit) {
    unresolvedSymbol(node, `$${propName}`, e);
  }
  if (hit.important) {
    markImportant(e);
  }
  return hit;
}

/** The bytes of a merged (`+:` / `+_:`) property: its members joined by their merge separators. */
function mergedPropertyBytes(merged: readonly PropertyDeclarationFact[], e: Lane): MaybePromise<EvalValue> {
  const values = merged.map(member =>
    withExcluded(e, member.node.value, member.frame, 0, () => evalValueSlot(member.node.value, member.frame, e)));
  return combine(e, merged[0]!.node, values, (resolved) => {
    let bytes = emitValueC(resolved[0]!, e);
    for (let i = 1; i < resolved.length; i++) {
      const separator = merged[i]!.node.merge === ',' ? sepGlue(',', e.compress === true) : ' ';
      bytes += separator + emitValueC(resolved[i]!, e);
    }
    return literal(bytes);
  });
}

/**
 * The typed value of a merged (`+:` / `+_:`) property: its members' own parsed
 * values. One member is its value; several are listed — a `+:` member opens a
 * comma item, a `+_:` member joins the current space run — the structure
 * {@link mergedPropertyBytes} spells.
 */
function mergedPropertyValue(
  merged: readonly PropertyDeclarationFact[],
  e: Lane,
  projectMixinValues: boolean,
  argument: ArgumentMode
): MaybePromise<ValueGroup> {
  const values = merged.map(member => withExcluded(e, member.node.value, member.frame, 0,
    () => evalTypedSlot(member.node.value, member.frame, e, projectMixinValues, argument)));
  return combineAll(values, (resolved) => {
    const items: ValueGroup[] = [];
    let run: ValueGroup[] = [resolved[0]!];
    for (let i = 1; i < resolved.length; i++) {
      if (merged[i]!.node.merge === ',') {
        items.push(run.length === 1 ? run[0]! : run);
        run = [resolved[i]!];
      } else {
        run.push(resolved[i]!);
      }
    }
    items.push(run.length === 1 ? run[0]! : run);
    return items.length === 1 ? items[0]! : makeList(items, ',');
  });
}

function resolvePropRef(
  frame: Frame | null,
  name: string,
  e: Lane
): { value: ValueSlot; frame: Frame; important: boolean; merged?: readonly PropertyDeclarationFact[] } | undefined {
  let fb: Frame | null | undefined;
  for (let f = frame; f; f = f.parent) {
    const timeline = f.propertyTimeline;
    if (timeline) {
      for (let i = timeline.length - 1; i >= 0; i--) {
        const { node: s, frame: valueFrame } = timeline[i]!;
        if (excludedRead(e.s, e.excluded.get(s.value), s.value, valueFrame)) {
          continue;
        }
        let nm: string;
        if (typeof s.name === 'string') {
          nm = s.name;
        } else {
          /*
           * A declaration with an INTERPOLATED name — guard against re-entering it
           * while resolving the very property its own name interpolates (`${prop-name}`).
           */
          if (e.s.propNames.has(s)) {
            continue;
          }
          e.s.propNames.add(s);
          nm = declName(s, valueFrame, e);
          e.s.propNames.delete(s);
        }
        if (nm === name) {
          if (s.merge !== null) {
            const merged: PropertyDeclarationFact[] = [];

            /*
             * The ordered timeline is also the merge-input order. A merge run
             * ends at the nearest non-merge / differently named declaration;
             * never reconstruct source text or create a synthetic value node.
             */
            for (let j = i; j >= 0; j--) {
              const member = timeline[j]!;
              if (member.node.merge === null || holds(e.excluded.get(member.node.value), member.frame)) {
                break;
              }
              let memberName: string;
              if (typeof member.node.name === 'string') {
                memberName = member.node.name;
              } else {
                if (e.s.propNames.has(member.node)) {
                  break;
                }
                e.s.propNames.add(member.node);
                memberName = declName(member.node, member.frame, e);
                e.s.propNames.delete(member.node);
              }
              if (memberName !== name) {
                break;
              }
              merged.push(member);
            }
            merged.reverse();
            if (merged.length > 0) {
              return {
                value: s.value,
                frame: valueFrame,
                important: merged.some(member => member.node.important === true),
                merged
              };
            }
          }
          return { value: s.value, frame: valueFrame, important: s.important === true };
        }
      }
    }
    if (f.fallback && !fb && readsCaller(f, e)) {
      fb = f.fallback;
    }
  }
  if (fb) {
    return resolvePropRef(fb, name, e);
  }
  return undefined;
}

/**
 * [resolver] Evaluate a resolved variable's value node while it is EXCLUDED for
 * the sync span of the eval — added before the (possibly recursive) evaluation
 * begins, removed the instant that call returns SYNCHRONOUSLY (the `finally` runs
 * on the sync return, NOT on a later promise settle — so accumulation is correct
 * down a sync descent, and two overlapping async reads of the same decl do not
 * falsely block each other). `run` returns whatever the caller's fold produces.
 *
 * Every caller reads a binding a reference reached — a variable, an `@@name`, a
 * property, a mixin argument, and so an interpolation of one — so the span is
 * also {@link whileReached}; a caller that names the read wraps this in it.
 * `at` is the binding's place in binding order (`binding-order.ts`), 0 for one
 * with none.
 */
export function withExcluded<T>(e: Lane, value: Binding, frame: Frame | null, at: number, run: () => T): T {
  const entered = excluding(e, value, frame, true);
  const from = e.s.hiddenFrom, to = e.s.hiddenTo, outer = hideSince(e.s, at);
  try {
    /* A root variable's value is looked up only once the session's documents differ. */
    return whileReachedFrom(e, value, e.s.context?.readsValueOwners === true ? e.s.context.bodyOwner(value) : undefined, run);
  } finally {
    restoreHidden(e.s, from, to, outer);
    excluding(e, value, frame, false, entered);
  }
}

/**
 * {@link whileReachedFrom} of the value a reference reached (`@m[k]`), excluded
 * in its frame while `run` evaluates it, as {@link withExcluded} excludes a
 * variable's value: a member that reads itself back reaches nothing. A value a
 * call yielded is read in that call's body frame, so a read that calls it again
 * is one call deeper; a runaway there is reported at the reference.
 */
function withMemberExcluded<T>(e: Lane, reached: ReferenceResult, run: () => MaybePromise<T>, reader: object): MaybePromise<T> {
  exclude(e.excluded, reached.value, reached.frame);
  const from = e.s.hiddenFrom, to = e.s.hiddenTo, outer = hideSince(e.s, reached.at);
  try {
    return whileReachedFrom(e, reached.value, reached.sourceOwner, run, reader);
  } catch (error) {
    throw reached.call === null ? error : runawayMixinError(error, reached.call, e.s);
  } finally {
    restoreHidden(e.s, from, to, outer);
    release(e.excluded, reached.value, reached.frame);
  }
}

/**
 * `next` of a binding a chain walk reached (`@a: @b` → the value of `@b`), with
 * that binding excluded in its frame while the walk follows it, as a variable's
 * value is while a read evaluates it: a chain that comes back to it reaches an
 * earlier binding of its name, or none. `at` is the binding's place in binding
 * order (`binding-order.ts`).
 */
function following<V extends Binding, R>(value: V, frame: Frame | null, e: Lane, next: (value: V, frame: Frame | null, e: Lane) => R, at: number): R {
  exclude(e.excluded, value, frame);
  const from = e.s.hiddenFrom, to = e.s.hiddenTo, outer = hideSince(e.s, at);
  try {
    return next(value, frame, e);
  } finally {
    restoreHidden(e.s, from, to, outer);
    release(e.excluded, value, frame);
  }
}

/**
 * {@link following} the value a reference reached, in its frame or `frame`. A
 * value the reference's call yielded is read in that call's body frame, so a
 * call whose value reads the call again is one call deeper each time, a runaway
 * as a mixin that expands itself is, and is reported at the reference.
 */
function followingReached<R>(reached: ReferenceResult, frame: Frame | null, e: Lane, next: (value: Binding, frame: Frame | null, e: Lane) => R): R {
  try {
    return following(reached.value, reached.frame ?? frame, e, next, reached.at);
  } catch (error) {
    throw reached.call === null ? error : runawayMixinError(error, reached.call, e.s);
  }
}

/**
 * {@link whileReached}, under the policy of the document that wrote the value
 * (`owner`) when it differs: a value a reference reaches answers the settings
 * of the file it is written in, wherever it is read (DESIGN-DECISIONS C19).
 * Every value a reference reaches passes here, so `value` is checked here
 * (`reportReached`).
 */
function whileReachedFrom<T>(e: Lane, value: Binding, owner: object | null | undefined, run: () => T, reader?: object): T {
  if (e.checks !== undefined) {
    reportReached(e, reachedValueSyntax(value, e.s));
  }
  const read = owner !== undefined && e.s.context?.tracksReachedOwner === true ? reachingOwner(e.s.context, value, owner, run) : run;
  return e.s.context?.mixedPolicies === true && owner instanceof DocumentContext && changesPolicy(e, owner)
    ? withPolicy(e, owner, () => whileReached(e, read, reader))
    : whileReached(e, read, reader);
}

/**
 * [resolver] An unresolved value-position reference. STRICT (default): a miss is
 * a hard eval error (`ReferenceError`) — the single consolidated site for what
 * were five hardcoded ``@${name}`` passthroughs. OPTIONAL (`e.optional`, set by
 * `isdefined` / opt-in callers): a miss returns the literal sigil string as a
 * sentinel, no throw. */
/**
 * Evaluate a variable BINDING in a value position, read by `reader`. A
 * `@p: .mk-map()` mixin-call binding has no value to write there: it is looked
 * into (`@p[k]`) or called (`@p();`), so a read that writes it is an error
 * ({@link readMixinReference}); every other binding is an ordinary value node. */
function evalBinding(b: Binding, frame: Frame | null, e: Lane, reader: object): MaybePromise<EvalValue> {
  return 'type' in b && b.type === 'MixinCall' ? readMixinReference(e, reader, b) : evalValueSlot(b, frame, e);
}

function unresolvedSymbol(node: object, symbol: string, e: Lane): never {
  throw ERR.nameNotFound({ node, ...callSiteLocation(node, e.s), meta: { symbol } });
}

/**
 * A {@link Lookup}'s target NAME. A plain `@x` carries it literally; an indirect
 * `@@x` carries the NODE whose resolved bytes name the target, which is the one
 * fact that used to justify a separate `VarIndirect` kind. Both paths land here,
 * so every caller reads one name and never re-derives the distinction.
 */
function lookupName(node: Lookup, frame: Frame | null, e: Lane): MaybePromise<string> {
  const nameNode = node.name;
  if (typeof nameNode === 'string') {
    return nameNode;
  }

  /* The parser places `@@x`, not the `@x` in it, which an error in reading it points at. */
  if (sourceSpanOf(nameNode) === undefined) {
    withSourceSpan(nameNode, sourceSpanOf(node) ?? { start: NO_SPAN, end: NO_SPAN });
  }

  /* A string names by its content, read from the typed string, never by stripping quotes. */
  return mapMaybe(whileReached(e, () => evalTyped(nameNode, frame, e), node), (value) => {
    unread(e, value);
    return !isValueGroupArray(value) && value.type === 'Quoted' ? value.value : emitValue(value);
  });
}

/**
 * A lookup's LITERAL name, for the synchronous paths. An indirect `@@x` cannot
 * resolve without evaluating its name node, which those paths cannot do — and
 * they never saw one before either, because only the string-named kinds reached
 * them. Empty string keeps the miss behaviour they already had.
 */
const literalName = (node: Lookup): string => typeof node.name === 'string' ? node.name : '';

function unresolvedRef(node: Lookup, name: string, frame: Frame | null, e: Lane): EvalValue {
  if (!e.optional) {
    const symbol = writtenVariable(node, name);

    /* Only a miss pays for naming the values being read: a read that resolves never gets here. */
    throw ERR.nameNotFound({
      node,
      ...callSiteLocation(node, e.s),
      meta: {
        symbol,
        cycle: e.excluded.size === 0
          ? undefined
          : readCycle(
              node.scope === 'live' ? lookupLiveCell(frame, name) : lookupScopedBinding(frame, name) ?? lookupLeakedBinding(frame, name),
              symbol.charAt(0),
              name,
              frame,
              e.excluded
            )
      }
    });
  }
  return literal(writtenVariable(node, name));
}

/**
 * A statement-position {@link MixinCall} is an obligatory resolution operation.
 * It is not a CSS `FunctionCall` and therefore has no optional-reference
 * fallback.  Function failure policy belongs only to `ValueEvaluator.call`,
 * after a function was actually resolved and invoked.
 */
function unresolvedMixinCall(call: MixinCall, e: Lane): never {
  const path = call.path.map(segment => segment.selector).join(' ');
  return unresolvedSymbol(call, `${path ? `${path} ` : ''}${call.name}()`, e);
}

/**
 * [guards] A SYNC byte resolver bound to a frame — resolves a value node to its
 * (variable-resolved) byte source. Used by mixin dispatch to eagerly resolve args
 * in the caller frame (pattern-match by bytes) and `@arguments`/rest joining.
 * Dispatch positions are sync (no async fns appear in guard/pattern positions);
 * a stray async value there raises rather than being silently mis-dispatched.
 */
function makeResolver(frame: Frame | null, e: Lane): ValueResolver {
  /* An argument's bytes are its own spelling, whatever the output policy (see eagerSnapshot). */
  return (v: ValueSlot) => evalBytes(v, frame, spliceCtx(e));
}

/**
 * [R2/guards] A TYPED resolver: materializes a value node to a typed `Value`
 * (guard leaves compare typed values / call type-fns).
 *
 * This is a {@link MaybePromise} lane: a guard operand may name a value that
 * cannot be produced without awaiting (a `@plugin` function result). It is
 * returned UNWRAPPED when it is already settled, so the overwhelmingly common
 * synchronous guard costs nothing extra.
 */
function makeTypedResolver(frame: Frame | null, e: Lane, argument: ArgumentMode = ARG_NONE): TypedResolver {
  /* The lane of a condition's paren group ({@link TypedResolver}), derived once. */
  let paren: Lane | undefined;
  return (v: ValueSlot, group?: boolean) => mapMaybe(
    evalTypedSlot(v, frame, group === undefined ? e : group ? (paren ??= deriveLane(e, 'paren')) : deriveLane(e, 'call'), false, argument),
    value => warnConsumedOperand(value, v, e)
  );
}

/** A guard reads its operands and emits none of them, so it consumes a kept operation (§4.7). */
function warnConsumedOperand(value: ValueGroup, slot: ValueSlot, e: Lane): ValueGroup {
  warnConsumedKept(value, undefined, isValueSlotArray(slot) ? (slot[0] ?? {}) : slot, e);
  return value;
}

/* ---------------------------------------------------- typed value eval */

/**
 * The value lane: what evaluating one value position reads, passed as `e`.
 * `s` is shared by every lane of a render; the other fields describe this
 * position and are copied into a lane derived for a sub-position
 * ({@link deriveLane}), which changes the fields its position changes. A
 * render's root lane is its {@link Emit}; every other lane is built by
 * {@link deriveLane}, so all of them share one hidden class.
 */
export interface Lane {
  /** The render-wide state every lane of one render shares. */
  s: EvalSession;

  ev: ValueEvaluator | null;

  modes: EvalModes;

  /**
   * The active document's resolved policy that `modes` and `allowCallerScope`
   * were taken from; {@link withPolicy} swaps all three at a document boundary.
   * Unset when the caller passed explicit `modes`, which then never switch.
   */
  policy: Readonly<ResolvedOptions> | undefined;

  /**
   * [R16] Resolved ONCE per render: `true` restores the legacy Less dynamic
   * caller-read (a body resolves free variables in the ambient call site);
   * `false` (default) is lexical/hermetic — the variable-read functions skip a
   * frame's `callerFallback`, so a body sees only its definition scope + params.
   * A single boolean read on the hot lookup path, never re-derived per lookup.
   */
  allowCallerScope: boolean;

  /**
   * [compress] `output.compress` — minified output. Read on both the value lane
   * (folds Color/Dimension to shortest form; tightens list commas) and the
   * structural lane (drops whitespace/comments). False on an interpolation
   * splice's lane ({@link spliceCtx}).
   */
  compress: boolean;

  /*
   * [plugin/P2] driver-injected plugin runtime, threaded so nested frame
   * construction can register a scope-local `@plugin`'s functions. Absent on the
   * idle path (no plugins).
   */
  pluginHost: PluginHost | undefined;

  /**
   * Set on the non-evaluating byte lane of an F5 color call
   * ({@link preserveCall}): the evaluating context that lane was derived from.
   * The call's arguments keep their authored bytes, but a condition written in
   * them is still decided — `rgb(if((true), 1, 2), 2, 3)` is `rgb(1, 2, 3)` — so
   * {@link guardDeps} evaluates it here.
   */
  writtenFrom: Lane | undefined;

  /**
   * [paren-group] Set while a value a reference reached is evaluated
   * ({@link whileReached}), outside any math function written in it: a paren
   * group around one value there evaluates to its value, and math there is not
   * math written inside the `calc()` that reads it (ledger J16; orchestrator
   * judgment under owner delegation 2026-10-06).
   */
  reached: boolean;

  /** The outermost read in progress, or `ASKED` ({@link ReadLane.readAt}). */
  readAt: object | undefined;

  /*
   * [resolver] the bindings currently being evaluated, each a value node in the
   * frame a lookup reached it in (per-declaration cycle guard; `exclusion.ts`). A
   * backward stack walk `continue`s past any binding held here; it accumulates
   * down a sync descent and releases on sync-phase completion.
   */
  excluded: Exclusion<Frame | null>;

  /*
   * [resolver] when true, a variable/lookup miss returns a sentinel instead of
   * throwing (`isdefined` / opt-in callers). Default (false) is STRICT: miss
   * throws `ReferenceError`.
   */
  optional: boolean;

  /*
   * [calc] `calc(…)` nesting depth. It admits an operation no math mode would
   * run there; it never changes the unit answer of an operation that computes —
   * an operation written inside a math function is kept by its own
   * `inMathFunction` fact instead.
   */
  calcDepth: number;

  /**
   * Parenthesized AST value nesting enables Less arithmetic in paren modes.
   *
   * A BOOLEAN STACK, read via `.at(-1)`, not a counter. Entering a parenthesis
   * pushes `true`; entering a CALL pushes `false`, because a call's arguments
   * are not the caller's math context. A counter cannot express that: increment
   * and decrement can say "one level deeper", but they cannot say "disabled
   * here, then restore whatever the caller had, which may have been enabled".
   * The counter this replaced also had no decrement and no reset at all, so the
   * two defects were the same shape defect.
   */
  parenFrames: readonly boolean[] | undefined;

  /*
   * [condition-grammar] inside a `$( … )` computation boundary — the `Expression`
   * node. `.jess` has no `boolean()` (ledger P17), so `$( … )` is exactly where a
   * comparison legitimately lands in value position — while in `.less`/`.scss`
   * a `Condition` reaching the value lane is still the mis-parse the lane was
   * written for. Set only by `Expression`, which only jess parses, so the two
   * dialects that have no such boundary are untouched.
   */
  exprBoundary: boolean;

  /*
   * [operand] Inside the arguments of a CSS math function or of a call written
   * out as-is: an operation on an operand it is not defined on is kept as
   * written there rather than rejected, as in a calculation (ledger V36). Lane
   * state, as `calcDepth` is: a value a reference reaches is read here too.
   */
  keepsMath: boolean;

  /**
   * Inside a feature query (`@supports`, `supports()`), which tests a declaration
   * as written: a glued minus (`-var(--x)`) stays, what is around it evaluating as
   * before (CSS-NATIVE-BUILTINS §3.4). Lane state, as `calcDepth` is.
   */
  tested: boolean;

  /**
   * The channel keywords of the CSS colour whose channels this lane evaluates,
   * bound to its origin's values (`l` in `hsl(from C h s calc(l - 10))`); set
   * by {@link resolveColorCall} only for a call a consumer demands. A keyword reads
   * its binding ({@link materializeNode}) and the math written in a math
   * function there computes, so the colour resolves.
   */
  channels: ColorChannels | undefined;

  /*
   * [important] Less `importantScope`: while resolving one declaration's value, an
   * `Important`-wrapped variable reference (`@v: @c !important`) sets `hit`, so the
   * enclosing declaration hoists a SINGLE trailing `!important`. Installed per
   * declaration by `putValue`; absent elsewhere (importance is meaningless outside
   * a declaration value, e.g. an at-rule prelude / interpolated name).
   */
  importantSink: { hit: boolean } | undefined;

  /*
   * [null] Per-declaration elision sink (§4.3). `evalBytes` sets `elided` when the
   * WHOLE value is `null`, so the declaration emitter can DROP the declaration
   * rather than write `b: ;`. Installed only around a declaration value; absent
   * everywhere else, where an empty value is not an absence.
   */
  elideSink: { elided: boolean } | undefined;

  /*
   * [important] Scalar equivalent of `importantSink` for a merged declaration
   * member. The merge path already owns one combined output line, so it carries
   * the signal on the existing emit state instead of allocating a sink per member.
   */
  mergeImportant: boolean | undefined;

  /*
   * [default-fn] The `default()` value inside a guard OPERAND (`when (@x =
   * default())`): the mixin-dispatch decision (true iff no non-default def matched).
   * Set only on the ctx of a guard-operand typed resolver; absent everywhere else,
   * where `default()` emits verbatim (`case: default()` outside a guard).
   */
  defaultFn: (() => boolean) | undefined;

  /**
   * [P47/P48] What answers for a value a reference reaches here
   * (`reportReached`): the declaration whose value this lane writes,
   * `ARGUMENT` while a mixin argument is bound, or `undefined` where a
   * value is not written as a CSS value (a statement, a condition, a string, a
   * url; an `unchecked` lane).
   */
  checks: ValueCheckLane['checks'];

  /** The frame `checks`'s declaration is written in, which evaluates its name for a diagnostic. Read only while `checks` is a declaration. */
  checksFrame: Frame | null;
}

/**
 * What every lane of one render shares ({@link Lane.s}). A capture-only
 * expansion ({@link scratchEmit}) builds a session of its own from the lane it
 * starts from.
 */
/** `BindingOrderState`: [R5 binding order] the span hidden from live reads while a deferred value evaluates (`binding-order.ts`). */
interface EvalSession extends BindingOrderState {
  /** Context supplies document source only on genuine cold diagnostic paths. */
  context: Context | undefined;

  /** This session's number, which a kept first read records ({@link FirstRead}): a scratch session has its own. */
  readId: number;

  /** How many reads have told their declaration a value is `!important` ({@link markImportant}); a first read keeps whether its value did ({@link FirstRead}). */
  importantMarks: number;

  /** The render's context, kept on a scratch session (whose `context` is unset) so a statement run there can locate its error. */
  locating: Context | undefined;

  /** Parser-owned source trivia for comment/spacing emission. */
  trivia: TriviaMap | undefined;

  /**
   * [nesting] The composed parent lists one of whose branches ends with a
   * pseudo-element, one flag per branch, keyed by the list itself (never by
   * selector text): {@link rootStrings} and {@link compose} record a list from
   * the parser's tokens as they compose it, and {@link resolveSelectorBranchAmp}
   * reads it to write such a parent on its own where `&` keeps the
   * pseudo-element last ({@link parentUnits}); a flag is {@link PSEUDO_LAST} or,
   * for a unit that carries what followed its `&`, {@link PSEUDO_SUFFIXED}. One
   * map per render, shared by every context of it; empty unless a parent carries
   * a pseudo-element.
   */
  pseudoElementLists: Map<readonly string[], Uint8Array>;

  /**
   * The composed lists every branch of which needs a placeholder to match, keyed as
   * {@link pseudoElementLists} is: a rule under such a header writes nothing unless an
   * extend gives it one ({@link writtenSelectorList}). Empty while the walk has composed
   * no placeholder rule.
   */
  placeholderLists: Set<readonly string[]>;

  /**
   * [extend/selector-interp] The selector lists the extend pre-pass resolved
   * ({@link resolveSelectorInterpForExtend}), each mapped to its resolved copy, which
   * the planner reads ({@link plannedSelectorList}). The parsed lists are never
   * written: a parsed document renders again with other values (a reused AST, a sheet
   * placed twice). One map per render, shared by every context of it.
   */
  resolvedSelectors: Map<SelectorList, SelectorList>;

  /** [extend/selector-interp] Where each branch of a resolved copy that expanded came from ({@link SelectorUnits}), by its parsed list. */
  resolvedUnits: Map<SelectorList, SelectorUnits>;

  /**
   * The interpolated extend targets the pre-pass could not read, which the walk reads
   * and records where it reaches their rule ({@link recordWalkTargets}).
   */
  walkTargets: Set<SelectorList> | null;

  /*
   * [property-interp] declarations whose INTERPOLATED name (`${prop}: …` /
   * `@{v}: …`) is being resolved up-stack. `resolvePropRef` skips a candidate whose
   * name is already in flight, breaking the self-reference `${prop-name}: red` where
   * `prop-name`'s own accessor would otherwise re-enter this decl's name forever.
   */
  propNames: Set<Declaration>;

  /*
   * [plugin/P1] Names registered by root or lexical plugin functions. Calls not
   * in this set take the flat evaluator registry path directly: no scope-view
   * allocation and no frame walk. The set is absent when no functions registered.
   */
  scopedFunctionNames: Set<string> | undefined;

  /*
   * [lambda-fn] Names bound to a callable value lambda by this render — the
   * lowered SCSS user `@function`. A call whose name is absent is an ordinary
   * builtin/CSS call and skips the variable lookup entirely, so the set is the
   * same render-local gate `scopedFunctionNames` is for plugin functions. It is
   * ONLY a gate: whether the name is actually in scope at the call site is
   * decided by the ordinary lexical walk, never by membership here.
   */
  lambdaFunctionNames: Set<string> | undefined;

  /** Whether an imported sheet has a `@plugin`. */
  importsPlugin: boolean;

  /** Render-local invalidation token for cached scoped-function parent links. */
  fnScopeVersion: number | undefined;

  /*
   * [io] per-render file-read capability for the IO built-ins (`data-uri`/
   * `image-*`), forwarded to `ev.call` and thence to `FnCtx.io`. Set once at
   * top-level `serialize` from `SerializeOptions.io`; absent on renders with no
   * IO host wired (every value fn but the IO Tier-C set ignores it).
   */
  io: FnIo | undefined;

  /** SCSS module functions also use the dialect's qualified `name.member()`
   * call shape; mark them so the legacy raw-plugin ABI does not intercept them. */
  moduleFns: Set<Fn> | undefined;

  /** Imported callable markers map to their function path; imported namespace
   * collection identities map to `null`. This lets explicit references dispatch
   * without admitting module functions into bare CSS call lookup. */
  moduleReferenceValues: Map<object, string | null> | undefined;

  /** Each module namespace binding (`@use … as ns`, `@-compose … as ns`) → the import that bound it. */
  namespaceImports: WeakMap<object, NamespaceImport> | undefined;

  /** The last lookup step that read nothing, for its error (`stepMissed`). */
  missedStep: StepMiss | undefined;

  /** Compile-loaded script/data modules keyed by their canonical import fact. */
  plannedModuleImports: Map<ModuleImport, PreparedModule> | null | undefined;

  /** Unactivated entries in a caller-owned module plan; zero skips every body scan. */
  pendingPlannedModuleImports: number | undefined;

  /** True when module facts came from the reusable compiler dependency plan. */
  preparedImportsOwnedByCaller: boolean | undefined;

  /*
   * [plugin/A9] The ordinary mixin binding remains its eager Less byte snapshot.
   * When that binding came directly from a parser-owned typed value, retain the
   * source only for the legacy raw-plugin ABI. The map is render-local, sparse,
   * and consulted exclusively after a plugin function has been selected.
   */
  pluginRawBindings: Map<Binding, Binding | null> | null;

  /** URL provenance remains visible at every typed consumer under OPEN V15. */
  mixinUrlBindings: Map<Binding, ValueGroup> | null;

  /** By arg index, the frame that values each ruleset the latest substitution forwarded ({@link substituteClosureVarArgs}); its dispatch reads them at once, before anything can substitute again. */
  forwardedFrames: Array<Frame | undefined> | null;

  /* Non-URL structure is visible only at function/plugin argument boundaries. */
  mixinValueBindings: Map<Binding, ValueGroup> | null;

  /*
   * [compress] The typed value an eager argument snapshot was evaluated to, when
   * compress spells it differently from the snapshot's own bytes (ledger O3).
   * The bytes stay the value as written, which every splice writes; a
   * declaration under compress folds this value instead, and a structural
   * consumer (a function argument, `each()`, a spread) reads its items. Created
   * with the render, so every derived context shares it; absent when compress
   * is off.
   */
  compressedBindings: WeakMap<Binding, ValueGroup> | undefined;

  /**
   * The typed value an eager argument snapshot was evaluated to
   * ({@link eagerSnapshot}). A typed position reads a scalar one instead of
   * re-reading the snapshot's bytes, so an argument keeps the type the parser
   * gave it across the mixin boundary; a list or a block still reads there as
   * its bytes ({@link carrySnapshot}), and a variable read of a map reads the
   * map ({@link carriedMap}). Created with the render, so every derived
   * context shares it.
   */
  snapshotValues: WeakMap<Binding, ValueGroup> | undefined;

  /** [P47/P48] What the mixin argument being bound holds or reached (`evalArgument`). */
  argumentSyntax: InvalidValueSyntax | undefined;

  /**
   * [P47/P48] Mixin arguments holding legacy IE syntax or invalid punctuation,
   * by the typed value each evaluated to and the snapshot it binds as
   * (`evalArgument`): one map per render, which capture-only sessions share.
   */
  invalidArguments: Map<object, InvalidValueSyntax>;

  /**
   * [P47/P48] The authored declaration each part of an SCSS nested property
   * came from: a part carries no span, so an error in what it writes is
   * reported at the declaration (`reportReached`).
   */
  nestedPropertyOwners: Map<Declaration, Declaration> | undefined;

  /**
   * [A4] The exposed variables, and what each value that depends on one was
   * made from (`exposed.ts`). Its `runtime` is undefined until an `@expose`
   * activates, so a document with none pays one check a step.
   */
  exports: ExposedState<Frame>;
}

/**
 * The lane for a sub-position of `e`: a copy of `e` with the fields `change`
 * names changed.
 * - `paren`: inside a paren group ({@link Lane.parenFrames}); `parenBoundary` is
 *   a `.jess` `$( … )` boundary as well ({@link Lane.exprBoundary}), and
 *   `boundary` is that alone.
 * - `call`: a call's arguments, which the parens written around the call do not
 *   reach (owner 2026-10-15, ledger V34): `(foo(1 + 2))` keeps `1 + 2` under
 *   `parens`/`strict`, while a group written inside the argument opens its own
 *   frame, so `(foo((1 + 2)))` is `(foo(3))`. Only the top frame is read, so
 *   when the top frame is not a paren `e` already is that lane and is returned
 *   as-is: a call outside a group allocates nothing.
 * - `callBoundary`: a lowered call's argument (`Expression._callArgument`:
 *   Less `boolean()`, `not()`, `and()`, `or()`), a call's argument as `call` is
 *   and a boundary as `boundary` is, so the condition in it is decided but
 *   opens no math frame of its own: under `parens`, `boolean(1 + 2 = 3)` is
 *   `false`, and `boolean((1 + 2 = 3))` is `true`, where the parens around the
 *   condition are a paren group (ledger V35).
 * - `unreached`: a math function's arguments, written there and not reached
 *   ({@link whileReached}).
 * - `calc`: one `calc()` deeper.
 * - `written`: an F5 color call's arguments, written as authored and not
 *   evaluated ({@link preserveCall}).
 * - `splice`: interpolation bytes, never compressed ({@link spliceCtx}).
 * - `noPluginHost`: a plugin function declined the call, so it is evaluated
 *   again without plugins.
 * - `elide`: a ruleset argument's declaration value, with its own `sink`.
 * - `keepMath` / `checkMath`: a call's arguments, where an operation on an
 *   operand it is not defined on is kept as written (a CSS math function, a
 *   call written out as-is) or rejected
 *   ({@link Lane.keepsMath}).
 * - `channels`: a CSS colour's channels, with `channels` bound
 *   ({@link Lane.channels}); a statement resets them.
 * - `guard`: a mixin guard operand, where `default()` is `isDefault`.
 * - `statement`: a condition decided ahead of execution
 *   ({@link preselectControlFlow}). Whatever value is mid-way when that
 *   happens is not the condition's, so its optional probe, `calc()` and paren
 *   nesting and declaration sinks are reset; the policy, the byte lane,
 *   {@link Lane.reached} and the exclusions are kept. A condition decided
 *   while a declaration is computed is part of computing it, so it is excluded
 *   there as it is from any other read inside it (`exclusion.ts`).
 * - `unchecked`: text in a value, which is not checked as one; an exposed
 *   variable in it is still followed.
 * - `asked`: a ruleset guard's operands and a type predicate's arguments, which
 *   are only asked about ({@link Lane.readAt} is `ASKED`); P48 checks are kept.
 * - `condition`: a value-position condition (`if()`, `boolean()`), asked about
 *   as `asked` is and, as `unchecked`, not checked as a written value.
 * `guard` and `statement` lanes are asked about too.
 */
function deriveLane(
  e: Lane,
  change: 'paren' | 'parenBoundary' | 'boundary' | 'call' | 'callBoundary' | 'unreached' | 'calc' | 'written' | 'splice' | 'noPluginHost' | 'elide' | 'guard' | 'statement' | 'unchecked' | 'keepMath' | 'checkMath' | 'asked' | 'condition' | 'channels' | 'tested',
  sink?: { elided: boolean },
  isDefault?: () => boolean,
  channels?: ColorChannels
): Lane {
  return change === 'call' && e.parenFrames?.at(-1) !== true
    ? e
    : {
        s: e.s,
        ev: change === 'written' ? null : e.ev,
        modes: change === 'splice' ? { ...e.modes, compress: false } : e.modes,
        policy: e.policy,
        allowCallerScope: e.allowCallerScope,
        compress: change === 'splice' ? false : e.compress,
        pluginHost: change === 'noPluginHost' ? undefined : e.pluginHost,
        writtenFrom: change === 'written' ? e : e.writtenFrom,
        reached: change === 'unreached' ? false : e.reached,
        readAt: change === 'asked' || change === 'condition' || change === 'guard' || change === 'statement' ? ASKED : e.readAt,
        excluded: e.excluded,
        optional: change === 'statement' ? false : e.optional,
        calcDepth: change === 'calc' ? e.calcDepth + 1 : change === 'statement' ? 0 : e.calcDepth,
        parenFrames: change === 'paren' || change === 'parenBoundary'
          ? e.parenFrames === undefined ? [true] : [...e.parenFrames, true]
          : change === 'call' || change === 'callBoundary'
            ? e.parenFrames === undefined ? [false] : [...e.parenFrames, false]
            : change === 'statement' ? undefined : e.parenFrames,
        exprBoundary: change === 'parenBoundary' || change === 'boundary' || change === 'callBoundary' || (change !== 'statement' && e.exprBoundary),
        keepsMath: change === 'keepMath' || (change !== 'checkMath' && change !== 'statement' && e.keepsMath),
        tested: change === 'tested' || (change !== 'statement' && e.tested),
        channels: change === 'channels' ? channels : change === 'statement' ? undefined : e.channels,
        importantSink: change === 'statement' ? undefined : e.importantSink,
        elideSink: change === 'elide' ? sink : change === 'statement' ? undefined : e.elideSink,
        mergeImportant: change === 'statement' ? undefined : e.mergeImportant,
        defaultFn: change === 'guard' ? isDefault : change === 'statement' ? undefined : e.defaultFn,
        checks: change === 'statement' || change === 'condition' ? undefined : change === 'unchecked' ? customChecks(e.s.exports) : e.checks,
        checksFrame: e.checksFrame
      };
}

/**
 * Force an internal eval value to a typed value node/group; an already-typed
 * value passes through. A bare string here is bytes something was KEPT as —
 * a preserved call or computation, a joined property value, an unresolved
 * reference's spelling — so it is a keyword of those bytes. It is never re-read
 * as a number, colour or boolean: whatever the parser typed was typed through
 * {@link evalTyped}, and reading the bytes again would re-derive it (ledger V3;
 * SEMANTIC-INVARIANTS P0).
 */
export function force(v: EvalValue): ValueGroup {
  return isLiteral(v) ? makeKeyword(v) : v;
}

/**
 * Materialize a value-literal LEAF node to a typed value node, driven by the node
 * `type` (task #44 — no side-car tag). Each typed leaf builds from its own fields
 * (`Color`/`Dimension`/`Quoted`), never re-classifying `src`; the `Any` leaf is
 * opaque bytes (ledger V3) — an eager mixin-argument snapshot's typed value is
 * read before this, from `snapshotValues`. When no evaluator is injected every
 * leaf degrades to a bare keyword of its `src` (the former `forceLiteral` no-`ev`
 * behavior).
 */
function materializeNode(node: Keyword | Color | Dimension | Quoted | Any | Comment, e: Lane): Value {
  const src = node.type === 'Comment' ? node.text : node.raw;

  /*
   * `true` / `false` are BOOLEANS, not identifiers that happen to spell one.
   * Both dialect conditions lower to a comparison against `true` (§4.4.2), and
   * `boolean(…)` already mints a `Bool`, so an authored literal has to land on
   * the SAME value type or `@x: true` and `@x: boolean(1 > 0)` would answer the
   * same guard differently. `Bool` serializes to the same bytes, so nothing in
   * output position moves — and this sits ABOVE the no-evaluator early return
   * because what a literal IS does not depend on an evaluator being installed.
   */
  if (node.type === 'Keyword' && (src === 'true' || src === 'false')) {
    return makeBool(src === 'true');
  }

  /* Likewise a string is a string, so an interpolation unquotes it by its content ({@link unquotedRef}). */
  if (node.type === 'Quoted') {
    return quotedFromFields(node.value, node.quote, node.escaped, node.raw);
  }
  if (!e.ev) {
    return makeKeyword(src);
  }
  switch (node.type) {
    case 'Keyword': return (e.channels === undefined ? undefined : channelOf(e.channels, node.raw)) ?? (node.number === undefined ? makeKeyword(node.raw) : withFields(makeKeyword(node.raw), { number: node.number }));
    case 'Color': return colorFromSrc(node.raw);
    case 'Dimension': return dimensionFromFields(node.number, node.unit, node.raw);
    case 'Any': return makeAny(node.raw);
    case 'Comment': return makeKeyword(node.text);
  }
}

/** `e` for a value that is only read here (a loop's list, a call's `...`): what is written of it follows an exposed variable. */
const followedLane = (e: Lane): Lane =>
  e.checks === undefined && e.s.exports.runtime !== undefined ? Object.assign(deriveLane(e, 'unchecked'), { checks: UNCHECKED }) : e;

/** The lane that evaluates what `e` writes: an exposed variable is read typed, as its `var()` says what it stands for. */
const evaluatingLane = (e: Lane): Lane =>
  e.writtenFrom === undefined ? e : Object.assign(deriveLane(e.writtenFrom, 'unchecked'), { checks: e.checks });

/** {@link evalTyped} of raw text, the bytes a mixin argument was bound as among it. */
function typedAny(node: Any, frame: Frame | null, e: Lane, projectMixinValues: boolean, argument: ArgumentMode): ValueGroup {
  /*
   * Eager mixin binding stores evaluated bytes in the canonical Any
   * snapshot, with a scalar's typed value beside it (`snapshotValues`), so
   * the argument keeps the type it was evaluated to. URL-bearing activations
   * keep the typed value beside that exact identity for OPEN V15. Other
   * retained grouping is exposed only by the function/plugin argument
   * projections, so guards and declarations retain their established
   * eager-byte semantics.
   */
  if (projectMixinValues) {
    const carried = snapshotOf(node, frame, e, 'value') ?? e.s.compressedBindings?.get(node);
    if (carried !== undefined) {
      return carried;
    }
  }
  const snapshot = e.s.snapshotValues?.get(node);
  return (snapshot !== undefined && (!isStructuredGroup(snapshot) || argument === ARG_OPERAND || (argument === ARG_SELECTOR && (isCommaList(snapshot) || isSelectorItem(snapshot)))) ? snapshot : undefined)
    ?? snapshotOf(node, frame, e, 'url')
    ?? materializeNode(node, e);
}

/** {@link evalValue} of raw text, as {@link typedAny}. */
function writtenAny(node: Any, frame: Frame | null, e: Lane): EvalValue {
  /*
   * [compress] A mixin argument binds as its evaluated bytes, spelled as
   * written. When the binding kept the typed value beside them, that value
   * folds by its type, as the same value reaching the declaration directly
   * does. A splice evaluates with compress off, so it writes the bytes as
   * written.
   */
  if (e.compress === true) {
    const carried = snapshotOf(node, frame, e, 'value') ?? e.s.compressedBindings?.get(node);
    if (carried !== undefined) {
      return carried;
    }
  }

  /*
   * Inside `calc()` an operand is read as it is evaluated: kept math a mixin
   * argument bound to is its arithmetic there, never a nested `calc()`
   * (`.m(@v) { w: calc(@v * 2); }` with `.m(1px + 1em)` is
   * `calc((1px + 1em) * 2)`), as the same math through a variable is. Text
   * in the groups written around it is that text wherever it is read, as
   * through a variable: written in its groups (`calc(2 * @t)` with
   * `.m((e("1px + 2px")))` is `calc(2 * (1px + 2px))`), spliced without
   * them (ledger J16).
   */
  const bound = e.s.snapshotValues?.get(node);
  if (bound !== undefined && !isValueGroupArray(bound)
    && ((bound.type === 'Any' && bound.groups !== 0) || ((e.calcDepth ?? 0) > 0 && keptMathOf(bound) !== undefined))) {
    return bound;
  }
  return literal(node.raw);
}

/**
 * TYPED fold: materialize a value node to a typed value node/group for an OPERATED
 * / compared / typed-param position — sourcing the literal's TYPE from the parse
 * (the node's own `type`), NOT by re-classifying bytes. A typed leaf
 * (`Keyword`/`Color`/`Dimension`/`Quoted`) builds directly from its fields; the
 * opaque `Any` leaf sniffs. Variable refs / parens are transparent.
 */
function evalValueSlot(slot: ValueSlot, frame: Frame | null, e: Lane): MaybePromise<EvalValue> {
  if (!isValueSlotArray(slot)) {
    return evalValue(slot, frame, e);
  }

  const values = slot.map(value => evalValueSlot(value, frame, e));
  return combine(e, slot[0] ?? {}, values, (resolved) => {
    validateItemUnits(resolved, slot, slot[0] ?? {}, e);
    const separators = valueLayoutOf(slot);

    /*
     * [null] An elided member takes its authored separator with it (§4.3), which
     * is why this is a skipping loop and not a `map().join()`: `b: 1px null 2px`
     * is `b: 1px 2px`, and `b: 1px, null, 2px` is `b: 1px, 2px` — one space and
     * one comma, not the two the dropped member's glue would leave behind.
     */
    let bytes = '';
    let empty = true;
    for (let index = 0; index < resolved.length; index += 1) {
      const item = resolved[index]!;
      if (!isLiteral(item) && isElided(item)) {
        continue;
      }
      if (!empty) {
        /*
         * [compress] one space; the authored (possibly multi-line) run is
         * pretty-only. A glued boundary (`opacity=50`) is the value's own
         * spelling, not layout, so it stays glued in every mode ({@link itemBoundary}).
         */
        bytes += e.compress === true ? (separators?.[index - 1] === '' ? '' : ' ') : authoredSpace(separators?.[index - 1]);
      }
      bytes += emitValueC(item, e);
      empty = false;
    }

    /*
     * Every member elided, so the WHOLE slot is absent — hand back the value, not
     * empty bytes, so the declaration emitter drops the declaration outright
     * (dart-sass: `$x: null; a { b: $x null }` emits nothing at all).
     */
    return empty && resolved.length > 0 ? NULL : literal(bytes);
  });
}

export function evalTypedSlot(
  slot: ValueSlot,
  frame: Frame | null,
  e: Lane,
  projectMixinValues = false,
  argument: ArgumentMode = ARG_NONE
): MaybePromise<ValueGroup> {
  if (!isValueSlotArray(slot)) {
    return evalTyped(slot, frame, e, projectMixinValues, argument);
  }
  const values = slot.map(value => evalTypedSlot(value, frame, e, projectMixinValues, argument));
  if (!replaysLayout(argument)) {
    return combineAll(values, resolved => resolved);
  }

  /* The authored line breaks and comments between the items ride along ({@link emitAsWritten}). */
  const layout = replayedLayoutOf(slot);
  return combineAll(values, resolved => layout === undefined ? resolved : withValueLayout(resolved, layout));
}

/**
 * A CSS colour function's modern slot, typed, with its alpha slash a separator
 * ({@link colorAlphaSlash}): `0 128 255 / 50%` is the channels and the slash
 * list `255 / 50%`, as the slot reads where the math policy leaves a slash
 * alone, never `255` divided by `50%`.
 */
function colorChannels(
  slot: ValueSlot,
  alpha: Operation,
  frame: Frame | null,
  e: Lane,
  argument: ArgumentMode
): MaybePromise<ValueGroup> {
  if (!isValueSlotArray(slot)) {
    return evalTypedSlot(slot, frame, e, true, argument);
  }
  const last = slot.length - 1;
  const values = slot.map((item, index) => index < last
    ? evalTypedSlot(item, frame, e, true, argument)
    : combineAll([evalTypedSlot(alpha.left, frame, e, true, argument), evalTypedSlot(alpha.right, frame, e, true, argument)], sides => makeList(sides, '/')));
  const layout = replaysLayout(argument) ? replayedLayoutOf(slot) : undefined;
  return combineAll(values, resolved => layout === undefined ? resolved : withValueLayout(resolved, layout));
}

/**
 * The authored layout of a group when pretty output replays a run of it (a
 * line break or a block comment), else `undefined`: a binding carries only the
 * layout that changes its written bytes ({@link emitAsWritten}).
 */
function replayedLayoutOf(node: object): readonly string[] | undefined {
  const layout = valueLayoutOf(node);
  if (layout !== undefined) {
    for (const run of layout) {
      if (runReplays(run)) {
        return layout;
      }
    }
  }
  return undefined;
}

/**
 * Keeps the operation that produced a value whose unit CSS cannot express, so the
 * consuming boundary can report a SOURCE LOCATION for it.
 *
 * Recorded in every mode, not just `strict`. All three rungs of the §4.7 ladder
 * answer the same question at the same boundary — `strict` throws, `loose` and
 * `preserve` warn — so they need the same location.
 */
function rememberUnitOwner({ unitOwners }: ExposedState<unknown>, value: Value, node: Operation): Value {
  if (isUnexpressible(value)) {
    unitOwners.set(value, node);
  }
  return value;
}

function isOperatorSite(node: object): node is Operation | Condition {
  return 'type' in node && (node.type === 'Operation' || node.type === 'Condition');
}

/** True when a `+`/`-` operator is GLUED to the right operand in source (a leading
 *  sign, no whitespace after the operator), inferred from spans: an Operation's
 *  span is `left <one space> op <ws?> right`, so the glued width is exactly
 *  `leftWidth + 1 + operator.length + rightWidth`. Each operand's SOURCE width is
 *  its span when present (variables/nested ops), else its literal token length
 *  (`Keyword`/`Dimension`/`Color`/`Quoted`/`Any` carry `src` = the authored bytes). */
const operationSignGlued = (node: Operation): boolean => {
  const width = (n: ValueNode): number | null => {
    const start = sourceStartOf(n);
    const end = sourceEndOf(n);
    if (start !== NO_SPAN && end !== NO_SPAN) {
      return end - start;
    }
    return 'raw' in n && typeof n.raw === 'string' ? n.raw.length : null;
  };
  const opStart = sourceStartOf(node);
  const opEnd = sourceEndOf(node);
  const leftWidth = width(node.left);
  const rightWidth = width(node.right);
  if (leftWidth === null || rightWidth === null || opStart === NO_SPAN || opEnd === NO_SPAN) {
    return false;
  }
  return opEnd - opStart === leftWidth + 1 + node.operator.length + rightWidth;
};

/**
 * Where a unit diagnostic points: at the operator of the operation or of the
 * value-position comparison (`$(1em > 1px)`) that raised it, between its two
 * operands' spans; anything else at its own start.
 */
function arithmeticSiteLocation(node: object, e: Lane, locate = callSiteLocation): ReturnType<typeof callSiteLocation> {
  const location = locate(node, e.s);
  if (!isOperatorSite(node)) {
    return location;
  }
  const sides = node.type === 'Operation'
    ? node
    : node.guard.g === 'cmp' ? { operator: node.guard.op, left: node.guard.left, right: node.guard.right } : undefined;
  if (sides === undefined) {
    return location;
  }
  const source = location.ctx.file?.source;
  const span = source === undefined ? undefined : sourceSpanOf(node);
  if (source === undefined || span === undefined) {
    return location;
  }
  const leftEndSlot = sourceEndOf(sides.left);
  const rightStartSlot = sourceStartOf(sides.right);
  const leftEnd = leftEndSlot === NO_SPAN ? span.start : leftEndSlot;
  const rightStart = rightStartSlot === NO_SPAN ? span.end : rightStartSlot;
  const searchStart = Math.max(span.start, leftEnd);
  const searchEnd = Math.min(span.end, rightStart);
  const operatorOffset = source.indexOf(sides.operator, searchStart);
  if (operatorOffset < searchStart || operatorOffset >= searchEnd) {
    return location;
  }
  const operatorLocation = lineColAt(source, operatorOffset, location.ctx.file);
  return { ...location, line: operatorLocation.line, column: operatorLocation.column };
}

/**
 * §4.7 — NO RUNG OF THE `unitMode` LADDER IS SILENT. A value whose unit CSS
 * cannot express (`1px * 2px`, `1 / 2px`) warns in `loose` (which folds to Less
 * 4.x's dimensionally false answer) and in the default `preserve` (which says
 * the expression back as `calc(…)`); only `strict`, which throws, says nothing
 * extra. Silent preservation is the worst of the three: the author gets output
 * that looks fine and never learns the expression was meaningless.
 *
 * Raised at the CONSUMING BOUNDARY, beside the `strict` throw, rather than at
 * each operation. The three rungs are three answers to one question — "may this
 * value be emitted?" — and that question is only answerable about a FINAL value.
 * Asking it per-operation reports intermediates that the rest of the chain
 * resolves: `1px * 1px / 1px` is an honest `1px`, and warning about the `1px * 1px`
 * inside it is a false positive about an expression the author got right.
 */
function warnUnexpressibleUnit(value: Value, owner: object, e: Lane): void {
  const context = e.s.context;
  if (context === undefined) {
    return;
  }

  /*
   * One kept operation, one warning. A kept operation reaches every boundary
   * its value or a chain built on it crosses — a mixin argument and the
   * declaration that reads it — but it is one thing the author wrote.
   */
  const kept = preservedUnitClashes.get(value) ?? value;
  if (warnedUnitValues.has(kept)) {
    return;
  }
  warnedUnitValues.add(kept);
  const { unitOwners } = e.s.exports, site = unitOwners.get(value) ?? unitOwners.get(kept) ?? owner;
  context.warn(WARN.unexpressibleUnit({
    node: site,
    ...arithmeticSiteLocation(site, e, laneSiteLocation),
    meta: { expr: (value.type === 'Dimension' ? value.preserved : undefined) ?? value.raw }
  }));
}

function throwUnitArithmetic(error: unknown, node: object, e: Lane): never {
  if (error instanceof DivisionByZeroError) {
    throw ERR.divisionByZero({ node, ...arithmeticSiteLocation(node, e), meta: { expr: error.expr } });
  }

  /*
   * A no-common-ground RELATIONAL comparison (`1px > red`) surfaces through the
   * same site as a unit clash: same operand position, same guard lane, so the
   * author gets the same structured error and location rather than a bare
   * TypeError out of the public API. So do an empty operand and an operand an
   * operation is not defined on (ledger V36).
   */
  const raise = error instanceof UnitArithmeticError
    ? ERR.invalidUnitArithmetic
    : error instanceof EmptyOperandError
      ? ERR.emptyOperand
      : error instanceof InvalidOperandError || error instanceof UnoperableOperandError ? ERR.invalidOperand : error instanceof IncomparableOperandsError ? ERR.incomparableOperands : undefined;
  if (raise === undefined || !(error instanceof Error)) {
    throw error;
  }
  throw raise({ node, ...arithmeticSiteLocation(node, e), meta: { reason: error.message } });
}

/**
 * Run a guard evaluation so a comparison's unit clash surfaces as the SAME
 * structured error arithmetic raises.
 *
 * `dimensionCompare` throws `UnitArithmeticError` under `unitMode: 'strict'`, but
 * only the arithmetic path was wrapped — so `1px + 3em` produced a `JessError`
 * with `eval/invalid-unit-arithmetic` and a source location while `2px > 1em`
 * threw a bare `TypeError` with neither, straight out of the public API. Same
 * defect, two error contracts.
 */
function withUnitErrors<T>(node: object, e: Lane, run: () => MaybePromise<T>): MaybePromise<T> {
  try {
    const result = run();
    return isThenable(result)
      ? observed(result.then(undefined, error => throwUnitArithmetic(error, node, e)))
      : result;
  } catch (error) {
    throwUnitArithmetic(error, node, e);
  }
}

function validateValueGroupUnits(
  value: ValueGroup,
  modes: EvalModes,
  owner: object,
  e: Lane
): void {
  if (isValueGroupArray(value)) {
    for (const item of value) {
      validateValueGroupUnits(item, modes, owner, e);
    }
    return;
  }
  try {
    validateFinalUnits(value, modes);
  } catch (error) {
    throwUnitArithmetic(error, e.s.exports.unitOwners.get(value) ?? owner, e);
  }

  /*
   * §4.7 — the other two rungs, at the same boundary and on the same condition
   * `strict` throws on. An operation the author WROTE inside a math function
   * never reaches here as an unexpressible value: it is kept as written because
   * they asked for it (§4.6), not because we declined to fabricate a unit.
   * Under `strict` the only such value is an operation another document's
   * `preserve` kept (a variable it declared; DESIGN-DECISIONS C19), which warns
   * as it does there.
   */
  const unexpressible = modes.unitMode !== 'strict'
    ? findFinalValue(value, isUnexpressible)
    : e.s.context?.mixedPolicies === true ? findFinalValue(value, isKeptOperation) : undefined;
  if (unexpressible !== undefined) {
    warnUnexpressibleUnit(unexpressible, owner, e);
  }
}

/**
 * §4.7 — a list item is a final typed value too. The declaration boundary
 * (`evalBytes`) validates the value it is handed, but a `List`, a `Sequence`
 * and a space-separated value slot emit their items to bytes themselves, so
 * without this an item carrying an unexpressible unit (`$(2px * 3px) / 1px`,
 * `1px (1px * 3em) 2`) would skip the `unitMode` ladder that the same operation
 * meets on its own.
 */
function validateItemUnits(items: readonly EvalValue[], sources: readonly (ValueSlot | undefined)[], owner: object, e: Lane): void {
  if (!e.ev) {
    return;
  }
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    if (!isLiteral(item)) {
      const source = sources[index];
      validateValueGroupUnits(item, e.modes, source === undefined || isValueSlotArray(source) ? owner : source, e);
    }
  }
}

/** The values {@link warnUnexpressibleUnit} has reported, each once. */
const warnedUnitValues = new WeakSet<Value>();

/**
 * §4.7 where a value is CONSUMED rather than emitted. An operation `preserve`
 * kept unevaluated (`1px + 3em`) has no value to compute with, so a call or a
 * guard that takes one as an operand reads nothing from it: `percentage(1px + 3em)`
 * is written out as-is, a guard comparing it does not match. Unless the
 * consumer hands the kept value on to a later boundary, this is the last place
 * that can say so.
 */
function warnConsumedKept(operands: ValueGroup, passedOn: EvalValue | undefined, owner: object, e: Lane): void {
  if ((e.modes.unitMode === 'strict' && e.s.context?.mixedPolicies !== true)
    || (passedOn !== undefined && !isLiteral(passedOn) && findFinalValue(passedOn, isKeptOperation) !== undefined)) {
    return;
  }
  if (!isValueGroupArray(operands)) {
    const kept = findFinalValue(operands, isKeptOperation);
    if (kept !== undefined) {
      warnUnexpressibleUnit(kept, owner, e);
    }
    return;
  }
  for (const operand of operands) {
    warnConsumedKept(operand, undefined, owner, e);
  }
}

/** A typed value that is no function argument. */
const ARG_NONE = 0;

/** An argument handed to a callable: a call in it yields its value. */
const ARG_INPUT = 1;

/**
 * An argument of a call written out as-is, which has no callable (ledger F11):
 * only the call is inert, the argument is a value like a declaration value, so
 * an F5 color call in it keeps its authored bytes.
 */
const ARG_WRITTEN = 2;

/**
 * A mixin argument evaluated for its binding: no function argument, but the
 * authored line breaks and comments between its items ride on the groups it
 * builds, so the bound bytes keep them ({@link writtenBytes}).
 */
const ARG_BINDING = 3;

/**
 * A value an interpolation splices ({@link unquotedRef}): written as a
 * declaration writes it — a group keeps its parens, an F5 color call its
 * authored bytes, as in {@link ARG_WRITTEN}, and the line breaks and comments
 * between its items ride along, as in {@link ARG_BINDING}, while a ruleset
 * writes nothing — but typed, so a string is read by its content.
 */
const ARG_SPLICE = 4;

/**
 * A value an interpolation splices into a selector ({@link interpSelectorPart}): as
 * {@link ARG_SPLICE}, but a mixin argument bound as bytes is read as the selector list,
 * or the one selector of one ({@link isSelectorItem}), it was evaluated to, so a list a
 * variable passes is that list (ledger P49).
 */
const ARG_SELECTOR = 5;

/**
 * An operand of math that computes: a mixin argument bound as bytes is read as
 * the value it was evaluated to, so a slash list it carries divides there
 * ({@link mathOperand}), as one a variable holds does.
 */
const ARG_OPERAND = 6;
export type ArgumentMode = typeof ARG_NONE | typeof ARG_INPUT | typeof ARG_WRITTEN | typeof ARG_BINDING | typeof ARG_SPLICE | typeof ARG_SELECTOR | typeof ARG_OPERAND;

/** Whether a typed value is written as authored: no callable reads it ({@link ARG_WRITTEN}, {@link ARG_SPLICE}, {@link ARG_SELECTOR}). */
const writtenAsAuthored = (argument: ArgumentMode): boolean => argument === ARG_WRITTEN || argument === ARG_SPLICE || argument === ARG_SELECTOR;

/**
 * Whether the authored layout between a group's items rides on the value
 * ({@link ARG_BINDING}, {@link ARG_SPLICE}, {@link ARG_SELECTOR}): only these modes write the value
 * out as bytes, so no other typed evaluation reads the layout table.
 */
const replaysLayout = (argument: ArgumentMode): boolean => argument === ARG_BINDING || argument === ARG_SPLICE || argument === ARG_SELECTOR;

function evalTyped(
  node: ValueNode,
  frame: Frame | null,
  e: Lane,
  projectMixinValues = false,
  argument: ArgumentMode = ARG_NONE
): MaybePromise<ValueGroup> {
  switch (node.type) {
    case 'AnonymousMixin':
      /*
       * [P37] A ruleset passed to a function is evaluated and kept: the function
       * receives it as the raw text of its evaluated block, so a call written out
       * as-is (unknown, not in scope, or failed and preserved) never loses it.
       * Anywhere else it has no value, exactly as before.
       */
      return argument === ARG_INPUT || argument === ARG_WRITTEN
        ? writtenRulesetArgument(node, frame, e)
        : mapMaybe(evalValue(node, frame, e), v => force(v));

    /* An AUTHORED `null` — provenance explicit, so `null` and an unbound value
     * stay distinguishable downstream while remaining the same value. */
    case 'Null':
      return makeNull(true);
    case 'Keyword':
    case 'Color':
    case 'Dimension':
    case 'Comment':
      return materializeNode(node, e);
    case 'Any':
      return dependentRead(e, e.s.snapshotValues?.get(node)) ?? typedAny(node, frame, e, projectMixinValues, argument);
    case 'Quoted':
      /*
       * `~'…'` / `~"…"` are Less escaped strings: typed arithmetic must see
       * their raw bytes just as ordinary value emission does.
       *
       * They land as `Any` — "opaque evaluated bytes produced by explicit
       * unquote APIs", which is what `e("…")` already produces — and NOT as a
       * `Keyword`. The two are not interchangeable once comparison has a ground
       * model (§4.1): an unquoted string carries a STRING ground against any
       * operand, while a `Keyword` is a bare identifier that shares no ground
       * with a number or a colour. Lowering `~"4"` to a Keyword made `5 > ~"4"`
       * and `1px > red` the same pair, and they are not. The quote rides along
       * as provenance only, for a legacy plugin's `tree.Quoted`.
       *
       * A string that interpolates is the same string (ledger V3, owner
       * 2026-10-06): its spliced content lands as the same `Any` when escaped,
       * the same quoted string otherwise — never re-read as a number, colour or
       * keyword.
       */
      if (node.interp !== null) {
        return mapMaybe(evalInterp(node.interp, frame, e.checks === undefined ? e : deriveLane(e, 'unchecked'), content => !isLiteral(content)
          ? keptInString(content, node)
          : node.escaped ? makeAny(content, node.quote) : quotedText(content, node.quote), TEXT), force);
      }
      return node.escaped ? makeAny(node.value, node.quote) : materializeNode(node, e);
    case 'Url':
      /*
       * A URL becomes a typed value only when a typed consumer asks for it.
       * Ordinary URL emission stays in evalValue's bare-string lane; function
       * predicates receive the parser-owned Url fact without inspecting bytes.
       */
      return mapMaybe(respell(e, node, evalValue(node, frame, e), v => makeUrlValue(emitValue(v))), force);
    case 'Lookup':
      /*
       * A `$name` property accessor is the declaration's own value, typed as the
       * parser typed it — the same reading a variable gets — not its joined
       * bytes read back; a merged (`+:`) property is its members' typed values.
       * An `entry` lookup keeps its authored spelling.
       */
      if (node.kind === 'prop') {
        const hit = resolvePropAccessor(node, frame, e);
        return hit.merged
          ? mergedPropertyValue(hit.merged, e, projectMixinValues, argument)
          : withExcluded(e, hit.value, hit.frame, 0, () => evalTypedSlot(hit.value, hit.frame, e, projectMixinValues, argument));
      }
      if (node.kind !== 'var') {
        return node.kind === 'parent'
          ? mapMaybe(parentSelectorBranches(frame, e), selectorListValue)
          : mapMaybe(evalValue(node, frame, e), v => force(v));
      }
      return mapMaybe(lookupName(node, frame, e), (nm) => {
        const hit = varHit(frame, nm, node.scope, e);
        if (!hit) {
          return force(unresolvedRef(node, nm, frame, e));
        }
        const bound = hit.value;
        return read(e, exposedName(e.s.exports, hit), node.scope === 'live' ? '$' : '@', node, hit.evaluated !== null
          ? reachedEvaluated(e, hit.evaluated)
          : isMixinReference(bound)
            ? readMixinReference(e, node, bound)
            : readBinding(e, hit, node, projectMixinValues, argument));
      });
    case 'Reference': {
      const moduleCall = evalModuleReferenceCall(node, frame, e);
      if (moduleCall !== undefined) {
        return mapMaybe(moduleCall, value => force(value));
      }

      /*
       * A typed guard comparison must retain the matched member's AST tag.
       * Falling through `evalValue` turns a typed `Keyword('true')` into an
       * untagged computed string before the value evaluator compares it.
       */
      const resolved = resolveReferenceResult(node, frame, e);
      if (resolved === null) {
        return force(unresolvedReference(node, frame, e));
      }
      const member = resolved.value;
      return isMixinCallValue(member) || isMixinReference(member) || isMixinReference(node)
        ? readMixinReference(e, node, member)
        : read(e, exposedName(e.s.exports, resolved), '@', node, resolved.evaluated !== null
            ? reachedEvaluated(e, resolved.evaluated)
            : withMemberExcluded(e, resolved, () => evalTypedSlot(member, resolved.frame, e, projectMixinValues, argument), node));
    }
    case 'Block':
      /*
       * `~( … )` holds a value list (owner 2026-10-09: "the parens are supposed to be
       * around a valueList"), its parens escaped where it is written: read typed it is
       * that list, so `length`, `extract`, `each` and a guard see its items — a mixin
       * parameter a `;` list bound to it (P46) included.
       */
      if (node.escaped === true) {
        return evalTypedSlot(node.value, frame, e, projectMixinValues, argument);
      }

      /*
       * A typed function argument still needs the surrounding-parenthesis math
       * context.  `round((@r / 3))` and `unit((4px * 4em / 2cm))` consume the
       * inner value through this path; dropping the paren frame made their
       * operations look like top-level parens-division math and left the whole
       * registered function call verbatim after its typed signature rejected it.
       */
      if (node.delimiter !== 'paren') {
        return respell(e, node, evalTypedSlot(node.value, frame, e, projectMixinValues), value => makeBlock(value, node.delimiter, node.escaped));
      }

      /*
       * The paren IS the math frame and nothing else. It is consumed here, and
       * whatever the inner evaluated to is handed on UNCHANGED — in particular a
       * PRESERVED expression stays spelled `calc(…)`, which is the carrier the
       * value domain uses for one.
       *
       * This used to re-spell a `calc(…)` inner as a bare `(…)`, which threw that
       * carrier away. `operate`'s calc-splice guard (`value-operate.ts:410`)
       * recognizes `calc(…)` and nothing else, so the re-spelled operand fell
       * through to the un-operable-keyword guard (`:418`) and the operation came
       * back as RAW SOURCE with no math done — the paren consumed as a math
       * frame, the multiplication never composed:
       *
       *   (100% * 100%) * 2   ->   (100% * 100%) * 2      (half-evaluated)
       *    100% * 100%  * 2   ->   calc(100% * 100% * 2)  (correct)
       *
       * The inner paren was the only variable between those two, which is what
       * makes this the rewrite's defect and not the preserve rule's. Any mode
       * that preserves widens the input set that reaches it; the percentage
       * product is merely the one preserve already produced.
       *
       * An inert group has nothing for the frame to compute, so it is not
       * consumed and keeps its parens ({@link isInertGroup}); nor is a group in
       * an argument of a call written out as-is, which no callable reads, unless
       * what it holds computes on this lane, a comparison included
       * ({@link slotComputation}). Such an argument keeps
       * the written-out policy inside a group that computes, so an F5 color
       * call there is still written as authored. In a colour's channel, math in
       * a group computes: the channel is read as a number.
       */
      if (e.reached && groupsOneValue(node)) {
        return respell(e, node, evalTypedSlot(node.value, frame, e, projectMixinValues, argument), v => reachedGroup(v, e, !isValueSlotArray(node.value) && node.value.type === 'FunctionCall'));
      }
      if ((isInertGroup(node) && e.channels === undefined) || (writtenAsAuthored(argument) && slotComputation(node.value, frame, e, true, true) === null)) {
        return respell(e, node, evalTypedSlot(node.value, frame, e, projectMixinValues, argument), writtenGroup);
      }
      return respell(e, node, evalTypedSlot(
        node.value,
        frame,
        deriveLane(e, 'paren'),
        projectMixinValues,
        writtenAsAuthored(argument) ? argument : ARG_NONE
      ), v => keepAuthoredGroup(v, e, !isValueSlotArray(node.value) && node.value.type === 'FunctionCall'));
    case 'Collection':
      /*
       * A map reaching a TYPED position (a function argument, an operation) is
       * the value-domain map, not the bytes it renders to — that is the whole
       * point of the representation. Explicit rather than left to `default:`, so
       * a map argument can never silently regress to a sniffed keyword.
       */
      return evalCollection(node, frame, e, projectMixinValues);
    case 'NestedPropertyBlock':
      return node.base === null
        ? force(literal(''))
        : evalTypedSlot(node.base, frame, e, projectMixinValues);
    case 'List': {
      /*
       * A comma-list materializes to the value-domain `List`, its items materialized
       * LAZILY here (only now that the list is actually consumed typed — indexed by
       * `extract`, counted by `length`, or compared). The structure the parser owns
       * is handed to the value layer directly — no re-splitting a joined string.
       */
      const typed = node.value.map(it => evalTypedSlot(it, frame, e, projectMixinValues, argument));
      const layout = replaysLayout(argument) ? replayedLayoutOf(node) : undefined;
      return combineAll(typed, vals => layout === undefined ? makeList(vals, node.sep) : withValueLayout(makeList(vals, node.sep), layout));
    }
    case 'Branch':
      /*
       * [P38] A branch argument, typed: its condition and value are materialized
       * like any argument — a ruleset value (`if(c: { v: 1; })`) written out as
       * a ruleset argument is — and the branch is its authored `cond: value`.
       */
      return combine(e, node, [
        evalTypedSlot(node.condition, frame, e, projectMixinValues, argument),
        evalTypedSlot(node.value, frame, e, projectMixinValues, argument)
      ], (parts) => {
        return makeAny(writtenBranch(emitValueC(parts[0]!, e), emitValueC(parts[1]!, e)));
      });
    case 'Sequence': {
      /*
       * A structured SPACE-list (`@v: a b c` / `1px solid @c`) materializes to the
       * value-domain `List` with a space separator, so `extract` / `length` index
       * its structure directly (each part resolved) instead of re-splitting a joined
       * string. Typed consumption only — the emit path (`evalValue`) still joins the
       * parts to bytes, so an un-consumed space value serializes exactly as before.
       * Its parts are read under the argument's policy, as a comma list's items
       * are: a paren group in an argument of a call written out as-is keeps its
       * parens (`media((min-width: 1px) and (max-width: 2px))`, ledger P38).
       */
      const parts = node.parts.map(p => evalTyped(p, frame, e, projectMixinValues, argument));
      return combineAll(parts, vals => vals);
    }
    case 'FunctionCall':
      /*
       * Typed consumers deliberately bypass any direct-output preservation
       * policy. An operation or typed function argument needs the callable's
       * result, not its authored bytes. An argument of a call written out as-is
       * feeds no callable, so it keeps that policy (ledger F11). A call that
       * comes back as the bytes it was written with is kept as written, so a
       * group around it keeps its parens ({@link groupComputation}).
       */
      return mapMaybe(evalCall(node, frame, e, !writtenAsAuthored(argument)), v => isLiteral(v) ? keepAsWritten(makeKeyword(v)) : v);
    case 'Condition':
      return e.s.exports.runtime === undefined
        ? mapMaybe(withUnitErrors(node, e, () => evalGuard(node.guard, guardDeps(frame, e))), makeBool)
        : choose(e, {
            node,
            called: 'boolean',
            branches: [{ guard: node.guard, value: true }, { guard: null, value: false }],
            deps: guardDeps(frame, e, false, true),
            located: run => withUnitErrors(node, e, run),
            value: taken => makeBool(taken === true)
          });
    case 'IfValue': {
      const unlowered = unloweredCall(node, frame, e);
      if (unlowered !== null) {
        return unlowered.type === 'Reference' ? evalTyped(unlowered, frame, e, projectMixinValues, argument) : mapMaybe(evalCall(unlowered, frame, e, true), v => force(v));
      }

      /* The taken arm is consumed TYPED — `if(@c, 1px, 2px) * 2` operates on the
       * branch value, not on its bytes. An unmatched chain has no value. A
       * lowered Less `if()` is a call, so its arguments are on a call lane. A
       * written CSS `if()` is kept as written, as a call that cannot compute is
       * (`$($x * 2)` writes `if(…) * 2`, as it writes `var(--x) * 2`). */
      return evalIfValue<ValueGroup>(node, frame, node._asCall === null ? e : deriveLane(e, 'call'), (taken, ae) => taken === undefined
        ? NULL
        : evalTypedSlot(taken, frame, ae, projectMixinValues, argument), kept => isLiteral(kept) ? keepAsWritten(makeKeyword(kept)) : kept);
    }
    case 'Range':
      /*
       * Ranges are consumed structurally by `forItems`; a value-position use
       * retains authored range syntax rather than inventing a flattened list.
       */
      return mapMaybe(evalValue(node, frame, e), v => force(v));
    case 'Expression': {
      /*
       * A computation boundary opens the math context and hands on its value as
       * the parser typed it — `$(#fff)` is a colour, `$("a")` a string — the same
       * frame `evalValue` opens, without folding the value to bytes first.
       */
      const unlowered = unloweredCall(node, frame, e);
      if (unlowered !== null) {
        return unlowered.type === 'Reference' ? evalTyped(unlowered, frame, e, projectMixinValues, argument) : mapMaybe(evalCall(unlowered, frame, e, true), v => force(v));
      }
      if (!e.ev) {
        return mapMaybe(evalValue(node, frame, e), v => force(v));
      }
      const computed = evalTypedSlot(node.value, frame, deriveLane(e, node._callArgument ? 'callBoundary' : 'parenBoundary'), projectMixinValues, argument);
      return isAuthoredGroupExpression(node) ? respell(e, node, computed, v => keepAuthoredGroup(v, e)) : computed;
    }
    case 'Interpolation': {
      /*
       * A template in a typed position is typed by what the parser built, never
       * by re-reading the bytes it splices to. A string is never one: every
       * quoted template is a `Quoted` (see above).
       * - `.jess` `$( … )` (a lone `Expression` ref) is the computation's own
       *   value — unquoted, as the splice is, so a string result is opaque text
       *   (ledger V3). Its units are checked where the value is consumed, as a
       *   Less computation's are, so a later operation can still cancel them;
       * - any other template (Less `@{n}px`, an interpolated custom-property
       *   value) is opaque bytes, exactly as its `.jess` spelling `~"…"` is (V3).
       *   One that text opens (`foo-@{n}`, `U+0-@{n}`) is a word all the same,
       *   which no operation is defined on (V36).
       */
      const first = node.parts[0];
      if (node.parts.length === 1 && first !== undefined && 'ref' in first && first.ref.type === 'Expression') {
        return respell(e, node, evalTyped(first.ref, frame, e), value =>
          first.unquote && !isValueGroupArray(value) && value.type === 'Quoted' ? makeAny(value.value) : value, TEXT);
      }
      return mapMaybe(evalInterp(node, frame, e, bytes => !isLiteral(bytes)
        ? bytes
        : first !== undefined && 'lit' in first ? keepAsWritten(makeAny(bytes)) : makeAny(bytes)), force);
    }
    default:
      /*
       * Computed / joined shapes (Operation, Expression, …): fold to a Value,
       * then force the bytes a preserved computation was kept as (see `force`).
       */
      return mapMaybe(evalValue(node, frame, e), v => force(v));
  }
}

const isParenGroup = (slot: ValueSlot): slot is Block =>
  !isValueSlotArray(slot) && slot.type === 'Block' && slot.delimiter === 'paren' && slot.escaped !== true;

/*
 * Parens are dropped when the calculation in them is resolved (owner
 * 2026-10-07). A paren group is consumed when what it holds computes — math
 * (`(1px + 2px)` is `3px`), a comparison (`.jess` `$((1 > 0))` is `true`), a
 * call a callable computes (`(percentage(0.5))` is `50%`, `.jess`
 * `($percentage(0.5))` too) — or is a reference that resolves: a variable
 * (`(@w)` with `@w: 10px` is `10px`, `@@name` too), a mixin parameter, a
 * property (`$w`) or a member (`@m[v]`, `#ns[@v]`, `.m()[@r]`) (ledger F4: once
 * computed, the parens do not survive). A `.jess` `$( … )` computes when what
 * it holds does, so `($(10px))` keeps its parens as `(10px)` does. Every other
 * group keeps its parens wherever it is written — around one value
 * (`c: (10vh)`), around a call written out as-is (`(var(--a))`) or a CSS colour
 * call (`(rgb(1, 2, 3))`), around math kept as written, or around raw bytes —
 * in every dialect, so valid CSS emits the bytes css does (SEMANTIC-INVARIANTS
 * 4; orchestrator judgment under owner delegation 2026-10-06). A math function
 * is no exception, so `calc(100% - ((min(@a + @b))))` is `calc(100% - 20px)`,
 * while the math written there computes nothing and keeps every paren around it
 * (ledger P35: `calc(100% - (((@a + @b))))`).
 *
 * Text is never a resolved calculation: a group whose content is opaque text
 * keeps its parens wherever it is written into math, a reference reaching it
 * included ({@link isOpaqueText}, {@link textGroup}), so math around it reads
 * `2 * (1px + 2px)`, never `2 * 1px + 2px`; anywhere else it is the text.
 * Every other kept group only changes the spelling: a computing consumer — an
 * operand of math that operates, an argument a callable reads — reads the value
 * inside it through the typed lane, and an operand of math kept as written keeps
 * the group's spelling ({@link spelledOperand}).
 */

/**
 * What computes in the group (see above), or `null`: the operation, comparison,
 * `$( … )`, call or conditional it holds, directly or through what its
 * references name, else the reference itself when one resolves to a value that
 * computes nothing. A call counts here, and one no callable computed comes back
 * marked as written out as-is, which {@link keepAuthoredGroup} keeps in its
 * parens.
 */
function groupComputation(node: Block, frame: Frame | null, e: Lane): ValueNode | null {
  return slotComputation(node.value, frame, e);
}

const groupComputes = (node: Block, frame: Frame | null, e: Lane): boolean => groupComputation(node, frame, e) !== null;

/**
 * What computes in `slot` (see {@link groupComputation}), past its parens and
 * through the references it reads. A reference is resolved by the resolver its
 * evaluation uses, so every way of reading a value classifies it alike. A
 * `$( … )` or authored group expression stands for what it holds, and is
 * returned when that computes, so the group reads the splice typed. A reference
 * that resolves is a calculation resolved, so when what it names is one value
 * that computes nothing the first reference read is returned; one that does not
 * resolve, or names a list, is not. `references: false` asks only what
 * computes ({@link argumentSnapshot}). `typed: true` asks for the typed lane,
 * which evaluates every condition it reads.
 */
function slotComputation(slot: ValueSlot, frame: Frame | null, e: Lane, references = true, typed = false): ValueNode | null {
  let inner = slot;
  let scope = frame;
  let reference: Lookup | Reference | null = null;

  /* ponytail: a reference cycle raises when the group evaluates; the cap only bounds this walk. */
  for (let hops = 0; hops < 32; hops += 1) {
    while (isParenGroup(inner)) {
      inner = inner.value;
    }
    if (isValueSlotArray(inner)) {
      return null;
    }
    let named: { value: Binding; frame: Frame | null } | null | undefined;
    switch (inner.type) {
      case 'Lookup':
        named = lookupBinding(inner, scope, e);
        break;
      case 'Reference':
        /* A reference ending in a call (`.jess` `$fn()`) is a call. */
        if (inner.steps[inner.steps.length - 1]?.type === 'Call') {
          return inner;
        }
        named = resolveReferenceResult(inner, scope, e);
        break;
      case 'Expression':
        return slotComputation(inner.value, scope, e.exprBoundary ? e : deriveLane(e, 'boundary'), references, typed) === null ? reference : inner;

      /*
       * A comparison computes where it is evaluated: at a `.jess` `$( … )`
       * boundary (§7.1), and on the typed lane, which reads an argument of a call
       * written out as-is (`unknown((@a > 1))` is `unknown(true)`). Anywhere else
       * the value lane writes it ({@link writtenCondition}), so a group around it
       * keeps its parens; a reference naming it resolves to that one written
       * value, so a group around the reference does not, and the condition it
       * returns tells the group to read on the value lane, which writes it
       * (`b: (@x)` with `@x: (@a > 2px)` is `(3px > 2px)`; ledger J20).
       */
      case 'Condition':
        return typed || e.exprBoundary === true || reference !== null ? inner : null;
      case 'Interpolation': {
        const first = inner.parts[0];
        return isComputationSplice(inner) && first !== undefined && 'ref' in first
          && slotComputation(first.ref, scope, e, references, typed) !== null
          ? inner
          : reference;
      }

      /* A list is not one value: dropped, the parens would let what surrounds it re-read it (`100% / (@v)` with `@v: 50vh/2`). */
      case 'List':
      case 'Sequence':
        return null;
      default:
        return computationIn(inner) ?? reference;
    }
    if (named === null || named === undefined || isMixinCallValue(named.value)) {
      return null;
    }
    if (references) {
      reference ??= inner;
    }
    inner = named.value;
    scope = named.frame;
  }
  return null;
}

/**
 * What a lookup names — a variable, an `@@name` one included, or a property —
 * by the resolvers its evaluation uses, or `undefined`. A merged property is
 * the bytes of its members, and an `@@name` whose name awaits a plugin is read
 * only when it evaluates. It reads no value ({@link varHit}).
 */
function lookupBinding(node: Lookup, frame: Frame | null, e: Lane): { value: Binding; frame: Frame | null } | undefined {
  if (node.kind === 'var') {
    const name = lookupName(node, frame, e);
    if (isThenable(name)) {
      void observed(name);
      return undefined;
    }
    return varHit(frame, name, node.scope, e);
  }
  if (node.kind === 'prop' && typeof node.name === 'string') {
    const hit = resolvePropRef(frame, node.name, e);
    return hit === undefined || hit.merged !== undefined ? undefined : hit;
  }
  return undefined;
}

/**
 * The mixin arguments whose authored value computed ({@link eagerSnapshot}): a
 * parameter stands for its argument, so a group around it is consumed exactly
 * as a group around the argument would be.
 */
const computedArguments = new WeakSet<Any>();

/** `inner` when it computes as it is evaluated, or `null` (see {@link groupComputation}); no reference or wrapper reaches here ({@link slotComputation}). */
function computationIn(inner: ValueNode): ValueNode | null {
  switch (inner.type) {
    case 'Operation':
      /*
       * A query relation (`min-width: 640px`, `width < 500px`) is a feature, not
       * math: only a query grammar builds one as an `Operation`, and it is
       * written as is. A value comparison is a `Condition`.
       */
      return inner.inMathFunction || isQueryRelation(inner.operator) ? null : inner;
    case 'FunctionCall':
      /* A CSS colour written as a call is one CSS value in every dialect (ledger F5, SEMANTIC-INVARIANTS 4). */
      return isCssColorCall(inner) ? null : inner;
    case 'IfValue':
      return inner;
    case 'Any':
      return computedArguments.has(inner) ? inner : null;
    default:
      return null;
  }
}

/** A `.jess` `$( … )` in a value: a template that splices one computation. */
function isComputationSplice(node: Interpolation): boolean {
  const first = node.parts[0];
  return node.parts.length === 1 && first !== undefined && 'ref' in first && first.ref.type === 'Expression';
}

const insideGroups = (slot: ValueSlot): ValueSlot => isParenGroup(slot) ? insideGroups(slot.value) : slot;

/**
 * Whether a paren group holds one value — not a list, a sequence, a feature
 * (`(min-width: 640px)`) or an operation — past any parens around it.
 */
function groupsOneValue(node: Block): boolean {
  const inner = insideGroups(node.value);
  return !isValueSlotArray(inner) && inner.type !== 'Operation' && inner.type !== 'List' && inner.type !== 'Sequence'
    && inner.type !== 'Condition' && inner.type !== 'Branch';
}

/** A paren group around math kept as written or around raw bytes: nothing in it computes. */
function isInertGroup(node: Block): boolean {
  const inner = insideGroups(node.value);
  return !isValueSlotArray(inner) && (inner.type === 'Any' || (inner.type === 'Operation' && inner.inMathFunction));
}

/**
 * How many paren levels the author wrote around `calc()`'s argument that its
 * typed evaluation drops, or 0 when the argument is not a group around one
 * value. A group whose operation computes is consumed by it, and an inert group
 * writes its own parens.
 */
function unconsumedParens(slot: ValueSlot): number {
  let depth = 0;
  let inner = slot;
  while (isParenGroup(inner)) {
    inner = inner.value;
    depth += 1;
  }
  return !isValueSlotArray(inner) && (inner.type === 'Operation' || inner.type === 'Any') ? 0 : depth;
}

const wrapParens = (bytes: string, depth: number): string => depth === 0 ? bytes : `${'('.repeat(depth)}${bytes}${')'.repeat(depth)}`;

/**
 * How many paren levels the author wrote around `slot` when it is a group that
 * nothing in computes ({@link groupComputes}), or 0. The typed lane hands a
 * consumer the value inside; this is the spelling it keeps when nothing
 * computes it. A group a reference reached evaluates to its value
 * ({@link whileReached}) and has none.
 */
function writtenParens(slot: ValueSlot, frame: Frame | null, e: Lane): number {
  return !e.reached && isParenGroup(slot) && !groupComputes(slot, frame, e) ? unconsumedParens(slot) : 0;
}

/**
 * Whether `v` is opaque text, which carries the paren groups written around it
 * ({@link textGroup}): an escaped string — `~"…"`, `e()`, `escape()`, an
 * interpolated template, the value-domain `Any` (ledger V3) — in every dialect,
 * and in `.scss` ({@link ValueEvaluator.sassCalculations}) an unquoted string
 * inside a calculation, as dart-sass keeps a parenthesized string there
 * (`calc(2 * (unquote("1px + 2px")))` is `calc(2 * (1px + 2px))`,
 * `calc(2 * ($k))` with `$k: foo` is `calc(2 * (foo))`), or one a call returns
 * in a group (`call`) that math reads: `(unquote("1px + 2px")) * 2` is
 * `calc((1px + 2px) * 2)`, never `1px + 2px * 2`. Any other `.scss` keyword is
 * an identifier, so `(foo) * 2` stays `(foo) * 2`. The test is the value's type
 * and the node the group holds, never its bytes.
 */
const isOpaqueText = (v: Value, e: Lane, call = false): v is TextValue | KeywordValue | ValueFunctionCall =>
  v.type === 'Any' || ((v.type === 'Keyword' || v.type === 'FunctionCall') && ((e.calcDepth ?? 0) > 0 || call) && e.ev?.sassCalculations === true);

/**
 * A paren group around opaque text ({@link isOpaqueText}): the text, carrying
 * the group (ledger J16; owner 2026-10-09: "everywhere that is text should
 * print AS WRITTEN"). An escaped string is written in its groups in a value and
 * in math (`b: (e("x"))` is `b: (x)`, `calc(2 * (e("1px + 2px")))` is
 * `calc(2 * (1px + 2px))`; {@link emitValue}), an unquoted `.scss` string only
 * in math ({@link mathText}); where the text is spliced or read it is the text
 * alone: `.x-@{a}` with `@a: (~"x")` is `.x-x`, a callable reads `x` from
 * `(e("x"))` ({@link readText}).
 */
const textGroup = (v: TextValue | KeywordValue | ValueFunctionCall): Value => groupText(v);

/**
 * Whether math on an operand a rule rejects is kept as written instead: it is CSS's, or not reached as math (V36, J16, V31).
 * Math on an exposed variable's `var()` in a call written out is the compile's, as at the top level ({@link computesOver}).
 */
const keepsOperation = (node: Operation, e: Lane, left: ValueGroup, right: ValueGroup): boolean =>
  (e.keepsMath && !computesOver(e, left, right)) || (e.calcDepth ?? 0) > 0 || isConditionOperand(node.left) || isConditionOperand(node.right);

/** An operation over its operands: two known numbers are the operation's, anything else may be CSS's math ({@link operatedOn}). */
const operated = (node: Operation, [left, right]: readonly [Value, Value], ev: ValueEvaluator, e: Lane, keeps: boolean): Value =>
  (left.type === 'Dimension' && right.type === 'Dimension') || (ev.sassCalculations === true && keeps)
    ? ev.operate(node.operator, left, right, e.modes)
    : slashOperated(node, ...inOneUnit(e, node.operator, left, right), e, keeps);

/**
 * An operand as `operate` sees it: a group around one value keeps its spelling,
 * so math kept as written keeps the parens (`(10px) + 1` under `unitMode:
 * 'preserve'`), while math that computes reads only the value. Text already
 * carries its group ({@link textGroup}): `(e("1px + 2px")) * 2` is
 * `calc((1px + 2px) * 2)`. A named-colour keyword stays bare, since `operate`
 * reads it as a colour, and kept math already carries the group in its
 * arithmetic ({@link groupAsWritten}): wrapped again it would be a nested
 * `calc()` (`calc(100% - ($x))`).
 */
function spelledOperand(node: ValueNode, value: Value, frame: Frame | null, e: Lane): Value {
  const depth = writtenParens(node, frame, e);
  return depth === 0 || (value.type === 'Keyword' && namedColor(value.raw) !== undefined) || keptMathOf(value) !== undefined || isOpaqueText(value, e)
    ? value
    : inParens(value, wrapParens(value.raw, depth));
}

/**
 * The bytes of one operand of an operation that is kept as written. The value
 * lane already wrote back a group's own parens ({@link writtenParens}); an
 * operand that is itself an operation kept as written (a variable holding
 * `foo + 1`) is grouped by precedence ({@link operandAsWritten}). Inside a math
 * function, kept math is its arithmetic, never a nested `calc()`
 * (`calc(@x * 2)` with `@x: 1px + 1em` is `calc((1px + 1em) * 2)`).
 *
 * Writing the operand out is where its value is consumed, so it answers the
 * §4.7 ladder there, as a declaration value or a list member does: a math
 * function that reads `$(1px * 2px)` or a variable holding `1px + 1em` raises
 * under `strict` and warns under `preserve` (ledger F8).
 */
function keptOperand(parent: Operation, child: ValueNode, value: EvalValue, e: Lane): string {
  if (isLiteral(value)) {
    return value;
  }
  validateValueGroupUnits(value, e.modes, child, e);
  const bytes = emitValue(value);
  return isValueGroupArray(value)
    ? bytes
    : operandAsWritten(value, parent.operator, child === parent.right, bytes, parent.inMathFunction || (e.calcDepth ?? 0) > 0);
}

/**
 * An authored paren group's value once its math has run. A computed inner is
 * one value and sheds the parens; an operation `operate` kept as written
 * (`foo + 1`) is still an expression and keeps
 * them, or `(foo + 1) * 2` would print as `foo + 1 * 2`; and text carries
 * them ({@link textGroup}).
 */
function keepAuthoredGroup<T extends EvalValue>(v: T, e: Lane, call = false): T | Value {
  if (isLiteral(v) || isValueGroupArray(v)) {
    return v;
  }
  const grouped = groupAsWritten(v);
  return grouped === v && isOpaqueText(v, e, call) ? textGroup(v) : grouped;
}

/** A group a reference reached, around one value: the value, text carrying the group ({@link whileReached}, {@link textGroup}). */
const reachedGroup = (v: ValueGroup, e: Lane, call = false): ValueGroup => !isValueGroupArray(v) && isOpaqueText(v, e, call) ? textGroup(v) : v;

/**
 * A paren group nothing in computes, around its evaluated content: the group
 * spelled back. Kept math in it keeps its kept identity ({@link groupAsWritten}),
 * so inside a math function it is still its arithmetic in the group
 * (`calc(100% - (@x))` with `@x: 1px + 1em` is `calc(100% - (1px + 1em))`),
 * never a nested `calc()`. An escaped string written in it is text, which
 * carries its group ({@link textGroup}); raw bytes keep the parens as written.
 */
function writtenGroup(v: EvalValue): Value {
  if (isLiteral(v) || isValueGroupArray(v)) {
    return makeKeyword(`(${emitValue(v)})`);
  }
  if (v.type === 'FunctionCall' || v.type === 'Arithmetic') {
    return groupAsWritten(v);
  }
  return v.type === 'Any' && v.escapedQuote !== '' ? textGroup(v) : makeKeyword(`(${emitValue(v)})`);
}

/**
 * A condition written into a value — one no guard, `if()` or `.jess` `$( … )`
 * consumes — written as the author wrote it, each operand evaluated so its
 * variables substitute: `(@a > 2px)` with `@a: 3px` is `(3px > 2px)`. Every
 * paren group the author wrote around a condition is kept and none is added
 * (the guard's `parens`), so `((1 = 2) and ((1 = 1) or (1 = 1)))` keeps the
 * grouping that gives it its meaning and `(3px > 2px and 3px < 5px)` is
 * written as css writes it; an implied truth test is written as its bare
 * operand (`implied`), so `(1 and 2)` stays `(1 and 2)`; and `and`, `or` and
 * `not` are spelled as the author spelled them (`word`) and glued to the group
 * after them where the author glued them (`gluedAt`) (ledger J20 —
 * orchestrator judgment under owner delegation 2026-10-09; SEMANTIC-INVARIANTS
 * 4). The operands are written in the condition, not reached, so a group the
 * author wrote around one keeps its parens however the condition is read, as a
 * math function's arguments do ({@link whileReached}).
 */
function writtenCondition(guard: GuardNode, frame: Frame | null, e: Lane): MaybePromise<string> {
  if (e.reached || e.checks !== undefined) {
    /* [P47/P48] A condition is not a CSS value, so what it reaches is not checked, and no `var()` stands in it [A4]. */
    return writtenCondition(guard, frame, Object.assign(deriveLane(e, 'unreached'), { checks: undefined }));
  }
  const parens = guard.parens;
  const grouped = (bytes: string): string => wrapParens(bytes, parens);

  /*
   * The gap after a keyword: none where the author glued it to the group after
   * it (`or(2)`, `not(1 = 1)`), which CSS reads as one function token (CSS
   * Syntax 3 §4.3.4), so it is written as authored and reported where it is
   * written, as a glued keyword in a query is (ledger N17; owner 2026-10-09:
   * "output them as authored BUT give a warning for and( / or( / not(").
   */
  const gap = (keyword: { readonly word: string; readonly gluedAt: number }): string => {
    if (keyword.gluedAt === NO_SPAN) {
      return ' ';
    }
    e.s.context?.warnAtNode('css/glued-condition-keyword', 'parse', { _s: keyword.gluedAt, _e: keyword.gluedAt + keyword.word.length }, { keyword: keyword.word });
    return '';
  };
  switch (guard.g) {
    case 'cmp':
    case 'match':
      if (guard.implied) {
        return mapMaybe(evalValueSlot(guard.left, frame, e), left => grouped(emitValueC(left, e)));
      }
      return combineAll([evalValueSlot(guard.left, frame, e), evalValueSlot(guard.right, frame, e)], ([left, right]) =>
        grouped(`${emitValueC(left!, e)} ${guard.op} ${emitValueC(right!, e)}`));
    case 'and':
    case 'or':
      /* Left, keyword, right: in source order, so a glued keyword is reported in it. */
      return mapMaybe(writtenCondition(guard.left, frame, e), (left) => {
        const head = `${left} ${guard.word}${gap(guard)}`;
        return mapMaybe(writtenCondition(guard.right, frame, e), right => grouped(`${head}${right}`));
      });
    case 'not': {
      const head = `${guard.word}${gap(guard)}`;
      return mapMaybe(writtenCondition(guard.inner, frame, e), inner => grouped(`${head}${inner}`));
    }
    case 'truth':
    case 'css':
      return mapMaybe(evalValueSlot(guard.value, frame, e), v => grouped(emitValueC(v, e)));
    case 'call':
      return combineAll(guard.args.map(arg => evalValueSlot(arg, frame, e)), args =>
        grouped(`${guard.name}(${args.map(arg => emitValueC(arg, e)).join(', ')})`));
    case 'default':
      return grouped('default()');
  }
}

/**
 * Report the URL option an escaped `url()` body does not get, where the `url()` is
 * written ({@link Context.escapedUrlSkips}): with `urlArgs: 'v=1'`, `url(~"e.png")`
 * stays `url(e.png)`, and the author loses the argument Less 4 added (SETTLED —
 * orchestrator judgment under owner delegation 2026-10-07; ledger V3).
 */
function skippedUrlOption(node: Url, content: string, e: Lane): void {
  const option = e.s.context?.escapedUrlSkips(content);
  if (option !== undefined) {
    e.s.context!.warnAtNode('eval/url-option-skipped', 'eval', node, { url: `url(${content})`, option });
  }
}

/** The relations a query grammar builds as `Operation`s: a feature `name: value` and a range comparison. */
const isQueryRelation = (operator: string): boolean =>
  operator === ':' || operator === '<' || operator === '>' || operator === '<=' || operator === '>=' || operator === '=';

/**
 * `and` / `or` in VALUE position (§4.5.5). They are NATIVE operators, not `fns/`
 * entries and not an `if(…)` rewrite: each returns one of its OPERANDS and
 * SHORT-CIRCUITS, so `$a or $default` is `$a` when truthy and the right operand
 * is never evaluated. That is why they cannot be a `FunctionCall` — an argument
 * list is evaluated before dispatch, and `false and (1px + 1em)` must not raise
 * the unit error its right operand carries (§3.4).
 *
 * The test is {@link isTruthy}, §4.4's ONE typed predicate — the same one the
 * `truth` guard uses. No dialect knowledge enters here: a dialect whose
 * truthiness differs lowers its OWN rule into a guard in its OWN grammar
 * (§4.4.2), exactly as `not` does.
 *
 * Unlike arithmetic these do not consult the math mode: there is no CSS value
 * meaning for the words `and` / `or` in this position to preserve, so there is
 * nothing for a `parens-division`-style guard to protect.
 */
function evalLogicalOperation(node: Operation, frame: Frame | null, e: Lane): MaybePromise<EvalValue> {
  if (!e.ev) {
    // Fallback: un-evaluated, variable-resolved source assembly (no folding).
    const left = evalValue(node.left, frame, e);
    const right = evalValue(node.right, frame, e);
    return combine(e, node, [left, right], values =>
      literal(`${emitValue(values[0]!)} ${node.operator} ${emitValue(values[1]!)}`));
  }
  const decidesLeft = node.operator === 'or';
  if (e.s.exports.runtime !== undefined) {
    let decided: MaybePromise<ValueGroup> | undefined;
    const left = (): MaybePromise<ValueGroup> => decided ??= evalTyped(node.left, frame, e);
    const guard = guardValue('truth', node.left);
    return choose(e, {
      node,
      called: node.operator,
      branches: decidesLeft ? [{ guard, value: node.left }, { guard: null, value: node.right }] : [{ guard, value: node.right }, { guard: null, value: node.left }],
      deps: { ...guardDeps(frame, e, false, true), resolveTyped: left },
      located: run => run(),
      value: taken => taken === node.right ? evalTyped(node.right, frame, e) : left()
    });
  }
  return mapMaybe(evalTyped(node.left, frame, e), left => isTruthy(left) === decidesLeft
    ? left
    : evalTyped(node.right, frame, e));
}

/**
 * Fold a value AST node bottom-up to an internal eval value (a bare-string literal
 * for the static path, or a typed value node/group for a computed
 * operation/function). Lifts to `MaybePromise` only when a function call returns
 * a genuine thenable.
 */
function evalValue(node: ValueNode, frame: Frame | null, e: Lane): MaybePromise<EvalValue> {
  switch (node.type) {
    /*
     * `null` is the ONE literal that does not emit its `src`: it emits nothing
     * and drops the separator that would follow it (§4.3 / ledger M5). It must
     * therefore leave this lane as a VALUE, not as bare bytes — the byte lane
     * has no way to spell "absent", and `literal('')` would leave the join glue
     * behind (`1px  2px`).
     */
    case 'Null':
      return makeNull(true);

      /*
     * Every value LITERAL is inert here: emit its verbatim `src` as a bare string,
     * except an escaped Less quote, whose value semantics intentionally unquote it.
     * CORRECTION 5 — return `literal(node.raw)` (a BARE STRING), never the node
     * object: an AST literal node must not leak into the `EvalValue = ValueGroup | string`
     * lane (a downstream `v.type==='Color'` would misread it as a value object).
     */
    /*
     * [compress] A value CLASSIFIED `Color` (an AST `Color` node — always a `#hex`
     * literal; named colors are `Keyword`, function colors are `FunctionCall`) folds
     * to the shortest of {folded hex, named color}. The fold is selected by the node
     * TYPE, never by sniffing bytes — a `Keyword` in this switch is left verbatim.
     */
    case 'Color':
      return literal(e.compress ? shortestColorFromHex(node.raw) : node.raw);

    case 'Any':
      return dependentRead(e, e.s.snapshotValues?.get(node)) ?? writtenAny(node, frame, e);
    case 'Keyword':
    case 'Comment':

    /* A selector capture is the selector list `&` is (ledgers P49, P50). */
    case 'SelectorCapture':
      return node.type === 'SelectorCapture' ? selectorValue(node.components) : literal(node.type === 'Comment' ? node.text : node.raw);
    case 'Dimension':
      /*
       * Typed materialization owns Less's numeric spelling canonicalization
       * (`.3s` → `0.3s`) without a post-render CSS rewrite.
       *
       * [compress] The byte lane (`ev === null`, the preserved-call arg path) keeps
       * a dimension's authored spelling — EXCEPT that `output.compress` folds it by
       * its CLASSIFICATION here, exactly as `emitValueC` does for the typed lane. A
       * `Dimension` is a `Dimension` whatever position it lands in, so `rgba(…,0.1)`
       * trims to `.1` off the node type, never by re-scanning the joined arg string.
       */
      return e.ev
        ? dimensionFromFields(node.number, node.unit, node.raw)
        : literal(e.compress === true ? compressDimensionBytes(node.raw) : node.raw);
    case 'Quoted':
      if (node.interp !== null) {
        if (e.s.exports.runtime !== undefined) {
          /* Typed, so the page is told a string from the text it holds. */
          return evalTyped(node, frame, evaluatingLane(e));
        }
        return evalInterp(node.interp, frame, e.checks === undefined ? e : deriveLane(e, 'unchecked'), content => isLiteral(content)
          ? node.escaped ? content : literal(quotedBytes(content, node.quote))
          : keptInString(content, node));
      }
      return literal(node.escaped ? node.value : node.raw);
    case 'Url': {
      /*
       * Quoting is syntax, not a URL-path inference problem. Preserve it
       * structurally while giving the owning plugin only the target bytes.
       */
      const body = node.value;
      if (body.type === 'Quoted') {
        const address = (content: EvalValue): EvalValue => {
          if (!isLiteral(content)) {
            return content;
          }

          /*
           * Less `~"…"` / `~'…'` is an escaped string value: inside a URL it
           * deliberately strips both the escape marker and its quote wrapper.
           * Its content is opaque (ledger V3), so no URL option touches it:
           * `url(~"'b.png'")` stays `url('b.png')`, where `rootpath` wrote the
           * bad-url token `url(root/'b.png')` and `urlArgs` the invalid
           * `url('b.png'?v=1)` (orchestrator judgments under owner delegation
           * 2026-10-06 and 2026-10-07).
           */
          if (body.escaped) {
            skippedUrlOption(node, content, e);
            return literal(`url(${content})`);
          }
          const target = e.s.context?.transformUrl(content, true) ?? content;
          return literal(`url(${body.quote}${target}${body.quote})`);
        };
        return body.interp === null ? address(body.value) : evalInterp(body.interp, frame, e.checks === undefined ? e : deriveLane(e, 'unchecked'), address, TEXT_URL);
      }
      if (body.type === 'Any') {
        const target = e.s.context?.transformUrl(body.raw, false) ?? body.raw;
        return literal(`url(${target})`);
      }

      /* [P47/P48] A url's content is not checked as a value. */
      return respell(e, node, evalTyped(body, frame, e.checks === undefined ? e : deriveLane(e, 'unchecked')), (value) => {
        /*
         * Dynamic URL content — `url(@var)` / any non-literal — gets the same URL
         * transform (rootpath/rewriteUrls/urlArgs) an authored `url("…")` gets. A
         * string's quote is syntax, read from the typed string: transform its
         * content and keep the quote around it. An escaped string is opaque
         * (ledger V3): no URL option touches it, as none touches `url(~"…")`
         * written directly. Anything else is transformed whole.
         */
        if (!isValueGroupArray(value) && value.type === 'Quoted' && !value.escaped) {
          const target = e.s.context?.transformUrl(value.value, true) ?? value.value;
          return literal(target === value.value ? `url(${emitValue(value)})` : `url(${value.quote}${target}${value.quote})`);
        }
        if (!isValueGroupArray(value) && (value.type === 'Quoted' || (value.type === 'Any' && value.escapedQuote !== ''))) {
          const content = emitValue(value);
          skippedUrlOption(node, content, e);
          return literal(`url(${content})`);
        }
        const raw = emitValue(value);
        const target = e.s.context?.transformUrl(raw, false) ?? raw;
        return literal(`url(${target})`);
      }, TEXT_URL);
    }
    case 'Lookup': {
      /*
       * All four old reference kinds land here. `kind` is the discriminator that
       * used to be the node TYPE — `entry` was `DeclarationReference`, `prop` was
       * `PropertyReference`, `var` was `VariableReference`, and a `var` whose
       * `name` is a NODE is what `VarIndirect` (`@@x`) used to be.
       */
      if (node.kind === 'var') {
        return mapMaybe(lookupName(node, frame, e), (nm) => {
          const hit = varHit(frame, nm, node.scope, e);
          if (!hit) {
            return unresolvedRef(node, nm, frame, e);
          }
          if (exposedName(e.s.exports, hit) !== undefined) {
            return evalTyped(node, frame, evaluatingLane(e));
          }
          return hit.evaluated !== null
            ? reachedEvaluated(e, hit.evaluated)
            : isMixinReference(hit.value)
              ? readMixinReference(e, node, hit.value)
              : whileReached(e, () => withExcluded(e, hit.value, hit.frame, hit.at, () => evalBinding(hit.value, hit.frame, e, node)), node);
        });
      }

      /* `$` keeps its spelling; `&` is the selector of the rule it is in ({@link parentSelectorBranches}). */
      if (node.kind === 'entry' || node.kind === 'parent') {
        return node.kind === 'entry'
          ? literal(node.raw)
          : mapMaybe(parentSelectorBranches(frame, e), selectorListValue);
      }

      const hit = resolvePropAccessor(node, frame, e);
      return hit.merged
        ? mergedPropertyBytes(hit.merged, e)
        : withExcluded(e, hit.value, hit.frame, 0, () => evalBinding(hit.value, hit.frame, e, node));
    }
    case 'Important':
      /*
       * [important] Less `importantScope`: the importance rides on this wrapper, NOT
       * the emitted bytes — signal the enclosing declaration (via the sink) and emit
       * the inner value with no inline `!important` (`@v: @c !important` → `#888`, the
       * declaration adds one `!important`). Absent a sink (importance-irrelevant
       * position), the inner value emits unchanged.
       */
      markImportant(e);
      return evalValueSlot(node.value, frame, e);
    case 'Sequence':
      return joinSpacedBytes(node, frame, e);
    case 'List': {
      /*
       * Emit each item's bytes joined by the canonical List separator fact. Source
       * spacing is canonical by default. When the parser retained an authored
       * newline/indent (or other output-bearing trivia) at an explicit List
       * boundary, replay that side-table run without adding a public `separators`
       * field to the semantic List shape. Inline comma spacing remains canonical
       * (`a,b` -> `a, b`); only a boundary containing a line break is replayed.
       */
      const items = node.value.map(it => evalValueSlot(it, frame, e));
      return combine(e, node, items, (vals) => {
        validateItemUnits(vals, node.value, node, e);

        const compress = e.compress === true;
        const glue = sepGlue(node.sep, compress);
        const authored = valueLayoutOf(node);

        /* [null] An elided item takes its separator with it (§4.3): dart-sass
         * emits `b: 1px, null, 2px` as `b: 1px, 2px`, with ONE comma. */
        let out = '';
        let empty = true;
        for (let index = 0; index < vals.length; index += 1) {
          const item = vals[index]!;
          if (!isLiteral(item) && isElided(item)) {
            continue;
          }
          const bytes = emitValueC(item, e);
          if (!empty) {
            out += itemBoundary(authored?.[index - 1], glue, compress, bytes);
          }
          out += bytes;
          empty = false;
        }
        return empty && vals.length > 0 ? NULL : literal(out);
      });
    }
    case 'Branch':
      /*
       * [P38] A branch argument (`style(--x: @{v}): @c`) keeps its shape: the
       * condition and value are evaluated like any value, and the colon is the
       * branch's own syntax. An omitted value keeps the bare colon (`cond:`).
       */
      return combine(e, node, [evalValueSlot(node.condition, frame, e), evalValueSlot(node.value, frame, e)], (parts) => {
        return literal(writtenBranch(emitValueC(parts[0]!, e), emitValueC(parts[1]!, e)));
      });
    case 'Block': {
      /*
       * Less `~(...)` retains its typed inner value for list operations but
       * escapes the delimiters at emission time.
       */
      if (node.escaped) {
        return evalValueSlot(writtenListValue(node, e.s), frame, e);
      }
      const computation = node.delimiter === 'paren' ? groupComputation(node, frame, e) : null;
      const reached = node.delimiter === 'paren' && e.reached && groupsOneValue(node);
      const ctx = node.delimiter === 'paren' ? deriveLane(e, 'paren') : e;

      /*
       * Read typed where the value's type decides the spelling: a `.jess` `$( … )`
       * splice, so math it kept as written is still the kept expression; and a
       * group a reference reached or one around a reference, a conditional, a
       * computed mixin argument or an escaped string, so text in it carries the
       * group ({@link isOpaqueText}). A call and math say their own type on this
       * lane, and a written condition a reference names is written by it.
       */
      const escaped = !isValueSlotArray(node.value) && node.value.type === 'Quoted' && node.value.escaped;
      const inner = e.ev && (reached || escaped || (computation !== null && computation.type !== 'FunctionCall'
        && computation.type !== 'Operation' && computation.type !== 'Expression' && computation.type !== 'Condition'))
        ? evalTypedSlot(node.value, frame, ctx)
        : evalValueSlot(node.value, frame, ctx);

      /*
       * §12.6c: a bracketed value emits VERBATIM. Balanced `[ … ]` is a valid
       * CSS simple block in any declaration value (css-syntax-3), so the emitter
       * never rejects one — grid `<line-names>` validity (`'[' <custom-ident>* ']'`,
       * the one property-value grammar that gives `[ … ]` meaning) is a
       * PROPERTY-specific concern that belongs in the lint/diagnostic layer, not
       * here where the property is unknown.
       *
       * A paren group is consumed only by what computes in it
       * ({@link groupComputation}): `(1px + 2px)` is `3px`, while math `operate`
       * kept and a call written out as-is ({@link groupAsWritten}) keep the
       * parens, and so does every group nothing computes in; text carries its
       * group ({@link textGroup}). Bytes from a call or an operation are what nothing
       * computed — a call re-emitted as written, math on the non-evaluating lane.
       */
      return respell(e, node, inner, (v): EvalValue => {
        if (node.delimiter !== 'paren') {
          return isLiteral(v)
            ? literal(`${delimiterOpen(node.delimiter)}${v}${delimiterClose(node.delimiter)}`)
            : makeBlock(v, node.delimiter, node.escaped);
        }
        if (reached) {
          return isLiteral(v) ? v : reachedGroup(v, e, computation?.type === 'FunctionCall');
        }
        if (isLiteral(v)) {
          return computation === null || !e.ev || computation.type === 'FunctionCall' || computation.type === 'Operation'
            ? literal(`(${v})`)
            : v;
        }
        return computation === null ? writtenGroup(v) : keepAuthoredGroup(v, e, computation.type === 'FunctionCall');
      });
    }
    case 'Expression': {
      const unlowered = unloweredCall(node, frame, e);
      if (unlowered !== null) {
        return evalValue(unlowered, frame, e);
      }

      /*
       * A `$( … )` COMPUTATION BOUNDARY opens the math context but owns no output
       * delimiters — the `$(` and `)` are the marker, not a value's syntax. It stays
       * transparent even when the inner folds to bytes, which an authored group does
       * not (`$(foo)` -> `foo`, but `$((foo))` -> `(foo)`). `exprBoundary` marks the
       * position for a value-position `Condition` (§7.1).
       */
      if (!e.ev && isAuthoredGroupExpression(node)) {
        /*
         * Not evaluated here (a preserved call re-emits its arguments), so the
         * boundary does not compute — and a boundary the author spelled as a
         * paren group (Less `(a + b)`, ledger P35) keeps its parens, or
         * `percentage((20 / 20))` and `(a + b) * c` would change meaning.
         */
        return respell(e, node, evalValueSlot(node.value, frame, e), v => literal(`(${emitValue(v)})`));
      }
      const computed = evalValueSlot(node.value, frame, deriveLane(e, node._callArgument ? 'callBoundary' : 'parenBoundary'));
      return isAuthoredGroupExpression(node) ? respell(e, node, computed, v => keepAuthoredGroup(v, e)) : computed;
    }
    case 'Condition':
      /*
       * [condition-grammar] Every construct that CONSUMES a condition — Less
       * `if`/`boolean`/`not`/`and`/`or`, Sass `if`, a guard — is lowered by its
       * own grammar into a guard tree (§4.5.3a), so a `Condition` reaching this value
       * lane is an UN-consumed condition — an ordinary/unknown call's arg that merely
       * happened to carry a top-level operator (e.g. a mis-parsed `url(…charset=utf-8…)`).
       * Emit it VERBATIM, exactly as it was spelled, rather than collapsing it to a bool.
       *
       * That premise holds for Less and Sass, where a comparison only ever appears
       * inside `boolean()`, `if()` or a guard. It is FALSE for `.jess`, which by
       * ledger P17 has no `boolean()` at all — so `$( … )` is exactly where a real
       * comparison lands, and "reached the value lane" cannot be the discriminator.
       * The `Expression` node marks that position (§7.1).
       */
      return e.ev && e.exprBoundary ? evalTyped(node, frame, e) : mapMaybe(writtenCondition(node.guard, frame, e), literal);
    case 'Operation': {
      if (node.operator === 'and' || node.operator === 'or') {
        return evalLogicalOperation(node, frame, e);
      }

      /*
       * [P38] A query RELATION — `width > 600px`, `display: grid` — reaches a
       * value position only inside an `<if-test>` call (`media()`,
       * `supports()`, `style()`), where the query grammar built it. It is a
       * condition the browser evaluates, never math or a comparison to fold:
       * its operands are evaluated (a Less variable substitutes) and the
       * relation is emitted as written, spelled as a query prelude spells it.
       * A value comparison is a `Condition`, never an `Operation`.
       */
      if (isQueryRelation(node.operator)) {
        return combine(e, node, [
          evalValue(node.left, frame, e),
          (node.operator === ':' ? styleFeatureValue(node.right, frame, e, literal) : null) ?? evalValue(node.right, frame, e)
        ], values =>
          literal(`${emitValue(values[0]!)}${node.operator === ':' ? ': ' : ` ${node.operator} `}${emitValue(values[1]!)}`));
      }

      /*
       * [value] A `+`/`-` GLUED to a right-hand custom-ident (`5px auto
       * -webkit-focus-ring-color`) is a SIGN on that ident, not subtraction: the
       * parser splits the leading `-` off the keyword into an operator, but the
       * value is a space list whose last item is `-webkit-focus-ring-color`. Only
       * a keyword right operand reaches here glued — a glued numeric (`5px -3px`)
       * parses as a negative Dimension in a List, never an Operation. Non-numeric
       * operands would hit `operate`'s keyword-preserve guard anyway (which has no
       * source span and always spaces the operator); emit the authored glued form
       * here where the spans still exist. `namedColor` right operands stay on the
       * arithmetic path (V13 color coercion). ponytail: "glued" is span-width
       * (one authored space before the sign); a rare double-space before falls
       * back to the spaced form, which Less would collapse anyway. Where
       * operands are read as `.scss` and `.jess` read them (V36) a keyword
       * operand is an error, and those grammars already read a glued sign:
       * `.scss` `c +d` is an operation by its grammar's choice.
       */
      if ((node.operator === '-' || node.operator === '+')
        && e.ev?.sassOperands !== true
        && node.right.type === 'Keyword'
        && namedColor(node.right.raw) === undefined
        && operationSignGlued(node)) {
        const l = evalValue(node.left, frame, e);
        const r = evalValue(node.right, frame, e);
        return combine(e, node, [l, r], values =>
          literal(`${emitValue(values[0]!)} ${node.operator}${emitValue(values[1]!)}`));
      }
      if (!e.ev) {
        // Fallback: un-evaluated, variable-resolved source assembly (no math).
        const l = evalValue(node.left, frame, e);
        const r = evalValue(node.right, frame, e);
        return combine(e, node, [l, r], values =>
          literal(`${emitValue(values[0]!)} ${node.operator} ${emitValue(values[1]!)}`));
      }

      /*
       * §4.6 — an operation AUTHORED inside a css-values-4 §10 math function
       * preserves its authorship: `calc($val / 2)` resolves the variable and
       * returns `calc(8px / 2)`, and `min(1em - 2px)` stays `min(1em - 2px)`
       * rather than collapsing to a dimensionally false `-1em`. `$( … )` is the
       * explicit opt-in to fold, which is why `calc($($val / 2))` still gives
       * `4px`.
       *
       * The flag is a parse-time POSITIONAL fact and NOT the whole rule. It
       * decides only that the fold is declined here; when it is absent,
       * `node.mathOutsideParens` — the dialect's math policy, also decided at
       * parse (§12.6b) — says whether math happens with no enclosing context,
       * and if it does, `unitMode` decides whether a cross-unit pair folds,
       * preserves as `calc(…)`, or raises (§4.7).
       *
       * BOTH inputs are now node facts, which is the polarity AST v1 had
       * (`OperationOptions`, a parse-time record the evaluator branched on and
       * never re-derived). The ambient `e.modes.mathMode` read this line used
       * to make was the v2 regression: a dialect difference must be carried by
       * what the LOWERED NODE says, never by a mode the evaluator reads from
       * config — the rule that removed `equalityMode` (§5.1).
       *
       * `calcDepth` survives BELOW the flag, and only there. The `.less` and
       * `.scss` grammars do not set `inMathFunction` yet — routing their math
       * names needs a per-dialect argument grammar, because in `.less` a `/`
       * inside a call is a list boundary rather than division — so for those
       * two dialects the ambient depth is still what marks a calc interior,
       * exactly as before. It is dominated by the flag, so a `.css`/`.jess`
       * operation never consults it.
       */
      const ev = e.ev;
      const shouldOperate = (!node.inMathFunction || e.channels !== undefined)
        && ((e.calcDepth ?? 0) > 0
          || node.mathOutsideParens
          || (e.parenFrames?.at(-1) ?? false));
      if (!shouldOperate) {
        const l = evalValue(node.left, frame, e);
        const r = evalValue(node.right, frame, e);
        return combine(e, node, [l, r], (values) => {
          const bytes = `${keptOperand(node, node.left, values[0]!, e)} ${node.operator} ${keptOperand(node, node.right, values[1]!, e)}`;

          /*
           * An operation preserved because it was authored inside a math
           * function is ONE expression, not bytes to be re-sniffed. Handing
           * back a bare string sends it through `force`, which reads
           * `8px / 2` as a slash LIST — and a List is not a calc argument, so
           * `calc($val / 2)` came back as `8px / 2` with the wrapper dropped.
           * It is arithmetic, what the `calc()` around it holds.
           */
          return node.inMathFunction ? writtenPercent(node.operator, values, e.modes, ev) ?? writtenMath(node, [values[0]!, values[1]!], bytes, values, ev.cssMath !== undefined) : literal(bytes);
        });
      }

      /*
       * Operands are materialized TYPED (tag sourced from the parse), not
       * re-sniffed. An operation that operates was not written inside a math
       * function, so a `calc()` that reads its value — through a `$( … )` or a
       * variable — does not change how it computes: under `strict` two units
       * that do not convert still raise here, and under `preserve` the kept
       * `calc(…)` still reaches the boundary that warns about it (ledger F8).
       */
      return combine(e, node, [mapMaybe(evalTyped(node.left, frame, e, false, ARG_OPERAND), coerceNumberWord), mapMaybe(evalTyped(node.right, frame, e, false, ARG_OPERAND), coerceNumberWord)], (values) => {
        const keeps = keepsOperation(node, e, values[0]!, values[1]!);
        try {
          /*
           * The operand rule (ledger V36) reads the values, never their written
           * parens (J16). Inside a `calc()` the math is CSS's (J16, V31); a math
           * function's and a written-out call's arguments keep such math as
           * written rather than reject it ({@link Lane.keepsMath}).
           */
          return checkedOperation(node.operator, values[0]!, values[1]!, ev, keeps || (node.operator === '/' && node.mathOutsideParens))
            ?? (e.channels !== undefined && !channelMath(node.operator, values[0]!, values[1]!) ? rejectChannelMath(node.operator) : undefined)
            ?? rememberUnitOwner(e.s.exports, operated(
              node,
              [spelledOperand(node.left, mathOperand(values[0]!, node.operator, ev, e), frame, e), spelledOperand(node.right, mathOperand(values[1]!, node.operator, ev, e), frame, e)],
              ev,
              e,
              keeps
            ), node);
        } catch (error) {
          throwUnitArithmetic(error, node, e);
        }
      }, node.operator);
    }

    /* An empty list a call or a reference yields in `.scss` and `.jess` writes no CSS value (ledger P51). */
    case 'FunctionCall':
      return e.ev?.sassOperands === true ? mapMaybe(evalCall(node, frame, e, false), value => writtenResult(value, node, e.s)) : evalCall(node, frame, e, false);
    case 'IfValue': {
      const unlowered = unloweredCall(node, frame, e);
      if (unlowered !== null) {
        return evalValue(unlowered, frame, e);
      }

      /* An unmatched Less `if(@c, a)` is empty bytes, exactly what an absent
       * value emits. An unmatched CSS `if()` in SCSS or `.jess` is no value, so
       * its declaration is not written, as Dart Sass writes none for `null`. */
      return evalIfValue<EvalValue>(node, frame, node._asCall === null ? e : deriveLane(e, 'call'), (taken, ae) => taken === undefined
        ? (node._asCall === null ? NULL : literal(''))
        : evalValueSlot(taken, frame, ae), kept => kept);
    }
    case 'Interpolation':
      return evalInterp(node, frame, e);
    case 'Reference':
      return e.ev?.sassOperands === true ? mapMaybe(evalReference(node, frame, e), value => writtenResult(value, node, e.s)) : evalReference(node, frame, e);
    case 'Range': {
      const values = [evalValue(node.start, frame, e), evalValue(node.end, frame, e)];
      if (node.step !== null) {
        values.push(evalValue(node.step, frame, e));
      }
      return combine(e, node, values, resolved => literal(`${emitValue(resolved[0]!)}${node.includeStart ? '' : '>'} to ${node.includeEnd ? '' : '<'}${emitValue(resolved[1]!)}${node.step === null ? '' : ` step ${emitValue(resolved[2]!)}`}`));
    }
    case 'AnonymousMixin':
      /*
       * An anonymous mixin reaching a value position is not byte-serializable:
       * it can only be *called* (`@dr()`). Written as a declaration's value
       * (`checks`) it fails the compile at that declaration and never prints an
       * empty value (ledger P37). This is the value the emit resolved, so a value
       * lambda that yields it ran once. A function argument is written from the
       * block's evaluated body ({@link writtenRulesetArgument}); anywhere else it
       * folds to empty bytes.
       */
      return typeof e.checks === 'object' ? rulesetOnProperty(e.checks, e) : literal('');
    case 'Collection':
      return evalCollection(node, frame, e);
    case 'NestedPropertyBlock':
      return node.base === null ? literal('') : evalValueSlot(node.base, frame, e);
  }
}

/**
 * A {@link Collection} reaching a value/arg position — an SCSS map literal
 * (`$m: (a: 1, b: 2)`, lowered to a Collection at parse) passed to a function, or
 * the authorable Jess collection `$m: #{ a: 1; b: 2 }` — evaluates to the
 * value-domain map (`value-eval.ts` `Collection`). SCSS nested-property syntax
 * uses a distinct `NestedPropertyBlock`; it never projects structural entries
 * into this data-only value type.
 *
 * Producing a typed map (rather than the bytes it renders to) is what makes map
 * functions possible: a value-domain `Fn` receives the entries themselves. Its
 * `bytes` remain the CANONICAL Jess collection spelling `{ a: 1; b: 2 }` (`{}`
 * when empty), never the Sass paren-map syntax, which is SCSS *input* syntax the
 * parser lowers away — so every existing byte consumer is unmoved.
 *
 * Keys and values are evaluated as typed slots, so SCSS map keys keep the shape
 * they were authored with and nested maps stay maps rather than collapsing to
 * bytes.
 *
 */
function evalCollectionEntries(
  node: Collection | AnonymousMixin,
  frame: Frame | null,
  e: Lane,
  projectMixinValues = false
): MaybePromise<CollectionOverlay<ValueCollectionEntry>> {
  const entries = new CollectionOverlay<ValueCollectionEntry>();
  const addSpread = (spread: ValueGroup): void => {
    if (!isCollection(spread)) {
      const actual = isValueGroupArray(spread) ? 'sequence' : spread.type;
      throw new TypeError(`Collection spread expected Collection, got ${actual}`);
    }
    for (const entry of spread.entries) {
      entries.set(entry.key, entry);
    }
  };
  const addEntry = (important: boolean, key: ValueGroup, value: ValueGroup): void => {
    const entry: ValueCollectionEntry = important
      ? { key, value, important: true }
      : { key, value };
    entries.set(key, entry);
  };
  const run = (start: number): MaybePromise<CollectionOverlay<ValueCollectionEntry>> => {
    const source = node.type === 'AnonymousMixin' ? node.rules : node.entries;
    for (let index = start; index < source.length; index += 1) {
      const item = source[index]!;
      if (item.type === 'CollectionSpread') {
        if (!isValueSlotArray(item.value) && item.value.type === 'Collection') {
          const spreadEntries = evalCollectionEntries(item.value, frame, e, projectMixinValues);
          if (isThenable(spreadEntries)) {
            return mapMaybe(spreadEntries, (resolved) => {
              for (const entry of resolved.items) {
                entries.set(entry.key, entry);
              }
              return run(index + 1);
            });
          }
          for (const entry of spreadEntries.items) {
            entries.set(entry.key, entry);
          }
          continue;
        }
        const spread = evalTypedSlot(item.value, frame, e, projectMixinValues);
        if (isThenable(spread)) {
          return mapMaybe(spread, (resolved) => {
            addSpread(resolved);
            return run(index + 1);
          });
        }
        addSpread(spread);
        continue;
      }

      if (item.type !== 'CollectionEntry' && item.type !== 'Declaration' && item.type !== 'VariableDeclaration') {
        continue;
      }

      const valueSlot = item.value;
      const important = item.type === 'VariableDeclaration' ? false : item.important;
      const directKey = item.type === 'VariableDeclaration'
        ? makeKeyword(item.name)
        : item.type === 'Declaration' && typeof item.name === 'string'
          ? makeKeyword(item.name)
          : undefined;
      let key: MaybePromise<ValueGroup>;
      if (directKey !== undefined) {
        key = directKey;
      } else if (item.type === 'CollectionEntry') {
        key = evalTypedSlot(item.key, frame, e, projectMixinValues);
      } else if (item.type === 'Declaration') {
        key = typeof item.name === 'string'
          ? makeKeyword(item.name)
          : evalTypedSlot(item.name, frame, e, projectMixinValues);
      } else {
        key = makeKeyword(item.name);
      }
      if (isThenable(key)) {
        return mapMaybe(key, (resolvedKey) => {
          const value = isMixinCallValue(valueSlot)
            ? force(literal(''))
            : projectMixinValues && node.type === 'AnonymousMixin'
              && !isValueSlotArray(valueSlot) && valueSlot.type === 'AnonymousMixin'
              ? evalCollection(valueSlot, frame, e, true)
              : evalArgument(valueSlot, frame, e, ARG_NONE, projectMixinValues);
          return mapMaybe(value, (resolvedValue) => {
            addEntry(important, resolvedKey, resolvedValue);
            return run(index + 1);
          });
        });
      }
      const value = isMixinCallValue(valueSlot)
        ? force(literal(''))
        : projectMixinValues && node.type === 'AnonymousMixin'
          && !isValueSlotArray(valueSlot) && valueSlot.type === 'AnonymousMixin'
          ? evalCollection(valueSlot, frame, e, true)
          : evalArgument(valueSlot, frame, e, ARG_NONE, projectMixinValues);
      if (isThenable(value)) {
        return mapMaybe(value, (resolvedValue) => {
          addEntry(important, key, resolvedValue);
          return run(index + 1);
        });
      }
      addEntry(important, key, value);
    }
    return entries;
  };
  return run(0);
}

function evalCollection(
  node: Collection | AnonymousMixin,
  frame: Frame | null,
  e: Lane,
  projectMixinValues = false
): MaybePromise<Value> {
  return mapMaybe(
    evalCollectionEntries(node, frame, e, projectMixinValues),
    resolved => makeCollection(resolved.items)
  );
}

/**
 * Resolve an interpolation template to bytes (literals + spliced refs).
 *
 * [null] The refs are folded TYPED and emitted here, rather than each being
 * folded straight to bytes: a template with no literal pieces whose every ref
 * elides is itself ABSENT, not empty bytes (§4.3, ledger M5). `.jess` reaches
 * this with `$( … )` — the grammar wraps the `Expression` computation boundary
 * in a single-ref `Interpolation`, so folding that ref to bytes here collapsed
 * `null` to `''` and the declaration emitted `k: ;` instead of dropping. This is
 * the same shape as the `List` and slot-array joins above, which already hand
 * back `NULL` when every member elided; the boundary is now transparent to
 * null-ness instead of a downstream re-check reconstructing it.
 *
 * A template WITH literal pieces is authored bytes around a splice (`"v${x}"`),
 * so it stays a literal: §4.3 measures `b: "v#{$x}"` as `b: "v"`, not a drop.
 * A ref spliced beside other pieces (`@{n}px`) is text, read as a string's
 * splice is [P47/P48]: it is not checked as a CSS value.
 *
 * `finish` makes the value the template is in (a string, a `url()`) from its
 * text. `how` is `TEXT` where a `var()` cannot stand for a ref: in one of those,
 * or beside other pieces.
 */
function evalInterp(node: Interpolation, frame: Frame | null, e: Lane, finish: (content: EvalValue) => EvalValue = content => content, how: typeof TEXT | typeof TEXT_URL | undefined = node.parts.length === 1 ? undefined : TEXT): MaybePromise<EvalValue> {
  const lone = node.parts.length === 1 ? node.parts[0]! : undefined;
  const ei = lone !== undefined && 'ref' in lone && lone.ref.type === 'Expression'
    ? e
    : spliceCtx(lone === undefined && e.checks !== undefined ? deriveLane(e, 'unchecked') : e);

  const pieces: Array<MaybePromise<EvalValue>> = [];
  for (const part of node.parts) {
    pieces.push('lit' in part ? part.lit : !part.unquote ? evalValue(part.ref, frame, ei) : how === undefined ? unquotedRef(part.ref, frame, ei) : evalTyped(part.ref, frame, ei, false, ARG_SPLICE));
  }
  const spliced = (values: EvalValue[]): EvalValue => {
    let bytes = '';
    let elided = true;
    for (let index = 0; index < values.length; index += 1) {
      const part = node.parts[index]!;
      const value = values[index]!;
      if ('lit' in part) {
        elided = false;
        bytes += part.lit;
        continue;
      }
      if (isLiteral(value) || !isElided(value)) {
        elided = false;
      }

      /*
       * §4.7 — THE SAME BOUNDARY THE DECLARATION-VALUE PATH APPLIES (`evalBytes`).
       * Emitting a typed value to bytes IS consuming it, so this splice is a final
       * typed-value boundary in exactly the sense `validateFinalUnits` is written
       * over, and the `unitMode` ladder must answer here too: `strict` throws,
       * `loose`/`preserve` warn. A `.jess` `$( … )` answers to the same ladder;
       * its dialect only changes the default rung to `strict` (owner 2026-10-06).
       *
       * Without this the ladder was reachable only through a code path, not over a
       * construct (SEMANTIC-INVARIANTS 1), and one value printed different bytes in
       * different positions (invariant 2): `.scss` `k: 1px * 2px` threw under
       * `strict` and warned otherwise, while the `.jess` spelling of the very same
       * operation — `k: $(1px * 2px)`, which the grammar wraps in a single-ref
       * `Interpolation` — folded to bytes here and reached the boundary as an opaque
       * string, so it silently emitted `2px` in every mode. That is the ledger's
       * F7(b) hole, and §4.7's table is written in the `$( … )` spelling, so the
       * rung that throws had no reachable site at all.
       */
      if (!isLiteral(value)) {
        validateValueGroupUnits(value, e.modes, part.ref, e);

        /* A lone `$( … )` that kept its math is that kept math, so a math function reading it writes its arithmetic, never a nested `calc()`. */
        if (part === lone && !isValueGroupArray(value) && keptMathOf(value) !== undefined) {
          return value;
        }
      }
      bytes += emitSplice(part.unquote && !isLiteral(value) && !isValueGroupArray(value) && value.type === 'Quoted' ? value.value : value);
    }
    return elided && values.length > 0
      ? NULL
      : quotedFromLead(node.leadQuoting === true ? values[0] : undefined, literal(resolveEmergentInterp(bytes, frame, ei)));
  };
  return combine(e, node, pieces, values => finish(spliced(values)), how);
}

/**
 * [compress] The context an interpolation splice evaluates in. Spliced bytes
 * become part of a larger token — a selector, a string, a property name — and
 * folding them would change that token (`.s-@{c}` with `@c: #ffffff` is not
 * `.s-#fff`), so compressed output spells them exactly as pretty output does
 * (ledger O3: safe-only).
 */
function spliceCtx(e: Lane): Lane {
  return e.compress ? deriveLane(e, 'splice') : e;
}

/** A Less identifier byte (`@{name}` name class: `-_A-Za-z0-9` + non-ASCII). */
function isInterpNameByte(c: number): boolean {
  return c === 0x2d /* - */ || c === 0x5f /* _ */
    || (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c >= 0x80;
}

/**
 * Re-resolve any `@{ident}` token that EMERGED after a first-pass splice, matching
 * less.js's iterative `Quoted.eval` (`@{box-@{suffix}}` → `@{box-large}` → `100px`;
 * `@{box}-@{suffix}}` where `@box` is `@{box` → `@{box-large}` → `100px`). Each
 * clean `@{name}` whose variable resolves is replaced with its raw bytes; the
 * scan repeats until the string stops changing. A token whose variable is NOT in
 * scope (or resolves asynchronously) is left literal — a non-resolving emergent
 * token never turns a value into an error. Short-circuits when no `@{` remains.
 *
 * Why this reads bytes: its input is not parser output. An emergent token is
 * spliced together from evaluated values — `@box: ~"@{box"` + `-large}` in the
 * `strings` fixture's `weird` case — so no parse of the authored source holds
 * it; the parser's own `@{…}` parts were already resolved structurally above.
 * The nested authored form `@{box-@{suffix}}` could parse as a computed name,
 * but the spliced form would still need this pass.
 */
function resolveEmergentInterp(input: string, frame: Frame | null, e: Lane): string {
  let cur = input;
  while (cur.indexOf('@{') !== -1) {
    let out = '';
    let i = 0;
    let changed = false;
    const n = cur.length;
    while (i < n) {
      if (cur.charCodeAt(i) === 0x40 /* @ */ && i + 1 < n && cur.charCodeAt(i + 1) === 0x7b /* { */) {
        let j = i + 2;
        if (j < n && cur.charCodeAt(j) === 0x2d /* - */) {
          j++;
        }
        const nameStart = j;
        while (j < n && isInterpNameByte(cur.charCodeAt(j))) {
          j++;
        }
        if (j > nameStart && j < n && cur.charCodeAt(j) === 0x7d /* } */) {
          const name = cur.slice(i + 2, j).trim();
          const hit = resolveVarRef(frame, name, 'scoped', e);
          const bound = hit?.value;
          if (hit && bound !== undefined && !isMixinCallValue(bound)) {
            const val = hit.evaluated ?? withExcluded(e, bound, hit.frame, hit.at, () => evalTypedSlot(bound, hit.frame, e, false, ARG_SPLICE));
            if (!isThenable(val)) {
              out += !isValueGroupArray(val) && val.type === 'Quoted' ? val.value : emitAsWritten(val);
              i = j + 1;
              changed = true;
              continue;
            }
          }
        }
      }
      out += cur[i]!;
      i++;
    }
    if (!changed) {
      break;
    }
    cur = out;
  }
  return cur;
}

/**
 * A ref an interpolation splices UNQUOTED (Less `@{name}`): a string is its
 * content, read from the typed string, and an escaped string already is its
 * content, which is never re-read for a quote (ledger V22). Any other value is
 * spliced as it is written in a declaration ({@link ARG_SPLICE}).
 */
function unquotedRef(ref: ValueNode, frame: Frame | null, e: Lane, argument: typeof ARG_SPLICE | typeof ARG_SELECTOR = ARG_SPLICE): MaybePromise<EvalValue> {
  return respell(e, ref, evalTyped(ref, frame, e, false, argument), (value): EvalValue =>
    !isValueGroupArray(value) && value.type === 'Quoted' ? literal(value.value) : value, TEXT);
}

/** A spliced value's bytes: the declaration's, the authored layout between its items included ({@link ARG_SPLICE}). */
const emitSplice = (value: EvalValue): string => isLiteral(value) ? value : emitAsWritten(value);

/* --------------------------------------------------- map / namespace */

/** One resolved declaration in a map/namespace body (name → value in a frame). */
interface DeclEntry {
  name: string;
  value: Binding;
  frame: Frame | null;
  evaluated: ValueGroup | null;
  important: boolean;

  /** The binding order of the variable a namespace member read reached, else 0: a map member reads as of its map (`binding-order.ts`). */
  at: number;
}

/**
 * A resolved map/namespace rules: its members split into Less's two DISJOINT
 * lookup namespaces — `byProp` (CSS declarations, read by a bare / `$name` key)
 * and `byVar` (`@var:` declarations, read by an `@name` key) — plus the ordered
 * member list for numeric-index access. The two maps never fall back to each other
 * (Less 4.x: `#ns[a]` errors when only `@a` exists).
 */
interface DeclMap {
  byVar: Map<string, DeclEntry>;
  byProp: Map<string, DeclEntry>;
  list: DeclEntry[];
  unified: boolean;
  valueEntries: CollectionOverlay<DeclEntry> | null;

  /**
   * [namespace-accessor] For a mixin-DISPATCH base (`#ns.m[@x]`), the callee's
   * evaluated scope frame(s) — a `@var` member is read lazily via `lookupVarIn` here,
   * because a mixin's local variables (and nested-call leaked vars) are NOT part of
   * its emitted-declaration output (`byVar` stays empty for this base kind). Frames
   * are in candidate/source order; last match wins (Less per-name last-declaration).
   */
  varFrames: Frame[] | null;

  /**
   * [module namespace] The activation a composed module's members live in. Its
   * `byVar` entries name the members (the module's own declarations); the one a
   * reference selects is then read in this activation ({@link activatedVarMember}).
   */
  activation: Frame | null;
}

/** Pick the member map an accessor key targets (`var` vs `prop`), per its kind. */
function mapForKind(map: DeclMap, kind: 'var' | 'prop'): Map<string, DeclEntry> {
  if (map.unified) {
    return map.byProp;
  }
  return kind === 'var' ? map.byVar : map.byProp;
}

/** [namespace-accessor] Read a `@name` member from a mixin-dispatch base's callee
 *  scope frame(s) — the mixin's local / nested-leaked variables and bound
 *  parameters, which are not part of its emitted-declaration output. A member is
 *  the callee's own: an `@name` its scope only inherits is no member of it (P56).
 *  Last matching frame wins (source order). */
function lookupVarMember(map: DeclMap, name: string, e: Lane): DeclEntry | undefined {
  const frames = map.varFrames;
  if (!frames) {
    return map.activation !== null && hasVariableMember(map.activation, name, e.s) ? activatedVarMember(map.activation, name, e) : undefined;
  }
  let hit: DeclEntry | undefined;
  for (const f of frames) {
    /*
     * The resolve selects a control-flow body's declarations, so the frame's own
     * names are read after it. A name the frame holds only because a call in its
     * body leaked it is read from that leak, never from an outer `@name` the
     * scoped walk reaches first.
     */
    const scoped = varHit(f, name, 'scoped', e);
    const resolved = f.reassign?.has(name) === true
      || (f.activation?.selectedDeclIndex ?? f.declIndex)?.byName.has(name) === true
      ? scoped
      : f.activation?.leaked?.has(name) === true
        ? carriedMap(e.s, lookupLeakedBinding(f, name, e))
        : undefined;

    /*
     * Retain callable bindings as typed members so a later Reference Call step
     * can dispatch them; serialization still decides whether the final result
     * is renderable.
     */
    if (resolved?.value) {
      hit = {
        name, value: resolved.value, frame: resolved.frame, evaluated: resolved.evaluated, important: false, at: resolved.at
      };
    }
  }
  return hit;
}

/** The final local variable member emitted by a mixin-call result.  Less `[]`
 * selects that final result member when the call has no CSS declaration output
 * (the conventional `@return` shape).  The callee frames already carry ordered
 * declaration facts, so this reads them directly without source recovery. */
function lastVarMember(map: DeclMap, e: Lane): DeclEntry | undefined {
  const frames = map.varFrames;
  if (!frames) {
    return undefined;
  }
  let hit: DeclEntry | undefined;
  for (const frame of frames) {
    for (const name of frame.declIndex?.byName.keys() ?? []) {
      const resolved = varHit(frame, name, 'scoped', e);
      if (resolved) {
        hit = {
          name, value: resolved.value, frame: resolved.frame, evaluated: resolved.evaluated, important: false, at: resolved.at
        };
      }
    }
  }
  return hit;
}

/**
 * [loose-key] Value-equality rescan for a bracket key that no NAME matched.
 *
 * `byProp`/`byVar` are keyed by BYTE identity. That is the right O(1) fast path
 * and the wrong definition of "same key": `$foo[red]` and `$foo["red"]` name
 * the same member on string ground (§1). Lookup is LOOSE — the same `=` the
 * guards compare on — so a quoted key and the value it spells name the same
 * member. Numeric subscripts take P15's positional lane before this helper.
 *
 * Fast path PLUS fallback, never a replacement: this is reached only after every
 * byte lookup has already missed, one step before the unresolved-symbol error,
 * so a hit still costs one map probe and a miss costs the scan it was going to
 * pay for with an error anyway. An O(n) scan cannot live on the hit path.
 *
 * The two namespaces stay DISJOINT (`#ns[a]` must not find `@a`): the rescan
 * walks the same map the byte lookup did, and only a `member` key sees both.
 */
function looseMemberLookup(
  map: DeclMap,
  key: string,
  kind: 'var' | 'prop' | 'member',
  e: Lane,
  valueKey?: ValueGroup
): DeclEntry | undefined {
  /*
   * The key is the caller's typed key; a member NAME is an identifier the
   * parser read as a name. Neither is re-read from its bytes.
   */
  const wanted = valueKey ?? makeKeyword(key);
  if (map.valueEntries !== null) {
    return map.valueEntries.get(wanted);
  }
  const ev = e.ev;
  if (!ev) {
    return undefined;
  }
  const scan = (candidates: Map<string, DeclEntry>): DeclEntry | undefined => {
    for (const [name, entry] of candidates) {
      if (name !== key && ev.compare('=', makeKeyword(name), wanted, e.modes)) {
        return entry;
      }
    }
    return undefined;
  };
  if (kind === 'member') {
    return scan(map.byProp) ?? (map.unified ? undefined : scan(map.byVar));
  }
  return scan(mapForKind(map, kind));
}

function resolveDeclarationMember(
  node: Reference,
  frame: Frame | null,
  name: string,
  e: Lane
): DeclEntry | undefined {
  const variable = resolveVarRef(frame, name, 'scoped', e, node);

  /*
   * A module namespace (`@use … as color`, `@-compose … as color`) is bound
   * only at the root, where no property can be declared, so a namespace head
   * and a property are never two candidates for one name (ledger R17).
   */
  const prop = variable !== undefined && readsNamespaceMember(node, variable.value, e.s) ? undefined : resolvePropRef(frame, name, e);
  if (prop && variable) {
    ambiguousMember(node, name, e.s);
  }
  if (prop) {
    return {
      name, value: prop.value, frame: prop.frame, evaluated: null, important: prop.important, at: 0
    };
  }
  return variable === undefined
    ? undefined
    : {
        name, value: variable.value, frame: variable.frame,
        evaluated: variable.evaluated, important: false, at: variable.at
      };
}

/** Collect a body's declarations into name→value maps (+ ordered list). */
function evalToDeclMap(statements: Statement[], frame: Frame | null, e: Lane, activation: Frame | null = null): DeclMap {
  recordMapPropertyTimeline(statements, frame);
  const byVar = new Map<string, DeclEntry>();
  const byProp = new Map<string, DeclEntry>();
  const list: DeclEntry[] = [];
  for (const s of statements) {
    /*
     * A map/namespace body member is either a CSS declaration (`text: white`,
     * read by property name / `$prop`, keyed in `byProp`) or a variable declaration
     * (`@color: blue`, read by `@var`, keyed in `byVar`). Each namespace is
     * source-order last-wins, mirroring Less's per-name last-declaration-wins.
     */
    if (s.type === 'Declaration') {
      const name = typeof s.name === 'string' ? s.name : evalBytesSync(s.name, frame, e);
      const entry: DeclEntry = {
        name, value: s.value, frame, evaluated: null, important: s.important, at: 0
      };
      byProp.set(name, entry); // last-wins
      list.push(entry);
    } else if (s.type === 'VariableDeclaration') {
      const entry: DeclEntry = {
        name: s.name, value: s.value, frame, evaluated: null, important: false, at: 0
      };
      byVar.set(s.name, entry); // last-wins
      list.push(entry);
    }
  }
  return { byVar, byProp, list, unified: false, valueEntries: null, varFrames: null, activation };
}

/**
 * A composed module's variable member: whatever the module's activation binds
 * the name to — configuration overlay, nested `@import` facts and later writes
 * included (spec R6 §E.1) — never the authored value re-read. The store it is
 * read through is {@link memberLookup}'s.
 */
function activatedVarMember(activation: Frame, name: string, e: Lane): DeclEntry | undefined {
  const bound = varHit(activation, name, memberLookup(activation, name), e);
  return bound === undefined
    ? undefined
    : { name, value: bound.value, frame: bound.frame, evaluated: bound.evaluated, important: false, at: bound.at };
}

/**
 * The store a composed module's member is read through. A name the module
 * writes conditionally or reassigns through the live store (`$x ?: v`,
 * `$x := v`, `!default`) is a live variable, read from the activation's final
 * cell, which a configuration seeds and a later hard write replaces. Every
 * other name is read through the scoped store, where a configuration overlays
 * the declared binding. For a plain declaration both stores agree.
 */
function memberLookup(activation: Frame, name: string): VariableLookup {
  return activation.declIndex?.byName.get(name)?.some(({ write }) => 'scope' in write && write.scope === 'live') ? 'live' : 'scoped';
}

function valueCollectionToDeclMap(value: ValueCollection, parent: Frame | null): DeclMap {
  const valueEntries = new CollectionOverlay<DeclEntry>();
  const valueFrame = makeFrame(parent, undefined, null, collectDeclIndex([]), null);
  for (const entry of value.entries) {
    const name = isValueGroupArray(entry.key)
      ? ''
      : entry.key.type === 'Quoted' ? entry.key.value : entry.key.raw;
    const mapped: DeclEntry = {
      name,
      value: EVALUATED_BINDING,
      frame: valueFrame,
      evaluated: entry.value,
      important: entry.important === true,
      at: 0
    };
    valueEntries.set(entry.key, mapped);
  }
  return {
    byVar: new Map(),
    byProp: new Map(),
    list: valueEntries.items,
    unified: true,
    valueEntries,
    varFrames: null,
    activation: null
  };
}

function recordMapPropertyTimeline(statements: readonly Statement[], frame: Frame | null): void {
  if (!frame || frame.propertyTimeline !== undefined) {
    return;
  }
  for (const statement of statements) {
    if (statement.type === 'Declaration') {
      recordPropertyDeclaration(frame, statement, frame);
    }
  }
}

/** Resolve a map/namespace accessor's base to a declaration map + its frame. */

/**
 * [lookup-memo] Cache a PURE base's DeclMap on the resolving frame, keyed by the base
 * node identity, so a repeated `BASE[member]` on the same binding does not rebuild the
 * index per access. Applied ONLY to the pure builders (collection / namespace-selector /
 * detached-ruleset body) — never a mixin-call dispatch, which mutates the caller frame.
 * Stores only when nothing but the base being read is excluded (`storable`,
 * {@link excludesOnly}), so a computed key that referenced an actively-excluded
 * alias is never cached, and never caches a
 * `null` (a not-yet-published base may resolve later). See
 * `docs/design/MIXIN-SCOPING-AND-LOOKUP-MEMO.md` §4.
 */
function memoPureDeclMap(base: object, frame: Frame | null, e: Lane, build: () => DeclMap | null, storable: boolean): DeclMap | null {
  if (!DECLMAP_MEMO_ENABLED || !frame) {
    return build();
  }
  const hit = frame.activation?.declMapMemo?.get(base);
  if (hit) {
    return hit;
  }
  const built = build();
  if (built !== null && storable) {
    (activationOf(frame).declMapMemo ??= new Map()).set(base, built);
  }
  return built;
}

/**
 * Whether nothing is excluded but `base` in `frame`, the base a map read is
 * reading and so always holds ({@link memoPureDeclMap}). Only the cache asks:
 * a map body's members have one frame per activation ({@link mapBodyFrame}), so
 * a cycle through them ends whether the map is cached or not.
 */
function excludesOnly(e: Lane, base: Binding, frame: Frame | null): boolean {
  return e.excluded.size === 0 || (e.excluded.size === 1 && e.excluded.get(base) === frame);
}

/** A list as written, the one `;` ends as an argument or a default (`.m(1px, 2px;)`) included. */
const isAuthoredList = (value: Binding): value is readonly ValueSlot[] | List | Sequence | Block =>
  isValueSlotArray(value) || value.type === 'List' || value.type === 'Sequence' || (value.type === 'Block' && value.escaped === true);

function resolveBaseDeclMap(
  base: Binding,
  frame: Frame | null,
  e: Lane,
  evaluated: ValueGroup | null = null,
  at = 0
): DeclMap | null {
  /* A list is read by position, the one an evaluated binding, a mixin argument's snapshot or an alias (`@l: @k;`) holds included. */
  const listed = evaluated ?? (isAuthoredList(base)
    ? settled(evalTypedSlot(base, frame, followedLane(e), true), 'member lookup', base, e)
    : base.type === 'Any' ? carriedValue(base, frame, e) : undefined);
  if (listed !== undefined && (isValueGroupArray(listed) || listed.type === 'List')) {
    return valueCollectionToDeclMap(
      makeCollection(groupItems(structural(e, listed)).map((value, index) => ({ key: makeDimension(index + 1), value }))),
      frame
    );
  }
  if (isValueSlotArray(base)) {
    return null;
  }

  /*
   * Reading a base into a map evaluates it, so it is excluded in its frame while
   * it is, as a variable's value is while a read evaluates it: a member that
   * reads back to the base reaches an earlier binding of its name, or none.
   */
  return evaluated === null
    ? following(base, frame, e, readBaseDeclMap, at)
    : isCollection(evaluated)
      ? memoPureDeclMap(evaluated, frame, e, () => valueCollectionToDeclMap(evaluated, frame), e.excluded.size === 0)
      : readBaseDeclMap(base, frame, e);
}

/** {@link resolveBaseDeclMap} of the value `reached`, which the call `node` yields: a runaway in it is reported at `node`. */
function expandingDeclMap(node: Reference, reached: Pick<ReachedValue, 'value' | 'frame' | 'evaluated' | 'at'>, e: Lane): DeclMap | null {
  try {
    return resolveBaseDeclMap(reached.value, reached.frame, e, reached.evaluated, reached.at);
  } catch (error) {
    throw runawayMixinError(error, node, e.s);
  }
}

/** {@link resolveBaseDeclMap} of a base that is not already evaluated. */
function readBaseDeclMap(base: Exclude<Binding, readonly ValueSlot[]>, frame: Frame | null, e: Lane): DeclMap | null {
  /* A part of an exposed variable's value is not followed, through an alias of it or a member that holds it either. */
  const held = base.type === 'Lookup' && base.kind === 'var'
    ? resolveVarRef(frame, literalName(base), base.scope, e, base)
    : undefined;
  if (base.type === 'Reference') {
    if (moduleReferenceCall(base, frame, e) !== undefined) {
      /* A script's function is called once for a binding (ledger R1). */
      return memoPureDeclMap(base, frame, e, () => resolveBaseDeclMap(EVALUATED_BINDING, frame, e, moduleCallResult(base, frame, e)?.evaluated), excludesOnly(e, base, frame));
    }
    const resolved = referenceBinding(base, frame, e);
    return resolved === null
      ? null
      : resolved.call === null
        ? resolveBaseDeclMap(resolved.value, resolved.frame, e, resolved.evaluated, resolved.at)
        : expandingDeclMap(base, resolved, e);
  }
  if (base.type === 'Collection') {
    return memoPureDeclMap(base, frame, e, () => {
      const resolved = evalCollection(base, frame, e, true);
      if (isThenable(resolved)) {
        void observed(resolved);
        throw ERR.asyncInSyncPosition({
          node: base,
          ...callSiteLocation(base, e.s),
          meta: { where: 'collection member lookup' }
        });
      }
      if (!isCollection(resolved)) {
        throw new TypeError('Collection evaluation did not produce a Collection value');
      }
      return valueCollectionToDeclMap(resolved, frame);
    }, excludesOnly(e, base, frame));
  }

  /*
   * A namespace / mixin-path base (`#ns.options`, `.alias`, `#library.add-one(1px)`)
   * is a `MixinCall`: dispatch it and treat its EMITTED members as the map. A plain
   * ruleset (`#ns1 {}`) dispatches as a zero-arg rule-mixin, so this one path serves
   * both namespace descents and single-segment ruleset/mixin bases.
   */
  if (base.type === 'MixinCall') {
    return frame ? declMapFromMixinCall(base, frame, e) : null;
  }

  /*
   * A `#namespace` / `.map` selector base → the union of matching rulesets' decls.
   * The base is an opaque selector fragment (`Any`) or a bare ident (`Keyword`).
   */
  if (base.type === 'Any' || base.type === 'Keyword') {
    return memoPureDeclMap(base, frame, e, () => {
      const sel = base.raw;
      for (let f = frame; f; f = f.parent) {
        const rules = f.activation?.rulesets !== undefined || f.statements ? frameRulesets(f)?.get(sel) : undefined;
        if (rules?.length) {
          const body = rules.flatMap(r => r.rules);
          return evalToDeclMap(body, mapBodyFrame(rules, f, body, false), e);
        }
      }
      return null;
    }, excludesOnly(e, base, frame));
  }

  /*
   * Any other base resolves to a ruleset body through the shared resolver: a
   * direct value block (`AnonymousMixin` / `Collection`), a `@var` bound to one (or, transitively, to another
   * `@map[k]` accessor — the chained-accessor case `@scheme: @m[@k]; @scheme[@c]`),
   * or a `@map[k]` accessor whose matched member is a detached ruleset. Its body
   * decls (both `prop:` and `@var:` members, via `evalToDeclMap`) are the map.
   */
  const rs = resolveForRuleset(base, frame, e);
  if (rs) {
    /*
     * A composed module's namespace reads its members in the module's own
     * activation, never a second one, and builds that member map once per
     * activation however many compose edges and importers share it.
     * ponytail: the member map is O(own members), built once per activation
     * that is read; a per-name occurrence read needs the activation's declIndex
     * to tell the module's own declarations from facts published into it.
     */
    const module = composedModuleFrame(rs.rules, rs.frame);
    if (module !== null) {
      return memoPureDeclMap(rs.rules, module, e, () => evalToDeclMap(rs.rules, module, e, module), excludesOnly(e, base, frame));
    }
    return memoPureDeclMap(base, frame, e, () => evalToDeclMap(rs.rules, mapBodyFrame(rs.rules, rs.frame, rs.rules, true), e), excludesOnly(e, base, frame));
  }

  /*
   * A base `@var` that holds a mixin CALL (`@p: .mk-map(); @p[text]`), itself or
   * through aliases (`@q: @p;`): dispatch the call where the binding that holds it
   * was made, which is where its arguments read, and treat its EMITTED declarations
   * as the map (the same reconstruction the `each(.mixin(), …)` iterable uses —
   * `forItemsFromMixinCall`).
   */
  return held !== undefined && (held.evaluated !== null || isMixinCallValue(held.value) || isCalleeAlias(held.value) || isAuthoredList(held.value)
    || (held.value.type === 'Any' && carriedValue(held.value, held.frame, e) !== undefined))
    ? resolveBaseDeclMap(held.value, held.frame, e, held.evaluated, held.at)
    : null;
}

/**
 * The frame a map read of a body (`@m[k]` of `@m: { … }`, `#ns[k]`) evaluates
 * the body's members in, `key` naming the body: one per body and activation of
 * `scope`, its lexical frame, made by the first read. A member is then one
 * binding in one frame however many reads build the map, so a member that
 * reads itself back is excluded there and the cycle ends; another activation of
 * `scope` is another frame, and its members other bindings. With no `scope`
 * the body sees nothing outside it, so nothing in it can read it back.
 */
function mapBodyFrame(key: object, scope: Frame | null, rules: Statement[], callable: boolean): Frame {
  const frames = scope === null ? undefined : activationOf(scope).mapBodyFrames ??= new Map();
  let body = frames?.get(key);
  if (body === undefined) {
    body = makeFrame(scope, undefined, callable ? collectMixins(rules) : null, collectDeclIndex(rules), null);
    frames?.set(key, body);
  }
  return body;
}

/** Dispatch a mixin CALL and collect its emitted declarations as a member map
 *  (`prop:` and `@var:` members split into `byProp` / `byVar`), for a namespace /
 *  mixin-path accessor base (`#ns.options[k]`) or a `@p: .mk-map()`-bound base.
 *  Mirrors {@link forItemsFromMixinCall}; nested rules are dropped ({@link capturePartition})
 *  (a map is its declarations). Needs a scratch {@link Emit} — capture is thrown away. */
function declMapFromMixinCall(
  call: MixinCall,
  frame: Frame,
  e: Lane
): DeclMap {
  const em = scratchEmit(e);
  const collected: Leaf[] = [];

  const varFrames: Frame[] = [];

  /*
   * A namespace/map base is resolved from a SYNCHRONOUS lookup, so the expansion
   * must have completed before its emitted members are read. Discarding an
   * awaitable expansion here would silently yield an EMPTY map — a wrong answer,
   * not a missing one.
   */
  const sink = makePlacement(null, collected, MOOT_FLUSH, frame);
  sink.partition = capturePartition();
  settled(expandCall(call, frame, sink, em, undefined, { captureFrames: varFrames }), SYNC_EXPANSION, call, em);
  const byVar = new Map<string, DeclEntry>();
  const byProp = new Map<string, DeclEntry>();
  const list: DeclEntry[] = [];
  for (const leaf of collected) {
    const n = leaf.node;
    let name: string;
    let into: Map<string, DeclEntry>;
    if (n.type === 'Declaration') {
      name = typeof n.name === 'string' ? n.name : evalBytesSync(n.name, leaf.frame, em);
      into = byProp;
    } else if (n.type === 'VariableDeclaration') {
      name = n.name;
      into = byVar;
    } else {
      continue;
    }
    const value = n.value;
    const entry: DeclEntry = {
      name,
      value,
      frame: leaf.frame,
      evaluated: null,
      important: leaf.important === true || (n.type === 'Declaration' && n.important),
      at: 0
    };
    into.set(name, entry);
    list.push(entry);
  }
  return { byVar, byProp, list, unified: false, valueEntries: null, varFrames, activation: null };
}

/**
 * Invoke a value-position lambda ({@link AnonymousMixin} carrying `params`, e.g.
 * the lowered SCSS user `@function`) called as `$f(args)`. Binds args→params with
 * the SAME rules as a MixinDefinition call (positional/named/default/rest, via
 * {@link bindArgs}) — args resolve in the CALLER frame, param defaults in the
 * lambda's DEFINITION frame — then runs the body and returns the value of its
 * `result:` entry, evaluated later in the activation frame. Args that cannot bind
 * and a body that yields no `result:` are errors. What the call yields is read
 * where the call is written, so it has no place of its own in binding order
 * (`at` 0, `binding-order.ts`).
 */
function invokeValueLambda(
  lambda: AnonymousMixin,
  args: CallArg[],
  defFrame: Frame | null,
  callerFrame: Frame | null,
  e: Lane
): { value: ValueSlot; frame: Frame; at: 0 } {
  /*
   * TODO(maybe-promise-sync-islands): a value lambda is invoked from a
   * synchronous value position; neither a parameter default nor binding its
   * arguments can suspend yet.
   */
  let call = syntheticCall(args);
  if (callerFrame !== null) {
    const expanded = settled(expandSpreadArgs(call, callerFrame, e), 'value-lambda argument spread', call, e);
    call = isValueBearingSpreadCall(expanded) ? expanded.call : expanded;
  }
  const bindings = settled(
    bindSyntheticCall(lambda, call, callerFrame, syntheticDefault(defFrame, e, 'lambda parameter default'), e),
    'value-lambda argument binding',
    call,
    e
  );
  if (bindings === null) {
    throw ERR.arity({
      node: lambda,
      meta: { callee: 'function', expectedCount: lambda.params?.length ?? 0, gotCount: args.length }
    });
  }
  const activation = makeFrame(defFrame, lambda.rules, collectMixins(lambda.rules), collectDeclIndex(lambda.rules, bindings), cellsForParams(bindings));
  calledFrom(activation, callerFrame ?? defFrame, activationDepth(callerFrame ?? defFrame, e.s));
  activation.sourceOwner = defFrame ? e.s.context?.bodyOwner(lambda) ?? definitionOwner(lambda.rules, defFrame, e) : null;

  /*
   * The body runs before `result:` is read, in source order, as a mixin body
   * does: a local (`$q: 1`), a parameter reassigned in an `@if`, and a loop's
   * accumulator are written to the activation's live cells. The walk skips
   * the body's `result:` declarations (`lambdaBody`): that value is checked
   * where the call writes it. Anything else it places goes to a sink nobody reads.
   */
  const body = makePlacement(null, [], MOOT_FLUSH, activation);
  body.lambdaBody = true;
  settled(walkBody(lambda.rules, activation, body, scratchEmit(e)), 'value-lambda body', lambda, e);
  const result = lambdaResultValue(lambda.rules);
  if (result === undefined) {
    throw ERR.invalidFunction({
      node: lambda,
      ...callSiteLocation(lambda, e.s),
      meta: { name: 'function', reason: 'its body assigns no `result:`, so the call has no value to yield' }
    });
  }
  return { value: result, frame: activation, at: 0 };
}

/** The lane a built-in's CSS form is evaluated on (`css-form.ts`): its own, as the form is not in the document that called it. */
export function formLane(evaluator: ValueEvaluator, compress: boolean): Lane {
  return createRenderSession(stylesheet([]), { evaluator, compress }, undefined, null, { positions: null, plannedImportDocuments: null, plannedModuleImports: null, pendingPlannedModuleImports: undefined, preparedImportsOwnedByCaller: false, exports: exposedState() });
}

/**
 * A form's parameters as one frame, its call's binding the cells, and its
 * `result:` value, whose whole body it is. A form is nothing but that `result:`,
 * in which no function is called, so one activation serves every call.
 */
export interface FormActivation {
  readonly frame: Frame;
  readonly cells: BindingCell[];
  readonly result: ValueSlot;
  readonly channels: FormChannels | undefined;
}

export function formActivation(lambda: AnonymousMixin): FormActivation {
  const bindings = new Map<string, Binding>(lambda.params?.map(param => [param.name ?? '', NULL_NODE]));
  const cells = cellsForParams(bindings)!;
  const result = lambdaResultValue(lambda.rules)!;
  return {
    frame: makeFrame(null, lambda.rules, null, collectDeclIndex(lambda.rules, bindings, cells), cells),
    cells: [...cells.values()],
    result,
    channels: !isValueSlotArray(result) && result.type === 'FunctionCall' ? formChannels(result, lambda.params) : undefined
  };
}

/**
 * The binder of one call's channels: one lane, however many channels read it. A
 * form's channels are evaluated as a call's ({@link dispatchCall}).
 */
export const channelBinder = (frame: Frame | null, e: Lane): ChannelBinder => (channels) => {
  const lane = deriveLane(e, 'channels', undefined, undefined, channels);
  return slot => evalTypedSlot(slot, frame, lane, true, ARG_INPUT);
};

/** The lane a form's channels read: `channels` bound, already in CSS math, so a math function in a channel derives none. */
export const formChannelLane = (e: Lane, channels: ColorChannels): Lane =>
  deriveLane(deriveLane(deriveLane(e, 'channels', undefined, undefined, channels), 'calc'), 'keepMath');

/** One channel of a form, on {@link formChannelLane}. */
export const evalFormChannel = (slot: ValueSlot, frame: Frame, e: Lane): MaybePromise<ValueGroup> => evalTypedSlot(slot, frame, e, true, ARG_INPUT);

/** A form's `result:` over the values its cells hold. */
export const evalFormResult = (form: FormActivation, e: Lane): MaybePromise<ValueGroup> => evalTypedSlot(form.result, form.frame, e);

/**
 * The call a statement `@ns.a.b(args);` makes in the composed module `activation`, whose
 * member steps start at `from`, and the index of its call step: of the module's `.a` or
 * `#a`, or, past a first name, of what the rule or mixin of that name holds. A variable
 * that holds something to call gives way only to a `.a()` mixin. Null when it is no such call.
 * ponytail: names past the first are classes (`@ns.lib.inner()` is `#lib.inner()`); a
 * nested `#id` needs a spelling of its own.
 */
function composedMemberCall(node: Reference, from: number, activation: Frame, e: Lane): { value: MixinCall; end: number } | null {
  const end = node.steps.findIndex((step, index) => index > from && step.type === 'Call');
  const call = node.steps[end];
  const names = node.steps.slice(from, end).map(step => step.type === 'LookupStep' && step.kind === 'member' && typeof step.name === 'string' ? step.name : null);
  if (call?.type !== 'Call' || names.includes(null)) {
    return null;
  }
  const held = activatedVarMember(activation, names[0]!, e)?.value;
  const callable = held !== undefined && (isCalleeAlias(held) || isMixinCallValue(held) || isValueBlockBinding(held));
  const calls = (name: string): boolean => frameCandidatesInOrder(activation, name, e)
    .some(member => isOwnMember(activation, member) && !(callable && (member.ruleMixin === true || names.length > 1)));
  const head = calls(`.${names[0]}`) ? `.${names[0]}` : `#${names[0]}`;
  if (head.startsWith('#') && (callable || !calls(head))) {
    return null;
  }
  const path = [head, ...names.slice(1).map(name => `.${name}`)].map(selector => mixinPathSegment(' ', selector));
  return { value: withSpan(withArgs(withMixinPath(mixinCall(path.at(-1)!.selector), path.slice(0, -1)), call.args), node._s, node._e), end };
}

/** {@link resolveReferenceResult} for a reader that takes what the reference is bound to, as {@link resolveVarRef} is. */
function referenceBinding(node: Reference, frame: Frame | null, e: Lane, statementCall = false): ReferenceResult | null {
  return structuralHit(resolveReferenceResult(node, frame, e, statementCall), node.raw, e, node);
}

/** `statementCall`: the reference is a statement-position call ({@link rejectComposedMemberCall}). */
function resolveReferenceResult(
  node: Reference,
  frame: Frame | null,
  e: Lane,
  statementCall = false
): ReferenceResult | null {
  let value: ValueSlot | MixinCall = node.base;
  let valueFrame = isHeldCall(node) ? node._home ?? frame : frame;
  let evaluated: ValueGroup | null = null;
  let sourceOwner = valueFrame?.sourceOwner ?? null;
  let call: RecursiveCall | null = null;
  let at = 0;
  let stepIndex = 0;
  const called = moduleCallResult(node, frame, e);

  if (called !== undefined && called.stepIndex < node.steps.length) {
    ({ value, evaluated, stepIndex } = called);
  } else if (!isValueSlotArray(value) && value.type === 'Lookup' && value.kind === 'entry') {
    const head = moduleHead(node, frame, e);
    if (head !== undefined && e.s.moduleReferenceValues?.get(head.binding.value) === null) {
      ({ binding: { value, frame: valueFrame, evaluated, at }, stepIndex } = head);
    }
  }
  if (stepIndex === 0 && !isValueSlotArray(value) && value.type === 'Lookup' && value.kind === 'var') {
    if (typeof value.name !== 'string') {
      return null;
    }
    const resolved = resolveVarRef(valueFrame, value.name, value.scope, e, node);
    if (!resolved) {
      return null;
    }
    ({ value, frame: valueFrame, evaluated, at } = resolved);
    sourceOwner = detachedBinding(valueFrame, value)?.sourceOwner
      ?? sourceOwnerForBody(!isValueSlotArray(value) && isValueBlock(value) ? valueBlockBody(value) : value, valueFrame, e);
  }
  for (; stepIndex < node.steps.length; stepIndex++) {
    const step = node.steps[stepIndex]!;
    if (!isValueSlotArray(value) && value.type === 'Lookup' && value.kind === 'entry') {
      if (step.type !== 'LookupStep' || typeof step.name !== 'string') {
        return null;
      }
      const matched = resolveDeclarationMember(node, valueFrame, step.name, e);
      if (!matched) {
        unresolvedSymbol(node, step.name, e);
      }
      if (matched.important) {
        markImportant(e);
      }
      ({ value, frame: valueFrame, evaluated, at } = matched);
      continue;
    }
    if (step.type === 'Call') {
      /*
       * A value bound to a callable lambda (`$f(args)`) — a param'd or paramless
       * `AnonymousMixin` that yields a `result:` — invokes: bind args→params, run
       * the body, yield `result:`. An `AnonymousMixin` WITHOUT a `result:` entry is
       * an ordinary detached ruleset (spliced elsewhere); leave it untouched so its
       * existing value-position behavior is preserved.
       * `$alias: $fn; $alias(1)` — a variable bound to another variable is still
       * the same callable. Follow the binding chain before deciding what a call
       * means, or the call silently becomes a no-op on the reference itself.
       */
      if (isCalleeAlias(value)) {
        ({ value, frame: valueFrame, evaluated, sourceOwner, call, at } = calleeOf(value, { value, frame: valueFrame, evaluated, sourceOwner, call, at }, e));
      }

      /* A mixin, named directly or held by a variable (`@foo: .m;` → `@foo(red)`), takes the call's arguments. */
      if (isMixinCallValue(value)) {
        value = step.args.length === 0 ? value : withArgs(value, step.args);
      }
      if (!isValueSlotArray(value) && value.type === 'AnonymousMixin'
        && lambdaResultValue(value.rules) !== undefined) {
        /*
         * Only a value lambda (a body that yields `result:`) invokes here. A
         * params-carrying block WITHOUT a `result:` is a `using (…)` content
         * block — a ruleset body spliced with its args bound to those params at
         * the STATEMENT level (`expandReferenceCall`), never a value. Invoking it
         * as a lambda threw `invalidFunction` (its body assigns no `result:`).
         */
        try {
          ({ value, frame: valueFrame, at } = invokeValueLambda(value, step.args, valueFrame, frame, e));
        } catch (error) {
          throw runawayMixinError(error, node, e.s);
        }
        call = node;
        evaluated = null;
      }
      continue;
    }
    const evaluatedItems = evaluated === null
      ? null
      : isValueGroupArray(evaluated)
        ? evaluated
        : evaluated.type === 'List' ? evaluated.value : null;
    if (step.type === 'LookupStep' && typeof step.name !== 'string' && step.kind === 'index' && typeof step.name === 'number'
      && (evaluatedItems !== null || isValueSlotArray(value)
        || (!isValueSlotArray(value) && (value.type === 'List' || value.type === 'Sequence')))) {
      if (evaluatedItems !== null) {
        const index = step.name < 0
          ? evaluatedItems.length + step.name
          : step.indexBase === 0 ? step.name : step.name - 1;
        const item = evaluatedItems[index];
        if (item === undefined) {
          return stepMissed(e.s, node, stepIndex);
        }
        value = EVALUATED_BINDING;
        evaluated = item;
        continue;
      }
      let items: readonly ValueSlot[];
      if (isValueSlotArray(value)) {
        items = value;
      } else if (value.type === 'List') {
        items = value.value;
      } else if (value.type === 'Sequence') {
        items = value.parts;
      } else {
        return stepMissed(e.s, node, stepIndex);
      }
      const index = step.name < 0
        ? items.length + step.name
        : step.indexBase === 0 ? step.name : step.name - 1;
      const item = items[index];
      if (item === undefined) {
        return stepMissed(e.s, node, stepIndex);
      }
      value = item;
      evaluated = null;
      continue;
    }
    if (isValueSlotArray(value)) {
      return stepMissed(e.s, node, stepIndex);
    }
    const calleeMember = value.type === 'MixinCall';

    /* A mixin call expands where the reference is written, as does reading what a call yielded; a runaway is reported there. */
    const map = calleeMember || call !== null
      ? expandingDeclMap(node, { value, frame: valueFrame, evaluated, at }, e)
      : resolveBaseDeclMap(value, valueFrame, e, evaluated, at);
    if (!map) {
      return receiverMissed({ node, frame, lookup: resolveVarRef, optional: e.optional }, stepIndex, e);
    }

    /* Ledger A8: `.name(args)` on a `@compose` namespace in STATEMENT position is a call in the module's own activation. */
    const member = statementCall && map.activation !== null ? composedMemberCall(node, stepIndex, map.activation, e) : null;
    if (member !== null) {
      ({ value, end: stepIndex } = member);
      valueFrame = map.activation;
      evaluated = null;
      continue;
    }
    let matched: DeclEntry | undefined;
    let missingSymbol = node.raw;

    /* The key a computed bracket evaluated to (`[@k]`), which its error names instead of the written key. */
    let missingKey: string | undefined;

    /*
     * [loose-key] The KEY a value-equality rescan would use, captured by the
     * name-keyed branches only. See {@link looseMemberLookup} — this is the
     * fallback arm of a fast path, not a replacement for it.
     */
    let looseKey: string | undefined;
    let looseValueKey: ValueGroup | undefined;
    let looseKind: 'var' | 'prop' | 'member' | undefined;
    if (step.type === 'LookupStep' && typeof step.name === 'string' && step.kind === 'var') {
      /*
       * Less `[@name]` is the variable member named `name`, never a read of a
       * caller's `@name` (owner 2026-11-27); `[@@name]` is the indirection.
       */
      missingSymbol = `@${step.name}`;
      matched = mapForKind(map, 'var').get(step.name) ?? lookupVarMember(map, step.name, e);
    } else if (step.type === 'LookupStep' && typeof step.name === 'string') {
      missingSymbol = step.name;
      looseKey = step.name;
      looseValueKey = makeKeyword(step.name);
      looseKind = 'member';
      const prop = map.valueEntries === null
        ? map.byProp.get(step.name)
        : map.valueEntries.get(looseValueKey);
      const variable = map.unified ? undefined : map.byVar.get(step.name) ?? lookupVarMember(map, step.name, e);
      if (prop && variable) {
        ambiguousMember(node, step.name, e.s);
      }
      matched = prop ?? variable;
    } else if (step.kind !== 'index' && typeof step.name !== 'number') {
      if (step.kind === 'var' && typeof step.name === 'object' && step.name.type === 'Lookup'
        && step.name.kind === 'var' && typeof step.name.name === 'object') {
        /*
         * `[@@name]` is a map-variable indirection: evaluate only its first
         * lookup to obtain the member NAME, then read that named member from
         * this map/call result. Evaluating the VarIndirect value wholesale
         * would perform the second lookup in the caller and lose the map base.
         * `@@name` first resolves `@name` in the lexical accessor scope; only
         * its resulting bytes name a member of this map. The map owner can be a
         * root/detached closure while `@name` is an each/mixin-local binding.
         */
        const name = settled(lookupName(step.name, frame ?? valueFrame, e), 'map member name', step.name, e);
        missingKey = missingSymbol = `@${name}`;
        matched = map.valueEntries?.get(makeKeyword(name))
          ?? mapForKind(map, 'var').get(name)
          ?? lookupVarMember(map, name, e);
      } else if (step.kind === 'prop' && typeof step.name === 'object' && step.name.type === 'Lookup'
        && step.name.kind === 'prop' && typeof step.name.name === 'string') {
        const propKey = step.name.name;
        missingSymbol = `$${propKey}`;

        /*
         * In a map bracket, `$name` selects the property member named `name`.
         * It is not a `$name` read from the caller's declaration timeline.
         */
        matched = map.byProp.get(propKey);
      } else if (typeof step.name === 'object') {
        /* A computed key is read where the lookup is written, as `[@@k]`'s name is: `.jess` `[$k]` is a variable key, like JS (owner 2026-11-27). */
        const evaluatedKey = evalTypedSlot(step.name, frame ?? valueFrame, e, true);
        if (isThenable(evaluatedKey)) {
          void observed(evaluatedKey);
          throw ERR.asyncInSyncPosition({
            node: step.name,
            ...callSiteLocation(step.name, e.s),
            meta: { where: 'collection member key' }
          });
        }
        looseValueKey = unread(e, evaluatedKey);
        looseKind = step.kind === 'member' ? 'member' : step.kind === 'prop' ? 'prop' : 'var';
        let key: string | undefined;
        if (!isValueGroupArray(evaluatedKey) && evaluatedKey.type === 'Dimension') {
          /* P15: a computed numeric subscript is positional before receiver
           * dispatch. Numeric Collection keys remain reachable only through
           * map.get(); they must never win merely because this map has one. */
          key = emitValue(evaluatedKey);
          missingSymbol = step.kind === 'var'
            ? `@${key}`
            : step.kind === 'prop' ? `$${key}` : key;
          const indexBase = step.indexBase ?? 1;
          if (evaluatedKey.unit === '' && Number.isInteger(evaluatedKey.number)
            && (evaluatedKey.number !== 0 || indexBase === 0)) {
            const index = evaluatedKey.number;
            matched = map.list[index < 0 ? map.list.length + index : index - indexBase];
          }
          looseValueKey = undefined;
          looseKind = undefined;
        } else if (map.valueEntries !== null) {
          matched = map.valueEntries.get(evaluatedKey);
        } else {
          key = emitValue(evaluatedKey);
          looseKey = key;
          if (step.kind === 'member') {
            const prop = map.byProp.get(key);
            const variable = map.unified ? undefined : map.byVar.get(key) ?? lookupVarMember(map, key, e);
            if (prop && variable) {
              ambiguousMember(node, key, e.s);
            }
            matched = prop ?? variable;
          } else {
            matched = mapForKind(map, step.kind === 'prop' ? 'prop' : 'var').get(key);
            if (!matched && step.kind === 'var') {
              matched = lookupVarMember(map, key, e);
            }
          }
        }
        if (matched === undefined) {
          missingKey = key ??= emitValue(evaluatedKey);
          missingSymbol = step.kind === 'var'
            ? `@${key}`
            : step.kind === 'prop' ? `$${key}` : key;
        }
      }
    } else {
      if (typeof step.name !== 'number') {
        return null;
      }
      const idx = step.name;
      const i = idx < 0 ? map.list.length + idx : idx - (step.indexBase ?? 1);
      matched = map.list[i] ?? (idx === -1 && map.list.length === 0 ? lastVarMember(map, e) : undefined);
      if (!matched) {
        return stepMissed(e.s, node, stepIndex);
      }
    }
    if (!matched && looseKey !== undefined && looseKind !== undefined) {
      matched = looseMemberLookup(map, looseKey, looseKind, e, looseValueKey);
    }

    /* A member a read is evaluating is excluded from its own lookup, as a variable's value is. */
    if (matched !== undefined && excludedRead(e.s, e.excluded.get(matched.value), matched.value, matched.frame)) {
      matched = undefined;
    }
    if (map.activation !== null) {
      if (matched && map.byVar.get(matched.name) === matched) {
        matched = activatedVarMember(map.activation, matched.name, e);
      }
      if (!statementCall && node.steps[stepIndex + 1]?.type === 'Call') {
        rejectComposedMemberCall(node, matched?.value, missingSymbol, frameOrderedMixins(map.activation, e)?.byName, e.s);
      }
    }
    if (!matched) {
      memberNotFound({ node, frame, lookup: resolveVarRef, optional: false }, stepIndex, missingKey, missingSymbol, e);
    }
    if (matched.important) {
      markImportant(e);
    }
    ({ value, frame: valueFrame, evaluated } = matched);

    /* A map's member reads as of its map; a namespace member as of its own binding. */
    at = matched.at === 0 ? at : matched.at;

    /* A mixin call's member is written in the file that defines the mixin, and read as part of that call. */
    if (calleeMember && valueFrame) {
      call = node;
      sourceOwner = frameOwner(valueFrame, e);
    }
  }
  return { value, frame: valueFrame, evaluated, sourceOwner, call, at };
}

/** A value a reference step reaches, in the frame that owns it. */
interface ReachedValue {
  value: ValueSlot | MixinCall;
  frame: Frame | null;
  evaluated: ValueGroup | null;
  sourceOwner: object | null;

  /** The binding order of the variable the value belongs to, or 0 (`binding-order.ts`). */
  at: number;
}

/** The value a reference reaches, and the call whose activation yielded it, which is still expanding while the value is read. */
interface ReferenceResult extends ReachedValue {
  call: RecursiveCall | null;
}

/** Whether a call step's callee is bound to another binding it names: a variable or a reference. */
function isCalleeAlias(value: ValueSlot | MixinCall): value is Lookup | Reference {
  return !isValueSlotArray(value)
    && (value.type === 'Reference' || (value.type === 'Lookup' && value.kind === 'var' && typeof value.name === 'string'));
}

/**
 * The callable a call step names through `alias`, the binding a variable or
 * reference it is bound to reaches, and so on. Each alias is excluded in its
 * frame while the chain goes on past it, so `@call: @call` reaches its prior
 * parameter binding instead of selecting itself, and a chain that comes back
 * to an alias ends there. `from` is where the chain stands, its value `alias`;
 * the call whose activation yielded a value on the way is kept, the last one
 * the chain passes winning ({@link ReferenceResult}).
 */
function calleeOf(alias: Lookup | Reference, from: ReferenceResult, e: Lane, read: (node: Reference, frame: Frame | null, e: Lane) => ReferenceResult | null = referenceBinding): ReferenceResult {
  const frame = from.frame;
  exclude(e.excluded, alias, frame);
  try {
    /* The alias is read where the binding that holds it was made. */
    const next = inBindingOrder(e.s, from.at, () => alias.type === 'Reference'
      ? read(alias, frame, e)
      : resolveVarRef(frame, literalName(alias), alias.scope, e, alias));
    if (!next) {
      return from;
    }
    const reached: ReferenceResult = {
      value: next.value,
      frame: next.frame,
      evaluated: next.evaluated,
      sourceOwner: alias.type === 'Reference' ? ('sourceOwner' in next ? next.sourceOwner : null) ?? from.sourceOwner : from.sourceOwner,
      call: ('call' in next ? next.call : null) ?? from.call,
      at: next.at
    };
    return isCalleeAlias(next.value) ? calleeOf(next.value, reached, e, read) : reached;
  } finally {
    release(e.excluded, alias, frame);
  }
}

/** The name a reference in a sheet with script modules starts from, `@ns` or the `ns` of `$.ns`, its binding, and the step after it. */
function moduleHead(node: Reference, frame: Frame | null, e: Lane): { name: string; binding: BindingHit; stepIndex: 0 | 1 } | undefined {
  const { base, steps: [first] } = node;
  if (e.s.moduleReferenceValues === undefined || isValueSlotArray(base) || base.type !== 'Lookup') {
    return undefined;
  }
  const member = base.kind === 'entry';
  const name = member ? first?.type === 'LookupStep' && first.name : base.kind === 'var' && base.name;
  if (typeof name !== 'string') {
    return undefined;
  }
  const binding = resolveVarRef(frame, name, member ? 'live' : base.scope, e, node) ?? (member ? resolveVarRef(frame, name, 'scoped', e, node) : undefined);
  return binding === undefined || isValueSlotArray(binding.value) ? undefined : { name, binding, stepIndex: member ? 1 : 0 };
}

/** The module function or form that `steps` of `node`, all of them unless it reads on into what the call returns, call. */
function moduleReferenceCall(
  node: Reference,
  frame: Frame | null,
  e: Lane,
  steps = node.steps
): ModuleMemberCall | undefined {
  const head = moduleHead(node, frame, e);
  const importedPath = head && e.s.moduleReferenceValues?.get(head.binding.value);
  if (head === undefined || importedPath === undefined) {
    return undefined;
  }
  let { name, stepIndex } = head;
  if (importedPath !== null) {
    if (steps.length !== 1 || steps[0]?.type !== 'Call') {
      return undefined;
    }
    const fn = lookupModuleFunction(frame, importedPath);
    return fn === undefined ? undefined : { name: importedPath, call: steps[0], fn, form: undefined };
  }

  /* A form is Less's, so only its reference (`@ns.if(…)`) calls one. */
  const form = stepIndex === 0 ? moduleFormCall(name, steps, head.binding.value, e.s) : undefined;
  if (form !== undefined || steps.length - stepIndex < 2) {
    return form;
  }
  const call = steps[steps.length - 1]!;
  if (call.type !== 'Call') {
    return undefined;
  }
  for (; stepIndex < steps.length - 1; stepIndex++) {
    const step = steps[stepIndex]!;
    if (step.type !== 'LookupStep' || step.kind !== 'member' || typeof step.name !== 'string') {
      return undefined;
    }
    name += `.${step.name}`;
  }
  const fn = lookupModuleFunction(frame, name.toLowerCase());
  return fn === undefined ? undefined : { name, call, fn, form: undefined };
}

/** {@link referenceBinding}, or `null` for a module function's call: it reaches no binding, its value is what it returns. */
const resolveUncalled = (node: Reference, frame: Frame | null, e: Lane): ReferenceResult | null =>
  moduleReferenceCall(node, frame, e) === undefined ? referenceBinding(node, frame, e) : null;

function evalModuleReferenceCall(
  node: Reference,
  frame: Frame | null,
  e: Lane,
  steps = node.steps
): MaybePromise<EvalValue> | undefined {
  const selected = moduleReferenceCall(node, frame, e, steps);
  if (selected === undefined) {
    return undefined;
  }
  const call = moduleCallNode(node, selected, e.s);
  if (!e.ev) {
    return literal(node.raw);
  }
  return selected.fn === undefined
    ? (steps.length > 2 ? undefined : evalIntrospection(call, frame, e)) ?? rejectModuleCall(node, selected, `expected \`${selected.form}\``, e.s)
    : dispatchCall(call, frame, deriveLane(e, 'call'), e.ev, selected.fn, 'imported');
}

/** What the call a reference reads into (`@ns.fn(…)[key]`) returns, and the step after it, when it calls a script module's function. */
function moduleCallResult(node: Reference, frame: Frame | null, e: Lane): { value: ValueNode; evaluated: ValueGroup; stepIndex: number } | undefined {
  const stepIndex = e.s.moduleReferenceValues === undefined ? 0 : node.steps.findIndex(step => step.type === 'Call') + 1;
  const result = stepIndex === 0 ? undefined : evalModuleReferenceCall(node, frame, e, node.steps.slice(0, stepIndex));
  return result === undefined ? undefined : { value: EVALUATED_BINDING, evaluated: structural(e, force(settled(result, 'member lookup', node, e))), stepIndex };
}

/**
 * A value reference that resolved to nothing is a failed resolution: an eval
 * error unless the read is optional, which gets its authored text as the
 * sentinel. The error names an unbound head by itself, as it was written
 * (`@nope`, `$nope`, `$^nope`); a lookup step that read nothing by its key and
 * what it was read in (`"5"` in `"@list"`, `"x"` in `"$color"`: a property's
 * value has no keys); any other reference whole. It is placed at the
 * reference, or at its head when only the head carries a source span.
 */
function unresolvedReference(node: Reference, frame: Frame | null, e: Lane): EvalValue {
  if (!e.optional) {
    const base = node.base;
    const lookup = !isValueSlotArray(base) && base.type === 'Lookup' && typeof base.name === 'string'
      && (base.kind === 'var' || base.kind === 'prop');
    chainNotFound(sourceStartOf(node) === NO_SPAN && !isValueSlotArray(base) ? base : node, node,
      lookup && (base.kind === 'var' ? resolveVarRef(frame, base.name, base.scope, e, node) : resolvePropRef(frame, base.name, e)) === undefined
        ? base.name
        : undefined,
      key => key.type === 'Lookup' && key.kind === 'var' && typeof key.name === 'string' && resolveVarRef(frame, key.name, key.scope, e) !== undefined
        ? emitValue(settled(evalTypedSlot(key, frame, e, true), 'collection member key', key, e))
        : undefined,
      e);
  }
  return literal(node.raw);
}

function evalReference(node: Reference, frame: Frame | null, e: Lane): MaybePromise<EvalValue> {
  const moduleCall = evalModuleReferenceCall(node, frame, e);
  if (moduleCall !== undefined) {
    return moduleCall;
  }
  const resolved = resolveReferenceResult(node, frame, e);
  if (resolved === null) {
    return unresolvedReference(node, frame, e);
  }
  const member = resolved.value;
  return isMixinCallValue(member) || isMixinReference(member) || isMixinReference(node)
    ? readMixinReference(e, node, member)
    : exposedName(e.s.exports, resolved) !== undefined
      ? evalTyped(node, frame, evaluatingLane(e))
      : resolved.evaluated !== null
        ? reachedEvaluated(e, resolved.evaluated)
        : withMemberExcluded(e, resolved, () => evalValueSlot(member, resolved.frame, e), node);
}

/**
 * Follow a `@var` → … → `@var` binding chain to the binding that holds the
 * concrete value node, in the frame it was made in (non-throwing). Returns
 * `undefined` if any link is unbound. Used where a read must inspect the BINDING
 * (a value block, a mixin) rather than materialize it.
 */
function resolveBinding(node: Lookup, frame: Frame | null, e: Lane): BindingHit | undefined {
  const hit = lookupVarIn(frame, literalName(node), e);
  return hit === undefined || isValueSlotArray(hit.value) || hit.value.type !== 'Lookup' || hit.value.kind !== 'var'
    ? hit
    : following(hit.value, hit.frame, e, resolveBinding, hit.at);
}

/**
 * The binding a mixin argument or parameter default takes by reference: the one
 * that holds a ruleset or a mixin, called or not, when `hit` names it through
 * `@var` aliases (`@bar: @foo;`) or a member read (`@sizes[@md]`, `@ns.map`),
 * else `hit` itself.
 */
function bindingByReference(hit: BindingHit | undefined, e: Lane): BindingHit | undefined {
  if (hit === undefined || bindsByReference(hit.value) || !isCalleeAlias(hit.value)) {
    return hit;
  }
  const { value, frame, evaluated, at } = calleeOf(hit.value, { ...hit, sourceOwner: null, call: null }, e, memberRead);
  return frame !== null && bindsByReference(value) ? { value, frame, evaluated, at, cell: null } : hit;
}

/** What a reference that calls nothing reads. */
const memberRead = (node: Reference, frame: Frame | null, e: Lane): ReferenceResult | null =>
  node.steps.some(step => step.type === 'Call') || moduleReferenceCall(node, frame, e) !== undefined ? null : resolveReferenceResult(node, frame, e);

/** What an authored value takes by reference, when it is a variable or a member read ({@link bindingByReference}). */
function takenByReference(value: ValueSlot | MixinCall, frame: Frame, e: Lane): BindingHit | undefined {
  const held = bindingByReference(isCalleeAlias(value) && value.type === 'Lookup'
    ? resolveBinding(value, frame, e)
    : { value, frame, evaluated: null, at: 0, cell: null }, e);
  return held !== undefined && held.value !== value && bindsByReference(held.value) ? held : undefined;
}

/**
 * `isdefined(@x)` / `isruleset(@x)`: detached-ruleset introspection that inspects
 * the BINDING without byte-materializing it (a value-block arg is not
 * value-serializable, and `isdefined` must swallow an unbound reference rather
 * than throw `@x is undefined`). Returns a boolean, which a condition reads as one, or `undefined`
 * when `node` is not one of these calls (fall through to normal dispatch).
 */
function evalIntrospection(node: FunctionCall, frame: Frame | null, e: Lane): EvalValue | undefined {
  if (node.args.length !== 1 || (node.name !== 'isdefined' && node.name !== 'isruleset')) {
    return undefined;
  }
  const arg = node.args[0]!.value;

  /* A chain (`@map[key]`) is defined when its read finds something. Only asked about, so what it finds marks nothing `!important`. */
  if (node.name === 'isdefined' && !isValueSlotArray(arg) && arg.type === 'Reference' && moduleReferenceCall(arg, frame, e) === undefined) {
    const marks = e.s.importantMarks;
    let defined = false;
    try {
      defined = resolveUncalled(arg, frame, deriveLane(e, 'statement')) !== null;
    } catch (error) {
      if (!(error instanceof JessError) || error.code !== 'resolve/name-not-found') {
        throw error;
      }
    }
    e.s.importantMarks = marks;
    return makeBool(defined);
  }

  /* What a variable names, through each alias in the scope the alias is written in, as a read of it goes. Any other argument is itself, so defined. */
  const bound = !isValueSlotArray(arg) && arg.type === 'Lookup' && arg.kind === 'var'
    ? resolveBinding(arg, frame, e)?.value
    : arg;
  return makeBool(bound !== undefined && (node.name === 'isdefined' || (!isValueSlotArray(bound) && isValueBlock(bound))));
}

/**
 * `calc(…)` fold: evaluate the single argument in calc mode, then decide the
 * wrapper. A cross-unit sub-expression arrives already `calc(…)`-wrapped (kept
 * as-is); a preserved non-calc keyword op (`100% - 3`) is wrapped. In `.less`
 * and `.jess` the `calc()` always keeps its wrapper, also around an argument
 * that resolved to one number (ledger V32): the property clamps a math
 * function's result and not a bare value (P35), so `padding: calc(min(-5px,
 * 1px))` is `calc(-5px)`, never the invalid `-5px`, and `calc(percentage(0.5))`
 * is `calc(50%)`. The number is spelled `calc(…)` ({@link makeSpelledDimension}),
 * so every position prints the same bytes and a typed consumer still reads it.
 * A Sass calculation ({@link ValueEvaluator.sassCalculations}) is that number,
 * as dart-sass simplifies it. An argument written as a paren group around one
 * value nothing computes keeps its parens too ({@link writtenParens}): a
 * dimension carries them as its spelling (`calc((10vh))` is `10vh` spelled
 * `(10vh)`); any other value is the kept `calc(…)` expression. Around a
 * calculation that resolves only the parens are dropped (owner 2026-10-07):
 * `calc((min(-5px, 1px)))` is `calc(-5px)`; a group around kept math or a call
 * written out as-is keeps its parens ({@link groupComputation}), and text
 * written into a `calc()` keeps the groups it carries ({@link textGroup}).
 */
function evalCalc(node: FunctionCall, frame: Frame | null, e: Lane): MaybePromise<EvalValue> {
  const ce = e.channels !== undefined && e.calcDepth > 0 ? e : deriveLane(e, 'calc');
  const arg = node.args[0]!.value;
  const authored = writtenParens(arg, frame, ce);
  return respell(e, node, evalTypedSlot(arg, frame, ce), (v): EvalValue => {
    if (isParenGroup(arg)) {
      if (!isValueGroupArray(v) && v.type === 'Dimension') {
        return authored === 0 && e.ev?.sassCalculations === true ? v : makeSpelledDimension(v, wrapParens(v.preserved ?? v.raw, authored));
      }

      /* Kept math carries the groups around it in its arithmetic already (`calc((@x))` is `calc((1px + 1em))`). */
      const kept = isValueGroupArray(v) ? undefined : keptMathOf(v);
      return keepAsWritten(carryKeptClash(makeCalc(v, `calc(${kept ?? wrapParens(isValueGroupArray(v) ? emitValue(v) : mathText(v, emitValue(v)), isValueGroupArray(v) || !isOpaqueText(v, ce) ? authored : 0)})`), v, v));
    }
    if (!isValueGroupArray(v) && (v.type === 'Keyword' || v.type === 'FunctionCall' || v.type === 'Arithmetic')) {
      return writtenCalcInner(v) !== null ? writtenCalc(v) : keepAsWritten(carryKeptClash(makeCalc(v, `calc(${mathText(v)})`), v, v));
    }

    /*
     * A list (`calc(@v)` with `@v: 50vh/2`, a slash list under the default math
     * mode), a space run, or escaped text (`calc(~"100% - @{a}")`, opaque per
     * V3) is not a `<calc-sum>` result, so even a Sass calculation keeps it in
     * its `calc()`: unwrapped it would emit `100% - 2px` as the property value,
     * no longer a calculation at all (V31).
     */
    if (isValueGroupArray(v) || v.type !== 'Dimension') {
      return keepAsWritten(makeCalc(v, `calc(${isValueGroupArray(v) ? emitValueC(v, e) : mathText(v, emitValueC(v, e))})`));
    }
    return e.ev?.sassCalculations === true || e.channels !== undefined ? v : makeSpelledDimension(v, v.preserved ?? v.raw);
  });
}

/**
 * Re-emit a call after resolving variable/interpolation bytes, without invoking
 * its callable: an F5 color call and every call on the non-evaluating byte
 * lane. Each argument is written as authored, keyword included
 * ({@link writtenArgument}, ledger P23).
 */
function preserveCall(node: FunctionCall, frame: Frame | null, e: Lane): MaybePromise<EvalValue> {
  if (node.args.length === 0) {
    return literal(`${node.name}()`);
  }

  /*
   * An F5 color call (and the non-evaluating byte lane) retains literal
   * spellings (`.5`, hue units) exactly: typed literal canonicalization is off
   * for its arguments; variable references still resolve through the same live
   * frame walk, and a condition is still decided in the evaluating context
   * ({@link Lane.writtenFrom}).
   */
  const preserve = e.ev ? deriveLane(e, 'written') : e;
  const items = node.args.map(a => evalValueSlot(a.value, frame, preserve));
  return combine(e, node, items, (vals) => {
    const authored = valueLayoutOf(node.args);
    const compress = e.compress === true;

    /*
     * Comma spacing is minimal-correctness normalized to one space after the
     * comma (owner rule 2026-08-17) — it is NOT authorship.
     */
    const glue = node.modern ? ' ' : sepGlue(',', compress);
    let inner = writtenArgument(node.args[0]!, emitValueC(vals[0]!, e), compress);
    for (let index = 1; index < vals.length; index += 1) {
      inner += itemBoundary(authored?.[index - 1], glue, compress);
      inner += writtenArgument(node.args[index]!, emitValueC(vals[index]!, e), compress);
    }
    return literal(`${node.name}(${inner})`);
  });
}

/**
 * [P36] The call a grammar lowered into `node`, when the document it was
 * written in has no ambient built-ins — `null` when the lowered form stands.
 * Less lowers `if()`/`boolean()`/`each()` into structure only in legacy mode;
 * a later `@use` decides that, so the decision is read here, at evaluation.
 * The call returned is evaluated like any other: `evalCall`, which finds no
 * ambient built-in and takes the unknown-call path. A form called as a member
 * (`@less.if(…)`) stands where its head names a module that declares the form;
 * any other reference is read as written.
 */
function unloweredCall(node: AuthoredCallSlot, frame: Frame | null, e: Lane): FunctionCall | Reference | null {
  const call = node._asCall;
  return call === null || (call.type === 'Reference' ? moduleReferenceCall(call, frame, e)?.form !== undefined : hasAmbientFunctions(call)) ? null : call;
}

/** Guard-eval deps sourced from an evaluation context (a value-position condition,
 *  like a CSS ruleset guard, never depends on a mixin `default()` decision). A
 *  condition on the written lane of an F5 call is decided in the context that
 *  lane came from ({@link Lane.writtenFrom}). A ruleset's `when` guard passes
 *  `whenGuard` ({@link GuardEvalDeps.whenGuard}); one that decides a value (`choose`) `follows`
 *  the exposed variables in its operands. */
function guardDeps(frame: Frame | null, e: Lane, whenGuard = false, follows = false): GuardEvalDeps {
  const decide = e.writtenFrom ?? e;
  const lane = deriveLane(decide, 'condition');
  if (follows && e.checks !== undefined) {
    lane.checks = UNCHECKED;
  }
  return { resolveTyped: makeTypedResolver(frame, lane, follows ? ARG_INPUT : ARG_NONE), ev: decide.ev, modes: decide.modes, isDefault: () => false, whenGuard };
}

/**
 * Hands `use` the taken arm of a value-position `$if` chain (§4.5.3b), or
 * `undefined` when every guard is false and no `$else` arm was written, with
 * the lane its guard was decided on, which the arm is evaluated on too.
 *
 * Guards are evaluated left-to-right and SHORT-CIRCUIT: only the selected arm's
 * value is ever evaluated, so the form is branch-lazy by construction rather
 * than by a special case in one built-in. The walk stays synchronous until a
 * guard actually needs to await.
 *
 * Every guard here arrives ALREADY LOWERED by the grammar that produced it
 * (§4.4.2) — `.less` compares against `true`, `.scss` excludes `false`/`null`,
 * `.jess` uses its own truth node. Core does not know, and must never learn,
 * which dialect the branch came from.
 */
function pickIfValue<T>(
  node: IfValue,
  frame: Frame | null,
  e: Lane,
  use: (taken: ValueSlot | undefined, e: Lane) => MaybePromise<T>,
  write: (written: EvalValue) => T
): MaybePromise<T> {
  const deps = guardDeps(frame, e);
  const step = (index: number): MaybePromise<ValueSlot | undefined> => {
    const branch = node.branches[index];
    if (branch === undefined) {
      return undefined;
    }
    const guard = branch.guard;
    if (guard === null) {
      return branch.value;
    }
    return mapMaybe(
      withUnitErrors(node, e, () => evalGuard(guard, deps)),
      taken => taken ? branch.value : step(index + 1)
    );
  };

  /*
   * [P38] An `if()` holding a CSS test (`media()`, `supports()`, `style()`, …),
   * or only `else` branches, is a CSS `if()`: decided as far as compile time
   * can, branch by branch, and what is left is written as a CSS `if()` with the
   * trailing `;` it was written with ({@link pickCssIfBranches}). Its
   * conditions are not CSS values, so what they reach is not checked [P47/P48],
   * as {@link writtenCondition} reads one; only a taken or kept branch's value
   * is evaluated. A test is the browser's, never a call to a function of its
   * name, so it is written out with its arguments evaluated.
   */
  return isCssIf(node.branches)
    ? pickCssIfBranches(
        node.branches,
        guard => withUnitErrors(node, e, () => partialGuard(guard, deps, (value, lane = e.reached || e.checks !== undefined ? deriveLane(e, e.reached ? 'unreached' : 'unchecked') : e) => mapMaybe(
          isIfTestCall(value) ? preserveCall(value, frame, lane) : evalValueSlot(value, frame, lane),
          v => emitValueC(written(e, v), e)
        ))),
        taken => use(taken, e),
        kept => mapMaybe(combine(e, node, kept.map(item => evalValueSlot(item.value, frame, e)), values =>
          literal(`${node.name}(${kept.map((item, at) => writtenBranch(item.condition, emitValueC(values[at]!, e))).join(sepGlue(';', e.compress === true))}${node.trailingSemicolon ? ';' : ''})`)), write)
      )
    : mapMaybe(step(0), taken => use(taken, e));
}

/** An `if()` as a value: {@link pickIfValue}'s, or, where a variable is exposed, one the page may decide again ([A4], {@link choose}). */
function evalIfValue<T extends EvalValue>(
  node: IfValue,
  frame: Frame | null,
  e: Lane,
  use: (taken: ValueSlot | undefined, e: Lane) => MaybePromise<T>,
  write: (written: EvalValue) => T
): MaybePromise<T | ValueGroup> {
  return e.s.exports.runtime === undefined || isCssIf(node.branches)
    ? pickIfValue(node, frame, e, use, write)
    : choose(e, {
        node: node._asCall ?? node,
        called: 'if',
        branches: node.branches,
        deps: guardDeps(frame, e, false, true),
        located: run => withUnitErrors(node, e, run),
        value: taken => use(taken, e)
      });
}

/** Classify one binding root structurally and cache that render-local decision. */
function pluginRawRoot(value: Binding, e: Lane): Binding | null {
  let typed = e.s.pluginRawBindings?.get(value);
  if (typed === undefined) {
    typed = isTypedCallValue(value) ? value : null;
    (e.s.pluginRawBindings ??= new Map()).set(value, typed);
  }
  return typed;
}

const MIXIN_VALUE_NONE = 0;
const MIXIN_VALUE_CANONICAL = 1;
const MIXIN_VALUE_AUTHORED = 2;
const MIXIN_VALUE_DYNAMIC = 3;
type MixinValueSourceMode = typeof MIXIN_VALUE_NONE | typeof MIXIN_VALUE_CANONICAL | typeof MIXIN_VALUE_AUTHORED;
type MixinValuePartMode = MixinValueSourceMode | typeof MIXIN_VALUE_DYNAMIC;

interface MixinValueSources {
  readonly valueSource: CallValue;
  readonly valueSourceMode: Exclude<MixinValueSourceMode, typeof MIXIN_VALUE_NONE>;
  readonly additionalValueSources: ReadonlyMap<CallValue, Exclude<MixinValueSourceMode, typeof MIXIN_VALUE_NONE>> | null;
}

type MixinValueHit = BindingHit | undefined;

/** Whether an alias to this typed source needs a parallel structural fact. */
function valueSlotRequiresAliasCarrier(value: ValueSlot): boolean {
  return isValueSlotArray(value) || value.type === 'Url'
    || value.type === 'List' || value.type === 'Sequence';
}

/** Classify one source subtree in one pass, including scalar dynamic leaves. */
function classifyMixinValuePart(source: CallValue, frame: Frame, e: Lane): MixinValuePartMode {
  if (isMixinCallValue(source) || (!isValueSlotArray(source) && isValueBlock(source))) {
    return MIXIN_VALUE_NONE;
  }
  if (!isValueSlotArray(source)
    && (snapshotOf(source, frame, e, 'value') ?? snapshotOf(source, frame, e, 'url')) !== undefined) {
    return MIXIN_VALUE_AUTHORED;
  }
  if (!isValueSlotArray(source) && source.type === 'Url') {
    return MIXIN_VALUE_AUTHORED;
  }
  if (isValueSlotArray(source)) {
    let dynamic = false;
    for (const item of source) {
      const mode = classifyMixinValuePart(item, frame, e);
      if (mode === MIXIN_VALUE_CANONICAL) {
        return MIXIN_VALUE_CANONICAL;
      }
      dynamic ||= mode !== MIXIN_VALUE_NONE;
    }
    return dynamic ? MIXIN_VALUE_AUTHORED : MIXIN_VALUE_NONE;
  }
  if (source.type === 'FunctionCall' || source.type === 'IfValue' || source.type === 'Reference') {
    return MIXIN_VALUE_CANONICAL;
  }
  if (source.type === 'List' || source.type === 'Sequence') {
    const items = source.type === 'List' ? source.value : source.parts;
    let dynamic = false;
    for (const item of items) {
      const mode = classifyMixinValuePart(item, frame, e);
      if (mode === MIXIN_VALUE_CANONICAL) {
        return MIXIN_VALUE_CANONICAL;
      }
      dynamic ||= mode !== MIXIN_VALUE_NONE;
    }
    return dynamic ? MIXIN_VALUE_AUTHORED : MIXIN_VALUE_NONE;
  }
  if (source.type === 'Block' || source.type === 'Expression') {
    return classifyMixinValuePart(source.value, frame, e);
  }
  if (source.type !== 'Lookup') {
    return MIXIN_VALUE_NONE;
  }
  if (source.kind !== 'var' || typeof source.name !== 'string') {
    return MIXIN_VALUE_CANONICAL;
  }
  return classifyMixinValueHit(varHit(frame, source.name, source.scope, e), e);
}

/** Classify one already-resolved variable root without repeating its scope walk. */
function classifyMixinValueHit(hit: MixinValueHit, e: Lane): MixinValuePartMode {
  if (hit?.evaluated !== null && hit?.evaluated !== undefined) {
    return MIXIN_VALUE_CANONICAL;
  }
  if (!hit || isMixinCallValue(hit.value) || isMixinReference(hit.value)
    || (!isValueSlotArray(hit.value) && isValueBlock(hit.value))

    /* Bound as the read of it ({@link eagerSnapshot}), never as its own value. */
    || exposedName(e.s.exports, hit) !== undefined) {
    return MIXIN_VALUE_NONE;
  }
  const mode = withExcluded(e, hit.value, hit.frame, hit.at, () => classifyMixinValuePart(hit.value, hit.frame, e));
  if (mode !== MIXIN_VALUE_NONE) {
    return mode;
  }
  return valueSlotRequiresAliasCarrier(hit.value)
    ? MIXIN_VALUE_AUTHORED
    : MIXIN_VALUE_DYNAMIC;
}

/** Classify a root once as ordinary, computed-typed, or authored-typed. */
function classifyMixinValueSource(source: CallValue, frame: Frame, e: Lane): MixinValueSourceMode {
  const mode = classifyMixinValuePart(source, frame, e);
  return mode === MIXIN_VALUE_DYNAMIC ? MIXIN_VALUE_NONE : mode;
}

/** Collapse the internal dynamic-leaf result at a direct call-site variable root. */
function classifyResolvedMixinValueSource(hit: MixinValueHit, e: Lane): MixinValueSourceMode {
  const mode = classifyMixinValueHit(hit, e);
  return mode === MIXIN_VALUE_DYNAMIC ? MIXIN_VALUE_NONE : mode;
}

/** Whether one evaluated value group contains a parser-owned URL fact. */
function valueGroupHasUrl(value: ValueGroup): boolean {
  if (isValueGroupArray(value)) {
    for (const item of value) {
      if (valueGroupHasUrl(item)) {
        return true;
      }
    }
    return false;
  }
  if (value.type === 'Url') {
    return true;
  }
  if (value.type === 'List' || value.type === 'Block') {
    return valueGroupHasUrl(value.value);
  }
  if (value.type === 'Collection') {
    for (const entry of value.entries) {
      if (valueGroupHasUrl(entry.key) || valueGroupHasUrl(entry.value)) {
        return true;
      }
    }
  }
  return false;
}

/** Whether eager byte binding would erase structure needed by typed consumers. */
function valueGroupNeedsMixinCarrier(value: ValueGroup): boolean {
  return isValueGroupArray(value) || value.type === 'Url' || value.type === 'List'
    || value.type === 'Block' || value.type === 'Collection'

    /*
     * A Color produced by an evaluated arg (e.g. `rgba(0,0,0,.5)`) serializes to
     * function-call bytes that no longer re-parse as a color literal, so a typed
     * consumer in the body (`darken(@arg)`) needs the retained Color, not bytes.
     */
    || value.type === 'Color';
}

const MIXIN_GROUP_SCALAR = 0;
const MIXIN_GROUP_VALUE = 1;
const MIXIN_GROUP_URL = 2;
type MixinGroupMode = typeof MIXIN_GROUP_SCALAR | typeof MIXIN_GROUP_VALUE | typeof MIXIN_GROUP_URL;

/** Classify one evaluated group once for its candidate-local snapshot policy. */
function mixinGroupMode(value: ValueGroup): MixinGroupMode {
  if (!valueGroupNeedsMixinCarrier(value)) {
    return MIXIN_GROUP_SCALAR;
  }
  return valueGroupHasUrl(value) ? MIXIN_GROUP_URL : MIXIN_GROUP_VALUE;
}

/**
 * Construct one candidate-owned eager snapshot from already-derived source facts.
 * `bytes` is the value's own spelling (see {@link eagerSnapshot}); under compress
 * the snapshot also carries the value it folds from ({@link carryCompressed}).
 */
function snapshotPreparedMixinValue(
  value: ValueGroup,
  mode: MixinGroupMode,
  bytes: string,
  e: Lane,
  retain?: (key: Binding) => void,
  source?: ValueSlot,
  frame: Frame | null = null
): Any {
  const bound = argumentSnapshot(bytes, source, frame, e, value);
  if (mode === MIXIN_GROUP_URL) {
    (e.s.mixinUrlBindings ??= new Map()).set(bound, value);
    retain?.(bound);
  } else if (mode === MIXIN_GROUP_VALUE) {
    (e.s.mixinValueBindings ??= new Map()).set(bound, value);
    retain?.(bound);
  }
  carrySnapshot(bound, value, e, bound.raw !== bytes);
  return bound;
}

/**
 * The snapshot an argument binds as: its evaluated bytes, marked when the
 * argument computed ({@link computedArguments}) and when its typed `value`
 * holds legacy IE syntax or invalid punctuation (`evalArgument`). A
 * parameter is reached through a variable, so a group written around one value
 * as the argument evaluates to that value (`.m((10px))` binds `10px`;
 * {@link withExcluded}). `source` is the argument as written.
 */
function argumentSnapshot(bytes: string, source: ValueSlot | undefined, frame: Frame | null, e: Lane, value: ValueGroup): Any {
  const bound = any(bytes);
  keepArgumentSyntax(e.s, value, bound);
  if (source === undefined) {
    return bound;
  }
  if (slotComputation(source, frame, e, false) !== null) {
    computedArguments.add(bound);
  }
  return bound;
}

/** A list, a space sequence, a block or a map: a value with items, not one value. */
const isStructuredGroup = (value: ValueGroup): boolean =>
  isValueGroupArray(value) || value.type === 'List' || value.type === 'Block' || value.type === 'Collection';

/**
 * Keep the typed value a snapshot was evaluated to beside it, so nothing reads
 * the snapshot's bytes back. One value — a number, a colour, an escaped string,
 * a url — is what a typed position reads (`snapshotValues`); a structured one
 * ({@link isStructuredGroup}) reads there as its opaque bytes, except as an
 * operand of math that computes ({@link ARG_OPERAND}), and reaches a
 * function or plugin through `mixinValueBindings`. A query prelude reads either
 * to know a snapshot is a value evaluation made ({@link preludeLeaf}). Under compress the value a
 * declaration folds rides too ({@link carryCompressed}), unless the bytes are
 * the authored spelling of a paren group, which is written as it is anywhere.
 */
function carrySnapshot(bound: Any, value: ValueGroup, e: Lane, spelled = false): void {
  e.s.snapshotValues?.set(bound, value);
  if (e.s.compressedBindings !== undefined && !spelled) {
    carryCompressed(bound, value, e);
  }
}

/**
 * [compress] Keep the typed value a snapshot was evaluated to beside it when
 * compress spells that value differently from the snapshot's bytes
 * (EvalSession.compressedBindings).
 */
function carryCompressed(bound: Any, value: ValueGroup, e: Lane): void {
  if (emitCompressed(value) !== bound.raw) {
    e.s.compressedBindings!.set(bound, value);
  }
}

/**
 * The eager snapshot of one argument evaluated in `frame`: Less binds an
 * argument as its evaluated value. A binding is never re-spelled by the output
 * policy, so its bytes are the value as written and a splice of the parameter
 * writes them unchanged (ledger O3: interpolated text is never re-spelled).
 *
 * The argument is evaluated ONCE, typed, and spelled as written — a group
 * around one value nothing computes keeps its parens ({@link writtenParens}),
 * as it does written directly in a declaration. A scalar's
 * typed value rides beside the snapshot (EvalSession.snapshotValues), so a typed
 * position reads the type the parser gave it — an escaped string stays opaque
 * (ledger V3), a number stays a number — instead of re-reading the bytes. Under
 * compress the snapshot also carries the value a declaration folds by its type
 * ({@link carryCompressed}). Evaluating it a second time would run its functions
 * twice.
 */
function eagerSnapshot(source: ValueSlot, frame: Frame | null, e: Lane): MaybePromise<Any> {
  return mapMaybe(evalArgument(source, frame, spliceCtx(e), ARG_NONE), (value) => {
    validateValueGroupUnits(value, e.modes, isValueSlotArray(source) ? (source[0] ?? {}) : source, e);
    const bytes = emitValue(value);
    const bound = argumentSnapshot(bytes, source, frame, e, value);
    carrySnapshot(bound, value, e, bound.raw !== bytes);
    return bound;
  });
}

/**
 * The binding adapter for an argument the ordinary eager route snapshots
 * ({@link eagerSnapshot}). A ruleset, a mixin call or a typed literal binds by
 * reference, as before.
 */
function eagerSource(value: CallValue, frame: Frame | null, e: Lane): MaybePromise<CallValue> | undefined {
  return isMixinCallValue(value) || bindsByReference(value) || isTypedCallValue(value)
    ? undefined
    : eagerSnapshot(value, frame, e);
}

/** {@link eagerSource} as the adapter of a call that tracks no other source. */
function eagerSources(frame: Frame | null, e: Lane): BoundSourceResolvers {
  return { resolve: value => eagerSource(value, frame, e) };
}

/** Snapshot one canonical result while retaining structure only when bytes would erase it. */
function snapshotEvaluatedMixinValue(
  evaluated: MaybePromise<ValueGroup>,
  e: Lane,
  retain: (key: Binding) => void,
  preparedMode?: MaybePromise<MixinGroupMode>,
  preparedBytes?: MaybePromise<string>
): MaybePromise<CallValue> {
  return mapMaybe(evaluated, value => mapMaybe(
    preparedMode ?? mixinGroupMode(value),
    mode => mapMaybe(
      preparedBytes ?? emitValue(value),
      bytes => snapshotPreparedMixinValue(value, mode, bytes, e, retain)
    )
  ));
}

/**
 * The bytes an authored structural argument binds as, from its one typed
 * evaluation: its items as {@link emitValue} spells them, joined with the line
 * breaks and comments written between them, which its typed evaluation records
 * on the groups it builds ({@link ARG_BINDING}). Its units are checked as a
 * declaration's would be.
 */
function writtenBytes(value: ValueGroup, source: CallValue, e: Lane): string {
  validateValueGroupUnits(value, e.modes, isValueSlotArray(source) ? (source[0] ?? {}) : source, e);
  return emitAsWritten(value);
}

function emitAsWritten(value: ValueGroup): string {
  if (isValueGroupArray(value)) {
    return joinGroup(value, ' ', emitAsWritten, valueLayoutOf(value));
  }
  return value.type === 'List' ? joinGroup(value.value, sepGlue(value.sep), emitAsWritten, valueLayoutOf(value)) : value.raw;
}

/** Snapshot one authored structural result while retaining its original eager bytes. */
function resolveAuthoredMixinValue(
  source: ValueSlot,
  frame: Frame,
  e: Lane,
  retain: (key: Binding) => void
): MaybePromise<CallValue> {
  return mapMaybe(evalArgument(source, frame, e, ARG_BINDING), (value) => {
    const mode = mixinGroupMode(value);
    return snapshotPreparedMixinValue(value, mode, mode === MIXIN_GROUP_VALUE ? writtenBytes(value, source, e) : emitValue(value), e, retain, source, frame);
  });
}

/**
 * [P47/P48] A mixin argument or a collection entry, evaluated typed to bind.
 * Legacy IE syntax or invalid punctuation in it as written, or in a value a
 * reference in it reaches, is not raised here — it may never be written — but
 * kept for the value, and so for the snapshot an argument binds as
 * ({@link argumentSnapshot}), to be raised where a reference writes it
 * ({@link bindingArgument}, {@link boundArgument}).
 *
 * ponytail: `checks` is set for the synchronous part of an evaluation, as
 * {@link Lane.importantSink} is; a reference reached only after an await (an
 * async plugin function) is not checked. Carry it through the continuation if
 * one needs it.
 */
function evalArgument(source: ValueSlot, frame: Frame | null, e: Lane, argument: ArgumentMode, project = true): MaybePromise<ValueGroup> {
  const outerChecks = e.checks, outerFound = bindingArgument(e, source);
  let value: MaybePromise<ValueGroup>, found: InvalidValueSyntax | undefined;
  try {
    value = evalTypedSlot(source, frame, e, project, argument);
  } finally {
    found = boundArgument(e, outerChecks, outerFound);
  }
  return keepArgument(e.s, found, value);
}

/**
 * Bind one direct variable source through the ordinary eager parameter snapshot
 * while retaining a self-contained typed root for the legacy raw-plugin ABI.
 * Called by `bindArgs` inside its existing fixed-parameter pass, so argument
 * placement and the winning variable occurrence are each decided once.
 */
function resolvePluginBoundSource(
  source: CallValue,
  frame: Frame,
  e: Lane,
  retain: (key: Binding) => void,
  candidateRoot = false
): MaybePromise<CallValue> | undefined {
  if (isValueSlotArray(source) || isMixinCallValue(source) || source.type !== 'Lookup'
    || source.kind !== 'var' || typeof source.name !== 'string') {
    return undefined;
  }
  const hit = varHit(frame, source.name, source.scope, e);
  return resolvePluginBoundHit(source, hit, frame, e, retain, candidateRoot);
}

/** Snapshot one already-resolved direct variable for the legacy raw-plugin ABI. */
function resolvePluginBoundHit(
  source: Lookup,
  hit: MixinValueHit,
  frame: Frame,
  e: Lane,
  retain: ((key: Binding) => void) | undefined,
  candidateRoot: boolean
): MaybePromise<CallValue> {
  if (!hit || exposedName(e.s.exports, hit) !== undefined) {
    return eagerSnapshot(source, frame, e);
  }
  if (hit.evaluated !== null) {
    return snapshotPreparedMixinValue(
      hit.evaluated,
      mixinGroupMode(hit.evaluated),
      emitValue(hit.evaluated),
      e,
      retain
    );
  }
  const value = hit.value;
  if (!isValueSlotArray(value) && isValueBlock(value)) {
    return value;
  }
  if (isMixinCallValue(value)) {
    return eagerSnapshot(source, frame, e);
  }

  const rootWasCached = candidateRoot && e.s.pluginRawBindings?.has(value) === true;
  const typed = pluginRawRoot(value, e);
  if (candidateRoot && !rootWasCached) {
    retain?.(value);
  }
  const snapshot = withExcluded(e, value, hit.frame, hit.at, () => eagerSnapshot(value, hit.frame, e));
  return mapMaybe(snapshot, (bound) => {
    if (typed !== null) {
      e.s.pluginRawBindings!.set(bound, typed);
      retain?.(bound);
    }
    return bound;
  });
}

/**
 * A plugin declared inside a mixin is prepared only after that definition wins
 * dispatch. Preserve fixed-parameter provenance then, without re-evaluating a
 * bound snapshot. This deprecated cold lane builds one last-write-wins named
 * index and one prior-parameter index, and declines spread/rest and computed
 * sources.
 */
function capturePreparedBodyPluginBindings(
  def: MixinDefinition,
  call: MixinCall,
  bindings: Map<string, CallValue>,
  caller: Frame,
  home: Frame,
  e: Lane
): void {
  const named = new Map<string, CallValue>();
  for (const arg of call.args) {
    if (arg.spread) {
      return;
    }
    if (arg.name !== undefined) {
      named.set(arg.name, arg.value);
    }
  }
  const priorParams = new Map<string, Binding>();
  let positional = 0;
  for (let index = 0; index < def.params.length; index++) {
    const param = def.params[index]!;
    if (param.rest) {
      return;
    }
    let source: CallValue | undefined;
    let defaulted = false;
    if (param.name !== undefined && named.has(param.name)) {
      source = named.get(param.name)!;
    } else {
      for (; positional < call.args.length; positional++) {
        const arg = call.args[positional]!;
        if (arg.name === undefined) {
          source = arg.value;
          positional++;
          break;
        }
      }
    }
    if (source === undefined) {
      source = param.default;
      defaulted = true;
    }
    if (param.name === undefined || param.pattern !== undefined) {
      continue;
    }
    const snapshot = bindings.get(param.name);
    if (snapshot === undefined) {
      continue;
    }
    if (source === undefined || isValueSlotArray(source) || isMixinCallValue(source)
      || source.type !== 'Lookup' || source.kind !== 'var' || typeof source.name !== 'string') {
      priorParams.set(param.name, snapshot);
      continue;
    }

    let root: Binding;
    if (defaulted && priorParams.has(source.name)) {
      const earlier = priorParams.get(source.name)!;
      const typed = e.s.pluginRawBindings?.get(earlier) ?? (isTypedCallValue(earlier) ? earlier : null);
      if (typed !== null) {
        e.s.pluginRawBindings!.set(snapshot, typed);
      }
      priorParams.set(param.name, snapshot);
      continue;
    }
    let hit = varHit(defaulted ? home : caller, source.name, source.scope, e);
    if (!hit && defaulted && call.path.length === 0 && home !== caller) {
      hit = varHit(caller, source.name, source.scope, e);
    }
    if (!hit || isMixinCallValue(hit.value)) {
      priorParams.set(param.name, snapshot);
      continue;
    }
    root = hit.value;
    const typed = pluginRawRoot(root, e);
    if (typed !== null) {
      e.s.pluginRawBindings!.set(snapshot, typed);
    }
    priorParams.set(param.name, snapshot);
  }
}

const TRACK_PLUGIN_SOURCE = 1;
const TRACK_VALUE_SOURCE = 2;

function boundSourceTracker(
  frame: Frame,
  e: Lane,
  trackMode: number,
  spreadValues?: ValueBearingSpreadCall,
  valueSources?: MixinValueSources
): BoundSourceTracker {
  const trackPlugin = (trackMode & TRACK_PLUGIN_SOURCE) !== 0;
  const trackValue = (trackMode & TRACK_VALUE_SOURCE) !== 0;
  let candidateKeys: Binding[] | null = null;
  let primaryValue: MaybePromise<ValueGroup> | undefined;
  let additionalValues: Map<CallValue, MaybePromise<ValueGroup>> | undefined;
  let primaryGroup: ValueGroup | undefined;
  let primaryGroupMode: MixinGroupMode = MIXIN_GROUP_SCALAR;
  let primaryGroupModeReady = false;
  let primaryGroupBytes = '';
  let primaryGroupBytesReady = false;
  let additionalGroupModes: Map<ValueGroup, MixinGroupMode> | undefined;
  let additionalGroupBytes: Map<ValueGroup, string> | undefined;
  let restGroup: ValueGroup | undefined;
  let restModes: MixinGroupMode[] | undefined;
  let restBytes: string[] | undefined;
  const retain = (key: Binding): void => {
    (candidateKeys ??= []).push(key);
  };

  /*
   * A source's mode is fixed, so its one evaluation is shared: an authored
   * source is evaluated as a binding, whose written bytes keep its layout.
   */
  const evaluatedValue = trackValue
    ? (source: ValueSlot, mode: MixinValueSourceMode): MaybePromise<ValueGroup> => {
        const argument = mode === MIXIN_VALUE_AUTHORED ? ARG_BINDING : ARG_NONE;
        if (source === valueSources?.valueSource) {
          return primaryValue ??= evalArgument(source, frame, e, argument);
        }
        let value = additionalValues?.get(source);
        if (value === undefined) {
          value = evalArgument(source, frame, e, argument);
          (additionalValues ??= new Map()).set(source, value);
        }
        return value;
      }
    : undefined;
  const preparedMode = trackValue
    ? (value: ValueGroup): MixinGroupMode => {
        if (primaryGroup === undefined) {
          primaryGroup = value;
        }
        if (value === primaryGroup) {
          if (!primaryGroupModeReady) {
            primaryGroupMode = mixinGroupMode(value);
            primaryGroupModeReady = true;
          }
          return primaryGroupMode;
        }
        let mode = additionalGroupModes?.get(value);
        if (mode === undefined) {
          mode = mixinGroupMode(value);
          (additionalGroupModes ??= new Map()).set(value, mode);
        }
        return mode;
      }
    : undefined;
  const preparedBytes = trackValue
    ? (value: ValueGroup): string => {
        if (primaryGroup === undefined) {
          primaryGroup = value;
        }
        if (value === primaryGroup) {
          if (!primaryGroupBytesReady) {
            primaryGroupBytes = emitValue(value);
            primaryGroupBytesReady = true;
          }
          return primaryGroupBytes;
        }
        let bytes = additionalGroupBytes?.get(value);
        if (bytes === undefined) {
          bytes = emitValue(value);
          (additionalGroupBytes ??= new Map()).set(value, bytes);
        }
        return bytes;
      }
    : undefined;
  const resolve: BoundSourceResolver = (value) => {
    if (isMixinCallValue(value)) {
      return undefined;
    }
    let spreadSnapshot: Any | undefined;
    let spreadValue: ValueGroup | undefined;
    if (!isValueSlotArray(value) && value.type === 'Any') {
      spreadValue = spreadValues?.valueBindings.get(value);
      if (spreadValue !== undefined) {
        spreadSnapshot = value;
      }
    }
    let mode: MixinValueSourceMode = MIXIN_VALUE_NONE;
    mode = value === valueSources?.valueSource
      ? valueSources.valueSourceMode
      : valueSources?.additionalValueSources?.get(value) ?? MIXIN_VALUE_NONE;
    const pluginEligible = trackPlugin && !isValueSlotArray(value) && !isMixinCallValue(value)
      && value.type === 'Lookup' && value.kind === 'var' && typeof value.name === 'string';
    if (spreadValue === undefined && mode === MIXIN_VALUE_NONE && !pluginEligible) {
      return eagerSource(value, frame, e);
    }
    if (trackValue && (spreadValue !== undefined || mode !== MIXIN_VALUE_NONE)) {
      if (spreadValue !== undefined) {
        return snapshotPreparedMixinValue(
          spreadValue,
          spreadValues!.urlBindings?.has(spreadSnapshot!) === true
            ? MIXIN_GROUP_URL
            : MIXIN_GROUP_VALUE,
          spreadSnapshot!.raw,
          e,
          retain
        );
      }
      const evaluated = evaluatedValue!(value, mode);
      return mapMaybe(evaluated, (group) => {
        const groupMode = preparedMode!(group);
        const bytes = mode === MIXIN_VALUE_AUTHORED && groupMode === MIXIN_GROUP_VALUE
          ? writtenBytes(group, value, e)
          : preparedBytes!(group);
        return snapshotPreparedMixinValue(group, groupMode, bytes, e, retain, value, frame);
      });
    }
    if (!pluginEligible || isValueSlotArray(value) || isMixinCallValue(value)
      || value.type !== 'Lookup' || value.kind !== 'var' || typeof value.name !== 'string') {
      return undefined;
    }
    return resolvePluginBoundSource(
      value,
      frame,
      e,
      retain,
      false
    );
  };
  const resolveRest: RestBoundSourceResolver | undefined = trackValue
    ? (value) => {
        if (isMixinCallValue(value)) {
          return undefined;
        }
        let spreadSnapshot: Any | undefined;
        let spreadValue: ValueGroup | undefined;
        if (!isValueSlotArray(value) && value.type === 'Any') {
          spreadValue = spreadValues?.valueBindings.get(value);
          if (spreadValue !== undefined) {
            spreadSnapshot = value;
          }
        }
        const mode = value === valueSources?.valueSource
          ? valueSources.valueSourceMode
          : valueSources?.additionalValueSources?.get(value) ?? MIXIN_VALUE_NONE;
        if (spreadValue === undefined && mode === MIXIN_VALUE_NONE) {
          return undefined;
        }
        const evaluated = spreadValue ?? evaluatedValue!(value, mode);
        return mapMaybe(evaluated, (group) => {
          const members = isValueGroupArray(group)
            ? structural(e, group)
            : group.type === 'List'
              ? structural(e, group).value
              : null;
          if (members === null) {
            return [snapshotPreparedMixinValue(
              group,
              spreadSnapshot !== undefined && spreadValues!.urlBindings?.has(spreadSnapshot) === true
                ? MIXIN_GROUP_URL
                : spreadSnapshot !== undefined
                  ? MIXIN_GROUP_VALUE
                  : preparedMode!(group),
              spreadSnapshot?.raw ?? preparedBytes!(group),
              e,
              retain
            )];
          }
          if (restGroup !== group) {
            const modes = new Array<MixinGroupMode>(members.length);
            const bytes = new Array<string>(members.length);
            for (let index = 0; index < members.length; index++) {
              const member = members[index]!;
              modes[index] = mixinGroupMode(member);
              bytes[index] = emitValue(member);
            }
            restGroup = group;
            restModes = modes;
            restBytes = bytes;
          }
          const slots: ValueSlot[] = [];

          /*
           * [P47/P48] What the argument held is kept for each member it splits
           * into, so writing the rest raises it.
           */
          for (let index = 0; index < members.length; index++) {
            keepArgumentSyntax(e.s, group, slots[slots.push(snapshotPreparedMixinValue(
              members[index]!,
              restModes![index]!,
              restBytes![index]!,
              e,
              retain
            )) - 1]!);
          }
          return slots;
        });
      }
    : undefined;
  return {
    resolve,
    resolveRest,
    begin: () => {
      candidateKeys = null;
    },
    finish: () => {
      const keys = candidateKeys;
      candidateKeys = null;
      return keys;
    },
    discard: keys => discardSelectedBoundSources(keys, e)
  };
}

function pluginRawArgument(slot: ValueSlot, frame: Frame | null, e: Lane): MaybePromise<PluginRawArgument> {
  if (isValueSlotArray(slot)) {
    return combineAll(slot.map(part => evalTypedSlot(part, frame, e, true)), values => values);
  }
  let binding: Binding = slot;
  let bindingFrame = frame;
  if (!isValueSlotArray(slot) && slot.type === 'Lookup' && slot.kind === 'var') {
    const hit = structuralHit(varHit(frame, literalName(slot), slot.scope, e), slot.raw, e, slot, UNRUNNABLE);
    if (hit) {
      if (hit.evaluated !== null) {
        return hit.evaluated;
      }
      const carried = snapshotOf(hit.value, hit.frame, e, 'value') ?? snapshotOf(hit.value, hit.frame, e, 'url');
      if (carried !== undefined) {
        return carried;
      }
      const raw = e.s.pluginRawBindings?.get(hit.value);
      if (raw && !isMixinCallValue(raw)) {
        return evalTypedSlot(raw, hit.frame, e, true);
      }
      binding = hit.value;
      bindingFrame = hit.frame;
    }
  }
  return pluginDetachedProjection(binding, bindingFrame, e) ?? evalTypedSlot(slot, frame, e, true);
}

/**
 * Project the declaration map of one detached ruleset only for an opted-in
 * legacy plugin call, or return `undefined` when the binding is not block-like.
 * The normal value evaluator deliberately keeps detached rulesets out of
 * `Value`; this shared cold boundary gives both argument projection and plugin
 * variable lookup the same map shape.
 */
function pluginDetachedProjection(
  binding: Binding,
  bindingFrame: Frame | null,
  e: Lane
): MaybePromise<PluginRawArgument> | undefined {
  const detached = resolveValueBlock(binding, bindingFrame, e);
  if (!detached) {
    return undefined;
  }
  const closure = detachedBinding(bindingFrame, detached);
  const definitionFrame = closure?.lexicalFrame ?? bindingFrame;
  const declarations: { declaration: Declaration; name: string }[] = [];
  for (const statement of valueBlockBody(detached)) {
    if (statement.type === 'Declaration' && typeof statement.name === 'string') {
      declarations.push({ declaration: statement, name: statement.name });
    }
  }
  const values = declarations.map(({ declaration }) =>
    mapMaybe(evalTypedSlot(declaration.value, definitionFrame, e, true), value => unread(e, value, UNRUNNABLE)));
  return combineAll(values, resolved => ({
    /*
     * The `DetachedRuleset` tag is the less.js-facing plugin transport name (external
     * Less plugins pattern-match `node.type === 'DetachedRuleset'`); it is NOT the AST
     * node and stays verbatim for compat.
     */
    type: 'DetachedRuleset' as const,
    rules: declarations.map(({ name }, index) => ({ name, value: resolved[index]! }))
  }));
}

/**
 * Resolve `@name` for a legacy plugin body against the LIVE frame chain at the
 * call site. Returns `null` for an unbound name (less.js's own answer) and for a
 * binding whose value is a mixin call, which has no value projection. This is
 * SYNCHRONOUS by contract: the plugin bridge reads scope inside a synchronous
 * function body, so a binding that would need to await cannot be served.
 */
function pluginVariableHit(name: string, frame: Frame | null, e: Lane, call: FunctionCall): PluginVariableHit | null {
  /*
   * A Less plugin names a variable WITH its sigil (`'@grid-breakpoints'`);
   * bindings are keyed without it.
   */
  const bare = name.startsWith('@') || name.startsWith('$') ? name.slice(1) : name;
  const hit = structuralHit(varHit(frame, bare, 'scoped', e) ?? varHit(frame, bare, 'live', e), `@${bare}`, e, call, UNRUNNABLE);
  if (!hit) {
    return null;
  }
  if (hit.evaluated !== null) {
    return { value: hit.evaluated, important: false };
  }
  const projected = pluginDetachedProjection(hit.value, hit.frame, e);
  const resolved = projected ?? (isValueSlotArray(hit.value) || hit.value.type !== 'MixinCall'
    ? evalTypedSlot(hit.value, hit.frame, e, true)
    : undefined);
  if (resolved === undefined) {
    return null;
  }
  if (isThenable(resolved)) {
    void observed(resolved);
    return null;
  }
  if (!('type' in resolved) || resolved.type !== 'DetachedRuleset') {
    unread(e, resolved, UNRUNNABLE);
  }
  return { value: resolved, important: false };
}

/**
 * The capability bundle handed to a legacy `@plugin` function. Unlike the
 * value-domain `FnCtx`, it is bound to this call's frame and source position so
 * the plugin can read scope, reach built-ins, and attribute its own logging.
 */
function pluginFnContext(
  node: FunctionCall,
  frame: Frame | null,
  e: Lane,
  sourceOwner: object | null
): PluginCallCtx {
  const file = sourceOwner instanceof DocumentContext
    ? sourceOwner.file
    : e.s.context?.sourceContext?.file;
  return {
    modes: e.modes,
    stringify: value => !isValueGroupArray(value) && value.type === 'Quoted' ? value.value : emitValue(value),
    ...(e.s.io === undefined ? {} : { io: e.s.io }),
    lookupVariable: name => withSourceOwner(e, sourceOwner, () => pluginVariableHit(name, frame, e, node)),
    callFunction: (name, args) => withSourceOwner(e, sourceOwner, () => {
      if (!e.ev) {
        return undefined;
      }
      const result = e.ev.call(name, makeList([...args], ','), e.modes, null, e.s.io);
      if (isThenable(result)) {
        void observed(result);
        return undefined;
      }
      return result;
    }),
    currentFileInfo: {
      filename: file?.fullPath ?? '',
      entryPath: e.s.context?.entryFilePath ?? ''
    },
    log: record => withSourceOwner(e, sourceOwner, () => reportPluginLog(node, record, e)),
    markImportant: () => markImportant(e)
  };
}

/**
 * A `@use` whose module cannot load is an import failure at the `@use`, as a
 * `@plugin` that cannot load is a plugin failure at the `@plugin`.
 */
function moduleLoadFailed(statement: ModuleImport, e: Lane): (error: unknown) => never {
  return (error) => {
    throw error instanceof JessError
      ? error.attributeTo(callSiteLocation(statement, e.s))
      : ERR.importLoadFailed({
          node: statement,
          ...callSiteLocation(statement, e.s),
          meta: { specifier: statement.path.value, reason: error instanceof Error ? error.message : String(error) }
        });
  };
}

/**
 * Surface one `less.logger` record from a legacy plugin as a real diagnostic at
 * the call site. A plugin that reports a problem must not do so into a void.
 */
function reportPluginLog(node: FunctionCall, record: { level: string; message: string }, e: Lane): void {
  if (record.level !== 'warn' && record.level !== 'error') {
    return;
  }
  e.s.context?.warnAtNode('plugin/log', 'plugin', node, {
    name: node.name,
    level: record.level,
    message: record.message
  });
}

/**
 * [lambda-fn] A bare `f(args)` naming a var bound to a callable lambda (the
 * lowered SCSS user `@function`) IS an invoke of that binding, and shadows any
 * builtin of the same name. Resolution is the ordinary lexical walk, so a
 * function called outside the block that defined it simply does not resolve —
 * this returns `undefined` and the call falls through to normal dispatch,
 * emitting its authored bytes like any other unknown function.
 */
function evalLambdaCall(
  node: FunctionCall,
  frame: Frame | null,
  e: Lane,
  demanded: boolean
): MaybePromise<EvalValue> | undefined {
  const hit = resolveVarRef(frame, node.name, 'live', e, node);
  if (!hit || isValueSlotArray(hit.value) || hit.value.type !== 'AnonymousMixin') {
    return undefined;
  }
  const lambda = hit.value;
  if (lambda.params === undefined && lambdaResultValue(lambda.rules) === undefined) {
    return undefined;
  }

  /* The body runs, then the result is evaluated in the body's frame; a runaway in either is reported at the call. */
  try {
    const invoked = invokeValueLambda(lambda, node.args, hit.frame, frame, e);

    /* [P47/P48] A function's result is checked where it is written, as a variable's value is. */
    reportReached(e, e.checks === undefined ? undefined : reachedValueSyntax(invoked.value, e.s));

    /*
     * A typed consumer reads the result typed, as it reads any value: a result
     * written as a paren group around one value (`@return ($x)`) is that value
     * to math, a comparison or a callable, and keeps its parens only where it is
     * written out.
     */
    return demanded ? evalTypedSlot(invoked.value, invoked.frame, e) : evalValueSlot(invoked.value, invoked.frame, e);
  } catch (error) {
    throw runawayMixinError(error, node, e.s);
  }
}

function evalCall(
  node: FunctionCall,
  frame: Frame | null,
  e: Lane,
  demanded = false
): MaybePromise<EvalValue> {
  /*
   * [paren-group] A math function's arguments are written in it, not reached: a
   * paren group there keeps its parens even in a value a reference reached
   * ({@link whileReached}), and math there is math written in it. The parens
   * written around any call do not reach its arguments either: they are
   * evaluated on a `call` lane ({@link deriveLane}, ledger V34). Each lane is
   * entered once, the call lane first.
   */
  if (e.parenFrames?.at(-1) === true || (e.reached && isMathFunctionName(node.name))) {
    return evalCall(node, frame, deriveLane(e, e.parenFrames?.at(-1) === true ? 'call' : 'unreached'), demanded);
  }

  /*
   * [lambda-fn] Checked before every other dispatch policy so a user `@function`
   * shadows builtins, CSS-authored-call preservation, and the introspection
   * forms alike — the same precedence the parse-time call-site rewrite had.
   * Gated on the render-local name set, so a document defining no user function
   * pays one `Set.has` and never walks a frame.
   */
  if (e.s.lambdaFunctionNames?.has(node.name)) {
    const invoked = evalLambdaCall(node, frame, e.keepsMath ? deriveLane(e, 'checkMath') : e, demanded);
    if (invoked !== undefined) {
      return invoked;
    }
  }

  /*
   * [default-fn] `default()` inside a guard operand (`when (@x = default())`) folds to
   * the dispatch decision. Only when a `defaultFn` is in scope (a guard-operand typed
   * resolver); elsewhere `default()` is meaningless and falls through to emit verbatim.
   */
  if (e.defaultFn && node.args.length === 0 && node.name.toLowerCase() === 'default') {
    /*
     * `default()` in a comparison is a BOOLEAN, and an authored `true`/`false`
     * literal now materializes as one too, so `@x: false` still compares
     * structurally with `default()` when a non-default candidate already matched.
     */
    return makeBool(e.defaultFn());
  }
  const intro = e.readAt !== ASKED && asksType(node.name)
    ? evalCall(node, frame, deriveLane(e, 'asked'), demanded)
    : !e.tested && isSupportsCall(node) ? evalCall(node, frame, deriveLane(e, 'tested'), demanded) : evalIntrospection(node, frame, e);
  if (intro !== undefined) {
    return intro;
  }
  if (e.ev && node.args.length === 1 && node.name.toLowerCase() === 'calc') {
    return evalCalc(node, frame, e);
  }
  if (e.ev && isPrefixedCalc(node.name)) {
    const held = e.ev.sassCalculations === true ? node : withFields(node, { args: node.args.map(arg => callArg(heldInCalc(arg.value), arg.name, arg.spread)) });
    return dispatchCall(held, frame, deriveLane(e, 'calc'), e.ev, undefined, 'local', demanded);
  }

  /* A feature test (`supports(margin-left: -var(--x))`) tests the declaration as written, a glued minus included (CSS-NATIVE-BUILTINS §3.4). */
  if (!e.ev || (e.tested && isGluedCall(node))) {
    return e.ev ? respell(e, node, preserveCall(node, frame, e), call => testedCall(node, call)) : preserveCall(node, frame, e);
  }
  const lname = node.name.toLowerCase();

  /*
   * CSS-shaped color constructors are optional CSS value calls in a bare value
   * slot. Preserve their authored bytes until a typed consumer (operation/
   * function argument) explicitly demands a value; this prevents an installed
   * native Less function from eagerly round-tripping and mangling the call
   * spelling. One-/two-slot calls are deliberately *not* deferred: Less owns
   * those overloads, and malformed forms must reach the call-level
   * functionMode policy instead of leaking authored invalid output.
   */
  if (!demanded && isCssColorCall(node) && isLessDocument(e)) {
    return preserveCall(node, frame, e);
  }
  const ev = e.ev;

  /*
   * [plugin/P1] Only a call whose normalized name occurs in a registered-fn set
   * can require lexical resolution. CSS calls and built-ins bypass frame walking
   * entirely; a matching name is resolved once and passed directly to `ev.call`.
   */
  const selected = e.s.scopedFunctionNames?.has(lname)
    ? lookupScopedFn(frame, lname, e.s)
    : undefined;
  const rawInvoker = e.pluginHost?.invokeRawFunction;

  /*
   * A function registered by this document (`@plugin`/`@use`) is USER CODE, so it
   * always runs on the legacy seam: it needs raw arguments (a detached ruleset
   * survives as a declaration map) and the live-frame capabilities. `undefined`
   * from the host means "not mine", which falls back to ordinary dispatch.
   */
  if (selected && rawInvoker && e.s.moduleFns?.has(selected) !== true) {
    const raw = node.args.map(arg => mapMaybe(pluginRawArgument(arg.value, frame, e), value => 'type' in value && value.type === 'DetachedRuleset' ? value : unread(e, value, UNRUNNABLE)));
    return combineAll(raw, (args) => {
      const sourceOwner = frame?.sourceOwner ?? e.s.context?.currentSourceOwner?.() ?? null;
      try {
        const result = rawInvoker(selected, args, pluginFnContext(node, frame, e, sourceOwner));
        const settled = isThenable(result)
          ? result.catch((error: unknown) => (error instanceof FunctionDeclined
              ? dispatchCall(node, frame, e, ev, undefined, 'local')
              : withSourceOwner(e, sourceOwner, () => pluginCallFailure(node, error, frame, e))))
          : result;
        return mapMaybe(settled, value => value === undefined
          ? evalCall(node, frame, deriveLane(e, 'noPluginHost'), demanded)
          : value);
      } catch (error) {
        /* A declined call is written out as-is, as a call to no function is. */
        return error instanceof FunctionDeclined
          ? dispatchCall(node, frame, e, ev, undefined, 'local')
          : withSourceOwner(e, sourceOwner, () => pluginCallFailure(node, error, frame, e));
      }
    });
  }

  /*
   * [P36] A call written in a Less modern-mode document has no ambient
   * built-ins: the registry is out of scope and an unimported name takes the
   * evaluator's unknown-call path, the one `.jess` reaches through its empty
   * registry (P17). The parser attached its document's scope to the node.
   */
  return node.name.charCodeAt(0) === 45 && selected === undefined && ev.has(node.name.slice(1)) && hasAmbientFunctions(node)
    ? respell(e, node, evalCall(withFields(node, { name: node.name.slice(1) }), frame, e, demanded), value => negatedCall(value) ?? dispatchCall(node, frame, e, ev, selected, 'ambient', demanded))
    : selected === undefined && isNamespaceCall(node.name)
      ? (demanded ? evalTypedSlot : evalReference)(namespaceMemberCall(node), frame, e)
      : dispatchCall(node, frame, e, ev, selected, selected !== undefined && isNamespaceCall(node.name) ? 'imported' : hasAmbientFunctions(node) ? 'ambient' : 'local', demanded);
}

/**
 * One copy per render's modes with its `functionMode` the other way: `error` for
 * imported calls (ruling J1), `preserve` for a CSS colour call a consumer demands
 * under `error` (docs/design/CSS-NATIVE-BUILTINS.md §3.6).
 */
const otherFunctionModesCache = new WeakMap<EvalModes, EvalModes>();

function otherFunctionMode(modes: EvalModes): EvalModes {
  let other = otherFunctionModesCache.get(modes);
  if (other === undefined) {
    other = { ...modes, functionMode: modes.functionMode === 'error' ? 'preserve' : 'error' };
    otherFunctionModesCache.set(modes, other);
  }
  return other;
}

/**
 * Materialize a call's arguments TYPED and dispatch it through the evaluator:
 * to `selected` when a scoped function was resolved, else to a built-in when
 * the document's built-ins are in scope (`ambient`), else down the
 * unknown-call path, which writes the call out as-is.
 *
 * A call through an `imported` binding — a module namespace (`@ns.fn(…)`,
 * `$ns.fn(…)`) or a bare imported function (`$fn()`) — can never be a CSS
 * function, so `functionMode: 'preserve'` has nothing valid to write out: a
 * failure is an eval error whatever the configured mode (ruling J1, jess#280).
 *
 * A CSS `rgb()` or `hsl()` a consumer `demanded` that its callable could not
 * compute, and so wrote out as-is, is the colour its CSS definition computes when
 * every input is known ({@link resolveColorCall}, Q12), read from the arguments
 * evaluated here.
 */
function dispatchCall(
  node: FunctionCall,
  frame: Frame | null,
  e: Lane,
  ev: ValueEvaluator,
  selected: Fn | undefined,
  reach: 'ambient' | 'local' | 'imported',
  demanded = false
): MaybePromise<EvalValue> {
  /*
   * A CSS colour call its callable cannot compute is written out under every
   * mode, as it is unconsumed: what it means is its consumer's to judge
   * (docs/design/CSS-NATIVE-BUILTINS.md §3.6).
   */
  const modes = reach === 'imported' && e.modes.functionMode !== 'error'
    ? otherFunctionMode(e.modes)
    : demanded && e.modes.functionMode === 'error' && isCssColorCall(node)
      ? otherFunctionMode(e.modes)
      : e.modes;

  /*
   * Args are materialized TYPED (each arg's tag sourced from its parse node). A
   * call with no callable is written out as-is, so its arguments are values
   * (ledger F11) rather than inputs.
   */
  const argument = selected === undefined && !(reach === 'ambient' && ev.has(node.name)) ? ARG_WRITTEN : ARG_INPUT;
  const alpha = colorAlphaSlash(node);

  /*
   * An operation the operand rule rejects is kept as written in a CSS math
   * function or a call written out as-is (ledger V36). A colour function
   * opens channels of its own, so the keywords of one it is written in are
   * not bound in it ({@link Lane.channels}). The math in a math function a
   * channel holds is CSS's, whatever the math policy (css-values-4 §10).
   */
  const be = e.channels === undefined ? e : isCssColorFunction(node) ? deriveLane(e, 'channels') : isMathFunctionName(node.name) && e.calcDepth === 0 ? deriveLane(e, 'calc') : e;
  const ae = (argument === ARG_WRITTEN || isMathFunctionName(node.name)) === be.keepsMath
    ? be
    : deriveLane(be, be.keepsMath ? 'checkMath' : 'keepMath');
  const fn = argument === ARG_INPUT ? selected ?? ev.fn(node.name) : undefined;
  const dispatch = (evaluated: ValueGroup[]): MaybePromise<EvalValue> => {
    try {
      const named = node.args.some(isNamedArg);
      const flat = argument === ARG_INPUT && node.args.some(isSpreadArg) ? spreadArguments(node.args, evaluated.map((value, index) => node.args[index]?.spread === true ? structural(e, value) : value), selected === undefined ? node.name : undefined, isCssColorFunction(node)) : undefined;
      const vals = flat === undefined ? evaluated : flat.vals;
      const keywords = flat === undefined ? node.args : flat.keywords;
      const ordered = named ? orderKeywordArgs(keywords, vals, ev.paramNames(node.name, selected, reach === 'ambient')) : vals;
      return combine(e, node, ordered, (given) => {
        const args: ValueGroup = node.modern ? given : makeList(given, ',');

        /*
         * A call that names an argument also hands over its arguments as written,
         * read only if the call is written out as-is (P23). The keywords are the
         * call's own arguments; when nothing was rebound, the order is the authored
         * one already. The authored arguments themselves ride along for the
         * comments and line breaks a written-out call keeps (F11); nothing is
         * looked up unless the call is written out.
         */
        const authored = ordered === vals ? given : asAuthored(vals, ordered, given);
        const result = ev.call(node.name, args, modes, null, e.s.io, reach !== 'imported' && given.length === 1 && mayBeFilter(node, given[0], e, selected, ev) ? cssFilterCall : selected, reach === 'ambient', named
          ? { args: authored === given ? args : (node.modern ? authored : makeList(authored, ',')), keywords }
          : undefined, keywords);
        if (isThenable(result)) {
          return observed(result.then((value) => {
            warnConsumedKept(given, value, node, e);
            return value;
          }, error => invalidFunctionCall(node, error, e)));
        }
        warnConsumedKept(given, result, node, e);
        return result;
      }, fn);
    } catch (error) {
      return invalidFunctionCall(node, error, e);
    }
  };
  const call = demanded && selected === undefined && isComputedColorCall(node)
    ? (vals: ValueGroup[]): MaybePromise<EvalValue> => mapMaybe(dispatch(vals), out => isLiteral(out) || isValueGroupArray(out) || out.type !== 'FunctionCall'
        ? out
        : mapMaybe(resolveColorCall(node, vals, channelBinder(frame, be), out), color => color === out ? out : combine(e, node, vals, given => given.some(value => isForm(e.s.exports, value)) ? dispatch(given) : color)))
    : e.channels !== undefined && selected === undefined
      ? (vals: ValueGroup[]): MaybePromise<EvalValue> => combine(e, node, vals, given => channelFunction(node.name, given) ?? ev.cssMath?.(node.name, given) ?? dispatch(given))
      : reach === 'imported' && (e.modes.unresolvedBuiltins === 'warn' || e.modes.unresolvedBuiltins === 'error') && isNamespaceCall(node.name)
        ? unresolvedWatch(node, e, (frame?.parent ? undefined : e.s.context?.reachedOwner) ?? frameOwner(frame, e), dispatch)
        : dispatch;
  return combineAll(callArguments(node, alpha, frame, ae, argument), call);
}

/** Whether a call argument stands for a list's items (`$list...`). */
const isSpreadArg = (arg: CallArg): boolean => arg.spread === true;

/** A call's arguments, typed: each slot, or a colour call's channels with its alpha ({@link colorAlphaSlash}); a loop, so no closure per call. */
function callArguments(node: FunctionCall, alpha: Operation | null, frame: Frame | null, e: Lane, argument: ArgumentMode): Array<MaybePromise<ValueGroup>> {
  const args: Array<MaybePromise<ValueGroup>> = alpha === null ? [] : [colorChannels(node.args[0]!.value, alpha, frame, e, argument)];
  for (let i = 0; alpha === null && i < node.args.length; i++) {
    args.push(evalTypedSlot(node.args[i]!.value, frame, e, true, argument));
  }
  return args;
}

/**
 * [P37] A ruleset passed to a function, evaluated in the scope it was bound in
 * and written as one line: `{ color: red; .a { x: red; } }`
 * (`{color:red;.a{x:red}}` compressed). The body follows the ruleset-body rules:
 * variable and mixin definitions bind silently, `+:` / `+_:` merge into the
 * first declaration of that name, a `null` value elides its own declaration, a
 * ruleset-valued declaration raises `eval/ruleset-on-property`, `$prop` reads
 * the body's earlier declarations, a guarded nested rule emits only when its
 * guard holds, and a mixin call expands in place. A block with parameters, and
 * a statement this writer has no one-line form for, raise
 * `eval/ruleset-argument-with-rules` rather than being dropped.
 */
function writtenRulesetArgument(block: AnonymousMixin, frame: Frame | null, e: Lane): MaybePromise<ValueGroup> {
  if (block.params !== undefined) {
    rejectRulesetArgument(block, 'parameters', e);
  }
  const binding = frame === null ? undefined : detachedBinding(frame, block);
  const lexical = binding?.lexicalFrame ?? frame;

  /*
   * Under the block's own document, so its comments read that document's
   * trivia. The argument is a COPY of the block, so it tracks which of the
   * block's comments it has written on a scratch emitter of its own.
   */
  return withSourceOwner(e, binding?.sourceOwner, () => mapMaybe(writtenBlockBody(block, block, lexical, e, scratchEmit(e)), makeAny));
}

function rejectRulesetArgument(block: AnonymousMixin, what: string, e: Lane): never {
  throw ERR.rulesetArgumentWithRules({
    node: block,
    ...callSiteLocation(block, e.s),
    meta: { what }
  });
}

/** One block body of a ruleset argument, braces included (see {@link writtenRulesetArgument}).
 *  `owner` is the block itself or a rule nested in it: the node whose body is
 *  written. `trivia` tracks the comments this argument has written. */
function writtenBlockBody(
  block: AnonymousMixin,
  owner: AnonymousMixin | Ruleset | AtRuleBlock,
  parent: Frame | null,
  e: Lane,
  trivia: Emit
): MaybePromise<string> {
  const rules = owner.rules;
  const bodyFrame = makeFrame(parent, undefined, collectMixins(rules), collectDeclIndex(rules), null);
  const compress = e.compress === true;
  type Part = { readonly separator: string; readonly value: MaybePromise<string>; readonly sink: { elided: boolean } };
  type Entry = { readonly name: MaybePromise<string>; readonly mergeKey: string | null; readonly parts: Part[]; important: boolean };

  /* In source order: a declaration entry, or the finished bytes of a nested rule, at-rule or comment. */
  const items: Array<Entry | MaybePromise<string>> = [];
  const addDeclaration = (rule: Declaration, frame: Frame, important: boolean): void => {
    recordPropertyDeclaration(bodyFrame, rule, frame);
    assertValidValueSyntax(rule, e.s, isCustomPropertyName); // [P47/P48] legacy IE syntax or invalid punctuation

    /* What its value reaches is checked as this declaration's (P37, P47, P48). */
    const sink = { elided: false };
    const value = evalBytes(rule.value, frame, Object.assign(deriveLane(e, 'elide', sink), { checks: rule, checksFrame: frame }));
    const key = rule.merge !== null && typeof rule.name === 'string' ? rule.name : null;
    const prior = key === null
      ? undefined
      : items.find((item): item is Entry => typeof item === 'object' && 'mergeKey' in item && item.mergeKey === key);
    if (prior !== undefined) {
      prior.parts.push({ separator: rule.merge === ',' ? sepGlue(',', compress) : ' ', value, sink });
      prior.important ||= important;
      return;
    }
    items.push({
      name: typeof rule.name === 'string' ? rule.name : evalBytes(rule.name, frame, e),
      mergeKey: key,
      parts: [{ separator: '', value, sink }],
      important
    });
  };

  /*
   * The body's comments are trivia in its body span (jess#301), replayed by the
   * same cursor a call of the block uses: each is written where it sits between
   * two statements, and the runs inside a statement belong to that statement.
   */
  const replay = bodyTriviaReplay(owner, trivia);
  const commentsBefore = (limit: number): void => {
    const comments = replay === undefined ? undefined : takeBodyTrivia(replay, limit, undefined, trivia);
    for (const text of comments ?? []) {
      if (keepComment(e, text)) {
        items.push(text);
      }
    }
  };
  for (const rule of rules) {
    const start = rule.type === 'VariableDeclaration' ? sourceStartOf(rule) : statementStartOf(rule) ?? NO_SPAN;
    if (start !== NO_SPAN) {
      commentsBefore(start);
    }
    const end = rule.type === 'VariableDeclaration' ? sourceEndOf(rule) : statementEndOf(rule) ?? NO_SPAN;
    while (replay !== undefined && replay.index < replay.table.runs.length && replay.table.runStart[replay.index]! < end) {
      replay.index++;
    }
    switch (rule.type) {
      case 'VariableDeclaration':
      case 'MixinDefinition':
        break;
      case 'Declaration':
        addDeclaration(rule, bodyFrame, rule.important);
        break;
      case 'Comment':
        items.push(rule.text);
        break;
      case 'Ruleset': {
        const selector = combineAll(
          rule.selector.selectors.map(branch => resolveSelectorBranch(branch, bodyFrame, e)),
          branches => branches.flatMap(textBranches).join(compress ? ',' : ', ')
        );
        const guard = rule.guard;
        const holds = guard === undefined
          ? true
          : withUnitErrors(rule, e, () => evalGuard(guard, guardDeps(bodyFrame, e, true)));
        items.push(mapMaybe(holds, guarded => guarded
          ? mapMaybe(selector, header => mapMaybe(
              writtenBlockBody(block, rule, bodyFrame, e, trivia),
              body => `${header}${compress ? '' : ' '}${body}`
            ))
          : ''));
        break;
      }
      case 'AtRuleBlock':
        items.push(mapMaybe(atRulePreludeBytes(rule, bodyFrame, scratchEmit(e)), prelude =>
          mapMaybe(writtenBlockBody(block, rule, bodyFrame, e, trivia), body =>
            `${rule.name}${prelude === '' ? '' : ` ${prelude}`}${compress ? '' : ' '}${body}`)));
        break;
      case 'MixinCall': {
        /*
         * The mixin expands in place; its declarations join this body, each
         * after the comments its expansion replayed ahead of it. Rules it would
         * emit have no place in the collected declaration run.
         */
        const em = scratchEmit(e);
        const collected: Leaf[] = [];
        const sink = makePlacement(null, collected, MOOT_FLUSH, bodyFrame);
        sink.partition = { encounteredContainer: false, dropsContainers: false, trailing: [], trailingWithin: null, placement: undefined, boundary: null, pending: [], emitBlock: MOOT_FLUSH };
        settled(expandCall(rule, bodyFrame, sink, em), SYNC_EXPANSION, rule, em);
        if (sink.partition.trailing.length > 0 || sink.partition.pending.length > 0) {
          rejectRulesetArgument(block, 'a mixin call that emits nested rules', e);
        }
        const keepAll = (comments: readonly string[] | null): void => {
          for (const text of comments ?? []) {
            if (keepComment(e, text)) {
              items.push(text);
            }
          }
        };
        for (const leaf of collected) {
          keepAll(leaf.leadingBlockComments);
          if (leaf.node.type === 'Declaration') {
            addDeclaration(leaf.node, leaf.frame, leaf.important || leaf.node.important);
          }
        }
        keepAll(em.pendingLeafBlockCommentOwner === collected ? em.pendingLeafBlockComments : null);
        break;
      }
      default:
        rejectRulesetArgument(block, argumentStatementKind(rule, e), e);
    }
  }
  if (replay !== undefined) {
    commentsBefore(replay.end);
    trivia.emittedBlockTrivia.closeCopy(replay);
  }
  const written = items.map((item) => {
    if (typeof item !== 'object' || !('mergeKey' in item)) {
      return mapMaybe(item, bytes => ({ bytes, declaration: false }));
    }
    return combineAll([item.name, ...item.parts.map(part => part.value)], ([name, ...values]) => {
      let value = '';
      item.parts.forEach((part, index) => {
        if (!part.sink.elided) {
          value += (value === '' ? '' : part.separator) + values[index]!;
        }
      });
      if (item.parts.every(part => part.sink.elided)) {
        return { bytes: '', declaration: true };
      }
      const important = item.important ? (compress ? '!important' : ' !important') : '';
      return { bytes: `${name!}${compress ? ':' : ': '}${value}${important};`, declaration: true };
    });
  });
  return combineAll(written, (pieces) => {
    const kept = pieces.filter(piece => piece.bytes !== '');
    if (kept.length === 0) {
      return '{}';
    }
    if (!compress) {
      return `{ ${kept.map(piece => piece.bytes).join(' ')} }`;
    }
    const last = kept[kept.length - 1]!;
    const body = kept.map(piece => piece.bytes).join('');
    return `{${last.declaration ? body.slice(0, -1) : body}}`;
  });
}

/**
 * A `@plugin`/`@use` function FAILED — it threw, or the sandbox could not run
 * it. That is a fault in user-supplied code, categorically different from a
 * built-in that merely declines an argument shape, and it must never be
 * swallowed into a verbatim re-emission with nothing said.
 *
 * With `breakOnError` (the default) it aborts with the function name, the
 * underlying throw and the call site. A caller that collects errors instead
 * (`breakOnError: false`) keeps the call as written, with the same diagnostic
 * recorded: as an error for a result that is no value, a tree feature that is
 * not supported or any other compiler error, and under `functionMode: 'error'`;
 * else as a warning. "Keep compiling" never means "say nothing".
 */
function pluginCallFailure(
  node: FunctionCall,
  error: unknown,
  frame: Frame | null,
  e: Lane
): MaybePromise<EvalValue> {
  const reason = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error && typeof error.stack === 'string' ? error.stack : undefined;
  const at = callSiteLocation(node, e.s);
  const failure = error instanceof JessError
    ? error.attributeTo(at)
    : ERR.pluginFunctionThrew({ node, ...at, ...(stack === undefined ? {} : { note: stack }), meta: { name: node.name, reason } });
  if (e.s.context?.opts.breakOnError !== false) {
    throw failure;
  }
  if (error instanceof JessError || e.modes.functionMode === 'error') {
    e.s.context.recordError(failure);
  } else {
    e.s.context.warnAtNode('plugin/function-threw', 'plugin', node, { name: node.name, reason }, stack === undefined ? undefined : { note: stack });
  }
  return preserveCall(node, frame, e);
}

function invalidFunctionCall(node: FunctionCall, error: unknown, e: Lane): never {
  if (error instanceof JessError) {
    throw error;
  }
  throw (error instanceof EmptyListValueError ? ERR.emptyListValue : ERR.invalidFunction)({
    node,
    ...callSiteLocation(node.args.find(isSpreadArg) ?? node, e.s),
    meta: { name: node.name, reason: error instanceof Error ? error.message : String(error) },
    cause: error
  });
}

/**
 * Emit a parser-owned {@link Sequence} without rediscovering its authored layout.
 * The default join is one space; an authored boundary run is replayed from the
 * `withValueLayout` side table, never from a field on the node.
 */
function joinSpacedBytes(node: Sequence, frame: Frame | null, e: Lane): MaybePromise<EvalValue> {
  const authored = valueLayoutOf(node);
  const items = node.parts.map(part => evalValue(part, frame, e));
  return combine(e, node, items, (values) => {
    validateItemUnits(values, node.parts, node, e);
    let out = emitValueC(values[0]!, e);
    for (let index = 1; index < values.length; index++) {
      /*
       * [compress] a space list keeps ONE space; the authored (possibly multi-line)
       * boundary run is replayed only in pretty output. A glued boundary stays
       * glued in every mode, as in `evalValueSlot`.
       */
      out += e.compress === true ? (authored?.[index - 1] === '' ? '' : ' ') : authoredSpace(authored?.[index - 1]);
      out += emitValueC(values[index]!, e);
    }
    return literal(out);
  });
}

/**
 * [compress] Compress-aware value emit. Off (or a bare-string literal that was
 * already folded upstream in {@link evalValue}) is exactly {@link emitValue}. On,
 * a typed COMPUTED value folds by its RESULT type ({@link emitCompressed}).
 */
function emitValueC(v: EvalValue, e: Lane): string {
  return e.compress === true ? emitCompressed(v) : emitValue(v);
}

/** Fold a value node and return its emitted bytes. */
function evalBytes(node: ValueSlot, frame: Frame | null, e: Lane): MaybePromise<string> {
  /*
   * [null] Captured SYNCHRONOUSLY: on the async lane the fold below resolves long
   * after the installing site restored `e.elideSink`, so reading it at resolution
   * time would report the wrong declaration's elision (or none).
   */
  const elideSink = e.elideSink;
  return mapMaybe(evalValueSlot(node, frame, e), (value) => {
    if (!isLiteral(value)) {
      validateValueGroupUnits(value, e.modes, Array.isArray(node) ? (node[0] ?? {}) : node, e);
      if (elideSink !== undefined && isElided(value)) {
        elideSink.elided = true;
      }
    }
    return emitValueC(written(e, value), e);
  });
}

/**
 * Fold an INTERPOLATION ref to the value it splices: a string's content where the ref
 * splices unquoted ({@link unquotedRef}, read as `argument` says), else the ref's
 * value. A spliced number gets the SAME digits as a declaration value: one policy for
 * every computed number, whatever
 * position it lands in. (This used to emit a computed dimension at full double
 * precision, so `@x: pi()` printed `3.14159265` in a value and `3.141592653589793`
 * spliced — a less.js eval-time implementation accident, not a CSS rule.)
 *
 * Still distinct from {@link evalBytes} in ONE way that is NOT precision and was NOT
 * decided here: it takes a `ValueNode` through `evalValue` rather than a `ValueSlot`
 * through `evalValueSlot`, so authored slot layout is not preserved. That is ledger
 * row F7(a), still OPEN, in docs/architecture/core/DESIGN-DECISIONS.md.
 *
 * F7(b) — the unit boundary — is CLOSED, but not here: {@link evalInterp} applies
 * `validateValueGroupUnits` at the splice, where a ref's typed value is emitted to
 * bytes. That is the position the hole lived in, since the `.jess` `$( … )`
 * computation boundary is a single-ref `Interpolation`. A ref that is NOT an
 * interpolation reaches this function as an already-folded value, so it carries no
 * unit multiset to validate.
 */
function interpRefValue(part: InterpRef, frame: Frame | null, e: Lane, argument: typeof ARG_SPLICE | typeof ARG_SELECTOR = ARG_SPLICE): MaybePromise<EvalValue> {
  return part.unquote ? unquotedRef(part.ref, frame, spliceCtx(e), argument) : evalValue(part.ref, frame, spliceCtx(e));
}

/** The bytes an interpolation ref's value ({@link interpRefValue}) splices. */
const interpRefBytes = (value: EvalValue, unquote: boolean): string => unquote ? emitSplice(value) : readText(value);

/** Bytes for a synchronous position (at-rule prelude); async there is out of scope. */
/**
 * Byte evaluation for the positions still confined to the synchronous lane —
 * chiefly the IMPORT REQUEST path (specifier, options, media tail), whose result
 * feeds path resolution and the extend preflight before any emission happens.
 *
 * TODO(maybe-promise-import-lane): move the import request path onto the
 * awaitable lane so `@import "@{computed}"` and a computed media tail work.
 * Tracked in docs/architecture/core/HANDOFF.md.
 */
function evalBytesSync(node: ValueSlot, frame: Frame | null, e: Lane): string {
  return settled(evalBytes(node, frame, e), 'import request / synchronous byte position', node, e);
}

/** A string's content — its authored value, or its template spliced in `frame` — for a path request. */
function quotedContentSync(node: Quoted, frame: Frame | null, e: Lane): string {
  return node.interp === null ? node.value : evalBytesSync(node.interp, frame, e);
}

/** As {@link evalBytesSync}, for the media tail of an import request. */
function evalQueryPreludeSync(node: ValueSlot, frame: Frame | null, e: Lane): string {
  return settled(evalQueryPrelude(node, frame, e), 'import request media tail', node, e);
}

/* ---------------------------------------------------- selector composition */

/**
 * [nesting] Text `&` substitution: a single parent, and the escaped-text parent that
 * carries a top-level comma, which is written as written wherever a `&` stands (owner
 * 2026-10-09: "everywhere that is text should print AS WRITTEN"; `.x&` under
 * `~".a, .b"` → `.x.a, .b`). `composeOne`/`composeHeader` route the normal
 * multi-parent case through `resolveSelectorBranchAmp`, which is position-aware. Over
 * several parents each `&` is its own odometer digit with the LEFTMOST `&`
 * most-significant.
 */
function joinAmpersand(canon: string, parents: string[]): string[] {
  const segs = canon.split('&');
  const holes = segs.length - 1; // number of `&` occurrences (>= 1 here)
  const n = parents.length;
  if (n === 1) {
    return [segs.join(parents[0]!)];
  }
  const total = n ** holes;
  const out: string[] = new Array(total);
  for (let i = 0; i < total; i++) {
    let s = segs[0]!;
    for (let h = 0; h < holes; h++) {
      const digit = Math.floor(i / n ** (holes - 1 - h)) % n;
      s += parents[digit]! + segs[h + 1]!;
    }
    out[i] = s;
  }
  return out;
}

type InterpRef = Extract<InterpPart, { ref: ValueNode }>;

/**
 * [selector-capture] Whether an interpolation ref's value is read item by item in a
 * selector (a branch list at whole-selector position; in a compound, as
 * {@link placeSelectorList} places a selector value or a plain list): a comma list — a
 * `selector(…)` capture (P49), `&` and `selector.parse()` (P50), a written list —
 * however the ref reaches it, a variable, an alias of it or a mixin parameter (owner
 * 2026-10-20: "we should be consistent about values"). Escaped text (`~'.a, .b'`) is
 * never one: it is printed as written, its commas, `&` and combinators being characters
 * (owner 2026-10-09: "everywhere that is text should print AS WRITTEN"; "in Less, we
 * promise ~"" as a 'dump whatever you want as-is'"). The same in `.scss`, where Dart
 * Sass splices the list's text (owner 2026-10-20: "That way we can say that dart-sass
 * can suck it").
 */
const isSelectorListValue = (value: EvalValue): value is EvalList => !isLiteral(value) && isCommaList(value);

const isCommaList = (value: ValueGroup): value is EvalList => !isValueGroupArray(value) && value.type === 'List' && value.sep === ',';

/** The selectors of a selector-list value's items: a comma list of lists is the one list of their selectors. */
const selectorBranches = (items: readonly ValueGroup[], unquote: boolean): string[] => items.flatMap(item => isCommaList(item)
  ? selectorBranches(item.value, unquote)
  : [unquote && !isValueGroupArray(item) && item.type === 'Quoted' ? item.value : interpRefBytes(item, unquote)]);

/**
 * [selector-capture] What one selector interpolation ref splices at `place`, its value
 * read once ({@link ARG_SELECTOR}): the text it appends, or the texts that multiply its
 * branch ({@link selectorPart}). The selector reducer preserves this MaybePromise so a
 * public async plugin can resolve one slot before the next slot is evaluated in the
 * SAME lexical frame.
 */
function interpSelectorPart(part: InterpRef, frame: Frame | null, e: Lane, place: SelectorPlace): MaybePromise<string[] | string> {
  const value = interpRefValue(part, frame, e, ARG_SELECTOR);
  return isThenable(value) ? observed(value.then(v => selectorPart(v, part.unquote, place))) : selectorPart(value, part.unquote, place);
}

/** [selector-capture] What a value spliced at `place` is: a comma list, or one selector of a selector value ({@link isSelectorItem}), placed as {@link placeSelectorList} says, any other value its bytes. */
const selectorPart = (value: EvalValue, unquote: boolean, place: SelectorPlace): string[] | string => isSelectorListValue(value)
  ? placeSelectorList(selectorBranches(value.value, unquote), isSelectorValue(value), place)
  : isSelectorItem(value) ? placeSelectorList([interpRefBytes(value, unquote)], true, place) : interpRefBytes(value, unquote);

/** [selector-capture] The ref a LONE complex splices — a `@{name}` that is the ENTIRE
 *  selector (no leading combinator, no tail, a single simple whose interpolation is
 *  one ref; a pseudo's interpolation is its name). This is the whole-selector
 *  position, where a group expands to header branches rather than compacting to `:is(…)`. */
function loneInterpRef(c: SelectorBranch): InterpRef | null {
  if (c.type === 'RelativeSelector') {
    return null;
  }
  const terms = selectorBranchTerms(c);
  if (terms.length !== 1 || selectorBranchCombinators(c).length > 0) {
    return null;
  }
  const tokens = termTokens(terms[0]!);
  const parts = tokens.length === 1 && tokens[0]!.type !== 'PseudoSelector' ? tokens[0]!.interp?.parts : undefined;
  return parts?.length === 1 && 'ref' in parts[0]! ? parts[0] : null;
}

/**
 * [selector-capture] The branches a lone `@{name}` selector is, its value read once: a
 * selector list's selectors, one per branch; any other value is the one branch
 * {@link resolveSelectorBranch} writes for it (its bytes, any `@{…}` they spell
 * resolved, the leading whitespace dropped, ledger O8(b)). Null when `c` is not one.
 */
function loneInterpBranches(c: SelectorBranch, frame: Frame | null, e: Lane): MaybePromise<string[]> | null {
  const part = loneInterpRef(c);
  return part && mapMaybe(interpSelectorPart(part, frame, e, PLACE_WHOLE), value =>
    typeof value === 'string' ? [resolveEmergentInterp(value, frame, e).trimStart()] : value);
}

/** [selector-capture] The header/parent branch strings one complex contributes.
 *  A lone whole-selector selector list EXPANDS to one branch per selector, one per
 *  line in a nested header (ledger O8(a)). Every other complex resolves to exactly
 *  one string (a compound-embedded group compacts to `:is(…)` inside
 *  `resolveComplex`), escaped text included, as written: `~'.a, .b'` is the one
 *  branch `.a, .b` (owner 2026-10-09). */
function expandSelectorBranch(c: SelectorBranch, frame: Frame | null, e: Lane): MaybePromise<string[]> {
  return loneInterpBranches(c, frame, e) ?? mapMaybe(resolveSelectorBranch(c, frame, e), value => typeof value === 'string' ? [value] : value);
}

/** Resolve one interpolated simple token's text in `frame`. Each interpolation ref
 *  part folds to its bytes, escaped text as written, EXCEPT a comma list: a selector
 *  value is placed as `&` is and a plain list multiplies the token, one text per item
 *  ({@link selectorPart}). `before` is the token glued before this one or, for the
 *  first token of a compound, where that compound is ({@link CompoundIn}); `next` is the
 *  token glued after it. */
function resolveSimpleTexts(sim: SimpleToken, frame: Frame | null, e: Lane, before: SimpleToken | CompoundIn = 'selector', next?: SimpleToken): MaybePromise<SelectorText> {
  /*
   * A structured pseudo's STRUCTURE lives in `args`; serialize it to the inline
   * `:is(a, b)` form via the core-owned join. An INTERPOLATION-FREE argument is
   * frame-independent, so the memoised static `pseudoCanonical` path stands.
   *
   * An argument that carries interpolation is NOT static: its members are
   * ordinary selector branches one level down, and each resolves in the SAME
   * entering frame as the compound that contains the pseudo. Joining them
   * statically drops every interpolated member (`text: null` contributes `''`),
   * which is exactly how `:not(a#{$x})` emitted `:not(a)`.
   */
  if (sim.type === 'PseudoSelector') {
    const args = sim.args;
    if (args === null || !pseudoHasInterp(sim)) {
      return pseudoCanonical(sim);
    }
    return combineAll(
      args.selectors.map(branch => resolveSelectorBranch(branch, frame, e, 'argument')),
      values => pseudoJoin(sim, values.flatMap(textBranches))
    );
  }
  const interp = sim.interp;
  if (interp === null) {
    return sim.text ?? '';
  }

  /*
   * Capture the entering frame once. A pending earlier slot must never cause a
   * later slot to observe a different loop/mixin placement.
   */
  const entryFrame = frame;
  const splice = (out: SelectorText, value: string[] | string): SelectorText => typeof value === 'string'
    ? appendText(out, value)
    : crossTexts([out, value], picked => picked.join(''));
  const step = (index: number, out: SelectorText): MaybePromise<SelectorText> => {
    for (let i = index; i < interp.parts.length; i++) {
      const part = interp.parts[i]!;
      if ('lit' in part) {
        out = appendText(out, part.lit);
        continue;
      }
      const piece = interpSelectorPart(part, entryFrame, e, selectorPlace(interp.parts, i, before, next !== undefined, continuesAfter(interp.parts[i + 1], next)));
      if (isThenable(piece)) {
        return mapMaybe(piece, value => step(i + 1, splice(out, value)));
      }
      out = splice(out, piece);
    }
    return typeof out === 'string'
      ? resolveEmergentInterp(out, entryFrame, e)
      : combineAll(out.map(value => resolveEmergentInterp(value, entryFrame, e)), values => values);
  };
  return step(0, '');
}

/** Synchronous selector-interpolation consumers cannot suspend and resume a
 * partially mutated selector. Public emitted selectors retain the async path. */
/**
 * A selector interpolation that can only be resolved by awaiting. Distinct from
 * an ordinary resolution failure because the extend pre-pass deliberately
 * SWALLOWS the latter (an interp that never resolves — a guarded rule that is
 * never emitted — correctly falls back to "no extend match"). An awaitable value
 * is not that: it is a real capability gap, and swallowing it produced malformed
 * CSS with no diagnostic at all.
 */
class AsyncSelectorInterp extends Error {
  /** The offending token, so the diagnostic can point at its `@{…}` reference. */
  readonly token: SimpleToken;

  constructor(token: SimpleToken) {
    super('selector interpolation resolved to an awaitable value');
    this.name = 'AsyncSelectorInterp';
    this.token = token;
  }
}

/**
 * Span-carrying nodes to attribute a selector-interp failure to, most specific
 * first. An interpolation reference carries the most precise source span, even
 * when its containing selector or rule also carries broader provenance; that
 * reference is the thing the author would have to change.
 */
function interpSpanCandidates(token: SimpleToken): object[] {
  const out: object[] = [];
  for (const part of token.interp?.parts ?? []) {
    if ('ref' in part) {
      out.push(part.ref);
    }
  }
  return out;
}

/**
 * The authored spelling of an interpolated token (`.@{e}`), rebuilt from its
 * template. The parser records no source span for a selector-interpolation
 * reference, so a line/column is often unavailable here; naming the selector
 * keeps the diagnostic actionable regardless.
 */
function interpTokenSpelling(token: SimpleToken): string {
  let out = '';
  for (const part of token.interp?.parts ?? []) {
    if ('lit' in part) {
      out += part.lit;
      continue;
    }
    const ref = part.ref;
    out += !isValueSlotArray(ref) && ref.type === 'Lookup' && ref.kind === 'var' ? `@{${ref.name}}` : '@{…}';
  }
  return out;
}

/** `value`, read where a selector interpolation cannot be awaited: an awaitable one is {@link AsyncSelectorInterp} at `sim`. */
function settledSelectorSync<T>(value: MaybePromise<T>, sim: SimpleToken): T {
  if (isThenable(value)) {
    void observed(value);
    throw new AsyncSelectorInterp(sim);
  }
  return value;
}

function resolveSimpleTextSync(sim: SimpleToken, frame: Frame | null, e: Lane): string {
  return oneText(settledSelectorSync(resolveSimpleTexts(sim, frame, e), sim));
}

function resolveCompound(c: CompoundSelector, frame: Frame | null, e: Lane, within: CompoundIn = 'selector'): MaybePromise<SelectorText> {
  if (!compoundHasInterp(c)) {
    return compoundCanonical(c);
  }
  return combineAll(c.value.map((sim, i) => resolveSimpleTexts(sim, frame, e, c.value[i - 1] ?? within, c.value[i + 1])), values => crossTexts(values, picked => picked.join('')));
}

/** The concrete canonical string of a (possibly interpolated) complex, in the entering
 * frame, or the branches a list continuing a name multiplies it into ({@link SelectorText}),
 * `within` the selector or a pseudo's argument ({@link CompoundIn}).
 * Static selectors keep the cached `canonical()` fast path. */
function resolveSelectorBranch(c: SelectorBranch, frame: Frame | null, e: Lane, within: CompoundIn = 'selector'): MaybePromise<SelectorText> {
  if (!selectorBranchHasInterp(c)) {
    return selectorBranchCanonical(c);
  }
  const terms = selectorBranchTerms(c);
  const combinators = selectorBranchCombinators(c);
  return combineAll(terms.map(term => term.type === 'CompoundSelector'
    ? resolveCompound(term, frame, e, within)
    : selectorTermHasInterp(term) ? resolveSimpleTexts(term, frame, e, within) : selectorTermCanonical(term)), values => crossTexts(values, (picked) => {
    const start = c.type === 'RelativeSelector' ? 1 : 0;
    let out = c.type === 'RelativeSelector'
      ? renderCombinator(combinators[0]!).trimStart() + picked[0]!
      : picked[0]!;
    for (let i = start; i < combinators.length; i++) {
      const valueIndex = c.type === 'RelativeSelector' ? i : i + 1;
      out += renderCombinator(combinators[i]!) + picked[valueIndex]!;
    }

    /*
     * Only an interpolation can open a branch with whitespace (`~' + .e'`); at
     * the branch boundary it is canonicalized away (ledger O8(b)).
     */
    return out.trimStart();
  }));
}

/** Synchronous-only selector consumers (mixin-key indexing and nested-mode
 * header probes) retain their existing contract. Public emitted selectors use
 * the MaybePromise path above. */
function resolveSelectorBranchSync(c: SelectorBranch, frame: Frame | null, e: Lane): string {
  const value = mapMaybe(resolveSelectorBranch(c, frame, e), oneText);
  if (isThenable(value)) {
    void observed(value);
    throw ERR.asyncInSyncPosition({
      node: c,
      ...callSiteLocation(c, e.s),
      meta: { where: 'mixin-index selector name (an interpolated selector used as a mixin key)' }
    });
  }
  return value;
}

/** [nesting] The `&` SUBJECT-slot substitution over MULTIPLE parents: the parent
 *  list wraps once in `:is(a, b, …)`; a single parent substitutes bare. Only a bare
 *  LEADING `&` (the compound's subject) uses this — a name-merged `&` distributes. */
function ampSub(parents: string[]): string {
  return parents.length === 1 ? parents[0]! : `:is(${parents.join(', ')})`;
}

/* [nesting] A composed branch's flag in {@link EvalSession.pseudoElementLists}. */
const PSEUDO_NONE = 0;

/* Its last compound ends with a pseudo-element. */
const PSEUDO_LAST = 1;

/*
 * It is a parent's unit ({@link parentUnits}) whose pseudo-element carries what
 * followed the `&` (`.a::before` under `&:hover`): a rule of its own
 * ({@link SplitBlock}).
 */
const PSEUDO_SUFFIXED = 2;

/*
 * Its last compound is an interpolation Jess does not read as a selector, escaped
 * text or a value (`@{s}` with `@s: ~".a .b"`), which prints as written (owner
 * 2026-10-09: "everywhere that is text should print AS WRITTEN"). It may hold
 * anything, a pseudo-element included, so it counts as {@link PSEUDO_LAST} does,
 * but a `&` takes it as written ({@link placeParent}).
 */
const PSEUDO_TEXT = 3;

/* The flags of a {@link SplitBlock} an extend left with no branch of its own. */
const NO_SPLIT = new Uint8Array(0);

/**
 * [nesting] The units a bare `&` that keeps a pseudo-element last
 * ({@link keepsPseudoElementLast}) substitutes over `parents`: a parent ending
 * with a pseudo-element (`flags`, {@link EvalSession.pseudoElementLists}) is a unit
 * of its own, since `:is()` cannot hold one and `:is(.a::before, .b)` would drop
 * it, and the rest share one `:is()`, at the place of the first of them:
 * `.a::before, .b, .c { &:hover {} }` → `.a::before:hover, :is(.b, .c):hover`, each
 * unit that carries `:hover` then a rule of its own ({@link SplitBlock}).
 * Owner 2026-10-06: an output transformation never makes output more invalid or
 * match fewer elements. Every other `&` keeps the whole list in one `:is()`,
 * which forgives a pseudo-element branch where the plain branch (`.a::before
 * .e`) would be invalid and drop every branch of its list.
 */
function parentUnits(parents: readonly string[], flags: Uint8Array): string[] {
  const units: string[] = [];
  let rest: string[] | null = null;
  let restAt = 0;
  for (let i = 0; i < parents.length; i++) {
    if (flags[i] !== PSEUDO_NONE) {
      units.push(parents[i]!);
    } else if (rest === null) {
      rest = [parents[i]!];
      restAt = units.push('') - 1;
    } else {
      rest.push(parents[i]!);
    }
  }
  if (rest !== null) {
    units[restAt] = wrapIsList(rest);
  }
  return units;
}

/*
 * [nesting] How a `&` writes each parent ({@link parentKind}), bits of
 * {@link resolveSelectorBranchAmp}'s `kinds`.
 */

/* One compound, or text, written as it is (`.x&` under `.a` → `.x.a`). */
const PARENT_AS_WRITTEN = 0;

/*
 * Its last compound opens with a type or universal selector, the only simple that may
 * lead a compound (Selectors 4 §3.1): glued after another simple a one-compound parent
 * is one unit, `:is(li)`, since `.x` then `li` would be the class `.xli`.
 */
const PARENT_ELEMENT = 1;

/* Several compounds: one unit, `:is(.a .b)`, since `.c .a .b` is not `.c :is(.a .b)`. */
const PARENT_SEVERAL = 2;

/*
 * Its last compound ends with a pseudo-element, which `:is()` cannot hold and which no
 * simple but a user-action pseudo-class may follow (Selectors 4 §3.6.3): glued simples
 * join that compound before it (`.a .b.x::before`), and a unit keeps it outside
 * (`:is(.a .b)::before`).
 */
const PARENT_PSEUDO = 4;

/**
 * [nesting] The {@link PARENT_AS_WRITTEN} bits of `parent`, whose
 * {@link EvalSession.pseudoElementLists} flag is `flag`.
 */
function parentKind(parent: string, flag: number): number {
  if (flag === PSEUDO_TEXT) {
    return PARENT_AS_WRITTEN;
  }
  const at = lastCompoundStart(parent);
  const kind = (at > 0 ? PARENT_SEVERAL : 0) | (leadsWithElement(parent, at) ? PARENT_ELEMENT : 0);
  return kind === 0 && flag === PSEUDO_NONE ? kind : kind | (flag === PSEUDO_NONE ? 0 : PARENT_PSEUDO);
}

/**
 * [nesting] Where the pseudo-element of the last compound of `text` (from `at`) begins,
 * `text.length` for none: a `::` name, or a legacy one-colon pseudo-element
 * ({@link isPseudoElementName}).
 *
 * ponytail: reads a composed parent's text, as {@link lastCompoundStart} does.
 */
function pseudoElementStart(text: string, at: number): number {
  let depth = 0;
  let quote = 0;
  for (let i = at; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x5C /* \ */) {
      i++;
    } else if (quote !== 0) {
      if (c === quote) {
        quote = 0;
      }
    } else if (c === 0x22 /* " */ || c === 0x27 /* ' */) {
      quote = c;
    } else if (c === 0x28 /* ( */ || c === 0x5B /* [ */) {
      depth++;
    } else if (c === 0x29 /* ) */ || c === 0x5D /* ] */) {
      depth--;
    } else if (depth === 0 && c === 0x3A /* : */) {
      let end = i + 1;
      while (end < text.length && (text.charCodeAt(end) === 0x3A || isNameCode(text.charCodeAt(end)))) {
        end++;
      }
      if (isPseudoElementName(text.slice(i, end))) {
        return i;
      }
      i = end - 1;
    }
  }
  return text.length;
}

/**
 * [nesting] `parent` as one unit, `:is(parent)`, `text` being what the `&` was written
 * in (`&`, or `&-x`, which continues the parent's name); a pseudo-element the parent
 * ends with ({@link PARENT_PSEUDO}) stays outside, where `:is()` cannot hold it.
 */
function parentUnit(parent: string, written: string, kind: number): string {
  const pe = (kind & PARENT_PSEUDO) === 0 ? written.length : pseudoElementStart(parent, lastCompoundStart(parent));
  return ':is(' + written.slice(0, pe) + ')' + written.slice(pe);
}

/** [nesting] One `&`-bearing token resolved against `parents`, position-aware.
 *  A list-accepting pseudo (`:is`/`:where`/`:not`/`:has`/`:matches`) whose args
 *  reference `&` recurses so the `&` becomes the BARE parent list inside the pseudo
 *  (`:not(&)` over `.a, .b` → `:not(.a, .b)`, not the De-Morgan-wrong
 *  `:not(.a), :not(.b)`). A bare LEADING `&` (the first of `tokens` with no name
 *  glued after it, the compound SUBJECT — `&`, `&.mod`, `& + &`) wraps in
 *  `:is(parents)`, which keeps the subject even for a complex parent
 *  (`:is(.foo .bar).mod` ≡ `.foo .bar.mod`). Every OTHER `&` — a fused append
 *  (`&__el`) or a `&` glued after another simple (`.qux&`) — DISTRIBUTES per parent. Where `kinds` is given ({@link PARENT_AS_WRITTEN}), a parent this
 *  `&` cannot take as written is one unit, `:is(parent)`: this `&` is not the one that
 *  places it ({@link placeParent}). Returns one variant per distribution — the
 *  branch-multiplying case. */
function resolveTokenAmp(
  tokens: readonly SimpleToken[],
  at: number,
  parents: string[],
  subs: readonly string[],
  kinds: Uint8Array | null,
  frame: Frame | null,
  e: Lane
): MaybePromise<readonly string[]> {
  const sim = tokens[at]!;
  if (sim.type === 'PseudoSelector' && sim.args !== null && selectorListHasAmpersand(sim.args)) {
    return mapMaybe(
      resolveSelectorListAmp(sim.args, parents, frame, e),
      branches => [pseudoJoin(sim, branches)]
    );
  }
  return mapMaybe(resolveSimpleTexts(sim, frame, e, tokens[at - 1], tokens[at + 1]), texts => textBranches(texts).flatMap((text) => {
    if (!textHoldsParentRef(text)) {
      return [text];
    }
    if (at === 0 && !continuesName(tokens[1]) && text === '&') {
      return kinds !== null && parents.length === 1 && (kinds[0]! & PARENT_SEVERAL) !== 0 ? [parentUnit(subs[0]!, subs[0]!, kinds[0]!)] : subs;
    }
    return parents.map((p, i) => {
      const kind = kinds === null ? PARENT_AS_WRITTEN : kinds[i]!;
      const written = p + text.slice(1);
      return (kind & PARENT_SEVERAL) !== 0 || ((kind & PARENT_ELEMENT) !== 0 && at > 0) ? parentUnit(p, written, kind) : written;
    });
  }));
}

/** [nesting] One compound resolved against `parents`, its tokens concatenated;
 *  a distributing `&` (append/merge) multiplies its variants (cartesian). Where a
 *  parent cannot be taken as written (`kinds`), the compound's first `&` places it
 *  ({@link placeParent}); the user-action pseudo-classes that end the compound
 *  (`trailing`) stay after a pseudo-element the parent ends with. */
function resolveCompoundAmp(
  cmp: CompoundSelector,
  parents: string[],
  subs: readonly string[],
  head: boolean,
  kinds: Uint8Array | null,
  frame: Frame | null,
  e: Lane
): MaybePromise<string[]> {
  let ref = -1;
  for (let i = 0; kinds !== null && ref === -1 && i < cmp.value.length; i++) {
    const sim = cmp.value[i]!;
    if (!(sim.type === 'PseudoSelector' && sim.args !== null) && selectorTermHasAmpersand(sim)) {
      ref = i;
    }
  }
  let trailing = cmp.value.length;
  while (ref !== -1 && trailing - 1 > ref && isUserActionToken(cmp.value[trailing - 1]!)) {
    trailing--;
  }
  const tokens = cmp.value.map((_, i) => resolveTokenAmp(cmp.value, i, parents, subs, i === ref ? null : kinds, frame, e));
  return combineAll(tokens, (lists) => {
    /* The simples before the first `&` hold none; a selector list continuing a name multiplies them: `before`. */
    let before = [''];
    let acc = [''];
    let tail = [''];
    for (let i = 0; i < lists.length; i++) {
      if (i === ref) {
        before = acc;
        acc = [''];
        continue;
      }
      const next: string[] = [];
      for (const head of i < trailing ? acc : tail) {
        for (const v of lists[i]!) {
          next.push(head + v);
        }
      }
      if (i < trailing) {
        acc = next;
      } else {
        tail = next;
      }
    }
    if (ref === -1) {
      return acc;
    }

    /* The first simple of a `before`, where it is an element; the leftmost is the most significant. */
    const lead = (first: string): string => ref > 0 && leadsWithElement(first, 0) ? first : '';

    /* One variant per parent where the `&` distributes; else one unit of them all, written as it is. */
    const placed = lists[ref]!;
    const aligned = kinds !== null && placed.length === parents.length;
    const out: string[] = [];
    for (let k = 0; k < before.length; k++) {
      for (let j = 0; j < placed.length; j++) {
        for (const after of acc) {
          for (const end of tail) {
            out.push(placeParent(placed[j]!, before[k]!, lead(lists[0]![Math.floor(k * lists[0]!.length / before.length)]!), after, end, head, aligned ? kinds[j]! : PARENT_AS_WRITTEN));
          }
        }
      }
    }
    return out;
  });
}

/**
 * Whether `sim`, glued after a `&`, continues a name the `&` builds: a plain token that
 * opens with an identifier code point (`.css` `&__el`, `&-m`, which its grammar reads
 * as `&` then `__el`). Such a `&` is a name concatenation, so it distributes over a
 * parent list (`.a, .b { &__el {} }` → `.a__el, .b__el`), never `:is(.a, .b)__el`,
 * which is no selector.
 */
function continuesName(sim: SimpleToken | undefined): boolean {
  return sim?.type === 'SimpleSelector' && sim.text !== null && sim.text.length > 0 && isNameCode(sim.text.charCodeAt(0));
}

/** Whether a name is glued after an interpolation: the part of its token that follows it, else the token after it ({@link continuesName}). */
const continuesAfter = (following: InterpPart | undefined, next: SimpleToken | undefined): boolean =>
  following === undefined ? continuesName(next) : 'lit' in following && isNameCode(following.lit.charCodeAt(0));

/**
 * [nesting] A `&` that is a plain reference to its parent follows CSS nesting
 * (owner 2026-10-09: `.active&` "doesn't form a new name, so it's a plain reference
 * to the parent, which follows CSS nesting"): it stands for `:is(parent)`, and
 * a selector glued before it is never a name prefix (owner 2026-10-09, of
 * `.fruit-cap-&`: "how do you know it's a prefix? that's why we can't do that").
 * The compound's other simples (`before` and `after` the `&`) describe the parent's
 * element, so they join the parent's LAST compound: `.active&` under `.a .b` is
 * `.a .b.active`, `&.x` is `.a .b.x`, under `li` `.active&` is `li.active` — the
 * meaning and specificity of `.active:is(parent)`. A type or universal selector
 * leads that compound, as only it may (Selectors 4 §3.1): from the parent (`li`),
 * or from `before` (`lead`, `div&` under `.a .b` is `.a div.b`); where both name an
 * element the parent stays one unit (`div:is(li)`). A parent of several compounds is
 * written in place only in the compound that opens the selector (`head`); anywhere
 * else it is one unit (`.c .x&` → `.c .x:is(.a .b)`), since `.c .a .b.x` would move
 * `.c` above `.a`. A one-compound parent that does not open with an element is
 * written as it was (`.x&` under `.a` → `.x.a`). A pseudo-element the parent ends
 * with stays last, the compound's other simples joining it before it (`.x&` under
 * `.a .b::before` → `.a .b.x::before`, never `.x` on `.a`), but for the user-action
 * pseudo-classes that end the compound (`end`), which may follow it. A name built
 * on the parent (`&-x`, `parent` is then `.a .b-x`) is placed the same way; escaped
 * text is written as it is ({@link PSEUDO_TEXT}).
 */
function placeParent(parent: string, before: string, lead: string, after: string, end: string, head: boolean, kind: number): string {
  if (kind === PARENT_AS_WRITTEN) {
    return before + parent + after + end;
  }
  const at = lastCompoundStart(parent);
  const pe = (kind & PARENT_PSEUDO) === 0 ? parent.length : pseudoElementStart(parent, at);
  const named = (kind & PARENT_ELEMENT) !== 0;
  if (((kind & PARENT_SEVERAL) !== 0 && !head) || (lead.length > 0 && named)) {
    return before + ':is(' + parent.slice(0, pe) + ')' + after + parent.slice(pe) + end;
  }
  if (at === 0 && !named) {
    return before + parent.slice(0, pe) + after + parent.slice(pe) + end;
  }
  return parent.slice(0, at) + lead + parent.slice(at, pe) + before.slice(lead.length) + after + parent.slice(pe) + end;
}

/**
 * [nesting] Where the last compound of a composed selector begins: past its last
 * top-level combinator, `0` for a single compound.
 *
 * ponytail: reads a composed parent's text, since parents reach their children as
 * text (SEMANTIC-INVARIANTS 6); carrying each composed branch's compound boundaries
 * is the upgrade. Only a `&` that does not open its selector ({@link ampNeedsPlacement})
 * pays for it.
 */
function lastCompoundStart(text: string): number {
  let depth = 0;
  let quote = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x5C /* \ */) {
      i++;
    } else if (quote !== 0) {
      if (c === quote) {
        quote = 0;
      }
    } else if (c === 0x22 /* " */ || c === 0x27 /* ' */) {
      quote = c;
    } else if (c === 0x28 /* ( */ || c === 0x5B /* [ */) {
      depth++;
    } else if (c === 0x29 /* ) */ || c === 0x5D /* ] */) {
      depth--;
    } else if (depth === 0 && (c === 0x20 || c === 0x3E /* > */ || c === 0x2B /* + */ || c === 0x7E /* ~ */ || c === 0x0A || c === 0x09)) {
      start = i + 1;
    }
  }
  return start;
}

/**
 * [nesting] Whether a `&` of `c` sits where a parent of several compounds cannot be
 * written as it is: in a compound after the first or after a leading combinator
 * (`.c &`, `> &`), after another simple of the first compound (`.x&`), or as a second
 * `&` in it (`&&`) — inside a pseudo's argument too (`:not(.c &)`). A `&` that opens
 * its selector (`&`, `&.x`, `& + .y`, `&-el`) takes the parent as written. Allocates
 * nothing.
 */
function ampNeedsPlacement(c: SelectorBranch): boolean {
  if (c.type !== 'ComplexSelector' && c.type !== 'RelativeSelector') {
    return termNeedsPlacement(c, true);
  }
  let head = c.type === 'ComplexSelector';
  for (const part of c.value) {
    if (typeof part === 'string') {
      continue;
    }
    if (termNeedsPlacement(part, head)) {
      return true;
    }
    head = false;
  }
  return false;
}

/**
 * [nesting] Whether a simple other than a user-action pseudo-class follows a `&` of `c`
 * in its compound (`&.k`): under a parent that ends with a pseudo-element it would
 * follow the pseudo-element, which no such simple may (Selectors 4 §3.6.3), so it is
 * placed before it ({@link placeParent}).
 */
function endsAfterPseudoElement(c: SelectorBranch): boolean {
  const parts = c.type === 'ComplexSelector' || c.type === 'RelativeSelector' ? c.value : [c];
  for (const part of parts) {
    if (typeof part === 'string' || part.type !== 'CompoundSelector') {
      continue;
    }
    let amp = false;
    for (const sim of part.value) {
      if (amp && !isUserActionToken(sim)) {
        return true;
      }
      amp ||= sim.type === 'SimpleSelector' && selectorTermHasAmpersand(sim);
    }
  }
  return false;
}

/** {@link ampNeedsPlacement} for one compound; `head` when it opens the selector. */
function termNeedsPlacement(term: SelectorTerm, head: boolean): boolean {
  const n = term.type === 'CompoundSelector' ? term.value.length : 1;
  let refs = 0;
  for (let i = 0; i < n; i++) {
    const sim = term.type === 'CompoundSelector' ? term.value[i]! : term;
    if (sim.type === 'PseudoSelector' && sim.args !== null) {
      if (pseudoHasAmpersand(sim) && sim.args.selectors.some(ampNeedsPlacement)) {
        return true;
      }
    } else if (selectorTermHasAmpersand(sim)) {
      if (!head || i > 0 || refs > 0) {
        return true;
      }
      refs++;
    }
  }
  return false;
}

function resolveTermAmp(
  term: SelectorTerm,
  parents: string[],
  subs: readonly string[],
  head: boolean,
  kinds: Uint8Array | null,
  frame: Frame | null,
  e: Lane
): MaybePromise<readonly string[]> {
  return term.type === 'CompoundSelector'
    ? resolveCompoundAmp(term, parents, subs, head, kinds, frame, e)
    : resolveTokenAmp([term], 0, parents, subs, head ? null : kinds, frame, e);
}

/** [nesting] Resolve one `&`-bearing complex against MULTIPLE `parents` with
 *  position-aware substitution — the spec-faithful CSS-Nesting parent resolution
 *  that replaces the old context-blind cartesian odometer. A whole selector branch
 *  that is a bare `&` expands to the parent list itself (branch-multiplying); every
 *  interior `&` resolves by role in `resolveCompoundAmp`. A parent a `&` cannot take
 *  as written (`kinds`, {@link PARENT_AS_WRITTEN}) is placed by the first `&` of its compound
 *  ({@link placeParent}), a pseudo-element it ends with (`flags`) kept last. */
function resolveSelectorBranchAmp(
  c: SelectorBranch,
  parents: string[],
  frame: Frame | null,
  e: Lane,
  flags = e.s.pseudoElementLists.size === 0 ? undefined : e.s.pseudoElementLists.get(parents)
): MaybePromise<string[]> {
  const terms = selectorBranchTerms(c);
  const combinators = selectorBranchCombinators(c);
  if (c.type !== 'RelativeSelector' && terms.length === 1 && combinators.length === 0) {
    if (termIsBareAmp(terms[0]!)) {
      return parents.slice();
    }
  }
  const subs = [ampSub(parents)];
  const last = terms.length - 1;
  const lastSubs = flags !== undefined && keepsPseudoElementLast(terms[last]!) ? parentUnits(parents, flags) : subs;
  let kinds: Uint8Array | null = null;
  if (ampNeedsPlacement(c) || (flags !== undefined && endsAfterPseudoElement(c))) {
    for (let i = 0; i < parents.length; i++) {
      const kind = parentKind(parents[i]!, flags === undefined ? PSEUDO_NONE : flags[i]!);
      if (kind !== PARENT_AS_WRITTEN) {
        (kinds ??= new Uint8Array(parents.length))[i] = kind;
      }
    }
  }
  const relative = c.type === 'RelativeSelector';
  return combineAll(terms.map((term, i) => resolveTermAmp(term, parents, i === last ? lastSubs : subs, i === 0 && !relative, kinds, frame, e)), (variants) => {
    const start = c.type === 'RelativeSelector' ? 1 : 0;
    const lead = c.type === 'RelativeSelector'
      ? renderCombinator(combinators[0]!).trimStart()
      : '';
    let acc = variants[0]!.map(v => lead + v);
    for (let i = start; i < combinators.length; i++) {
      const comb = renderCombinator(combinators[i]!);
      const valueIndex = c.type === 'RelativeSelector' ? i : i + 1;
      const next: string[] = [];
      for (const head of acc) {
        for (const t of variants[valueIndex]!) {
          next.push(head + comb + t);
        }
      }
      acc = next;
    }
    return acc;
  });
}

/** [nesting] Resolve a list-accepting pseudo's argument against `parents`, flattening
 *  each complex's branch variants.
 *
 *  ponytail: a plain list standing alone in a compound of this argument multiplies
 *  that branch into more items of the list (`:not(& b, & i)`), not one `:is()` item as
 *  an argument without `&` keeps it ({@link resolveSelectorBranch} `within`); in a
 *  list-accepting pseudo both match the same elements at the same specificity. Carry
 *  `within` through the `&` resolvers if the byte form must agree. */
function resolveSelectorListAmp(list: SelectorList, parents: string[], frame: Frame | null, e: Lane): MaybePromise<string[]> {
  return combineAll(list.selectors.map(c => resolveSelectorBranchAmp(c, parents, frame, e)), values => values.flat());
}

/**
 * Whether a token of `c` holds a `&` that is a character of it, not a parent reference
 * ({@link textHoldsParentRef}): attribute text (`[title="&"]`) or an escaped `\&`
 * (`.a\&b`). The one-parent text splice would replace it, so such a branch takes the
 * token-by-token walk. Allocates nothing.
 */
function branchHasTextAmp(c: SelectorBranch): boolean {
  if (c.type === 'ComplexSelector' || c.type === 'RelativeSelector' || c.type === 'CompoundSelector') {
    for (const part of c.value) {
      if (typeof part !== 'string' && branchHasTextAmp(part)) {
        return true;
      }
    }
    return false;
  }
  if (c.type === 'PseudoSelector' && c.args !== null) {
    return c.args.selectors.some(branchHasTextAmp);
  }
  return c.type === 'SimpleSelector' && c.text !== null && c.text.indexOf('&', 1) !== -1;
}

/** Compose ONE child complex over ALL `parents`. A MULTI-parent `&`-bearing child
 * resolves each `&` by structural position (`resolveComplexAmp`); `&`-less children
 * take an implicit descendant prefix, one branch per parent. A SINGLE parent — the
 * common BEM/`&:hover` nesting — keeps the fast `joinAmpersand` string splice (byte-
 * identical to the structural walk for one parent), which also carries the legacy
 * quoted-comma-parent path, except where a `&` that does not open the selector
 * ({@link ampNeedsPlacement}) references a parent it cannot take as written
 * ({@link PARENT_AS_WRITTEN}): that takes the structural walk too. */
function composeOne(parents: string[], child: SelectorBranch, frame: Frame | null, e: Lane, flags: Uint8Array | undefined): MaybePromise<string[]> {
  if (!selectorBranchHasAmpersand(child)) {
    /*
     * Nothing may follow a pseudo-element, so a parent ending with one (`flags`,
     * {@link EvalSession.pseudoElementLists}) is held in `:is()`: the branch matches
     * nothing either way, but written bare (`.a::before .c`) it is invalid and
     * would drop the whole list a bubbled at-rule writes per parent.
     */
    return mapMaybe(resolveSelectorBranch(child, frame, e), texts => textBranches(texts).flatMap(text =>
      parents.map((p, i) => (flags !== undefined && flags[i] !== PSEUDO_NONE ? isUnit(p) + ' ' : p + ' ') + text)));
  }
  if ((parents.length >= 2 || branchHasTextAmp(child) || ((ampNeedsPlacement(child) || (flags !== undefined && endsAfterPseudoElement(child))) && parentKind(parents[0]!, flags === undefined ? PSEUDO_NONE : flags[0]!) !== PARENT_AS_WRITTEN))
    && !parents.some(hasTopLevelComma)) {
    return resolveSelectorBranchAmp(child, parents, frame, e, flags);
  }
  return mapMaybe(resolveSelectorBranch(child, frame, e), texts => textBranches(texts).flatMap(text => joinAmpersand(text, parents)));
}

function compose(parents: string[], child: SelectorList, frame: Frame | null, e: Lane): MaybePromise<string[]> {
  const flags = e.s.pseudoElementLists.size === 0 ? undefined : e.s.pseudoElementLists.get(parents);
  const parts = child.selectors.map(c => composeOne(parents, c, frame, e, flags));
  return combineAll(parts, values => recordPseudoElementBranches(values, child.selectors, parents, flags, frame, e));
}

/**
 * [nesting] `values` (the branches each of `branches` composed over `parents`, or
 * over nothing at the root) as one list, recorded in
 * {@link EvalSession.pseudoElementLists} when one of them ends with a pseudo-element:
 * one whose own last compound has one ({@link pseudoElementFlag}), or one a
 * bare `&` keeping a parent's pseudo-element last stands for — the parent itself
 * (`&`, `.x &`), or its unit ({@link parentUnits}) with what follows the `&`
 * (`&:hover`), {@link PSEUDO_SUFFIXED}. Any other `&` form under a parent that ends
 * with one is counted as ending with one too.
 */
function recordPseudoElementBranches(
  values: readonly (readonly string[])[],
  branches: readonly SelectorBranch[],
  parents: readonly string[] | null,
  parentFlags: Uint8Array | undefined,
  frame: Frame | null,
  e: Lane
): string[] {
  const out = values.flat();
  const parentEnds = parentFlags !== undefined && (parentFlags.includes(PSEUDO_LAST) || parentFlags.includes(PSEUDO_SUFFIXED) || parentFlags.includes(PSEUDO_TEXT));
  let flags: Uint8Array | undefined;
  let at = 0;
  for (let k = 0; k < branches.length; k++) {
    const c = branches[k]!;
    const n = values[k]!.length;
    const own = pseudoElementFlag(c, frame, e);
    if (own === PSEUDO_CAPTURE) {
      /* A capture's branches are selectors the parser read: each says for itself. */
      for (let j = at; j < at + n; j++) {
        if (pseudoElementStart(out[j]!, lastCompoundStart(out[j]!)) < out[j]!.length) {
          (flags ??= new Uint8Array(out.length))[j] = PSEUDO_LAST;
        }
      }
    } else if (own !== PSEUDO_NONE) {
      (flags ??= new Uint8Array(out.length)).fill(own, at, at + n);
    } else if (parentEnds && parentFlags !== undefined && selectorBranchHasAmpersand(c)) {
      const tail = c.type === 'ComplexSelector' || c.type === 'RelativeSelector' ? c.value[c.value.length - 1]! : c;
      if (typeof tail !== 'string' && keepsPseudoElementLast(tail)) {
        flags ??= new Uint8Array(out.length);
        if (tail === c && n === parents!.length && termIsBareAmp(c)) {
          flags.set(parentFlags, at);
        } else {
          /*
           * One variant per unit, in {@link parentUnits} order: each lone parent, then
           * the rest's `:is()`. A lone parent carries what follows its `&` (`&:hover`),
           * or stays as it was where nothing does (`.x &`).
           */
          const suffixed = !termIsBareAmp(tail);
          let unit = at;
          let rest = false;
          for (let i = 0; i < parentFlags.length && unit < at + n; i++) {
            if (parentFlags[i] !== PSEUDO_NONE) {
              flags[unit++] = suffixed ? PSEUDO_SUFFIXED : parentFlags[i]!;
            } else if (!rest) {
              rest = true;
              unit++;
            }
          }
        }
      }
    }
    at += n;
  }
  if (flags !== undefined) {
    e.s.pseudoElementLists.set(out, flags);
  }
  return out;
}

/* {@link pseudoElementFlag} of a lone `@{s}` that resolves to a `selector(…)` selector capture. */
const PSEUDO_CAPTURE = 4;

/**
 * [nesting] The {@link EvalSession.pseudoElementLists} flag of a parsed branch: whether
 * its last compound carries a pseudo-element ({@link tokenPseudoElement}), read from
 * the parser's tokens, and for a one-colon interpolated pseudo (`:@{pe}`) from the
 * name it resolves to, so `&:@{state}` with `@state: valid` does not count. A token
 * whose interpolation awaits a plugin counts. A token an interpolation opens is
 * {@link PSEUDO_TEXT}, but where each is one name (`@{e}` as `li`, {@link namesText}),
 * which is the selector it names, and a lone `@{s}` that resolves to a `selector(…)`
 * capture, whose branches are selectors ({@link PSEUDO_CAPTURE}).
 *
 * ponytail: a one-colon interpolation is read a second time here, since the
 * selector's own resolution does not report its tokens' kinds.
 */
function pseudoElementFlag(c: SelectorBranch, frame: Frame | null, e: Lane): number {
  const tail = c.type === 'ComplexSelector' || c.type === 'RelativeSelector' ? c.value[c.value.length - 1]! : c;
  if (typeof tail === 'string') {
    return PSEUDO_NONE;
  }
  if (tail.type !== 'CompoundSelector') {
    return tokenPseudoElementFlag(tail, frame, e);
  }
  for (const sim of tail.value) {
    const flag = tokenPseudoElementFlag(sim, frame, e);
    if (flag !== PSEUDO_NONE) {
      return flag;
    }
  }
  return PSEUDO_NONE;
}

function tokenPseudoElementFlag(sim: SimpleToken, frame: Frame | null, e: Lane): number {
  const known = tokenPseudoElement(sim);
  const parts = sim.interp?.parts;
  if (known === true && parts !== undefined && parts.length > 0 && 'ref' in parts[0]!) {
    return interpOpenedFlag(parts, frame, e);
  }
  if (known !== undefined) {
    return known ? PSEUDO_LAST : PSEUDO_NONE;
  }
  const text = mapMaybe(resolveSimpleTexts(sim, frame, e), oneText);
  if (isThenable(text)) {
    void observed(text);
    return PSEUDO_LAST;
  }
  return isPseudoElementName(text) ? PSEUDO_LAST : PSEUDO_NONE;
}

/**
 * [nesting] The {@link pseudoElementFlag} of a token an interpolation opens (`@{e}`, and
 * `@{e}.a`, which the parser keeps as one token at the head of a statement).
 *
 * ponytail: its values are read a second time here, since the selector's own resolution
 * does not report what each was (an async one counts as text); carry that from there if
 * this shows in a profile.
 */
function interpOpenedFlag(parts: readonly InterpPart[], frame: Frame | null, e: Lane): number {
  const text = namesText(parts, (ref: InterpRef) => interpRefValue(ref, frame, e, ARG_SELECTOR), (value, ref) => isThenable(value)
    ? (observed(value), null)
    : parts.length === 1 && (isSelectorListValue(value) || isSelectorItem(value)) ? undefined : interpRefBytes(value, ref.unquote));
  return text === undefined ? PSEUDO_CAPTURE : text === null ? PSEUDO_TEXT : pseudoElementStart(text, 0) < text.length ? PSEUDO_LAST : PSEUDO_NONE;
}

function composeSync(parents: string[], child: SelectorList, frame: Frame | null, e: Lane): string[] {
  const value = compose(parents, child, frame, e);
  if (isThenable(value)) {
    void observed(value);
    throw ERR.asyncInSyncPosition({
      node: child,
      ...callSiteLocation(child, e.s),
      meta: { where: 'nested selector composition' }
    });
  }
  return value;
}

/**
 * [nesting] The EMITTED-header branches for `child` under `parents`. An `&`-less
 * child under MULTIPLE parents compacts to a single `:is(p0, p1, …) child` prefix
 * (alpha v5 header form); an `&`-bearing child resolves each `&` by structural
 * position (`resolveComplexAmp`). Only called with `parents.length >= 2` (callers
 * use `compose` for the rest).
 */
function composeHeader(parents: string[], child: SelectorList, frame: Frame | null, e: Lane): MaybePromise<string[]> {
  const isPrefix = `:is(${parents.join(', ')}) `;
  const parts = child.selectors.map((c) => {
    if (!selectorBranchHasAmpersand(c)) {
      return mapMaybe(resolveSelectorBranch(c, frame, e), canons => textBranches(canons).map(canon => isPrefix + canon));
    }
    if (parents.some(hasTopLevelComma)) {
      return mapMaybe(resolveSelectorBranch(c, frame, e), canons => textBranches(canons).flatMap(canon => joinAmpersand(canon, parents)));
    }
    return resolveSelectorBranchAmp(c, parents, frame, e);
  });

  /* Only a parent's unit makes an emitted header's branch a rule of its own ({@link splitFlags}). */
  const flags = e.s.pseudoElementLists.size === 0 ? undefined : e.s.pseudoElementLists.get(parents);
  return combineAll(parts, values => flags === undefined
    ? values.flat()
    : recordPseudoElementBranches(values, child.selectors, parents, flags, frame, e));
}

/** True if ANY branch of the list references `&` (routes the rule to the cartesian
 * `&`-substitution header instead of the compact `&`-less join). */
function selectorListHasAmpersand(list: SelectorList): boolean {
  for (const c of list.selectors) {
    if (selectorBranchHasAmpersand(c)) {
      return true;
    }
  }
  return false;
}

/** [nesting] Compact a branch list into ONE opaque selector unit: a single branch
 * stays bare, a multi-branch comma list wraps in `:is(a, b, …)`. This is the
 * accumulated-ancestor form carried into deeper `&`-less nesting. */
function wrapIsList(branches: string[]): string {
  return branches.length === 1 ? branches[0]! : `:is(${branches.join(', ')})`;
}

/** [nesting] Join opaque ancestor `A` with an all-`&`-less child list, prefix
 * factored: `A` is emitted ONCE and each group of child branches folds into a
 * single `:is(...)` (never repeated inside the `:is()`). `#…#deux` +
 * `#fourth,#five,#six` → `#…#deux :is(#fourth, #five, #six)`; a single child
 * joins plainly (`A child`, honouring its leading combinator).
 *
 * The groups come from the shared `:is()` grouping ({@link nestingGroupKey},
 * {@link partitionGroups}), in order of first appearance:
 * - `'native'` (default) groups branches of equal specificity that may sit inside
 *   `:is()`, so a fold changes neither specificity, matching, nor
 *   invalid-selector behaviour: `.t` + `th, .x, td, thead th` →
 *   `.t :is(th, td), .t .x, .t thead th`.
 * - `'compact'` puts every descendant branch in one group (group-max
 *   specificity), except a branch carrying a pseudo-element, which `:is()`
 *   cannot hold (ledger O14).
 *
 * A branch that LEADS WITH A COMBINATOR is never grouped; it is emitted as its
 * own header branch with the combinator hoisted out — `.no-gutters` +
 * `> .col, > [class*="col-"]` becomes `.no-gutters > .col, .no-gutters >
 * [class*="col-"]`, the CSS-Nesting desugaring. */
function opaqueJoin(a: string, child: SelectorList, frame: Frame | null, e: Emit): MaybePromise<string[]> {
  const canons = child.selectors.map(c => resolveSelectorBranch(c, frame, e));
  return combineAll(canons, (texts) => {
    if (texts.length === 1 && typeof texts[0] === 'string') {
      return [a + ' ' + texts[0]];
    }

    /* A branch a list continuing a name multiplies ({@link SelectorText}) is one value per selector, in its branch's group. */
    const guarded = e.collapseMode !== 'compact';
    const values = texts.flatMap(textBranches);
    const groups = texts.flatMap((text, i) => textBranches(text).map(() => nestingGroupKey(child.selectors[i]!, guarded)));
    const oneGroup = groups.every(key => key >= 0 && key === groups[0]);
    if (oneGroup) {
      return [a + ' :is(' + values.join(', ') + ')'];
    }
    const sizes = partitionGroups(groups);
    const out: string[] = [];
    for (let i = 0; out.length < sizes.length; i++) {
      const group = groups[i]!;
      if (group !== out.length) {
        continue;
      }
      let left = sizes[group]! - 1;
      if (left === 0) {
        out.push(a + ' ' + values[i]!);
        continue;
      }
      let list = values[i]!;
      for (let j = i + 1; left > 0; j++) {
        if (groups[j] === group) {
          list += ', ' + values[j]!;
          left--;
        }
      }
      out.push(a + ' :is(' + list + ')');
    }
    return out;
  });
}

function ownStrings(list: SelectorList, frame: Frame | null, e: Lane): MaybePromise<string[]> {
  return combineAll(list.selectors.map(c => expandSelectorBranch(c, frame, e)), values => values.flat());
}

function ownStringsSync(list: SelectorList, frame: Frame | null, e: Lane): string[] {
  const value = ownStrings(list, frame, e);
  if (isThenable(value)) {
    void observed(value);
    throw ERR.asyncInSyncPosition({
      node: list,
      ...callSiteLocation(list, e.s),
      meta: { where: 'nested selector header' }
    });
  }
  return value;
}

/** [atrule-bubbling] Flat-mode own selectors at a ROOT context (no parent): like
 * `ownStrings`, but a `&` with no enclosing parent is dropped (Less drops a
 * parentless ampersand), so `.outOfMedia &` at the top of a bubbled at-rule
 * becomes `.outOfMedia`; a lone `&` stays `&` ({@link transparentRoot}).
 * Non-ampersand selectors keep the fast canonical path. */
function rootStrings(list: SelectorList, frame: Frame | null, e: Lane): MaybePromise<string[]> {
  const parts: Array<MaybePromise<string[]>> = [];
  for (const c of list.selectors) {
    const lone = loneInterpBranches(c, frame, e);
    if (lone !== null) {
      parts.push(lone);
      continue;
    }
    parts.push(mapMaybe(resolveSelectorBranch(selectorBranchHasAmpersand(c) ? parentlessBranch(c, e.s) : c, frame, e), values => [...textBranches(values)]));
  }

  /* A lone `@{s}` group may hold anything, so its branches count as ending with a pseudo-element ({@link tokenPseudoElement}). */
  return combineAll(parts, values => recordPseudoElementBranches(values, list.selectors, null, undefined, frame, e));
}

/** [nesting] Nested-mode own selectors at a ROOT context (no parent): a parentless
 * `&` FOLLOWED BY other compound/descendant content drops to that content
 * (`& .underParents` → `.underParents`, Less elides the parentless ampersand), but
 * a LONE `&` cannot become an empty selector, so it is preserved VERBATIM — the v5
 * transparent-group form a nested `& when (…) { … }` / `& { … }` keeps (see
 * `tests-config/namespacing/namespacing-7`). Non-ampersand selectors are canonical. */
const rootStringsNested = (list: SelectorList, frame: Frame | null, e: Lane): MaybePromise<string[]> =>
  combineAll(list.selectors.map(c =>

    /*
     * Reuse `ownStrings`' expansion so captures/interpolation branch identically;
     * only the parentless `&`s of an `&`-bearing branch are dropped first.
     */
    expandSelectorBranch(selectorBranchHasAmpersand(c) ? parentlessBranch(c, e.s) : c, frame, e)), values => values.flat());

/* ------------------------------------------------------------- emit engine */

interface Emit extends Lane {
  chunks: string[];

  /**
   * [compress] Set by each `;`-terminator emission to whether it belonged to a
   * CUSTOM-PROPERTY (`--*`) declaration. `emitBlockClose` reads it so the last-`;`
   * drop skips a custom property (whose value region — `: value;` — is emitted
   * verbatim, because trailing whitespace/`}` would otherwise be absorbed into the
   * opaque value). Optional: unset (falsy) is the regular-declaration path.
   */
  lastDeclCustom?: boolean;

  /*
   * Source-map positions. During the walk `start`/`end` are CHUNK indices: async
   * fills, null drops and late extend headers rewrite chunks after the walk, so
   * character offsets are resolved once, from the final chunks, in `finalize`.
   */
  positions: Position[] | null;

  /*
   * typed value evaluator + configured modes (from Lane: `ev`, `modes`).
   * async patches: a leaf whose value forced an async built-in reserves a
   * placeholder chunk index; the promise resolves the bytes after the sync walk.
   */
  pending: Array<{ i: number; p: Promise<string> }>;

  /*
   * [null] Declarations whose value deferred to an async slot AND may still turn
   * out to elide (§4.3). A sync elision rolls `chunks` straight back; an async one
   * cannot, because the chunk range is already fixed, so the range is recorded
   * here and blanked once every pending slot has settled.
   */
  drops: Array<{ from: number; to: number; sink: { elided: boolean } }>;

  /*
   * [atrule] current block-nesting depth (0 = top level). At-rule bodies raise it
   * so declarations/selectors inside a block indent one level deeper.
   */
  depth: number;

  /*
   * [nested/R0] false => preserve authored nesting (Less v5 default); true =>
   * flatten to composed selector strings (4.x / collapseNesting:true).
   */
  collapse: boolean;

  /* [nested] flatten STYLE (only meaningful when `collapse`): `'compact'` folds
   * every descendant child branch into one `:is(…)`; anything else — incl. unset
   * — is `'native'`, folding only equal-specificity branches (see `opaqueJoin`).
   * Read only via `!== 'compact'`, so unset == native. */
  collapseMode?: 'native' | 'compact';

  /*
   * [extend] per-rule extend overrides, or null when the document has no
   * `:extend()` (zero-cost gate: emit is byte-identical to the no-extend path).
   */
  extends: ExtendResults | null;

  /*
   * [extend/dynamic] Walk-time extend recording for DYNAMIC placements (`each`/`$for`
   * loop bodies and mixin-call bodies, main or imported), the deferred-rewrite path
   * that replaces the reverted cold re-evaluation (ledger X12 / EXTEND-SEMANTICS §1a).
   * Allocated only when the document actually has a dynamic extend surface; null (and
   * zero-cost) otherwise. Extender facts are recorded as the ONE render walk emits each
   * rule (its selector already composed); target headers are recorded as addressable
   * render-buffer slots; after the walk `foldDynamicExtends` folds the extenders into
   * the target slots. It never re-drives evaluation.
   */
  dynamicExtend: DynamicExtendState | null;

  /*
   * [extend/dynamic] Ruleset nodes already accounted for statically — the main
   * document's own subjects plus the pre-walk STATIC imported preflight's subjects.
   * A rule NOT in this set, when emitted, was reached through a dynamic expansion and
   * has its extend facts recorded at emit time instead. Populated only when
   * `dynamicExtend` is active.
   */
  importedStaticExtendRules: Set<Ruleset> | null;

  /*
   * [extend/dynamic] Set by the pre-walk static imported preflight (which runs only
   * when the graph has an extend) when an imported document has a placement it cannot
   * see — a `$for`/`each()`, mixin-definition or detached-ruleset body that places a
   * rule, or an `@import` inside a ruleset — so walk-time recording must run.
   */
  importedWalkPlacement: boolean;

  /*
   * [extend] The planner's placement for each `(reference)` or `(multiple)` import it
   * planned (see {@link ImportPlacements}), and the token of the import placement being
   * emitted (undefined in the static placement). Extend projections are looked up by
   * placement, so two copies of one canonical rule never share one (#359).
   */
  importPlacements: ImportPlacements | null;
  importPlacement: object | undefined;

  /*
   * [extend] set while emitting a hoisted (flattened) nested subtree via the flat
   * path, so headers use the compacted nested-hoist form. Never set in flat mode.
   */
  hoistMode: boolean;

  /*
   * [adjacent-merge] the most recently CLOSED rule block, or null. v5 merges
   * consecutive same-selector SIBLING rulesets nested under a common parent into
   * one block (e.g. `P { &-2 {a} &-2 {b} }` → `P-2 { a; b }`). The next block
   * merges into this one when ALL hold: (1) same `parentKey` — the identical parent-
   * expansion the two rulesets are children of (a fresh composed-selector array per
   * parent expansion; `null` for top-level source rules, which NEVER merge even when
   * adjacent+identical — cf. repeated top-level `.whitespace`); (2) byte-identical
   * `header` at the same `depth`; (3) nothing emitted since it closed (`endChunks`
   * still the chunk-stream tail — a strict-adjacency guard). On a match the prior
   * block's `}` is rewound and this body appended inside it (source order, no cross-
   * block dedup). ONE preallocated record, mutated per block flush (no per-block
   * allocation); its seed `parentKey: null` matches nothing (merge needs pk !== null).
   */
  lastBlock: { parentKey: object | null; header: string; depth: number; endChunks: number; droppedSemi: boolean; extent: BlockExtent | null };

  /**
   * Emit-once registry of loaded module identities, filled as each import or
   * compose renders: `null` for a module an `@import` folded in, the activation
   * frame for a shared `@compose`d module.
   */
  loadedImports: Map<string, Frame | null> | null;

  /** The sheets each output context's `@import`s placed ({@link importIsNoOp}, {@link importContextKey}). */
  importScopes: Map<object | string, Map<string, boolean>> | null;

  /** The sheets the `@import`s enclosing the walk's position are placing ({@link importIsNoOp}). */
  importsExpanding: Set<string> | null;

  /** The blocks to write once per rule of their own when the walk is done ({@link SplitBlock}). */
  splitBlocks: SplitBlock[] | null;

  /** [nesting] The rules whose static plan splits an exact extender off them, written once the walk is done ({@link restructureNestedSlots}); a document with placed extends keeps them in `dynamicExtend.slots`. */
  splitSlots: DynExtendSlot[] | null;

  /** The nested writer's open blocks, outermost first, `openCount` of them live ({@link OpenBlock}); null until one opens. */
  openBlocks: OpenBlock[] | null;
  openCount: number;

  /**
   * [extend] The header an extend wrote for a rule, keyed by the composed context its
   * body walks under: an at-rule bubbled out of the rule writes its declarations
   * under it ({@link emitBubbleBody}). Its branch flags, when a branch is a rule of
   * its own, are in `pseudoElementLists`. Null until a rule's header is extended.
   */
  extendedContexts: Map<readonly string[], string[]> | null;

  /**
   * [import:reference] The composed context of each hidden rule the walk writes, and the
   * `(reference)` depth it is written at ({@link writesOwn}). Null until one is written.
   */
  shownContexts: Map<readonly string[], number> | null;

  /** The one activation of each shared `@compose`d module identity ({@link activateComposeEdge}). */
  moduleActivations: Map<string, Frame> | null;

  /**
   * `@compose` edges the import planner activated ahead of output, each removed
   * when execution reaches it — so an entry is an edge not yet executed.
   */
  composeActivations: Map<StyleImport, ComposeActivation> | null;

  /**
   * `@import`s inside a planner-activated `@compose` module whose facts were
   * published into that activation ahead of output, per activation, so its
   * body does not publish them again.
   */
  prepublishedModuleImports: Map<Frame, Set<Statement>> | null;

  /** The frames that have the names of each sheet the walk imported ({@link holdsNames}). */
  sheetHolders: Map<string, Set<Frame>> | null;

  /**
   * [module config] Per module IDENTITY (`loaded.key`) `set` configuration, so a
   * later plain `@compose`/`@use` of the same module inherits it and a conflicting
   * reconfiguration can be rejected (spec R6 Part E §E.2/E-d).
   */
  moduleConfigs: Map<string, StyleImportConfig> | null;

  /** A `(multiple)` import makes its transitive imports multiple too. */
  multipleImportDepth: number;

  /** A `(reference)` import contributes facts but suppresses its direct output. */
  referenceImportDepth: number;

  /** [import:reference] Open nested rules the walk writes from a `(reference)` import as RESERVED blocks, whose declarations it writes. */
  reservedRules: number;

  /**
   * How many stay-open at-rule bodies (`@media`/`@supports`/…) enclose the
   * current cursor. A mixin-spliced bubbleable at-rule with no selector context
   * nests one level deeper WHEN it lands inside such a body — matching a
   * directly-authored nested at-rule — instead of projecting flush at the body's
   * own level (which would drop the wrapper's indent). Zero at the document root,
   * where a spliced at-rule stays flush-left.
   */
  atRuleBodyDepth: number;

  /** The render-owned Context import capability, retained for nested placement. */
  importDocument?: SerializeOptions['importDocument'];

  /** Canonical documents already loaded by the extend planner, consumed once by emission. */
  plannedImportDocuments: WeakMap<StyleImport, PlannedImportDocument> | null;

  /**
   * Render-local document-root import facts already published before output
   * evaluation. The first identity is stored directly; a strong Set appears
   * only at the second distinct identity and dies with this render.
   */
  prepublishedImportFacts: Set<Statement> | null;

  /*
   * Document-root CSS terminals hoisted into the output prelude, each with the
   * chunks reserved for it there; a duplicate reserves none. The render walk
   * writes each import into its chunk where it reaches it, so its condition
   * reads the variables declared before it.
   */
  hoistedCssImports: Map<CssImport, number[]> | null;

  /** Block-comment trivia runs already replayed during this render. */
  emittedBlockTrivia: EmittedTrivia;

  /** [charset] The output's one `@charset` ({@link hoistCharsets}); null where none is hoisted. */
  charset: HoistedCharset | null;

  /** Pending trivia owned by the currently active leaf buffer. */
  pendingLeafBlockComments: string[] | null;

  /** Identity of the leaf buffer that owns {@link pendingLeafBlockComments}. */
  pendingLeafBlockCommentOwner: Leaf[] | null;
}

/**
 * A throwaway {@link Emit} over a {@link Lane}, for a capture-only expansion (a
 * `@p: .mk-map()` binding read as an accessor base — {@link declMapFromMixinCall}).
 * Its chunk/patch state is discarded; it shares the eval seam (`ev`/`modes`),
 * the `excluded` cycle-guard set and the first read in progress
 * ({@link BindingOrderState.reading}) with the live context, and its session holds
 * the live session's sets and maps but no `context` and no document policy. */
function scratchEmit(e: Lane): Emit {
  return {
    s: {
      context: undefined,
      hiddenFrom: e.s.hiddenFrom, hiddenTo: e.s.hiddenTo, hiddenOuter: e.s.hiddenOuter,
      hiddenCell: null, reading: e.s.reading, readId: nextReadId(), importantMarks: 0,
      locating: e.s.locating,
      trivia: e.s.trivia,
      pseudoElementLists: e.s.pseudoElementLists,
      placeholderLists: e.s.placeholderLists,
      resolvedSelectors: e.s.resolvedSelectors,
      resolvedUnits: e.s.resolvedUnits,
      walkTargets: e.s.walkTargets,
      propNames: e.s.propNames,
      scopedFunctionNames: e.s.scopedFunctionNames, // [plugin/P1] preserve the registered-name gate
      lambdaFunctionNames: e.s.lambdaFunctionNames, // [lambda-fn] preserve the user-`@function` gate
      importsPlugin: e.s.importsPlugin,
      fnScopeVersion: e.s.fnScopeVersion,
      io: e.s.io, // [io] preserve the file-read capability
      moduleFns: e.s.moduleFns,
      moduleReferenceValues: e.s.moduleReferenceValues,
      namespaceImports: e.s.namespaceImports,
      missedStep: undefined,
      plannedModuleImports: e.s.plannedModuleImports,
      pendingPlannedModuleImports: undefined,
      preparedImportsOwnedByCaller: false,
      pluginRawBindings: e.s.pluginRawBindings,
      mixinUrlBindings: e.s.mixinUrlBindings,
      forwardedFrames: null,
      mixinValueBindings: e.s.mixinValueBindings,
      compressedBindings: e.s.compressedBindings,
      snapshotValues: e.s.snapshotValues,
      argumentSyntax: undefined,
      invalidArguments: e.s.invalidArguments,
      nestedPropertyOwners: e.s.nestedPropertyOwners,
      exports: e.s.exports
    },
    ev: e.ev,
    modes: e.modes,
    policy: undefined,
    allowCallerScope: e.allowCallerScope, // [R16] preserve the caller-read policy
    compress: e.compress,
    pluginHost: e.pluginHost, // [plugin/P2] preserve the injected plugin runtime
    writtenFrom: undefined,
    reached: e.reached,
    readAt: e.readAt,
    excluded: e.excluded,
    optional: e.optional,
    calcDepth: e.calcDepth,
    parenFrames: undefined,
    exprBoundary: false,
    keepsMath: e.keepsMath,
    tested: e.tested,
    channels: e.channels,
    importantSink: undefined,
    elideSink: undefined,
    mergeImportant: undefined,
    defaultFn: undefined,
    checks: undefined,
    checksFrame: null,
    chunks: [],
    positions: null,
    pending: [],
    drops: [],
    depth: 0,
    collapse: true,
    extends: null,
    dynamicExtend: null,
    importedStaticExtendRules: null,
    importedWalkPlacement: false,
    importPlacements: null,
    importPlacement: undefined,
    hoistMode: false,
    lastBlock: { parentKey: null, header: '', depth: -1, endChunks: -1, droppedSemi: false, extent: null }, // [adjacent-merge]
    loadedImports: null,
    importScopes: null,
    importsExpanding: null,
    splitBlocks: null,
    splitSlots: null,
    openBlocks: null,
    openCount: 0,
    extendedContexts: null,
    shownContexts: null,
    moduleActivations: null,
    composeActivations: null,
    prepublishedModuleImports: null,
    sheetHolders: null,
    moduleConfigs: null,
    multipleImportDepth: 0,
    referenceImportDepth: 0,
    reservedRules: 0,
    atRuleBodyDepth: 0,
    plannedImportDocuments: null,
    prepublishedImportFacts: null,
    hoistedCssImports: null,
    emittedBlockTrivia: new EmittedTrivia(),
    charset: null,
    pendingLeafBlockComments: null,
    pendingLeafBlockCommentOwner: null
  };
}

/**
 * [whitespace] Re-indent a multi-line value's continuation lines. A value whose
 * source spans several lines keeps its interior newlines, but Less never lets a
 * continuation line sit LEFT of the property's continuation column: each line
 * after the first whose leading whitespace is shallower than `contIndent` is
 * clamped up to it, while a deeper source indent is preserved verbatim. No-op
 * (single scan, no split) for the single-line values that dominate.
 */
function reindentContinuations(bytes: string, contIndent: string): string {
  if (bytes.indexOf('\n') === -1) {
    return bytes;
  }
  const lines = bytes.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!;
    let ws = 0;
    while (ws < line.length && (line[ws] === ' ' || line[ws] === '\t')) {
      ws++;
    }
    if (ws < contIndent.length) {
      lines[i] = contIndent + line.slice(ws);
    }
  }
  return lines.join('\n');
}

/** Normalize a declaration's `!important` on resolved value bytes: a trailing
 * `!important` (any case, `!` and `important` optionally spaced) is respaced to a
 * single leading space (`100%!important` → `100% !important`) and kept verbatim
 * (never doubled — `20px ! important` stays as-is); an absent one is appended.
 * Only applied when the declaration carries `!important`. */
function normalizeImportant(bytes: string, compress = false): string {
  // [compress] `!important` — no leading space, canonical spelling; valid and shorter.
  if (compress) {
    const m = /(\s*)(!\s*important)\s*$/iu.exec(bytes);
    return (m ? bytes.slice(0, m.index) : bytes) + '!important';
  }
  const m = /(\s*)(!\s*important)\s*$/iu.exec(bytes);
  return m ? bytes.slice(0, m.index) + ' ' + m[2] : bytes + ' !important';
}

/** Emit a value at a leaf/prelude site: sync `put`, or reserve an async slot.
 * `contIndent`, when given, re-indents multi-line value continuation lines.
 * `emitImportant` normalizes/appends the declaration's `!important` onto the
 * resolved bytes (see {@link normalizeImportant}). Returns the emitted sync bytes,
 * or `null` when the value deferred to an async slot. */
function putValue(e: Emit, node: ValueSlot, frame: Frame | null, positionNode?: Node, contIndent?: string, emitImportant?: boolean, firstOnNewLine?: boolean): string | null {
  /*
   * [important] Install a per-declaration importance sink (Less `importantScope`):
   * an `Important`-wrapped variable reference resolved while folding this value sets
   * `hit`, so the declaration hoists a single `!important` even without its own.
   */
  const sink = { hit: false };
  const prevSink = e.importantSink;
  e.importantSink = sink;

  /*
   * A declaration's value (`checks`) evaluates on a lane of its own: a
   * continuation after an await runs once this declaration has restored the
   * shared emit, and still answers for it.
   */
  const b = evalBytes(node, frame, e.checks === undefined ? e : Object.assign(deriveLane(e, 'elide', e.elideSink), { checksFrame: frame }));
  e.importantSink = prevSink;
  const finish = (s: string): string => {
    /*
     * [whitespace] `firstOnNewLine` folds the value's first line into a leading
     * (indented) continuation, so a value authored on its own line after `:`
     * re-emits with that layout (multi-line `grid-template-areas`).
     */
    const lead = firstOnNewLine && e.compress !== true ? `\n${s}` : s;
    const r = contIndent !== undefined && e.compress !== true ? reindentContinuations(lead, contIndent) : lead;
    return emitImportant || sink.hit ? normalizeImportant(r, e.compress === true) : r;
  };
  const valStart = e.chunks.length;
  let bytes: string | null = null;
  if (isThenable(b)) {
    putPending(e, mapMaybe(b, finish));
  } else {
    bytes = finish(b);
    put(e, bytes);
  }
  if (e.positions && positionNode) {
    e.positions.push({ node: positionNode, type: positionNode.type, start: valStart, end: e.chunks.length, source: srcFile(e) });
  }
  return bytes;
}

/* ------------------------------------------------------------- [extend] */

function put(e: Emit, s: string): void {
  e.chunks.push(s);
}

/**
 * [async] Reserve ONE chunk, in source order, for bytes that settle after the
 * walk; `finish` fills it before offsets are resolved. A position recorded over
 * the reserved chunk therefore maps the settled bytes like any written chunk.
 */
function putPending(e: Emit, bytes: MaybePromise<string>): void {
  e.pending.push({ i: e.chunks.length, p: observed(Promise.resolve(bytes)) });
  e.chunks.push('');
}

/** Turn the walk's chunk-index positions into character offsets of the final output. */
function resolvePositionOffsets(chunks: readonly string[], positions: Position[]): void {
  const offsets = new Array<number>(chunks.length + 1);
  let off = 0;
  for (let i = 0; i < chunks.length; i++) {
    offsets[i] = off;
    off += chunks[i]!.length;
  }
  offsets[chunks.length] = off;
  for (const position of positions) {
    position.start = offsets[Math.min(position.start, chunks.length)]!;
    position.end = offsets[Math.min(position.end, chunks.length)]!;
  }
}

/* ----------------------------------------------------------- [compress] layout
 * Structural whitespace/layout helpers. Each returns the EXACT pretty-print bytes
 * when compress is off, so uncompressed output stays byte-identical; under compress
 * indentation and newlines vanish. The value serializers stay pure — compress is a
 * flag on the context, never a global. */

/** Block header/close indentation for the current depth (empty under compress). */
function blockIndent(e: Emit): string {
  return e.compress === true || e.depth <= 0 ? '' : INDENT.repeat(e.depth);
}

/** Leaf/body indentation, one level in from the block (empty under compress). */
function bodyIndent(e: Emit): string {
  return e.compress === true ? '' : INDENT.repeat(e.depth + 1);
}

/** A record newline, or nothing under compress. */
function nl(e: Emit): string {
  return e.compress === true ? '' : '\n';
}

/** The block-open bytes: `{` under compress, ` {\n` pretty. */
function blockOpen(e: Emit): string {
  return e.compress === true ? '{' : ' {\n';
}

/** The declaration terminator: `;` under compress, `;\n` pretty. */
function declEnd(e: Emit): string {
  return e.compress === true ? ';' : ';\n';
}

/**
 * Emit a block-closing brace. Pretty: `idt` + `}\n`. Compress: DROP the trailing
 * `;` of the block's last declaration (blank its chunk in place — never splice, so
 * pending async chunk indices stay valid), then a bare `}`. Returns that chunk, for
 * what opens the block again to restore the separator, or -1.
 */
function emitBlockClose(e: Emit, idt: string): number {
  if (e.compress !== true) {
    if (idt) {
      put(e, idt);
    }
    put(e, '}\n');
    return -1;
  }
  const c = e.chunks;
  let k = c.length - 1;
  while (k >= 0 && c[k] === '') {
    k--;
  }

  /*
   * [compress] a custom property keeps its `;` — its value is an opaque token
   * stream and dropping the terminator lets it absorb trailing bytes.
   */
  if (c[k] === ';' && e.lastDeclCustom !== true) {
    c[k] = '';
  } else {
    k = -1;
  }
  put(e, '}');
  return k;
}

/**
 * [compress] Whether a comment survives compression. Pretty keeps every comment;
 * compress keeps only `/*! … *&#47;` bang comments (license headers), matching
 * Less 4.x / dart-sass / cssnano / lightningcss.
 */
function keepComment(e: Lane, text: string): boolean {
  return e.compress !== true || text.startsWith('/*!');
}

/** Emit one block comment on its own indented line (pretty), or bare with no
 * surrounding whitespace (compress) — and only when it survives {@link keepComment}. */
function putBlockComment(e: Emit, indent: string, text: string): void {
  if (!keepComment(e, text)) {
    return;
  }
  if (e.compress === true) {
    put(e, text);
    return;
  }
  put(e, indent);
  put(e, text);
  put(e, '\n');
}

/**
 * [compress] The composed selector header. Pretty keeps the authored-trivia form
 * (or the `,\n`+indent join). Compress joins branches with a bare `,` and collapses
 * combinator whitespace on the final string only (never on the branch strings used
 * for extend/adjacency matching upstream).
 */
function composeSelectorHeader(e: Emit, own: string[], idt: string, authoredHeader: string | null): string {
  if (e.compress === true) {
    return compressSelectorHeader(own.join(','));
  }
  return authoredHeader ?? (idt ? own.join(',\n' + idt) : own.join(',\n'));
}

/**
 * The source file active at this emit point. `context.sourceContext` follows the
 * `withSourceOwner`/`withDocument` scope stack, so during an imported document's
 * emission this returns the IMPORT's file (with its own `source` text and path).
 * Read only from position-push sites, i.e. only when `trackPositions` is on.
 */
function srcFile(e: Emit): SourceContext['file'] {
  return e.s.context?.sourceContext?.file;
}

/**
 * Columnar block-comment facts for ONE document's trivia map.
 *
 * `commentRuns()` hands back source-ordered runs, but every emit-time question
 * ("does this run carry a comment?", "what text?") used to be answered by
 * re-scanning the run's source bytes with `indexOf` and allocating a fresh
 * `string[]`. The scan result is a property of the document, not of the
 * statement being emitted, so it is computed ONCE here and addressed by index
 * afterwards: emptiness becomes an integer compare, and text becomes a single
 * `slice` taken at the moment of output.
 *
 * Comments are stored CSR-style — the comments of run `i` occupy
 * `[commentAt[i], commentAt[i + 1])` in `commentStart`/`commentEnd`.
 */
interface CommentTable {
  readonly runs: readonly Trivia[];
  readonly runStart: Int32Array;
  readonly runEnd: Int32Array;
  readonly commentAt: Int32Array;
  readonly commentStart: Int32Array;
  readonly commentEnd: Int32Array;

  /** Hoisted once; `undefined` only when the document has no comment runs. */
  readonly src: string | undefined;

  /**
   * Ownership slot for each position: the FIRST index holding that same run
   * object. `commentRuns()` may list one cached run object at several
   * positions (9 such repeats occur in `tests-unit/comments/comments.less`
   * alone), and the guard this replaces deduped on object identity. Keying
   * the emitted-bits by the canonical slot rather than the raw position is
   * what keeps identity semantics exact — indexing by position would let the
   * second occurrence re-emit a comment the first already owned.
   */
  readonly canonical: Int32Array;
}

const commentTables = new WeakMap<TriviaMap, CommentTable>();

function buildCommentTable(trivia: TriviaMap): CommentTable {
  const runs = trivia.commentRuns();
  const count = runs.length;
  const runStart = new Int32Array(count);
  const runEnd = new Int32Array(count);
  const commentAt = new Int32Array(count + 1);
  const canonical = new Int32Array(count);
  const firstIndex = new Map<Trivia, number>();
  const starts: number[] = [];
  const ends: number[] = [];

  for (let i = 0; i < count; i++) {
    const run = runs[i]!;
    runStart[i] = run.start;
    runEnd[i] = run.end;
    commentAt[i] = starts.length;

    const seen = firstIndex.get(run);
    if (seen === undefined) {
      firstIndex.set(run, i);
      canonical[i] = i;
    } else {
      canonical[i] = seen;
    }

    /*
     * The one and only byte scan. Parseman labels a run as comment-BEARING but
     * does not publish the bounds of each comment inside it, so those bounds
     * are recovered here — once per document, never once per statement.
     */
    const src = run.src;
    let pos = run.start;
    while (pos < run.end) {
      const open = src.indexOf('/*', pos);
      if (open < 0 || open >= run.end) {
        break;
      }
      const close = src.indexOf('*/', open + 2);
      if (close < 0 || close + 2 > run.end) {
        break;
      }
      starts.push(open);
      ends.push(close + 2);
      pos = close + 2;
    }
  }
  commentAt[count] = starts.length;

  return {
    runs,
    runStart,
    runEnd,
    commentAt,
    commentStart: new Int32Array(starts),
    commentEnd: new Int32Array(ends),
    canonical,
    src: runs[0]?.src
  };
}

function commentTableOf(trivia: TriviaMap): CommentTable {
  let table = commentTables.get(trivia);
  if (table === undefined) {
    table = buildCommentTable(trivia);
    commentTables.set(trivia, table);
  }
  return table;
}

/** True when run `i` carries at least one block comment — an integer compare. */
function runHasBlockComment(table: CommentTable, i: number): boolean {
  return table.commentAt[i]! < table.commentAt[i + 1]!;
}

/**
 * First run index whose `start` is >= `offset`, by binary search over the
 * source-ordered run bounds.
 *
 * A forward-only cursor is NOT sound here: emit revisits earlier source
 * offsets (mixin expansion replays a definition body, and deferred imports
 * emit out of source order), which was measured at 231 backward windows on
 * `benchmark.less` alone. The search is therefore the primary seek, and any
 * cursor may only ever be a hint that is validated against it.
 */
function firstRunAtOrAfter(table: CommentTable, offset: number): number {
  let low = 0;
  let high = table.runStart.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (table.runStart[middle]! < offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/**
 * Per-render ownership guard, replacing `Set<Trivia>` identity hashing with one
 * bit per run. Semantics are UNCHANGED: a bit is keyed by a run's index in its
 * own document table, which is exactly as discriminating as the run object it
 * replaces (runs are cached per source position, so identity and index agree).
 * Runs are NOT flattened to per-comment bits — overlapping runs exist (25 pairs
 * across the Less corpus), and the containment marking at
 * {@link declarationLeadingBlockCommentText} depends on whole-run ownership.
 */
class EmittedTrivia {
  private readonly bits = new Map<CommentTable, Uint8Array>();

  /** Read-only: never allocates. An absent bitset means nothing is owned yet.
   *  A HELD run counts as owned: no replay may write it. */
  hasIndex(table: CommentTable, i: number): boolean {
    if (i < 0) {
      return false;
    }
    const state = this.bits.get(table)?.[table.canonical[i]!];
    return state === OWNED_RUN || state === HELD_RUN;
  }

  /** Claim run `i`. A HELD run stays held: it is already closed to every replay. */
  addIndex(table: CommentTable, i: number): void {
    if (i < 0) {
      return;
    }
    const owned = this.bitsOf(table);
    const at = table.canonical[i]!;
    if (owned[at] !== HELD_RUN) {
      owned[at] = OWNED_RUN;
    }
  }

  /**
   * Whether a leaf being written may write run `i`, its own inline comment.
   * A free run is claimed. A HELD run sits inside a callable body, and a leaf
   * of that body is only ever written by an expansion of it — later than the
   * expansion's walk, so after the run was held again — so the leaf writes it
   * and leaves it held for the next expansion's leaf.
   */
  takeForLeaf(table: CommentTable, i: number): boolean {
    const owned = this.bitsOf(table);
    const at = table.canonical[i]!;
    if (owned[at] === OWNED_RUN) {
      return false;
    }
    if (owned[at] !== HELD_RUN) {
      owned[at] = OWNED_RUN;
    }
    return true;
  }

  /**
   * HOLD one run of a callable body — a mixin definition's or a detached
   * ruleset's — unless something already owns it. Its comments belong to the
   * body, not to the statement list the definition sits in, so every replay
   * skips a held run; only an expansion of the body writes it ({@link openCopy}).
   */
  holdIndex(table: CommentTable, i: number): void {
    const owned = this.bitsOf(table);
    const at = table.canonical[i]!;
    if (owned[at] === FREE_RUN || owned[at] === OPEN_RUN) {
      owned[at] = HELD_RUN;
    }
  }

  /**
   * Open ONE written copy of a body: every run from run `from` up to offset
   * `end` is freed for it, whatever owned it, and the runs that were owned or
   * held are returned for {@link closeCopy} (`undefined` when none was). Each
   * placement of a body — a rule at its place, a call, a ruleset argument, a
   * loop iteration — writes its own copy of the body's comments.
   */
  openCopy(table: CommentTable, from: number, end: number): SavedRuns | undefined {
    const owned = this.bits.get(table);
    if (owned === undefined) {
      return undefined;
    }
    let states: Uint8Array | undefined;
    for (let i = from; i < table.runs.length && table.runStart[i]! < end; i++) {
      const at = table.canonical[i]!;
      if (owned[at] !== FREE_RUN) {
        states ??= new Uint8Array(firstRunAtOrAfter(table, end) - from);
        states[i - from] = owned[at]!;
        owned[at] = OPEN_RUN;
      }
    }
    return states === undefined ? undefined : { from, states };
  }

  /**
   * Close the copy a replay opened ({@link openCopy}). A run that was held or
   * owned before gets that state back, so a definition stays held for its next
   * expansion. A run that was free keeps what the copy left: the comments it
   * wrote stay owned, so no later replay of the enclosing body writes them again.
   */
  closeCopy(replay: BodyTriviaReplay | undefined): void {
    const saved = replay?.saved;
    if (saved === undefined) {
      return;
    }
    const table = replay!.table;
    const owned = this.bitsOf(table);
    for (let k = 0; k < saved.states.length; k++) {
      if (saved.states[k] !== FREE_RUN) {
        owned[table.canonical[saved.from + k]!] = saved.states[k]!;
      }
    }
  }

  private bitsOf(table: CommentTable): Uint8Array {
    let owned = this.bits.get(table);
    if (owned === undefined) {
      owned = new Uint8Array(table.runs.length);
      this.bits.set(table, owned);
    }
    return owned;
  }
}

/** The run states one callable-body expansion saved ({@link EmittedTrivia.openCopy}). */
interface SavedRuns {
  readonly from: number;
  readonly states: Uint8Array;
}

/** {@link EmittedTrivia} run states. */
const FREE_RUN = 0;
const OWNED_RUN = 1;
const HELD_RUN = 2;

/** Freed for the copy that is open: a copy of the same body written inside it (a recursive call) gives it back. */
const OPEN_RUN = 3;

function inlineBlockCommentText(
  table: CommentTable,
  runIndex: number,
  trimLeadingWhitespace = false
): string {
  const source = table.src;
  if (source === undefined) {
    return '';
  }
  let out = '';
  let pos = table.runStart[runIndex]!;
  const firstComment = table.commentAt[runIndex]!;
  const commentEnd = table.commentAt[runIndex + 1]!;
  for (let comment = firstComment; comment < commentEnd; comment++) {
    const start = table.commentStart[comment]!;
    let textStart = start;
    while (textStart > pos) {
      const char = source.charCodeAt(textStart - 1);
      if (char !== 32 && char !== 9 && char !== 10 && char !== 13 && char !== 12) {
        break;
      }
      textStart--;
    }
    if (comment === firstComment && trimLeadingWhitespace) {
      textStart = start;
    }

    let textEnd = table.commentEnd[comment]!;
    const runEnd = table.runEnd[runIndex]!;
    while (textEnd < runEnd) {
      const char = source.charCodeAt(textEnd);
      if (char !== 32 && char !== 9 && char !== 10 && char !== 13 && char !== 12) {
        break;
      }
      textEnd++;
    }

    out += source.slice(textStart, textEnd);
    pos = textEnd;
  }
  return out;
}

/* Reads the inline span slots directly: these run per statement per render, so
 * they must not materialize an `{ start, end }` object to discard one half. */
function statementStartOf(node: Statement): number | undefined {
  if (node.type === 'VariableDeclaration') {
    return undefined;
  }

  /* A keyframe block spans the Ruleset but not its selector; read whichever is spanned. */
  const start = node.type === 'Ruleset' && sourceStartOf(node.selector) !== NO_SPAN
    ? sourceStartOf(node.selector)
    : sourceStartOf(node);
  return start === NO_SPAN ? undefined : start;
}

function statementEndOf(node: Statement): number | undefined {
  if (node.type === 'VariableDeclaration') {
    return undefined;
  }
  const end = sourceEndOf(node);
  if (node.type === 'Ruleset') {
    if (end !== NO_SPAN) {
      return end;
    }
    const bodyEnd = bodyEndOf(node);
    return bodyEnd === NO_SPAN ? undefined : bodyEnd + 1;
  }
  return end === NO_SPAN ? undefined : end;
}

interface ReplaySpan {
  readonly start: number;
  readonly end: number;
}

/** Whether `[start, end)` lies inside one of `spans` (source-ordered and disjoint): a binary search. */
function insideSpan(spans: readonly ReplaySpan[], start: number, end: number): boolean {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (spans[middle]!.start <= start) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low > 0 && end <= spans[low - 1]!.end;
}

function emitBlockCommentTriviaBetween(
  e: Emit,
  start: number | undefined,
  end: number | undefined,
  indent: string,
  excludedSpans: readonly ReplaySpan[] = []
): number {
  const trivia = e.s.trivia;
  if (trivia === undefined || start === undefined || end === undefined) {
    return 0;
  }
  const table = commentTableOf(trivia);
  const src = table.src;
  if (src === undefined) {
    return 0;
  }
  let emitted = 0;

  /*
   * Seek straight to the window instead of skipping the whole prefix. The old
   * walk started at run 0 on every call and `continue`d past everything before
   * `start`; on `benchmark.less` that was 357,447 of 366,778 iterations spent
   * re-skipping already-passed runs.
   */
  for (let i = firstRunAtOrAfter(table, start); i < table.runs.length; i++) {
    const runStart = table.runStart[i]!;
    if (runStart > end) {
      break;
    }
    const runEnd = table.runEnd[i]!;
    if (runEnd > end || e.emittedBlockTrivia.hasIndex(table, i)) {
      continue;
    }

    /* `excludedSpans` is the root replay's source-ordered statement spans. */
    if (insideSpan(excludedSpans, runStart, runEnd)) {
      continue;
    }
    const from = table.commentAt[i]!;
    const to = table.commentAt[i + 1]!;
    if (from === to) {
      continue;
    }
    e.emittedBlockTrivia.addIndex(table, i);
    for (let c = from; c < to; c++) {
      const text = src.slice(table.commentStart[c]!, table.commentEnd[c]!);
      if (!keepComment(e, text)) {
        continue;
      }
      putBlockComment(e, indent, text);
      emitted++;
    }
  }
  return emitted;
}

/** Index of the comment-bearing run starting at one exact offset, or -1. */
function commentRunStartingAt(table: CommentTable, offset: number): number {
  const at = firstRunAtOrAfter(table, offset);
  return at < table.runs.length && table.runStart[at] === offset ? at : -1;
}

/** Take the indexed inline comment run owned by a statement's value boundary. */
function takeIndexedInlineBlockCommentTriviaAfter(node: Statement, e: Emit): string | null {
  const trivia = e.s.trivia;
  if (trivia === undefined) {
    return null;
  }
  const table = commentTableOf(trivia);
  const source = table.src;
  if (source === undefined) {
    return null;
  }
  const spanStart = sourceStartOf(node);
  if (spanStart === NO_SPAN) {
    return null;
  }
  const spanEnd = sourceEndOf(node);

  /* This path only emits comments. A general trivia-boundary lookup forces a
   * legacy Parseman root map for all whitespace gaps; comment runs are already
   * sparse and source ordered. */
  const trailing = commentRunStartingAt(table, spanEnd);
  if (trailing >= 0 && runHasBlockComment(table, trailing) && e.emittedBlockTrivia.takeForLeaf(table, trailing)) {
    return inlineBlockCommentText(table, trailing);
  }
  for (let i = firstRunAtOrAfter(table, spanStart); i < table.runs.length; i++) {
    if (table.runStart[i]! > spanEnd) {
      break;
    }
    const runEnd = table.runEnd[i]!;
    if (runEnd > spanEnd || !runHasBlockComment(table, i)) {
      continue;
    }
    let index = runEnd;
    while (index < spanEnd) {
      const char = source.charCodeAt(index);
      if (char !== 32 && char !== 9 && char !== 10 && char !== 13 && char !== 12) {
        break;
      }
      index++;
    }
    if (index !== spanEnd || !e.emittedBlockTrivia.takeForLeaf(table, i)) {
      continue;
    }
    return inlineBlockCommentText(table, i);
  }
  return null;
}

/** Take the one inline comment run owned by a statement's value boundary. */
function takeInlineBlockCommentTriviaAfter(node: Statement, e: Emit): string | null {
  const indexed = takeIndexedInlineBlockCommentTriviaAfter(node, e);
  if (indexed !== null) {
    return indexed;
  }
  const trivia = e.s.trivia;
  if (trivia === undefined) {
    return null;
  }
  const source = commentTableOf(trivia).src;
  if (source === undefined) {
    return null;
  }
  const spanStart = sourceStartOf(node);
  if (spanStart === NO_SPAN) {
    return null;
  }
  const spanEnd = sourceEndOf(node);
  let end = spanEnd;
  while (end > spanStart) {
    const char = source.charCodeAt(end - 1);
    if (char !== 32 && char !== 9 && char !== 10 && char !== 13 && char !== 12) {
      break;
    }
    end--;
  }
  if (end - spanStart < 2 || source.charCodeAt(end - 2) !== 42 || source.charCodeAt(end - 1) !== 47) {
    return null;
  }
  const open = lastIndexInSourceRange(source, '/*', spanStart, end);
  if (open < 0) {
    return null;
  }
  let start = open;
  while (start > spanStart) {
    const char = source.charCodeAt(start - 1);
    if (char !== 32 && char !== 9 && char !== 10 && char !== 13 && char !== 12) {
      break;
    }
    start--;
  }
  return source.slice(start, end);
}

function emitInlineBlockCommentTriviaAfter(node: Statement, e: Emit): void {
  const text = takeInlineBlockCommentTriviaAfter(node, e);
  if (text !== null && keepComment(e, text)) {
    put(e, text);
  }
}

/** Find one literal only inside the AST-owned source range; never scan a file prefix/suffix. */
function firstIndexInSourceRange(source: string, needle: string, start: number, end: number): number {
  const limit = end - needle.length;
  for (let index = start; index <= limit; index++) {
    if (source.startsWith(needle, index)) {
      return index;
    }
  }
  return -1;
}

/** Reverse counterpart to {@link firstIndexInSourceRange}, bounded to the same owner span. */
function lastIndexInSourceRange(source: string, needle: string, start: number, end: number): number {
  for (let index = end - needle.length; index >= start; index--) {
    if (source.startsWith(needle, index)) {
      return index;
    }
  }
  return -1;
}

function firstDeclarationColon(source: string, span: AstSourceSpan): number | null {
  let index = span.start;
  while (index < span.end) {
    const char = source[index]!;
    const next = source[index + 1];
    if (char === '/' && next === '*') {
      const close = source.indexOf('*/', index + 2);
      if (close < 0 || close + 2 > span.end) {
        return null;
      }
      index = close + 2;
      continue;
    }
    if (char === '/' && next === '/') {
      const newline = source.indexOf('\n', index + 2);
      index = newline < 0 || newline > span.end ? span.end : newline + 1;
      continue;
    }
    if (char === '"' || char === '\'') {
      const quote = char;
      index++;
      while (index < span.end) {
        const inner = source[index]!;
        index += inner === '\\' ? 2 : 1;
        if (inner === quote) {
          break;
        }
      }
      continue;
    }
    if (char === ':') {
      return index;
    }
    index++;
  }
  return null;
}

function declarationHeadTriviaText(node: Declaration, e: Emit): string {
  // [compress] the name↔colon trivia (spacing/comments) is dropped under compress.
  if (e.compress === true) {
    return '';
  }
  const trivia = e.s.trivia;
  if (trivia === undefined) {
    return '';
  }
  const source = triviaSource(trivia);
  if (source === undefined) {
    return '';
  }
  const spanStart = sourceStartOf(node);
  if (spanStart === NO_SPAN) {
    return '';
  }
  const span = { start: spanStart, end: sourceEndOf(node) };
  const colon = firstDeclarationColon(source, span);
  if (colon === null) {
    return '';
  }
  let text = '';
  let cursor = span.start;
  const table = commentTableOf(trivia);
  const runs = table.runs;
  for (let index = firstRunAtOrAfter(table, span.start); index < runs.length; index++) {
    const runStart = table.runStart[index]!;
    if (runStart < cursor) {
      continue;
    }
    if (runStart >= colon) {
      break;
    }
    if (table.runEnd[index]! > colon || runs[index]!.src !== source || !runHasBlockComment(table, index)) {
      continue;
    }

    /*
     * Runs may overlap and share a start offset; the widest one that still ends
     * before the colon owns the text, and every run it contains is marked so the
     * same comment cannot be replayed through another path.
     */
    let widest = index;
    let probeIndex = index + 1;
    while (probeIndex < runs.length && table.runStart[probeIndex] === runStart) {
      if (table.runEnd[probeIndex]! <= colon
        && runs[probeIndex]!.src === source
        && runHasBlockComment(table, probeIndex)
        && table.runEnd[probeIndex]! > table.runEnd[widest]!) {
        widest = probeIndex;
      }
      probeIndex++;
    }
    const widestStart = table.runStart[widest]!;
    const widestEnd = table.runEnd[widest]!;
    for (let contained = firstRunAtOrAfter(table, widestStart);
      contained < runs.length && table.runStart[contained]! <= widestEnd;
      contained++) {
      if (table.runEnd[contained]! <= widestEnd) {
        e.emittedBlockTrivia.addIndex(table, contained);
      }
    }
    text += source.slice(widestStart, widestEnd);
    cursor = widestEnd;
  }
  return text;
}

function cursorAfterLiteralWithTrivia(source: string, start: number, end: number, lit: string): number | null {
  let cursor = start;
  for (let i = 0; i < lit.length; i += 1) {
    while (source.startsWith('/*', cursor)) {
      const close = source.indexOf('*/', cursor + 2);
      if (close < 0 || close + 2 > end) {
        return null;
      }
      cursor = close + 2;
    }
    if (cursor >= end || source[cursor] !== lit[i]) {
      return null;
    }
    cursor += 1;
  }
  return cursor;
}

/** Mark the comment runs a custom value writes in place: those inside it, and its trailing run (or -1), where a replay could reach them (`emitted`). */
function markCustomValueBlockTrivia(source: string, span: AstSourceSpan, trailing: number, e: Lane, emitted: EmittedTrivia | null): void {
  const trivia = e.s.trivia;
  if (trivia === undefined || emitted === null) {
    return;
  }
  const table = commentTableOf(trivia);
  for (let i = firstRunAtOrAfter(table, span.start); i < table.runs.length; i++) {
    if (table.runStart[i]! > span.end) {
      break;
    }
    if (table.runs[i]!.src === source && (i === trailing || table.runEnd[i]! <= span.end) && runHasBlockComment(table, i)) {
      emitted.addIndex(table, i);
    }
  }
}

/*
 * Where a custom value's reference was written. A bare reference (Less `@c`,
 * not unquoted) is its own source span. An interpolation's span is not kept,
 * so its hole is the next `@{…}` / `${…}` / `#{…}` the authored bytes hold.
 */
function customValueHole(source: string, part: { ref: ValueNode; unquote: boolean }, cursor: number, end: number): AstSourceSpan | null {
  if (!part.unquote) {
    const start = sourceStartOf(part.ref);
    const stop = sourceEndOf(part.ref);
    return start >= cursor && stop <= end ? { start, end: stop } : null;
  }
  let open = -1;
  for (const opener of CUSTOM_VALUE_HOLE_OPENERS) {
    const at = source.indexOf(opener, cursor);
    if (at >= 0 && (open < 0 || at < open)) {
      open = at;
    }
  }
  const close = open < 0 || open >= end ? -1 : source.indexOf('}', open + 2);
  return close < 0 || close >= end ? null : { start: open, end: close + 1 };
}

const CUSTOM_VALUE_HOLE_OPENERS = ['@{', '${', '#{'] as const;

/**
 * A custom property's value with the comments written in it, or `null` when it
 * holds none. `emitted` is where a declaration's writer records them, so that
 * the block's comment replay does not write them again; no replay reaches a
 * `style()` query's value, which passes `null`.
 */
function customPropertyValueWithTrivia(value: ValueSlot, frame: Frame | null, e: Lane, emitted: EmittedTrivia | null): MaybePromise<string> | null {
  if (isValueSlotArray(value)) {
    return null;
  }
  const trivia = e.s.trivia;
  if (trivia === undefined) {
    return null;
  }
  const spanStart = sourceStartOf(value);
  if (spanStart === NO_SPAN) {
    return null;
  }
  const valueTable = commentTableOf(trivia);

  const valueEnd = sourceEndOf(value);

  /*
   * Ledger F12: the comments written after the value's last part — the comment
   * run that starts where the value ends, before its `;` or `!important` — are its
   * trailing edge and stay in place: the value is written up to the last of them,
   * and the block's comment replay does not write them again.
   */
  const trailing = commentRunStartingAt(valueTable, valueEnd);
  const hasTrailing = trailing >= 0 && runHasBlockComment(valueTable, trailing);
  const span = { start: spanStart, end: hasTrailing ? valueTable.commentEnd[valueTable.commentAt[trailing + 1]! - 1]! : valueEnd };
  let source: string | undefined = hasTrailing ? valueTable.runs[trailing]!.src : undefined;
  for (let i = firstRunAtOrAfter(valueTable, span.start); i < valueTable.runs.length; i++) {
    const run = valueTable.runs[i]!;
    if (valueTable.runStart[i]! > span.end) {
      break;
    }
    if (valueTable.runEnd[i]! > span.end || !runHasBlockComment(valueTable, i)) {
      continue;
    }
    source = run.src;
  }
  if (source === undefined) {
    return null;
  }
  if (value.type === 'Any') {
    markCustomValueBlockTrivia(source, span, hasTrailing ? trailing : -1, e, emitted);
    return source.slice(span.start, span.end);
  }
  if (value.type !== 'Interpolation') {
    return null;
  }

  const pieces: Array<MaybePromise<string>> = [];
  let cursor = span.start;
  let chunkStart = span.start;
  for (const part of value.parts) {
    if ('lit' in part) {
      const nextCursor = cursorAfterLiteralWithTrivia(source, cursor, span.end, part.lit);
      if (nextCursor === null) {
        return null;
      }
      cursor = nextCursor;
      continue;
    }
    const hole = customValueHole(source, part, cursor, span.end);
    if (hole === null) {
      return null;
    }
    pieces.push(source.slice(chunkStart, hole.start));
    pieces.push(mapMaybe(interpRefValue(part, frame, e), value => interpRefBytes(written(e, value), part.unquote)));
    cursor = hole.end;
    chunkStart = cursor;
  }
  pieces.push(source.slice(chunkStart, span.end));
  markCustomValueBlockTrivia(source, span, hasTrailing ? trailing : -1, e, emitted);
  return combineAll(pieces, values => values.join(''));
}

/**
 * The value of a `style()` query's feature, for its caller to `write`, or
 * `null` when `value` is not one. Every grammar reads it as a custom property's
 * value (`Any`, or an `Interpolation` over its holes), so it is written as
 * authored, comments included, less the whitespace at its end (ledger P2, F12).
 * An escaped space there (`a\ `) is not whitespace.
 */
function styleFeatureValue<T>(value: ValueSlot, frame: Frame | null, e: Lane, write: (text: string) => T): MaybePromise<T> | null {
  if (isValueSlotArray(value) || (value.type !== 'Any' && value.type !== 'Interpolation') || e.s.snapshotValues?.has(value) === true) {
    return null;
  }
  return mapMaybe(
    customPropertyValueWithTrivia(value, frame, e, null) ?? evalBytes(value, frame, e),
    text => write(text.replace(trailingWhitespace, ''))
  );
}

/**
 * A statement that writes nothing where it stands owns its comments, so no
 * replay writes them there. The comments inside a CALLABLE body — a mixin
 * definition's, or a detached ruleset's bound by a declaration — are HELD
 * instead: they belong to the body, and each expansion writes its own copy.
 */
function markSilentStatementBlockCommentTrivia(node: Statement, e: Emit): void {
  const trivia = e.s.trivia;
  if (trivia === undefined) {
    return;
  }
  const body = node.type === 'MixinDefinition'
    ? node
    : node.type === 'VariableDeclaration' && !isValueSlotArray(node.value) && node.value.type === 'AnonymousMixin'
      ? node.value
      : undefined;

  /* The body's own span holds its comments even when the statement records none. */
  if (body !== undefined) {
    holdBodyTrivia(body, e);
  }
  const spanStart = sourceStartOf(node);
  if (spanStart === NO_SPAN) {
    return;
  }
  const spanEnd = sourceEndOf(node);
  const table = commentTableOf(trivia);

  /* No recorded body span: hold all of it rather than claim the body's comments. */
  const holdAll = body !== undefined && bodyStartOf(body) === NO_SPAN;
  for (let i = firstRunAtOrAfter(table, spanStart); i < table.runs.length; i++) {
    if (table.runStart[i]! > spanEnd) {
      break;
    }
    if (table.runEnd[i]! > spanEnd || !runHasBlockComment(table, i)) {
      continue;
    }
    if (holdAll) {
      e.emittedBlockTrivia.holdIndex(table, i);
    } else {
      e.emittedBlockTrivia.addIndex(table, i); // a held body run stays held
    }
  }
}

/**
 * HOLD the comment runs of a body that only its expansions write — a loop body,
 * written once per iteration ({@link EmittedTrivia.holdIndex}).
 */
function holdBodyTrivia(owner: object, e: Emit): void {
  const start = bodyStartOf(owner);
  if (start !== NO_SPAN) {
    holdTriviaBetween(start, bodyEndOf(owner), e);
  }
}

/** HOLD the comment runs between two offsets ({@link holdBodyTrivia}). */
function holdTriviaBetween(start: number, end: number, e: Emit): void {
  if (e.s.trivia === undefined) {
    return;
  }
  const table = commentTableOf(e.s.trivia);
  for (let i = firstRunAtOrAfter(table, start); i < table.runs.length && table.runStart[i]! <= end; i++) {
    if (table.runEnd[i]! <= end && runHasBlockComment(table, i)) {
      e.emittedBlockTrivia.holdIndex(table, i);
    }
  }
}

function bodySpanForTriviaReplay(owner: object, e: Emit): ReplaySpan | undefined {
  const bodyStart = bodyStartOf(owner);
  if (bodyStart !== NO_SPAN) {
    return { start: bodyStart, end: bodyEndOf(owner) };
  }
  const trivia = e.s.trivia;
  const spanStart = sourceStartOf(owner);
  const source = trivia === undefined ? undefined : commentTableOf(trivia).src;
  if (spanStart === NO_SPAN || source === undefined) {
    return undefined;
  }
  const spanEnd = sourceEndOf(owner);
  const open = firstIndexInSourceRange(source, '{', spanStart, spanEnd);
  const close = lastIndexInSourceRange(source, '}', spanStart, spanEnd);
  if (open < 0 || close <= open) {
    return undefined;
  }
  return { start: open + 1, end: close };
}

function emitBodyBlockCommentTrivia(owner: object, e: Emit, indent: string): number {
  const body = bodySpanForTriviaReplay(owner, e);
  return emitBlockCommentTriviaBetween(e, body?.start, body?.end, indent);
}

function bodyBlockCommentTexts(owner: object, e: Emit): string[] {
  const trivia = e.s.trivia;
  const body = bodySpanForTriviaReplay(owner, e);
  if (trivia === undefined || body === undefined) {
    return [];
  }
  const out: string[] = [];
  const table = commentTableOf(trivia);
  const src = table.src;
  if (src === undefined) {
    return out;
  }
  for (let i = firstRunAtOrAfter(table, body.start); i < table.runs.length; i++) {
    if (table.runStart[i]! > body.end) {
      break;
    }
    if (table.runEnd[i]! > body.end) {
      continue;
    }
    for (let c = table.commentAt[i]!; c < table.commentAt[i + 1]!; c++) {
      out.push(src.slice(table.commentStart[c]!, table.commentEnd[c]!));
    }
  }
  return out;
}

/** Write the document's leading comments, or queue them onto `owner`'s next leaf. */
function emitLeadingDocumentBlockComments(e: Emit, indent = '', owner?: Leaf[]): void {
  const trivia = e.s.trivia;
  if (trivia === undefined) {
    return;
  }

  /* `commentRuns()` is already source ordered. Going through a boundary lookup
   * at offset zero makes legacy Parseman materialize every root whitespace gap
   * merely to discover that a stylesheet begins with authored content. */
  const table = commentTableOf(trivia);
  const src = table.src;
  if (src === undefined || table.runStart[0] !== 0) {
    return;
  }
  if (e.emittedBlockTrivia.hasIndex(table, 0) || !runHasBlockComment(table, 0)) {
    return;
  }
  e.emittedBlockTrivia.addIndex(table, 0);
  const write = owner === undefined
    ? (comment: string) => putBlockComment(e, indent, comment)
    : (comment: string) => queueLeafBlockComments(e, owner, [comment]);
  for (let c = table.commentAt[0]!; c < table.commentAt[1]!; c++) {
    write(src.slice(table.commentStart[c]!, table.commentEnd[c]!));
  }
}

function triviaSource(trivia: TriviaMap | undefined): string | undefined {
  const commentSource = trivia === undefined ? undefined : commentTableOf(trivia).src;
  if (commentSource !== undefined) {
    return commentSource;
  }
  const firstEntry = trivia?.entries('after').next();
  return firstEntry?.done === false ? firstEntry.value[1].src : undefined;
}

function isTriviaByte(char: number): boolean {
  return char === 32 || char === 9 || char === 10 || char === 13 || char === 12;
}

/** Exact binary lookup for one retained parser-owned boundary run. */
function valueBoundaryRunIndex(table: CommentTable, range: AstSourceSpan): number {
  for (let runIndex = firstRunAtOrAfter(table, range.start);
    runIndex < table.runs.length && table.runStart[runIndex] === range.start;
    runIndex++) {
    if (table.runEnd[runIndex] === range.end && runHasBlockComment(table, runIndex)) {
      return runIndex;
    }
  }
  return -1;
}

function emittedTriviaRunForRange(e: Emit, start: number, end: number): Trivia | undefined {
  const trivia = e.s.trivia;
  if (trivia === undefined) {
    return undefined;
  }

  /*
   * PRE-EXISTING PREFIX SCAN, not converted. This wants the FIRST run enclosing
   * the range, so it must walk every run before `start` — the `break` below is a
   * termination condition, NOT a cost bound: the cost is O(runs before `start`),
   * and both callers sit inside `emitTopLevelBlockCommentsBetween`'s per-comment
   * loop, making that path O(comments x runs). The rewind argument that forces a
   * binary search in `emitBlockCommentTriviaBetween` does NOT apply here — that
   * caller's index is strictly monotonic, so a local cursor threaded through
   * both helpers would make this O(1) amortized. Left for a follow-up because it
   * is a caller-side change, not this lane's one-function scope.
   */
  const table = commentTableOf(trivia);
  for (let i = 0; i < table.runs.length; i++) {
    if (table.runStart[i]! <= start && table.runEnd[i]! >= end) {
      return e.emittedBlockTrivia.hasIndex(table, i) ? table.runs[i] : undefined;
    }
    if (table.runStart[i]! > start) {
      break;
    }
  }
  return undefined;
}

function markTriviaRunForRange(e: Emit, start: number, end: number): void {
  const trivia = e.s.trivia;
  if (trivia === undefined) {
    return;
  }
  const table = commentTableOf(trivia);
  for (let i = 0; i < table.runs.length && table.runStart[i]! <= start; i++) {
    if (table.runEnd[i]! >= end && table.commentAt[i + 1]! - table.commentAt[i]! === 1) {
      e.emittedBlockTrivia.addIndex(table, i);
      return;
    }
  }
}

/** Write and own one exact parser-owned boundary gap, omitting line comments. */
function putValueBoundaryTrivia(
  e: Emit,
  range: AstSourceSpan | null,
  fallback: string
): void {
  if (range === null || e.s.trivia === undefined) {
    put(e, fallback);
    return;
  }
  const table = commentTableOf(e.s.trivia);
  const src = table.src;
  if (src === undefined) {
    put(e, fallback);
    return;
  }
  const runIndex = valueBoundaryRunIndex(table, range);
  if (runIndex < 0) {
    put(e, fallback);
    return;
  }
  let cursor = range.start;
  for (let comment = table.commentAt[runIndex]!;
    comment < table.commentAt[runIndex + 1]!;
    comment++) {
    const commentStart = table.commentStart[comment]!;
    let textStart = commentStart;
    while (textStart > cursor && isTriviaByte(src.charCodeAt(textStart - 1))) {
      textStart--;
    }
    let textEnd = table.commentEnd[comment]!;
    while (textEnd < range.end && isTriviaByte(src.charCodeAt(textEnd))) {
      textEnd++;
    }
    put(e, src.slice(textStart, textEnd));
    cursor = textEnd;
  }
  e.emittedBlockTrivia.addIndex(table, runIndex);
}

function emitTopLevelBlockCommentsBetween(
  e: Emit,
  start: number,
  end: number,
  indent: string
): number {
  const source = triviaSource(e.s.trivia);
  if (source === undefined) {
    return 0;
  }
  let emitted = 0;
  let index = Math.max(0, start);
  const limit = Math.min(end, source.length);
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  let canEmitTopLevelComment = true;
  while (index < limit) {
    const char = source[index]!;
    const next = source[index + 1];
    if (char === '/' && next === '/') {
      const newline = source.indexOf('\n', index + 2);
      index = newline < 0 ? limit : newline + 1;
      continue;
    }
    if (char === '/' && next === '*') {
      const close = source.indexOf('*/', index + 2);
      if (close < 0 || close + 2 > limit) {
        break;
      }
      const commentEnd = close + 2;
      if (
        canEmitTopLevelComment
        && parens === 0
        && brackets === 0
        && braces === 0
        && emittedTriviaRunForRange(e, index, commentEnd) === undefined
        && keepComment(e, source.slice(index, commentEnd))
      ) {
        putBlockComment(e, indent, source.slice(index, commentEnd));
        markTriviaRunForRange(e, index, commentEnd);
        emitted++;
      }
      index = commentEnd;
      continue;
    }
    if (char === '"' || char === '\'') {
      const quote = char;
      index++;
      while (index < limit) {
        const inner = source[index]!;
        index += inner === '\\' ? 2 : 1;
        if (inner === quote) {
          break;
        }
      }
      continue;
    }
    switch (char) {
      case '(':
        if (braces === 0 && brackets === 0 && parens === 0) {
          canEmitTopLevelComment = false;
        }
        parens++;
        break;
      case ')':
        parens = Math.max(0, parens - 1);
        break;
      case '[':
        if (braces === 0 && brackets === 0 && parens === 0) {
          canEmitTopLevelComment = false;
        }
        brackets++;
        break;
      case ']':
        brackets = Math.max(0, brackets - 1);
        break;
      case '{':
        if (braces === 0 && brackets === 0 && parens === 0) {
          canEmitTopLevelComment = false;
        }
        braces++;
        break;
      case '}':
        braces = Math.max(0, braces - 1);
        if (braces === 0 && brackets === 0 && parens === 0) {
          canEmitTopLevelComment = true;
        }
        break;
      case ';':
        if (braces === 0 && brackets === 0 && parens === 0) {
          canEmitTopLevelComment = true;
        }
        break;
      default:
        if (!isTriviaByte(char.charCodeAt(0)) && braces === 0 && brackets === 0 && parens === 0) {
          canEmitTopLevelComment = false;
        }
        break;
    }
    index++;
  }
  return emitted;
}

function withTrivia<T>(e: Lane, next: TriviaMap | undefined, run: () => MaybePromise<T>): MaybePromise<T> {
  const previous = e.s.trivia;
  e.s.trivia = next;
  try {
    const result = run();
    if (isThenable(result)) {
      return result.finally(() => {
        e.s.trivia = previous;
      });
    }
    e.s.trivia = previous;
    return result;
  } catch (error) {
    e.s.trivia = previous;
    throw error;
  }
}

function authoredSliceWithTrivia(node: object, e: Emit): string | null {
  const trivia = e.s.trivia;
  if (trivia === undefined) {
    return null;
  }
  const spanStart = sourceStartOf(node);
  if (spanStart === NO_SPAN) {
    return null;
  }
  const spanEnd = sourceEndOf(node);
  return spanContainsCommentRun(trivia, spanStart, spanEnd)
    ? commentTableOf(trivia).src!.slice(spanStart, spanEnd).trim()
    : null;
}

/** True when some comment run sits wholly inside `[start, end]`. */
function spanContainsCommentRun(trivia: TriviaMap, start: number, end: number): boolean {
  const table = commentTableOf(trivia);
  for (let i = firstRunAtOrAfter(table, start); i < table.runs.length; i++) {
    if (table.runStart[i]! > end) {
      return false;
    }
    if (table.runEnd[i]! <= end) {
      return true;
    }
  }
  return false;
}

function firstBlockOpen(source: string, start: number, end: number): number {
  let index = start;
  while (index < end) {
    const char = source[index]!;
    if (char === '/' && source[index + 1] === '*') {
      const close = source.indexOf('*/', index + 2);
      index = close < 0 ? end : close + 2;
      continue;
    }
    if (char === '"' || char === '\'') {
      const quote = char;
      index++;
      while (index < end) {
        const inner = source[index]!;
        index += inner === '\\' ? 2 : 1;
        if (inner === quote) {
          break;
        }
      }
      continue;
    }
    if (char === '{') {
      return index;
    }
    index++;
  }
  return -1;
}

function keyframesPreludeWithTrivia(node: AtRuleBlock, e: Emit): string | null {
  if (!node.name.toLowerCase().includes('keyframes')) {
    return null;
  }
  const trivia = e.s.trivia;
  const span = sourceSpanOf(node);
  if (trivia === undefined || span === undefined) {
    return null;
  }

  if (!spanContainsCommentRun(trivia, span.start, span.end)) {
    return null;
  }
  const source = commentTableOf(trivia).src!;

  const open = firstBlockOpen(source, span.start, span.end);
  if (open < 0) {
    return null;
  }
  if (!spanContainsCommentRun(trivia, span.start, open)) {
    return null;
  }

  const header = source.slice(span.start, open).trim();
  if (!header.toLowerCase().startsWith(node.name.toLowerCase())) {
    return null;
  }
  const prelude = header.slice(node.name.length).trim();
  return prelude.includes('/*') ? prelude : null;
}

function authoredSelectorHeaderWithTrivia(node: SelectorList, rendered: readonly string[], e: Emit): string | null {
  if (selectorListHasAmpersand(node)) {
    return null;
  }
  for (const selector of node.selectors) {
    if (selectorBranchHasInterp(selector)) {
      return null;
    }
  }
  if (rendered.length !== node.selectors.length) {
    return null;
  }
  const trivia = e.s.trivia;
  if (trivia === undefined) {
    return null;
  }
  const spanStart = sourceStartOf(node);
  if (spanStart === NO_SPAN) {
    return null;
  }
  const span = { start: spanStart, end: sourceEndOf(node) };
  const branchSpans = node.selectors.map(sourceSpanOf);
  if (branchSpans.some(branch => branch === undefined)) {
    return null;
  }

  let sawComment = false;
  let header = rendered[0] ?? '';
  for (let index = 1; index < rendered.length; index++) {
    const previous = branchSpans[index - 1]!;
    const current = branchSpans[index]!;
    const table = commentTableOf(trivia);
    const gapStart = Math.max(previous.end, span.start);
    const gapEnd = Math.min(current.start, span.end);
    const first = firstRunAtOrAfter(table, gapStart);
    const source = spanContainsCommentRun(trivia, gapStart, gapEnd) ? table.src : undefined;
    const comma = source === undefined ? -1 : source.indexOf(',', previous.end);
    let beforeCommaComments = '';
    let afterCommaComments = '';
    for (let i = first; i < table.runs.length && table.runStart[i]! <= gapEnd; i++) {
      if (table.runEnd[i]! <= gapEnd) {
        if (comma >= 0 && table.runEnd[i]! <= comma) {
          beforeCommaComments += inlineBlockCommentText(table, i);
        } else {
          afterCommaComments += inlineBlockCommentText(table, i, true);
        }
      }
    }
    if (beforeCommaComments !== '' || afterCommaComments !== '') {
      sawComment = true;
      header += beforeCommaComments;
    }
    header += ',\n';
    header += afterCommaComments;
    header += rendered[index]!;
  }
  return sawComment ? header : null;
}

function hasBodyBlockCommentTrivia(owner: object, e: Emit): boolean {
  const trivia = e.s.trivia;
  const body = bodySpanForTriviaReplay(owner, e);
  if (trivia === undefined || body === undefined) {
    return false;
  }
  const table = commentTableOf(trivia);
  for (let i = firstRunAtOrAfter(table, body.start); i < table.runs.length; i++) {
    if (table.runStart[i]! > body.end) {
      break;
    }

    /* A held run belongs to a callable body inside this one, which writes it. */
    if (table.runEnd[i]! <= body.end && runHasBlockComment(table, i) && !e.emittedBlockTrivia.hasIndex(table, i)) {
      return true;
    }
  }
  return false;
}

/** A grouped leaf (declaration/comment) plus the frame its values resolve in.
 * `important` is a call-level `!important` override propagated from a
 * `.m() !important` placement onto every declaration the body emits. */
interface Leaf {
  node: Statement;
  frame: Frame;
  important: boolean;
  leadingBlockComments: readonly string[] | null;

  /** Produced by the core `$apply` expansion; its repeated output stays visible. */
  fromApply: boolean;

  /** A statement call's result, evaluated where the call stands ({@link placeStatementCall}). */
  callBytes: string | null;

  /** A stay-nested at-rule's call: the one it was placed in, where a runaway in its body is reported ({@link emitLeafOwned}). */
  within: RecursiveCall | undefined;

  /** A stay-nested at-rule's body, written later under the holds it was placed under ({@link heldLater}); null for any other leaf. */
  held: (() => MaybePromise<void>) | null;
}

function evaluatedLeaf(
  node: Statement,
  frame: Frame,
  important = false,
  fromApply = false,
  leadingBlockComments: readonly string[] | null = null,
  callBytes: string | null = null
): Leaf {
  return { node, frame, important, leadingBlockComments, fromApply, callBytes, within: undefined, held: null };
}

/** Write a stay-nested at-rule's body; a runaway in it is reported at the call it was placed in. */
function writeNestedAtRule(leaf: Leaf, node: AtRuleBlock, e: Emit): void {
  try {
    settled(leaf.held!(), SYNC_LEAF_FLUSH, node, e);
  } catch (error) {
    throw leaf.within === undefined ? error : runawayMixinError(error, leaf.within, e.s);
  }
}

/**
 * [P37] Evaluate a call in statement position where it stands in the walk, as
 * the nested writer does, and place its result as a leaf. One that writes
 * nothing places none, so the block it would have stood alone in is elided
 * (ledger O6) — decided before the block is written, even when the call
 * settles asynchronously.
 */
function placeStatementCall(node: FunctionCall, frame: Frame, e: Emit, place: (leaf: Leaf) => void): MaybePromise<void> {
  return mapMaybe(statementCallBytes(node, frame, e), (bytes) => {
    if (bytes.length !== 0) {
      place(evaluatedLeaf(node, frame, false, false, null, bytes));
    }
  });
}

const EMPTY_LEAF_BLOCK_COMMENTS: string[] = [];

function takePendingLeafBlockComments(e: Emit, owner: Leaf[]): string[] {
  const pending = e.pendingLeafBlockCommentOwner === owner
    ? e.pendingLeafBlockComments
    : null;
  if (pending === null) {
    return EMPTY_LEAF_BLOCK_COMMENTS;
  }
  e.pendingLeafBlockComments = null;
  e.pendingLeafBlockCommentOwner = null;
  return pending;
}

function queueLeafBlockComments(e: Emit, owner: Leaf[], comments: string[]): void {
  if (comments.length === 0) {
    return;
  }
  const pending = e.pendingLeafBlockCommentOwner === owner
    ? e.pendingLeafBlockComments
    : null;
  if (pending === null) {
    e.pendingLeafBlockComments = comments;
    e.pendingLeafBlockCommentOwner = owner;
  } else {
    pending.push(...comments);
  }
}

/** Evaluate the lookup-sensitive facts shared by both output projections. */
function evaluateLeafStatement(
  node: Declaration | Comment,
  frame: Frame,
  propertyScope: Frame,
  e: Emit,
  important: boolean,
  fromApply: boolean,
  bodyTrivia: BodyTriviaReplay | undefined,
  group: Leaf[],
  place: (leaf: Leaf) => void
): void {
  queueBodyTriviaBefore(bodyTrivia, node, group, e);
  if (node.type === 'Comment') {
    place({ node, frame, important, leadingBlockComments: null, fromApply, callBytes: null, within: undefined, held: null });
    return;
  }
  skipBodyTrivia(bodyTrivia, node, e);

  const parts = nestedPropertyDeclarations(node);
  if (parts === null) {
    assertValidValueSyntax(node, e.s, isCustomPropertyName);
    recordPropertyDeclaration(propertyScope, node, frame);
    place({ node, frame, important, leadingBlockComments: null, fromApply, callBytes: null, within: undefined, held: null });
    return;
  }
  for (const part of parts) {
    (e.s.nestedPropertyOwners ??= new Map()).set(part, node);
    assertValidValueSyntax(part, e.s, isCustomPropertyName, node);
    recordPropertyDeclaration(propertyScope, part, frame);
    place({ node: part, frame, important, leadingBlockComments: null, fromApply, callBytes: null, within: undefined, held: null });
  }
}

/** Publish a definition/variable independently of the selected writer. */
function evaluateSilentStatement(
  node: MixinDefinition | VariableDeclaration | VariableExpose,
  frame: Frame,
  e: Emit
): void {
  if (node.type === 'MixinDefinition') {
    publishSelectedMixinDefinition(frame, node);
  } else {
    activateVariableDeclaration(node, frame, e);
  }
  markSilentStatementBlockCommentTrivia(node, e);
}

/** The resolved property name of a declaration (interp names resolve sync). */
function declName(node: Declaration, frame: Frame | null, e: Lane): string {
  return typeof node.name === 'string' ? node.name : evalBytesSync(node.name, frame, e);
}

/** [P37] A ruleset written as declaration `at`'s value, at the declaration. */
function rulesetOnProperty(at: Declaration, e: Lane): never {
  throw ERR.rulesetOnProperty({ node: at, ...callSiteLocation(at, e.s), meta: { what: declName(at, e.checksFrame, e) } });
}

/**
 * The extend pre-pass resolves selector interpolation SYNCHRONOUSLY, in place,
 * before the extend planner reads it. That pass deliberately tolerates an interp
 * it cannot resolve. It must not tolerate one that merely needs awaiting: doing
 * so left `.@{async}` with no text at all, which emitted a rule with an EMPTY
 * leading selector (`,\n.a { … }`) and silently dropped the `:extend()` — wrong
 * CSS, no error, no warning. Reported here like every other position that cannot
 * yet await, until the pre-pass itself moves onto the MaybePromise lane.
 *
 * TODO(maybe-promise-extend-prepass): give the extend pre-pass an awaitable lane
 * so an interpolated selector built from an async value can participate in
 * extend. Tracked in docs/architecture/core/HANDOFF.md.
 */
function rejectAsyncSelectorInterp(
  error: unknown,
  where: string,
  nodes: readonly object[],
  e: Lane
): void {
  if (!(error instanceof AsyncSelectorInterp)) {
    return;
  }

  /*
   * Point at the most specific node that actually carries a source span: the
   * selector if the parser recorded one, else the rule. A diagnostic that lands
   * on 1:1 is worse than useless — it sends the reader to the top of the file.
   */
  const detail = `${where} "${interpTokenSpelling(error.token)}"`;
  for (const node of [...interpSpanCandidates(error.token), ...nodes]) {
    const location = callSiteLocation(node, e.s);
    if (location.line !== undefined) {
      throw ERR.asyncInSyncPosition({ node, ...location, meta: { where: detail } });
    }
  }
  throw ERR.asyncInSyncPosition({ node: nodes[0] ?? {}, meta: { where: detail } });
}

/**
 * [extend/selector-interp] A compound with its interpolated simple tokens resolved in
 * `frame`: each `@{…}` token is the static resolved text — the SAME per-simple
 * resolution {@link resolveCompound} performs at emit, so it serializes
 * byte-identically. A new compound; the parsed one is never written (a parsed document
 * renders again with other values). Static (`&`, `.a`) simple tokens are shared. A glued
 * name merged into one token is no longer a compound.
 */
function resolveCompoundInterpCopy(comp: CompoundSelector, frame: Frame | null, e: Lane, within: CompoundIn = 'selector'): SelectorTerm | SelectorTerm[] {
  if (!compoundHasInterp(comp)) {
    return comp;
  }

  /*
   * Resolve EVERY interpolated simple before building, so a throw leaves nothing
   * half-resolved for the caller's recovery path to serialize.
   */
  const texts: Array<SelectorText | undefined> = [];

  /* The compound's tokens, each pseudo whose argument interpolates replaced by its resolved copy. */
  const tokens = comp.value.slice();
  for (let i = 0; i < tokens.length; i++) {
    const sim = tokens[i]!;
    texts.push(undefined);
    if (sim.type === 'PseudoSelector' && sim.args !== null) {
      if (pseudoHasInterp(sim)) {
        probePseudoInterp(sim, frame, e);
        tokens[i] = resolvePseudoInterpCopy(sim, frame, e);
      }
      continue;
    }
    if (sim.interp !== null) {
      texts[i] = settledSelectorSync(resolveSimpleTexts(sim, frame, e, comp.value[i - 1] ?? within, comp.value[i + 1]), sim);
    }
  }

  /*
   * A selector list continuing a name multiplies the compound ({@link resolveSimpleTexts}):
   * one compound per selector, crossed as {@link resolveCompound} crosses them for the header.
   */
  return crossTexts<string | undefined, SelectorTerm>(texts, (picked) => {
    const out = resolvedCompoundTokens(tokens, picked);
    return out.length === 1 ? out[0]! : withFields(comp, { value: out, _hasInterp: false, _canon: undefined });
  });
}

/** Whether text that opens with `code` continues a name it is glued onto. */
const startsName = (code: number): boolean => isInterpNameByte(code) || code === 0x5C; /* \ */

/**
 * The tokens of a compound once its interpolated simples resolved to `texts` (undefined
 * for a token that is not one). Less interpolation is textual: an interpolation glued
 * straight onto a class, id, placeholder or element name (`.c-@{n}`) continues that name,
 * as the parser keeps `.c-@{n}` one token everywhere but at the head of a statement-position compound
 * (`.a.c-@{n}`), so the resolved text joins the name (`.c-1`) instead of standing as a
 * token of its own (`1`), which no extend target could name. Only text that starts as
 * a name goes on: a value opening with a selector delimiter (`@v: ~".b"` in `.a@{v}`,
 * `:hover`, `[x]`) starts a simple of its own and stays a token of its own. Emitted
 * bytes are the same.
 */
function resolvedCompoundTokens(value: readonly SimpleToken[], texts: ReadonlyArray<string | undefined>): SimpleToken[] {
  const out: SimpleToken[] = [];
  for (let i = 0; i < value.length; i++) {
    const text = texts[i];
    if (text === undefined) {
      out.push(value[i]!);
      continue;
    }
    const parts = value[i]!.interp?.parts;
    const prev = out[out.length - 1];
    const open = prev?.type === 'SimpleSelector' && prev.interp === null && prev.text !== null ? prev.text.charCodeAt(0) : undefined;
    if (open !== undefined && (open === 0x2E /* . */ || open === 0x23 /* # */ || open === 0x25 /* % */ || startsName(open))
      && parts !== undefined && parts.length > 0 && 'ref' in parts[0]! && startsName(text.charCodeAt(0))) {
      out[out.length - 1] = simpleSelector(prev!.text + text);
    } else {
      out.push(simpleSelector(text));
    }
  }
  return out;
}

/**
 * [extend/dynamic] `list` with every interpolated token resolved in `frame`: the ONE
 * resolution the walk makes of a rule's selector while extend recording is armed. The
 * writer composes the header from it and the recorder reads it as the rule's selector
 * structure, so an interpolated rule a mixin call, loop or import places is an extend
 * target part by part (ledger X7 as amended 2026-10-05) and nothing is resolved twice
 * (ledger X12). A resolved token is plain text, a glued name merged into the name it
 * continues ({@link resolvedCompoundTokens}). Null when the copy would not compose the
 * bytes the authored list does: a lone `@{name}` branch, which may expand to a captured
 * selector list, a selector list continuing a name, which multiplies its branch
 * ({@link resolveSimpleTexts}), or a resolved `&` the template did not write (the authored list keeps
 * it literal text; the copy would compose it).
 */
function resolvedSelectorList(list: SelectorList, frame: Frame | null, e: Lane): MaybePromise<SelectorList | null> {
  const branches: Array<MaybePromise<SelectorBranch | null>> = [];
  for (const c of list.selectors) {
    branches.push(selectorBranchHasInterp(c) ? resolvedSelectorBranch(c, frame, e) : c);
  }
  return combineAll(branches, (values) => {
    const out: SelectorBranch[] = [];
    for (const value of values) {
      if (value === null) {
        return null;
      }
      out.push(value);
    }
    return selist(...out);
  });
}

function resolvedSelectorBranch(c: SelectorBranch, frame: Frame | null, e: Lane): MaybePromise<SelectorBranch | null> {
  const terms = selectorBranchTerms(c);
  const combinators = selectorBranchCombinators(c);
  if (c.type !== 'RelativeSelector' && terms.length === 1) {
    const tokens = termTokens(terms[0]!);
    const parts = tokens.length === 1 ? tokens[0]!.interp?.parts : undefined;
    if (parts?.length === 1 && 'ref' in parts[0]!) {
      return null;
    }
  }
  return combineAll(terms.map(term => resolvedSelectorTerm(term, frame, e)), (resolved) => {
    const segments: Array<{ combinator?: Combinator; term: SelectorTerm }> = [];
    for (let i = 0; i < resolved.length; i++) {
      const term = resolved[i];
      if (term === null || term === undefined) {
        return null;
      }
      segments.push(i === 0 ? { term } : { combinator: combinators[c.type === 'RelativeSelector' ? i : i - 1]!, term });
    }
    const [head, ...tail] = segments;
    return c.type === 'RelativeSelector'
      ? relativeSelector(combinators[0]!, [head!, ...tail])
      : selectorBranchOf([head!, ...tail]);
  });
}

function resolvedSelectorTerm(term: SelectorTerm, frame: Frame | null, e: Lane): MaybePromise<SelectorTerm | null> {
  if (!selectorTermHasInterp(term)) {
    return term;
  }
  const tokens = termTokens(term);
  const texts: Array<MaybePromise<SelectorText | undefined>> = [];
  for (let i = 0; i < tokens.length; i++) {
    texts.push(simpleTokenHasInterp(tokens[i]!) ? resolveSimpleTexts(tokens[i]!, frame, e, tokens[i - 1], tokens[i + 1]) : undefined);
  }
  return combineAll(texts, (resolved) => {
    /* A selector list continuing a name multiplies the branch: no one copy writes it. */
    if (!isOneText(resolved)) {
      return null;
    }
    for (let i = 0; i < tokens.length; i++) {
      const text = resolved[i];
      const sim = tokens[i]!;
      if (text !== undefined && textHoldsParentRef(text) && !(sim.type === 'PseudoSelector'
        ? pseudoHasAmpersand(sim)
        : sim.interp?.parts.some(part => 'lit' in part && textHoldsParentRef(part.lit)) === true)) {
        return null;
      }
    }
    const out = resolvedCompoundTokens(tokens, resolved);
    return selectorTermOf([out[0]!, ...out.slice(1)]);
  });
}

/**
 * [extend/selector-interp] Resolve every interpolated leaf under a structured
 * pseudo WITHOUT mutating anything, so a member that cannot resolve throws
 * BEFORE the first write. {@link resolveSelectorBranchInterpCopy} builds as
 * it walks, so `:not(.#{$ok}, .#{$broken})` would otherwise leave branch one
 * rewritten and branch two authored — exactly the half-state the staging
 * comment above forbids, and the state the pre-pass's "leave the selector
 * verbatim" recovery would then serialize.
 */
function probePseudoInterp(p: PseudoSelector, frame: Frame | null, e: Lane): void {
  const args = p.args;
  if (args === null) {
    return;
  }
  for (const branch of args.selectors) {
    for (const term of selectorBranchTerms(branch)) {
      for (const sim of termTokens(term)) {
        if (sim.type === 'PseudoSelector') {
          probePseudoInterp(sim, frame, e);
          continue;
        }
        if (sim.interp !== null) {
          resolveSimpleTextSync(sim, frame, e);
        }
      }
    }
  }
}

/**
 * [extend/selector-interp] A structured pseudo with its interpolated ARGUMENT members
 * resolved. It stays a `PseudoSelector` — collapsing it to a flat `SimpleSelector`
 * would discard `crossable`, and the extend IR forks a crossable `:is(…)` into a
 * structured graft off exactly that field. A new pseudo; the parsed one is never
 * written.
 */
function resolvePseudoInterpCopy(p: PseudoSelector, frame: Frame | null, e: Lane): PseudoSelector {
  const args = p.args;
  if (args === null || !pseudoHasInterp(p)) {
    return p;
  }
  const selectors = args.selectors.flatMap(c => resolveSelectorBranchInterpCopy(c, frame, e, 'argument'));
  return withFields(p, { args: withFields(args, { selectors, _level: undefined }), _hasInterp: false });
}

function resolveSelectorTermInterpCopy(term: SelectorTerm, frame: Frame | null, e: Lane, within: CompoundIn = 'selector'): SelectorTerm | SelectorTerm[] {
  if (term.type === 'CompoundSelector') {
    return resolveCompoundInterpCopy(term, frame, e, within);
  }
  if (term.type === 'PseudoSelector' && term.args !== null) {
    if (pseudoHasInterp(term)) {
      probePseudoInterp(term, frame, e);
      return resolvePseudoInterpCopy(term, frame, e);
    }
    return term;
  }
  if (term.interp === null) {
    return term;
  }
  const text = settledSelectorSync(resolveSimpleTexts(term, frame, e, within), term);
  return typeof text === 'string' ? simpleSelector(text) : text.map(branch => simpleSelector(branch));
}

/**
 * A selector branch with its interpolation resolved in `frame`: a new branch, or `c` when
 * it holds none; the branches a selector list continuing a name multiplies it into, crossed
 * as {@link resolveSelectorBranch} crosses them for the header.
 */
function resolveSelectorBranchInterpCopy(c: SelectorBranch, frame: Frame | null, e: Lane, within: CompoundIn = 'selector'): SelectorBranch | SelectorBranch[] {
  if (!selectorBranchHasInterp(c)) {
    return c;
  }
  if (c.type !== 'ComplexSelector' && c.type !== 'RelativeSelector') {
    return resolveSelectorTermInterpCopy(c, frame, e, within);
  }
  const hasLiteralAmpersand = selectorBranchHasAmpersand(c);
  return crossTexts(selectorBranchTerms(c).map(term => resolveSelectorTermInterpCopy(term, frame, e, within)), (terms): SelectorBranch => {
    let at = 0;
    const part = (term: SelectorTerm | Combinator): SelectorTerm | Combinator => typeof term === 'string' ? term : terms[at++]!;
    if (c.type === 'ComplexSelector') {
      const [, ...rest] = c.value;
      return withFields(c, { value: [terms[at++]!, ...rest.map(part)], _hasInterp: false, _hasAmp: hasLiteralAmpersand, _canon: undefined });
    }
    const [combinator, , ...rest] = c.value;
    return withFields(c, { value: [combinator, terms[at++]!, ...rest.map(part)], _hasInterp: false, _hasAmp: hasLiteralAmpersand, _canon: undefined });
  });
}

/** The selector list `list` reads as for the extend planner: its resolved copy, or itself ({@link EvalSession.resolvedSelectors}). */
function plannedSelectorList(list: SelectorList, e: Lane): SelectorList {
  return e.s.resolvedSelectors.get(list) ?? list;
}

/**
 * Record `branches`, one entry per branch of `list` (the branch itself when it resolved
 * to itself, or the branches it expands to), as `list`'s resolved copy
 * ({@link EvalSession.resolvedSelectors}): a lone selector list and a list continuing a
 * name are as many branches as the header writes for them.
 */
function resolvedSelectorBranchesOf(list: SelectorList, branches: ReadonlyArray<SelectorBranch | SelectorBranch[]>, e: Lane): void {
  if (branches.every((branch, index) => branch === list.selectors[index])) {
    return;
  }
  const selectors = branches.flat();
  e.s.resolvedSelectors.set(list, withFields(list, { selectors, _level: undefined }));
  if (selectors.length !== branches.length) {
    const lone = (branch: SelectorBranch[], index: number): boolean => branch.length > 1 && loneInterpRef(list.selectors[index]!) !== null;
    e.s.resolvedUnits.set(list, Int32Array.from(branches.flatMap((branch, index) => Array.isArray(branch) ? branch.map(() => lone(branch, index) ? ~index : index) : [index])));
  }
}

/**
 * [extend/selector-interp] Branch `c` of a selector list as the header writer writes
 * it, for the extend planner: a lone `@{s}` is whole-selector position, the branches the
 * header expands it to ({@link expandSelectorBranch}), one per selector of a selector list,
 * and a selector list continuing a name multiplies the branch ({@link resolveSimpleTexts}).
 * Each expanded branch is one resolved simple, as a resolved interpolated token is
 * ({@link resolvedCompoundTokens}). `c` itself when it does not resolve: an AWAITABLE
 * interpolation is a capability gap, reported; anything else (a guarded rule never
 * emitted) leaves it verbatim, and the extend engine falls back to no match. `context` is
 * the list, then its rule, a diagnostic falls back to.
 */
function plannedBranches(c: SelectorBranch, frame: Frame, e: Lane, where: string, context: readonly object[]): SelectorBranch | SelectorBranch[] {
  if (!selectorBranchHasInterp(c)) {
    return c;
  }
  try {
    return interpBranches(c, frame, e);
  } catch (error) {
    rejectAsyncSelectorInterp(error, where, [c, ...context], e);
    return c;
  }
}

/** The branches interpolated branch `c` resolves to in `frame`, or its resolution's error ({@link plannedBranches}). */
function interpBranches(c: SelectorBranch, frame: Frame, e: Lane): SelectorBranch | SelectorBranch[] {
  const lone = loneInterpBranches(c, frame, e);
  return lone === null
    ? resolveSelectorBranchInterpCopy(c, frame, e)
    : settledSelectorSync(lone, termTokens(selectorBranchTerms(c)[0]!)[0]!).map(text => simpleSelector(text));
}

/**
 * [extend/selector-interp] The extend engine ({@link computeExtends}) reads each rule
 * selector's IR BEFORE the frame walk, so a `@{…}` token (`[data=@{attr-data}]`,
 * `.@{n}`) is unresolved (`text: null` → `''`) at match/emit time — the interp rule
 * neither matches an `:extend()` target nor emits its concrete header. This pre-pass
 * resolves each interp selector to its static text in the SAME lexical frame emit
 * would use (a rule's own selector resolves in its PARENT frame), so both the matcher
 * and the nested-plan header see the concrete selector. It resolves into copies the
 * planner reads ({@link EvalSession.resolvedSelectors}) and never writes the parsed
 * document, which renders again with other values: the same parsed sheet rendered
 * with `@v: 1` and then `@v: 2` gives `.c-1` and then `.c-2`. It mirrors the extend planner's
 * walk EXACTLY (Ruleset + AtRuleBlock only; never a MixinDefinition body — those resolve per call
 * frame, not lexically, and the planner skips them too), so no rule is resolved that the
 * planner would not also see. A resolution throw (an unresolvable interp on a guarded /
 * never-emitted rule) leaves the selector untouched — identical to the pre-pass being
 * absent, never worse than baseline.
 */
function resolveSelectorInterpForExtend(statements: Statement[], frame: Frame, e: Lane): void {
  for (const st of statements) {
    /*
     * The extend planner reads selectors before the normal frame walk.  Replay
     * declaration activation in this cold prepass so live references observe
     * exactly the declarations that have appeared so far; do not substitute a
     * scoped lookup when the live cell has not been activated.
     */
    if (st.type === 'VariableDeclaration') {
      activateVariableDeclaration(st, frame, e);
    } else if (st.type === 'Declaration') {
      /*
       * Selector interpolation is planned before ordinary body emission. Keep a
       * prepass-local property timeline so `$["name"]` observes declarations
       * already encountered in its containing rule, just as normal rendering
       * will, without a text reparse or CST dependency.
       */
      recordPropertyDeclaration(frame, st, frame);
    } else if (st.type === 'Ruleset') {
      const list = st.selector;
      if (list.selectors.some(selectorBranchHasInterp)) {
        const context = [list, st];
        const branches = list.selectors.map(c => plannedBranches(c, frame, e, 'extend pre-pass rule selector', context));
        resolvedSelectorBranchesOf(list, branches, e);

        /*
         * An inline `:extend()` holds its own branch — the parser's object, shared with
         * this list — so the extend reads the resolved branch too, or it extends from
         * the unresolved one, whose IR writes nothing (`@{s}:extend(.z)` wrote `.z, {`).
         */
        for (let index = 0; st.extendInstructions !== undefined && index < branches.length; index++) {
          const c = list.selectors[index]!;
          for (let i = 0; branches[index] !== c && i < st.extendInstructions.length; i++) {
            const inst = st.extendInstructions[i]!;
            if (inst.subject?.selectors[0] === c) {
              resolvedSelectorBranchesOf(inst.subject, [branches[index]!], e);
            }
          }
        }
      }

      /* The rule's body is its `&` ({@link parentSelectorBranches}), as the walk's frame is ({@link activateRuleFrame}). */
      const childFrame = makeFrame(frame, st.rules, collectMixins(st.rules), collectDeclIndex(st.rules), null);
      childFrame.outputOf = st;

      /*
       * The same planner reads extend targets before matching: an inline one is written
       * beside the rule's selector, a body-form one in the body. One that does not read
       * here is left to the walk, which reports it if the rule is ever reached.
       */
      for (const inst of st.extendInstructions ?? []) {
        if (hasInterpTarget(inst)) {
          const context = [inst.target, st];
          const branches = inst.target.selectors.map(c => plannedBranches(c, inst.subject ? frame : childFrame, e, EXTEND_TARGET, context));
          if (branches.some(branch => !Array.isArray(branch) && selectorBranchHasInterp(branch))) {
            (e.s.walkTargets ??= new Set()).add(inst.target);
          } else {
            resolvedSelectorBranchesOf(inst.target, branches, e);
          }
        }
      }
      resolveSelectorInterpForExtend(st.rules, childFrame, e);
    } else if (st.type === 'AtRuleBlock') {
      /*
       * Mirror the planner: an at-rule block does not open a new subject scope for
       * the selector run — recurse with the same frame.
       */
      resolveSelectorInterpForExtend(st.rules, frame, e);
    }
  }
}

/**
 * Collect the target atoms of every `:extend()` in an imported placing body; true
 * when the body places a rule. Those extends run only when the walk reaches them, so
 * their targets are what a hidden `(reference)` rule must stay renderable for (#355).
 */
function collectBodyExtendAtoms(statements: readonly Statement[], atoms: Set<string>): boolean {
  let places = false;
  for (const st of statements) {
    for (let index = 0, held = heldAnonymousMixin(st, 0); held !== null; held = heldAnonymousMixin(st, ++index)) {
      if (held.extendInstructions !== undefined) {
        collectInstructionAtoms(held.extendInstructions, atoms);
        places = true;
      }
      places = collectBodyExtendAtoms(held.rules, atoms) || places;
    }
    if (st.type === 'Ruleset') {
      places = true;
      if (st.extendInstructions?.length) {
        collectInstructionAtoms(st.extendInstructions, atoms);
      }
      collectBodyExtendAtoms(st.rules, atoms);
    } else if (st.type === 'AtRuleBlock') {
      if (st.extendInstructions !== undefined) {
        collectInstructionAtoms(st.extendInstructions, atoms);
        places = true;
      }
      places = collectBodyExtendAtoms(st.rules, atoms) || places;
    } else if (st.type === 'StyleImport' || st.type === 'MixinCall' || st.type === 'Apply') {
      places = true;
    } else {
      /* A definition's body-form extend is applied, by the walk, wherever it is called. */
      const extend = walkAppliedExtends(st);
      if (extend !== undefined) {
        collectInstructionAtoms(extend, atoms);
        places = true;
      }
      for (let index = 0, body = placingBody(st, 0); body !== null; body = placingBody(st, ++index)) {
        places = collectBodyExtendAtoms(body, atoms) || places;
      }
    }
  }
  return places;
}

/*
 * The plan overlay of a document the import planner bypasses. Every overlay literal
 * names `subjects`, `instructions`, `bubbles`, `atRuleScopes` in that order, so the
 * planner reads them through as few hidden classes as there are overlay kinds.
 */
const NO_PLAN_BUBBLES: readonly PlanBubble[] = [];

/** The import preflight's mutable {@link PlanOverlay}. */
interface ImportPlanOverlay {
  subjects: PlanSubject[];
  instructions: PlanInstruction[];
  bubbles: PlanBubble[];
  atRuleScopes: AtRuleScopes;

  /** The ONE boundary of each composed module, by module identity (ledger X14). */
  moduleBoundaries: Map<string, ExtendBoundary>;

  /** The render placement of each `(reference)` or `(multiple)` import. */
  importPlacements: ImportPlacements | null;

  /** Target atoms of the extends in imported placing bodies. */
  dynamicTargetAtoms: Set<string> | null;

  /** Hidden `(reference)` rules whose body holds an `@import` the walk places. */
  importingRules: Set<Ruleset> | null;
}

/**
 * The render placement the import planner gave each `(reference)` or `(multiple)` import
 * — its token, and for a `(reference)` sheet its extend boundary — keyed by the placement
 * the import statement is reached in, then by the statement. A statement inside a sheet
 * imported `(multiple)` twice is reached once per copy, and each copy is its own
 * placement (#359). The render walk reads it with the placement it is emitting.
 */
type ImportPlacements = Map<object | undefined, Map<StyleImport, ImportPlacement>>;

interface ImportPlacement {
  token: object;
  boundary: ExtendBoundary | null;
}

/**
 * The ONE extend boundary of the module identity `key`, recording `composer` as a
 * sheet it is loaded from: a module composed by two sheets is reached by the extends
 * of both, whichever loaded it first (ledger X14). A module with no identity gets a
 * boundary per composition.
 */
function composedModuleBoundary(
  boundaries: Map<string, ExtendBoundary>,
  key: string | undefined,
  composer: ExtendBoundary | null
): ExtendBoundary {
  let boundary = key === undefined ? undefined : boundaries.get(key);
  if (boundary === undefined) {
    boundary = { parents: [composer] };
    if (key !== undefined) {
      boundaries.set(key, boundary);
    }
  } else if (!boundary.parents.includes(composer)) {
    boundary.parents.push(composer);
  }
  return boundary;
}

/**
 * [extend/dynamic] Pre-walk STATIC extend preflight for a loaded imported document.
 * It records the imported document's STATICALLY-placed subjects and `:extend()`
 * instructions into the shared overlay using selector SHAPES only (`levelFromSelectorList`
 * / `branchFromSelector`) — never re-driving evaluation. Placing bodies (see
 * {@link placingBody}) are left to the walk-time dynamic recorder (a placement the
 * static preflight cannot resolve); one that places a rule flags
 * `e.importedWalkPlacement` so that recorder runs. This is the imported-document
 * analogue of `collectPlan`, not a second evaluation pass. `placement` is the import
 * placement the facts belong to (undefined for the static placement).
 */
function planImportedStaticExtend(
  statements: readonly Statement[],
  e: Emit,
  overlay: ImportPlanOverlay,
  path: Level[],
  scope: number[],
  parent: PlanSubject | null,
  hidden: boolean,
  boundary: ExtendBoundary | null,
  referenceAtRule: PlanReferenceAtRule | null,
  placement: object | undefined
): void {
  for (const statement of statements) {
    /*
     * The graph has an extend (this planner runs only then), so a body-form extend the
     * walk applies where its body lands — a definition's, an at-rule block's, a detached
     * ruleset's (ledgers X16, X19) — arms the walk recorder, and its targets are targets.
     */
    const applied = walkAppliedExtends(statement);
    if (applied !== undefined) {
      collectInstructionAtoms(applied, overlay.dynamicTargetAtoms ??= new Set());
      e.importedWalkPlacement = true;
    }
    for (let index = 0, held = heldAnonymousMixin(statement, 0); held !== null; held = heldAnonymousMixin(statement, ++index)) {
      if (held.extendInstructions !== undefined) {
        collectInstructionAtoms(held.extendInstructions, overlay.dynamicTargetAtoms ??= new Set());
        e.importedWalkPlacement = true;
      }
      if (collectBodyExtendAtoms(held.rules, overlay.dynamicTargetAtoms ??= new Set())) {
        e.importedWalkPlacement = true;
      }
    }
    if (statement.type === 'Ruleset' && plannedSelectorList(statement.selector, e).selectors.some(selectorBranchHasInterp)) {
      /*
       * A selector the planner could not resolve (see `planImported`) resolves only in
       * the frame the walk emits it in, so the rule and every rule nested in it are left
       * to the walk recorder, which reads the walk's one resolution of it (ledger X7 as
       * amended 2026-10-05).
       */
      e.importedWalkPlacement = true;
      collectBodyExtendAtoms([statement], overlay.dynamicTargetAtoms ??= new Set());
    } else if (statement.type === 'Ruleset') {
      const own = selectorLevel(plannedSelectorList(statement.selector, e));
      const rulePath = [...path, own];
      const subject: PlanSubject = {
        rule: statement, path: rulePath, scope, ownLocal: own, parent,
        mayMatch: false, hidden, boundary, referenceAtRule, placement
      };
      overlay.subjects.push(subject);
      (e.importedStaticExtendRules ??= new Set()).add(statement);
      if (statement.extendInstructions) {
        for (const inst of statement.extendInstructions) {
          const extenderPath = inst.subject
            ? [...path, selectorLevel(plannedSelectorList(inst.subject, e))]
            : rulePath;
          if (e.s.walkTargets?.has(inst.target) === true) {
            continue;
          }
          for (const target of selectorLevel(plannedSelectorList(inst.target, e))) {
            overlay.instructions.push({
              target, partial: inst.partial, extenderPath, scope,
              order: overlay.instructions.length, extenderHidden: hidden,
              boundary
            });
          }
        }
      }
      planImportedStaticExtend(statement.rules, e, overlay, rulePath, scope, subject, hidden, boundary, referenceAtRule, placement);
    } else if (statement.type === 'AtRuleBlock') {
      const owner = hidden
        ? { node: statement, parent: referenceAtRule, placement }
        : referenceAtRule;
      const inner = atRuleScope(scope, statement, overlay.atRuleScopes);
      if (parent !== null) {
        overlay.bubbles.push({ atRule: statement, subject: parent, scope: inner });
      }
      planImportedStaticExtend(statement.rules, e, overlay, path, inner, parent, hidden, boundary, owner, placement);
    } else if (statement.type === 'StyleImport') {
      /*
       * An import inside a ruleset lands where the walk places it (see ExtendClass).
       * A hidden ruleset must then still run its body, or the walk never reaches it.
       */
      if (parent !== null) {
        e.importedWalkPlacement = true;
        if (hidden) {
          (overlay.importingRules ??= new Set()).add(parent.rule);
        }
      }
    } else if (statement.type === 'MixinCall' || statement.type === 'Apply') {
      /* A call or `$apply` places its callee's rules where it lands (see ExtendClass). */
      e.importedWalkPlacement = true;
    } else {
      /* A placing body that places a rule arms the walk recorder: that rule is a target. */
      for (let index = 0, body = placingBody(statement, 0); body !== null; body = placingBody(statement, ++index)) {
        if (collectBodyExtendAtoms(body, overlay.dynamicTargetAtoms ??= new Set())) {
          e.importedWalkPlacement = true;
        }
      }
    }
  }
}

const NO_AT_RULES: readonly AtRuleBlock[] = [];

/**
 * Whether the import planner's walk reaches an `@import`/`@use`: at document level or
 * inside an at-rule block (where `@import "x" screen;` lands), the same statements
 * {@link planImportedFacts}'s `visit` descends into.
 */
function bodyHasPlannedImport(statements: readonly Statement[]): boolean {
  for (const statement of statements) {
    if (statement.type === 'StyleImport' || statement.type === 'ModuleImport') {
      return true;
    }
    if (statement.type === 'AtRuleBlock' && bodyHasPlannedImport(statement.rules)) {
      return true;
    }
  }
  return false;
}

/**
 * Build the one pre-render view of the typed import graph. It loads through the
 * existing Context capability, keeps import-once identity locally, activates
 * variables in source order, contributes canonical Ruleset identities to extend
 * planning, and optionally carries document-root CSS terminals to the output
 * prelude. Less document execution remains on the later lexical render walk;
 * this is never a reparse, tree bridge, or second import traversal.
 */
type ImportPlannerInput = {
  root: Stylesheet;
  overlay: PlanOverlay;

  /** The planner's own overlay (`overlay` itself), null when it planned nothing. */
  imports: ImportPlanOverlay | null;

  /** The root document's extend surface, classified once for the planner and the render. */
  extendClass: ExtendClass;

  /**
   * `undefined` means this planner invocation did not own CSS-import placement;
   * its order is final document order.
   */
  cssImports: CssImportOrder | undefined;
};

const IMPORT_PLAN_PREPARE = 0;
const IMPORT_PLAN_RENDER_EXPLICIT = 1;
const IMPORT_PLAN_RENDER_CONTEXT = 2;
type ImportPlanMode = typeof IMPORT_PLAN_PREPARE
  | typeof IMPORT_PLAN_RENDER_EXPLICIT
  | typeof IMPORT_PLAN_RENDER_CONTEXT;

function planImportedFacts(
  root: Stylesheet,
  frame: Frame,
  e: Emit,
  importDocument: SerializeOptions['importDocument'] | undefined,
  mode: ImportPlanMode,
  prepublishFrame: Frame | null = null
): MaybePromise<ImportPlannerInput> {
  recordAstExtendProfile?.('astExtend.preflight.calls');
  const deferUnreadyImports = mode === IMPORT_PLAN_PREPARE;
  const collectCssImports = mode === IMPORT_PLAN_RENDER_CONTEXT;

  /*
   * A Context-owned import route is already MaybePromise at the document boundary,
   * so it may discover an imported-only extend. Direct AST consumers preserve the
   * historical synchronous no-extend import path.
   * A Context alone must not promote a document with neither imports nor
   * extends into the async planner path. The Context remains available to
   * synchronous callable-body ownership, while actual import/extend facts opt
   * into planning.
   */
  const extendClass = documentExtendClass(root);

  /*
   * A sheet the walk places through an interpolated path may carry the graph's only
   * extend, and no pre-walk load can address it: the walk records what it places.
   */
  if (extendClass.placesUnaddressedImport && mode !== IMPORT_PLAN_PREPARE) {
    e.importedWalkPlacement = true;
  }
  const plansImports = e.s.context?.options.processImports !== false && importDocument !== undefined;
  const probesPlacedImports = mode !== IMPORT_PLAN_PREPARE && extendClass.placedImports !== null && !extendClass.dynamic;
  if (!plansImports || (!extendClass.static && !probesPlacedImports && !bodyHasPlannedImport(root.rules))) {
    recordAstExtendProfile?.('astExtend.preflight.noFeatureBypasses');
    return {
      root,
      overlay: {
        subjects: [],
        instructions: [],
        bubbles: NO_PLAN_BUBBLES,
        atRuleScopes: null
      },
      imports: null,
      extendClass,
      cssImports: undefined
    };
  }

  /* Each document loaded once, by identity: true when an `@import` loaded it, false a `@compose`. */
  const seen = new Map<string, boolean>();

  /*
   * The sheets each scope's `@import`s placed ({@link importIsNoOp}), a scope keyed by its
   * at-rule block, or by the document root the walk began at. The planner never walks into
   * a ruleset, and no import it plans shares a ruleset's scope.
   */
  const placed = new Map<object | string, Map<string, boolean>>();

  /* The sheets the imports enclosing the walk's position are placing ({@link importIsNoOp}). */
  const expanding = new Set<string>();
  const overlay: ImportPlanOverlay = {
    subjects: [],
    instructions: [],
    bubbles: [],
    atRuleScopes: new Map(),
    moduleBoundaries: new Map(),
    importPlacements: null,
    dynamicTargetAtoms: null,
    importingRules: null
  };

  /*
   * Extend matching is graph-wide (EXTEND-SEMANTICS §6): once ANY document in the
   * import graph carries an `:extend()` — statically placed or in a loop/mixin body —
   * every imported document's statically-placed rules are potential targets. The root
   * seeds the flag; an imported document visited before the first extend-bearing one
   * waits in `pendingPlans` and is planned, in visit order, when that extend appears.
   * A graph with no extend plans nothing. The prepare pass only loads documents and
   * discards its overlay, so it plans nothing either.
   */
  const plansExtend = !deferUnreadyImports;
  let graphHasExtend = extendClass.static || extendClass.dynamic;
  let pendingPlans: Array<() => void> | null = null;
  const planImported = (
    rules: Statement[],
    reference: boolean,
    atRules: readonly AtRuleBlock[],
    boundary: ExtendBoundary | null,
    placement: object | undefined,
    importer: Frame
  ): void => {
    recordAstExtendProfile?.('astExtend.preflight.importsFeatureBearing');
    let scope = EMPTY_SCOPE;
    for (const atRule of atRules) {
      scope = atRuleScope(scope, atRule, overlay.atRuleScopes);
    }

    /*
     * An interpolated rule selector is resolved before it is planned, as the root's are
     * (ledger X7 as amended): in the sheet's own frame under its importer's, which is
     * where the walk resolves it, into a copy the planner reads, so the parsed sheet a
     * second placement or render reads is untouched ({@link EvalSession.resolvedSelectors}).
     */
    if (bodyHasInterpRule(rules)) {
      resolveSelectorInterpForExtend(rules, makeFrame(importer, rules, collectMixins(rules), collectDeclIndex(rules), null), e);
    }
    planImportedStaticExtend(rules, e, overlay, [], scope, null, reference, boundary, null, placement);
  };

  const order = new CssImportOrder();
  const visit = async (
    statements: readonly Statement[],
    scope: Frame,
    cssPlan: CssImportPlan | null,
    withinDocument: NonNullable<ImportDocumentTree['withinDocument']> | null,
    multipleImportDepth: boolean,

    /*
     * The at-rule blocks enclosing `statements`, outermost first, across import
     * boundaries — an imported document inherits its import site's. They give the
     * document's rules their extend scope (EXTEND-SEMANTICS §8).
     */
    atRules: readonly AtRuleBlock[],
    publishFrame: Frame | null,

    /*
     * [import-fold] Source-fold position, RELATIVE TO `publishFrame`, of the
     * root-level `@import` this walk descends from. `null` at the document being
     * served, where `statements` IS `publishFrame`'s body and the loop index below
     * is the site.
     */
    publishRank: SourceRank | null = null,

    /*
     * [import-fold] Position of `statements` within `scope`'s own body — `[]` when
     * `statements` IS that body (a document root), `null` when it is not addressable
     * there (an at-rule block walked with the enclosing scope). An import's site is
     * this prefix plus its loop index, so no import ever scans the body for itself.
     */
    rank: SourceRank | null = null,

    /*
     * The extend boundary of the sheet being walked: null in the root document's
     * graph, else the innermost `@compose`d module or `(reference)` sheet it was
     * loaded from (ledger X14).
     */
    boundary: ExtendBoundary | null = null,

    /*
     * Whether the sheet being walked is inside a `(reference)` import, and the render
     * placement its rules land in (undefined for the static placement). A sheet a
     * `(reference)` sheet imports is hidden too, and shares its placement.
     */
    hidden = false,
    placement: object | undefined = undefined,

    /*
     * The import-once output context of `statements` ({@link importIsNoOp}): the root,
     * `''`, and each at-rule block's prelude after it, as {@link importContextKey} writes
     * it; a composed module's root is its own.
     */
    importScope: object | string = ''
  ): Promise<void> => {
    const deferred: StyleImport[] = [];
    const deferredSites: number[] = [];
    const deferredPlaces: CssImport[][] = [];
    const cssImportKeys: string[] = [];
    const visitImport = async (st: StyleImport, importCssPlan: CssImportPlan | null, at: number): Promise<void> => {
      /* A `@compose` is written at the top level of a stylesheet ({@link composeNotTopLevel}). */
      if (st.mode === 'compose' && importScope !== '' && typeof importScope === 'string') {
        throw composeNotTopLevel(st, e.s);
      }
      recordAstExtendProfile?.('astExtend.preflight.importsVisited');
      const options = importRequestOptions(st.options);
      const specifier = importSpecifier(st, scope, e);
      if (importHasOption(options, 'inline')) {
        return;
      }
      recordAstExtendProfile?.('astExtend.preflight.importsLoadable');
      const request: ImportDocumentRequest = { node: st, specifier, options };
      const reference = importHasOption(options, 'reference');
      const prepared = e.plannedImportDocuments?.get(st);
      const loaded = prepared === undefined ? await importDocument(request) : prepared.loaded;
      if (prepared === undefined) {
        e.plannedImportDocuments?.set(st, { request, loaded });
      }
      if (loaded === undefined && importCssPlan !== null) {
        order.take(st, importCssPlan);
      }
      if (loaded === undefined || 'inline' in loaded || loaded.document === null) {
        return;
      }
      recordAstExtendProfile?.('astExtend.preflight.importsLoaded');

      /*
       * A compose that is a direct member of a publication frame's body — the
       * document's, or a module's activated here — activates now and binds its
       * namespace there (ruling J6c); its own body is then walked as that
       * activation's, so the facts of the `@import`s directly in it are
       * published early into the activation as N10 publishes the document's.
       */
      const activation = st.mode === 'compose' && publishFrame !== null && publishRank === null && rank !== null
        ? activateComposeEdge(st, loaded.key, loaded.document.rules, specifier, publishFrame, e, [...rank, at], true)
        : undefined;
      if (activation !== undefined) {
        (e.composeActivations ??= new Map()).set(st, activation);
      }

      /*
       * `@compose` is isolated and non-transitive: its facts are NOT spliced into
       * the importer (the render path's `publishComposedModule` owns the namespace
       * binding / `as *` merge), and its body walks in an isolated frame so nested
       * `@compose`/`@import` never leak up. `@import` keeps splicing its direct
       * facts into the importing frame before its body is walked.
       */
      const isCompose = st.mode === 'compose';
      const once = !multipleImportDepth && importsOnce(options);

      /* A plain import of a sheet one placed in another scope already: a copy of its own. */
      let again = false;
      if (isCompose) {
        if (once && loaded.key !== undefined) {
          if (seen.has(loaded.key)) {
            /* A module composed again is still loaded from this sheet too (ledger X14). */
            if (plansExtend) {
              composedModuleBoundary(overlay.moduleBoundaries, loaded.key, boundary);
            }
            return;
          }
          seen.set(loaded.key, false);
        }
      } else if (loaded.key !== undefined) {
        if (importCycles(expanding, loaded.key, options)) {
          throw ERR.importCycle({ node: st, ...callSiteLocation(st, e.s), meta: { specifier } });
        }
        if ((once && seen.get(loaded.key) === false) || importIsNoOp(placed, expanding, importScope, loaded.key, st, options, multipleImportDepth)) {
          return;
        }
        if (once) {
          again = seen.get(loaded.key) === true;
          seen.set(loaded.key, true);
        }
      }

      /*
       * [import-fold] Where this `@import` sits in each frame it publishes into —
       * from the loop index (`at`), never a scan. `scope` owns the document being
       * walked, so `rank` + `at` is the site. `publishFrame` is the ROOT render
       * frame throughout the walk and its body is `statements` only at the document
       * root (`publishRank === null`, where the site is the same); a nested import
       * instead EXTENDS the site of the root-level import that reached it, rather
       * than pretending to be one of the root's own statements.
       */
      const site = rank === null ? null : [...rank, at];
      const publishSite = publishRank === null
        ? site
        : site === null ? publishRank : [...publishRank, ...site];
      if (!isCompose) {
        await publishImportedDocumentFacts(loaded.document.rules, scope, e, false, site);

        /*
         * The document's facts are claimed render-wide, so a document reached
         * twice publishes once. A module activation is its own frame: it claims
         * the import, and publishes every fact of it, for that frame alone.
         */
        const intoDocument = publishFrame === prepublishFrame;
        if (publishFrame !== null
          && (intoDocument ? claimPrepublishedImportFact(e, st) : claimModulePrepublishedImport(e, publishFrame, st))) {
          await publishImportedDocumentFacts(loaded.document.rules, publishFrame, e, intoDocument, publishSite);
        }
      }
      const childFrame = makeFrame(isCompose ? null : scope, loaded.document.rules, collectMixins(loaded.document.rules), collectDeclIndex(loaded.document.rules), null);

      /*
       * A composed module's extends reach only the module and what it loads; a
       * `(reference)` sheet's stay inside that sheet. Plain imports share their
       * importer's boundary. A `(reference)` or `(multiple)` import is its own render
       * placement, so its copies of the sheet's rules project apart from every other
       * copy (#359), and so is a plain import of a sheet one placed in another scope
       * already (ledger J14 as amended); any other plain import shares its importer's
       * placement.
       */
      const sheetHidden = hidden || reference;
      let sheetBoundary = boundary;
      let sheetPlacement = placement;
      if (plansExtend) {
        if (isCompose) {
          sheetBoundary = composedModuleBoundary(overlay.moduleBoundaries, loaded.key, boundary);
        }
        if (reference) {
          sheetBoundary = { parents: [sheetBoundary] };
        }
        if (reference || again || importHasOption(options, 'multiple')) {
          sheetPlacement = {};
          const placements = overlay.importPlacements ??= new Map();
          let byStatement = placements.get(placement);
          if (byStatement === undefined) {
            byStatement = new Map();
            placements.set(placement, byStatement);
          }
          byStatement.set(st, { token: sheetPlacement, boundary: reference ? sheetBoundary : null });
        }
      }

      /*
       * The imported document's STATICALLY-placed Rulesets are recorded from selector
       * SHAPES (never re-evaluated). Its placing bodies are DYNAMIC placements the
       * static preflight cannot resolve — the ONE render walk records those (ledger X12).
       */
      if (plansExtend) {
        if (!graphHasExtend && bodyMayPlanExtend(loaded.document.rules)) {
          graphHasExtend = true;
          if (pendingPlans !== null) {
            for (const plan of pendingPlans) {
              plan();
            }
            pendingPlans = null;
          }
        }
        if (graphHasExtend) {
          planImported(loaded.document.rules, sheetHidden, atRules, sheetBoundary, sheetPlacement, scope);
        } else {
          const rules = loaded.document.rules;
          (pendingPlans ??= []).push(() => planImported(rules, sheetHidden, atRules, sheetBoundary, sheetPlacement, scope));
        }
      }
      const collect = async (): Promise<void> => {
        /*
         * A plain import placed on the document's top-level chain (no at-rule,
         * reference import or module above it) is evaluated for certain, and so
         * is a `@plugin` at its top level: one the sandbox runs moves the render
         * there now (rerouteForPlacedPlugins).
         */
        await rerouteForPlacedPlugins(e.s.context?.opts.scriptSandbox !== undefined && !isCompose && !reference && !hidden && importScope === '' ? loaded.document!.rules : null, e.s.context).then(() => visit(
          loaded.document!.rules,
          childFrame,
          reference ? null : importCssPlan,
          loaded.withinDocument ?? withinDocument,
          multipleImportDepth || importHasOption(options, 'multiple'),
          atRules,
          isCompose ? activation?.frame ?? null : publishFrame,
          isCompose ? null : publishSite,

          /* the imported document's own body: an import in it addresses by index */
          [],
          sheetBoundary,
          sheetHidden,
          sheetPlacement,

          /* An imported sheet's root is its importer's scope; a composed module is its own. */
          isCompose ? childFrame : importScope
        ));
      };
      const key = isCompose || loaded.key === undefined || expanding.has(loaded.key) ? undefined : loaded.key;
      if (key !== undefined) {
        expanding.add(key);
      }
      try {
        await inDocument(e, loaded.withinDocument, collect);
      } finally {
        if (key !== undefined) {
          expanding.delete(key);
        }
      }
    };
    for (let at = 0; at < statements.length; at++) {
      const st = statements[at]!;
      if (cssPlan !== null) {
        order.read(st, cssPlan, cssImportKeys);
      }
      if (st.type === 'VariableDeclaration' || (st.type === 'VariableExpose' && atRules.length === 0 && publishFrame !== null && !hidden)) {
        /* [A20] A top-level sheet's `@expose` binds where its facts publish, before any output reads it; a `(reference)` sheet's does nothing. */
        activateVariableDeclaration(st, st.type === 'VariableDeclaration' ? scope : publishFrame ?? scope, e, statements);
      } else if (st.type === 'StyleImport') {
        try {
          await visitImport(st, cssPlan, at).then(() => e.composeActivations?.get(st)?.publishStar());
        } catch (error) {
          if (!(error instanceof ImportPathNotReady)) {
            throw error;
          }
          deferred.push(st);
          deferredSites.push(at);
          deferredPlaces.push([]);
          cssPlan?.push(deferredPlaces[deferredPlaces.length - 1]!);
        }
      } else if (st.type === 'ModuleImport' && e.s.context) {
        const { module } = await e.s.context.getModule(st.path.value).catch(moduleLoadFailed(st, e));
        e.s.plannedModuleImports?.set(st, module);
        bindModuleImport(st, module, scope, e);
      } else if (st.type === 'AtRuleBlock') {
        /*
         * [import-fold] An at-rule body is a scope of its own, so its imports publish
         * nothing here (`rank: null`: a statement index in it is no position in the
         * enclosing body). The block Less writes for `@import "lib" screen;` is not one
         * (ledger A10): that import publishes where it is written.
         */
        const context = typeof importScope === 'string' && bodyHasPlannedImport(st.rules)
          ? importScope + '\n' + st.name + ' ' + await atRulePreludeBytes(st, scope, e)
          : st;
        const wrapped = wrappedImport(st);
        await visit(st.rules, scope, null, withinDocument, multipleImportDepth, plansExtend ? [...atRules, st] : atRules,
          ...wrapped === null ? [null, null, null] as const : [publishFrame, publishRank, rank && [...rank, at]] as const,
          boundary, hidden, placement, context);
        if (wrapped !== null && cssPlan !== null) {
          order.takeWrapped(st, wrapped, cssPlan, e.plannedImportDocuments?.get(wrapped));
        }
      }
    }
    for (let index = 0; index < deferred.length; index++) {
      const pending = deferred[index]!;
      const plan: CssImportPlan | null = cssPlan && [];
      try {
        await visitImport(pending, plan, deferredSites[index]!).then(() => e.composeActivations?.get(pending)?.publishStar());
        deferredPlaces[index]!.push(...plan?.flat() ?? []);
      } catch (error) {
        if (error instanceof ImportPathNotReady) {
          if (deferUnreadyImports) {
            return;
          }
          throw error.cause;
        }
        throw error;
      }
    }
  };

  /*
   * A sheet the walk places inside a ruleset is never planned, but an extend in it still
   * needs the walk recorder armed before the first target is written. When nothing else
   * in the graph extends, load each statically addressed one now (the walk reuses the
   * loaded document) and look for an extend.
   */
  const probePlacedImports = async (): Promise<void> => {
    for (const st of extendClass.placedImports ?? []) {
      if (graphHasExtend) {
        return;
      }
      const options = importRequestOptions(st.options);
      if (importHasOption(options, 'inline')) {
        continue;
      }
      const request: ImportDocumentRequest = { node: st, specifier: importSpecifier(st, frame, e), options };
      const prepared = e.plannedImportDocuments?.get(st);
      const loaded = prepared === undefined ? await importDocument(request) : prepared.loaded;
      if (prepared === undefined) {
        e.plannedImportDocuments?.set(st, { request, loaded });
      }
      if (loaded !== undefined && !('inline' in loaded) && loaded.document !== null && bodyMayPlanExtend(loaded.document.rules)) {
        graphHasExtend = true;
        e.importedWalkPlacement = true;
        for (const plan of pendingPlans ?? []) {
          plan();
        }
        pendingPlans = null;
      }
    }
  };
  return visit(root.rules, frame, collectCssImports ? order.plan : null, null, false, NO_AT_RULES, prepublishFrame, null, []).then(async () => {
    if (plansExtend && !graphHasExtend && probesPlacedImports) {
      await probePlacedImports();
    }
    return { root, overlay, imports: overlay, extendClass, cssImports: collectCssImports ? order : undefined };
  });
}

export type PrepareStaticImportsOptions = Pick<
  SerializeOptions,
  'context' | 'evaluator' | 'modes' | 'trivia' | 'optional' | 'collapseNesting' | 'compress' | 'importDocument' | 'pluginHost' | 'io'
>;

/**
 * The one constructor of a render session. Every field is initialized here, in
 * one order, so the sessions of {@link serialize} and {@link prepareStaticImports}
 * share one hidden class (docs/perf/V8-ARCHITECTURE.md invariant 1). `entry`
 * holds the fields the two entry paths set differently.
 *
 * The starting eval policy (`modes`, `policy`, `allowCallerScope`) is explicit `modes`
 * for a context-free consumer (never switched; `policy` undefined), else the active
 * document's resolved policy, which {@link withPolicy} follows across documents.
 */
function createRenderSession(
  root: Stylesheet,
  options: PrepareStaticImportsOptions | undefined,
  importDocument: SerializeOptions['importDocument'],
  rootFns: ReadonlyMap<string, Fn> | null,
  entry: Pick<Emit, 'positions' | 'plannedImportDocuments'> & Pick<EvalSession, 'plannedModuleImports' | 'pendingPlannedModuleImports' | 'preparedImportsOwnedByCaller' | 'exports'>
): Emit {
  const compress = options?.compress ?? false;
  const policy = options?.modes === undefined ? options?.context?.options : undefined;
  const e: Emit = {
    s: {
      context: options?.context,
      hiddenFrom: 0, hiddenTo: 0, hiddenOuter: null,
      hiddenCell: null, reading: { skips: 0, value: null, frame: null }, readId: nextReadId(), importantMarks: 0,
      locating: options?.context,
      trivia: options?.trivia ?? triviaMapOf(root) ?? options?.context?.opts.trivia,
      pseudoElementLists: new Map(), // [nesting] parents ending with a pseudo-element
      placeholderLists: new Set(), // parents no element matches
      resolvedSelectors: new Map(), // [extend/selector-interp] the pre-pass's resolved lists
      resolvedUnits: new Map(),
      walkTargets: null,
      propNames: new Set(), // [property-interp] interpolated-name re-entrancy guard
      scopedFunctionNames: scopedFunctionNames(rootFns), // absent idle ⇒ fn-dispatch walk skipped
      lambdaFunctionNames: new Set(), // [lambda-fn] empty idle ⇒ user-`@function` lookup skipped
      importsPlugin: false,
      fnScopeVersion: 0,
      io: options?.io, // [io] per-render file-read capability for the IO built-ins
      moduleFns: undefined,
      moduleReferenceValues: undefined,
      namespaceImports: undefined,
      missedStep: undefined,
      plannedModuleImports: entry.plannedModuleImports,
      pendingPlannedModuleImports: entry.pendingPlannedModuleImports,
      preparedImportsOwnedByCaller: entry.preparedImportsOwnedByCaller,
      pluginRawBindings: null,
      mixinUrlBindings: null,
      forwardedFrames: null,
      mixinValueBindings: null,
      compressedBindings: options?.compress === true ? new WeakMap() : undefined,
      snapshotValues: new WeakMap(),
      argumentSyntax: undefined,
      invalidArguments: new Map(),
      nestedPropertyOwners: undefined,
      exports: entry.exports
    },
    ev: options?.evaluator ?? options?.context?.evaluator ?? null, // typed value evaluator
    modes: policy === undefined ? { ...(options?.modes ?? DEFAULT_MODES), compress } : modesOf(policy, compress),
    policy,
    allowCallerScope: policy === undefined
      ? options?.context?.options.allowCallerScope ?? options?.modes?.allowCallerScope ?? false // [R16] legacy caller-read, default hermetic
      : policy.allowCallerScope,
    compress, // [compress] minified output
    pluginHost: options?.pluginHost, // [plugin/P2] injected plugin runtime for scope-local `@plugin`
    writtenFrom: undefined, // set only on an F5 call's written lane
    reached: false, // [paren-group] inside a value a reference reached
    readAt: undefined,
    excluded: noExclusions(), // [resolver] per-declaration cycle guard
    optional: options?.optional ?? false, // [resolver] strict (default) vs optional miss
    calcDepth: 0,
    parenFrames: undefined,
    exprBoundary: false,
    keepsMath: false,
    tested: false,
    channels: undefined,
    importantSink: undefined,
    elideSink: undefined,
    mergeImportant: undefined,
    defaultFn: undefined,
    checks: undefined,
    checksFrame: null,
    chunks: [],
    positions: entry.positions,
    pending: [], // async patches
    drops: [], // [null] declarations that may still elide on the async lane
    depth: 0, // [atrule]
    collapse: options?.collapseNesting !== false, // [nested/R0] default = flatten
    collapseMode: options?.collapseNesting === 'compact' ? 'compact' : 'native', // [nested] unguarded vs specificity-guarded fold
    extends: null, // [extend] computed by serialize() after the selector-interp pre-pass
    dynamicExtend: null,
    importedStaticExtendRules: null,
    importedWalkPlacement: false,
    importPlacements: null,
    importPlacement: undefined,
    hoistMode: false, // [extend]
    lastBlock: { parentKey: null, header: '', depth: -1, endChunks: -1, droppedSemi: false, extent: null }, // [adjacent-merge]
    loadedImports: null,
    importScopes: null,
    importsExpanding: null,
    splitBlocks: null,
    splitSlots: null,
    openBlocks: null,
    openCount: 0,
    extendedContexts: null,
    shownContexts: null,
    moduleActivations: null,
    composeActivations: null,
    prepublishedModuleImports: null,
    sheetHolders: null,
    moduleConfigs: null,
    multipleImportDepth: 0,
    referenceImportDepth: 0,
    reservedRules: 0,
    atRuleBodyDepth: 0,
    importDocument,
    plannedImportDocuments: entry.plannedImportDocuments,
    prepublishedImportFacts: null,
    hoistedCssImports: null,
    emittedBlockTrivia: new EmittedTrivia(),
    charset: null,
    pendingLeafBlockComments: null,
    pendingLeafBlockCommentOwner: null
  };
  return e;
}

export const prepareStaticImports = (root: Stylesheet, options?: PrepareStaticImportsOptions): MaybePromise<PreparedImports> =>
  inRender(() => prepareImports(root, options));

/** {@link prepareStaticImports}, which runs it as one render ({@link inRender}). */
function prepareImports(root: Stylesheet, options?: PrepareStaticImportsOptions): MaybePromise<PreparedImports> {
  const pluginHost = options?.pluginHost;
  const importDocument = options?.importDocument ?? (options?.context ? importThroughContext(options.context) : undefined);
  const rootFns = globalScopedFns(pluginHost);
  const documents = new WeakMap<StyleImport, PlannedImportDocument>();
  const modules = new Map<ModuleImport, PreparedModule>();
  const e = createRenderSession(root, options, importDocument, rootFns, {
    positions: null,
    plannedImportDocuments: documents,
    plannedModuleImports: modules,
    pendingPlannedModuleImports: undefined,
    preparedImportsOwnedByCaller: false,
    exports: exposedState()
  });
  const rootFrame = makeRenderRootFrame(root, rootFns, e);
  const plannerRootFrame = makeRootFrame(root, rootFns, e);
  const prepare = activateBodyDependencies(root.rules, rootFrame, e, false);
  const plan = (): MaybePromise<PreparedImports> => {
    if (!importDocument) {
      return makePreparedImports(documents, modules);
    }
    const planned = planImportedFacts(root, plannerRootFrame, e, importDocument, IMPORT_PLAN_PREPARE);
    return mapMaybe(planned, () => makePreparedImports(documents, modules));
  };
  return mapMaybe(prepare, plan);
}

/**
 * A fresh root frame for `root`, with its own indexes (publication mutates them,
 * so a render's root and planner frames never share one) and the render's
 * root-global scoped functions, when it has any.
 */
function makeRootFrame(root: Stylesheet, rootFns: Map<string, Fn> | null, e: Emit): Frame {
  const frame = makeFrame(null, root.rules, collectMixins(root.rules), collectDeclIndex(root.rules), null);
  if (rootFns) {
    activationOf(frame).fns = rootFns;
    frame.fnScope = frame;
    frame.fnScopeVersion = e.s.fnScopeVersion;
  }
  return frame;
}

/** The rendered root frame: {@link makeRootFrame}, owned by the context's current source, in the root import context. */
function makeRenderRootFrame(root: Stylesheet, rootFns: Map<string, Fn> | null, e: Emit): Frame {
  const frame = makeRootFrame(root, rootFns, e);
  frame.sourceOwner = e.s.context?.currentSourceOwner?.() ?? null;
  frame.importContext = '';
  return frame;
}

export const serialize = (root: Stylesheet, options?: SerializeOptions): SerializeReturn =>
  inRender(() => compileHoldingMixed(options?.context, hold => serializeHolding(root, options, hold)));

/** {@link serialize}, its exports' state held in `hold` ({@link compileHoldingMixed}, ledger A22). */
function serializeHolding(root: Stylesheet, options: SerializeOptions | undefined, hold: ExportHold): SerializeReturn {
  const importDocument = options?.importDocument ?? (options?.context ? importThroughContext(options.context) : undefined);
  const rootFns = globalScopedFns(options?.pluginHost);
  const preparedModulePlan = options?.preparedImports === undefined
    ? null
    : preparedModules(options.preparedImports);
  const e = createRenderSession(root, options, importDocument, rootFns, {
    positions: options?.trackPositions ? [] : null,
    plannedImportDocuments: options?.preparedImports === undefined
      ? (importDocument ? new WeakMap() : null)
      : preparedImportDocuments(options.preparedImports),
    plannedModuleImports: options?.preparedImports === undefined
      ? (options?.context ? new Map() : null)
      : preparedModulePlan,
    pendingPlannedModuleImports: preparedModulePlan?.size,
    preparedImportsOwnedByCaller: options?.preparedImports !== undefined,
    exports: holdExports(hold)
  });
  const rootFrame = makeRenderRootFrame(root, rootFns, e);
  forEachExpose(root.rules, node => activateVariableDeclaration(node, rootFrame, e, root.rules)); // [A20] bound before any read, written before or after it
  const continueRender = (planned: ImportPlannerInput): SerializeReturn => {
    const plannedRoot = planned.root;

    /*
     * [extend] The planner classified the document's extend surface in its one spine
     * traversal. A no-extend document (`!static && !dynamic`) skips the interp pre-pass
     * and never allocates dynamic-extend state, so it is byte- and cost-identical to
     * the base no-extend path.
     */
    const extendClass = planned.extendClass;

    /*
     * [extend/selector-interp] Resolve interpolated selectors to static text BEFORE the
     * extend planner reads their IR — whenever the import graph has an `:extend()`, so
     * an extend a mixin, loop or imported sheet holds meets a root `.@{v}` rule as
     * well (ledger X7 as amended).
     */
    if (extendClass.static || extendClass.dynamic || planned.overlay.instructions.length > 0
      || (planned.imports?.dynamicTargetAtoms?.size ?? 0) > 0 || e.importedWalkPlacement) {
      resolveSelectorInterpForExtend(plannedRoot.rules, rootFrame, e);
    }
    e.extends = computeExtends(plannedRoot, planned.overlay, e.collapseMode !== 'compact', e.s.resolvedSelectors, e.s.resolvedUnits); // [extend] null when no `:extend()` anywhere
    e.importPlacements = planned.imports?.importPlacements ?? null;

    /*
     * [extend/dynamic] Arm walk-time extend recording only when the document has a
     * DYNAMIC extend surface (an extend inside a placing body, in the main document or
     * an import), or the graph has an extend and something places a rule the static
     * plan cannot see (a placing body, or an `@import` inside a ruleset). A static-only
     * extend document with no such placement, and every document with no extend, leaves
     * this null and is byte- and cost-identical to the pre-walk path (ledger X12 /
     * EXTEND-SEMANTICS §1a).
     */
    if (extendClass.dynamic || e.importedWalkPlacement || e.s.walkTargets !== null || (extendClass.places && e.extends !== null)) {
      const walkFacts = documentWalkFacts(plannedRoot);
      const dynamicAtoms = new Set<string>(e.s.walkTargets === null ? walkFacts.targetAtoms : [ANY_ATOM, ...walkFacts.targetAtoms]);
      for (const atom of planned.imports?.dynamicTargetAtoms ?? []) {
        dynamicAtoms.add(atom);
      }
      const staticRules = withRules(walkFacts.staticRules, e.importedStaticExtendRules);
      const reveal = hiddenRulesToReveal(planned.overlay, dynamicAtoms, planned.imports?.importingRules ?? null);
      e.dynamicExtend = {
        root: plannedRoot,
        baseOverlay: planned.overlay,
        atRuleScopes: planned.overlay.atRuleScopes ?? new Map(),
        scope: EMPTY_SCOPE,
        boundary: null,
        moduleBoundaries: planned.imports?.moduleBoundaries ?? new Map(),
        pathRules: [],
        pathHeaders: [],
        pathKinds: [],
        pathMemo: [],
        pathSelectors: [],
        pathSubjects: [],
        ownLevels: new Map(),
        revealRules: reveal?.rules ?? null,
        revealAncestors: reveal?.ancestors ?? null,
        revealAtRules: reveal?.atRules ?? null,
        containerStarts: [],
        containerEnds: [],
        staticRules,
        targetAtoms: e.extends === null ? dynamicAtoms : new Set([...dynamicAtoms, ...e.extends.targetAtoms]),
        plannedLevels: false,
        resolvedSelectors: e.s.resolvedSelectors,
        resolvedUnits: e.s.resolvedUnits,
        targets: new Map(),
        unread: [],
        walkPlacements: null,
        subjects: [],
        instructions: [],
        slots: [],
        order: 0,
        pendingHeaderChunk: -1,
        pendingHeaderIndent: ''
      };
    }
    const start = e.chunks.length;

    /*
     * [charset] Hoist the first document-level `@charset` ahead of all body
     * content; inline occurrences are dropped during the walk (dedupe).
     */
    emitHoistedCharset(root.rules, rootFrame, e);

    /*
     * [comment-order] DESIGN-DECISIONS N11. A source-leading document block comment
     * (offset 0) emits AFTER the hoisted `@charset` and BEFORE the hoisted root CSS
     * `@import`s. This is NOT source order — the `@charset` may be hoisted out of an
     * imported file yet must still come first, because CSS Syntax Module Level 3 §3.2
     * (the input byte stream / determine-the-fallback-encoding algorithm) recognizes a
     * charset declaration only as the stylesheet's first bytes (a comment ahead of it
     * would demote it to an ineffective at-rule). The comment then precedes the hoisted
     * imports (N9). Emit it here, once; the `emitBody` call is dedupe-guarded by
     * `e.emittedBlockTrivia` and no-ops when the comment was already emitted here.
     */
    emitLeadingDocumentBlockComments(e);

    /*
     * A caller-provided import handler owns terminal-import decisions itself. The
     * public Context route has no such driver callback, so it uses the typed
     * document-prelude plan while retaining Context loading for non-terminals.
     */

    /* A caller's import handler owns terminal imports itself: nothing is hoisted. */
    reserveHoistedCssImports(root.rules, options?.importDocument ? null : planned.cssImports, e);
    const finalize = (): SerializeResult => {
      /* [null] A declaration whose async value resolved to `null` is dropped here —
       * blanked rather than spliced, because a pending slot addresses BY INDEX — before
       * the fold copies or moves the block it is in. */
      for (const drop of e.drops) {
        if (drop.sink.elided) {
          for (let i = drop.from; i < drop.to; i++) {
            e.chunks[i] = '';
          }
        }
      }

      /*
       * [extend/dynamic] DEFERRED REWRITE: fold the walk-recorded dynamic extenders
       * into their target header slots before the buffer is stringified. Runs after
       * every chunk (including async values) is placed; no-op when no dynamic fact
       * was recorded (ledger X12 / EXTEND-SEMANTICS §1a).
       */
      foldDynamicExtends(e);
      if (e.splitBlocks !== null) {
        splitOwnRules(e);
      }
      if (e.positions) {
        resolvePositionOffsets(e.chunks, e.positions);
        return { css: e.chunks.join(''), positions: e.positions, ...runtimeData(e.s) };
      }
      return { css: e.chunks.join(''), ...runtimeData(e.s) };
    };
    const finish = (): SerializeReturn => {
      if (e.positions) {
        e.positions.push({ node: root, type: root.type, start, end: e.chunks.length, source: srcFile(e) });
      }

      // lift to async ONLY if a genuinely-async built-in reserved a placeholder.
      if (e.pending.length > 0) {
        return Promise.all(e.pending.map(x => x.p.then((b) => {
          e.chunks[x.i] = b;
        }))).then(finalize);
      }
      return finalize();
    };
    const emitBody = (): SerializeReturn => {
      emitLeadingDocumentBlockComments(e);

      /* [A22] What each exposed variable holds in the end is what the runtime starts from. */
      return mapMaybe(mapMaybe(emitDocumentStatements(root.rules, rootFrame, e, importDocument), () => exportFinals(e, (value, frame) => withExcluded(e, value, frame, 0, () => isMixinCallValue(value) ? NULL : evalTypedSlot(value, frame, followedLane(e))))), finish);
    };
    return emitBody();
  };

  /*
   * Planner-only evaluation remains isolated on this lexical frame. Direct
   * document-root import lookup facts also flow through the explicit root-frame
   * publication edge passed to `planImportedFacts`; imported bodies and CSS do
   * not execute until their authored lexical splice.
   */
  const plannerRootFrame = makeRootFrame(root, rootFns, e);
  const prepare = activateBodyDependencies(root.rules, rootFrame, e);
  const plan = (): SerializeReturn => {
    const mode = options?.importDocument
      ? IMPORT_PLAN_RENDER_EXPLICIT
      : IMPORT_PLAN_RENDER_CONTEXT;
    const planned = planImportedFacts(root, plannerRootFrame, e, importDocument, mode, rootFrame);
    return isThenable(planned) ? planned.then(continueRender) : continueRender(planned);
  };
  return mapMaybe(prepare, plan);
}

/** Emit a source document at the current source-order position without creating a wrapper node. */
function emitDocumentStatements(
  rules: readonly Statement[],
  frame: Frame,
  e: Emit,
  importDocument?: SerializeOptions['importDocument']
): MaybePromise<void> {
  /*
   * A referenced document is a fact-only placement: route it through the
   * statement dispatcher so rules/at-rules can be suppressed while declarations,
   * mixin definitions, and nested imports still establish lookup facts.
   */
  const hasDynamicImportTarget = rules.some(child => child.type === 'StyleImport'
    && !isStaticQuoted(child.target)
    && !(child.target.type === 'Url' && isStaticQuoted(child.target.value)));
  if (!e.collapse && e.referenceImportDepth === 0 && !hasDynamicImportTarget) {
    /*
     * Keep the nested emitter's merge behavior for contiguous authored runs,
     * but make a root import an ordered barrier between those runs. Nested
     * import placement remains a separate parity slice; this is the public
     * Less root-import seam.
     */
    let pending: Promise<void> | undefined;
    let batch: Statement[] = [];
    const flushBatch = (): void => {
      if (!batch.length) {
        return;
      }
      const current = batch;
      batch = [];
      if (pending) {
        pending = pending.then(() => Promise.resolve(walkBody(current, frame, nestedPlacement(null, frame), e)));
      } else {
        const emitted = walkBody(current, frame, nestedPlacement(null, frame), e);
        if (isThenable(emitted)) {
          pending = Promise.resolve(emitted);
        }
      }
    };
    for (const child of rules) {
      if (child.type !== 'StyleImport') {
        batch.push(child);
        continue;
      }
      flushBatch();
      const emit = () => expandStyleImport(child, frame, e, importDocument);
      if (pending) {
        pending = pending.then(() => Promise.resolve(emit()));
      } else {
        const current = emit();
        if (isThenable(current)) {
          pending = Promise.resolve(current);
        }
      }
    }
    flushBatch();
    return pending;
  }

  /*
   * Less permits an import path to depend on declarations introduced by a later
   * sibling import. Keep the original typed import node pending, continue this
   * lexical body, then make exactly one final attempt after those imports have
   * published their facts. No path text is recovered or parsed again.
   */
  const deferredImports: StyleImport[] = [];
  const delayedStatements: Statement[] = [];
  let documentTriviaCursor = 0;
  const emitBeforeDocumentStatement = (child: Statement): void => {
    if (e.referenceImportDepth !== 0) {
      documentTriviaCursor = statementStartOf(child) ?? documentTriviaCursor;
      return;
    }
    emitBlockCommentTriviaBetween(e, documentTriviaCursor, statementStartOf(child), '');
  };
  const markAfterDocumentStatement = (child: Statement): void => {
    documentTriviaCursor = statementEndOf(child) ?? documentTriviaCursor;
  };
  const flushDocumentGroup = (group: Leaf[]): MaybePromise<void> => {
    const trailingBlockComments = takePendingLeafBlockComments(e, group);

    /* A comment statement (SCSS) at the document level is written there, not in a block. */
    if (group.length !== 0 && group.every(leaf => leaf.node.type === 'Comment')) {
      for (const leaf of group) {
        emitLeaf(leaf, e, true);
      }
      group.length = 0;
    }
    if (group.length) {
      return mapMaybe(
        flushBlock([], group, e, undefined, undefined, trailingBlockComments),
        () => {
          group.length = 0;
        }
      );
    }
    for (const comment of trailingBlockComments) {
      putBlockComment(e, '', comment);
    }
  };
  const run = (child: Statement, allowDefer: boolean): MaybePromise<void> => {
    try {
      return emit(child);
    } catch (error) {
      if (allowDefer && child.type === 'StyleImport' && error instanceof ImportPathNotReady) {
        deferredImports.push(child);
        return undefined;
      }
      if (error instanceof ImportPathNotReady) {
        throw error.cause;
      }
      throw error;
    }
  };
  let pending: Promise<void> | undefined;
  const documentAt = makePlacement(null, MOOT_LEAVES, MOOT_FLUSH, frame); // where a root rule composes

  /** The arm an `if()` takes, or a turn of a `$while`: statements of this document. */
  const emitAll = (list: Statement[], start = 0): MaybePromise<void> => {
    for (let index = start; index < list.length; index++) {
      const emitted = emit(list[index]!);
      if (isThenable(emitted)) {
        return emitted.then(() => emitAll(list, index + 1));
      }
    }
  };
  const emit = (child: Statement): MaybePromise<void> => {
    switch (child.type) {
      case 'Ruleset':
        /*
         * A reference-imported rule is normally output-hidden, but an extend
         * plan may contribute a visible branch from the importing document.
         * Let the existing visibility projection decide that case; do not
         * publish or otherwise render reference rules unconditionally.
         */
        if (e.referenceImportDepth === 0
          || referenceRuleIsVisible(child, frame, e)
          || extendProjection(e)?.visibleReferenceRuleAncestors?.has(child) === true
          || e.dynamicExtend?.revealRules?.has(child) === true
          || e.dynamicExtend?.revealAncestors?.has(child) === true) {
          emitBeforeDocumentStatement(child);
          const emitted = expandRule(child, frame, documentAt, e);
          markAfterDocumentStatement(child);
          return emitted;
        }
        break;
      case 'MixinDefinition':
        publishSelectedMixinDefinition(frame, child);
        markSilentStatementBlockCommentTrivia(child, e);
        break;
      case 'VariableExpose':
      case 'VariableDeclaration':
        activateVariableDeclaration(child, frame, e);
        markSilentStatementBlockCommentTrivia(child, e);
        break;
      case 'MixinCall': {
        if (e.referenceImportDepth !== 0) {
          break;
        }
        const group: Leaf[] = [];
        const flush = (): MaybePromise<void> => flushDocumentGroup(group);
        return mapMaybe(expandCall(child, frame, makePlacement(null, group, flush, frame), e), flush);
      }
      case 'Apply': {
        if (e.referenceImportDepth !== 0) {
          break;
        }
        const group: Leaf[] = [];
        const flush = (): MaybePromise<void> => flushDocumentGroup(group);
        return mapMaybe(expandApply(child, frame, makePlacement(null, group, flush, frame), e), flush);
      }
      case 'Reference': {
        if (e.referenceImportDepth !== 0) {
          break;
        }

        // A final call step can splice a detached ruleset at document level.
        const group: Leaf[] = [];
        const flush = (): MaybePromise<void> => flushDocumentGroup(group);
        return mapMaybe(expandReferenceCall(child, frame, makePlacement(null, group, flush, frame), e), flush);
      }
      case 'For': {
        if (e.referenceImportDepth !== 0) {
          return expandReferenceAncestorFor(child, frame, documentAt, e);
        }

        // a top-level `each(...)` loop — its body emits at the document level.
        const group: Leaf[] = [];
        const flush = (): MaybePromise<void> => flushDocumentGroup(group);
        return mapMaybe(expandFor(child, frame, makePlacement(null, group, flush, frame), e), flush);
      }
      case 'If':
      case 'While':
        return runBranches(child, frame, e, emitAll);
      case 'Declaration':
      case 'Comment':
        if (e.referenceImportDepth === 0) {
          emitBeforeDocumentStatement(child);
          emitLeaf(evaluatedLeaf(child, frame), e, true);
          markAfterDocumentStatement(child);
        }
        break;

      // [atrule] top-level at-rules
      case 'AtRuleBlock':
        if (e.referenceImportDepth === 0 || referenceAtRuleShown(child, e)) {
          emitBeforeDocumentStatement(child);
          const emitted = endRevealContainer(revealContainerStart(child, e), e, expandAtRuleBlock(child, frame, documentAt, e));
          markAfterDocumentStatement(child);
          return emitted;
        }
        break;
      case 'AtRuleStatement':
        if (!writeHoistedCssImport(child, true, frame, e) && e.referenceImportDepth === 0 && !e.hoistedCssImports?.has(child)) {
          emitBeforeDocumentStatement(child);
          emitAtRuleStatement(child, frame, e);
          markAfterDocumentStatement(child);
        }
        break;
      case 'Plugin':
        /*
         * Plugin is a lexical, non-emitting statement. Frame preparation has
         * already registered its functions before this dispatch.
         */
        break;
      case 'StyleImport':
        emitBeforeDocumentStatement(child);
        {
          const emitted = expandStyleImport(child, frame, e, importDocument);
          markAfterDocumentStatement(child);
          return emitted;
        }
      case 'ModuleImport':
        if (e.referenceImportDepth === 0) {
          emitBeforeDocumentStatement(child);
          emitModuleImport(child, frame, e);
          markAfterDocumentStatement(child);
        }
        break;
      case 'UnknownAtRuleBlock':
        if (e.referenceImportDepth === 0) {
          emitBeforeDocumentStatement(child);
          emitUnknownAtRuleBlock(child, frame, e);
          markAfterDocumentStatement(child);
        }
        break;

      // a bare value-position call statement (`e('/* … */');`): evaluate + emit.
      case 'FunctionCall':
        if (e.referenceImportDepth !== 0) {
          break;
        }
        emitBeforeDocumentStatement(child);
        {
          const emitted = emitCallStatement(child, frame, e);
          if (isThenable(emitted)) {
            return emitted.then(() => {
              markAfterDocumentStatement(child);
            });
          }
        }
        markAfterDocumentStatement(child);
        break;
    }
  };
  for (const child of rules) {
    /*
     * Once an import target is waiting on a later provider, keep ordinary output
     * behind the retry. Later imports (and live declaration activation) still
     * run now, so they can satisfy that target in the same lexical frame.
     */
    if (deferredImports.length > 0 && child.type !== 'StyleImport' && child.type !== 'VariableDeclaration') {
      delayedStatements.push(child);
      continue;
    }
    if (pending) {
      pending = pending.then(() => Promise.resolve(run(child, true)));
      continue;
    }
    const current = run(child, true);
    if (isThenable(current)) {
      pending = Promise.resolve(current);
    }
  }
  const retry = (): MaybePromise<void> => {
    let retried: Promise<void> | undefined;
    for (const child of deferredImports) {
      if (retried) {
        retried = retried.then(() => Promise.resolve(run(child, false)));
      } else {
        const current = run(child, false);
        if (isThenable(current)) {
          retried = Promise.resolve(current);
        }
      }
    }
    return retried;
  };
  const emitDelayed = (): MaybePromise<void> => {
    let delayed: Promise<void> | undefined;
    for (const child of delayedStatements) {
      if (delayed) {
        delayed = delayed.then(() => Promise.resolve(run(child, false)));
      } else {
        const current = run(child, false);
        if (isThenable(current)) {
          delayed = Promise.resolve(current);
        }
      }
    }
    return delayed;
  };
  const emitTrailingDocumentTrivia = (): void => {
    if (e.referenceImportDepth === 0) {
      emitTopLevelBlockCommentsBetween(e, documentTriviaCursor, Number.MAX_SAFE_INTEGER, '');
    }
  };
  const finish = (): MaybePromise<void> => {
    const retried = retry();
    const delayed = isThenable(retried) ? retried.then(emitDelayed) : emitDelayed();
    return isThenable(delayed)
      ? delayed.then(() => {
          emitTrailingDocumentTrivia();
        })
      : emitTrailingDocumentTrivia();
  };
  return pending ? pending.then(finish) : finish();
}

/**
 * `value` in a position confined to the SYNCHRONOUS lane, where an awaitable one
 * is an explicit, positioned failure (`where` names the position) rather than a
 * silent wrong answer. A synchronous value is returned as is, so the caller stays
 * synchronous. Every other position's TODO sits beside its `where` string.
 *
 * TODO(maybe-promise-sync-islands): move these guard positions onto the lane.
 *   1. namespace-descent index building (`findPathInScope`) — its result is
 *      memoized on `frame.orderedMixins`, and a memo cannot hold a promise
 *      without every reader becoming awaitable;
 *   2. `$if` arm selection (`selectedIfBody`) — one of its callers is a
 *      synchronous at-rule body walk;
 *   3. value-position `$if` arm resolution (`pickIfBranch`) — reached from the
 *      synchronous `resolveValueBlock`;
 *   4. the `$while` condition (`runBranches`), tested before each iteration.
 * These ARE reachable by ordinary code: any function call may resolve
 * asynchronously, so this is a real limitation, not merely a legacy-plugin one.
 * Tracked in docs/architecture/core/HANDOFF.md.
 */
function settled<T>(value: MaybePromise<T>, where: string, node: object, e: Lane): T {
  if (isThenable(value)) {
    void observed(value);
    throw ERR.asyncInSyncPosition({ node, ...callSiteLocation(node, e.s), meta: { where } });
  }
  return value;
}

/**
 * [guards] Whether a rule's `when (...)` guard passes in the scope where the rule
 * is defined (`frame`). An unguarded rule always emits; a CSS ruleset guard never
 * uses `default()` (that is a mixin-dispatch decision), so `isDefault` is `false`.
 */
function ruleGuardPasses(rule: Ruleset, frame: Frame, e: Lane): MaybePromise<boolean> {
  if (!rule.guard) {
    return true;
  }
  if (rule.selector.selectors.length > 1) {
    throw ERR.guardedSelectorList({
      node: rule,
      ...callSiteLocation(rule.selector, e.s),
      meta: { count: rule.selector.selectors.length }
    });
  }
  if (guardUsesDefault(rule.guard)) {
    throw ERR.invalidFunction({
      node: rule,
      ...callSiteLocation(rule.selector, e.s),
      meta: {
        name: 'default',
        reason: 'default() is only allowed in parametric mixin guards'
      }
    });
  }
  return withUnitErrors(rule, e, () => evalGuard(rule.guard!, {
    resolveTyped: makeTypedResolver(frame, deriveLane(e, 'asked')),
    ev: e.ev,
    modes: e.modes,
    isDefault: () => false,
    whenGuard: true
  }));
}

/**
 * Select a Jess `$if` arm in authored order without activating it. Jess control
 * flow shares its containing frame, but extend analysis may inspect a selected
 * arm without publishing declaration state.
 */
function selectedIfBody(node: If, frame: Frame, e: Lane): Statement[] | null {
  for (const branch of node.branches) {
    if (branch.guard !== null && !settled(withUnitErrors(node, e, () => evalGuard(branch.guard!, guardDeps(frame, e))), '$if arm selection', node, e)) {
      continue;
    }
    return branch.rules;
  }
  return null;
}

/**
 * The `$while` termination guarantee. A condition the body never moves would
 * otherwise hang the compiler with no output and no message; stopping with a
 * positioned error names the loop instead.
 */
const MAX_WHILE_ITERATIONS = 10_000;

/** The empty selection a `$while` presents when no `$if` arm has been chosen yet. */
const EMPTY_SELECTED_IF_BODIES: ReadonlyMap<If, Statement[]> = new Map();

/**
 * Walk the arm an `if()`/`$if` takes ({@link selectIfBody}), or each turn of a
 * `$while`, through the caller's own emitter.
 *
 * `flush` writes the caller's pending declarations. A Less `if()` does not need it:
 * its arm's declarations join them, so a `+:` merges across it. A control block's are
 * written apart, since a `$` variable is read when the group is written and the block
 * may have changed it.
 *
 * A `$while` re-evaluates its condition in the CONTAINING frame before every iteration.
 *
 * The frame is the caller's on purpose — a control block is not a scope, so the
 * body's declarations publish into the containing frame, and that is precisely
 * what lets the next condition read the counter the last iteration wrote. This
 * is the same frame discipline `$if` uses; `$for` differs only because its
 * bindings are per-iteration. A rule in the body is a scope, and each iteration runs it
 * in a new frame, so the last one's placement of it is dropped first: its variables are
 * not this iteration's. Each iteration also places its rules apart for the extends
 * ({@link Frame.extendPlacement}), or the headers of two would be one's.
 *
 * The synchronous path stays a LOOP, not recursion: a bounded 10 000 iterations
 * of sync body emission would otherwise be 10 000 stack frames.
 */
function runBranches(
  node: If | While,
  frame: Frame,
  e: Emit,
  emitBody: (rules: Statement[]) => MaybePromise<void>,
  flush?: () => MaybePromise<void>
): MaybePromise<void> {
  if (flush !== undefined && (node.type === 'While' || node._asCall === null)) {
    const walk = emitBody;
    emitBody = rules => mapMaybe(flush(), () => mapMaybe(walk(rules), flush));
  }
  if (node.type === 'If') {
    const body = selectIfBody(node, frame, e);
    return body ? emitBody(withoutCompose(body, e.s)) : undefined;
  }
  withoutCompose(node.rules, e.s);

  /*
   * The body's declarations are in this frame's index BEFORE the first
   * condition runs: a `$while` has no arm to select, so selecting the frame's
   * control flow registers its one body ({@link selectDeclIndex}).
   */
  if (frame.activation?.selectedDeclIndex === undefined && frame.declIndex?.controlFlow === true) {
    selectControlFlow(frame, e);
  }
  const outerPlacement = frame.extendPlacement;
  const step = (start: number): MaybePromise<void> => {
    for (let i = start; i < MAX_WHILE_ITERATIONS; i++) {
      if (!settled(withUnitErrors(node, e, () => evalGuard(node.guard, guardDeps(frame, e))), '$while condition', node, e)) {
        frame.extendPlacement = outerPlacement;
        return;
      }
      dropRulePlacements(node.rules, frame.rulePlacements);
      frame.extendPlacement = e.dynamicExtend === null ? undefined : {};
      const emitted = emitBody(node.rules);
      if (isThenable(emitted)) {
        return emitted.then(() => step(i + 1));
      }
    }
    throw ERR.loopIterationLimit({
      node,
      ...callSiteLocation(node, e.s),
      meta: { limit: MAX_WHILE_ITERATIONS }
    });
  };
  return step(0);
}

/**
 * Build a frame's selected declaration index: the first time, by deciding its
 * control flow ({@link preselectControlFlow}) as the document that wrote the frame, since
 * an imported sheet's read may be the first; after an imported fact has
 * joined the frame, by rebuilding the stacks around the decisions already made.
 * Called only for a frame with a direct `$if`/`if()`/`$while` whose index is
 * not built. Without an evaluation context nothing can be decided yet, so the
 * read sees the frame's plain index.
 */
function selectControlFlow(frame: Frame, e: Lane | undefined): void {
  const activation = frame.activation;
  if (activation?.preselectedIfs !== undefined) {
    selectDeclIndex(frame, activation.selectedIfBodies ?? EMPTY_SELECTED_IF_BODIES);
  } else if (e !== undefined) {
    withSourceOwner(e, frame.sourceOwner, () => preselectControlFlow(frame, e));
  }
}

/** An arm whose statements can add to the selected declaration index. */
const armDeclares = (body: readonly Statement[]): boolean =>
  body.some(statement => statement.type === 'VariableDeclaration' || statement.type === 'While' || statement.type === 'If');

/**
 * Whether the `if()`s an `@import` folded into `frame` are decided with the frame's own
 * ({@link preselectControlFlow}), not when their sheet runs. Only between Less sheets of
 * one policy: another language's functions exist once its sheet runs, and its variables
 * are live. Nor beside a `@plugin`, whose functions a condition would read as text.
 */
function importedIfsJoin(frame: Frame, e: Lane): boolean {
  return isLessDocument(e) && e.s.context?.mixedPolicies !== true && !e.s.importsPlugin
    && frame.statements?.some(statement => statement.type === 'Plugin') !== true;
}

/**
 * Decide a frame's direct control flow before its first scoped read or its
 * first control statement, whichever execution reaches first (ledger N15,
 * ruling J2): a selected arm's declarations are inline declarations at the
 * `if()`/`$if`, and scoped (`@name`, `$^name`) lookup is order-independent and
 * last-wins in the frame, so a scoped read written before it sees the arm too.
 * Every `$while` body registers as well ({@link selectDeclIndex}).
 *
 * Each `if()`/`$if` is decided ONCE per activation, here or, failing that, when
 * execution reaches it ({@link selectIfBody}): the arm whose declarations are
 * visible is always the arm that runs, and a condition runs once. Conditions
 * are decided in source order, each seeing the arms before it and neither its
 * own arm nor a later one, so `@c: red; if((iscolor(@c)), { @c: 1px; … })`
 * selects its arm and every other read of `@c` in the frame is `1px`.
 *
 * Deciding stops at the first statement that cannot be decided before
 * execution, and that statement and every one after it are decided when
 * execution reaches them, so a condition always sees exactly the arms before
 * it. Such a statement is one whose condition reads a binding
 * {@link readsInOrder}, or names one that exists only once execution has made
 * it — a variable a mixin call leaks into the frame. An imported sheet's `if()` that
 * waits holds back only the imported ones after it.
 *
 * The conditions run on a statement-level context: whatever read triggered
 * this may be mid-way through another value (an optional probe, a `calc()` or
 * an `!important` sink), none of which is the condition's. Its exclusions are
 * kept: a binding being computed stays excluded from the conditions computing
 * it reaches, so `@x: .m()[r]` with an `if((@x = 1), …)` in `.m()` reads no
 * `@x` and the read is unbound.
 */
function preselectControlFlow(frame: Frame, e: Lane): void {
  const decided = new Map<If, Statement[] | null>();
  const activation = activationOf(frame);
  activation.preselectedIfs = decided;
  selectDeclIndex(frame, activation.selectedIfBodies ?? EMPTY_SELECTED_IF_BODIES);
  let ctx: Lane | undefined;
  let joins = importedIfsJoin(frame, e);
  for (const { node: statement, rank } of controlFlowOf(frame)) {
    const imported = rank.length > 1;
    if (statement.type !== 'If' || (imported && !joins) || unloweredCall(statement, frame, e) !== null) {
      continue;
    }
    let body: Statement[] | null | undefined;
    try {
      body = ifReadsInOrder(statement) ? undefined : selectedIfBody(statement, frame, ctx ??= deriveLane(e, 'statement'));
    } catch (error) {
      if (!(error instanceof JessError) || (error.code !== 'resolve/name-not-found' && error.code !== 'resolve/namespace-shadowed')) {
        throw error;
      }
    }
    if (body === undefined) {
      if (!imported) {
        return;
      }
      joins = false;
      continue;
    }
    decided.set(statement, body);
    if (body !== null) {
      (activation.selectedIfBodies ??= new Map()).set(statement, body);
      if (armDeclares(body)) {
        selectDeclIndex(frame, activation.selectedIfBodies);
      }
    }
  }
}

/**
 * The arm of an `if()`/`$if` that execution has reached: the decision
 * {@link preselectControlFlow} made for it, else its condition evaluated now,
 * with the selected arm published into this activation's scoped index.
 */
function selectIfBody(node: If, within: Frame, e: Lane): Statement[] | null {
  const frame = importingFrame(within);

  /* [P36] Not lowered where built-ins are not ambient: the body is the ordinary call statement. */
  const unlowered = unloweredCall(node, within, e);
  if (unlowered !== null) {
    return [unlowered];
  }
  if (frame.activation?.selectedDeclIndex === undefined && frame.declIndex?.controlFlow === true) {
    selectControlFlow(frame, e);
  }
  const decided = frame.activation?.preselectedIfs?.get(node);
  if (decided !== undefined) {
    return decided;
  }
  const body = selectedIfBody(node, within, e);
  if (!body) {
    return null;
  }
  const activation = activationOf(frame);
  const selected = activation.selectedIfBodies ??= new Map();
  if (selected.get(node) !== body) {
    selected.set(node, body);
    if (activation.selectedDeclIndex !== undefined) {
      selectDeclIndex(frame, selected);
    }
  }
  return body;
}

/**
 * [guards/&-merge] Whether `rule`'s selector composes to EXACTLY the enclosing
 * block's composed selector (`parent`) — a bare `&` that reproduces the parent
 * (`& { … }` / `& when (…) { … }`). Such a rule is a same-block continuation, not
 * a new rule. A rule carrying `:extend()` is never treated this way (it needs its
 * own header for the extend override). Position tracking is off (a projection).
 */
function isSelfComposed(rule: Ruleset, parent: string[], frame: Frame, e: Emit): boolean {
  if (rule.extendInstructions !== undefined) {
    return false;
  }
  const composed = compose(parent, rule.selector, frame, e);
  if (isThenable(composed)) {
    return false;
  }
  if (composed.length !== parent.length) {
    return false;
  }
  for (let i = 0; i < composed.length; i++) {
    if (composed[i] !== parent[i]) {
      return false;
    }
  }
  return true;
}

/** The top-level at-rule scope. The solver only reads a scope (never mutates), so
 * one array is safe to share. */
const EMPTY_SCOPE: number[] = [];

/**
 * [extend/dynamic] Record the extend facts of the innermost open rule, written in `frame`:
 * its path is the open rules it composed under, its placement the innermost one it lands
 * in. An inline extend narrows to its own branch only on a structured path. `parent`
 * — the subject the rule nests under as a match subject, or false when it is none
 * (the fold could not rewrite its header, so solving it would be wasted work).
 * `instructions` are the rule's extends to record.
 */
function recordOpenRule(
  dyn: DynamicExtendState,
  frame: Frame,
  e: Emit,
  parent: PlanSubject | null | false = null,
  instructions: readonly ExtendInstruction[] | undefined = dyn.pathRules[dyn.pathRules.length - 1]!.extendInstructions
): void {
  if (instructions?.some(hasInterpTarget) === true) {
    const body = activateRuleFrame(dyn.pathRules[dyn.pathRules.length - 1]!, frame, e);
    for (const inst of instructions) {
      readWalkTarget(dyn, inst, inst.subject ? frame : body, e);
    }
  }
  recordDynamicExtendFacts(dyn, instructions, innermostExtendPlacement(frame, e), e.referenceImportDepth > 0, parent);
}

/**
 * [extend/dynamic] Read `inst`'s target, if it is interpolated, in `frame`, for the
 * recorder to record next: the reading of a rule header's branches ({@link interpBranches}),
 * made once for each run of the body that holds the extend ({@link setWalkTarget}).
 */
function readWalkTarget(dyn: DynamicExtendState, inst: ExtendInstruction, frame: Frame, e: Emit): void {
  setWalkTarget(dyn, inst, () => {
    try {
      return selist(...inst.target.selectors.flatMap(c => selectorBranchHasInterp(c) ? interpBranches(c, frame, e) : c));
    } catch (error) {
      rejectAsyncSelectorInterp(error, EXTEND_TARGET, [inst.target], e);
      throw error;
    }
  });
}

/** [extend/dynamic] Record the extends of the innermost open rule, one the static plan holds, whose targets the pre-pass could not read ({@link EvalSession.walkTargets}). */
function recordWalkTargets(dyn: DynamicExtendState, frame: Frame, e: Emit): void {
  const late = e.s.walkTargets === null ? undefined : dyn.pathRules[dyn.pathRules.length - 1]!.extendInstructions?.filter(inst => e.s.walkTargets!.has(inst.target));
  if (late !== undefined && late.length > 0) {
    recordOpenRule(dyn, frame, e, false, late);
  }
}

/**
 * [extend/dynamic] Run `run`, then restore the recorder's placement — at-rule scope,
 * sheet boundary and open-rule depth — however `run` settles.
 */
function withDynamicPlacement<T>(
  dyn: DynamicExtendState,
  depth: number,
  scope: number[],
  boundary: ExtendBoundary | null,
  run: () => MaybePromise<T>
): MaybePromise<T> {
  return afterSettled(run, () => {
    dyn.scope = scope;
    dyn.boundary = boundary;
    closeDynamicPath(dyn, depth);
  });
}

/**
 * [extend/dynamic] The hidden `(reference)` rules a walk-recorded extend may reveal
 * (#355), and the hidden rules enclosing them. A hidden rule with no visible branch
 * is otherwise never rendered, so a placing-body extender found later in the walk
 * would have no header to fold into. `atoms` are the target atoms of the extends in
 * placing bodies — the only extends the static plan has not already applied — closed
 * over the hidden static extends they reach (an extender a recorded extend reveals
 * reveals its own targets). A hidden rule whose own level shares one, or whose body
 * holds an `@import` the walk places (`importing`), renders as a RESERVED block,
 * which the fold blanks when nothing reveals it. Reads the planner's facts; builds no
 * selector IR.
 */
function hiddenRulesToReveal(
  overlay: PlanOverlay,
  atoms: Set<string>,
  importing: ReadonlySet<Ruleset> | null
): { rules: Set<Ruleset>; ancestors: Set<Ruleset>; atRules: Set<AtRuleBlock> | null } | null {
  if (atoms.size === 0 && importing === null) {
    return null;
  }
  for (let size = -1; size !== atoms.size;) {
    size = atoms.size;
    for (const inst of overlay.instructions) {
      if (inst.extenderHidden && inst.extenderPath.some(level => level.some(b => branchSharesAtom(b, atoms)))) {
        collectBranchAtoms(inst.target, atoms);
      }
    }
  }
  const rules = new Set<Ruleset>();
  const ancestors = new Set<Ruleset>();
  let atRules: Set<AtRuleBlock> | null = null;
  for (const s of overlay.subjects) {
    if (!s.hidden
      || (!(s.parent !== null && rules.has(s.parent.rule))
        && importing?.has(s.rule) !== true
        && !ownSharesAtom(s, atoms))) {
      continue;
    }
    rules.add(s.rule);
    for (let p = s.parent; p !== null && !rules.has(p.rule) && !ancestors.has(p.rule); p = p.parent) {
      ancestors.add(p.rule);
    }

    /* The hidden at-rules around it render as reserved containers too. */
    for (let owner = s.referenceAtRule; owner !== null && atRules?.has(owner.node) !== true; owner = owner.parent) {
      (atRules ??= new Set()).add(owner.node);
    }
  }
  recordAstExtendProfile?.('astExtend.preflight.revealRules', rules.size);
  return rules.size === 0 ? null : { rules, ancestors, atRules };
}

/**
 * [import:reference] Whether a hidden `(reference)` at-rule block renders: the extend
 * plan revealed a rule in it, or a walk-recorded extend may (a RESERVED container,
 * {@link revealContainerStart}), or the rule of context `ctx` writes its declarations
 * in it. A directive (`@font-face`, `@keyframes`) holds none of them.
 */
function referenceAtRuleShown(node: AtRuleBlock, e: Emit, ctx: readonly string[] | null = null): boolean {
  return (writesOwn(ctx, e) && !DIRECTIVE_ATRULES.has(node.name.toLowerCase()))
    || extendProjection(e)?.visibleReferenceAtRules?.has(node) === true
    || e.dynamicExtend?.revealAtRules?.has(node) === true;
}

/**
 * [import:reference] Where a hidden at-rule block about to be written starts, when only a
 * walk-recorded extend may reveal a rule in it (a RESERVED container); else -1.
 * {@link endRevealContainer} records the range, so the deferred fold blanks it if
 * nothing in it is revealed after all.
 */
function revealContainerStart(node: AtRuleBlock, e: Emit): number {
  return e.dynamicExtend === null || e.referenceImportDepth === 0
    || extendProjection(e)?.visibleReferenceAtRules?.has(node) === true
    ? -1
    : e.chunks.length;
}

/** [import:reference] Close the reserved container {@link revealContainerStart} opened. */
function endRevealContainer(start: number, e: Emit, written: MaybePromise<void>): MaybePromise<void> {
  const dyn = e.dynamicExtend;
  if (start < 0 || dyn === null) {
    return written;
  }
  return mapMaybe(written, () => {
    dyn.containerStarts.push(start);
    dyn.containerEnds.push(e.chunks.length);
  });
}

/** [extend/dynamic] The placement that keys a walk-recorded fact or header slot: the
 * innermost `$for`/mixin-call placement token on the frame chain, else the import
 * placement being emitted, else none (static). */
function innermostExtendPlacement(frame: Frame | null, e: Emit): object | undefined {
  for (let cursor = frame; cursor; cursor = cursor.parent) {
    if (cursor.extendPlacement) {
      return cursor.extendPlacement;
    }
  }
  return e.importPlacement;
}

/**
 * [extend/dynamic] Whether `rule` is accounted for by the static plan where it is placed
 * now: a rule the plan holds, outside an import placement the walk issued
 * ({@link DynamicExtendState.walkPlacements}). Always true when nothing is recorded.
 */
function placedStatically(rule: Ruleset, e: Emit): boolean {
  const dyn = e.dynamicExtend;
  return dyn === null
    || (dyn.staticRules.has(rule) && (dyn.walkPlacements === null || e.importPlacement === undefined || !dyn.walkPlacements.has(e.importPlacement)));
}

/**
 * Run `emit` under import placement `placement` and extend boundary `boundary`,
 * restoring the outer ones after. An import's sheet emits under its own; a rule an
 * import body queued for after its parent's block ({@link Partition.trailing}) emits
 * under the one it was queued in.
 */
function withImportPlacement(
  e: Emit,
  placement: object | undefined,
  boundary: ExtendBoundary | null,
  emit: () => MaybePromise<void>
): MaybePromise<void> {
  const dyn = e.dynamicExtend;
  const outerPlacement = e.importPlacement;
  const outerBoundary = dyn?.boundary ?? null;
  if (placement === outerPlacement && boundary === outerBoundary) {
    return emit();
  }
  e.importPlacement = placement;
  if (dyn !== null) {
    dyn.boundary = boundary;
  }
  return afterSettled(emit, () => {
    e.importPlacement = outerPlacement;
    if (dyn !== null) {
      dyn.boundary = outerBoundary;
    }
  });
}

/** [extend/splice] True when this rule is emitted through a mixin-call body splice —
 * its static extend-plan header (keyed on the shared definition node) does NOT apply
 * to this call-site placement (see {@link Frame.mixinSplice}). */
function reachedViaMixinSplice(frame: Frame | null): boolean {
  for (let cursor = frame; cursor; cursor = cursor.parent) {
    if (cursor.mixinSplice) {
      return true;
    }
  }
  return false;
}

/**
 * [extend/dynamic] The body-form `&:extend()`s of a body the walk places: a called
 * definition's (ledger X16, jess#356), a called detached ruleset's or an at-rule
 * block's (X19). The rule the body lands in — the innermost open rule — extends, at the
 * walk's current scope, as if the extend were written in that rule's own body (lessc
 * copies the Extend into the caller). A body outside every rule extends nothing. A
 * ruleset called as a mixin brings only its body-form extends; an inline one (with a
 * `subject`) binds to its own selector. An interpolated target is read in `frame`, this
 * run's of the body.
 */
function recordBodyExtends(dyn: DynamicExtendState, instructions: readonly ExtendInstruction[], frame: Frame, e: Emit): void {
  const open = dyn.pathRules.length - 1;
  if (open < 0 || dyn.pathKinds[open] === PATH_ROOT_GUARD) {
    return;
  }
  let path: Level[] | undefined;
  for (const inst of instructions) {
    if (inst.subject === undefined) {
      readWalkTarget(dyn, inst, frame, e);
      recordDynamicInstruction(dyn, inst, path ??= dynamicPathAt(dyn, open), e.referenceImportDepth > 0);
    }
  }
}

/** [extend/dynamic] Register the header chunk `flushBlock` just wrote as a rewritable
 * FLAT target slot (keyed per emission by the placement token). */
function recordDynExtendSlot(e: Emit, rule: Ruleset, frame: Frame, emitted: string[], reserved: boolean): void {
  const dyn = e.dynamicExtend;
  if (!dyn || dyn.pendingHeaderChunk < 0) {
    return;
  }
  dyn.slots.push({
    rule,
    token: innermostExtendPlacement(frame, e),
    chunkIndex: dyn.pendingHeaderChunk,
    indent: dyn.pendingHeaderIndent,
    hoistMode: e.hoistMode,
    emitted,
    hiddenRef: e.referenceImportDepth > 0,
    reserved,
    blockEnd: e.chunks.length,
    nested: false,
    mark: -1,
    leaves: undefined,
    within: null,
    tracked: false,
    walked: undefined,
    part: false,
    first: -1
  });
  dyn.pendingHeaderChunk = -1;
}

/** [extend/dynamic] Register the header chunk of the NESTED-writer rule `block`, which
 * or the `part` of it that ends at `blockEnd`, as a rewritable target slot, or one whose
 * plan splits an extender off it. The deferred rewrite
 * recomposes it from the re-solved own-local `nestedPlan` header, and restructures it
 * ({@link restructureNestedSlots}) from the blocks `block` is written in. */
function recordNestedDynExtendSlot(e: Emit, block: OpenBlock, blockEnd: number, part: boolean, within: BlockExtent[] | null): void {
  const dyn = e.dynamicExtend;
  if (!block.slot || block.headerChunk < 0 || (dyn === null && !splitsOff(block.plan))) {
    return;
  }
  const emitted = block.own!;
  const reserved = e.referenceImportDepth > 0 || isUnmatched(emitted, e.s.placeholderLists);
  (dyn === null ? e.splitSlots ??= [] : dyn.slots).push({
    rule: block.rule!,
    token: dyn === null ? undefined : innermostExtendPlacement(block.frame, e),
    chunkIndex: block.headerChunk,
    indent: block.idt,
    hoistMode: e.hoistMode,
    emitted,
    hiddenRef: e.referenceImportDepth > 0,
    reserved,
    blockEnd,
    nested: true,
    mark: block.mark,
    leaves: block.leaves,
    within,
    tracked: block.tracked,
    walked: block.plan,
    part,
    first: block.first
  });
}

/**
 * [extend/dynamic] DEFERRED REWRITE. After the ONE render walk, re-solve extend with
 * the STATIC plan plus the walk-recorded dynamic facts, then overwrite each recorded
 * target header slot whose complete selector now differs from what was emitted, and
 * blank each hidden `(reference)` block left with no visible branch. No evaluation is
 * re-driven — this reads resolved static shapes and rewrites text (ledger X12 /
 * EXTEND-SEMANTICS §1a).
 */
function foldDynamicExtends(e: Emit): void {
  const dyn = e.dynamicExtend;
  if (!dyn) {
    return e.splitSlots === null ? undefined : restructureNestedSlots(e, e.splitSlots, false, nestedWriter(e));
  }
  const resolved = resolveDynamicExtends(dyn, e.extends, e.collapseMode !== 'compact');
  if (resolved !== null) {
    e.extends = resolved;
  }
  let revealed: number[] | null = null;
  const splitBlocks = e.splitBlocks;
  let foldedSplits: SplitBlock[] | null = null;
  for (const slot of dyn.slots) {
    let visible: string[] | null;
    if (resolved === null) {
      /* Nothing recorded changes a header: only a RESERVED block, which nothing revealed, goes. */
      visible = slot.reserved ? null : slot.emitted;
    } else if (slot.nested) {
      /*
       * NESTED writer: recompose from the own-local `nestedPlan` header (a flat
       * composed header would double the ancestor prefix at a nested position). A
       * flattened plan keeps the header the walk wrote: the block moves where it
       * lands ({@link restructureNestedSlots}).
       */
      visible = nestedSlotHeader(resolved, slot);
    } else {
      const projection = placementProjection(resolved, slot.token);
      const header0 = slot.hoistMode
        ? projection?.hoistHeader.get(slot.rule) ?? projection?.flatByRule.get(slot.rule) ?? slot.emitted
        : projection?.flatByRule.get(slot.rule) ?? slot.emitted;
      visible = header0 === slot.emitted && isUnmatched(header0, e.s.placeholderLists)
        ? null
        : visibleHeaderCore(slot.rule, header0, projection, slot.hiddenRef);
    }
    if (visible === null) {
      /*
       * [import:reference] A hidden `(reference)` rule with no visible extender folded
       * in emits nothing: blank the block it was emitted into, as for a reserved
       * placeholder rule nothing extends. Any other rule never resolves to null here.
       */
      if ((slot.hiddenRef || slot.reserved) && !slot.nested) {
        for (let i = slot.chunkIndex; i < slot.blockEnd; i++) {
          e.chunks[i] = '';
        }
      } else if (slot.nested && resolved !== null && splitsOff(placementProjection(resolved, slot.token)?.nestedPlan.get(slot.rule))) {
        /* An exact extender splits off it: what the rule is written in holds the split. */
        (revealed ??= []).push(slot.chunkIndex);
      }
      continue;
    }
    if ((slot.reserved || slot.hiddenRef) && dyn.containerStarts.length > 0) {
      (revealed ??= []).push(slot.chunkIndex);
    }
    if (arraysEqualText(visible, slot.emitted)) {
      continue;
    }
    e.chunks[slot.chunkIndex] = composeSelectorHeader(e, visible, slot.indent, null);

    /*
     * [nesting] The rewritten header is the extend's list, and its suffixed branches get
     * rules of their own ({@link splitFlags}): the block the walk registered takes them,
     * or one is registered now. Registered blocks ascend by header chunk; a nested
     * rule's slot is recorded after its children's, so it is found by a binary search.
     */
    const flags = extendedSplitFlags(visible, placementProjection(resolved!, slot.token)?.suffixedByRule?.get(slot.rule));
    let block: SplitBlock | undefined;
    if (splitBlocks !== null) {
      let lo = 0;
      let hi = splitBlocks.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (splitBlocks[mid]!.header < slot.chunkIndex) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      block = splitBlocks[lo]?.header === slot.chunkIndex ? splitBlocks[lo] : undefined;
    }
    if (block !== undefined) {
      block.branches = visible;
      block.flags = flags ?? NO_SPLIT;
    } else if (flags !== undefined) {
      (foldedSplits ??= []).push({ header: slot.chunkIndex, end: slot.blockEnd, indent: slot.indent, branches: visible, flags });
    }
  }
  if (foldedSplits !== null) {
    e.splitBlocks = splitBlocks === null ? foldedSplits : splitBlocks.concat(foldedSplits);
  }

  blankUnrevealed(dyn, revealed, e.chunks);
  restructureNestedSlots(e, dyn.slots, resolved !== null, nestedWriter(e));
}

const nestedWriter = (e: Emit): NestedWriter => ({
  indent: e.compress === true ? '' : INDENT,
  open: blockOpen(e),
  selectors: (own, idt) => composeSelectorHeader(e, own, idt, null),
  close: e.compress === true ? '}' : '}\n'
});

/**
 * The extend projection the walk emits under. The pre-walk plan knows the static
 * placement and each planned import placement; a loop iteration or mixin call is a
 * placement only the deferred fold projects, so the walk reads its import placement.
 */
function extendProjection(e: Emit): ExtendResults | ExtendPlacementResults | null {
  return e.extends === null ? null : placementProjection(e.extends, e.importPlacement);
}

function visibleHeader(rule: Ruleset, header: string[], frame: Frame, e: Emit): string[] | null {
  return visibleHeaderCore(rule, header, extendProjection(e), e.referenceImportDepth > 0);
}

/** A hidden reference subject emits only when its current extend projection has
 * at least one visible branch. A missing mask on a projected rule means every
 * surviving branch is visible (not that visibility information is absent). */
function referenceRuleIsVisible(rule: Ruleset, frame: Frame, e: Emit): boolean {
  const ext = extendProjection(e);
  if (ext?.flatByRule.has(rule) !== true) {
    return false;
  }
  const mask = ext.hiddenByRule.get(rule);
  if (mask === undefined) {
    return true;
  }
  for (let index = 0; index < mask.length; index++) {
    if (!mask[index]) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a branch of `list` builds a name on its parent: a `&` with a name glued after
 * it (`&__el`, `&--m`, `&-1`, `&2`, `&@{x}`; `.css` reads `&__el` as `&` then `__el`),
 * in a pseudo's argument too. Less name concatenation, not CSS nesting, which reads
 * `&__el` as `&` then the type selector `__el` (owner 2026-07-23/24, ledger J13).
 * Allocates nothing.
 */
function selectorBuildsName(list: SelectorList): boolean {
  for (const c of list.selectors) {
    if (selectorBranchHasAmpersand(c) && branchBuildsName(c)) {
      return true;
    }
  }
  return false;
}

function branchBuildsName(c: SelectorBranch): boolean {
  const parts = c.type === 'ComplexSelector' || c.type === 'RelativeSelector' ? c.value : null;
  for (let k = 0; k < (parts === null ? 1 : parts.length); k++) {
    const part = parts === null ? c : parts[k]!;
    if (typeof part === 'string') {
      continue;
    }
    const n = part.type === 'CompoundSelector' ? part.value.length : 1;
    for (let i = 0; i < n; i++) {
      const sim = part.type === 'CompoundSelector' ? part.value[i]! : part;
      if (sim.type === 'PseudoSelector') {
        if (sim.args !== null && sim.args.selectors.some(branchBuildsName)) {
          return true;
        }
        continue;
      }
      if (sim.type !== 'SimpleSelector') {
        continue;
      }
      const next = part.type === 'CompoundSelector' ? part.value[i + 1] : undefined;
      if (sim.text !== null && textHoldsParentRef(sim.text) && gluesName(sim.text, false, next)) {
        return true;
      }
      const interp = sim.interp?.parts;
      for (let p = 0; interp !== undefined && p < interp.length; p++) {
        const lit = interp[p]!;
        if ('lit' in lit && textHoldsParentRef(lit.lit) && gluesName(lit.lit, p + 1 < interp.length, next)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Whether the `&` that opens `text` ({@link textHoldsParentRef}) has a name glued after
 * it: a name code point, or, at the end of `text`, an interpolation (`more`) or the
 * next token's name ({@link continuesName}).
 */
function gluesName(text: string, more: boolean, next: SimpleToken | undefined): boolean {
  return text.length > 1 ? isNameCode(text.charCodeAt(1)) : more || continuesName(next);
}

/**
 * Evaluate shared ruleset gates and placement, then call the writer of the
 * projection `at` was placed in (`at.nested`), which the serialize boundary chose;
 * evaluation never consults the output setting. `at` is the placement of the
 * body the rule stands in.
 */
function expandRule(rule: Ruleset, frame: Frame, at: Placement, e: Emit): MaybePromise<void> {
  const { nested, source } = at;

  /*
   * A rule whose `&` builds a name is written flattened, the name built (`.block { &__el
   * {} }` → `.block__el`), where it stands: nested, CSS would read it as no rule of the
   * block's (ledger J13, O17).
   */
  if (nested && source !== null && !source.transparent && selectorBuildsName(rule.selector)) {
    return riseOut(e, Infinity, () => emitHoisted(rule, frame, e, source, at.important));
  }
  if (nested) {
    const raised = extendProjection(e)?.nestedPlan.get(rule);

    /* One already risen is written nested under no rule (`source` null). */
    if (raised?.flatten && (source !== null || !raised.hoistNested) && !reachedViaMixinSplice(frame)) {
      recordAstExtendProfile?.('astExtend.emit.nestedHoistPlacements');
      return riseOut(e, raised.hoistBubble ?? 1, () => {
        if (!raised.hoistNested) {
          return emitHoisted(rule, frame, e, source, at.important);
        }

        /* Written nested where it lands, under no rule. */
        const landing = nestedPlacement(null, frame);
        landing.important = at.important;
        landing.risenFrom = source;
        return expandRule(rule, frame, landing, e);
      });
    }
  }

  // [guards] a guarded ruleset emits its block only when the guard is true.
  return mapMaybe(ruleGuardPasses(rule, frame, e), (passes) => {
    if (!passes) {
      return;
    }
    if (nested) {
      return mapMaybe(transparentShells(rule, frame, e), (shells) => {
        if (shells !== null) {
          return emitTransparentShells(shells, headerSource(rule, rule.selector, frame, at), frame, e, at.important);
        }

        /*
         * [extend/splice] The static plan is the rule's at its own placement. A ruleset
         * called as a mixin is spliced under its caller, where it is an ordinary nested
         * rule with its authored header (jess#345), as the flat writer has it.
         */
        const staticPlan = extendProjection(e)?.nestedPlan.get(rule);
        const plan = staticPlan === undefined || reachedViaMixinSplice(frame) ? undefined : staticPlan;
        if (plan?.collapseTransparent) {
          /*
           * [extend] decl-less `&&` self-collapse: emit the body (the pure-`&` child,
           * which carries its composed header via its own plan) at THIS level, dropping
           * this rule's wrapper.
           */
          const childFrame = makeFrame(frame, undefined, collectMixins(rule.rules), collectDeclIndex(rule.rules), null);
          const body = nestedPlacement(source, childFrame, rule, bodyLater(e));
          body.important = at.important;
          return mapMaybe(
            activateBodyDependencies(rule.rules, childFrame, e),
            () => walkBody(rule.rules, childFrame, body, e)
          );
        }
        return writeNestedRule(rule, frame, at, e, plan);
      });
    }

    /*
     * [extend/dynamic] With recording armed, an interpolated selector is resolved once,
     * structurally, and both the header and the recorder read that one resolution.
     */
    return e.dynamicExtend !== null && rule.selector.selectors.some(selectorBranchHasInterp)
      ? mapMaybe(resolvedSelectorList(rule.selector, frame, e), resolved => flattenRule(rule, resolved, frame, at, e))
      : flattenRule(rule, null, frame, at, e);
  });
}

/** Compose the rule's selector as it is written ({@link writtenSelectorList}), or its one resolution when extend recording is armed (`resolved`), and flatten it. */
function flattenRule(rule: Ruleset, resolved: SelectorList | null, frame: Frame, at: Placement, e: Emit): MaybePromise<void> {
  const written = writtenSelectorList(resolved ?? rule.selector);
  const selector = written ?? resolved ?? rule.selector;
  return mapMaybe(
    at.composed === null ? rootStrings(selector, frame, e) : compose(at.composed, selector, frame, e),
    rawComposed => flattenResolved(rule, selector, resolved ?? undefined, frame, at, e,
      noteUnmatched(rawComposed, written === null || isUnmatched(at.composed, e.s.placeholderLists), e.s.placeholderLists))
  );
}

/** Continue a flatten after its selector interpolation has resolved. Keeping this
 * separate preserves the static selector fast path: `mapMaybe` invokes it inline
 * when the selector has no async slot. `selector` is the rule's, as written, and
 * `resolved` is the resolution the extend recorder reads. */
function flattenResolved(
  rule: Ruleset,
  selector: SelectorList,
  resolved: SelectorList | undefined,
  frame: Frame,
  at: Placement,
  e: Emit,
  rawComposed: string[]
): MaybePromise<void> {
  const parent = at.composed;

  /*
   * [nesting] `rawComposed` is the fully-cartesian parent-list carried into nested
   * `&` composition (each `&` substitutes over every parent branch). The EMITTED
   * header + the OPAQUE ancestor carried into `&`-less children diverge from it:
   * - top level (no parent): header is the own selector list.
   * - a rule with ANY `&` branch keeps the cartesian `&`-substitution header
   * (the `selectors`-fixture cartesian form) — unchanged.
   * - an all-`&`-less nested rule COMPACT-joins: the accumulated ancestor `A` is
   * emitted ONCE and its multi-branch child list wraps in a single `:is(...)`
   * (`#…#deux :is(#fourth, #five, #six)`), never cartesian-distributed.
   * `childAncestor` is the single opaque unit deeper `&`-less levels concatenate
   * onto (a multi-branch header collapses to `:is(...)`).
   */
  let headerComposed: MaybePromise<string[]>;
  let childAncestor: string | null;

  /*
   * [nesting] At a ROOT context `rootStrings` writes a lone parentless `&` as `&`
   * (ledger O9: it cannot become an empty selector), so the rule's own declarations
   * are `& { … }`. For its children it stands for nothing: it must not prefix a
   * nested rule, and when NO branch survives (`& when (…) { … }`, `& { … }`) the
   * block is a transparent root group whose children compose as ROOT rules. `null`
   * here is what makes them take the `rootStrings` path rather than compose against
   * `&`. An empty branch (an interpolation that wrote nothing) is the same. Only
   * the CHILD context is filtered — the rule's own header keeps every branch
   * `rootStrings` produced.
   */
  let childComposed: string[] | null = rawComposed;
  if (parent === null) {
    headerComposed = rawComposed;
    const stands = transparentRoot(rule.selector);
    if (rawComposed.some(stands)) {
      const kept = rawComposed.filter(s => !stands(s));
      childComposed = kept.length > 0 ? kept : null;
      const flags = e.s.pseudoElementLists.size === 0 ? undefined : e.s.pseudoElementLists.get(rawComposed);
      if (flags !== undefined && childComposed !== null) {
        e.s.pseudoElementLists.set(childComposed, flags.filter((_, i) => !stands(rawComposed[i]!)));
      }
    }
    childAncestor = childComposed === null ? '' : wrapIsList(childComposed);
  } else if (selectorListHasAmpersand(selector)) {
    headerComposed = parent.length < 2 ? rawComposed : composeHeader(parent, selector, frame, e);

    /*
     * `headerComposed` can be pending only for an interpolated selector. The
     * raw composed list is already the correct parent context for children.
     */
    childAncestor = wrapIsList(rawComposed);
  } else if (at.expandBubbledSelectorList) {
    headerComposed = rawComposed;
    childAncestor = wrapIsList(rawComposed);
  } else {
    headerComposed = opaqueJoin(at.ancestor ?? wrapIsList(parent), selector, frame, e);

    /* The header itself, once resolved, as ONE unit: every branch of it is an
     * ancestor of the children (`.a { .b, .c { e {} } }` → `:is(.a .b, .a .c) e`). */
    childAncestor = null;
  }
  return mapMaybe(headerComposed, (headerComposed) => {
    noteUnmatched(headerComposed, isUnmatched(rawComposed, e.s.placeholderLists), e.s.placeholderLists);
    const dyn = e.dynamicExtend;
    const ancestorOfChildren = childAncestor ?? wrapIsList(headerComposed);
    if (dyn === null) {
      return flattenWithHeader(rule, frame, at, e, childComposed, headerComposed, ancestorOfChildren);
    }

    /* [extend/dynamic] The rule is open on the recorder's path while its body emits. */
    return withDynamicPlacement(
      dyn,
      openDynamicPath(dyn, rule, parent === null, headerComposed, false, resolved),
      dyn.scope,
      dyn.boundary,
      () => flattenWithHeader(rule, frame, at, e, childComposed, headerComposed, ancestorOfChildren)
    );
  });
}

/** Establish one ordinary visible ruleset activation for either writer; `sourceOwner`, when given, is the document its body is written in. */
function activateRuleFrame(rule: Ruleset, frame: Frame, e: Lane, sourceOwner?: object | null): Frame {
  const priorPlacement = frame.rulePlacements?.get(rule);
  let childFrame: Frame;
  if (priorPlacement?.parent === frame) {
    childFrame = priorPlacement;
  } else {
    childFrame = makeFrame(frame, rule.rules, collectMixins(rule.rules), collectDeclIndex(rule.rules), null);
    childFrame.sourceOwner = sourceOwner === undefined ? sourceOwnerForBody(rule.rules, frame, e) : sourceOwner;
    childFrame.outputOf = rule;

    /*
     * A rule whose selector is a bare `&` (`& { … }`, `& when (…) { … }`) writes into its
     * parent's selector, so its imports count in its parent's import-once scope
     * (orchestrator judgment under owner delegation 2026-10-07; ledger J14).
     */
    const selectors = rule.selector.selectors;
    if (selectors.length === 1 && selectors[0]!.type === 'SimpleSelector' && selectors[0]!.text === '&') {
      childFrame.importScope = importScopeOf(frame);
    }
  }
  (frame.rulePlacements ??= new Map()).set(rule, childFrame);
  return childFrame;
}

/**
 * [nesting] A composed list's branch flags when one of its branches is a parent unit
 * that carries what followed its `&` past a pseudo-element ({@link SplitBlock}), else
 * undefined.
 */
function composedSplitFlags(list: readonly string[], e: Lane): Uint8Array | undefined {
  const flags = e.s.pseudoElementLists.size === 0 ? undefined : e.s.pseudoElementLists.get(list);
  return flags !== undefined && flags.includes(PSEUDO_SUFFIXED) ? flags : undefined;
}

/**
 * [nesting] The branch flags of a rule's `visible` header when a branch in it gets a rule
 * of its own ({@link SplitBlock}), else undefined. A header the rule composed qualifies
 * through its parent units ({@link composedSplitFlags}), never a list the author wrote. A
 * header an extend wrote is the extend's list: every branch in it that carries a
 * pseudo-element followed by more is one of its own, the extender's and the target's
 * alike, as the extend plan reads them from the parser's tokens.
 */
function splitFlags(
  rule: Ruleset,
  visible: string[],
  headerComposed: string[],
  projection: ExtendResults | ExtendPlacementResults | null,
  e: Emit
): Uint8Array | undefined {
  return visible === headerComposed
    ? composedSplitFlags(headerComposed, e)
    : extendedSplitFlags(visible, projection?.suffixedByRule?.get(rule));
}

/** [nesting] An extended header's flags from the plan's suffixed branches ({@link ExtendResults.suffixedByRule}). */
function extendedSplitFlags(header: readonly string[], suffixed: ReadonlySet<string> | undefined): Uint8Array | undefined {
  if (suffixed === undefined) {
    return undefined;
  }
  let flags: Uint8Array | undefined;
  for (let i = 0; i < header.length; i++) {
    if (suffixed.has(header[i]!)) {
      (flags ??= new Uint8Array(header.length))[i] = PSEUDO_SUFFIXED;
    }
  }
  return flags;
}

function flattenWithHeader(
  rule: Ruleset,
  frame: Frame,
  at: Placement,
  e: Emit,

  /*
   * [nesting] the parent context this rule's BODY composes against — `rawComposed`,
   * minus the empty branches a root parentless `&` resolves to (`null` when the rule
   * is a transparent root group, so its children compose as root rules).
   */
  childComposed: string[] | null,
  headerComposed: string[],
  childAncestor: string
): MaybePromise<void> {
  /*
   * [extend] the rule's HEADER uses its fully-extended composed branches;
   * children still compose against the RAW composed selector and extend
   * independently (the composed model needs no parent-child override). Absent an
   * extend override the header is byte-identical to the no-extend serializer.
   */
  const projection = extendProjection(e);

  /*
   * [extend/splice] The static plan (`flatByRule`) is keyed on the rule NODE at its
   * own placement, but a ruleset called as a mixin splices that same node under a
   * NEW call-site selector, so there the composed call-site header is authoritative.
   * `flatByRule` only holds extend-TARGET rules, so this is a no-op for every other rule.
   */
  const flat = projection?.flatByRule.get(rule);
  const hoist = e.hoistMode ? projection?.hoistHeader.get(rule) : undefined;

  /*
   * [extend/dynamic] A rule reached through a dynamic expansion (a placing body, a
   * mixin call — including a ruleset called as a mixin — or an import inside a ruleset)
   * records its extend facts here, at its call-site placement; its path is the open
   * rules it composed under, and no evaluation is re-driven. A static rule at its own
   * placement is already in the pre-walk plan (ledger X12). The frame-chain splice
   * check runs only for a static rule the plan touched or the walk records — any
   * other rule keeps the O(1) path.
   */
  const dyn = e.dynamicExtend;
  const isStatic = placedStatically(rule, e);
  const viaCall = (flat !== undefined || hoist !== undefined || (dyn !== null && isStatic))
    && reachedViaMixinSplice(frame);
  const spliced = viaCall && (flat !== undefined || hoist !== undefined);
  const header0 = spliced
    ? headerComposed
    : e.hoistMode
      ? hoist ?? flat ?? headerComposed
      : flat ?? headerComposed;
  const recorded = dyn !== null && (!isStatic || viaCall);
  if (dyn !== null) {
    (recorded ? recordOpenRule : recordWalkTargets)(dyn, frame, e);
  }

  /*
   * [import:reference] drop the header branches that originate ONLY from hidden
   * `(reference)` rules; a rule left with no visible branch emits nothing (its body
   * still emits when the rule is pulled in as a mixin — a separate expansion path).
   * A hidden rule the deferred fold may still reveal emits a RESERVED block that the
   * fold rewrites or blanks: one the walk records here, or a planned one a recorded
   * extend may reach (#355). A placeholder rule is reserved the same way when an extend
   * may reveal it, whether the walk or the static plan holds it: `@include` placing
   * `%ph` (jess#499), and `%ph` at the root with its extender in a mixin.
   */
  let header = header0 === headerComposed && isUnmatched(header0, e.s.placeholderLists) ? null : visibleHeader(rule, header0, frame, e);
  const reserved = header === null && (e.referenceImportDepth > 0
    ? recorded || dyn?.revealRules?.has(rule) === true
    : dyn !== null && mayRevealPlaceholder(dyn, rule, e.extends));
  if (reserved) {
    header = header0.length > 0 ? header0 : headerComposed;
  }
  const referenceAncestor = header === null
    && (projection?.visibleReferenceRuleAncestors?.has(rule) === true
      || (dyn?.revealAncestors?.has(rule) === true && e.referenceImportDepth > 0));
  if (header === null && !referenceAncestor) {
    return;
  }
  const childFrame = activateRuleFrame(rule, frame, e);

  /*
   * [import:reference] A hidden parent selector can be structurally necessary
   * even though none of its own branches or leaves is visible: `.parent .target`
   * must compose before a visible `.target` extender can emit. Walk only the
   * constructs admitted by the typed extend preflight (rules, at-rules and
   * concrete `$for` placements); direct declarations and calls remain hidden.
   */
  if (referenceAncestor) {
    const hidden = makePlacement(noteShown(childComposed, false, e), MOOT_LEAVES, MOOT_FLUSH, childFrame);
    hidden.ancestor = childComposed === null ? null : childAncestor;
    hidden.important = at.important;
    hidden.expandBubbledSelectorList = at.expandBubbledSelectorList;
    const executeReferenceAncestor = () => mapMaybe(
      activateBodyDependencies(rule.rules, childFrame, e),
      () => walkReferenceAncestorBody(rule.rules, childFrame, hidden, e)
    );
    return withSourceOwner(e, childFrame.sourceOwner, executeReferenceAncestor);
  }

  /* `header` is non-null below; the reference-ancestor lane returned above. */
  const visible = header!;
  const split = splitFlags(rule, visible, headerComposed, projection, e);

  /*
   * [extend] An at-rule bubbled out of a rule an extend reached writes the rule's
   * declarations in it under the extended header: an extend reaches its target's
   * scope and every scope nested in it (EXTEND-SEMANTICS §8), so `.q:extend(.b all)`
   * gives `@media print { .b, .q { … } }` for `.b { @media print { … } }`.
   */
  if (visible !== headerComposed && childComposed !== null) {
    (e.extendedContexts ??= new Map()).set(childComposed, visible);
    if (split !== undefined) {
      e.s.pseudoElementLists.set(visible, split);
    }
  }
  const group: Leaf[] = [];
  const flush = (): MaybePromise<void> => {
    if (group.length || e.pendingLeafBlockCommentOwner === group) {
      const trailingBlockComments = takePendingLeafBlockComments(e, group);

      /*
       * [adjacent-merge] `at.composed` (the parent expansion this rule was composed
       * against) keys sibling merges: two nested rulesets with the same parent ref
       * and header merge; top-level rules (`at.composed === null`) never do.
       */
      return mapMaybe(flushBlock(
        visible, group, e, rule.selector, at.composed, trailingBlockComments, split
      ), () => {
        recordDynExtendSlot(e, rule, frame, visible, reserved);
        group.length = 0;
      });
    }
  };

  /*
   * [partition] A collapsed child is a cascade boundary: direct parent leaves on
   * either side must remain separate blocks in authored order. `trailing` holds
   * that ordered stream; it must never regroup a later parent declaration ahead
   * of an emitted child merely to make the selector output smaller.
   */
  const emitBlock = (
    leaves: Leaf[],
    trailingBlockComments: readonly string[]
  ): MaybePromise<void> => {
    if (leaves.length || trailingBlockComments.length !== 0) {
      return mapMaybe(flushBlock(
        visible, leaves, e, rule.selector, at.composed, trailingBlockComments, split
      ), () => {
        recordDynExtendSlot(e, rule, frame, visible, reserved);
      });
    }
  };
  const partition: Partition = {
    encounteredContainer: false,
    dropsContainers: false,
    trailing: [],
    trailingWithin: null,
    placement: e.importPlacement,
    boundary: e.dynamicExtend?.boundary ?? null,
    pending: [],
    emitBlock
  };
  const finish = (): MaybePromise<void> => {
    if (!partition.encounteredContainer) {
      return flush();
    }
    queueLeadingGroup(group, partition, e);
    flushPending(partition);
    return runTrailing(partition, 0, e.s);
  };

  /*
   * [G28] The rule's comments are trivia in its body span, replayed by its own
   * walk: each lands before the leaf that follows it, and one after the last
   * statement trails the block. Every placement of the rule writes its own copy.
   */
  const executeBody = (): MaybePromise<void> => {
    const bodyTrivia = bodyTriviaReplay(rule, e);
    const body = makePlacement(
      noteShown(childComposed, true, e), group, flush, childFrame,
      at.ownUnread || (at.composed !== null && selectorBuildsName(rule.selector)) || projection?.nestedPlan.get(rule)?.flatten === true
    );
    body.ancestor = childComposed === null ? null : childAncestor;
    body.partition = partition;
    body.important = at.important;
    body.expandBubbledSelectorList = at.expandBubbledSelectorList;
    body.bodyTrivia = bodyTrivia;
    return mapMaybe(
      mapMaybe(
        activateBodyDependencies(rule.rules, childFrame, e),
        () => walkBody(rule.rules, childFrame, body, e)
      ),
      () => {
        closeBodyTrivia(bodyTrivia, group, partition, e);
        return finish();
      }
    );
  };

  /*
   * A Ruleset can be rendered from an imported document before it is later called
   * as a ruleset-mixin. Its canonical body owns the imported document's source
   * identity in both placements, so nested `(inline)` imports resolve from that
   * document rather than the caller/root document, and its comments are read
   * from that document's trivia.
   */
  return withSourceOwner(e, childFrame.sourceOwner, executeBody);
}

/**
 * [partition] Queue a collapsed child to emit after its parent's block. One an import
 * body queued emits under that import's placement and boundary
 * ({@link withImportPlacement}), not under the parent's, which `trailing` runs under:
 * a rule of a sheet imported inside a ruleset projects as that copy's.
 */
function queueContainer(p: Later, e: Emit, within: RecursiveCall | undefined, emit: () => MaybePromise<void>): void {
  const placement = e.importPlacement;
  const boundary = e.dynamicExtend?.boundary ?? null;

  /* It runs under the holds it was placed under, so a detached ruleset that calls itself from a nested rule reads an earlier binding of its name, or none. */
  const run = heldLater(e.excluded, emit);
  queueTrailing(p, placement === p.placement && boundary === p.boundary
    ? run
    : () => withImportPlacement(e, placement, boundary, run), within);
}

/** [partition] Queue the direct leaves preceding a collapsed child as one parent block. */
function queueLeadingGroup(group: Leaf[], p: Partition, e: Emit): void {
  if (group.length || e.pendingLeafBlockCommentOwner === group) {
    const batch = group.splice(0, group.length);
    let trailingBlockComments = takePendingLeafBlockComments(e, group);
    const emit = (additionalBlockComments?: string[]): MaybePromise<void> => {
      if (additionalBlockComments !== undefined) {
        if (trailingBlockComments.length === 0) {
          trailingBlockComments = additionalBlockComments;
        } else {
          trailingBlockComments.push(...additionalBlockComments);
        }
        return;
      }
      return p.emitBlock(batch, trailingBlockComments);
    };
    p.lastLeadingGroup = batch;
    p.lastLeadingEmission = emit;
    queueTrailing(p, emit, undefined);
  }
}

/** [partition] Move any buffered post-child leaf run into `trailing` as one block. */
function flushPending(p: Partition): void {
  if (p.pending.length) {
    const batch = p.pending;
    p.pending = [];
    queueTrailing(p, () => p.emitBlock(batch, EMPTY_LEAF_BLOCK_COMMENTS), undefined);
  }
}

/**
 * [partition] Defer a collapsed child to after its parent's block: the leaves
 * before it become one block, and the ones after it buffer for the next. A map
 * capture drops the child instead, so every declaration stays in its group.
 */
function deferContainer(group: Leaf[], p: Partition, e: Emit, within: RecursiveCall | undefined, emit: () => MaybePromise<void>): void {
  if (p.dropsContainers) {
    return;
  }
  queueLeadingGroup(group, p, e);
  flushPending(p);
  p.encounteredContainer = true;
  queueContainer(p, e, within, emit);
}

/**
 * [partition] The partition of a mixin call read as a map ({@link declMapFromMixinCall},
 * {@link forItemsFromMixinCall}): a map is the call's declarations, in source
 * order, so its nested rules are dropped rather than partitioning them.
 */
function capturePartition(): Partition {
  return { encounteredContainer: false, dropsContainers: true, trailing: [], trailingWithin: null, placement: undefined, boundary: null, pending: [], emitBlock: MOOT_FLUSH };
}

/** Whether the document being evaluated is `.less`: the one place this file asks. */
function isLessDocument(e: Lane): boolean {
  const lessDocument = e.s.context?.sourceContext?.plugin?.supportedExtensions?.includes('.less') === true;
  return lessDocument;
}

/**
 * What a rule's nested body writes once it is all read, as a flattened rule's
 * partition does: a Less `$prop`, and a variable a mixin left, is the last in the
 * rule wherever it is read, so both outputs give the same value (ledger V19).
 * `null` writes each part where it stands: in another dialect a `$x` is read as of
 * where it is written, and an at-rule's body is written in place in both outputs.
 */
function bodyLater(e: Emit): Later | null {
  return isLessDocument(e) ? { trailing: [], trailingWithin: null, placement: e.importPlacement, boundary: e.dynamicExtend?.boundary ?? null } : null;
}

/**
 * Write now, or `later`, in the document that wrote it and as hidden
 * as it is here. What another dialect's document writes into a `.less` rule is
 * written where it stands, after what is held: its `$x` is live. `inPlace: false`
 * leaves that to the write that follows, for one that cannot wait.
 */
function writeLater(later: Later | null, e: Emit, within: RecursiveCall | undefined, write: () => MaybePromise<void>, inPlace?: boolean): MaybePromise<void> {
  if (later === null) {
    return write();
  }
  const { referenceImportDepth } = e;
  const document = e.s.context?.documentContext;
  queueContainer(later, e, within, () => {
    const outer = e.referenceImportDepth;
    e.referenceImportDepth = referenceImportDepth;
    return afterSettled(() => withSourceOwner(e, document, write), () => {
      e.referenceImportDepth = outer;
    });
  });
  return inPlace ?? !isLessDocument(e) ? writeHeld(later, e) : undefined;
}

/**
 * Write what `later` holds, outside the read this is called in: `.b { @r(); } @r();`
 * writes `.b` while `@r` is being read. The comments that wait for the body's next
 * leaf wait on.
 */
function writeHeld(later: Later | null, e: Emit): MaybePromise<void> {
  const { pendingLeafBlockComments, pendingLeafBlockCommentOwner } = e;
  return later === null || later.trailing.length === 0
    ? undefined
    : mapMaybe(unheld(e.excluded, () => runTrailing(later, 0, e.s)), () => {
        e.pendingLeafBlockComments = pendingLeafBlockComments;
        e.pendingLeafBlockCommentOwner = pendingLeafBlockCommentOwner;
        later.trailing.length = 0;
        later.trailingWithin = null;
      });
}

/** [partition] Buffer every ordinary leaf after an emitted collapsed child. */
function addLeaf(group: Leaf[], partition: Partition | null, leaf: Leaf, e: Emit): void {
  const pendingBlockComments = e.pendingLeafBlockCommentOwner === group
    ? e.pendingLeafBlockComments
    : null;
  if (pendingBlockComments !== null) {
    e.pendingLeafBlockComments = null;
    e.pendingLeafBlockCommentOwner = null;
    leaf.leadingBlockComments = pendingBlockComments;
  }
  if (partition && partition.encounteredContainer) {
    partition.pending.push(leaf);
  } else {
    group.push(leaf);
  }
}

/**
 * Sparse comment cursor over one body while it is walked. A comment between two
 * statements is queued, in source order, onto the leaf written next; a comment
 * inside a statement belongs to that statement's own writer.
 */
interface BodyTriviaReplay {
  readonly table: CommentTable;
  readonly end: number;
  index: number;

  /** The end of the last declaration walked: the run starting there is its inline comment. */
  declarationEnd: number | undefined;

  /** The states {@link EmittedTrivia.openCopy} saved, indexed from the body's first run. */
  readonly saved: SavedRuns | undefined;
}

/**
 * Open the comment replay for ONE written copy of a body — a rule at its place,
 * a mixin call, a detached ruleset call, a ruleset argument, a loop iteration:
 * its runs are freed for this copy, and {@link EmittedTrivia.closeCopy}
 * restores them once the body is walked.
 */
function bodyTriviaReplay(owner: object, e: Emit, span?: ReplaySpan): BodyTriviaReplay | undefined {
  const trivia = e.s.trivia;
  if (trivia === undefined) {
    return undefined;
  }
  const table = commentTableOf(trivia);
  if (table.runs.length === 0) {
    return undefined;
  }
  let start = span?.start ?? bodyStartOf(owner);
  let end: number;
  if (span !== undefined) {
    end = span.end;
  } else if (start === NO_SPAN) {
    const body = bodySpanForTriviaReplay(owner, e);
    if (body === undefined) {
      return undefined;
    }
    start = body.start;
    end = body.end;
  } else {
    end = bodyEndOf(owner);
  }
  const low = firstRunAtOrAfter(table, start);
  return low < table.runs.length && table.runStart[low]! < end
    ? { table, end, index: low, declarationEnd: undefined, saved: e.emittedBlockTrivia.openCopy(table, low, end) }
    : undefined;
}

/**
 * Take the body's comment runs from the cursor up to offset `end` that nothing
 * owns yet, as text. An exact declaration-tail run (at `inlineStart`) stays
 * leaf-owned, so it keeps its inline placement when the leaves are written.
 */
function takeBodyTrivia(
  replay: BodyTriviaReplay,
  end: number,
  inlineStart: number | undefined,
  e: Emit
): string[] | undefined {
  let comments: string[] | undefined;
  const table = replay.table;
  while (replay.index < table.runs.length) {
    const i = replay.index;
    if (table.runStart[i]! >= end || table.runStart[i]! >= replay.end) {
      break;
    }
    replay.index++;
    if (
      table.runStart[i] !== inlineStart
      && table.runEnd[i]! <= replay.end
      && !e.emittedBlockTrivia.hasIndex(table, i)
      && runHasBlockComment(table, i)
    ) {
      pushRunComments(table, i, comments ??= [], e);
    }
  }
  return comments;
}

function queueBodyTriviaBefore(
  replay: BodyTriviaReplay | undefined,
  before: Statement,
  group: Leaf[],
  e: Emit
): void {
  if (replay === undefined) {
    return;
  }
  const end = statementStartOf(before);
  if (end === undefined) {
    return;
  }
  const comments = takeBodyTrivia(replay, end, replay.declarationEnd, e);
  if (comments !== undefined) {
    queueLeafBlockComments(e, group, comments);
  }
}

/**
 * Queue the comments before `node` onto the next leaf, then step over the
 * comments `node` writes itself — an at-rule body walk's one replay step.
 */
function replayBodyTriviaBefore(replay: BodyTriviaReplay | undefined, node: Statement, group: Leaf[], e: Emit): void {
  queueBodyTriviaBefore(replay, node, group, e);
  if (node.type === 'Declaration' || ownsItsComments(node, true)) {
    skipBodyTrivia(replay, node, e);
  }
}

/**
 * Step the replay over one statement's own span. A comment inside a declaration
 * value, a nested rule, an at-rule, a call's arguments or a loop body belongs
 * to that statement's writer, never to the block the statement sits in.
 */
function skipBodyTrivia(replay: BodyTriviaReplay | undefined, statement: Statement, e: Emit): void {
  if (replay === undefined) {
    return;
  }
  const table = replay.table;
  const end = statementEndOf(statement);
  if (end === undefined) {
    /*
     * A custom property is unspanned (its value keeps its comments, and a span
     * would claim the run after it). The comments inside its value, and its
     * trailing edge, are the value's own (customPropertyValueWithTrivia):
     * claimed, not stepped over, so the comments before them stay in place for
     * the next statement.
     */
    const value = statement.type === 'Declaration' && !isValueSlotArray(statement.value) ? statement.value : undefined;
    const valueStart = value === undefined ? NO_SPAN : sourceStartOf(value);
    if (valueStart !== NO_SPAN) {
      const valueEnd = sourceEndOf(value!);
      for (let i = Math.max(replay.index, firstRunAtOrAfter(table, valueStart)); i < table.runs.length && table.runStart[i]! < valueEnd; i++) {
        if (table.runEnd[i]! <= valueEnd) {
          e.emittedBlockTrivia.addIndex(table, i);
        }
      }
      const trailing = commentRunStartingAt(table, valueEnd);
      if (trailing >= 0 && runHasBlockComment(table, trailing)) {
        e.emittedBlockTrivia.addIndex(table, trailing);
      }
    }
    return;
  }
  while (replay.index < table.runs.length && table.runStart[replay.index]! < end) {
    replay.index++;
  }
  replay.declarationEnd = statement.type === 'Declaration' ? end : undefined;
}

/**
 * Whether a statement writes the comments inside its own span (see
 * {@link skipBodyTrivia}). A collapsed nested rule is decided where it is
 * placed: one merged into this block (`& { … }`) is walked with this body's
 * replay, so its comments land between the leaves around them.
 */
function ownsItsComments(node: Statement, nested: boolean): boolean {
  switch (node.type) {
    case 'Ruleset':
      return nested;
    case 'AtRuleBlock':
    case 'AtRuleStatement':
    case 'UnknownAtRuleBlock':
    case 'StyleImport':
    case 'ModuleImport':
    case 'MixinCall':
    case 'Apply':
    case 'Reference':
    case 'FunctionCall':
    case 'For':
      return true;
    default:
      return false;
  }
}

/** Append run `i`'s comment texts and take ownership, if it carries any. */
function pushRunComments(table: CommentTable, i: number, into: string[], e: Emit): void {
  const from = table.commentAt[i]!;
  const to = table.commentAt[i + 1]!;
  if (from === to) {
    return;
  }
  const src = table.src!;
  e.emittedBlockTrivia.addIndex(table, i);
  for (let c = from; c < to; c++) {
    into.push(src.slice(table.commentStart[c]!, table.commentEnd[c]!));
  }
}

/** {@link queueBodyTriviaTail}, then close this copy of the body's trivia. */
function closeBodyTrivia(replay: BodyTriviaReplay | undefined, group: Leaf[], partition: Partition | null, e: Emit): void {
  queueBodyTriviaTail(replay, group, partition, e);
  e.emittedBlockTrivia.closeCopy(replay);
}

function queueBodyTriviaTail(
  replay: BodyTriviaReplay | undefined,
  group: Leaf[],
  partition: Partition | null,
  e: Emit
): void {
  if (replay === undefined) {
    return;
  }
  const target = partition?.encounteredContainer === true && partition.lastLeadingGroup !== undefined
    ? partition.lastLeadingGroup
    : group;
  const comments = takeBodyTrivia(replay, replay.end, replay.declarationEnd, e);
  if (comments !== undefined) {
    if (target === partition?.lastLeadingGroup && partition.lastLeadingEmission !== undefined) {
      partition.lastLeadingEmission(comments);
    } else {
      queueLeafBlockComments(e, target, comments);
    }
  }
}

/** What a body writes once it is all read ({@link bodyLater}). */
interface Later extends Trailing {

  /** The import placement and extend boundary `trailing` runs under ({@link queueContainer}). */
  placement: object | undefined;
  boundary: ExtendBoundary | null;
}

/**
 * [partition] Deferred-container ordering for a flattened Ruleset. Ordinary direct
 * leaves after any collapsed child enter `pending` and emit in a later parent
 * block. This preserves CSS cascade order: no declaration may cross a collapsed
 * nested rule to coalesce selector output. Passing `null` (top level, at-rule
 * bodies) keeps every rule inline in source order.
 */
interface Partition extends Later {
  encounteredContainer: boolean;

  /** A map capture ({@link capturePartition}): a container is dropped where it stands. */
  readonly dropsContainers: boolean;

  /** Buffered trailing declarations awaiting the next boundary (a run → one block). */
  pending: Leaf[];

  /** Emit a run of leaves as ONE block reusing this ruleset's header + merge key. */
  emitBlock: (
    leaves: Leaf[],
    trailingBlockComments: readonly string[]
  ) => MaybePromise<void>;

  /** The direct run that immediately precedes the next collapsed child. */
  lastLeadingGroup?: Leaf[];

  /** Its queued writer; an argument transfers body-tail trivia before emission. */
  lastLeadingEmission?: (additionalBlockComments?: string[]) => MaybePromise<void>;
}

/**
 * Where a walked body writes its output: everything {@link walkBody} needs
 * besides the statements, their scope and the render. Every placement is built
 * by {@link makePlacement}, so all of them share one field set in one order. Its
 * builder then assigns, by name, the fields in which its body differs (a
 * {@link PlacementDraft}), and hands it to a walk, which only reads it.
 */
interface Placement {
  /** [nesting] The selector list the body's rules compose against; null outside any rule. */
  readonly composed: string[] | null;

  /**
   * [nesting] Opaque accumulated ancestor for `&`-less child joins; null joins
   * against `composed` itself, as one unit ({@link wrapIsList}).
   */
  readonly ancestor: string | null;

  /** [partition] The direct leaves of the block the body writes into, and their writer. */
  readonly group: Leaf[];
  readonly flush: () => MaybePromise<void>;
  readonly partition: Partition | null;

  /** The queue a body without a partition writes through ({@link bodyLater}); null writes in place. */
  readonly later: Later | null;

  /** The call whose body this is: a container the body defers still runs inside the call (`Trailing.trailingWithin`). */
  readonly within: RecursiveCall | undefined;

  /** Call-level `!important` forced onto the body's declarations. */
  readonly important: boolean;

  /**
   * A flattened at-rule body here does not make its own declarations readable:
   * `$color` in it is the enclosing rule's. So it is in a rule written flattened in
   * both outputs, its `&` building a name (`&-x`) or an extend raising it, where
   * that has always been the value.
   */
  readonly ownUnread: boolean;

  /** Less `$property` visibility owner. */
  readonly propertyScope: Frame;

  /** The body is a `$apply`'d rule's: its declarations are marked `fromApply`. */
  readonly applyExpansion: boolean;

  /**
   * The body is a called value lambda's ({@link invokeValueLambda}): its
   * `result:` declarations are the call's value, checked where the call writes
   * it, so the walk skips them.
   */
  readonly lambdaBody: boolean;
  readonly expandBubbledSelectorList: boolean;
  readonly bodyTrivia: BodyTriviaReplay | undefined;

  /*
   * [V19] Nested write-projection state, used only when the serialize boundary
   * selected `collapseNesting:false` (`nested === true`). The collapsed fields
   * above are moot when nested; the nested fields below are moot when collapsed.
   */
  readonly nested: boolean;
  readonly source: NestedHeaderSource | null;

  /** For a raised rule, written nested under no rule (`source` null): the header it was written under, which a name built on it is composed against. */
  readonly risenFrom: NestedHeaderSource | null;
  readonly sharedLeaves: NestedLeafBuffer | undefined;
  readonly owner: object | undefined;
}

/** A {@link Placement} its builder is still filling in. */
type PlacementDraft = { -readonly [K in keyof Placement]: Placement[K] };

/**
 * The one constructor of {@link Placement}: a body whose rules compose against
 * `composed` (null outside any rule), written into `group`, whose leaves `flush`
 * writes as one block, in the collapsed projection. Every other field starts
 * neutral; the builder assigns the ones its body changes before handing the
 * placement to a walk.
 */
function makePlacement(
  composed: string[] | null,
  group: Leaf[],
  flush: () => MaybePromise<void>,
  propertyScope: Frame,
  ownUnread = false
): PlacementDraft {
  return {
    composed,
    ancestor: null,
    group,
    flush,
    partition: null,
    later: null,
    within: undefined,
    important: false,
    ownUnread,
    propertyScope,
    applyExpansion: false,
    lambdaBody: false,
    expandBubbledSelectorList: false,
    bodyTrivia: undefined,
    nested: false,
    source: null,
    risenFrom: null,
    sharedLeaves: undefined,
    owner: undefined
  };
}

/**
 * The placement of a body walked in place of one statement of the body `at`
 * places: a callable's body (a mixin, a detached ruleset, a `$apply`'d rule, a
 * loop iteration), a control-flow branch or an imported sheet. It writes where
 * `at` writes, under its own comment replay (`bodyTrivia`), and is not a
 * bubbled selector list. In the nested projection a callable's leaves join
 * `inline`, the leaf buffer of the walk the statement is in; a body given no
 * `inline` writes into a leaf buffer of its own.
 */
function splicePlacement(
  at: Placement,
  inline: NestedLeafBuffer | undefined,
  bodyTrivia: BodyTriviaReplay | undefined,
  applyExpansion = at.applyExpansion,
  within = at.within
): PlacementDraft {
  const body = makePlacement(at.composed, at.group, at.flush, at.propertyScope, at.ownUnread);
  body.ancestor = at.ancestor;
  body.partition = at.partition;
  body.later = at.later;
  body.within = within;
  body.important = at.important;
  body.applyExpansion = applyExpansion;
  body.lambdaBody = at.lambdaBody;
  body.bodyTrivia = bodyTrivia;
  body.nested = at.nested;
  body.source = at.source;
  body.sharedLeaves = inline;
  return body;
}

/**
 * Run a sheet imported in a rule as that rule's body: its leaves join the
 * rule's own (`inline` is the nested buffer; a collapsed body shares
 * `at.group`), and its leading comments wait for its first leaf.
 * {@link expandStyleImport} leaves those comments to this dispatcher. The own
 * declarations of a `(reference)` sheet (`hidden`) join a group nothing writes.
 */
function importedSheet(at: Placement, inline: NestedLeafBuffer | undefined, hidden: boolean, e: Emit) {
  return (document: Stylesheet, importFrame: Frame): MaybePromise<void> => {
    const body = splicePlacement(at, inline, undefined, false);
    if (hidden) {
      body.group = [];
      body.flush = MOOT_FLUSH;
      body.partition = null;
    } else {
      emitLeadingDocumentBlockComments(e, '', inline?.leaves ?? (at.nested ? undefined : at.group));
    }
    return walkBody(document.rules, importFrame, body, e);
  };
}

/**
 * The placement of a body the nested projection writes into a leaf buffer of
 * its own: the document's, or a nested rule's or at-rule's. Its rules nest under
 * the header `source` (null outside any rule), as a collapsed body's compose
 * against `composed`. Its builder assigns the other fields its body changes.
 */
function nestedPlacement(source: NestedHeaderSource | null, propertyScope: Frame, owner?: object, later: Later | null = null): PlacementDraft {
  const at = makePlacement(null, MOOT_LEAVES, MOOT_FLUSH, propertyScope);
  at.nested = true;
  at.source = source;
  at.owner = owner;
  at.later = later;
  return at;
}

/*
 * [V19] The single source-order body evaluator. It dispatches every `Statement`
 * kind exactly once, resolving the lookup-dependent facts (property publication,
 * callable selection, control-flow, imports, trivia ownership) that must never
 * depend on the output setting, then hands each placement to the selected write
 * projection. `collapseNesting` selects the projection ONCE at the serialize
 * boundary and is threaded here as `Placement.nested`; no evaluator, lookup,
 * expansion, control-flow, or import path reads the setting again.
 *
 * The COLLAPSED projection (`nested === false`) owns selector composition,
 * parent-block partitioning, at-rule bubbling and flattened block layout via the
 * `composed`/`ancestor`/`group`/`flush`/`partition` state. The NESTED projection
 * (`nested === true`) owns authored selector headers, nesting indentation,
 * adjacent-block coalescing and the extend-driven hoist projection via the
 * `buf`/`sharedLeaves`/`source`/`placement` state. The two never both run
 * in one render.
 */
const MOOT_LEAVES: Leaf[] = [];
const MOOT_FLUSH = (): void => {};
const NOOP_BEFORE_STATEMENT = (_node: Statement): void => {};
const NOOP_TRAILING_TRIVIA = (): void => {};

function walkBody(statements: Statement[], frame: Frame, at: Placement, e: Emit): MaybePromise<void> {
  const {
    composed, group, flush, partition, later, within, important: imp, propertyScope,
    applyExpansion, lambdaBody, nested, source, sharedLeaves, owner
  } = at;
  let bodyTrivia = at.bodyTrivia;

  /*
   * buffer consecutive DIRECT leaves so a `+`/`+_` merge group can fold at
   * last-occurrence; flush when an interrupting nested rule/at-rule appears. Only
   * a nested projection buffers; the collapsed projection places into `group`.
   */
  const buf: Leaf[] = nested ? (sharedLeaves?.leaves ?? []) : MOOT_LEAVES;

  /*
   * [G28] A nested rule's own body: this walk owns its comment replay
   * ({@link bodyTriviaReplay}), queued before each statement like every other
   * body's. A shared or inline walk uses the replay it was handed.
   */
  const ownsReplay = nested && sharedLeaves === undefined && owner !== undefined && bodyTrivia === undefined;
  if (ownsReplay) {
    bodyTrivia = bodyTriviaReplay(owner, e);
  }
  let rootTriviaCursor: number | undefined;

  /* [nested] The leaf buffer a callable's body joins ({@link splicePlacement}); undefined when collapsed. */
  let inlineLeaves: NestedLeafBuffer | undefined;
  let flushBuf: () => void = MOOT_FLUSH;

  /** Place a statement that is no leaf after the leaves before it: `deferContainer`'s order in a partition. */
  const placeStatement = (node: Statement, write: () => MaybePromise<void>): MaybePromise<void> => {
    if (partition !== null) {
      return deferContainer(group, partition, e, within, write);
    }
    if (!nested) {
      return mapMaybe(flush(), () => writeLater(later, e, within, write));
    }
    flushBuf();
    emitBeforeRootStatement(node);
    return mapMaybe(writeLater(later, e, within, write), () => markAfterRootStatement(node));
  };
  let emitBeforeRootStatement: (node: Statement) => void = NOOP_BEFORE_STATEMENT;
  let markAfterRootStatement: (node: Statement) => void = NOOP_BEFORE_STATEMENT;
  let emitTrailingRootTrivia: () => void = NOOP_TRAILING_TRIVIA;
  let placeLeaf: (leaf: Leaf) => void;
  if (nested) {
    flushBuf = sharedLeaves?.flush ?? (() => {
      if (buf.length === 0 && e.pendingLeafBlockCommentOwner !== buf) {
        return;
      }
      const trailingBlockComments = takePendingLeafBlockComments(e, buf);
      const leaves = later === null ? buf : buf.slice();
      void writeLater(later, e, within, () => {
        const mergeMode = mergeGroupMode(leaves);
        if (mergeMode !== MERGE_NONE) {
          mergeFold(
            leaves,
            e,
            blockIndent(e),
            emitNestedLeaf,
            mergeMode
          );
        } else {
          forEachOwnerRun(leaves, e, emitNestedLeafOwned, SYNC_LEAF_FLUSH);
        }
        if (trailingBlockComments.length !== 0) {
          const indent = blockIndent(e);
          for (const comment of trailingBlockComments) {
            putBlockComment(e, indent, comment);
          }
        }
      }, false);
      buf.length = 0;
    });
    inlineLeaves = sharedLeaves ?? { leaves: buf, flush: flushBuf };
    rootTriviaCursor = frame.parent === null && sharedLeaves === undefined ? 0 : undefined;

    /*
     * Every root statement of the document, not just this walk's: a document
     * split at its imports is walked in runs, and each run's replay starts at
     * the document's start.
     */
    const rootTriviaExclusions = rootTriviaCursor === undefined
      ? []
      : (frame.statements ?? statements).map((statement) => {
          const start = statementStartOf(statement);
          const end = statementEndOf(statement);
          return start === undefined || end === undefined ? undefined : { start, end };
        }).filter(span => span !== undefined);
    emitBeforeRootStatement = (node: Statement): void => {
      if (rootTriviaCursor === undefined) {
        return;
      }
      emitBlockCommentTriviaBetween(e, rootTriviaCursor, statementStartOf(node), '', rootTriviaExclusions);
    };
    markAfterRootStatement = (node: Statement): void => {
      if (rootTriviaCursor === undefined) {
        return;
      }
      rootTriviaCursor = statementEndOf(node) ?? rootTriviaCursor;
    };
    emitTrailingRootTrivia = (): void => {
      if (rootTriviaCursor === undefined) {
        return;
      }
      emitTopLevelBlockCommentsBetween(e, rootTriviaCursor, Number.MAX_SAFE_INTEGER, '');
    };
    placeLeaf = (leaf: Leaf): void => {
      const pendingBlockComments = e.pendingLeafBlockCommentOwner === buf
        ? e.pendingLeafBlockComments
        : null;
      if (pendingBlockComments !== null) {
        e.pendingLeafBlockComments = null;
        e.pendingLeafBlockCommentOwner = null;
        leaf.leadingBlockComments = pendingBlockComments;
      }
      buf.push(leaf);
    };
  } else {
    placeLeaf = (leaf: Leaf): void => {
      addLeaf(group, partition, leaf, e);
    };
  }

  /* The arm an `if()` takes, and each turn of a `$while`, is walked as part of this body. */
  const walk = (list: Statement[], start: number): MaybePromise<void> => {
    for (let index = start; index < list.length; index++) {
      const node = list[index]!;
      if (node.type !== 'Declaration' && node.type !== 'Comment') {
        queueBodyTriviaBefore(bodyTrivia, node, nested ? buf : group, e);
        if (ownsItsComments(node, nested)) {
          skipBodyTrivia(bodyTrivia, node, e);
        }
      }

      /*
       * Root sibling grouping is source-adjacent only. Any non-Ruleset—including a
       * silent declaration/definition—forms a hard boundary. (Nested projection only.)
       */
      if (nested && frame.parent === null && node.type !== 'Ruleset') {
        e.lastBlock.parentKey = null;
      }
      switch (node.type) {
        case 'Declaration':
        case 'Comment': {
          /*
           * Lookup publication, nested-property expansion, and the monomorphic
           * placement shape are evaluator facts shared by both output projections.
           */
          if ((nested && e.referenceImportDepth > 0 && e.reservedRules === 0) || (lambdaBody && node.type === 'Declaration' && node.name === 'result')) {
            break;
          }
          evaluateLeafStatement(
            node,
            frame,

            /* An `if()` arm a mixin writes in a nested at-rule keeps its own to the mixin: an earlier `$prop` waits past it. */
            nested && later === null && sharedLeaves === undefined ? frame : propertyScope,
            e,
            imp,
            applyExpansion,
            bodyTrivia,
            nested ? buf : group,
            placeLeaf
          );
          break;
        }
        case 'Ruleset': {
          if (nested) {
            /* [import:reference] With extends recorded, a hidden rule is written as a RESERVED block a fold may reveal, as the flat writer has it. */
            if (e.referenceImportDepth > 0 && e.dynamicExtend === null) {
              break;
            }

            /*
             * A rule a mixin's body places keeps its authored `&` header, as any
             * nested rule does: nested inside the caller, `&` already is the
             * caller (jess#345).
             */
            const emitted = placeStatement(node, () => expandRule(node, frame, at, e));
            if (isThenable(emitted)) {
              return emitted.then(() => walk(list, index + 1));
            }
            break;
          }

          /*
           * a null `composed` (top-level mixin/detached call) keeps nested
           * rules at the top level (own-strings), not composed against `[]`.
           */
          const rule = node;

          /*
           * [guards/&-merge] A nested rule whose selector composes to EXACTLY the
           * enclosing block's selector (a bare `&`, e.g. `& when (@c) { … }`) is not
           * a separate rule: its (guard-passing) body flows into THIS block, in place,
           * rather than opening a duplicate same-selector block. This yields the v5
           * single-block output (`.x { width; color; height }`) for `.x { width; &
           * when(c){color} & when(c){height} }`.
           */
          if (composed !== null && isSelfComposed(rule, composed, frame, e)) {
            const emitSelf = (passes: boolean): MaybePromise<void> => {
              if (!passes) {
                return;
              }

              /*
               * Its body is this block's, written at this body's placement, and its
               * imports count in this block's import-once scope.
               */
              const selfFrame = makeFrame(frame, rule.rules, collectMixins(rule.rules), collectDeclIndex(rule.rules), null);
              selfFrame.importScope = importScopeOf(frame);
              return walkBody(rule.rules, selfFrame, at, e);
            };
            const passes = ruleGuardPasses(rule, frame, e);
            const emitted = mapMaybe(passes, emitSelf);
            if (isThenable(emitted)) {
              return emitted.then(() => walk(list, index + 1));
            }
            break;
          }

          /*
           * [partition] Queue the leading parent block before this collapsed child.
           * Without a partition (top level / at-rule body) it flushes and emits
           * inline in source order.
           */
          skipBodyTrivia(bodyTrivia, rule, e);
          const placed = placeStatement(rule, () => expandRule(rule, frame, at, e));
          if (isThenable(placed)) {
            return placed.then(() => walk(list, index + 1));
          }
          break;
        }
        case 'MixinCall': {
          const expanded = expandCall(node, frame, at, e, inlineLeaves);
          if (isThenable(expanded)) {
            return expanded.then(() => walk(list, index + 1));
          }
          break;
        }
        case 'Apply': {
          const expanded = expandApply(node, frame, at, e, inlineLeaves);
          if (isThenable(expanded)) {
            return expanded.then(() => walk(list, index + 1));
          }
          break;
        }
        case 'Reference': {
          const expanded = expandReferenceCall(node, frame, at, e, inlineLeaves);
          if (isThenable(expanded)) {
            return expanded.then(() => walk(list, index + 1));
          }
          break;
        }
        case 'For': {
          const expanded = expandFor(node, frame, at, e, inlineLeaves);
          if (isThenable(expanded)) {
            return expanded.then(() => walk(list, index + 1));
          }
          break;
        }
        case 'If':
        case 'While': {
          const emitted = runBranches(node, frame, e, rules => walk(rules, 0), flushBuf);
          if (isThenable(emitted)) {
            return emitted.then(() => walk(list, index + 1));
          }
          break;
        }
        case 'AtRuleBlock': {
          /*
           * [import:reference] A hidden `(reference)` at-rule in a body — a reserved
           * rule's, or a `(reference)` sheet's imported inside a ruleset — renders only
           * where an extend may reveal a rule in it: one the plan revealed, or any while
           * the walk records extends (a reserved container the deferred fold blanks
           * when nothing in it is revealed).
           */
          if (e.referenceImportDepth !== 0 && e.dynamicExtend === null && !referenceAtRuleShown(node, e, composed)) {
            break;
          }
          if (nested) {
            /* One in a reserved rule is part of that rule's block, which the fold keeps, empties or drops. */
            const emitted = placeStatement(node, () => endRevealContainer(e.reservedRules > 0 ? -1 : revealContainerStart(node, e), e, expandAtRuleBlock(node, frame, at, e)));
            if (isThenable(emitted)) {
              return emitted.then(() => walk(list, index + 1));
            }
            break;
          }

          /*
           * [atrule-bubbling] an at-rule nested inside a ruleset body PROJECTS to this
           * block level (flat mode already emits everything at `e.depth`), carrying the
           * enclosing composed selector as its body context so a bubbleable at-rule
           * wraps the ruleset's selector inside. The decl group flushes first so the
           * at-rule sits after the ruleset's own block, matching Less's bubbling order.
           *
           * [atrule-nested] `@starting-style` / unknown at-rules stay INSIDE this
           * block (no bubble): buffer with the decl group so they emit in source
           * order within the parent ruleset. Everything else bubbles out — a bubbling
           * at-rule is a container, so (partitioned) it defers to `trailing` after the
           * leading block, matching the legacy flatten order.
           */
          if (staysNested(node.name)) {
            /* Its own body is written later, inside the call it was placed in; bound, not wrapped, so the write adds no stack frame per level. */
            const body = makePlacement(LEAF_OF_RULE, MOOT_LEAVES, MOOT_FLUSH, frame);
            body.important = imp;
            const leaf = evaluatedLeaf(node, frame);
            leaf.within = within;
            leaf.held = heldLater(e.excluded, expandAtRuleBlock.bind(null, node, frame, body, e));
            addLeaf(group, partition, leaf, e);
            break;
          }

          /*
           * [atrule-nest] A bubbleable at-rule projects to the level of its nearest
           * enclosing stay-open at-rule body: the selectors it bubbles THROUGH are
           * re-emitted inside it, so they add no output nesting, but each enclosing
           * `@media`/`@supports`/… body does. Its header indent is therefore the
           * enclosing at-rule-body count (`atRuleBodyDepth`) — 0 at the document root
           * (flush), 1 directly inside one `@media`, and so on — rather than the
           * ambient `e.depth`, which also counts the bubbled-through selector blocks.
           */
          const targetDepth = e.atRuleBodyDepth;
          const emitAt = (): MaybePromise<void> =>
            atDepth(e, targetDepth - e.depth, () => endRevealContainer(revealContainerStart(node, e), e, expandAtRuleBlock(node, frame, at, e)));
          const placed = placeStatement(node, emitAt);
          if (isThenable(placed)) {
            return placed.then(() => walk(list, index + 1));
          }
          break;
        }
        case 'AtRuleStatement': {
          /* [charset] Written only at the top of the output ({@link hoistCharsets}), never where it stands. */
          if (isCharset(node) || writeHoistedCssImport(node, composed === null && e.depth === 0, frame, e)) {
            break;
          }
          const emitStatement = (): void => emitAtRuleStatement(node, frame, e);
          if (nested) {
            void placeStatement(node, emitStatement);
            break;
          }

          /*
           * [diagnostic] An SCSS `@debug`/`@warn`/`@error` reports (or halts) and
           * emits no CSS. Guard here as well as in `emitAtRuleStatement`: the
           * flatten path would otherwise treat a diagnostic in a selector context
           * as a nested leaf (`staysNested` is true for these names) and never
           * reach that function. The marker (not the name) scopes this to SCSS.
           */
          if (isDiagnosticStatement(node)) {
            emitDiagnosticDirective(node, frame, e);
            break;
          }

          /*
           * A leaf only exists inside a SELECTOR context: the group it joins is
           * flushed as `<selector> { … }`. In a root-level control-flow body
           * (`@if true { @import "a.css"; }`) there is no selector, and flushing
           * the group would invent an anonymous ` { … }` wrapper around the
           * statement. Emit it at the current cursor instead — where a plain CSS
           * `@import` at root belongs.
           */
          if (staysNested(node.name) && composed !== null && composed.length > 0) {
            addLeaf(group, partition, evaluatedLeaf(node, frame), e);
            break;
          }
          const placed = placeStatement(node, emitStatement);
          if (isThenable(placed)) {
            return placed.then(() => walk(list, index + 1));
          }
          break;
        }
        case 'Plugin':
          break;
        case 'StyleImport': {
          if (nested) {
            /*
             * A sheet imported in a rule runs as that rule's body (jess#358), so its
             * declarations join this buffer like a mixin's, and a `+:` in it merges with
             * the rule's own (ledger R10). A `(reference)` sheet writes none of its own.
             */
            const reference = e.referenceImportDepth > 0 || importOptionWords(node.options).includes('reference');
            if (source === null || reference) {
              flushBuf();
            }
            emitBeforeRootStatement(node);

            /*
             * A `(reference)` sheet takes the reference dispatcher, as at the document
             * root, unless the walk records extends: then it runs as this rule's body,
             * its rules RESERVED blocks a fold may reveal (ledger X22), as the flat
             * writer has it.
             *
             * What the rule holds is written first: it reads what the rule had before
             * the import, whose mixins a call held in it would otherwise reach again.
             */
            const imported = mapMaybe(writeHeld(later, e), () => expandStyleImport(
              node,
              frame,
              e,
              e.importDocument,
              {
                emitLoaded: !reference || (source !== null && e.dynamicExtend !== null)
                  ? importedSheet(at, source === null || reference ? undefined : inlineLeaves, reference, e)
                  : undefined,
                inRule: source !== null
              }
            ));
            if (isThenable(imported)) {
              return imported.then(() => {
                markAfterRootStatement(node);
                return walk(list, index + 1);
              });
            }
            markAfterRootStatement(node);
            break;
          }

          /*
           * [inline-import] `@import (inline)` INSIDE a rule body belongs in that
           * rule's block (`div { …raw… }`), not flushed and spliced at document
           * root. Buffer it as an ordinary leaf; `emitLeafOwned` emits its raw bytes
           * inside the block, reserving an async-patch chunk for the (async) read.
           */
          if (composed !== null && partition !== null && e.referenceImportDepth === 0
            && importHasOption(importRequestOptions(node.options), 'inline')) {
            addLeaf(group, partition, evaluatedLeaf(node, frame), e);
            break;
          }

          /*
           * A CSS import recorded inside a canonical Ruleset is a rule-body
           * statement, not a bubbling container. Keep it in the authored leaf
           * group so it emits inside that rule (and inside any mixin/control-flow
           * body expanded there). Root and at-rule-body imports retain their
           * existing direct emission paths below.
           *
           * `(inline)` is raw-byte IO rather than a parsed document, but it is
           * still an asynchronous Context operation. It cannot be buffered as a
           * Leaf: leaf emission has no continuation slot, so the read would be
           * abandoned and an otherwise empty Ruleset would render without its
           * splice. Both Context-backed import forms run at this body cursor.
           */
          if (e.importDocument !== undefined) {
            /*
             * A Context-loaded import publishes lookup facts into this exact rule
             * placement. Its continuation must complete before a later sibling
             * statement dispatches (notably `#Namespace > .mixin()`); keeping it
             * as a buffered leaf discarded that MaybePromise.
             *
             * A loaded sheet runs as this rule's body, exactly as if it were written
             * here (ledger A2: `@import` is a source fold; N10: imported bodies are
             * lexical splices at the import position): its rules nest under this
             * rule's selector (`.wrap { @import "t.less"; }` emits `.wrap .sm`,
             * jess#358), inside a `(reference)` sheet too, where this rule hides them.
             * An import that is itself `(reference)` keeps the reference dispatcher,
             * which hides the sheet's own declarations as well. The sheet's
             * declarations are not marked as a `$apply`'d rule's.
             */
            const hidden = importOptionWords(node.options).includes('reference');
            const emitLoaded = composed === null ? undefined : importedSheet(at, undefined, hidden, e);

            /*
             * The sheet's declarations join this rule's group, so they stay one block
             * with the declarations around the import, and a `+:` merges across it
             * (ledger R10). A `(reference)` sheet's declarations stay hidden; its rules
             * still write after the declarations before it.
             */
            const flushed = composed === null || hidden ? flush() : undefined;
            const imported = mapMaybe(flushed, () => expandStyleImport(node, frame, e, e.importDocument, { emitLoaded, inRule: emitLoaded !== undefined }));
            if (isThenable(imported)) {
              return imported.then(() => walk(list, index + 1));
            }
          } else if (partition !== null && composed !== null) {
            addLeaf(group, partition, evaluatedLeaf(node, frame), e);
          } else {
            /*
             * `(inline)` is intentionally not a document parse, but it is still
             * asynchronous Context IO. Keep this body cursor alive so a deferred
             * callable's document scope survives the raw-byte read.
             */
            const imported = mapMaybe(flush(), () => expandStyleImport(node, frame, e, e.importDocument));
            if (isThenable(imported)) {
              return imported.then(() => walk(list, index + 1));
            }
          }
          break;
        }
        case 'ModuleImport': {
          const placed = placeStatement(node, () => emitModuleImport(node, frame, e));
          if (isThenable(placed)) {
            return placed.then(() => walk(list, index + 1));
          }
          break;
        }
        case 'UnknownAtRuleBlock': {
          const placed = placeStatement(node, () => emitUnknownAtRuleBlock(node, frame, e));
          if (isThenable(placed)) {
            return placed.then(() => walk(list, index + 1));
          }
          break;
        }
        case 'FunctionCall': {
          // a bare value-position call statement (`e('/* … */');`): evaluate + emit.
          if (nested) {
            flushBuf();
            emitBeforeRootStatement(node);
            const emitted = emitCallStatement(node, frame, e, write => writeLater(later, e, within, write));
            if (isThenable(emitted)) {
              return emitted.then(() => {
                markAfterRootStatement(node);
                return walk(list, index + 1);
              });
            }
            markAfterRootStatement(node);
            break;
          }
          const placed = placeStatementCall(node, frame, e, placeLeaf);
          if (isThenable(placed)) {
            return placed.then(() => walk(list, index + 1));
          }
          break;
        }
        case 'MixinDefinition':
        case 'VariableExpose':
        case 'VariableDeclaration':
          evaluateSilentStatement(node, frame, e);
          break;
      }
    }
  };
  return mapMaybe(walk(statements, 0), () => {
    if (nested) {
      if (ownsReplay) {
        queueBodyTriviaTail(bodyTrivia, buf, null, e);
      }
      if (!sharedLeaves) {
        flushBuf();
        emitTrailingRootTrivia();
      }
      if (ownsReplay) {
        return mapMaybe(writeHeld(later, e), () => e.emittedBlockTrivia.closeCopy(bodyTrivia));
      }
    }
  });
}

/**
 * [import:reference] Traverse a hidden selector container solely as typed
 * structure for a visible descendant. This deliberately mirrors the extend
 * preflight's admission surface: Ruleset, AtRuleBlock and concrete For
 * placements, plus the silent declarations needed to resolve their selectors
 * and values. Everything that could emit the hidden container's own bytes is
 * skipped.
 */
function walkReferenceAncestorBody(
  statements: readonly Statement[],
  frame: Frame,
  at: Placement,
  e: Emit
): MaybePromise<void> {
  const run = (start: number): MaybePromise<void> => {
    for (let index = start; index < statements.length; index++) {
      const node = statements[index]!;
      let emitted: MaybePromise<void>;
      switch (node.type) {
        case 'Ruleset':
          emitted = expandRule(node, frame, at, e);
          break;
        case 'AtRuleBlock':
          emitted = referenceAtRuleShown(node, e)
            ? endRevealContainer(revealContainerStart(node, e), e, expandAtRuleBlock(node, frame, at, e))
            : undefined;
          break;
        case 'For':
          emitted = expandReferenceAncestorFor(node, frame, at, e);
          break;
        case 'MixinDefinition':
          publishSelectedMixinDefinition(frame, node);
          markSilentStatementBlockCommentTrivia(node, e);
          emitted = undefined;
          break;
        case 'VariableExpose':
        case 'VariableDeclaration':
          activateVariableDeclaration(node, frame, e);
          markSilentStatementBlockCommentTrivia(node, e);
          emitted = undefined;
          break;
        default:
          emitted = undefined;
          break;
      }
      if (isThenable(emitted)) {
        return emitted.then(() => run(index + 1));
      }
    }
  };
  return run(0);
}

/** Concrete `$for` placements for the cold reference-ancestor traversal. */
function expandReferenceAncestorFor(node: For, frame: Frame, at: Placement, e: Emit): MaybePromise<void> {
  return forIterations(node, frame, e, loopFrame => mapMaybe(
    activateBodyDependencies(node.rules, loopFrame, e),
    () => walkReferenceAncestorBody(node.rules, loopFrame, at, e)
  ));
}

/** A frame of params alone over `parent`, its index holding the `cells`' own declarations. */
function paramOverlay(parent: Frame | null, bindings: Map<string, Binding> | null, cells: Map<string, BindingCell> | null): Frame {
  return makeFrame(parent, undefined, null, collectDeclIndex([], bindings, cells), cells);
}

/** A frame for `rules` whose params are `cells`: its declaration index holds each cell's declaration, so a read of a param reaches the cell and the frame its value is read in. */
function paramFrame(parent: Frame, rules: Statement[], bindings: Map<string, Binding> | null, cells: Map<string, BindingCell> | null): Frame {
  return makeFrame(parent, rules, collectMixins(rules), collectDeclIndex(rules, bindings, cells), cells);
}

/**
 * [mixin-match] The selection a mixin call makes in the chain that starts at
 * `from`: candidate lookup (a namespaced call by path, a bare one by name), then
 * dispatch (arity, patterns, guards, `default()`) with `frame` as the call site,
 * and whether that dispatch tracked plugin-bound sources (`tracked`). A first pass
 * that starts elsewhere is a member call of the composed module `from`, which
 * finds the module's own definitions alone ({@link isOwnMember}).
 * [R20] A chain that selects nothing hands the call to the caller chain the gate
 * allows ({@link callerPass}) as a separate set, never merged with this one.
 * `null` is a miss to report: no chain had a candidate of that name, or the last
 * chain to have one had none of the right arity or pattern. A chain whose
 * candidates all failed their guards ends in an empty selection however the
 * later chains miss.
 */
function selectInChain(call: MixinCall, frame: Frame, e: Emit, homes: Map<MixinDefinition, Frame>, pass: Frame | CallerPass): MaybePromise<{ selected: Selection[]; tracked: boolean } | null> {
  const caller = 'walked' in pass ? pass : null;
  const from = 'walked' in pass ? pass.from : pass;

  /* [mixin-match] a namespaced or compound call's element-value atoms (`#ns > .m()`, `.a.b()`), path segments then name, once per call */
  const elements = caller
    ? caller.elements
    : call.path.length > 0 ? pushLeafAtoms(call.name, call.path.reduce<string[]>((out, p) => pushLeafAtoms(p.selector, out), [])) : null;
  return mapMaybe(elements
    ? findPathCandidates(from, elements, e, homes, caller ?? undefined)
    : lookupCandidates(from, call.name, e, homes, caller ?? undefined), (found) => {
    const rawCandidates = caller !== null || from === frame ? found : found.filter(definition => isOwnMember(from, definition));

    /*
     * [parent-exclusion] A paren-less ruleset callable as a zero-arg mixin
     * (`ruleMixin`) is EXCLUDED from its own candidate set while its body is on the
     * active expansion stack — the enclosing frame declines to be its own candidate.
     * `.recursion { .recursion(); }` re-binds to a same-name parametric def (or
     * no-ops) instead of re-entering its own body forever: a non-parametric re-entry
     * carries no new args and makes no progress. This is the mixin half of the file's
     * one exclusion principle (the variable half lives in `resolveVarStack` /
     * `e.excluded`); see `parentExcludes`: a candidate that is not a parametric
     * MixinDefinition and is a ruleset currently expanding is skipped. A ruleMixin's synthesized
     * `body` IS the source Ruleset's own body array, and the frame built to expand that
     * Ruleset carries the SAME array as `statements`, so identity on the array is the
     * rule identity. Parametric recursion DOES progress (new args) and is never
     * excluded here — guards terminate it, and the depth backstop in `expandCall` is the sole
     * error path for a non-terminating (bad-guard) runaway.
     */
    const candidates = rawCandidates.some(d => d.ruleMixin === true)
      ? rawCandidates.filter(d => d.ruleMixin !== true || !parentExcludes(frame, d.rules))
      : rawCandidates;

    /*
     * No candidate of the name is a miss like one of no viable arity. A ruleset
     * currently expanding may deliberately exclude itself; that is the recursion
     * terminator, not a resolution miss.
     */
    let arityMiss = rawCandidates.length === 0;
    if (candidates.length === 0 && !arityMiss) {
      return { selected: [], tracked: false };
    }

    /* Read after lookup, which can run a body that loads a plugin, as `dispatch` reads it. */
    const tracked = e.pluginHost?.invokeRawFunction !== undefined && (e.s.scopedFunctionNames?.size ?? 0) > 0;
    return mapMaybe(arityMiss
      ? []
      : dispatch(candidates, call, frame, e, homes, () => {
          arityMiss = true;
        }), (selected) => {
      const next = selected.length === 0 ? callerPass(pass, elements, e) : null;
      return !next
        ? selected.length === 0 && arityMiss ? null : { selected, tracked }
        : arityMiss
          ? selectInChain(call, frame, e, homes, next)
          : mapMaybe(selectInChain(call, frame, e, homes, next), later => later ?? { selected, tracked });
    });
  });
}

/**
 * Expand a mixin call: [guards] resolve the overloaded definitions that match
 * (arity + literal pattern + named/default params + guards), then WALK each
 * matching shared def body in place under the current composed selector. No
 * clone, no per-placement node build. `at` places the body the call stands in;
 * `inline` is that walk's nested leaf buffer ({@link splicePlacement}).
 */
function expandCall(
  call: MixinCall,
  frame: Frame,
  at: Placement,
  e: Emit,
  inline?: NestedLeafBuffer,
  callee?: {
    readonly captureFrames?: Frame[]; // [namespace-accessor] collect each callee's callFrame
    readonly from?: Frame; // where the definitions are, when not at `frame`: a member call's are its module's
  }
): MaybePromise<void> {
  /*
   * A namespaced/compound call (`#ns .a .b()`, `.jo.ki()`, `.amp.support()`)
   * resolves by ELEMENT-VALUE descent through the scope's own rulesets (Less
   * `Ruleset.find` / `Selector.mixinElements`): combinators and `&` are ignored,
   * a compound run can span a descendant-nested definition, and the name resolves
   * ONLY inside the matched namespace body — it does NOT fall through to same-name
   * defs in the enclosing/root scope. A bare `.m()` still walks the scope chain
   * accumulating same-name overloads.
   * Explicit `MixinDefinition`s AND paren-less/plain rulesets callable as zero-arg mixins
   * (Less: `.foo {}` is a mixin) are both candidates, in definition order.
   * [closure] track each candidate's DEFINITION frame: a mixin body resolves its
   * free variables in the scope where the mixin was WRITTEN, not the call site
   * (ledger R16). The path finder records the descended
   * definition scope; a bare `.m()` may resolve a def in an ANCESTOR frame.
   */
  const homes = new Map<MixinDefinition, Frame>();

  const leaves = inline?.leaves ?? at.group;

  /*
   * Candidate lookup builds each frame index as it reaches it, which can await
   * when a rule's mixin key is interpolated from an awaitable value. A runaway,
   * or a native stack overflow, anywhere in this call's lookup, dispatch or body
   * is reported at the call.
   */
  try {
    return rejectedAt(call, e.s, mapMaybe(selectInChain(call, frame, e, homes, callee?.from ?? frame), (chain) => {
      /*
       * A callable becomes visible only when its defining statement has executed.
       * A statement MixinCall remains obligatory: a miss is an error, never a CSS
       * function fallback and never controlled by functionMode.
       */
      const { selected, tracked: bindingsTrackedAtDispatch } = chain ?? unresolvedMixinCall(call, e);
      queueCommentOnlySelectedBodies(selected, e, leaves);
      if (selected.length === 0) {
        return;
      }

      /*
         * [recursion-backstop] Parametric self-recursion (`.loop(@n - 1)`) is terminated
         * by its guard; a MALFORMED guard (`.loop(@n) { .loop(@n + 1) }`) never stops.
         * Each nested expansion is one deeper than the frame it is called in, which
         * stops a runaway at `MAX_MIXIN_DEPTH` or when it overflows the native stack
         * first. This is NOT the parent-exclusion skip above and NOT a low cap:
         * guarded recursion runs unaffected below the limit.
         */
      const depth = activationDepth(frame, e.s, call);
      const run = (start = 0): MaybePromise<void> => {
        for (let index = start; index < selected.length; index++) {
          const { def, bindings, boundSourceKeys, closureFrames } = selected[index]!;

          /*
             * [closure] (ledger R16) the body is hermetic: a free variable resolves in the
             * mixin's DEFINITION scope and its params only, never the call site. `parent`
             * = the definition frame; `fallback` = the caller chain, of a namespaced call
             * as of a bare one: a legacy document's second pass reads it (R19/R20), and
             * the parent-exclusion check walks it (`parentExcludes`).
             */
          const homeFrame = homes.get(def) ?? callee?.from ?? frame;
          const callFrame = paramFrame(homeFrame, def.rules, bindings, cellsForParams(bindings, closureFrames ?? undefined, frame));
          callFrame.sourceOwner = definitionOwner(def.rules, homeFrame, e);
          callFrame.mixinSplice = true;

          /* [extend/dynamic] Each call places its body's rules apart (see Frame.extendPlacement). */
          callFrame.extendPlacement = e.dynamicExtend === null ? undefined : {};
          callFrame.importScope = importScopeOf(frame);
          calledFrom(callFrame, frame, depth);
          takeMixinValueBindings(boundSourceKeys, e, callFrame);
          if (e.dynamicExtend !== null && def.extendInstructions !== undefined) {
            recordBodyExtends(e.dynamicExtend, def.extendInstructions, callFrame, e);
          }

          /*
             * [namespace-accessor] expose the callee's evaluated scope so a `#ns.m[@var]`
             * accessor can read its VARIABLE members (local `@x:` decls + nested-call
             * leaked vars), which never appear in the emitted-declaration output.
             */
          callee?.captureFrames?.push(callFrame);

          /*
             * [adjacent-merge] each mixin expansion is a DISTINCT parent expansion: give
             * its body a FRESH composed-array identity (same values → byte-identical
             * composition) so nested rulesets from two separate calls of the same body do
             * NOT reopen-merge (`.class .inner {} .class .inner {}` stay two blocks —
             * `mixins-important`), while two nested siblings within ONE expansion still
             * share it and merge.
             */
          const composed = at.composed;
          const bodyComposed = composed === null ? null : noteUnmatched(composed.slice(), isUnmatched(composed, e.s.placeholderLists), e.s.placeholderLists);
          const composedFlags = composed === null || e.s.pseudoElementLists.size === 0 ? undefined : e.s.pseudoElementLists.get(composed);
          if (composedFlags !== undefined) {
            e.s.pseudoElementLists.set(bodyComposed!, composedFlags);
          }
          let bodyTrivia: BodyTriviaReplay | undefined;
          const executeBody = () => {
            bodyTrivia = def.rules.length === 0 ? undefined : bodyTriviaReplay(def, e);
            const pluginVersion = e.s.fnScopeVersion ?? 0;
            return mapMaybe(
              activateBodyDependencies(def.rules, callFrame, e),
              () => {
                if (!bindingsTrackedAtDispatch && (e.s.fnScopeVersion ?? 0) !== pluginVersion && bindings !== null) {
                  capturePreparedBodyPluginBindings(def, call, bindings, frame, homeFrame, e);
                }
                const body = splicePlacement(at, inline, bodyTrivia, at.applyExpansion, call);
                body.composed = bodyComposed;
                body.important = at.important || call.important; // propagate call-level !important
                return walkBody(def.rules, callFrame, body, e);
              }
            );
          };
          const emitted = withSourceOwner(e, callFrame.sourceOwner, executeBody);
          if (isThenable(emitted)) {
            return emitted.then(() => {
              closeBodyTrivia(bodyTrivia, leaves, inline === undefined ? at.partition : null, e);
              publishMixinBody(frame, def, callFrame, e);
              return run(index + 1);
            });
          }
          closeBodyTrivia(bodyTrivia, leaves, inline === undefined ? at.partition : null, e);
          publishMixinBody(frame, def, callFrame, e);
        }
      };

      return run();
    }));
  } catch (error) {
    throw runawayMixinError(error, call, e.s);
  }
}

function queueCommentOnlySelectedBodies(
  selected: readonly Selection[],
  e: Emit,
  group: Leaf[]
): void {
  for (const { def } of selected) {
    if (def.guard !== undefined || def.rules.length !== 0) {
      continue;
    }
    const owner = e.s.context?.sourceOwnerForBody?.(def.rules) ?? null;
    if (ownerDiffers(owner, e)) {
      settled(withSourceOwner(e, owner, () => {
        const comments = bodyBlockCommentTexts(def, e);
        if (comments.length !== 0) {
          queueLeafBlockComments(e, group, comments);
        }
      }), SYNC_LEAF_FLUSH, def, e);
    } else {
      const comments = bodyBlockCommentTexts(def, e);
      if (comments.length !== 0) {
        queueLeafBlockComments(e, group, comments);
      }
    }
  }
}

/**
 * `$apply` is a core statement operation, not a spelling of `MixinCall`.
 * It selects every plain ruleset with an exact local selector, never enters
 * parametric mixin dispatch, and walks each matching canonical body in place.
 */
function expandApply(node: Apply, frame: Frame, at: Placement, e: Emit, inline?: NestedLeafBuffer): MaybePromise<void> {
  const selected: Array<{ rule: Ruleset; home: Frame }> = [];

  /*
   * [guards] Selecting which ruleset-mixin bodies apply may need an awaitable
   * guard value, so candidates are gathered first and their guards folded in
   * order — the fold stays fully synchronous until a guard actually awaits.
   */
  const candidates: Array<{ rule: Ruleset; home: Frame }> = [];
  for (const selector of node.selectors) {
    const key = selectorTermCanonical(selector);
    for (let scope: Frame | null = frame; scope; scope = scope.parent) {
      const matches = frameRulesets(scope)?.get(key);
      if (!matches) {
        continue;
      }
      for (const rule of matches) {
        if (!parentExcludes(frame, rule.rules)) {
          candidates.push({ rule, home: scope });
        }
      }
    }
  }
  const gather = serialForEach(candidates, ({ rule, home }) =>
    mapMaybe(ruleGuardPasses(rule, home, e), (passes) => {
      if (passes) {
        selected.push({ rule, home });
      }
    }));
  const run = (start: number): MaybePromise<void> => {
    for (let index = start; index < selected.length; index++) {
      const { rule, home } = selected[index]!;
      const applyFrame = makeFrame(home, rule.rules, collectMixins(rule.rules), collectDeclIndex(rule.rules), null);
      applyFrame.sourceOwner = definitionOwner(rule.rules, home, e);

      /*
       * [extend/dynamic] Like a ruleset called as a mixin, an applied body splices the
       * ruleset's own nested rules: each application is its own placement, written at
       * the composed apply-site selector (Frame.mixinSplice, Frame.extendPlacement).
       */
      applyFrame.mixinSplice = true;
      applyFrame.extendPlacement = e.dynamicExtend === null ? undefined : {};
      applyFrame.importScope = importScopeOf(frame);
      calledFrom(applyFrame, frame, frame.callDepth);
      const body = splicePlacement(at, inline, undefined);
      body.applyExpansion = true;
      const emitted = withSourceOwner(e, applyFrame.sourceOwner, () => mapMaybe(
        activateBodyDependencies(rule.rules, applyFrame, e),
        () => walkBody(rule.rules, applyFrame, body, e)
      ));
      if (isThenable(emitted)) {
        return emitted.then(() => run(index + 1));
      }
    }
  };
  return mapMaybe(gather, () => run(0));
}

/**
 * Dispatch in a position that cannot suspend. Namespace-path descent dispatches
 * an intermediate namespace's implicit zero-argument call while it builds a
 * scope index, from a caller that would have to be restructured, so an
 * awaitable dispatch is reported rather than guessed at.
 *
 * TODO(maybe-promise-sync-islands): fold this onto the awaitable lane.
 */
const SYNC_DISPATCH = 'mixin dispatch in a synchronous index/probe position';

/** Move selected typed snapshots onto the activation that owns their bindings. */
function takeMixinValueBindings(
  keys: readonly CallValue[] | null,
  e: Lane,
  frame: Frame
): void {
  if (keys === null) {
    return;
  }
  for (const key of keys) {
    const url = e.s.mixinUrlBindings?.get(key);
    if (url !== undefined) {
      (activationOf(frame).mixinUrlBindings ??= new Map()).set(key, url);
      e.s.mixinUrlBindings!.delete(key);
    }
    const value = e.s.mixinValueBindings?.get(key);
    if (value !== undefined) {
      (activationOf(frame).mixinValueBindings ??= new Map()).set(key, value);
      e.s.mixinValueBindings!.delete(key);
    }
  }
  if (e.s.mixinUrlBindings?.size === 0) {
    e.s.mixinUrlBindings = null;
  }
  if (e.s.mixinValueBindings?.size === 0) {
    e.s.mixinValueBindings = null;
  }
}

/** Release provenance selected by a dispatch probe that executes no activation. */
function discardSelectedBoundSources(keys: readonly CallValue[] | null, e: Lane): void {
  if (keys === null) {
    return;
  }
  for (const key of keys) {
    e.s.pluginRawBindings?.delete(key);
    e.s.mixinUrlBindings?.delete(key);
    e.s.mixinValueBindings?.delete(key);
  }
  if (e.s.mixinUrlBindings?.size === 0) {
    e.s.mixinUrlBindings = null;
  }
  if (e.s.mixinValueBindings?.size === 0) {
    e.s.mixinValueBindings = null;
  }
}

/** Delete typed default facts belonging to candidates that dispatch did not select. */
function cleanupDefaultMixinValues(
  byBindings: Map<Map<string, CallValue>, Binding[]> | null,
  e: Lane
): void {
  if (byBindings === null) {
    return;
  }
  for (const keys of byBindings.values()) {
    discardSelectedBoundSources(keys, e);
  }
}

/** Attach selected typed-default keys, and the frames of the rulesets the call forwarded or the definition defaulted, to the Selection that owns their activation. */
function finishDefaultMixinValues(
  selected: Selection[],
  byBindings: Map<Map<string, CallValue>, Binding[]> | null,
  forwarded: { readonly args: readonly CallArg[]; readonly frames: ReadonlyArray<Frame | undefined> } | null,
  defaultFrames: DefaultFrames<Frame> | null,
  e: Lane
): Selection[] {
  for (const selection of selected) {
    selection.closureFrames = closureParams(selection.def, forwarded, defaultFrames, selection.bindings);
    const keys = selection.bindings === null ? undefined : byBindings?.get(selection.bindings);
    if (keys === undefined) {
      continue;
    }
    byBindings?.delete(selection.bindings!);
    selection.boundSourceKeys = selection.boundSourceKeys === null
      ? keys
      : [...selection.boundSourceKeys, ...keys];
  }
  cleanupDefaultMixinValues(byBindings, e);
  return selected;
}

/**
 * What an expanded mixin body gives its caller's frame, when its document lets
 * it ({@link leaksToCaller}). [scope-leak] Its own `@x:` declarations, and the
 * variables its body's own calls left it, below every direct one
 * ({@link FrameActivation.passedOn}), unlock into the caller scope (visible to
 * later siblings; {@link leakVar}). This runs outside Context's source scope:
 * only the shared source body owns that scope; the lexical caller owns its
 * published facts. [ruleset-unlock] A ruleset (or nested mixin def) declared
 * inside the body ALSO unlocks, so a later sibling can call it as a mixin (less@4
 * splices the body's evaluated rules as siblings of the call, and `Ruleset.find`
 * then resolves against them). `.importRuleset()` defining `.imported` makes
 * `.imported()` callable afterward (`scope` fixture). It reuses the callee frame's
 * already-synthesized def+ruleMixin map (explicit MixinDefs and paren-less
 * rulesets, interleaved) rather than re-scanning the body.
 */
function publishMixinBody(caller: Frame, def: MixinDefinition, callFrame: Frame, e: Emit): void {
  if (leaksToCaller(callFrame.sourceOwner, e)) {
    const frame = importingFrame(caller);

    /* What the body's calls left it, the direct ones last, as they are read first; of each name only the last is read. */
    for (const kind of ['passedOn', 'leaked'] as const) {
      for (const [name, stack] of callFrame.activation?.[kind] ?? []) {
        leakVar(frame, name, stack[stack.length - 1]!, 'passedOn');
      }
    }
    for (const s of def.rules) {
      /* A mixin-CALL-bound var (`@p: .m()`) resolves at its own call site. */
      if (s.type === 'VariableDeclaration' && !isMixinCallValue(s.value)) {
        leakVar(frame, s.name, {
          value: s.value,
          frame: !isValueSlotArray(s.value) && (isValueBlock(s.value) || isTypedLiteral(s.value)) ? frame : callFrame
        });
      }
    }
    publishOrderedMixins(frame, frameOrderedMixins(callFrame, e), callFrame);
    if (def.ruleMixin !== true) {
      publishExplicitRulesets(frame, def.rules, callFrame, e);
    }
  }
}

/**
 * [scope-leak] Less mixin-call variable unlocking: a `@x:` declared in a called
 * mixin body becomes visible in the CALLER scope, so `.heightIsSet { height:
 * @height }` after `.setHeight(...)` sees the `@height` the mixin defined. The
 * declaration is pushed onto the caller frame's LEAKED per-name stack with the
 * CALLEE frame (params bound), a scope of LOWER priority than the ordinary
 * lexical chain: v5 "outer-binding-wins", so a name an outer scope already
 * declares keeps that lexical binding (see `resolveVarRef`, DESIGN-DECISIONS R2, R9).
 * Like every variable, a leaked one is inert until read (R1): it is evaluated in
 * the callee frame by the read that reaches it. A detached ruleset or typed
 * literal keeps the caller frame, its closure bound by `bindDetached`.
 */
function leakVar(frame: Frame, name: string, leak: LeakedBinding, kind: 'leaked' | 'passedOn' = 'leaked'): void {
  const map = (activationOf(frame)[kind] ??= new Map());
  leakedWrite();
  const stack = map.get(name);
  if (stack) {
    stack.push(leak);
  } else {
    map.set(name, [leak]);
  }
}

/** Merge extra mixin defs into a frame's map in place (scope unlocking). */
function publishMixins(frame: Frame, extra: Map<string, MixinDefinition[]> | null, home?: Frame): void {
  if (!extra) {
    return;
  }

  /*
   * [closure/publish] record each unlocked def's closure home so a later call
   * resolves its free vars/guard there (see `FrameActivation.mixinHomes`). Only when a home
   * frame is supplied AND it differs from the destination (a def published into
   * its own frame keeps the ordinary lexical home).
   */
  if (home && home !== frame) {
    const map = (activationOf(frame).mixinHomes ??= new Map());
    for (const defs of extra.values()) {
      for (const d of defs) {
        if (!map.has(d)) {
          map.set(d, home);
        }
      }
    }
  }
  if (!frame.mixins) {
    frame.mixins = new Map(extra);
    return;
  }
  for (const [name, defs] of extra) {
    const list = frame.mixins.get(name);
    if (list) {
      list.push(...defs);
    } else {
      frame.mixins.set(name, defs.slice());
    }
  }
}

function publishOrderedMixins(frame: Frame, index: OrderedMixinIndex | null, home?: Frame): void {
  if (!index) {
    return;
  }
  const definitions = new Map<string, MixinDefinition[]>();
  for (const [name, candidates] of index.byName) {
    definitions.set(name, candidates.map(candidate => candidate.definition));
  }
  publishMixins(frame, definitions, home);
}

/** Publish direct canonical ruleset placements produced by one explicit mixin
 * expansion. A later sibling namespace lookup enters the exact evaluated child
 * frame, retaining its call bindings and any ordered imports. Ruleset-mixins do
 * not use this path: they already participate in ordinary ruleset dispatch.
 */
function publishExplicitRulesets(frame: Frame, rules: Statement[], callFrame: Frame, e: Lane): void {
  for (const statement of rules) {
    if (statement.type !== 'Ruleset') {
      continue;
    }

    /*
     * A following namespace call can run before this nested rule's deferred
     * render closure. Establish its call-specific lexical placement now, using
     * the existing source facts; `flatten` reuses this exact frame when it later
     * emits the rule. This is not a copied Ruleset or a second walk.
     */
    const placed = callFrame.rulePlacements?.get(statement);

    /* The rule sits in the called body, so it is that body's document's source. */
    const placement = placed?.parent === callFrame ? placed : activateRuleFrame(statement, callFrame, e, callFrame.sourceOwner ?? null);
    (activationOf(frame).publishedRules ??= []).push({ rule: statement, frame: placement });
    addPathHeads(frame.pathHeads, statement, placement.parent ?? frame);
  }
}

/**
 * Resolve a binding node to the {@link ValueBlock} it names or produces:
 * follow `@var` → `@var` chains AND evaluate a conditional `if(cond, A, B)` whose
 * taken branch is (transitively) a detached ruleset — so `@x: if(cond, {…}, {…});
 * @x();` splices the chosen branch's declarations. Returns `undefined` when the
 * chain terminates in anything that is not a detached ruleset.
 */
function resolveValueBlock(node: Binding, frame: Frame | null, e: Lane): ValueBlock | undefined {
  if (isValueSlotArray(node)) {
    return undefined;
  }
  if (isValueBlock(node)) {
    return node;
  }

  /*
   * Each hop lands in the scope that OWNS the link — a lambda call yields its
   * `result:` in the activation frame holding the params. Re-resolving the next
   * link in the frame this walk STARTED from loses those bindings, so a
   * `result:` that calls on through (`$q: @($n) > { result: $d($n); }`) failed
   * to find `$n` while merely probing whether the value is a ruleset.
   */
  if (node.type === 'Lookup' && node.kind === 'var') {
    const hit = lookupVarIn(frame, literalName(node), e);
    return hit === undefined ? undefined : following(hit.value, hit.frame, e, resolveValueBlock, hit.at);
  }
  if (node.type === 'Reference') {
    const resolved = resolveUncalled(node, frame, e);
    return resolved === null ? undefined : followingReached(resolved, frame, e, resolveValueBlock);
  }
  if (node.type === 'IfValue') {
    const unlowered = unloweredCall(node, frame, e);
    const taken = unlowered === null
      ? settled(pickIfValue<ValueSlot | undefined>(node, frame, e, branch => branch, () => undefined), '$if value-arm block resolution', node, e)
      : unlowered.type === 'Reference' ? unlowered : undefined;
    return taken === undefined ? undefined : resolveValueBlock(taken, frame, e);
  }
  return undefined;
}

/** Build the overlay frame for a detached-ruleset call (definition scope has
 * priority; caller scope is the fallback). Publishes the ruleset's mixin defs
 * into the CALLER frame (Less scope unlocking) when its document lets it
 * ({@link leaksToCaller}). */
function referenceCallFrame(
  dr: ValueBlock,
  frame: Frame,
  definitionFrame: Frame | null,
  sourceOwner: object | null | undefined,
  bindings: Map<string, CallValue> | null,
  e: Emit
): Frame {
  /*
   * A value-block node is canonical and can be passed through several loop
   * activations. Its lexical home is therefore the FRAME that resolved THIS call,
   * never a mutable node-level first-use cache.
   */
  const def = definitionFrame ?? frame;
  const body = valueBlockBody(dr);
  const own = collectMixins(body);

  /* The definition scope has priority. A `using (…)` content block seeds its params here (`@content(args)`). */
  const callFrame = makeFrame(def, body, own, collectDeclIndex(body, bindings), cellsForParams(bindings));
  callFrame.callDepth = frame.callDepth;
  callFrame.fallback = frame; // caller scope is the fallback
  callFrame.callerFallback = true; // [R16] but invisible to plain variable reads by default
  callFrame.sourceOwner = sourceOwner;

  /* [extend/dynamic] each call places its body's rules apart (Frame.extendPlacement) */
  callFrame.extendPlacement = e.dynamicExtend === null ? undefined : {};
  callFrame.importScope = importScopeOf(frame);
  if (leaksToCaller(sourceOwner, e)) {
    publishMixins(frame, own); // unlocking: caller sees the ruleset's mixins
  }
  return callFrame;
}

/** Expand a detached-ruleset call (`@ruleset();`) — splice its body through
 * the overlay frame, in the flattened walk. `at` and `inline` as for {@link expandCall}. */
function expandReferenceCall(
  call: Reference,
  frame: Frame,
  at: Placement,
  e: Emit,
  inline?: NestedLeafBuffer
): MaybePromise<void> {
  /*
   * `@alias: .something(foo); @alias();` — a variable bound to a MIXIN CALL is
   * dispatched as that call (Less: a mixin-call-valued var is callable), not spliced
   * as a detached ruleset. Also covers a mixin PARAMETER carrying a passed call value
   * (`.wrapper(@another-mixin) { @another-mixin(); }`).
   */
  const step = call.steps.at(-1);
  if (step?.type !== 'Call') {
    return;
  }

  /* `@less.e('…');`: an imported function's call is the statement its ambient call is (ledger P37). */
  const imported = moduleReferenceCall(call, frame, e);
  if (imported !== undefined) {
    return imported.form === undefined
      ? walkBody([moduleCallNode(call, imported, e.s)], frame, splicePlacement(at, inline, undefined), e)
      : rejectModuleCall(call, imported, `expected \`${imported.form}\``, e.s);
  }
  const resolved = referenceBinding(call, frame, e, true);
  if (!resolved) {
    /*
     * [content] `@content` / `$content()` with no block bound to THIS mixin's own
     * activation splices EMPTY (dart-sass): the block binds only when the mixin was
     * `@include`d with one (`mixin-dispatch.ts` — `bound.set('content', …)` on its
     * own frame), so an unresolved `content` means "no block here", not an error and
     * not a cross-frame read. Every OTHER unresolved reference is still a hard miss.
     */
    if (call.base.type === 'Lookup' && call.base.kind === 'var' && call.base.name !== 'content') {
      unresolvedSymbol(call, writtenVariable(call.base, literalName(call.base)), e);
    }
    return;
  }
  if (isMixinCallValue(resolved.value)) {
    /* The arguments are read where they are written: here for `@ns.name(args)`, where the variable is bound for a call it holds. */
    const home = resolved.frame ?? frame;
    return expandCall(calledAt(resolved.value, call), resolved.value.args === step.args ? frame : home, at, e, inline, { from: home });
  }
  const dr = resolveValueBlock(resolved.value, resolved.frame, e);
  if (!dr) {
    throw ERR.typeMismatch({
      node: call,
      ...callSiteLocation(call, e.s),
      meta: {
        callee: call.raw,
        expected: 'detached ruleset or mixin call',
        got: isValueSlotArray(resolved.value) ? 'a value list' : resolved.value.type
      }
    });
  }

  /*
   * A detached ruleset passed as a mixin argument closes over the caller frame
   * captured at argument binding time. `resolved.frame` owns the parameter cell,
   * not the detached body; using it here lets a same-named mixin local shadow the
   * argument's free variables. A direct declaration has the same lexical frame
   * either way, so consult the render-local closure fact when it exists.
   */
  const binding = detachedBinding(resolved.frame ?? frame, dr);
  const definitionFrame = binding?.lexicalFrame ?? resolved.frame;
  const splice = (bindings: Map<string, CallValue> | null): MaybePromise<void> => {
    const callFrame = referenceCallFrame(dr, frame, definitionFrame, binding?.sourceOwner ?? resolved.sourceOwner, bindings, e);
    const drBody = valueBlockBody(dr);
    if (e.dynamicExtend !== null && dr.type === 'AnonymousMixin' && dr.extendInstructions !== undefined) {
      recordBodyExtends(e.dynamicExtend, dr.extendInstructions, callFrame, e);
    }

    /*
     * The block's comments are trivia inside its body span, replayed exactly as
     * a mixin body's are: its declaration HOLDS them, and each call writes its
     * own copy. The replay is opened under the block's own source owner, so a
     * block bound in an imported document reads that document's trivia.
     */
    const executeBody = () => {
      const bodyTrivia = drBody.length === 0 ? undefined : bodyTriviaReplay(dr, e);
      const walked = mapMaybe(
        activateBodyDependencies(drBody, callFrame, e),
        () => walkBody(drBody, callFrame, splicePlacement(at, inline, bodyTrivia, at.applyExpansion, resolved.call ?? at.within), e)
      );
      if (bodyTrivia === undefined) {
        return walked;
      }
      return mapMaybe(walked, () => {
        closeBodyTrivia(bodyTrivia, inline?.leaves ?? at.group, inline === undefined ? at.partition : null, e);
      });
    };
    return withSourceOwner(e, callFrame.sourceOwner, executeBody);
  };

  /*
   * `@content(args)` (Sass) / `$block(args)` — a `using (…)` content block spliced
   * with its args bound to those params. Args resolve in the CALLER frame; param
   * defaults resolve in the block's DEFINITION frame — the same `bindArgs` contract
   * a mixin call and a value lambda use. A bare `@content` (no args) splices with
   * no extra bindings.
   *
   * The binding the call reached is excluded in its frame while its body is
   * spliced, as a variable's value is while a read evaluates it: a call inside
   * the body that reaches it again reads an earlier binding of its name, or
   * none (`@dr: { @dr(); }` is unbound). A block another activation binds is
   * another binding, so a block that recurses through a mixin still recurses.
   * A block a call yielded is spliced inside that call, so a runaway in it is
   * reported there, in either projection.
   */
  exclude(e.excluded, resolved.value, resolved.frame);
  try {
    if (step.args.length === 0) {
      return splice(null);
    }
    return mapMaybe(bindSyntheticCall(dr, syntheticCall(step.args), frame, syntheticDefault(definitionFrame, e, null), e), (bindings) => {
      if (bindings === null) {
        throw ERR.arity({
          node: dr,
          meta: { callee: 'content', expectedCount: dr.params?.length ?? 0, gotCount: step.args.length }
        });
      }
      return splice(bindings);
    });
  } catch (error) {
    throw resolved.call === null ? error : runawayMixinError(error, resolved.call, e.s);
  } finally {
    release(e.excluded, resolved.value, resolved.frame);
  }
}

/**
 * Bind `call`'s args to an executable block's params — a value lambda's `$f(args)`
 * ({@link invokeValueLambda}) or `@content(args)` into a `using (…)` block
 * ({@link expandReferenceCall}) — with the same rules as a mixin call
 * ({@link bindArgs}): args resolve in `callerFrame`, defaults through `resolveDefault`.
 *
 * A lambda is a first-class value: `$twice($inc, 1)` passes `$inc` BY REFERENCE
 * so the callee can call it, instead of byte-flattening the block to ''. This is
 * the same substitution a named mixin call already performs on its args.
 */
function bindSyntheticCall(
  block: ValueBlock,
  call: MixinCall,
  callerFrame: Frame | null,
  resolveDefault: DefaultResolver,
  e: Lane
): MaybePromise<Map<string, CallValue> | null> {
  const prepared = callerFrame ? substituteClosureVarArgs(call, callerFrame, e, false) : call;
  return bindArgs(mixinDef('', block.params ?? [], valueBlockBody(block)), prepared, makeResolver(callerFrame, e), resolveDefault, eagerSources(callerFrame, e));
}

/**
 * A synthesized call's param defaults resolve in the block's definition frame,
 * seeing the params bound so far. `syncWhere` names the position when a default
 * may not suspend (a value lambda's); a content block's default may.
 */
function syntheticDefault(defFrame: Frame | null, e: Lane, syncWhere: string | null): DefaultResolver {
  return (v, boundSoFar) => {
    if (!isValueSlotArray(v) && isValueBlock(v)) {
      return v;
    }
    const overlay = paramOverlay(defFrame, boundSoFar, cellsForParams(boundSoFar));
    const b = eagerSnapshot(v, overlay, e);
    return syncWhere === null ? b : settled(b, syncWhere, v, e);
  };
}

/* --------------------------------------------------------------- [each/For] */

/** One iterable item: its value node plus the map KEY (`null` for a plain list,
 *  where the key defaults to the 1-based index). */
interface ForItem {
  value: ValueSlot;
  key: ValueNode | null;
  valueFrame?: Frame;
  detached?: DetachedBinding;
}

interface EvaluatedForItems {
  readonly evaluatedItems: readonly ValueGroup[];
}

type ForItems = ForItem[] | EvaluatedForItems | CollectionOverlay<ValueCollectionEntry> | ValueCollection;

/**
 * If the iterable resolves to an executable detached ruleset, return its
 * statement body + lexical frame; else `null` (a list/collection iterable).
 * Collection iteration is handled before this helper because its entries are
 * data pairs, not declarations.
 */
function resolveForRuleset(
  node: Binding,
  frame: Frame | null,
  e: Lane
): { rules: Statement[]; frame: Frame | null; detached?: DetachedBinding } | null {
  if (isValueSlotArray(node)) {
    return null;
  }
  if (isValueBlock(node)) {
    const binding = detachedBinding(frame, node);
    return { rules: valueBlockBody(node), frame: binding?.lexicalFrame ?? frame, detached: binding };
  }
  if (node.type === 'Lookup' && node.kind === 'var') {
    const hit = lookupVarIn(frame, literalName(node), e);
    const bound = hit?.value;
    if (!bound) {
      return null;
    }
    if (isValueSlotArray(bound)) {
      return null;
    }
    if (isValueBlock(bound)) {
      const binding = detachedBinding(frame, bound);
      return { rules: valueBlockBody(bound), frame: binding?.lexicalFrame ?? frame, detached: binding };
    }

    /*
     * The binding is itself an indirection to a ruleset — a `@var` alias chain or
     * a `@map[k]` accessor (`@scheme: @color-schemes[@@name]; each(@scheme, …)` /
     * `@scheme[@color]`). Follow it through the same resolver.
     */
    if ((bound.type === 'Lookup' && bound.kind === 'var')
      || bound.type === 'Reference' || bound.type === 'Block') {
      return following(bound, hit.frame, e, resolveForRuleset, hit.at);
    }
    return null;
  }
  if (node.type === 'Reference') {
    const resolved = resolveUncalled(node, frame, e);
    return resolved === null || isMixinCallValue(resolved.value)
      ? null
      : followingReached(resolved, null, e, resolveForRuleset);
  }
  return null;
}

/** Follow a `VariableReference` / `Block` chain to the underlying value node + its owning
 *  frame, so an `each()` iterable's list-vs-scalar shape reads off the DECLARED
 *  node (a literal `Any` list) rather than its flattened bytes. */
function resolveForNode(
  node: ValueSlot,
  frame: Frame | null,
  e: Lane
): { node: CallValue; frame: Frame | null; evaluated: ValueGroup | null } {
  let cur = node;
  while (!isValueSlotArray(cur) && cur.type === 'Block') {
    cur = cur.value;
  }
  if (!isValueSlotArray(cur) && cur.type === 'Lookup' && cur.kind === 'var') {
    const hit = resolveVarRef(frame, literalName(cur), cur.scope, e, cur);

    if (!hit) {
      return { node: cur, frame, evaluated: null };
    }
    if (hit.evaluated !== null || isMixinCallValue(hit.value)) {
      return { node: hit.value, frame: hit.frame, evaluated: hit.evaluated };
    }
    return following(hit.value, hit.frame, e, resolveForNode, hit.at);
  }

  /* An `@arguments` item that holds a mixin call is that call ({@link isHeldCall}). */
  return isHeldCall(cur)
    ? { node: cur.base, frame: cur._home ?? frame, evaluated: null }
    : { node: cur, frame, evaluated: null };
}

/**
 * Resolve an `each(.mixin(), …)` iterable: the ITERABLE is a mixin CALL whose
 * OUTPUT is iterated. Dispatch the call, collect its emitted declarations, and
 * present them as map items (key = declaration name, value = its value node) —
 * exactly the shape a detached-ruleset map iterates. Nested rulesets in the mixin
 * body are dropped (a map iterates declarations, not rules; {@link capturePartition}).
 */
function forItemsFromMixinCall(call: MixinCall, frame: Frame, e: Emit): MaybePromise<ForItem[]> {
  const collected: Leaf[] = [];

  const outerPendingBlockCommentOwner = e.pendingLeafBlockCommentOwner;
  const outerPendingBlockComments = e.pendingLeafBlockComments;
  e.pendingLeafBlockCommentOwner = null;
  e.pendingLeafBlockComments = null;
  const finish = (): ForItem[] => {
    e.pendingLeafBlockCommentOwner = outerPendingBlockCommentOwner;
    e.pendingLeafBlockComments = outerPendingBlockComments;
    const items: ForItem[] = [];
    for (const leaf of collected) {
      const n = leaf.node;
      if (n.type === 'Declaration') {
        const name = typeof n.name === 'string' ? n.name : evalBytesSync(n.name, leaf.frame, e);
        items.push({ value: n.value, key: any(name), valueFrame: leaf.frame });
      } else if (n.type === 'VariableDeclaration' && !isMixinCallValue(n.value)) {
        items.push({ value: n.value, key: any(n.name), valueFrame: leaf.frame });
      }
    }
    return items;
  };
  try {
    const sink = makePlacement(null, collected, MOOT_FLUSH, frame);
    sink.partition = capturePartition();
    const expanded = expandCall(call, frame, sink, e);
    if (isThenable(expanded)) {
      return expanded.then(finish, (error) => {
        e.pendingLeafBlockCommentOwner = outerPendingBlockCommentOwner;
        e.pendingLeafBlockComments = outerPendingBlockComments;
        throw error;
      });
    }
    return finish();
  } catch (error) {
    e.pendingLeafBlockCommentOwner = outerPendingBlockCommentOwner;
    e.pendingLeafBlockComments = outerPendingBlockComments;
    throw error;
  }
}

function forItemsFromCollection(
  node: Collection,
  frame: Frame | null,
  e: Emit
): MaybePromise<CollectionOverlay<ValueCollectionEntry>> {
  return evalCollectionEntries(node, frame, e, true);
}

/** The ordered items an `each()` iterable expands to. */
function forItems(node: ValueSlot | MixinCall, frame: Frame | null, e: Emit): MaybePromise<ForItems> {
  // [each mixin-call iterable] `.mixin()` output → iterate its declarations.
  if (isMixinCallValue(node)) {
    return frame === null ? [] : forItemsFromMixinCall(node, frame, e);
  }
  const resolvedIterable = resolveForNode(node, frame, e);
  if (resolvedIterable.evaluated !== null) {
    return isCollection(resolvedIterable.evaluated)
      ? resolvedIterable.evaluated
      : { evaluatedItems: groupItems(resolvedIterable.evaluated) };
  }

  /* A variable that holds a mixin call iterates what the call yields, as the call written here does. */
  if (isMixinCallValue(resolvedIterable.node)) {
    return resolvedIterable.frame === null ? [] : forItemsFromMixinCall(calledAt(resolvedIterable.node, node), resolvedIterable.frame, e);
  }
  if (!isValueSlotArray(resolvedIterable.node) && resolvedIterable.node.type === 'Collection') {
    return forItemsFromCollection(resolvedIterable.node, resolvedIterable.frame, e);
  }
  const map = resolveForRuleset(node, frame, e);
  if (map) {
    /*
     * A composed module's namespace is its members, not its authored body: each
     * name once, at its first declaration, read through the activation as
     * `@ns.name` reads it ({@link activatedVarMember}), so configuration,
     * reassignment and the module's last same-name declaration are what the
     * loop sees.
     */
    const activation = composedModuleFrame(map.rules, map.frame);
    if (activation !== null) {
      const items: ForItem[] = [];
      for (const name of composedVariableMembers(activation, e.s)) {
        const member = activatedVarMember(activation, name, e);
        if (member !== undefined && !isMixinCallValue(member.value)) {
          structuralHit(member, `@${name}`, e, node);
          items.push({ value: member.value, key: any(name), valueFrame: member.frame ?? activation });
        }
      }
      return items;
    }
    const mapFrame = makeFrame(map.frame, map.rules, collectMixins(map.rules), collectDeclIndex(map.rules), null);
    mapFrame.sourceOwner = map.detached?.sourceOwner ?? map.frame?.sourceOwner ?? null;
    recordMapPropertyTimeline(map.rules, mapFrame);
    const items: ForItem[] = [];
    for (const s of map.rules) {
      if (s.type === 'Declaration') {
        const name = typeof s.name === 'string' ? s.name : evalBytesSync(s.name, mapFrame, e);
        items.push({
          value: s.value,
          key: any(name),
          valueFrame: mapFrame,
          ...(!isValueSlotArray(s.value) && isValueBlock(s.value) && map.detached
            ? { detached: map.detached }
            : {})
        });
      } else if (s.type === 'VariableDeclaration' && !isMixinCallValue(s.value)) {
        items.push({ value: s.value, key: any(s.name), valueFrame: mapFrame });
      }
    }
    return items;
  }

  /*
   * A list iterable. An authored list (`1 2 3`, `a, b`), or a var bound to one,
   * iterates the List or Sequence the parser built. A COMPUTED value evaluates: a
   * genuine `List` (`range(…)`) iterates its typed items; any other single value
   * (a keyword, an escaped `e("…")`, a scalar) is ONE item of the type the parser
   * gave it — it is not a list, so it is never split.
   */
  const { node: base, frame: baseFrame } = resolvedIterable;
  if (isValueSlotArray(base)) {
    return base.map(value => ({ value, key: null }));
  }
  if (base.type === 'Range') {
    return forRangeItems(base, baseFrame, e);
  }
  if (base.type === 'List') {
    return base.value.map(value => ({ value, key: null }));
  }
  if (base.type === 'Sequence') {
    return base.parts.map(value => ({ value, key: null }));
  }
  if (base.type === 'Any' || base.type === 'Keyword') {
    /* A mixin argument iterates its value's items in every output mode, as the same value reaching `each()` directly does. */
    const carried = base.type === 'Any' ? carriedValue(base, baseFrame, e) : undefined;

    /*
     * Anything else is one value: a list reaches here as the List or Sequence the
     * parser built, so an opaque value's bytes are never split to find items.
     */
    return carried === undefined ? [{ value: base, key: null }] : { evaluatedItems: groupItems(structural(e, carried)) };
  }

  /*
   * [each] The iterable may name a value the engine can only produce by awaiting
   * (a `@plugin` result, a module-provided list). It resolves in place when it is
   * already settled, so the ordinary `each()` never becomes awaitable.
   */
  return mapMaybe(isMixinReference(base) ? readMixinReference(e, node, base) : evalTypedSlot(base, baseFrame, followedLane(e), true), v =>
    isCollection(v) ? structural(e, v) : { evaluatedItems: groupItems(structural(e, v)) });
}

/** The value a mixin argument's snapshot was evaluated to (ledger O3), a url-bearing list's beside it as `mixinUrlBindings` (V15). */
const carriedValue = (node: Any, frame: Frame | null, e: Lane): ValueGroup | undefined =>
  snapshotOf(node, frame, e, 'value') ?? snapshotOf(node, frame, e, 'url') ?? e.s.compressedBindings?.get(node);

function forRangeItems(node: Range, frame: Frame | null, e: Emit): ForItem[] {
  const start = evalTyped(node.start, frame, e);
  const end = evalTyped(node.end, frame, e);
  const step = node.step === null ? null : evalTyped(node.step, frame, e);
  if (isThenable(start) || isThenable(end) || isThenable(step)) {
    void combineAll<unknown, void>([start, end, step], () => undefined);
    throw ERR.asyncInSyncPosition({
      node,
      ...callSiteLocation(node, e.s),
      meta: { where: '$for range bound' }
    });
  }
  if (isValueGroupArray(start) || isValueGroupArray(end) || (step !== null && isValueGroupArray(step))
    || start.type !== 'Dimension' || end.type !== 'Dimension' || (step !== null && step.type !== 'Dimension')) {
    throw new Error('$for range bounds and step must be dimensions');
  }
  const delta = step?.number ?? (start.number <= end.number ? 1 : -1);
  if (delta === 0) {
    throw new RangeError('$for range step cannot be 0');
  }
  const first = start.number + (node.includeStart ? 0 : delta);
  const items: ForItem[] = [];
  for (let current = first; delta > 0
    ? node.includeEnd ? current <= end.number : current < end.number
    : node.includeEnd ? current >= end.number : current > end.number;
    current += delta) {
    items.push({ value: dimension(current, end.unit), key: null });
  }
  return items;
}

function bindForEntry(
  node: For,
  value: ValueSlot,
  key: ValueNode | null,
  index: ValueNode,
  destructured: readonly ValueGroup[] | null = null
): Map<string, ValueSlot> {
  const bindings = new Map<string, ValueSlot>();
  const binding = node.binding;
  if (binding.kind === 'single') {
    bindings.set(binding.name, value);
  } else if (binding.kind === 'comma') {
    bindings.set(binding.names[0], value);
    if (binding.names[1] !== undefined) {
      bindings.set(binding.names[1], key ?? index);
    }
    if (binding.names[2] !== undefined) {
      bindings.set(binding.names[2], index);
    }
  } else if (binding.kind === 'bracket') {
    bindings.set(binding.names[0], key ?? index);
    bindings.set(binding.names[1], value);
  } else if (destructured !== null) {
    // A tuple name past the item's last value binds null (`@each $a, $b, $c in (1 2)`).
    for (let i = 0; i < binding.names.length; i++) {
      bindings.set(binding.names[i]!, i < destructured.length ? EVALUATED_BINDING : NULL_NODE);
    }
  } else {
    const values = isValueSlotArray(value)
      ? value
      : value.type === 'Sequence' ? value.parts : value.type === 'List' ? value.value : [value];
    for (let i = 0; i < binding.names.length; i++) {
      bindings.set(binding.names[i]!, values[i] ?? NULL_NODE);
    }
  }
  return bindings;
}

/** Preserve one iterable detached-ruleset activation through loop parameters. */
function bindForDetached(frame: Frame, bindings: Map<string, ValueSlot>, item: ForItem): void {
  if (!item.detached) {
    return;
  }
  for (const value of bindings.values()) {
    if (value === item.value && !isValueSlotArray(value) && isValueBlock(value)) {
      bindDetached(frame, value, item.detached.lexicalFrame, item.detached.sourceOwner);
    }
  }
}

function bindingValuesForItem<T>(
  bindings: Map<string, ValueSlot>,
  item: ForItem,
  itemValue: T | undefined
): Map<string, T> | undefined {
  if (itemValue === undefined) {
    return undefined;
  }
  let values: Map<string, T> | undefined;
  for (const [name, value] of bindings) {
    if (value === item.value) {
      (values ??= new Map()).set(name, itemValue);
    }
  }
  return values;
}

/**
 * Expand a Less `each()` loop: emit the callback `rules` once per iterable item,
 * binding the loop variables (`@value`/`@key`/`@index`, or the anonymous-mixin
 * param names) in each iteration's scope. The statement-emitting counterpart to
 * {@link expandCall}: both projections share iterable resolution, activation,
 * plugin preparation, and continuation order. The selected writer receives its
 * existing shared leaf buffer, so a `+`/`+_` merge accumulates across iterations
 * (`index+: @index` → `1, 2, 3`) without a second loop evaluator.
 */
function expandFor(node: For, frame: Frame, at: Placement, e: Emit, inline?: NestedLeafBuffer): MaybePromise<void> {
  /* [P36] Not lowered where built-ins are not ambient: evaluate the ordinary call statement, once. */
  const unlowered = unloweredCall(node, frame, e);
  if (unlowered !== null) {
    return walkBody([unlowered], frame, splicePlacement(at, inline, undefined), e);
  }

  /*
   * Each iteration writes its own copy of the body, comments included. The
   * body span is found once: a loop with no recorded body span (SCSS
   * `@each`/`@for`) locates its braces in the source a single time.
   */
  const bodySpan = bodySpanForTriviaReplay(node, e);
  if (bodySpan !== undefined) {
    holdTriviaBetween(bodySpan.start, bodySpan.end, e);
  }
  return forIterations(node, frame, e, (loopFrame) => {
    if (e.dynamicExtend !== null && node.extendInstructions !== undefined) {
      recordBodyExtends(e.dynamicExtend, node.extendInstructions, loopFrame, e);
    }
    const bodyTrivia = bodySpan === undefined ? undefined : bodyTriviaReplay(node, e, bodySpan);
    const walked = mapMaybe(
      activateBodyDependencies(node.rules, loopFrame, e),
      () => walkBody(node.rules, loopFrame, splicePlacement(at, inline, bodyTrivia), e)
    );
    return mapMaybe(walked, () => {
      closeBodyTrivia(bodyTrivia, inline?.leaves ?? at.group, inline === undefined ? at.partition : null, e);
    });
  });
}

/**
 * The `$for` iteration both loop projections share ({@link expandFor} and the
 * reference-ancestor {@link expandReferenceAncestorFor}): resolve the iterable
 * once, then for each item, in order, bind the loop variables into a fresh loop
 * frame and run `body` in it. When `body` returns a promise, the loop resumes
 * at the next item once it settles. What each projection does with the frame
 * (extend recording, comment replay, which body writer) stays with its caller.
 */
function forIterations(
  node: For,
  frame: Frame,
  e: Emit,
  body: (loopFrame: Frame) => MaybePromise<void>
): MaybePromise<void> {
  return mapMaybe(forItems(node.iterable, frame, e), (items) => {
    const collectionEntries = Array.isArray(items)
      ? null
      : items instanceof CollectionOverlay
        ? items.items
        : 'evaluatedItems' in items
          ? null
          : items.entries;
    const plainItems = Array.isArray(items) ? items : null;
    const evaluatedItems = !Array.isArray(items) && 'evaluatedItems' in items
      ? items.evaluatedItems
      : null;
    const run = (start: number): MaybePromise<void> => {
      const length = collectionEntries?.length ?? plainItems?.length ?? evaluatedItems!.length;
      for (let i = start; i < length; i++) {
        const collectionEntry = collectionEntries?.[i];
        const item = collectionEntry === undefined ? plainItems?.[i] ?? null : null;
        const evaluatedItem = collectionEntry === undefined ? evaluatedItems?.[i] ?? null : null;
        const index = dimension(i + 1);

        /*
         * A map iterates as its list of `key value` pairs ({@link groupItems}), so a
         * tuple destructures the pair: `@each $k, $v in (a: 1)` binds the key, then the value.
         */
        const destructured = node.binding.kind !== 'tuple'
          ? null
          : collectionEntry !== undefined
            ? [collectionEntry.key, collectionEntry.value]
            : evaluatedItem !== null
              ? groupItems(evaluatedItem)
              : null;
        const bindings = collectionEntry === undefined && evaluatedItem === null
          ? bindForEntry(node, item!.value, item!.key, index, destructured)
          : collectionEntry === undefined
            ? bindForEntry(node, EVALUATED_BINDING, null, index, destructured)
            : bindForEntry(node, EVALUATED_BINDING, EVALUATED_BINDING, index, destructured);
        const bindingValueFrames = item === null
          ? undefined
          : bindingValuesForItem(bindings, item, item.valueFrame);
        const cells = cellsForParams(
          bindings,
          bindingValueFrames,
          undefined,
          collectionEntry === undefined && evaluatedItem === null ? undefined : node.binding,
          collectionEntry,
          destructured,
          evaluatedItem
        );
        const loopFrame = makeFrame(frame, node.rules, collectMixins(node.rules), collectDeclIndex(node.rules, bindings, cells), cells);
        loopFrame.sourceOwner = sourceOwnerForBody(node.rules, frame, e);
        loopFrame.extendPlacement = e.dynamicExtend === null ? undefined : {};
        loopFrame.importScope = importScopeOf(frame);
        if (bindingValueFrames !== undefined) {
          activationOf(loopFrame).bindingValueFrames = new Map([[item!.value, item!.valueFrame!]]);
        }
        if (item !== null) {
          bindForDetached(loopFrame, bindings, item);
        }
        const emitted = body(loopFrame);
        if (isThenable(emitted)) {
          return emitted.then(() => run(i + 1));
        }
      }
    };
    return run(0);
  });
}

/**
 * [guards] Resolve the overloaded definitions that match a call. Args resolve to
 * BYTES in the caller frame (pattern-match); guard leaves compare TYPED values
 * in the callee frame through the injected `ValueEvaluator`.
 */
function dispatch(
  candidates: MixinDefinition[],
  call: MixinCall,
  frame: Frame,
  e: Lane,
  homes?: Map<MixinDefinition, Frame>, // [closure] def → its DEFINITION frame (guard scope)
  onNoViable?: () => void // called when no candidate has a viable arity or pattern
): MaybePromise<Selection[]> {
  const resolveCaller = makeResolver(frame, e);
  const trackPlugin = e.pluginHost?.invokeRawFunction !== undefined
    && (e.s.scopedFunctionNames?.size ?? 0) > 0;

  /*
   * [closure] the frame a guard, a param default and a ruleset param default all
   * resolve in: the mixin's DEFINITION scope with `bindings` overlaid, and the
   * call site only as the `allowCallerScope` fallback (ledger R16). Absent a home
   * (detached call) the definition scope is the caller frame. Its param cells are
   * built as the body's are, so a ruleset param closes over the same frame
   * wherever it is read, and the index shares the cells' declarations.
   */
  let forwarded: { readonly args: readonly CallArg[]; readonly frames: ReadonlyArray<Frame | undefined> } | null = null;
  let defaultFrames: DefaultFrames<Frame> | null = null;
  const definitionOverlay = (def: MixinDefinition, bindings: Map<string, CallValue> | null): Frame =>
    calledFrom(paramOverlay(homes?.get(def) ?? frame, bindings, cellsForParams(bindings, closureParams(def, forwarded, defaultFrames, bindings) ?? undefined, frame)), frame, frame.callDepth + 1);

  /*
   * [closure] a guard resolves free variables in the mixin's DEFINITION scope, with
   * the params overlaid and the call site as a fallback — the same frame layering
   * `expandCall` builds for the body. Absent a home (detached call)
   * it falls back to the caller frame (`parent: frame`). It is evaluated under the
   * policy of the document the definition is written in, as its body is
   * (DESIGN-DECISIONS C19).
   */
  const guardDeps = (
    def: MixinDefinition,
    bindings: Map<string, CallValue> | null,
    isDefault: () => boolean
  ): GuardEvalDeps => {
    const overlay = definitionOverlay(def, bindings);

    /*
     * [default-fn] thread the dispatch decision into the operand-resolution ctx so a
     * `default()` inside a comparison (`when (@x = default())`) folds to it. Guard
     * operands resolve SYNC (`makeTypedResolver` throws on async), so the spread ctx
     * never drives the async Emit machinery.
     */
    const guardCtx = deriveLane(e, 'guard', undefined, isDefault);
    const owner = e.s.context?.mixedPolicies === true ? definitionOwner(def.rules, homes?.get(def) ?? frame, e) : null;
    if (owner instanceof DocumentContext && changesPolicy(guardCtx, owner)) {
      enterPolicy(guardCtx, owner);
    }
    return { resolveTyped: makeTypedResolver(overlay, guardCtx), ev: guardCtx.ev, modes: guardCtx.modes, isDefault, whenGuard: true };
  };

  /*
   * A DEFAULT param value resolves with the params bound so far in scope (Less:
   * `@hover-background: darken(@background, …)` reads the `@background` param)
   * overlaid on the mixin's DEFINITION scope, with the call site as a fallback —
   * the same frame layering `guardDeps` builds for guards. So a default like
   * `@parameter: @parameterDefault` reads the def-scope `@parameterDefault`, not a
   * same-name variable redeclared in the caller (`scope` fixture #allAreUsedHere).
   */
  let defaultValueKeys: Map<Map<string, CallValue>, Binding[]> | null = null;
  const resolveDefault: DefaultResolver = (v, boundSoFar, def, name) => {
    const overlay = definitionOverlay(def, boundSoFar);
    const lookup = !isValueSlotArray(v) && v.type === 'Lookup' && v.kind === 'var' && typeof v.name === 'string' ? v : undefined;
    const lookupName = lookup === undefined ? undefined : literalName(lookup);

    /* A literal ruleset default is bound where it was written, this overlay, as a variable's ruleset is where it is declared (ledger R16). */
    const hit: BindingHit | undefined = lookup === undefined
      ? !isValueSlotArray(v) && v.type === 'Reference' ? takenByReference(v, overlay, e) : !isValueSlotArray(v) && isValueBlock(v) ? { value: v, frame: overlay, evaluated: null, at: 0, cell: null } : undefined
      : bindingByReference(varHit(overlay, lookupName!, lookup.scope, e), e);
    const hitValue = hit?.value;
    if (hitValue !== undefined && bindsByReference(hitValue)) {
      defaultFrames = recordDefaultFrame(defaultFrames, boundSoFar, name, hit!.frame);
      return hitValue;
    }
    const mode = lookup !== undefined
      ? classifyResolvedMixinValueSource(hit, e)
      : classifyMixinValueSource(v, overlay, e);
    const pluginEligible = trackPlugin && lookup !== undefined;
    if (mode === MIXIN_VALUE_NONE && !pluginEligible) {
      return eagerSnapshot(v, overlay, e);
    }
    const candidateRoot = lookupName !== undefined && boundSoFar.has(lookupName);
    const needsRetention = mode !== MIXIN_VALUE_NONE
      || (hitValue !== undefined && !isMixinCallValue(hitValue)
        && (candidateRoot || isTypedCallValue(hitValue)));
    const retain = needsRetention
      ? (bound: Binding): void => {
          const byBinding = defaultValueKeys ??= new Map();
          const keys = byBinding.get(boundSoFar);
          if (keys === undefined) {
            byBinding.set(boundSoFar, [bound]);
          } else {
            keys.push(bound);
          }
        }
      : undefined;
    if (mode === MIXIN_VALUE_AUTHORED) {
      if (hitValue !== undefined && !isMixinCallValue(hitValue)) {
        const evaluated = withExcluded(e, hitValue, hit!.frame, hit!.at, () => evalArgument(hitValue, hit!.frame, e, ARG_BINDING));
        return mapMaybe(evaluated, (group) => {
          const groupMode = mixinGroupMode(group);
          const bytes = groupMode === MIXIN_GROUP_VALUE ? writtenBytes(group, hitValue, e) : emitValue(group);
          return snapshotPreparedMixinValue(group, groupMode, bytes, e, retain!);
        });
      }
      return resolveAuthoredMixinValue(v, overlay, e, retain!);
    }
    if (mode !== MIXIN_VALUE_NONE) {
      const evaluated = hitValue !== undefined && !isMixinCallValue(hitValue)
        ? withExcluded(e, hitValue, hit!.frame, hit!.at, () => evalArgument(hitValue, hit!.frame, e, ARG_NONE))
        : evalArgument(v, overlay, e, ARG_NONE);
      return snapshotEvaluatedMixinValue(evaluated, e, retain!);
    }
    return resolvePluginBoundHit(lookup!, hit, overlay, e, retain, candidateRoot);
  };

  /*
   * [spread] `.mixin(@args...)` splats a list variable into positional args at the
   * call site (Less variadic forwarding) BEFORE binding, so overloads select on the
   * splatted arity.
  */
  return mapMaybe(expandSpreadArgs(dropEmptyVariadicArgs(call, frame), frame, e), (expanded) => {
    const valueSpread = isValueBearingSpreadCall(expanded);
    const call1 = valueSpread ? expanded.call : expanded;

    /*
     * an arg that is a variable bound to a detached ruleset must bind BY
     * REFERENCE (its body/closure survives); substitute the resolved node so the
     * eager byte-resolver never tries to serialize a ruleset as a value.
     */
    const prepared = substituteClosureVarArgs(call1, frame, e, true, valueSpread ? expanded.valueBindings : undefined);
    const valueBearing = isValueBearingMixinCall(prepared);
    const call2 = valueBearing ? prepared.call : prepared;
    forwarded = e.s.forwardedFrames === null ? null : { args: call2.args, frames: e.s.forwardedFrames };
    const trackValue = valueSpread || valueBearing || e.s.compressedBindings !== undefined;
    const trackMode = (trackPlugin ? TRACK_PLUGIN_SOURCE : 0)
      | (trackValue ? TRACK_VALUE_SOURCE : 0);
    const boundSources: BoundSourceTracker | undefined = trackMode !== 0
      ? boundSourceTracker(
          frame,
          e,
          trackMode,
          valueSpread ? expanded : undefined,
          valueBearing ? prepared : undefined
        )
      : undefined;
    const ambiguity = (error: unknown): never => {
      if (error instanceof DefaultGuardAmbiguityError) {
        throw ERR.ambiguousDefault({
          node: call,
          ...callSiteLocation(call, e.s),
          meta: { callee: `${call.name}()` }
        });
      }

      /*
       * §9 — `mixin-dispatch.ts` runs `evalGuard` for overload selection with no
       * `withUnitErrors` around it, so a MIXIN guard's unit clash or
       * no-common-ground comparison escaped as the bare value-domain class and
       * surfaced from the public API as `internal/unknown` with no location,
       * while the very same guard evaluated by any other lane produced a
       * structured diagnostic. Dispatch cannot wrap it itself (it holds no
       * `Lane` and must not import this module), so the mapping is attached
       * where the call site is known — here, on BOTH lanes, exactly as the
       * `default()` ambiguity mapping already is.
       */
      throwUnitArithmetic(error, call, e);
    };
    try {
      const selected = selectDefinitions(
        candidates,
        call2,
        resolveCaller,
        guardDeps,
        resolveDefault,
        onNoViable,
        boundSources,
        boundSources === undefined ? eagerSources(frame, e) : undefined
      );

      /*
       * `default()` ambiguity can now surface on either lane, so the mapping to a
       * positioned diagnostic is attached to both.
       */
      return isThenable(selected)
        ? selected.then(
            value => finishDefaultMixinValues(value, defaultValueKeys, forwarded, defaultFrames, e),
            (error) => {
              cleanupDefaultMixinValues(defaultValueKeys, e);
              return ambiguity(error);
            }
          )
        : finishDefaultMixinValues(selected, defaultValueKeys, forwarded, defaultFrames, e);
    } catch (error) {
      cleanupDefaultMixinValues(defaultValueKeys, e);
      return ambiguity(error);
    }
  });
}

/** [spread] Replace each `@args...` spread arg with the POSITIONAL args it splats.
 * Structural values are evaluated once and keep their typed facts beside the
 * generated eager snapshots; value-ineligible spreads retain the byte split. */
interface ValueBearingSpreadCall {
  readonly call: MixinCall;
  readonly valueBindings: Map<Any, ValueGroup>;
  urlBindings: Set<Binding> | null;
}

type ExpandedSpreadArgs = MixinCall | ValueBearingSpreadCall;

function isValueBearingSpreadCall(value: ExpandedSpreadArgs): value is ValueBearingSpreadCall {
  return !('type' in value);
}

/**
 * [#4352] Forwarding an EMPTY variadic (`.forward(@a, @rest...) { .target(@a, @rest); }`
 * called as `.forward(1)`) must not fill the next param slot: the empty `@rest`
 * passes NO argument, so a defaulted param keeps its default (`b: fallback`),
 * rather than binding empty bytes. An empty variadic is bound as an empty slot
 * array; a filled one keeps its members, so only the zero-length case is dropped.
 * Scoped to unnamed, non-spread var reads — a named or explicit-value arg is a
 * deliberate pass, and a spread is already handled by `expandSpreadArgs`.
 *
 * ponytail: a bare-`@var` positional arg is resolved here and again in
 * `substituteClosureVarArgs`; fold this into that pass if mixin dispatch shows up
 * in a perf profile. The lookup is gated to bare-var positional args, so a
 * literal-argument call pays nothing.
 */
function dropEmptyVariadicArgs(call: MixinCall, frame: Frame): MixinCall {
  let kept: CallArg[] | undefined;
  for (let index = 0; index < call.args.length; index++) {
    const a = call.args[index]!;
    const v = a.value;

    // An empty variadic binds as a zero-length slot array (see `finishRest`).
    const bound = a.name === undefined && a.spread !== true
      && !isValueSlotArray(v) && !isMixinCallValue(v)
      && v.type === 'Lookup' && v.kind === 'var' && typeof v.name === 'string'
      ? lookupVarIn(frame, v.name)?.value
      : undefined;
    if (Array.isArray(bound) && bound.length === 0) {
      kept ??= call.args.slice(0, index);
    } else {
      kept?.push(a);
    }
  }
  return kept === undefined
    ? call
    : withArgs(call, kept);
}

function expandSpreadArgs(
  call: MixinCall,
  frame: Frame,
  e: Lane
): MaybePromise<ExpandedSpreadArgs> {
  // The overwhelmingly common call has no spread at all and leaves here untouched.
  if (!call.args.some(isSpreadArg)) {
    return call;
  }
  const args: CallArg[] = [];
  const expanded = withArgs(call, args);
  let valueState: ValueBearingSpreadCall | undefined;
  const step = (index: number): MaybePromise<ExpandedSpreadArgs> => {
    for (; index < call.args.length; index++) {
      const a = call.args[index]!;
      if (!a.spread) {
        args.push(a);
        continue;
      }
      const source = a.value;
      if (!isValueSlot(source)) {
        throw new Error('A deferred mixin call cannot be used as a spread argument.');
      }
      if (classifyMixinValueSource(source, frame, e) === MIXIN_VALUE_NONE) {
        /* Evaluated once, typed, so each piece carries the item it is (and, under compress, folds from). */
        const resolved = mapMaybe(evalTypedSlot(source, frame, followedLane(spliceCtx(e)), true), (value) => {
          pushTypedSpread(args, expanded, structural(e, value), e, undefined, false);
        });
        if (isThenable(resolved)) {
          const at = index;
          return resolved.then(() => step(at + 1));
        }
        continue;
      }
      const spreadValue = mapMaybe(evalTypedSpread(source, frame, followedLane(e)), value => structural(e, value));
      if (isThenable(spreadValue)) {
        const at = index;
        return spreadValue.then((settled) => {
          valueState = pushTypedSpread(args, expanded, settled, e, valueState);
          return step(at + 1);
        });
      }
      valueState = pushTypedSpread(args, expanded, spreadValue, e, valueState);
    }
    return valueState ?? expanded;
  };
  return step(0);
}

/** Evaluate a structural spread, keeping its positional items typed. */
function evalTypedSpread(
  value: ValueSlot,
  frame: Frame,
  e: Lane
): MaybePromise<ValueGroup> {
  if (isValueSlotArray(value)) {
    return combineAll(value.map(item => evalTypedSpread(item, frame, e)), items => items);
  }
  if (value.type === 'Lookup' && value.kind === 'var') {
    const hit = resolveVarRef(frame, literalName(value), value.scope, e, value);
    if (hit?.evaluated !== null && hit?.evaluated !== undefined) {
      return hit.evaluated;
    }
    const hitValue = hit?.value;
    if (hit && hitValue !== undefined && isValueSlot(hitValue)) {
      return whileReached(e, () => withExcluded(e, hitValue, hit.frame, hit.at, () => evalTypedSpread(hitValue, hit.frame, e)), value);
    }
  }
  return evalTypedSlot(value, frame, e, true);
}

/**
 * Append one evaluated spread group, retaining typed positional items. With
 * `bearing` off (a plain spread under compress) the items only carry the value
 * a declaration folds; the call stays an ordinary one.
 */
function pushTypedSpread(
  args: CallArg[],
  call: MixinCall,
  value: ValueGroup,
  e: Lane,
  state?: ValueBearingSpreadCall,
  bearing = true
): ValueBearingSpreadCall | undefined {
  const items = isValueGroupArray(value)
    ? value
    : value.type === 'List'
      ? value.value
      : null;
  if (items !== null) {
    for (let index = 0; index < items.length; index++) {
      if (!isValueGroupArray(value) && value.type === 'List' && value.sep === '/' && index !== 0) {
        args.push(callArg(any('/')));
      }
      state = pushTypedSpreadItem(args, call, items[index]!, e, state, bearing);
    }
    return state;
  }

  /* One value that is not a list is one argument: an escaped string is never split (ledger V3). */
  return pushTypedSpreadItem(args, call, value, e, state, bearing);
}

/** Append one structural spread item as one eager snapshot. */
function pushTypedSpreadItem(
  args: CallArg[],
  call: MixinCall,
  value: ValueGroup,
  e: Lane,
  state?: ValueBearingSpreadCall,
  bearing = true
): ValueBearingSpreadCall | undefined {
  const bytes = emitValue(value).trim();
  if (bytes === '') {
    return state;
  }
  const snapshot = any(bytes);
  args.push(callArg(snapshot));
  carrySnapshot(snapshot, value, e);
  if (bearing && valueGroupNeedsMixinCarrier(value)) {
    const bindings = state ?? {
      call,
      valueBindings: new Map<Any, ValueGroup>(),
      urlBindings: null
    };
    bindings.valueBindings.set(snapshot, value);
    if (valueGroupHasUrl(value)) {
      (bindings.urlBindings ??= new Set()).add(snapshot);
    }
    return bindings;
  }
  return state;
}

/** Replace `@rs` args (a VariableReference bound to a detached ruleset) with the
 * resolved value-block node so it binds by reference. */
/**
 * Recognize a mixin-call-shaped VALUE — a `Sequence` of a `.`/`#` selector head
 * (`Any`) glued to a `Block` arg group (`.something(foo)`, `#library.core.colors()`)
 * — and build the `MixinCall` it denotes, so a mixin call passed as an arg value
 * (`.wrapper(.something(foo))`) binds as a callable. Returns `undefined` for any
 * other value shape. Mirrors {@link tryMixinCallIterable}, on the serializer's value
 * model rather than raw parser children.
 */
interface ValueBearingMixinCall extends MixinValueSources {
  readonly call: MixinCall;
}

type PreparedClosureArgs = MixinCall | ValueBearingMixinCall;

function isValueBearingMixinCall(value: PreparedClosureArgs): value is ValueBearingMixinCall {
  return !('type' in value);
}

function substituteClosureVarArgs(
  call: MixinCall,
  frame: Frame,
  e: Lane,
  trackValue: false,
  spreadValueBindings?: ReadonlyMap<Binding, ValueGroup>
): MixinCall;
function substituteClosureVarArgs(
  call: MixinCall,
  frame: Frame,
  e: Lane,
  trackValue?: true,
  spreadValueBindings?: ReadonlyMap<Binding, ValueGroup>
): PreparedClosureArgs;
function substituteClosureVarArgs(
  call: MixinCall,
  frame: Frame,
  e: Lane,
  trackValue = true,
  spreadValueBindings?: ReadonlyMap<Binding, ValueGroup>
): PreparedClosureArgs {
  let changed = false;
  let valueSource: CallValue | undefined;
  let valueSourceMode: Exclude<MixinValueSourceMode, typeof MIXIN_VALUE_NONE> | undefined;
  let additionalValueSources: Map<CallValue, Exclude<MixinValueSourceMode, typeof MIXIN_VALUE_NONE>> | undefined;
  let forwarded: Array<Frame | undefined> | null = null;
  const args = call.args.map((a, at) => {
    const value = a.value;
    const directVariable = !isValueSlotArray(value) && !isMixinCallValue(value)
      && value.type === 'Lookup' && value.kind === 'var' && typeof value.name === 'string';
    const directHit = directVariable
      ? bindingByReference(trackValue
          ? varHit(frame, value.name, value.scope, e)
          : lookupVarIn(frame, value.name), e)
      : !isValueSlotArray(value) && value.type === 'Reference' ? takenByReference(value, frame, e) : undefined;
    const spreadCarriesValue = spreadValueBindings?.has(value) === true;
    if (trackValue && !isMixinCallValue(value) && !spreadCarriesValue && (directVariable || directHit === undefined)) {
      const mode = directVariable
        ? classifyResolvedMixinValueSource(directHit, e)
        : classifyMixinValueSource(value, frame, e);
      if (mode !== MIXIN_VALUE_NONE) {
        if (valueSource === undefined) {
          valueSource = value;
          valueSourceMode = mode;
        } else if (valueSource !== value) {
          (additionalValueSources ??= new Map()).set(value, mode);
        }
      }
    }

    /*
     * A mixin call passed directly as an arg value (`.wrapper(.something(foo))`):
     * wrap it as a detached ruleset whose body is that call, so `@another-mixin()`
     * dispatches it (its args resolve in the caller frame's runtime binding).
     */
    if (directHit !== undefined && bindsByReference(directHit.value)) {
      /*
       * A ruleset-valued var binds BY REFERENCE, and so does a mixin-call-valued
       * one (`@alias: .something(foo); .wrapper(@alias);`), wrapped as a detached
       * ruleset whose body is that call (so `@another-mixin()` in the callee
       * dispatches it; the wrapper's home is the caller frame, where the call's own
       * selector/args resolve). A mixin, called or not (`@v: .m();`, `@foo: .a;`),
       * binds as itself also through an alias (`@bar: @foo;`), since it has no value
       * to snapshot.
       */
      changed = true;

      /* (ledger R16) a forwarded ruleset is valued where the binding it was read from values it, not at this call. */
      (forwarded ??= new Array<Frame | undefined>(call.args.length).fill(undefined))[at] = directHit.frame;
      return callArg(directHit.value, a.name, a.spread, a.sigil);
    }
    return a;
  });
  const substituted = changed ? withArgs(call, args) : call;
  e.s.forwardedFrames = forwarded;
  return valueSource === undefined || valueSourceMode === undefined
    ? substituted
    : {
        call: substituted,
        valueSource,
        valueSourceMode,
        additionalValueSources: additionalValueSources ?? null
      };
}

/**
 * [nesting] A block whose header holds a parent unit carrying what followed its `&`
 * past a pseudo-element ({@link PSEUDO_SUFFIXED}, `.a::before:hover`). Chromium drops
 * such a selector and every selector list that holds it, so a list joining it to
 * valid branches would make them match nothing (owner principle 2026-10-06, ledger
 * O17). Each such branch gets a rule of its own, the declarations written again, and
 * the other branches keep one rule at the place of the first of them:
 * `.a::before, .b, .c { &:hover { x: 1 } }` → `.a::before:hover { x: 1 }
 * :is(.b, .c):hover { x: 1 }` (ledger O10 as amended, orchestrator judgment under
 * owner delegation 2026-10-07), in an at-rule bubbled out of the rule too. A header an
 * extend wrote splits each branch carrying a pseudo-element followed by more
 * ({@link splitFlags}). The block is written once during the walk, which merges and
 * extends it as one rule; {@link splitOwnRules} writes the rest of it when the walk
 * is done. `header` is its header chunk, `end` the chunk after it.
 */
interface SplitBlock {
  header: number;
  end: number;
  indent: string;
  branches: readonly string[];
  flags: Uint8Array;
}

/**
 * [nesting] Write each {@link SplitBlock} as its rules: the header chunk takes the
 * first rule's branches and the block's last chunk the other rules, each its header
 * and a copy of the block's body. A block blanked after the walk (a hidden
 * `(reference)` block) is left as it is.
 */
function splitOwnRules(e: Emit): void {
  /* An inner block first (nested output nests them), so an outer block copies a body already split. */
  const blocks = e.splitBlocks!.sort((a, b) => b.header - a.header);
  for (const block of blocks) {
    if (e.chunks[block.header] === '') {
      continue;
    }
    const { branches, flags, indent } = block;
    const rules: string[][] = [];
    let rest: string[] | null = null;
    for (let i = 0; i < branches.length; i++) {
      if (flags[i] === PSEUDO_SUFFIXED) {
        rules.push([branches[i]!]);
      } else if (rest === null) {
        rest = [branches[i]!];
        rules.push(rest);
      } else {
        rest.push(branches[i]!);
      }
    }
    if (rules.length < 2) {
      continue;
    }
    let body = '';
    for (let i = block.header + 1; i < block.end; i++) {
      body += e.chunks[i]!;
    }
    let tail = '';
    for (let r = 1; r < rules.length; r++) {
      tail += indent + composeSelectorHeader(e, rules[r]!, indent, null) + body;
    }
    e.chunks[block.header] = composeSelectorHeader(e, rules[0]!, indent, null);
    e.chunks[block.end - 1] += tail;
  }
}

function flushBlock(
  selector: string[],
  group: Leaf[],
  e: Emit,
  selNode?: SelectorList,
  parentKey?: object | null,
  trailingBlockComments: readonly string[] = EMPTY_LEAF_BLOCK_COMMENTS,

  /* `selector`'s branch flags when one is a unit of its own ({@link SplitBlock}). */
  split?: Uint8Array
): MaybePromise<void> {
  /*
   * A root-level mixin/detached-ruleset call has no selector header. Its ordinary
   * declarations are invalid Less output; custom properties remain legal at root.
   */
  if (selector.length === 0) {
    for (const leaf of group) {
      if (leaf.node.type !== 'Declaration') {
        continue;
      }
      const name = declName(leaf.node, leaf.frame, e);
      if (!name.startsWith('--')) {
        throw ERR.propertyInRoot({
          node: leaf.node,
          ...callSiteLocation(leaf.node, e.s),
          meta: { what: name }
        });
      }
    }
  }
  const emit = (kept: Leaf[], mergeMode: MergeGroupMode = MERGE_NONE): void => {
    /* A block of comments the output drops (compress) writes nothing (ledger O6). */
    if (kept.length === 0 && !trailingBlockComments.some(comment => keepComment(e, comment))) {
      return;
    }

    // [atrule] indent by the current block depth (0 at top level == prior behavior).
    const idt = blockIndent(e);
    const authoredHeader = e.compress !== true && parentKey === null && selector.length === selNode?.selectors.length
      ? authoredSelectorHeaderWithTrivia(selNode, selector, e)
      : null;
    const header = composeSelectorHeader(e, selector, idt, authoredHeader);

    /*
     * [adjacent-merge] v5 merges consecutive same-selector SIBLING rulesets nested
     * under a common parent (see `Emit.lastBlock`): a non-null parent-expansion key
     * matching the prior block's, same header+depth, and strict adjacency (nothing
     * emitted since it closed) reopen the prior block rather than starting a new one.
     */
    const pk = parentKey ?? null;
    const lb = e.lastBlock;
    const reopen = pk !== null && lb.parentKey === pk
      && lb.depth === e.depth && lb.header === header && lb.endChunks === e.chunks.length;
    let splitBlock: SplitBlock | undefined;
    let reopenedSlot: DynExtendSlot | undefined;
    if (reopen) {
      /* The block reopened is the split block, and the extend slot, that ends where it ended. */
      const blocks = e.splitBlocks;
      const last = blocks === null ? undefined : blocks[blocks.length - 1];
      splitBlock = last?.end === lb.endChunks ? last : undefined;
      const slots = e.dynamicExtend?.slots;
      const lastSlot = slots === undefined ? undefined : slots[slots.length - 1];
      reopenedSlot = lastSlot?.blockEnd === lb.endChunks && !lastSlot.nested ? lastSlot : undefined;
      popClose(e, idt); // remove the prior block's trailing `}` (and its indent)
      if (e.compress === true && lb.droppedSemi) {
        put(e, ';'); // [compress] restore the separator dropped at the prior close
      }
      if (e.dynamicExtend) {
        e.dynamicExtend.pendingHeaderChunk = -1;
      }
    } else {
      if (idt) {
        put(e, idt);
      }
      const selStart = e.chunks.length;

      /*
       * [extend/dynamic] The header is its OWN chunk; record its index so the
       * deferred fold can overwrite it in place once dynamic extenders are known.
       * Only meaningful for a real selector header (`selNode` present, non-empty).
       */
      if (e.dynamicExtend) {
        e.dynamicExtend.pendingHeaderChunk = selNode !== undefined && selector.length > 0 ? e.chunks.length : -1;
        e.dynamicExtend.pendingHeaderIndent = idt;
      }
      if (split !== undefined) {
        splitBlock = { header: e.chunks.length, end: -1, indent: idt, branches: selector, flags: split };
        (e.splitBlocks ??= []).push(splitBlock);
      }
      put(e, header);
      if (e.positions && selNode) {
        e.positions.push({ node: selNode, type: selNode.type, start: selStart, end: e.chunks.length, source: srcFile(e) });
      }
      put(e, blockOpen(e));
    }
    if (mergeMode !== MERGE_NONE) {
      mergeFold(kept, e, bodyIndent(e), emitLeaf, mergeMode);
    } else {
      forEachOwnerRun(kept, e, emitLeafOwned, SYNC_LEAF_FLUSH);
    }

    /* The body's comments after its last leaf (queueBodyTriviaTail). */
    for (const comment of trailingBlockComments) {
      putBlockComment(e, bodyIndent(e), comment);
    }
    lb.droppedSemi = emitBlockClose(e, idt) >= 0;
    if (splitBlock !== undefined) {
      splitBlock.end = e.chunks.length;
    }
    if (reopenedSlot !== undefined) {
      reopenedSlot.blockEnd = e.chunks.length;
    }

    // [adjacent-merge] update the single record in place (no per-block allocation).
    lb.parentKey = pk;
    lb.header = header;
    lb.depth = e.depth;
    lb.endChunks = e.chunks.length;
  };
  const mergeMode = mergeGroupMode(group);
  if (mergeMode !== MERGE_NONE) {
    return emit(group, mergeMode);
  }
  return mapMaybe(dedupGroup(group, e), emit);
}

/** [adjacent-merge] Rewind the trailing block-close chunks emitted by `flushBlock`
 * (`}\n`, preceded by the block's indent chunk when nested) so a following body can
 * append inside the just-closed block. Only called when `lastBlock.endChunks`
 * proves those chunks are the current tail. */
function popClose(e: Emit, idt: string): void {
  e.chunks.pop(); // '}\n' (pretty) or '}' (compress)

  // [compress] the close is a bare `}` with no preceding indent chunk.
  if (idt && e.compress !== true) {
    e.chunks.pop(); // the block-indent chunk
  }
}

/**
 * [dedup] Canonical duplicate-declaration handling: within one block, for each
 * (name, value, !important) key keep only the LAST occurrence and drop earlier
 * exact duplicates, including repeated or overloaded mixin output. A cheap gate counts resolved names first
 * and bails when no property repeats, so a block without duplicates resolves no
 * value bytes (perf-neutral common path). Merge (`+`/`+_`) groups take the fold
 * path and never reach here.
 */
function dedupGroup(group: Leaf[], e: Emit): MaybePromise<Leaf[]> {
  if (group.length < 2) {
    return group;
  }

  /*
   * Gate: resolve each declaration NAME (cheap for string names); dedup only runs
   * if some property name occurs more than once in the block.
   */
  const names: (string | null)[] = new Array(group.length).fill(null);
  const nameCounts = new Map<string, number>();
  let repeats = false;
  for (let i = 0; i < group.length; i++) {
    const n = group[i]!.node;
    if (n.type !== 'Declaration') {
      continue;
    }
    const nm = declName(n, group[i]!.frame, e);
    names[i] = nm;
    const c = (nameCounts.get(nm) ?? 0) + 1;
    nameCounts.set(nm, c);
    if (c > 1) {
      repeats = true;
    }
  }
  if (!repeats) {
    return group;
  }

  /*
   * Reverse keep-last: a key already recorded from a LATER position collapses this
   * (earlier) occurrence.
   */
  const seen = new Set<string>();
  let suppressed: Set<number> | null = null;
  const finish = (): Leaf[] => {
    if (!suppressed) {
      return group;
    }

    /*
     * A dropped duplicate's leading comments are trivia, not part of the
     * declaration: they stay, ahead of the next declaration kept (the later
     * occurrence always is).
     */
    const out: Leaf[] = [];
    let carried: string[] | null = null;
    for (let i = 0; i < group.length; i++) {
      const leaf = group[i]!;
      if (suppressed.has(i)) {
        if (leaf.leadingBlockComments !== null && leaf.leadingBlockComments.length !== 0) {
          (carried ??= []).push(...leaf.leadingBlockComments);
        }
        continue;
      }
      if (carried !== null) {
        out.push({ ...leaf, leadingBlockComments: [...carried, ...leaf.leadingBlockComments ?? []] });
        carried = null;
        continue;
      }
      out.push(leaf);
    }
    return out;
  };
  const inspect = (index: number): MaybePromise<Leaf[]> => {
    for (let i = index; i >= 0; i--) {
      const leaf = group[i]!;
      const n = leaf.node;
      if (n.type !== 'Declaration') {
        continue;
      }
      const nm = names[i]!;
      if ((nameCounts.get(nm) ?? 0) < 2) {
        continue;
      } // unique name → nothing to collapse
      const record = (val: string): void => {
        const important = n.important || leaf.important === true;
        const key = `${nm}\x00${val}\x00${important ? '!' : ''}`;
        if (seen.has(key) && leaf.fromApply !== true) {
          (suppressed ??= new Set<number>()).add(i);
        } else {
          seen.add(key);
        }
      };
      const val = evalBytes(n.value, leaf.frame, e);
      if (isThenable(val)) {
        return val.then((value) => {
          record(value);
          return inspect(i - 1);
        });
      }
      record(val);
    }
    return finish();
  };
  return inspect(group.length - 1);
}

/* --------------------------------------------------------------- merge */

const MERGE_NONE = 0;
const MERGE_UNIFORM = 1;
const MERGE_MIXED = 2;
type MergeGroupMode = typeof MERGE_NONE | typeof MERGE_UNIFORM | typeof MERGE_MIXED;

function mergeGroupMode(group: Leaf[]): MergeGroupMode {
  const firstOwner = group[0]?.frame.sourceOwner;
  for (let index = 0; index < group.length; index++) {
    const leaf = group[index]!;
    if (leaf.node.type !== 'Declaration' || leaf.node.merge === null) {
      continue;
    }

    /* Match the old no-merge/early-hit node checks exactly. Once a merge is
     * known, classify the admitted merge group's owners in one pass. */
    for (let ownerIndex = 1; ownerIndex < group.length; ownerIndex++) {
      if (group[ownerIndex]!.frame.sourceOwner !== firstOwner) {
        return MERGE_MIXED;
      }
    }
    return MERGE_UNIFORM;
  }
  return MERGE_NONE;
}

/**
 * Emit a leaf group, folding `+`/`+_` merge declarations. v5 LAST-occurrence
 * anchor: a merged property's combined line sits at its LAST member's position;
 * members keep source order; any member's `!important` promotes the whole line.
 * Non-merge decls and comments emit in place (unchanged). `idt` is the leaf
 * indentation of the enclosing block. Deliberate v5 divergence from less.js
 * `_mergeRules` (which anchors FIRST); see CUTOVER-STATUS.md.
 */
function mergeFold(
  group: Leaf[],
  e: Emit,
  idt: string,
  emitOne: (l: Leaf, e: Emit) => void = emitLeaf,
  mode: MergeGroupMode = MERGE_UNIFORM
): void {
  if (mode === MERGE_MIXED) {
    mergeFoldMixedOwners(group, e, idt, emitOne);
    return;
  }
  const first = group[0];
  const sourceOwner = first?.frame.sourceOwner;
  if (first !== undefined && ownerDiffers(sourceOwner, e)) {
    settled(withSourceOwner(e, sourceOwner, () => mergeFoldOwned(group, e, idt, emitOne)), SYNC_LEAF_FLUSH, first.node, e);
    return;
  }
  mergeFoldOwned(group, e, idt, emitOne);
}

/** Fold a merge group after any uniform source owner has been activated. */
function mergeFoldOwned(group: Leaf[], e: Emit, idt: string, emitOne: (l: Leaf, e: Emit) => void): void {
  // Resolve each declaration's name once.
  const names: (string | null)[] = group.map(l =>
    l.node.type === 'Declaration' ? declName(l.node, l.frame, e) : null);

  // Merge groups: resolved name → member indices (source order).
  const mergeGroups = new Map<string, number[]>();
  for (let i = 0; i < group.length; i++) {
    const n = group[i]!.node;
    if (n.type === 'Declaration' && n.merge !== null) {
      const key = names[i]!;
      const arr = mergeGroups.get(key);
      if (arr) {
        arr.push(i);
      } else {
        mergeGroups.set(key, [i]);
      }
    }
  }
  for (let i = 0; i < group.length; i++) {
    const leaf = group[i]!;
    const n = leaf.node;
    if (n.type === 'Declaration' && n.merge !== null) {
      for (const comment of leaf.leadingBlockComments ?? []) {
        putBlockComment(e, idt, comment);
      }
      const indices = mergeGroups.get(names[i]!)!;
      if (i !== indices[indices.length - 1]) {
        continue;
      } // earlier members emit nothing; anchor at LAST
      let combined = '';
      let important = false;
      for (let k = 0; k < indices.length; k++) {
        const idx = indices[k]!;
        const mergeLeaf = group[idx]!;
        if (mergeLeaf.node.type !== 'Declaration') {
          throw new TypeError('Expected declaration merge member');
        }
        const dn = mergeLeaf.node;

        /*
         * Match ordinary declaration emission: an Important wrapper may sit
         * behind a variable reference, and promotes this whole merged line.
         * Keep that one-bit signal on the existing emit context: merged output
         * already takes this path only after `mergeGroupMode` admitted the group.
         */
        const previousImportant = e.mergeImportant;
        const previousChecks = e.checks;
        e.mergeImportant = false;
        e.checks = dn;
        const bytes = evalBytesSync(dn.value, group[idx]!.frame, e);
        e.checks = previousChecks;
        const inlineComment = takeIndexedInlineBlockCommentTriviaAfter(dn, e) ?? '';
        important ||= dn.important || group[idx]!.important === true || e.mergeImportant;
        e.mergeImportant = previousImportant;
        if (k === 0) {
          combined = bytes + inlineComment;
        } else {
          combined += (dn.merge === ',' ? ', ' : ' ') + bytes + inlineComment;
        }
      }
      emitMergedLine(e, names[i]!, combined, important, idt);
    } else {
      emitOne(leaf, e);
    }
  }
}

/** Append one contiguous merge-member owner run without allocating a callback. */
function appendMixedMergeMemberRun(
  group: Leaf[],
  indices: number[],
  start: number,
  end: number,
  combined: string,
  e: Emit
): string {
  for (let at = start; at < end; at++) {
    const memberIndex = indices[at]!;
    const memberLeaf = group[memberIndex]!;
    const memberNode = memberLeaf.node;
    if (memberNode.type !== 'Declaration') {
      throw new TypeError('Expected declaration merge member');
    }
    const memberImportant = e.mergeImportant;
    const memberChecks = e.checks;
    e.mergeImportant = false;
    e.checks = memberNode;
    const bytes = evalBytesSync(memberNode.value, memberLeaf.frame, e);
    e.checks = memberChecks;
    const inlineComment = takeIndexedInlineBlockCommentTriviaAfter(memberNode, e) ?? '';
    combined += at === 0
      ? bytes + inlineComment
      : (memberNode.merge === ',' ? ', ' : ' ') + bytes + inlineComment;
    e.mergeImportant = memberImportant === true
      || memberNode.important
      || memberLeaf.important === true
      || e.mergeImportant;
  }
  return combined;
}

/**
 * Emit the mixed-source leaf at `index` under its active owner: a non-merge leaf
 * as is, a merge declaration as its group's one line at the group's last member.
 */
function emitMixedMergeMembers(
  group: Leaf[],
  names: (string | null)[],
  mergeGroups: Map<string, number[]>,
  index: number,
  e: Emit,
  idt: string,
  emitOne: (leaf: Leaf, emit: Emit) => void
): void {
  const leaf = group[index]!;
  const node = leaf.node;
  if (node.type !== 'Declaration' || node.merge === null) {
    emitOne(leaf, e);
    return;
  }
  for (const comment of leaf.leadingBlockComments ?? []) {
    putBlockComment(e, idt, comment);
  }
  const indices = mergeGroups.get(names[index]!)!;
  if (index !== indices[indices.length - 1]) {
    return;
  }
  let combined = '';
  const previousImportant = e.mergeImportant;
  e.mergeImportant = false;
  for (let member = 0; member < indices.length;) {
    const sourceOwner = group[indices[member]!]!.frame.sourceOwner;
    let memberEnd = member + 1;
    while (
      memberEnd < indices.length
      && group[indices[memberEnd]!]!.frame.sourceOwner === sourceOwner
    ) {
      memberEnd++;
    }
    if (ownerDiffers(sourceOwner, e)) {
      const start = member;
      withSourceOwner(e, sourceOwner, () => {
        combined = appendMixedMergeMemberRun(
          group, indices, start, memberEnd, combined, e
        );
      });
    } else {
      combined = appendMixedMergeMemberRun(
        group, indices, member, memberEnd, combined, e
      );
    }
    member = memberEnd;
  }
  const mergedImportant = Boolean(e.mergeImportant);
  e.mergeImportant = previousImportant;
  emitMergedLine(e, names[index]!, combined, mergedImportant, idt);
}

/** Fold a merge group whose leaves come from more than one source document. */
function mergeFoldMixedOwners(
  group: Leaf[],
  e: Emit,
  idt: string,
  emitOne: (leaf: Leaf, emit: Emit) => void
): void {
  const names = new Array<string | null>(group.length);

  /* Resolve each merge name while its contiguous source-owner run owns Context. */
  let at = 0;
  forEachOwnerRun(group, e, (leaf, emit) => {
    const node = leaf.node;
    if (node.type === 'Declaration' && node.merge !== null) {
      names[at] = declName(node, leaf.frame, emit);
    }
    at++;
  }, null);

  const mergeGroups = new Map<string, number[]>();
  for (let index = 0; index < group.length; index++) {
    const node = group[index]!.node;
    if (node.type !== 'Declaration' || node.merge === null) {
      continue;
    }
    const name = names[index]!;
    const members = mergeGroups.get(name);
    if (members === undefined) {
      mergeGroups.set(name, [index]);
    } else {
      members.push(index);
    }
  }

  at = 0;
  forEachOwnerRun(group, e, (_leaf, emit) => {
    emitMixedMergeMembers(group, names, mergeGroups, at++, emit, idt, emitOne);
  }, null);
}

/**
 * A custom property name (`--foo`, or an interpolation whose literal head is `--`).
 * A custom property's value is an arbitrary token stream, so `--foo: { … }` is
 * already valid CSS; a superset may not reassign its meaning.
 */
export function isCustomPropertyName(name: string | Interpolation): boolean {
  if (typeof name === 'string') {
    return name.startsWith('--');
  }
  const head = name.parts[0];
  return head !== undefined && 'lit' in head && head.lit.startsWith('--');
}

/**
 * [nested-property] A parser-owned `NestedPropertyBlock` expands to hyphenated
 * declarations, while a `Collection` is always data and serializes as
 * `{ a: 1; b: 2 }`. The
 * carrier's own `base` value first, then each entry with its outer name joined
 * by `-`, in source order.
 *
 * The trigger is the parser-owned structural node in property position, not a
 * data `Collection` and not a value that merely evaluates to one. A custom
 * property that carries map data uses `Collection` directly.
 *
 * Returns `null` when `node` is not a nested-property carrier. The one body
 * evaluator (`walkBody`) drives BOTH write projections through this single
 * function: a second implementation would drift, and an emitter divergence is
 * exactly the defect this guards.
 */
function nestedPropertyDeclarations(node: Declaration): Declaration[] | null {
  if (!isNestedPropertyValue(node.value) || isCustomPropertyName(node.name)) {
    return null;
  }
  const out: Declaration[] = [];
  collectNestedProperty(node.name, node.value, node.merge, node.important, out);
  return out;
}

/** Emit one folded `name: combined[ !important];` line. */
function emitMergedLine(e: Emit, name: string, combined: string, important: boolean, idt: string): void {
  const start = e.chunks.length;
  e.lastDeclCustom = false; // [compress] merged (`+`) declarations are never custom properties
  if (idt) {
    put(e, idt);
  }
  put(e, name);
  put(e, e.compress === true ? ':' : ': ');
  put(e, combined);
  if (important) {
    put(e, e.compress === true ? '!important' : ' !important');
  }
  put(e, declEnd(e));
  if (!e.hoistMode) {
    noteLeaf(e, start, DECLARATION);
  }
  if (e.positions) {
    e.positions.push({ node: any(combined), type: 'Any', start, end: e.chunks.length, source: srcFile(e) });
  }
}

/**
 * [null] The emit cursor as it stood before a declaration's first byte, so a
 * declaration that turns out to elide can be rolled back out of the output.
 */
interface DropMark {
  readonly chunks: number;
  readonly positions: number;
  readonly sink: { elided: boolean };
}

const dropMark = (e: Emit): DropMark => ({
  chunks: e.chunks.length,
  positions: e.positions === null ? 0 : e.positions.length,
  sink: { elided: false }
});

/**
 * [null] Drop a fully-elided declaration (§4.3): `$x: null; a { b: $x; c: red }`
 * emits `a { c: red }`, never `b: ;`.
 *
 * A SYNC elision truncates back to the mark. A value that deferred to an async
 * slot cannot — its chunk range is already fixed and later statements have been
 * appended past it — so the range is recorded and blanked once every pending slot
 * has settled. Blanking, not splicing: a pending slot addresses `chunks` BY INDEX.
 */
function finishDrop(e: Emit, mark: DropMark, deferred: boolean): void {
  if (deferred) {
    e.drops.push({ from: mark.chunks, to: e.chunks.length, sink: mark.sink });
    return;
  }
  if (!mark.sink.elided) {
    return;
  }
  e.chunks.length = mark.chunks;
  if (e.positions !== null) {
    e.positions.length = mark.positions;
  }
}

/**
 * Emit `leaves` in order through `emitOne`, once each. A maximal run of leaves
 * authored in a document other than the active one re-enters that document once
 * around the whole run: leaves are grouped for dedup and merge, so a mixin's
 * expansion can outlive its source-scope callback. Every other leaf is emitted
 * directly. `syncWhere` is the `settled()` position a re-entry must finish
 * synchronously at; `null` leaves the re-entry's result unobserved.
 */
function forEachOwnerRun(
  leaves: readonly Leaf[],
  e: Emit,
  emitOne: (leaf: Leaf, e: Emit) => void,
  syncWhere: string | null
): void {
  for (let index = 0; index < leaves.length;) {
    const leaf = leaves[index]!;
    const sourceOwner = leaf.frame.sourceOwner;

    /* The run's captured bindings live only in this rare branch, so the common
     * path allocates no block context per leaf. */
    if (ownerDiffers(sourceOwner, e)) {
      let end = index + 1;
      while (end < leaves.length && leaves[end]!.frame.sourceOwner === sourceOwner) {
        end++;
      }
      const start = index;
      const emitted = withSourceOwner(e, sourceOwner, () => {
        for (let at = start; at < end; at++) {
          emitOne(leaves[at]!, e);
        }
      });
      if (syncWhere !== null) {
        settled(emitted, syncWhere, leaf.node, e);
      }
      index = end;
      continue;
    }
    emitOne(leaf, e);
    index++;
  }
}

function emitLeaf(leaf: Leaf, e: Emit, atRoot = false): void {
  const sourceOwner = leaf.frame.sourceOwner;
  if (ownerDiffers(sourceOwner, e)) {
    /* Mixin expansion can outlive its source-scope callback because leaves are
     * grouped for dedup/merge. Re-enter only on that exceptional mismatch. */
    settled(withSourceOwner(e, sourceOwner, () => emitLeafOwned(leaf, e, atRoot)), SYNC_LEAF_FLUSH, leaf.node, e);
    return;
  }
  emitLeafOwned(leaf, e, atRoot);
}

/**
 * Write a declaration's value, for both writers. A custom property's value is
 * its authored text, comments included; any other value is evaluated. Returns
 * whether the value settles after the walk.
 */
function putDeclarationValue(
  e: Emit,
  node: Declaration,
  frame: Frame,
  continuationIndent: string,
  important: boolean,
  onNewLine: boolean,
  isCustom: boolean,
  mark: DropMark
): boolean {
  const prevChecks = e.checks;
  e.checks = isCustom ? customChecks(e.s.exports, node.name) : node; // [P47/P48] a value a reference reaches is this declaration's
  const customValue = isCustom ? customPropertyValueWithTrivia(node.value, frame, e, e.emittedBlockTrivia) : null;
  if (customValue === null) {
    const prevElide = e.elideSink;
    e.elideSink = mark.sink; // [null] this declaration's elision, not an enclosing one
    const deferred = putValue(e, node.value, frame, isValueSlotArray(node.value) ? undefined : node.value, continuationIndent, important, onNewLine) === null; // [whitespace] continuation indent
    e.elideSink = prevElide;
    e.checks = prevChecks;
    return deferred;
  }
  e.checks = prevChecks;
  const valStart = e.chunks.length;
  const written = (value: string): string => (important ? normalizeImportant(value, e.compress === true) : value);
  if (isThenable(customValue)) {
    putPending(e, mapMaybe(customValue, written));
  } else {
    put(e, written(customValue));
  }
  if (e.positions && !isValueSlotArray(node.value)) {
    e.positions.push({ node: node.value, type: node.value.type, start: valStart, end: e.chunks.length, source: srcFile(e) });
  }
  return false;
}

/** Emit one leaf after its source owner/trivia are already active. */
function emitLeafOwned(leaf: Leaf, e: Emit, atRoot = false): void {
  const { node, frame } = leaf;

  /*
   * [atrule] a declaration/comment sits one level in from its container's depth.
   * A leaf emitted directly at the document root (not inside any block) sits flush
   * left at depth 0 rather than one level in.
   */
  const idt = atRoot ? blockIndent(e) : bodyIndent(e);

  /* The comments queued ahead of the leaf precede it, outside its mapped span. */
  for (const comment of leaf.leadingBlockComments ?? []) {
    putBlockComment(e, idt, comment);
  }
  const start = e.chunks.length;
  if (node.type === 'Declaration') {
    const name = declName(node, frame, e);
    if (atRoot && !name.startsWith('--')) {
      throw ERR.propertyInRoot({
        node,
        ...callSiteLocation(node, e.s),
        meta: { what: name }
      });
    }
    const mark = dropMark(e);
    const isCustom = name.startsWith('--');
    e.lastDeclCustom = isCustom; // [compress] gate the last-`;` drop in emitBlockClose
    put(e, idt);
    put(e, name); // resolve interpolated property name
    put(e, declarationHeadTriviaText(node, e));
    const onNewLine = node.valueOnNewLine === true;

    /*
     * [compress] a custom property keeps its value region EXACTLY as pretty — the
     * `: ` separator is not collapsed (the space can be significant/opaque).
     */
    put(e, (e.compress === true && !isCustom) || onNewLine ? ':' : ': ');
    const important = node.important === true || leaf.important === true;
    const deferred = putDeclarationValue(e, node, frame, idt + INDENT, important, onNewLine, isCustom, mark);
    if (e.positions) {
      e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
    }
    emitInlineBlockCommentTriviaAfter(node, e);
    put(e, declEnd(e));
    finishDrop(e, mark, deferred);
  } else if (node.type === 'Comment') {
    if (!keepComment(e, node.text)) {
      return;
    }
    put(e, idt);
    put(e, node.text);
    put(e, nl(e));
    if (e.positions) {
      e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
    }
  } else if (node.type === 'FunctionCall') {
    if (leaf.callBytes !== null) {
      put(e, idt + leaf.callBytes + nl(e));
    }
    if (e.positions) {
      e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
    }
  } else if (node.type === 'AtRuleBlock') {
    /*
     * [atrule-nested] a stay-nested at-rule buffered into a decl group: emit one
     * block level deeper than the containing declarations.
     */
    e.depth++;
    writeNestedAtRule(leaf, node, e);
    e.depth--;
  } else if (node.type === 'AtRuleStatement') {
    e.depth++;
    emitAtRuleStatement(node, frame, e);
    e.depth--;
  } else if (node.type === 'StyleImport') {
    const opts = importRequestOptions(node.options);
    if (importHasOption(opts, 'inline') && !importHasOption(opts, 'reference')) {
      /*
       * [inline-import] Raw `@import (inline)` bytes emit AS this block's body. The
       * read is async, so keep the walk sync by reserving an async-patch chunk (the
       * context's own `chunks`/`pending`) that the resolved bytes fill after the walk.
       */
      const request: ImportDocumentRequest = {
        node, specifier: importSpecifier(node, frame, e), options: opts
      };
      const loaded = e.importDocument?.(request);
      const asBytes = (l: ImportDocument | undefined): string =>
        l !== undefined && 'inline' in l ? idt + l.inline + '\n' : '';
      if (isThenable(loaded)) {
        putPending(e, mapMaybe(loaded, asBytes));
      } else {
        put(e, asBytes(loaded));
      }
      if (e.positions) {
        e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
      }
    } else {
      e.depth++;
      settled(expandStyleImport(node, frame, e, e.importDocument), SYNC_LEAF_FLUSH, node, e);
      e.depth--;
    }
  } else if (node.type === 'UnknownAtRuleBlock') {
    e.depth++;
    emitUnknownAtRuleBlock(node, frame, e);
    e.depth--;
  }
}

/**
 * A leaf emission that CANNOT suspend. `emitLeaf` writes straight into the
 * render buffer from a synchronous group flush; if the child suspends, the
 * closing bytes are written before the child's, producing unbalanced output with
 * declarations silently missing. Reported instead — the same loud failure this
 * position had before mixin dispatch reached the awaitable lane.
 *
 * TODO(maybe-promise-leaf-flush): put the group-flush path (`flushBlock` /
 * `mergeFold` / `emitLeaf`) on the awaitable lane so a stay-nested at-rule whose
 * body awaits can be buffered correctly.
 */
const SYNC_LEAF_FLUSH = 'nested at-rule buffered into a synchronous declaration group';

/* ------------------------------------------------------------ [atrule] emit */

/** A statement at-rule: `@name prelude;` with prelude bytes kept literal. */
/**
 * [charset] The output's one `@charset`: its written bytes, and the chunk at the top of
 * the output that holds them.
 */
interface HoistedCharset {
  bytes: string | null;
  at: number;
}

/*
 * [charset] The labels the Encoding Standard maps to UTF-8 (WHATWG Encoding §4.2, "get
 * an encoding": ASCII case-insensitive, surrounding ASCII whitespace ignored).
 */
const UTF8_LABELS: readonly string[] = ['unicode-1-1-utf-8', 'unicode11utf8', 'unicode20utf8', 'utf-8', 'utf8', 'x-unicode20utf8'];

/**
 * [charset] Whether a written `@charset` statement names UTF-8. Its label is the string
 * the statement's bytes hold, as CSS Syntax 3 §3.2 reads it from `@charset "…";`.
 */
function namesUtf8(bytes: string): boolean {
  const open = bytes.indexOf('"');
  const close = bytes.indexOf('"', open + 1);
  return open !== -1 && close !== -1 && UTF8_LABELS.includes(bytes.slice(open + 1, close).trim().toLowerCase());
}

/**
 * [charset] The top of the output, where the first document-level `@charset` goes
 * (ledger N11): a chunk reserved there, filled by the entry's own `@charset` or by the
 * first of a sheet an import places ({@link hoistCharsets}). Every inline occurrence is
 * dropped by `emitAtRuleStatement`.
 */
function emitHoistedCharset(rules: Statement[], frame: Frame, e: Emit): void {
  e.charset = { bytes: null, at: e.chunks.length };
  e.chunks.push('');
  hoistCharsets(rules, frame, e, e.s.context?.sourceContext?.file?.fullPath ?? '');
}

/**
 * [charset] The document-level `@charset`s of `rules`, a document's top level, the
 * entry's or a sheet's an import places (`file`, as its importer names it), in order.
 * A stylesheet declares one encoding, read only from its first bytes (CSS Syntax 3
 * §3.2), and Jess writes its output as UTF-8: the first that names UTF-8, in any case
 * (`utf-8` is `UTF-8`), fills the chunk reserved at the top, and a later one is
 * dropped; one that names another encoding would mis-declare the output (`é` read as
 * `Ã©`), so it is dropped with an `eval/charset-not-utf8` warning naming its file
 * (agent judgment 2026-10-09, awaiting owner).
 */
function hoistCharsets(rules: readonly Statement[], frame: Frame, e: Emit, file: string): void {
  const slot = e.charset;
  if (slot === null) {
    return;
  }
  for (const c of rules) {
    if (c.type !== 'AtRuleStatement' || !isCharset(c)) {
      continue;
    }
    const scratch = scratchEmit(e);
    emitAtRuleStatementRaw(c, frame, scratch, null);
    const bytes = scratch.chunks.join('');
    if (!namesUtf8(bytes)) {
      e.s.context?.warnAtNode('eval/charset-not-utf8', 'eval', c, { charset: bytes.trim(), file });
    } else if (slot.bytes === null) {
      slot.bytes = bytes;
      e.chunks[slot.at] = bytes;
    }
  }
}

/**
 * Reserve the output prelude's document-root CSS imports in document order:
 * one chunk per import, the planner's when it carried them, else the root's
 * own, a duplicate reserving none ({@link Emit.hoistedCssImports}). The render
 * walk writes each where it reaches it ({@link writeHoistedCssImport}).
 */
function reserveHoistedCssImports(rules: Statement[], planned: CssImportOrder | null | undefined, e: Emit): void {
  if (planned === null || e.s.context?.options.processImports === false) {
    return;
  }
  const order = planned ?? new CssImportOrder();
  if (planned === undefined) {
    const keys: string[] = [];
    for (const child of rules) {
      order.read(child, order.plan, keys);
    }
  }
  for (const node of order.plan.flat()) {
    order.slots.get(node)!.push(e.chunks.length);
    put(e, '');
  }
  e.hoistedCssImports = order.slots.size === 0 ? null : order.slots;
}

/**
 * Whether `node` is a hoisted CSS import reached at the document root (`root`:
 * outside any rule, nested or collapsed), where it
 * is written into the next chunk reserved for it in the output prelude (none
 * for a duplicate), evaluated here, at its place in the document, so its
 * condition reads what is declared before it (`$bp: 600px; @import "a.css"
 * (min-width: $bp)`). Positions recorded while writing it map to that chunk. A
 * placement of the same sheet in a block or a `(reference)` import is not the
 * hoisted one, and is written where it stands, as before. `query` is what a
 * {@link conditionedCssImport} import carries. An `@layer` block is written as the
 * statement that names its layer ({@link importedLayer}).
 */
function writeHoistedCssImport(node: CssImport, root: boolean, frame: Frame, e: Emit, query = ''): boolean {
  const slots = e.hoistedCssImports?.get(node);
  if (slots === undefined || !root || e.atRuleBodyDepth !== 0 || e.referenceImportDepth !== 0) {
    return false;
  }
  const slot = slots.shift();

  /* A conversion's `importTargets` records the placement; it answers whether this one is a dropped duplicate. */
  if (e.s.context?.importTargets?.hoist(node, slot, e.chunks) ?? slot === undefined) {
    return true;
  }
  const from = e.chunks.length;
  const marked = e.positions?.length ?? 0;
  if (node.type === 'StyleImport') {
    emitCssImportAtRule(node, frame, e, query);
  } else if (node.type === 'AtRuleBlock') {
    emitAtRuleStatementRaw(atRuleStatement('@layer', node.prelude), frame, e, null);
  } else {
    emitAtRuleStatementRaw(node, frame, e, checkedImportTarget(node, cssImportTarget(node), e.s));
  }
  e.chunks[slot] = e.chunks.splice(from).join('');
  for (let index = marked; index < (e.positions?.length ?? 0); index++) {
    e.positions![index]!.start = slot;
    e.positions![index]!.end = slot + 1;
  }
  return true;
}

/**
 * SCSS compile-time diagnostics. Owner ruling 2026-09-05: these are "supported
 * as-is without adding to the AST", so they reduce to an ordinary
 * `AtRuleStatement` (no dedicated AST kind) and eval "add[s] those
 * errors/warnings/debugs as expected". They never emit CSS: eval routes them
 * here instead. `@debug`/`@warn` report through the warning channel and
 * continue; `@error` halts by throwing.
 *
 * Routing is gated on {@link isDiagnosticStatement} — a marker ONLY the SCSS
 * grammar sets — NOT on the at-rule name, because this serializer is
 * dialect-blind: an identically-named `@error` in CSS/Less/jess is an unknown
 * at-rule that must keep verbatim passthrough (no drop, no warn, no halt). The
 * owner ruling is SCSS/Sass-scoped; .jess is pending a separate owner ruling
 * and for now stays passthrough.
 */

function emitDiagnosticDirective(node: AtRuleStatement, frame: Frame, e: Emit): void {
  const name = node.name.toLowerCase();

  /* The grammar lowered every `@return` a function can read; this one has no value to yield. */
  if (name === '@return') {
    throw ERR.returnPlacement({ node, ...callSiteLocation(node, e.s) });
  }

  /*
   * The directive's message is the prelude value, evaluated like any Sass value
   * (so `1 + 2` computes and `"need #{$x}"` interpolates). A top-level authored
   * string literal reports its UNQUOTED text; every other prelude — a list, map,
   * number, bare keyword, or bare `#{…}` — reports its serialized bytes verbatim,
   * INCLUDING any inner quotes. The discriminator is the prelude's AST SHAPE, not
   * its serialized bytes: stripping the quotes off the whole message
   * would wrongly unwrap the list `"a", "b"` to `a", "b`, whereas testing the
   * node keeps the list intact.
   *
   * A string literal is a `Quoted` node, whether or not it carries `#{…}`; its
   * message is its content. A bare `#{x}` is not a string literal.
   */
  const message = node.prelude === null
    ? ''
    : node.prelude.type === 'Quoted' ? quotedContentSync(node.prelude, frame, e) : evalBytesSync(node.prelude, frame, e);
  if (name === '@error') {
    throw ERR.scssError({
      node,
      ...callSiteLocation(node, e.s),
      meta: { message }
    });
  }
  e.s.context?.warnAtNode(
    name === '@warn' ? 'eval/scss-warn' : 'eval/scss-debug',
    'eval',
    node,
    { message }
  );
}

/** Warns of a CSS `@import` written inside a rule or an at-rule block, where CSS ignores it (css-cascade-5 §2). */
function warnNestedImport(node: CssImport, frame: Frame, e: Emit): void {
  if (importScopeOf(frame).outputOf !== undefined) {
    e.s.context?.warnAtNode('css/nested-import', 'eval', node, {});
  }
}

function emitAtRuleStatement(node: AtRuleStatement, frame: Frame, e: Emit): void {
  /*
   * [diagnostic] An SCSS `@debug`/`@warn`/`@error` is not CSS output: report (or
   * halt) and emit nothing. Guards every emission route that funnels through
   * here. The marker (not the name) scopes this to SCSS.
   */
  if (isDiagnosticStatement(node)) {
    emitDiagnosticDirective(node, frame, e);
    return;
  }

  /*
   * [charset] Inline `@charset` occurrences are dropped; `serialize` hoists the
   * first to the document top (dedupe).
   */
  if (isCharset(node)) {
    return;
  }
  rejectUnreadCall(node, frame, resolveVarRef, e);
  const target = e.s.context === undefined ? null : checkedImportTarget(node, cssImportTarget(node), e.s);
  const start = e.chunks.length;
  if (target !== null) {
    warnNestedImport(node, frame, e);
  }
  emitAtRuleStatementRaw(node, frame, e, target);
  if (!e.hoistMode && staysNested(node.name)) {
    noteLeaf(e, start, DECLARATION);
  }
}

/**
 * Emit the one typed Less import-query feature with its parser-owned inner
 * comment boundary. Every other tail remains on the canonical query evaluator.
 */
function putImportTail(node: ValueNode, frame: Frame, e: Emit): void {
  if (node.type !== 'Block' || isValueSlotArray(node.value)
    || node.value.type !== 'Operation' || node.value.operator !== ':') {
    put(e, evalQueryPreludeSync(node, frame, e));
    return;
  }
  const boundary = valueBoundaryTriviaOf(node.value)?.between ?? null;
  if (boundary === null) {
    put(e, evalQueryPreludeSync(node, frame, e));
    return;
  }
  put(e, delimiterOpen(node.delimiter));
  put(e, evalQueryPreludeSync(node.value.left, frame, e));
  put(e, ':');

  /* The boundary is the whole authored run after the `:`, its padding included. */
  putValueBoundaryTrivia(e, boundary, ' ');
  put(e, evalQueryPreludeSync(node.value.right, frame, e));
  put(e, delimiterClose(node.delimiter));
}

/** Write one direct import target plus its typed, parser-laid-out tail. */
function emitImportPrelude(
  prelude: ValueNode,
  target: Quoted | Url,
  transformedQuoted: string | null,
  frame: Frame,
  e: Emit,
  between: AstSourceSpan | null = null
): void {
  if (target.type === 'Url') {
    put(e, evalQueryPreludeSync(target, frame, e));
  } else if (target.escaped) {
    put(e, transformedQuoted ?? target.value);
  } else {
    put(e, target.quote);
    put(e, transformedQuoted ?? target.value);
    put(e, target.quote);
  }
  if (prelude.type !== 'Sequence') {
    return;
  }
  const separators = valueLayoutOf(prelude);
  for (let index = 1; index < prelude.parts.length; index++) {
    if (index === 1 && between !== null) {
      putValueBoundaryTrivia(e, between, ' ');
    } else {
      put(e, e.compress === true ? ' ' : authoredSpace(separators?.[index - 1]));
    }
    putImportTail(prelude.parts[index]!, frame, e);
  }
}

function emitAtRuleStatementRaw(
  node: AtRuleStatement,
  frame: Frame,
  e: Emit,
  importTarget: Quoted | Url | null
): void {
  const start = e.chunks.length;
  e.lastDeclCustom = false; // [compress] an at-rule statement is not a custom property
  const idt = blockIndent(e);
  if (idt) {
    put(e, idt);
  }
  const transformedImport = importTarget?.type !== 'Quoted'
    ? null
    : e.s.context?.transformUrl(importTarget.value, true, 'import') ?? importTarget.value;
  const importBoundary =
    e.compress === true || importTarget === null || node.prelude === null
      ? undefined
      : valueBoundaryTriviaOf(node.prelude);
  if (importTarget !== null && node.prelude !== null && importBoundary !== undefined) {
    put(e, node.name);
    putValueBoundaryTrivia(e, importBoundary.before, ' ');
    emitImportPrelude(
      node.prelude,
      importTarget,
      transformedImport,
      frame,
      e,
      importBoundary.between
    );
    putValueBoundaryTrivia(e, importBoundary.after, '');
    put(e, ';\n');
    if (e.positions) {
      e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
    }
    return;
  }

  /*
   * An escaped target is Less syntax, not CSS: it is written as its content
   * (`@import (css) ~"a.css"` → `@import a.css`), never as authored.
   */
  const authored = e.compress === true || (importTarget?.type === 'Quoted' && (importTarget.escaped || transformedImport !== importTarget.value))
    ? null
    : authoredSliceWithTrivia(node, e);
  if (authored !== null) {
    put(e, authored);
    put(e, '\n');
    if (e.positions) {
      e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
    }
    return;
  }
  put(e, node.name);
  if (node.prelude !== null) {
    /*
     * A statement prelude resolves only `@{…}` interpolation (`@charset
     * "UTF-@{Eight}"`); a bare-`@var` / static prelude is a verbatim `Any`.
     *
     * Rendered through the query-prelude writer, not the plain value writer: a
     * media feature `(min-width: @w)` is a `Block` around an `Operation` whose
     * delimiters and `: ` are structure rather than bytes.
     */
    if (importTarget !== null) {
      put(e, ' ');
      emitImportPrelude(node.prelude, importTarget, transformedImport, frame, e);
    } else {
      const p = evalQueryPreludeSync(node.prelude, frame, e).replace(/^\s+/u, '');
      if (p.length > 0) {
        put(e, ' ');
        put(e, p);
      }
    }
  }
  put(e, declEnd(e));
  if (e.positions) {
    e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
  }
}

/**
 * Ask the module's PROVIDING plugin (matched by the module specifier's extension)
 * whether the configured names are valid knobs (spec R6 Part E §E.4). A provider
 * that does not implement the hook — `plugin-less`, which is permissive — accepts
 * every name. Rejections become an eval diagnostic. Core owns the scope write.
 */
function validateModuleConfig(
  node: StyleImport,
  specifier: string,
  config: StyleImportConfig,
  moduleRules: readonly Statement[],
  e: Emit
): void {
  const plugins = e.s.context?.plugins;
  if (!plugins || plugins.length === 0) {
    return;
  }

  /* The module specifier's extension (with leading dot), matched only within the
     final path segment so it never runs back across a `/` or `.`. */
  const extMatch = /\.[^./\\]+$/.exec(specifier);
  const ext = extMatch ? extMatch[0].toLowerCase() : '';
  if (ext === '') {
    return;
  }
  const provider = plugins.find(plugin =>
    plugin.supportedExtensions?.some(supported => supported.toLowerCase() === ext));
  const rejections: readonly ModuleConfigRejection[] | void = provider?.applyModuleConfig?.({
    kind: config.kind,
    moduleRules,
    bindings: config.bindings.map(binding => ({ name: binding.name }))
  });
  if (rejections && rejections.length > 0) {
    const first = rejections[0]!;
    throw moduleConfigRejected(node, first.message, first.name, e.s);
  }
}

/**
 * Build the isolated scope a `@compose`d module evaluates under, and overlay its
 * configuration when it has one (spec R6 Part E). This is the MIXIN-CALL/loop-body
 * model: the module's built AST is the reusable definition, and this frame is the
 * overlay the ordinary body emitter walks ONCE — the module is NOT re-spliced into
 * the importer's scope. The frame is its OWN root (`parent: null`) so the importer's
 * locals stay invisible (isolation), and its body's nested `@compose`/`@import`
 * publish into THIS frame and never leak up to the importer — `@compose` is
 * non-transitive, unlike the transitively-leaky `@import`. The importer reaches the
 * module's own members only through the namespace binding built by
 * {@link publishComposedModule}. Configuration OVERWRITES the module's outer-scope
 * binding so every reference — and every derived variable — sees the configured
 * value.
 *
 * Config is SEEDED into the overlay frame BEFORE the module body evaluates, into
 * BOTH binding stores so it wins in every dialect:
 * - scoped `@name`/`$^name` (Less `@x`, `.jess` `$^x?:`): the `reassign` store,
 *   consulted before a frame's own last-wins declarations in
 *   {@link lookupScopedBinding} — "overwrite the outer-scope binding".
 * - live `$name` (`.jess` `$x?:`, SCSS `!default`): the cell store. A knob is an if-absent write
 *   (`$x ?: blue` / `$x: blue !default`); once config has seeded the cell, the
 *   module's own if-absent declaration finds it and NO-OPS, so config wins. A
 *   HARD `$x:` would clobber the seed, which is exactly why a non-knob name is
 *   rejected by the providing plugin (`applyModuleConfig`) rather than configured.
 *
 * The config VALUES were authored in the importer's file, so they evaluate in the
 * importer frame (cell `valueFrame` / `bindingValueFrames`): once, when execution
 * reaches the edge that configured the module ({@link snapshotModuleConfig}).
 */
function moduleFrame(
  statements: Statement[],
  config: StyleImport['config'] | null,
  importerFrame: Frame
): Frame {
  const frame = makeFrame(null, statements, collectMixins(statements), collectDeclIndex(statements), null);
  frame.sourceOwner = null;
  config?.bindings.forEach(binding => seedModuleConfig(frame, binding, importerFrame));
  return frame;
}

/** Seed a configuration binding, whose value `valueFrame` holds, into both of a module frame's binding stores ({@link moduleFrame}). */
function seedModuleConfig(frame: Frame, binding: VariableDeclaration, valueFrame: Frame): void {
  scopedWrite(frame);
  (frame.reassign ??= new Map()).set(binding.name, binding);
  (frame.cells ??= new Map()).set(binding.name, {
    declaration: binding,
    value: binding.value,
    valueFrame,
    evaluated: null,
    prev: null,
    at: nextBindingOrder(),
    owner: frame,
    read: null,
    readsSelf: null
  });
  (activationOf(frame).bindingValueFrames ??= new Map()).set(binding.value, valueFrame);
}

/**
 * Module configuration is a snapshot (Sass semantics): when execution reaches
 * the edge that configured the module, each configured value is evaluated once,
 * in the importer, and the module binds that result, as a mixin binds an
 * argument ({@link eagerSnapshot}). A later write in the importer does not reach
 * the module. A ruleset or a mixin call, or a variable that holds one, stays bound by
 * reference. Before this
 * point (a namespace read the planner published early, ruling J6c) the value is
 * read where it stands.
 */
function snapshotModuleConfig(frame: Frame, { bindings, importerFrame }: ModuleConfigSource, e: Lane): MaybePromise<void> {
  const held = bindings.map(({ value }) => takenByReference(value, importerFrame, e));
  const values = bindings.map(({ value }, index): MaybePromise<CallValue> => held[index]?.value ?? (bindsByReference(value) || isMixinCallValue(value) || isTypedCallValue(value)
    ? value
    : resolveAuthoredMixinValue(value, importerFrame, e, () => {})));
  return combineAll(values, resolved => bindings.forEach((binding, index) => seedModuleConfig(
    frame,
    resolved[index] === binding.value ? binding : variableDeclaration(binding.name, resolved[index]!, binding.write),
    held[index]?.frame ?? importerFrame
  )));
}

/**
 * The activation a value block's members live in when the block is a composed
 * module's namespace, else `null`. {@link publishComposedModule} binds the
 * namespace block over its module frame's own `statements`, so a block whose
 * lexical frame was built over that very body IS the module, already activated.
 */
function composedModuleFrame(rules: readonly Statement[], lexicalFrame: Frame | null): Frame | null {
  return lexicalFrame !== null && lexicalFrame.statements === rules ? lexicalFrame : null;
}

/**
 * Expose a composed module's OWN top-level members to the importer per its `as`
 * clause, WITHOUT splicing its body into the importer frame (that emission is a
 * separate isolated walk under `bodyFrame`). `namespace` follows the grammar
 * convention: a name binds them under `@<name>`, and `null` auto-derives from the
 * specifier. `'*'` is {@link publishStarMembers}.
 *
 * A named module binds `@<ns>` to a value block over the activation's OWN body
 * (`bodyFrame.statements`, never a re-loaded copy of the document), so member
 * lookups resolve in the isolated `bodyFrame` ({@link composedModuleFrame}) —
 * `@ns.member` (and the chained `@ns.map.key` from the forward member-access
 * chain) reaches the module's own facts and nothing its sub-modules composed.
 */
function publishComposedModule(
  node: StyleImport,
  importerFrame: Frame,
  bodyFrame: Frame,
  specifier: string,
  rank: SourceRank | null,
  e: Lane
): void {
  const namespace = node.namespace ?? deriveModuleNamespace(specifier);
  if (namespace === null) {
    throw moduleConfigRejected(
      node,
      `@compose "${specifier}" cannot derive a namespace from its path; add an explicit "as <name>".`,
      specifier,
      e.s
    );
  }
  const block = anonymousMixin(bodyFrame.statements!);
  recordNamespace(e.s, block, node);
  publishImportedVariableDeclaration(importerFrame, variableDeclaration(namespace, block, { mode: 'declare' }), rank);
  bindDetached(importerFrame, block, bodyFrame, bodyFrame.sourceOwner ?? null);
}

/**
 * `as *`: the module's OWN top-level members, and those of the sheets it
 * `@import`s, merge unqualified into the importer. Each variable member is a
 * scoped fact, filed at the compose's position, that reads the member in the
 * activation through the store a namespace member is read through
 * ({@link memberLookup}), so it sees what `@ns.name` sees: the configured
 * binding, and after the module has run, its final one (spec R6 §E.1). The
 * live binding is a write, made when execution reaches the compose
 * ({@link bindComposedLiveMembers}).
 */
function publishStarMembers(importerFrame: Frame, bodyFrame: Frame, rank: SourceRank | null, e: Lane): void {
  const homes = activationOf(importerFrame).mixinHomes ??= new Map();

  /* ponytail: an assignment to a Sass module's `as *` variable is one to the module's, which a mixin run here sees; a write into the module replaces this. */
  const sass = e.s.context?.sourceContext?.plugin?.sassModuleMembers === true;
  const home = sass ? importerFrame : bodyFrame;
  const isMember = (member: MixinDefinition | Ruleset): boolean => sass
    ? bodyFrame.activation?.mixinHomes?.has(member) !== true
    : isOwnMember(bodyFrame, member);
  let index = 0;
  for (const name of composedVariableMembers(bodyFrame, e.s)) {
    const member = variableDeclaration(name, variableReference(name, memberLookup(bodyFrame, name)), { mode: 'declare' });
    publishImportedVariableDeclaration(importerFrame, member, importedFactRank(rank, index++));
    (activationOf(importerFrame).bindingValueFrames ??= new Map()).set(member.value, bodyFrame);
  }
  for (const rule of factsInSourceOrder(bodyFrame.activation?.importedRules, bodyFrame.activation?.importedRuleSites, bodyFrame.statements!)) {
    if (rule.type === 'Ruleset' && isMember(rule)) {
      publishImportedRuleset(importerFrame, rule, importedFactRank(rank, index++));
      homes.set(rule, home);
    }
  }

  /* Its mixins, a plain rule's zero-argument one included, run in the module, as `@ns.name()` does. */
  for (const name of new Set([...frameOrderedMixins(bodyFrame, e)?.byName.keys() ?? [], ...bodyFrame.mixins?.keys() ?? []])) {
    for (const definition of frameCandidatesInOrder(bodyFrame, name, e)) {
      if (isMember(definition)) {
        publishImportedMixinDefinition(importerFrame, definition, definition.ruleMixin !== true, importedFactRank(rank, index++));
        homes.set(definition, home);
      }
    }
  }
}

/**
 * The live half of an `as *` compose: write each variable member into the
 * importer's live store when execution reaches the compose, as a declaration
 * written there would be (ledger R5: a live `$name` read is execution-ordered).
 * The scoped half is {@link publishComposedModule}'s, which may run earlier.
 */
function bindComposedLiveMembers(node: StyleImport, importerFrame: Frame, bodyFrame: Frame, e: Lane): void {
  if (node.namespace !== '*') {
    return;
  }
  scopedWrite(importerFrame);
  for (const name of composedVariableMembers(bodyFrame, e.s)) {
    const member = variableDeclaration(name, variableReference(name, memberLookup(bodyFrame, name)), { mode: 'declare' });
    const cells = importerFrame.cells ??= new Map();
    cells.set(name, {
      declaration: member, value: member.value, valueFrame: bodyFrame, evaluated: null,
      prev: liveCellPredecessor(cells, member),
      at: nextBindingOrder(),
      owner: importerFrame,
      read: null,
      readsSelf: null
    });
  }

  /*
   * A member's cell reads the module's final binding (ledger J6(e)), which the
   * module writes after this position: the module frame counts as made after
   * these cells, so reading one hides none of the module's own bindings.
   */
  bodyFrame.bornAt = nextBindingOrder();
}

/** The values an edge configures its module with, and the frame they were written in. */
interface ModuleConfigSource {
  readonly bindings: readonly VariableDeclaration[];
  readonly importerFrame: Frame;
}

/**
 * One `@compose` edge's activation: the frame its module evaluates in, and the
 * identity it renders once under. `configured` is set when this edge configured the
 * frame, whose values it snapshots when execution reaches it
 * ({@link snapshotModuleConfig}).
 */
interface ComposeActivation {
  readonly frame: Frame;
  readonly emitOnceKey: string | undefined;
  readonly configured: ModuleConfigSource | null;

  /** Binds an `as *` edge's members, once: when the module's own `@import`s have published theirs into its frame. */
  readonly publishStar: () => void;
}

/**
 * Activate one `@compose` edge and bind its namespace in `importerFrame` at `rank`
 * (spec R6 Part E). The caller binds `as *` members ({@link ComposeActivation.publishStar}).
 *
 * The EFFECTIVE configuration (§E.2/E-d): a SHARED config (`set`, and scss
 * `@use … with` lowered to `set`) persists per module IDENTITY (`key`), so a
 * later plain `@compose` of the same module inherits it, and a second SHARED
 * config whose values differ conflicts and rejects (an identical restatement
 * does not). A PER-EDGE `with { … }` (less/jess) is an independent mixin-like
 * instantiation: it uses only its own values, never inherits a recorded shared
 * config, and never conflicts with one. A shared module has ONE activation per
 * identity, which every later edge binds its namespace to.
 *
 * A document-root compose runs this from the import planner (`planned`), before
 * any output statement, so its namespace is published early like an `@import`'s
 * facts (ledger N10, ruling J6c): Less lookups are order-independent, and a read
 * placed before the `@compose` resolves. Any other compose runs it when execution
 * reaches it.
 */
function activateComposeEdge(
  node: StyleImport,
  key: string | undefined,
  children: Statement[],
  specifier: string,
  importerFrame: Frame,
  e: Emit,
  rank: SourceRank | null,
  planned: boolean
): ComposeActivation {
  const authoredConfig = node.config ?? null;
  let config = authoredConfig;
  let configuresPlanned = false;
  if (key !== undefined) {
    const recorded = e.moduleConfigs?.get(key) ?? null;
    if (authoredConfig !== null && authoredConfig.kind === 'set') {
      if (recorded !== null && !sameModuleConfig(recorded, authoredConfig)) {
        throw moduleConfigRejected(
          node,
          `Module "${specifier}" is already configured with a different set of values; a module can only be configured once.`,
          specifier,
          e.s
        );
      }
      if (recorded === null) {
        /*
         * A shared module renders once, under the configuration of the first
         * edge that loads it. One already loaded without a `set` is already
         * activated, so a later `set` would be silently ignored (ruling J6a).
         * An activation the planner made early for a document-root compose
         * that execution has not reached loaded nothing yet: this `set`, which
         * execution reached first, comes first in source order and configures
         * it (ruling J6c).
         */
        const activated = e.moduleActivations?.get(key);
        configuresPlanned = !planned && activated !== undefined && !e.loadedImports?.has(key) && plannedAhead(activated, e);
        if (e.loadedImports?.has(key) || (activated !== undefined && !configuresPlanned)) {
          throw alreadyLoadedUnconfigured(node, specifier, e.s);
        }
        (e.moduleConfigs ??= new Map()).set(key, authoredConfig);
      }
    } else if (authoredConfig === null && recorded !== null) {
      /*
       * The `set` this edge would inherit was recorded ahead of output by a
       * document-root edge that execution has not reached yet. This edge comes
       * first in source order, so it loads the module without configuration
       * and the `set` after it is the one J6(a) rejects.
       */
      if (!planned) {
        for (const edge of e.composeActivations?.keys() ?? []) {
          if (edge.config === recorded) {
            throw alreadyLoadedUnconfigured(edge, specifier, e.s);
          }
        }
      }
      config = recorded;
    }
  }
  const emitOnceKey = (config === null || config.kind === 'set') && e.multipleImportDepth === 0 ? key : undefined;
  let frame = emitOnceKey === undefined ? undefined : e.moduleActivations?.get(emitOnceKey);
  let configures = configuresPlanned;
  if (frame === undefined) {
    if (config !== null) {
      validateModuleConfig(node, specifier, config, children, e);
    }
    frame = moduleFrame(children, config, importerFrame);
    configures = config !== null;
    if (emitOnceKey !== undefined) {
      (e.moduleActivations ??= new Map()).set(emitOnceKey, frame);
    }
  } else if (configuresPlanned) {
    validateModuleConfig(node, specifier, authoredConfig!, children, e);
    for (const binding of authoredConfig!.bindings) {
      seedModuleConfig(frame, binding, importerFrame);
    }
  }
  if (node.namespace !== '*') {
    publishComposedModule(node, importerFrame, frame, specifier, rank, e);
  }
  let star = node.namespace === '*';
  const publishStar = (): void => {
    if (star) {
      star = false;
      publishStarMembers(importerFrame, frame, rank, e);
    }
  };
  return { frame, emitOnceKey, configured: configures && config !== null ? { bindings: config.bindings, importerFrame } : null, publishStar };
}

/**
 * Whether a module activation is one the planner made for a compose that
 * execution has not reached. Only a configuring `set` edge asks, so the pending
 * planned composes are scanned rather than indexed by frame.
 */
function plannedAhead(frame: Frame, e: Emit): boolean {
  for (const activation of e.composeActivations?.values() ?? []) {
    if (activation.frame === frame) {
      return true;
    }
  }
  return false;
}

/**
 * The frame a sheet imported in `frame` declares into, for all it declares, before and
 * while it runs: a block the grammar wrapped the import in ({@link wrappedImport}) is no scope.
 */
function importingFrame(frame: Frame): Frame {
  return frame.outputOf?.type === 'AtRuleBlock' && wrappedImport(frame.outputOf) !== null ? importingFrame(frame.parent!) : frame;
}

/** The document the import planner loaded for `node`, if it did. */
function takePlannedImport(node: StyleImport, frame: Frame, e: Emit): PlannedImportDocument | undefined {
  const planned = e.plannedImportDocuments?.get(node);
  if (planned !== undefined && !e.s.preparedImportsOwnedByCaller) {
    e.plannedImportDocuments!.delete(node);
  }
  if (planned !== undefined && e.s.exports.runtime !== undefined) {
    /* [A4] The planner read the path before the exposed variables were known: a path that reads one is an error here. */
    importSpecifier(node, frame, e);
  }
  return planned;
}

/** Where an import stands in a body. */
interface ImportSite {

  /** Runs the loaded sheet as part of the body. */
  readonly emitLoaded?: (document: Stylesheet, frame: Frame) => MaybePromise<void>;

  /** The import sits in a ruleset's body, which the import planner never walks. */
  readonly inRule?: boolean;
}

/**
 * An import that places no CSS, since its output context has the sheet
 * ({@link importIsNoOp}), still gives `frame` the sheet's names, and those of the sheets
 * it imports, when `frame` reads through none that has them: a second `.a { @import "t"; }`,
 * a loop's next iteration, a mixin called again.
 */
function publishRepeatedSheet(
  loaded: ImportDocumentTree,
  frame: Frame,
  site: SourceRank | null,
  e: Emit,
  importDocument: NonNullable<SerializeOptions['importDocument']>
): MaybePromise<void> {
  if (loaded.key === undefined || loaded.document === null || !holdsNames(e.sheetHolders ??= new Map(), loaded.key, frame)) {
    return;
  }
  const { rules } = loaded.document;
  return mapMaybe(publishImportedDocumentFacts(rules, frame, e, false, site), () =>
    inDocument(e, loaded.withinDocument, () => serialForEach(rules, (rule, index) => {
      if (rule.type === 'VariableDeclaration') {
        activateVariableDeclaration(rule, frame, e, rules);
      }
      const node = rule.type === 'StyleImport' ? rule : wrappedImport(rule);
      if (node === null || node.mode === 'compose') {
        return;
      }
      const request = { node, specifier: importSpecifier(node, frame, e), options: importRequestOptions(node.options) };
      return mapMaybe(importDocument(request), nested => nested === undefined || 'inline' in nested
        ? undefined
        : publishRepeatedSheet(nested, frame, importedFactRank(site, index), e, importDocument));
    })));
}

/**
 * Emit a typed import. With a driver-supplied document capability, a loaded
 * canonical document executes at this exact source-order point in `frame`.
 * Core deliberately knows neither paths nor parser plugins; a declined request
 * remains a CSS import statement.
 */
function expandStyleImport(
  node: StyleImport,
  frame: Frame,
  e: Emit,
  importDocument?: SerializeOptions['importDocument'],
  { emitLoaded, inRule = false }: ImportSite = {}
): MaybePromise<void> {
  if (node.mode === 'compose' && (frame.outputOf !== undefined || frame.importScope !== undefined)) {
    throw composeNotTopLevel(node, e.s);
  }
  if (e.s.context?.options.processImports === false) {
    // Under this document's policy the import contributes nothing; nothing is resolved.
    return e.s.context.importTargets?.skip(node);
  }
  if (importDocument) {
    const plannedImport = takePlannedImport(node, frame, e);
    const request = plannedImport?.request ?? {
      node,
      specifier: importSpecifier(node, frame, e),
      options: importRequestOptions(node.options)
    };
    const loadedRequest = plannedImport ? plannedImport.loaded : importDocument(request);
    return mapMaybe(loadedRequest, (loaded) => {
      if (loaded !== undefined) {
        if ('inline' in loaded) {
          if (e.referenceImportDepth === 0 && !importHasOption(request.options, 'reference')) {
            emitRawInline(loaded, node, e);
          }
          return;
        }

        /*
         * A `@compose` (spec R6 Part E) evaluates the module in its own isolated
         * overlay frame (like a mixin-call body), NOT spliced into the importing
         * frame: its own nested `@compose`/`@import` stay local, so `@compose` is
         * non-transitive (unlike the transitively-leaky `@import`). A
         * document-root compose was activated, and its namespace bound, by the
         * import planner ({@link activateComposeEdge}); any other is activated
         * here. Either way an `as *` compose writes its live bindings here, at
         * its position ({@link bindComposedLiveMembers}).
         *
         * Emit-once dedup keyed on module IDENTITY for SHARED modules — a plain
         * import/compose, an inherited `set`, or an authored `set`. A shared module
         * is a singleton: it renders ONCE, and a later plain/inherited import of the
         * same identity does NOT re-emit. A PER-EDGE `with { … }` (less/jess only)
         * is a distinct instantiation — like a mixin call with its own params — so
         * it bypasses the dedup and each edge renders its own output.
         */
        const children = loaded.document?.rules ?? [];
        const isCompose = node.mode === 'compose';
        const into = importingFrame(frame);
        const published = e.prepublishedImportFacts?.has(node) === true || e.prepublishedModuleImports?.get(into)?.has(node) === true;
        let activation: ComposeActivation | undefined;
        let configured: MaybePromise<void> = undefined;
        if (isCompose) {
          activation = e.composeActivations?.get(node);
          if (activation === undefined) {
            activation = activateComposeEdge(
              node, loaded.key, children, request.specifier, frame, e, importSiteRank(frame, node), false
            );
          } else {
            e.composeActivations!.delete(node);
          }
          configured = activation.configured === null ? undefined : snapshotModuleConfig(activation.frame, activation.configured, e);
          bindComposedLiveMembers(node, frame, activation.frame, e);
        }
        const bodyFrame = activation?.frame ?? frame;
        const emitOnceKey = !importsOnce(request.options) || e.multipleImportDepth !== 0
          ? undefined
          : activation === undefined ? loaded.key : activation.emitOnceKey;
        if (isCompose) {
          if (emitOnceKey !== undefined) {
            const seen = e.loadedImports ??= new Map();
            if (seen.has(emitOnceKey)) {
              if (seen.get(emitOnceKey) === null) {
                throw moduleConfigRejected(
                  node,
                  `Module "${request.specifier}" was already loaded by @import, which folds it into the importing scope; it cannot also be composed as an isolated module.`,
                  request.specifier,
                  e.s
                );
              }

              /*
               * Rendered once already; the module is loaded from this sheet too, so
               * this sheet's extends reach it (ledger X14).
               */
              if (e.dynamicExtend !== null) {
                composedModuleBoundary(e.dynamicExtend.moduleBoundaries, emitOnceKey, e.dynamicExtend.boundary);
              }
              return activation?.publishStar();
            }
            seen.set(emitOnceKey, bodyFrame);
          }
        } else if (loaded.key !== undefined) {
          if (e.importsExpanding !== null && importCycles(e.importsExpanding, loaded.key, request.options)) {
            throw ERR.importCycle({ node, ...callSiteLocation(node, e.s), meta: { specifier: request.specifier } });
          }

          /* A sheet composed as a module is not also folded in by `@import`. */
          const composed = emitOnceKey !== undefined ? e.loadedImports?.get(loaded.key) : undefined;
          if (composed !== undefined && composed !== null) {
            return;
          }
          if (importIsNoOp(e.importScopes ??= new Map(), e.importsExpanding ??= new Set(), importContextKey(importScopeOf(frame)), loaded.key, node, request.options, e.multipleImportDepth !== 0)) {
            return published ? undefined : publishRepeatedSheet(loaded, into, importSiteRank(into, node), e, importDocument);
          }
          holdsNames(e.sheetHolders ??= new Map(), loaded.key, into);
          if (emitOnceKey !== undefined && composed === undefined) {
            (e.loadedImports ??= new Map()).set(loaded.key, null);
          }
        }
        const publishChildren = mapMaybe(configured, () => isCompose || published
          ? undefined
          : publishImportedDocumentFacts(children, into, e, false, importSiteRank(into, node)));

        /*
         * Published UNCONDITIONALLY here, before the document is remembered and
         * outside `withinDocument` — the position the synchronous engine used.
         * The driver's `withinDocument` callback is not a place to put facts the
         * import must publish exactly once.
         */
        return mapMaybe(publishChildren, () => {
          if (loaded.document === null) {
            return;
          }

          /* [charset] A placed sheet's `@charset` goes to the top of the output (ledger N11). */
          if (e.referenceImportDepth === 0 && !importHasOption(request.options, 'reference')) {
            hoistCharsets(loaded.document.rules, bodyFrame, e, request.specifier);
          }
          const emitSheet = () => emitLoaded
            ? emitLoaded(loaded.document!, bodyFrame)
            : emitDocumentStatements(loaded.document!.rules, bodyFrame, e, importDocument);

          /* While it is placed, the sheet is one an enclosing import places ({@link importIsNoOp}). */
          const sheetKey = isCompose ? undefined : loaded.key;
          const expanding = e.importsExpanding;
          const emitDocument = sheetKey === undefined || expanding === null || expanding.has(sheetKey)
            ? emitSheet
            : () => {
                expanding.add(sheetKey);
                return afterSettled(emitSheet, () => {
                  expanding.delete(sheetKey);
                });
              };

          /*
           * The StyleImport itself has NO postlude to honour: the loaded document
           * simply executes at this lexical position. A legacy `@import` + media
           * query is wrapped by the less grammar in a `@media` `AtRuleBlock` whose
           * body is this StyleImport, so the media wrap is an ENCLOSING node here,
           * not something this emitter reconstructs from a tail.
           *
           * [extend] A `(reference)` or `(multiple)` import is its own render
           * placement, the one the planner gave its static facts (a fresh one for an
           * import the planner never reached), and so is a copy of a sheet the planner
           * placed elsewhere first, or one inside a ruleset, which the planner never
           * walks: each scope's copy of a sheet projects apart (ledger J14 as amended).
           * Any other import emits in its importer's. The rules a fresh placement
           * places are the walk's to record ({@link DynamicExtendState.walkPlacements}).
           * [extend/dynamic] A composed module or `(reference)` sheet records its walk
           * facts inside its own extend boundary (ledger X14).
           */
          const ownReference = importHasOption(request.options, 'reference');
          const planned = e.importPlacements?.get(e.importPlacement)?.get(node);
          const dyn = e.dynamicExtend;
          let placement = planned?.token;
          if (placement === undefined) {
            if (ownReference || importHasOption(request.options, 'multiple') || (inRule && !isCompose)) {
              placement = {};
              if (dyn !== null) {
                (dyn.walkPlacements ??= new Set()).add(placement);
              }
            } else {
              placement = e.importPlacement;
            }
          }
          const outer = dyn !== null && isCompose
            ? composedModuleBoundary(dyn.moduleBoundaries, loaded.key, dyn.boundary)
            : dyn?.boundary ?? null;
          const boundary = dyn !== null && ownReference ? planned?.boundary ?? { parents: [outer] } : outer;

          /*
           * An imported document executes IN the importing frame, so a `@plugin`
           * it declares registers its functions THERE — exactly like Less, where a
           * plugin loaded from an imported file is visible to the importer. Without
           * this, every `@plugin` behind an `@import` silently registers nothing.
           * It must run inside the loaded document's own context so a relative
           * plugin specifier resolves against the file that wrote it.
           */
          const emitWithPlugins = (): MaybePromise<void> =>
            withTrivia(e, triviaMapOf(loaded.document!) ?? e.s.trivia, () =>
              mapMaybe(activateBodyDependencies(loaded.document!.rules, activation?.frame ?? into, e), () => {
                /*
                 * Splice the imported document's own leading block comment (e.g. a
                 * `/*!` license banner) at the import site. This must run for a
                 * TOP-LEVEL import too (`e.depth === 0`): the importing document's
                 * leading-comment pass reads the importer's trivia, never the loaded
                 * file's, so without this a banner on the first imported file (the
                 * bootstrap4 shape: a one-line entry that only `@import`s the framework)
                 * was left unemitted here and swept to the output tail.
                 */
                if (e.referenceImportDepth === 0 && (!inRule || emitLoaded === undefined)) {
                  emitLeadingDocumentBlockComments(e, INDENT.repeat(e.depth));
                }
                return mapMaybe(withImportPlacement(e, placement, boundary, emitDocument), () => activation?.publishStar());
              }));
          const multiple = importHasOption(request.options, 'multiple');
          const reference = e.referenceImportDepth > 0 || importHasOption(request.options, 'reference');
          e.multipleImportDepth += Number(multiple);
          e.referenceImportDepth += Number(reference);
          return afterSettled(() => inDocument(e, loaded.withinDocument, emitWithPlugins), () => {
            e.multipleImportDepth -= Number(multiple);
            e.referenceImportDepth -= Number(reference);
          });
        });
      }
      if (e.referenceImportDepth === 0 && !writeHoistedCssImport(node, !inRule && e.depth === 0, frame, e)) {
        return emitCssImportAtRule(node, frame, e);
      }
    });
  }
  return emitCssImportAtRule(node, frame, e);
}

/** A missing typed interpolation reference is retryable only at an import boundary. */
class ImportPathNotReady extends Error {
  constructor(override readonly cause: Error) {
    super(cause.message);
  }
}

/** Extract the resolver-facing specifier without reproducing parser recognition. */
function importSpecifier(node: StyleImport, frame: Frame, e: Emit): string {
  try {
    const target = node.target.type === 'Url' ? node.target.value : node.target;
    if (target.type === 'Quoted') {
      return quotedContentSync(target, frame, e);
    }

    /* `url(@u)` names the file the variable holds, so its quotes are no part of the path. */
    const bytes = evalBytesSync(target.type === 'Lookup' ? interpolation([{ ref: target, unquote: true }]) : node.target, frame, e);
    return bytes.startsWith('url(') && bytes.endsWith(')') ? bytes.slice(4, -1) : bytes;
  } catch (error) {
    if (
      error instanceof ReferenceError
      || (error instanceof JessError && (error.code === 'resolve/name-not-found' || error.code === 'resolve/namespace-shadowed'))
    ) {
      throw new ImportPathNotReady(error);
    }
    throw error;
  }
}

/**
 * Write the preserved import syntax when no canonical document is loaded.
 *
 * The option clause is import machinery, not syntax: `(reference)`, `(optional)`
 * and friends select load behavior and have no CSS meaning, so no browser
 * understands `@import (reference) "a";`. `importThroughContext` is the only
 * reader of `node.options`; it never reaches output, matching Less 4.x.
 */
function emitCssImportAtRule(node: StyleImport, frame: Frame, e: Emit, mediaQuery = ''): void {
  const start = e.chunks.length;
  warnNestedImport(node, frame, e);
  if (e.depth > 0) {
    put(e, INDENT.repeat(e.depth));
  }
  put(e, node.name);
  put(e, ' ');
  put(e, evalBytesSync(node.target, frame, e));
  if (node.alias !== null) {
    put(e, ' as ');
    put(e, evalBytesSync(node.alias, frame, e));
  } else if (node.namespace !== null) {
    put(e, ' as ');
    put(e, node.namespace);
  }
  if (mediaQuery.length > 0) {
    put(e, ' ');
    put(e, mediaQuery);
  }
  put(e, ';\n');
  if (e.positions) {
    e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
  }
}

/**
 * A context-backed render receives this directive's loaded module through the
 * compiler dependency plan and activates its bindings before walking the body,
 * so it emits no CSS. Context-free serialization preserves the syntax for AST
 * round-trip tools that deliberately do no IO.
 */
function emitModuleImport(node: ModuleImport, frame: Frame, e: Emit): void {
  if (e.s.context) {
    return;
  }
  const start = e.chunks.length;
  if (e.depth > 0) {
    put(e, INDENT.repeat(e.depth));
  }
  if (node.mode === 'use') {
    put(e, '@-use ');
    put(e, evalBytesSync(node.path, frame, e));
    if (node.namespace !== null) {
      put(e, ` as ${node.namespace}`);
    }
    put(e, ';\n');
  } else {
    put(e, '@-from ');
    put(e, evalBytesSync(node.path, frame, e));
    put(e, ' import ');
    if (node.namespace !== null) {
      if (node.defaultImport !== null || node.imports.length !== 0) {
        throw new TypeError('ModuleImport namespace form cannot carry other bindings.');
      }
      put(e, `* as ${node.namespace}`);
    } else {
      if (node.defaultImport === null && node.imports.length === 0) {
        throw new TypeError('ModuleImport @-from requires bindings.');
      }
      if (node.defaultImport !== null) {
        put(e, node.defaultImport);
      }
      if (node.imports.length > 0) {
        if (node.defaultImport !== null) {
          put(e, ', ');
        }
        put(e, '(');
        node.imports.forEach((specifier, index) => {
          if (index > 0) {
            put(e, ', ');
          }
          put(e, specifier.name);
          if (specifier.alias !== null) {
            put(e, ` as ${specifier.alias}`);
          }
        });
        put(e, ')');
      }
    }
    put(e, ';\n');
  }
  if (e.positions) {
    e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
  }
}

/** Write a grammar-owned opaque at-rule body without evaluating or walking it. */
function emitUnknownAtRuleBlock(node: UnknownAtRuleBlock, frame: Frame | null, e: Emit): void {
  rejectUnreadCall(node, frame, resolveVarRef, e);
  const start = e.chunks.length;
  if (blockIndent(e)) {
    put(e, blockIndent(e));
  }
  put(e, node.name);
  const prelude = node.prelude === null || typeof node.prelude === 'string' ? node.prelude : evalQueryPreludeSync(node.prelude, frame, e);
  if (prelude !== null && prelude.length > 0) {
    put(e, e.compress === true && prelude.charCodeAt(0) === 0x28 /* ( */ ? '' : ' ');
    put(e, prelude);
  }
  put(e, e.compress === true ? '{' : ' {');
  put(e, node.rawBody);
  put(e, e.compress === true ? '}' : '}\n');
  if (e.positions) {
    e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
  }
}

/**
 * [import:inline] Emit `@import (inline)` raw bytes verbatim: the target file's
 * exact text, unparsed and unindented, followed by a single newline separating it
 * from the next statement (mirrors Less's inline splice — an `Any` value
 * printed as-is with a trailing rule separator).
 *
 * There is no media-wrapped variant. `(inline)` makes an import compile-time, and
 * a postlude on a compile-time import is a parse error, so the bytes always
 * splice bare.
 */
function emitRawInline(loaded: ImportDocumentInline, node: StyleImport, e: Emit): void {
  /*
   * Indent the spliced raw bytes to the current nesting depth, so `(inline)`
   * content inside a bubbleable at-rule lines up with authored at-rule-body
   * content (owner 2026-09-02). Root splices (depth 0) stay at column 0.
   */
  if (blockIndent(e)) {
    put(e, blockIndent(e));
  }
  const text = loaded.inline;
  if (e.positions === null || loaded.file === undefined) {
    put(e, text);
  } else {
    /* Source maps: one chunk per line, each mapped to that line of the inlined file. */
    for (let at = 0; at < text.length;) {
      const end = text.indexOf('\n', at);
      const next = end === -1 ? text.length : end + 1;
      const start = e.chunks.length;
      put(e, text.slice(at, next));
      e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: loaded.file, sourceStart: at });
      at = next;
    }
  }
  put(e, nl(e));
}

/**
 * [P37] Whether a value a call leaves in statement position may stand there,
 * per value type, at the two statement positions: the stylesheet root and a
 * declaration list (a ruleset body). The two-position shape is AST v1's
 * `allowRoot` / `allowRuleRoot` (2.0.0-alpha.1), where only statement node
 * types were legal and every value node was not.
 *
 * A call can only produce a value, never a statement node. The one value that
 * is statement text is `Any` — raw text or an escaped string, what `e()`
 * returns (`e('…');`), and the empty result of a function that returns nothing.
 * That row is the owner's ruling (P37: "raw text or an escaped string"), not a
 * v1 port: v1's `Anonymous` carried neither flag. Every other value — a
 * dimension, colour, keyword, and the call written back out as-is because it
 * produced no result — is a value dumped into a statement position.
 *
 * Only value rows are checked, because a call cannot return a statement node.
 * For the statement node types alpha.1 answered: a declaration is legal only
 * in a declaration list, an at-rule only at the stylesheet root, and a
 * ruleset, comment, variable declaration, extend or control statement in
 * both. The at-rule "no" for a declaration list conflicts with nested `@media`
 * being legal inside a ruleset; it is recorded here, not acted on, since no
 * statement node reaches this check.
 */
const STATEMENT_RESULT_POSITIONS: Readonly<Record<Value['type'], readonly [root: boolean, declarationList: boolean]>> = {
  Any: [true, true],
  Arithmetic: [false, false],
  Block: [false, false],
  Bool: [false, false],
  Collection: [false, false],
  Color: [false, false],
  Dimension: [false, false],
  Keyword: [false, false],
  FunctionCall: [false, false],
  List: [false, false],
  Null: [false, false],
  Quoted: [false, false],
  Url: [false, false]
};

/**
 * [P37] Evaluate a call standing alone in statement position, once, and hold
 * its result to {@link STATEMENT_RESULT_POSITIONS} for the position it lands in.
 * The call is DEMANDED: a CSS colour or gradient call is dispatched rather than
 * kept as authored bytes, so one left as a plain CSS call is caught too.
 * Constructs a dialect lowers (Less `each()`/`if()`, mixin calls) never arrive
 * here as a `FunctionCall`.
 */
function statementCallBytes(node: FunctionCall, frame: Frame, e: Emit): MaybePromise<string> {
  const position = e.depth === 0 ? 0 : 1; // read now: an async result settles after the walk has moved on

  /* A namespaced name is an imported function's, which is in no scope a bare name is looked up in. */
  const imported = isNamespaceCall(node.name) ? lookupModuleFunction(frame, node.name.toLowerCase()) : undefined;
  return mapMaybe(imported && e.ev
    ? mapMaybe(dispatchCall(node, frame, deriveLane(e, 'call'), e.ev, imported, 'imported'), value => force(value))
    : evalTyped(node, frame, e), (value) => {
    const legal = !isValueGroupArray(value) && STATEMENT_RESULT_POSITIONS[value.type][position];
    if (!legal) {
      const failure = ERR.invalidStatement({
        node,
        ...callSiteLocation(node, e.s),
        meta: { what: `The result of "${node.name}()", ${isValueGroupArray(value) ? 'a value list' : `a ${value.type === 'FunctionCall' ? 'Keyword' : value.type}`} \`${emitValue(value)}\`,` }
      });

      /* A call that failed is written as authored, and its own error says why ({@link pluginCallFailure}). */
      if (e.s.context?.hasErrorAt(failure) !== true) {
        throw failure;
      }
    }
    return emitValueC(value, e);
  });
}

/**
 * A bare value-position call in statement position (e.g. `e('…');`): Less
 * evaluates it and prints the result bytes as a standalone line (an `Any`
 * at document scope — no trailing `;`), so an `e(...)` escape emits its inner
 * text. Emitted at the current indent; an empty result contributes nothing.
 */
function emitCallStatement(node: FunctionCall, frame: Frame, e: Emit, place: (write: () => void) => MaybePromise<void> = write => write()): MaybePromise<void> {
  return mapMaybe(statementCallBytes(node, frame, e), bytes => bytes.length === 0
    ? undefined
    : place(() => {
        const start = e.chunks.length;
        if (blockIndent(e)) {
          put(e, blockIndent(e));
        }
        put(e, bytes);
        put(e, nl(e));
        if (e.positions) {
          e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
        }
      }));
}

/**
 * [atrule-bubbling] Conditional-group at-rules whose bodies participate in
 * selector nesting: when such an at-rule is bubbled OUT of a ruleset, the
 * enclosing composed selector PROPAGATES inside — direct declarations wrap in a
 * ruleset with that selector and nested rulesets compose against it. Every other
 * (directive) at-rule — `@font-face`, `@keyframes`, `@page`, `@counter-style`,
 * `@property`, `@viewport`, `@font-feature-values`, … — bubbles to the same
 * level but does NOT take a selector context (its declarations / keyframe
 * selectors stay bare). Matches Less's media/atrule bubbling.
 */
const BUBBLEABLE_ATRULES: ReadonlySet<string> = new Set([
  '@media',
  '@supports',
  '@document',
  '@-moz-document',
  '@container',
  '@layer',
  '@scope'
]);
function isBubbleable(name: string): boolean {
  return BUBBLEABLE_ATRULES.has(name.toLowerCase());
}

/**
 * Whether the declarations in at-rule `name` take a call's `!important`: those
 * that cascade as a style rule's do, in a conditional group, `@starting-style`,
 * and a page or a page margin box (css-page-3 §4.4). A descriptor, a keyframe and
 * an at-rule nothing here knows do not.
 */
function takesImportant(name: string): boolean {
  return isBubbleable(name) || /^@(?:starting-style|page|(?:top|right|bottom|left)-[a-z-]+)$/i.test(name);
}

/** Run `write` with `e.depth` moved by `by` until it is done, so a child that awaits leaves its later siblings at their own level. */
function atDepth(e: Emit, by: number, write: () => MaybePromise<void>): MaybePromise<void> {
  e.depth += by;
  return afterSettled(write, () => {
    e.depth -= by;
  });
}

/**
 * [atrule-nested] Directive at-rules that BUBBLE out of a ruleset to the same
 * level WITHOUT taking a selector context (their declarations / keyframe
 * selectors stay bare). Distinct from the conditional-group family
 * ({@link BUBBLEABLE_ATRULES}) which projects the enclosing selector inside.
 */
const DIRECTIVE_ATRULES: ReadonlySet<string> = new Set([
  '@font-face',
  '@keyframes',
  '@-webkit-keyframes',
  '@-moz-keyframes',
  '@-o-keyframes',
  '@page',
  '@viewport',
  '@-ms-viewport',
  '@counter-style',
  '@property',
  '@font-feature-values',
  '@host',
  '@-x-document',
  '@namespace'
]);

/**
 * [atrule-nested] An at-rule that STAYS NESTED inside its parent ruleset (v5,
 * `collapseNesting:false` for this shape): `@starting-style` — whose direct
 * declarations belong to the enclosing selector's starting state and so cannot
 * hoist to root — and any UNKNOWN at-rule (e.g. `@apply`), which the serializer
 * cannot bubble without knowing its semantics. Every recognized conditional-group
 * ({@link BUBBLEABLE_ATRULES}) or directive ({@link DIRECTIVE_ATRULES}) at-rule
 * bubbles as before; this predicate only diverts the remaining names.
 */
function staysNested(name: string): boolean {
  const n = name.toLowerCase();
  if (n === '@starting-style') {
    return true;
  }
  return !BUBBLEABLE_ATRULES.has(n) && !DIRECTIVE_ATRULES.has(n);
}

/** A prelude fragment whose grammar owns its bytes (not merely their values). */
type SupportsPreludePart = { bytes: string; protected: boolean };

/*
 * A value the prelude walker evaluated is written as evaluated: a string, a
 * resolved variable, a splice, an authored run between list items are protected
 * parts, never scanned for the quotes or comments they hold. The normalizers
 * below space the walker's own glue (parens, a feature colon, an operator, a
 * list separator, a sequence space) and two inputs the grammar leaves
 * unstructured, which they scan for quotes and comments:
 * - a raw fragment ({@link preludeLeaf}); a `style()` feature's value is not
 *   one ({@link styleFeatureValue});
 * - a call other than a condition call ({@link conditionFeature}), written as
 *   its evaluated bytes: a value call in a feature value (`calc()`, `env()`) and
 *   a `scroll-state()` or `selector()` the grammar did not structure.
 */
const leaf = (bytes: string): SupportsPreludePart[] => [{ bytes, protected: true }];

/**
 * The separator before a list's item `index` in a prelude: the walker's own
 * glue, spaced as glue is (a ratio's `/` tightens under compress), or the
 * authored run written there, as written.
 */
function listBoundaryPart(authored: readonly (string | undefined)[] | undefined, index: number, glue: string, compress: boolean): SupportsPreludePart[] {
  const run = itemBoundary(authored?.[index - 1], glue, compress);
  return [{ bytes: run, protected: run !== glue }];
}

/** A value evaluated before the walk reached it: a list's items as written, joined as an authored list is ({@link listBoundaryPart}). */
function typedPreludeParts(value: ValueGroup, compress: boolean): SupportsPreludePart[] {
  if (isValueGroupArray(value) || value.type !== 'List') {
    return leaf(emitValue(value));
  }
  const glue = sepGlue(value.sep, compress);
  const authored = valueLayoutOf(value);
  const parts: SupportsPreludePart[] = [];
  for (let index = 0; index < value.value.length; index += 1) {
    if (index > 0) {
      parts.push(...listBoundaryPart(authored, index, glue, compress));
    }
    parts.push(...leaf(emitValue(value.value[index]!)));
  }
  return parts;
}

/**
 * One leaf of a prelude. An `Any` the parser left as a raw prelude fragment is
 * source text nothing structured, so it is spaced like glue; an `Any` that is a
 * mixin argument's snapshot holds the value the argument was evaluated to
 * ({@link carrySnapshot}), and a list it bound as written is joined as the
 * list written directly is.
 */
function preludeLeaf(node: ValueSlot, frame: Frame | null, e: Lane): MaybePromise<SupportsPreludePart[]> {
  if (!isValueSlotArray(node) && node.type === 'Any') {
    const carried = e.s.snapshotValues?.get(node);
    if (carried === undefined) {
      return mapMaybe(evalBytes(node, frame, e), bytes => [{ bytes, protected: false }]);
    }
    if (!depends(e.s.exports, carried) && !isValueGroupArray(carried) && carried.type === 'List' && emitAsWritten(carried) === node.raw) {
      return typedPreludeParts(carried, e.compress === true);
    }
  }
  return mapMaybe(evalBytes(node, frame, e), leaf);
}

/**
 * The grammar-owned template of a general-enclosed function form, or `null` when
 * the call is an ordinary one. A single `Interpolation` argument is the shape no
 * structured call can have: every structured argument path yields a typed value
 * node, so the template is the discriminator, not a flag.
 */
function generalEnclosedPayload(args: readonly CallArg<ValueSlot>[]): Interpolation | null {
  if (args.length !== 1) {
    return null;
  }
  const only = args[0]!.value;
  return !isValueSlotArray(only) && only.type === 'Interpolation' ? only : null;
}

/**
 * [atrule-supports] v5 NORMALIZES an `@supports` condition's prelude to the
 * compact single-line form, diverging from 4.x (which preserves source spacing).
 * Collapse whitespace runs (incl. authored newlines/indent) to a single space,
 * then strip the padding immediately inside each condition's parens:
 *   `( box-shadow: … ) or\n   ( -moz-box-shadow: … )`
 *     → `(box-shadow: …) or (-moz-box-shadow: …)`
 * `not (…)` / operator spacing is preserved (a space that is neither right after
 * `(` nor right before `)` stays). All other corpus `@supports` preludes are
 * already compact, so this is a no-op there.
 *
 * A string or comment it meets is copied as written. Only a call the walker
 * writes as bytes or a raw fragment can still hold one ({@link leaf}).
 */
function normalizeSupportsBytes(p: string, compress = false): string {
  let out = '';
  let plainStart = 0;
  const appendPlain = (end: number): void => {
    const run = p.slice(plainStart, end).replace(/\s+/gu, ' ').replace(/\(\s+/gu, '(').replace(/\s+\)/gu, ')');

    // [compress] tighten the declaration colon inside a `@supports (prop: val)` test.
    out += compress ? run.replace(/\s*:\s*/gu, ':') : run;
  };
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!;
    if (c === '"' || c === '\'') {
      appendPlain(i);
      const quote = c;
      let end = i + 1;
      for (; end < p.length; end++) {
        if (p[end] === '\\') {
          end++;
          continue;
        }
        if (p[end] === quote) {
          end++;
          break;
        }
      }
      out += p.slice(i, end);
      plainStart = end;
      i = end - 1;
      continue;
    }
    if (c === '/' && p[i + 1] === '*') {
      appendPlain(i);
      const close = p.indexOf('*/', i + 2);
      const end = close < 0 ? p.length : close + 2;
      out += p.slice(i, end);
      plainStart = end;
      i = end - 1;
    }
  }
  appendPlain(p.length);
  return out;
}

/**
 * Normalize a prelude's plain fragments with the at-rule's byte normalizer; a
 * protected fragment (a [general-enclosed] group) passes through as written.
 */
function normalizePreludeParts(
  parts: readonly SupportsPreludePart[],
  normalize: (bytes: string, compress: boolean) => string,
  compress = false
): string {
  let out = '';
  let plain = '';
  const flushPlain = (): void => {
    if (plain.length > 0) {
      out += normalize(plain, compress);
    }
    plain = '';
  };
  for (const part of parts) {
    if (part.protected) {
      flushPlain();
      out += part.bytes;
    } else {
      plain += part.bytes;
    }
  }
  flushPlain();
  return out;
}

/**
 * [glued-keyword] A glued `and(` / `or(` / `not(` in a condition is a
 * `<general-enclosed>` call (css-syntax-3 §4.3.4): written as authored, it never
 * matches (media-queries-4 §3.2), so it is reported where it is written. A group
 * written whole around one (`(not(color))`) reports the call it holds. Called
 * where the emitter writes a call or a whole group, so each is reported once.
 */
function warnGluedConditionKeyword(node: ValueSlot, e: Lane): void {
  if (e.s.context === undefined || isValueSlotArray(node)) {
    return;
  }
  const call = node.type === 'Block' && !isValueSlotArray(node.value) ? node.value : node;
  if (isGluedConditionKeyword(call)) {
    e.s.context.warnAtNode('css/glued-condition-keyword', 'parse', call, { keyword: call.name });
  }
}

/**
 * `Block` is transparent when it encloses an evaluated ordinary value, but an
 * `@supports` condition owns parentheses as syntax: dropping them changes the
 * condition's grouping (and can make a feature cease to be a feature). Preserve
 * that grammar-owned structure here while evaluating only leaf values. This is
 * deliberately local to the supports prelude; ordinary declaration values keep
 * their existing evaluation semantics.
 */
function evalSupportsPrelude(node: ValueSlot, frame: Frame | null, e: Lane): MaybePromise<SupportsPreludePart[]> {
  const plain = (bytes: string): SupportsPreludePart[] => [{ bytes, protected: false }];

  /* A structured [general-enclosed] group is emitted as written, as below. */
  const verbatim = generalEnclosedSourceOf(node);
  if (verbatim !== undefined) {
    warnGluedConditionKeyword(node, e);
    return [{ bytes: verbatim, protected: true }];
  }
  if (isValueSlotArray(node)) {
    const authored = valueLayoutOf(node);
    const parts: Array<MaybePromise<SupportsPreludePart[]>> = [];
    for (let index = 0; index < node.length; index += 1) {
      if (index > 0) {
        parts.push(plain(authoredSpace(authored?.[index - 1])));
      }
      parts.push(evalSupportsPrelude(node[index]!, frame, e));
    }
    return concatPreludeParts(parts);
  }
  switch (node.type) {
    /*
     * [general-enclosed] The two general-enclosed spellings — `selector(…)` and a
     * bare `(…)` the condition grammar could not structure — are an ordinary
     * `FunctionCall` / `Block` whose sole payload is the grammar-owned
     * `Interpolation` template. Their bytes are the author's, not a value's, so
     * they are emitted whole and marked protected: normalization must not touch
     * the payload's spacing, comments, or quoting.
     */
    case 'FunctionCall': {
      warnGluedConditionKeyword(node, e);
      const payload = generalEnclosedPayload(node.args);
      if (payload === null) {
        return mapMaybe(evalBytes(node, frame, e), plain);
      }
      return mapMaybe(evalBytes(payload, frame, e), content =>
        [{ bytes: `${node.name}(${content})`, protected: true }]);
    }
    case 'Block': {
      /* A curly list Less wrote `~( … )` keeps the parens it was written here before it was the curly list (ledger P51). */
      const open = node.escaped === true ? '(' : delimiterOpen(node.delimiter);
      const close = node.escaped === true ? ')' : delimiterClose(node.delimiter);
      if (!isValueSlotArray(node.value) && node.value.type === 'Interpolation') {
        return mapMaybe(evalBytes(node.value, frame, e), content =>
          [{ bytes: `${open}${content}${close}`, protected: true }]);
      }
      return concatPreludeParts([plain(open), evalSupportsPrelude(node.value, frame, e), plain(close)]);
    }
    case 'Operation':
      return concatPreludeParts([
        evalSupportsPrelude(node.left, frame, e),
        plain(node.operator === ':' ? ': ' : ` ${node.operator} `),
        evalSupportsPrelude(node.right, frame, e)
      ]);
    case 'Sequence': {
      const parts: Array<MaybePromise<SupportsPreludePart[]>> = [];
      for (let index = 0; index < node.parts.length; index += 1) {
        if (index > 0) {
          parts.push(plain(' '));
        }
        parts.push(evalSupportsPrelude(node.parts[index]!, frame, e));
      }
      return concatPreludeParts(parts);
    }
    default:
      return preludeLeaf(node, frame, e);
  }
}

/**
 * Concatenate prelude fragments in SOURCE order. Stays synchronous while every
 * fragment is settled; only the first awaitable fragment moves the join onto
 * `Promise.all`, which preserves positional order however the tail settles.
 */
function concatPreludeParts(parts: Array<MaybePromise<SupportsPreludePart[]>>): MaybePromise<SupportsPreludePart[]> {
  const out: SupportsPreludePart[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]!;
    if (isThenable(part)) {
      return combineAll(parts.slice(index), rest => [...out, ...rest.flat()]);
    }
    out.push(...part);
  }
  return out;
}

/**
 * Media and container queries also own `Block` as grammar syntax. Unlike an
 * ordinary value position, evaluating a variable inside `(min-width: @size)`
 * must not erase the feature delimiters.  Keep that structural spelling while
 * delegating all leaf evaluation to the normal value path.
 */
function evalQueryPrelude(node: ValueSlot, frame: Frame | null, e: Lane): MaybePromise<string> {
  return mapMaybe(evalQueryPreludeParts(node, frame, e), parts => parts.map(part => part.bytes).join(''));
}

/**
 * The fragments of a media/container query prelude, in source order. A
 * [general-enclosed] group (media-queries-4 §3.1) is emitted as written — the
 * source bytes the parser recorded for it — and marked protected: it is syntax
 * a future spec may define, so jess neither normalizes nor evaluates it (no
 * `url()` transform, no function or math evaluation, ledger N8). Its
 * structured AST stays for tooling.
 */
function evalQueryPreludeParts(node: ValueSlot, frame: Frame | null, e: Lane): MaybePromise<SupportsPreludePart[]> {
  const plain = (bytes: string): SupportsPreludePart[] => [{ bytes, protected: false }];
  const verbatim = generalEnclosedSourceOf(node);
  if (verbatim !== undefined) {
    warnGluedConditionKeyword(node, e);
    return [{ bytes: verbatim, protected: true }];
  }
  if (isValueSlotArray(node)) {
    const authored = valueLayoutOf(node);
    const parts: Array<MaybePromise<SupportsPreludePart[]>> = [];
    for (let index = 0; index < node.length; index += 1) {
      if (index > 0) {
        parts.push(plain(itemBoundary(authored?.[index - 1], ' ', e.compress === true)));
      }
      parts.push(evalQueryPreludeParts(node[index]!, frame, e));
    }
    return concatPreludeParts(parts);
  }
  switch (node.type) {
    /*
     * [general-enclosed] A template the parser marked because it carries the
     * dialect's interpolation (P16) records no source bytes; it is substituted
     * and then protected, so the call is never evaluated or re-spaced. Only the
     * mark decides: an ordinary call with an interpolated argument
     * (`e("@{w}")` in a feature value) is evaluated as any value is.
     */
    case 'FunctionCall': {
      warnGluedConditionKeyword(node, e);
      const payload = isGeneralEnclosedTemplate(node) ? generalEnclosedPayload(node.args) : null;
      if (payload !== null) {
        return mapMaybe(evalBytes(payload, frame, e), content =>
          [{ bytes: `${node.name}(${content})`, protected: true }]);
      }

      /* A condition call (`style(--x: @{v})`) holds a feature: it is walked as the feature in parens is. */
      const feature = conditionFeature(node);
      return feature === null
        ? mapMaybe(evalBytes(node, frame, e), plain)
        : concatPreludeParts([plain(`${node.name}(`), evalQueryPreludeParts(feature, frame, e), plain(')')]);
    }
    case 'Block': {
      /*
       * A group around one value a reference reached is that value
       * ({@link whileReached}): `@a: (10px)` in `(min-width: @a)` is `10px`, where
       * `(10px)` is no `<mf-value>` and the query would never match. A feature
       * (`@q: (min-width: 640px)`) is no one value and keeps its parens. An
       * escaped group is written without its parens wherever it is.
       */
      if (node.escaped === true || (e.reached && isParenGroup(node) && groupsOneValue(node))) {
        return evalQueryPreludeParts(node.value, frame, e);
      }
      const open = delimiterOpen(node.delimiter);
      const close = delimiterClose(node.delimiter);
      return concatPreludeParts([plain(open), evalQueryPreludeParts(node.value, frame, e), plain(close)]);
    }
    case 'Operation':
      /*
       * A feature colon and a range comparison are query syntax, and a `/` is a
       * `<ratio>` (media-queries-4 §2.4). Arithmetic is a value: it is computed
       * as the node's math policy says, never written as the operands of its
       * lowering (SCSS `-$x` is `-1 * $x`).
       */
      if (node.operator === '+' || node.operator === '-' || node.operator === '*') {
        return preludeLeaf(node, frame, e);
      }
      return concatPreludeParts([
        evalQueryPreludeParts(node.left, frame, e),
        plain(node.operator === ':' ? ': ' : ` ${node.operator} `),
        (node.operator === ':' ? styleFeatureValue(node.right, frame, e, leaf) : null) ?? evalQueryPreludeParts(node.right, frame, e)
      ]);
    case 'Sequence': {
      const parts: Array<MaybePromise<SupportsPreludePart[]>> = [];
      for (let index = 0; index < node.parts.length; index += 1) {
        if (index > 0) {
          parts.push(plain(' '));
        }
        parts.push(evalQueryPreludeParts(node.parts[index]!, frame, e));
      }
      return concatPreludeParts(parts);
    }
    case 'List': {
      const compress = e.compress === true;
      const glue = sepGlue(node.sep, compress);
      const authored = valueLayoutOf(node);
      const parts: Array<MaybePromise<SupportsPreludePart[]>> = [];
      for (let index = 0; index < node.value.length; index += 1) {
        if (index > 0) {
          parts.push(listBoundaryPart(authored, index, glue, compress));
        }
        parts.push(evalQueryPreludeParts(node.value[index]!, frame, e));
      }
      return concatPreludeParts(parts);
    }
    case 'Lookup':
      /* Var only — see the typed lane above. */
      if (node.kind !== 'var') {
        return mapMaybe(evalBytes(node, frame, e), leaf);
      }
      return mapMaybe(lookupName(node, frame, e), (nm): MaybePromise<SupportsPreludePart[]> => {
        const hit = resolveVarRef(frame, nm, node.scope, e, node);
        if (!hit) {
          return mapMaybe(evalBytes(node, frame, e), leaf);
        }
        const value = hit.value;
        if (isMixinCallValue(value) || isMixinReference(value)) {
          return mapMaybe(evalBytes(node, frame, e), leaf);
        }
        if (hit.evaluated !== null) {
          return typedPreludeParts(hit.evaluated, e.compress === true);
        }
        return whileReached(e, () => withExcluded(e, value, hit.frame, hit.at, () => evalQueryPreludeParts(value, hit.frame, e)), node);
      });
    case 'Reference': {
      const resolved = resolveUncalled(node, frame, e);
      if (resolved === null || isMixinCallValue(resolved.value)) {
        return mapMaybe(evalBytes(node, frame, e), leaf);
      }
      const member = resolved.value;
      return resolved.evaluated !== null
        ? typedPreludeParts(resolved.evaluated, e.compress === true)
        : withMemberExcluded(e, resolved, () => evalQueryPreludeParts(member, resolved.frame, e), node);
    }
    default:
      /*
       * A string is one protected run, its quotes kept and an escaped one's
       * dropped, so a ratio `~"2/1"` stays tight (`2/1`) rather than ` / `-spaced
       * by the plain-run rules, and spliced content is never scanned for a
       * closing quote ({@link preludeLeaf}).
       */
      return preludeLeaf(node, frame, e);
  }
}

/**
 * The feature a condition call holds — `style(--x: @{v})`, `scroll-state(stuck:
 * top)` — when the grammar built it as one query relation, or `null`.
 */
function conditionFeature(node: FunctionCall): Operation | null {
  const only = node.args.length === 1 && !node.args[0]!.spread ? node.args[0]!.value : undefined;
  return only !== undefined && !isValueSlotArray(only) && only.type === 'Operation' && !only.inMathFunction && isQueryRelation(only.operator)
    ? only
    : null;
}

/**
 * [atrule-prelude] v5 normalizes a `@media` / `@container` query prelude's
 * SPACING (a serialization concern — evaluating a `@var` / operation / escaped
 * string in a prelude is a SEPARATE, not-yet-wired capability, so those pass
 * through as-is). On the PLAIN (non-opaque) runs:
 *   - a feature colon gets `name: value` spacing (`(orientation:portrait)` →
 *     `(orientation: portrait)`);
 *   - a `<` / `>` / `<=` / `>=` range comparison and a `/` ratio operator get
 *     single surrounding spaces (`(width<500px)` → `(width < 500px)`,
 *     `(aspect-ratio: 3/2)` → `(aspect-ratio: 3 / 2)`) — v5 operators/separators
 *     emit spaced;
 *   - padding immediately inside a condition paren is stripped (`( width< 500px )`
 *     → `(width < 500px)`);
 *   - a run of whitespace between a logical `and` / `or` / `not` and its `(`
 *     is one space (`and  (…)` → `and (…)`). A glued `and(` is never spaced: it
 *     is a `<function-token>` (css-syntax-3 §4.3.4), so `and (` would change
 *     what the query means (media-queries-4 §3).
 * A quoted run (`"…"`, `'…'`) or a `/* … *\/` comment passes through untouched.
 * Only a call the walker writes as bytes or a raw fragment can still hold one
 * ({@link leaf}): a string, a resolved variable, a splice and an authored run
 * between list items reach here as protected parts. Every transform is idempotent on an already-canonical
 * prelude (`(min-width: 1024px)`, `screen, print, handheld`, `(a) or (b)`), so
 * already-matching goldens are unaffected.
 */
function normalizeQueryPrelude(p: string, compress = false): string {
  let out = '';
  let i = 0;
  const n = p.length;
  while (i < n) {
    const c = p[i]!;

    // OPAQUE — a `/* … */` comment: copy through verbatim.
    if (c === '/' && p[i + 1] === '*') {
      const end = p.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      out += p.slice(i, stop);
      i = stop;
      continue;
    }

    // OPAQUE — a quoted string.
    if (c === '"' || c === '\'') {
      let j = i + 1;
      while (j < n && p[j] !== c) {
        j++;
      }
      const stop = j < n ? j + 1 : n;
      out += p.slice(i, stop);
      i = stop;
      continue;
    }

    // PLAIN run — up to the next opaque start; normalize its spacing.
    let j = i;
    while (j < n) {
      const d = p[j]!;
      if (d === '"' || d === '\'') {
        break;
      }
      if (d === '/' && p[j + 1] === '*') {
        break;
      }
      j++;
    }
    out += normalizeQueryPlainRun(p.slice(i, j), compress);
    i = j;
  }
  return out;
}

/** [atrule-prelude] Spacing normalization of ONE plain (non-quote/comment) run of
 * a query prelude. See {@link normalizeQueryPrelude} for the rules; each `replace`
 * is idempotent on canonical input. */
function normalizeQueryPlainRun(s: string, compress = false): string {
  if (compress) {
    /*
     * [compress] tighten the feature colon, comparisons, and ratio; keep a single
     * space after `and`/`or`/`not` before `(` (`and(` would tokenize as a function),
     * and never add one to a glued `and(`, which is that function.
     */
    return s
      .replace(/\(\s+/gu, '(')
      .replace(/\s+\)/gu, ')')
      .replace(/\s*:\s*/gu, ':')
      .replace(/\s*\/\s*/gu, '/')
      .replace(/\s*(<=|>=|<|>)\s*/gu, '$1')
      .replace(/\s*,\s*/gu, ',')
      .replace(/[ \t\r\n]{2,}/gu, ' ')
      .replace(/\b(and|or|not)\s+\(/gu, '$1 (');
  }
  return s
    .replace(/\(\s+/gu, '(') // strip padding right after `(`
    .replace(/\s+\)/gu, ')') // strip padding right before `)`
    .replace(/\s*:\s*/gu, ': ') // feature colon → `name: value`
    .replace(/\s*(?<!\/)\/(?!\/)\s*/gu, ' / ') // ratio `/` → spaced (v5 operators spaced); a `//` is none
    .replace(/\s*(<=|>=|<|>)\s*/gu, ' $1 ') // range comparison → spaced
    .replace(/\b(and|or|not)\s+\(/gu, '$1 ('); // `and  (` → `and (`; a glued `and(` stays
}

/**
 * A block at-rule: `@name prelude { …body }`, emitted at the current block depth.
 *
 * [atrule-bubbling] `ctx` is the enclosing composed selector context this at-rule
 * bubbled out of (null / empty at document root or directly inside another
 * at-rule). For a bubbleable (conditional-group) at-rule the body PROJECTS that
 * context inside (see `emitBubbleBody`); for a directive at-rule the body is a
 * plain declaration/keyframe block (`emitAtRuleBody`) and `ctx` is ignored. An
 * at-rule whose body renders empty is dropped entirely (header + braces).
 */
/**
 * The emitted bytes of an at-rule prelude. `@supports` and `@media`/`@container`
 * own structural spellings the ordinary value path would erase, so each keeps
 * its own builder; all three resolve on the awaitable lane and stay synchronous
 * when nothing in the prelude needs awaiting.
 */
function atRulePreludeBytes(node: AtRuleBlock, frame: Frame, e: Emit): MaybePromise<string> {
  const lname = checkedAtRuleName(node, frame, resolveVarRef, e);
  if (node.prelude === null) {
    return '';
  }
  if (lname === '@supports') {
    return mapMaybe(evalSupportsPrelude(checkedSupportsPrelude(node, node.prelude, e.s), frame, deriveLane(e, 'tested')), parts => normalizePreludeParts(parts, normalizeSupportsBytes, e.compress === true));
  }
  if (lname === '@media' || lname === '@container') {
    return mapMaybe(evalQueryPreludeParts(node.prelude, frame, e), parts => normalizePreludeParts(parts, normalizeQueryPrelude, e.compress === true));
  }
  return evalBytes(node.prelude, frame, e);
}

function expandAtRuleBlock(
  node: AtRuleBlock,
  frame: Frame,
  at: Placement,
  e: Emit
): MaybePromise<void> {
  /*
   * The prelude resolves BEFORE any byte is written, so the rewind marks below
   * still bracket exactly this at-rule's output.
   */
  return mapMaybe(atRulePreludeBytes(node, frame, e), prelude => mapMaybe(conditionedCssImport(node, frame, e), (cssImport) => {
    if (cssImport !== null) {
      return e.referenceImportDepth !== 0
        ? undefined
        : mapMaybe(importPostlude(node, prelude, inner => atRulePreludeBytes(inner, frame, e)), (postlude) => {
            if (!writeHoistedCssImport(cssImport, at.composed === null && e.depth === 0, frame, e, postlude)) {
              emitCssImportAtRule(cssImport, frame, e, postlude);
            }
          });
    }
    const layer = e.hoistedCssImports === null ? null : importedLayer(node);
    if (layer !== null) {
      writeHoistedCssImport(layer, at.composed === null && e.depth === 0, frame, e);
    }
    const bodyFrame = makeFrame(frame, node.rules, collectMixins(node.rules), collectDeclIndex(node.rules), null);
    bodyFrame.outputOf = node;
    bodyFrame.outputPrelude = prelude;
    return inAtRuleBody(e.s.exports, node.name, () => inAtRuleScope(node, e, () => {
      if (!at.nested) {
        return writeCollapsedAtRuleBlock(node, bodyFrame, at, e, prelude);
      }
      const body = nestedPlacement(at.source, bodyFrame, node);
      body.important = at.important && takesImportant(node.name);
      const write = (): MaybePromise<void> => mapMaybe(
        activateBodyDependencies(node.rules, bodyFrame, e),
        () => walkBody(node.rules, bodyFrame, body, e)
      );
      const rules = splitsAnonymousLayer(node, prelude, e) ? blocksToClose(e.openBlocks ?? [], e.openCount, Infinity).filter(block => block.rule !== null) : [];
      return rules.length === 0
        ? nestedAtRuleShell(node, prelude, e, write)
        : riseOut(e, Infinity, () => nestedAtRuleShell(node, prelude, e, () => insideRules(rules, 0, e, write)));
    }, bodyFrame));
  }));
}

/**
 * [extend/dynamic] Run `write`, which writes at-rule block `node` or a rule hoisted inside
 * it: the facts recorded there take this block's scope (§8). `bodyFrame`, given where the
 * block's own body runs, is where its body-form extends are read.
 */
function inAtRuleScope(node: AtRuleBlock, e: Emit, write: () => MaybePromise<void>, bodyFrame?: Frame): MaybePromise<void> {
  const dyn = e.dynamicExtend;
  if (dyn === null) {
    return write();
  }
  const scope = dyn.scope;
  dyn.scope = atRuleScope(scope, node, dyn.atRuleScopes);
  if (bodyFrame !== undefined && node.extendInstructions !== undefined) {
    recordBodyExtends(dyn, node.extendInstructions, bodyFrame, e);
  }
  return withDynamicPlacement(dyn, dyn.pathRules.length, scope, dyn.boundary, write);
}

/**
 * The import a block stands for the postlude of, when that import stays a CSS terminal. The
 * Less grammar desugars `@import "x" q;` into `@media q { @import "x"; }`, and `layer` and
 * `supports()` likewise, so a LOADED document renders inside them (ledger A10). An import
 * nothing loads — an unclaimed URL — is a real CSS `@import`, which carries its postlude
 * (A10): `@import "x" q;`, since CSS ignores an `@import` inside `@media`. Null for any other
 * block, or when the import loads. The answer is the request `expandStyleImport` then
 * consumes, so nothing is asked twice.
 */
function conditionedCssImport(node: AtRuleBlock, frame: Frame, e: Emit): MaybePromise<StyleImport | null> {
  const child = wrappedImport(node) ?? (node.name.toLowerCase() === '@media' && node.rules.length === 1 ? node.rules[0]! : null);
  const importDocument = e.importDocument;
  if (child?.type !== 'StyleImport' || child.mode !== 'import' || importDocument === undefined
    || e.s.context?.options.processImports === false) {
    return null;
  }
  const planned = e.plannedImportDocuments?.get(child);
  if (planned !== undefined) {
    return planned.loaded === undefined ? child : null;
  }
  const options = importRequestOptions(child.options);
  if (importHasOption(options, 'inline')) {
    return null;
  }
  const request: ImportDocumentRequest = { node: child, specifier: importSpecifier(child, frame, e), options };
  return mapMaybe(importDocument(request), (loaded) => {
    e.plannedImportDocuments?.set(child, { request, loaded });
    return loaded === undefined ? child : null;
  });
}

function writeCollapsedAtRuleBlock(
  node: AtRuleBlock,
  bodyFrame: Frame,
  at: Placement,
  e: Emit,
  prelude: string
): MaybePromise<void> {
  const markChunks = e.chunks.length;
  const markPos = e.positions ? e.positions.length : 0;
  const start = e.chunks.length;
  const idt = blockIndent(e);
  if (idt) {
    put(e, idt);
  }
  const renderedPrelude = (e.compress !== true ? keyframesPreludeWithTrivia(node, e) : null) ?? prelude;
  put(e, node.name);
  if (renderedPrelude.length > 0) {
    /*
     * [compress] `@media (…)`/`@supports (…)` → `@media(…)`: drop the name↔prelude
     * space only when the prelude opens with `(` (still parses); keep it otherwise.
     */
    put(e, e.compress === true && renderedPrelude.charCodeAt(0) === 0x28 /* ( */ ? '' : ' ');
    put(e, renderedPrelude);
  }
  put(e, blockOpen(e));
  const afterHeader = e.chunks.length;
  const emitted = activateBodyDependencies(node.rules, bodyFrame, e);
  const finish = (): MaybePromise<void> => {
    if (e.chunks.length === afterHeader) {
      if (hasBodyBlockCommentTrivia(node, e)) {
        emitBodyBlockCommentTrivia(node, e, INDENT.repeat(e.depth + 1));
      } else {
        // Nothing emitted: drop the whole at-rule (rewind chunks/offset/positions).
        e.chunks.length = markChunks;
        if (e.positions) {
          e.positions.length = markPos;
        }
        return;
      }
    }
    emitBlockClose(e, idt);
    if (e.positions) {
      e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
    }
  };
  return mapMaybe(emitted, () => {
    /*
     * [atrule-nest] this body is a stay-open at-rule context; a bubbleable
     * at-rule that lands inside it nests one level deeper (see walkBody).
     */
    e.atRuleBodyDepth++;
    const rendered = isBubbleable(node.name)

      /*
       * A non-empty selector context propagates inside; null/empty keeps the
       * top-level shape (bare direct decls) but still bubbles nested at-rules out
       * of the body's rulesets.
       */
      ? emitBubbleBody(node.rules, bodyFrame, at, e, node)
      : emitAtRuleBody(writesOwn(at.composed, e) ? node.rules : node.rules.filter(rule => !OWN_STATEMENTS.has(rule.type)), bodyFrame, at, e, node);
    return mapMaybe(rendered, () => {
      e.atRuleBodyDepth--;
      return finish();
    });
  });
}

/**
 * A mixin expansion whose emitted leaves are read IMMEDIATELY by a synchronous
 * consumer. If the expansion suspends, those leaves are not there yet — so the
 * consumer would read an empty buffer and produce a confidently wrong result
 * rather than a missing one. Reported instead.
 *
 * TODO(maybe-promise-sync-islands): put the remaining synchronous consumer
 * (namespace/map base resolution) on the awaitable lane.
 */
const SYNC_EXPANSION = 'mixin expansion read by a synchronous namespace/map lookup';

/** Write an at-rule body's own declarations, bare, then the comments after them, and empty the group. */
function writeDirect(leaves: Leaf[], comments: readonly string[], e: Emit): void {
  const mergeMode = mergeGroupMode(leaves);
  if (mergeMode !== MERGE_NONE) {
    mergeFold(leaves, e, bodyIndent(e), emitLeaf, mergeMode);
  } else {
    for (const leaf of leaves) {
      emitLeaf(leaf, e);
    }
  }
  leaves.length = 0;
  const indent = INDENT.repeat(e.depth + 1);
  for (const comment of comments) {
    putBlockComment(e, indent, comment);
  }
}

/**
 * Emit an at-rule body. Consecutive declarations/comments group as DIRECT block
 * children (no selector wrapper). A nested ruleset / at-rule descends one level.
 * `owner` is the at-rule, which `outer` places.
 */
function emitAtRuleBody(
  statements: Statement[],
  frame: Frame,
  outer: Placement,
  e: Emit,
  owner: AtRuleBlock
): MaybePromise<void> {
  const group: Leaf[] = [];
  const bodyTrivia = bodyTriviaReplay(owner, e);
  const flushDirect = (): void => writeDirect(group, takePendingLeafBlockComments(e, group), e);
  const at = makePlacement(null, group, flushDirect, frame, outer.ownUnread);
  at.bodyTrivia = bodyTrivia;
  at.important = outer.important && takesImportant(owner.name);

  /** Emit one nested child one level in. */
  const nested = (run: () => MaybePromise<void>): MaybePromise<void> => {
    flushDirect();
    return atDepth(e, 1, run);
  };
  const one = (node: Statement): MaybePromise<void> => {
    switch (node.type) {
      case 'Declaration':
        if (!at.ownUnread) {
          recordPropertyDeclaration(frame, node, frame);
        }

        // fallthrough
      case 'Comment':
        addLeaf(group, null, evaluatedLeaf(node, frame, at.important), e);
        return undefined;
      case 'FunctionCall':
        return placeStatementCall(node, frame, e, leaf => addLeaf(group, null, leaf, e));
      case 'Ruleset':
        return nested(() => expandRule(node, frame, at, e));
      case 'AtRuleBlock':
        return e.referenceImportDepth === 0 || referenceAtRuleShown(node, e)
          ? nested(() => endRevealContainer(revealContainerStart(node, e), e, expandAtRuleBlock(node, frame, at, e)))
          : undefined;
      case 'AtRuleStatement':
        return nested(() => emitAtRuleStatement(node, frame, e));
      case 'Plugin':
        return undefined;
      case 'StyleImport':
        return nested(() => expandStyleImport(node, frame, e, e.importDocument));
      case 'ModuleImport':
        return nested(() => {
          emitModuleImport(node, frame, e);
        });
      case 'UnknownAtRuleBlock':
        return nested(() => {
          emitUnknownAtRuleBlock(node, frame, e);
        });
      case 'MixinCall':
        // Best-effort: expand into the direct-declaration group.
        return expandCall(node, frame, at, e);
      case 'Apply':
        return expandApply(node, frame, at, e);
      case 'Reference':
        return expandReferenceCall(node, frame, at, e);
      case 'For':
        return e.referenceImportDepth === 0
          ? expandFor(node, frame, at, e)
          : atDepth(e, 1, () => expandReferenceAncestorFor(node, frame, at, e));
      case 'If':
      case 'While':
        return runBranches(node, frame, e, rules => walk(rules, 0), flushDirect);

      case 'MixinDefinition':
        publishSelectedMixinDefinition(frame, node);
        markSilentStatementBlockCommentTrivia(node, e);
        return undefined;
      case 'VariableExpose':
      case 'VariableDeclaration':
        activateVariableDeclaration(node, frame, e);
        markSilentStatementBlockCommentTrivia(node, e);
        return undefined;
      default:
        return undefined;
    }
  };

  /*
   * Source order is load-bearing: statement k+1 never starts before k finishes,
   * and the walk stays fully synchronous until a statement actually suspends.
   */
  const walk = (list: Statement[], index: number): MaybePromise<void> => {
    for (; index < list.length; index++) {
      const node = list[index]!;
      replayBodyTriviaBefore(bodyTrivia, node, group, e);
      const stepped = one(node);
      if (isThenable(stepped)) {
        const at = index;
        return stepped.then(() => walk(list, at + 1));
      }
    }
  };
  return mapMaybe(walk(statements, 0), () => {
    queueBodyTriviaTail(bodyTrivia, group, null, e);
    flushDirect();
    e.emittedBlockTrivia.closeCopy(bodyTrivia);
  });
}

/** [import:reference] The statements that write a rule's own declarations, or place what they hold, in an at-rule of it: skipped where {@link writesOwn} is false. */
const OWN_STATEMENTS: ReadonlySet<Statement['type']> = new Set([
  'Declaration', 'Comment', 'FunctionCall', 'AtRuleStatement', 'ModuleImport', 'UnknownAtRuleBlock', 'MixinCall', 'Apply', 'Reference', 'If', 'While'
]);

/**
 * [atrule-bubbling] Emit a bubbleable (conditional-group) at-rule body, PROJECTING
 * the enclosing selector context `ctx` (`outer`'s) inside per the spine-is-projection
 * principle (no tree mutation):
 *   - `ctx !== null`  — the at-rule bubbled out of a ruleset: consecutive direct
 *     declarations wrap in a `ctx { … }` block, and a nested ruleset composes
 *     against `ctx` (so `.b &` under `.a` → `.b .a`). Everything sits one block
 *     level in from the at-rule header.
 *   - `ctx === null`  — a top-level (or directly at-rule-nested) bubbleable
 *     at-rule: direct declarations stay bare and nested rulesets keep their own
 *     selectors — byte-identical to `emitAtRuleBody`.
 * In BOTH cases a further-nested at-rule bubbles: one inside a nested ruleset
 * carries that ruleset's composed selector as its context (via `walkBody`); one
 * directly inside this body inherits `ctx` unchanged.
 */
function emitBubbleBody(
  statements: Statement[],
  frame: Frame,
  outer: Placement,
  e: Emit,
  owner?: AtRuleBlock
): MaybePromise<void> {
  const ctx = outer.composed !== null && outer.composed.length > 0 ? outer.composed : null;

  /* The body's comments, replayed as {@link emitAtRuleBody} replays them. */
  const bodyTrivia = owner === undefined ? outer.bodyTrivia : bodyTriviaReplay(owner, e);

  /*
   * [nesting] The context's parent units that are rules of their own ({@link SplitBlock}).
   * A context whose rule an extend reached writes the rule's extended header
   * ({@link Emit.extendedContexts}); an extend in the at-rule's own scope that
   * reaches the declarations here gives them their own ({@link ExtendResults.bubbleHeaders}).
   */
  const directHeader = ctx === null
    ? null
    : (owner === undefined ? undefined : extendProjection(e)?.bubbleHeaders?.get(owner)) ?? e.extendedContexts?.get(ctx) ?? ctx;
  const ctxSplit = directHeader === null ? undefined : composedSplitFlags(directHeader, e);
  const own = writesOwn(ctx, e);
  const group: Leaf[] = [];

  /*
   * Less hoists direct declarations in a bubbled conditional block ahead of
   * nested rules, even when those declarations occur after a child rule in
   * authored order (`.a { @media/@container { .b { … } color: blue; } }`).
   * Keep this narrow: only a static declaration/comment/rule/at-rule body can
   * be safely staged without executing dynamic mixin/loop/import expansion
   * twice or changing live-binding activation order. Dynamic bodies retain the
   * existing streaming path below.
   */
  const isStatic = ctx !== null && statements.every(statement =>
    statement.type === 'Declaration'
    || statement.type === 'Comment'
    || statement.type === 'Ruleset'
    || statement.type === 'AtRuleBlock'
    || statement.type === 'AtRuleStatement');
  const staged: Trailing | null = isStatic ? { trailing: [], trailingWithin: null } : null;

  /*
   * [V19] A staged child, and the declarations before it, read the properties
   * declared so far, as they do where a body streams. So the declarations after it
   * are evaluated in a frame of their own, `reads`, whose list adds to a copy of the
   * one the child was placed under and gives the body's frame when it is written.
   */
  let reads = frame;
  let runs = -1; // how many staged children `reads` stands after
  const flushDirect = (): MaybePromise<void> => {
    const trailingBlockComments = takePendingLeafBlockComments(e, group);
    if (group.length === 0 && trailingBlockComments.length === 0) {
      return;
    }
    if (ctx === null) {
      return writeDirect(group, trailingBlockComments, e);
    }

    /*
     * Wrap the direct declarations in the propagated selector context. While the
     * walk records extends, the rule open on its path is the rule the at-rule
     * bubbled out of: the header is a slot of that rule, which the deferred fold
     * rewrites as it rewrites the rule's own header.
     */
    const dyn = e.dynamicExtend;
    const owner = dyn === null ? undefined : dyn.pathRules[dyn.pathRules.length - 1];
    return atDepth(e, 1, () => mapMaybe(
      flushBlock(directHeader!, group.splice(0), e, owner?.selector, undefined, trailingBlockComments, ctxSplit),
      () => {
        if (owner !== undefined) {
          recordDynExtendSlot(e, owner, frame, directHeader!, e.referenceImportDepth > 0 ? !referenceRuleIsVisible(owner, frame, e) : isUnmatched(directHeader!, e.s.placeholderLists));
        }
      }
    ));
  };

  /*
   * [atrule-bubbling] A body-expanding statement (mixin/detached-ruleset call,
   * `@each`) emits its nested rulesets INLINE via `expand*`, unlike the authored
   * `Ruleset`/at-rule cases below that each raise `e.depth` for their block. Those
   * expansions must indent to the SAME at-rule body level, so raise `e.depth`
   * around the call. But the direct declarations the expansion interleaves are
   * flushed through `flushDirect`, which raises `e.depth` ITSELF for the wrapping
   * `ctx { … }` block — so hand the expansion a flush that drops back to the body
   * base first, keeping those declarations one level in (not two).
   */
  const at = makePlacement(ctx, group, () => atDepth(e, -1, flushDirect), frame, outer.ownUnread);
  at.expandBubbledSelectorList = ctx !== null; // [nesting] its rules compose under the context as a list
  at.bodyTrivia = bodyTrivia;
  at.important = outer.important;

  /** Write one nested child one level in: where it stands, or after the direct declarations. */
  const nested = (write: () => MaybePromise<void>): MaybePromise<void> => {
    if (staged === null) {
      return mapMaybe(flushDirect(), () => atDepth(e, 1, write));
    }
    const seen = reads.propertyTimeline;
    queueTrailing(staged, () => {
      frame.propertyTimeline = seen;
      return atDepth(e, 1, write);
    }, undefined);
  };
  const one = (node: Statement): MaybePromise<void> => {
    switch (node.type) {
      case 'Declaration':
        if (staged !== null && staged.trailing.length !== runs) {
          const before = reads;
          runs = staged.trailing.length;
          reads = makeFrame(frame, undefined, null, null, null);
          reads.propertyTimeline = before.propertyTimeline?.map(fact => fact.frame === before ? { ...fact, frame: reads } : fact);
        }
        if (!at.ownUnread) {
          recordPropertyDeclaration(reads, node, reads);
        }

        // fallthrough
      case 'Comment':
        addLeaf(group, null, evaluatedLeaf(node, reads, at.important), e);
        return undefined;
      case 'FunctionCall':
        return placeStatementCall(node, frame, e, leaf => addLeaf(group, null, leaf, e));
      case 'Ruleset':
        return nested(() => expandRule(node, frame, at, e));
      case 'AtRuleBlock': // directly nested, it inherits ctx
        return e.referenceImportDepth === 0 || referenceAtRuleShown(node, e, ctx)
          ? nested(() => endRevealContainer(revealContainerStart(node, e), e, expandAtRuleBlock(node, frame, at, e)))
          : undefined;
      case 'AtRuleStatement':
        return nested(() => emitAtRuleStatement(node, frame, e));
      case 'StyleImport':
        /*
         * Undo ONLY the import statement's own level, so the loaded document is
         * walked at the SAME depth as this body's authored content: its rules then
         * indent one level inside the at-rule exactly like an authored sibling
         * (owner 2026-09-02).
         */
        return nested(() => expandStyleImport(node, frame, e, e.importDocument, {
          emitLoaded: (document, importFrame) =>
            atDepth(e, -1, () => emitBubbleBody(document.rules, importFrame, splicePlacement(at, undefined, undefined), e))
        }));
      case 'ModuleImport':
        return nested(() => emitModuleImport(node, frame, e));
      case 'UnknownAtRuleBlock':
        return nested(() => emitUnknownAtRuleBlock(node, frame, e));
      case 'MixinCall':
        return atDepth(e, 1, () => expandCall(node, frame, at, e));
      case 'Apply': {
        const direct = splicePlacement(at, undefined, undefined);
        direct.flush = flushDirect;
        return expandApply(node, frame, direct, e);
      }
      case 'Reference':
        return atDepth(e, 1, () => expandReferenceCall(node, frame, at, e));

      /* The reference-ancestor branch enters its own level (a visible at-rule's loop in a reference sheet). */
      case 'For':
        return own
          ? atDepth(e, 1, () => expandFor(node, frame, at, e))
          : atDepth(e, 1, () => expandReferenceAncestorFor(node, frame, at, e));
      case 'If':
      case 'While':
        return runBranches(node, frame, e, rules => walk(rules, 0), flushDirect);
      case 'MixinDefinition':
        publishSelectedMixinDefinition(frame, node);
        markSilentStatementBlockCommentTrivia(node, e);
        return undefined;
      case 'VariableExpose':
      case 'VariableDeclaration':
        activateVariableDeclaration(node, frame, e);
        markSilentStatementBlockCommentTrivia(node, e);
    }
  };

  /*
   * Keep one direct-leaf group and one cursor for the whole body.  In
   * particular, an async import resumes this exact group/body placement rather
   * than closing over a per-statement callback or re-walking a sliced tail.
   */
  const walk = (list: Statement[], start: number): MaybePromise<void> => {
    for (let index = start; index < list.length; index++) {
      const node = list[index]!;
      replayBodyTriviaBefore(bodyTrivia, node, group, e);
      if (!own && node.type !== 'If' && OWN_STATEMENTS.has(node.type)) { // an arm's statements are tested one by one
        continue;
      }
      const stepped = one(node);
      if (isThenable(stepped)) {
        return stepped.then(() => walk(list, index + 1));
      }
    }
  };
  return mapMaybe(walk(statements, 0), () => {
    if (owner !== undefined) {
      closeBodyTrivia(bodyTrivia, group, null, e);
    }
    return staged === null
      ? flushDirect()
      : mapMaybe(mapMaybe(flushDirect(), () => runTrailing(staged, 0, e.s)), () => {
          frame.propertyTimeline = reads.propertyTimeline;
        });
  });
}

/* ------------------------------------------------------ [nested/R0] emit */

/**
 * Nested-output emit (Less v5 default, `collapseNesting:false`).
 *
 * Convention: when a `*Nested*` emitter runs, `e.depth` is the indentation
 * LEVEL of the statements it emits — a direct declaration, a child-rule header,
 * or a nested at-rule header all sit at `INDENT.repeat(e.depth)`. Entering a
 * rule/at-rule body raises the level by one for the body's contents.
 *
 * Unlike the flattened path, selectors are NEVER composed with the parent: each
 * rule emits its own local selector text verbatim (so `&:hover`, `> .b`,
 * `.b &`, and `.b, .c` all stay literal), and a placed mixin body splices its
 * statements inline at the call-site level (its own nested rules therefore nest
 * under the call site, keeping their own local selectors).
 */
interface NestedLeafBuffer {
  readonly leaves: Leaf[];
  readonly flush: () => void;
}

/**
 * [nesting] A block the nested writer has open ({@link Emit.openBlocks}): what it takes
 * to close it where a rule rises out of it ({@link riseOut}) and to open it again after,
 * a part of its own. `mark`, `markPos`, `headerChunk`, `body` and `split` are the
 * current part's. The records are reused, one per open depth, so opening a block
 * allocates nothing once the deepest nesting has been reached.
 */
interface OpenBlock {
  /** Its place in the pool: how many blocks it is written in. */
  readonly index: number;

  /** The at-rule the block is the body of, its header `name prelude`; null for a rule, whose header is `own`. */
  atRule: AtRuleBlock | null;
  prelude: string;
  idt: string;
  depth: number;

  /** The rule the block is the body of; null for an at-rule. */
  rule: Ruleset | null;
  frame: Frame | null;
  own: string[] | null;

  /** The header is a target slot a dynamic extend fold may rewrite ({@link recordNestedDynExtendSlot}). */
  slot: boolean;
  split: SplitBlock | null;
  mark: number;
  markPos: number;

  /** The first chunk of its first part; -1 when that was dropped and none was written since. */
  first: number;

  /** The header's chunk; -1 where the part continues a block written before it (adjacent merge). */
  headerChunk: number;
  body: number;

  /** What the block holds, while the fold may split it ({@link DynExtendSlot.leaves}); undefined when untracked. An at-rule block shares the rule's, opened at entry `opened`. */
  leaves: number[] | null | undefined;
  opened: number;

  /** A rule that rises out of it is being written: the block is closed, to be opened again after. */
  closed: boolean;

  /** For a rule opened again in an anonymous `@layer` ({@link insideRules}): how many closed rules it stands directly inside, which are not opened there. */
  above: number;

  /** The plan the block is written under. */
  plan: NestedRulePlan | undefined;

  /** The deferred fold may move it, split an extender off it or drop it ({@link DynExtendSlot.within}). */
  tracked: boolean;

  /** [extend/dynamic] The block's extent, kept once a rule the fold may move is written in it. */
  extent: BlockExtent | null;
}

/** Record the block whose header and `{` were just written, its body starting here; `e.openCount--` ends it, its record read until the next block opens. */
function openBlock(
  e: Emit,
  atRule: AtRuleBlock | null,
  prelude: string,
  idt: string,
  rule: Ruleset | null,
  frame: Frame | null,
  own: string[] | null,
  slot: boolean,
  split: SplitBlock | null,
  mark: number,
  markPos: number,
  headerChunk: number
): OpenBlock {
  const pool = e.openBlocks ??= [];
  let block = pool[e.openCount];
  if (block === undefined) {
    block = { index: e.openCount, atRule, prelude, idt, depth: e.depth, rule, frame, own, slot, split, mark, markPos, first: mark, headerChunk, body: e.chunks.length, leaves: undefined, opened: -1, closed: false, above: 0, plan: undefined, tracked: false, extent: null };
    pool.push(block);
  } else {
    block.atRule = atRule;
    block.prelude = prelude;
    block.idt = idt;
    block.depth = e.depth;
    block.rule = rule;
    block.frame = frame;
    block.own = own;
    block.slot = slot;
    block.split = split;
    block.mark = mark;
    block.markPos = markPos;
    block.first = mark;
    block.headerChunk = headerChunk;
    block.body = e.chunks.length;
    block.leaves = undefined;
    block.opened = -1;
    block.closed = false;
    block.above = 0;
    block.plan = undefined;
    block.tracked = false;
    block.extent = null;
  }
  e.openCount++;
  return block;
}

/** Drop the current part of `block`, which wrote nothing: its header and `{`. */
function dropBlockPart(block: OpenBlock, e: Emit): void {
  e.chunks.length = block.mark;
  if (block.first === block.mark) {
    block.first = -1;
  }
  if (e.positions) {
    e.positions.length = block.markPos;
  }
  if (block.split !== null) {
    e.splitBlocks!.splice(e.splitBlocks!.indexOf(block.split), 1);
  }
}

/** Write the header of `block` at `idt`. */
function putBlockHeader(block: OpenBlock, idt: string, e: Emit): void {
  const atRule = block.atRule;
  if (atRule === null) {
    put(e, composeSelectorHeader(e, block.own!, idt, null));
    return;
  }
  put(e, atRuleHead(e, atRule.name, block.prelude));
}

/** `name prelude`: the header of an at-rule block, as the nested writer writes it. */
function atRuleHead(e: Lane, name: string, prelude: string): string {
  return prelude.length === 0 ? name : `${name}${e.compress === true && prelude.charCodeAt(0) === 0x28 /* ( */ ? '' : ' '}${prelude}`;
}

/** Open `block` again at `e.depth`, a new part of it. */
function reopenBlock(block: OpenBlock, e: Emit): void {
  const idt = blockIndent(e);
  block.idt = idt;
  if (block.first < 0) {
    block.first = e.chunks.length;
  }
  block.mark = e.chunks.length;
  block.markPos = e.positions ? e.positions.length : 0;
  if (idt) {
    put(e, idt);
  }
  block.headerChunk = e.chunks.length;
  if (block.split !== null) {
    block.split = { header: block.headerChunk, end: -1, indent: idt, branches: block.split.branches, flags: block.split.flags };
    (e.splitBlocks ??= []).push(block.split);
  }
  putBlockHeader(block, idt, e);
  if (block.rule !== null && e.positions) {
    e.positions.push({ node: block.rule.selector, type: block.rule.selector.type, start: block.headerChunk, end: e.chunks.length, source: srcFile(e) });
  }
  put(e, blockOpen(e));
  block.body = e.chunks.length;
  block.extent = null;
  if (block.opened >= 0) {
    openAtRule(block, block);
  }
}

/**
 * [nesting] Write a rule where it stands, outside the `bubble` innermost rule blocks
 * open around it and inside the at-rules it is in: one whose `&` builds a name
 * ({@link selectorBuildsName}), or an extend target whose match crosses the `&`
 * (EXTEND-SEMANTICS §7a). Those blocks are closed before it and opened again after it, so
 * whatever follows it in them still follows it, as in the collapsed output (`.b { a: 1;
 * &__e { c: 2 } d: 3 }` → `.b { a: 1; } .b__e { c: 2; } .b { d: 3; }`, ledger C10). A part
 * left with nothing in it is dropped; when the rule writes nothing, the blocks stay whole.
 */
function riseOut(e: Emit, bubble: number, write: () => MaybePromise<void>): MaybePromise<void> {
  const blocks = blocksToClose(e.openBlocks ?? [], e.openCount, bubble);
  if (blocks.length === 0) {
    const from = e.chunks.length;
    return mapMaybe(write(), () => recordRisen(e.openBlocks, e.openCount, e.openCount, from, e.chunks.length));
  }
  const depth = e.depth;
  let top = blocks.length;
  while (top > 0 && e.chunks.length === blocks[top - 1]!.body && blocks[top - 1]!.headerChunk >= 0) {
    dropBlockPart(blocks[--top]!, e);
  }

  /* [compress] The `;` the first close drops, put back if the blocks stay whole. */
  let semi = -1;
  const closesFrom = e.chunks.length;
  const posFrom = e.positions ? e.positions.length : 0;
  const ends: number[] = [];
  const extents: Array<BlockExtent[] | null> = [];
  for (let i = top - 1; i >= 0; i--) {
    semi = Math.max(semi, emitBlockClose(e, blocks[i]!.idt));
    ends[i] = e.chunks.length;
    extents[i] = extentsAt(blocks[i]!, e.chunks.length, e);
  }
  const closed = e.chunks.length;
  e.depth = blocks[0]!.depth;
  for (const block of blocks) {
    block.closed = true;
  }
  return mapMaybe(insideAtRules(blocks, 1, e, write), () => {
    let from = 0;
    if (e.chunks.length === closed) {
      e.chunks.length = closesFrom;
      if (e.positions) {
        e.positions.length = posFrom;
      }
      if (semi >= 0) {
        e.chunks[semi] = ';';
      }
      from = top;
    }
    for (const block of blocks) {
      block.closed = false;
    }
    for (let i = blocks.length - 1; i >= from; i--) {
      const block = blocks[i]!;
      closeAtRule(block, ends[i] ?? block.body);
      if (i < top) {
        endPart(block, ends[i]!, true, e, extents[i]);
      }
    }
    recordRisen(e.openBlocks, blocks[0]!.index, e.openCount, closed, e.chunks.length);
    for (let i = from; i < blocks.length; i++) {
      e.depth = blocks[i]!.depth;
      reopenBlock(blocks[i]!, e);
    }
    e.depth = depth;
  });
}

/** Write `body` inside the at-rules of `blocks` from `index`, each dropped when it holds nothing. */
function insideAtRules(blocks: readonly OpenBlock[], index: number, e: Emit, body: () => MaybePromise<void>): MaybePromise<void> {
  while (index < blocks.length && blocks[index]!.atRule === null) {
    index++;
  }
  if (index === blocks.length) {
    return body();
  }
  const { atRule, prelude } = blocks[index]!;
  return nestedAtRuleShell(atRule!, prelude, e, () => insideAtRules(blocks, index + 1, e, body));
}

/**
 * Whether `node` is an anonymous `@layer` an extend may raise a rule out of. Each one
 * written is a layer of its own (CSS Cascade 5 §6.4.2), so it cannot be closed and opened
 * again around the rule: it is written outside the rules it is in, with those inside it
 * ({@link insideRules}), which means the same.
 */
function splitsAnonymousLayer(node: AtRuleBlock, prelude: string, e: Emit): boolean {
  return prelude === '' && node.name.toLowerCase() === '@layer'
    && (e.extends !== null || (e.dynamicExtend !== null && e.dynamicExtend.targetAtoms.size > 0));
}

/** Write `body` inside the rules of the closed blocks `rules` from `index`, each opened again as a block of its own and dropped when it holds nothing. */
function insideRules(rules: readonly OpenBlock[], index: number, e: Emit, body: () => MaybePromise<void>): MaybePromise<void> {
  if (index === rules.length) {
    return body();
  }
  const of = rules[index]!;
  const block = openBlock(e, null, '', '', of.rule, of.frame, of.own, of.slot, of.split, -1, 0, -1);
  block.above = closedAbove(e.openBlocks!, rules[index - 1]?.index ?? of.index, of.index);
  block.plan = of.plan;
  block.tracked = of.tracked;
  block.leaves = of.leaves === undefined ? undefined : null;
  reopenBlock(block, e);
  e.depth++;
  return mapMaybe(insideRules(rules, index + 1, e, body), () => {
    e.depth--;
    e.openCount--;
    if (e.chunks.length === block.body) {
      dropBlockPart(block, e);
    } else {
      emitBlockClose(e, block.idt);
      endPart(block, e.chunks.length, block.mark !== block.first, e);
    }
  });
}

/**
 * Note that a block, or the `part` of it, closed at chunk `end`: for its pseudo-element
 * split ({@link SplitBlock}); for its extent, which a rule the deferred fold may move is
 * written in; and for a rule, as a target slot, and in the block it is written in, which
 * a rule rising out of both may have closed.
 */
function endPart(block: OpenBlock, end: number, part: boolean, e: Emit, within: BlockExtent[] | null = extentsAt(block, end, e)): void {
  if (block.split !== null) {
    block.split.end = end;
  }
  if (block.extent !== null) {
    block.extent.end = end;
    block.extent.leaves = block.leaves;
  }
  recordNestedDynExtendSlot(e, block, end, part, within);
  const host = block.index > 0 && block.rule !== null ? e.openBlocks![block.index - 1]! : undefined;
  if (host?.closed === false) {
    recordLeaf(host, block.mark, end, CHILD_RULE);
  }
}

/** Keep what was written from chunk `start` in the open block, while the fold may split that block ({@link OpenBlock.leaves}). */
function noteLeaf(e: Emit, start: number, kind: number): void {
  const block = e.openBlocks?.[e.openCount - 1];
  if (block?.closed === false) {
    recordLeaf(block, start, e.chunks.length, kind);
  }
}

/** A `name: value;` / comment leaf at exactly the current `e.depth` level. */
function emitNestedLeaf(leaf: Leaf, e: Emit): void {
  const sourceOwner = leaf.frame.sourceOwner;
  if (ownerDiffers(sourceOwner, e)) {
    /* Shared nested-leaf buffers have the same deferred source-owner boundary
     * as collapsed leaf groups; the ordinary identity-equal lane stays direct. */
    settled(withSourceOwner(e, sourceOwner, () => emitNestedLeafOwned(leaf, e)), SYNC_LEAF_FLUSH, leaf.node, e);
    return;
  }
  emitNestedLeafOwned(leaf, e);
}

/** Emit one nested leaf after its source owner/trivia are already active. */
function emitNestedLeafOwned(leaf: Leaf, e: Emit): void {
  const { node, frame } = leaf;
  const idt = blockIndent(e);

  /* The comments queued ahead of the leaf precede it, outside its mapped span. */
  for (const comment of leaf.leadingBlockComments ?? []) {
    putBlockComment(e, idt, comment);
  }
  const start = e.chunks.length;
  if (node.type === 'Declaration') {
    const mark = dropMark(e);
    if (idt) {
      put(e, idt);
    }
    const name = declName(node, frame, e); // resolve interpolated property name
    const isCustom = name.startsWith('--');
    e.lastDeclCustom = isCustom; // [compress] gate the last-`;` drop in emitBlockClose
    put(e, name);
    put(e, declarationHeadTriviaText(node, e));
    const onNewLine = node.valueOnNewLine === true;

    // [compress] a custom property keeps its `: ` separator verbatim (see emitLeafOwned).
    put(e, (e.compress === true && !isCustom) || onNewLine ? ':' : ': ');
    const important = node.important === true || leaf.important === true;
    const deferred = putDeclarationValue(e, node, frame, idt + INDENT, important, onNewLine, isCustom, mark);
    markSilentStatementBlockCommentTrivia(node, e);
    if (e.positions) {
      e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
    }
    emitInlineBlockCommentTriviaAfter(node, e);
    put(e, declEnd(e));
    finishDrop(e, mark, deferred);
    noteLeaf(e, start, isCustom ? CUSTOM_PROPERTY : DECLARATION);
  } else if (node.type === 'Comment') {
    if (!keepComment(e, node.text)) {
      return;
    }
    if (idt) {
      put(e, idt);
    }
    put(e, node.text);
    put(e, nl(e));
    if (e.positions) {
      e.positions.push({ node, type: node.type, start, end: e.chunks.length, source: srcFile(e) });
    }
  }
}

/**
 * Emit one rule with its authored nesting preserved. The header is the rule's
 * OWN selector list (never composed with the parent); the body is emitted one
 * level deeper. A rule whose body produces no output (empty, definition-only, or
 * only-nested-rules-that-themselves-drop) is dropped entirely — header and
 * braces rewound — matching v5.
 */
function nestedSourceStrings(source: NestedHeaderSource, e: Lane): string[] {
  const written = writtenSelectorList(source.selector);
  const outer = source.parent === null ? null : nestedSourceStrings(source.parent, e);
  return noteUnmatched(
    outer === null ? ownStringsSync(written ?? source.selector, source.frame, e) : composeSync(outer, written ?? source.selector, source.frame, e),
    written === null || isUnmatched(outer, e.s.placeholderLists),
    e.s.placeholderLists
  );
}

/** A dispatch's selection, its forwarded rulesets mapped to the frames that value them. */
type Selection = DispatchSelection<Frame>;

interface TransparentShell {
  readonly rule: Ruleset;
  readonly call: MixinCall;
  readonly def: MixinDefinition;
  readonly bindings: Map<string, CallValue> | null;
  readonly boundSourceKeys: readonly CallValue[] | null;
  readonly closureFrames: ReadonlyMap<string, Frame> | null;
  readonly home: Frame;
}

/**
 * A deliberately narrow Less compatibility projection.  It admits only the
 * `mi-test-c` shape: a parent containing immediate `&` shells, each shell
 * containing exactly one call whose sole selected target is a synthesized
 * ruleset-mixin.  Anything less exact remains authored nested output.
 */
function transparentShells(rule: Ruleset, frame: Frame, e: Emit): MaybePromise<TransparentShell[] | null> {
  if (rule.rules.length === 0) {
    return null;
  }
  const shells: TransparentShell[] = [];
  const reject = (selected?: readonly Selection[]): null => {
    if (selected !== undefined) {
      for (const selection of selected) {
        discardSelectedBoundSources(selection.boundSourceKeys, e);
      }
    }
    for (const shell of shells) {
      discardSelectedBoundSources(shell.boundSourceKeys, e);
    }
    shells.length = 0;
    return null;
  };

  /*
   * Nested output is the v5 default, so this probe carries real documents and
   * cannot be a synchronous island: candidate lookup and dispatch may await.
   * Children are examined in order and the walk stays synchronous until one does.
   */
  const step = (index: number): MaybePromise<TransparentShell[] | null> => {
    for (let i = index; i < rule.rules.length; i++) {
      const child = rule.rules[i]!;
      if (child.type !== 'Ruleset' || !selectorListHasAmpersand(child.selector) || child.rules.length !== 1) {
        return reject();
      }
      const call = child.rules[0];
      if (call?.type !== 'MixinCall') {
        return reject();
      }
      const shellFrame = makeFrame(frame, child.rules, collectMixins(child.rules), collectDeclIndex(child.rules), null);
      const homes = new Map<MixinDefinition, Frame>();
      const at = i;
      const take = (selected: Selection[]): MaybePromise<TransparentShell[] | null> => {
        if (selected.length !== 1 || selected[0]!.def.ruleMixin !== true) {
          return reject(selected);
        }
        const selectedOne = selected[0]!;
        shells.push({
          rule: child,
          call,
          def: selectedOne.def,
          bindings: selectedOne.bindings,
          boundSourceKeys: selectedOne.boundSourceKeys,
          closureFrames: selectedOne.closureFrames,
          home: homes.get(selectedOne.def) ?? shellFrame
        });
        return step(at + 1);
      };

      /* The shell selects as the call itself would ({@link selectInChain}); a miss is no shell. */
      return mapMaybe(selectInChain(call, shellFrame, e, homes, shellFrame), chain => (chain === null ? reject() : take(chain.selected)));
    }
    return shells;
  };
  return step(0);
}

function emitTransparentShells(
  shells: readonly TransparentShell[],
  parentSource: NestedHeaderSource | null,
  frame: Frame,
  e: Emit,
  imp: boolean
): MaybePromise<void> {
  const run = (start: number): MaybePromise<void> => {
    for (let index = start; index < shells.length; index++) {
      const shell = shells[index]!;
      const callFrame = paramFrame(shell.home, shell.def.rules, shell.bindings, cellsForParams(shell.bindings, shell.closureFrames ?? undefined, frame));
      callFrame.callDepth = activationDepth(frame, e.s, shell.call);
      callFrame.sourceOwner = definitionOwner(shell.def.rules, shell.home, e);
      takeMixinValueBindings(shell.boundSourceKeys, e, callFrame);
      const source: NestedHeaderSource = {
        parent: parentSource,
        selector: shell.rule.selector,
        frame,
        transparent: (parentSource === null || parentSource.transparent) && isLoneAmpersandList(shell.rule.selector)
      };
      const header = nestedSourceStrings(source, e);
      const markChunks = e.chunks.length;
      const markPos = e.positions ? e.positions.length : 0;
      const idt = blockIndent(e);
      if (idt) {
        put(e, idt);
      }
      const headerChunk = e.chunks.length;
      put(e, composeSelectorHeader(e, header, idt, null));
      put(e, blockOpen(e));
      const block = openBlock(e, null, '', idt, shell.rule, null, header, false, null, markChunks, markPos, headerChunk);
      e.depth++;
      const finish = (): void => {
        e.depth--;
        e.openCount--;
        if (e.chunks.length === block.body) {
          dropBlockPart(block, e);
        } else {
          emitBlockClose(e, block.idt);
          endPart(block, e.chunks.length, false, e);
        }
      };
      const body = nestedPlacement(source, callFrame);
      body.important = imp;
      const emitted = mapMaybe(
        activateBodyDependencies(shell.def.rules, callFrame, e),
        () => walkBody(shell.def.rules, callFrame, body, e)
      );
      if (isThenable(emitted)) {
        return emitted.then(() => {
          finish();
          return run(index + 1);
        });
      }
      finish();
    }
  };
  return run(0);
}

/**
 * [extend/dynamic] Record the rule `block` opens, at open depth `depth`, if `recorded`: the walk
 * reached it through a placing body or a mixin call, and keep what the deferred fold
 * needs to split or move it ({@link restructureNestedSlots}): its declarations, where an
 * extend can reach it ({@link mayBeTarget}), it is hidden, or a `;` before a block the
 * fold drops may need dropping under compress; and for such a rule, or a recorded one,
 * the blocks it is written in. It nests under the subject of the rule it
 * is written in, as a rule written there does (ledger X22); under an opaque level it is
 * no rewritable slot, so no target, and its own extends still record. Returns 1 for a
 * recorded rule of a `(reference)` import, a RESERVED block whose declarations the walk
 * writes ({@link Emit.reservedRules}), else 0. No evaluation is re-driven (ledger X12).
 */
function trackForFold(e: Emit, block: OpenBlock, at: Placement, depth: number, recorded: boolean): number {
  const dyn = e.dynamicExtend;
  block.leaves = splitsOff(block.plan) ? null : undefined;
  if (dyn === null) {
    return 0;
  }
  const parent = recorded && at.source !== null ? nestedSubjectParent(dyn, depth) : null;
  block.slot = parent !== false;
  block.leaves = block.slot && (block.leaves === null || e.compress === true || e.referenceImportDepth > 0 || mayBeTarget(dyn, block.rule!, e.extends)) ? null : undefined;
  if (recorded) {
    recordOpenRule(dyn, block.frame!, e, parent);
  } else {
    recordWalkTargets(dyn, block.frame!, e);
  }
  block.tracked = block.slot && (recorded || block.leaves !== undefined);
  const reserved = recorded && e.referenceImportDepth > 0 ? 1 : 0;
  e.reservedRules += reserved;
  return reserved;
}

/**
 * A nested rule's own header branches as written ({@link writtenSelectorList}). A rule
 * left with none (or `unmatched`) is noted in {@link EvalSession.placeholderLists}: it
 * drops WITH its subtree, so an un-extended `%ph { … .nested { … } }` contributes nothing
 * at all, while an extended one reaches output through its plan's header.
 */
function nestedOwnStrings(own: SelectorList, source: NestedHeaderSource | null, unmatched: boolean, frame: Frame, e: Emit): MaybePromise<string[]> {
  const written = writtenSelectorList(own);

  /*
   * [nesting] ROOT context (no enclosing selector, incl. a bubbled at-rule
   * body top, or only lone `&`s above, ledger O9): a parentless `&` followed
   * by other content drops to that content; a LONE `&` is preserved
   * (`rootStringsNested`). A real parent keeps `&` verbatim (`ownStrings`).
   */
  return mapMaybe(
    source === null || source.transparent ? rootStringsNested(written ?? own, frame, e) : ownStrings(written ?? own, frame, e),
    list => noteUnmatched(list, unmatched || written === null, e.s.placeholderLists)
  );
}

/** The header the body of `rule`, placed at `at`, is written under: `selector`, its own, in the one around it or, for a raised rule, the one it was written under. */
function headerSource(rule: Ruleset, selector: SelectorList, frame: Frame, at: Placement): NestedHeaderSource {
  const parent = at.source ?? at.risenFrom;
  return { parent, selector, frame, transparent: (parent === null || parent.transparent) && isLoneAmpersandList(rule.selector) };
}

/**
 * Write `rule` through the authored-nesting projection at `at`, under its extend
 * `plan` (undefined when the rule has none at this placement).
 */
function writeNestedRule(rule: Ruleset, frame: Frame, at: Placement, e: Emit, plan: NestedRulePlan | undefined): MaybePromise<void> {
  const projection = extendProjection(e);

  /*
   * A `hoistNested` rule is written NESTED where it rises to ({@link riseOut}), its
   * `plan.header` already carrying the composed cross-`&` sibling list; children stay
   * literal-nested.
   */
  const markChunks = e.chunks.length;
  const markPos = e.positions ? e.positions.length : 0;
  const idt = blockIndent(e);

  /*
   * [extend] nested header uses the projected own-local branch list; children
   * stay literal (nested mode composes nothing).
   * The nested header may name a value that must be awaited (an interpolated
   * selector built from an async function). Nested output is the v5 DEFAULT, so
   * this path carries the plugin corpus and cannot be a synchronous island.
   */
  /*
   * [extend/dynamic] With recording armed, an interpolated selector is resolved once,
   * structurally ({@link resolvedSelectorList}), for the header, the children's source
   * and the recorder alike.
   */
  let resolved: SelectorList | null = null;

  /* [placeholder] A plan left no branch held only placeholders: a rule keeps every selector of its own that an element can match. */
  const ownMaybe = plan === undefined && e.dynamicExtend !== null
    && rule.selector.selectors.some(selectorBranchHasInterp)
    ? mapMaybe(resolvedSelectorList(rule.selector, frame, e), (copy) => {
        resolved = copy;
        return nestedOwnStrings(copy ?? rule.selector, at.source, false, frame, e);
      })
    : plan !== undefined && plan.header.length > 0
      ? plan.header
      : nestedOwnStrings(rule.selector, at.source, plan !== undefined, frame, e);
  return mapMaybe(ownMaybe, (own) => {
    const recorded = e.dynamicExtend !== null && (!placedStatically(rule, e) || reachedViaMixinSplice(frame));

    /* A placeholder rule an extend may reveal is written RESERVED: the fold rewrites it to its extenders or drops it (jess#499). */
    if (isUnmatched(own, e.s.placeholderLists) && !(e.dynamicExtend !== null && mayRevealPlaceholder(e.dynamicExtend, rule, e.extends))) {
      return;
    }

    /*
     * [extend/dynamic] The rule is open on the recorder's path while its body emits,
     * and records its extend facts if it was reached through a dynamic expansion (a
     * placing body or a mixin call): its path is the open rules it nests under, as in
     * the flat writer. No evaluation is re-driven (ledger X12).
     */
    const dyn = e.dynamicExtend;
    const depth = dyn === null ? -1 : openDynamicPath(dyn, rule, at.source === null, own, true, resolved ?? undefined);
    const header = composeSelectorHeader(e, own, idt, e.compress !== true && plan === undefined && at.source === null
      ? authoredSelectorHeaderWithTrivia(rule.selector, own, e)
      : null);

    /* [nesting] An extended header's branches that carry a pseudo-element followed by more get rules of their own ({@link SplitBlock}). */
    const split = plan === undefined ? undefined : extendedSplitFlags(own, projection?.suffixedByRule?.get(rule));
    let splitBlock: SplitBlock | null = null;

    /*
     * Less only coalesces this nested-output root seam after an authored header
     * has been evaluated. Static same-selector root rules remain distinct.
     */
    const rootSibling = frame.parent === null && e.depth === 0
      && rule.selector.selectors.some(selectorBranchHasInterp);
    const lb = e.lastBlock;
    const reopen = rootSibling && lb.parentKey === frame && lb.depth === e.depth
      && lb.header === header && lb.endChunks === e.chunks.length;
    let headerChunkIndex = -1;
    if (reopen) {
      popClose(e, idt);
      if (e.compress === true && lb.droppedSemi) {
        put(e, ';'); // [compress] restore the separator dropped at the prior close
      }
    } else {
      if (idt) {
        put(e, idt);
      }
      const selStart = e.chunks.length;
      headerChunkIndex = e.chunks.length;
      if (split !== undefined) {
        splitBlock = { header: headerChunkIndex, end: -1, indent: idt, branches: own, flags: split };
        (e.splitBlocks ??= []).push(splitBlock);
      }
      put(e, header);
      if (e.positions) {
        e.positions.push({ node: rule.selector, type: rule.selector.type, start: selStart, end: e.chunks.length, source: srcFile(e) });
      }
      put(e, blockOpen(e));
    }
    const block = openBlock(e, null, '', idt, rule, frame, own, true, splitBlock, markChunks, markPos, headerChunkIndex);
    block.plan = plan;
    if (reopen) {
      block.extent = lb.extent;
    }
    const reserved = trackForFold(e, block, at, depth, recorded);
    const childFrame = activateRuleFrame(rule, frame, e);
    const inner = nestedPlacement(headerSource(rule, resolved ?? rule.selector, frame, at), childFrame, rule, bodyLater(e));
    inner.important = at.important;
    e.depth++;
    const finish = (): MaybePromise<void> => {
      e.depth--;
      e.openCount--;
      e.reservedRules -= reserved;
      if (e.chunks.length === block.body && headerChunkIndex >= 0) {
        /*
         * Nothing emitted in the block, not even a comment (the walk writes the
         * body's own): drop the header/braces (rewind, ledger O6). A block that only
         * continues the one before it closes that one again.
         */
        dropBlockPart(block, e);
      } else {
        lb.droppedSemi = emitBlockClose(e, block.idt) >= 0;
        if (e.positions) {
          e.positions.push({ node: rule, type: rule.type, start: block.mark, end: e.chunks.length, source: srcFile(e) });
        }
        if (rootSibling && !splitsOff(plan)) {
          lb.extent = extentOf(block);
          lb.parentKey = frame;
          lb.header = header;
          lb.depth = e.depth;
          lb.endChunks = e.chunks.length;
        }

        /*
         * [extend/dynamic] The surviving nested block's header is a rewritable target
         * slot: the deferred fold overwrites it in place if dynamic extenders fold in.
         */
        endPart(block, e.chunks.length, block.mark !== block.first, e);
      }
    };
    const body = (): MaybePromise<void> => mapMaybe(
      activateBodyDependencies(rule.rules, childFrame, e),
      () => mapMaybe(walkBody(rule.rules, childFrame, inner, e), finish)
    );
    return dyn === null ? body() : withDynamicPlacement(dyn, depth, dyn.scope, dyn.boundary, body);
  });
}

/**
 * Emit a flattened rule (and its descendants) via the flat path at `e.depth`,
 * using the nested-mode hoist header (flat composition + `:is()`-compaction). Its
 * body composes against the context it was written under (`source`), so a child
 * or an at-rule bubbled out of it keeps the rule's ancestors: `.a { .b { @media
 * print { … } } }` hoisting `.b` writes `@media print { .a .b { … } }`.
 */
function emitHoisted(rule: Ruleset, frame: Frame, e: Emit, source: NestedHeaderSource | null, imp = false): MaybePromise<void> {
  const prev = e.hoistMode;
  e.hoistMode = true;
  const parent = source === null ? null : nestedSourceStrings(source, e);
  const flat = makePlacement(parent, MOOT_LEAVES, MOOT_FLUSH, frame);
  flat.important = imp;
  const emitted = expandRule(rule, frame, flat, e);
  const done = (): void => {
    e.hoistMode = prev;
  };
  if (isThenable(emitted)) {
    return emitted.then(done, (error) => {
      e.hoistMode = prev;
      throw error;
    });
  }
  done();
}

/** `@name prelude { … }` around `body` at the current depth; dropped when the body writes nothing. */
function nestedAtRuleShell(
  node: AtRuleBlock,
  prelude: string,
  e: Emit,
  body: () => MaybePromise<void>
): MaybePromise<void> {
  const markChunks = e.chunks.length;
  const markPos = e.positions ? e.positions.length : 0;
  const idt = blockIndent(e);
  if (idt) {
    put(e, idt);
  }
  const headerChunk = e.chunks.length;
  put(e, atRuleHead(e, node.name, prelude));
  put(e, blockOpen(e));
  const block = openBlock(e, node, prelude, idt, null, null, null, false, null, markChunks, markPos, headerChunk);
  const host = e.openCount > 1 ? e.openBlocks![e.openCount - 2]! : undefined;
  if (host?.closed === false && !DIRECTIVE_ATRULES.has(node.name.toLowerCase())) {
    openAtRule(block, host);
  }
  e.depth++;
  const finish = (): void => {
    e.depth--;
    e.openCount--;
    if (e.chunks.length === block.body) {
      /* Nothing emitted, not even a comment (the walk writes the body's own). */
      dropBlockPart(block, e);
      closeAtRule(block, e.chunks.length);
      return;
    }
    emitBlockClose(e, block.idt);
    endPart(block, e.chunks.length, false, e);
    closeAtRule(block, e.chunks.length);
    if (e.positions) {
      e.positions.push({ node, type: node.type, start: block.mark, end: e.chunks.length, source: srcFile(e) });
    }
  };
  return mapMaybe(body(), finish);
}
