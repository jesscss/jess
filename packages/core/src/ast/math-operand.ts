/**
 * A slash list (`10px / 2`, a slash the math mode did not divide where it was
 * written) is a list wherever it is written or output, and its quotient only
 * where its use is unambiguous — ledger P35, owner 2026-10-30: *"the only time
 * we can do division is when the use is unambiguous"*. {@link slashQuotient}
 * is that one conversion: the slash list divides there, left to right, and the
 * division proceeds under the active `unitMode` exactly as the same division
 * written in a group does. It is unambiguous in three places: as one operand of
 * math, which a reference always is (`@d: 1/2; percentage(@d + 1)` is `150%`,
 * {@link mathOperand}), as the whole argument of a parameter typed as a
 * number (`percentage(16/17)` is `94.11764706%`, {@link numberOperand}), and as
 * a side of a comparison with a number or for order (`when (@d = 0.5)` matches
 * `@d: 1/2`, `evalGuard`). Nowhere else: `font: @f` with `@f: 12px/1.5` stays
 * `12px / 1.5`. Math the mode kept as written (`12px / 1 + 1`) is an
 * `Arithmetic`, which computes in the same three places. Math written inside a
 * math function never computes, so it never reaches here.
 *
 * HARD MODULE BOUNDARY: the value domain and the operand rule only.
 */
import { isMathFunctionName, isPrefixedCalc } from './math-functions.js';
import { GLUED_MINUS, block, type Block, type FunctionCall as CallNode, type Operation, type Reference, type ValueNode, type ValueSlot } from './nodes.js';
import { isValueSlotArray } from './css-grammar-helpers.js';
import { copyValueLayout, isAuthoredGroupExpression } from './provenance.js';
import { DivisionByZeroError, InvalidOperandError, emitValue, isLiteral, isValueGroupArray, joinGroup, type Arithmetic, type Dimension, type EvalModes, type EvalValue, type FunctionCall, type List, type Value, type ValueEvaluator, type ValueGroup } from './value-eval.js';
import { arithmeticOperand, makeDimension, makeFunctionCall, makeKeyword, makeList, makeWrittenMath, withFields } from './value-factory.js';
import { convertible } from './value-units.js';
import { colourOnDeferred } from './colour-math.js';
import { coerceNamedColorKeyword } from './literal-tag.js';
import { MINUS_ONE, carryKeptClash, isColourOnDeferred, isColourSide, isMathOnDeferred, isNegatable, keptMathOf, mathOnDeferred, negated, negatedMath, operandRule, operate, overPercent, remOn, spelledCompressed, validateFinalUnits, writtenCalcInner } from './value-operate.js';

type Divider = Pick<ValueEvaluator, 'operate' | 'sassOperands' | 'sassCalculations' | 'knownMath'>;

/**
 * The quotient of a slash list, or `value` itself when it is not one. With
 * `checked`, each division first answers the operand rule as any division
 * that computes does (V36, {@link operandRule}): a keyword side is
 * `eval/invalid-operand`.
 */
export function slashQuotient(value: Value, ev: Divider, modes: EvalModes, checked: boolean): Value {
  if (value.type === 'Arithmetic') {
    return writtenResult(value, ev, modes);
  }
  if (value.type !== 'List' || value.sep !== '/') {
    return value;
  }
  let quotient = side(value.value[0]!, ev, modes, checked);
  for (let i = 1; i < value.value.length; i++) {
    const divisor = side(value.value[i]!, ev, modes, checked);

    /* A side only the browser knows makes a `calc()`, as the same division written in the math does. */
    quotient = checked && isMathOnDeferred(quotient, divisor)
      ? operated('/', quotient, divisor, modes, false)
      : (checked ? operandRule('/', quotient, divisor, ev) : null) ?? ev.operate('/', quotient, divisor, modes);
  }
  return quotient;
}

function side(value: ValueGroup, ev: Divider, modes: EvalModes, checked: boolean): Value {
  if (isValueGroupArray(value)) {
    throw new InvalidOperandError(`\`/\` is not defined on a list (\`${emitValue(value)}\`).`);
  }
  return slashQuotient(value, ev, modes, checked);
}

/**
 * The keywords that can be numbers in CSS math: its constants (css-values-4
 * §10.7), a relative colour's channels (css-color-5 §4.1), and the `size` of a
 * `calc-size()` (css-values-5 §10).
 */
const CALC_NUMBER = /^(?:[a-z]|pi|-?infinity|nan|alpha|size)$/i;

/**
 * Whether a `.less` minus right before its operand (`-@name`) is in front of a
 * word or a quoted string. That is no math of CSS's either, so it is an error
 * inside `calc()` too (V36).
 */
