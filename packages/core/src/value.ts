/*
 * Value substrate + fn-authoring compatibility barrel. Append-only.
 *
 * New function/plugin authoring examples should import this surface from the
 * `@jesscss/core` root. This subpath remains the narrow value-domain barrel for
 * compatibility and for consumers that intentionally want only value helpers.
 * Nothing reachable from this barrel may import `@jesscss/fns` (grep-gated),
 * keeping the dependency edge acyclic. Types are re-exported with `export type`
 * so they are provably erased and never forge a runtime edge.
 */

// --- value-domain types (erased) ---
export type {
  ValueGroup,
  Value,
  Dimension,
  Color,
  Quoted,
  Keyword,
  Arithmetic,
  FunctionCall,
  CallResult,
  Any,
  UrlValue,
  Bool,
  Null,
  List,
  ListSeparator,
  Block,
  Collection,
  CollectionEntry,
  EvalModes,
  PluginHost,
  PluginCallCtx,
  PluginVariableHit,
  PluginRawArgument,
  PluginDetachedRuleset,
  PluginDetachedDeclaration
} from './ast/value-eval.js';

export { DEFAULT_MODES, emitValue, isValueGroup, isValueGroupArray, sepGlue } from './ast/value-eval.js';
export { scriptArgument, scriptResult } from './ast/script-values.js';

// --- value constructors + accessors ---
export {
  makeDimension as dimension,
  makeColorRgb as color,
  makeColorHsl as hslColor,
  makeQuoted as quoted,
  makeKeyword as keyword,
  makeAny as any,
  makeBool as bool,
  NULL,
  NULL_LITERAL,
  makeList as list,
  makeBlock as block,
  makeCollection as collection,
  numOf,
  colorHsl,
  colorHslClamped,
  colorLightness,
  colorRawRgb,
  colorRgbRounded,
  withFields
} from './ast/value-factory.js';

// --- shared typed-list capabilities ---
export {
  groupItems,
  groupSeparator,
  listValueAt,
  isBracketedList
} from './ast/value-list.js';

// --- value-domain map (Collection) accessors ---
export { CollectionOverlay, isCollection, collectionEntries, collectionEntryIndex, collectionKeyIndex } from './ast/value-collection.js';

// --- a page's math ---
export { minus, minusColor, modulo, moduloColor, over, overColor, plus, plusColor, times, timesColor } from './ast/page-math.js';

// --- a page's colour function reader ---
export { isColorCall, readColorCall } from './ast/color-call.js';

// --- value serializer ---
export { HEX, RGB, HSL, holdsNone, serializeColor, hslToRgb } from './ast/color.js';
export { serializeValue } from './ast/serialize-value.js';
export { decimalStep, round } from './ast/round.js';
export { addExact, modExact, mulExact, percentToFraction, subExact } from './ast/decimal.js';

// --- shared value COMPARISON primitive (§5.1) ---
export { colorCompare, compare, compareMatch, compareNumber, compareOrder, equalNumber, hasUnit, isColor, isKeyword, isNumber, isString, numericGround, typeCheck } from './ast/value-guards.js';
export { isTruthy } from './ast/value-truth.js';

// --- the binary operators (`+ - * /`) every dialect computes with ---
export { holdsKeptOperation, operate, quotedBytes, quotedText, ratioOf, unquoted } from './ast/value-operate.js';
export { operated as operatedOnUnknown } from './ast/math-operand.js';

// --- unit table / conversion ---
export { convertValue, foldUnit, groupOf, isCssUnit, unify, unitFactor } from './ast/value-units.js';

// --- literal materialize / sniff ---
export { parseHex, sniffLiteral, sniffUnnamed, spelledColor, computedColor, coerceNamedColorKeyword } from './ast/literal-tag.js';

// --- selector values (`&`, `selector.parse()`) ---
export { selectorValue } from './ast/selector-text.js';

// --- color name table ---
export { namedColor } from './ast/color-names.js';

// --- fn-authoring types ---
export type {
  DefinedFunction,
  Fn,
  FnSpec,
  ParamSpec,
  Check,
  FnCtx,
  FnIo,
  SelectorParse,
  FnRecord,
  FunctionBodyArgs,
  Kind,
  LazyValue,
  ParamInput,
  ParamValue
} from './ast/functions/types.js';

export { TOLERANCE } from './ast/format-number.js';

// --- registry seam ---
export { checkKinds, createFnRegistry, declineOverUnknown, defineFunction, FunctionDeclined, isUnknownNumber } from './ast/value-dispatch.js';
export { define, lazy, optional, rest, withDefault, checkAny, checkBlock, checkBool, checkCollection, checkColor, checkDimension, checkKeyword, checkList, checkNull, checkQuoted, checkUrl } from './ast/define.js';
export { NoCssForm } from './ast/value-eval.js';
export type { FnRegistry } from './ast/value-dispatch.js';
