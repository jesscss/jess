/**
 * A variable's value is computed on its first read and reused by every later
 * read of the same binding cell (owner 2026-12-02). {@link readBinding} is the
 * typed lane's read of a variable `serialize.ts` resolved: it decides which
 * reads may share a value, keeps the value with the context of its read, and
 * computes an accumulator's chain oldest first.
 */
import { isThenable, observed, type MaybePromise } from '@jesscss/awaitable-pipe';
import type { BindingHit } from './binding-order.js';
import { isValueSlotArray } from './css-grammar-helpers.js';
import type { CallValue, Lookup } from './nodes.js';
import { scopedWriteCount } from './path-heads.js';
import { evalTypedSlot, isMixinCallValue, withExcluded, type ArgumentMode, type BindingCell, type Frame, type Lane } from './serialize.js';
import type { ValueGroup } from './value-eval.js';
import { ASKED, readMixinReference, whileReached } from './value-read.js';

/**
 * A cell's value as its first typed read computed it, with the context of that
 * read: the lane fields a value's evaluation reads (each object by identity,
 * the session by its number, the scalars packed in `flags`). A read in another
 * context computes the value again, as the math a paren or a `calc()` around
 * the read opens, or an `isdefined` probe, can make it differ; the cell then
 * keeps that read in the same record.
 */
export interface FirstRead {
  value: ValueGroup;
  session: number;
  ev: Lane['ev'];
  modes: Lane['modes'];
  policy: Lane['policy'];
  pluginHost: Lane['pluginHost'];
  writtenFrom: Lane['writtenFrom'];
  channels: Lane['channels'];
  defaultFn: Lane['defaultFn'];
  calcDepth: number;

  /**
   * {@link scopedWriteCount} when the value was computed, if computing it read
   * a scoped binding (a scoped read is last-wins, so a later write can change
   * it), else -1: a live read reads the binding as of its position, which no
   * later write changes.
   */
  epoch: number;

  /** The packed scalar facts of the read, plus {@link READ_IMPORTANT} when the value told its declaration it is `!important`. */
  flags: number;
}

const READ_IMPORTANT = 1 << 10;
const PROJECT = 1 << 9;
const ARGUMENT_SHIFT = 11;

/** Every argument mode by its number (`serialize.ts` `ARG_NONE` to `ARG_GROUP`), to read one back out of packed flags: a mode missing here does not compile. */
const ARGUMENT_MODES: readonly ArgumentMode[] = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const satisfies { readonly [Mode in ArgumentMode]: Mode };

/**
 * Scoped-store lookups made so far ({@link FirstRead.epoch}). ponytail: one
 * count of scoped writes for the whole render, so any scoped write anywhere
 * (a declaration, an import, a mixin leak) makes every kept value that read a
 * scoped binding compute again; key the count per name or per frame if
 * mixin-heavy Less ever needs its kept values to survive.
 */
let scopedReads = 0;

let sessions = 0;

/** A number for a new session ({@link FirstRead.session}). */
export function nextReadId(): number {
  return ++sessions;
}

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
 * it read as of that read, so it is not kept (`excludedRead`, counted across
 * the scratch sessions a mixin guard or capture runs in); nor is one that read
 * a property accessor, which reads the declarations written so far, nor one
 * still pending. A value that read a scoped binding is reused only until a
 * scoped store is next written ({@link FirstRead.epoch}): a scoped read is
 * last-wins, so a later declaration, reassignment, import or mixin leak can
 * change it. A mixin argument being bound keeps what it reaches, and a read
 * inside an exposed variable's own value reads its earlier one (`excluding`):
 * those, and a binding from no cell (a leaked or reassigned one), are computed
 * on every read. A kept value that told its declaration it is
 * `!important` tells each later reader's declaration too.
 */
