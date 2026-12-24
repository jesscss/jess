import { makeBool, isValueGroupArray, namedColor, define, checkAny } from '@jesscss/core/value';
import type { Bool, Fn, ValueGroup } from '@jesscss/core/value';

/**
 * A materialized value counts as a color for a type predicate when it is a
 * `Color` OR a `Keyword` that names a CSS color. NamedColor→Keyword convergence
 * keeps `red` a keyword at parse; its colour-ness is consulted here, at the
 * point of use, so `iscolor(red)` stays true and `iskeyword(red)` stays false.
 */
function isColorLike(value: ValueGroup): boolean {
  return !isValueGroupArray(value)
    && (value.type === 'Color' || (value.type === 'Keyword' && namedColor(value.text) !== undefined) || (value.type === 'FunctionCall' && value.computed && value.result === 'color'));
}

/* Each check's body, which a generated runtime module calls directly (`@jesscss/fns/less/bodies`): it takes any value, so there is no argument to check. */
export const isColorOf = (value: ValueGroup): Bool => makeBool(isColorLike(value));
export const isNumberOf = (value: ValueGroup): Bool => makeBool(!isValueGroupArray(value) && (value.type === 'Dimension' || (value.type === 'FunctionCall' && value.computed && value.result === 'numeric')));
export const isStringOf = (value: ValueGroup): Bool => makeBool(!isValueGroupArray(value) && value.type === 'Quoted');
export const isKeywordOf = (value: ValueGroup): Bool => makeBool(!isValueGroupArray(value) && (value.type === 'FunctionCall' || value.type === 'Keyword') && !isColorLike(value)
  && !(value.type === 'FunctionCall' && value.computed && value.result === 'numeric'));
export const isUrlOf = (value: ValueGroup): Bool => makeBool(!isValueGroupArray(value) && value.type === 'Url');
export const isUnitOf = (value: ValueGroup, unit: ValueGroup): Bool => makeBool(!isValueGroupArray(value)
  && value.type === 'Dimension'
  && value.unit.toLowerCase() === unitText(unit).toLowerCase());
export const isPixelOf = (value: ValueGroup): Bool => makeBool(isDimUnit(value, 'px'));
export const isPercentageOf = (value: ValueGroup): Bool => makeBool(isDimUnit(value, '%'));
export const isEmOf = (value: ValueGroup): Bool => makeBool(isDimUnit(value, 'em'));

/** Less `iscolor()` — true for a colour value or a named-color keyword. */
const iscolor: Fn = /* @__PURE__ */ define('iscolor', {
  params: [{ type: 'any', check: checkAny }],
  body: isColorOf,
  bodyExport: { module: '@jesscss/fns/less/bodies', name: 'isColorOf', bytes: true, bool: true }
});

/** Less `isnumber()` — true for an already-materialized dimension or a built-in's numeric form (Q10). */
const isnumber: Fn = /* @__PURE__ */ define('isnumber', {
  params: [{ type: 'any', check: checkAny }],
  body: isNumberOf,
  bodyExport: { module: '@jesscss/fns/less/bodies', name: 'isNumberOf', bytes: true, bool: true }
});

/** Less `isstring()` — true for a quoted value. */
const isstring: Fn = /* @__PURE__ */ define('isstring', {
  params: [{ type: 'any', check: checkAny }],
  body: isStringOf,
  bodyExport: { module: '@jesscss/fns/less/bodies', name: 'isStringOf', bytes: true, bool: true }
});

/** Less `iskeyword()` — true for a bare keyword or a call written out: a named-color keyword
 * and a built-in's form answer `iscolor` or `isnumber` (Q10). */
const iskeyword: Fn = /* @__PURE__ */ define('iskeyword', {
  params: [{ type: 'any', check: checkAny }],
  body: isKeywordOf,
  bodyExport: { module: '@jesscss/fns/less/bodies', name: 'isKeywordOf', bytes: true, bool: true }
});

/** Less `isurl()` — true only for a parser-owned `url(...)` value. */
const isurl: Fn = /* @__PURE__ */ define('isurl', {
  params: [{ type: 'any', check: checkAny }],
  body: isUrlOf,
  bodyExport: { module: '@jesscss/fns/less/bodies', name: 'isUrlOf', bytes: true, bool: true }
});

/** Less `isunit()` — true for a dimension with a case-insensitive matching unit. */
const isunit: Fn = /* @__PURE__ */ define('isunit', {
  params: [{ type: 'any', check: checkAny }, { type: 'any', check: checkAny }],
  body: isUnitOf,
  bodyExport: { module: '@jesscss/fns/less/bodies', name: 'isUnitOf', bytes: true, bool: true }
});

/** Less `ispixel()` — `isunit(value, px)`. */
const ispixel: Fn = /* @__PURE__ */ define('ispixel', {
  params: [{ type: 'any', check: checkAny }],
  body: isPixelOf,
  bodyExport: { module: '@jesscss/fns/less/bodies', name: 'isPixelOf', bytes: true, bool: true }
});

/** Less `ispercentage()` — `isunit(value, %)`. */
const ispercentage: Fn = /* @__PURE__ */ define('ispercentage', {
  params: [{ type: 'any', check: checkAny }],
  body: isPercentageOf,
  bodyExport: { module: '@jesscss/fns/less/bodies', name: 'isPercentageOf', bytes: true, bool: true }
});

/** Less `isem()` — `isunit(value, em)`. */
const isem: Fn = /* @__PURE__ */ define('isem', {
  params: [{ type: 'any', check: checkAny }],
  body: isEmOf,
  bodyExport: { module: '@jesscss/fns/less/bodies', name: 'isEmOf', bytes: true, bool: true }
});

function unitText(value: ValueGroup): string {
  if (isValueGroupArray(value)) {
    return '';
  }
  if (value.type === 'Keyword') {
    return value.text;
  }
  if (value.type === 'Quoted') {
    return value.value;
  }
  return value.bytes;
}

function isDimUnit(value: ValueGroup, unit: string): boolean {
  return !isValueGroupArray(value) && value.type === 'Dimension' && value.unit.toLowerCase() === unit;
}

export { iscolor, isnumber, isstring, iskeyword, isurl, ispixel, ispercentage, isem, isunit };
