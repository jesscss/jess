/**
 * A variable's value is computed on its first read and reused by every later
 * read of the same binding cell (owner 2026-12-02). {@link readBinding} is the
 * typed lane's read of a variable `serialize.ts` resolved: it decides which
 * reads may share a value, keeps the value with the context of its read, and
 * computes an accumulator's chain oldest first.
 */
import { isThenable, type MaybePromise } from '@jesscss/awaitable-pipe';
import type { BindingHit } from './binding-order.js';
import { isValueSlotArray } from './css-grammar-helpers.js';
import type { CallValue, Lookup, VariableDeclaration } from './nodes.js';
import { scopedWriteCount } from './path-heads.js';
import { evalTypedSlot, force, isMixinCallValue, withExcluded, type ArgumentMode, type BindingCell, type Frame, type Lane } from './serialize.js';
import { literal, type ValueGroup } from './value-eval.js';
import { ASKED, whileReached } from './value-read.js';

/**
 * A cell's value as its first typed read computed it, with the context of that
 * read: the lane fields a value's evaluation reads (each object by identity,
 * the scalars packed in `flags`). A read in another context computes the value
 * again, as the math a paren or a `calc()` around the read opens, or an
 * `isdefined` probe, can make it differ.
 */
export interface FirstRead {
  readonly value: ValueGroup;
  readonly s: Lane['s'];
  readonly ev: Lane['ev'];
  readonly modes: Lane['modes'];
  readonly policy: Lane['policy'];
  readonly pluginHost: Lane['pluginHost'];
  readonly writtenFrom: Lane['writtenFrom'];
  readonly channels: Lane['channels'];
  readonly defaultFn: Lane['defaultFn'];
  readonly calcDepth: number;

  /**
   * {@link scopedWriteCount} when the value was computed, if computing it read
   * a scoped binding (a scoped read is last-wins, so a later write can change
   * it), else -1: a live read reads the binding as of its position, which no
   * later write changes.
   */
  readonly epoch: number;

  /** The packed scalar facts of the read, plus {@link READ_IMPORTANT} when the value told its declaration it is `!important`. */
  readonly flags: number;
}

/** Computes `cell`'s value in `frame` as a read of it does. */
type ComputeRead = (cell: BindingCell, frame: Frame) => MaybePromise<ValueGroup>;

const READ_IMPORTANT = 1 << 10;

/** Scoped-store lookups made so far ({@link FirstRead.epoch}). */
let scopedReads = 0;

/**
 * [R1] A typed read of a variable: its value is computed on the cell's first
 * read and reused by every later read of that cell (owner 2026-12-02: computed
 * once on its first read and reused within that mixin call or block, replacing
 * re-evaluation per reference). The cell is one write in one activation, so a
 * mixin called twice computes its variables twice, and a variable no read
 * reaches is never computed.
 *
 * The kept value is reused only in the context it was computed in
 * ({@link FirstRead}); a read elsewhere computes it again and keeps that. A
 * value whose evaluation skipped a binding only because a read around it held
 * it read as of that read, so it is not kept (`excludedRead`); nor is one
 * that read a property accessor, which reads the declarations written so far,
 * nor one still pending. A value that read a scoped binding is reused only until
 * a scoped store is next written ({@link FirstRead.epoch}): a scoped read is
 * last-wins, so a later declaration, reassignment, import or mixin leak can
 * change it. Every read of an exported variable is recorded as it is made,
 * and a mixin argument being bound keeps what it reaches: those, and a binding
 * from no cell (a leaked or reassigned binding, an export's source), are
 * computed on every read. A kept value that told its declaration it is
 * `!important` tells each later reader's declaration too.
 */
export function readBinding(e: Lane, hit: BindingHit, node: Lookup, project: boolean, argument: ArgumentMode): MaybePromise<ValueGroup> {
  const cell = hit.cell;
  const bound = hit.value;
  if (cell?.value !== bound || isMixinCallValue(bound) || e.s.exports.runtime !== undefined || e.checks === 'argument') {
    return whileReached(e, () => withExcluded(e, bound, hit.frame, hit.at, () => isMixinCallValue(bound)
      ? force(literal(''))
      : evalTypedSlot(bound, hit.frame, e, project, argument)), node);
  }

  /* The scalar lane facts a value's evaluation reads, and the typed read's own arguments, packed. */
  const flags = (e.allowCallerScope ? 1 : 0)
    | (e.compress ? 2 : 0)
    | (e.exprBoundary ? 4 : 0)
    | (e.keepsMath ? 8 : 0)
    | (e.tested ? 16 : 0)
    | (e.optional ? 32 : 0)
    | (e.parenFrames?.at(-1) === true ? 64 : 0)
    | (e.readAt === ASKED ? 128 : 0)
    | (e.checks !== undefined ? 256 : 0)
    | (project ? 512 : 0)
    | (argument << 11);
  const read = keptRead(cell, e, flags);
  if (read !== undefined) {
    if ((read.flags & READ_IMPORTANT) !== 0) {
      markImportant(e);
    }
    return read.value;
  }
  const compute = (c: BindingCell, frame: Frame): MaybePromise<ValueGroup> => whileReached(e, () => withExcluded(e, c.value, frame, c.at, () => {
    const value = c.value;
    return isMixinCallValue(value) ? force(literal('')) : evalTypedSlot(value, frame, e, project, argument);
  }), node);
  warmChain(cell, e, flags, compute);
  return keepRead(cell, hit.frame, e, flags, compute);
}