export const negatesWord = (node: Operation, right: ValueGroup, ev: Pick<ValueEvaluator, 'sassOperands'> | null): boolean =>
  node.left === GLUED_MINUS && ev?.sassOperands !== true && !isValueGroupArray(right)
  && (right.type === 'Quoted' || (right.type === 'Keyword' && !CALC_NUMBER.test(right.raw)));

/** What the operand reads from the evaluation lane. */
interface OperandLane {
  readonly modes: EvalModes;
  readonly keepsMath: boolean;
  readonly calcDepth: number;

  /** Inside a feature query, which tests a glued minus as written. */
  readonly tested: boolean;
}

/**
 * One operand of an operation that computes, as `operate` reads it: a slash
 * list is its {@link slashQuotient}, checked unless the operation keeps its
 * math (V36). A space sequence is not one value, so no operation is defined
 * on it (`eval/invalid-operand` at the operation). A comma list is one value
 * that `operate` has no arithmetic for, so it answers there.
 */
export function mathOperand(value: ValueGroup, op: string, ev: Divider, e: OperandLane): Value {
  if (isValueGroupArray(value)) {
    throw new InvalidOperandError(`\`${op}\` is not defined on a list (\`${emitValue(value)}\`).`);
  }
  return slashQuotient(value, ev, e.modes, !(e.keepsMath || e.calcDepth > 0));
}

/** Whether `value` is a number, or a slash list of numbers. */
const numeric = (value: ValueGroup): boolean =>
  !isValueGroupArray(value) && (value.type === 'Dimension' || (value.type === 'List' && value.sep === '/' && value.value.every(numeric)));

/** Arithmetic outside a math function, which the `math` mode may keep as written. A minus right before its operand (`-@x`) computes in every mode. */
export const isKeptRun = (node: ValueNode): node is Operation =>
  node.type === 'Operation' && !node.inMathFunction && node.left !== GLUED_MINUS && (node.operator === '/' || node.operator === '*' || node.operator === '%' || node.operator === '+' || node.operator === '-');

/** Whether the run of math `node` ends holds a `/` the math mode does not divide: `12px / 1 + 1` under `parens-division`. */
export const besideSlash = (node: Operation): boolean => holdsSlash(node.left) || holdsSlash(node.right);

const holdsSlash = (side: ValueNode): boolean => isKeptRun(side) && ((side.operator === '/' && !side.mathOutsideParens) || besideSlash(side));

/** `value` as it prints: math beside an undivided `/` with each side computed ({@link Arithmetic.sides}), anywhere in it. */
export function printed<V extends EvalValue>(value: V): V | ValueGroup {
  if (typeof value === 'string') {
    return value;
  }
  if (isValueGroupArray(value)) {
    return value.some(holdsSides) ? copyValueLayout(value, value.map(printed)) : value;
  }
  if (value.type === 'Arithmetic') {
    return value.sides === null ? value : makeList(value.sides.map(printed), '/');
  }
  return value.type === 'List' && value.value.some(holdsSides) ? copyValueLayout(value, makeList(value.value.map(printed), value.sep)) : value;
}

const holdsSides = (value: ValueGroup): boolean =>
  isValueGroupArray(value) ? value.some(holdsSides) : value.type === 'Arithmetic' ? value.sides !== null : value.type === 'List' && value.value.some(holdsSides);

/** A slash list: what a `/` the math mode did not divide is. */
export const isSlashList = (value: ValueGroup): value is List => !isValueGroupArray(value) && value.type === 'List' && value.sep === '/';

/**
 * The whole argument of a parameter typed as a number: a slash list of
 * numbers is its {@link slashQuotient}. Any other slash list (`12px / normal`),
 * and one with no quotient (`1 / 0`), stays the
 * list, and the call answers it as it answers any other value that is not a
 * number: it falls to `functionMode`.
 */
export function numberOperand<Given extends ValueGroup>(value: Given, ev: Divider, modes: EvalModes): Given | Value {
  if (!isValueGroupArray(value) && value.type === 'Arithmetic') {
    return writtenResult(value, ev, modes);
  }
  if (!isSlashList(value) || !numeric(value)) {
    return value;
  }
  try {
    return slashQuotient(value, ev, modes, false);
  } catch (error) {
    if (error instanceof DivisionByZeroError) {
      return value;
    }
    throw error;
  }
}