export function readBinding(e: Lane, hit: BindingHit, node: Lookup, project: boolean, argument: ArgumentMode): MaybePromise<ValueGroup> {
  const cell = hit.cell;
  if (cell?.value !== hit.value || isMixinCallValue(hit.value) || e.s.exports.within.size !== 0 || e.checks === 'argument') {
    return evalRead(e, hit, hit.frame, (project ? PROJECT : 0) | (argument << ARGUMENT_SHIFT), node);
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
    | (project ? PROJECT : 0)
    | (argument << ARGUMENT_SHIFT);
  const read = cell.read;
  if (read !== null && sameRead(read, e, flags)) {
    if (read.epoch !== -1) {
      scopedReads++;
    }
    if ((read.flags & READ_IMPORTANT) !== 0) {
      markImportant(e);
    }
    return read.value;
  }
  warmChain(cell, e, flags, node);
  return keepRead(cell, hit.frame, e, flags, node);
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
    && read.session === e.s.readId && read.ev === e.ev && read.modes === e.modes && read.policy === e.policy
    && read.pluginHost === e.pluginHost && read.writtenFrom === e.writtenFrom
    && read.channels === e.channels && read.defaultFn === e.defaultFn && read.calcDepth === e.calcDepth
    && (read.epoch === -1 || read.epoch === scopedWriteCount());
}

/** Evaluate `b` (a cell, or the hit a lookup made) in `frame` as a read reaches it; `flags` carries the read's projection and argument mode. */
function evalRead(e: Lane, b: { readonly value: CallValue; readonly at: number }, frame: Frame, flags: number, node: Lookup): MaybePromise<ValueGroup> {
  const project = (flags & PROJECT) !== 0;
  const argument = ARGUMENT_MODES[flags >>> ARGUMENT_SHIFT]!;
  return whileReached(e, () => withExcluded(e, b.value, frame, b.at, () => {
    const value = b.value;
    return isMixinCallValue(value) ? readMixinReference(e, node, value) : evalTypedSlot(value, frame, e, project, argument);
  }), node);
}

/**
 * Compute `cell`'s value in `frame` and keep it, unless it is still pending, a
 * scoped store was written while it computed (it read the store before and
 * after), or its evaluation skipped a binding only because a read around it
 * held it (`excludedRead` in `binding-order.ts`), which read the binding as of
 * that read.
 */
function keepRead(cell: BindingCell, frame: Frame, e: Lane, flags: number, node: Lookup): MaybePromise<ValueGroup> {
  const s = e.s;
  const r = s.reading;
  const skips = r.skips;
  const marks = s.importantMarks;
  const reads = scopedReads;
  const writes = scopedWriteCount();
  const outerValue = r.value;
  const outerFrame = r.frame;
  const outerCell = s.hiddenCell;
  r.value = cell.value;
  r.frame = frame;
  s.hiddenCell = cell;
  try {
    const value = evalRead(e, cell, frame, flags, node);
    const epoch = scopedReads === reads ? -1 : writes;
    if (!isThenable(value) && r.skips === skips && (epoch === -1 || scopedWriteCount() === writes)) {
      keep(cell, e, value, epoch, s.importantMarks === marks ? flags : flags | READ_IMPORTANT);
    }
    return value;
  } finally {
    r.value = outerValue;
    r.frame = outerFrame;
    s.hiddenCell = outerCell;
  }
}

/** Record `value` as `cell`'s read in `e`'s context, in the record the cell already has if it has one. */
function keep(cell: BindingCell, e: Lane, value: ValueGroup, epoch: number, flags: number): void {
  const read = cell.read;
  if (read === null) {
    cell.read = {
      value,
      session: e.s.readId,
      ev: e.ev,
      modes: e.modes,
      policy: e.policy,
      pluginHost: e.pluginHost,
      writtenFrom: e.writtenFrom,
      channels: e.channels,
      defaultFn: e.defaultFn,
      calcDepth: e.calcDepth,
      epoch,
      flags
    };
    return;
  }
  read.value = value;
  read.session = e.s.readId;
  read.ev = e.ev;
  read.modes = e.modes;
  read.policy = e.policy;
  read.pluginHost = e.pluginHost;
  read.writtenFrom = e.writtenFrom;
  read.channels = e.channels;
  read.defaultFn = e.defaultFn;
  read.calcDepth = e.calcDepth;
  read.epoch = epoch;
  read.flags = flags;
}

/**
 * Before the first read of an accumulator's cell (`$x: $x + 1` run once per
 * loop iteration, each write a cell over the one before) computes it, compute
 * the cells before it, oldest first, as the read of each from the next will:
 * each then reuses its predecessor's kept value, so a chain of N writes costs N
 * evaluations on a stack one read deep, where reading the newest would recurse
 * N reads deep. Only a value that reads its own name wherever it is evaluated
 * ({@link readsSelf}) warms its chain, so nothing a read would not compute is
 * computed.
 */
function warmChain(cell: BindingCell, e: Lane, flags: number, node: Lookup): void {
  const p = cell.prev;
  if (p?.declaration !== cell.declaration || (p.read !== null && sameRead(p.read, e, flags)) || !readsSelf(cell, p)) {
    return;
  }
  const chain = [p];
  for (let q = p.prev; q !== null && q.declaration === cell.declaration && (q.read === null || !sameRead(q.read, e, flags)); q = q.prev) {
    chain.push(q);
  }
  for (let i = chain.length - 1; i >= 0; i--) {
    const c = chain[i]!;
    const frame = c.valueFrame ?? c.owner;
    if (frame === null) {
      return;
    }

    /*
     * A warm-up's outcome is not the read's: the read computes this cell again
     * through its own chain, in its own context, and reports what it meets
     * there. So a failed warm-up stops, and a pending one is left to settle
     * unobserved (it is not kept).
     */
    try {
      const value = keepRead(c, frame, e, flags, node);
      if (isThenable(value)) {
        void observed(value);
        return;
      }
    } catch {
      return;
    }
  }
}

/**
 * Whether `cell`'s value reads its own name wherever it is evaluated: the name
 * is read outside any branch or condition, and outside `if()`. A cell takes the
 * answer from the cell before it, a write of the same declaration, so a chain
 * walks its value once.
 */
function readsSelf(cell: BindingCell, prev: BindingCell): boolean {
  return cell.readsSelf ??= prev.readsSelf ?? readsName(cell.declaration.value, cell.declaration.name);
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