/** [important] Tell the enclosing declaration a value it reads is `!important`: its sink, or the merged property it builds. */
export function markImportant(e: Lane): void {
  e.s.importantMarks++;
  if (e.importantSink) {
    e.importantSink.hit = true;
  } else if (e.mergeImportant !== undefined) {
    e.mergeImportant = true;
  }
}

/** Count a scoped-store lookup. */
export function scopedRead(): void {
  scopedReads++;
}

function sameRead(read: FirstRead, e: Lane, flags: number): boolean {
  return (read.flags & ~READ_IMPORTANT) === flags
    && read.s === e.s && read.ev === e.ev && read.modes === e.modes && read.policy === e.policy
    && read.pluginHost === e.pluginHost && read.writtenFrom === e.writtenFrom
    && read.channels === e.channels && read.defaultFn === e.defaultFn && read.calcDepth === e.calcDepth
    && (read.epoch === -1 || read.epoch === scopedWriteCount());
}

/** The value `cell` keeps for a read in this context, if it keeps one. */
function keptRead(cell: BindingCell, e: Lane, flags: number): FirstRead | undefined {
  const read = cell.read;
  if (read === null || !sameRead(read, e, flags)) {
    return undefined;
  }
  if (read.epoch !== -1) {
    scopedReads++;
  }
  return read;
}

/**
 * Compute `cell`'s value in `frame` and keep it, unless it is still pending or
 * its evaluation skipped a binding only because a read around it held it
 * (`excludedRead` in `binding-order.ts`), which read the binding as of that
 * read.
 */
function keepRead(cell: BindingCell, frame: Frame, e: Lane, flags: number, compute: ComputeRead): MaybePromise<ValueGroup> {
  const s = e.s;
  const skips = s.readSkips;
  const marks = s.importantMarks;
  const reads = scopedReads;
  const outerValue = s.readingValue;
  const outerFrame = s.readingFrame;
  const outerCell = s.hiddenCell;
  s.readingValue = cell.value;
  s.readingFrame = frame;
  s.hiddenCell = cell;
  try {
    const value = compute(cell, frame);
    if (!isThenable(value) && s.readSkips === skips) {
      cell.read = {
        value,
        s,
        ev: e.ev,
        modes: e.modes,
        policy: e.policy,
        pluginHost: e.pluginHost,
        writtenFrom: e.writtenFrom,
        channels: e.channels,
        defaultFn: e.defaultFn,
        calcDepth: e.calcDepth,
        epoch: scopedReads === reads ? -1 : scopedWriteCount(),
        flags: s.importantMarks === marks ? flags : flags | READ_IMPORTANT
      };
    }
    return value;
  } finally {
    s.readingValue = outerValue;
    s.readingFrame = outerFrame;
    s.hiddenCell = outerCell;
  }
}

/**
 * Before the first read of an accumulator's cell (`$x: $x + 1` run once per
 * loop iteration, each write a cell over the one before) computes it, compute
 * the cells before it, oldest first, as the read of each from the next will:
 * each then reuses its predecessor's kept value, so a chain of N writes costs N
 * evaluations on a stack one read deep, where reading the newest would recurse
 * N reads deep. Only a value that reads its own name wherever it is evaluated
 * ({@link readsOwnName}) warms its chain, so nothing a read would not compute is
 * computed; a warm-up that fails stops, and the read itself reports the error.
 */
function warmChain(cell: BindingCell, e: Lane, flags: number, compute: ComputeRead): void {
  let p = cell.prev;
  if (p?.declaration !== cell.declaration || !readsOwnName(cell.declaration)) {
    return;
  }
  const chain: BindingCell[] = [];
  for (; p !== null && p.declaration === cell.declaration && (p.read === null || !sameRead(p.read, e, flags)); p = p.prev) {
    chain.push(p);
  }
  for (let i = chain.length - 1; i >= 0; i--) {
    const c = chain[i]!;
    const frame = c.valueFrame ?? c.owner;
    if (frame === null) {
      return;
    }
    try {
      if (isThenable(keepRead(c, frame, e, flags, compute))) {
        return;
      }
    } catch {
      return;
    }
  }
}

/** Whether every evaluation of `declaration`'s value reads its own name: the name is read outside any branch or condition, and outside `if()`. */
function readsOwnName(declaration: VariableDeclaration): boolean {
  return readsName(declaration.value, declaration.name);
}

function readsName(value: CallValue, name: string): boolean {
  if (isValueSlotArray(value)) {
    return value.some(item => readsName(item, name));
  }
  switch (value.type) {
    case 'Lookup':
      return value.kind === 'var' && value.name === name;
    case 'Operation':
      return value.operator !== 'and' && value.operator !== 'or' && (readsName(value.left, name) || readsName(value.right, name));
    case 'Sequence':
      return value.parts.some(part => readsName(part, name));
    case 'List':
      return value.value.some(item => readsName(item, name));
    case 'Block':
    case 'Important':
      return readsName(value.value, name);
    case 'Expression':
      return !value._callArgument && readsName(value.value, name);
    case 'Interpolation':
      return value.parts.some(part => 'ref' in part && readsName(part.ref, name));

    /* A call evaluates its arguments (`append($l, $i)`), except `if()`, which takes one arm. */
    case 'FunctionCall':
      return value.name.toLowerCase() !== 'if' && value.args.some(arg => readsName(arg.value, name));
    default:
      return false;
  }
}