/** Whether a reference is Less's: an `@name`, a `$prop`, or a member of one. A `$name` of `.scss` and `.jess` is live. */
export const isLessReference = (slot: ValueSlot | Reference['base']): boolean =>
  !isValueSlotArray(slot) && (slot.type === 'Block'
    ? slot.delimiter === 'paren' && isLessReference(slot.value)
    : slot.type === 'Reference'
      ? isLessReference(slot.base)
      : slot.type === 'Lookup' && (slot.kind === 'prop' || slot.scope !== 'live'));

/**
 * What a paren group around a Less reference holds, or `null` when it is no
 * number and the group is written. The parens divide a slash the reference
 * holds as they divide one written in them, and compute math it holds as
 * written: with `@d: 10px/2`, `(@d)` is `5px`. `12px/normal` keeps its group,
 * and so does every group inside `calc()`, where it is CSS as it stands.
 */
export function groupedNumber(group: Block, value: EvalValue, ev: Divider | null, e: Pick<OperandLane, 'modes' | 'calcDepth'>): Dimension | null {
  if (ev === null || e.calcDepth > 0 || isLiteral(value) || isValueGroupArray(value) || !isLessReference(group.value)) {
    return null;
  }
  const held = numberOperand(value, ev, e.modes);
  return held.type === 'Dimension' ? held : null;
}

/**
 * The value of math the `math` mode kept as written (`@v: 4 / 2 + 5em`), for
 * what computes it later; `math` itself when it is a math function's, or when
 * an operand is no number.
 */
function writtenResult(math: Arithmetic, ev: Divider, modes: EvalModes): Value {
  if (math.written === null || math.written.inMathFunction) {
    return math;
  }
  const [left, right] = (['left', 'right'] as const).map((which) => {
    const operand = arithmeticOperand(math, which);
    return isLiteral(operand) || isValueGroupArray(operand)
      ? null
      : numberOperand(operand, ev, modes);
  });
  return left?.type === 'Dimension' && right?.type === 'Dimension' && !(math.op === '/' && right.number === 0)
    ? ev.operate(math.op, left, right, modes)
    : math;
}

/** CSS's own rule for the units in a `calc()`: two that do not convert have no value the compile knows, and are no error to find out. */
const CSS_UNITS: EvalModes = { unitMode: 'strict' };

/** Whether CSS math types `left op right`: a sum over units that convert, a product with at most one unit, a quotient by a number. It has no `%` (css-values-4 §10.9). */
function cssTyped(op: string, left: Dimension, right: Dimension): boolean {
  switch (op) {
    case '+':
    case '-': return convertible(left.unit, right.unit);
    case '*': return left.unit === '' || right.unit === '';
    case '/': return right.unit === '' && right.number !== 0;
    default: return false;
  }
}

/**
 * What CSS math computes to, or `undefined` when CSS does not type it or a leaf
 * of it is no number the compile knows.
 */
function calcValue(value: EvalValue, ev: Divider): Dimension | undefined {
  if (typeof value === 'string' || isValueGroupArray(value)) {
    return undefined;
  }
  switch (value.type) {
    case 'Dimension':
      return value.numerator !== undefined && (value.numerator.length > 1 || (value.denominator?.length ?? 0) > 0) ? undefined : value;
    case 'FunctionCall':
      return value.name === 'calc' || isPrefixedCalc(value.name)
        ? calcValue(value.args, ev)
        : value.result === 'numeric' ? ev.knownMath?.(value, argument => calcValue(argument, ev)) : undefined;

    /* The argument of a prefixed `calc()`, which is dispatched as a call: a list of one. */
    case 'List':
      return value.value.length === 1 ? calcValue(value.value[0]!, ev) : undefined;
    case 'Arithmetic': {
      if (value.op === '') {
        return calcValue(arithmeticOperand(value, 'left'), ev);
      }
      const right = calcValue(arithmeticOperand(value, 'right'), ev);
      const left = right && calcValue(arithmeticOperand(value, 'left'), ev);
      if (left === undefined || right === undefined || !cssTyped(value.op, left, right)) {
        return undefined;
      }
      const out = ev.operate(value.op, left, right, CSS_UNITS);
      return out.type === 'Dimension' ? out : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * The whole argument of a parameter typed as a number: an authored math function
 * the compile can compute is the number it computes to
 * (`percentage(calc(0.5 + 0.5))` is `100%`, `@less.ceil(min(1px, 2px))` is
 * `1px`). One with a leaf only the browser knows, or units that do not
 * convert (`calc(1px + 1em)`, V18), stays the `calc()`.
 */
export const calcOperand = (call: FunctionCall, ev: Divider): ValueGroup => calcValue(call, ev) ?? call;

/** A glued minus on what only the browser knows (`-var(--x)`, `-abs(…)`), which a feature query tests as written (CSS-NATIVE-BUILTINS §3.4). */
export const isGluedCall = (node: CallNode): boolean => node.name.charCodeAt(0) === 45 && isNegatable(node.name.slice(1));

/** A glued-minus call a feature query tests, written as it is (`written`): a call, which math around it reads without negating it ({@link operatedIn}'s `tested`). */
export const testedCall = (node: CallNode, written: EvalValue): EvalValue =>
  typeof written === 'string' ? makeFunctionCall(node.name, makeKeyword(written.slice(node.name.length + 1, -1)), written) : written;

/**
 * `slot` as `calc()` holds it: each operation written in it is CSS's math, kept
 * as written. The grammars mark it so in the functions they know by name, which
 * a prefixed `calc()` is not.
 */
export function heldInCalc(slot: ValueSlot): ValueSlot {
  return isValueSlotArray(slot) ? slot.map(heldInCalc) : heldNode(slot);
}

function heldNode(node: ValueNode): ValueNode {
  switch (node.type) {
    case 'Operation':
      return withFields(node, { left: heldNode(node.left), right: heldNode(node.right), inMathFunction: true });
    case 'Block':
      return withFields(node, { value: heldInCalc(node.value) });

    case 'List':
      return withFields(node, { value: node.value.map(heldInCalc) });

    /* Less reads a group in the argument of a call it does not know as a computation's boundary: here it is a group. */
    case 'Expression':
      return isAuthoredGroupExpression(node) ? block(heldInCalc(node.value)) : isValueSlotArray(node.value) || node.value.type !== 'Operation' ? node : heldNode(node.value);
    default:
      return node;
  }
}

/** A `supports()` test written out as a call (`.less` `if(supports(…): …)`): its length and first letter are read before its name. */
export const isSupportsCall = (node: CallNode): boolean =>
  node.name.length === 8 && (node.name.charCodeAt(0) | 32) === 115 && node.name.toLowerCase() === 'supports';

/**
 * The result of a built-in written with a glued minus (`-sqrt(4)`, `-percentage(var(--x))`,
 * `-abs(var(--x))`), negated when it is a number, a form of a number only the browser
 * knows, or the CSS math function a built-in declined to; otherwise `undefined`, and the
 * call is written out as before.
 */
export function negatedCall(value: EvalValue): Value | undefined {
  if (typeof value !== 'object' || isValueGroupArray(value)) {
    return undefined;
  }
  if (value.type === 'Dimension') {
    return operate('*', MINUS_ONE, value, CSS_UNITS);
  }
  return value.type === 'FunctionCall' && (value.computed ? value.result === 'numeric' : isMathFunctionName(value.name)) ? negatedMath(value) : undefined;
}

/** What only the browser knows by name, whatever it holds; a glued minus is the same value negated. */
const RUNTIME_VALUE: ReadonlySet<string> = new Set(['var', '-var', 'env', '-env', 'attr', '-attr']);

/** What a `/` no group asked to divide reads as math: a number, a colour (V13), or a function of one. */
const isSlashMath = (v: Value): boolean =>
  v.type === 'Dimension' || v.type === 'Arithmetic' || v.type === 'Color' || (v.type === 'Keyword' && coerceNamedColorKeyword(v) !== v)
  || (v.type === 'FunctionCall' && (v.result === 'numeric' || v.result === 'color' || RUNTIME_VALUE.has(v.name.toLowerCase())));

/**
 * A `/` no group asked to divide (Less `math: always`) beside anything else is
 * CSS's separator (`url(a.png) center / var(--s)`, `repeat(2, 1fr) / var(--x)`).
 * So is every `/` before it in the chain, and the math they made is as written
 * (`1 / var(--c) / span`), a keyword never being in a `calc()`.
 */
export function slashOperated(node: Pick<Operation, 'operator' | 'left' | 'mathOutsideParens'>, left: Value, right: Value, e: OperandLane, keeps: boolean): Value {
  const separates = node.operator === '/' && node.mathOutsideParens && !(isSlashMath(left) && isSlashMath(right));
  const inner = separates && node.left.type === 'Operation' && node.left.operator === '/' && node.left.mathOutsideParens ? writtenCalcInner(left) : null;
  return operatedIn(node.operator, inner === null ? left : makeKeyword(inner), right, e, keeps || separates);
}

/**
 * A value in a call written out: a group of math on what only the browser knows
 * is a `calc()` at any depth of a space or slash list, there being no `(...)` in
 * CSS (`translate((var(--a) * 2), 1px)`, `hsl((var(--h) + 1) 50% 50%)`).
 */
export function writtenCallValue(v: ValueGroup, emit: (v: ValueGroup) => string): string {
  if (isValueGroupArray(v)) {
    return joinGroup(v, ' ', item => writtenCallValue(item, emit));
  }
  if (v.type === 'List' && v.sep === '/') {
    return joinGroup(v.value, ' / ', item => writtenCallValue(item, emit));
  }
  return v.type === 'Arithmetic' && v.op === '' ? `calc${v.raw}` : emit(v);
}

/** An operand of math kept for the browser: what a glued minus means, unless a feature query tests it (`tested`), its numbers compressed under `compress` (§3.5). */
const keptSpelling = (v: Value, modes: EvalModes, tested = false): Value => {
  const spelled = tested ? v : negated(v);
  return modes.compress === true ? spelledCompressed(spelled) : spelled;
};

/**
 * An operation outside `.scss` over operands that are not two known numbers. Math
 * on what only the browser knows is a `calc()` wherever it is math (V38), under
 * the unit check known math answers; a `%` is `rem()`. Under `compress` kept math
 * writes its numbers compressed (§3.5). `keeps`: the math is CSS's or not reached
 * as math ({@link Lane.keepsMath}), so a written operation stays as written.
 */
export function operated(op: string, left: Value, right: Value, modes: EvalModes, keeps: boolean): Value {
  return operatedIn(op, left, right, { modes, tested: false }, keeps);
}

/** Colour maths with one side only the browser knows, in a lane (V39); `undefined` for any other operation. */
const colourIn = (op: string, left: Value, right: Value, modes: EvalModes, tested: boolean): Value | undefined =>
  (isColourSide(left) || isColourSide(right)) && isColourOnDeferred(left, right) ? colourOnDeferred(op, keptSpelling(left, modes, tested), keptSpelling(right, modes, tested), modes.compress === true) : undefined;

/** {@link operated} in a lane: inside a feature query (`tested`) a glued minus stays as written. */
function operatedIn(op: string, left: Value, right: Value, { modes, tested }: Pick<OperandLane, 'modes' | 'tested'>, keeps: boolean): Value {
  const deferred = isMathOnDeferred(left, right);

  // Two known operands compute, unless one is a `calc()` written beside a colour, which reads as a number (V39).
  if (!deferred && keptMathOf(left) === undefined && keptMathOf(right) === undefined && (op !== '%' || (writtenCalcInner(left) === null && writtenCalcInner(right) === null)) && (keeps || (left.type !== 'FunctionCall' && right.type !== 'FunctionCall') || !isColourOnDeferred(left, right))) {
    return operate(op, left, right, modes);
  }
  const colour = keeps ? undefined : colourIn(op, left, right, modes, tested);
  if (colour !== undefined) {
    return colour;
  }
  validateFinalUnits(left, modes);
  validateFinalUnits(right, modes);
  const l = keptSpelling(left, modes, tested);
  const r = keptSpelling(right, modes, tested);
  if (op === '%' && !(keeps && (l.type === 'List' || r.type === 'List'))) {
    return remOn(l, r, modes);
  }
  return !deferred || keeps ? (op === '/' ? overPercent(l, r) : undefined) ?? operate(op, l, r, modes) : mathOnDeferred(op, l, r);
}

/**
 * An operation written in a math function, as the one expression it is, carrying
 * a unit clash `written` kept from its operands. In a built-in's CSS form (`form`),
 * `a / 1%` is folded where `a` holds an exposed percentage's ratio read
 * ({@link overPercent}); a `calc()` an author wrote is CSS and keeps its division,
 * as it does over the known value.
 */
export function writtenMath(node: Operation, [left, right]: readonly [EvalValue, EvalValue], bytes: string, written: readonly EvalValue[], form: boolean): Value {
  const folded = form && node.operator === '/' && typeof left === 'object' && typeof right === 'object' && !isValueGroupArray(left) && !isValueGroupArray(right) ? overPercent(left, right) : undefined;
  return folded ?? carryKeptClash(makeWrittenMath(node, left, right, bytes), written[0]!, written[1]!);
}

/** Arithmetic a math function holds as written, unless it is a `%` over what only the browser knows and one value on each side, which CSS math has no operator for ({@link remOn}). */
export function writtenPercent(op: string, [left, right]: readonly EvalValue[], modes: EvalModes, ev: Pick<ValueEvaluator, 'sassCalculations'>): Value | undefined {
  return op === '%' && ev.sassCalculations !== true && typeof left === 'object' && typeof right === 'object' && !isValueGroupArray(left) && !isValueGroupArray(right) && left.type !== 'List' && right.type !== 'List' && isMathOnDeferred(left, right)
    ? remOn(keptSpelling(left, modes), keptSpelling(right, modes), modes)
    : undefined;
}
